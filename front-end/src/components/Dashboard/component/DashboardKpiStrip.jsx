import PropTypes from "prop-types";
import { Skeleton, Tooltip } from "antd";
import {
  TeamOutlined,
  SafetyCertificateOutlined,
  FileProtectOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  CloseCircleOutlined,
} from "@ant-design/icons";

/**
 * KPI strip — the row of headline figures at the top of the dashboard.
 *
 * Follows the reference design (`/feature/attendance.jpg`): each tile is a
 * colour-accented card carrying a circular icon medallion, a small uppercase
 * label, one large number, and a quieter sub-line giving that number context.
 * The sub-line is the part that does the work — "8" means nothing next to
 * "8.0% of 137".
 *
 * Every figure here comes from data the dashboard already loads. Nothing is
 * estimated: where a number cannot be known (no biometric records imported yet)
 * the tile says so rather than showing a confident zero.
 */

const TILES = [
  {
    key: "total",
    label: "Total Employees",
    accent: "#1677ff",
    icon: <TeamOutlined />,
    value: (d) => d.totalEmployees,
    sub: () => "Active, excluding resigned",
  },
  {
    key: "regular",
    label: "Regular",
    accent: "#52c41a",
    icon: <SafetyCertificateOutlined />,
    value: (d) => d.regular,
    sub: (d) => pct(d.regular, d.totalEmployees, "of headcount"),
  },
  {
    key: "cos",
    label: "Contract of Service",
    accent: "#faad14",
    icon: <FileProtectOutlined />,
    value: (d) => d.cos,
    sub: (d) => pct(d.cos, d.totalEmployees, "of headcount"),
  },
  {
    key: "present",
    label: "Present",
    accent: "#13c2c2",
    icon: <CheckCircleOutlined />,
    value: (d) => (d.hasAttendance ? `${d.presentRate}%` : "—"),
    sub: (d) =>
      d.hasAttendance
        ? `${d.present} of ${d.counted} on ${d.latestDateLabel}`
        : "No biometric records yet",
    tone: "good",
  },
  {
    key: "late",
    label: "Late",
    accent: "#faad14",
    icon: <ClockCircleOutlined />,
    value: (d) => (d.hasAttendance ? d.late : "—"),
    sub: (d) =>
      d.hasAttendance
        ? `${pct(d.late, d.counted, "of those who scanned")}${
            d.lateRule ? ` · after ${d.lateRule}` : ""
          }`
        : "No biometric records yet",
    tone: "warn",
  },
  {
    key: "absent",
    label: "Absent",
    accent: "#cf1322",
    icon: <CloseCircleOutlined />,
    value: (d) => (d.hasAttendance ? d.absent : "—"),
    sub: (d) =>
      d.hasAttendance
        ? `${pct(d.absent, d.counted, "with no record")} — leave and travel included`
        : "No biometric records yet",
    tone: "bad",
  },
];

/** "12 (8.8% of headcount)" — a bare count invites the wrong conclusion. */
function pct(n, total, suffix) {
  if (!total) return suffix;
  return `${((n / total) * 100).toFixed(1)}% ${suffix}`;
}

export default function DashboardKpiStrip({ loading, data }) {
  return (
    <div className="dash-kpi-strip">
      {TILES.map((t) => (
        <div
          key={t.key}
          className={`dash-kpi${t.tone ? ` dash-kpi--${t.tone}` : ""}`}
          style={{ "--kpi-accent": t.accent }}
        >
          {loading ? (
            <Skeleton active title={false} paragraph={{ rows: 2 }} />
          ) : (
            <>
              <span className="dash-kpi__medallion" aria-hidden="true">
                {t.icon}
              </span>
              <div className="dash-kpi__body">
                <div className="dash-kpi__label">{t.label}</div>
                <div className="dash-kpi__value">{t.value(data)}</div>
                <Tooltip title={t.sub(data)}>
                  <div className="dash-kpi__sub">{t.sub(data)}</div>
                </Tooltip>
              </div>
            </>
          )}
        </div>
      ))}
    </div>
  );
}

DashboardKpiStrip.propTypes = {
  loading: PropTypes.bool,
  data: PropTypes.shape({
    totalEmployees: PropTypes.number,
    regular: PropTypes.number,
    cos: PropTypes.number,
    present: PropTypes.number,
    late: PropTypes.number,
    absent: PropTypes.number,
    // Employees the day actually covered, which is what the rates are against —
    // not total headcount, so a partial import cannot dilute the figure.
    counted: PropTypes.number,
    presentRate: PropTypes.number,
    hasAttendance: PropTypes.bool,
    latestDateLabel: PropTypes.string,
    lateRule: PropTypes.string,
  }).isRequired,
};
