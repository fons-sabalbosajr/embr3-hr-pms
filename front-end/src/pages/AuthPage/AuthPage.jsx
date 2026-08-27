import { useState, useEffect } from "react";
import {
  Tabs,
  Form,
  Input,
  Button,
  Typography,
  Alert,
  Space,
  Tag,
  Collapse,
} from "antd";
import { useNavigate } from "react-router-dom";
import useAuth from "../../hooks/useAuth";
import axios from "../../api/axiosInstance";
import "./authpage.css";
import Swal from "sweetalert2";
import { swalSuccess, swalError, swalWarning } from "../../utils/swalHelper";
import bgImage from "../../assets/bgemb.webp";
import emblogo from "../../assets/emblogo.svg";
import VeraChat from "../../components/Vera/VeraChat";
import {
  UserOutlined,
  LockOutlined,
  MailOutlined,
  IdcardOutlined,
  LoginOutlined,
  UserAddOutlined,
  RocketOutlined,
  BellOutlined,
  ToolOutlined,
  InfoCircleOutlined,
  ClockCircleOutlined,
  TeamOutlined,
  FileTextOutlined,
} from "@ant-design/icons";

const { Title, Text } = Typography;

const TYPE_META = {
  announcement: {
    icon: <BellOutlined />,
    color: "#1890ff",
    label: "Announcement",
  },
  "app-update": {
    icon: <RocketOutlined />,
    color: "#52c41a",
    label: "App Update",
  },
  maintenance: {
    icon: <ToolOutlined />,
    color: "#fa8c16",
    label: "Maintenance",
  },
  general: { icon: <InfoCircleOutlined />, color: "#8c8c8c", label: "General" },
};

const AuthPage = () => {
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState("login");
  const navigate = useNavigate();
  const [form] = Form.useForm();
  const { login } = useAuth();
  const [demoInfo, setDemoInfo] = useState(null);
  const [securityRules, setSecurityRules] = useState({
    passwordMinLength: 8,
    passwordRequiresNumber: true,
    passwordRequiresSymbol: true,
  });
  const [loginAnnouncements, setLoginAnnouncements] = useState([]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const r = await axios.get("/public/demo-info");
        if (mounted) setDemoInfo(r.data);
      } catch (_) {
        if (mounted) setDemoInfo(null);
      }
      try {
        const r = await axios.get("/public/security-settings");
        if (mounted && r.data) setSecurityRules(r.data);
      } catch (_) {}
      try {
        const r = await axios.get("/announcements/login");
        if (mounted) setLoginAnnouncements(r.data?.data || []);
      } catch (_) {}
    })();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    const p = new URLSearchParams(location.search);
    if (p.get("verified") === "true") setTab("login");
  }, [location.search]);

  const onLogin = async (values) => {
    try {
      setLoading(true);
      await login(values);
      navigate("/", { replace: true });
    } catch (err) {
      const code = err.response?.data?.code;
      const msg = err.response?.data?.message || "Login failed";
      if (code === "PENDING_APPROVAL")
        Swal.fire({
          title: "Account Pending Approval",
          text: msg,
          icon: "info",
          confirmButtonText: "OK",
        });
      else if (code === "REJECTED")
        Swal.fire({
          title: "Account Not Approved",
          text: msg,
          icon: "error",
          confirmButtonText: "OK",
        });
      else swalError(msg);
    } finally {
      setLoading(false);
    }
  };

  const onSignup = async (values) => {
    if (values.password !== values.confirmPassword)
      return swalError("Passwords do not match");
    try {
      setLoading(true);
      // confirmPassword is destructured only to keep it out of the payload
      const { confirmPassword: _confirmPassword, ...ud } = values;
      await axios.post("/users/signup", ud);
      Swal.fire({
        title: "Registration Submitted!",
        text: "A verification email has been sent. Your account is pending administrator approval.",
        icon: "success",
        confirmButtonText: "OK",
      }).then(() => {
        form.resetFields();
        setTab("login");
      });
    } catch (err) {
      swalError(err.response?.data?.message || "Signup failed");
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async (email) => {
    try {
      await axios.post("/users/resend", { email });
      swalSuccess("Verification email resent.");
    } catch (err) {
      swalError(err.response?.data?.message || "Resend failed");
    }
  };

  const handleForgotPassword = async () => {
    const { value: identifier } = await Swal.fire({
      title: "Forgot Password",
      input: "text",
      inputLabel: "Enter your email or username",
      inputPlaceholder: "you@example.com or yourusername",
      confirmButtonText: "Send Reset Link",
      showCancelButton: true,
      inputValidator: (v) => {
        if (!v) return "Email or username is required";
      },
    });
    if (!identifier) return;
    try {
      Swal.fire({
        title: "Sending Reset Link…",
        allowOutsideClick: false,
        allowEscapeKey: false,
        didOpen: () => Swal.showLoading(),
      });
      await axios.post(
        "/users/forgot-password",
        identifier.includes("@")
          ? { email: identifier }
          : { username: identifier },
      );
      Swal.fire({
        icon: "success",
        title: "Reset Link Sent",
        text: "Check your email for the reset instructions.",
      });
    } catch (err) {
      Swal.fire({
        icon: "error",
        title: "Failed",
        text: err.response?.data?.message || "Something went wrong.",
      });
    }
  };

  const now = new Date();
  const demoActive =
    demoInfo?.enabled &&
    (!demoInfo?.startDate ||
      !demoInfo?.endDate ||
      (now >= new Date(demoInfo.startDate) &&
        now <= new Date(demoInfo.endDate)));

  const tabItems = [
    {
      label: (
        <span>
          <LoginOutlined style={{ marginRight: 6 }} />
          Sign In
        </span>
      ),
      key: "login",
      children: (
        <Form layout="vertical" onFinish={onLogin}>
          <Form.Item
            name="username"
            label="Username"
            rules={[{ required: true, message: "Username is required" }]}
          >
            <Input
              prefix={<UserOutlined className="auth-input-icon" />}
              placeholder="Enter your username"
              size="large"
              className="auth-input"
            />
          </Form.Item>
          <Form.Item
            name="password"
            label="Password"
            rules={[{ required: true, message: "Password is required" }]}
          >
            <Input.Password
              prefix={<LockOutlined className="auth-input-icon" />}
              placeholder="Enter your password"
              size="large"
              className="auth-input"
            />
          </Form.Item>
          <Button
            htmlType="submit"
            loading={loading}
            className="auth-submit-btn"
          >
            Sign In
          </Button>
          <div className="auth-forgot-link">
            <Button
              type="link"
              onClick={handleForgotPassword}
              className="auth-link-btn"
            >
              Forgot password?
            </Button>
          </div>
        </Form>
      ),
    },
  ];

  if (!demoActive) {
    tabItems.push({
      label: (
        <span>
          <UserAddOutlined style={{ marginRight: 6 }} />
          Register
        </span>
      ),
      key: "signup",
      children: (
        <Form form={form} layout="vertical" onFinish={onSignup}>
          <Form.Item name="name" label="Full Name" rules={[{ required: true }]}>
            <Input
              prefix={<UserOutlined className="auth-input-icon" />}
              placeholder="Full Name"
              size="large"
              className="auth-input"
            />
          </Form.Item>
          <Form.Item
            name="username"
            label="Username"
            rules={[{ required: true }]}
          >
            <Input
              prefix={<IdcardOutlined className="auth-input-icon" />}
              placeholder="Username"
              size="large"
              className="auth-input"
            />
          </Form.Item>
          <Form.Item
            name="designation"
            label="Designation"
            rules={[{ required: true }]}
          >
            <Input
              prefix={<IdcardOutlined className="auth-input-icon" />}
              placeholder="Designation"
              size="large"
              className="auth-input"
            />
          </Form.Item>
          <Form.Item
            name="position"
            label="Position"
            rules={[{ required: true }]}
          >
            <Input
              prefix={<TeamOutlined className="auth-input-icon" />}
              placeholder="Position"
              size="large"
              className="auth-input"
            />
          </Form.Item>
          <Form.Item
            name="email"
            label="Email"
            rules={[{ required: true, type: "email" }]}
          >
            <Input
              prefix={<MailOutlined className="auth-input-icon" />}
              placeholder="Email address"
              size="large"
              className="auth-input"
            />
          </Form.Item>
          <Form.Item
            name="password"
            label="Password"
            rules={[
              { required: true },
              {
                min: securityRules.passwordMinLength,
                message: `Min ${securityRules.passwordMinLength} characters`,
              },
              ...(securityRules.passwordRequiresNumber
                ? [{ pattern: /\d/, message: "Must contain a number" }]
                : []),
              ...(securityRules.passwordRequiresSymbol
                ? [
                    {
                      pattern: /[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?`~]/,
                      message: "Must contain a special character",
                    },
                  ]
                : []),
            ]}
          >
            <Input.Password
              prefix={<LockOutlined className="auth-input-icon" />}
              placeholder="Password"
              size="large"
              className="auth-input"
            />
          </Form.Item>
          <Form.Item
            name="confirmPassword"
            label="Confirm Password"
            dependencies={["password"]}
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
            <Input.Password
              prefix={<LockOutlined className="auth-input-icon" />}
              placeholder="Confirm Password"
              size="large"
              className="auth-input"
            />
          </Form.Item>
          <Button
            htmlType="submit"
            block
            size="large"
            loading={loading}
            className="auth-submit-btn"
          >
            Create Account
          </Button>
          <div className="auth-resend-link">
            <Text type="secondary" style={{ fontSize: 13 }}>
              Didn&apos;t receive verification?{" "}
            </Text>
            <Button
              type="link"
              className="auth-link-btn"
              onClick={() => {
                const e = form.getFieldValue("email");
                if (e) handleResend(e);
                else swalWarning("Enter your email first");
              }}
            >
              Resend Email
            </Button>
          </div>
        </Form>
      ),
    });
  }

  return (
    <div className="auth-root theme-exempt">
      {/* Dimmed background photo — gradient lives on .auth-root itself */}
      <div className="auth-bg-photo" style={{ backgroundImage: `url(${bgImage})` }} />

      {/* Background decorative circles */}
      <div className="auth-bg-circle auth-bg-circle--1" />
      <div className="auth-bg-circle auth-bg-circle--2" />

      <div className="auth-center">
        {/* Announcements above the card */}
        {loginAnnouncements.length > 0 && (
          <div className="auth-announcements-panel">
            <div className="auth-announcements-header">
              <RocketOutlined className="auth-announcements-header-icon" />
              <span>What&apos;s New</span>
            </div>
            <Collapse
              accordion
              defaultActiveKey={loginAnnouncements[0]?._id}
              size="small"
              className="auth-announcements-collapse"
              expandIconPosition="end"
              items={loginAnnouncements.map((a) => {
                const meta = TYPE_META[a.type] || TYPE_META.general;
                return {
                  key: a._id,
                  label: (
                    <div className="auth-announcement-label">
                      <span style={{ color: meta.color }}>{meta.icon}</span>
                      <span className="auth-announcement-label-title">
                        {a.title}
                      </span>
                      <Tag
                        color={
                          meta.color === "#52c41a"
                            ? "green"
                            : meta.color === "#fa8c16"
                              ? "orange"
                              : "blue"
                        }
                        className="auth-announcement-label-tag"
                      >
                        {meta.label}
                      </Tag>
                    </div>
                  ),
                  children: (
                    <div className="auth-announcement-body">
                      <div
                        className="auth-announcement-content"
                        dangerouslySetInnerHTML={{ __html: a.body }}
                      />
                      <div className="auth-announcement-meta">
                        {a.createdBy && (
                          <span>Posted by {a.createdBy} &bull; </span>
                        )}
                        {new Date(a.createdAt).toLocaleDateString("en-PH", {
                          year: "numeric",
                          month: "long",
                          day: "numeric",
                        })}
                      </div>
                    </div>
                  ),
                };
              })}
            />
          </div>
        )}

        {/* Main auth card */}
        <div className="auth-card">
          {/* Card header */}
          <div className="auth-card-header">
            <img src={emblogo} alt="EMB" className="auth-card-logo" />
            <div>
              <Title level={4} className="auth-card-title">
                DTR Management System
              </Title>
              <Text className="auth-card-sub">
                DENR – Environmental Management Bureau, Region III
              </Text>
            </div>
          </div>
          <div className="auth-card-divider" />

          {/* Demo mode alert */}
          {demoInfo?.enabled && (
            <Alert
              type="info"
              showIcon
              className="demo-mode-alert"
              message={
                <Space direction="vertical" size={2}>
                  <span>
                    <strong>Demo Mode Active</strong> — UAT/QA exploration prior
                    to deployment.
                  </span>
                  <span>
                    Effectivity:{" "}
                    {demoInfo.startDate
                      ? new Date(demoInfo.startDate).toLocaleDateString()
                      : "N/A"}{" "}
                    –{" "}
                    {demoInfo.endDate
                      ? new Date(demoInfo.endDate).toLocaleDateString()
                      : "N/A"}
                  </span>
                  <span>
                    Default Credentials: <Tag color="blue">demo_user</Tag> /{" "}
                    <Tag>Demo1234</Tag>
                  </span>
                  {!demoInfo.allowSubmissions && (
                    <span style={{ fontSize: 12 }}>
                      <em>Submissions disabled &bull; read-only exploration</em>
                    </span>
                  )}
                </Space>
              }
            />
          )}

          <Tabs
            activeKey={tab}
            onChange={setTab}
            items={tabItems}
            className="auth-tabs"
          />
        </div>
      </div>

      {/* VERA — the same PUBLIC surface as the request portal, so every guard
          already written for anonymous visitors applies here unchanged: no data
          access, no record lookups, no internal-system topics, and a pasted
          password is refused with a warning rather than processed. She helps
          with registering, email verification, pending approval and password
          resets — never with obtaining access, and she is never told whether
          any given account exists. Hidden in demo mode, matching HomePage. */}
      {!demoInfo?.enabled && <VeraChat variant="public" />}
    </div>
  );
};

export default AuthPage;
