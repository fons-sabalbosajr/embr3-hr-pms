import { useMemo, useState } from "react";
import PropTypes from "prop-types";
import { Empty, Segmented, Tooltip } from "antd";
import { divisionAcronym, sectionAcronym } from "../../../utils/orgAcronyms";

/**
 * "Attendance by Division / Section" — the reference design's ranked horizontal
 * bar list, which reads far better than a pie for a ranked comparison.
 *
 * Bar colours are derived from the RATE, not from the row's position. Colouring
 * by index meant a unit's bar changed colour whenever the ranking shifted, which
 * made the colour meaningless; now the colour is the reading — green is a good
 * rate, red is a poor one, at any position in the list.
 *
 * A unit is only ranked when it has enough people to rank. A one-person unit is
 * either 0% or 100% and would permanently top or tail the chart; those are
 * counted and named as excluded rather than silently dropped.
 */

const MIN_HEADCOUNT = 2;

/** Rate → colour. Fixed thresholds, so a bar's colour means the same thing every render. */
function rateColor(rate) {
  if (rate >= 95) return "#52c41a";
  if (rate >= 85) return "#73d13d";
  if (rate >= 70) return "#faad14";
  if (rate >= 50) return "#fa8c16";
  return "#cf1322";
}

export default function AttendanceByUnitPanel({ employees, dateKey }) {
  const [groupBy, setGroupBy] = useState("division");

  const { ranked, smallUnits } = useMemo(() => {
    const buckets = new Map();
    for (const e of employees || []) {
      const raw = (groupBy === "division" ? e.division : e.sectionOrUnit) || "";
      if (!raw) continue;
      const status = dateKey ? e.statuses?.[dateKey] : null;
      // A rest day is neither present nor absent — including it would drag every
      // unit's rate down for reasons that have nothing to do with attendance.
      if (!status || status === "restDay" || status === "none") continue;
      if (!buckets.has(raw)) buckets.set(raw, { total: 0, present: 0 });
      const b = buckets.get(raw);
      b.total += 1;
      if (status !== "absent") b.present += 1;
    }

    const all = [...buckets.entries()].map(([name, b]) => ({
      name,
      label: groupBy === "division" ? divisionAcronym(name) : sectionAcronym(name),
      total: b.total,
      present: b.present,
      rate: b.total ? (b.present / b.total) * 100 : 0,
    }));

    return {
      ranked: all
        .filter((u) => u.total >= MIN_HEADCOUNT)
        // Name as the final tiebreak, so units with identical figures keep a
        // stable order instead of swapping places between renders.
        .sort((a, b) => b.rate - a.rate || b.total - a.total || a.label.localeCompare(b.label)),
      smallUnits: all.filter((u) => u.total < MIN_HEADCOUNT),
    };
  }, [employees, groupBy, dateKey]);

  return (
    <div className="dash-bars">
      <Segmented
        size="small"
        value={groupBy}
        onChange={setGroupBy}
        options={[
          { label: "By Division", value: "division" },
          { label: "By Section / Unit", value: "sectionOrUnit" },
        ]}
        style={{ marginBottom: 10 }}
      />

      {!ranked.length ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="Not enough data to compare units yet."
        />
      ) : (
        <>
          <div className="dash-bars__head">
            <span>{groupBy === "division" ? "Division" : "Section / Unit"}</span>
            <span>Present rate</span>
          </div>
          <ul className="dash-bars__list">
            {ranked.map((u) => (
              <li key={u.name} className="dash-bars__row">
                <Tooltip title={u.name}>
                  <span className="dash-bars__label">{u.label}</span>
                </Tooltip>
                <span className="dash-bars__track">
                  <span
                    className="dash-bars__fill"
                    style={{
                      width: `${Math.max(u.rate, 1.5)}%`,
                      background: rateColor(u.rate),
                    }}
                  />
                </span>
                <span className="dash-bars__value">
                  {u.rate.toFixed(1)}%
                  <span className="dash-bars__count"> ({u.present}/{u.total})</span>
                </span>
              </li>
            ))}
          </ul>
          {smallUnits.length ? (
            <div className="dash-bars__note">
              {smallUnits.length} unit{smallUnits.length > 1 ? "s" : ""} with fewer
              than {MIN_HEADCOUNT} staff {smallUnits.length > 1 ? "are" : "is"} not
              ranked — a rate over one person is only ever 0% or 100%.
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

AttendanceByUnitPanel.propTypes = {
  employees: PropTypes.array,
  dateKey: PropTypes.string,
};
