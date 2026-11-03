import React from "react";
import useDemoMode from "../../../../hooks/useDemoMode";
import {
  Modal,
  Table,
  Typography,
  Divider,
  Button,
  Spin,
  Tooltip,
  Descriptions,
  Space,
  Tag,
  TimePicker,
  Select,
  Input,
} from "antd";
import { swalSuccess, swalError, swalWarning, swalInfo, swalConfirm } from "../../../../utils/swalHelper";
import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import {
  ApartmentOutlined,
  CalendarOutlined,
  FilePdfOutlined,
  IdcardOutlined,
  InboxOutlined,
  MailOutlined,
  SendOutlined,
  UserOutlined,
  SearchOutlined,
  ToolOutlined,
  DeleteOutlined,
  PlusOutlined,
  ThunderboltOutlined,
  SwapOutlined,
  UndoOutlined,
} from "@ant-design/icons";
import "./viewdtr.css";
import axiosInstance from "../../../../api/axiosInstance";
import { generateDTRPdf } from "../../../../../utils/generateDTRpdf";
import { fetchLeaveOffsetDays } from "../../../../../utils/leaveOffsetDays";
import { trainingCoversDay, trainingScheduledForDay } from "../../../../utils/trainingSpan";
import {
  suspensionLabel,
  suspensionStartsOn,
  formatSuspensionTime,
} from "../../../../utils/suspensionLabel";
import { mapTimeRecordsToDtrFields } from "../../../../../utils/mapTimeRecords";

dayjs.extend(customParseFormat);
dayjs.extend(utc);
dayjs.extend(timezone);
const LOCAL_TZ = "Asia/Manila";

const parseInLocalTz = (value) => {
  if (!value) return dayjs(NaN); // invalid dayjs instance (dayjs.invalid() is not a valid API)
  if (dayjs.isDayjs && dayjs.isDayjs(value)) return value.tz(LOCAL_TZ);
  if (value instanceof Date || typeof value === "number") return dayjs(value).tz(LOCAL_TZ);
  const s = String(value);
  const hasZone = /([zZ]|[+-]\d{2}:\d{2})$/.test(s);
  return hasZone ? dayjs(s).tz(LOCAL_TZ) : dayjs.tz(s, LOCAL_TZ);
};


const ViewDTR = ({
  visible,
  onClose,
  employee,
  dtrDays,
  dtrLogs,
  selectedRecord,
  holidaysPH = [],
  trainings = [],
  onSaveToTray,
}) => {
  const { readOnly, isDemoActive, isDemoUser, shouldHideInDemo } = useDemoMode();

  const startDate = selectedRecord?.DTR_Cut_Off?.start
    ? parseInLocalTz(selectedRecord.DTR_Cut_Off.start)
    : dayjs(NaN);
  const endDate = selectedRecord?.DTR_Cut_Off?.end
    ? parseInLocalTz(selectedRecord.DTR_Cut_Off.end)
    : dayjs(NaN);
  const dateRangeStr = startDate.isValid() && endDate.isValid()
    ? `${startDate.format("MMMM D, YYYY")} - ${endDate.format("MMMM D, YYYY")}`
    : "";

  const [tableData, setTableData] = React.useState([]);
  const [loading] = React.useState(false);
  const [previewForm48Loading, setPreviewForm48Loading] = React.useState(false);
  const [saveToTrayLoading, setSaveToTrayLoading] = React.useState(false);

  // Find Time Record state
  const [findTimeModalOpen, setFindTimeModalOpen] = React.useState(false);

  /**
   * How tall the scrolling table body may be.
   *
   * This was a fixed 340px, which showed roughly 18 of the 31 rows a month-long
   * cut-off produces — the rest sat behind a scrollbar inside a modal that was
   * itself floating in a mostly empty screen.
   *
   * No constant fits a month on every display, and subtracting a hard-coded
   * "modal chrome" figure only moves the guess somewhere else: the header block
   * above the table grows and shrinks with the employee (the missing-email
   * warning, the wrapped cut-off line). So the table measures where it actually
   * starts and takes the rest of the window. `top: 24` on the modal hands it the
   * space antd's default 100px offset was leaving empty.
   */
  const tableWrapRef = React.useRef(null);
  const [tableScrollY, setTableScrollY] = React.useState(420);

  const measureTableHeight = React.useCallback(() => {
    const el = tableWrapRef.current;
    if (!el) return;
    // `scroll.y` sizes the BODY only — the grouped column header is sticky and
    // sits outside it — so its two header rows come off the budget along with
    // the modal's bottom padding.
    const HEADER_AND_PADDING_PX = 100;
    const top = el.getBoundingClientRect().top;
    setTableScrollY(
      Math.max(200, Math.round(window.innerHeight - top - HEADER_AND_PADDING_PX)),
    );
  }, []);

  React.useLayoutEffect(() => {
    if (!visible) return undefined;
    measureTableHeight();
    window.addEventListener("resize", measureTableHeight);
    return () => window.removeEventListener("resize", measureTableHeight);
    // Re-measured when the header block above the table can have changed height.
  }, [visible, loading, employee?.empId, tableData.length, measureTableHeight]);
  const [manualEntries, setManualEntries] = React.useState({}); // { "YYYY-MM-DD": { timeIn, breakOut, breakIn, timeOut, source } }
  const [findSelectedDate, setFindSelectedDate] = React.useState(null);
  const [findTimeIn, setFindTimeIn] = React.useState(null);
  const [findBreakOut, setFindBreakOut] = React.useState(null);
  const [findBreakIn, setFindBreakIn] = React.useState(null);
  const [findTimeOut, setFindTimeOut] = React.useState(null);
  const [findWorkStatus, setFindWorkStatus] = React.useState("");
  // A save in flight: blocks a second click from posting the day twice.
  const [findSaving, setFindSaving] = React.useState(false);

  // Biometric search state
  const [biometricResults, setBiometricResults] = React.useState({}); // grouped by date from API
  const [biometricSearchLoading, setBiometricSearchLoading] = React.useState(false);
  const [, setResolutionsLoaded] = React.useState(false);
  const [fillAllLoading, setFillAllLoading] = React.useState(false);

  /**
   * This employee's trainings, fetched by the modal itself.
   *
   * They used to arrive only as a prop, built by the Generate DTR page: it
   * fetched every training overlapping the cut-off and then matched
   * participants to employees in the browser. Every step of that chain — the
   * server's date filter, the client's id matching, and the timing of the fetch
   * relative to the modal opening — could silently drop a training, and the day
   * then rendered as an ordinary empty row with no way to tell why.
   *
   * The dedicated endpoint answers "which trainings is THIS employee in",
   * matched server-side against every id that identifies them. The prop is
   * still honoured and merged, so nothing is lost if this request fails.
   */
  const [ownTrainings, setOwnTrainings] = React.useState([]);

  React.useEffect(() => {
    if (!visible || !employee?.empId) return;
    let cancelled = false;
    axiosInstance
      // The public shape, which is what the generated DTR form already reads —
      // so the modal and the printed form name the same days. It also needs no
      // Trainings permission, which a DTR-only user may not have.
      .get(`/trainings/public/by-employee/${encodeURIComponent(employee.empId)}`)
      .then((res) => {
        if (!cancelled) setOwnTrainings(res.data?.data || []);
      })
      .catch(() => {
        if (!cancelled) setOwnTrainings([]);
      });
    return () => {
      cancelled = true;
    };
  }, [visible, employee?.empId]);

  // De-duplicated by id, so a training present in both sources is counted once.
  const effectiveTrainings = React.useMemo(() => {
    const byId = new Map();
    for (const t of [...(trainings || []), ...ownTrainings]) {
      const key = String(t?._id || `${t?.name}|${t?.iisTransaction}`);
      if (!byId.has(key)) byId.set(key, t);
    }
    return [...byId.values()];
  }, [trainings, ownTrainings]);

  // Load saved resolutions from backend on open
  React.useEffect(() => {
    if (!visible || !employee?.empId || !selectedRecord?._id) return;
    const loadResolutions = async () => {
      try {
        const res = await axiosInstance.get("/dtr-resolutions", {
          params: { empId: employee.empId, recordId: selectedRecord._id },
        });
        if (res.data?.success && res.data.data) {
          const entries = {};
          for (const [dateKey, r] of Object.entries(res.data.data)) {
            entries[dateKey] = {
              timeIn: r.timeIn || "",
              breakOut: r.breakOut || "",
              breakIn: r.breakIn || "",
              timeOut: r.timeOut || "",
              workStatus: r.workStatus || "",
              // `blank` was dropped here, so a day HR had deliberately left
              // blank — including one replaced with a training, which is saved
              // as a blank day carrying the training name — came back from the
              // server looking like an ordinary entry. Its times reappeared and
              // the row lost the treatment that names it.
              blank: !!r.blank,
              source: r.source || "manual",
              _id: r._id,
            };
          }
          setManualEntries(entries);
        }
      } catch {
        // silent fail – entries stay empty
      } finally {
        setResolutionsLoaded(true);
      }
    };
    setResolutionsLoaded(false);
    loadResolutions();
  }, [visible, employee?.empId, selectedRecord?._id]);

  React.useEffect(() => {
    // Fetch WFH records for date range and build lookup
    const fetchWfhDays = async () => {
      try {
        const s = startDate.format("YYYY-MM-DD");
        const e = endDate.format("YYYY-MM-DD");
        const empIds = [employee.empId, ...(employee.alternateEmpIds || [])].filter(Boolean);

        // Fetch individual WFH records AND WFH Group records in parallel
        const [indivRes, groupRes] = await Promise.all([
          axiosInstance.get("/work-from-home/public", { params: { start: s, end: e } }),
          axiosInstance.get("/wfh-groups/public", { params: { start: s, end: e } }).catch(() => ({ data: { data: [] } })),
        ]);

        const wfhSet = new Set();

        // Individual WFH records
        (indivRes.data?.data || []).forEach((w) => {
          // Only include records that match this employee (or org-wide with no empId)
          if (w.empId && !empIds.includes(w.empId)) return;
          const ws = dayjs(w.date).startOf("day");
          const we = w.endDate ? dayjs(w.endDate).startOf("day") : ws;
          let d = ws;
          while (d.isSameOrBefore(we, "day")) {
            wfhSet.add(d.format("YYYY-MM-DD"));
            d = d.add(1, "day");
          }
        });

        // WFH Group records — check if employee is a member
        (groupRes.data?.data || []).forEach((g) => {
          const memberIds = (g.members || []).map((m) => m.empId);
          const isMember = empIds.some((id) => memberIds.includes(id));
          if (!isMember) return;
          const gs = dayjs(g.startDate).startOf("day");
          const ge = dayjs(g.endDate).startOf("day");
          let d = gs;
          while (d.isSameOrBefore(ge, "day")) {
            wfhSet.add(d.format("YYYY-MM-DD"));
            d = d.add(1, "day");
          }
        });

        return wfhSet;
      } catch (_) {
        return new Set();
      }
    };

    const buildRows = async () => {
    // Approved leave / offset (CTO) filings for this period, one marker per day.
    // These come from Leaves & Offsets, which the DTR screen previously never
    // read — a filed leave printed as an ordinary blank row.
    const [wfhDays, leaveDays] = await Promise.all([
      fetchWfhDays(),
      fetchLeaveOffsetDays(employee?.empId, startDate, endDate),
    ]);
    // Build holiday/suspension lookup map; expand ranges
    const holidayMap = {};
    // Days a suspension only covered from a given hour. Those are NOT full-day
    // rows: the office worked the morning, so the row keeps its AM cells and
    // only the PM pair is labelled — the same treatment the printed CS Form 48
    // gives them, so the screen and the paper cannot disagree.
    const partialSuspensionMap = {};
    holidaysPH.forEach((h) => {
      const start = parseInLocalTz(h.date);
      const end = h.endDate ? parseInLocalTz(h.endDate) : start;
      let d = start.clone();
      while (d.isSameOrBefore(end, 'day')) {
        const dateKey = d.format('YYYY-MM-DD');
        // Built per day rather than once for the whole range: a suspension that
        // began at 3 PM names that time on its FIRST day only — the days after
        // it were suspended in full.
        holidayMap[dateKey] =
          h.type === 'Suspension'
            ? suspensionLabel(h, dateKey)
            : (h.name || 'Holiday');
        if (h.type === 'Suspension' && suspensionStartsOn(h, dateKey)) {
          const from = formatSuspensionTime(h.startTime);
          if (from) {
            partialSuspensionMap[dateKey] = `WFH (${from.replace(/\s+/g, '')} onwards)`;
          }
        }
        d = d.add(1, 'day');
      }
    });

    const rows = [];
    let current = startDate.clone();
    // Participation may be recorded against any of the employee's biometric
    // IDs, so alternates count as the same person.
    const ownIds = new Set(
      [employee.empId, ...(employee.alternateEmpIds || [])]
        .filter(Boolean)
        .map((v) => String(v).trim()),
    );
    // Prefer this employee's per-participant attendance dates so a multi-day
    // training only marks the days they actually attended; fall back to the
    // training's full span. `trainingCoversDay` reads that span as the min and
    // max of `trainingDate`, which is what makes a three-day training name
    // itself on all three days rather than only the first two.
    const getTrainingLabelForDay = (dateKey) => {
      const d = parseInLocalTz(dateKey);
      const found = effectiveTrainings.filter((t) =>
        trainingCoversDay(t, d, parseInLocalTz, ownIds),
      );
      if (!found.length) return null;
      // De-duplicate identical training labels on the same day.
      const labels = found.map(
        (t) => `${t.name}${t.iisTransaction ? ` (${t.iisTransaction})` : ''}`,
      );
      return [...new Set(labels)].join(', ');
    };

    /**
     * A training whose dates cover this day but which this employee was never
     * ticked off as attending. The day is NOT a training day — that would claim
     * attendance nobody recorded — but saying so beats a blank row that gives
     * HR no idea the training is even there.
     */
    const getScheduledTrainingForDay = (dateKey) => {
      const d = parseInLocalTz(dateKey);
      const found = effectiveTrainings.filter((t) =>
        trainingScheduledForDay(t, d, parseInLocalTz),
      );
      if (!found.length) return null;
      const labels = found.map(
        (t) => `${t.name}${t.iisTransaction ? ` (${t.iisTransaction})` : ''}`,
      );
      return [...new Set(labels)].join(', ');
    };
    while (current.isBefore(endDate) || current.isSame(endDate, "day")) {
      const dateKey = current.tz(LOCAL_TZ).format("YYYY-MM-DD");
      const dayOfWeek = current.day();
      const isWeekend = dayOfWeek === 6 || dayOfWeek === 0;
      const holidayLabel = holidayMap[dateKey] || "";
      const isHoliday = !!holidayLabel;

      const ids = [employee.empId, ...(employee.alternateEmpIds || [])].filter(Boolean);
      let dayData = null;
      for (const id of ids) {
        if (dtrLogs?.[id]?.[dateKey]) {
          dayData = dtrLogs[id][dateKey];
          break;
        }
      }

      const pickEarliest = (v) =>
        Array.isArray(v)
          ? v
              .slice()
              .sort((a, b) => {
                const da = dayjs(a, ["h:mm A", "HH:mm", "H:mm", "h:mm"], true);
                const db = dayjs(b, ["h:mm A", "HH:mm", "H:mm", "h:mm"], true);
                if (da.isValid() && db.isValid()) return da.isBefore(db) ? -1 : 1;
                return String(a).localeCompare(String(b));
              })[0]
          : v || "";
      const pickLatest = (v) =>
        Array.isArray(v)
          ? v
              .slice()
              .sort((a, b) => {
                const da = dayjs(a, ["h:mm A", "HH:mm", "H:mm", "h:mm"], true);
                const db = dayjs(b, ["h:mm A", "HH:mm", "H:mm", "h:mm"], true);
                if (da.isValid() && db.isValid()) return da.isAfter(db) ? -1 : 1;
                return String(b).localeCompare(String(a));
              })[0]
          : v || "";

      // Helper: robustly parse and format a time string with AM/PM
      const normalizeTimeWithAmPm = (raw, preferred = "AUTO") => {
        if (!raw && raw !== 0) return "";
        const s = String(raw).trim();
        if (!s) return "";

        const hasAmPm = /[ap]\.?m\.?/i.test(s);

        const tryParse = (str) => {
          const fmts = ["h:mm A", "hh:mm A", "h:mma", "h:mmA", "H:mm", "HH:mm", "Hmm", "hmm", "h mm", "h.mm A", "h.mm"];
          for (const f of fmts) {
            const d = dayjs(str, f, true);
            if (d.isValid()) return d;
          }
          const d2 = dayjs(str);
          return d2.isValid() ? d2 : null;
        };

        if (hasAmPm) {
          const parsed = tryParse(s);
          return parsed ? parsed.format("h:mm A") : s;
        }

        let parsed = tryParse(s);
        if (!parsed) {
          const digits = s.replace(/[^0-9]/g, "");
          if (digits.length === 3) {
            parsed = tryParse(digits.replace(/(\d)(\d{2})/, "$1:$2"));
          } else if (digits.length === 4) {
            parsed = tryParse(digits.replace(/(\d{2})(\d{2})/, "$1:$2"));
          }
        }
        if (!parsed) return s;

        const hour = parsed.hour();
        if (preferred === "AM") {
          if (hour >= 12) parsed = parsed.hour(hour % 12);
        } else if (preferred === "PM") {
          if (hour < 12) parsed = parsed.hour(hour + 12);
        }

        return parsed.format("h:mm A");
      };

      // Collect raw candidate punches from all labels and attempt to resolve AM/PM
      const rawCandidates = {
        "Time In": dayData ? (Array.isArray(dayData["Time In"]) ? dayData["Time In"] : [dayData["Time In"]]).filter(Boolean) : [],
        "Break Out": dayData ? (Array.isArray(dayData["Break Out"]) ? dayData["Break Out"] : [dayData["Break Out"]]).filter(Boolean) : [],
        "Break In": dayData ? (Array.isArray(dayData["Break In"]) ? dayData["Break In"] : [dayData["Break In"]]).filter(Boolean) : [],
        "Time Out": dayData ? (Array.isArray(dayData["Time Out"]) ? dayData["Time Out"] : [dayData["Time Out"]]).filter(Boolean) : [],
      };

      // Helper: produce parse variants for a raw time string (try AM/PM and 24h variants)
      const parseVariants = (s) => {
        if (!s && s !== 0) return [];
        const str = String(s).trim();
        if (!str) return [];
        const variants = [];
        const hasAmPm = /[ap]\.?m\.?/i.test(str);

        const tryFmt = (v) => {
          const fmts = ["h:mm A", "hh:mm A", "h:mma", "h:mmA", "H:mm", "HH:mm", "Hmm", "hmm", "h mm", "h.mm A", "h.mm"];
          for (const f of fmts) {
            const d = dayjs(v, f, true);
            if (d.isValid()) return d;
          }
          const d2 = dayjs(v);
          return d2.isValid() ? d2 : null;
        };

        if (hasAmPm) {
          const p = tryFmt(str);
          if (p) variants.push(p);
          return variants;
        }

        // Try as-is (may parse as 24h)
        const p0 = tryFmt(str);
        if (p0) variants.push(p0);

        // Try forcing AM/PM by appending markers
        const am = tryFmt(str + " AM");
        const pm = tryFmt(str + " PM");
        if (am) variants.push(am);
        if (pm) variants.push(pm);

        // normalize unique by hour/min
        const seen = new Set();
        const out = [];
        variants.forEach((d) => {
          const key = `${d.hour()}:${d.minute()}`;
          if (!seen.has(key)) {
            seen.add(key);
            out.push(d);
          }
        });
        return out;
      };

      // Attempt to find an assignment of variants that yields increasing times: In <= BreakOut <= BreakIn <= Out
      const resolveSequence = (candidates) => {
        const labels = ["Time In", "Break Out", "Break In", "Time Out"];
        const choices = labels.map((lbl) => {
          const arr = candidates[lbl] || [];
          // Pick earliest/unique raw per label as fallback if none parsed
          if (!arr.length) return [null];
          // expand variants for each candidate
          const expanded = arr.map((s) => parseVariants(s)).flat().filter(Boolean);
          // if no parsed variants, keep original string parsed loosely
          if (!expanded.length) return arr.map((s) => {
            const p = dayjs(s);
            return p.isValid() ? p : null;
          }).filter(Boolean);
          return expanded;
        });

        // Cartesian product recursion
        const results = [];
        const backtrack = (idx, acc) => {
          if (idx === choices.length) {
            results.push(acc.slice());
            return;
          }
          const opts = choices[idx] || [null];
          for (const o of opts) {
            acc.push(o);
            backtrack(idx + 1, acc);
            acc.pop();
          }
        };
        backtrack(0, []);

        // Evaluate candidates: prefer those where times are increasing and non-null
        for (const cand of results) {
          // cand is array of dayjs or null
          const [inT, out1, in2, outT] = cand;
          if (!inT && !out1 && !in2 && !outT) continue;
          let ok = true;
          const times = [inT, out1, in2, outT].map((d) => (d && d.isValid() ? d : null));
          // if any non-null appear, ensure order
          for (let i = 0; i < times.length - 1; i++) {
            if (times[i] && times[i + 1]) {
              if (!times[i].isSameOrBefore(times[i + 1])) {
                ok = false;
                break;
              }
            }
          }
          if (ok) {
            // return formatted strings
            return labels.reduce((acc, lbl, i) => {
              acc[lbl] = times[i] ? times[i].format("h:mm A") : "";
              return acc;
            }, {});
          }
        }

        // fallback: use previous pickEarliest/pickLatest with normalization
        return {
          "Time In": (candidates["Time In"] && candidates["Time In"][0]) ? normalizeTimeWithAmPm(pickEarliest(candidates["Time In"]), "AM") : "",
          "Break Out": (candidates["Break Out"] && candidates["Break Out"][0]) ? normalizeTimeWithAmPm(pickEarliest(candidates["Break Out"]), "PM") : "",
          "Break In": (candidates["Break In"] && candidates["Break In"][0]) ? normalizeTimeWithAmPm(pickEarliest(candidates["Break In"]), "PM") : "",
          "Time Out": (candidates["Time Out"] && candidates["Time Out"][0]) ? normalizeTimeWithAmPm(pickLatest(candidates["Time Out"]), "PM") : "",
        };
      };

      const resolved = resolveSequence(rawCandidates);
      let timeIn = resolved["Time In"];
      let breakOut = resolved["Break Out"];
      let breakIn = resolved["Break In"];
      let timeOut = resolved["Time Out"];
      // pick overtime values if any (raw)
      const otInRaw = dayData ? pickEarliest(dayData["OT In"]) : "";
      const otOutRaw = dayData ? pickLatest(dayData["OT Out"]) : "";
      const otIn = otInRaw ? normalizeTimeWithAmPm(otInRaw, "PM") : otInRaw;
      const otOut = otOutRaw ? normalizeTimeWithAmPm(otOutRaw, "PM") : otOutRaw;

      // Determine training presence using provided trainings
      const trainingLabel = getTrainingLabelForDay(dateKey) || "";
      const isTraining = Boolean(trainingLabel) && !timeIn && !breakOut && !breakIn && !timeOut;

      // Check if this day is a WFH day
      const isWfh = wfhDays.has(dateKey);

      // An approved leave or offset filed for this day. It explains an absence
      // of punches, so it takes precedence over WFH but yields to an explicit
      // per-day DTR resolution below — that is the more specific HR action.
      const leaveMarker = !isWeekend && !isHoliday ? leaveDays[dateKey] : null;

      // If no normal punches but there are OT punches on weekend, show OT as the day's punches
      let rowStatus = "";
      if (leaveMarker) {
        rowStatus = leaveMarker.short;
      } else if (isWfh && !isWeekend && !isHoliday) {
        rowStatus = "WFH (see attch.)";
      } else if (isWeekend && (otIn || otOut)) {
        // treat as worked day (show OT times)
        timeIn = timeIn || otIn;
        timeOut = timeOut || otOut;
        // mark status as OT to indicate weekend overtime
        rowStatus = "OT";
      }

      if (timeIn && !breakOut) breakOut = normalizeTimeWithAmPm("12:00", "PM");
      if (timeOut && !breakIn) breakIn = normalizeTimeWithAmPm("1:00", "PM");

      // Apply manual entries from "Find Time Record" tool
      const manual = manualEntries[dateKey];
      let isManualEntry = false;
      let isBlankEntry = false;
      let isReplacedTraining = false;
      if (manual?.blank) {
        // Intentional blank override: clear every time field so the row prints
        // empty for the employee to hand-write. Never treat this as an error.
        timeIn = "";
        breakOut = "";
        breakIn = "";
        timeOut = "";
        rowStatus = manual.workStatus || "";
        isManualEntry = true;
        isBlankEntry = true;
        isReplacedTraining = manual.source === "training";
      } else if (manual) {
        if (manual.timeIn) { timeIn = manual.timeIn; isManualEntry = true; }
        if (manual.breakOut) { breakOut = manual.breakOut; isManualEntry = true; }
        if (manual.breakIn) { breakIn = manual.breakIn; isManualEntry = true; }
        if (manual.timeOut) { timeOut = manual.timeOut; isManualEntry = true; }
        if (manual.workStatus) { rowStatus = manual.workStatus; isManualEntry = true; }
      }

      // A manual "Replace with Training" override renders with the same
      // merged, purple training treatment as a naturally-scheduled training
      // so it reads as clearly distinct from an ordinary time record.
      //
      // The label falls back through every source that could name the day: the
      // override's own work status, the training found for the date, and any
      // status already on the row. A row given the training treatment with
      // nothing to print is the failure this guards against — it drew a purple
      // band across the day and said nothing at all.
      const effectiveTrainingLabel = (
        (isReplacedTraining ? manual.workStatus : "") ||
        trainingLabel ||
        (isReplacedTraining ? rowStatus : "") ||
        ""
      ).trim();
      const effectiveIsTraining =
        (isTraining || isReplacedTraining) && !!effectiveTrainingLabel;

      // An approved CTO / offset / leave with no punches accounts for the whole
      // day, so it prints across the day row exactly the way a suspension does
      // ("Suspension: Flexible Work Arrangement"). With punches present the
      // filing still shows, but as a Work Status tag so the times survive.
      const isLeaveDay =
        !!leaveMarker &&
        !effectiveIsTraining &&
        !isBlankEntry &&
        !timeIn &&
        !breakOut &&
        !breakIn &&
        !timeOut;

      rows.push({
        key: dateKey,
        date: current.format("MM/DD/YYYY"),
        timeIn,
        breakOut,
        breakIn,
        timeOut,
        status: rowStatus || "",
        isWeekend,
        weekendLabel: dayOfWeek === 6 ? "Saturday" : "Sunday",
        isHoliday,
        holidayLabel,
        // `isHoliday` stays true so the row keeps its holiday shading and stays
        // out of the undertime tally; only the full-width band is suppressed.
        //
        // Every other banding condition wins over it. Each of those already
        // spans the row on its own, and a row that banded AND spanned the PM
        // pair would emit eight columns' worth of cells into a six-column
        // table — antd renders that as a torn row.
        isPartialSuspension:
          !!partialSuspensionMap[dateKey] &&
          !isWeekend &&
          !isLeaveDay &&
          !effectiveIsTraining,
        pmSuspensionLabel: partialSuspensionMap[dateKey] || "",
        isTraining: effectiveIsTraining,
        trainingLabel: effectiveTrainingLabel,
        isManualEntry,
        isBlankEntry,
        isReplacedTraining,
        leaveMarker,
        isLeaveDay,
        // The training that covers this day even when biometric punches exist —
        // the name still has to be visible, it just cannot take over the row.
        concurrentTrainingLabel: !effectiveIsTraining ? trainingLabel : "",
        // A training scheduled over this day that this employee is not marked
        // as having attended. Only worth saying when nothing else names the day.
        unattendedTrainingLabel:
          !effectiveIsTraining && !trainingLabel
            ? getScheduledTrainingForDay(dateKey) || ""
            : "",
      });

      current = current.add(1, "day");
    }

    // Merge consecutive training rows to reduce redundancy.
    //
    // Only rows that ACTUALLY render the training cell may take part. Every
    // column draws its weekend / holiday / leave banner before it looks at
    // `isTraining`, so a training day that is also one of those never emits a
    // training cell at all. Merging on `isTraining` alone therefore lost the
    // training name outright whenever a span began on such a day: the run
    // started there and took the rowSpan with it, while the working days behind
    // it were marked as continuation rows (`trainingRowSpan === 0`) and drew
    // nothing. A summit running Sunday–Tuesday put its name on the Sunday — the
    // one row that renders "Sunday" instead — and left Monday and Tuesday blank.
    const claimsTrainingCell = (r) =>
      r.isTraining && !r.isWeekend && !r.isHoliday && !r.isLeaveDay;

    let i = 0;
    while (i < rows.length) {
      if (claimsTrainingCell(rows[i])) {
        let j = i + 1;
        while (
          j < rows.length &&
          claimsTrainingCell(rows[j]) &&
          rows[j].trainingLabel === rows[i].trainingLabel
        ) {
          j++;
        }
        const span = j - i;
        if (span > 1) {
          rows[i].trainingRowSpan = span;
          rows[i].mergedDateLabel = `${rows[i].date} - ${rows[j - 1].date}`;
          for (let k = i + 1; k < j; k++) {
            rows[k].trainingRowSpan = 0;
          }
        } else {
          rows[i].trainingRowSpan = 1;
          rows[i].mergedDateLabel = rows[i].date;
        }
        i = j;
      } else {
        i++;
      }
    }

    setTableData(rows);
    };
    buildRows();
    // `trainings` was missing here. It arrives from a separate fetch in
    // DTRProcess, so the modal frequently built its rows BEFORE the trainings
    // landed and then never rebuilt them — the training day rendered as an
    // ordinary empty row, and whether the name appeared came down to which
    // request happened to answer first.
  }, [employee, dtrLogs, selectedRecord, holidaysPH, manualEntries, effectiveTrainings]);

  const columns = [
    {
      title: "Date",
      dataIndex: "date",
      key: "date",
      width: 90,
      align: "center",
      // Keep Date unmerged: always render per-day to match requirement
      render: (text) => text,
    },
    {
      title: "AM",
      align: "center",
      children: [
        {
          title: "Time In",
          dataIndex: "timeIn",
          align: "center",
          key: "timeIn",
          width: 70,
          render: (text, record) => {
            if (record.isWeekend) {
              return {
                children: record.weekendLabel,
                props: {
                  colSpan: 5,
                  style: { textAlign: "center" },
                  className: "weekend-cell",
                },
              };
            }
            // A partial suspension covered the afternoon only, so it does not
            // claim the row — the AM cells below render normally and the PM
            // pair carries the label.
            if (record.isHoliday && !record.isPartialSuspension) {
              return {
                children: record.holidayLabel,
                props: {
                  colSpan: 5,
                  style: {
                    textAlign: "center",
                  },
                  className: "holiday-cell",
                },
              };
            }
            // Same treatment as a suspension: one label across the day row.
            if (record.isLeaveDay) {
              const m = record.leaveMarker;
              return {
                children: (
                  <span>
                    {m.short}
                    {m.halfDay ? " ½" : ""}
                    {m.label && m.label !== m.short ? `: ${m.label}` : ""}
                    {!m.withPay ? " (without pay)" : ""}
                  </span>
                ),
                props: {
                  colSpan: 5,
                  style: { textAlign: "center" },
                  className:
                    m.kind === "offset" ? "leave-cell leave-cell--offset" : "leave-cell",
                },
              };
            }
            if (record.isTraining) {
              if (record.trainingRowSpan === 0) {
                return { children: null, props: { rowSpan: 0 } };
              }
              return {
                children: record.isReplacedTraining ? (
                  <span className="training-cell-replaced-label">
                    <SwapOutlined /> {record.trainingLabel}
                  </span>
                ) : (
                  record.trainingLabel
                ),
                props: {
                  colSpan: 5,
                  rowSpan: record.trainingRowSpan || 1,
                  style: {
                    textAlign: "center",
                  },
                  className: record.isReplacedTraining
                    ? "training-cell training-cell--replaced"
                    : "training-cell",
                },
              };
            }
            if (record.isManualEntry && manualEntries[record.key]?.timeIn) {
              return <span className="manual-entry-value">{text}</span>;
            }
            return text;
          },
        },
        {
          title: "Break Out",
          dataIndex: "breakOut",
          key: "breakOut",
          align: "center",
          width: 70,
          render: (_, record) => {
            if ((record.isWeekend || record.isHoliday || record.isLeaveDay) && !record.isPartialSuspension) return { children: null, props: { colSpan: 0 } };
            if (record.isTraining) return record.trainingRowSpan === 0 ? { children: null, props: { rowSpan: 0 } } : { children: null, props: { colSpan: 0 } };
            if (record.isManualEntry && manualEntries[record.key]?.breakOut) {
              return <span className="manual-entry-value">{record.breakOut}</span>;
            }
            return record.breakOut;
          },
        },
      ],
    },
    {
      title: "PM",
      children: [
        {
          title: "Break In",
          dataIndex: "breakIn",
          key: "breakIn",
          align: "center",
          width: 70,
          render: (_, record) => {
            if (record.isPartialSuspension) {
              return {
                children: record.pmSuspensionLabel,
                props: {
                  colSpan: 2,
                  style: { textAlign: "center" },
                  className: "holiday-cell",
                },
              };
            }
            if (record.isWeekend || record.isHoliday || record.isLeaveDay) return { children: null, props: { colSpan: 0 } };
            if (record.isTraining) return record.trainingRowSpan === 0 ? { children: null, props: { rowSpan: 0 } } : { children: null, props: { colSpan: 0 } };
            if (record.isManualEntry && manualEntries[record.key]?.breakIn) {
              return <span className="manual-entry-value">{record.breakIn}</span>;
            }
            return record.breakIn;
          },
        },
        {
          title: "Time Out",
          dataIndex: "timeOut",
          key: "timeOut",
          align: "center",
          width: 70,
          render: (_, record) => {
            if (record.isPartialSuspension) return { children: null, props: { colSpan: 0 } };
            if (record.isWeekend || record.isHoliday || record.isLeaveDay) return { children: null, props: { colSpan: 0 } };
            if (record.isTraining) return record.trainingRowSpan === 0 ? { children: null, props: { rowSpan: 0 } } : { children: null, props: { colSpan: 0 } };
            if (record.isManualEntry && manualEntries[record.key]?.timeOut) {
              return <span className="manual-entry-value">{record.timeOut}</span>;
            }
            return record.timeOut;
          },
        },
      ],
    },
    {
      title: "Work Status",
      dataIndex: "status",
      key: "status",
      align: "center",
      width: 120,
      render: (_, record) => {
        // A partial suspension keeps its Work Status cell: the PM label says
        // "from when", this says WHICH suspension — the same information the
        // printed form carries down to its Remarks line.
        if (record.isPartialSuspension) {
          return (
            <Tooltip title={record.holidayLabel}>
              <span className="vdtr-status-clamp">{record.holidayLabel}</span>
            </Tooltip>
          );
        }
        if (
          record.isWeekend ||
          record.isHoliday ||
          record.isTraining ||
          record.isLeaveDay
        ) {
          return { children: null, props: { colSpan: 0 } };
        }
        if (record.status === "WFH (see attch.)") {
          return <Tag color="blue" style={{ fontSize: 10 }}>WFH (see attch.)</Tag>;
        }

        // An approved leave / offset. The tag carries the short code so the
        // column stays scannable; the full type and slip number are on hover.
        if (record.leaveMarker) {
          const m = record.leaveMarker;
          return (
            <Tooltip
              title={
                <>
                  <div>{m.label}</div>
                  {m.halfDay ? <div>Half day</div> : null}
                  {!m.withPay ? <div>Without pay</div> : null}
                </>
              }
            >
              <Tag
                color={m.kind === "offset" ? "purple" : "cyan"}
                style={{ fontSize: 10 }}
              >
                {m.short}
                {m.halfDay ? " ½" : ""}
              </Tag>
            </Tooltip>
          );
        }

        // A free-text marker typed by HR — an RSO authority reads as a whole
        // sentence ("… (RSO No. 204)"). It used to overflow a 130px column and
        // effectively disappear, so it is clamped with the full text on hover.
        if (record.status && record.status.length > 18) {
          return (
            <Tooltip title={record.status}>
              <span className="vdtr-status-clamp">{record.status}</span>
            </Tooltip>
          );
        }
        // Confirmed training attendance on a day that still shows biometric
        // times (isTraining is false above precisely because punches exist) —
        // offer HR the option to replace this day's record with the training.
        // Hidden once already replaced (isManualEntry) to avoid a redundant re-prompt.
        const confirmedTraining =
          !record.isManualEntry && getConfirmedTrainingForDay(record.key);
        return (
          <>
            <div>{record.status}</div>
            {/* A training that covers a day which still carries punches. The
                name has to be visible here — it cannot take over the row the
                way a punch-free training day does. */}
            {record.concurrentTrainingLabel && (
              <Tooltip title={record.concurrentTrainingLabel}>
                <Tag color="purple" style={{ fontSize: 10, whiteSpace: "normal" }}>
                  {record.concurrentTrainingLabel}
                </Tag>
              </Tooltip>
            )}
            {/* A training runs over this day but this employee is not recorded
                as having attended it, so the day cannot be claimed as a
                training. Naming it is the difference between "there is no
                training" and "nobody ticked this person off for it". */}
            {record.unattendedTrainingLabel && (
              <Tooltip
                title={`${record.unattendedTrainingLabel} — scheduled over this day, but this employee has no recorded attendance for it. Confirm attendance in Employees › Trainings if they were present.`}
              >
                <Tag style={{ fontSize: 10, whiteSpace: "normal" }}>
                  Training — attendance not recorded
                </Tag>
              </Tooltip>
            )}
            {confirmedTraining && (
              <Tooltip title={`Confirmed training: ${confirmedTraining}`}>
                <Button
                  size="small"
                  type="link"
                  style={{ padding: 0, height: "auto", fontSize: 11, whiteSpace: "normal" }}
                  disabled={readOnly && isDemoActive && isDemoUser}
                  onClick={() => handleReplaceWithTraining(record.key)}
                >
                  Replace with Training
                </Button>
              </Tooltip>
            )}
          </>
        );
      },
    },
    // Reminder column removed: single consolidated button is provided above the table.
  ];

  const handlePreviewForm48 = async () => {
    setPreviewForm48Loading(true);
    try {
      // Merge manual entries into dtrLogs for PDF generation
      let mergedLogs = dtrLogs;
      if (Object.keys(manualEntries).length > 0) {
        mergedLogs = JSON.parse(JSON.stringify(dtrLogs || {}));
        const empId = employee.empId;
        if (!mergedLogs[empId]) mergedLogs[empId] = {};
        for (const [dateKey, entry] of Object.entries(manualEntries)) {
          if (!mergedLogs[empId][dateKey]) mergedLogs[empId][dateKey] = {};
          if (entry.timeIn) mergedLogs[empId][dateKey]["Time In"] = entry.timeIn;
          if (entry.breakOut) mergedLogs[empId][dateKey]["Break Out"] = entry.breakOut;
          if (entry.breakIn) mergedLogs[empId][dateKey]["Break In"] = entry.breakIn;
          if (entry.timeOut) mergedLogs[empId][dateKey]["Time Out"] = entry.timeOut;
        }
      }
      await Promise.resolve(
        generateDTRPdf({ employee, dtrDays, dtrLogs: mergedLogs, selectedRecord })
      );
    } finally {
      setPreviewForm48Loading(false);
    }
  };

  const handleSaveToTray = async () => {
    if (!onSaveToTray) return;
    setSaveToTrayLoading(true);
    try {
      // Merge manual entries into dtrLogs so filled time records are included in the tray
      let mergedLogs = dtrLogs;
      if (Object.keys(manualEntries).length > 0) {
        mergedLogs = JSON.parse(JSON.stringify(dtrLogs || {}));
        const empId = employee.empId;
        if (!mergedLogs[empId]) mergedLogs[empId] = {};
        for (const [dateKey, entry] of Object.entries(manualEntries)) {
          if (!mergedLogs[empId][dateKey]) mergedLogs[empId][dateKey] = {};
          if (entry.timeIn) mergedLogs[empId][dateKey]["Time In"] = entry.timeIn;
          if (entry.breakOut) mergedLogs[empId][dateKey]["Break Out"] = entry.breakOut;
          if (entry.breakIn) mergedLogs[empId][dateKey]["Break In"] = entry.breakIn;
          if (entry.timeOut) mergedLogs[empId][dateKey]["Time Out"] = entry.timeOut;
        }
      }
      await Promise.resolve(onSaveToTray(employee, mergedLogs));
      swalSuccess("DTR has been added to the Printer Tray!");
    } finally {
      setSaveToTrayLoading(false);
    }
  };

  const getMissingDates = () => {
    // Derive dates with missing time parts (non-weekend/holiday/training)
    return (tableData || [])
      .filter(
        (r) => !r.isWeekend && !r.isHoliday && !r.isTraining && !r.isBlankEntry && (
          !r.timeIn || !r.breakOut || !r.breakIn || !r.timeOut
        )
      )
      .map((r) => {
        const toIso = (rec) => {
          if (rec.key) return rec.key;
          try {
            const [mm, dd, yyyy] = String(rec.date).split('/');
            return `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
          } catch {
            return rec.date;
          }
        };

        const missing = [];
        if (!r.timeIn) missing.push('Time In');
        if (!r.breakOut) missing.push('Break Out');
        if (!r.breakIn) missing.push('Break In');
        if (!r.timeOut) missing.push('Time Out');

        return { date: toIso(r), display: r.date, missing };
      });
  };

  const handleSendAllMissing = async () => {
    const hasEmail = Array.isArray(employee.emails) && employee.emails.length > 0;
    if (!hasEmail) {
      swalWarning("Employee has no email inputted yet.");
      return;
    }
    const missingDates = getMissingDates();
    if (!missingDates.length) {
      swalInfo("No missing time records for this cut-off.");
      return;
    }

    const start = dayjs(selectedRecord.DTR_Cut_Off.start).format("MMM D, YYYY");
    const end = dayjs(selectedRecord.DTR_Cut_Off.end).format("MMM D, YYYY");
    const periodLabel = `${start} - ${end}`;

    const previewItems = missingDates.slice(0,15).map(d => {
      const label = dayjs(d.date).isValid() ? dayjs(d.date).format('MMMM D, YYYY') : d.date;
      const detail = d.missing && d.missing.length ? ` (Missing: ${d.missing.join(', ')})` : '';
      return `<li>${label}${detail}</li>`;
    }).join('');
    const moreText = missingDates.length > 15 ? `<div style="margin-top:6px;color:#888">+ ${missingDates.length - 15} more…</div>` : '';
    // NOTE: this preview is built but never displayed — swalConfirm() has no
    // `html` parameter, so the dialog below shows only its title. Left in place
    // rather than deleted; wiring it up needs swalHelper.swalConfirm to accept
    // and forward `html`.
    const _htmlContent = `
      <p>This will send an email to <strong>${employee.emails[0]}</strong> listing all days with no time records for <strong>${periodLabel}</strong>.</p>
      <div style="margin-top:8px;padding:12px;background:#fafafa;border:1px solid #eee;border-radius:6px;text-align:left">
        <div style="font-weight:600;margin-bottom:6px">Preview (first 15 days shown)</div>
        <ul style="margin:0;padding-left:18px">${previewItems}</ul>
        ${moreText}
      </div>`;

    const result = await swalConfirm({
      title: "Send Reminder for All Missing Days",
      icon: "question",
      confirmText: "Send Reminder",
    });
    if (!result.isConfirmed) return;

    try {
      await axiosInstance.post('/notifications/no-time-record/bulk', {
        employeeId: employee.empId,
        email: employee.emails[0],
        name: employee.name,
        dates: missingDates,
        periodLabel,
      });
      swalSuccess("Bulk reminder sent");
    } catch (e) {
      swalError("Failed to send bulk reminder");
    }
  };

  // NOTE: not currently wired to any control in this component's JSX. Kept
  // because the bulk equivalent above is wired; this is the per-row variant.
  const _handleSendReminder = async (row) => {
    const hasEmail = Array.isArray(employee.emails) && employee.emails.length > 0;
    if (!hasEmail) {
      swalWarning("Employee has no email inputted yet.");
      return;
    }
    const dateStr = row?.key || row?.date; // key is YYYY-MM-DD; date is MM/DD/YYYY (display)
    const displayDate = row?.date || dateStr;
    const name = employee.name || "Employee";
    const empId = employee.empId;
    const missing = [];
    if (!row.timeIn) missing.push('Time In');
    if (!row.breakOut) missing.push('Break Out');
    if (!row.breakIn) missing.push('Break In');
    if (!row.timeOut) missing.push('Time Out');

    const result = await swalConfirm({
      title: "Send No Time Record Reminder",
      text: `Send reminder to ${employee.emails[0]} for ${displayDate}?\n\nMissing: ${missing.length ? missing.join(', ') : 'No time entries recorded'}`,
      icon: "question",
      confirmText: "Send Reminder",
    });
    if (!result.isConfirmed) return;

    try {
      await axiosInstance.post("/notifications/no-time-record", {
        employeeId: empId,
        email: employee.emails[0],
        name,
        date: dateStr,
        missing,
      });
      swalSuccess("Reminder sent");
    } catch (e) {
      swalError("Failed to send reminder");
    }
  };

  // ── Find Time Record handlers ──
  const availableDatesForManual = React.useMemo(() => {
    return (tableData || [])
      .filter((r) => !r.isWeekend && !r.isHoliday && !r.isTraining)
      .map((r) => {
        const isMissing = !r.timeIn || !r.breakOut || !r.breakIn || !r.timeOut;
        const hasBio = (biometricResults[r.key] || []).length > 0;
        let suffix = "";
        if (isMissing && hasBio) suffix = " ✦ found in DTR Data";
        else if (isMissing) suffix = " (missing)";
        return {
          label: `${r.date}${suffix}`,
          value: r.key,
        };
      });
  }, [tableData, biometricResults]);

  const openFindTimeModal = async () => {
    setFindSelectedDate(null);
    setFindTimeIn(null);
    setFindBreakOut(null);
    setFindBreakIn(null);
    setFindTimeOut(null);
    setFindTimeModalOpen(true);

    // Search biometric data for this employee across all DTR Data
    try {
      setBiometricSearchLoading(true);
      const s = startDate.format("YYYY-MM-DD");
      const e = endDate.format("YYYY-MM-DD");
      const res = await axiosInstance.get("/dtr-resolutions/search-biometric", {
        params: { empId: employee.empId, startDate: s, endDate: e },
      });
      if (res.data?.success) {
        setBiometricResults(res.data.data || {});
      }
    } catch {
      // silent fail
    } finally {
      setBiometricSearchLoading(false);
    }
  };

  // Populate the Find Time Record form from biometric search results, falling
  // back to whatever is already showing in the main table. Shared by the
  // initial date pick and by "Revert Replace" (once a resolution is removed,
  // the day falls back to this same source).
  const populateFindFieldsFromSource = (dateKey) => {
    const bioPunches = biometricResults[dateKey] || [];
    if (bioPunches.length > 0) {
      const mapped = mapTimeRecordsToDtrFields({ records: bioPunches });
      setFindTimeIn(mapped.timeIn ? dayjs(mapped.timeIn, "h:mm A") : null);
      setFindBreakOut(mapped.breakOut ? dayjs(mapped.breakOut, "h:mm A") : null);
      setFindBreakIn(mapped.breakIn ? dayjs(mapped.breakIn, "h:mm A") : null);
      setFindTimeOut(mapped.timeOut ? dayjs(mapped.timeOut, "h:mm A") : null);
      setFindWorkStatus("");
    } else {
      // Pre-populate from existing table data
      const row = (tableData || []).find((r) => r.key === dateKey);
      setFindTimeIn(row?.timeIn ? dayjs(row.timeIn, "h:mm A") : null);
      setFindBreakOut(row?.breakOut ? dayjs(row.breakOut, "h:mm A") : null);
      setFindBreakIn(row?.breakIn ? dayjs(row.breakIn, "h:mm A") : null);
      setFindTimeOut(row?.timeOut ? dayjs(row.timeOut, "h:mm A") : null);
      setFindWorkStatus("");
    }
  };

  const handleSelectDateForFind = (dateKey) => {
    setFindSelectedDate(dateKey);
    const existing = manualEntries[dateKey];
    if (existing) {
      setFindTimeIn(existing.timeIn ? dayjs(existing.timeIn, "h:mm A") : null);
      setFindBreakOut(existing.breakOut ? dayjs(existing.breakOut, "h:mm A") : null);
      setFindBreakIn(existing.breakIn ? dayjs(existing.breakIn, "h:mm A") : null);
      setFindTimeOut(existing.timeOut ? dayjs(existing.timeOut, "h:mm A") : null);
      setFindWorkStatus(existing.workStatus || "");
      return;
    }

    populateFindFieldsFromSource(dateKey);
  };

  // Strict "confirmed attendance" check for a given date — unlike the lenient
  // training-label logic used elsewhere in this file for display purposes
  // (which falls back to the training's scheduled date range when no
  // per-participant attendanceDates are recorded), this ONLY returns a label
  // when the employee's exact attendanceDates includes this day. This gates
  // the "Replace with Training" action so a training that was merely
  // scheduled — but not confirmed attended — never triggers a replacement.
  const getConfirmedTrainingForDay = (dateKey) => {
    if (!dateKey) return null;
    const d = parseInLocalTz(dateKey);
    if (!d.isValid()) return null;
    const ids = new Set(
      [employee?.empId, ...(employee?.alternateEmpIds || [])]
        .filter(Boolean)
        .map((v) => String(v).trim())
    );
    const found = effectiveTrainings.find((t) => {
      const participant = (t.participants || []).find((p) =>
        ids.has(String(p?.empId || "").trim())
      );
      if (!participant?.attendanceDates?.length) return false;
      return participant.attendanceDates.some((ad) =>
        parseInLocalTz(ad).isSame(d, "day")
      );
    });
    if (!found) return null;
    return `${found.name}${found.iisTransaction ? ` (${found.iisTransaction})` : ""}`;
  };

  // `dateKeyOverride` lets this be called directly from a table row (any day)
  // as well as from the Find Time Record modal (defaults to its selected date).
  const handleReplaceWithTraining = async (dateKeyOverride) => {
    const dateKey = dateKeyOverride || findSelectedDate;
    if (!dateKey) return;
    const trainingLabel = getConfirmedTrainingForDay(dateKey);
    if (!trainingLabel) return;

    const result = await swalConfirm({
      title: "Replace time record with training?",
      text: `This will replace ${dayjs(dateKey).format(
        "MM/DD/YYYY"
      )}'s time record with "${trainingLabel}". Any biometric/time entries for this day will no longer show on the generated DTR form. This does not affect any other date.`,
      icon: "question",
      confirmText: "Yes, replace",
      cancelText: "Cancel",
    });
    if (!result?.isConfirmed) return;

    try {
      const res = await axiosInstance.post("/dtr-resolutions", {
        empId: employee.empId,
        recordId: selectedRecord._id,
        dateKey,
        workStatus: trainingLabel,
        // `blank: true` is what actually clears the day's time fields in the
        // render merge below (buildRows), regardless of what biometric times
        // were originally logged — empty-string fields alone are falsy and
        // would NOT override truthy pre-existing values.
        blank: true,
        source: "training",
      });
      setManualEntries((prev) => ({
        ...prev,
        [dateKey]: {
          timeIn: "",
          breakOut: "",
          breakIn: "",
          timeOut: "",
          workStatus: trainingLabel,
          blank: true,
          source: "training",
          // Kept so "Revert Replace" in this same session can delete it on the
          // server; without it the revert only cleared the screen.
          _id: res.data?.data?._id,
        },
      }));
      // If the Find Time Record modal has this same date open, reflect the
      // replacement in its form fields too.
      if (dateKey === findSelectedDate) {
        setFindTimeIn(null);
        setFindBreakOut(null);
        setFindBreakIn(null);
        setFindTimeOut(null);
        setFindWorkStatus(trainingLabel);
      }
      swalSuccess(
        `${dayjs(dateKey).format("MM/DD/YYYY")} replaced with training record.`
      );
    } catch {
      swalError("Failed to replace time record with training.");
    }
  };

  const handleSaveFindTime = async () => {
    if (!findSelectedDate || findSaving) return;
    const entry = {};
    if (findTimeIn?.isValid()) entry.timeIn = findTimeIn.format("h:mm A");
    if (findBreakOut?.isValid()) entry.breakOut = findBreakOut.format("h:mm A");
    if (findBreakIn?.isValid()) entry.breakIn = findBreakIn.format("h:mm A");
    if (findTimeOut?.isValid()) entry.timeOut = findTimeOut.format("h:mm A");
    const workStatusVal = findWorkStatus?.trim() || "";

    // The punches entered must run forward through the day. A slip such as a
    // Time Out of 5:00 AM used to save silently and turn the whole day into a
    // shortfall (or an absence) on the DTR and in payroll.
    const order = [
      ["Time In", findTimeIn],
      ["Break Out", findBreakOut],
      ["Break In", findBreakIn],
      ["Time Out", findTimeOut],
    ].filter(([, v]) => v?.isValid());
    for (let i = 1; i < order.length; i++) {
      const [prevLabel, prev] = order[i - 1];
      const [label, cur] = order[i];
      const mins = (d) => d.hour() * 60 + d.minute();
      if (mins(cur) <= mins(prev)) {
        swalWarning(
          `${label} (${cur.format("h:mm A")}) must be later than ${prevLabel} (${prev.format("h:mm A")}). Check AM / PM.`
        );
        return;
      }
    }

    // Nothing entered: offer to intentionally leave the day BLANK so the
    // employee can hand-write their time on the printed DTR form. This is a
    // deliberate override — not an error — and is never auto-filled.
    let blank = false;
    if (Object.keys(entry).length === 0 && !workStatusVal) {
      const result = await swalConfirm({
        title: "Leave this day blank?",
        text: `No time values were entered for ${dayjs(findSelectedDate).format(
          "MM/DD/YYYY"
        )}. Keep it blank on the generated DTR form for the employee to fill in by hand?`,
        icon: "question",
        confirmText: "Yes, leave blank",
        cancelText: "Cancel",
      });
      if (!result?.isConfirmed) return;
      blank = true;
    }

    // Source: "biometric" only when the saved times are exactly the punches
    // found in the uploaded DTR Data. Any time HR typed or changed is a manual
    // correction — payroll reports the two apart, so labelling an edit
    // "biometric" (as it used to whenever punches merely existed that day)
    // hid it as a Flash Fill.
    const bio = resolvePunchesForDate(biometricResults[findSelectedDate] || []);
    const matchesBiometric =
      !!bio &&
      ["timeIn", "breakOut", "breakIn", "timeOut"].every((k) => (bio[k] || "") === (entry[k] || ""));
    const source = !blank && matchesBiometric ? "biometric" : "manual";

    // Save to backend
    setFindSaving(true);
    try {
      const res = await axiosInstance.post("/dtr-resolutions", {
        empId: employee.empId,
        recordId: selectedRecord._id,
        dateKey: findSelectedDate,
        ...entry,
        workStatus: workStatusVal,
        blank,
        source,
      });
      setManualEntries((prev) => ({
        ...prev,
        // `_id` is what "Remove" needs to delete it on the server later.
        [findSelectedDate]: { ...entry, workStatus: workStatusVal, blank, source, _id: res.data?.data?._id },
      }));
      swalSuccess(
        blank
          ? `${dayjs(findSelectedDate).format(
              "MM/DD/YYYY"
            )} will be left blank for manual entry.`
          : `Time record saved for ${dayjs(findSelectedDate).format("MM/DD/YYYY")}`
      );
      setFindTimeModalOpen(false);
    } catch (err) {
      swalError(err?.response?.data?.message || "Failed to save time record");
    } finally {
      setFindSaving(false);
    }
  };

  /**
   * Delete a saved entry on the server, then from the screen. Returns whether
   * it was removed. The entry is only dropped locally once the server has
   * deleted it — removing it from the screen after a failed delete made it
   * look gone while it still applied to the DTR and payroll, and it came back
   * the next time the modal opened.
   */
  const handleRemoveManualEntry = async (dateKey) => {
    let id = manualEntries[dateKey]?._id;
    try {
      if (!id) {
        // Saved before its id was kept: look it up rather than skip the delete.
        const res = await axiosInstance.get("/dtr-resolutions", {
          params: { empId: employee.empId, recordId: selectedRecord._id },
        });
        id = res.data?.data?.[dateKey]?._id;
      }
      if (id) await axiosInstance.delete(`/dtr-resolutions/${id}`);
    } catch (err) {
      // 404: already gone on the server, so dropping it here is correct.
      if (err?.response?.status !== 404) {
        swalError(err?.response?.data?.message || "Failed to remove the time record. It is still saved.");
        return false;
      }
    }
    setManualEntries((prev) => {
      const next = { ...prev };
      delete next[dateKey];
      return next;
    });
    return true;
  };

  // Undo a "Replace with Training" override for exactly one employee + one
  // date: deletes that day's saved resolution so the row falls back to
  // whatever biometric/manual time record existed before the replacement.
  // Never touches any other date or any other employee's records.
  const handleRevertReplace = async (dateKey) => {
    if (!dateKey) return;
    const entry = manualEntries[dateKey];
    if (!entry || entry.source !== "training") return;

    const result = await swalConfirm({
      title: "Revert this replacement?",
      text: `This restores ${dayjs(dateKey).format(
        "MM/DD/YYYY"
      )}'s original time record and removes the training override. Only this date for this employee is affected.`,
      icon: "question",
      confirmText: "Yes, revert",
      cancelText: "Cancel",
    });
    if (!result?.isConfirmed) return;

    if (!(await handleRemoveManualEntry(dateKey))) return;
    if (dateKey === findSelectedDate) {
      populateFindFieldsFromSource(dateKey);
    }
    swalSuccess(`${dayjs(dateKey).format("MM/DD/YYYY")} reverted to its original time record.`);
  };

  // ── Fill All Time Records handler ──
  // Delegates to the canonical mapTimeRecordsToDtrFields() mapper (same one
  // used by "Find Time Record" pre-population below) instead of re-deriving
  // C/In vs Break Out vs Break In from punch position/count — that approach
  // couldn't recognize actual Break Out/Break In states at all and silently
  // mis-plotted duplicate check-in/out punches as breaks.
  const resolvePunchesForDate = (bioPunches) => {
    const mapped = mapTimeRecordsToDtrFields({ records: bioPunches });
    const entry = {};
    if (mapped.timeIn) entry.timeIn = mapped.timeIn;
    if (mapped.breakOut) entry.breakOut = mapped.breakOut;
    if (mapped.breakIn) entry.breakIn = mapped.breakIn;
    if (mapped.timeOut) entry.timeOut = mapped.timeOut;
    return Object.keys(entry).length > 0 ? entry : null;
  };

  const handleFillAllTimeRecords = async () => {
    if (!employee?.empId || !selectedRecord?._id) return;

    setFillAllLoading(true);
    try {
      // 1. Search biometric data
      const s = startDate.format("YYYY-MM-DD");
      const e = endDate.format("YYYY-MM-DD");
      const bioRes = await axiosInstance.get("/dtr-resolutions/search-biometric", {
        params: { empId: employee.empId, startDate: s, endDate: e },
      });
      const bioData = bioRes.data?.success ? (bioRes.data.data || {}) : {};
      setBiometricResults(bioData);

      // 2. Find missing dates (not weekend/holiday/training, and has at least one missing time field, and not already resolved)
      const missingRows = (tableData || []).filter(
        (r) =>
          !r.isWeekend &&
          !r.isHoliday &&
          !r.isTraining &&
          (!r.timeIn || !r.breakOut || !r.breakIn || !r.timeOut) &&
          !manualEntries[r.key]
      );

      // 3. For each missing date that has biometric data, resolve time punches
      const entriesToSave = [];
      for (const row of missingRows) {
        const bioPunches = bioData[row.key];
        if (!bioPunches || bioPunches.length === 0) continue;

        const resolved = resolvePunchesForDate(bioPunches);
        if (resolved) {
          entriesToSave.push({ dateKey: row.key, ...resolved, source: "biometric" });
        }
      }

      if (entriesToSave.length === 0) {
        swalInfo("No biometric data found in DTR Data for any of the missing dates.");
        return;
      }

      // 4. Bulk save via API
      const saveRes = await axiosInstance.post("/dtr-resolutions/bulk", {
        empId: employee.empId,
        recordId: selectedRecord._id,
        entries: entriesToSave,
      });

      if (saveRes.data?.success) {
        // The bulk endpoint answers with the punches it wrote and does not echo
        // `workStatus` or `blank`. Replacing the whole map with that answer
        // therefore erased those fields for every OTHER day — a day already
        // replaced with a training lost its name the moment Fill Time Records
        // was used. Merge instead, so a fill only changes the days it filled.
        const savedEntries = saveRes.data.data || {};
        setManualEntries((prev) => {
          const next = { ...prev };
          for (const [dateKey, r] of Object.entries(savedEntries)) {
            next[dateKey] = {
              ...(prev[dateKey] || {}),
              ...r,
              workStatus: r.workStatus ?? prev[dateKey]?.workStatus ?? "",
              blank: r.blank ?? prev[dateKey]?.blank ?? false,
            };
          }
          return next;
        });
        const totalMissing = missingRows.length;
        // What the server actually wrote: a day whose scan was out of order
        // is skipped there and named here, to be fixed by hand.
        const skipped = saveRes.data.skipped || [];
        const filled = saveRes.data.count ?? entriesToSave.length;
        const notFound = totalMissing - entriesToSave.length;
        const message =
          `Filled ${filled} time record${filled !== 1 ? "s" : ""} from DTR Data.` +
          (notFound > 0 ? ` ${notFound} date${notFound !== 1 ? "s" : ""} had no biometric data.` : "") +
          (skipped.length
            ? ` Skipped ${skipped.map((s) => dayjs(s.dateKey).format("MM/DD")).join(", ")}: the scan's times are out of order — use Find Time Record to enter them.`
            : "");
        (skipped.length ? swalWarning : swalSuccess)(message);
      }
    } catch (err) {
      swalError(err?.response?.data?.message || "Failed to fill time records.");
    } finally {
      setFillAllLoading(false);
    }
  };

  const manualEntryCount = Object.keys(manualEntries).length;

  if (!employee || !selectedRecord) return null;

  return (
    <Modal
      title={
        <Space size={8} align="center">
          <UserOutlined />
          <span style={{ fontWeight: 600 }}>View Daily Time Record</span>
        </Space>
      }
      open={visible}
      onCancel={onClose}
      footer={null}
      width={850}
      // Pulled up from antd's default 100px so the extra height goes to the
      // table rather than to margin above the dialog.
      style={{ top: 20 }}
      // The dialog opens with a zoom transform, so a measurement taken while it
      // is still animating reads a position the table will not end up at. This
      // re-measures once the animation has settled.
      afterOpenChange={(isOpen) => {
        if (isOpen) measureTableHeight();
      }}
      className="view-dtr-modal"
    >
      <Descriptions
        size="small"
        column={2}
        colon={false}
        style={{ marginBottom: 12 }}
        labelStyle={{ width: 150, color: "var(--app-muted-text-color, #595959)" }}
        contentStyle={{ fontWeight: 600 }}
        items={[
          {
            key: "name",
            label: (
              <Space size={6}>
                <UserOutlined /> Employee
              </Space>
            ),
            children: employee.name || "—",
          },
          {
            key: "empId",
            label: (
              <Space size={6}>
                <IdcardOutlined /> Employee ID
              </Space>
            ),
            children: employee.empId || "—",
          },
          {
            key: "empNo",
            label: (
              <Space size={6}>
                <IdcardOutlined /> Employee No.
              </Space>
            ),
            children: employee.empNo || "—",
          },
          {
            key: "empType",
            label: (
              <Space size={6}>
                <IdcardOutlined /> Type
              </Space>
            ),
            children: employee.empType ? (
              <Tag color="geekblue" className="emp-type-tag">
                {employee.empType}
              </Tag>
            ) : (
              "—"
            ),
          },
          {
            key: "division",
            label: (
              <Space size={6}>
                <ApartmentOutlined /> Division / Section
              </Space>
            ),
            span: 2,
            children: (
              <span style={{ fontWeight: 500 }}>
                {employee.division || "—"}
                {employee.sectionOrUnit ? ` | ${employee.sectionOrUnit}` : ""}
              </span>
            ),
          },
          {
            key: "cutoff",
            label: (
              <Space size={6}>
                <CalendarOutlined /> Cut-off
              </Space>
            ),
            span: 2,
            children: <span style={{ fontWeight: 600 }}>{dateRangeStr}</span>,
          },
        ]}
      />

      <div className="viewdtr-toolbar">
        {/* ── Tools Group ── */}
        <div className="viewdtr-toolbar-group">
          <span className="viewdtr-toolbar-label"><ToolOutlined /> Tools</span>
          <Space size={6} wrap>
            <Tooltip title="Search uploaded DTR Data for missing time records">
              <Button
                size="small"
                icon={<SearchOutlined />}
                onClick={openFindTimeModal}
              >
                {manualEntryCount > 0 && (
                  <Tag color="green" style={{ marginLeft: 4, fontSize: 10 }}>{manualEntryCount}</Tag>
                )}
              </Button>
            </Tooltip>
            <Tooltip title="Auto-fill all missing time records from uploaded DTR Data">
              <Button
                size="small"
                icon={<ThunderboltOutlined />}
                onClick={handleFillAllTimeRecords}
                loading={fillAllLoading}
                disabled={readOnly && isDemoActive && isDemoUser}
              />
            </Tooltip>
            {!shouldHideInDemo('ui.notifications.quickSend') && (
              Array.isArray(employee.emails) && employee.emails.length > 0 ? (
                <Tooltip title="Send one email listing all days with no time records">
                  <Button
                    size="small"
                    icon={<SendOutlined />}
                    onClick={handleSendAllMissing}
                    disabled={readOnly && isDemoActive && isDemoUser}
                  />
                </Tooltip>
              ) : (
                <Tooltip title="Employee has no email on record">
                  <span>
                    <Button size="small" icon={<MailOutlined />} disabled />
                  </span>
                </Tooltip>
              )
            )}
          </Space>
        </div>

        {/* ── Output Group ── */}
        <div className="viewdtr-toolbar-group">
          <span className="viewdtr-toolbar-label"><FilePdfOutlined /> Output</span>
          <Space size={6} wrap>
            <Tooltip title="Preview DTR Form 48">
              <Button
                size="small"
                type="primary"
                onClick={handlePreviewForm48}
                loading={previewForm48Loading}
                disabled={(readOnly && isDemoActive && isDemoUser) || saveToTrayLoading}
                icon={<FilePdfOutlined />}
              />
            </Tooltip>
            <Tooltip title="Save to Print Tray">
              <Button
                size="small"
                onClick={handleSaveToTray}
                loading={saveToTrayLoading}
                disabled={(readOnly && isDemoActive && isDemoUser) || previewForm48Loading}
                icon={<InboxOutlined />}
              />
            </Tooltip>
          </Space>
        </div>
      </div>

      <Divider style={{ margin: "8px 0" }} />

      {!Array.isArray(employee.emails) || employee.emails.length === 0 ? (
        <div style={{ marginBottom: 12 }}>
          <Typography.Text type="danger">Employee has no email on record. Send Reminder is disabled.</Typography.Text>
        </div>
      ) : null}

      <Spin spinning={loading} size="small" tip="Loading DTR data...">
        <div ref={tableWrapRef}>
          <Table
            dataSource={tableData}
            columns={columns}
            pagination={false}
            bordered
            size="small"
            tableLayout="fixed"
            scroll={{ x: 560, y: tableScrollY }}
            rowClassName={(record) =>
              record.isWeekend
                ? "weekend-row"
                : record.isHoliday
                ? "holiday-row"
                : record.isTraining
                ? "training-row"
                : record.isLeaveDay
                ? "leave-row"
                : record.isManualEntry
                ? "manual-entry-row"
                : ""
            }
          />
        </div>
      </Spin>

      {/* ── Find Time Record Modal ── */}
      <Modal
        title={
          <Space size={8}>
            <SearchOutlined />
            <span>Find Time Record</span>
          </Space>
        }
        open={findTimeModalOpen}
        onCancel={() => setFindTimeModalOpen(false)}
        footer={
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              {findSelectedDate && manualEntries[findSelectedDate]?.source === "training" && (
                <Button
                  danger
                  icon={<UndoOutlined />}
                  onClick={() => handleRevertReplace(findSelectedDate)}
                  disabled={readOnly && isDemoActive && isDemoUser}
                >
                  Revert Replace
                </Button>
              )}
            </div>
            <Space>
              <Button onClick={() => setFindTimeModalOpen(false)}>Cancel</Button>
              <Button
                type="primary"
                icon={<PlusOutlined />}
                disabled={!findSelectedDate || (readOnly && isDemoActive && isDemoUser)}
                loading={findSaving}
                onClick={handleSaveFindTime}
              >
                Save Time Record
              </Button>
            </Space>
          </div>
        }
        width={700}
      >
        <Spin spinning={biometricSearchLoading} tip="Searching uploaded DTR Data...">
          <div style={{ marginBottom: 16 }}>
            <label style={{ display: "block", marginBottom: 6, fontWeight: 500 }}>Select Date:</label>
            <Select
              style={{ width: "100%" }}
              placeholder="Choose a date..."
              value={findSelectedDate}
              onChange={handleSelectDateForFind}
              options={availableDatesForManual}
              showSearch
              filterOption={(input, opt) => (opt?.label || "").toLowerCase().includes(input.toLowerCase())}
            />
          </div>

          {/* Already replaced with training — offer Revert instead of a
              redundant re-prompt (the Revert Replace button in the footer
              handles undoing this). */}
          {findSelectedDate && manualEntries[findSelectedDate]?.source === "training" && (
            <div style={{ marginBottom: 12 }}>
              <Tag color="purple" style={{ whiteSpace: "normal", height: "auto", padding: "4px 8px" }}>
                <SwapOutlined /> This date is currently replaced with training: {manualEntries[findSelectedDate].workStatus}
              </Tag>
            </div>
          )}

          {/* Replace with Training — only shown when attendance is confirmed
              for this exact date (not merely scheduled) and it isn't already
              replaced. */}
          {findSelectedDate &&
            manualEntries[findSelectedDate]?.source !== "training" &&
            getConfirmedTrainingForDay(findSelectedDate) && (
              <div style={{ marginBottom: 12 }}>
                <Tag color="purple" style={{ marginBottom: 6, whiteSpace: "normal", height: "auto", padding: "4px 8px" }}>
                  <ThunderboltOutlined /> Confirmed training attendance: {getConfirmedTrainingForDay(findSelectedDate)}
                </Tag>
                <div>
                  <Button
                    size="small"
                    onClick={handleReplaceWithTraining}
                    disabled={readOnly && isDemoActive && isDemoUser}
                  >
                    Replace with Training
                  </Button>
                </div>
              </div>
            )}

          {/* Biometric records found for selected date */}
          {findSelectedDate && (biometricResults[findSelectedDate] || []).length > 0 && (
            <div style={{ marginBottom: 12 }}>
              <Tag color="blue" style={{ marginBottom: 6 }}>
                <SearchOutlined /> Found {biometricResults[findSelectedDate].length} biometric punch(es) from uploaded DTR Data
              </Tag>
              <Table
                dataSource={biometricResults[findSelectedDate].map((p, i) => ({ ...p, key: i }))}
                size="small"
                pagination={false}
                scroll={{ y: 120 }}
                columns={[
                  { title: "Time", dataIndex: "time", key: "time", width: 90 },
                  { title: "State", dataIndex: "state", key: "state", width: 70 },
                  { title: "AC-No", dataIndex: "acNo", key: "acNo", width: 80 },
                  { title: "Source", dataIndex: "source", key: "source" },
                ]}
              />
            </div>
          )}

          {findSelectedDate && (biometricResults[findSelectedDate] || []).length === 0 && !biometricSearchLoading && (
            <div style={{ marginBottom: 12 }}>
              <Tag color="default">No biometric records found for this date — enter times manually below</Tag>
            </div>
          )}

          {findSelectedDate && (
            <div className="find-time-fields">
              <div className="find-time-field">
                <label>Time In (AM)</label>
                <TimePicker
                  value={findTimeIn}
                  onChange={setFindTimeIn}
                  format="h:mm A"
                  use12Hours
                  style={{ width: "100%" }}
                  placeholder="e.g. 8:00 AM"
                />
              </div>
              <div className="find-time-field">
                <label>Break Out</label>
                <TimePicker
                  value={findBreakOut}
                  onChange={setFindBreakOut}
                  format="h:mm A"
                  use12Hours
                  style={{ width: "100%" }}
                  placeholder="e.g. 12:00 PM"
                />
              </div>
              <div className="find-time-field">
                <label>Break In</label>
                <TimePicker
                  value={findBreakIn}
                  onChange={setFindBreakIn}
                  format="h:mm A"
                  use12Hours
                  style={{ width: "100%" }}
                  placeholder="e.g. 1:00 PM"
                />
              </div>
              <div className="find-time-field">
                <label>Time Out (PM)</label>
                <TimePicker
                  value={findTimeOut}
                  onChange={setFindTimeOut}
                  format="h:mm A"
                  use12Hours
                  style={{ width: "100%" }}
                  placeholder="e.g. 5:00 PM"
                />
              </div>
              <div className="find-time-field" style={{ gridColumn: "1 / -1" }}>
                <label>Work Status</label>
                <Input
                  value={findWorkStatus}
                  onChange={(e) => setFindWorkStatus(e.target.value)}
                  placeholder="e.g. WFH (see attch.), OT, Leave, Official Business"
                  allowClear
                  style={{ width: "100%" }}
                />
              </div>
            </div>
          )}
        </Spin>

        {/* List of saved entries */}
        {manualEntryCount > 0 && (
          <div style={{ marginTop: 16 }}>
            <Divider style={{ margin: "8px 0" }} />
            <label style={{ fontWeight: 500, display: "block", marginBottom: 6 }}>
              Saved Entries ({manualEntryCount})
            </label>
            <Table
              dataSource={Object.entries(manualEntries).map(([dateKey, entry]) => ({
                key: dateKey,
                date: dayjs(dateKey).format("MM/DD/YYYY"),
                ...entry,
              }))}
              size="small"
              pagination={false}
              scroll={{ y: 150 }}
              columns={[
                { title: "Date", dataIndex: "date", key: "date", width: 90 },
                { title: "Time In", dataIndex: "timeIn", key: "timeIn", width: 75 },
                { title: "Break Out", dataIndex: "breakOut", key: "breakOut", width: 75 },
                { title: "Break In", dataIndex: "breakIn", key: "breakIn", width: 75 },
                { title: "Time Out", dataIndex: "timeOut", key: "timeOut", width: 75 },
                { title: "Status", dataIndex: "workStatus", key: "workStatus", width: 80, ellipsis: true },
                {
                  title: "Src",
                  dataIndex: "source",
                  key: "source",
                  width: 50,
                  render: (v) => (
                    <Tag
                      color={v === "biometric" ? "blue" : v === "training" ? "purple" : "green"}
                      style={{ fontSize: 10 }}
                    >
                      {v === "biometric" ? "Bio" : v === "training" ? "Trng" : "Man"}
                    </Tag>
                  ),
                },
                {
                  title: "",
                  key: "actions",
                  width: 35,
                  render: (_, row) => (
                    <Tooltip title="Remove this entry">
                      <Button
                        type="text"
                        danger
                        size="small"
                        icon={<DeleteOutlined />}
                        disabled={readOnly && isDemoActive && isDemoUser}
                        onClick={() => handleRemoveManualEntry(row.key)}
                      />
                    </Tooltip>
                  ),
                },
              ]}
            />
          </div>
        )}
      </Modal>
    </Modal>
  );
};

export default ViewDTR;
