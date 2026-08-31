/**
 * ATTENDANCE STATUS COLOURS — one fixed map, shared by every dashboard panel.
 *
 * WHY THIS IS ITS OWN FILE
 * ------------------------
 * The dashboard's charts used to colour each slice or series by its INDEX in the
 * data array (`colors[index % colors.length]`). Index is a position, and the
 * position of a category changed whenever the underlying data arrived in a
 * different order — a refetch, a socket update, one category with no values that
 * day. Users saw the legend colours keep changing between refreshes, and a
 * colour that moves carries no meaning.
 *
 * Colour is now looked up by status NAME, from here, by the heatmap, the status
 * donut and the trend lines alike. So amber means "late" in every panel on the
 * page, and it means "late" again after a reload.
 */
export const STATUS_META = Object.freeze({
  present: { label: "Present", color: "#52c41a" },
  late: { label: "Late", color: "#faad14" },
  incomplete: { label: "Incomplete", color: "#d46b08" },
  // Named "No record", not "Absent": the grid reports what the scanner
  // captured, and a missing scan may be leave, official travel, a training or a
  // scanner failure. Payroll decides which.
  absent: { label: "No record", color: "#cf1322" },
  // A recorded training explains a missing scan, so it is shown as its own
  // status rather than being reported as an unexplained gap. Without this the
  // grid flagged whole training cohorts red and HR had to remember why.
  training: { label: "On training", color: "#1677ff" },
  // A holiday or a suspension of work is an office-wide statement that nobody
  // was required to report. Counting those days as "No record" reported the
  // whole office absent on Independence Day and on every suspended day.
  // Deliberately not amber or orange: those already mean "late" and
  // "incomplete" here, and a colour has to mean one thing across the page.
  holiday: { label: "Holiday", color: "#13c2c2" },
  suspension: { label: "Work suspended", color: "#eb2f96" },
  restDayWorked: { label: "Worked on a rest day", color: "#722ed1" },
  restDay: { label: "Rest day", color: "var(--dash-heat-rest, #e3e8ef)" },
  none: { label: "Outside the period", color: "transparent" },
});

/** Legend draw order — most to least common, so the eye lands on the useful ones. */
export const LEGEND_ORDER = Object.freeze([
  "present",
  "late",
  "incomplete",
  "absent",
  "training",
  "holiday",
  "suspension",
  "restDayWorked",
  "restDay",
]);

export default STATUS_META;
