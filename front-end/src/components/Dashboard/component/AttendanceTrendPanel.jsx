import { useMemo } from "react";
import PropTypes from "prop-types";
import { Empty, Tag } from "antd";
import dayjs from "dayjs";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Legend,
  Tooltip as RTooltip,
  ReferenceArea,
} from "recharts";
import { STATUS_META } from "./attendanceStatusColors";

/**
 * Daily attendance trend across the whole displayed cut-off, as the multi-series
 * line chart in the reference design (`/feature/attendance.jpg`).
 *
 * Two things it gets right that the previous version could not:
 *
 *   • It covers the FULL cut-off. The dashboard used to fetch only the last two
 *     days of biometric data, so a "trend" was two points; the server now
 *     aggregates the whole period in one request.
 *   • Every series has a FIXED colour, keyed by status name. The dashboard's
 *     charts assigned colours by array index, so a series changed colour
 *     whenever the underlying data arrived in a different order — the legend
 *     colours appeared to shuffle on their own. The same map drives the heatmap,
 *     so "amber" means "late" everywhere on the page.
 *
 * Non-working days are drawn as shaded bands rather than dropped, so a dip in
 * the line is obviously a weekend and not a collapse in attendance.
 */

const SERIES = [
  { key: "present", name: "Present", color: STATUS_META.present.color },
  { key: "late", name: "Late", color: STATUS_META.late.color },
  { key: "absent", name: "No record", color: STATUS_META.absent.color },
  { key: "incomplete", name: "Incomplete", color: STATUS_META.incomplete.color },
];

export default function AttendanceTrendPanel({ days, cutoffLabel }) {
  const series = useMemo(
    () =>
      (days || []).map((d) => ({
        ...d,
        label: dayjs(d.date).isValid() ? dayjs(d.date).format("MMM D") : d.date,
        dow: dayjs(d.date).format("ddd"),
      })),
    [days]
  );

  // Contiguous runs of non-working days, so weekends become one band each rather
  // than two adjacent slivers.
  const restBands = useMemo(() => {
    const bands = [];
    let start = null;
    series.forEach((d, i) => {
      if (!d.isWorkingDay && start === null) start = d.label;
      const ends = d.isWorkingDay || i === series.length - 1;
      if (start !== null && ends) {
        const last = d.isWorkingDay ? series[i - 1]?.label : d.label;
        if (last) bands.push({ from: start, to: last });
        start = null;
      }
    });
    return bands;
  }, [series]);

  if (!series.length) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description="No biometric records imported for this cut-off yet."
      />
    );
  }

  return (
    <div className="dash-trend">
      {cutoffLabel ? (
        <Tag className="dash-trend__label" style={{ fontSize: 10 }}>
          {cutoffLabel}
        </Tag>
      ) : null}
      <ResponsiveContainer width="100%" height={260}>
        <LineChart data={series} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--dash-grid, #eef1f5)" />
          {restBands.map((b) => (
            <ReferenceArea
              key={`${b.from}-${b.to}`}
              x1={b.from}
              x2={b.to}
              fill="var(--dash-rest-band, rgba(140,155,175,0.14))"
              stroke="none"
              // A weekend is not a data point; without this shading a Saturday
              // reads as everyone suddenly being absent.
              ifOverflow="extendDomain"
            />
          ))}
          <XAxis
            dataKey="label"
            tick={{ fontSize: 10 }}
            interval="preserveStartEnd"
            minTickGap={12}
          />
          <YAxis tick={{ fontSize: 10 }} allowDecimals={false} />
          <RTooltip
            labelFormatter={(label, payload) => {
              const p = payload?.[0]?.payload;
              return p ? `${label} (${p.dow})${p.isWorkingDay ? "" : " — rest day"}` : label;
            }}
          />
          <Legend wrapperStyle={{ fontSize: 11 }} iconSize={9} />
          {SERIES.map((s) => (
            <Line
              key={s.key}
              type="monotone"
              dataKey={s.key}
              name={s.name}
              // Named colour, not colors[index] — this is the legend-shuffling fix.
              stroke={s.color}
              strokeWidth={2}
              dot={{ r: 2.5 }}
              activeDot={{ r: 4 }}
              connectNulls
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

AttendanceTrendPanel.propTypes = {
  days: PropTypes.array,
  cutoffLabel: PropTypes.string,
};
