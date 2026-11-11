import { useMemo, useState } from "react";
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
  Space,
  Input,
  Button,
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
  SwapOutlined,
  EditOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import { minutesToHM, peso } from "../../../utils/exportPayroll";
import { formatOverrideValue } from "./payrollOverrideFields";
import {
  DayStatusSelect,
  DeductionsTable,
  OverrideForm,
  OverrideActions,
  AddOverride,
  RemarksEditor,
} from "./PayrollEditors";
import {
  divisionAcronym,
  sectionAcronym,
  positionAcronym,
} from "../../utils/orgAcronyms";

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
  // HR-entered DTR day markers that are paid in full.
  cto: { label: "CTO / Offset", color: "purple", icon: <SwapOutlined /> },
  rso: { label: "RSO", color: "blue", icon: <FileTextOutlined /> },
  leave: { label: "Leave", color: "lime", icon: <CalendarOutlined /> },
  paidStatus: { label: "Paid (marked)", color: "cyan", icon: <CheckCircleOutlined /> },
};

/** Provenance of a day's time records (see the payroll engine's `dataSource`). */
const RECORD_SOURCE_META = {
  biometric: { label: "From the uploaded biometric scan", color: "green", short: "scan" },
  flashFill: { label: "Completed by Flash Fill from biometric logs", color: "blue", short: "filled" },
  manual: { label: "Manual HR correction entered in View DTR", color: "orange", short: "manual" },
  blank: { label: "Left blank for the employee to hand-write — deducted", color: "red", short: "blank" },
};

const SPECIAL_TYPES = new Set([
  "nationalHoliday",
  "localHoliday",
  "suspension",
  "training",
  "wfh",
  "cto",
  "rso",
  "leave",
  "paidStatus",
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
  paidMarked: { label: "Paid (CTO/RSO/Leave)", color: "#722ed1" },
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
    case "cto":
    case "rso":
    case "leave":
    case "paidStatus":
      return "paidMarked";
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
 *
 * EDITING THE DAILY BREAKDOWN
 * ---------------------------
 * When `onEditDay` is supplied, the four punch columns become editable. A save
 * writes a DTRResolution for that day — the same record the DTR screen and the
 * printed Form 48 read — and the caller then recomputes through the payroll
 * engine. Nothing is written directly to a payroll figure: the punches remain
 * the input and every total stays engine-derived, so the payroll register and
 * the DTR can never disagree about what the employee worked.
 *
 * EDITING THE OTHER TABS
 * ----------------------
 * Each optional handler turns on editing for one tab, and each writes to the
 * employee's source record before the caller recomputes:
 *   onEditDeduction(deduction, { method, amount?, percentage? })  → the employee's deduction
 *   onSaveOverride({ field, value, reason }) / onClearOverride(field) → HR override
 *   onSaveRemarks(text)                                             → HR remarks
 * Special Days reuses onEditDay to change a day's marker (CTO, Leave, RSO …).
 * An approved / locked payroll is read-only until it is reopened.
 *
 * @param {{ row: object, meta?: object, onEditDay?: (dateKey, entry) => Promise<void> }} props
 */
export default function PayrollDetailContent({
  row,
  meta,
  onEditDay: onEditDayProp,
  onEditDeduction: onEditDeductionProp,
  onSaveOverride: onSaveOverrideProp,
  onClearOverride: onClearOverrideProp,
  onSaveRemarks: onSaveRemarksProp,
}) {
  // Released figures are never edited in place: the server refuses it too.
  const frozen = ["approved", "locked", "finalized"].includes(row?.payrollStatus);
  const anyEditor = !!(onEditDayProp || onEditDeductionProp || onSaveOverrideProp || onSaveRemarksProp);
  const onEditDay = frozen ? undefined : onEditDayProp;
  const onEditDeduction = frozen ? undefined : onEditDeductionProp;
  const onSaveOverride = frozen ? undefined : onSaveOverrideProp;
  const onClearOverride = frozen ? undefined : onClearOverrideProp;
  const onSaveRemarks = frozen ? undefined : onSaveRemarksProp;
  const [overrideEditField, setOverrideEditField] = useState(null);

  const specialDays = useMemo(
    () => (row?.days || []).filter((d) => SPECIAL_TYPES.has(d.type)),
    [row],
  );

  // Which day is open for editing, and the draft values for its four punches.
  const [editingKey, setEditingKey] = useState(null);
  const [draft, setDraft] = useState({});
  const [savingDay, setSavingDay] = useState(false);

  const beginEdit = (record) => {
    setEditingKey(record.date);
    setDraft({
      timeIn: record.timeIn || "",
      breakOut: record.breakOut || "",
      breakIn: record.breakIn || "",
      timeOut: record.timeOut || "",
    });
  };

  const cancelEdit = () => {
    setEditingKey(null);
    setDraft({});
  };

  const commitEdit = async () => {
    if (!onEditDay || !editingKey) return;
    setSavingDay(true);
    try {
      await onEditDay(editingKey, draft);
      setEditingKey(null);
      setDraft({});
    } catch {
      // The handler reported the error; keep the row open so nothing typed is lost.
    } finally {
      setSavingDay(false);
    }
  };

  if (!row) return null;

  const cutoff = meta?.cutoff;
  const cutoffText = cutoff
    ? `${dayjs(cutoff.start).format("MMM D")} – ${dayjs(cutoff.end).format("MMM D, YYYY")}`
    : "—";

  // Paid non-working days (holidays, suspensions, training, CTO/RSO/leave) are
  // credited a full rendered day, so they belong on BOTH sides of this ratio —
  // counting them only in "Rendered" made a clean cut-off read as over 100%.
  const requiredTotal =
    (row.requiredMinutesPerDay || 0) *
    ((row.numWorkingDays || 0) + (row.paidExcusedDays || 0));
  const renderedPct = requiredTotal
    ? Math.min(
        100,
        Math.round((row.totalRenderedMinutes / requiredTotal) * 100),
      )
    : 0;
  // Base salary is the cut-off salary before premium; gross adds the premium.
  const base = row.baseSalary ?? row.grossCutOffPay ?? row.cutoffBaseSalary;
  const gross = row.grossPay ?? base;
  const deductionPct = gross
    ? Math.min(100, Math.round(((row.totalDeductions || 0) / gross) * 100))
    : 0;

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
              title="Gross Pay"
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

      {/* ── Who this row is ────────────────────────────────────────────────────
          Position, unit and fund used to live only in the table's expandable
          "+" row, which this modal replaced. Without them the modal identified
          an employee by name alone — not enough when two people share a
          surname, and the fund is what the register is grouped by. */}
      <Descriptions
        size="small"
        column={{ xs: 1, sm: 2, md: 3 }}
        bordered
        style={{ marginBottom: 12, fontSize: 12 }}
      >
        <Descriptions.Item label="Employee">
          <Text strong style={{ fontSize: 12 }}>{row.name || "—"}</Text>
          {row.empId ? (
            <Text type="secondary" style={{ fontSize: 11 }}> · {row.empId}</Text>
          ) : null}
        </Descriptions.Item>
        <Descriptions.Item label="Position">
          {positionAcronym(row.position || row.designation) || "—"}
        </Descriptions.Item>
        <Descriptions.Item label="Division / Section">
          {[divisionAcronym(row.division), sectionAcronym(row.sectionOrUnit)]
            .filter(Boolean)
            .join(" / ") || "—"}
        </Descriptions.Item>
        <Descriptions.Item label="Fund / Assignment">
          {[row.fund, row.assignment].filter(Boolean).join(" / ") || "—"}
        </Descriptions.Item>
        <Descriptions.Item label="Paid non-working">
          {row.paidExcusedDays || 0}
          <Text type="secondary" style={{ fontSize: 11 }}>
            {" "}
            (hol {row.holidayDays || 0} · susp {row.suspensionDays || 0})
          </Text>
        </Descriptions.Item>
        <Descriptions.Item label="Training / CTO / RSO">
          {row.trainingDays || 0} / {row.ctoDays || 0} / {row.rsoDays || 0}
        </Descriptions.Item>
      </Descriptions>

      {/* ── Compact summary table ── */}
      <Descriptions
        size="small"
        column={{ xs: 1, sm: 2 }}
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
          {row.workingDaysPerMonth ? (
            <Text type="secondary" style={{ fontSize: 11 }}>
              {" "}
              (÷ {row.workingDaysPerMonth}/mo)
            </Text>
          ) : null}
        </Descriptions.Item>
        <Descriptions.Item label="Days Present">
          {row.daysPresent ?? "—"}
        </Descriptions.Item>
        <Descriptions.Item label="Rendered">
          {minutesToHM(row.totalRenderedMinutes)}
        </Descriptions.Item>
        <Descriptions.Item label="Required">
          {minutesToHM(requiredTotal)}
        </Descriptions.Item>
        <Descriptions.Item label="Late / Undertime">
          {Math.round(row.lateMinutes || 0)} min ({minutesToHM(row.lateMinutes)})
        </Descriptions.Item>
        <Descriptions.Item label="Tardiness">
          {minutesToHM(row.tardinessMinutes ?? 0)}
        </Descriptions.Item>
        <Descriptions.Item label="Overtime">
          {minutesToHM(row.overtimeMinutes)}
        </Descriptions.Item>
        <Descriptions.Item label="Absent Days">
          {row.absentDays}
          {row.incompleteDays ? (
            <Text type="secondary" style={{ fontSize: 11 }}>
              {" "}
              + {row.incompleteDays} incomplete
            </Text>
          ) : null}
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
        <Descriptions.Item label="Cut-off Salary">{peso(base)}</Descriptions.Item>
        {Number(row.premium) ? (
          <Descriptions.Item label="Add: Premium">
            <Text type="success">+ {peso(row.premium)}</Text>
          </Descriptions.Item>
        ) : null}
        <Descriptions.Item label="Gross Pay">
          <Text strong>{peso(gross)}</Text>
        </Descriptions.Item>
        <Descriptions.Item label="Less: Late / Undertime">
          <Text type="danger">− {peso(row.lateDeduction)}</Text>
        </Descriptions.Item>
        <Descriptions.Item label="Less: Absence">
          <Text type="danger">− {peso(row.absenceDeduction)}</Text>
        </Descriptions.Item>
        {(row.deductions || []).map((d, i) => (
          <Descriptions.Item
            key={i}
            label={`Less: ${d.name}${d.method === "percentage" ? ` (${d.rate}%)` : ""}`}
          >
            <Text type="danger">− {peso(d.appliedAmount)}</Text>
          </Descriptions.Item>
        ))}
        <Descriptions.Item
          label={
            row.taxExempt
              ? "Less: Withholding Tax (exempt)"
              : `Less: Withholding Tax (${row.taxRatePercent || 0}% of ${peso(row.taxableIncome)})`
          }
        >
          {row.taxExempt ? (
            <Tooltip title={row.taxExemptReason}>
              <Tag style={{ fontSize: 10 }}>exempt</Tag>
            </Tooltip>
          ) : (
            <Text type="danger">− {peso(row.taxAmount)}</Text>
          )}
        </Descriptions.Item>
        <Descriptions.Item label="Net Pay">
          <Text strong style={{ color: "#3f8600", fontSize: 13 }}>
            {peso(netPay)}
          </Text>
        </Descriptions.Item>
      </Descriptions>
    </>
  );

  // ── HR overrides: System / Override / Final / Difference ──
  const overrides = row.overrides || [];
  const allowFinalTotal = meta?.payrollRules?.allowFinalTotalOverride !== false;
  const overrideTools = onSaveOverride ? (
    overrideEditField ? (
      <div className="payroll-override-panel">
        <OverrideForm
          row={row}
          initialField={overrideEditField}
          allowFinalTotal={allowFinalTotal}
          onSave={onSaveOverride}
          onDone={() => setOverrideEditField(null)}
        />
      </div>
    ) : (
      <AddOverride row={row} allowFinalTotal={allowFinalTotal} onSave={onSaveOverride} />
    )
  ) : null;
  const overridesBody = overrides.length ? (
    <>
      <Alert
        type="warning"
        showIcon
        style={{ marginBottom: 10 }}
        message="This payroll contains HR adjustments"
        description="The system-computed figure is preserved alongside every override. Net pay was recalculated by the payroll engine from the overridden values."
      />
      <Table
        size="small"
        className="payroll-detail-table"
        rowKey="field"
        pagination={false}
        dataSource={overrides}
        scroll={{ x: "max-content" }}
        columns={[
          {
            title: "Field",
            dataIndex: "label",
            key: "label",
            render: (v, r) => <span style={cellStyle}>{v || r.field}</span>,
          },
          {
            title: "System Computation",
            dataIndex: "systemValue",
            key: "systemValue",
            align: "right",
            render: (v, r) => (
              <Text type="secondary" style={cellStyle}>
                {formatOverrideValue(r.kind, v)}
              </Text>
            ),
          },
          {
            title: "HR Override",
            dataIndex: "overrideValue",
            key: "overrideValue",
            align: "right",
            render: (v, r) => (
              <Text style={cellStyle}>{formatOverrideValue(r.kind, v)}</Text>
            ),
          },
          {
            title: "Final Value",
            dataIndex: "finalValue",
            key: "finalValue",
            align: "right",
            render: (v, r) => (
              <Text strong style={cellStyle}>
                {formatOverrideValue(r.kind, v)}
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
                <Text
                  type={n < 0 ? "danger" : n > 0 ? "success" : "secondary"}
                  style={cellStyle}
                >
                  {n > 0 ? "+" : ""}
                  {formatOverrideValue(r.kind, v)}
                </Text>
              );
            },
          },
          {
            title: "Reason",
            dataIndex: "reason",
            key: "reason",
            render: (v) => <span style={cellStyle}>{v || "—"}</span>,
          },
          {
            title: "Changed By",
            dataIndex: "changedByName",
            key: "changedByName",
            render: (v) => <span style={cellStyle}>{v || "—"}</span>,
          },
          {
            title: "Changed At",
            dataIndex: "changedAt",
            key: "changedAt",
            render: (v) => (
              <span style={cellStyle}>
                {v ? dayjs(v).format("MMM D, YYYY h:mm A") : "—"}
              </span>
            ),
          },
          ...(onSaveOverride && onClearOverride
            ? [
                {
                  title: "",
                  key: "actions",
                  width: 130,
                  fixed: "right",
                  render: (_, o) => (
                    <OverrideActions override={o} onEdit={setOverrideEditField} onClear={onClearOverride} />
                  ),
                },
              ]
            : []),
        ]}
      />
      {row.systemComputed ? (
        <Descriptions
          size="small"
          column={1}
          bordered
          title="System vs Final"
          style={{ marginTop: 12 }}
          labelStyle={{ width: "60%" }}
          contentStyle={{ textAlign: "right", whiteSpace: "nowrap" }}
        >
          <Descriptions.Item label="System net pay">
            {peso(row.systemComputed.netPay)}
          </Descriptions.Item>
          <Descriptions.Item label="Final net pay">
            <Text strong>{peso(netPay)}</Text>
          </Descriptions.Item>
          <Descriptions.Item label="Net effect of overrides">
            {(() => {
              const diff = (Number(netPay) || 0) - (Number(row.systemComputed.netPay) || 0);
              return (
                <Text type={diff < 0 ? "danger" : diff > 0 ? "success" : "secondary"}>
                  {diff > 0 ? "+" : ""}
                  {peso(diff)}
                </Text>
              );
            })()}
          </Descriptions.Item>
          {/* Only a hand-set final total breaks the gross-less-deductions
              identity, so it is called out rather than left for someone to spot
              in a reconciliation. Every other override re-runs the pipeline and
              still ties out. */}
          {row.finalTotalOverridden ? (
            <Descriptions.Item label="Final total set by hand">
              <Text type="warning">
                {peso(row.computedNetPay)} computed →{" "}
                {Number(row.netPayAdjustment) > 0 ? "+" : ""}
                {peso(row.netPayAdjustment)} adjustment. Gross less deductions
                does not equal net on this row.
              </Text>
            </Descriptions.Item>
          ) : null}
        </Descriptions>
      ) : null}
    </>
  ) : (
    <Empty
      image={Empty.PRESENTED_IMAGE_SIMPLE}
      description="No HR overrides on this payroll record — every figure is system-computed."
    />
  );
  const overridesTab = (
    <>
      {overrideTools}
      {overridesBody}
    </>
  );

  // Save / Cancel / Edit actions shared by the Daily Breakdown and Special Days.
  const dayEditColumn = (label) => ({
    title: "Actions",
    key: "edit",
    width: 110,
    fixed: "right",
    render: (_, r) =>
      editingKey === r.date ? (
        <Space size={4}>
          <Button size="small" type="primary" loading={savingDay} onClick={commitEdit} style={{ fontSize: 11 }}>
            Save
          </Button>
          <Button size="small" onClick={cancelEdit} disabled={savingDay} style={{ fontSize: 11 }}>
            Cancel
          </Button>
        </Space>
      ) : (
        <Button
          size="small"
          type="primary"
          icon={<EditOutlined />}
          disabled={!!editingKey}
          onClick={() => beginEdit(r)}
          style={{ fontSize: 11 }}
        >
          {label}
        </Button>
      ),
  });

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
      width: onEditDay ? 170 : 100,
      render: (_, r) =>
        editingKey === r.date ? (
          <DayStatusSelect
            value={draft.workStatus ?? r.statusRaw ?? r.status ?? ""}
            onChange={(v) => setDraft((d) => ({ ...d, workStatus: v }))}
          />
        ) : (
          <TypeTag record={r} />
        ),
    },
    ...[
      ["In", "timeIn", 84],
      ["Break Out", "breakOut", 90],
      ["Break In", "breakIn", 90],
      ["Out", "timeOut", 84],
    ].map(([title, key, width]) => ({
      title,
      dataIndex: key,
      key,
      width: onEditDay ? width + 12 : width,
      render: (v, r) =>
        editingKey === r.date ? (
          <Input
            size="small"
            value={draft[key]}
            placeholder="—"
            style={{ fontSize: 11, padding: "0 4px" }}
            onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
            onPressEnter={commitEdit}
          />
        ) : (
          <span style={cellStyle}>{v || "—"}</span>
        ),
    })),
    {
      // Where this day's four times came from. Flash Fill completions and manual
      // corrections are applied by payroll exactly as the printed DTR form
      // applies them, so the provenance is shown rather than left implicit.
      title: "Source",
      dataIndex: "dataSource",
      key: "dataSource",
      width: 92,
      render: (v) => {
        const m = RECORD_SOURCE_META[v];
        if (!m) return <Text type="secondary" style={cellStyle}>—</Text>;
        return (
          <Tooltip title={m.label}>
            <Tag color={m.color} style={{ fontSize: 10, marginInlineEnd: 0 }}>
              {m.short}
            </Tag>
          </Tooltip>
        );
      },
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
    {
      // WHY the day came out the way it did ("Incomplete DTR punches", "No
      // biometric record", "Holiday — with pay"). The engine already says it;
      // leaving it off the table meant HR had to infer a full-day deduction
      // from a 3-punch row on their own.
      title: "Remarks",
      dataIndex: "remarks",
      key: "remarks",
      width: 200,
      render: (v, r) => (
        <span className="payroll-day-remarks">
          {v || (r.label ? r.label : "—")}
        </span>
      ),
    },
    // Only present when the caller supplies a save handler, so the read-only
    // payroll views are unchanged.
    ...(onEditDay ? [dayEditColumn("Edit")] : []),
  ];

  const dailyTab = (
    <>
      {onEditDay ? (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 8, fontSize: 12 }}
          message="Editing a day's times or status saves a DTR correction and recomputes this payroll."
          description="The same correction appears on View Daily Time Record and on the printed Form 48, and a saved payroll record is updated. Times use the format shown, e.g. 7:15 AM; the status (CTO, Leave, RSO …) is paid or deducted per Payroll Settings."
        />
      ) : null}
      <Table
        size="small"
        className="payroll-detail-table"
        rowKey="date"
        columns={dayColumns}
        dataSource={row.days || []}
        pagination={false}
        scroll={{ x: "max-content", y: 460 }}
        locale={{ emptyText: "No daily records in this cut-off." }}
        // Totals for the two columns HR reconciles against the summary: the
        // deduction minutes tie to "Late / Undertime" + absences, the peso
        // column to Late + Absence deductions. Per-day amounts are rounded
        // individually, so this can differ from the summary by a few centavos —
        // never by pesos.
        summary={(data) => {
          const mins = data.reduce((s, d) => s + (Number(d.deductionMinutes) || 0), 0);
          const amt = data.reduce((s, d) => s + (Number(d.deductionAmount) || 0), 0);
          const rendered = data.reduce((s, d) => s + (Number(d.renderedMinutes) || 0), 0);
          // Column indexes: Date, Type, In, Break Out, Break In, Out, Source,
          // Rendered, Deduction, Amount, Remarks[, Edit]
          return (
            <Table.Summary fixed>
              <Table.Summary.Row>
                <Table.Summary.Cell index={0} colSpan={7}>
                  <Text strong style={cellStyle}>
                    Totals ({data.length} day{data.length === 1 ? "" : "s"})
                  </Text>
                </Table.Summary.Cell>
                <Table.Summary.Cell index={7} align="right">
                  <Text strong style={cellStyle}>{minutesToHM(rendered)}</Text>
                </Table.Summary.Cell>
                <Table.Summary.Cell index={8} align="right">
                  <Text strong type={mins > 0 ? "danger" : undefined} style={cellStyle}>
                    {minutesToHM(mins)}
                  </Text>
                </Table.Summary.Cell>
                <Table.Summary.Cell index={9} align="right">
                  <Text strong type={amt > 0 ? "danger" : undefined} style={cellStyle}>
                    {peso(amt)}
                  </Text>
                </Table.Summary.Cell>
                <Table.Summary.Cell index={10} colSpan={onEditDay ? 2 : 1}>
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    = Late {peso(row.lateDeduction)} + Absence {peso(row.absenceDeduction)}
                  </Text>
                </Table.Summary.Cell>
              </Table.Summary.Row>
            </Table.Summary>
          );
        }}
      />
    </>
  );

  const deductionsTab = row.deductions?.length ? (
    <DeductionsTable deductions={row.deductions} onEdit={onEditDeduction} />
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
          width: onEditDay ? 180 : 140,
          render: (_, r) =>
            editingKey === r.date ? (
              <DayStatusSelect
                value={draft.workStatus ?? r.statusRaw ?? r.status ?? ""}
                onChange={(v) => setDraft((d) => ({ ...d, workStatus: v }))}
              />
            ) : (
              <TypeTag record={r} />
            ),
        },
        {
          title: "Reference / Title",
          key: "ref",
          width: 300,
          render: (_, r) => (
            <span className="payroll-reference-cell">
              {r.detail || r.label || "—"}
            </span>
          ),
        },
        {
          title: "Treatment",
          dataIndex: "remarks",
          width: 160,
          key: "remarks",
          // width: 160,
          render: (v) => <span style={cellStyle}>{v || "—"}</span>,
        },
        ...(onEditDay ? [dayEditColumn("Change status")] : []),
      ]}
    />
  ) : (
    <Empty
      image={Empty.PRESENTED_IMAGE_SIMPLE}
      description="No holidays, suspensions, trainings, or WFH in this cut-off."
    />
  );

  const remarksTab = (
    <>
      <Descriptions size="small" column={1} bordered>
        <Descriptions.Item label="Computation Status">
          <Tag
            color={row.computationStatus === "ready" || row.status === "ready" ? "green" : "orange"}
            style={{ fontSize: 11 }}
          >
            {row.computationStatus || row.status || "—"}
          </Tag>
        </Descriptions.Item>
        <Descriptions.Item label="Payroll Status">
          <Tag style={{ fontSize: 11 }}>{row.payrollStatus || "Unsaved"}</Tag>
        </Descriptions.Item>
        <Descriptions.Item label="Salary Computation Method">
          {row.salaryComputationMethod === "proportional-days"
            ? "Proportional — daily rate × working days"
            : "Fixed cut-off — monthly ÷ cut-offs per month"}
        </Descriptions.Item>
        <Descriptions.Item label="Working Days Counted">
          {row.numWorkingDays}
        </Descriptions.Item>
        <Descriptions.Item label="Attendance Factor">
          {row.factor != null ? `${(row.factor * 100).toFixed(2)}%` : "—"}
        </Descriptions.Item>
        <Descriptions.Item label="Holidays / Trainings / Suspensions / WFH">
          {row.holidayDays || 0} / {row.trainingDays || 0} / {row.suspensionDays || 0} /{" "}
          {row.wfhDays || 0}
        </Descriptions.Item>
        <Descriptions.Item label="CTO / RSO / Leave days">
          {row.ctoDays || 0} / {row.rsoDays || 0} / {row.leaveDays || 0}
        </Descriptions.Item>
        <Descriptions.Item label="Time-record source">
          <Space size={4} wrap>
            {[
              ["biometric", row.biometricDays],
              ["flashFill", row.flashFilledDays],
              ["manual", row.manualDays],
              ["blank", row.blankDays],
            ]
              .filter(([, n]) => Number(n) > 0)
              .map(([k, n]) => (
                <Tooltip key={k} title={RECORD_SOURCE_META[k].label}>
                  <Tag color={RECORD_SOURCE_META[k].color} style={{ fontSize: 10 }}>
                    {n} {RECORD_SOURCE_META[k].short}
                  </Tag>
                </Tooltip>
              ))}
            {!(
              row.biometricDays ||
              row.flashFilledDays ||
              row.manualDays ||
              row.blankDays
            ) ? (
              <Text type="secondary" style={{ fontSize: 12 }}>No time records</Text>
            ) : null}
          </Space>
        </Descriptions.Item>
        <Descriptions.Item label="System remarks">{row.remarks || "—"}</Descriptions.Item>
      </Descriptions>

      {onSaveRemarks || row.hrRemarks ? (
        <RemarksEditor
          value={row.hrRemarks}
          by={row.hrRemarksBy}
          at={row.hrRemarksAt}
          onSave={onSaveRemarks}
        />
      ) : null}

      {(row.exceptions || []).length ? (
        <Alert
          type="warning"
          showIcon
          style={{ marginTop: 12 }}
          message="Computation exceptions"
          description={
            <ul style={{ margin: 0, paddingInlineStart: 18, fontSize: 12 }}>
              {row.exceptions.map((e, i) => (
                <li key={i}>{e.message}</li>
              ))}
            </ul>
          }
        />
      ) : null}

      {row.approvedByName || row.lockedByName ? (
        <Descriptions size="small" column={1} bordered title="Approval" style={{ marginTop: 12 }}>
          {row.approvedByName ? (
            <Descriptions.Item label="Approved by">
              {row.approvedByName}
              {row.approvedAt ? ` · ${dayjs(row.approvedAt).format("MMM D, YYYY h:mm A")}` : ""}
            </Descriptions.Item>
          ) : null}
          {row.lockedByName ? (
            <Descriptions.Item label="Locked by">
              {row.lockedByName}
              {row.lockedAt ? ` · ${dayjs(row.lockedAt).format("MMM D, YYYY h:mm A")}` : ""}
            </Descriptions.Item>
          ) : null}
        </Descriptions>
      ) : null}
    </>
  );

  return (
    <>
    {frozen && anyEditor ? (
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 8 }}
        message={`This payroll is ${row.payrollStatus} — its figures are read-only.`}
        description="Reopen the record from Payroll Management to edit time records, deductions, overrides or remarks."
      />
    ) : null}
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
          key: "overrides",
          label: (
            <span>
              <EditOutlined /> Overrides ({overrides.length})
            </span>
          ),
          children: overridesTab,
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
    </>
  );
}
