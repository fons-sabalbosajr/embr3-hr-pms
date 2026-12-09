import React, { useEffect, useState } from "react";
import {
  Card,
  Typography,
  Button,
  Form,
  Input,
  DatePicker,
  Modal,
  ConfigProvider,
  Grid,
  Result,
  theme,
} from "antd";
import { swalWarning, swalError } from "../../utils/swalHelper";
import { Link } from "react-router-dom";
import {
  CalendarOutlined,
  FieldTimeOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  FileTextOutlined,
  ArrowLeftOutlined,
  SafetyCertificateOutlined,
  MailOutlined,
} from "@ant-design/icons";
import bgImage from "../../assets/bgemb.webp";
import embLogo from "../../assets/emblogo.svg";
import axiosInstance from "../../api/axiosInstance";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import "../requestPortal.css";
import "./requestdtrclient.css";
import DtrmsVera from "../../components/VeraPlugin/DtrmsVera";
import EmployeeIdentityField from "../../components/RequestPortal/EmployeeIdentityField";
import EmailCodeModal from "../../components/RequestPortal/EmailCodeModal";
import usePortalVerification from "../../components/RequestPortal/usePortalVerification";

dayjs.extend(utc);
dayjs.extend(timezone);

const { Title } = Typography;

/** Most months one submission may cover; the server enforces the same cap. */
const MAX_MONTHS = 12;

/** Formats a published cut-off record into a single readable range. */
const formatCutoffRange = (record) => {
  const s = record?.DTR_Cut_Off?.start ? dayjs(record.DTR_Cut_Off.start) : null;
  const e = record?.DTR_Cut_Off?.end ? dayjs(record.DTR_Cut_Off.end) : null;
  if (!s || !e) return record?.DTR_Record_Name || "Cut-off";
  return s.isSame(e, "month")
    ? `${s.format("MMM D")}–${e.format("D, YYYY")}`
    : `${s.format("MMM D, YYYY")} – ${e.format("MMM D, YYYY")}`;
};

const RequestDTRClient = () => {
  const [form] = Form.useForm();
  const screens = Grid.useBreakpoint();
  const isMobile = !screens.md;
  const [submitting, setSubmitting] = useState(false);
  const [resultOpen, setResultOpen] = useState(false);
  // status: "success" | "unavailable"; lists hold "May 2026"-style labels
  const [result, setResult] = useState({ status: "success", submitted: [], pending: [], unavailable: [] });
  const [cutoffs, setCutoffs] = useState([]);
  const [cutoffsLoading, setCutoffsLoading] = useState(true);
  // The employee confirmed by an exact ID / full-name match ({ empId, name }).
  const [employee, setEmployee] = useState(null);
  // Months found unencoded, carried into the result after the code is verified.
  const unavailableRef = React.useRef([]);

  // Step two: the email code. The request is filed only when it is verified.
  const label = (key) => dayjs(`${key}-01`).format("MMMM YYYY");
  const { begin, modalProps } = usePortalVerification({
    onFiled: (data) => {
      setResult({
        status: data?.onHold ? "held" : "success",
        submitted: (data?.createdPeriods || []).map(label),
        pending: (data?.pendingPeriods || []).map(label),
        unavailable: unavailableRef.current,
      });
      setResultOpen(true);
      form.resetFields();
      setEmployee(null);
    },
  });

  // Load published DTR cut-offs (biometrics encoded coverage)
  useEffect(() => {
    let mounted = true;
    const load = async () => {
      try {
        setCutoffsLoading(true);
        const { data } = await axiosInstance.get("/dtrdatas/public");
        const list = data?.data || [];
        if (!mounted) return;
        // Sort by start descending for display
        const sorted = [...list].sort((a, b) => {
          const as = dayjs(a?.DTR_Cut_Off?.start);
          const bs = dayjs(b?.DTR_Cut_Off?.start);
          return bs.valueOf() - as.valueOf();
        });
        setCutoffs(sorted);
      } catch (_) {
        if (mounted) setCutoffs([]);
      } finally {
        if (mounted) setCutoffsLoading(false);
      }
    };
    load();
    return () => {
      mounted = false;
    };
  }, []);

  const onFinish = async (values) => {
    if (submitting) return;
    setSubmitting(true);
    try {
      // One or many months, oldest first, de-duplicated.
      const months = [
        ...new Map(
          (Array.isArray(values.months) ? values.months : [values.months])
            .filter((m) => m && dayjs(m).isValid())
            .map((m) => [dayjs(m).format("YYYY-MM"), dayjs(m).startOf("month")])
        ).values(),
      ].sort((a, b) => a.valueOf() - b.valueOf());

      if (!months.length) {
        swalWarning("Please select at least one DTR month.");
        return;
      }
      if (months.length > MAX_MONTHS) {
        swalWarning(`You can request up to ${MAX_MONTHS} months at a time.`);
        return;
      }

      if (!employee?.empId) {
        swalWarning("Enter your complete employee ID or full name so we can confirm it's you.");
        return;
      }
      const employeeId = employee.empId;

      // 1. Check DTR data availability for every selected month in parallel
      const checks = await Promise.all(
        months.map(async (m) => {
          try {
            const r = await axiosInstance.get("/dtrdatas/public/check", {
              params: {
                startDate: m.startOf("month").format("YYYY-MM-DD"),
                endDate: m.endOf("month").format("YYYY-MM-DD"),
                empId: employeeId,
              },
            });
            return { month: m, available: !!r?.data?.data?.available };
          } catch {
            return { month: m, available: false };
          }
        })
      );
      const availableKeys = checks.filter((c) => c.available).map((c) => c.month.format("YYYY-MM"));
      const unavailable = checks.filter((c) => !c.available).map((c) => c.month.format("MMMM YYYY"));

      if (!availableKeys.length) {
        setResult({ status: "unavailable", submitted: [], pending: [], unavailable });
        setResultOpen(true);
        return;
      }

      // 2. Email a code to the address given; the months are filed once it is
      //    entered (see usePortalVerification → onFiled above).
      unavailableRef.current = unavailable;
      await begin({ kind: "dtr", employee: employeeId, email: values.email, periods: availableKeys });
    } catch (error) {
      const code = error.response?.data?.code;
      if (
        error.response?.status === 429 ||
        error.response?.status === 400 ||
        code === "REQUEST_LIMIT_REACHED" ||
        code === "TOO_MANY_MONTHS"
      ) {
        swalWarning(
          error.response?.data?.message ||
            "You already have pending requests. Please wait for HR to process them."
        );
      } else {
        swalError("An error occurred while submitting your request.");
      }
      console.error("DTR request error:", error);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ConfigProvider
      theme={{ inherit: false, algorithm: theme.defaultAlgorithm }}
    >
      <div className="rq-page theme-exempt">
        <div
          className="rq-page__bg"
          style={{ backgroundImage: `url(${bgImage})` }}
        />
        <div className="rq-page__glow" />

        <div className="rq-shell">
          {/* ── Info column ────────────────────────────────────────── */}
          <aside className="rq-aside">
            <div className="rq-aside__brand">
              <img src={embLogo} alt="EMB Region III" className="rq-aside__logo" />
              <div>
                <div className="rq-aside__brand-name">
                  Environmental Management Bureau
                </div>
                <div className="rq-aside__brand-sub">Region III — DTR Portal</div>
              </div>
            </div>

            <span className="rq-tag">Employee Self-Service</span>
            <Title level={1} className="rq-aside__title">
              Request your Daily Time Record
            </Title>
            <p className="rq-aside__sub">
              Submit a request for a certified copy of your DTR. Once verified by
              HR, a PDF copy is emailed straight to you — no office visit needed.
            </p>

            <ul className="rq-aside__list">
              <li>
                <CheckCircleOutlined className="rq-aside__check" />
                <span>Enter your full employee ID or full name — no account required.</span>
              </li>
              <li>
                <CheckCircleOutlined className="rq-aside__check" />
                <span>Request several months in a single submission.</span>
              </li>
              <li>
                <CheckCircleOutlined className="rq-aside__check" />
                <span>A one-time code sent to your email confirms it&apos;s you.</span>
              </li>
              <li>
                <CheckCircleOutlined className="rq-aside__check" />
                <span>
                  Each month is checked against encoded biometrics before your
                  request is filed.
                </span>
              </li>
              <li>
                <CheckCircleOutlined className="rq-aside__check" />
                <span>Processed by HR within 1–3 working days.</span>
              </li>
            </ul>

            {/* Encoded biometrics coverage — loading / ready / empty */}
            <div className="rq-status">
              <div className="rq-status__icon">
                <FieldTimeOutlined />
              </div>
              <div className="rq-status__body">
                <div className="rq-status__label">Encoded biometrics coverage</div>
                {cutoffsLoading ? (
                  <>
                    <span className="rq-skel rq-skel--wide" />
                    <span className="rq-skel rq-skel--narrow" />
                  </>
                ) : cutoffs.length > 0 ? (
                  <div className="rq-status__value">
                    <CalendarOutlined />
                    <span>{formatCutoffRange(cutoffs[0])}</span>
                    <span className="rq-pill rq-pill--ok">Available</span>
                  </div>
                ) : (
                  <div className="rq-status__value rq-status__value--muted">
                    <span>
                      No cut-offs published yet — your request will be queued.
                    </span>
                    <span className="rq-pill rq-pill--warn">Pending</span>
                  </div>
                )}
              </div>
            </div>
          </aside>

          {/* ── Form card ──────────────────────────────────────────── */}
          <Card className="rq-card" variant="borderless">
            <div className="rq-card__head">
              <div className="rq-card__title">
                <FileTextOutlined />
                <span>DTR Request Form</span>
              </div>
              <div className="rq-card__sub">
                Fill in the details below. All fields are required.
              </div>
            </div>

            <div className="rq-card__body">
              <Form
                form={form}
                layout="vertical"
                onFinish={onFinish}
                className="rq-form"
                requiredMark={false}
              >
                <Form.Item
                  label="Employee ID or full name"
                  name="employeeQuery"
                  rules={[
                    { required: true, message: "Enter your employee ID or full name" },
                    {
                      validator: () =>
                        employee
                          ? Promise.resolve()
                          : Promise.reject(new Error("We need an exact match to confirm it's you")),
                      validateTrigger: "onSubmit",
                    },
                  ]}
                  validateTrigger={["onChange", "onSubmit"]}
                >
                  <EmployeeIdentityField onResolved={setEmployee} />
                </Form.Item>

                <Form.Item
                  label="DTR Month(s)"
                  name="months"
                  rules={[
                    { required: true, message: "Please select at least one month" },
                    {
                      validator: (_, v) =>
                        Array.isArray(v) && v.length > MAX_MONTHS
                          ? Promise.reject(new Error(`Select up to ${MAX_MONTHS} months`))
                          : Promise.resolve(),
                    },
                  ]}
                  className="responsive-month-picker-item"
                  extra={`Pick one or several months (up to ${MAX_MONTHS}). Each month is sent as its own DTR.`}
                >
                  <DatePicker
                    picker="month"
                    multiple
                    maxTagCount="responsive"
                    disabledDate={(d) => d && d.isAfter(dayjs(), "month")}
                    style={{ width: "100%" }}
                    allowClear
                    placeholder="Select one or more DTR months"
                    placement="bottomLeft"
                    inputReadOnly
                    suffixIcon={<CalendarOutlined />}
                  />
                </Form.Item>

                <Form.Item
                  label="Email Address (Gmail only)"
                  name="email"
                  extra="Your DTR copy will be sent to this address."
                  rules={[
                    { required: true, message: "Email is required" },
                    {
                      type: "email",
                      message: "Please enter a valid email address",
                    },
                    {
                      pattern: /^[^\s@]+@gmail\.com$/i,
                      message:
                        "Only Gmail addresses (@gmail.com) are currently supported",
                    },
                  ]}
                >
                  <Input
                    placeholder="yourname@gmail.com"
                    prefix={<MailOutlined style={{ color: "#8ca4bd" }} />}
                  />
                </Form.Item>

                <Form.Item style={{ marginBottom: 0, marginTop: 22 }}>
                  <Button
                    type="primary"
                    htmlType="submit"
                    block
                    loading={submitting}
                    disabled={submitting}
                    className="rq-submit fixed-primary-btn"
                  >
                    {submitting ? "Submitting…" : "Submit Request"}
                  </Button>
                </Form.Item>
              </Form>
            </div>

            <div className="rq-card__foot">
              <span className="rq-card__foot-note">
                <SafetyCertificateOutlined /> Your details are used only to
                process this request.
              </span>
              <Link to="/requests">
                <Button type="link" className="rq-back">
                  <ArrowLeftOutlined /> Back to Requests
                </Button>
              </Link>
            </div>
          </Card>
        </div>

        <Modal
          open={resultOpen}
          onCancel={() => setResultOpen(false)}
          className="rq-result-modal"
          footer={[
            <Button
              key="ok"
              type="primary"
              className="rq-submit"
              onClick={() => setResultOpen(false)}
            >
              Got it
            </Button>,
          ]}
          width={isMobile ? "95vw" : 480}
        >
          {result.status === "held" ? (
            <Result
              icon={<SafetyCertificateOutlined style={{ color: "#faad14" }} />}
              title="Request received — pending verification"
              subTitle={`Your DTR request for ${result.submitted.join(", ")} was received.`}
              extra={
                <div className="rq-result-steps">
                  <Typography.Paragraph style={{ marginBottom: 6 }}>
                    To protect your records, HR will confirm that this email address belongs to you before
                    the DTR is sent.
                  </Typography.Paragraph>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    This can take a little longer. To avoid it next time, use the email address HR already has
                    on file for you.
                  </Typography.Text>
                </div>
              }
            />
          ) : result.status === "success" ? (
            <Result
              icon={<CheckCircleOutlined style={{ color: "#52c41a" }} />}
              title="Request Submitted!"
              subTitle={
                result.submitted.length
                  ? `Your DTR request for ${result.submitted.join(", ")} has been sent to HR.`
                  : "These months already have a pending request with HR."
              }
              extra={
                <div className="rq-result-steps">
                  {(result.pending.length > 0 || result.unavailable.length > 0) && (
                    <div style={{ marginBottom: 12, textAlign: "left" }}>
                      {result.pending.length > 0 && (
                        <Typography.Paragraph style={{ marginBottom: 6 }}>
                          <strong>Already pending:</strong> {result.pending.join(", ")}
                        </Typography.Paragraph>
                      )}
                      {result.unavailable.length > 0 && (
                        <Typography.Paragraph type="warning" style={{ marginBottom: 0 }}>
                          <strong>Not yet encoded (not filed):</strong> {result.unavailable.join(", ")}
                        </Typography.Paragraph>
                      )}
                    </div>
                  )}
                  <Typography.Title level={5} style={{ margin: 0 }}>
                    What happens next?
                  </Typography.Title>
                  <ol>
                    <li>A confirmation email has been sent to your inbox.</li>
                    <li>HR will review and verify your request.</li>
                    <li>
                      A PDF copy of your DTR will be sent to the email address
                      you provided.
                    </li>
                    <li>
                      Please allow <strong>1–3 working days</strong> for
                      processing.
                    </li>
                  </ol>
                  <Typography.Text
                    type="secondary"
                    style={{ display: "block", marginTop: 12, fontSize: 12 }}
                  >
                    If you don't receive your DTR within the expected time,
                    please contact the HR office directly.
                  </Typography.Text>
                </div>
              }
            />
          ) : (
            <Result
              icon={<CloseCircleOutlined style={{ color: "#ff4d4f" }} />}
              title="DTR Not Yet Available"
              subTitle={`The DTR data for ${result.unavailable.join(", ")} has not been encoded yet.`}
              extra={
                <Typography.Text type="secondary">
                  Please try again once the biometrics for this period have been
                  uploaded. The “Encoded biometrics coverage” panel shows the
                  latest published cut-off.
                </Typography.Text>
              }
            />
          )}
        </Modal>

        <EmailCodeModal {...modalProps} />

        {/* VERA on the portal: explains how to submit a request and what to
            expect. The server serves this surface a separate, deliberately
            narrow knowledge base and refuses every record lookup, so it cannot
            be used to probe for information about a member of staff. Renders
            nothing unless an administrator has enabled the portal assistant. */}
        <DtrmsVera variant="public" />
      </div>
    </ConfigProvider>
  );
};

export default RequestDTRClient;
