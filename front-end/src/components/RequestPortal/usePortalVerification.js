import { useRef, useState } from "react";
import axiosInstance from "../../api/axiosInstance";

/**
 * State for the portal's email-code step (see EmailCodeModal).
 *
 *   begin(payload)  POST /portal/verify/start → opens the code modal
 *   verify(code)    POST /portal/verify/confirm → resolves with the filing result
 *   resend()        starts a fresh code with the same payload
 */
export default function usePortalVerification({ onFiled }) {
  const [open, setOpen] = useState(false);
  const [maskedEmail, setMaskedEmail] = useState("");
  const [resendAfter, setResendAfter] = useState(60);
  const payloadRef = useRef(null);
  const idRef = useRef(null);

  const begin = async (payload) => {
    const { data } = await axiosInstance.post("/portal/verify/start", payload);
    payloadRef.current = payload;
    idRef.current = data.verificationId;
    setMaskedEmail(data.maskedEmail);
    setResendAfter(data.resendAfterSeconds || 60);
    setOpen(true);
  };

  const verify = async (code) => {
    const { data } = await axiosInstance.post("/portal/verify/confirm", {
      verificationId: idRef.current,
      code,
    });
    setOpen(false);
    onFiled?.(data);
  };

  const resend = async () => {
    const { data } = await axiosInstance.post("/portal/verify/start", payloadRef.current);
    idRef.current = data.verificationId;
    setMaskedEmail(data.maskedEmail);
  };

  return {
    begin,
    modalProps: { open, maskedEmail, resendAfter, onVerify: verify, onResend: resend, onCancel: () => setOpen(false) },
  };
}
