import { useEffect, useState } from "react";
import { Modal, Input, Button, Typography, Alert, Space } from "antd";
import { MailOutlined, SafetyCertificateOutlined } from "@ant-design/icons";

const { Paragraph, Text } = Typography;

/**
 * Step two of a portal request: enter the code sent to the email given.
 * Nothing is filed until `onVerify(code)` succeeds.
 *
 * Props: open, maskedEmail, resendAfter (seconds), onVerify(code) → Promise,
 *        onResend() → Promise, onCancel()
 */
export default function EmailCodeModal({ open, maskedEmail, resendAfter = 60, onVerify, onResend, onCancel }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(resendAfter);

  useEffect(() => {
    if (open) {
      setCode("");
      setError("");
      setCooldown(resendAfter);
    }
  }, [open, maskedEmail, resendAfter]);

  useEffect(() => {
    if (!open || cooldown <= 0) return undefined;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [open, cooldown]);

  const verify = async (value = code) => {
    if (String(value).length !== 6) {
      setError("Enter all 6 digits.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await onVerify(value);
    } catch (err) {
      setError(err?.response?.data?.message || "Invalid or expired code.");
      setCode("");
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setError("");
    try {
      await onResend();
      setCooldown(resendAfter);
    } catch (err) {
      setError(err?.response?.data?.message || "Could not resend the code.");
    }
  };

  return (
    <Modal
      open={open}
      onCancel={busy ? undefined : onCancel}
      footer={null}
      width={460}
      destroyOnHidden
      className="rq-code-modal"
      title={
        <Space>
          <SafetyCertificateOutlined />
          <span>Confirm it&apos;s you</span>
        </Space>
      }
    >
      <Paragraph style={{ marginBottom: 6 }}>
        <MailOutlined /> We sent a 6-digit code to <strong>{maskedEmail}</strong>.
      </Paragraph>
      <Paragraph type="secondary" style={{ fontSize: 13 }}>
        Enter it to file your request. This makes sure only the owner of this email can receive the document.
      </Paragraph>

      <div className="rq-code-modal__otp">
        <Input.OTP
          length={6}
          size="large"
          value={code}
          autoFocus
          formatter={(s) => s.replace(/\D/g, "")}
          status={error ? "error" : undefined}
          onInput={(cells) => setCode((cells || []).join(""))}
          onChange={(v) => {
            setCode(v);
            if (String(v).length === 6) verify(v);
          }}
        />
      </div>

      {error ? <Alert type="error" showIcon message={error} style={{ marginBottom: 12 }} /> : null}

      <Button type="primary" block loading={busy} onClick={() => verify()} className="rq-submit">
        Verify and submit
      </Button>

      <div className="rq-code-modal__foot">
        <Text type="secondary" style={{ fontSize: 12 }}>
          Not in your inbox? Check Spam.
        </Text>
        <Button type="link" size="small" disabled={cooldown > 0 || busy} onClick={resend} className="rq-back">
          {cooldown > 0 ? `Resend in ${cooldown}s` : "Resend code"}
        </Button>
      </div>
    </Modal>
  );
}
