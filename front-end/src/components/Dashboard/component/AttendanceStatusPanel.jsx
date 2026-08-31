import PropTypes from "prop-types";
import { Empty, Tag, Tooltip } from "antd";
import {
  PieChart,
  Pie,
  Cell,
  ResponsiveContainer,
  Tooltip as RTooltip,
} from "recharts";
import { STATUS_META } from "./attendanceStatusColors";

/**
 * Attendance status donut for the latest day that has records, in the reference
 * design's layout: a ring with the total in the middle and a legend giving each
 * slice its count and its share.
 *
 * Colours come from the shared STATUS_META map, keyed by status NAME. They were
 * previously assigned by array index, which meant a slice changed colour
 * whenever a category happened to be absent from the data — the legend appeared
 * to reshuffle between refreshes. The same map drives the heatmap and the trend
 * line, so a colour means one thing across the whole page.
 *
 * "No record" rather than "absent": a missing punch is not proof of absence —
 * leave, official travel and a scanner failure look identical here. Payroll
 * decides what is paid.
 */

const SLICES = [
  { key: "complete", label: "Complete", color: STATUS_META.present.color },
  { key: "late", label: "Late", color: STATUS_META.late.color },
  { key: "incomplete", label: "Incomplete", color: STATUS_META.incomplete.color },
  { key: "training", label: "On training", color: STATUS_META.training.color },
  { key: "holiday", label: "Holiday", color: STATUS_META.holiday.color },
  { key: "suspension", label: "Work suspended", color: STATUS_META.suspension.color },
  { key: "absent", label: "No record", color: STATUS_META.absent.color },
];

/** Slices that only earn a legend row when the day actually had them. */
const CONDITIONAL_SLICES = new Set(["training", "holiday", "suspension"]);

export default function AttendanceStatusPanel({ day, dateLabel, unenrolled = 0 }) {
  if (!day) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description="No biometric records for this cut-off yet."
      />
    );
  }

  // The four scanned outcomes are disjoint by construction:
  //   `lateComplete` is the late-AND-otherwise-complete count, so subtracting it
  //   from `complete` leaves the on-time days. Subtracting `late` instead — as
  //   this did — removed employees who were late AND incomplete, who were never
  //   in `complete` to begin with, and understated the on-time slice.
  const lateComplete = day.lateComplete ?? Math.min(day.late || 0, day.complete || 0);
  const stats = {
    complete: Math.max(0, (day.complete || 0) - lateComplete),
    late: lateComplete,
    incomplete: day.incomplete || 0,
    training: day.training || 0,
    holiday: day.holiday || 0,
    suspension: day.suspension || 0,
    absent: day.absent || 0,
  };

  const total = SLICES.reduce((n, s) => n + stats[s.key], 0);
  const chartData = SLICES.map((s) => ({ ...s, value: stats[s.key] })).filter(
    (s) => s.value > 0
  );

  if (!total) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description="No biometric records for this day."
      />
    );
  }

  return (
    <div className="dash-donut">
      <div className="dash-donut__chart">
        <ResponsiveContainer width="100%" height={220}>
          <PieChart>
            <Pie
              data={chartData}
              dataKey="value"
              nameKey="label"
              innerRadius="58%"
              outerRadius="86%"
              paddingAngle={2}
              stroke="none"
            >
              {chartData.map((s) => (
                // Keyed and coloured by the status name, so a re-render cannot
                // reassign a colour to a different meaning.
                <Cell key={s.key} fill={s.color} />
              ))}
            </Pie>
            <RTooltip
              formatter={(v, n) => [`${v} (${((v / total) * 100).toFixed(1)}%)`, n]}
            />
          </PieChart>
        </ResponsiveContainer>
        <div className="dash-donut__center">
          <div className="dash-donut__center-value">{total}</div>
          <div className="dash-donut__center-label">Employees</div>
        </div>
      </div>

      <ul className="dash-donut__legend">
        {SLICES.filter((s) => !CONDITIONAL_SLICES.has(s.key) || stats[s.key] > 0).map((s) => {
          const v = stats[s.key];
          const share = total ? ((v / total) * 100).toFixed(1) : "0.0";
          return (
            <li key={s.key}>
              <span className="dash-donut__dot" style={{ background: s.color }} />
              <span className="dash-donut__legend-label">{s.label}</span>
              <span className="dash-donut__legend-value">
                {v}
                <span className="dash-donut__legend-pct"> · {share}%</span>
              </span>
            </li>
          );
        })}
      </ul>

      <div className="dash-donut__foot">
        {day.specialLabel ? (
          <Tooltip title={day.specialLabel}>
            <Tag
              className="dash-donut__asof"
              color={day.specialType === "suspension" ? "magenta" : "cyan"}
            >
              {day.specialType === "suspension" ? "Work suspended" : "Holiday"}
            </Tag>
          </Tooltip>
        ) : null}
        {dateLabel ? (
          <Tooltip title="The most recent working day in this cut-off that has imported biometric records.">
            <Tag className="dash-donut__asof">As of {dateLabel}</Tag>
          </Tooltip>
        ) : null}
        {unenrolled > 0 ? (
          <Tooltip
            title={`${unenrolled} active ${
              unenrolled === 1 ? "employee has" : "employees have"
            } no ID the biometric scanner has ever recorded, so they cannot produce a punch. Counting them here would report them as "No record" every single day.`}
          >
            <Tag className="dash-donut__asof">{unenrolled} not on biometrics</Tag>
          </Tooltip>
        ) : null}
      </div>
    </div>
  );
}

AttendanceStatusPanel.propTypes = {
  day: PropTypes.object,
  dateLabel: PropTypes.string,
  unenrolled: PropTypes.number,
};
