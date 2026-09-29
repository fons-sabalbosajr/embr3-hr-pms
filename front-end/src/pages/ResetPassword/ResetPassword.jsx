import { useState, useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { Form, Input, Button, Typography } from "antd";
import { LockOutlined, CheckCircleOutlined } from "@ant-design/icons";
import Swal from "../../utils/swalHelper";
import axios from "../../api/axiosInstance";
import emblogo from "../../assets/emblogo.svg";
import "./resetpassword.css";

const { Title, Text } = Typography;

const ResetPassword = () => {
  const { token } = useParams();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [securityRules, setSecurityRules] = useState({
    passwordMinLength: 8,
    passwordRequiresNumber: true,
    passwordRequiresSymbol: true,
  });

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const res = await axios.get("/public/security-settings");
        if (mounted && res.data) setSecurityRules(res.data);
      } catch (_) {}
    })();
    return () => { mounted = false; };
  }, []);

  const onFinish = async (values) => {
    if (values.password !== values.confirm) {
      Swal.fire({ icon: "error", title: "Password Mismatch", text: "Passwords do not match." });
      return;
    }
    setLoading(true);
    try {
      await axios.post(`/users/reset-password/${token}`, { password: values.password });
      await Swal.fire({ icon: "success", title: "Password Updated", text: "You can now log in with your new password." });
      navigate("/admin");
    } catch (err) {
      Swal.fire({ icon: "error", title: "Reset Failed", text: err.response?.data?.message || "Token expired or invalid." });
      navigate("/admin");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rp-root">
      <div className="rp-card">
        <div className="rp-logo">
          <img src={emblogo} alt="EMB" />
        </div>
        <Title level={4} className="rp-title">Reset Your Password</Title>
        <Text className="rp-subtitle">Enter a new secure password for your account.</Text>
        <Form layout="vertical" onFinish={onFinish} className="rp-form">
          <Form.Item
            name="password"
            label="New Password"
            rules={[
              { required: true, message: "Please enter your new password" },
              { min: securityRules.passwordMinLength, message: `Minimum ${securityRules.passwordMinLength} characters` },
              ...(securityRules.passwordRequiresNumber ? [{ pattern: /\d/, message: "Must contain a number" }] : []),
              ...(securityRules.passwordRequiresSymbol ? [{ pattern: /[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?`~]/, message: "Must contain a special character" }] : []),
            ]}
          >
            <Input.Password prefix={<LockOutlined />} placeholder="New password" size="large" />
          </Form.Item>
          <Form.Item
            name="confirm"
            label="Confirm Password"
            rules={[
              { required: true, message: "Please confirm your password" },
              ({ getFieldValue }) => ({
                validator(_, value) {
                  return !value || getFieldValue("password") === value
                    ? Promise.resolve()
                    : Promise.reject("Passwords do not match");
                },
              }),
            ]}
          >
            <Input.Password prefix={<LockOutlined />} placeholder="Confirm password" size="large" />
          </Form.Item>
          <Button type="primary" htmlType="submit" block size="large" loading={loading} className="rp-btn">
            <CheckCircleOutlined /> Update Password
          </Button>
        </Form>
      </div>
    </div>
  );
};

export default ResetPassword;
