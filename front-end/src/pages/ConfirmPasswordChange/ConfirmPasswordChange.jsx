import { useState } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { Form, Input, Button } from "antd";
import { LockOutlined, CheckCircleOutlined, SafetyCertificateOutlined } from "@ant-design/icons";
import axiosInstance from "../../api/axiosInstance";
import AuthShell from "../../components/AuthShell/AuthShell";
import { usePasswordRules, passwordFieldRules, confirmFieldRules } from "../../components/AuthShell/passwordPolicy";
import PasswordChecklist from "../../components/AuthShell/PasswordChecklist";

/** Second step of a signed-in password change, opened from the confirmation email. */
const ConfirmPasswordChange = () => {
  const { token } = useParams();
  const navigate = useNavigate();
  const pwRules = usePasswordRules();
  const [form] = Form.useForm();
  const newPassword = Form.useWatch("newPassword", form) || "";
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  const onFinish = async (values) => {
    setLoading(true);
    setError("");
    try {
      await axiosInstance.post("/users/confirm-password-change", {
        token,
        newPassword: values.newPassword,
      });
      setDone(true);
    } catch (err) {
      setError(err.response?.data?.message || "Failed to change password");
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell
      eyebrow="Security"
      title="Confirm your password change."
      subtitle="You asked to change your password from inside the app. Finish it here."
      footer={
        <>
          Didn&apos;t request this? <Link to="/admin">Back to sign in</Link> — your password stays the same.
        </>
      }
    >
      {done ? (
        <>
          <div className="as-card-head">
            <div className="as-card-icon as-card-icon--success">
              <CheckCircleOutlined />
            </div>
            <h2 className="as-card-title">Password changed</h2>
            <p className="as-card-text">Sign in again with your new password.</p>
          </div>
          <Button block className="as-btn" onClick={() => navigate("/admin", { replace: true })}>
            Go to sign in
          </Button>
        </>
      ) : (
        <>
          <div className="as-card-head">
            <div className="as-card-icon">
              <SafetyCertificateOutlined />
            </div>
            <h2 className="as-card-title">Enter your new password</h2>
            <p className="as-card-text">This confirmation link expires 15 minutes after it was sent.</p>
          </div>
          <Form form={form} layout="vertical" requiredMark={false} onFinish={onFinish}>
            <Form.Item name="newPassword" label="New password" rules={passwordFieldRules(pwRules)}>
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
              name="confirmPassword"
              label="Confirm new password"
              dependencies={["newPassword"]}
              rules={confirmFieldRules("newPassword")}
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
    </AuthShell>
  );
};

export default ConfirmPasswordChange;
