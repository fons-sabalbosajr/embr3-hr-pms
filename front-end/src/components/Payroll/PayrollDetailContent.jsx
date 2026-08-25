import { useMemo } from "react";
import {
  Tabs,
  Table,
  Tag,
  Alert,
  Row,
  Col,
  Progress,
  Tooltip,
  Typography,
  Empty,
  Descriptions,
  Card,
  Statistic,
} from "antd";
import {
  WarningOutlined,
  CalendarOutlined,
  HomeOutlined,
  ReadOutlined,
  StopOutlined,
  LaptopOutlined,
  ClockCircleOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  ExclamationCircleOutlined,
  UnorderedListOutlined,
  MinusCircleOutlined,
  ScheduleOutlined,
  FileTextOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import { minutesToHM, peso } from "../../../utils/exportPayroll";

const { Text } = Typography;

// Type presentation: label + colour + icon. Detail text comes from the record.
const TYPE_META = {
  regular: { label: "Regular", color: "green", icon: <CheckCircleOutlined /> },
  nationalHoliday: {
    label: "National Holiday",
    color: "gold",
    icon: <CalendarOutlined />,
  },
  localHoliday: {
    label: "Local Holiday",
    color: "orange",
    icon: <CalendarOutlined />,
  },
  suspension: { label: "Suspension", color: "volcano", icon: <StopOutlined /> },
  training: { label: "Training", color: "geekblue", icon: <ReadOutlined /> },
  wfh: { label: "WFH", color: "cyan", icon: <LaptopOutlined /> },
  restDay: { label: "Rest Day", color: "default", icon: <HomeOutlined /> },
  absent: { label: "Absent", color: "red", icon: <CloseCircleOutlined /> },
  incomplete: {
    label: "Incomplete DTR",
    color: "red",
    icon: <ExclamationCircleOutlined />,
  },
};

const SPECIAL_TYPES = new Set([
  "nationalHoliday",
  "localHoliday",
  "suspension",
  "training",
  "wfh",
]);
const cellStyle = { fontSize: 12 };

// Render a Type cell as a wrapping tag (+ tooltip with full detail).
function TypeTag({ record }) {
  const meta = TYPE_META[record.type] || TYPE_META.regular;
  const full = record.label ? `${meta.label} — ${record.label}` : meta.label;
  const tooltip =
    record.detail && record.detail !== record.label
      ? `${full}\n${record.detail}`
      : record.remarks || full;
  return (
    <Tooltip title={tooltip}>
      <Tag color={meta.color} icon={meta.icon} className="payroll-type-tag">
        <span>
          {meta.label}
          {record.label ? (
            <>
              <br />
              <span style={{ fontWeight: 400, opacity: 0.9 }}>
                {record.label}
              </span>
            </>
          ) : null}
        </span>
      </Tag>
    </Tooltip>
  );
}

// Attendance-cube status → corporate (muted) colour + label. Training is a
// distinct colour so it never reads as an ordinary present day.
const CUBE_STATUS = {
  present: { label: "Present", color: "#4c9a2a" },
  training: { label: "Training", color: "#2f54eb" },
  wfh: { label: "Work-from-home", color: "#08979c" },
  holiday: { label: "Holiday", color: "#d4a017" },
  suspension: { label: "Suspension", color: "#b34700" },
  absent: { label: "Absent", color: "#cf1322" },
  incomplete: { label: "Incomplete", color: "#d46b08" },
  rest: { label: "Rest day", color: "var(--payroll-cube-rest, #e0e0e0)" },
};

const cubeStatusOf = (d) => {
  switch (d.type) {
    case "training":
      return "training";
    case "wfh":
      return "wfh";
    case "nationalHoliday":
    case "localHoliday":
      return "holiday";
    case "suspension":
      return "suspension";
    case "restDay":
      return "rest";
    case "absent":
      return "absent";
    case "incomplete":
      return "incomplete";
    default:
      return "present";
  }
};

/**
 * Compact attendance calendar. Cubes flow left-to-right and wrap to use the full
 * modal width (no horizontal scroll), giving HR a fast visual read of present /
 * training / absent / rest days within the selected payroll period.
 */
function AttendanceCalendar({ days = [] }) {
  if (!days.length) return null;

  // Only show legend entries actually present in this period.
  const present = new Set(days.map(cubeStatusOf));
  const legend = Object.entries(CUBE_STATUS).filter(([k]) => present.has(k));

  return (
    <div className="payroll-cal">
      <div className="payroll-cal__grid">
        {days.map((d) => {
          const st = cubeStatusOf(d);
          const meta = CUBE_STATUS[st];
          const times = [d.timeIn, d.timeOut].filter(Boolean).join(" – ");
          const tip = (
            <div style={{ fontSize: 12 }}>
              <div><strong>{dayjs(d.date).format("MMM D, YYYY")}</strong> ({d.weekdayShort || d.weekday})</div>
              <div>Status: {meta.label}{d.label ? ` — ${d.label}` : ""}</div>
              {times ? <div>Time: {times}</div> : null}
              {Number(d.deductionAmount) > 0 ? <div>Deduction: {peso(d.deductionAmount)}</div> : null}
              {d.remarks ? <div>{d.remarks}</div> : null}
            </div>
          );
          return (
            <Tooltip key={d.date} title={tip}>
              <span
                className={`payroll-cube${st === "rest" ? " payroll-cube--light-text" : ""}`}
                style={{ background: meta.color }}
                aria-label={`${d.date} ${meta.label}`}
              >
                {dayjs(d.date).date()}
              </span>
            </Tooltip>
          );
        })}
      </div>
      <div className="payroll-cal__legend">
        {legend.map(([k, m]) => (
          <span key={k} className="payroll-cal__legend-item">
            <span className="payroll-cube payroll-cube--sm" style={{ background: m.color }} />
            <Text type="secondary" style={{ fontSize: 11 }}>{m.label}</Text>
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * Compact, tabbed payroll breakdown (no modal wrapper). Reused by the payroll
 * page detail modal and the employee-profile payroll modal.
 * @param {{ row: object, meta?: object }} props
 */
export default function PayrollDetailContent({ row, meta }) {
  const specialDays = useMemo(
    () => (row?.days || []).filter((d) => SPECIAL_TYPES.has(d.type)),
    [row],
  );

  if (!row) return null;

  const cutoff = meta?.cutoff;
  const cutoffText = cutoff
    ? `${dayjs(cutoff.start).format("MMM D")} – ${dayjs(cutoff.end).format("MMM D, YYYY")}`
    : "—";

  const requiredTotal =
    (row.requiredMinutesPerDay || 0) * (row.numWorkingDays || 0);
  const renderedPct = requiredTotal
    ? Math.min(
        100,
        Math.round((row.totalRenderedMinutes / requiredTotal) * 100),
      )
    : 0;
  const deductionPct = row.grossCutOffPay
    ? Math.min(
        100,
        Math.round(((row.totalDeductions || 0) / row.grossCutOffPay) * 100),
      )
    : 0;
  const gross = row.grossCutOffPay ?? row.cutoffBaseSalary;

  if (row.disabled) {
    return (
      <Alert
        type="warning"
        showIcon
        icon={<WarningOutlined />}
        message="Payroll computation disabled"
        description={row.reason}
      />
    );
  }

  const netPay = row.netPay ?? row.netCutoffSalary;

  const summaryTab = (
    <>
      {/* ── Compact cut-off tag inside Summary ── */}
      <div style={{ marginBottom: 10 }}>
        <Tag icon={<CalendarOutlined />} style={{ fontSize: 11 }}>
          Cut-off: {cutoffText}
        </Tag>
        {row.salaryType ? (
          <Tag color="blue" style={{ fontSize: 11, marginLeft: 4 }}>
            {row.salaryType}
          </Tag>
        ) : null}
      </div>

      {/* ── Corporate pay-at-a-glance header (Gross → Deductions → Net) ── */}
      <Card size="small" className="payroll-stat-card" style={{ marginBottom: 12 }}>
        <Row gutter={[12, 8]} align="middle">
          <Col xs={12} sm={8}>
            <Statistic
              title="Gross Cut-off Pay"
              value={gross || 0}
              precision={2}
              prefix="₱"
              valueStyle={{ fontSize: 18 }}
            />
          </Col>
          <Col xs={12} sm={8}>
            <Statistic
              title="Total Deductions"
              value={row.totalDeductions || 0}
              precision={2}
              prefix="₱"
              valueStyle={{ fontSize: 18, color: "#cf1322" }}
            />
          </Col>
          <Col xs={24} sm={8}>
            <Statistic
              title="Net Cut-off Pay"
              value={netPay || 0}
              precision={2}
              prefix="₱"
              valueStyle={{ fontSize: 20, color: "#3f8600", fontWeight: 600 }}
            />
          </Col>
        </Row>
      </Card>

      {/* ── Compact summary table ── */}
      <Descriptions
        size="small"
        column={2}
        bordered
        style={{ marginBottom: 12, fontSize: 12 }}
      >
        <Descriptions.Item label="Monthly Rate">
          {peso(row.monthlyRate)}
        </Descriptions.Item>
        <Descriptions.Item label="Daily Rate">
          {peso(row.dailyRate)}
        </Descriptions.Item>
        <Descriptions.Item label="Hourly Rate">
          {peso(row.hourlyRate)}
        </Descriptions.Item>
        <Descriptions.Item label="Working Days">
          {row.numWorkingDays}
        </Descriptions.Item>
        <Descriptions.Item label="Rendered">
          {minutesToHM(row.totalRenderedMinutes)}
        </Descriptions.Item>
        <Descriptions.Item label="Required">
          {minutesToHM(requiredTotal)}
        </Descriptions.Item>
        <Descriptions.Item label="Late">
          {minutesToHM(row.lateMinutes)}
        </Descriptions.Item>
        <Descriptions.Item label="Undertime">
          {minutesToHM(row.undertimeMinutes)}
        </Descriptions.Item>
        <Descriptions.Item label="Overtime">
          {minutesToHM(row.overtimeMinutes)}
        </Descriptions.Item>
        <Descriptions.Item label="Absent Days">
          {row.absentDays}
        </Descriptions.Item>
      </Descriptions>

      {/* ── Progress bars ── */}
      <Row gutter={[16, 6]} style={{ marginBottom: 12 }}>
        <Col xs={24} md={12}>
          <Text style={{ fontSize: 11 }}>Rendered vs Required</Text>
          <Progress
            percent={renderedPct}
            size="small"
            status={renderedPct >= 100 ? "success" : "active"}
          />
        </Col>
        <Col xs={24} md={12}>
          <Text style={{ fontSize: 11 }}>Deduction impact on gross</Text>
          <Progress percent={deductionPct} size="small" strokeColor="#cf1322" />
        </Col>
      </Row>

      {/* ── Attendance calendar (GitHub-style cubes) ── */}
      {(row.days || []).length ? (
        <div style={{ marginBottom: 12 }}>
          <Text style={{ fontSize: 11 }}>Attendance overview</Text>
          <AttendanceCalendar days={row.days} />
        </div>
      ) : null}

      {/* ── Net Pay Breakdown (constrained width, right-aligned amounts) ── */}
      <Descriptions
        size="small"
        column={1}
        bordered
        title="Net Pay Breakdown"
        className="payroll-netpay"
        labelStyle={{ width: "60%" }}
        contentStyle={{ textAlign: "right", whiteSpace: "nowrap" }}
      >
        <Descriptions.Item label="Gross Cut-off Pay">
          {peso(gross)}
        </Descriptions.Item>
        <Descriptions.Item label="Less: Attendance">
          <Text type="danger">− {peso(row.attendanceDeduction)}</Text>
        </Descriptions.Item>
        {row.taxAmount ? (
          <Descriptions.Item
            label={`Less: Withholding Tax (${row.taxRatePercent}%)`}
          >
            <Text type="danger">− {peso(row.taxAmount)}</Text>
          </Descriptions.Item>
        ) : null}
        {(row.deductions || []).map((d, i) => (
          <Descriptions.Item
            key={i}
            label={`Less: ${d.name}${d.method === "percentage" ? ` (${d.rate}%)` : ""}`}
          >
            <Text type="danger">− {peso(d.appliedAmount)}</Text>
          </Descriptions.Item>
        ))}
        <Descriptions.Item label="Net Cut-off Pay">
          <Text strong style={{ color: "#3f8600", fontSize: 13 }}>
            {peso(netPay)}
          </Text>
        </Descriptions.Item>
      </Descriptions>
    </>
  );

  const dayColumns = [
    {
      title: "Date / Day",
      dataIndex: "date",
      key: "date",
      width: 120,
      render: (d, r) => (
        <div style={cellStyle}>
          <div>{dayjs(d).format("MMM D, YYYY")}</div>
          <Text type="secondary" style={{ fontSize: 11 }}>
            {r.weekday}
          </Text>
        </div>
      ),
    },
    {
      title: "Type",
      key: "type",
      width: 100,
      render: (_, r) => <TypeTag record={r} />,
    },
    {
      title: "In",
      dataIndex: "timeIn",
      key: "timeIn",
      width: 84,
      render: (v) => <span style={cellStyle}>{v || "—"}</span>,
    },
    {
      title: "Break Out",
      dataIndex: "breakOut",
      key: "breakOut",
      width: 90,
      render: (v) => <span style={cellStyle}>{v || "—"}</span>,
    },
    {
      title: "Break In",
      dataIndex: "breakIn",
      key: "breakIn",
      width: 90,
      render: (v) => <span style={cellStyle}>{v || "—"}</span>,
    },
    {
      title: "Out",
      dataIndex: "timeOut",
      key: "timeOut",
      width: 84,
      render: (v) => <span style={cellStyle}>{v || "—"}</span>,
    },
    {
      title: "Rendered",
      dataIndex: "renderedMinutes",
      key: "rendered",
      width: 86,
      align: "right",
      render: (m) => <span style={cellStyle}>{minutesToHM(m)}</span>,
    },
    {
      title: "Deduction",
      dataIndex: "deductionMinutes",
      key: "deduction",
      width: 84,
      align: "right",
      render: (m) =>
        m > 0 ? (
          <Text type="danger" style={cellStyle}>
            {minutesToHM(m)}
          </Text>
        ) : (
          <span style={cellStyle}>{minutesToHM(m)}</span>
        ),
    },
    {
      title: "Amount of Deductions",
      dataIndex: "deductionAmount",
      key: "deductionAmount",
      width: 108,
      align: "right",
      render: (amt) => {
        const val = Number(amt) || 0;
        return val > 0 ? (
          <Text type="danger" style={cellStyle}>
            {peso(val)}
          </Text>
        ) : (
          <span style={cellStyle}>{peso(0)}</span>
        );
      },
    },
  ];

  const dailyTab = (
    <Table
      size="small"
      className="payroll-detail-table"
      rowKey="date"
      columns={dayColumns}
      dataSource={row.days || []}
      pagination={false}
      scroll={{ x: "max-content", y: 460 }}
      locale={{ emptyText: "No daily records in this cut-off." }}
    />
  );

  const deductionsTab = row.deductions?.length ? (
    <Table
      size="small"
      className="payroll-detail-table"
      rowKey={(_, i) => i}
      pagination={false}
      dataSource={row.deductions}
      scroll={{ x: "max-content" }}
      columns={[
        {
          title: "Deduction",
          dataIndex: "name",
          key: "name",
          render: (v) => <span style={cellStyle}>{v}</span>,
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
          render: (v) => <span style={cellStyle}>{v}</span>,
        },
        {
          title: "Rate",
          dataIndex: "rate",
          key: "rate",
          align: "right",
          render: (v, r) => (
            <span style={cellStyle}>
              {r.method === "percentage" ? `${v}%` : peso(v)}
            </span>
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
      ]}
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
          </Table.Summary.Row>
        );
      }}
    />
  ) : (
    <Empty
      image={Empty.PRESENTED_IMAGE_SIMPLE}
      description="No configured deductions applied."
    />
  );

  const specialTab = specialDays.length ? (
    <Table
      size="small"
      className="payroll-detail-table"
      rowKey="date"
      pagination={false}
      dataSource={specialDays}
      scroll={{ x: "max-content" }}
      columns={[
        {
          title: "Date / Day",
          dataIndex: "date",
          key: "date",
          width: 110,
          render: (d, r) => (
            <div style={cellStyle}>
              <div>{dayjs(d).format("MMM D, YYYY")}</div>
              <Text type="secondary" style={{ fontSize: 11 }}>
                {r.weekday}
              </Text>
            </div>
          ),
        },
        {
          title: "Type",
          key: "type",
          width: 140,
          render: (_, r) => <TypeTag record={r} />,
        },
        {
          title: "Reference / Title",
          key: "ref",
          render: (_, r) => (
            <span className="payroll-reference-cell">
              {r.detail || r.label || "—"}
            </span>
          ),
        },
        {
          title: "Treatment",
          dataIndex: "remarks",
          key: "remarks",
          // width: 160,
          render: (v) => <span style={cellStyle}>{v || "—"}</span>,
        },
      ]}
    />
  ) : (
    <Empty
      image={Empty.PRESENTED_IMAGE_SIMPLE}
      description="No holidays, suspensions, trainings, or WFH in this cut-off."
    />
  );

  const remarksTab = (
    <Descriptions size="small" column={1} bordered>
      <Descriptions.Item label="Status">
        <Tag
          color={row.status === "ready" ? "green" : "orange"}
          style={{ fontSize: 11 }}
        >
          {row.status || "—"}
        </Tag>
      </Descriptions.Item>
      <Descriptions.Item label="Working Days Counted">
        {row.numWorkingDays}
      </Descriptions.Item>
      <Descriptions.Item label="Attendance Factor">
        {row.factor != null ? `${(row.factor * 100).toFixed(2)}%` : "—"}
      </Descriptions.Item>
      <Descriptions.Item label="Holidays / Trainings / Suspensions / WFH">
        {row.holidayDays || 0} / {row.trainingDays || 0} /{" "}
        {row.suspensionDays || 0} / {row.wfhDays || 0}
      </Descriptions.Item>
      <Descriptions.Item label="Remarks">
        {row.remarks || "—"}
      </Descriptions.Item>
    </Descriptions>
  );

  return (
    <Tabs
      size="small"
      items={[
        {
          key: "summary",
          label: (
            <span>
              <ClockCircleOutlined /> Summary
            </span>
          ),
          children: summaryTab,
        },
        {
          key: "daily",
          label: (
            <span>
              <UnorderedListOutlined /> Daily Breakdown
            </span>
          ),
          children: dailyTab,
        },
        {
          key: "deductions",
          label: (
            <span>
              <MinusCircleOutlined /> Deductions ({row.deductions?.length || 0})
            </span>
          ),
          children: deductionsTab,
        },
        {
          key: "special",
          label: (
            <span>
              <ScheduleOutlined /> Special Days ({specialDays.length})
            </span>
          ),
          children: specialTab,
        },
        {
          key: "remarks",
          label: (
            <span>
              <FileTextOutlined /> Remarks
            </span>
          ),
          children: remarksTab,
        },
      ]}
    />
  );
}
