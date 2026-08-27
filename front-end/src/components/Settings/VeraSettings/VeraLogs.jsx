import { useCallback, useEffect, useState } from "react";
import {
  Card,
  Table,
  Tag,
  Space,
  Typography,
  Select,
  DatePicker,
  Input,
  Button,
  Tooltip,
  Alert,
  Badge,
} from "antd";
import {
  ReloadOutlined,
  SearchOutlined,
  CloseCircleOutlined,
  ThunderboltOutlined,
  BookOutlined,
  SafetyCertificateOutlined,
  RobotOutlined,
  GlobalOutlined,
  ApiOutlined,
  SettingOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";

import { getVeraLogs } from "../../../api/veraAPI";
import "../../Vera/vera.css";
import useNotify from "../../../hooks/useNotify";

const { Text, Paragraph } = Typography;
const { RangePicker } = DatePicker;

/** Presentation per audit action. */
const ACTION_META = {
  "vera:chat": { label: "Chat (staff)", color: "blue", icon: <RobotOutlined /> },
  "vera:public-chat": { label: "Chat (portal)", color: "cyan", icon: <GlobalOutlined /> },
  "vera:test": { label: "Connection test", color: "purple", icon: <ApiOutlined /> },
  "vera:settings:updated": { label: "Settings changed", color: "gold", icon: <SettingOutlined /> },
};

/** How the answer was produced. */
const SOURCE_META = {
  model: { label: "AI model", color: "green", icon: <ThunderboltOutlined /> },
  fallback: { label: "Help library", color: "default", icon: <BookOutlined /> },
  guard: { label: "Refused by guard", color: "red", icon: <SafetyCertificateOutlined /> },
};

const ROLE_COLORS = {
  public: "cyan",
  hr_user: "blue",
  admin: "gold",
  developer: "purple",
};

/**
 * VERA activity log.
 *
 * METADATA ONLY. The question and the answer are never stored anywhere in this
 * system, so they cannot be shown here — what each row records is when, who,
 * which role and page, which knowledge articles matched, whether the AI model
 * answered or a guard refused, and the token cost. That is deliberate: an
 * assistant log that captured message content would become a second copy of
 * whatever staff typed into it.
 */
export default function VeraLogs() {
  const { message } = useNotify();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 25, total: 0 });
  const [filters, setFilters] = useState({
    action: undefined,
    role: undefined,
    source: undefined,
    usedModel: undefined,
    range: null,
    search: "",
  });

  const load = useCallback(
    async (pageNum = 1, pageSize = 25, f = filters) => {
      setLoading(true);
      try {
        const params = {
          pageNum,
          pageSize,
          action: f.action || undefined,
          role: f.role || undefined,
          source: f.source || undefined,
          usedModel: f.usedModel || undefined,
          search: f.search?.trim() || undefined,
          dateFrom: f.range?.[0] ? f.range[0].startOf("day").toISOString() : undefined,
          dateTo: f.range?.[1] ? f.range[1].endOf("day").toISOString() : undefined,
        };
        const res = await getVeraLogs(params);
        setRows(res.data || []);
        setPagination({
          page: res.pagination?.page || 1,
          pageSize: res.pagination?.pageSize || 25,
          total: res.pagination?.total || 0,
        });
      } catch (err) {
        message.error(err?.response?.data?.message || "Failed to load assistant logs");
        setRows([]);
      } finally {
        setLoading(false);
      }
    },
    // `message` is stable from the notify hook; filters are passed explicitly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  useEffect(() => {
    load(1, 25, filters);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applyFilters = (next) => {
    setFilters(next);
    load(1, pagination.pageSize, next);
  };

  const activeFilterCount = [
    filters.action,
    filters.role,
    filters.source,
    filters.usedModel,
    filters.range,
    filters.search?.trim() || null,
  ].filter(Boolean).length;

  const clearFilters = () => {
    const cleared = {
      action: undefined,
      role: undefined,
      source: undefined,
      usedModel: undefined,
      range: null,
      search: "",
    };
    applyFilters(cleared);
  };

  const columns = [
    {
      title: "When",
      dataIndex: "at",
      key: "at",
      width: 150,
      render: (v) => (
        <Tooltip title={dayjs(v).format("dddd, MMMM D, YYYY h:mm:ss A")}>
          <div style={{ fontSize: 12, lineHeight: 1.35 }}>
            <div>{dayjs(v).format("MMM D, h:mm A")}</div>
            <Text type="secondary" style={{ fontSize: 10 }}>
              {dayjs(v).format("ddd")}
            </Text>
          </div>
        </Tooltip>
      ),
    },
    {
      title: "Action",
      dataIndex: "action",
      key: "action",
      width: 150,
      render: (v, r) => {
        const m = ACTION_META[v] || { label: r.actionLabel || v, color: "default" };
        return (
          <Tag color={m.color} icon={m.icon} style={{ fontSize: 10 }}>
            {m.label}
          </Tag>
        );
      },
    },
    {
      title: "User",
      dataIndex: "user",
      key: "user",
      width: 150,
      render: (v, r) => (
        <div style={{ fontSize: 12, lineHeight: 1.35 }}>
          <div>{v || "—"}</div>
          {r.role ? (
            <Tag color={ROLE_COLORS[r.role] || "default"} style={{ fontSize: 9, marginTop: 2 }}>
              {r.role}
            </Tag>
          ) : null}
        </div>
      ),
    },
    {
      title: "Page",
      dataIndex: "page",
      key: "page",
      width: 140,
      render: (v) =>
        v ? (
          <Text code style={{ fontSize: 10 }}>
            {v}
          </Text>
        ) : (
          <Text type="secondary" style={{ fontSize: 11 }}>—</Text>
        ),
    },
    {
      title: "Answered by",
      dataIndex: "source",
      key: "source",
      width: 140,
      render: (v, r) => {
        if (r.action === "vera:settings:updated") {
          return (
            <Tooltip title={(r.changedKeys || []).join(", ") || "no fields listed"}>
              <Text style={{ fontSize: 11 }}>
                {(r.changedKeys || []).length} field
                {(r.changedKeys || []).length === 1 ? "" : "s"} changed
              </Text>
            </Tooltip>
          );
        }
        if (r.action === "vera:test") {
          return r.ok ? (
            <Tag color="green" style={{ fontSize: 10 }}>succeeded</Tag>
          ) : (
            <Tooltip title={r.code}>
              <Tag color="red" style={{ fontSize: 10 }}>failed</Tag>
            </Tooltip>
          );
        }
        const m = SOURCE_META[v] || { label: v || "—", color: "default" };
        return (
          <Tag color={m.color} icon={m.icon} style={{ fontSize: 10 }}>
            {m.label}
          </Tag>
        );
      },
    },
    {
      title: "Matched articles",
      dataIndex: "hitIds",
      key: "hitIds",
      render: (v) =>
        v?.length ? (
          <Tooltip title={v.join(", ")}>
            <Space size={2} wrap>
              {v.slice(0, 3).map((id) => (
                <Tag key={id} style={{ fontSize: 9 }}>
                  {id}
                </Tag>
              ))}
              {v.length > 3 ? (
                <Text type="secondary" style={{ fontSize: 10 }}>
                  +{v.length - 3}
                </Text>
              ) : null}
            </Space>
          </Tooltip>
        ) : (
          <Text type="secondary" style={{ fontSize: 11 }}>none</Text>
        ),
    },
    {
      title: "Length",
      dataIndex: "chars",
      key: "chars",
      width: 78,
      align: "right",
      render: (v) =>
        v == null ? (
          <Text type="secondary" style={{ fontSize: 11 }}>—</Text>
        ) : (
          <Tooltip title="Characters typed. The message itself is not stored.">
            <span style={{ fontSize: 11, fontVariantNumeric: "tabular-nums" }}>{v}</span>
          </Tooltip>
        ),
    },
    {
      title: "Tokens",
      key: "tokens",
      width: 104,
      align: "right",
      render: (_, r) => {
        const total = (r.inputTokens || 0) + (r.outputTokens || 0);
        if (!total) return <Text type="secondary" style={{ fontSize: 11 }}>—</Text>;
        return (
          <Tooltip title={`${r.inputTokens} in / ${r.outputTokens} out`}>
            <span style={{ fontSize: 11, fontVariantNumeric: "tabular-nums" }}>{total}</span>
          </Tooltip>
        );
      },
    },
    {
      title: "Time",
      dataIndex: "durationMs",
      key: "durationMs",
      width: 80,
      align: "right",
      render: (v) =>
        v == null ? (
          <Text type="secondary" style={{ fontSize: 11 }}>—</Text>
        ) : (
          <span style={{ fontSize: 11, fontVariantNumeric: "tabular-nums" }}>{v} ms</span>
        ),
    },
  ];

  return (
    <Card
      size="small"
      title={
        <Space>
          <span>VERA Activity Log</span>
          <Badge count={pagination.total} overflowCount={99999} showZero color="#1f3864" />
        </Space>
      }
      extra={
        <Button
          size="small"
          icon={<ReloadOutlined />}
          onClick={() => load(pagination.page, pagination.pageSize, filters)}
          loading={loading}
        >
          Refresh
        </Button>
      }
    >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message="Metadata only"
        description={
          <span style={{ fontSize: 12 }}>
            Questions and answers are <Text strong>never stored</Text> by this system, so they cannot
            be listed here. Each row records when a message happened, which role and page it came
            from, which knowledge articles matched, whether the AI model answered or a guard refused,
            and what it cost. Portal messages are attributed to “Portal visitor” — no visitor IP is
            retained.
          </span>
        }
      />

      {/* Filter toolbar — one fluid row, matching the payroll toolbar pattern. */}
      <div className="vera-logs-toolbar">
        <Select
          allowClear
          size="small"
          className="vera-logs-toolbar__f"
          placeholder="Action"
          value={filters.action}
          onChange={(v) => applyFilters({ ...filters, action: v })}
          options={Object.entries(ACTION_META).map(([value, m]) => ({
            value,
            label: m.label,
          }))}
        />
        <Select
          allowClear
          size="small"
          className="vera-logs-toolbar__f"
          placeholder="Role"
          value={filters.role}
          onChange={(v) => applyFilters({ ...filters, role: v })}
          options={[
            { value: "public", label: "Portal visitor" },
            { value: "hr_user", label: "HR user" },
            { value: "admin", label: "Admin" },
            { value: "developer", label: "Developer" },
          ]}
        />
        <Select
          allowClear
          size="small"
          className="vera-logs-toolbar__f"
          placeholder="Answered by"
          value={filters.source}
          onChange={(v) => applyFilters({ ...filters, source: v })}
          options={[
            { value: "model", label: "AI model" },
            { value: "fallback", label: "Help library" },
            { value: "guard", label: "Refused by guard" },
          ]}
        />
        <Select
          allowClear
          size="small"
          className="vera-logs-toolbar__f"
          placeholder="Model used"
          value={filters.usedModel}
          onChange={(v) => applyFilters({ ...filters, usedModel: v })}
          options={[
            { value: "true", label: "Model answers only" },
            { value: "false", label: "No model" },
          ]}
        />
        <RangePicker
          size="small"
          className="vera-logs-toolbar__range"
          value={filters.range}
          onChange={(v) => applyFilters({ ...filters, range: v })}
        />
        <Input
          size="small"
          allowClear
          className="vera-logs-toolbar__search"
          prefix={<SearchOutlined style={{ color: "#bfbfbf" }} />}
          placeholder="User, page or article"
          value={filters.search}
          onChange={(e) => setFilters({ ...filters, search: e.target.value })}
          onPressEnter={() => applyFilters(filters)}
        />
        {activeFilterCount > 0 ? (
          <Tooltip title="Clear all filters">
            <Button size="small" type="text" icon={<CloseCircleOutlined />} onClick={clearFilters} />
          </Tooltip>
        ) : null}
      </div>

      <Table
        size="small"
        rowKey="id"
        className="payroll-detail-table"
        columns={columns}
        dataSource={rows}
        loading={loading}
        scroll={{ x: "max-content" }}
        pagination={{
          current: pagination.page,
          pageSize: pagination.pageSize,
          total: pagination.total,
          size: "small",
          showSizeChanger: true,
          pageSizeOptions: [25, 50, 100],
          showTotal: (t, r) => `${r[0]}–${r[1]} of ${t}`,
          onChange: (p, s) => load(p, s, filters),
        }}
        locale={{
          emptyText: (
            <Paragraph type="secondary" style={{ fontSize: 12, margin: "16px 0" }}>
              No assistant activity matches these filters yet.
            </Paragraph>
          ),
        }}
      />
    </Card>
  );
}
