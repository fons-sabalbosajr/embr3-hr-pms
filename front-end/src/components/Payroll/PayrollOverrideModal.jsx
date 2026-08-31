import { useEffect, useMemo, useState } from "react";
import {
  Modal,
  Form,
  Select,
  InputNumber,
  Input,
  Alert,
  Table,
  Typography,
  Space,
  Button,
  Tag,
  Popconfirm,
  Divider,
} from "antd";
import { DeleteOutlined, EditOutlined, WarningOutlined } from "@ant-design/icons";
import PropTypes from "prop-types";
import dayjs from "dayjs";

import { setPayrollOverride, clearPayrollOverride } from "../../api/payrollAPI";
import useNotify from "../../hooks/useNotify";
import {
  OVERRIDABLE_FIELDS,
  FIELD_BY_KEY,
  formatOverrideValue,
  systemValueOf,
} from "./payrollOverrideFields";

const { Text, Paragraph } = Typography;

/**
 * HR override editor for one payroll record.
 *
 * Every write goes to the server, which re-runs the payroll computation engine
 * with the override as an INPUT. Nothing here computes money.
 */
export default function PayrollOverrideModal({
  open,
  onClose,
  row,
  rules,
  onSaved,
}) {
  const { message } = useNotify();
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const [selectedField, setSelectedField] = useState(null);

  const reasonRequired = rules?.requireOverrideReason !== false;
  const allowed = rules?.allowHrOverride !== false;
  const locked = row?.locked || row?.payrollStatus === "locked";
  const payrollId = row?.payrollId;

  useEffect(() => {
    if (open) {
      form.resetFields();
      setSelectedField(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, row?.payrollId]);

  const existing = useMemo(() => row?.overrides || [], [row]);

  // The final total is offered only when Payroll Settings allows it. The server
  // enforces the same gate, so hiding it here just keeps the operator from
  // picking something that would be refused.
  const finalTotalAllowed = rules?.allowFinalTotalOverride === true;

  // Fields already overridden are still selectable — picking one replaces it.
  const fieldOptions = OVERRIDABLE_FIELDS.filter(
    (f) => !f.finalTotal || finalTotalAllowed
  ).map((f) => ({
    value: f.value,
    label: existing.some((o) => o.field === f.value) ? `${f.label} (already overridden)` : f.label,
  }));

  const fieldMeta = selectedField ? FIELD_BY_KEY[selectedField] : null;
  const currentSystem = fieldMeta ? systemValueOf(row, selectedField) : null;

  const blockedReason = !payrollId
    ? "Save this payroll period first — overrides attach to a saved payroll record."
    : !allowed
    ? "HR overrides are disabled in Payroll Settings."
    : locked
    ? "This payroll is locked. Unlock it before making an adjustment."
    : row?.payrollStatus === "approved"
    ? "This payroll is approved. Reopen it before making an adjustment."
    : row?.disabled
    ? "This employee has no encoded monthly rate, so there is nothing to adjust."
    : null;

  const handleApply = async () => {
    let v;
    try {
      v = await form.validateFields();
    } catch {
      return;
    }
    setSaving(true);
    try {
      const res = await setPayrollOverride(payrollId, {
        field: v.field,
        value: Number(v.value),
        reason: (v.reason || "").trim(),
      });
      message.success(`${FIELD_BY_KEY[v.field]?.label} override applied.`);
      form.resetFields();
      setSelectedField(null);
      onSaved?.(res.data);
    } catch (err) {
      message.error(err?.response?.data?.message || "Failed to apply the override.");
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async (field) => {
    setSaving(true);
    try {
      const res = await clearPayrollOverride(payrollId, field);
      message.success(field ? "Override removed." : "All overrides removed.");
      onSaved?.(res.data);
    } catch (err) {
      message.error(err?.response?.data?.message || "Failed to remove the override.");
    } finally {
      setSaving(false);
    }
  };

  const columns = [
    {
      title: "Field",
      dataIndex: "field",
      key: "field",
      render: (f, r) => (
        <Text style={{ fontSize: 12 }}>{r.label || FIELD_BY_KEY[f]?.label || f}</Text>
      ),
    },
    {
      title: "System",
      dataIndex: "systemValue",
      key: "systemValue",
      align: "right",
      render: (v, r) => (
        <Text type="secondary" style={{ fontSize: 12 }}>
          {formatOverrideValue(r.kind || FIELD_BY_KEY[r.field]?.kind, v)}
        </Text>
      ),
    },
    {
      title: "HR Override",
      dataIndex: "overrideValue",
      key: "overrideValue",
      align: "right",
      render: (v, r) => (
        <Text strong style={{ fontSize: 12 }}>
          {formatOverrideValue(r.kind || FIELD_BY_KEY[r.field]?.kind, v)}
        </Text>
      ),
    },
    {
      title: "Difference",
      dataIndex: "difference",
      key: "difference",
      align: "right",
      render: (v, r) => {
        const n = Number(v) || 0;
        return (
          <Text type={n < 0 ? "danger" : n > 0 ? "success" : "secondary"} style={{ fontSize: 12 }}>
            {n > 0 ? "+" : ""}
            {formatOverrideValue(r.kind || FIELD_BY_KEY[r.field]?.kind, v)}
          </Text>
        );
      },
    },
    {
      title: "Reason",
      dataIndex: "reason",
      key: "reason",
      render: (v) => <Text style={{ fontSize: 12 }}>{v || "—"}</Text>,
    },
    {
      title: "Changed by",
      key: "by",
      render: (_, r) => (
        <div style={{ fontSize: 11, lineHeight: 1.4 }}>
          <div>{r.changedByName || "—"}</div>
          <Text type="secondary" style={{ fontSize: 10 }}>
            {r.changedAt ? dayjs(r.changedAt).format("MMM D, YYYY h:mm A") : "—"}
          </Text>
        </div>
      ),
    },
    {
      title: "",
      key: "actions",
      width: 44,
      render: (_, r) =>
        blockedReason ? null : (
          <Popconfirm
            title="Remove this override?"
            description="The system-computed value is restored and net pay is recalculated."
            okText="Remove"
            onConfirm={() => handleRemove(r.field)}
          >
            <Button size="small" danger type="text" icon={<DeleteOutlined />} />
          </Popconfirm>
        ),
    },
  ];

  return (
    <Modal
      open={open}
      onCancel={onClose}
      title={
        <Space wrap>
          <EditOutlined />
          <span>HR Override</span>
          {row?.name ? <Tag>{row.name}</Tag> : null}
          {row?.payrollStatus ? <Tag color={locked ? "red" : "blue"}>{row.payrollStatus}</Tag> : null}
        </Space>
      }
      footer={
        <Space wrap>
          {existing.length > 1 && !blockedReason ? (
            <Popconfirm
              title="Remove every override on this record?"
              okText="Remove all"
              onConfirm={() => handleRemove(null)}
            >
              <Button danger>Remove all</Button>
            </Popconfirm>
          ) : null}
          <Button onClick={onClose}>Close</Button>
          <Button
            type="primary"
            loading={saving}
            disabled={!!blockedReason}
            onClick={handleApply}
          >
            Apply Override
          </Button>
        </Space>
      }
      width={860}
      className="payroll-override-modal"
      destroyOnClose
    >
      <Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 12 }}>
        An override never erases the machine figure. Both are kept — system value, override value,
        final value and the difference — and the payroll engine recomputes tax, total deductions and
        net pay from the value you enter.
      </Paragraph>

      {blockedReason ? (
        <Alert
          type="warning"
          showIcon
          icon={<WarningOutlined />}
          message={blockedReason}
          style={{ marginBottom: 12 }}
        />
      ) : null}

      {existing.length ? (
        <>
          <Text strong style={{ fontSize: 12 }}>
            Current overrides ({existing.length})
          </Text>
          <Table
            size="small"
            className="payroll-detail-table"
            style={{ marginTop: 6 }}
            rowKey="field"
            columns={columns}
            dataSource={existing}
            pagination={false}
            scroll={{ x: "max-content" }}
          />
          <Divider style={{ margin: "16px 0 8px" }} />
        </>
      ) : null}

      <Text strong style={{ fontSize: 12 }}>
        {existing.length ? "Add or replace an override" : "New override"}
      </Text>
      <Form
        form={form}
        layout="vertical"
        size="small"
        style={{ marginTop: 8 }}
        disabled={!!blockedReason || saving}
      >
        <Form.Item
          name="field"
          label="Payroll value"
          rules={[{ required: true, message: "Choose the value to override" }]}
        >
          <Select
            showSearch
            optionFilterProp="label"
            placeholder="Select a payroll value"
            options={fieldOptions}
            onChange={(v) => {
              setSelectedField(v);
              form.setFieldValue("value", undefined);
            }}
          />
        </Form.Item>

        {fieldMeta ? (
          <Alert
            // The final total is the one field that breaks the arithmetic rather
            // than re-running it, so it is coloured as a warning, not as
            // information.
            type={fieldMeta.finalTotal ? "warning" : "info"}
            showIcon
            style={{ marginBottom: 12 }}
            message={
              <span style={{ fontSize: 12 }}>
                System value:{" "}
                <Text strong>{formatOverrideValue(fieldMeta.kind, currentSystem)}</Text>
              </span>
            }
            description={<span style={{ fontSize: 12 }}>{fieldMeta.hint}</span>}
          />
        ) : null}

        <Form.Item
          name="value"
          label={fieldMeta ? `New ${fieldMeta.label.toLowerCase()}` : "New value"}
          rules={[
            { required: true, message: "Enter the override value" },
            {
              validator: (_, v) => {
                if (v === undefined || v === null || v === "") return Promise.resolve();
                const n = Number(v);
                if (!Number.isFinite(n)) return Promise.reject(new Error("Enter a number"));
                if (n < 0) return Promise.reject(new Error("Value cannot be negative"));
                if (fieldMeta?.min !== undefined && n < fieldMeta.min)
                  return Promise.reject(new Error(`Cannot be less than ${fieldMeta.min}`));
                if (fieldMeta?.max !== undefined && n > fieldMeta.max)
                  return Promise.reject(new Error(`Cannot be more than ${fieldMeta.max}`));
                return Promise.resolve();
              },
            },
          ]}
        >
          <InputNumber
            style={{ width: "100%" }}
            min={fieldMeta?.min ?? 0}
            max={fieldMeta?.max}
            step={fieldMeta?.kind === "money" ? 0.01 : 1}
            precision={fieldMeta?.kind === "money" ? 2 : 0}
            addonBefore={fieldMeta?.kind === "money" ? "₱" : undefined}
            addonAfter={
              fieldMeta?.kind === "minutes" ? "min" : fieldMeta?.kind === "days" ? "days" : undefined
            }
            placeholder={fieldMeta ? formatOverrideValue(fieldMeta.kind, currentSystem) : "0"}
          />
        </Form.Item>

        <Form.Item
          name="reason"
          label={`Reason${reasonRequired ? "" : " (optional)"}`}
          rules={
            reasonRequired
              ? [
                  { required: true, message: "A reason is required for every override" },
                  { min: 3, message: "Give a slightly longer reason" },
                ]
              : []
          }
        >
          <Input.TextArea
            rows={2}
            maxLength={300}
            showCount
            placeholder="e.g. Approved adjustment per memo dated June 20, 2026"
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}

PayrollOverrideModal.propTypes = {
  open: PropTypes.bool,
  onClose: PropTypes.func,
  row: PropTypes.object,
  rules: PropTypes.object,
  onSaved: PropTypes.func,
};
