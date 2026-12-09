import { useState, useEffect } from "react";
import { Form, Input, Button, Alert, Space, Tag, Collapse } from "antd";
import { useNavigate, useLocation, Link } from "react-router-dom";
import useAuth from "../../hooks/useAuth";
import axios from "../../api/axiosInstance";
import Swal, { swalSuccess, swalError, swalWarning } from "../../utils/swalHelper";
import DtrmsVera from "../../components/VeraPlugin/DtrmsVera";
import AuthShell from "../../components/AuthShell/AuthShell";
import { usePasswordRules, passwordFieldRules, confirmFieldRules } from "../../components/AuthShell/passwordPolicy";
import PasswordChecklist from "../../components/AuthShell/PasswordChecklist";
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
  TeamOutlined,
} from "@ant-design/icons";

const TYPE_META = {
  announcement: { icon: <BellOutlined />, color: "#1677ff", tag: "blue", label: "Announcement" },
  "app-update": { icon: <RocketOutlined />, color: "#52c41a", tag: "green", label: "App Update" },
  maintenance: { icon: <ToolOutlined />, color: "#fa8c16", tag: "orange", label: "Maintenance" },
  general: { icon: <InfoCircleOutlined />, color: "#8c8c8c", tag: "default", label: "General" },
};

const COPY = {
  login: {
    eyebrow: "Personnel portal",
    title: "Welcome back.",
    subtitle:
      "Sign in to manage daily time records, payroll and personnel requests for EMB Region III.",
  },
  signup: {
    eyebrow: "New account",
    title: "Request access.",
    subtitle:
      "Create an account with your official details. An administrator reviews every registration before it is activated.",
  },
};

const POINTS = [
  "Daily time records synced from the biometric devices",
  "Payroll, payslips and deductions in one place",
  "VERA, the assistant, ready to answer questions",
];

const AuthPage = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { login } = useAuth();
  const [signupForm] = Form.useForm();
  const pwRules = usePasswordRules();

  const [tab, setTab] = useState("login");
  const [loading, setLoading] = useState(false);
  const [demoInfo, setDemoInfo] = useState(null);
  const [announcements, setAnnouncements] = useState([]);
  const newPassword = Form.useWatch("password", signupForm) || "";

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const r = await axios.get("/public/demo-info");
        if (mounted) setDemoInfo(r.data);
      } catch {
        if (mounted) setDemoInfo(null);
      }
      try {
        const r = await axios.get("/announcements/login");
        if (mounted) setAnnouncements(r.data?.data || []);
      } catch {
        /* optional */
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  // ?verified=true → sign in tab; ?resend=true (from a failed verification link) → register tab
  useEffect(() => {
    const p = new URLSearchParams(location.search);
    if (p.get("verified") === "true") {
      setTab("login");
      swalSuccess("Email verified. You can sign in once an administrator approves your account.");
    } else if (p.get("resend") === "true") {
      setTab("signup");
    }
  }, [location.search]);

  const now = new Date();
  const demoActive =
    demoInfo?.enabled &&
    (!demoInfo?.startDate ||
      !demoInfo?.endDate ||
      (now >= new Date(demoInfo.startDate) && now <= new Date(demoInfo.endDate)));
  const activeTab = demoActive ? "login" : tab;

  const onLogin = async (values) => {
    try {
      setLoading(true);
      await login(values);
      navigate("/", { replace: true });
    } catch (err) {
      const code = err.response?.data?.code;
      const msg = err.response?.data?.message || "Login failed";
      if (code === "PENDING_APPROVAL")
        Swal.fire({ title: "Account Pending Approval", text: msg, icon: "info" });
      else if (code === "REJECTED")
        Swal.fire({ title: "Account Not Approved", text: msg, icon: "error" });
      else swalError(msg);
    } finally {
      setLoading(false);
    }
  };

  const onSignup = async (values) => {
    try {
      setLoading(true);
      // confirmPassword is destructured only to keep it out of the payload
      const { confirmPassword: _confirmPassword, ...payload } = values;
      await axios.post("/users/signup", payload);
      await Swal.fire({
        title: "Registration Submitted",
        text: "A verification email has been sent. Your account is pending administrator approval.",
        icon: "success",
      });
      signupForm.resetFields();
      setTab("login");
    } catch (err) {
      swalError(err.response?.data?.message || "Signup failed");
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    const email = signupForm.getFieldValue("email");
    if (!email) return swalWarning("Enter your email address in the form first.");
    try {
      await axios.post("/users/resend", { email });
      swalSuccess("Verification email resent.");
    } catch (err) {
      swalError(err.response?.data?.message || "Resend failed");
    }
  };

  const news =
    announcements.length > 0 ? (
      <div className="as-news">
        <div className="as-news__head">
          <RocketOutlined /> What&apos;s New
        </div>
        <Collapse
          accordion
          size="small"
          expandIconPosition="end"
          defaultActiveKey={announcements[0]?._id}
          items={announcements.map((a) => {
            const meta = TYPE_META[a.type] || TYPE_META.general;
            return {
              key: a._id,
              label: (
                <div className="as-news__label">
                  <span style={{ color: meta.color }}>{meta.icon}</span>
                  <span className="as-news__title">{a.title}</span>
                  <Tag color={meta.tag} className="as-news__tag">
                    {meta.label}
                  </Tag>
                </div>
              ),
              children: (
                <div>
                  <div className="as-news__content" dangerouslySetInnerHTML={{ __html: a.body }} />
                  <div className="as-news__meta">
                    {a.createdBy && <span>Posted by {a.createdBy} &bull; </span>}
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
    ) : null;

  const copy = COPY[activeTab];

  return (
    <>
      <AuthShell
        eyebrow={copy.eyebrow}
        title={copy.title}
        subtitle={copy.subtitle}
        points={POINTS}
        above={news}
        footer={
          <>
            Need a DTR or payslip without an account? <Link to="/requests">Open the request portal</Link>
          </>
        }
      >
        {!demoActive && (
          <div className="as-switch" role="tablist" aria-label="Sign in or register" data-active={activeTab}>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "login"}
              onClick={() => setTab("login")}
            >
              <LoginOutlined /> Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "signup"}
              onClick={() => setTab("signup")}
            >
              <UserAddOutlined /> Register
            </button>
          </div>
        )}

        {demoInfo?.enabled && (
          <Alert
            type="info"
            showIcon
            className="demo-mode-alert"
            message={
              <Space direction="vertical" size={2}>
                <span>
                  <strong>Demo Mode Active</strong> — UAT/QA exploration prior to deployment.
                </span>
                <span>
                  Effectivity:{" "}
                  {demoInfo.startDate ? new Date(demoInfo.startDate).toLocaleDateString() : "N/A"} –{" "}
                  {demoInfo.endDate ? new Date(demoInfo.endDate).toLocaleDateString() : "N/A"}
                </span>
                <span>
                  Default Credentials: <Tag color="blue">demo_user</Tag> / <Tag>Demo1234</Tag>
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

        {/* Keyed on the tab so the form slides in when switching. */}
        <div className="as-pane" key={activeTab}>
        {activeTab === "login" ? (
          <>
            <div className="as-card-head">
              <h2 className="as-card-title">Sign in to your account</h2>
              <p className="as-card-text">Use the username and password you registered with.</p>
            </div>
            <Form layout="vertical" onFinish={onLogin} requiredMark={false}>
              <Form.Item
                name="username"
                label="Username"
                rules={[{ required: true, message: "Username is required" }]}
              >
                <Input
                  prefix={<UserOutlined className="as-input-icon" />}
                  placeholder="Enter your username"
                  size="large"
                  autoComplete="username"
                  autoFocus
                />
              </Form.Item>
              <Form.Item
                name="password"
                label="Password"
                rules={[{ required: true, message: "Password is required" }]}
              >
                <Input.Password
                  prefix={<LockOutlined className="as-input-icon" />}
                  placeholder="Enter your password"
                  size="large"
                  autoComplete="current-password"
                />
              </Form.Item>
              <div className="as-row-end">
                <Link to="/forgot-password" className="as-link">
                  Forgot password?
                </Link>
              </div>
              <Button htmlType="submit" block loading={loading} className="as-btn">
                Sign in
              </Button>
            </Form>
          </>
        ) : (
          <>
            <div className="as-card-head">
              <h2 className="as-card-title">Create your account</h2>
              <p className="as-card-text">All fields are required. Use your official email address.</p>
            </div>
            <Form form={signupForm} layout="vertical" onFinish={onSignup} requiredMark={false}>
              <Form.Item name="name" label="Full name" rules={[{ required: true, message: "Full name is required" }]}>
                <Input
                  prefix={<UserOutlined className="as-input-icon" />}
                  placeholder="Juan D. Dela Cruz"
                  size="large"
                  autoComplete="name"
                />
              </Form.Item>
              <div className="as-grid-2">
                <Form.Item name="username" label="Username" rules={[{ required: true, message: "Username is required" }]}>
                  <Input
                    prefix={<IdcardOutlined className="as-input-icon" />}
                    placeholder="Username"
                    size="large"
                    autoComplete="username"
                  />
                </Form.Item>
                <Form.Item
                  name="email"
                  label="Email"
                  rules={[{ required: true, type: "email", message: "A valid email is required" }]}
                >
                  <Input
                    prefix={<MailOutlined className="as-input-icon" />}
                    placeholder="you@emb.gov.ph"
                    size="large"
                    autoComplete="email"
                  />
                </Form.Item>
                <Form.Item
                  name="designation"
                  label="Designation"
                  rules={[{ required: true, message: "Designation is required" }]}
                >
                  <Input
                    prefix={<IdcardOutlined className="as-input-icon" />}
                    placeholder="e.g. PISMU"
                    size="large"
                  />
                </Form.Item>
                <Form.Item name="position" label="Position" rules={[{ required: true, message: "Position is required" }]}>
                  <Input
                    prefix={<TeamOutlined className="as-input-icon" />}
                    placeholder="e.g. Planning Officer II"
                    size="large"
                  />
                </Form.Item>
              </div>
              <Form.Item name="password" label="Password" rules={passwordFieldRules(pwRules)}>
                <Input.Password
                  prefix={<LockOutlined className="as-input-icon" />}
                  placeholder="Create a password"
                  size="large"
                  autoComplete="new-password"
                />
              </Form.Item>
              <PasswordChecklist value={newPassword} rules={pwRules} />
              <Form.Item
                name="confirmPassword"
                label="Confirm password"
                dependencies={["password"]}
                rules={confirmFieldRules("password")}
              >
                <Input.Password
                  prefix={<LockOutlined className="as-input-icon" />}
                  placeholder="Re-enter the password"
                  size="large"
                  autoComplete="new-password"
                />
              </Form.Item>
              <Button htmlType="submit" block loading={loading} className="as-btn">
                Create account
              </Button>
              <div className="as-center-note">
                Didn&apos;t receive the verification email?{" "}
                {/* A plain button sits on the text baseline; antd's link Button
                    is inline-flex and rode a few pixels high. */}
                <button type="button" className="as-link as-text-btn" onClick={handleResend}>
                  Resend it
                </button>
              </div>
            </Form>
          </>
        )}
        </div>
      </AuthShell>

      {/* VERA — the same PUBLIC surface as the request portal, so every guard
          already written for anonymous visitors applies here unchanged: no data
          access, no record lookups, no internal-system topics, and a pasted
          password is refused with a warning rather than processed. She helps
          with registering, email verification, pending approval and password
          resets — never with obtaining access, and she is never told whether
          any given account exists. Hidden in demo mode, matching HomePage. */}
      {!demoInfo?.enabled && <DtrmsVera variant="public" />}
    </>
  );
};

export default AuthPage;
