import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Form, Input, Button } from "antd";
import {
  MailOutlined,
  SafetyCertificateOutlined,
  LockOutlined,
  CheckCircleOutlined,
  InfoCircleOutlined,
  ArrowLeftOutlined,
  KeyOutlined,
} from "@ant-design/icons";
import axios from "../../api/axiosInstance";
import { swalError } from "../../utils/swalHelper";
import DtrmsVera from "../../components/VeraPlugin/DtrmsVera";
import AuthShell from "../../components/AuthShell/AuthShell";
import { usePasswordRules, passwordFieldRules, confirmFieldRules } from "../../components/AuthShell/passwordPolicy";
import PasswordChecklist from "../../components/AuthShell/PasswordChecklist";

/**
 * Account recovery in three steps:
 *   1. identify  — email or username → server emails a 6-digit code + link
 *   2. verify    — the code is exchanged for the reset token
 *   3. password  — the token is used with the existing reset endpoint
 * The link in the same email skips straight to /reset-password/:token.
 *
 * The server answers step 1 identically whether or not the account exists, so
 * this page never says "no such account".
 */
const RESEND_SECONDS = 60;
const STEPS = ["identify", "verify", "password", "done"];

const maskIdentifier = (v) => {
  const s = String(v || "").trim();
  if (!s.includes("@")) return s;
  const [user, domain] = s.split("@");
  const shown = user.slice(0, 2);
  return `${shown}${"•".repeat(Math.max(1, user.length - shown.length))}@${domain}`;
};

const ForgotPassword = () => {
  const navigate = useNavigate();
  const pwRules = usePasswordRules();
  const [pwForm] = Form.useForm();
  const newPassword = Form.useWatch("password", pwForm) || "";

  const [step, setStep] = useState("identify");
  const [identifier, setIdentifier] = useState("");
  const [otp, setOtp] = useState("");
  const [token, setToken] = useState("");
  const [loading, setLoading] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [otpError, setOtpError] = useState("");

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const sendCode = async (id) => {
    const value = String(id || "").trim();
    setLoading(true);
    try {
      await axios.post(
        "/users/forgot-password",
        value.includes("@") ? { email: value } : { username: value },
      );
      setIdentifier(value);
      setOtp("");
      setOtpError("");
      setCooldown(RESEND_SECONDS);
      setStep("verify");
    } catch (err) {
      swalError(err.response?.data?.message || "Could not send the reset code. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const verifyCode = async (code = otp) => {
    if (String(code).length !== 6) {
      setOtpError("Enter all 6 digits.");
      return;
    }
    setLoading(true);
    setOtpError("");
    try {
      const r = await axios.post("/users/forgot-password/verify-otp", { identifier, otp: code });
      setToken(r.data?.token || "");
      setStep("password");
    } catch (err) {
      setOtpError(err.response?.data?.message || "Invalid or expired code.");
      setOtp("");
    } finally {
      setLoading(false);
    }
  };

  const savePassword = async ({ password }) => {
    setLoading(true);
    try {
      await axios.post(`/users/reset-password/${token}`, { password });
      setStep("done");
    } catch (err) {
      const msg = err.response?.data?.message || "Could not update the password.";
      // An expired token sends the user back to request a fresh code.
      if (/expired|invalid/i.test(msg)) {
        swalError("This reset session has expired. Please request a new code.");
        setStep("identify");
      } else {
        swalError(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  const stepIndex = STEPS.indexOf(step);

  return (
    <>
      <AuthShell
        eyebrow="Account recovery"
        title="Reset your password."
        subtitle="We'll email a 6-digit code to the address on your account. Enter it here to choose a new password."
        points={[
          "The code and link expire after 15 minutes",
          "Five wrong attempts cancel the code",
          "Never share the code — not even with HR staff or VERA",
        ]}
        footer={
          <>
            Remembered it? <Link to="/admin">Back to sign in</Link>
          </>
        }
      >
        {step !== "done" && (
          <div className="as-steps" aria-hidden="true">
            {STEPS.slice(0, 3).map((s, i) => (
              <span key={s} className={i < stepIndex ? "is-done" : i === stepIndex ? "is-active" : ""} />
            ))}
          </div>
        )}

        {step === "identify" && (
          <>
            <div className="as-card-head">
              <div className="as-card-icon">
                <KeyOutlined />
              </div>
              <h2 className="as-card-title">Forgot your password?</h2>
              <p className="as-card-text">Enter the email address or username of your account.</p>
            </div>
            <Form layout="vertical" requiredMark={false} onFinish={(v) => sendCode(v.identifier)}>
              <Form.Item
                name="identifier"
                label="Email or username"
                initialValue={identifier}
                rules={[{ required: true, whitespace: true, message: "Email or username is required" }]}
              >
                <Input
                  prefix={<MailOutlined className="as-input-icon" />}
                  placeholder="you@emb.gov.ph or username"
                  size="large"
                  autoComplete="username"
                  autoFocus
                />
              </Form.Item>
              <Button htmlType="submit" block loading={loading} className="as-btn">
                Send reset code
              </Button>
            </Form>
          </>
        )}

        {step === "verify" && (
          <>
            <div className="as-card-head">
              <div className="as-card-icon">
                <SafetyCertificateOutlined />
              </div>
              <h2 className="as-card-title">Check your email</h2>
              <p className="as-card-text">
                If <strong>{maskIdentifier(identifier)}</strong> matches an account, we sent a 6-digit code to
                its email address.
              </p>
            </div>
            <div className="as-otp">
              <Input.OTP
                length={6}
                value={otp}
                size="large"
                autoFocus
                formatter={(s) => s.replace(/\D/g, "")}
                status={otpError ? "error" : undefined}
                onInput={(cells) => setOtp((cells || []).join(""))}
                onChange={(v) => {
                  setOtp(v);
                  setOtpError("");
                  if (String(v).length === 6) verifyCode(v);
                }}
              />
            </div>
            {otpError && (
              <p className="as-card-text" role="alert" style={{ color: "#cf1322", textAlign: "center", marginTop: -8, marginBottom: 14 }}>
                {otpError}
              </p>
            )}
            <Button block loading={loading} className="as-btn" onClick={() => verifyCode()}>
              Verify code
            </Button>
            <div className="as-row-between" style={{ margin: "14px 0 0" }}>
              <Button type="link" className="as-link" icon={<ArrowLeftOutlined />} onClick={() => setStep("identify")}>
                Change account
              </Button>
              <Button type="link" className="as-link" disabled={cooldown > 0 || loading} onClick={() => sendCode(identifier)}>
                {cooldown > 0 ? `Resend code in ${cooldown}s` : "Resend code"}
              </Button>
            </div>
            <div className="as-notice" style={{ marginTop: 16, marginBottom: 0 }}>
              <InfoCircleOutlined />
              <span>
                Not in your inbox? Check Spam or Promotions. You can also click the <strong>Reset Password</strong>{" "}
                button in the same email.
              </span>
            </div>
          </>
        )}

        {step === "password" && (
          <>
            <div className="as-card-head">
              <div className="as-card-icon">
                <LockOutlined />
              </div>
              <h2 className="as-card-title">Choose a new password</h2>
              <p className="as-card-text">Code verified. Pick a password you haven&apos;t used here before.</p>
            </div>
            <Form form={pwForm} layout="vertical" requiredMark={false} onFinish={savePassword}>
              <Form.Item name="password" label="New password" rules={passwordFieldRules(pwRules)}>
                <Input.Password
                  prefix={<LockOutlined className="as-input-icon" />}
                  placeholder="New password"
                  size="large"
                  autoComplete="new-password"
                  autoFocus
                />
              </Form.Item>
              <PasswordChecklist value={newPassword} rules={pwRules} />
              <Form.Item
                name="confirm"
                label="Confirm new password"
                dependencies={["password"]}
                rules={confirmFieldRules("password")}
              >
                <Input.Password
                  prefix={<LockOutlined className="as-input-icon" />}
                  placeholder="Re-enter the new password"
                  size="large"
                  autoComplete="new-password"
                />
              </Form.Item>
              <Button htmlType="submit" block loading={loading} className="as-btn">
                Update password
              </Button>
            </Form>
          </>
        )}

        {step === "done" && (
          <>
            <div className="as-card-head">
              <div className="as-card-icon as-card-icon--success">
                <CheckCircleOutlined />
              </div>
              <h2 className="as-card-title">Password updated</h2>
              <p className="as-card-text">You can now sign in with your new password.</p>
            </div>
            <Button block className="as-btn" onClick={() => navigate("/admin", { replace: true })}>
              Go to sign in
            </Button>
          </>
        )}
      </AuthShell>
      <DtrmsVera variant="public" />
    </>
  );
};

export default ForgotPassword;
