import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { Grid } from "antd";
import {
  SendOutlined,
  CloseOutlined,
  MinusOutlined,
  ReloadOutlined,
  DeleteOutlined,
  WarningOutlined,
  CalculatorOutlined,
  MessageOutlined,
} from "@ant-design/icons";
import PropTypes from "prop-types";

import VeraFlameIcon from "./VeraFlameIcon";
import {
  getVeraStatus,
  askVera,
  getVeraPublicStatus,
  askVeraPublic,
  pageKeyFromPath,
} from "../../api/veraAPI";
import "./vera.css";

/** How many turns of context to send back. The server caps this again. */
const HISTORY_TURNS = 8;

/**
 * Render VERA's answer. The server strips control characters and the text is
 * inserted as TEXT, never HTML — so a model reply can never inject markup.
 * Only a light, safe subset of Markdown is interpreted: **bold**, `code`,
 * numbered/bulleted lists and paragraph breaks.
 */
function AnswerText({ children }) {
  const blocks = String(children || "").split(/\n{2,}/);

  const inline = (line, key) => {
    // Split on **bold** and `code` while keeping the delimiters.
    const parts = String(line).split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    return (
      <span key={key}>
        {parts.map((p, i) => {
          if (/^\*\*[^*]+\*\*$/.test(p)) return <strong key={i}>{p.slice(2, -2)}</strong>;
          if (/^`[^`]+`$/.test(p))
            return (
              <code key={i} className="vera-code">
                {p.slice(1, -1)}
              </code>
            );
          return <span key={i}>{p}</span>;
        })}
      </span>
    );
  };

  return (
    <div className="vera-answer">
      {blocks.map((block, bi) => {
        const lines = block.split("\n").filter((l) => l.trim());
        const isList = lines.length > 0 && lines.every((l) => /^\s*(\d+[.)]|[-•*])\s+/.test(l));
        if (isList) {
          const ordered = /^\s*\d+[.)]/.test(lines[0]);
          const ListTag = ordered ? "ol" : "ul";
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

AnswerText.propTypes = { children: PropTypes.node };

/**
 * VERA — the in-app assistant.
 *
 * A floating launcher and a floating chat window, matching the EMB Region III
 * ESWMP portal's VERA exactly: navy shell, gradient flame mark, gradient user
 * bubbles, and a full-width bottom sheet on a phone.
 *
 * VERA answers from a knowledge base of how this system works. It cannot read
 * any record, so it never quotes a figure — but it CAN work through a
 * computation from figures the user supplies, and that arithmetic is done on
 * the server by the real payroll engine rather than by the model.
 *
 * Two variants:
 *   • `staff`  (default) — signed-in users. Role-scoped knowledge: HR gets
 *     operational how-to, admins get configuration, developers get architecture.
 *   • `public` — the unauthenticated employee request portal. A separate, much
 *     narrower knowledge base; the server refuses every record lookup and every
 *     internal-system topic on that surface.
 *
 * @param {{variant?: "staff" | "public"}} props
 */
export default function VeraChat({ variant = "staff" }) {
  const isPublic = variant === "public";
  const fetchStatus = isPublic ? getVeraPublicStatus : getVeraStatus;
  const sendMessage = isPublic ? askVeraPublic : askVera;

  const location = useLocation();
  const screens = Grid.useBreakpoint();
  const isMobile = !screens.sm;
  const pageKey = useMemo(() => pageKeyFromPath(location.pathname), [location.pathname]);

  const [status, setStatus] = useState(null);
  const [open, setOpen] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [messages, setMessages] = useState([]); // { id, role, content, source?, notice?, retry? }
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [thinkStage, setThinkStage] = useState(0);
  const [error, setError] = useState(null);

  const scrollRef = useRef(null);
  const inputRef = useRef(null);
  const launcherRef = useRef(null);
  const abortRef = useRef(null);
  const msgSeq = useRef(0);

  // Status decides whether the launcher appears at all, so it is fetched once
  // per mount rather than on every open.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // The public surfaces send the page so the greeting and starter chips
        // match where the visitor is — sign-in questions on the sign-in page,
        // request questions on the portal.
        const res = await (isPublic ? fetchStatus(pageKey) : fetchStatus());
        if (!cancelled) setStatus(res);
      } catch {
        // A failure here simply means no assistant — never surface an error
        // banner over the app for an optional feature.
        if (!cancelled) setStatus({ available: false, showLauncher: false });
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [variant, isPublic, pageKey]);

  const name = status?.name || "VERA";

  // Rotating "thinking" copy, so a slow model call does not look frozen.
  const thinkingMessages = useMemo(
    () => [
      `${name} is thinking…`,
      `${name} is checking the help library…`,
      `${name} is preparing the steps…`,
    ],
    [name]
  );

  useEffect(() => {
    if (!sending) {
      setThinkStage(0);
      return undefined;
    }
    const id = setInterval(
      () => setThinkStage((s) => (s + 1) % thinkingMessages.length),
      2200
    );
    return () => clearInterval(id);
  }, [sending, thinkingMessages.length]);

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
    // Return focus to the launcher so keyboard users are not stranded.
    requestAnimationFrame(() => launcherRef.current?.focus?.());
  }, []);

  const cancelRequest = () => {
    abortRef.current?.abort?.();
    abortRef.current = null;
    setSending(false);
  };

  const send = async (text) => {
    const message = String(text ?? draft).trim();
    if (!message || sending) return;

    setError(null);
    setDraft("");
    const userMsg = { id: ++msgSeq.current, role: "user", content: message };
    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    setSending(true);

    try {
      const res = await sendMessage({
        message,
        history: nextMessages
          .slice(-HISTORY_TURNS * 2)
          .map((m) => ({ role: m.role, content: m.content })),
        page: status?.sendPageContext === false ? "" : pageKey,
      });

      if (res?.success === false) {
        setMessages((prev) => [
          ...prev,
          {
            id: ++msgSeq.current,
            role: "assistant",
            content: res.message || `${name} could not answer that right now.`,
            source: "error",
            retry: true,
          },
        ]);
        return;
      }

      setMessages((prev) => [
        ...prev,
        {
          id: ++msgSeq.current,
          role: "assistant",
          content: res.answer,
          source: res.source,
          notice: res.notice,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: ++msgSeq.current,
          role: "assistant",
          content:
            err?.response?.data?.message ||
            `${name} is unreachable right now. Please try again.`,
          source: "error",
          retry: true,
        },
      ]);
    } finally {
      setSending(false);
      requestAnimationFrame(() => inputRef.current?.focus?.());
    }
  };

  /** Re-send the last question, dropping the failed answer. */
  const retryLast = () => {
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    if (!lastUser) return;
    setMessages((prev) => prev.filter((m) => m.source !== "error"));
    send(lastUser.content);
  };

  const clearChat = () => {
    setMessages([]);
    setError(null);
  };

  if (!status?.available || status?.showLauncher === false) return null;

  const starters = status.starters || [];
  const showGreeting = messages.length === 0;
  const modelOn = !!status.modelAvailable;

  return (
    <div className="vera-root">
      {/* ── Floating launcher ── */}
      {!open && (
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
          <span className="vera-launcher__icon">
            <VeraFlameIcon size={24} />
          </span>
          <span className="vera-launcher__label">Ask {name}</span>
        </button>
      )}

      {/* ── Chat window ── */}
      {open && (
        <section
          className={[
            "vera-window",
            minimized ? "vera-window--min" : "",
            isMobile ? "vera-window--mobile" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          role="dialog"
          aria-label={`${name} assistant chat`}
          onKeyDown={(e) => {
            if (e.key === "Escape") closeWindow();
          }}
        >
          <header className="vera-header">
            <div className="vera-header__id">
              <span className="vera-header__icon">
                <VeraFlameIcon size={22} />
              </span>
              <div>
                <div className="vera-header__name">{name}</div>
                <div className="vera-header__sub">
                  <span
                    className={`vera-status-dot vera-status-dot--${modelOn ? "online" : "lite"}`}
                  />
                  {modelOn ? "Online" : "Online · Help library"}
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
              <button
                type="button"
                className="vera-icon-btn"
                aria-label="Close chat"
                title="Close"
                onClick={closeWindow}
              >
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
                  <div
                    key={m.id}
                    className={`vera-msg vera-msg--${m.role === "user" ? "user" : "assistant"}`}
                  >
                    <div
                      className={`vera-bubble${m.source === "error" ? " vera-bubble--error" : ""}`}
                    >
                      {m.role === "user" ? (
                        <span>{m.content}</span>
                      ) : (
                        <>
                          {m.source === "error" ? (
                            <WarningOutlined style={{ marginRight: 6 }} />
                          ) : null}
                          <AnswerText>{m.content}</AnswerText>
                          {m.notice ? (
                            <div style={{ marginTop: 6, fontSize: 10.5, opacity: 0.75 }}>
                              {m.notice}
                            </div>
                          ) : null}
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
                      <VeraFlameIcon size={16} />
                      <span className="vera-thinking__text">{thinkingMessages[thinkStage]}</span>
                      <span className="vera-typing" aria-hidden="true">
                        <span />
                        <span />
                        <span />
                      </span>
                      <button
                        type="button"
                        className="vera-cancel-btn"
                        onClick={cancelRequest}
                        aria-label="Cancel request"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {showGreeting && starters.length > 0 && (
                  <div className="vera-starters">
                    <div className="vera-starters__label">Try asking:</div>
                    {starters.map((q) => (
                      <button
                        key={q}
                        type="button"
                        className="vera-starter-chip"
                        onClick={() => send(q)}
                        disabled={sending}
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* ── Quick actions ── */}
              <div className="vera-quick-actions">
                {!isPublic && (
                  <button
                    type="button"
                    className="vera-quick-btn"
                    onClick={() =>
                      setDraft(
                        "Help me check a payroll figure: monthly rate 24,304, 17 working days, 51 late minutes"
                      )
                    }
                    disabled={sending}
                  >
                    <CalculatorOutlined /> Check a figure
                  </button>
                )}
                {messages.length > 0 && (
                  <button
                    type="button"
                    className="vera-quick-btn vera-quick-btn--clear"
                    onClick={clearChat}
                    disabled={sending}
                  >
                    <DeleteOutlined /> Clear
                  </button>
                )}
              </div>

              {error && <div className="vera-inline-error">{error}</div>}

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
                  placeholder={
                    isPublic
                      ? `Ask ${name} about your request…`
                      : `Ask ${name} how to do something…`
                  }
                  aria-label={`Message to ${name}`}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      send();
                    }
                  }}
                />
                <button
                  type="submit"
                  className="vera-send-btn"
                  aria-label="Send message"
                  disabled={!draft.trim() || sending}
                >
                  <SendOutlined />
                </button>
              </form>

              <div className="vera-disclaimer">
                <MessageOutlined />
                <span>
                  {isPublic
                    ? `${name} explains how to submit a request. It has no access to your records — contact the HR office for anything specific to you.`
                    : `${name} gives guidance and can work through a computation from figures you supply. It cannot see records, so always verify amounts on the page itself.`}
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
  /** "staff" (signed-in, role-scoped) or "public" (employee request portal). */
  variant: PropTypes.oneOf(["staff", "public"]),
};
