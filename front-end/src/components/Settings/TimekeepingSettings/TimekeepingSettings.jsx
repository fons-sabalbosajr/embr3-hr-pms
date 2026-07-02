import { useEffect, useState } from "react";
import {
  Card,
  Form,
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
} from "antd";
import { SaveOutlined, ReloadOutlined, ClockCircleOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import axiosInstance from "../../../api/axiosInstance";
import useNotify from "../../../hooks/useNotify";

const { Title, Paragraph, Text } = Typography;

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

const DEFAULTS = {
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
  taxRatePercent: 3,
  incompletePunchAsAbsent: true,
  holidayHandling: "excused",
  trainingHandling: "excused",
  suspensionHandling: "excused",
  wfhHandling: "rendered",
};

// Convert an "HH:mm" string to a dayjs object for TimePicker.
const toDayjs = (hm) => (hm ? dayjs(hm, TIME_STORAGE) : null);
// Convert a dayjs object back to "HH:mm".
const toHM = (d) => (d && dayjs(d).isValid() ? dayjs(d).format(TIME_STORAGE) : null);

export default function TimekeepingSettings() {
  const { message } = useNotify();
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const applyToForm = (tk) => {
    const merged = { ...DEFAULTS, ...(tk || {}) };
    form.setFieldsValue({
      requiredHoursPerDay: merged.requiredHoursPerDay,
      gracePeriodMinutes: merged.gracePeriodMinutes,
      cutoffType: merged.cutoffType,
      cutoffsPerMonth: merged.cutoffsPerMonth,
      workingDaysPerMonth: merged.workingDaysPerMonth,
      taxRatePercent: merged.taxRatePercent,
      flexiEnabled: merged.flexiEnabled,
      incompletePunchAsAbsent: merged.incompletePunchAsAbsent,
      holidayHandling: merged.holidayHandling,
      trainingHandling: merged.trainingHandling,
      suspensionHandling: merged.suspensionHandling,
      wfhHandling: merged.wfhHandling,
      workingDays: merged.workingDays,
      standardStart: toDayjs(merged.standardStart),
      standardEnd: toDayjs(merged.standardEnd),
      flexiWindowStart: toDayjs(merged.flexiWindowStart),
      flexiWindowEnd: toDayjs(merged.flexiWindowEnd),
      lunchStart: toDayjs(merged.lunchStart),
      lunchEnd: toDayjs(merged.lunchEnd),
    });
  };

  const load = async () => {
    setLoading(true);
    try {
      const res = await axiosInstance.get("/settings");
      applyToForm(res.data?.timekeeping);
    } catch {
      message.error("Failed to load timekeeping settings");
      applyToForm(DEFAULTS);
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
      values = await form.validateFields();
    } catch {
      return; // validation errors already shown
    }
    const payload = {
      timekeeping: {
        requiredHoursPerDay: Number(values.requiredHoursPerDay),
        gracePeriodMinutes: Number(values.gracePeriodMinutes),
        cutoffType: values.cutoffType,
        cutoffsPerMonth: Number(values.cutoffsPerMonth),
        workingDaysPerMonth: Number(values.workingDaysPerMonth),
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
      },
    };

    // Client-side consistency checks (mirrors backend)
    const toMin = (hm) => {
      if (!hm) return null;
      const [h, m] = hm.split(":").map(Number);
      return h * 60 + m;
    };
    if (toMin(payload.timekeeping.flexiWindowStart) >= toMin(payload.timekeeping.flexiWindowEnd)) {
      message.error("Flexi window start must be earlier than the end time.");
      return;
    }
    if (toMin(payload.timekeeping.lunchStart) >= toMin(payload.timekeeping.lunchEnd)) {
      message.error("Lunch start must be earlier than lunch end.");
      return;
    }

    setSaving(true);
    try {
      const res = await axiosInstance.put("/settings", payload);
      applyToForm(res.data?.timekeeping);
      message.success("Timekeeping & payroll standards saved");
    } catch (err) {
      message.error(err?.response?.data?.message || "Failed to save timekeeping settings");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Spin spinning={loading}>
      <Card
        title={
          <Space>
            <ClockCircleOutlined />
            <span>Timekeeping &amp; Payroll Standards</span>
          </Space>
        }
        extra={
          <Button icon={<ReloadOutlined />} onClick={load} disabled={loading || saving}>
            Reset
          </Button>
        }
      >
        <Paragraph type="secondary">
          These standards drive rendered-hours, undertime, overtime, absence and payroll deduction
          computations. Changes apply to all future payroll computations.
        </Paragraph>

        <Form form={form} layout="vertical" requiredMark disabled={saving}>
          <Divider orientation="left">Daily Hours</Divider>
          <Row gutter={16}>
            <Col xs={24} sm={12} md={8}>
              <Form.Item
                name="requiredHoursPerDay"
                label="Required rendered hours / day"
                tooltip="Total hours an employee must render each working day (Excel default: 10)."
                rules={[{ required: true, message: "Required" }]}
              >
                <InputNumber min={0} max={24} step={0.5} style={{ width: "100%" }} addonAfter="hrs" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={8}>
              <Form.Item
                name="gracePeriodMinutes"
                label="Grace period"
                tooltip="Minutes of lateness ignored before a 'late' is counted."
                rules={[{ required: true, message: "Required" }]}
              >
                <InputNumber min={0} max={240} style={{ width: "100%" }} addonAfter="min" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={8}>
              <Form.Item name="workingDays" label="Working days" rules={[{ required: true, message: "Select at least one day" }]}>
                <Checkbox.Group options={WEEKDAYS} />
              </Form.Item>
            </Col>
          </Row>

          <Divider orientation="left">Standard Working Hours</Divider>
          <Row gutter={16}>
            <Col xs={12} sm={8} md={6}>
              <Form.Item name="standardStart" label="Standard start" rules={[{ required: true, message: "Required" }]}>
                <TimePicker use12Hours format={TIME_DISPLAY} minuteStep={5} style={{ width: "100%" }} />
              </Form.Item>
            </Col>
            <Col xs={12} sm={8} md={6}>
              <Form.Item name="standardEnd" label="Standard end" rules={[{ required: true, message: "Required" }]}>
                <TimePicker use12Hours format={TIME_DISPLAY} minuteStep={5} style={{ width: "100%" }} />
              </Form.Item>
            </Col>
          </Row>

          <Divider orientation="left">
            Flexi-Time
            <Form.Item name="flexiEnabled" valuePropName="checked" noStyle>
              <Switch style={{ marginLeft: 12 }} checkedChildren="On" unCheckedChildren="Off" />
            </Form.Item>
          </Divider>
          <Text type="secondary">
            The flexi window is the earliest and latest time of day that can be credited toward
            rendered hours.
          </Text>
          <Row gutter={16} style={{ marginTop: 12 }}>
            <Col xs={12} sm={8} md={6}>
              <Form.Item name="flexiWindowStart" label="Window start" rules={[{ required: true, message: "Required" }]}>
                <TimePicker use12Hours format={TIME_DISPLAY} minuteStep={5} style={{ width: "100%" }} />
              </Form.Item>
            </Col>
            <Col xs={12} sm={8} md={6}>
              <Form.Item name="flexiWindowEnd" label="Window end" rules={[{ required: true, message: "Required" }]}>
                <TimePicker use12Hours format={TIME_DISPLAY} minuteStep={5} style={{ width: "100%" }} />
              </Form.Item>
            </Col>
            <Col xs={12} sm={8} md={6}>
              <Form.Item name="lunchStart" label="Lunch start" rules={[{ required: true, message: "Required" }]}>
                <TimePicker use12Hours format={TIME_DISPLAY} minuteStep={5} style={{ width: "100%" }} />
              </Form.Item>
            </Col>
            <Col xs={12} sm={8} md={6}>
              <Form.Item name="lunchEnd" label="Lunch end" rules={[{ required: true, message: "Required" }]}>
                <TimePicker use12Hours format={TIME_DISPLAY} minuteStep={5} style={{ width: "100%" }} />
              </Form.Item>
            </Col>
          </Row>

          <Divider orientation="left">Cut-off &amp; Payroll</Divider>
          <Row gutter={16}>
            <Col xs={24} sm={12} md={8}>
              <Form.Item
                name="cutoffType"
                label="Cut-off scheme"
                tooltip="Determines how the monthly rate is split per cut-off."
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
                name="workingDaysPerMonth"
                label="Working days / month"
                tooltip="Used to derive the daily rate (monthly ÷ working days)."
                rules={[{ required: true, message: "Required" }]}
              >
                <InputNumber min={1} max={31} style={{ width: "100%" }} addonAfter="days" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={8}>
              <Form.Item
                name="taxRatePercent"
                label="Withholding tax rate"
                tooltip="Applied to the earned cut-off salary (Excel default: 3%)."
                rules={[{ required: true, message: "Required" }]}
              >
                <InputNumber min={0} max={100} step={0.5} style={{ width: "100%" }} addonAfter="%" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={8}>
              <Form.Item
                name="cutoffsPerMonth"
                label="Cut-offs / month (manual override)"
                tooltip="Used only when a custom scheme is required. Normally derived from the cut-off scheme."
              >
                <InputNumber min={1} max={31} style={{ width: "100%" }} />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={8}>
              <Form.Item
                name="incompletePunchAsAbsent"
                label="Incomplete punches = full-day deduction"
                valuePropName="checked"
                tooltip="When on, a day with fewer than 4 punches is deducted as a full absent day."
              >
                <Switch checkedChildren="Yes" unCheckedChildren="No" />
              </Form.Item>
            </Col>
          </Row>

          <Divider orientation="left">Special Day Handling</Divider>
          <Row gutter={16}>
            <Col xs={24} sm={12} md={6}>
              <Form.Item name="holidayHandling" label="Holidays (national + local)">
                <Select
                  options={[
                    { label: "Excused (no deduction)", value: "excused" },
                    { label: "Deducted (treat as normal)", value: "deducted" },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={6}>
              <Form.Item name="trainingHandling" label="Training days">
                <Select
                  options={[
                    { label: "Excused (no deduction)", value: "excused" },
                    { label: "Deducted (treat as normal)", value: "deducted" },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={6}>
              <Form.Item name="suspensionHandling" label="Suspension days">
                <Select
                  options={[
                    { label: "Excused (no deduction)", value: "excused" },
                    { label: "Deducted (treat as normal)", value: "deducted" },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={6}>
              <Form.Item name="wfhHandling" label="Work-from-home days">
                <Select
                  options={[
                    { label: "Rendered (counted as paid day)", value: "rendered" },
                    { label: "Deducted (treat as normal)", value: "deducted" },
                  ]}
                />
              </Form.Item>
            </Col>
          </Row>

          <Alert
            type="info"
            showIcon
            style={{ marginTop: 8 }}
            message="How these apply"
            description="Rendered minutes = time inside the flexi window minus lunch. Daily deduction = required minutes − rendered (never below 0), or a full day when punches are incomplete. Cut-off factor = (required×days − total deductions) / (required×days); gross cut-off pay = monthly ÷ cut-offs; net pay = earned gross − tax − configured deductions."
          />

          <div style={{ marginTop: 16 }}>
            <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={onSave}>
              Save Standards
            </Button>
          </div>
        </Form>
      </Card>
    </Spin>
  );
}
