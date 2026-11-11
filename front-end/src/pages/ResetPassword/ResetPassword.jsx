import { useState } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { Form, Input, Button } from "antd";
import { LockOutlined, CheckCircleOutlined, CloseCircleOutlined } from "@ant-design/icons";
import axios from "../../api/axiosInstance";
import AuthShell from "../../components/AuthShell/AuthShell";
import { usePasswordRules, passwordFieldRules, confirmFieldRules } from "../../components/AuthShell/passwordPolicy";
import PasswordChecklist from "../../components/AuthShell/PasswordChecklist";

/** Opened from the "Reset Password" button in the reset email. */
const ResetPassword = () => {
  const { token } = useParams();
  const navigate = useNavigate();
  const pwRules = usePasswordRules();
  const [form] = Form.useForm();
  const password = Form.useWatch("password", form) || "";
  const [loading, setLoading] = useState(false);
  const [state, setState] = useState("form"); // form | done | expired
  const [error, setError] = useState("");

  const onFinish = async (values) => {
    setLoading(true);
    setError("");
    try {
      await axios.post(`/users/reset-password/${token}`, { password: values.password });
      setState("done");
    } catch (err) {
      const msg = err.response?.data?.message || "Could not update the password.";
      if (/expired|invalid/i.test(msg)) setState("expired");
      else setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell
      eyebrow="Account recovery"
      title="Set a new password."
      subtitle="This link came from your password reset email and works once, for 15 minutes."
      footer={
        <>
          Remembered it? <Link to="/admin">Back to sign in</Link>
        </>
      }
    >
      {state === "form" && (
        <>
          <div className="as-card-head">
            <div className="as-card-icon">
              <LockOutlined />
            </div>
            <h2 className="as-card-title">Choose a new password</h2>
            <p className="as-card-text">Enter a new, secure password for your account.</p>
          </div>
          <Form form={form} layout="vertical" requiredMark={false} onFinish={onFinish}>
            <Form.Item name="password" label="New password" rules={passwordFieldRules(pwRules)}>
              <Input.Password
                prefix={<LockOutlined className="as-input-icon" />}
                placeholder="New password"
                size="large"
                autoComplete="new-password"
                autoFocus
              />
            </Form.Item>
            <PasswordChecklist value={password} rules={pwRules} />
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
            {error && (
              <p className="as-card-text" role="alert" style={{ color: "#cf1322", marginBottom: 12 }}>
                {error}
              </p>
            )}
            <Button htmlType="submit" block loading={loading} className="as-btn">
              Update password
            </Button>
          </Form>
        </>
      )}

      {state === "done" && (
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

      {state === "expired" && (
        <>
          <div className="as-card-head">
            <div className="as-card-icon as-card-icon--error">
              <CloseCircleOutlined />
            </div>
            <h2 className="as-card-title">This link has expired</h2>
            <p className="as-card-text">
              Reset links work once and only for 15 minutes. Request a new code to continue.
            </p>
          </div>
          <Button block className="as-btn" onClick={() => navigate("/forgot-password")}>
            Request a new code
          </Button>
        </>
      )}
    </AuthShell>
  );
};

export default ResetPassword;
