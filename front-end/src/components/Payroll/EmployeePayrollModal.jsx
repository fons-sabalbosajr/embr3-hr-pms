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
 * Payroll modal for a single employee, launched from the Employee Profile table.
 */
export default function EmployeePayrollModal({ open, onClose, employee }) {
  const { message } = useNotify();
  const { hasPermission } = useAuth();
  const canProcess = hasPermission ? hasPermission(["canProcessDTR"]) : false;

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
    if (!open) return;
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
  }, [open]);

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
      ].filter(Boolean)}
    >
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
          <PayrollDetailContent row={row} meta={meta} />
        </>
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Select a cut-off and compute to view rendered hours & deductions." />
      )}
    </Modal>
  );
}
