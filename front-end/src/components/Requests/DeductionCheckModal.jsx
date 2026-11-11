import { useCallback, useEffect, useState } from "react";
import {
  Modal,
  Descriptions,
  Table,
  Tag,
  Button,
  Space,
  Typography,
  Alert,
  InputNumber,
  Select,
  Input,
  Popconfirm,
  Spin,
  Empty,
  Tooltip,
} from "antd";
import {
  CheckCircleFilled,
  CloseCircleFilled,
  PlusOutlined,
  EditOutlined,
  DeleteOutlined,
  EyeOutlined,
  SendOutlined,
  ReloadOutlined,
  RobotOutlined,
} from "@ant-design/icons";
import axiosInstance from "../../api/axiosInstance";
import useAuth from "../../hooks/useAuth";
import useNotify from "../../hooks/useNotify";
import { peso } from "../../../utils/exportPayroll";
import { buildOfficialRequestPayslip, officialPayslipFilename } from "../../../utils/requestOfficialPayslip";

const { Text } = Typography;

const CUTOFF_LABEL = { every: "Every cut-off", first: "1st cut-off", second: "2nd cut-off" };
const CATEGORIES = ["SSS", "PhilHealth", "Pag-IBIG", "GSIS", "Tax", "Loan", "Cash Advance", "Other"];
const blankDraft = { name: "", category: "Other", calculationType: "fixed", amount: 0, percentage: 0, cutoffApplication: "every" };

const amountText = (d) => (d.calculationType === "percentage" ? `${Number(d.percentage) || 0}% of gross` : peso(d.amount));

/**
 * Quick check of an employee's deduction records for a payslip request.
 *
 * Shows what the payroll engine will use — salary rate, the employee's own
 * deductions, the catalog defaults that apply on top, allowances — and VERA's
 * readiness for the requested month. HR can fix a deduction in place and, once
 * the record is complete, preview or send the computed payslip straight away.
 *
 * Props: open, request ({ _id, employeeId, period, email, status }), onClose, onSent(requestId)
 */
export default function DeductionCheckModal({ open, request, onClose, onSent }) {
  const { hasPermission, user } = useAuth();
  const { message } = useNotify();
  const currentUserName = () => user?.username || user?.name || "HR";
  const canEdit = hasPermission ? hasPermission(["canChangeDeductions"]) : false;
  const canSend = hasPermission ? hasPermission(["canProcessPayroll"]) : false;

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [editingId, setEditingId] = useState(null); // deduction _id or "new"
  const [draft, setDraft] = useState(blankDraft);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(null); // "preview" | "send"

  const period = /^\d{4}-\d{2}$/.test(request?.period || "") ? request.period : null;

  const load = useCallback(async () => {
    if (!request?.employeeId) return;
    setLoading(true);
    try {
      const { data: res } = await axiosInstance.get(
        `/payslip-requests/deduction-check/${encodeURIComponent(request.employeeId)}`,
        { params: period ? { period } : {} }
      );
      setData(res.data);
    } catch (err) {
      message.error(err?.response?.data?.message || "Failed to load the deduction records.");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [request?.employeeId, period, message]);

  useEffect(() => {
    if (open) {
      setEditingId(null);
      load();
    }
  }, [open, load]);

  const startEdit = (d) => {
    setEditingId(d ? d._id : "new");
    setDraft(
      d
        ? {
            name: d.name,
            category: d.category || "Other",
            calculationType: d.calculationType || "fixed",
            amount: d.amount || 0,
            percentage: d.percentage || 0,
            cutoffApplication: d.cutoffApplication || "every",
          }
        : blankDraft
    );
  };

  const saveDraft = async () => {
    if (!draft.name.trim()) {
      message.warning("Enter the deduction name.");
      return;
    }
    setSaving(true);
    try {
      const body = {
        name: draft.name.trim(),
        category: draft.category,
        calculationType: draft.calculationType,
        amount: draft.calculationType === "fixed" ? Number(draft.amount) || 0 : 0,
        percentage: draft.calculationType === "percentage" ? Number(draft.percentage) || 0 : 0,
        cutoffApplication: draft.cutoffApplication,
      };
      if (editingId === "new") {
        await axiosInstance.post("/employee-deductions", { ...body, employeeId: data.employee._id, active: true });
        message.success(`${body.name} added to ${data.employee.name}'s record.`);
      } else {
        await axiosInstance.put(`/employee-deductions/${editingId}`, body);
        message.success(`${body.name} updated.`);
      }
      setEditingId(null);
      await load();
    } catch (err) {
      message.error(err?.response?.data?.message || "Could not save the deduction.");
    } finally {
      setSaving(false);
    }
  };

  const deactivate = async (d) => {
    try {
      await axiosInstance.put(`/employee-deductions/${d._id}`, { active: false });
      message.success(`${d.name} removed from the active deductions.`);
      await load();
    } catch (err) {
      message.error(err?.response?.data?.message || "Could not remove the deduction.");
    }
  };

  // The official payslip form (same generators and Payslip No. series as the
  // Generate Payslip page). A preview only shows the number it will get;
  // sending records the payslip on the employee's documents, like Generate does.
  const computePdf = async ({ issue = false } = {}) => {
    const { data: res } = await axiosInstance.get(`/payslip-requests/${request._id || request.id}/computed`);
    const official = res.official;
    let payslipNo;
    if (issue) {
      const { data: rec } = await axiosInstance.post("/employee-docs", {
        empId: official.empId,
        docType: "Payslip",
        reference: `Payslip for ${official.docPeriod.replace(" - ", " to ")}`,
        period: official.docPeriod,
        dateIssued: new Date().toISOString(),
        description: `Payslip for ${official.periodLabel} (payslip request)`,
        createdBy: currentUserName(),
        payload: official,
        isFullMonthRange: true,
      });
      payslipNo = rec.data.docNo;
    } else {
      const { data: next } = await axiosInstance.get(`/employee-docs/next-payslip-number/${encodeURIComponent(official.empId)}`, {
        params: { period: official.docPeriod },
      });
      payslipNo = next.nextPayslipNumber;
    }
    const doc = buildOfficialRequestPayslip(official, payslipNo);
    return { doc, payslip: res.payslip, payslipNo, filename: officialPayslipFilename(official) };
  };

  const preview = async () => {
    setBusy("preview");
    try {
      const { doc } = await computePdf();
      window.open(URL.createObjectURL(doc.output("blob")), "_blank");
    } catch (err) {
      message.error(err?.response?.data?.message || "Could not compute the payslip.");
    } finally {
      setBusy(null);
    }
  };

  const send = async () => {
    setBusy("send");
    try {
      const { doc, filename, payslip, payslipNo } = await computePdf({ issue: true });
      await axiosInstance.post(`/payslip-requests/${request._id || request.id}/send-email`, {
        pdfBase64: doc.output("datauristring"),
        filename,
        subject: `Payslip — ${payslip.periodLabel}`,
      });
      message.success(`Payslip No. ${payslipNo} for ${payslip.periodLabel} emailed to ${request.email || "the employee"}.`);
      onSent?.(request._id || request.id);
    } catch (err) {
      message.error(err?.response?.data?.message || "Could not send the payslip.");
    } finally {
      setBusy(null);
    }
  };

  const editingRow = (key) => editingId === key;
  const deductionRows = [...(data?.deductions || []), ...(editingId === "new" ? [{ _id: "new" }] : [])];

  const columns = [
    {
      title: "Deduction",
      key: "name",
      render: (_, d) =>
        editingRow(d._id) ? (
          <Space direction="vertical" size={4} style={{ width: "100%" }}>
            <Input
              size="small"
              placeholder="e.g. Pag-IBIG"
              value={draft.name}
              onChange={(e) => setDraft((x) => ({ ...x, name: e.target.value }))}
              disabled={d._id !== "new"}
            />
            <Select
              size="small"
              value={draft.category}
              onChange={(v) => setDraft((x) => ({ ...x, category: v }))}
              options={CATEGORIES.map((c) => ({ value: c, label: c }))}
              style={{ width: "100%" }}
            />
          </Space>
        ) : (
          <div>
            <Text strong style={{ fontSize: 13 }}>{d.name}</Text>
            <div>
              <Tag style={{ fontSize: 10, marginTop: 2 }}>{d.category || "Other"}</Tag>
            </div>
          </div>
        ),
    },
    {
      title: "Amount",
      key: "amount",
      align: "right",
      width: 190,
      render: (_, d) =>
        editingRow(d._id) ? (
          <Space direction="vertical" size={4}>
            <Select
              size="small"
              value={draft.calculationType}
              onChange={(v) => setDraft((x) => ({ ...x, calculationType: v }))}
              options={[
                { value: "fixed", label: "Fixed amount" },
                { value: "percentage", label: "% of gross" },
              ]}
              style={{ width: 160 }}
            />
            {draft.calculationType === "percentage" ? (
              <InputNumber size="small" min={0} max={100} step={0.5} value={draft.percentage} addonAfter="%" style={{ width: 160 }}
                onChange={(v) => setDraft((x) => ({ ...x, percentage: v }))} />
            ) : (
              <InputNumber size="small" min={0} step={50} value={draft.amount} prefix="₱" style={{ width: 160 }}
                onChange={(v) => setDraft((x) => ({ ...x, amount: v }))} />
            )}
          </Space>
        ) : (
          <Text>{amountText(d)}</Text>
        ),
    },
    {
      title: "Collected",
      key: "cutoff",
      width: 140,
      render: (_, d) =>
        editingRow(d._id) ? (
          <Select
            size="small"
            value={draft.cutoffApplication}
            onChange={(v) => setDraft((x) => ({ ...x, cutoffApplication: v }))}
            options={Object.entries(CUTOFF_LABEL).map(([value, label]) => ({ value, label }))}
            style={{ width: 130 }}
          />
        ) : (
          <Text type="secondary" style={{ fontSize: 12 }}>{CUTOFF_LABEL[d.cutoffApplication] || "Every cut-off"}</Text>
        ),
    },
    ...(canEdit
      ? [
          {
            title: "",
            key: "actions",
            width: 130,
            render: (_, d) =>
              editingRow(d._id) ? (
                <Space size={4}>
                  <Button size="small" type="primary" loading={saving} onClick={saveDraft}>Save</Button>
                  <Button size="small" disabled={saving} onClick={() => setEditingId(null)}>Cancel</Button>
                </Space>
              ) : (
                <Space size={4}>
                  <Button size="small" type="link" icon={<EditOutlined />} disabled={!!editingId} onClick={() => startEdit(d)} style={{ padding: 0 }}>
                    Edit
                  </Button>
                  <Popconfirm title={`Remove ${d.name}?`} description="It stops applying to new payrolls; history is kept." okText="Remove" okButtonProps={{ danger: true }} onConfirm={() => deactivate(d)}>
                    <Button size="small" type="link" danger icon={<DeleteOutlined />} disabled={!!editingId} style={{ padding: 0 }} />
                  </Popconfirm>
                </Space>
              ),
          },
        ]
      : []),
  ];

  const r = data?.readiness;
  const ready = !!r?.ready;
  const held = request?.status === "on_hold";

  return (
    <Modal
      open={open}
      onCancel={onClose}
      width={880}
      style={{ top: 32 }}
      title={
        <Space>
          <RobotOutlined />
          <span>Deduction records{data?.employee ? ` — ${data.employee.name}` : ""}</span>
        </Space>
      }
      footer={[
        <Button key="reload" icon={<ReloadOutlined />} onClick={load} disabled={loading}>
          Refresh
        </Button>,
        <Button key="close" onClick={onClose}>
          Close
        </Button>,
        period && canSend ? (
          <Tooltip key="preview" title={ready ? "" : "Complete the record first"}>
            <Button icon={<EyeOutlined />} disabled={!ready || !!busy} loading={busy === "preview"} onClick={preview}>
              Preview payslip
            </Button>
          </Tooltip>
        ) : null,
        period && canSend ? (
          <Popconfirm
            key="send"
            title="Send this payslip?"
            description={`Computed from the current records, emailed to ${request?.email || "the employee"}.`}
            okText="Send"
            onConfirm={send}
            disabled={!ready || held || !!busy}
          >
            <Tooltip title={held ? "VERA held this request — release it first" : ready ? "" : "Complete the record first"}>
              <Button type="primary" icon={<SendOutlined />} disabled={!ready || held || !!busy} loading={busy === "send"}>
                Send payslip
              </Button>
            </Tooltip>
          </Popconfirm>
        ) : null,
      ].filter(Boolean)}
    >
      <Spin spinning={loading}>
        {!data ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={loading ? "Loading…" : "No data"} />
        ) : (
          <>
            {r ? (
              <Alert
                type={ready ? "success" : "warning"}
                showIcon
                style={{ marginBottom: 12 }}
                message={
                  ready
                    ? `VERA: ready — the payslip for ${data.periodLabel} can be sent now`
                    : `VERA: complete these before sending the payslip for ${data.periodLabel}`
                }
                description={
                  <Space size={[16, 4]} wrap>
                    {r.checks.map((c) => (
                      <span key={c.key} style={{ fontSize: 12 }}>
                        {c.ok ? <CheckCircleFilled style={{ color: "#52c41a" }} /> : <CloseCircleFilled style={{ color: "#cf1322" }} />}{" "}
                        {c.ok ? c.label : c.fix}
                      </span>
                    ))}
                  </Space>
                }
              />
            ) : (
              <Alert
                type="info"
                showIcon
                style={{ marginBottom: 12 }}
                message="This request is not for a calendar month, so it is processed in the payslip generator."
              />
            )}

            <Descriptions size="small" bordered column={{ xs: 1, sm: 2 }} style={{ marginBottom: 12 }}>
              <Descriptions.Item label="Employee">
                {data.employee.name} <Text type="secondary">· {data.employee.empId}</Text>
              </Descriptions.Item>
              <Descriptions.Item label="Type">{data.salary?.salaryType || data.employee.empType || "—"}</Descriptions.Item>
              <Descriptions.Item label="Monthly rate">
                {data.salary?.monthlyRate ? peso(data.salary.monthlyRate) : <Text type="danger">Not encoded</Text>}
              </Descriptions.Item>
              <Descriptions.Item label="Withholding tax">{data.salary?.taxExempt ? "Exempt (certificate on file)" : "Per Payroll Settings"}</Descriptions.Item>
            </Descriptions>

            <Space style={{ justifyContent: "space-between", width: "100%", marginBottom: 6 }}>
              <Text strong>Employee&apos;s deductions</Text>
              {canEdit ? (
                <Button size="small" icon={<PlusOutlined />} disabled={!!editingId} onClick={() => startEdit(null)}>
                  Add deduction
                </Button>
              ) : null}
            </Space>
            <Table
              size="small"
              rowKey="_id"
              pagination={false}
              columns={columns}
              dataSource={deductionRows}
              locale={{ emptyText: "No deductions encoded for this employee yet." }}
              style={{ marginBottom: 14 }}
            />

            {data.defaults.length ? (
              <>
                <Text strong>Applied automatically (Settings › Deductions defaults)</Text>
                <Table
                  size="small"
                  rowKey="_id"
                  pagination={false}
                  style={{ marginTop: 6, marginBottom: 14 }}
                  dataSource={data.defaults}
                  columns={[
                    { title: "Deduction", dataIndex: "name", key: "name" },
                    { title: "Amount", key: "amt", align: "right", render: (_, d) => amountText(d) },
                    { title: "Collected", key: "c", render: (_, d) => CUTOFF_LABEL[d.cutoffApplication] || "Every cut-off" },
                    {
                      title: "",
                      key: "s",
                      render: (_, d) =>
                        d.replacedByEmployee ? <Tag>Replaced by the employee&apos;s own figure</Tag> : <Tag color="blue">Applies</Tag>,
                    },
                  ]}
                />
              </>
            ) : null}

            <Text strong>Incentives & allowances</Text>
            {data.salary?.allowances?.length ? (
              <Table
                size="small"
                rowKey={(a, i) => a._id || i}
                pagination={false}
                style={{ marginTop: 6 }}
                dataSource={data.salary.allowances}
                columns={[
                  { title: "Name", dataIndex: "name", key: "name" },
                  { title: "Amount", dataIndex: "amount", key: "amount", align: "right", render: (v) => peso(v) },
                ]}
              />
            ) : (
              <div>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  None on the salary record (Salary Information › Benefits & Allowances).
                </Text>
              </div>
            )}
          </>
        )}
      </Spin>
    </Modal>
  );
}
