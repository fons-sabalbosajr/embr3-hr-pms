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
} from "antd";
import {
  SaveOutlined,
  ReloadOutlined,
  ClockCircleOutlined,
  DollarOutlined,
  ScheduleOutlined,
  ReadOutlined,
  FileProtectOutlined,
} from "@ant-design/icons";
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

const DTR_FORM_DEFAULTS = {
  showRegionalDirector: false,
  regionalDirectorName: "",
  regionalDirectorTitle: "Regional Director",
  supervisorLabel: "Section Incharge/Supervisor",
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

  const applyToForm = (tk, dtrForm) => {
    const merged = { ...DEFAULTS, ...(tk || {}) };
    const df = { ...DTR_FORM_DEFAULTS, ...(dtrForm || {}) };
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
      // DTR form signatories
      showRegionalDirector: df.showRegionalDirector,
      regionalDirectorName: df.regionalDirectorName,
      regionalDirectorTitle: df.regionalDirectorTitle,
      supervisorLabel: df.supervisorLabel,
    });
  };

  const load = async () => {
    setLoading(true);
    try {
      const res = await axiosInstance.get("/settings");
      applyToForm(res.data?.timekeeping, res.data?.dtrForm);
    } catch {
      message.error("Failed to load timekeeping settings");
      applyToForm(DEFAULTS, DTR_FORM_DEFAULTS);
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
      dtrForm: {
        showRegionalDirector: !!values.showRegionalDirector,
        regionalDirectorName: (values.regionalDirectorName || "").trim(),
        regionalDirectorTitle: (values.regionalDirectorTitle || "Regional Director").trim(),
        supervisorLabel: (values.supervisorLabel || "Section Incharge/Supervisor").trim(),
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
      applyToForm(res.data?.timekeeping, res.data?.dtrForm);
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
          <Tabs
            defaultActiveKey="timekeeping"
            items={[
              {
                key: "timekeeping",
                forceRender: true,
                label: (<span><ClockCircleOutlined /> Timekeeping Rules</span>),
                children: (
                  <>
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
                  </>
                ),
              },
              {
                key: "payroll",
                forceRender: true,
                label: (<span><DollarOutlined /> Payroll Rules</span>),
                children: (
                  <>
                    <Divider orientation="left">Payroll Basis</Divider>
                    <Row gutter={16}>
                      <Col xs={24} sm={12} md={8}>
                        <Form.Item
                          name="workingDaysPerMonth"
                          label="Working days / month"
                          tooltip="Used to derive the daily rate (monthly ÷ working days). Payroll gross is proportional to the working days in the selected range."
                          rules={[{ required: true, message: "Required" }]}
                        >
                          <InputNumber min={1} max={31} style={{ width: "100%" }} addonAfter="days" />
                        </Form.Item>
                      </Col>
                      <Col xs={24} sm={12} md={8}>
                        <Form.Item
                          name="taxRatePercent"
                          label="Withholding tax rate"
                          tooltip="Applied to the period gross pay (e.g. 3% of ₱20,000 = ₱600)."
                          rules={[{ required: true, message: "Required" }]}
                        >
                          <InputNumber min={0} max={100} step={0.5} style={{ width: "100%" }} addonAfter="%" />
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
                    <Alert
                      type="info"
                      showIcon
                      style={{ marginTop: 8 }}
                      message="How payroll is computed"
                      description="Gross pay is proportional to the working days in the selected range (one cut-off ≈ monthly ÷ cut-offs, a full month = full monthly). Attendance deduction = peso lost to absence/late/undertime. Tax = gross × tax rate. Total deductions = attendance + tax + configured deductions. Net pay = gross − total deductions (tax is never subtracted twice)."
                    />
                  </>
                ),
              },
              {
                key: "cutoff",
                forceRender: true,
                label: (<span><ScheduleOutlined /> Cut-off Settings</span>),
                children: (
                  <>
                    <Divider orientation="left">Cut-off Scheme</Divider>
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
                          name="cutoffsPerMonth"
                          label="Cut-offs / month (manual override)"
                          tooltip="Used only when a custom scheme is required. Normally derived from the cut-off scheme."
                        >
                          <InputNumber min={1} max={31} style={{ width: "100%" }} />
                        </Form.Item>
                      </Col>
                    </Row>
                  </>
                ),
              },
              {
                key: "training",
                forceRender: true,
                label: (<span><ReadOutlined /> Training / Attendance</span>),
                children: (
                  <>
                    <Divider orientation="left">Working-Day Rules (Holidays &amp; Suspensions)</Divider>
                    <Row gutter={16}>
                      <Col xs={24} sm={12} md={6}>
                        <Form.Item
                          name="holidayHandling"
                          label="Holidays (national + local)"
                          tooltip="Paid day = counted as a paid rendered working day (no salary reduction). Deduct = treat as an ordinary working day requiring attendance."
                        >
                          <Select
                            options={[
                              { label: "Count as paid day (no deduction)", value: "excused" },
                              { label: "Non-paid / deduct if absent", value: "deducted" },
                            ]}
                          />
                        </Form.Item>
                      </Col>
                      <Col xs={24} sm={12} md={6}>
                        <Form.Item
                          name="suspensionHandling"
                          label="Suspension days"
                          tooltip="Work-suspension days (RSO/MC). Paid day = counted as a paid rendered day with no salary reduction."
                        >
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
                    <Alert
                      type="info"
                      showIcon
                      style={{ marginTop: 8 }}
                      message="Working-day rule for holidays & suspensions"
                      description="When set to “Count as paid day”, national holidays, local holidays and suspension days are treated as paid rendered working days — they never reduce salary when the employee has no late/absent record. This applies correctly whether the payroll range is one cut-off, one month, or a custom range. Official training days are likewise paid; for multi-day trainings only the exact dates each employee attended are counted."
                    />
                  </>
                ),
              },
              {
                key: "dtrform",
                forceRender: true,
                label: (<span><FileProtectOutlined /> DTR Generation</span>),
                children: (
                  <>
                    <Divider orientation="left">DTR Form Signatories</Divider>
                    <Text type="secondary">
                      Configure the signature blocks printed on generated DTR forms. The immediate
                      section supervisor is resolved automatically; you may also print a higher-level
                      signatory (e.g. the Regional Director).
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
                      <Col xs={24} md={12}>
                        <Form.Item
                          name="showRegionalDirector"
                          label="Show higher-level signatory (Regional Director)"
                          valuePropName="checked"
                          tooltip="When on, an additional signature block is printed on generated DTR forms."
                        >
                          <Switch checkedChildren="Shown" unCheckedChildren="Hidden" />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={12}>
                        <Form.Item
                          noStyle
                          shouldUpdate={(p, c) => p.showRegionalDirector !== c.showRegionalDirector}
                        >
                          {({ getFieldValue }) => (
                            <Form.Item
                              name="regionalDirectorName"
                              label="Regional Director name"
                              rules={
                                getFieldValue("showRegionalDirector")
                                  ? [{ required: true, message: "Enter the signatory name" }]
                                  : []
                              }
                            >
                              <Input placeholder="e.g. Juan D. Dela Cruz" allowClear />
                            </Form.Item>
                          )}
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={12}>
                        <Form.Item name="regionalDirectorTitle" label="Signatory title">
                          <Input placeholder="Regional Director" allowClear />
                        </Form.Item>
                      </Col>
                    </Row>
                  </>
                ),
              },
            ]}
          />

          <Divider style={{ margin: "12px 0" }} />
          <div>
            <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={onSave}>
              Save Standards
            </Button>
          </div>
        </Form>
      </Card>
    </Spin>
  );
}
