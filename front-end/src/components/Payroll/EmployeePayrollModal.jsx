import { useEffect, useMemo, useState } from "react";
import {
  Modal,
  Select,
  DatePicker,
  Button,
  Space,
  Row,
  Col,
  Segmented,
  Typography,
  Empty,
  Popconfirm,
  Alert,
} from "antd";
import {
  CalculatorOutlined,
  FileExcelOutlined,
  SaveOutlined,
  DeleteOutlined,
  ReloadOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";

import useNotify from "../../hooks/useNotify";
import useAuth from "../../hooks/useAuth";
import axiosInstance from "../../api/axiosInstance";
import {
  computePayrollForEmployee,
  savePayroll,
  getCutoffs,
  listPayrollComputations,
  deletePayrollComputation,
  getNationalHolidaysForRange,
} from "../../api/payrollAPI";
import { exportEmployeePayrollToExcel } from "../../../utils/exportPayroll";
import PayrollDetailContent from "./PayrollDetailContent";

const { Text } = Typography;
const { RangePicker } = DatePicker;

const asArray = (data) => (Array.isArray(data) ? data : data?.data || []);

/**
 * Payroll for a single employee.
 *
 * Rendered two ways from one implementation:
 *   • as a modal, launched from the Employee Profile table (the Payroll menu);
 *   • inline with `embedded`, as the Payroll tab of Personnel ▸ Employee Reports.
 *
 * Both paths compute through `/payroll/employee/:id`, so the figures shown in
 * the Personnel modal are the same engine's output as the Payroll menu's — there
 * is no second implementation to drift.
 */
export default function EmployeePayrollModal({ open, onClose, employee, embedded = false }) {
  // Embedded instances have no open/closed state: the tab is the visibility.
  const isActive = embedded || open;
  const { message } = useNotify();
  const { hasPermission } = useAuth();
  // Mirrors the server, which accepts either flag on the write routes
  // (`canProcessDTR` is kept for operator accounts that predate `canProcessPayroll`).
  const canProcess = hasPermission
    ? hasPermission(["canProcessPayroll"]) || hasPermission(["canProcessDTR"])
    : false;

  const [cutoffs, setCutoffs] = useState([]);
  const [mode, setMode] = useState("record");
  const [selectedCutoffId, setSelectedCutoffId] = useState(null);
  const [manualRange, setManualRange] = useState(null);

  const [row, setRow] = useState(null);
  const [meta, setMeta] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedId, setSavedId] = useState(null);

  useEffect(() => {
    if (!isActive) return;
    // reset per-open state
    setRow(null);
    setMeta(null);
    setSavedId(null);
    (async () => {
      try {
        const res = await getCutoffs();
        const list = asArray(res)
          .filter((r) => !r.hiddenFromDropdown)
          .sort((a, b) => new Date(b?.DTR_Cut_Off?.start || 0) - new Date(a?.DTR_Cut_Off?.start || 0));
        setCutoffs(list);
      } catch {
        message.error("Failed to load cut-offs");
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive]);

  const cutoffPayload = useMemo(() => {
    if (mode === "record") return selectedCutoffId ? { dtrDataId: selectedCutoffId } : null;
    if (!manualRange || !manualRange[0] || !manualRange[1]) return null;
    return {
      cutoffStart: manualRange[0].startOf("day").toISOString(),
      cutoffEnd: manualRange[1].endOf("day").toISOString(),
    };
  }, [mode, selectedCutoffId, manualRange]);

  // Resolve the selected cut-off [start, end] for national-holiday lookup.
  const getRange = () => {
    if (mode === "record") {
      const rec = cutoffs.find((c) => c._id === selectedCutoffId);
      return rec?.DTR_Cut_Off ? [rec.DTR_Cut_Off.start, rec.DTR_Cut_Off.end] : null;
    }
    if (manualRange?.[0] && manualRange?.[1]) return [manualRange[0], manualRange[1]];
    return null;
  };

  const handleCompute = async () => {
    if (!cutoffPayload || !employee?._id) {
      message.warning("Select a cut-off period first.");
      return;
    }
    setLoading(true);
    try {
      const range = getRange();
      const nh = range ? await getNationalHolidaysForRange(range[0], range[1]) : [];
      const params = { ...cutoffPayload };
      if (nh.length) params.nationalHolidays = nh.map((h) => h.date);
      const res = await computePayrollForEmployee(employee._id, params);
      setRow(res.data);
      setMeta(res.meta);
      // Look up an existing saved computation for this cut-off (enables delete)
      try {
        const c = res.meta?.cutoff;
        if (c?.start && c?.end) {
          const saved = await listPayrollComputations({
            employeeId: employee._id,
            cutoffStart: dayjs(c.start).startOf("day").toISOString(),
            cutoffEnd: dayjs(c.end).endOf("day").toISOString(),
          });
          const match = asArray(saved).find(
            (d) => dayjs(d.cutoff?.start).isSame(c.start, "day") && dayjs(d.cutoff?.end).isSame(c.end, "day")
          );
          setSavedId(match?._id || null);
        }
      } catch {
        /* non-fatal */
      }
    } catch (err) {
      message.error(err?.response?.data?.message || "Failed to compute payroll.");
      setRow(null);
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    if (!cutoffPayload || !employee?._id) return;
    setSaving(true);
    try {
      const range = getRange();
      const nh = range ? await getNationalHolidaysForRange(range[0], range[1]) : [];
      const res = await savePayroll({
        ...cutoffPayload,
        employeeIds: [employee._id],
        includeResigned: true,
        nationalHolidays: nh,
      });
      if (res.skipped?.length) {
        message.warning("Not saved: salary rate is not encoded for this employee.");
      } else {
        message.success("Payroll computation saved.");
        await handleCompute();
      }
    } catch (err) {
      message.error(err?.response?.data?.message || "Failed to save computation.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!savedId) return;
    try {
      await deletePayrollComputation(savedId);
      setSavedId(null);
      message.success("Saved computation deleted.");
    } catch (err) {
      message.error(err?.response?.data?.message || "Failed to delete computation.");
    }
  };

  /**
   * Save an HR correction to one day's punches, then recompute.
   *
   * The correction is written as a DTRResolution — the same record the DTR
   * screen and the printed Form 48 read — rather than as a payroll override.
   * That keeps the punches as the single input: every figure below stays
   * engine-derived, and the DTR and the payroll register cannot disagree about
   * what the employee actually worked.
   */
  const handleEditDay = async (dateKey, times) => {
    if (!employee?._id) return;
    try {
      await axiosInstance.post("/dtr-resolutions", {
        empId: employee.empId,
        dateKey,
        recordId: mode === "record" ? selectedCutoffId : undefined,
        timeIn: times.timeIn || "",
        breakOut: times.breakOut || "",
        breakIn: times.breakIn || "",
        timeOut: times.timeOut || "",
        // Only when the day status was changed in the editor; otherwise the
        // existing marker (CTO, Leave …) is kept.
        ...(times.workStatus !== undefined ? { workStatus: times.workStatus } : {}),
        source: "manual",
      });
      message.success(`Updated ${dayjs(dateKey).format("MMM D")} — recomputing.`);
      // Recompute so every total on screen reflects the correction immediately.
      await handleCompute();
    } catch (err) {
      message.error(
        err?.response?.data?.message || "Could not save that correction.",
      );
    }
  };

  // The actions are shared between the modal footer and the embedded toolbar so
  // the Personnel tab and the Payroll menu offer exactly the same operations.
  const actions = [
    savedId && canProcess ? (
      <Popconfirm key="del" title="Delete saved computation?" okText="Delete" okButtonProps={{ danger: true }} onConfirm={handleDelete}>
        <Button danger icon={<DeleteOutlined />}>
          Delete Saved
        </Button>
      </Popconfirm>
    ) : null,
    <Button
      key="export"
      icon={<FileExcelOutlined />}
      disabled={!row || row.disabled}
      onClick={() => row && exportEmployeePayrollToExcel(row, meta)}
    >
      Export Rendered Hours
    </Button>,
    canProcess ? (
      <Button key="save" type="primary" icon={<SaveOutlined />} loading={saving} disabled={!row || row.disabled} onClick={handleSave}>
        Save
      </Button>
    ) : null,
  ].filter(Boolean);

  const body = (
    <>
      <Row gutter={[12, 12]} align="bottom" style={{ marginBottom: 16 }}>
        <Col xs={24} sm={8}>
          <Text type="secondary">Cut-off source</Text>
          <Segmented
            block
            style={{ marginTop: 4 }}
            value={mode}
            onChange={setMode}
            options={[
              { label: "DTR Record", value: "record" },
              { label: "Manual Range", value: "manual" },
            ]}
          />
        </Col>
        <Col xs={24} sm={10}>
          {mode === "record" ? (
            <>
              <Text type="secondary">Cut-off period</Text>
              <Select
                showSearch
                allowClear
                style={{ width: "100%", marginTop: 4 }}
                placeholder="Select a DTR cut-off"
                value={selectedCutoffId}
                onChange={setSelectedCutoffId}
                optionFilterProp="label"
                options={cutoffs.map((c) => ({
                  value: c._id,
                  label: `${c.DTR_Record_Name} · ${dayjs(c.DTR_Cut_Off?.start).format("MMM D")}–${dayjs(c.DTR_Cut_Off?.end).format("MMM D, YYYY")}`,
                }))}
              />
            </>
          ) : (
            <>
              <Text type="secondary">Date range</Text>
              <RangePicker style={{ width: "100%", marginTop: 4 }} value={manualRange} onChange={setManualRange} />
            </>
          )}
        </Col>
        <Col xs={24} sm={6}>
          <Space style={{ marginTop: 4 }}>
            <Button type="primary" icon={row ? <ReloadOutlined /> : <CalculatorOutlined />} loading={loading} onClick={handleCompute}>
              {row ? "Recompute" : "Compute"}
            </Button>
          </Space>
        </Col>
      </Row>

      {row ? (
        <>
          {meta?.biometric && !meta.biometric.hasData ? (
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 12 }}
              message="No biometric records found within the selected cut-off period."
              description="This employee will appear as absent. Verify that the cut-off matches an uploaded biometric data range."
            />
          ) : null}
          <PayrollDetailContent
            row={row}
            meta={meta}
            onEditDay={canProcess ? handleEditDay : undefined}
          />
        </>
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Select a cut-off and compute to view rendered hours & deductions." />
      )}
    </>
  );

  // Embedded: the same component rendered inline as a tab (Personnel ▸ Employee
  // Reports). Reusing it rather than rebuilding a second payroll view is the
  // point — the figures there are computed by the same server engine, so the
  // two screens cannot drift apart.
  if (embedded) {
    return (
      <div className="employee-payroll-embedded">
        {actions.length ? (
          <Space wrap style={{ marginBottom: 12, justifyContent: "flex-end", width: "100%" }}>
            {actions}
          </Space>
        ) : null}
        {body}
      </div>
    );
  }

  return (
    <Modal
      open={open}
      onCancel={onClose}
      width={1200}
      style={{ top: 20 }}
      classNames={{ body: "payroll-modal-body" }}
      styles={{ body: { maxHeight: "calc(100vh - 180px)", overflowY: "auto", overflowX: "hidden", paddingRight: 4 } }}
      title={
        <Space size={8} align="center">
          <CalculatorOutlined />
          <span style={{ fontWeight: 600 }}>Payroll — {employee?.name || ""}</span>
        </Space>
      }
      footer={[
        <Button key="close" onClick={onClose}>
          Close
        </Button>,
        ...actions,
      ]}
    >
      {body}
    </Modal>
  );
}
