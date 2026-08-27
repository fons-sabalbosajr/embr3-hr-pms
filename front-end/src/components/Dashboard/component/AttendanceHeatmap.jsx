import { useMemo, useState } from "react";
import PropTypes from "prop-types";
import { Empty, Input, Segmented, Tooltip, Typography } from "antd";
import dayjs from "dayjs";
import { STATUS_META, LEGEND_ORDER } from "./attendanceStatusColors";

const { Text } = Typography;

/**
 * Attendance heatmap — one row per employee, one cell per day of the displayed
 * cut-off, following the reference design (`/feature/attendance.jpg`).
 *
 * The legend is a FIXED status→colour map, never index-based. The dashboard's
 * charts previously coloured slices by array position, so the same division
 * changed colour whenever the underlying list happened to arrive in a different
 * order. A colour that means something must not move.
 *
 * "No record" rather than "absent" is deliberate: this grid shows what the
 * biometric scanner captured. A missing scan may be leave, official travel, a
 * training, or a scanner failure — payroll decides which, and this panel does
 * not pretend to know.
 */

export default function AttendanceHeatmap({ days, employees }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");

  const dayKeys = useMemo(() => (days || []).map((d) => d.date), [days]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (employees || [])
      .map((e) => {
        const counts = { present: 0, late: 0, incomplete: 0, absent: 0 };
        for (const key of dayKeys) {
          const s = e.statuses?.[key];
          if (s && counts[s] !== undefined) counts[s] += 1;
        }
        return { ...e, counts };
      })
      .filter((e) => {
        if (q && !`${e.name} ${e.empId}`.toLowerCase().includes(q)) return false;
        // These filters answer the questions HR actually opens a heatmap for:
        // who is late, and who is missing records.
        if (filter === "late" && !e.counts.late) return false;
        if (filter === "absent" && !e.counts.absent) return false;
        if (filter === "incomplete" && !e.counts.incomplete) return false;
        return true;
      });
  }, [employees, dayKeys, query, filter]);

  if (!dayKeys.length) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description="No cut-off period to show yet."
      />
    );
  }

  return (
    <div className="dash-heat">
      <div className="dash-heat__toolbar">
        <Segmented
          size="small"
          value={filter}
          onChange={setFilter}
          options={[
            { label: "All", value: "all" },
            { label: "Late", value: "late" },
            { label: "No record", value: "absent" },
            { label: "Incomplete", value: "incomplete" },
          ]}
        />
        <Input
          size="small"
          allowClear
          placeholder="Find employee"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="dash-heat__search"
        />
        <Text type="secondary" style={{ fontSize: 11 }}>
          {rows.length} of {employees?.length || 0}
        </Text>
      </div>

      <div className="dash-heat__scroll">
        <table className="dash-heat__table">
          <thead>
            <tr>
              <th className="dash-heat__name-head">Employee</th>
              {dayKeys.map((key) => {
                const d = dayjs(key);
                // Only every other label on a long cut-off, or the header
                // becomes an unreadable smear of numbers.
                const show = dayKeys.length <= 16 || d.date() % 2 === 1;
                return (
                  <th key={key} className="dash-heat__day-head">
                    {show ? d.format("D") : ""}
                  </th>
                );
              })}
              <th className="dash-heat__tally-head">L</th>
              <th className="dash-heat__tally-head">N</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.employeeId}>
                <th className="dash-heat__name">
                  <Tooltip title={`${e.name}${e.empId ? ` · ${e.empId}` : ""}`}>
                    <span>{e.name}</span>
                  </Tooltip>
                </th>
                {dayKeys.map((key) => {
                  const status = e.statuses?.[key] || "none";
                  const meta = STATUS_META[status] || STATUS_META.none;
                  return (
                    <td key={key} className="dash-heat__cell-wrap">
                      <Tooltip
                        title={`${dayjs(key).format("ddd, MMM D")} — ${meta.label}`}
                      >
                        <span
                          className="dash-heat__cell"
                          style={{ background: meta.color }}
                        />
                      </Tooltip>
                    </td>
                  );
                })}
                <td className="dash-heat__tally" style={{ color: STATUS_META.late.color }}>
                  {e.counts.late || ""}
                </td>
                <td className="dash-heat__tally" style={{ color: STATUS_META.absent.color }}>
                  {e.counts.absent || ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="No employee matches this filter."
            style={{ margin: "12px 0" }}
          />
        ) : null}
      </div>

      <div className="dash-heat__legend">
        {LEGEND_ORDER.map((key) => (
          <span key={key} className="dash-heat__legend-item">
            <span
              className="dash-heat__legend-swatch"
              style={{ background: STATUS_META[key].color }}
            />
            {STATUS_META[key].label}
          </span>
        ))}
        <span className="dash-heat__legend-note">
          L = late days · N = days with no record
        </span>
      </div>
    </div>
  );
}

AttendanceHeatmap.propTypes = {
  days: PropTypes.array,
  employees: PropTypes.array,
};
