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
  Modal,
  Form,
  Input,
  InputNumber,
  Divider,
} from "antd";
import {
  CalculatorOutlined,
  FileExcelOutlined,
  SaveOutlined,
  EyeOutlined,
  ReloadOutlined,
  WarningOutlined,
  PlusOutlined,
  DatabaseOutlined,
  FilterOutlined,
  ApartmentOutlined,
  TeamOutlined,
  IdcardOutlined,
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
  const { hasPermission, user } = useAuth();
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
  const [empTypeFilter, setEmpTypeFilter] = useState(null); // null | "Regular" | "COS"

  const [rows, setRows] = useState([]);
  const [meta, setMeta] = useState(null);
  const [computed, setComputed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const [detailRow, setDetailRow] = useState(null);
  const [detailOpen, setDetailOpen] = useState(false);

  // Custom payroll/deduction/adjustment columns (UI + data structure only; the
  // computation for these is intentionally NOT wired into net pay yet).
  const [customCols, setCustomCols] = useState([]); // { key, title, type }
  const [customVals, setCustomVals] = useState({}); // { [employeeId]: { [colKey]: amount } }
  const [colModalOpen, setColModalOpen] = useState(false);
  const [colForm] = Form.useForm();

  const addCustomColumn = async () => {
    let v;
    try {
      v = await colForm.validateFields();
    } catch {
      return;
    }
    const key = `custom_${Date.now()}`;
    setCustomCols((prev) => [...prev, { key, title: v.title.trim(), type: v.type }]);
    setColModalOpen(false);
    colForm.resetFields();
  };

  const removeCustomColumn = (key) => {
    setCustomCols((prev) => prev.filter((c) => c.key !== key));
    setCustomVals((prev) => {
      const next = { ...prev };
      for (const empId of Object.keys(next)) {
        if (next[empId]) delete next[empId][key];
      }
      return next;
    });
  };

  // Sum this employee's configured SSS deduction(s) from the computed row.
  const sssOf = (r) =>
    (r.deductions || [])
      .filter((d) => /sss/i.test(`${d.category || ""} ${d.name || ""}`))
      .reduce((s, d) => s + (d.appliedAmount || 0), 0);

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

  // COS employees are stored under a handful of non-"Regular" labels (e.g.
  // "Contract of Service"); treat anything not exactly "Regular" as COS,
  // matching the isCOS convention used elsewhere (e.g. GeneratePayslipModal).
  const matchesEmpType = (e) => {
    if (!empTypeFilter) return true;
    const isRegular = e.empType === "Regular";
    return empTypeFilter === "Regular" ? isRegular : !isRegular;
  };

  const employeeOptions = useMemo(
    () =>
      employees
        .filter((e) => !divisionFilter || e.division === divisionFilter)
        .filter((e) => !sectionFilter || e.sectionOrUnit === sectionFilter)
        .filter(matchesEmpType)
        .map((e) => ({ label: `${e.name}${e.empNo ? ` (${e.empNo})` : ""}`, value: e._id })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [employees, divisionFilter, sectionFilter, empTypeFilter]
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
        empType: empTypeFilter === "Regular" ? "Regular" : empTypeFilter === "COS" ? "Contract of Service" : undefined,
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
          empType: empTypeFilter === "Regular" ? "Regular" : empTypeFilter === "COS" ? "Contract of Service" : undefined,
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
    exportPayrollToExcel(rows, meta, {
      generatedBy: user?.name || user?.username,
      office: divisionFilter || undefined,
    });
    message.success("Payroll report exported.");
  };

  const openDetail = (row) => {
    setDetailRow(row);
    setDetailOpen(true);
  };

  const disabledCount = rows.filter((r) => r.disabled).length;

  // Dynamic custom columns (Premium / custom deduction / adjustment). Values are
  // entered per employee and held in local state only for now.
  const customColumns = customCols.map((col) => ({
    title: (
      <Tooltip title={`Remove "${col.title}"`}>
        <span
          style={{ cursor: canProcess ? "pointer" : "default" }}
          onClick={() => canProcess && removeCustomColumn(col.key)}
        >
          {col.title}
          <Text type="secondary" style={{ fontSize: 9, marginLeft: 4 }}>({col.type})</Text>
        </span>
      </Tooltip>
    ),
    key: col.key,
    width: 120,
    align: "right",
    render: (_, r) =>
      r.disabled ? (
        <Text type="secondary">—</Text>
      ) : (
        <InputNumber
          size="small"
          style={{ width: "100%" }}
          min={0}
          controls={false}
          value={customVals[r.employeeId]?.[col.key] ?? undefined}
          placeholder="0.00"
          formatter={(v) => (v === undefined || v === "" ? "" : `₱ ${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ","))}
          parser={(v) => (v || "").replace(/₱\s?|,/g, "")}
          onChange={(val) =>
            setCustomVals((prev) => ({
              ...prev,
              [r.employeeId]: { ...(prev[r.employeeId] || {}), [col.key]: val },
            }))
          }
        />
      ),
  }));

  const columns = [
    {
      title: "Employee Name",
      key: "employee",
      fixed: "left",
      width: 190,
      render: (_, r) => (
        <div style={{ whiteSpace: "normal" }}>
          <Text style={{ fontSize: 12 }}>{r.name}</Text>
          <br />
          <Text type="secondary" style={{ fontSize: 11 }}>{r.empNo || r.empId}</Text>
        </div>
      ),
    },
    {
      title: "Position / Designation",
      key: "position",
      width: 150,
      render: (_, r) => (
        <span style={{ fontSize: 11, whiteSpace: "normal", wordBreak: "break-word" }}>
          {r.position || r.designation || "—"}
        </span>
      ),
    },
    {
      title: "Type",
      key: "type",
      width: 90,
      render: (_, r) => <Tag style={{ fontSize: 10 }}>{r.empType || r.salaryType || "—"}</Tag>,
    },
    {
      title: "Payroll IDs",
      key: "ids",
      width: 150,
      render: (_, r) => (
        <div style={{ fontSize: 11, lineHeight: 1.5 }}>
          <div><Text type="secondary">TIN</Text> {r.tin || "—"}</div>
          <div><Text type="secondary">SSS</Text> {r.sss || "—"}</div>
        </div>
      ),
    },
    {
      title: "Monthly Rate",
      dataIndex: "monthlyRate",
      key: "monthlyRate",
      width: 110,
      align: "right",
      render: (v, r) => (r.disabled ? <Tag color="warning" style={{ fontSize: 10 }}>Not set</Tag> : <span style={{ fontSize: 12 }}>{peso(v)}</span>),
    },
    {
      title: "Cut-off Rate",
      dataIndex: "grossCutOffPay",
      key: "cutoffRate",
      width: 110,
      align: "right",
      render: (v, r) => (r.disabled ? "—" : <span style={{ fontSize: 12 }}>{peso(v)}</span>),
    },
    {
      title: "Absents",
      key: "absents",
      width: 112,
      align: "right",
      render: (_, r) =>
        r.disabled ? "—" : (
          <div style={{ fontSize: 11, lineHeight: 1.4 }}>
            <div>{r.absentDays || 0} day{(r.absentDays || 0) === 1 ? "" : "s"}</div>
            <Text type="danger">{peso(r.absenceDeduction || 0)}</Text>
          </div>
        ),
    },
    {
      title: "Late",
      key: "late",
      width: 112,
      align: "right",
      render: (_, r) =>
        r.disabled ? "—" : (
          <div style={{ fontSize: 11, lineHeight: 1.4 }}>
            <div>{Math.round(r.lateMinutes || 0)} mins</div>
            <Text type="danger">{peso(r.lateUndertimeDeduction || 0)}</Text>
          </div>
        ),
    },
    ...customColumns,
    {
      title: "Total Rate for Period",
      dataIndex: "totalRateForPeriod",
      key: "totalRate",
      width: 120,
      align: "right",
      render: (v, r) => (r.disabled ? "—" : <span style={{ fontSize: 12 }}>{peso(v ?? r.grossCutoffSalary)}</span>),
    },
    {
      title: "Tax",
      dataIndex: "taxAmount",
      key: "tax",
      width: 96,
      align: "right",
      render: (v, r) => (r.disabled ? "—" : <Text type="danger" style={{ fontSize: 12 }}>{peso(v || 0)}</Text>),
    },
    {
      title: "SSS",
      key: "sss",
      width: 96,
      align: "right",
      render: (_, r) => (r.disabled ? "—" : <Text type="danger" style={{ fontSize: 12 }}>{peso(sssOf(r))}</Text>),
    },
    {
      title: "Net Pay",
      dataIndex: "netPay",
      key: "net",
      width: 116,
      align: "right",
      fixed: "right",
      render: (v, r) =>
        r.disabled ? (
          <Tooltip title={r.reason}>
            <Tag icon={<WarningOutlined />} color="error" style={{ fontSize: 10 }}>No rate</Tag>
          </Tooltip>
        ) : (
          <Text strong style={{ color: "#3f8600", fontSize: 12 }}>{peso(v ?? r.netCutoffSalary)}</Text>
        ),
    },
    {
      title: "",
      key: "action",
      fixed: "right",
      width: 44,
      render: (_, r) => (
        <Tooltip title="View breakdown">
          <Button size="small" icon={<EyeOutlined />} onClick={() => openDetail(r)} />
        </Tooltip>
      ),
    },
  ];

  const summary = () => {
    if (!rows.length) return null;
    const active = rows.filter((r) => !r.disabled);
    const sum = (fn) => active.reduce((s, r) => s + (fn(r) || 0), 0);
    const totTotalRate = sum((r) => r.totalRateForPeriod ?? r.grossCutoffSalary);
    const totTax = sum((r) => r.taxAmount);
    const totSss = sum((r) => sssOf(r));
    const totNet = sum((r) => r.netPay ?? r.netCutoffSalary);
    // Columns before "Total Rate for Period": 8 fixed + N custom.
    const leadSpan = 8 + customCols.length;
    let idx = 0;
    return (
      <Table.Summary fixed>
        <Table.Summary.Row>
          <Table.Summary.Cell index={idx++} colSpan={leadSpan}>
            <Text strong style={{ fontSize: 12 }}>Totals ({active.length} employees)</Text>
          </Table.Summary.Cell>
          <Table.Summary.Cell index={idx++} align="right">
            <Text strong style={{ fontSize: 12 }}>{peso(totTotalRate)}</Text>
          </Table.Summary.Cell>
          <Table.Summary.Cell index={idx++} align="right">
            <Text strong type="danger" style={{ fontSize: 12 }}>{peso(totTax)}</Text>
          </Table.Summary.Cell>
          <Table.Summary.Cell index={idx++} align="right">
            <Text strong type="danger" style={{ fontSize: 12 }}>{peso(totSss)}</Text>
          </Table.Summary.Cell>
          <Table.Summary.Cell index={idx++} align="right">
            <Text strong style={{ color: "#3f8600", fontSize: 12 }}>{peso(totNet)}</Text>
          </Table.Summary.Cell>
          <Table.Summary.Cell index={idx++} />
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
        {/* ── Cut-off Source ── */}
        <div className="payroll-filters__section">
          <Space size={6} className="payroll-filters__section-title">
            <DatabaseOutlined />
            <Text strong style={{ fontSize: 12 }}>Cut-off Source</Text>
          </Space>
          <Row gutter={[8, 8]} align="bottom" style={{ marginTop: 6 }}>
            <Col xs={24} sm={9} md={7}>
              <Segmented
                block
                size="small"
                value={mode}
                onChange={setMode}
                options={[
                  { label: "DTR Record", value: "record" },
                  { label: "Manual", value: "manual" },
                ]}
              />
            </Col>
            {mode === "record" ? (
              <Col xs={24} sm={15} md={17}>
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
              <Col xs={24} sm={15} md={17}>
                <RangePicker
                  size="small"
                  style={{ width: "100%" }}
                  value={manualRange}
                  onChange={setManualRange}
                />
              </Col>
            )}
          </Row>
        </div>

        <Divider style={{ margin: "12px 0" }} />

        {/* ── Filters ── */}
        <div className="payroll-filters__section">
          <Space size={6} className="payroll-filters__section-title">
            <FilterOutlined />
            <Text strong style={{ fontSize: 12 }}>Filters</Text>
          </Space>
          <Row gutter={[8, 8]} style={{ marginTop: 6 }}>
            <Col xs={24} sm={12} md={8}>
              <Select
                mode="multiple"
                allowClear
                size="small"
                maxTagCount="responsive"
                style={{ width: "100%" }}
                placeholder={<><TeamOutlined /> Employees (optional)</>}
                value={empFilter}
                onChange={setEmpFilter}
                optionFilterProp="label"
                options={employeeOptions}
              />
            </Col>
            <Col xs={12} sm={6} md={5}>
              <Select
                allowClear
                size="small"
                style={{ width: "100%" }}
                placeholder={<><ApartmentOutlined /> Division</>}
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
            <Col xs={12} sm={6} md={5}>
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
            <Col xs={12} sm={6} md={3}>
              <Select
                allowClear
                size="small"
                style={{ width: "100%" }}
                placeholder={<><IdcardOutlined /> Type</>}
                value={empTypeFilter}
                onChange={setEmpTypeFilter}
                options={[
                  { value: "Regular", label: "Regular" },
                  { value: "COS", label: "COS" },
                ]}
              />
            </Col>
          </Row>
        </div>

        <Divider style={{ margin: "12px 0" }} />

        {/* ── Actions ── */}
        <div className="payroll-filters__section">
          <Space size={6} className="payroll-filters__section-title">
            <CalculatorOutlined />
            <Text strong style={{ fontSize: 12 }}>Actions</Text>
          </Space>
          <div style={{ marginTop: 6 }}>
            <Space size={6} wrap>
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
                <Button
                  size="small"
                  color="green"
                  variant="solid"
                  icon={<FileExcelOutlined />}
                  disabled={!rows.length}
                  onClick={handleExport}
                >
                  Export
                </Button>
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
                    <Button
                      size="small"
                      color="orange"
                      variant="solid"
                      icon={<SaveOutlined />}
                      loading={saving}
                      disabled={!rows.length}
                    >
                      Save
                    </Button>
                  </Tooltip>
                </Popconfirm>
              )}
              {computed && (
                <Tooltip title="Recompute">
                  <Button size="small" icon={<ReloadOutlined />} onClick={handleCompute} disabled={loading} />
                </Tooltip>
              )}
              {canProcess && computed && (
                <Tooltip title="Add a custom payroll / deduction / adjustment column">
                  <Button size="small" icon={<PlusOutlined />} onClick={() => setColModalOpen(true)}>
                    Add Column
                  </Button>
                </Tooltip>
              )}
            </Space>
          </div>
        </div>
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
            bordered
            sticky
            className="payroll-summary-table payroll-page-table payroll-worksheet"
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

      {/* Add custom payroll column (Premium / deduction / adjustment) */}
      <Modal
        title="Add Payroll Column"
        open={colModalOpen}
        onOk={addCustomColumn}
        onCancel={() => setColModalOpen(false)}
        okText="Add Column"
        width={420}
      >
        <Form form={colForm} layout="vertical" size="small">
          <Form.Item
            name="title"
            label="Column name"
            rules={[{ required: true, message: "Enter a column name" }]}
          >
            <Input placeholder="e.g. Premium, Cash Advance, Adjustment" allowClear />
          </Form.Item>
          <Form.Item name="type" label="Column type" initialValue="deduction">
            <Select
              options={[
                { label: "Premium", value: "premium" },
                { label: "Deduction", value: "deduction" },
                { label: "Adjustment", value: "adjustment" },
              ]}
            />
          </Form.Item>
          <Text type="secondary" style={{ fontSize: 12 }}>
            You can enter an amount per employee. The computation for custom columns
            will be wired into net pay later.
          </Text>
        </Form>
      </Modal>
    </div>
  );
}