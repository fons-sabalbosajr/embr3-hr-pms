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
  { key: "absent", label: "No record", color: STATUS_META.absent.color },
];

export default function AttendanceStatusPanel({ day, dateLabel }) {
  if (!day) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description="No biometric records for this cut-off yet."
      />
    );
  }

  // `complete` from the server counts every non-incomplete scanned day, late
  // ones included. The donut must not double-count them, so lateness is carved
  // out of the on-time slice.
  const stats = {
    complete: Math.max(0, (day.complete || 0) - (day.late || 0)),
    late: day.late || 0,
    incomplete: day.incomplete || 0,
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
        {SLICES.map((s) => {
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

      {dateLabel ? (
        <Tooltip title="The most recent working day in this cut-off that has imported biometric records.">
          <Tag className="dash-donut__asof">As of {dateLabel}</Tag>
        </Tooltip>
      ) : null}
    </div>
  );
}

AttendanceStatusPanel.propTypes = {
  day: PropTypes.object,
  dateLabel: PropTypes.string,
};
