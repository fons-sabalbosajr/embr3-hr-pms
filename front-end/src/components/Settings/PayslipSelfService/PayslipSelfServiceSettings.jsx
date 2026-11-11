import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Card,
  Space,
  Switch,
  InputNumber,
  Button,
  Typography,
  Alert,
  Table,
  Tag,
  DatePicker,
  Segmented,
  Input,
  Tooltip,
  Spin,
} from "antd";
import {
  ThunderboltOutlined,
  RobotOutlined,
  ReloadOutlined,
  SaveOutlined,
  CheckCircleFilled,
  CloseCircleFilled,
  MailOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import axiosInstance from "../../../api/axiosInstance";
import useNotify from "../../../hooks/useNotify";

const { Text, Paragraph } = Typography;

/**
 * Settings › Payslip Self-Service.
 *
 * The switch lets employees download their payslip right after requesting it
 * on the public portal — but only for a month VERA finds complete on their
 * record. The readiness list below is VERA's check for every employee, so HR
 * can see exactly who still needs encoding (salary rate, deductions, the
 * month's time records) and an email on file for the download code.
 */
export default function PayslipSelfServiceSettings() {
  const { message } = useNotify();
  const [cfg, setCfg] = useState(null);
  const [draft, setDraft] = useState({ enabled: false, codeTtlMinutes: 15 });
  const [saving, setSaving] = useState(false);

  const [period, setPeriod] = useState(dayjs().subtract(1, "month").startOf("month"));
  const [report, setReport] = useState(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [filter, setFilter] = useState("incomplete");
  const [search, setSearch] = useState("");

  const loadSettings = useCallback(async () => {
    try {
      const { data } = await axiosInstance.get("/payslip-requests/self-service/settings");
      setCfg(data.data);
      setDraft({ enabled: !!data.data.enabled, codeTtlMinutes: data.data.codeTtlMinutes || 15 });
    } catch {
      message.error("Failed to load the payslip self-service setting.");
    }
  }, [message]);

  const loadReport = useCallback(async () => {
    setLoadingReport(true);
    try {
      const { data } = await axiosInstance.get("/payslip-requests/self-service/readiness", {
        params: { period: period.format("YYYY-MM") },
      });
      setReport(data);
    } catch {
      message.error("VERA could not build the readiness list.");
    } finally {
      setLoadingReport(false);
    }
  }, [period, message]);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);
  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const save = async () => {
    setSaving(true);
    try {
      const { data } = await axiosInstance.put("/payslip-requests/self-service/settings", draft);
      setCfg(data.data);
      message.success(draft.enabled ? "Payslip self-service is ON." : "Payslip self-service is OFF.");
    } catch (err) {
      message.error(err?.response?.data?.message || "Failed to save the setting.");
    } finally {
      setSaving(false);
    }
  };

  const dirty = cfg && (draft.enabled !== !!cfg.enabled || draft.codeTtlMinutes !== cfg.codeTtlMinutes);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (report?.data || [])
      .filter((r) => (filter === "all" ? true : filter === "ready" ? r.ready && r.hasEmail : !r.ready || !r.hasEmail))
      .filter((r) => !q || `${r.name} ${r.empId}`.toLowerCase().includes(q));
  }, [report, filter, search]);

  const checkCell = (key) => (_, r) => {
    const c = r.checks.find((x) => x.key === key);
    return c?.ok ? (
      <CheckCircleFilled style={{ color: "#52c41a" }} aria-label="complete" />
    ) : (
      <Tooltip title={c?.fix}>
        <CloseCircleFilled style={{ color: "#cf1322" }} aria-label="missing" />
      </Tooltip>
    );
  };

  const columns = [
    {
      title: "Employee",
      key: "name",
      render: (_, r) => (
        <div>
          <Text strong style={{ fontSize: 13 }}>{r.name}</Text>
          <div>
            <Text type="secondary" style={{ fontSize: 11 }}>
              {r.empId} {r.empType ? `· ${r.empType}` : ""}
            </Text>
          </div>
        </div>
      ),
    },
    { title: "Salary rate", key: "salary", align: "center", width: 100, render: checkCell("salary") },
    { title: "Deductions", key: "deductions", align: "center", width: 100, render: checkCell("deductions") },
    { title: "Time records", key: "timeRecords", align: "center", width: 110, render: checkCell("timeRecords") },
    {
      title: "Email on file",
      key: "email",
      align: "center",
      width: 110,
      render: (_, r) =>
        r.hasEmail ? (
          <CheckCircleFilled style={{ color: "#52c41a" }} aria-label="on file" />
        ) : (
          <Tooltip title="No email on the employee's record. The download code can only be sent to an address on file — it is saved automatically the first time HR emails this employee a DTR or payslip.">
            <MailOutlined style={{ color: "#d48806" }} aria-label="none on file" />
          </Tooltip>
        ),
    },
    {
      title: "VERA",
      key: "status",
      width: 260,
      render: (_, r) =>
        r.ready && r.hasEmail ? (
          <Tag color="green">Ready for instant download</Tag>
        ) : (
          <div style={{ fontSize: 12 }}>
            {r.missing.map((m) => (
              <div key={m}>• {m}</div>
            ))}
            {!r.hasEmail ? <div>• Add an email to the employee's record</div> : null}
          </div>
        ),
    },
  ];

  return (
    <Space direction="vertical" size={16} style={{ width: "100%" }}>
      <Card
        title={
          <Space>
            <ThunderboltOutlined />
            <span>Payslip Self-Service</span>
          </Space>
        }
        extra={
          <Button type="primary" icon={<SaveOutlined />} loading={saving} disabled={!dirty} onClick={save}>
            Save
          </Button>
        }
      >
        {!cfg ? (
          <Spin />
        ) : (
          <>
            <Space align="start" size={14} wrap>
              <Switch
                checked={draft.enabled}
                onChange={(v) => setDraft((d) => ({ ...d, enabled: v }))}
                checkedChildren="ON"
                unCheckedChildren="OFF"
              />
              <div style={{ maxWidth: 720 }}>
                <Text strong>Let employees download their payslip right after requesting it</Text>
                <Paragraph type="secondary" style={{ marginBottom: 0, fontSize: 13 }}>
                  On the public request portal, VERA checks each requested month. When the employee&apos;s
                  record is complete, a one-time code is emailed to the address <strong>already on their
                  record</strong> and the payslip — computed from their <strong>current deductions and
                  incentives</strong> — downloads as soon as they enter it. Anything incomplete goes to HR as
                  usual, with VERA&apos;s note of what to encode.
                </Paragraph>
              </div>
            </Space>
            <Space style={{ marginTop: 14 }} align="center" wrap>
              <Text>Download code expires after</Text>
              <InputNumber
                min={5}
                max={60}
                value={draft.codeTtlMinutes}
                onChange={(v) => setDraft((d) => ({ ...d, codeTtlMinutes: v || 15 }))}
                addonAfter="minutes"
                style={{ width: 160 }}
              />
            </Space>
            {cfg.updatedByName ? (
              <div style={{ marginTop: 10 }}>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  Last changed by {cfg.updatedByName}
                  {cfg.updatedAt ? ` · ${dayjs(cfg.updatedAt).format("MMM D, YYYY h:mm A")}` : ""}
                </Text>
              </div>
            ) : null}
            <Alert
              type="info"
              showIcon
              style={{ marginTop: 14 }}
              message="What the employee receives"
              description="Gross pay for the month, the attendance deductions and every encoded deduction, withholding tax, the employee's incentives and allowances (Salary Information › Benefits & Allowances), and the resulting net pay. HR overrides already saved for that month are applied; their internal reasons are not printed."
            />
          </>
        )}
      </Card>

      <Card
        title={
          <Space>
            <RobotOutlined />
            <span>VERA readiness check</span>
            {report ? (
              <Tag color={report.readyCount ? "green" : "default"}>
                {report.readyCount} of {report.data.length} ready · {report.periodLabel}
              </Tag>
            ) : null}
          </Space>
        }
        extra={
          <Space wrap>
            <DatePicker
              picker="month"
              allowClear={false}
              value={period}
              onChange={(v) => v && setPeriod(v.startOf("month"))}
              disabledDate={(d) => d && d.isAfter(dayjs(), "month")}
            />
            <Button icon={<ReloadOutlined />} onClick={loadReport} loading={loadingReport}>
              Re-check
            </Button>
          </Space>
        }
      >
        <Paragraph type="secondary" style={{ fontSize: 13 }}>
          Who can download a payslip for this month without HR, and what HR still needs to encode for everyone
          else.
        </Paragraph>
        <Space style={{ marginBottom: 12 }} wrap>
          <Segmented
            value={filter}
            onChange={setFilter}
            options={[
              { label: "Needs encoding", value: "incomplete" },
              { label: "Ready", value: "ready" },
              { label: "All", value: "all" },
            ]}
          />
          <Input.Search
            allowClear
            placeholder="Search name or ID"
            onChange={(e) => setSearch(e.target.value)}
            style={{ width: 240 }}
          />
        </Space>
        <Table
          size="small"
          rowKey="employeeId"
          loading={loadingReport}
          columns={columns}
          dataSource={rows}
          pagination={{ pageSize: 15, showSizeChanger: false }}
          scroll={{ x: "max-content" }}
          locale={{ emptyText: filter === "incomplete" ? "Everyone is ready for this month." : "No employees." }}
        />
      </Card>
    </Space>
  );
}
