// src/pages/EmailVerification.jsx
import { useEffect, useState } from "react";
import { useNavigate, useParams, Link } from "react-router-dom";
import { Button, Spin } from "antd";
import { CheckCircleOutlined, CloseCircleOutlined, MailOutlined } from "@ant-design/icons";
import axios from "../api/axiosInstance";
import AuthShell from "../components/AuthShell/AuthShell";

/** Opened from the link in the signup verification email. */
const EmailVerification = () => {
  const { token } = useParams();
  const navigate = useNavigate();
  const [status, setStatus] = useState("loading"); // loading | success | error

  useEffect(() => {
    let mounted = true;
    axios
      .get(`/users/verify/${token}`)
      .then(() => mounted && setStatus("success"))
      .catch(() => mounted && setStatus("error"));
    return () => {
      mounted = false;
    };
  }, [token]);

  return (
    <AuthShell
      eyebrow="New account"
      title="Verify your email."
      subtitle="Confirming your address lets an administrator review and approve your registration."
      footer={
        <>
          <Link to="/admin">Back to sign in</Link>
        </>
      }
    >
      {status === "loading" && (
        <div className="as-card-head" style={{ textAlign: "center", padding: "12px 0" }}>
          <div className="as-card-icon">
            <MailOutlined />
          </div>
          <h2 className="as-card-title">Verifying your email…</h2>
          <div style={{ marginTop: 14 }}>
            <Spin />
          </div>
        </div>
      )}

      {status === "success" && (
        <>
          <div className="as-card-head">
            <div className="as-card-icon as-card-icon--success">
              <CheckCircleOutlined />
            </div>
            <h2 className="as-card-title">Email verified</h2>
            <p className="as-card-text">
              Thank you. Your account is now waiting for administrator approval — you&apos;ll be able to sign in
              once it is approved.
            </p>
          </div>
          <Button block className="as-btn" onClick={() => navigate("/admin?verified=true", { replace: true })}>
            Go to sign in
          </Button>
        </>
      )}

      {status === "error" && (
        <>
          <div className="as-card-head">
            <div className="as-card-icon as-card-icon--error">
              <CloseCircleOutlined />
            </div>
            <h2 className="as-card-title">Verification failed</h2>
            <p className="as-card-text">
              This link is invalid, already used, or has expired. You can request a new one from the Register tab.
            </p>
          </div>
          <Button block className="as-btn" onClick={() => navigate("/admin?resend=true")}>
            Resend verification email
          </Button>
          <Button block className="as-btn-ghost" style={{ marginTop: 10 }} onClick={() => navigate("/admin")}>
            Go to sign in
          </Button>
        </>
      )}
    </AuthShell>
  );
};

export default EmailVerification;
