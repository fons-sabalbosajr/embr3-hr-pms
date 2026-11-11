/**
 * Editors used by the Payroll Summary modal (PayrollDetailContent).
 *
 * None of these write a payroll figure directly. Each one hands its value to a
 * save handler that updates the employee's SOURCE record — a DTR correction,
 * the employee's own deduction, an HR override on the saved computation, or
 * HR's remarks — after which the payroll engine recomputes the employee.
 */
import { useEffect, useState } from "react";
import {
  Select,
  InputNumber,
  Input,
  Button,
  Space,
  Table,
  Tag,
  Typography,
  Popconfirm,
  Form,
  Alert,
} from "antd";
import { EditOutlined, SaveOutlined, PlusOutlined, DeleteOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { peso } from "../../../utils/exportPayroll";
import { OVERRIDABLE_FIELDS, FIELD_BY_KEY, formatOverrideValue, systemValueOf } from "./payrollOverrideFields";

const { Text } = Typography;
const cellStyle = { fontSize: 12 };

// Day markers the payroll engine understands (server/utils/payrollSettings.js
// DAY_STATUS_ALIASES). Their paid / unpaid treatment follows Payroll Settings.
const DAY_STATUS_OPTIONS = [
  { value: "", label: "— none (use the punches) —" },
  { value: "ABSENT", label: "Absent" },
  { value: "CTO", label: "CTO / Offset" },
  { value: "RSO", label: "RSO / Official business" },
  { value: "LEAVE", label: "Leave" },
  { value: "HOLIDAY", label: "Holiday" },
  { value: "SUSPENSION", label: "Suspension of work" },
  { value: "WELLNESS", label: "Wellness" },
];

/** Day marker picker; a value outside the list (free text from View DTR) is kept selectable. */
export function DayStatusSelect({ value, onChange, size = "small", style }) {
  const v = String(value ?? "");
  const match = DAY_STATUS_OPTIONS.find((o) => o.value.toLowerCase() === v.toLowerCase());
  const options = match || !v ? DAY_STATUS_OPTIONS : [...DAY_STATUS_OPTIONS, { value: v, label: v }];
  return (
    <Select
      size={size}
      value={match ? match.value : v}
      onChange={onChange}
      options={options}
      style={{ minWidth: 150, fontSize: 11, ...style }}
      popupMatchSelectWidth={false}
    />
  );
}

/**
 * Deductions table. With `onEdit`, each row gets an Edit action that sets the
 * amount (or percentage) on the EMPLOYEE's deduction record, so the same figure
 * is used on every later payroll as well.
 */
export function DeductionsTable({ deductions, onEdit }) {
  const [editing, setEditing] = useState(null); // index
  const [draft, setDraft] = useState({});
  const [saving, setSaving] = useState(false);

  const start = (d, i) => {
    setEditing(i);
    setDraft({
      method: d.method === "percentage" ? "percentage" : "fixed",
      amount: d.method === "percentage" ? d.appliedAmount : d.rate ?? d.appliedAmount,
      percentage: d.method === "percentage" ? d.rate : 0,
    });
  };

  const save = async (d) => {
    setSaving(true);
    try {
      await onEdit(d, {
        method: draft.method,
        amount: draft.method === "fixed" ? Number(draft.amount) || 0 : undefined,
        percentage: draft.method === "percentage" ? Number(draft.percentage) || 0 : undefined,
      });
      setEditing(null);
    } catch {
      /* the handler already reported it; stay in edit mode */
    } finally {
      setSaving(false);
    }
  };

  const columns = [
    {
      title: "Deduction",
      dataIndex: "name",
      key: "name",
      render: (v, r) => (
        <span style={cellStyle}>
          {v}{" "}
          {r.source === "system" ? (
            <Tag style={{ fontSize: 10 }} title="Catalog default — editing creates this employee's own figure">
              default
            </Tag>
          ) : null}
        </span>
      ),
    },
    {
      title: "Category",
      dataIndex: "category",
      key: "category",
      render: (v) => <Tag style={{ fontSize: 11 }}>{v}</Tag>,
    },
    {
      title: "Method",
      dataIndex: "method",
      key: "method",
      render: (v, r, i) =>
        editing === i ? (
          <Select
            size="small"
            value={draft.method}
            onChange={(m) => setDraft((x) => ({ ...x, method: m }))}
            options={[
              { value: "fixed", label: "Fixed" },
              { value: "percentage", label: "Percentage" },
            ]}
            style={{ width: 110 }}
          />
        ) : (
          <span style={cellStyle}>{v}</span>
        ),
    },
    {
      title: "Rate",
      dataIndex: "rate",
      key: "rate",
      align: "right",
      render: (v, r, i) =>
        editing === i ? (
          draft.method === "percentage" ? (
            <InputNumber
              size="small"
              min={0}
              max={100}
              step={0.5}
              value={draft.percentage}
              onChange={(n) => setDraft((x) => ({ ...x, percentage: n }))}
              addonAfter="%"
              style={{ width: 110 }}
            />
          ) : (
            <InputNumber
              size="small"
              min={0}
              step={50}
              value={draft.amount}
              onChange={(n) => setDraft((x) => ({ ...x, amount: n }))}
              prefix="₱"
              style={{ width: 120 }}
            />
          )
        ) : (
          <span style={cellStyle}>{r.method === "percentage" ? `${v}%` : peso(v)}</span>
        ),
    },
    {
      title: "Applied",
      dataIndex: "appliedAmount",
      key: "applied",
      align: "right",
      render: (v) => (
        <Text type="danger" style={cellStyle}>
          {peso(v)}
        </Text>
      ),
    },
    ...(onEdit
      ? [
          {
            title: "",
            key: "edit",
            width: 120,
            render: (_, d, i) =>
              editing === i ? (
                <Space size={4}>
                  <Button size="small" type="primary" loading={saving} onClick={() => save(d)} style={{ fontSize: 11 }}>
                    Save
                  </Button>
                  <Button size="small" disabled={saving} onClick={() => setEditing(null)} style={{ fontSize: 11 }}>
                    Cancel
                  </Button>
                </Space>
              ) : (
                <Button
                  size="small"
                  type="link"
                  icon={<EditOutlined />}
                  disabled={editing !== null}
                  onClick={() => start(d, i)}
                  style={{ padding: 0, fontSize: 11 }}
                >
                  Edit
                </Button>
              ),
          },
        ]
      : []),
  ];

  return (
    <>
      {onEdit ? (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 8 }}
          message="Editing a deduction updates the employee's own deduction record and recomputes this payroll."
          description="It also applies to later payrolls. Approved or locked payrolls keep the figures they were released with."
        />
      ) : null}
      <Table
        size="small"
        className="payroll-detail-table"
        rowKey={(_, i) => i}
        pagination={false}
        dataSource={deductions}
        scroll={{ x: "max-content" }}
        columns={columns}
        summary={(data) => {
          const total = data.reduce((s, d) => s + (d.appliedAmount || 0), 0);
          return (
            <Table.Summary.Row>
              <Table.Summary.Cell index={0} colSpan={4}>
                <Text strong style={cellStyle}>
                  Total Configured Deductions
                </Text>
              </Table.Summary.Cell>
              <Table.Summary.Cell index={4} align="right">
                <Text strong type="danger" style={cellStyle}>
                  {peso(total)}
                </Text>
              </Table.Summary.Cell>
              {onEdit ? <Table.Summary.Cell index={5} /> : null}
            </Table.Summary.Row>
          );
        }}
      />
    </>
  );
}

/**
 * Add or change one HR override. `initialField` pre-selects a field (used by
 * the Edit action in the overrides table).
 */
export function OverrideForm({ row, initialField, allowFinalTotal = true, onSave, onDone }) {
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const field = Form.useWatch("field", form);
  const spec = FIELD_BY_KEY[field];

  useEffect(() => {
    const existing = (row?.overrides || []).find((o) => o.field === initialField);
    form.setFieldsValue({
      field: initialField || undefined,
      value: existing ? existing.overrideValue : undefined,
      reason: existing ? existing.reason : "",
    });
  }, [initialField, row, form]);

  const submit = async (values) => {
    setSaving(true);
    try {
      await onSave({ field: values.field, value: Number(values.value), reason: (values.reason || "").trim() });
      form.resetFields();
      onDone?.();
    } catch {
      /* reported by the handler */
    } finally {
      setSaving(false);
    }
  };

  return (
    <Form form={form} layout="vertical" size="small" onFinish={submit} className="payroll-override-form">
      <Space wrap align="start" size={8} style={{ width: "100%" }}>
        <Form.Item name="field" label="Field" rules={[{ required: true, message: "Pick a field" }]} style={{ marginBottom: 6 }}>
          <Select
            style={{ width: 220 }}
            placeholder="Choose a payroll field"
            options={OVERRIDABLE_FIELDS.filter((f) => allowFinalTotal || !f.finalTotal).map((f) => ({
              value: f.value,
              label: f.label,
            }))}
            onChange={(f) => {
              const existing = (row?.overrides || []).find((o) => o.field === f);
              form.setFieldsValue({ value: existing ? existing.overrideValue : systemValueOf(row, f) });
            }}
          />
        </Form.Item>
        <Form.Item
          name="value"
          label={spec ? `New value (system: ${formatOverrideValue(spec.kind, systemValueOf(row, field))})` : "New value"}
          rules={[{ required: true, message: "Enter a value" }]}
          style={{ marginBottom: 6 }}
        >
          <InputNumber
            style={{ width: 200 }}
            min={spec?.min}
            max={spec?.max}
            step={spec?.kind === "money" ? 100 : 1}
            prefix={spec?.kind === "money" ? "₱" : undefined}
          />
        </Form.Item>
        <Form.Item name="reason" label="Reason" style={{ marginBottom: 6, minWidth: 240, flex: 1 }}>
          <Input placeholder="Why this figure changes (kept in the audit trail)" maxLength={300} />
        </Form.Item>
        <Form.Item label=" " style={{ marginBottom: 6 }}>
          <Space size={4}>
            <Button type="primary" htmlType="submit" icon={<SaveOutlined />} loading={saving}>
              Save override
            </Button>
            {onDone ? (
              <Button onClick={onDone} disabled={saving}>
                Cancel
              </Button>
            ) : null}
          </Space>
        </Form.Item>
      </Space>
      {spec?.hint ? (
        <Text type="secondary" style={{ fontSize: 11 }}>
          {spec.hint}
        </Text>
      ) : null}
    </Form>
  );
}

/** Edit / Remove actions for one row of the overrides table. */
export function OverrideActions({ override, onEdit, onClear }) {
  const [busy, setBusy] = useState(false);
  return (
    <Space size={4}>
      <Button size="small" type="link" icon={<EditOutlined />} style={{ padding: 0, fontSize: 11 }} onClick={() => onEdit(override.field)}>
        Edit
      </Button>
      <Popconfirm
        title="Remove this override?"
        description="The system-computed value is restored and the payroll recomputed."
        okText="Remove"
        okButtonProps={{ danger: true }}
        onConfirm={async () => {
          setBusy(true);
          try {
            await onClear(override.field);
          } catch {
            /* reported by the handler */
          } finally {
            setBusy(false);
          }
        }}
      >
        <Button size="small" type="link" danger icon={<DeleteOutlined />} loading={busy} style={{ padding: 0, fontSize: 11 }}>
          Remove
        </Button>
      </Popconfirm>
    </Space>
  );
}

/** "Add override" toggle + form, shown above the overrides table. */
export function AddOverride({ row, allowFinalTotal, onSave }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <Button icon={<PlusOutlined />} size="small" onClick={() => setOpen(true)} style={{ marginBottom: 10 }}>
        Add override
      </Button>
    );
  }
  return (
    <div className="payroll-override-panel">
      <OverrideForm row={row} allowFinalTotal={allowFinalTotal} onSave={onSave} onDone={() => setOpen(false)} />
    </div>
  );
}

/** HR's own remarks on the saved computation (kept across recomputes). */
export function RemarksEditor({ value, by, at, onSave }) {
  const [text, setText] = useState(value || "");
  const [saving, setSaving] = useState(false);
  useEffect(() => setText(value || ""), [value]);
  const dirty = (text || "").trim() !== (value || "").trim();

  return (
    <div style={{ marginTop: 12 }}>
      <Text strong style={{ fontSize: 12 }}>
        HR remarks
      </Text>
      <Input.TextArea
        rows={3}
        maxLength={2000}
        showCount
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Notes about this employee's payroll for this cut-off (saved with the record, kept when it is recomputed)"
        style={{ marginTop: 6 }}
        disabled={!onSave}
      />
      <Space style={{ marginTop: 6, justifyContent: "space-between", width: "100%" }} wrap>
        <Text type="secondary" style={{ fontSize: 11 }}>
          {by ? `Last edited by ${by}${at ? ` · ${dayjs(at).format("MMM D, YYYY h:mm A")}` : ""}` : ""}
        </Text>
        {onSave ? (
          <Button
            type="primary"
            size="small"
            icon={<SaveOutlined />}
            loading={saving}
            disabled={!dirty}
            onClick={async () => {
              setSaving(true);
              try {
                await onSave(text.trim());
              } catch {
                /* reported by the handler */
              } finally {
                setSaving(false);
              }
            }}
          >
            Save remarks
          </Button>
        ) : null}
      </Space>
    </div>
  );
}
