/*!
 * DTRMS ↔ VERA plugin · VERA's bot avatar · plugin v1.1.1
 * Copied into embr3-hr-pms by integrations/vera-plugin/install.mjs (VERA repo). Edit it there.
 * A port of VERA's front-end/src/components/brand/VeraBot.jsx: the same shapes and moods, using
 * DTRMS's framer-motion, and `theme` ("light" | "dark") from the host instead of VERA's palette.
 */
import { useEffect, useId, useRef, useState } from "react";
import PropTypes from "prop-types";
import { motion as Motion, useReducedMotion } from "framer-motion";
import { VERA_FLAME_PATH } from "./veraFlamePath";
import "./verabot.css";

/*
 * VERA's bot avatar: the VERA flame as a glossy plastic toy with an expressive face.
 * Style after the libraries.dev bots (simple solid eyes with glints, small mouth, soft 3D body),
 * drawn in SVG so the face can show emotions.
 *
 *   <VeraBot mood="happy" />            neutral · happy · excited · love · wink · shy · listening
 *                                       thinking · surprised · sad · angry · sleepy · closed
 *   <VeraBot talking />                 mouth moves as if speaking
 *   <VeraBot busy />                    hops while working
 *
 * She also reacts to the person using the page (interactive, default on):
 *   eyes follow the pointer · hover → smiles · click → delighted hop · 30 s without activity → dozes off,
 *   and wakes up startled when the pointer moves again.
 * `state` (old API) still works: working/thinking/searching → thinking + busy, sleeping → sleepy.
 */
// Moods: "neutral", "happy", "excited", "love", "wink", "shy", "listening", "thinking", "surprised", "sad", "angry", "sleepy", "closed"

const EL = { x: 39, y: 59 }, ER = { x: 61, y: 59 }; // eye centres
const MOUTH = { x: 50, y: 72 };
// Eyes: half-width, top/bottom bulge, outer-corner drop. Mouth: half-width, upper/lower lip bulge, x shift.
const FACES = {
  neutral: { eye: [4.6, 6.4, 6.4, 0], mouth: [5, 2, 3.6, 0], brow: 0 },
  happy: { eye: [5, 5.6, -3.2, 0], mouth: [6.6, 1.2, 9, 0], brow: 0, cheeks: 0.5 },
  excited: { eye: [5.2, 6, -3.4, 0], mouth: [7.6, -0.4, 11.5, 0], brow: 0, cheeks: 0.65, sparkle: 1 },
  love: { eye: [4.6, 6.4, 6.4, 0], mouth: [6, 1.2, 8, 0], brow: 0, cheeks: 0.7, hearts: 1 },
  wink: { eye: [4.6, 6.4, 6.4, 0], eyeR: [5, 5.6, -3.2, 0], mouth: [6, 1, 6.5, 1.2], brow: 0, cheeks: 0.35 },
  shy: { eye: [4.6, 4.8, -2.6, 0], mouth: [3.4, 1.4, 3, -0.5], brow: 0, cheeks: 0.85, look: [-2.6, 1.6] },
  listening: { eye: [5, 7, 7, 0], mouth: [3, -1.6, 2.6, 0], brow: 0.5, browShape: [-1.4, -0.4] },
  thinking: { eye: [4.4, 6, 5.6, 0], mouth: [3.6, 0.6, 2.2, 3.2], brow: 1, browShape: [-2, 0.6], browR: [0.8, 0.8], look: [2.4, -2.6], dots: 1 },
  surprised: { eye: [5.8, 8.2, 8.2, 0], mouth: [3.4, -4.6, 4.6, 0], brow: 1, browShape: [-3.2, -2.6] },
  sad: { eye: [4.4, 5, 6, 2.4], mouth: [4.8, -3.4, -1.8, 0], brow: 1, browShape: [-2.6, 1.6], tear: 1, look: [0, 1.4] },
  angry: { eye: [4.6, 4, 6.2, -2.2], mouth: [4.6, -1.4, 0.4, 0], brow: 1, browShape: [2.4, -1.6] },
  sleepy: { eye: [4.6, -1.8, 3, 0], mouth: [2.4, -1.4, 2.2, 0], brow: 0, zzz: 1 },
  // eyes politely shut (e.g. while someone types a password)
  closed: { eye: [4.8, -1.2, 2.2, 0.6], mouth: [3.6, 1.2, 2.8, 0], brow: 0.35, browShape: [-0.6, 0.4], cheeks: 0.35 },
};
const BUSY = new Set(["working", "thinking", "searching"]);
const K = 4 / 3; // cubic control factor for a half-ellipse

/** Closed eye shape from a corner-to-corner top and bottom curve (same structure in every mood, so it morphs). */
function eyePath(c, [w, top, bot, drop], side) {
  const L = [c.x - w, c.y + (side < 0 ? drop : 0)], R = [c.x + w, c.y + (side > 0 ? drop : 0)];
  const f = (n) => n.toFixed(2);
  return `M${f(L[0])} ${f(L[1])}C${f(L[0])} ${f(L[1] - top * K)} ${f(R[0])} ${f(R[1] - top * K)} ${f(R[0])} ${f(R[1])}C${f(R[0])} ${f(R[1] + bot * K)} ${f(L[0])} ${f(L[1] + bot * K)} ${f(L[0])} ${f(L[1])}Z`;
}
function mouthPath([w, up, low, dx], open = 0) {
  const x = MOUTH.x + dx, y = MOUTH.y, f = (n) => n.toFixed(2);
  const lo = low + open;
  return `M${f(x - w)} ${f(y)}C${f(x - w * 0.55)} ${f(y + up)} ${f(x + w * 0.55)} ${f(y + up)} ${f(x + w)} ${f(y)}C${f(x + w * 0.55)} ${f(y + lo)} ${f(x - w * 0.55)} ${f(y + lo)} ${f(x - w)} ${f(y)}Z`;
}
/** Brow over an eye: [inner end offset, outer end offset] (negative = up). */
function browPath(c, [inner, outer], side) {
  const by = c.y - 10.5, f = (n) => n.toFixed(2);
  const ix = c.x - side * 4.5, ox = c.x + side * 4.5; // side -1 = left eye: inner end is on the right
  return `M${f(ox)} ${f(by + outer)}Q${f(c.x)} ${f(by - 1.6 + (inner + outer) / 2)} ${f(ix)} ${f(by + inner)}`;
}
const HEART = (c) => `M${c.x} ${c.y + 4.6}C${c.x - 7} ${c.y - 0.6} ${c.x - 4.6} ${c.y - 6.6} ${c.x} ${c.y - 3}C${c.x + 4.6} ${c.y - 6.6} ${c.x + 7} ${c.y - 0.6} ${c.x} ${c.y + 4.6}Z`;
const open = (e) => e[1] + e[2] > 9; // eye shows glints when it's open enough

export default function VeraBot({ size = 64, mood: moodProp, state, talking = false, busy: busyProp, interactive = true, theme = "light", label = "VERA", className, style }) {
  const uid = useId().replace(/:/g, "");
  const reduce = useReducedMotion();
  const dark = theme === "dark";
  const ref = useRef(null);

  const base = moodProp || (BUSY.has(state) ? "thinking" : state === "sleeping" ? "sleepy" : "neutral");
  const busy = busyProp ?? BUSY.has(state);
  const [reaction, setReaction] = useState(null); // short-lived: excited (click) · surprised (woken)
  const [hover, setHover] = useState(false);
  const [dozing, setDozing] = useState(false);
  const dozingRef = useRef(false);
  const [look, setLook] = useState([0, 0]);
  const [blink, setBlink] = useState(false);
  const [mouthOpen, setMouthOpen] = useState(0);

  let mood = reaction || (dozing ? "sleepy" : base);
  if (!reaction && !dozing && hover && (base === "neutral" || base === "listening")) mood = "happy";
  const F = FACES[mood] || FACES.neutral;

  // Pointer: eyes and a slight head turn follow it; inactivity → doze.
  useEffect(() => {
    if (!interactive) return undefined;
    let raf = 0, idle = 0, px = 0, py = 0;
    const arm = () => { clearTimeout(idle); idle = setTimeout(() => { dozingRef.current = true; setDozing(true); }, 30000); };
    const apply = () => {
      raf = 0;
      const el = ref.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const dx = px - (r.left + r.width / 2), dy = py - (r.top + r.height * 0.55);
      const d = Math.hypot(dx, dy) || 1, reach = Math.min(1, d / (r.width * 2.5));
      setLook([(dx / d) * 2.6 * reach, (dy / d) * 2.2 * reach]);
    };
    const move = (e) => {
      px = e.clientX; py = e.clientY;
      if (!raf) raf = requestAnimationFrame(apply);
      if (dozingRef.current) {
        dozingRef.current = false;
        setDozing(false);
        setReaction("surprised");
        setTimeout(() => setReaction(null), 900);
      }
      arm();
    };
    window.addEventListener("pointermove", move, { passive: true });
    arm();
    return () => { window.removeEventListener("pointermove", move); cancelAnimationFrame(raf); clearTimeout(idle); };
  }, [interactive]);

  // Blink every few seconds (not while the eyes are closed already).
  useEffect(() => {
    if (reduce) return undefined;
    let t;
    const loop = () => {
      t = setTimeout(() => { setBlink(true); setTimeout(() => setBlink(false), 130); loop(); }, 2400 + Math.random() * 3200);
    };
    loop();
    return () => clearTimeout(t);
  }, [reduce]);

  // Talking: the mouth opens and closes irregularly.
  useEffect(() => {
    if (!talking || reduce) return undefined;
    const t = setInterval(() => setMouthOpen(Math.random() < 0.25 ? 0 : 2 + Math.random() * 5), 130);
    return () => clearInterval(t);
  }, [talking, reduce]);

  const poke = () => {
    if (!interactive) return;
    dozingRef.current = false;
    setDozing(false);
    setReaction("excited");
    setTimeout(() => setReaction(null), 1500);
  };

  const eyeL = F.eye, eyeR = F.eyeR || F.eye;
  const lk = F.look ? [F.look[0] + look[0] * 0.3, F.look[1] + look[1] * 0.3] : look;
  const spring = reduce ? { duration: 0 } : { type: "spring", stiffness: 260, damping: 20 };
  const ink = "#08262E";
  const tilt = mood === "thinking" ? 6 : mood === "sleepy" ? 8 : mood === "sad" ? -4 : mood === "shy" ? -6 : lk[0] * 1.2;
  const bodyAnim = reduce ? {} : mood === "excited" || busy ? { y: [0, -9, 0], scaleY: [1, 1.04, 0.96, 1], scaleX: [1, 0.97, 1.04, 1] }
    : mood === "angry" ? { x: [0, -0.8, 0.8, -0.6, 0.6, 0], y: 0 }
    : mood === "surprised" ? { y: [0, -5, 0], scale: [1, 1.05, 1] }
    : mood === "sleepy" ? { y: [0, 1.2, 0], scaleY: [1, 0.97, 1] }
    : mood === "sad" ? { y: [1.5, 2.2, 1.5] }
    : { y: [0, -2.2, 0] };
  const bodyLoop = reduce ? { duration: 0 } : mood === "excited" || busy ? { duration: 0.62, repeat: Infinity, ease: "easeInOut" }
    : mood === "angry" ? { duration: 0.35, repeat: Infinity, repeatDelay: 0.9 }
    : mood === "surprised" ? { duration: 0.5 }
    : { duration: mood === "sleepy" ? 3.6 : 3, repeat: Infinity, ease: "easeInOut" };

  return (
    <span
      ref={ref}
      className={"verabot" + (className ? ` ${className}` : "")}
      style={{ width: size, height: size, ...style }}
      role="img"
      aria-label={`${label}, ${talking ? "talking" : mood}`}
      onPointerEnter={() => interactive && setHover(true)}
      onPointerLeave={() => setHover(false)}
      onClick={poke}
      data-cursor={interactive ? "pointer" : undefined}
    >
      <svg viewBox="0 0 100 100" width={size} height={size} overflow="visible" aria-hidden="true">
        <defs>
          <linearGradient id={`${uid}-body`} x1="0.15" y1="0" x2="0.85" y2="1">
            <stop offset="0" stopColor="#3FE9FF" />
            <stop offset="0.5" stopColor="#17CDBE" />
            <stop offset="1" stopColor="#62DC5E" />
          </linearGradient>
          <radialGradient id={`${uid}-gloss`} cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#fff" stopOpacity="0.75" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </radialGradient>
          <radialGradient id={`${uid}-shade`} cx="0.72" cy="0.82" r="0.6">
            <stop offset="0" stopColor="#0B5D57" stopOpacity="0.4" />
            <stop offset="1" stopColor="#0B5D57" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={`${uid}-mouth`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#062028" />
            <stop offset="1" stopColor="#174B57" />
          </linearGradient>
          {/* Plastic: the outline blurred into a height field, lit by a point light (gloss) and a distant light (shade). */}
          <filter id={`${uid}-plastic`} x="-15%" y="-15%" width="130%" height="130%" colorInterpolationFilters="sRGB">
            <feGaussianBlur in="SourceAlpha" stdDeviation="4.2" result="h" />
            <feDiffuseLighting in="h" surfaceScale="4" diffuseConstant="1.08" lightingColor="#ffffff" result="d">
              <feDistantLight azimuth="235" elevation="58" />
            </feDiffuseLighting>
            <feComposite in="d" in2="SourceAlpha" operator="in" result="dIn" />
            <feBlend in="SourceGraphic" in2="dIn" mode="multiply" result="lit" />
            <feSpecularLighting in="h" surfaceScale="5" specularConstant="0.95" specularExponent="24" lightingColor="#ffffff" result="s">
              <fePointLight x="26" y="14" z="62" />
            </feSpecularLighting>
            <feComposite in="s" in2="SourceAlpha" operator="in" result="sIn" />
            <feComposite in="lit" in2="sIn" operator="arithmetic" k1="0" k2="1" k3="0.8" k4="0" />
          </filter>
          <clipPath id={`${uid}-clip`}>
            <path d={VERA_FLAME_PATH} transform="translate(50 92) scale(1.13 0.96) translate(-50 -92)" />
          </clipPath>
        </defs>

        {dark && <circle cx="50" cy="62" r="40" fill={`url(#${uid}-gloss)`} opacity="0.18" />}
        {/* contact shadow */}
        <Motion.ellipse initial={false} cx="50" cy="96" rx="23" ry="3.2" fill={dark ? "rgba(0,0,0,.45)" : "rgba(10,40,60,.18)"}
          animate={reduce ? {} : mood === "excited" || busy ? { rx: [23, 16, 23], opacity: [1, 0.5, 1] } : { rx: [23, 21, 23] }}
          transition={bodyLoop.repeat ? { ...bodyLoop } : { duration: 3, repeat: Infinity }} />

        <Motion.g className="verabot-body" animate={{ ...bodyAnim, rotate: tilt }} transition={{ ...bodyLoop, rotate: spring }} style={{ originX: "50%", originY: "92%" }}>
          <g filter={`url(#${uid}-plastic)`}>
            <path d={VERA_FLAME_PATH} transform="translate(50 92) scale(1.13 0.96) translate(-50 -92)" fill={`url(#${uid}-body)`} />
          </g>
          <g clipPath={`url(#${uid}-clip)`}>
            <rect x="0" y="0" width="100" height="100" fill={`url(#${uid}-shade)`} />
            <ellipse cx="33" cy="44" rx="7.5" ry="13" transform="rotate(-24 33 44)" fill={`url(#${uid}-gloss)`} opacity="0.8" />
            <ellipse cx="29.5" cy="58" rx="2.2" ry="3.4" transform="rotate(-20 29.5 58)" fill="#fff" opacity="0.45" />
          </g>

          {/* face */}
          <g transform={`translate(${lk[0].toFixed(2)} ${lk[1].toFixed(2)})`} className="verabot-face">
            <Motion.ellipse cx={EL.x - 5.5} cy={70} rx="4.4" ry="2.6" fill="#FF6F91" animate={{ opacity: F.cheeks || 0 }} transition={spring} />
            <Motion.ellipse cx={ER.x + 5.5} cy={70} rx="4.4" ry="2.6" fill="#FF6F91" animate={{ opacity: F.cheeks || 0 }} transition={spring} />

            <Motion.g animate={{ scaleY: blink && open(eyeL) && !F.hearts ? 0.12 : 1, opacity: F.hearts ? 0 : 1 }} transition={{ duration: 0.08 }} style={{ originX: "50%", originY: "50%" }}>
              <Motion.path initial={false} fill={ink} animate={{ d: eyePath(EL, eyeL, -1) }} transition={spring} />
              <Motion.path initial={false} fill={ink} animate={{ d: eyePath(ER, eyeR, 1) }} transition={spring} />
              <Motion.g animate={{ opacity: open(eyeL) ? 1 : 0 }} transition={{ duration: 0.15 }}>
                <circle cx={EL.x + 1.5} cy={EL.y - 2.6} r="1.7" fill="#fff" />
                <circle cx={EL.x - 1.6} cy={EL.y + 2.4} r="0.75" fill="#fff" opacity="0.8" />
              </Motion.g>
              <Motion.g animate={{ opacity: open(eyeR) ? 1 : 0 }} transition={{ duration: 0.15 }}>
                <circle cx={ER.x + 1.5} cy={ER.y - 2.6} r="1.7" fill="#fff" />
                <circle cx={ER.x - 1.6} cy={ER.y + 2.4} r="0.75" fill="#fff" opacity="0.8" />
              </Motion.g>
            </Motion.g>
            {/* love: heart eyes */}
            <Motion.g animate={{ opacity: F.hearts ? 1 : 0, scale: F.hearts ? [1, 1.12, 1] : 0.6 }} transition={F.hearts && !reduce ? { scale: { duration: 0.8, repeat: Infinity }, opacity: { duration: 0.2 } } : { duration: 0.2 }} style={{ originX: "50%", originY: "50%" }}>
              <path d={HEART(EL)} fill="#FF3D6E" />
              <path d={HEART(ER)} fill="#FF3D6E" />
            </Motion.g>

            <Motion.path initial={false} fill="none" stroke={ink} strokeWidth="1.8" strokeLinecap="round" animate={{ d: browPath(EL, F.browShape || [0, 0], -1), opacity: F.brow || 0 }} transition={spring} />
            <Motion.path initial={false} fill="none" stroke={ink} strokeWidth="1.8" strokeLinecap="round" animate={{ d: browPath(ER, F.browR || F.browShape || [0, 0], 1), opacity: F.brow || 0 }} transition={spring} />

            <Motion.path initial={false} fill={`url(#${uid}-mouth)`} stroke={ink} strokeWidth="0.6" strokeLinejoin="round" animate={{ d: mouthPath(F.mouth, talking && !reduce ? mouthOpen : 0) }} transition={talking ? { duration: 0.1 } : spring} />
          </g>
        </Motion.g>

        {/* extras */}
        {F.tear && <path className="verabot-tear" d={`M${EL.x - 3} ${EL.y + 6}c-1.6 2.4-2.4 3.6-2.4 4.6a2.4 2.4 0 0 0 4.8 0c0-1-.8-2.2-2.4-4.6Z`} fill="#7FD8FF" stroke="#3BA9E0" strokeWidth="0.5" />}
        {F.zzz && (
          <g className="verabot-zzz" fill={dark ? "#C7F9FF" : "#0E5E6B"} fontFamily="var(--font-sans, sans-serif)" fontWeight="800">
            <text x="74" y="30" fontSize="9">z</text>
            <text x="81" y="20" fontSize="12">z</text>
            <text x="89" y="8" fontSize="15">Z</text>
          </g>
        )}
        {F.sparkle && (
          <g className="verabot-sparkle" fill="#FFD84D">
            <path d="M14 26l1.6 4 4 1.6-4 1.6-1.6 4-1.6-4-4-1.6 4-1.6Z" />
            <path d="M86 30l1.2 3 3 1.2-3 1.2-1.2 3-1.2-3-3-1.2 3-1.2Z" />
            <path d="M80 8l1 2.4 2.4 1-2.4 1-1 2.4-1-2.4-2.4-1 2.4-1Z" />
          </g>
        )}
        {F.dots && (
          <g className="verabot-dots">
            <rect x="70" y="8" width="26" height="14" rx="7" fill={dark ? "rgba(255,255,255,.92)" : "#fff"} stroke="rgba(8,38,46,.18)" strokeWidth="0.8" />
            <circle cx="77" cy="15" r="1.8" fill={ink} /><circle cx="83" cy="15" r="1.8" fill={ink} /><circle cx="89" cy="15" r="1.8" fill={ink} />
          </g>
        )}
      </svg>
    </span>
  );
}

VeraBot.propTypes = {
  size: PropTypes.number,
  mood: PropTypes.oneOf(Object.keys(FACES)),
  state: PropTypes.string,
  talking: PropTypes.bool,
  busy: PropTypes.bool,
  interactive: PropTypes.bool,
  theme: PropTypes.oneOf(["light", "dark"]),
  label: PropTypes.string,
  className: PropTypes.string,
  style: PropTypes.object,
};
