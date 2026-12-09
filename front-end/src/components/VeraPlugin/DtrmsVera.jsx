/*!
 * DTRMS ↔ VERA plugin mount · plugin v1.1.1
 * Copied into embr3-hr-pms by integrations/vera-plugin/install.mjs (VERA repo). Edit it there.
 *
 * Drop-in replacement for the old built-in VeraChat component: put it exactly where VeraChat was rendered.
 *   <DtrmsVera />                    signed-in pages (HomePage): VERA knows the user (token route)
 *   <DtrmsVera variant="public" />   public pages (sign-in, requests, payslip…): guest, library answers only
 * The central VERA (embr3-onlinesystems.cloud) answers; DTRMS keeps no AI keys.
 *
 * DTRMS's look: the "Ask VERA" launcher with VERA's bot avatar (VeraBot.jsx: her face shows moods,
 * her eyes follow the pointer, she smiles on hover and dozes when the page is idle) opens VERA's panel.
 * The button's shape follows ESWMP's VERA launcher (dtrmsVera.css): a pill, no border beam; round on phones.
 * The panel takes DTRMS's live colours, header colour, font and light/dark mode. Answers
 * show no sources.
 *
 * front-end/.env.production:
 *   VITE_VERA_CHAT_KEY=vk_dtrms_…      public chat key from VERA → VERA Chat Gateway → DTRMS
 * front-end/.env (local development only, a VERA running on your PC):
 *   VITE_VERA_WIDGET_SRC=http://localhost:5000/api/chat/widget.js
 */
import { useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { theme as antdTheme } from "antd";
import VeraPlugin from "../../vera-plugin/VeraPlugin.jsx";
import { onVeraOpenChange } from "../../vera-plugin/veraPlugin.js";
import VeraBot from "./VeraBot";
import "./dtrmsVera.css";
import useAuth from "../../hooks/useAuth";
import { useTheme } from "../../context/ThemeContext";
import axiosInstance from "../../api/axiosInstance";

const fetchVeraToken = () => axiosInstance.get("/vera-plugin/token").then((r) => r.data?.token || "");

const STAFF_STARTERS = [
  "How do I generate a DTR?",
  "How many employees are there per division?",
  "Compute the late deduction for ₱24,304 monthly, 22 working days, 51 minutes late",
];
const PUBLIC_STARTERS = ["How do I request my payslip?", "How do I request my DTR?", "I forgot my password"];

const cssVar = (name) => (typeof document === "undefined" ? "" : getComputedStyle(document.documentElement).getPropertyValue(name).trim());

/** DTRMS's live look: antd's tokens plus the header colour ThemeContext writes on <html>. */
function useDtrmsLook() {
  const { token } = antdTheme.useToken();
  const { theme: mode } = useTheme() || {};
  const [header, setHeader] = useState(() => ({ bg: cssVar("--app-header-bg"), fg: cssVar("--app-header-fg") }));
  useEffect(() => {
    // ThemeContext sets the header colour in an effect that runs after this component's, and again
    // whenever the user changes it, so follow <html>'s style instead of reading it once.
    const read = () => setHeader((h) => {
      const bg = cssVar("--app-header-bg"), fg = cssVar("--app-header-fg");
      return h.bg === bg && h.fg === fg ? h : { bg, fg };
    });
    read();
    const mo = new MutationObserver(read);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
    return () => mo.disconnect();
  }, []);
  const dark = mode === "dark";
  return {
    dark,
    token,
    widget: {
      mode: dark ? "dark" : "light",
      accent: token.colorPrimary,
      header: header.bg || token.colorPrimary,
      headerInk: header.fg || "#ffffff",
      font: token.fontFamily,
      surface: token.colorBgContainer,
      ink: token.colorText,
      muted: token.colorTextSecondary,
      line: token.colorBorderSecondary,
      soft: token.colorBgLayout,
      width: "400px",
    },
  };
}

/** Opens VERA, waiting briefly if her script is still loading. */
function openWhenReady(tries = 0) {
  if (window.VERA?.open) window.VERA.open();
  else if (tries < 30) setTimeout(() => openWhenReady(tries + 1), 100);
}

/** The "Ask VERA" pill with VERA's bot avatar (ESWMP's launcher shape), hidden while the panel is open. */
function Launcher({ look, sub }) {
  const [open, setOpen] = useState(false);
  const [hover, setHover] = useState(false);
  const [greet, setGreet] = useState("wink"); // she winks when the button appears, then settles
  const seen = useRef(false);
  useEffect(() => onVeraOpenChange(setOpen), []);
  useEffect(() => {
    if (open) return undefined;
    // First appearance: a wink. After the panel closes: glad to have helped.
    setGreet(seen.current ? "happy" : "wink");
    seen.current = true;
    const t = setTimeout(() => setGreet("neutral"), 2200);
    return () => clearTimeout(t);
  }, [open]);
  if (open) return null;
  const { token, dark } = look;
  return (
    <button
      type="button"
      className={"dtrms-vera-launcher" + (dark ? " is-dark" : "")}
      aria-label="Chat with VERA"
      onClick={() => openWhenReady()}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setHover(true)}
      onBlur={() => setHover(false)}
      style={{
        "--dv-accent": token.colorPrimary,
        "--dv-surface": token.colorBgContainer,
        "--dv-ink": token.colorText,
        "--dv-muted": token.colorTextSecondary,
        "--dv-font": token.fontFamily,
      }}
    >
      <span className="dtrms-vera-launcher__bot" aria-hidden="true">
        <VeraBot size={40} mood={hover ? "happy" : greet} theme={dark ? "dark" : "light"} />
      </span>
      <span className="dtrms-vera-launcher__text">
        <span className="dtrms-vera-launcher__label">Ask VERA</span>
        <span className="dtrms-vera-launcher__sub">{sub}</span>
      </span>
    </button>
  );
}

Launcher.propTypes = { look: PropTypes.object.isRequired, sub: PropTypes.string };

export default function DtrmsVera({ variant = "staff" }) {
  const { user, isAuthenticated } = useAuth();
  const look = useDtrmsLook();
  const isPublic = variant === "public";
  const userId = isPublic ? "" : user?._id || user?.id || "";
  const chatKey = import.meta.env.VITE_VERA_CHAT_KEY;
  const enabled = Boolean(chatKey) && (isPublic || Boolean(isAuthenticated && userId));
  return (
    <>
      <VeraPlugin
        system="dtrms"
        chatKey={chatKey}
        src={import.meta.env.VITE_VERA_WIDGET_SRC || undefined}
        userId={userId}
        enabled={enabled}
        fetchToken={isPublic ? undefined : fetchVeraToken}
        launcher="none"
        sources={false}
        starters={isPublic ? PUBLIC_STARTERS : STAFF_STARTERS}
        theme={look.widget}
      />
      {enabled && <Launcher look={look} sub={isPublic ? "Help with your request" : "Your HR assistant"} />}
    </>
  );
}

DtrmsVera.propTypes = { variant: PropTypes.oneOf(["staff", "public"]) };
