import { useState, useEffect } from "react";
import { Button, Drawer, Modal, Tag, Typography } from "antd";
import { Link } from "react-router-dom";
import {
  PhoneOutlined, MailOutlined, EnvironmentOutlined, GlobalOutlined,
  FacebookOutlined, ClockCircleOutlined, FileTextOutlined, TeamOutlined,
  BarChartOutlined, SafetyCertificateOutlined,
  CheckCircleOutlined, UpOutlined, IdcardOutlined,
  DashboardOutlined, SettingOutlined, BellOutlined, MenuOutlined,
  MessageOutlined, LockOutlined, CalculatorOutlined, AuditOutlined,
  ArrowRightOutlined, CheckCircleFilled, SafetyOutlined, FileSearchOutlined,
} from "@ant-design/icons";
import emblogo from "../../assets/emblogo.svg";
// Resized from the 2960px source PNG (2.6 MB) — it renders at ~34px, and the
// original would have been the heaviest asset on the page by a wide margin.
import bagongPilipinas from "../../assets/bagongpilipinas.webp";
import heroBg from "../../assets/bgemb.webp";
import { VeraFlame } from "../../components/Vera/VeraMark";
// The flame mark's own styles live with the component; the landing page is the
// only VERA surface that doesn't already pull them in via VeraChat.
import "../../components/Vera/vera.css";
import "./landing.css";

const { Title } = Typography;

const STATS = [
  { value: "200+", label: "Active Employees" },
  { value: "99.9%", label: "System Uptime" },
  { value: "10,400+", label: "DTR Records" },
  { value: "15+", label: "Configurable Modules" },
];

const FEATURES = [
  { icon: <ClockCircleOutlined />, title: "Attendance Tracking", desc: "Biometric time logs with daily summaries, late and absence detection, and leave and offset records.", color: "#1677ff" },
  { icon: <FileTextOutlined />, title: "DTR Generation", desc: "CS Form 48 generated automatically for one month or several, with HR's corrections from both cut-offs merged in.", color: "#003d6b" },
  { icon: <CalculatorOutlined />, title: "Payroll Management", desc: "Cut-off payroll computed from time records, with deductions, special days, overrides and remarks editable in one place.", color: "#fa8c16" },
  { icon: <AuditOutlined />, title: "Official Payslips", desc: "Payslips in the official format, numbered in one series and emailed straight from an employee's request.", color: "#52c41a" },
  { icon: <TeamOutlined />, title: "Employee Records", desc: "Centralized profiles, salary and deduction records, position histories and documents.", color: "#13c2c2" },
  { icon: <SafetyCertificateOutlined />, title: "Secure Access", desc: "Role-based permissions, verified email sign-up and password recovery by one-time code.", color: "#722ed1" },
];

const VERA_FEATURES = [
  { icon: <MessageOutlined />, title: "AI Assistance", desc: "Ask in plain language and get grounded, step-by-step guidance for any DTR or payroll workflow." },
  { icon: <SafetyOutlined />, title: "Request Screening", desc: "Checks that the email on a portal request belongs to the employee, and holds anything suspicious for HR to review." },
  { icon: <FileSearchOutlined />, title: "Payslip Readiness", desc: "Confirms the salary, deductions and time records are encoded before a payslip goes out, and tells HR exactly what is missing." },
  { icon: <BarChartOutlined />, title: "Attendance Insights", desc: "Surfaces tardiness patterns and missing punches so corrections happen before payroll runs." },
  { icon: <BellOutlined />, title: "Smart Notifications", desc: "Alerts HR to new requests, held requests and records that still need encoding." },
  { icon: <LockOutlined />, title: "Private by Design", desc: "Answers come from the system's own knowledge, never exposing credentials or employee records." },
];

const PORTAL_POINTS = [
  "DTR and payslip requests for one or more months at once",
  "Only your own name appears when you type your ID or name",
  "A one-time code sent to your email confirms it is really you",
  "VERA holds requests sent to an unrecognized email for HR review",
  "DTRs for every month you asked for arrive in one email",
  "Instant payslip download once HR has your record complete",
];

const NAV_SECTIONS = ["hero", "features", "request-portal", "vera", "about"];
const NAV_LABELS   = ["Home", "Features", "Request Portal", "VERA", "About"];

// The portal flow as it works today: choose, identify yourself (only your own
// record is ever shown), pick one or more months, confirm by emailed code.
const PORTAL_PHASES = [
  {
    step: "01", heading: "Choose a request",
    content: (
      <div className="pdemo-options">
        <div className="pdemo-opt pdemo-opt--active">
          <FileTextOutlined /> <span>DTR Request</span>
        </div>
        <div className="pdemo-opt">
          <IdcardOutlined /> <span>Payslip Request</span>
        </div>
      </div>
    ),
  },
  {
    step: "02", heading: "Your details",
    content: (
      <div className="pdemo-form">
        <div className="pdemo-field">
          <label>Employee ID or name</label>
          <div className="pdemo-input pdemo-type">03-0946</div>
          <div className="pdemo-identity"><CheckCircleFilled /> Dela Cruz, Juan</div>
        </div>
        <div className="pdemo-field">
          <label>Months</label>
          <div className="pdemo-chips">
            <span className="pdemo-chip">May 2026</span>
            <span className="pdemo-chip pdemo-chip--late">June 2026</span>
          </div>
        </div>
      </div>
    ),
  },
  {
    step: "03", heading: "Confirm your email",
    content: (
      <div className="pdemo-verify">
        <div className="pdemo-hint"><MailOutlined /> Code sent to j••••@gmail.com</div>
        <div className="pdemo-code">
          {["4", "8", "1", "9", "2", "7"].map((d, i) => (
            <span key={i} style={{ animationDelay: `${0.15 * i}s` }}>{d}</span>
          ))}
        </div>
        <div className="pdemo-submit-spinner"><span /><span /><span /></div>
      </div>
    ),
  },
  {
    step: "04", heading: "Request filed",
    content: (
      <div className="pdemo-approved">
        <CheckCircleOutlined className="pdemo-approved-icon" />
        <div className="pdemo-approved-msg">2 months requested. HR will email your DTRs, one PDF per month.</div>
        <div className="pdemo-approved-badge">Verified by email</div>
      </div>
    ),
  },
];

const RequestPortalDemo = () => {
  const [phase, setPhase] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setPhase(p => (p + 1) % PORTAL_PHASES.length), 2800);
    return () => clearInterval(id);
  }, []);
  const cur = PORTAL_PHASES[phase];
  return (
    <div className="pdemo-wrap">
      <div className="pdemo-card">
        <div className="pdemo-card-header">
          <img src={emblogo} alt="EMB" className="pdemo-logo" />
          <div>
            <div className="pdemo-card-title">Employee Request Portal</div>
            <div className="pdemo-card-sub">DENR – EMB Central Luzon</div>
          </div>
        </div>
        <div className="pdemo-progress">
          {PORTAL_PHASES.map((_, i) => (
            <div key={i} className={`pdemo-progress-dot ${i <= phase ? "active" : ""}`} />
          ))}
        </div>
        <div className="pdemo-step-label">Step {cur.step} — {cur.heading}</div>
        <div className="pdemo-phase" key={phase}>
          {cur.content}
        </div>
      </div>
    </div>
  );
};

const DashboardMockup = () => (
  <div className="dmock-wrap">
    <div className="dmock-frame">
      <div className="dmock-chrome">
        <div className="dmock-dots"><span/><span/><span/></div>
        <div className="dmock-url">https://embr3-onlinesystems.cloud/hrpms/dashboard</div>
      </div>
      <div className="dmock-body">
        <div className="dmock-sidebar">
          <div className="dmock-sidebar-brand"><span className="dmock-sidebar-dot" /></div>
          {[DashboardOutlined, TeamOutlined, FileTextOutlined, BarChartOutlined, SettingOutlined].map((Icon, i) => (
            <div key={i} className={`dmock-sidebar-item ${i === 0 ? "dmock-sidebar-item--active" : ""}`}><Icon /></div>
          ))}
        </div>
        <div className="dmock-content">
          <div className="dmock-topbar">
            <span className="dmock-topbar-title">Dashboard</span>
            <div className="dmock-topbar-right">
              <BellOutlined className="dmock-bell" />
              <div className="dmock-avatar" />
            </div>
          </div>
          <div className="dmock-stats">
            {[
              { v: "247", l: "Employees",  c: "#1677ff" },
              { v: "196", l: "Present",    c: "#52c41a" },
              { v: "12",  l: "Pending",    c: "#fa8c16" },
              { v: "4",   l: "Alerts",     c: "#f5222d" },
            ].map((s, i) => (
              <div key={i} className="dmock-stat" style={{ "--sc": s.c }}>
                <div className="dmock-stat-val">{s.v}</div>
                <div className="dmock-stat-lbl">{s.l}</div>
              </div>
            ))}
          </div>
          <div className="dmock-chart">
            <div className="dmock-chart-title">Attendance — This Week</div>
            <div className="dmock-bars">
              {[75,90,65,88,72,95,80].map((h,i) => (
                <div key={i} className="dmock-bar-col">
                  <div className="dmock-bar" style={{ height: `${h}%`, animationDelay: `${i * 0.1}s` }} />
                  <span className="dmock-bar-lbl">{["M","T","W","T","F","S","S"][i]}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="dmock-table">
            {[
              { n:"J. Dela Cruz", t:"DTR",     s:"Approved",    c:"#52c41a" },
              { n:"M. Santos",    t:"Payslip",  s:"Pending",     c:"#fa8c16" },
              { n:"A. Reyes",     t:"DTR",      s:"Under Review",c:"#1677ff" },
            ].map((r,i) => (
              <div key={i} className="dmock-row">
                <div className="dmock-row-av" />
                <span className="dmock-row-name">{r.n}</span>
                <span className="dmock-row-type">{r.t}</span>
                <span className="dmock-row-status" style={{ color: r.c }}>{r.s}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  </div>
);

const LandingPage = () => {
  const [contactOpen, setContactOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [activeSection, setActiveSection] = useState("hero");
  const [showScrollTop, setShowScrollTop] = useState(false);
  const [navScrolled, setNavScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      setShowScrollTop(y > 400);
      setNavScrolled(y > 60);
      for (const id of [...NAV_SECTIONS].reverse()) {
        const el = document.getElementById(id);
        if (el && y + 130 >= el.offsetTop) { setActiveSection(id); break; }
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const scrollTo = (id) => {
    const el = document.getElementById(id);
    if (el) {
      setActiveSection(id);
      setMobileNavOpen(false);
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  return (
    <div className="land-root">

      {/* ── NAV ── */}
      <nav className={`land-nav${navScrolled ? " land-nav--scrolled" : ""}`}>
        <div className="land-nav-inner">
          <div className="land-nav-brand">
            <img src={emblogo} alt="EMB" className="land-nav-logo" />
            <img
              src={bagongPilipinas}
              alt="Bagong Pilipinas"
              className="land-nav-logo land-nav-logo--bp"
            />
            <span className="land-nav-name">EMBR3 DTRMS</span>
          </div>
          <div className="land-nav-links">
            {NAV_SECTIONS.map((id, i) => (
              <button type="button" key={id} className={`land-nav-link${activeSection === id ? " active" : ""}`} onClick={() => scrollTo(id)}>
                {NAV_LABELS[i]}
              </button>
            ))}
          </div>
          <Button icon={<PhoneOutlined />} className="land-nav-cta" onClick={() => setContactOpen(true)}>
            Contact Us
          </Button>
          <Button
            type="text"
            icon={<MenuOutlined />}
            className="land-nav-menu"
            aria-label="Open navigation menu"
            onClick={() => setMobileNavOpen(true)}
          />
        </div>
      </nav>

      <Drawer
        placement="right"
        open={mobileNavOpen}
        onClose={() => setMobileNavOpen(false)}
        closable
        rootClassName="land-mobile-drawer"
        title={
          <div className="land-mobile-drawer-title">
            <img src={emblogo} alt="EMB" className="land-mobile-drawer-logo" />
            <span>EMBR3 DTRMS</span>
          </div>
        }
      >
        <div className="land-mobile-nav-links">
          {NAV_SECTIONS.map((id, i) => (
            <button
              type="button"
              key={`mobile-${id}`}
              className={`land-mobile-nav-link${activeSection === id ? " active" : ""}`}
              onClick={() => scrollTo(id)}
            >
              {NAV_LABELS[i]}
            </button>
          ))}
        </div>
        <Link to="/requests" className="land-mobile-portal-link" onClick={() => setMobileNavOpen(false)}>
          <Button icon={<FileTextOutlined />} block style={{ marginBottom: 10 }}>
            Request DTR or Payslip
          </Button>
        </Link>
        <Button
          type="primary"
          icon={<PhoneOutlined />}
          className="land-mobile-contact-btn"
          onClick={() => {
            setMobileNavOpen(false);
            setContactOpen(true);
          }}
          block
        >
          Contact Us
        </Button>
      </Drawer>

      {/* ── HERO ── */}
      <section
        id="hero"
        className="land-hero land-hero--photo"
        style={{ "--hero-bg": `url(${heroBg})` }}
      >
        <div className="land-hero-orbs">
          <div className="land-hero-orb land-hero-orb--1" />
          <div className="land-hero-orb land-hero-orb--2" />
          <div className="land-hero-orb land-hero-orb--3" />
          <div className="land-hero-orb land-hero-orb--4" />
        </div>
        <div className="land-hero-inner">
          <div className="land-hero-text">
            <div className="land-hero-badge">
              <span className="land-hero-badge-dot" />
              Human Resources &amp; Payroll Management System
            </div>
            <h1 className="land-hero-title">
              Daily Time Records and Payroll<br />
              <span className="land-hero-accent">Management System</span>
            </h1>
            <p className="land-hero-desc">
              A secure, modern platform for daily time records, attendance, payroll, and HR compliance — purpose-built for DENR–EMB Central Luzon.
            </p>
            <div className="land-hero-tags">
              <Tag color="blue">Government-Grade Security</Tag>
              <Tag color="green">CSC-Compliant</Tag>
              <Tag color="cyan">Cloud-Ready</Tag>
            </div>
            <div className="land-hero-actions">
              <Link to="/requests" className="land-hero-btn-link">
                <Button size="large" icon={<FileTextOutlined />} className="land-hero-btn-contact">
                  Request DTR or Payslip
                </Button>
              </Link>
              <Button size="large" ghost className="land-hero-btn-ghost" onClick={() => scrollTo("features")}>
                Explore Features
              </Button>
            </div>
          </div>
          <div className="land-hero-mockup">
            <DashboardMockup />
          </div>
        </div>
      </section>

      {/* ── STATS ── */}
      <section className="land-stats">
        <div className="land-stats-inner">
          {STATS.map((s, i) => (
            <div key={i} className="land-stat">
              <div className="land-stat-value">{s.value}</div>
              <div className="land-stat-label">{s.label}</div>
            </div>
          ))}
        </div>
      </section>

      {/* ── FEATURES ── */}
      <section id="features" className="land-features">
        <div className="land-section-inner">
          <div className="land-section-head">
            <div className="land-section-tag">System Capabilities</div>
            <Title level={2} className="land-section-title">What the System Offers</Title>
            <p className="land-section-sub">Designed for CSC and COA compliance — efficient, auditable, and built for government HR operations.</p>
          </div>
          <div className="land-features-grid">
            {FEATURES.map((f, i) => (
              <div key={i} className="land-feat-card" style={{ "--c": f.color, animationDelay: `${i * 0.08}s` }}>
                <div className="land-feat-icon-wrap"><span className="land-feat-icon">{f.icon}</span></div>
                <div className="land-feat-title">{f.title}</div>
                <div className="land-feat-desc">{f.desc}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── REQUEST PORTAL DEMO ── */}
      <section id="request-portal" className="land-portal">
        <div className="land-section-inner land-portal-inner">
          <div className="land-portal-text">
            <div className="land-section-tag land-section-tag--light">Employee Self-Service</div>
            <Title level={2} className="land-section-title land-section-title--light">Request Portal</Title>
            <p className="land-section-sub land-section-sub--light">
              Request a copy of your Daily Time Record or payslip without visiting the HR office.
              Every request is confirmed by a code sent to your email and checked by VERA before HR processes it.
            </p>
            <ul className="land-portal-list">
              {PORTAL_POINTS.map((item, i) => (
                <li key={i}><CheckCircleOutlined className="land-portal-check" /> {item}</li>
              ))}
            </ul>
            <Link to="/requests" className="land-portal-cta">
              Open the Request Portal <ArrowRightOutlined />
            </Link>
          </div>
          <div className="land-portal-demo-wrap">
            <RequestPortalDemo />
          </div>
        </div>
      </section>

      {/* ── VERA ── dedicated section with its own identity */}
      <section id="vera" className="land-vera">
        <div className="land-vera-bg" aria-hidden="true">
          <div className="land-vera-grid">
            {Array.from({ length: 24 }).map((_, i) => (
              <span className="land-vera-grid-cell" key={i} />
            ))}
          </div>
          <div className="land-vera-orb land-vera-orb-1" />
          <div className="land-vera-orb land-vera-orb-2" />
        </div>

        <div className="land-section-inner land-vera-inner">
          <div className="land-vera-intro">
            <div className="land-vera-avatar-wrap">
              <span className="land-vera-ring" aria-hidden="true" />
              <span className="land-vera-ring land-vera-ring-2" aria-hidden="true" />
              <span className="land-vera-avatar-orb">
                {/* The section is dark navy whatever the app theme. */}
                <VeraFlame size={64} state="burning" theme="dark" label="VERA" />
              </span>
            </div>
            <div className="land-section-tag land-vera-tag">Meet VERA</div>
            <Title level={2} className="land-section-title land-vera-title">
              Your <span className="land-vera-gradient">AI Timekeeping Assistant</span>
            </Title>
            <p className="land-vera-lead">
              VERA — the Virtual Environmental Response Assistant — is built into the DTR Management
              System to guide users, surface issues early, and keep attendance and payroll
              records accurate across EMB Central Luzon.
            </p>
            <p className="land-vera-desc">
              VERA answers questions inside the dashboard, screens every portal request before HR
              sees it, and checks that an employee&apos;s record is complete before a payslip is
              issued, without ever exposing anything private.
            </p>
          </div>

          <div className="land-vera-features">
            {VERA_FEATURES.map((f, i) => (
              <div className="land-vera-feature" key={i} style={{ animationDelay: `${i * 0.08}s` }}>
                <span className="land-vera-feature-icon">{f.icon}</span>
                <div className="land-vera-feature-body">
                  <h3>{f.title}</h3>
                  <p>{f.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── ABOUT ── */}
      <section id="about" className="land-about">
        <div className="land-section-inner land-about-inner">
          <div className="land-about-agency">
            <img src={emblogo} alt="EMB" className="land-about-logo" />
            <Title level={3} className="land-about-title">DENR – Environmental Management Bureau</Title>
            <div className="land-about-sub">Region III | Central Luzon</div>
            <p className="land-about-desc">
              EMB is the primary government agency responsible for pollution prevention, control, and environmental management. The EMBR3 DTRMS was developed to modernize human resource operations for EMB&apos;s Central Luzon regional office.
            </p>
            <div className="land-about-ext-links">
              <a href="https://r3.emb.gov.ph/" target="_blank" rel="noreferrer" className="land-about-ext-link">
                <GlobalOutlined /> Official Website
              </a>
              <a href="https://www.facebook.com/EMB3Official" target="_blank" rel="noreferrer" className="land-about-ext-link">
                <FacebookOutlined /> Facebook Page
              </a>
            </div>
          </div>
          <div className="land-about-contact">
            <div className="land-about-contact-title">Office of the Regional Director</div>
            <div className="land-about-contact-item">
              <PhoneOutlined className="land-about-icon" />
              <div><div>(045) 963 3623 local 102</div><div>0946-592-2695</div></div>
            </div>
            <div className="land-about-contact-item">
              <MailOutlined className="land-about-icon" />
              <a href="mailto:r3ord@emb.gov.ph">r3ord@emb.gov.ph</a>
            </div>
            <div className="land-about-contact-item">
              <EnvironmentOutlined className="land-about-icon" />
              <div>Masinop corner Matalino Street, Diosdado Macapagal Government Center, Maimpis, San Fernando City, Pampanga</div>
            </div>
            <Button type="primary" block icon={<PhoneOutlined />} className="land-about-contact-btn" onClick={() => setContactOpen(true)}>
              Contact Us
            </Button>
          </div>
        </div>
      </section>

      {/* ── FOOTER ── */}
      <footer className="land-footer">
        <div className="land-footer-inner">
          <div className="land-footer-brand">
            <img src={emblogo} alt="EMB" className="land-footer-logo" />
            <span>EMBR3 DTRMS &copy; {new Date().getFullYear()}</span>
          </div>
          <div className="land-footer-mid">
            Department of Environment and Natural Resources &nbsp;&middot;&nbsp; Environmental Management Bureau — Region III
          </div>
          <div className="land-footer-links">
            <a href="https://r3.emb.gov.ph/" target="_blank" rel="noreferrer">Website</a>
            <a href="https://www.facebook.com/EMB3Official" target="_blank" rel="noreferrer">Facebook</a>
            <button className="land-footer-btn" onClick={() => setContactOpen(true)}>Contact</button>
          </div>
        </div>
      </footer>

      {/* ── CONTACT MODAL ── */}
      <Modal open={contactOpen} onCancel={() => setContactOpen(false)} footer={null} title={null} width={500} className="land-contact-modal" centered>
        <div className="lcm-header">
          <img src={emblogo} alt="EMB" className="lcm-logo" />
          <div>
            <div className="lcm-title">Office of the Regional Director</div>
            <div className="lcm-sub">DENR – Environmental Management Bureau, Region III</div>
          </div>
        </div>
        <div className="lcm-body">
          {[
            { icon: <PhoneOutlined />, label: "Telephone", lines: ["(045) 963 3623 local 102", "0946-592-2695"] },
            { icon: <MailOutlined />, label: "Email", href: "mailto:r3ord@emb.gov.ph", lines: ["r3ord@emb.gov.ph"] },
            { icon: <EnvironmentOutlined />, label: "Address", lines: ["Masinop corner Matalino Street,", "Diosdado Macapagal Government Center,", "Maimpis, San Fernando City, Pampanga"] },
            { icon: <GlobalOutlined />, label: "Website", href: "https://r3.emb.gov.ph/", lines: ["r3.emb.gov.ph"] },
            { icon: <FacebookOutlined />, label: "Facebook", href: "https://www.facebook.com/EMB3Official", lines: ["EMB3Official"] },
          ].map((item, i) => (
            <div key={i} className="lcm-row">
              <span className="lcm-icon">{item.icon}</span>
              <div>
                <div className="lcm-label">{item.label}</div>
                {item.lines.map((line, j) => (
                  item.href
                    ? <a key={j} href={item.href} target={item.href.startsWith("http") ? "_blank" : undefined} rel="noreferrer" className="lcm-value lcm-link">{line}</a>
                    : <div key={j} className="lcm-value">{line}</div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </Modal>

      {/* ── SCROLL TOP ── */}
      {showScrollTop && (
        <button className="land-scroll-top" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })} aria-label="Scroll to top">
          <UpOutlined />
        </button>
      )}
    </div>
  );
};

export default LandingPage;
