import React, { useEffect, useState } from "react";
import {
  Card,
  Typography,
  Button,
  Form,
  Input,
  DatePicker,
  Modal,
  AutoComplete,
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
import VeraChat from "../../components/Vera/VeraChat";

dayjs.extend(utc);
dayjs.extend(timezone);

const { Title } = Typography;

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
  const [resultStatus, setResultStatus] = useState("success"); // "success" | "unavailable"
  const [resultMonth, setResultMonth] = useState("");
  const [cutoffs, setCutoffs] = useState([]);
  const [cutoffsLoading, setCutoffsLoading] = useState(true);
  const [empOptions, setEmpOptions] = useState([]);
  const [empSearching, setEmpSearching] = useState(false);
  const empSearchRef = React.useRef();

  const buildEmpIdVariants = (q) => {
    const suggestions = new Set();
    const raw = (q || "").trim();
    if (!raw) return [];
    if (raw.includes("-")) {
      const [a, b = ""] = raw.split("-");
      if (b && /^\d+$/.test(b) && b.length < 4) {
        suggestions.add(`${a}-${b.padStart(4, "0")}`);
      }
      suggestions.add(raw.replace(/-/g, ""));
    } else if (/^\d+$/.test(raw) && raw.length > 2) {
      const a = raw.slice(0, 2);
      const b = raw.slice(2);
      suggestions.add(`${a}-${b.padStart(4, "0")}`);
    }
    return Array.from(suggestions).slice(0, 3);
  };

  const handleEmpSearch = (value) => {
    if (empSearchRef.current) clearTimeout(empSearchRef.current);
    if (!value || value.length < 2) {
      setEmpOptions([]);
      return;
    }
    empSearchRef.current = setTimeout(async () => {
      try {
        setEmpSearching(true);
        const { data } = await axiosInstance.get(`/employees/public/search`, {
          params: { q: value },
        });
        const rows = data?.data || [];
        if (rows.length > 0) {
          setEmpOptions(
            rows.map((r) => ({
              value: r.empId,
              label: `${r.empId} — ${r.name}`,
            }))
          );
        } else {
          const variants = buildEmpIdVariants(value);
          setEmpOptions(
            variants.length
              ? variants.map((v) => ({ value: v, label: `Try: ${v}` }))
              : []
          );
        }
      } catch (_) {
        const variants = buildEmpIdVariants(value);
        setEmpOptions(
          variants.length
            ? variants.map((v) => ({ value: v, label: `Try: ${v}` }))
            : []
        );
      } finally {
        setEmpSearching(false);
      }
    }, 250);
  };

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
      const startDate = values.month.startOf("month");
      const endDate = values.month.endOf("month");
      const monthLabel = values.month.format("MMMM YYYY");

      // Extract empId from display string ("03-0946 — Name" → "03-0946")
      const rawEmpId = (values.employeeId || "").split("\u2014")[0].trim();
      const employeeId = rawEmpId || values.employeeId;

      // 1. Check DTR data availability for the selected month
      let isAvailable = false;
      try {
        const checkResponse = await axiosInstance.get("/dtrdatas/public/check", {
          params: {
            startDate: startDate.format("YYYY-MM-DD"),
            endDate: endDate.format("YYYY-MM-DD"),
            empId: employeeId,
          },
        });
        const d = checkResponse?.data?.data || {};
        isAvailable = !!d.available;
      } catch (_) {
        isAvailable = false;
      }

      if (!isAvailable) {
        setResultMonth(monthLabel);
        setResultStatus("unavailable");
        setResultOpen(true);
        return;
      }

      // 2. Submit DTR request to the server so HR/admin receives the notification
      await axiosInstance.post("/dtr-requests", {
        employeeId: employeeId,
        startDate: startDate.format("YYYY-MM-DD"),
        endDate: endDate.format("YYYY-MM-DD"),
        email: values.email,
      });

      // 3. Show success modal with instructions
      setResultMonth(monthLabel);
      setResultStatus("success");
      setResultOpen(true);
      form.resetFields();
    } catch (error) {
      if (
        error.response?.status === 429 ||
        error.response?.data?.code === "REQUEST_LIMIT_REACHED"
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
                <span>Search by employee ID or name — no account required.</span>
              </li>
              <li>
                <CheckCircleOutlined className="rq-aside__check" />
                <span>
                  Availability is checked against encoded biometrics before your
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
                  label="Employee ID or Name"
                  name="employeeId"
                  rules={[{ required: true, message: "Employee ID is required" }]}
                >
                  <AutoComplete
                    options={empOptions}
                    onSearch={handleEmpSearch}
                    onSelect={(val, option) => {
                      form.setFieldValue("employeeId", option.label || val);
                    }}
                    placeholder="e.g. 03-0946 or Juan"
                    allowClear
                    notFoundContent={empSearching ? "Searching…" : "No matches"}
                    filterOption={false}
                    getPopupContainer={(trigger) => trigger.parentNode}
                  />
                </Form.Item>

                <Form.Item
                  label="DTR Month"
                  name="month"
                  rules={[{ required: true, message: "Please select a month" }]}
                  className="responsive-month-picker-item"
                >
                  <DatePicker
                    picker="month"
                    style={{ width: "100%" }}
                    allowClear
                    placeholder="Select DTR month"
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
          {resultStatus === "success" ? (
            <Result
              icon={<CheckCircleOutlined style={{ color: "#52c41a" }} />}
              title="Request Submitted!"
              subTitle={`Your DTR request for ${resultMonth} has been sent to HR.`}
              extra={
                <div className="rq-result-steps">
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
              subTitle={`The DTR data for ${resultMonth} has not been encoded yet.`}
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

        {/* VERA on the portal: explains how to submit a request and what to
            expect. The server serves this surface a separate, deliberately
            narrow knowledge base and refuses every record lookup, so it cannot
            be used to probe for information about a member of staff. Renders
            nothing unless an administrator has enabled the portal assistant. */}
        <VeraChat variant="public" />
      </div>
    </ConfigProvider>
  );
};

export default RequestDTRClient;
