import React, { useEffect, useMemo, useState } from "react";
import {
  Table,
  Button,
  Modal,
  Form,
  Input,
  Select,
  InputNumber,
  Radio,
  Space,
  Tag,
  Switch,
  DatePicker,
  Typography,
  Upload,
} from "antd";
import {
  PlusOutlined,
  EditOutlined,
  DeleteOutlined,
  UploadOutlined,
  DownloadOutlined,
  InboxOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import axiosInstance from "../../api/axiosInstance.js";
import { swalSuccess, swalError, swalConfirm } from "../../utils/swalHelper";
import useDemoMode from "../../hooks/useDemoMode";

const { Option } = Select;

/**
 * The upload contract, in one place: it drives the on-screen format guide, the
 * downloadable template, and the header matcher, so the three can never drift
 * apart and tell the user three different things.
 */
const UPLOAD_COLUMNS = [
  { key: "empId", header: "Employee ID", required: true, accepts: "Must match an active employee", example: "03-1176" },
  { key: "name", header: "Deduction Name", required: true, accepts: "Free text", example: "SSS Contribution" },
  { key: "category", header: "Category", required: false, accepts: "SSS · PhilHealth · Pag-IBIG · Tax · Loan · Other", example: "SSS" },
  { key: "calculationType", header: "Computation", required: false, accepts: "fixed · percentage", example: "fixed" },
  { key: "amount", header: "Amount", required: false, accepts: "Number — when Computation is fixed", example: "550" },
  { key: "percentage", header: "Percentage", required: false, accepts: "0–100 — when Computation is percentage", example: "" },
  { key: "cutoffApplication", header: "Deduct On", required: false, accepts: "every · first · second", example: "first" },
  { key: "effectiveDate", header: "Effective Date", required: false, accepts: "YYYY-MM-DD", example: "2026-01-01" },
  { key: "active", header: "Active", required: false, accepts: "TRUE · FALSE", example: "TRUE" },
  { key: "remarks", header: "Remarks", required: false, accepts: "Free text", example: "" },
];

/** Headers are matched loosely so "Employee ID", "employee_id" and "EMPLOYEEID" all land. */
const normalizeHeader = (h) => String(h || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const HEADER_LOOKUP = UPLOAD_COLUMNS.reduce((acc, c) => {
  acc[normalizeHeader(c.header)] = c.key;
  acc[normalizeHeader(c.key)] = c.key;
  return acc;
}, {});

const parseBoolean = (v, fallback = true) => {
  if (v === undefined || v === null || v === "") return fallback;
  const s = String(v).trim().toLowerCase();
  if (["true", "yes", "y", "1", "active"].includes(s)) return true;
  if (["false", "no", "n", "0", "inactive"].includes(s)) return false;
  return fallback;
};

const CATEGORIES = ["SSS", "PhilHealth", "Pag-IBIG", "Tax", "Loan", "Other"];

/** Normalise one spreadsheet row and report what is wrong with it, if anything. */
const normalizeUploadRow = (raw, rowNo) => {
  const row = { __row: rowNo };
  for (const [header, value] of Object.entries(raw)) {
    const key = HEADER_LOOKUP[normalizeHeader(header)];
    if (key) row[key] = typeof value === "string" ? value.trim() : value;
  }

  const problems = [];
  if (!row.empId) problems.push("Employee ID is required");
  if (!row.name) problems.push("Deduction Name is required");

  const calc = String(row.calculationType || "fixed").toLowerCase();
  if (!["fixed", "percentage"].includes(calc)) {
    problems.push(`Computation must be "fixed" or "percentage"`);
  }
  row.calculationType = ["fixed", "percentage"].includes(calc) ? calc : "fixed";

  if (row.calculationType === "percentage") {
    const p = Number(row.percentage);
    if (!Number.isFinite(p) || p < 0 || p > 100) problems.push("Percentage must be 0–100");
    row.percentage = Number.isFinite(p) ? p : 0;
    row.amount = 0;
  } else {
    const a = Number(row.amount);
    if (!Number.isFinite(a) || a < 0) problems.push("Amount must be a number of 0 or more");
    row.amount = Number.isFinite(a) ? a : 0;
    row.percentage = 0;
  }

  const cut = String(row.cutoffApplication || "every").toLowerCase();
  if (!["every", "first", "second"].includes(cut)) {
    problems.push(`Deduct On must be "every", "first" or "second"`);
  }
  row.cutoffApplication = ["every", "first", "second"].includes(cut) ? cut : "every";

  if (row.category) {
    const match = CATEGORIES.find(
      (c) => c.toLowerCase() === String(row.category).toLowerCase()
    );
    // An unknown category is not worth failing a row over — payroll treats
    // anything it doesn't recognise as "Other" anyway.
    row.category = match || "Other";
  } else {
    row.category = "Other";
  }

  if (row.effectiveDate) {
    // Excel hands back a Date for date-formatted cells and a string otherwise.
    const d = row.effectiveDate instanceof Date ? dayjs(row.effectiveDate) : dayjs(String(row.effectiveDate));
    if (!d.isValid()) problems.push("Effective Date must be YYYY-MM-DD");
    row.effectiveDate = d.isValid() ? d.format("YYYY-MM-DD") : null;
  } else {
    row.effectiveDate = null;
  }

  row.active = parseBoolean(row.active, true);
  row.empId = row.empId ? String(row.empId).trim() : "";
  row.remarks = row.remarks ? String(row.remarks) : "";
  row.__problems = problems;
  return row;
};

/**
 * Per-employee deduction manager for one employee type (COS or Regular).
 * Configurable SSS / tax / custom deductions per employee. Kept separate from
 * the global deduction catalog and from the other employee type's table.
 */
export default function EmployeeDeductionsPanel({ employeeType }) {
  const { readOnly, isDemoActive, isDemoUser } = useDemoMode();
  const disabled = readOnly && isDemoActive && isDemoUser;

  const [rows, setRows] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form] = Form.useForm();

  // ── Spreadsheet upload ──────────────────────────────────────────────────
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadRows, setUploadRows] = useState([]);
  const [uploadFileName, setUploadFileName] = useState("");
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadErrors, setUploadErrors] = useState([]);

  const validUploadRows = useMemo(
    () => uploadRows.filter((r) => !r.__problems.length),
    [uploadRows],
  );

  const resetUpload = () => {
    setUploadRows([]);
    setUploadFileName("");
    setUploadErrors([]);
  };

  /** Build and download a template workbook with the headers and one example row. */
  const downloadTemplate = async () => {
    try {
      const XLSX = await import("xlsx");
      const headers = UPLOAD_COLUMNS.map((c) => c.header);
      const example = UPLOAD_COLUMNS.map((c) => c.example);
      const ws = XLSX.utils.aoa_to_sheet([headers, example]);
      ws["!cols"] = UPLOAD_COLUMNS.map((c) => ({ wch: Math.max(14, c.header.length + 2) }));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Deductions");
      XLSX.writeFile(wb, `${employeeType.replace(/\s+/g, "-").toLowerCase()}-deductions-template.xlsx`);
    } catch {
      swalError("Could not generate the template file.");
    }
  };

  /** Parse a dropped .xlsx/.xls/.csv into validated rows. Returns false so antd never uploads it. */
  const handleFile = async (file) => {
    try {
      const XLSX = await import("xlsx");
      const buf = await file.arrayBuffer();
      // cellDates keeps date cells as Date objects rather than Excel serials.
      const wb = XLSX.read(buf, { type: "array", cellDates: true });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      if (!sheet) {
        swalError("That file has no readable sheet.");
        return false;
      }
      const raw = XLSX.utils.sheet_to_json(sheet, { defval: "" });
      if (!raw.length) {
        swalError("That file has no data rows.");
        return false;
      }
      // +2: row 1 is the header, and spreadsheet rows are 1-based.
      const parsed = raw.map((r, i) => normalizeUploadRow(r, i + 2));
      setUploadRows(parsed);
      setUploadFileName(file.name);
      setUploadErrors([]);
    } catch {
      swalError("Could not read that file. Use the template as a starting point.");
    }
    return false;
  };

  const handleImport = async () => {
    if (!validUploadRows.length) return;
    setUploadBusy(true);
    try {
      const { data } = await axiosInstance.post("/employee-deductions/bulk", {
        employeeType,
        rows: validUploadRows,
      });
      const created = data?.created || 0;
      const serverErrors = data?.errors || [];
      setUploadErrors(serverErrors);

      if (created) {
        swalSuccess(
          serverErrors.length
            ? `Imported ${created} deduction(s). ${serverErrors.length} row(s) were rejected.`
            : `Imported ${created} deduction(s).`,
        );
        fetchRows();
      }
      if (!serverErrors.length) {
        setUploadOpen(false);
        resetUpload();
      } else if (!created) {
        swalError("No rows could be imported. See the reasons listed.");
      }
    } catch (err) {
      swalError(err?.response?.data?.message || "Failed to import deductions.");
    } finally {
      setUploadBusy(false);
    }
  };

  const fetchRows = async () => {
    setLoading(true);
    try {
      const { data } = await axiosInstance.get("/employee-deductions", {
        params: { employeeType },
      });
      setRows(data?.data || []);
    } catch {
      swalError("Failed to load employee deductions.");
    } finally {
      setLoading(false);
    }
  };

  const fetchEmployees = async () => {
    try {
      const { data } = await axiosInstance.get("/employees");
      const list = Array.isArray(data) ? data : data?.data || [];
      setEmployees(list.filter((e) => e.empType === employeeType && !e.isResigned));
    } catch {
      /* non-fatal */
    }
  };

  useEffect(() => {
    fetchRows();
    fetchEmployees();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employeeType]);

  const openAdd = () => {
    setEditing(null);
    form.resetFields();
    form.setFieldsValue({ calculationType: "fixed", active: true, category: "SSS" });
    setModalOpen(true);
  };

  const openEdit = (record) => {
    setEditing(record);
    form.setFieldsValue({
      ...record,
      effectiveDate: record.effectiveDate ? dayjs(record.effectiveDate) : null,
    });
    setModalOpen(true);
  };

  const handleDelete = async (id) => {
    try {
      await axiosInstance.delete(`/employee-deductions/${id}`);
      swalSuccess("Deduction removed.");
      fetchRows();
    } catch {
      swalError("Failed to delete deduction.");
    }
  };

  const handleOk = async () => {
    let values;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    const payload = {
      ...values,
      employeeType,
      effectiveDate:
        values.effectiveDate && dayjs(values.effectiveDate).isValid()
          ? dayjs(values.effectiveDate).toISOString()
          : undefined,
    };
    try {
      if (editing) {
        await axiosInstance.put(`/employee-deductions/${editing._id}`, payload);
        swalSuccess("Deduction updated.");
      } else {
        await axiosInstance.post("/employee-deductions", payload);
        swalSuccess("Deduction added.");
      }
      setModalOpen(false);
      form.resetFields();
      fetchRows();
    } catch (err) {
      swalError(err?.response?.data?.message || "Failed to save deduction.");
    }
  };

  const employeeOptions = useMemo(
    () =>
      employees.map((e) => ({
        value: e._id,
        label: `${e.name}${e.empNo ? ` (${e.empNo})` : ""}`,
      })),
    [employees],
  );

  const columns = [
    {
      title: "Employee",
      dataIndex: "employeeName",
      key: "employeeName",
      render: (v, r) => (
        <span style={{ fontSize: 12 }}>
          {v || r.empId}
          {r.empId ? <Typography.Text type="secondary" style={{ fontSize: 11 }}> · {r.empId}</Typography.Text> : null}
        </span>
      ),
    },
    { title: "Deduction", dataIndex: "name", key: "name", render: (v) => <span style={{ fontSize: 12 }}>{v}</span> },
    {
      title: "Category",
      dataIndex: "category",
      key: "category",
      render: (v) => <Tag style={{ fontSize: 11 }}>{v || "Other"}</Tag>,
    },
    {
      title: "Amount / Rate",
      key: "amount",
      align: "right",
      render: (_, r) =>
        r.calculationType === "percentage" ? (
          <span style={{ fontSize: 12 }}>{Number(r.percentage || 0)}% of gross</span>
        ) : (
          <span style={{ fontSize: 12 }}>₱{Number(r.amount || 0).toLocaleString()}</span>
        ),
    },
    {
      // Which cut-off the amount comes off. A once-a-month contribution set to
      // "Every cut-off" would be collected twice, so this is worth seeing in the
      // list rather than only inside the edit form.
      title: "Deduct on",
      dataIndex: "cutoffApplication",
      key: "cutoffApplication",
      render: (v) => {
        const meta = {
          first: { label: "1st cut-off", color: "blue" },
          second: { label: "2nd cut-off", color: "purple" },
        }[v];
        return meta ? (
          <Tag color={meta.color} style={{ fontSize: 10 }}>{meta.label}</Tag>
        ) : (
          <Tag style={{ fontSize: 10 }}>Every cut-off</Tag>
        );
      },
    },
    {
      title: "Effective",
      dataIndex: "effectiveDate",
      key: "effectiveDate",
      render: (v) => <span style={{ fontSize: 11 }}>{v ? dayjs(v).format("MMM D, YYYY") : "—"}</span>,
    },
    {
      title: "Status",
      dataIndex: "active",
      key: "active",
      render: (v) =>
        v === false ? (
          <Tag color="default" style={{ fontSize: 10 }}>Inactive</Tag>
        ) : (
          <Tag color="green" style={{ fontSize: 10 }}>Active</Tag>
        ),
    },
    {
      title: "Actions",
      key: "actions",
      render: (_, r) => (
        <Space size={4}>
          <Button size="small" icon={<EditOutlined />} onClick={() => openEdit(r)} disabled={disabled}>
            Edit
          </Button>
          <Button
            size="small"
            danger
            icon={<DeleteOutlined />}
            disabled={disabled}
            onClick={async () => {
              const res = await swalConfirm({
                title: "Delete this deduction?",
                text: "This action cannot be undone.",
                confirmText: "Yes",
                cancelText: "No",
                dangerMode: true,
              });
              if (res.isConfirmed) handleDelete(r._id);
            }}
          >
            Delete
          </Button>
        </Space>
      ),
    },
  ];

  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
        <Space>
          <Tag color="blue" style={{ fontSize: 11 }}>Total: {rows.length}</Tag>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            Per-employee deductions for {employeeType} staff (e.g. individual SSS).
          </Typography.Text>
        </Space>
        <Space size={8}>
          <Button
            size="small"
            icon={<UploadOutlined />}
            onClick={() => setUploadOpen(true)}
            disabled={disabled}
          >
            Upload List
          </Button>
          <Button type="primary" size="small" icon={<PlusOutlined />} onClick={openAdd} disabled={disabled}>
            New Deduction
          </Button>
        </Space>
      </div>
      <Table
        columns={columns}
        dataSource={rows}
        loading={loading}
        rowKey="_id"
        size="small"
        className="compact-table"
        scroll={{ x: "max-content" }}
        locale={{ emptyText: `No deductions configured for ${employeeType} employees yet.` }}
        pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [5, 10, 20, 50] }}
      />

      <Modal
        title={editing ? "Edit Employee Deduction" : `Add ${employeeType} Deduction`}
        open={modalOpen}
        onOk={handleOk}
        onCancel={() => setModalOpen(false)}
        width={520}
        okButtonProps={{ disabled }}
      >
        <Form form={form} layout="vertical" size="small">
          <Form.Item
            name="employeeId"
            label="Employee"
            rules={[{ required: true, message: "Select an employee" }]}
          >
            <Select
              showSearch
              placeholder="Select employee"
              optionFilterProp="label"
              options={employeeOptions}
              disabled={disabled || !!editing}
            />
          </Form.Item>
          <Space size={12} style={{ display: "flex", flexWrap: "wrap" }}>
            <Form.Item
              name="name"
              label="Deduction Name"
              rules={[{ required: true, message: "Enter a name" }]}
              style={{ minWidth: 200, flex: 1 }}
            >
              <Input placeholder="e.g. SSS Contribution" disabled={disabled} />
            </Form.Item>
            <Form.Item name="category" label="Category" initialValue="SSS" style={{ minWidth: 150, flex: 1 }}>
              <Select
                disabled={disabled}
                options={[
                  { label: "SSS", value: "SSS" },
                  { label: "PhilHealth", value: "PhilHealth" },
                  { label: "Pag-IBIG", value: "Pag-IBIG" },
                  { label: "Tax", value: "Tax" },
                  { label: "Loan", value: "Loan" },
                  { label: "Other", value: "Other" },
                ]}
              />
            </Form.Item>
          </Space>
          <Form.Item name="calculationType" label="Computation Method" initialValue="fixed">
            <Radio.Group disabled={disabled}>
              <Radio value="fixed">Fixed Amount</Radio>
              <Radio value="percentage">Percentage of Gross</Radio>
            </Radio.Group>
          </Form.Item>
          <Form.Item noStyle shouldUpdate={(p, c) => p.calculationType !== c.calculationType}>
            {({ getFieldValue }) =>
              getFieldValue("calculationType") === "percentage" ? (
                <Form.Item
                  name="percentage"
                  label="Percentage of gross cut-off pay"
                  rules={[{ required: true, message: "Enter a percentage" }]}
                >
                  <InputNumber style={{ width: "100%" }} min={0} max={100} step={0.5} addonAfter="%" disabled={disabled} />
                </Form.Item>
              ) : (
                <Form.Item name="amount" label="Amount (₱)" rules={[{ required: true, message: "Enter an amount" }]}>
                  <InputNumber
                    style={{ width: "100%" }}
                    min={0}
                    disabled={disabled}
                    formatter={(v) => `₱ ${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}
                    parser={(v) => (v || "").replace(/₱\s?|,/g, "")}
                  />
                </Form.Item>
              )
            }
          </Form.Item>
          <Space size={16} style={{ display: "flex", flexWrap: "wrap", marginBottom: 8 }}>
            <Form.Item
              name="cutoffApplication"
              label="Deduct on"
              initialValue="every"
              style={{ minWidth: 220 }}
              tooltip="Contributions and loans are often collected once a month. Choosing a single cut-off takes the amount once per month instead of twice."
            >
              <Select
                disabled={disabled}
                options={[
                  { value: "every", label: "Every cut-off" },
                  { value: "first", label: "1st cut-off only (1–15)" },
                  { value: "second", label: "2nd cut-off only (16–end)" },
                ]}
              />
            </Form.Item>
            <Form.Item name="effectiveDate" label="Effective Date (optional)" style={{ minWidth: 180 }}>
              <DatePicker style={{ width: "100%" }} disabled={disabled} />
            </Form.Item>
            <Form.Item name="active" label="Active" valuePropName="checked" initialValue={true} style={{ marginBottom: 0 }}>
              <Switch checkedChildren="On" unCheckedChildren="Off" disabled={disabled} />
            </Form.Item>
          </Space>
          <Form.Item name="remarks" label="Remarks">
            <Input.TextArea rows={2} placeholder="Optional notes" disabled={disabled} style={{ fontSize: 12 }} />
          </Form.Item>
        </Form>
      </Modal>

      {/* ── Bulk upload ─────────────────────────────────────────────────── */}
      <Modal
        title={`Upload ${employeeType} Deductions`}
        open={uploadOpen}
        onCancel={() => {
          if (uploadBusy) return;
          setUploadOpen(false);
          resetUpload();
        }}
        width={860}
        maskClosable={!uploadBusy}
        footer={[
          <Button key="template" icon={<DownloadOutlined />} onClick={downloadTemplate}>
            Download Template
          </Button>,
          <Button
            key="cancel"
            onClick={() => {
              setUploadOpen(false);
              resetUpload();
            }}
            disabled={uploadBusy}
          >
            Cancel
          </Button>,
          <Button
            key="import"
            type="primary"
            loading={uploadBusy}
            disabled={disabled || !validUploadRows.length}
            onClick={handleImport}
          >
            Import {validUploadRows.length ? `(${validUploadRows.length})` : ""}
          </Button>,
        ]}
      >
        {/* ── Format guide ── */}
        <Typography.Paragraph style={{ fontSize: 12, marginBottom: 8 }}>
          Upload an <strong>.xlsx</strong>, <strong>.xls</strong> or <strong>.csv</strong> file whose
          first row is the header. Column order does not matter and extra columns are ignored.
          Rows are <strong>added</strong> to the existing list — nothing is overwritten.
        </Typography.Paragraph>

        <Table
          size="small"
          className="compact-table"
          style={{ marginBottom: 12 }}
          pagination={false}
          rowKey="key"
          dataSource={UPLOAD_COLUMNS}
          columns={[
            {
              title: "Column",
              dataIndex: "header",
              render: (v, r) => (
                <Space size={4}>
                  <span style={{ fontSize: 12, fontWeight: 600 }}>{v}</span>
                  {r.required ? (
                    <Tag color="red" style={{ fontSize: 10, marginInlineEnd: 0 }}>required</Tag>
                  ) : (
                    <Tag style={{ fontSize: 10, marginInlineEnd: 0 }}>optional</Tag>
                  )}
                </Space>
              ),
            },
            {
              title: "Accepted values",
              dataIndex: "accepts",
              render: (v) => <span style={{ fontSize: 11.5 }}>{v}</span>,
            },
            {
              title: "Example",
              dataIndex: "example",
              width: 110,
              render: (v) => (
                <span style={{ fontSize: 11.5, fontFamily: "monospace" }}>{v || "—"}</span>
              ),
            },
          ]}
        />

        <Typography.Paragraph type="secondary" style={{ fontSize: 11.5, marginBottom: 12 }}>
          Amount applies when <em>Computation</em> is <code>fixed</code>; Percentage applies when it
          is <code>percentage</code>. Use <em>Deduct On</em> = <code>first</code> or{" "}
          <code>second</code> for contributions collected once a month —{" "}
          <code>every</code> takes the amount on both cut-offs.
        </Typography.Paragraph>

        {/* ── Drop zone ── */}
        <Upload.Dragger
          accept=".xlsx,.xls,.csv"
          multiple={false}
          maxCount={1}
          showUploadList={false}
          beforeUpload={handleFile}
          disabled={uploadBusy || disabled}
          style={{ padding: "8px 0" }}
        >
          <p style={{ margin: 0 }}>
            <InboxOutlined style={{ fontSize: 28, color: "#1677ff" }} />
          </p>
          <p style={{ fontSize: 13, margin: "6px 0 0" }}>
            Click or drag a spreadsheet here
          </p>
          <p style={{ fontSize: 11.5, color: "#8c8c8c", margin: 0 }}>
            {uploadFileName || "Accepts .xlsx, .xls and .csv"}
          </p>
        </Upload.Dragger>

        {/* ── Parsed preview ── */}
        {uploadRows.length ? (
          <div style={{ marginTop: 12 }}>
            <Space size={8} style={{ marginBottom: 6, flexWrap: "wrap" }}>
              <Tag color="green" style={{ fontSize: 11 }}>
                {validUploadRows.length} ready
              </Tag>
              {uploadRows.length - validUploadRows.length > 0 ? (
                <Tag color="red" style={{ fontSize: 11 }}>
                  {uploadRows.length - validUploadRows.length} with problems
                </Tag>
              ) : null}
              <Typography.Text type="secondary" style={{ fontSize: 11.5 }}>
                Only rows without problems are imported.
              </Typography.Text>
            </Space>

            <Table
              size="small"
              className="compact-table"
              rowKey="__row"
              dataSource={uploadRows}
              scroll={{ x: "max-content", y: 240 }}
              pagination={{ pageSize: 20, size: "small", showSizeChanger: false }}
              rowClassName={(r) => (r.__problems.length ? "ant-table-row-error" : "")}
              columns={[
                { title: "Row", dataIndex: "__row", width: 52, render: (v) => <span style={{ fontSize: 11 }}>{v}</span> },
                { title: "Employee ID", dataIndex: "empId", render: (v) => <span style={{ fontSize: 11.5 }}>{v || "—"}</span> },
                { title: "Deduction", dataIndex: "name", render: (v) => <span style={{ fontSize: 11.5 }}>{v || "—"}</span> },
                { title: "Category", dataIndex: "category", render: (v) => <Tag style={{ fontSize: 10 }}>{v}</Tag> },
                {
                  title: "Amount / Rate",
                  align: "right",
                  render: (_, r) =>
                    r.calculationType === "percentage" ? (
                      <span style={{ fontSize: 11.5 }}>{r.percentage}%</span>
                    ) : (
                      <span style={{ fontSize: 11.5 }}>₱{Number(r.amount || 0).toLocaleString()}</span>
                    ),
                },
                { title: "Deduct on", dataIndex: "cutoffApplication", render: (v) => <Tag style={{ fontSize: 10 }}>{v}</Tag> },
                {
                  title: "Status",
                  render: (_, r) =>
                    r.__problems.length ? (
                      <Typography.Text type="danger" style={{ fontSize: 11 }}>
                        {r.__problems.join("; ")}
                      </Typography.Text>
                    ) : (
                      <Tag color="green" style={{ fontSize: 10 }}>Ready</Tag>
                    ),
                },
              ]}
            />
          </div>
        ) : null}

        {/* Rows the server rejected — usually an ID that matches no active employee. */}
        {uploadErrors.length ? (
          <div style={{ marginTop: 12 }}>
            <Typography.Text type="danger" style={{ fontSize: 12, fontWeight: 600 }}>
              {uploadErrors.length} row(s) rejected by the server
            </Typography.Text>
            <ul style={{ margin: "6px 0 0", paddingInlineStart: 18 }}>
              {uploadErrors.slice(0, 20).map((e, i) => (
                <li key={i} style={{ fontSize: 11.5 }}>
                  Row {e.row}
                  {e.empId ? ` (${e.empId})` : ""}: {e.message}
                </li>
              ))}
            </ul>
            {uploadErrors.length > 20 ? (
              <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                …and {uploadErrors.length - 20} more.
              </Typography.Text>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </>
  );
}
