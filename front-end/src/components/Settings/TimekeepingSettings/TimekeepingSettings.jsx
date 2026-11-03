import { useEffect, useState } from "react";
import {
  Card,
  Form,
  Input,
  InputNumber,
  TimePicker,
  Switch,
  Select,
  Checkbox,
  Button,
  Row,
  Col,
  Divider,
  Typography,
  Spin,
  Alert,
  Space,
  Tabs,
  Tag,
} from "antd";
import {
  SaveOutlined,
  ReloadOutlined,
  ClockCircleOutlined,
  DollarOutlined,
  ScheduleOutlined,
  ReadOutlined,
  FileProtectOutlined,
  PercentageOutlined,
  GiftOutlined,
  EditOutlined,
  PrinterOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import axiosInstance from "../../../api/axiosInstance";
import useNotify from "../../../hooks/useNotify";

const { Paragraph, Text } = Typography;

const TIME_STORAGE = "HH:mm"; // 24h stored in DB
const TIME_DISPLAY = "hh:mm A"; // 12h AM/PM shown to users

const WEEKDAYS = [
  { label: "Sun", value: 0 },
  { label: "Mon", value: 1 },
  { label: "Tue", value: 2 },
  { label: "Wed", value: 3 },
  { label: "Thu", value: 4 },
  { label: "Fri", value: 5 },
  { label: "Sat", value: 6 },
];

// Work-schedule / attendance standards (Settings.timekeeping).
const TK_DEFAULTS = {
  requiredHoursPerDay: 10,
  standardStart: "08:00",
  standardEnd: "17:00",
  flexiEnabled: true,
  flexiWindowStart: "07:00",
  flexiWindowEnd: "19:00",
  lunchStart: "12:00",
  lunchEnd: "13:00",
  gracePeriodMinutes: 0,
  workingDays: [1, 2, 3, 4, 5],
  workingDaysPerMonth: 22,
  cutoffType: "semi-monthly",
  cutoffsPerMonth: 2,
  incompletePunchAsAbsent: true,
  holidayHandling: "excused",
  trainingHandling: "excused",
  suspensionHandling: "excused",
  wfhHandling: "rendered",
};

// Compressed Work Week (Settings.timekeeping.compressedWorkWeek).
const CWW_DEFAULTS = {
  enabled: false,
  workDays: [1, 2, 3, 4],
  start: "07:00",
  end: "18:00",
};

// Payroll rules (Settings.payroll). Must mirror DEFAULT_PAYROLL on the server.
const PR_DEFAULTS = {
  salaryComputationMethod: "fixed-cutoff",
  workingDaysBasis: "configured",
  annualSalaryMultiplier: 12,
  salaryEquivalenceRule: "higher",
  taxEnabled: true,
  taxRatePercent: 3,
  taxBase: "net-after-attendance",
  taxExemptAnnualBelow: 0,
  premiumEnabled: false,
  premiumRatePercent: 20,
  premiumTaxable: true,
  premiumCutoffAllocation: "second",
  allowHrOverride: true,
  requireOverrideReason: true,
  requireOverrideApproval: false,
  allowFinalTotalOverride: false,
};

const DAY_STATUS_DEFAULTS = {
  absent: "unpaid",
  holiday: "paid",
  rso: "paid",
  cto: "paid",
  suspension: "paid",
  wellness: "paid",
  leave: "paid",
};

const REPORT_DEFAULTS = {
  organizationName: "Environmental Management Bureau",
  officeName: "Region III",
  headerNote: "",
  footerNote: "",
  preparedByLabel: "Prepared by",
  reviewedByLabel: "Reviewed by",
  approvedByLabel: "Approved by",
  preparedByName: "",
  reviewedByName: "",
  approvedByName: "",
  dateFormat: "MMMM D, YYYY",
  currencySymbol: "PHP ",
};

const DTR_FORM_DEFAULTS = {
  supervisorLabel: "Section Incharge/Supervisor",
  undertimeDisplay: "both",
};

const UNDERTIME_DISPLAY_OPTIONS = [
  { label: "Per day and period total", value: "both" },
  { label: "Period total only", value: "total" },
  { label: "Per day only (no total)", value: "daily" },
  { label: "Hidden — leave blank to fill in by hand", value: "none" },
];

// Free-text DTR markers HR types in View DTR, and how payroll treats each.
const DAY_STATUS_META = [
  { key: "absent", label: "ABSENT", hint: "No record / unauthorized absence" },
  { key: "holiday", label: "HOLIDAY", hint: "Legal or special holiday typed on the DTR" },
  { key: "rso", label: "RSO", hint: "Regional Special Order / official business" },
  { key: "cto", label: "CTO", hint: "Offset / compensatory time off" },
  { key: "suspension", label: "SUSPENSION", hint: "Work suspension" },
  { key: "wellness", label: "WELLNESS", hint: "Wellness program (COS)" },
  { key: "leave", label: "LEAVE", hint: "Approved vacation / sick leave" },
];

const PAID_OPTIONS = [
  { label: "With pay (full day credited)", value: "paid" },
  { label: "Without pay (full-day deduction)", value: "unpaid" },
];

// Convert an "HH:mm" string to a dayjs object for TimePicker.
const toDayjs = (hm) => (hm ? dayjs(hm, TIME_STORAGE) : null);
// Convert a dayjs object back to "HH:mm".
const toHM = (d) => (d && dayjs(d).isValid() ? dayjs(d).format(TIME_STORAGE) : null);
const hmToMin = (hm) => {
  if (!hm) return null;
  const [h, m] = hm.split(":").map(Number);
  return h * 60 + m;
};

// Hours a fixed schedule requires: start to end, less the break inside it.
// Mirrors applyCompressedWorkWeek() on the server.
const scheduleHours = (start, end, lunchStart, lunchEnd) => {
  const s = hmToMin(toHM(start));
  const e = hmToMin(toHM(end));
  if (s === null || e === null || s >= e) return null;
  const ls = hmToMin(toHM(lunchStart)) ?? 12 * 60;
  const le = hmToMin(toHM(lunchEnd)) ?? 13 * 60;
  return (e - s - Math.max(0, Math.min(e, le) - Math.max(s, ls))) / 60;
};

export default function TimekeepingSettings() {
  const { message } = useNotify();
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const cwwEnabled = Form.useWatch("cwwEnabled", form);
  const cwwHours = scheduleHours(
    Form.useWatch("cwwStart", form),
    Form.useWatch("cwwEnd", form),
    Form.useWatch("lunchStart", form),
    Form.useWatch("lunchEnd", form)
  );

  const applyToForm = (tk, payroll, dtrForm) => {
    const t = { ...TK_DEFAULTS, ...(tk || {}) };
    const cww = { ...CWW_DEFAULTS, ...(tk?.compressedWorkWeek || {}) };
    const p = { ...PR_DEFAULTS, ...(payroll || {}) };
    const dsh = { ...DAY_STATUS_DEFAULTS, ...(payroll?.dayStatusHandling || {}) };
    const rep = { ...REPORT_DEFAULTS, ...(payroll?.report || {}) };
    const df = { ...DTR_FORM_DEFAULTS, ...(dtrForm || {}) };

    form.setFieldsValue({
      // Work schedule
      requiredHoursPerDay: t.requiredHoursPerDay,
      gracePeriodMinutes: t.gracePeriodMinutes,
      workingDays: t.workingDays,
      standardStart: toDayjs(t.standardStart),
      standardEnd: toDayjs(t.standardEnd),
      flexiEnabled: t.flexiEnabled,
      flexiWindowStart: toDayjs(t.flexiWindowStart),
      flexiWindowEnd: toDayjs(t.flexiWindowEnd),
      lunchStart: toDayjs(t.lunchStart),
      lunchEnd: toDayjs(t.lunchEnd),
      // Compressed Work Week
      cwwEnabled: !!cww.enabled,
      cwwWorkDays: cww.workDays,
      cwwStart: toDayjs(cww.start),
      cwwEnd: toDayjs(cww.end),
      // Period
      cutoffType: t.cutoffType,
      cutoffsPerMonth: t.cutoffsPerMonth,
      workingDaysPerMonth: t.workingDaysPerMonth,
      // Attendance handling
      incompletePunchAsAbsent: t.incompletePunchAsAbsent,
      holidayHandling: t.holidayHandling,
      trainingHandling: t.trainingHandling,
      suspensionHandling: t.suspensionHandling,
      wfhHandling: t.wfhHandling,
      // Salary
      salaryComputationMethod: p.salaryComputationMethod,
      workingDaysBasis: p.workingDaysBasis,
      annualSalaryMultiplier: p.annualSalaryMultiplier,
      salaryEquivalenceRule: p.salaryEquivalenceRule,
      // Tax
      taxEnabled: p.taxEnabled,
      taxRatePercent: p.taxRatePercent,
      taxBase: p.taxBase,
      taxExemptAnnualBelow: p.taxExemptAnnualBelow,
      // Premium
      premiumEnabled: p.premiumEnabled,
      premiumRatePercent: p.premiumRatePercent,
      premiumTaxable: p.premiumTaxable,
      premiumCutoffAllocation: p.premiumCutoffAllocation,
      // Overrides
      allowHrOverride: p.allowHrOverride,
      requireOverrideReason: p.requireOverrideReason,
      requireOverrideApproval: p.requireOverrideApproval,
      allowFinalTotalOverride: p.allowFinalTotalOverride,
      // Day statuses
      ...Object.fromEntries(DAY_STATUS_META.map((d) => [`status_${d.key}`, dsh[d.key]])),
      // Report
      ...Object.fromEntries(Object.keys(REPORT_DEFAULTS).map((k) => [`report_${k}`, rep[k]])),
      // DTR form
      supervisorLabel: df.supervisorLabel,
      undertimeDisplay: df.undertimeDisplay,
    });
  };

  const load = async () => {
    setLoading(true);
    try {
      const res = await axiosInstance.get("/settings");
      applyToForm(res.data?.timekeeping, res.data?.payroll, res.data?.dtrForm);
    } catch {
      message.error("Failed to load payroll settings");
      applyToForm(TK_DEFAULTS, PR_DEFAULTS, DTR_FORM_DEFAULTS);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onSave = async () => {
    let values;
    try {
      await form.validateFields();
      // The whole store, so fields locked by Compressed Work Week still save.
      values = form.getFieldsValue(true);
    } catch {
      return; // validation errors already shown inline
    }

    const payload = {
      timekeeping: {
        requiredHoursPerDay: Number(values.requiredHoursPerDay),
        gracePeriodMinutes: Number(values.gracePeriodMinutes),
        cutoffType: values.cutoffType,
        cutoffsPerMonth: Number(values.cutoffsPerMonth),
        workingDaysPerMonth: Number(values.workingDaysPerMonth),
        // Kept in sync so installations still reading the legacy field agree
        // with the payroll-level rate.
        taxRatePercent: Number(values.taxRatePercent),
        flexiEnabled: !!values.flexiEnabled,
        incompletePunchAsAbsent: !!values.incompletePunchAsAbsent,
        holidayHandling: values.holidayHandling,
        trainingHandling: values.trainingHandling,
        suspensionHandling: values.suspensionHandling,
        wfhHandling: values.wfhHandling,
        workingDays: values.workingDays,
        standardStart: toHM(values.standardStart),
        standardEnd: toHM(values.standardEnd),
        flexiWindowStart: toHM(values.flexiWindowStart),
        flexiWindowEnd: toHM(values.flexiWindowEnd),
        lunchStart: toHM(values.lunchStart),
        lunchEnd: toHM(values.lunchEnd),
        compressedWorkWeek: {
          enabled: !!values.cwwEnabled,
          workDays: values.cwwWorkDays || [],
          start: toHM(values.cwwStart),
          end: toHM(values.cwwEnd),
        },
      },
      payroll: {
        salaryComputationMethod: values.salaryComputationMethod,
        workingDaysBasis: values.workingDaysBasis,
        annualSalaryMultiplier: Number(values.annualSalaryMultiplier),
        salaryEquivalenceRule: values.salaryEquivalenceRule,
        taxEnabled: !!values.taxEnabled,
        taxRatePercent: Number(values.taxRatePercent),
        taxBase: values.taxBase,
        taxExemptAnnualBelow: Number(values.taxExemptAnnualBelow) || 0,
        premiumEnabled: !!values.premiumEnabled,
        premiumRatePercent: Number(values.premiumRatePercent),
        premiumTaxable: !!values.premiumTaxable,
        premiumCutoffAllocation: values.premiumCutoffAllocation,
        allowHrOverride: !!values.allowHrOverride,
        requireOverrideReason: !!values.requireOverrideReason,
        requireOverrideApproval: !!values.requireOverrideApproval,
        allowFinalTotalOverride: !!values.allowFinalTotalOverride,
        dayStatusHandling: Object.fromEntries(
          DAY_STATUS_META.map((d) => [d.key, values[`status_${d.key}`]])
        ),
        report: Object.fromEntries(
          Object.keys(REPORT_DEFAULTS).map((k) => [k, values[`report_${k}`] ?? ""])
        ),
      },
      dtrForm: {
        supervisorLabel: (values.supervisorLabel || "Section Incharge/Supervisor").trim(),
        undertimeDisplay: values.undertimeDisplay || "both",
      },
    };

    // Client-side consistency checks (the backend repeats all of these).
    const toMin = hmToMin;
    const cww = payload.timekeeping.compressedWorkWeek;
    if (cww.enabled) {
      if (!cww.workDays.length) {
        message.error("Select at least one Compressed Work Week day.");
        return;
      }
      const hours = scheduleHours(values.cwwStart, values.cwwEnd, values.lunchStart, values.lunchEnd);
      if (hours === null) {
        message.error("Compressed Work Week start must be earlier than the end time.");
        return;
      }
      if (toMin(payload.timekeeping.lunchStart) < toMin(cww.start) || toMin(payload.timekeeping.lunchEnd) > toMin(cww.end)) {
        message.error("The break period must fall inside the Compressed Work Week schedule.");
        return;
      }
      // The payslip screens read the stored required hours directly, so keep
      // it equal to the hours the schedule actually requires.
      payload.timekeeping.requiredHoursPerDay = hours;
    }
    if (toMin(payload.timekeeping.flexiWindowStart) >= toMin(payload.timekeeping.flexiWindowEnd)) {
      message.error("Creditable window start must be earlier than the end time.");
      return;
    }
    if (toMin(payload.timekeeping.lunchStart) >= toMin(payload.timekeeping.lunchEnd)) {
      message.error("Break start must be earlier than break end.");
      return;
    }
    const lunchInsideWindow =
      toMin(payload.timekeeping.lunchStart) >= toMin(payload.timekeeping.flexiWindowStart) &&
      toMin(payload.timekeeping.lunchEnd) <= toMin(payload.timekeeping.flexiWindowEnd);
    if (!lunchInsideWindow) {
      message.error("The break period must fall inside the creditable window.");
      return;
    }

    setSaving(true);
    try {
      const res = await axiosInstance.put("/settings", payload);
      applyToForm(res.data?.timekeeping, res.data?.payroll, res.data?.dtrForm);
      message.success("Payroll settings saved. New computations use these rules.");
    } catch (err) {
      message.error(err?.response?.data?.message || "Failed to save payroll settings");
    } finally {
      setSaving(false);
    }
  };

  // ── Tab: B. Work Schedule ──────────────────────────────────────────────────
  const cwwNote = cwwEnabled ? "Set by the Compressed Work Week schedule above." : undefined;

  const workScheduleTab = (
    <>
      <Divider orientation="left">
        Compressed Work Week
        <Form.Item name="cwwEnabled" valuePropName="checked" noStyle>
          <Switch style={{ marginLeft: 12 }} checkedChildren="On" unCheckedChildren="Off" />
        </Form.Item>
      </Divider>
      <Text type="secondary">
        A fixed schedule, e.g. Monday–Thursday 7:00 AM–6:00 PM with Friday off (encoded as
        “Suspension: Flexible Work Arrangement”). When on, it replaces the creditable window, the
        working days and the required hours below.
      </Text>
      <Row gutter={16} style={{ marginTop: 12 }}>
        <Col xs={24} sm={12} md={8}>
          <Form.Item
            name="cwwWorkDays"
            label="Compressed work days"
            rules={[{ required: !!cwwEnabled, message: "Select at least one day" }]}
          >
            <Checkbox.Group options={WEEKDAYS} disabled={!cwwEnabled} />
          </Form.Item>
        </Col>
        <Col xs={12} sm={6} md={4}>
          <Form.Item name="cwwStart" label="Schedule start" rules={[{ required: !!cwwEnabled, message: "Required" }]}>
            <TimePicker use12Hours format={TIME_DISPLAY} minuteStep={5} style={{ width: "100%" }} disabled={!cwwEnabled} />
          </Form.Item>
        </Col>
        <Col xs={12} sm={6} md={4}>
          <Form.Item name="cwwEnd" label="Schedule end" rules={[{ required: !!cwwEnabled, message: "Required" }]}>
            <TimePicker use12Hours format={TIME_DISPLAY} minuteStep={5} style={{ width: "100%" }} disabled={!cwwEnabled} />
          </Form.Item>
        </Col>
      </Row>
      {cwwEnabled && (
        <Alert
          type="info"
          showIcon
          message={`Fixed schedule — ${cwwHours ?? "?"} required hours per day`}
          description="Late = minutes after the schedule start; undertime = minutes before the schedule end; a break taken past the break period is also deducted. Time before the start or after the end is not credited, so staying late does not offset a late arrival. Days not ticked above are rest days and are never deducted. The grace period below still applies to the tardiness report only."
        />
      )}

      <Divider orientation="left">Standard Day</Divider>
      <Row gutter={16}>
        <Col xs={24} sm={12} md={8}>
          <Form.Item
            name="requiredHoursPerDay"
            label="Required rendered hours / day"
            tooltip="Total creditable hours per working day. A 7 AM–7 PM compressed schedule is 10 hours; the flexible 8 AM–5 PM / 7 AM–4 PM / 9 AM–6 PM schedules are 8."
            rules={[{ required: true, message: "Required" }]}
            extra={cwwNote}
          >
            <InputNumber min={0} max={24} step={0.5} style={{ width: "100%" }} addonAfter="hrs" disabled={cwwEnabled} />
          </Form.Item>
        </Col>
        <Col xs={24} sm={12} md={8}>
          <Form.Item
            name="gracePeriodMinutes"
            label="Grace period"
            tooltip="Minutes of tardiness ignored before a late arrival is reported. Does not change the rendered-hours shortfall."
            rules={[{ required: true, message: "Required" }]}
          >
            <InputNumber min={0} max={240} style={{ width: "100%" }} addonAfter="min" />
          </Form.Item>
        </Col>
        <Col xs={24} sm={12} md={8}>
          <Form.Item
            name="workingDays"
            label="Working days of the week"
            rules={[{ required: true, message: "Select at least one day" }]}
            extra={cwwNote}
          >
            <Checkbox.Group options={WEEKDAYS} disabled={cwwEnabled} />
          </Form.Item>
        </Col>
      </Row>

      <Divider orientation="left">Reference Working Hours</Divider>
      <Text type="secondary">
        Used only to report tardiness. Rendered hours are measured against the creditable window
        below.
      </Text>
      <Row gutter={16} style={{ marginTop: 12 }}>
        <Col xs={12} sm={8} md={6}>
          <Form.Item name="standardStart" label="Work start" rules={[{ required: true, message: "Required" }]}>
            <TimePicker use12Hours format={TIME_DISPLAY} minuteStep={5} style={{ width: "100%" }} disabled={cwwEnabled} />
          </Form.Item>
        </Col>
        <Col xs={12} sm={8} md={6}>
          <Form.Item name="standardEnd" label="Work end" rules={[{ required: true, message: "Required" }]}>
            <TimePicker use12Hours format={TIME_DISPLAY} minuteStep={5} style={{ width: "100%" }} disabled={cwwEnabled} />
          </Form.Item>
        </Col>
      </Row>

      <Divider orientation="left">
        Creditable Window &amp; Break
        <Form.Item name="flexiEnabled" valuePropName="checked" noStyle>
          <Switch style={{ marginLeft: 12 }} checkedChildren="Flexi on" unCheckedChildren="Flexi off" disabled={cwwEnabled} />
        </Form.Item>
      </Divider>
      <Text type="secondary">
        Rendered hours = (break-out or window end, whichever is earlier − time-in or window start,
        whichever is later) + (time-out or window end − break-in or break end). Nothing outside the
        window is credited.{cwwEnabled && " With Compressed Work Week on, the window is the schedule start and end above."}
      </Text>
      <Row gutter={16} style={{ marginTop: 12 }}>
        <Col xs={12} sm={8} md={6}>
          <Form.Item name="flexiWindowStart" label="Window start" rules={[{ required: true, message: "Required" }]}>
            <TimePicker use12Hours format={TIME_DISPLAY} minuteStep={5} style={{ width: "100%" }} disabled={cwwEnabled} />
          </Form.Item>
        </Col>
        <Col xs={12} sm={8} md={6}>
          <Form.Item name="flexiWindowEnd" label="Window end" rules={[{ required: true, message: "Required" }]}>
            <TimePicker use12Hours format={TIME_DISPLAY} minuteStep={5} style={{ width: "100%" }} disabled={cwwEnabled} />
          </Form.Item>
        </Col>
        <Col xs={12} sm={8} md={6}>
          <Form.Item name="lunchStart" label="Break start" rules={[{ required: true, message: "Required" }]}>
            <TimePicker use12Hours format={TIME_DISPLAY} minuteStep={5} style={{ width: "100%" }} />
          </Form.Item>
        </Col>
        <Col xs={12} sm={8} md={6}>
          <Form.Item name="lunchEnd" label="Break end" rules={[{ required: true, message: "Required" }]}>
            <TimePicker use12Hours format={TIME_DISPLAY} minuteStep={5} style={{ width: "100%" }} />
          </Form.Item>
        </Col>
      </Row>
    </>
  );

  // ── Tab: A. Payroll Period ─────────────────────────────────────────────────
  const periodTab = (
    <>
      <Divider orientation="left">Cut-off Scheme</Divider>
      <Row gutter={16}>
        <Col xs={24} sm={12} md={8}>
          <Form.Item
            name="cutoffType"
            label="Cut-off scheme"
            tooltip="How the monthly rate is split. Semi-monthly pays half the monthly rate per cut-off."
            rules={[{ required: true, message: "Required" }]}
          >
            <Select
              options={[
                { label: "Semi-monthly (÷ 2)", value: "semi-monthly" },
                { label: "Monthly (÷ 1)", value: "monthly" },
                { label: "Weekly (÷ 4)", value: "weekly" },
              ]}
            />
          </Form.Item>
        </Col>
        <Col xs={24} sm={12} md={8}>
          <Form.Item
            name="cutoffsPerMonth"
            label="Cut-offs / month (manual override)"
            tooltip="Only used for a custom scheme. Normally derived from the cut-off scheme above."
          >
            <InputNumber min={1} max={31} style={{ width: "100%" }} />
          </Form.Item>
        </Col>
      </Row>
      <Alert
        type="info"
        showIcon
        message="Where the payroll period comes from"
        description="The payroll year, month and cut-off dates are selected per run on Payroll Management — either from an uploaded DTR cut-off record or as a manual date range. This scheme only decides how a monthly rate is divided across cut-offs."
      />
    </>
  );

  // ── Tab: C. Salary ─────────────────────────────────────────────────────────
  const salaryTab = (
    <>
      <Divider orientation="left">Cut-off Salary</Divider>
      <Row gutter={16}>
        <Col xs={24} md={12}>
          <Form.Item
            name="salaryComputationMethod"
            label="Salary computation method"
            rules={[{ required: true, message: "Required" }]}
            tooltip="Fixed cut-off pays the same amount every cut-off regardless of how many working days it contains — absence and late are then deducted from it. Proportional pays only for the working days inside the selected range."
          >
            <Select
              options={[
                { label: "Fixed cut-off — monthly ÷ cut-offs per month", value: "fixed-cutoff" },
                { label: "Proportional — daily rate × working days in range", value: "proportional-days" },
              ]}
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item
            name="workingDaysBasis"
            label="Working-day divisor"
            tooltip="Drives the daily rate (monthly ÷ working days) and the per-minute rate used for late deductions."
          >
            <Select
              options={[
                { label: "Use the configured number below", value: "configured" },
                { label: "Count actual working days in the calendar month", value: "calendar-month" },
              ]}
            />
          </Form.Item>
        </Col>
        <Col xs={24} sm={12} md={8}>
          <Form.Item
            name="workingDaysPerMonth"
            label="Working days / month"
            tooltip="Absence deduction = monthly ÷ this number. Late deduction = monthly ÷ required hours ÷ 60 ÷ this number × late minutes."
            rules={[{ required: true, message: "Required" }]}
          >
            <InputNumber min={1} max={31} style={{ width: "100%" }} addonAfter="days" />
          </Form.Item>
        </Col>
      </Row>

      <Divider orientation="left">Annual &amp; Salary-Table Rules</Divider>
      <Row gutter={16}>
        <Col xs={24} sm={12} md={8}>
          <Form.Item
            name="annualSalaryMultiplier"
            label="Annual salary multiplier"
            tooltip="Annual salary = monthly rate × this multiplier."
            rules={[{ required: true, message: "Required" }]}
          >
            <InputNumber min={1} max={24} style={{ width: "100%" }} addonAfter="months" />
          </Form.Item>
        </Col>
        <Col xs={24} sm={12} md={10}>
          <Form.Item
            name="salaryEquivalenceRule"
            label="Salary equivalence"
            tooltip="Which rate wins when an employee has both a current salary and a proposed salary-table rate. Used by the Salary Equivalence report."
          >
            <Select
              options={[
                { label: "Whichever is higher", value: "higher" },
                { label: "Always the current salary", value: "current" },
                { label: "Always the proposed salary", value: "proposed" },
              ]}
            />
          </Form.Item>
        </Col>
      </Row>
      <Alert
        type="info"
        showIcon
        message="Deduction formulas"
        description="Absence deduction = monthly salary ÷ working days per month × absent days. Late / undertime deduction = monthly salary ÷ required hours ÷ 60 ÷ working days per month × shortfall minutes. Both are computed once, on the server."
      />
    </>
  );

  // ── Tab: D. Attendance ─────────────────────────────────────────────────────
  const attendanceTab = (
    <>
      <Divider orientation="left">Missing &amp; Incomplete Records</Divider>
      <Row gutter={16}>
        <Col xs={24} md={10}>
          <Form.Item
            name="incompletePunchAsAbsent"
            label="Incomplete punches = full-day deduction"
            valuePropName="checked"
            tooltip="When on, a day missing any of the four punches is deducted as a whole absent day."
          >
            <Switch checkedChildren="Yes" unCheckedChildren="No" />
          </Form.Item>
        </Col>
      </Row>

      <Divider orientation="left">Office-Wide Day Types</Divider>
      <Row gutter={16}>
        <Col xs={24} sm={12} md={6}>
          <Form.Item name="holidayHandling" label="Holidays (national + local)">
            <Select
              options={[
                { label: "Count as paid day (no deduction)", value: "excused" },
                { label: "Non-paid / deduct if absent", value: "deducted" },
              ]}
            />
          </Form.Item>
        </Col>
        <Col xs={24} sm={12} md={6}>
          <Form.Item name="suspensionHandling" label="Suspension days">
            <Select
              options={[
                { label: "Count as paid day (no deduction)", value: "excused" },
                { label: "Non-paid / deduct if absent", value: "deducted" },
              ]}
            />
          </Form.Item>
        </Col>
        <Col xs={24} sm={12} md={6}>
          <Form.Item name="trainingHandling" label="Training days">
            <Select
              options={[
                { label: "Count as paid day (no deduction)", value: "excused" },
                { label: "Non-paid / deduct if absent", value: "deducted" },
              ]}
            />
          </Form.Item>
        </Col>
        <Col xs={24} sm={12} md={6}>
          <Form.Item name="wfhHandling" label="Work-from-home days">
            <Select
              options={[
                { label: "Rendered (counted as paid day)", value: "rendered" },
                { label: "Non-paid / deduct if absent", value: "deducted" },
              ]}
            />
          </Form.Item>
        </Col>
      </Row>

      <Divider orientation="left">DTR Day Markers</Divider>
      <Text type="secondary">
        How payroll treats a day HR marked by name on the DTR (View DTR → status). A “with pay” day
        credits the full required hours and is never deducted.
      </Text>
      <Row gutter={16} style={{ marginTop: 12 }}>
        {DAY_STATUS_META.map((d) => (
          <Col xs={24} sm={12} md={8} key={d.key}>
            <Form.Item
              name={`status_${d.key}`}
              label={<Space size={4}><Tag style={{ marginInlineEnd: 0 }}>{d.label}</Tag></Space>}
              tooltip={d.hint}
            >
              <Select options={PAID_OPTIONS} />
            </Form.Item>
          </Col>
        ))}
      </Row>
    </>
  );

  // ── Tab: E. Tax ────────────────────────────────────────────────────────────
  const taxTab = (
    <>
      <Divider orientation="left">Withholding Tax</Divider>
      <Row gutter={16}>
        <Col xs={24} sm={12} md={6}>
          <Form.Item name="taxEnabled" label="Tax enabled" valuePropName="checked">
            <Switch checkedChildren="On" unCheckedChildren="Off" />
          </Form.Item>
        </Col>
        <Col xs={24} sm={12} md={6}>
          <Form.Item
            name="taxRatePercent"
            label="Default tax rate"
            rules={[{ required: true, message: "Required" }]}
          >
            <InputNumber min={0} max={100} step={0.5} style={{ width: "100%" }} addonAfter="%" />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item
            name="taxBase"
            label="Tax computation method"
            tooltip="Net after attendance applies the rate to the cut-off salary less late and absence deductions."
          >
            <Select
              options={[
                { label: "Net after attendance deductions", value: "net-after-attendance" },
                { label: "Full period gross", value: "gross" },
              ]}
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item
            name="taxExemptAnnualBelow"
            label="Auto-exempt below annual salary"
            tooltip="Leave at 0 to disable. Exemption normally requires a certificate on file, which is flagged per employee on the salary record instead."
          >
            <InputNumber
              min={0}
              step={1000}
              style={{ width: "100%" }}
              addonBefore="₱"
              formatter={(v) => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}
              parser={(v) => (v || "").replace(/,/g, "")}
            />
          </Form.Item>
        </Col>
      </Row>
      <Alert
        type="warning"
        showIcon
        message="Tax exemption is a per-employee fact"
        description="A salary below the annual threshold only exempts an employee when a tax-exemption certificate is on file. Set “Tax exempt” on the employee's salary record for that; the automatic threshold above is off by default so no one is silently un-taxed."
      />
    </>
  );

  // ── Tab: F. Premium ────────────────────────────────────────────────────────
  const premiumTab = (
    <>
      <Divider orientation="left">Premium</Divider>
      <Row gutter={16}>
        <Col xs={24} sm={12} md={6}>
          <Form.Item name="premiumEnabled" label="Premium enabled" valuePropName="checked">
            <Switch checkedChildren="On" unCheckedChildren="Off" />
          </Form.Item>
        </Col>
        <Col xs={24} sm={12} md={6}>
          <Form.Item
            name="premiumRatePercent"
            label="Premium rate"
            tooltip="Premium = this rate × the total pay already released inside the premium period."
          >
            <InputNumber min={0} max={100} step={1} style={{ width: "100%" }} addonAfter="%" />
          </Form.Item>
        </Col>
        <Col xs={24} sm={12} md={6}>
          <Form.Item name="premiumTaxable" label="Premium is taxable" valuePropName="checked">
            <Switch checkedChildren="Yes" unCheckedChildren="No" />
          </Form.Item>
        </Col>
        <Col xs={24} sm={12} md={6}>
          <Form.Item name="premiumCutoffAllocation" label="Released on">
            <Select
              options={[
                { label: "First cut-off of the month", value: "first" },
                { label: "Second cut-off of the month", value: "second" },
                { label: "Any cut-off", value: "any" },
              ]}
            />
          </Form.Item>
        </Col>
      </Row>
      <Alert
        type="info"
        showIcon
        message="How the premium is accrued"
        description="The system totals the net pay of every saved cut-off in the payroll year before the current one, applies the premium rate, and offers the result as the employee's premium earning. HR can override the amount per employee on Payroll Management."
      />
    </>
  );

  // ── Tab: G. Overrides ──────────────────────────────────────────────────────
  const overrideTab = (
    <>
      <Divider orientation="left">HR Overrides</Divider>
      <Row gutter={16}>
        <Col xs={24} sm={12} md={8}>
          <Form.Item name="allowHrOverride" label="Allow HR override" valuePropName="checked">
            <Switch checkedChildren="Allowed" unCheckedChildren="Blocked" />
          </Form.Item>
        </Col>
        <Col xs={24} sm={12} md={8}>
          <Form.Item name="requireOverrideReason" label="Require a reason" valuePropName="checked">
            <Switch checkedChildren="Required" unCheckedChildren="Optional" />
          </Form.Item>
        </Col>
        <Col xs={24} sm={12} md={8}>
          <Form.Item
            name="requireOverrideApproval"
            label="Require approval before release"
            valuePropName="checked"
            tooltip="When on, an adjusted payroll must be approved before it can be locked."
          >
            <Switch checkedChildren="Yes" unCheckedChildren="No" />
          </Form.Item>
        </Col>
      </Row>
      <Divider orientation="left">Final Total</Divider>
      <Row gutter={16}>
        <Col xs={24} md={12}>
          <Form.Item
            name="allowFinalTotalOverride"
            label="Allow the final total to be set by hand"
            valuePropName="checked"
            tooltip="Adds “Final Total (Net Pay)” to the override list on Payroll Management."
          >
            <Switch checkedChildren="Allowed" unCheckedChildren="Blocked" />
          </Form.Item>
        </Col>
      </Row>
      <Alert
        type="warning"
        showIcon
        style={{ marginBottom: 12 }}
        message="The final total behaves differently from every other override"
        description="Each override above is an INPUT — the engine re-runs and the arithmetic still ties out. The final total replaces the RESULT, so on any row where it is used, gross less deductions will no longer equal net. The gap is recorded on the record as a net-pay adjustment and raised as an exception on the run, so it stays visible in the breakdown, the payslip and the export. Leave this off unless a figure genuinely has to be set by hand."
      />
      <Alert
        type="info"
        showIcon
        message="What an override records"
        description="An override never replaces the system figure. Both are kept — system value, override value, final value, difference, reason, who changed it and when — and every dependent amount (tax, total deductions, net pay) is recomputed by the payroll engine from the overridden input."
      />
    </>
  );

  // ── Tab: H. Report ─────────────────────────────────────────────────────────
  const reportTab = (
    <>
      <Divider orientation="left">Report Header</Divider>
      <Row gutter={16}>
        <Col xs={24} md={12}>
          <Form.Item name="report_organizationName" label="Organization name">
            <Input allowClear placeholder="Environmental Management Bureau" />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item name="report_officeName" label="Office / region">
            <Input allowClear placeholder="Region III" />
          </Form.Item>
        </Col>
        <Col xs={24}>
          <Form.Item name="report_headerNote" label="Header note">
            <Input allowClear placeholder="Optional line printed under the office name" />
          </Form.Item>
        </Col>
      </Row>

      <Divider orientation="left">Signatories</Divider>
      <Row gutter={16}>
        {[
          ["prepared", "preparedByLabel", "preparedByName"],
          ["reviewed", "reviewedByLabel", "reviewedByName"],
          ["approved", "approvedByLabel", "approvedByName"],
        ].map(([key, labelField, nameField]) => (
          <Col xs={24} md={8} key={key}>
            <Form.Item name={`report_${labelField}`} label="Label">
              <Input allowClear />
            </Form.Item>
            <Form.Item name={`report_${nameField}`} label="Name printed">
              <Input allowClear placeholder="Leave blank for a signature line only" />
            </Form.Item>
          </Col>
        ))}
      </Row>

      <Divider orientation="left">Formatting &amp; Footer</Divider>
      <Row gutter={16}>
        <Col xs={24} sm={12} md={8}>
          <Form.Item name="report_dateFormat" label="Date format">
            <Select
              options={[
                { label: "January 5, 2026", value: "MMMM D, YYYY" },
                { label: "Jan 5, 2026", value: "MMM D, YYYY" },
                { label: "05/01/2026", value: "DD/MM/YYYY" },
                { label: "2026-01-05", value: "YYYY-MM-DD" },
              ]}
            />
          </Form.Item>
        </Col>
        <Col xs={24} sm={12} md={8}>
          <Form.Item name="report_currencySymbol" label="Currency prefix">
            <Input allowClear placeholder="PHP " />
          </Form.Item>
        </Col>
        <Col xs={24}>
          <Form.Item name="report_footerNote" label="Footer note">
            <Input allowClear placeholder="Optional line printed at the bottom of every report" />
          </Form.Item>
        </Col>
      </Row>
    </>
  );

  // ── Tab: DTR generation ────────────────────────────────────────────────────
  const dtrFormTab = (
    <>
      <Divider orientation="left">DTR Form Signatories</Divider>
      <Text type="secondary">
        Configure the signature block printed on generated DTR forms. The immediate section
        supervisor is resolved automatically. To designate WHO signs for a specific employee, use
        DTR Reports &gt; Payroll Signatories.
      </Text>
      <Row gutter={16} style={{ marginTop: 12 }}>
        <Col xs={24} md={12}>
          <Form.Item
            name="supervisorLabel"
            label="Immediate supervisor label"
            tooltip="Text printed under the supervisor signature line."
          >
            <Input placeholder="Section Incharge/Supervisor" allowClear />
          </Form.Item>
        </Col>
      </Row>

      <Divider orientation="left">Undertime Column</Divider>
      <Text type="secondary">
        Choose which undertime figures (hours and minutes) are printed on the generated DTR form.
        The Undertime columns and the Total row are part of CS Form 48 and are always drawn — a
        hidden figure is simply left blank. Payroll deductions are not affected.
      </Text>
      <Row gutter={16} style={{ marginTop: 12 }}>
        <Col xs={24} md={12}>
          <Form.Item
            name="undertimeDisplay"
            label="Undertime printed on the form"
            tooltip="Applies to single and batch DTR printing, including the employee DTR preview."
          >
            <Select options={UNDERTIME_DISPLAY_OPTIONS} />
          </Form.Item>
        </Col>
      </Row>
    </>
  );

  return (
    <Spin spinning={loading}>
      <Card
        title={
          <Space>
            <DollarOutlined />
            <span>Payroll &amp; Timekeeping Settings</span>
          </Space>
        }
        extra={
          <Button icon={<ReloadOutlined />} onClick={load} disabled={loading || saving}>
            Reset
          </Button>
        }
      >
        <Paragraph type="secondary">
          These rules drive the central payroll computation engine — rendered hours, late and
          absence deductions, tax, premium and net pay. Payroll is never computed in the browser, so
          a change here applies to every future computation, export and report.
        </Paragraph>

        <Form form={form} layout="vertical" requiredMark disabled={saving} scrollToFirstError>
          <Tabs
            defaultActiveKey="schedule"
            tabPosition="top"
            items={[
              { key: "schedule", forceRender: true, label: (<span><ClockCircleOutlined /> Work Schedule</span>), children: workScheduleTab },
              { key: "period", forceRender: true, label: (<span><ScheduleOutlined /> Payroll Period</span>), children: periodTab },
              { key: "salary", forceRender: true, label: (<span><DollarOutlined /> Salary</span>), children: salaryTab },
              { key: "attendance", forceRender: true, label: (<span><ReadOutlined /> Attendance</span>), children: attendanceTab },
              { key: "tax", forceRender: true, label: (<span><PercentageOutlined /> Tax</span>), children: taxTab },
              { key: "premium", forceRender: true, label: (<span><GiftOutlined /> Premium</span>), children: premiumTab },
              { key: "overrides", forceRender: true, label: (<span><EditOutlined /> Overrides</span>), children: overrideTab },
              { key: "reports", forceRender: true, label: (<span><PrinterOutlined /> Reports</span>), children: reportTab },
              { key: "dtrform", forceRender: true, label: (<span><FileProtectOutlined /> DTR Generation</span>), children: dtrFormTab },
            ]}
          />

          <Divider style={{ margin: "12px 0" }} />
          <div>
            <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={onSave}>
              Save Payroll Settings
            </Button>
          </div>
        </Form>
      </Card>
    </Spin>
  );
}
