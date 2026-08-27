import React, { useEffect, useState } from "react";
import {
  Card,
  Typography,
  Button,
  Form,
  Input,
  DatePicker,
  AutoComplete,
  ConfigProvider,
  theme,
} from "antd";
import { swalSuccess, swalError, swalWarning } from "../../utils/swalHelper";
import { Link } from "react-router-dom";
import bgImage from "../../assets/bgemb.webp";
import axiosInstance from "../../api/axiosInstance";
import "./paysliprequest.css";
import VeraChat from "../../components/Vera/VeraChat";
import dayjs from "dayjs";
import { CalendarOutlined } from "@ant-design/icons";

const { Title, Text } = Typography;

const PayslipRequest = () => {
  const [form] = Form.useForm();
  const [submitting, setSubmitting] = useState(false);
  const [latestCutoff, setLatestCutoff] = useState(null);
  const [cutoffLoading, setCutoffLoading] = useState(true);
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
      // Extract empId from display string ("03-0946 — Name" → "03-0946")
      const rawEmpId = (values.employeeId || "").split("\u2014")[0].trim();
      const employeeId = rawEmpId || values.employeeId;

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

      const response = await axiosInstance.post("/payslip-requests", {
        employeeId: employeeId,
        periods,
        email: values.email,
      });

      if (response.data?.success) {
        const count = response.data?.createdCount ?? periods.length;
        swalSuccess(
          `Payslip request submitted for ${count} month${count !== 1 ? "s" : ""}! ` +
            "A confirmation email has been sent to your inbox."
        );
        form.resetFields();
      } else {
        // Handle limit reached or general failure
        const msg =
          response.data?.message || "Failed to submit payslip request.";
        if (
          response.status === 429 ||
          response.data?.code === "REQUEST_LIMIT_REACHED"
        ) {
          swalWarning(msg);
        } else {
          swalError(msg);
        }
      }
    } catch (error) {
      if (
        error.response?.status === 429 ||
        error.response?.data?.code === "REQUEST_LIMIT_REACHED"
      ) {
        swalWarning(
          error.response?.data?.message ||
            "You already have 3 pending requests. Please wait for HR verification."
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
      <div
        className="payslip-request-container theme-exempt"
        style={{
          backgroundImage: `linear-gradient(
          135deg,
          rgba(0, 75, 128, 0.85),
          rgba(154, 205, 50, 0.85),
          rgba(245, 216, 163, 0.85)
        ), url(${bgImage})`,
        }}
      >
        <Card className="payslip-request-card">
          {/* Latest encoded biometrics summary */}
          <div className="cutoff-banner">
            <div className="cutoff-banner__icon">
              <CalendarOutlined />
            </div>
            <div className="cutoff-banner__content">
              <div className="cutoff-banner__title">
                Latest Encoded Biometrics
              </div>
              <div className="cutoff-banner__desc">
                {cutoffLoading ? (
                  <span>Loading latest coverage…</span>
                ) : latestCutoff ? (
                  (() => {
                    const s = latestCutoff?.DTR_Cut_Off?.start
                      ? dayjs(latestCutoff.DTR_Cut_Off.start)
                      : null;
                    const e = latestCutoff?.DTR_Cut_Off?.end
                      ? dayjs(latestCutoff.DTR_Cut_Off.end)
                      : null;
                    const label =
                      s && e
                        ? s.isSame(e, "month")
                          ? `${s.format("MMM D")}–${e.format("D, YYYY")}`
                          : `${s.format("MMM D, YYYY")} – ${e.format(
                              "MMM D, YYYY"
                            )}`
                        : latestCutoff?.DTR_Record_Name || "Cut-off";
                    return (
                      <span className="cutoff-recent">
                        <CalendarOutlined />
                        <span className="cutoff-recent__label">
                          Recent Biometrics:
                        </span>
                        <strong>{label}</strong>
                      </span>
                    );
                  })()
                ) : (
                  <span>
                    No DTR cut-offs published yet. Your payslip request will be
                    queued once available.
                  </span>
                )}
              </div>
            </div>
          </div>

          <Title level={3} className="auth-title">
            Payslip Request
          </Title>
          <Text>
            Fill out the form below to securely request your payslip. You may
            select one or more months in a single request.
          </Text>

          <Form
            form={form}
            layout="vertical"
            style={{ marginTop: "1rem" }}
            onFinish={onFinish}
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
                placeholder="Search by ID or name (e.g. 03-0946 or Juan)"
                allowClear
                notFoundContent={empSearching ? "Searching…" : "No matches"}
                filterOption={false}
                getPopupContainer={(trigger) => trigger.parentNode}
              />
            </Form.Item>

            <Form.Item
              label="Payslip Month(s)"
              name="months"
              rules={[{ required: true, message: "Please select at least one month" }]}
              className="responsive-month-picker-item"
              tooltip="You can request more than one month in a single submission."
            >
              <DatePicker
                picker="month"
                multiple
                maxTagCount="responsive"
                style={{ width: "100%" }}
                allowClear
                placeholder="Select one or more payslip months"
                placement="bottomLeft"
                inputReadOnly
              />
            </Form.Item>

            <Form.Item
              label="Email Address (Gmail only)"
              name="email"
              rules={[
                { required: true, message: "Email is required" },
                {
                  type: "email",
                  message: "Please enter a valid email address",
                },
                {
                  pattern: /^[^\s@]+@gmail\.com$/i,
                  message: "Only Gmail addresses (@gmail.com) are currently supported",
                },
              ]}
            >
              <Input placeholder="yourname@gmail.com" />
            </Form.Item>

            <Form.Item>
              <Button
                type="primary"
                htmlType="submit"
                block
                loading={submitting}
                disabled={submitting}
                className="fixed-primary-btn"
              >
                {submitting ? "Submitting…" : "Submit Request"}
              </Button>
            </Form.Item>
          </Form>

          <div style={{ textAlign: "center", marginTop: "1rem" }}>
            <Link to="/requests">
              <Button type="link">⬅ Back to Requests</Button>
            </Link>
          </div>
        </Card>

        {/* VERA on the portal — see RequestDTRClient for the security posture. */}
        <VeraChat variant="public" />
      </div>
    </ConfigProvider>
  );
};

export default PayslipRequest;
