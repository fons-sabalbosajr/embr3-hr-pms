import {
  memo,
  useCallback,
  useDeferredValue,
  useMemo,
  useRef,
  useState,
} from "react";
import PropTypes from "prop-types";
import { Empty, Input, Segmented, Tooltip, Typography } from "antd";
import dayjs from "dayjs";
import { STATUS_META, LEGEND_ORDER } from "./attendanceStatusColors";

const { Text } = Typography;

/** "7h 48m", "45m", or "—" for nothing. */
const formatMinutes = (mins) => {
  if (!mins || mins <= 0) return "—";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h ? `${h}h${m ? ` ${m}m` : ""}` : `${m}m`;
};

const PUNCH_ROWS = [
  ["Time In", "in"],
  ["Break Out", "breakOut"],
  ["Break In", "breakIn"],
  ["Time Out", "out"],
];

/**
 * The hover card behind each heatmap cell. The grid can only show one colour
 * per day, so the actual punches — the thing HR opens the heatmap to check —
 * live here rather than forcing a trip to the DTR screen.
 *
 * A missing punch renders as "—" instead of being hidden: an absent Time Out is
 * exactly the kind of gap somebody needs to notice.
 */
function CellCard({ dateKey, meta, detail }) {
  const d = dayjs(dateKey);
  // A day can carry times without a raw scan — Flash Fill and manual
  // corrections write the punches HR recovered.
  const hasTimes =
    !!detail && (detail.in || detail.breakOut || detail.breakIn || detail.out);
  const inferredLunch = detail?.breakOutInferred || detail?.breakInInferred;

  return (
    <div className="dash-heat__card">
      <div className="dash-heat__card-head">
        <span className="dash-heat__card-date">{d.format("ddd, MMM D, YYYY")}</span>
        <span className="dash-heat__card-status" style={{ background: meta.color }}>
          {meta.label}
        </span>
      </div>

      {detail?.specialLabel ? (
        <div
          className={`dash-heat__card-special${
            detail.specialType === "suspension"
              ? " is-suspension"
              : " is-holiday"
          }`}
          title={detail.specialLabel}
        >
          {detail.specialType === "suspension" ? "Work suspended" : "Holiday"} ·{" "}
          {detail.specialLabel}
        </div>
      ) : null}

      {detail?.training ? (
        <div className="dash-heat__card-training" title={detail.training}>
          {detail.training}
        </div>
      ) : null}

      {hasTimes ? (
        <>
          <div className="dash-heat__card-punches">
            {PUNCH_ROWS.map(([label, key]) => {
              const inferred =
                (key === "breakOut" && detail.breakOutInferred) ||
                (key === "breakIn" && detail.breakInInferred);
              return (
                <div className="dash-heat__card-row" key={key}>
                  <span className="dash-heat__card-label">{label}</span>
                  <span
                    className={`dash-heat__card-value${
                      detail[key] ? "" : " is-missing"
                    }${inferred ? " is-inferred" : ""}`}
                  >
                    {detail[key] || "—"}
                  </span>
                </div>
              );
            })}
          </div>
          {detail.filledSource ? (
            <div className="dash-heat__card-note">
              {detail.filledSource === "biometric"
                ? "Completed by Flash Fill from the biometric logs."
                : "Corrected by hand in View Daily Time Record."}
            </div>
          ) : null}
          {inferredLunch ? (
            <div className="dash-heat__card-note">
              Break times shown in grey are the standard lunch the DTR form
              supplies — the employee scanned in and out but not for lunch.
            </div>
          ) : null}
          <div className="dash-heat__card-foot">
            <span>
              Rendered <strong>{formatMinutes(detail.rendered)}</strong>
            </span>
            {detail.late > 0 ? (
              <span className="dash-heat__card-late">
                Late <strong>{formatMinutes(detail.late)}</strong>
              </span>
            ) : null}
            <span className="dash-heat__card-scans">
              {detail.scans} scan{detail.scans === 1 ? "" : "s"}
            </span>
          </div>
        </>
      ) : (
        <div className="dash-heat__card-empty">
          {detail?.blank
            ? "Left blank on purpose so the employee can write this day in by hand on the printed form."
            : detail?.training
            ? "No biometric scan — attendance is accounted for by the training above."
            : detail?.specialType === "suspension"
            ? "No biometric scan — work was suspended, so nobody was required to report."
            : detail?.specialType === "holiday"
            ? "No biometric scan — the office was closed for the holiday above."
            : "No biometric record for this day."}
        </div>
      )}
    </div>
  );
}

CellCard.propTypes = {
  dateKey: PropTypes.string.isRequired,
  meta: PropTypes.object.isRequired,
  detail: PropTypes.object,
};

/**
 * One employee row. Memoised because the grid is employees × days: switching
 * the All / Late / No record filter changes only WHICH rows are mounted, so the
 * surviving rows must not re-render their cells. Props are all stable
 * references (the employee object, the dayKeys array), so the comparison is a
 * cheap identity check.
 */
const HeatRow = memo(function HeatRow({ employee, dayKeys }) {
  return (
    <tr>
      <th className="dash-heat__name">
        <span title={`${employee.name}${employee.empId ? ` · ${employee.empId}` : ""}`}>
          {employee.name}
        </span>
      </th>
      {dayKeys.map((key) => {
        const status = employee.statuses?.[key] || "none";
        const meta = STATUS_META[status] || STATUS_META.none;
        return (
          <td key={key} className="dash-heat__cell-wrap">
            {/* The hover card is rendered ONCE for the whole grid (see below)
                and located by these data attributes. Mounting a Tooltip per
                cell meant thousands of trigger instances, which is what made
                switching filters crawl. */}
            <span
              className="dash-heat__cell"
              style={{ background: meta.color }}
              data-emp={employee.employeeId}
              data-date={key}
            />
          </td>
        );
      })}
      <td className="dash-heat__tally" style={{ color: STATUS_META.late.color }}>
        {employee.counts.late || ""}
      </td>
      <td className="dash-heat__tally" style={{ color: STATUS_META.absent.color }}>
        {employee.counts.absent || ""}
      </td>
    </tr>
  );
});

HeatRow.propTypes = {
  employee: PropTypes.object.isRequired,
  dayKeys: PropTypes.array.isRequired,
};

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
  // Keeps typing responsive: the grid re-filters at React's leisure while the
  // input itself stays on the latest keystroke.
  const deferredQuery = useDeferredValue(query);

  const scrollRef = useRef(null);
  // { employeeId, dateKey, top, left, width, height } for the single hover card.
  const [hover, setHover] = useState(null);

  const dayKeys = useMemo(() => (days || []).map((d) => d.date), [days]);

  // Per-employee tallies depend only on the data, never on the filter or the
  // search box — recomputing them on every keystroke was needless work, and it
  // also produced a brand-new object per row that defeated row memoisation.
  const counted = useMemo(
    () =>
      (employees || []).map((e) => {
        const counts = {
          present: 0,
          late: 0,
          incomplete: 0,
          absent: 0,
          training: 0,
          holiday: 0,
          suspension: 0,
        };
        for (const key of dayKeys) {
          const s = e.statuses?.[key];
          if (s && counts[s] !== undefined) counts[s] += 1;
        }
        return { ...e, counts };
      }),
    [employees, dayKeys]
  );

  const rows = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return counted.filter((e) => {
      if (q && !`${e.name} ${e.empId}`.toLowerCase().includes(q)) return false;
      // These filters answer the questions HR actually opens a heatmap for:
      // who is late, and who is missing records.
      if (filter === "late" && !e.counts.late) return false;
      if (filter === "absent" && !e.counts.absent) return false;
      if (filter === "incomplete" && !e.counts.incomplete) return false;
      if (filter === "training" && !e.counts.training) return false;
      return true;
    });
  }, [counted, deferredQuery, filter]);

  const employeeById = useMemo(() => {
    const map = new Map();
    counted.forEach((e) => map.set(String(e.employeeId), e));
    return map;
  }, [counted]);

  // One delegated listener for the whole grid instead of a Tooltip per cell.
  const handleGridOver = useCallback((event) => {
    const cell = event.target.closest?.(".dash-heat__cell");
    const wrap = scrollRef.current;
    if (!cell || !wrap) return;
    const employeeId = cell.dataset.emp;
    const dateKey = cell.dataset.date;
    setHover((prev) => {
      if (prev && prev.employeeId === employeeId && prev.dateKey === dateKey) {
        return prev;
      }
      const wrapRect = wrap.getBoundingClientRect();
      const rect = cell.getBoundingClientRect();
      return {
        employeeId,
        dateKey,
        top: rect.top - wrapRect.top + wrap.scrollTop,
        left: rect.left - wrapRect.left + wrap.scrollLeft,
        width: rect.width,
        height: rect.height,
      };
    });
  }, []);

  const clearHover = useCallback(() => setHover(null), []);

  // Changing the filter or the search reflows the rows, so a card anchored to
  // the old layout would point at the wrong cell.
  const changeFilter = useCallback(
    (value) => {
      setHover(null);
      setFilter(value);
    },
    []
  );
  const changeQuery = useCallback((event) => {
    setHover(null);
    setQuery(event.target.value);
  }, []);

  const hovered = hover ? employeeById.get(String(hover.employeeId)) : null;
  const hoveredStatus = hovered?.statuses?.[hover?.dateKey] || "none";
  const hoveredMeta = STATUS_META[hoveredStatus] || STATUS_META.none;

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
          onChange={changeFilter}
          options={[
            { label: "All", value: "all" },
            { label: "Late", value: "late" },
            { label: "No record", value: "absent" },
            { label: "Incomplete", value: "incomplete" },
            { label: "Training", value: "training" },
          ]}
        />
        <Input
          size="small"
          allowClear
          placeholder="Find employee"
          value={query}
          onChange={changeQuery}
          className="dash-heat__search"
        />
        <Text type="secondary" style={{ fontSize: 11 }}>
          {rows.length} of {employees?.length || 0}
        </Text>
      </div>

      <div
        className="dash-heat__scroll"
        ref={scrollRef}
        onMouseOver={handleGridOver}
        onMouseLeave={clearHover}
      >
        {/* The single hover card for the entire grid. It is re-keyed per cell so
            the popup re-measures against the moved anchor. */}
        {hovered ? (
          <Tooltip
            key={`${hover.employeeId}|${hover.dateKey}`}
            open
            placement="top"
            classNames={{ root: "dash-heat__card-overlay" }}
            title={
              <CellCard
                dateKey={hover.dateKey}
                meta={hoveredMeta}
                detail={hovered.details?.[hover.dateKey]}
              />
            }
          >
            <span
              className="dash-heat__hover-anchor"
              style={{
                top: hover.top,
                left: hover.left,
                width: hover.width,
                height: hover.height,
              }}
            />
          </Tooltip>
        ) : null}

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
              <HeatRow key={e.employeeId} employee={e} dayKeys={dayKeys} />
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
