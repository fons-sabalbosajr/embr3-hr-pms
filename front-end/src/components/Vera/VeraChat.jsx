import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { Grid, Popover } from "antd";
import {
  SendOutlined,
  CloseOutlined,
  MinusOutlined,
  ReloadOutlined,
  DeleteOutlined,
  WarningOutlined,
  CalculatorOutlined,
  MessageOutlined,
  DownOutlined,
  RightOutlined,
  CheckOutlined,
} from "@ant-design/icons";
import PropTypes from "prop-types";
import { BorderBeam } from "border-beam";

import { VeraFlame } from "./VeraMark";
import { useTheme } from "../../context/ThemeContext";
import {
  getVeraStatus,
  askVera,
  getVeraPublicStatus,
  askVeraPublic,
  getVeraChatModels,
  pageKeyFromPath,
} from "../../api/veraAPI";
import "./vera.css";

// ---------------------------------------------------------------------------
// VERA — the in-app assistant: a floating launcher and a chat window (a
// bottom sheet on a phone). UI and design ported from embr3-ucds. The mark is
// the animated dotted flame; a border beam runs round the launcher's edge. The
// flame's state follows what VERA is doing — burning at rest, listening while
// you type, thinking / searching / working while an answer is on its way.
// Colours follow the app's light or dark mode.
//
// VERA answers from a knowledge base of how this system works, phrased by an
// AI model when one is switched on. It cannot read any record, so it never
// quotes one — but it CAN work a computation through from figures the user
// supplies, and that arithmetic is done on the server by the payroll engine.
//
// Two variants:
//   staff  (default) — signed in. Role-scoped knowledge: HR gets operational
//          how-to, admins get configuration, the developer gets architecture.
//   public — the sign-in page and the employee request portal. A separate,
//          much narrower knowledge base; the server refuses every record lookup.
// ---------------------------------------------------------------------------

/** Turns of context sent back. The server caps this again. */
const HISTORY_TURNS = 8;

/**
 * VERA's answer, rendered as TEXT — never HTML — so a reply can never inject
 * markup. A small safe subset of Markdown is honoured: **bold**, `code`,
 * numbered and bulleted lists, paragraphs.
 */
function AnswerText({ children }) {
  const blocks = String(children || "").split(/\n{2,}/);
  const inline = (line, key) => (
    <span key={key}>
      {String(line)
        .split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
        .map((p, i) => {
          if (/^\*\*[^*]+\*\*$/.test(p)) return <strong key={i}>{p.slice(2, -2)}</strong>;
          if (/^`[^`]+`$/.test(p)) return <code key={i} className="vera-code">{p.slice(1, -1)}</code>;
          return <span key={i}>{p}</span>;
        })}
    </span>
  );
  return (
    <div className="vera-answer">
      {blocks.map((block, bi) => {
        const lines = block.split("\n").filter((l) => l.trim());
        const isList = lines.length > 0 && lines.every((l) => /^\s*(\d+[.)]|[-•*])\s+/.test(l));
        if (isList) {
          const ListTag = /^\s*\d+[.)]/.test(lines[0]) ? "ol" : "ul";
          return (
            <ListTag key={bi} className="vera-answer__list">
              {lines.map((l, li) => (
                <li key={li}>{inline(l.replace(/^\s*(\d+[.)]|[-•*])\s+/, ""), li)}</li>
              ))}
            </ListTag>
          );
        }
        return (
          <p key={bi} className="vera-answer__p">
            {lines.map((l, li) => (
              <span key={li}>
                {inline(l, li)}
                {li < lines.length - 1 ? <br /> : null}
              </span>
            ))}
          </p>
        );
      })}
    </div>
  );
}

const prefersReducedMotion = () => {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
};

/**
 * A new answer types itself out — about two seconds whatever its length —
 * with a caret, then stays put. A click shows it whole at once; with reduced
 * motion it is whole from the start. Never cut inside **bold** or `code`.
 */
function TypedAnswer({ text, onTick, onDone }) {
  const full = String(text || "");
  const [n, setN] = useState(() => (prefersReducedMotion() ? full.length : 0));
  const done = n >= full.length;
  useEffect(() => {
    if (done) {
      onDone?.();
      return undefined;
    }
    const step = Math.max(2, Math.ceil(full.length / 120));
    const id = setInterval(() => {
      setN((x) => Math.min(full.length, x + step));
      onTick?.();
    }, 16);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done, full]);
  let shown = full.slice(0, n);
  if (!done) {
    if ((shown.match(/\*\*/g) || []).length % 2) shown = shown.slice(0, shown.lastIndexOf("**"));
    if ((shown.match(/`/g) || []).length % 2) shown = shown.slice(0, shown.lastIndexOf("`"));
  }
  return (
    <div onClick={() => setN(full.length)} className={done ? undefined : "vera-typing"} title={done ? undefined : "Click to show it all"}>
      <AnswerText>{shown}</AnswerText>
    </div>
  );
}

// ── The model chosen for the chat ────────────────────────────────────────────
// The developer may pick which of VERA's models answers (GET
// /api/vera/chat-models offers no choice to anyone else). "Auto" is VERA's own
// choice: the light model for a short question. Remembered in this browser only.
const MODEL_KEY = "dtrms.vera.model";
const AUTO = "auto";

/** "4h 12m", "38m", "under a minute". */
function untilText(at, now) {
  const ms = new Date(at).getTime() - now;
  if (!Number.isFinite(ms)) return "";
  if (ms <= 60 * 1000) return "under a minute";
  const h = Math.floor(ms / 3600000);
  const m = Math.round((ms % 3600000) / 60000);
  return h ? `${h}h ${m}m` : `${m}m`;
}

/** "gemini-2.5-flash" → "Gemini 2.5 Flash", "openai/gpt-oss-120b" → "GPT-OSS 120B". */
function modelName(id = "") {
  const words = [];
  for (const w of String(id).split("/").pop().split("-")) {
    if (/^\d{8}$/.test(w)) continue; // a release date
    const last = words[words.length - 1];
    if (/^\d{1,2}$/.test(w) && /^\d+$/.test(last || "")) words[words.length - 1] = `${last}.${w}`;
    else words.push(w);
  }
  return words
    .map((w) => (/^(gpt|oss)$/i.test(w) || /^\d+[bm]$/i.test(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ")
    .replace("GPT OSS", "GPT-OSS");
}

/** What a model is for, in a word or two. */
function purposeOf(m) {
  const what = m.light ? "Fastest" : m.paid ? "Most capable" : "Everyday";
  return m.paid ? `${what} · paid` : what;
}

const usedUp = (m, now) => Boolean(m?.usedUpUntil && new Date(m.usedUpUntil).getTime() > now);

/** How a model stands now: used up or resting and until when, or what is left and when it resets. */
function usageOf(m, now) {
  if (usedUp(m, now)) return `Used up · back in ${untilText(m.usedUpUntil, now)}`;
  if (m.status === "resting") return `Resting · back in ${untilText(m.restingUntil, now)}`;
  const parts = [m.left != null ? `${m.left}% left` : m.limit ? `${m.today?.calls || 0}/${m.limit}` : `${m.today?.calls || 0} today`];
  if (m.resetIn) parts.push(`resets ${m.resetIn}`);
  else if (m.resetsAt) parts.push(`resets ${untilText(m.resetsAt, now)}`);
  return parts.join(" · ");
}

const unavailable = (m, now) => m.status === "resting" || usedUp(m, now);

// The first models of the route show at once; the rest wait under "More models".
const FIRST_MODELS = 3;

/** The model menu: Auto, the first models, "More models" for the rest; a tick on the chosen one. */
function ModelMenu({ name, models, value, clock, onPick, onClose }) {
  const listRef = useRef(null);
  const first = models.slice(0, FIRST_MODELS);
  const more = models.slice(FIRST_MODELS);
  const [showMore, setShowMore] = useState(() => more.some((m) => m.id === value));

  useEffect(() => {
    const list = listRef.current;
    (list?.querySelector('[aria-checked="true"]') || list?.querySelector("button:not(:disabled)"))?.focus();
  }, []);

  const onKeyDown = (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = [...listRef.current.querySelectorAll("button:not(:disabled)")];
    const at = items.indexOf(document.activeElement);
    items[(at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  };

  const item = (id, title, purpose, usage, { off = false } = {}) => (
    <button
      key={id}
      type="button"
      role="menuitemradio"
      aria-checked={value === id}
      disabled={off}
      className={`vera-model-item${value === id ? " is-on" : ""}${off ? " is-off" : ""}`}
      onClick={() => onPick(id)}
    >
      <span className="vera-model-item__text">
        <span className="vera-model-item__name">{title}</span>
        <span className="vera-model-item__purpose">{purpose}</span>
        {usage ? <span className="vera-model-item__usage">{usage}</span> : null}
      </span>
      <span className="vera-model-item__tick" aria-hidden>
        {value === id ? <CheckOutlined /> : null}
      </span>
    </button>
  );
  const modelItem = (m) => item(m.id, modelName(m.model), purposeOf(m), usageOf(m, clock), { off: unavailable(m, clock) });

  return (
    <div className="vera-model-menu" role="menu" aria-label="Model" ref={listRef} onKeyDown={onKeyDown}>
      {item(AUTO, "Auto", `${name} picks for each question`, "")}
      {first.map(modelItem)}
      {more.length > 0 && (
        <>
          <div className="vera-model-menu__rule" role="separator" />
          <button type="button" className="vera-model-more" aria-expanded={showMore} onClick={() => setShowMore((s) => !s)}>
            <span>More models</span>
            <RightOutlined className={`vera-model-more__chev${showMore ? " is-open" : ""}`} />
          </button>
          {showMore && more.map(modelItem)}
        </>
      )}
    </div>
  );
}

/**
 * @param {{variant?: "staff" | "public"}} props
 */
export default function VeraChat({ variant = "staff" }) {
  const isPublic = variant === "public";
  const fetchStatus = isPublic ? getVeraPublicStatus : getVeraStatus;
  const sendMessage = isPublic ? askVeraPublic : askVera;

  const location = useLocation();
  // The public pages render outside the app's ThemeProvider.
  const mode = useTheme()?.theme === "dark" ? "dark" : "light";
  const screens = Grid.useBreakpoint();
  const isMobile = !screens.sm;
  const pageKey = useMemo(() => pageKeyFromPath(location.pathname), [location.pathname]);

  const [status, setStatus] = useState(null);
  const [open, setOpen] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [messages, setMessages] = useState([]); // { id, role, content, source?, notice?, retry?, model?, typing? }
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [thinkStage, setThinkStage] = useState(0);
  const [typing, setTyping] = useState(false);

  const scrollRef = useRef(null);
  const inputRef = useRef(null);
  const launcherRef = useRef(null);
  const msgSeq = useRef(0);

  // The status decides whether the launcher shows at all: fetched once per
  // mount (and per public page, whose greeting differs), not on every open.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await (isPublic ? fetchStatus(pageKey) : fetchStatus());
        if (!cancelled) setStatus(res);
      } catch {
        // No assistant, quietly — never an error banner for an optional feature.
        if (!cancelled) setStatus({ available: false, showLauncher: false });
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [variant, isPublic, isPublic ? pageKey : null]);

  const name = status?.name || "VERA";

  // The models on offer, and the one chosen (staff only, while the chat is open).
  const [chatModels, setChatModels] = useState({ choice: false, models: [] });
  const [modelChoice, setModelChoice] = useState(() => {
    try {
      return localStorage.getItem(MODEL_KEY) || AUTO;
    } catch {
      return AUTO;
    }
  });
  const [clock, setClock] = useState(Date.now());
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const chooseModel = (id) => {
    setModelChoice(id);
    setModelMenuOpen(false);
    inputRef.current?.focus();
    try {
      localStorage.setItem(MODEL_KEY, id);
    } catch {
      /* private window: chosen for this visit only */
    }
  };
  const loadModels = useCallback(async () => {
    if (isPublic || !status?.modelAvailable) return;
    try {
      const res = await getVeraChatModels();
      setChatModels({ choice: Boolean(res?.choice), models: res?.models || [] });
      setClock(Date.now());
    } catch {
      setChatModels({ choice: false, models: [] });
    }
  }, [isPublic, status?.modelAvailable]);
  useEffect(() => {
    if (!open || isPublic) return undefined;
    loadModels();
    const t = setInterval(loadModels, 30000);
    const tick = setInterval(() => setClock(Date.now()), 15000);
    return () => {
      clearInterval(t);
      clearInterval(tick);
    };
  }, [open, isPublic, loadModels]);
  // A model no longer on offer, or used up for the day, falls back to VERA's choice.
  const picked = chatModels.models.find((m) => m.id === modelChoice) || null;
  const chosen = picked && !usedUp(picked, clock) ? picked : null;
  const modelId = chatModels.choice && chosen ? chosen.id : AUTO;

  // Rotating "thinking" copy, so a slow model call does not look frozen.
  const thinkingMessages = useMemo(
    () => [`${name} is thinking…`, `${name} is checking the help library…`, `${name} is preparing the steps…`],
    [name]
  );
  useEffect(() => {
    if (!sending) {
      setThinkStage(0);
      return undefined;
    }
    const id = setInterval(() => setThinkStage((s) => (s + 1) % thinkingMessages.length), 2200);
    return () => clearInterval(id);
  }, [sending, thinkingMessages.length]);

  // One state for every flame on screen: the stage of a pending answer,
  // listening while a question is being typed, burning at rest.
  const answering = messages.some((m) => m.typing);
  const flameState = sending
    ? ["thinking", "searching", "working"][thinkStage % 3]
    : answering
      ? "working"
      : typing && draft.trim()
        ? "listening"
        : "burning";

  const scrollToEnd = useCallback(() => {
    requestAnimationFrame(() => {
      const el = scrollRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }, []);
  useEffect(() => {
    if (open && !minimized) scrollToEnd();
  }, [open, minimized, messages, sending, scrollToEnd]);

  const closeWindow = useCallback(() => {
    setOpen(false);
    setMinimized(false);
    // Focus back to the launcher, so keyboard users are not stranded.
    requestAnimationFrame(() => launcherRef.current?.focus?.());
  }, []);

  const send = async (text) => {
    const message = String(text ?? draft).trim();
    if (!message || sending) return;
    setDraft("");
    const userMsg = { id: ++msgSeq.current, role: "user", content: message };
    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    setSending(true);
    try {
      const res = await sendMessage({
        message,
        history: nextMessages.slice(-HISTORY_TURNS * 2).map((m) => ({ role: m.role, content: m.content })),
        page: status?.sendPageContext === false ? "" : pageKey,
        ...(!isPublic && modelId !== AUTO ? { model: modelId } : {}),
      });
      setMessages((prev) => [
        ...prev,
        res?.success === false
          ? { id: ++msgSeq.current, role: "assistant", content: res.message || `${name} could not answer that right now.`, source: "error", retry: true }
          : {
              id: ++msgSeq.current,
              role: "assistant",
              content: res.answer,
              source: res.source,
              notice: res.notice,
              model: res.model || null,
              modelNote: res.modelNote || null,
              typing: true,
            },
      ]);
      // Today's counts and what is left moved with this answer.
      if (chatModels.choice) loadModels();
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: ++msgSeq.current,
          role: "assistant",
          content: err?.response?.data?.message || `${name} is unreachable right now. Please try again.`,
          source: "error",
          retry: true,
        },
      ]);
    } finally {
      setSending(false);
      requestAnimationFrame(() => inputRef.current?.focus?.());
    }
  };

  /** Ask the last question again, dropping the failed answer. */
  const retryLast = () => {
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    if (!lastUser) return;
    setMessages((prev) => prev.filter((m) => m.source !== "error"));
    send(lastUser.content);
  };

  if (!status?.available || status?.showLauncher === false) return null;

  const starters = status.starters || [];
  const showGreeting = messages.length === 0;
  const modelOn = Boolean(status.modelAvailable);

  return (
    // data-theme scopes the palette in vera.css, and is the [data-theme] the
    // canvases fall back to.
    <div className="vera-root" data-theme={mode}>
      {!open && (
        // VERA's own flame on the launcher, with a beam running its edge.
        <BorderBeam className="vera-launcher-dock" size="sm" colorVariant="ocean" theme={mode} duration={2.6}>
          <button
            type="button"
            ref={launcherRef}
            className="vera-launcher"
            aria-label={`Open ${name}, the ${status.fullName || "assistant"}`}
            onClick={() => {
              setOpen(true);
              setMinimized(false);
            }}
          >
            <VeraFlame size={isMobile ? 40 : 36} state="burning" theme={mode} glow={false} label="" />
            <span className="vera-launcher__text">
              <span className="vera-launcher__label">Ask {name}</span>
              <span className="vera-launcher__sub">
                {isPublic ? "Requests & sign-in help" : modelOn ? "Your HR assistant" : "Help library"}
              </span>
            </span>
          </button>
        </BorderBeam>
      )}

      {open && (
        <section
          className={["vera-window", minimized ? "vera-window--min" : "", isMobile ? "vera-window--mobile" : ""].filter(Boolean).join(" ")}
          role="dialog"
          aria-label={`${name} assistant chat`}
          onKeyDown={(e) => {
            if (e.key === "Escape") closeWindow();
          }}
        >
          <header className="vera-header">
            <div className="vera-header__id">
              <span className="vera-header__mark">
                <VeraFlame size={34} state={flameState} theme={mode} label="" />
              </span>
              <div className="vera-header__text">
                <div className="vera-header__name">{name}</div>
                <div className="vera-header__sub">
                  <span className={`vera-status-dot vera-status-dot--${sending ? "busy" : modelOn ? "online" : "lite"}`} />
                  {sending ? "Answering…" : modelOn ? "Online" : "Online · Help library"}
                </div>
              </div>
            </div>
            <div className="vera-header__actions">
              <button
                type="button"
                className="vera-icon-btn"
                aria-label={minimized ? "Expand chat" : "Minimize chat"}
                title={minimized ? "Expand" : "Minimize"}
                onClick={() => setMinimized((m) => !m)}
              >
                <MinusOutlined />
              </button>
              <button type="button" className="vera-icon-btn" aria-label="Close chat" title="Close" onClick={closeWindow}>
                <CloseOutlined />
              </button>
            </div>
          </header>

          {!minimized && (
            <>
              <div className="vera-fullname">{status.fullName}</div>

              <div className="vera-messages" ref={scrollRef} aria-live="polite">
                {showGreeting && (
                  <div className="vera-msg vera-msg--assistant">
                    <div className="vera-bubble">
                      <AnswerText>{status.welcomeMessage}</AnswerText>
                    </div>
                  </div>
                )}

                {messages.map((m) => (
                  <div key={m.id} className={`vera-msg vera-msg--${m.role === "user" ? "user" : "assistant"}`}>
                    <div className={`vera-bubble${m.source === "error" ? " vera-bubble--error" : ""}`}>
                      {m.role === "user" ? (
                        <span>{m.content}</span>
                      ) : (
                        <>
                          {m.source === "error" ? <WarningOutlined style={{ marginRight: 6 }} /> : null}
                          {m.typing ? (
                            <TypedAnswer
                              text={m.content}
                              onTick={scrollToEnd}
                              onDone={() => setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, typing: false } : x)))}
                            />
                          ) : (
                            <AnswerText>{m.content}</AnswerText>
                          )}
                          {m.source === "calculation" && !m.typing ? (
                            <div className="vera-notice">
                              <CalculatorOutlined /> Worked out with this office&apos;s payroll settings.
                            </div>
                          ) : null}
                          {m.notice ? <div className="vera-notice">{m.notice}</div> : null}
                          {m.modelNote ? <div className="vera-notice">{m.modelNote}</div> : null}
                          {m.model && !m.typing ? <div className="vera-answered-by">by {modelName(m.model)}</div> : null}
                          {m.retry && !sending ? (
                            <button type="button" className="vera-retry-btn" onClick={retryLast}>
                              <ReloadOutlined /> Retry
                            </button>
                          ) : null}
                        </>
                      )}
                    </div>
                  </div>
                ))}

                {sending && (
                  <div className="vera-msg vera-msg--assistant">
                    <div className="vera-bubble vera-thinking" aria-live="assertive">
                      <VeraFlame size={26} state={flameState} theme={mode} label="" className="vera-thinking__mark" />
                      <span className="vera-thinking__text">{thinkingMessages[thinkStage]}</span>
                    </div>
                  </div>
                )}

                {showGreeting && starters.length > 0 && (
                  <div className="vera-starters">
                    <div className="vera-starters__label">Try asking:</div>
                    {starters.map((q) => (
                      <button key={q} type="button" className="vera-starter-chip" onClick={() => send(q)} disabled={sending}>
                        {q}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {(!isPublic || messages.length > 0) && (
                <div className="vera-quick-actions">
                  {!isPublic && (
                    <button
                      type="button"
                      className="vera-quick-btn"
                      onClick={() => setDraft("Help me check a payroll figure: monthly rate 24,304, 17 working days, 51 late minutes")}
                      disabled={sending}
                    >
                      <CalculatorOutlined /> Check a figure
                    </button>
                  )}
                  {messages.length > 0 && (
                    <button type="button" className="vera-quick-btn vera-quick-btn--clear" onClick={() => setMessages([])} disabled={sending}>
                      <DeleteOutlined /> Clear
                    </button>
                  )}
                </div>
              )}

              <form
                className="vera-input-row"
                onSubmit={(e) => {
                  e.preventDefault();
                  send();
                }}
              >
                <textarea
                  ref={inputRef}
                  className="vera-input"
                  value={draft}
                  maxLength={status.maxInputChars || 1000}
                  rows={1}
                  placeholder={isPublic ? `Ask ${name} about requests or signing in…` : `Ask ${name} how to do something…`}
                  aria-label={`Message to ${name}`}
                  onChange={(e) => setDraft(e.target.value)}
                  onFocus={() => setTyping(true)}
                  onBlur={() => setTyping(false)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      send();
                    }
                  }}
                />
                {/* The model that answers: VERA's choice, or one the developer chose. */}
                {chatModels.choice && chatModels.models.length > 0 && (
                  <Popover
                    open={modelMenuOpen}
                    onOpenChange={setModelMenuOpen}
                    trigger="click"
                    placement="topRight"
                    arrow={false}
                    rootClassName="vera-model-pop"
                    getPopupContainer={(node) => node.closest(".vera-window") || document.body}
                    destroyOnHidden
                    content={
                      <ModelMenu
                        name={name}
                        models={chatModels.models}
                        value={modelId}
                        clock={clock}
                        onPick={chooseModel}
                        onClose={() => setModelMenuOpen(false)}
                      />
                    }
                  >
                    <button
                      type="button"
                      className="vera-model-switch"
                      aria-haspopup="menu"
                      aria-expanded={modelMenuOpen}
                      aria-label={`Model: ${chosen ? modelName(chosen.model) : "Auto"}`}
                      title={
                        chosen
                          ? usageOf(chosen, clock)
                          : picked
                            ? `${modelName(picked.model)} is used up · ${name} picks until it resets`
                            : `${name} picks for each question`
                      }
                    >
                      {chosen?.status === "resting" || (picked && !chosen) ? <i className="vera-model-switch__dot" aria-hidden /> : null}
                      <span className="vera-model-switch__name">{chosen ? modelName(chosen.model) : "Auto"}</span>
                      <DownOutlined className="vera-model-switch__chev" />
                    </button>
                  </Popover>
                )}
                <button type="submit" className="vera-send-btn" aria-label="Send message" disabled={!draft.trim() || sending}>
                  <SendOutlined />
                </button>
              </form>

              <div className="vera-disclaimer">
                <MessageOutlined />
                <span>
                  {isPublic
                    ? `${name} explains how to submit a request. It has no access to your records — contact the HR office for anything specific to you.`
                    : `${name} can make mistakes, and it cannot see records. Always verify amounts on the page itself.`}
                </span>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}

VeraChat.propTypes = {
  /** "staff" (signed-in, role-scoped) or "public" (sign-in page and request portal). */
  variant: PropTypes.oneOf(["staff", "public"]),
};
