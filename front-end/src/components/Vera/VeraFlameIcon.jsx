import { useId } from "react";
import PropTypes from "prop-types";

/**
 * VERA's brand mark — a blue → teal → green gradient flame with a white inner
 * core and a subtle, professional "alive" animation. Ported from the EMB
 * Region III ESWMP portal so the mark is identical across both systems.
 *
 * Reused on every VERA surface (floating launcher, chat header, thinking
 * indicator, settings page) so the identity never drifts between them.
 *
 * Two tiers, both honouring `prefers-reduced-motion` (they freeze to a steady
 * glow):
 *   • default — a lightweight CSS glow-pulse and gentle flicker, cheap enough
 *     for the many small instances.
 *   • `hero`  — adds a breathing radial halo behind the flame, for the few
 *     large placements where the extra life is wanted.
 *
 * The source used Anime.js for its hero tier. That dependency is not installed
 * here, so the hero tier is CSS-driven instead — visually equivalent, and no
 * new package for one decorative effect.
 *
 * Usage:
 *   <VeraFlameIcon size={24} />
 *   <VeraFlameIcon size={56} hero />
 */
export default function VeraFlameIcon({
  size = 20,
  animated = true,
  hero = false,
  className = "",
  title,
}) {
  // A unique gradient id per instance — a shared id would make every flame on
  // the page inherit the first one's gradient.
  const gid = `veraFlame_${useId().replace(/:/g, "")}`;

  return (
    <span
      className={[
        "vera-flame",
        animated ? "vera-flame--animated" : "",
        hero ? "vera-flame--hero" : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      style={{ width: size, height: size }}
      role={title ? "img" : undefined}
      aria-label={title || undefined}
      aria-hidden={title ? undefined : true}
    >
      {hero ? <span className="vera-flame__halo" aria-hidden="true" /> : null}
      <svg width={size} height={size} viewBox="0 0 24 24" focusable="false">
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#1677ff" />
            <stop offset="55%" stopColor="#13c2c2" />
            <stop offset="100%" stopColor="#52c41a" />
          </linearGradient>
        </defs>
        {/* Outer flame — glows and flickers */}
        <path
          className="vera-flame__glow"
          fill={`url(#${gid})`}
          d="M12 2c.6 3.2-1.4 4.9-2.9 6.6C7.7 10.2 6.5 11.7 6.5 14a5.5 5.5 0 0 0 11 0c0-1.8-.7-3.1-1.7-4.4-.3.9-.9 1.6-1.8 2 .6-2.2-.2-4.4-1.5-6.1C11.7 4.4 12 3 12 2Z"
        />
        {/* Inner core — breathes */}
        <path
          className="vera-flame__core"
          fill="#ffffff"
          fillOpacity="0.9"
          d="M12.2 14.2c1.3 0 2.1.9 2.1 2 0 1.4-1.1 2.2-2.3 2.2-1.3 0-2.3-.8-2.3-2.1 0-.9.5-1.5 1-2 .1.7.6 1.1 1.2 1.1.7 0 1.1-.5 1.1-1.1 0-.05 0-.1 0-.1Z"
        />
      </svg>
    </span>
  );
}

VeraFlameIcon.propTypes = {
  size: PropTypes.number,
  /** Set false for a static mark (e.g. inside a print layout). */
  animated: PropTypes.bool,
  /** Adds the breathing halo, for large placements. */
  hero: PropTypes.bool,
  className: PropTypes.string,
  /** Supplying a title makes the mark an accessible image instead of decoration. */
  title: PropTypes.string,
};
