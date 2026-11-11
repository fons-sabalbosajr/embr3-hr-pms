import { useEffect, useState } from "react";
import { Modal, Input, Button, Typography, Space, Result, Alert } from "antd";
import { SafetyCertificateOutlined, DownloadOutlined, RobotOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import axiosInstance from "../../api/axiosInstance";
import { downloadSelfServicePayslip } from "../../../utils/selfServicePayslip";

const { Text, Paragraph } = Typography;
const label = (p) => dayjs(`${p}-01`).format("MMMM YYYY");

/**
 * Instant payslip download (Settings › Payslip Self-Service).
 *
 * Shown after a payslip request when VERA found the employee's record complete.
 * A one-time code was emailed to the address on the employee's record; entering
 * it returns the computed payslips, which are turned into PDFs here.
 */
export default function InstantPayslipModal({ offer, onClose }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [payslips, setPayslips] = useState(null);

  useEffect(() => {
    setCode("");
    setError("");
    setPayslips(null);
  }, [offer?.codeId]);

  const verify = async (value = code) => {
    if (String(value).length !== 6) {
      setError("Enter all 6 digits.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const { data } = await axiosInstance.post("/payslip-requests/instant/verify", {
        codeId: offer.codeId,
        code: value,
      });
      const list = data?.payslips || [];
      setPayslips(list);
      list.forEach((p) => downloadSelfServicePayslip(p));
    } catch (err) {
      setError(err?.response?.data?.message || "Invalid or expired code.");
      setCode("");
    } finally {
      setLoading(false);
    }
  };

  const others = offer?.others || [];

  return (
    <Modal
      open={!!offer}
      onCancel={onClose}
      footer={null}
      width={480}
      destroyOnHidden
      title={
        <Space>
          <RobotOutlined />
          <span>Your payslip is ready</span>
        </Space>
      }
    >
      {!offer ? null : payslips ? (
        <Result
          status="success"
          title={`Downloaded ${payslips.length} payslip${payslips.length === 1 ? "" : "s"}`}
          subTitle="If a download didn't start, use the buttons below."
          extra={
            <Space direction="vertical" style={{ width: "100%" }}>
              {payslips.map((p) => (
                <Button key={p.period} block icon={<DownloadOutlined />} onClick={() => downloadSelfServicePayslip(p)}>
                  {p.periodLabel}
                </Button>
              ))}
              {others.length ? (
                <Text type="secondary" style={{ fontSize: 12 }}>
                  HR will email {others.map(label).join(", ")} once processed.
                </Text>
              ) : null}
              <Button type="primary" block onClick={onClose}>
                Done
              </Button>
            </Space>
          }
        />
      ) : (
        <>
          <Paragraph style={{ marginBottom: 8 }}>
            VERA checked your record: <strong>{offer.periods.map(label).join(", ")}</strong>{" "}
            {offer.periods.length === 1 ? "is" : "are"} complete and can be downloaded now.
          </Paragraph>
          <Paragraph type="secondary" style={{ fontSize: 13 }}>
            <SafetyCertificateOutlined /> We sent a 6-digit code to the email address on your record. Enter it to
            download.
          </Paragraph>
          <div style={{ display: "flex", justifyContent: "center", margin: "14px 0" }}>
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
          {error ? (
            <Alert type="error" showIcon message={error} style={{ marginBottom: 12 }} />
          ) : null}
          <Button type="primary" block loading={loading} onClick={() => verify()} className="rq-submit">
            Download payslip
          </Button>
          <Paragraph type="secondary" style={{ fontSize: 12, marginTop: 12, marginBottom: 0 }}>
            The code works once and expires shortly. Didn&apos;t get it? Your request is still filed — HR will email
            the payslip instead
            {others.length ? `, along with ${others.map(label).join(", ")}` : ""}.
          </Paragraph>
        </>
      )}
    </Modal>
  );
}
