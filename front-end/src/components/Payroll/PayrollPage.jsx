import { useEffect, useMemo, useState } from "react";
import {
  Card,
  Row,
  Col,
  Select,
  DatePicker,
  Button,
  Table,
  Tag,
  Space,
  Typography,
  Empty,
  Alert,
  Popconfirm,
  Tooltip,
  Segmented,
} from "antd";
import {
  CalculatorOutlined,
  FileExcelOutlined,
  SaveOutlined,
  EyeOutlined,
  ReloadOutlined,
  WarningOutlined,
  StopOutlined,
  ClockCircleOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";

import useNotify from "../../hooks/useNotify";
import useAuth from "../../hooks/useAuth";
import { previewPayroll, savePayroll, getCutoffs, getNationalHolidaysForRange } from "../../api/payrollAPI";
import { getEmployees } from "../../api/employeeAPI";
import { minutesToHM, peso, exportPayrollToExcel } from "../../../utils/exportPayroll";
import PayrollDetailModal from "./PayrollDetailModal";
import "./payroll.css";

const { Title, Text } = Typography;
const { RangePicker } = DatePicker;

const asArray = (data) => (Array.isArray(data) ? data : data?.data || []);

/**
 * Generate a compact acronym from a long office/division/section name.
 * Only called for display; the full name is always kept in the tooltip.
 */
const toAcronym = (str) => {
  if (!str) return str;
  const stopWords = new Set(["and", "of", "the", "for", "in", "at", "to", "a", "an"]);
  const acronym = str
    .replace(/[&]/g, "and")
    .replace(/[^a-zA-Z\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w && !stopWords.has(w.toLowerCase()))
    .map((w) => w[0].toUpperCase())
    .join("");
  // Only shorten if it actually saves space
  return acronym.length >= 2 && acronym.length < str.length ? acronym : str;
};

export default function PayrollPage({ embedded = false }) {
  const { message } = useNotify();
  const { hasPermission } = useAuth();
  const canProcess = hasPermission ? hasPermission(["canProcessDTR"]) : false;

  const [cutoffs, setCutoffs] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [initLoading, setInitLoading] = useState(true);

  const [mode, setMode] = useState("record"); // record | manual
  const [selectedCutoffId, setSelectedCutoffId] = useState(null);
  const [manualRange, setManualRange] = useState(null);
  const [empFilter, setEmpFilter] = useState([]);
  const [divisionFilter, setDivisionFilter] = useState(null);
  const [sectionFilter, setSectionFilter] = useState(null);

  const [rows, setRows] = useState([]);
  const [meta, setMeta] = useState(null);
  const [computed, setComputed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const [detailRow, setDetailRow] = useState(null);
  const [detailOpen, setDetailOpen] = useState(false);

  useEffect(() => {
    (async () => {
      setInitLoading(true);
      try {
        const [cRes, eRes] = await Promise.all([getCutoffs(), getEmployees()]);
        const list = asArray(cRes)
          .filter((r) => !r.hiddenFromDropdown)
          .sort(
            (a, b) =>
              new Date(b?.DTR_Cut_Off?.start || 0) - new Date(a?.DTR_Cut_Off?.start || 0)
          );
        setCutoffs(list);
        setEmployees(asArray(eRes.data ?? eRes));
      } catch {
        message.error("Failed to load cut-offs / employees");
      } finally {
        setInitLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const divisions = useMemo(
    () => [...new Set(employees.map((e) => e.division).filter(Boolean))].sort(),
    [employees]
  );
  const sections = useMemo(
    () =>
      [...new Set(employees
        .filter((e) => !divisionFilter || e.division === divisionFilter)
        .map((e) => e.sectionOrUnit)
        .filter(Boolean))].sort(),
    [employees, divisionFilter]
  );

  const employeeOptions = useMemo(
    () =>
      employees
        .filter((e) => !divisionFilter || e.division === divisionFilter)
        .filter((e) => !sectionFilter || e.sectionOrUnit === sectionFilter)
        .map((e) => ({ label: `${e.name}${e.empNo ? ` (${e.empNo})` : ""}`, value: e._id })),
    [employees, divisionFilter, sectionFilter]
  );

  const buildCutoffPayload = () => {
    if (mode === "record") {
      if (!selectedCutoffId) return null;
      return { dtrDataId: selectedCutoffId };
    }
    if (!manualRange || !manualRange[0] || !manualRange[1]) return null;
    return {
      cutoffStart: manualRange[0].startOf("day").toISOString(),
      cutoffEnd: manualRange[1].endOf("day").toISOString(),
    };
  };

  // Resolve the [start, end] of the currently selected cut-off for holiday lookup.
  const getCutoffRange = () => {
    if (mode === "record") {
      const rec = cutoffs.find((c) => c._id === selectedCutoffId);
      if (!rec?.DTR_Cut_Off) return null;
      return [rec.DTR_Cut_Off.start, rec.DTR_Cut_Off.end];
    }
    if (manualRange?.[0] && manualRange?.[1]) return [manualRange[0], manualRange[1]];
    return null;
  };

  const withNationalHolidays = async (payload) => {
    const range = getCutoffRange();
    if (!range) return payload;
    const nationalHolidays = await getNationalHolidaysForRange(range[0], range[1]);
    return { ...payload, nationalHolidays };
  };

  const handleCompute = async () => {
    const cutoffPayload = buildCutoffPayload();
    if (!cutoffPayload) {
      message.warning("Please select a cut-off period first.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const payload = await withNationalHolidays({
        ...cutoffPayload,
        employeeIds: empFilter,
        division: divisionFilter || undefined,
        sectionOrUnit: sectionFilter || undefined,
      });
      const res = await previewPayroll(payload);
      setRows(res.rows || []);
      setMeta(res.meta || null);
      setComputed(true);
      if (!res.rows?.length) message.info("No employees matched the selected filters.");
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to compute payroll.");
      setRows([]);
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    const cutoffPayload = buildCutoffPayload();
    if (!cutoffPayload) return;
    setSaving(true);
    try {
      const res = await savePayroll(
        await withNationalHolidays({
          ...cutoffPayload,
          employeeIds: empFilter,
          division: divisionFilter || undefined,
          sectionOrUnit: sectionFilter || undefined,
        })
      );
      const skipped = res.skipped?.length || 0;
      message.success(
        `Saved ${res.savedCount} computation(s)${skipped ? `, skipped ${skipped} (no salary rate)` : ""}.`
      );
    } catch (err) {
      message.error(err?.response?.data?.message || "Failed to save computations.");
    } finally {
      setSaving(false);
    }
  };

  const handleExport = () => {
    if (!rows.length) return;
    exportPayrollToExcel(rows, meta);
    message.success("Payroll report exported.");
  };

  const openDetail = (row) => {
    setDetailRow(row);
    setDetailOpen(true);
  };

  const disabledCount = rows.filter((r) => r.disabled).length;

  const columns = [
    {
      title: "Employee",
      key: "employee",
      fixed: "left",
      width: 200,
      render: (_, r) => (
        <div>
          <Text strong style={{ fontSize: 12 }}>{r.name}</Text>
          <br />
          <Text type="secondary" style={{ fontSize: 11 }}>
            {r.empNo || r.empId}
          </Text>
        </div>
      ),
    },
    {
      title: "Office",
      key: "office",
      width: 110,
      render: (_, r) => {
        const sec = toAcronym(r.sectionOrUnit);
        const div = toAcronym(r.division);
        return (
          <div style={{ fontSize: 11 }}>
            {sec ? <Tooltip title={r.sectionOrUnit}><div>{sec}</div></Tooltip> : null}
            {div ? <Tooltip title={r.division}><Text type="secondary" style={{ fontSize: 10 }}>{div}</Text></Tooltip> : null}
          </div>
        );
      },
    },
    { title: "Type", dataIndex: "salaryType", key: "salaryType", width: 60, render: (v) => <span style={{ fontSize: 11 }}>{v || "—"}</span> },
    {
      title: "Monthly Rate",
      dataIndex: "monthlyRate",
      key: "monthlyRate",
      width: 110,
      align: "right",
      render: (v, r) => (r.disabled ? <Tag color="warning" style={{ fontSize: 10 }}>Not set</Tag> : <span style={{ fontSize: 12 }}>{peso(v)}</span>),
    },
    { title: "Days", dataIndex: "numWorkingDays", key: "numWorkingDays", width: 48, align: "center", render: (v) => <span style={{ fontSize: 12 }}>{v}</span> },
    { title: "Rendered", dataIndex: "totalRenderedMinutes", key: "rendered", width: 82, align: "right", render: (m) => <span style={{ fontSize: 12 }}>{minutesToHM(m)}</span> },
    {
      title: "Deduction",
      dataIndex: "totalDeductionMinutes",
      key: "deduction",
      width: 88,
      align: "right",
      render: (m) => (m > 0 ? <Text type="danger" style={{ fontSize: 12 }}>{minutesToHM(m)}</Text> : <span style={{ fontSize: 12 }}>{minutesToHM(m)}</span>),
    },
    {
      title: "Issues",
      key: "issues",
      width: 80,
      align: "center",
      render: (_, r) => {
        const absent = r.absentDays || 0;
        const late = Math.round((r.lateMinutes || 0));
        if (!absent && !late) return <Text type="secondary" style={{ fontSize: 11 }}>None</Text>;
        return (
          <div className="issues-cell" style={{ fontSize: 11, lineHeight: 1.5 }}>
            {absent > 0 && (
              <Tooltip title="Absent days"><div><StopOutlined style={{ color: "#cf1322" }} /> {absent}</div></Tooltip>
            )}
            {late > 0 && (
              <Tooltip title="Late (minutes)"><div><ClockCircleOutlined style={{ color: "#faad14" }} /> {late}m</div></Tooltip>
            )}
          </div>
        );
      },
    },
    {
      title: "Pay",
      key: "pay",
      width: 118,
      align: "right",
      render: (_, r) => {
        if (r.disabled) return <Text type="secondary" style={{ fontSize: 11 }}>—</Text>;
        return (
          <div className="pay-cell" style={{ fontSize: 11, lineHeight: 1.5 }}>
            <Tooltip title="Gross cut-off pay">
              <div><Text type="secondary">G</Text> {peso(r.grossCutoffSalary ?? r.earnedGross)}</div>
            </Tooltip>
            <Tooltip title="Net cut-off pay">
              <div><Text style={{ color: "#3f8600" }}>N</Text> <Text strong style={{ color: "#3f8600" }}>{peso(r.netPay ?? r.netCutoffSalary)}</Text></div>
            </Tooltip>
          </div>
        );
      },
    },
    {
      title: "Status",
      key: "status",
      width: 90,
      render: (_, r) =>
        r.disabled ? (
          <Tooltip title={r.reason}>
            <Tag icon={<WarningOutlined />} color="error" style={{ fontSize: 10 }}>No rate</Tag>
          </Tooltip>
        ) : (
          <Tag color="success" style={{ fontSize: 10 }}>Ready</Tag>
        ),
    },
    {
      title: "",
      key: "action",
      fixed: "right",
      width: 42,
      render: (_, r) => (
        <Tooltip title="View breakdown">
          <Button size="small" icon={<EyeOutlined />} onClick={() => openDetail(r)} />
        </Tooltip>
      ),
    },
  ];

  const summary = () => {
    if (!rows.length) return null;
    const totNet = rows.reduce((s, r) => s + (r.netPay ?? r.netCutoffSalary ?? 0), 0);
    const totDed = rows.reduce((s, r) => s + (r.totalDeductionMinutes || 0), 0);
    return (
      <Table.Summary fixed>
        <Table.Summary.Row>
          <Table.Summary.Cell index={0} colSpan={6}>
            <Text strong style={{ fontSize: 12 }}>Totals ({rows.length} employees)</Text>
          </Table.Summary.Cell>
          <Table.Summary.Cell index={6} align="right">
            <Text strong type="danger" style={{ fontSize: 12 }}>{minutesToHM(totDed)}</Text>
          </Table.Summary.Cell>
          <Table.Summary.Cell index={7} />
          <Table.Summary.Cell index={8} align="right">
            <Text strong style={{ color: "#3f8600", fontSize: 12 }}>{peso(totNet)}</Text>
          </Table.Summary.Cell>
          <Table.Summary.Cell index={9} colSpan={2} />
        </Table.Summary.Row>
      </Table.Summary>
    );
  };

  return (
    <div className="payroll-page">
      {!embedded && (
        <div className="payroll-page__header">
          <Space align="center">
            <CalculatorOutlined style={{ fontSize: 22 }} />
            <Title level={4} style={{ margin: 0 }}>Payroll</Title>
          </Space>
          <Text type="secondary">
            Compute rendered hours and cut-off deductions from biometric DTR records, salary data,
            trainings and holidays.
          </Text>
        </div>
      )}

      <Card size="small" className="payroll-filters" style={{ marginBottom: 16 }}>
        <Row gutter={[8, 8]} align="bottom">
          <Col xs={24} sm={10} md={7}>
            <Text type="secondary" style={{ fontSize: 11 }}>Cut-off source</Text>
            <Segmented
              block
              size="small"
              style={{ marginTop: 4 }}
              value={mode}
              onChange={setMode}
              options={[
                { label: "DTR Record", value: "record" },
                { label: "Manual", value: "manual" },
              ]}
            />
          </Col>
          {mode === "record" ? (
            <Col xs={24} sm={14} md={9}>
              <Select
                showSearch
                allowClear
                loading={initLoading}
                size="small"
                style={{ width: "100%" }}
                placeholder="Select a DTR cut-off"
                value={selectedCutoffId}
                onChange={setSelectedCutoffId}
                optionFilterProp="label"
                options={cutoffs.map((c) => ({
                  value: c._id,
                  label: `${c.DTR_Record_Name} · ${dayjs(c.DTR_Cut_Off?.start).format("MMM D")}–${dayjs(
                    c.DTR_Cut_Off?.end
                  ).format("MMM D, YYYY")}`,
                }))}
              />
            </Col>
          ) : (
            <Col xs={24} sm={14} md={9}>
              <RangePicker
                size="small"
                style={{ width: "100%" }}
                value={manualRange}
                onChange={setManualRange}
              />
            </Col>
          )}
          <Col xs={24} sm={14} md={8}>
            <Select
              mode="multiple"
              allowClear
              size="small"
              maxTagCount="responsive"
              style={{ width: "100%" }}
              placeholder="Employees (optional)"
              value={empFilter}
              onChange={setEmpFilter}
              optionFilterProp="label"
              options={employeeOptions}
            />
          </Col>
          <Col xs={12} sm={8} md={5}>
            <Select
              allowClear
              size="small"
              style={{ width: "100%" }}
              placeholder="Division"
              value={divisionFilter}
              onChange={(v) => {
                setDivisionFilter(v);
                setSectionFilter(null);
              }}
              options={divisions.map((d) => ({
                value: d,
                label: (
                  <Tooltip title={d}>
                    <span>{toAcronym(d)}</span>
                  </Tooltip>
                ),
              }))}
            />
          </Col>
          <Col xs={12} sm={8} md={5}>
            <Select
              allowClear
              size="small"
              style={{ width: "100%" }}
              placeholder="Section"
              value={sectionFilter}
              onChange={setSectionFilter}
              options={sections.map((s) => ({
                value: s,
                label: (
                  <Tooltip title={s}>
                    <span>{toAcronym(s)}</span>
                  </Tooltip>
                ),
              }))}
            />
          </Col>
          <Col xs={24} md={6}>
            <Space size={4} wrap>
              <Tooltip title="Compute payroll">
                <Button
                  type="primary"
                  size="small"
                  icon={<CalculatorOutlined />}
                  loading={loading}
                  onClick={handleCompute}
                >
                  Compute
                </Button>
              </Tooltip>
              <Tooltip title="Export payroll report">
                <Button size="small" icon={<FileExcelOutlined />} disabled={!rows.length} onClick={handleExport} />
              </Tooltip>
              {canProcess && (
                <Popconfirm
                  title="Save payroll computations?"
                  description="Employees without a salary rate will be skipped."
                  okText="Save"
                  disabled={!rows.length || saving}
                  onConfirm={handleSave}
                >
                  <Tooltip title="Save computations to database">
                    <Button size="small" icon={<SaveOutlined />} loading={saving} disabled={!rows.length} />
                  </Tooltip>
                </Popconfirm>
              )}
              {computed && (
                <Tooltip title="Recompute">
                  <Button size="small" icon={<ReloadOutlined />} onClick={handleCompute} disabled={loading} />
                </Tooltip>
              )}
            </Space>
          </Col>
        </Row>
      </Card>

      {error && (
        <Alert type="error" showIcon closable message={error} style={{ marginBottom: 12 }} onClose={() => setError(null)} />
      )}
      {disabledCount > 0 && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message={`${disabledCount} employee(s) have no encoded monthly rate — payroll computation is disabled for them.`}
        />
      )}
      {computed && meta?.biometric && !meta.biometric.hasData && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message="No biometric records found within the selected cut-off period."
          description="Employees will appear as absent. Verify that the selected cut-off matches an uploaded biometric data range."
        />
      )}

      {!computed ? (
        <Card>
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="Select a cut-off and press Compute Payroll to begin."
          />
        </Card>
      ) : (
        <Card size="small">
          <Table
            rowKey={(r) => r.employeeId}
            columns={columns}
            dataSource={rows}
            loading={loading}
            size="small"
            className="payroll-summary-table payroll-page-table"
            scroll={{ x: "max-content" }}
            pagination={{ pageSize: 20, showSizeChanger: true, size: "small" }}
            rowClassName={(r) => (r.disabled ? "payroll-row--disabled" : "")}
            summary={summary}
            locale={{ emptyText: <Empty description="No payroll rows." /> }}
          />
        </Card>
      )}

      <PayrollDetailModal
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        row={detailRow}
        meta={meta}
      />
    </div>
  );
}