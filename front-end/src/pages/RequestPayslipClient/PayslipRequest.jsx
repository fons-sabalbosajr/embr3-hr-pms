import React, { useEffect, useState } from "react";
import {
  Card,
  Typography,
  Button,
  Form,
  Input,
  DatePicker,
  ConfigProvider,
  theme,
} from "antd";
import { swalSuccess, swalError, swalWarning } from "../../utils/swalHelper";
import { Link } from "react-router-dom";
import bgImage from "../../assets/bgemb.webp";
import embLogo from "../../assets/emblogo.svg";
import axiosInstance from "../../api/axiosInstance";
import "../requestPortal.css";
import "./paysliprequest.css";
import DtrmsVera from "../../components/VeraPlugin/DtrmsVera";
import InstantPayslipModal from "./InstantPayslipModal";
import EmployeeIdentityField from "../../components/RequestPortal/EmployeeIdentityField";
import EmailCodeModal from "../../components/RequestPortal/EmailCodeModal";
import usePortalVerification from "../../components/RequestPortal/usePortalVerification";
import dayjs from "dayjs";
import {
  CalendarOutlined,
  CheckCircleOutlined,
  DollarOutlined,
  MailOutlined,
  ArrowLeftOutlined,
  SafetyCertificateOutlined,
} from "@ant-design/icons";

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

const PayslipRequest = () => {
  const [form] = Form.useForm();
  const [submitting, setSubmitting] = useState(false);
  const [latestCutoff, setLatestCutoff] = useState(null);
  const [cutoffLoading, setCutoffLoading] = useState(true);
  // The employee confirmed by an exact ID / full-name match ({ empId, name }).
  const [employee, setEmployee] = useState(null);
  // Payslip self-service: { codeId, periods, pending } once VERA offers it.
  const [selfServiceOn, setSelfServiceOn] = useState(false);
  const [instantOffer, setInstantOffer] = useState(null);

  useEffect(() => {
    axiosInstance
      .get("/payslip-requests/self-service/status")
      .then((r) => setSelfServiceOn(!!r.data?.enabled))
      .catch(() => {});
  }, []);

  // Step two: the email code. The request is filed only once it is verified.
  const { begin, modalProps } = usePortalVerification({
    onFiled: (data) => {
      const label = (p) => dayjs(`${p}-01`).format("MMMM YYYY");
      const created = data?.createdPeriods || [];
      const pending = data?.pendingPeriods || [];
      const instant = data?.instant;
      if (data?.onHold) {
        swalWarning(
          `Your request for ${created.map(label).join(", ")} was received. To protect your payslip, HR will ` +
            "confirm that this email address belongs to you before sending it. Using the email HR already has " +
            "on file for you avoids this step."
        );
      } else if (instant?.available && instant.codeId) {
        // VERA found the record complete: offer the instant download.
        const ready = instant.periods || [];
        setInstantOffer({
          codeId: instant.codeId,
          periods: ready,
          // Months filed now that VERA could not clear: HR emails those as usual.
          others: created.filter((p) => !ready.includes(p)),
          pending,
        });
      } else if (created.length) {
        swalSuccess(
          `Payslip request submitted for ${created.map(label).join(", ")}. ` +
            "A confirmation email has been sent to your inbox." +
            (pending.length ? ` Already pending with HR: ${pending.map(label).join(", ")}.` : "")
        );
      } else {
        swalWarning(
          `${pending.map(label).join(", ")} already ${pending.length === 1 ? "has a" : "have"} pending ` +
            "request with HR. Please wait for it to be processed."
        );
      }
      form.resetFields();
      setEmployee(null);
    },
  });

  // Load latest encoded biometrics (DTR cut-off) for quick visibility
  useEffect(() => {
    let mounted = true;
    const load = async () => {
      try {
        setCutoffLoading(true);
        const { data } = await axiosInstance.get("/dtrdatas/public");
        const list = data?.data || [];
        if (!mounted) return;
        if (list.length) {
          const sorted = [...list].sort((a, b) => {
            const as = dayjs(a?.DTR_Cut_Off?.start);
            const bs = dayjs(b?.DTR_Cut_Off?.start);
            return bs.valueOf() - as.valueOf();
          });
          setLatestCutoff(sorted[0]);
        } else {
          setLatestCutoff(null);
        }
      } catch (_) {
        if (mounted) setLatestCutoff(null);
      } finally {
        if (mounted) setCutoffLoading(false);
      }
    };
    load();
    return () => {
      mounted = false;
    };
  }, []);

  const onFinish = async (values) => {
    if (submitting) return; // prevent double submit
    setSubmitting(true);
    try {
      if (!employee?.empId) {
        swalWarning("Enter your complete employee ID or full name so we can confirm it's you.");
        setSubmitting(false);
        return;
      }
      const employeeId = employee.empId;

      // Support one or many selected months → submit as a `periods` array.
      const selectedMonths = Array.isArray(values.months)
        ? values.months
        : values.months
        ? [values.months]
        : [];
      const periods = selectedMonths
        .filter((m) => m && dayjs(m).isValid())
        .map((m) => dayjs(m).format("YYYY-MM"));

      if (!periods.length) {
        swalWarning("Please select at least one payslip month.");
        setSubmitting(false);
        return;
      }
      if (periods.length > MAX_MONTHS) {
        swalWarning(`You can request up to ${MAX_MONTHS} months at a time.`);
        setSubmitting(false);
        return;
      }

      // Email a code to the address given; the months are filed once it is
      // entered (see usePortalVerification → onFiled above).
      await begin({ kind: "payslip", employee: employeeId, email: values.email, periods });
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
            "You already have pending requests. Please wait for HR verification."
        );
      } else {
        swalError("An error occurred while submitting the request.");
      }
      console.error("Payslip request error:", error);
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
                <div className="rq-aside__brand-sub">Region III — Payslip Portal</div>
              </div>
            </div>

            <span className="rq-tag">Employee Self-Service</span>
            <Title level={1} className="rq-aside__title">
              Request your payslip
            </Title>
            <p className="rq-aside__sub">
              Ask for one month or several at once. After HR verification, each
              payslip is emailed to you as a secured PDF.
            </p>

            <ul className="rq-aside__list">
              <li>
                <CheckCircleOutlined className="rq-aside__check" />
                <span>Select up to {MAX_MONTHS} months in a single submission.</span>
              </li>
              <li>
                <CheckCircleOutlined className="rq-aside__check" />
                <span>Enter your full employee ID or full name — no account required.</span>
              </li>
              <li>
                <CheckCircleOutlined className="rq-aside__check" />
                <span>A one-time code sent to your email confirms it&apos;s you.</span>
              </li>
              {selfServiceOn && (
                <li>
                  <CheckCircleOutlined className="rq-aside__check" />
                  <span>
                    If your record is complete, VERA lets you download the payslip right away — use the
                    email address HR already has for you.
                  </span>
                </li>
              )}
            </ul>

            {/* Latest encoded biometrics — loading / ready / empty */}
            <div className="rq-status">
              <div className="rq-status__icon">
                <CalendarOutlined />
              </div>
              <div className="rq-status__body">
                <div className="rq-status__label">Latest encoded biometrics</div>
                {cutoffLoading ? (
                  <>
                    <span className="rq-skel rq-skel--wide" />
                    <span className="rq-skel rq-skel--narrow" />
                  </>
                ) : latestCutoff ? (
                  <div className="rq-status__value">
                    <CalendarOutlined />
                    <span>{formatCutoffRange(latestCutoff)}</span>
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
                <DollarOutlined />
                <span>Payslip Request Form</span>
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
                  label="Payslip Month(s)"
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
                  extra={`Pick one or several months (up to ${MAX_MONTHS}) in a single submission.`}
                >
                  <DatePicker
                    picker="month"
                    multiple
                    maxTagCount="responsive"
                    disabledDate={(d) => d && d.isAfter(dayjs(), "month")}
                    style={{ width: "100%" }}
                    allowClear
                    placeholder="Select one or more payslip months"
                    placement="bottomLeft"
                    inputReadOnly
                    suffixIcon={<CalendarOutlined />}
                  />
                </Form.Item>

                <Form.Item
                  label="Email Address (Gmail only)"
                  name="email"
                  extra="Your payslips will be sent to this address."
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

        <EmailCodeModal {...modalProps} />
        <InstantPayslipModal offer={instantOffer} onClose={() => setInstantOffer(null)} />

        {/* VERA on the portal — see RequestDTRClient for the security posture. */}
        <DtrmsVera variant="public" />
      </div>
    </ConfigProvider>
  );
};

export default PayslipRequest;
