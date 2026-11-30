import { Link } from "react-router-dom";
import { CheckCircleOutlined } from "@ant-design/icons";
import bgImage from "../../assets/bgemb.webp";
import emblogo from "../../assets/emblogo.svg";
import bagongPilipinas from "../../assets/bagongpilipinas.webp";
import "./authShell.css";
import { AuthHolidayDecor } from "../Holiday/HolidayDecor";
import { useHolidayOn } from "../Holiday/useHolidayOn";

/**
 * Shared frame for every sign-in / account-recovery page: Sign In & Register,
 * Forgot Password, Reset Password, Confirm Password Change and Email
 * Verification. It uses the same design language as the public request portal
 * (navy → brand blue → EMB green, photo ground, info column + white card), so
 * all public pages read as one product.
 *
 * Props
 *   eyebrow   small pill above the headline ("Account recovery")
 *   title     headline in the info column
 *   subtitle  one or two sentences under the headline
 *   points    short bullet list in the info column (hidden on phones)
 *   above     content rendered above the card, e.g. announcements
 *   children  the card body
 *   footer    small row under the card (links)
 */
const AuthShell = ({ eyebrow, title, subtitle, points = [], above, children, footer }) => {
  // Christmas decorations, Dec 1 – Jan 6, unless switched off in Settings.
  const holidayOn = useHolidayOn();
  return (
  <div className={`as-root theme-exempt${holidayOn ? " holiday-on" : ""}`}>
    <div className="as-bg" style={{ backgroundImage: `url(${bgImage})` }} aria-hidden="true" />
    <div className="as-glow" aria-hidden="true" />
    {holidayOn && <AuthHolidayDecor />}

    <div className="as-shell">
      <aside className="as-aside">
        <Link to="/" className="as-brand" aria-label="EMB Region III home">
          <span className="as-brand__logos">
            <img src={emblogo} alt="" className="as-brand__logo" />
            <img src={bagongPilipinas} alt="Bagong Pilipinas" className="as-brand__logo as-brand__logo--bp" />
          </span>
          <div>
            <div className="as-brand__name">DTR Management System</div>
            <div className="as-brand__sub">DENR · Environmental Management Bureau, Region III</div>
          </div>
        </Link>

        {/* Keyed on the title so switching Sign in / Register cross-fades the copy. */}
        <div className="as-intro" key={title || "intro"}>
          {eyebrow && <span className="as-eyebrow">{eyebrow}</span>}
          {title && <h1 className="as-title">{title}</h1>}
          {subtitle && <p className="as-sub">{subtitle}</p>}
        </div>

        {points.length > 0 && (
          <ul className="as-points">
            {points.map((p, i) => (
              <li key={p} style={{ "--as-delay": `${0.32 + i * 0.08}s` }}>
                <CheckCircleOutlined className="as-points__icon" />
                <span>{p}</span>
              </li>
            ))}
          </ul>
        )}
      </aside>

      <main className="as-main">
        {above}
        <div className={`as-card${above ? " as-card--joined" : ""}`}>{children}</div>
        {footer && <div className="as-footer">{footer}</div>}
      </main>
    </div>
  </div>
  );
};

export default AuthShell;
