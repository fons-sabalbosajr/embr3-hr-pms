/*!
 * DTRMS ↔ VERA plugin mount · plugin v1.0.0
 * Copied into embr3-hr-pms by integrations/vera-plugin/install.mjs (VERA repo). Edit it there.
 *
 * Drop-in replacement for the old built-in VeraChat component: put it exactly where VeraChat was rendered.
 *   <DtrmsVera />                    signed-in pages (HomePage): VERA knows the user (token route)
 *   <DtrmsVera variant="public" />   public pages (sign-in, requests, payslip…): guest, library answers only
 * The central VERA (embr3-onlinesystems.cloud) answers; DTRMS keeps no AI keys.
 *
 * front-end/.env.production:
 *   VITE_VERA_CHAT_KEY=vk_dtrms_…      public chat key from VERA → VERA Chat Gateway → DTRMS
 * front-end/.env (local development only, a VERA running on your PC):
 *   VITE_VERA_WIDGET_SRC=http://localhost:5000/api/chat/widget.js
 */
import PropTypes from "prop-types";
import VeraPlugin from "../../vera-plugin/VeraPlugin.jsx";
import useAuth from "../../hooks/useAuth";
import axiosInstance from "../../api/axiosInstance";

const fetchVeraToken = () => axiosInstance.get("/vera-plugin/token").then((r) => r.data?.token || "");

export default function DtrmsVera({ variant = "staff" }) {
  const { user, isAuthenticated } = useAuth();
  const isPublic = variant === "public";
  const userId = isPublic ? "" : user?._id || user?.id || "";
  return (
    <VeraPlugin
      system="dtrms"
      chatKey={import.meta.env.VITE_VERA_CHAT_KEY}
      src={import.meta.env.VITE_VERA_WIDGET_SRC || undefined}
      userId={userId}
      enabled={isPublic || Boolean(isAuthenticated && userId)}
      fetchToken={isPublic ? undefined : fetchVeraToken}
    />
  );
}

DtrmsVera.propTypes = { variant: PropTypes.oneOf(["staff", "public"]) };
