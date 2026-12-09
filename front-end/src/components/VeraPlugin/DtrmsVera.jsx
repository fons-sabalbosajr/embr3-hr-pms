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
 * her eyes follow the pointer, she smiles on hover and dozes when the page is idle) opens VERA's panel, which takes DTRMS's live colours, header colour, font and light/dark mode. Answers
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
import { VeraEdgeBeam } from "../Vera/VeraMark";
import VeraBot from "./VeraBot";
import "../Vera/vera.css";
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

/** The "Ask VERA" pill: VERA's bot avatar inside a border beam, hidden while the panel is open. */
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
  const mode = dark ? "dark" : "light";
  return (
    <button
      type="button"
      aria-label="Chat with VERA"
      onClick={() => openWhenReady()}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        position: "fixed", right: 28, bottom: 28, zIndex: 1000,
        display: "inline-flex", alignItems: "center", gap: 10, padding: "6px 20px 6px 10px",
        border: `1px solid ${hover ? token.colorPrimary : token.colorBorderSecondary}`, borderRadius: 999,
        background: token.colorBgContainer, color: token.colorText, fontFamily: token.fontFamily,
        boxShadow: token.boxShadowSecondary, cursor: "pointer", textAlign: "left",
        transform: hover ? "translateY(-2px)" : "none", transition: "transform .18s ease, border-color .18s ease",
      }}
    >
      <VeraEdgeBeam radius="pill" pad={6} theme={mode} />
      <span aria-hidden="true" style={{ position: "relative", zIndex: 1, display: "inline-flex" }}>
        <VeraBot size={40} mood={hover ? "happy" : greet} theme={mode} />
      </span>
      <span style={{ position: "relative", zIndex: 1, display: "flex", flexDirection: "column", lineHeight: 1.15 }}>
        <span style={{ fontSize: 15, fontWeight: 700, letterSpacing: "-0.01em" }}>Ask VERA</span>
        <span style={{ fontSize: 11.5, color: token.colorTextSecondary }}>{sub}</span>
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
