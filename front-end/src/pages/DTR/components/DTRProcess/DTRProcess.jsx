import React, {
  useEffect,
  useState,
  useRef,
  useMemo,
  useCallback,
} from "react";
import { useLocation } from "react-router-dom";
import {
  Typography,
  Spin,
  Space,
  Button,
  Tag,
  Badge,
  Tooltip,
  Modal,
  Progress,
  Select,
  Table,
  Checkbox,
  Skeleton,
} from "antd";
import {
  EyeOutlined,
  PrinterOutlined,
  MenuOutlined,
  ExclamationCircleOutlined,
  UndoOutlined,
  PlusSquareOutlined,
  ThunderboltOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  TeamOutlined,
  SearchOutlined,
  UserOutlined,
} from "@ant-design/icons";
import DTRFilters from "../DTRProcess/components/DTRFilters";
import DTRTable from "../DTRProcess/components/DTRTable";
import PrinterTrayDrawer from "../DTRProcess/components/DTRTrayDrawer";
import ViewDTR from "../ViewDTR/ViewDTR";
import DTRDayTiles from "../DTRProcess/components/DTRDayTiles";
import { fetchPhilippineHolidays } from "../../../../api/holidayPH";
import {
  generateDTRPdf,
  generateBatchDTRPdf,
} from "../../../../../utils/generateDTRpdf";
import { fetchLeaveOffsetDaysBulk } from "../../../../../utils/leaveOffsetDays";
import { trainingSpan, trainingCoversDay } from "../../../../utils/trainingSpan";
import { resolveTimePunches } from "../../../../../utils/resolveTimePunches";
import { mapTimeRecordsToDtrFields } from "../../../../../utils/mapTimeRecords";
import {
  isFlashFillDone,
  markFlashFillDone,
  clearFlashFillDone,
} from "../../../../../utils/flashFillCache";
import "./dtr.css";
import dayjs from "dayjs";
import isSameOrBefore from "dayjs/plugin/isSameOrBefore";
import isSameOrAfter from "dayjs/plugin/isSameOrAfter";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import axiosInstance from "../../../../api/axiosInstance";
import { fetchAllMergedLogs as fetchMergedDtrLogs } from "../../../../utils/fetchMergedDtrLogs";
import useLoading from "../../../../hooks/useLoading";
import {
  swalSuccess,
  swalError,
  swalWarning,
  swalInfo,
} from "../../../../utils/swalHelper";
import {
  secureSessionStore,
  secureSessionGet,
  secureSessionRemove,
} from "../../../../../utils/secureStorage";

const { Title } = Typography;

// Extend dayjs with the plugins
dayjs.extend(isSameOrBefore);
dayjs.extend(isSameOrAfter);
dayjs.extend(utc);
dayjs.extend(timezone);
const LOCAL_TZ = "Asia/Manila";

const parseInLocalTz = (value) => {
  if (!value) return dayjs(NaN); // invalid dayjs instance (dayjs.invalid() is not a valid API)
  if (dayjs.isDayjs && dayjs.isDayjs(value)) return value.tz(LOCAL_TZ);
  if (value instanceof Date || typeof value === "number")
    return dayjs(value).tz(LOCAL_TZ);
  const s = String(value);
  const hasZone = /([zZ]|[+-]\d{2}:\d{2})$/.test(s);
  return hasZone ? dayjs(s).tz(LOCAL_TZ) : dayjs.tz(s, LOCAL_TZ);
};

const isNonEmptyTimeString = (v) => {
  if (v == null) return false;
  if (typeof v !== "string") return false;
  const s = v.trim();
  if (!s) return false;
  if (s === "-" || s.toLowerCase() === "n/a") return false;
  const d = dayjs(s, ["hh:mm A", "h:mm A", "HH:mm", "H:mm"], true);
  return d.isValid();
};

const hasAnyPunches = (dayLogs) => {
  if (!dayLogs || typeof dayLogs !== "object") return false;
  for (const v of Object.values(dayLogs)) {
    if (Array.isArray(v)) {
      if (v.some(isNonEmptyTimeString)) return true;
    } else if (isNonEmptyTimeString(v)) {
      return true;
    }
  }
  return false;
};

// States mapping for tooltip labels
const STATE_LABELS = {
  // Common biometric states → normalized labels
  "C/In": "Time In",
  "Check In": "Time In",
  IN: "Time In",
  In: "Time In",
  "C/Out": "Time Out",
  "Check Out": "Time Out",
  OUT: "Time Out",
  Out: "Break Out",
  "Out Back": "Break In",
  "Break Out": "Break Out",
  "Break In": "Break In",
  // Overtime variants (kept separate so they don't overwrite main punches)
  "Overtime In": "OT In",
  "Overtime Out": "OT Out",
};

// (divisionAcronyms will be loaded from env below)

// Load acronyms from environment variables (Vite)
const parseEnvJson = (val, fallback = {}) => {
  try {
    if (!val || typeof val !== "string") return fallback;
    return JSON.parse(val);
  } catch (_) {
    return fallback;
  }
};

const divisionAcronyms = parseEnvJson(
  import.meta.env.VITE_DIVISION_ACRONYMS,
  {},
);
const sectionUnitAcronymsFlat = parseEnvJson(
  import.meta.env.VITE_SECTION_OR_UNIT_ACRONYMS,
  {},
);
const positionAcronymsMap = parseEnvJson(
  import.meta.env.VITE_POSITION_ACRONYMS,
  {},
);
const divisionColors = {
  "Clearance and Permitting Division": "#1f9cca", // blue
  "Finance and Administrative Division": "#283539", // green
  "Environmental Monitoring and Enforcement Division": "#009d8c", // orange
  "Office of the Regional Director": "#cb330e", // pink/red
  "Specialized Team": "#fd8004",
};

// (sectionUnitAcronyms will be loaded from env as a flat map below)
// Helper: normalize position key lookup (env keys are uppercase in provided map)
const normalizePositionKey = (s) =>
  typeof s === "string" ? s.trim().toUpperCase() : "";

// Compute an acronym for a position title, with a few sensible rules and fallbacks
const computePositionAcronym = (position) => {
  if (!position || typeof position !== "string") return "";

  const raw = position.trim();

  const envHit = positionAcronymsMap[normalizePositionKey(raw)];
  if (envHit) return envHit;

  // Special-case Engineer roles → ENGR + rank (e.g., II)
  const upper = normalizePositionKey(raw);
  if (upper.startsWith("ENGINEER")) {
    const parts = raw.trim().split(/\s+/);
    const last = parts[parts.length - 1];
    const rank = /^(?:[IVXLCM]+|\d+)$/.test(last)
      ? ` ${last.toUpperCase()}`
      : "";
    return `ENGR${rank}`;
  }

  // Generic builder: take capital initials of significant words, keep trailing roman numeral/number
  const stopWords = new Set([
    "of",
    "and",
    "the",
    "unit",
    "section",
    "division",
  ]);
  const tokens = raw
    .replace(/[(),]/g, " ")
    .split(/[\s\-/]+/)
    .filter(Boolean);

  if (!tokens.length) return raw;

  // Detect trailing roman numerals or numbers as class/rank
  let rank = "";
  const last = tokens[tokens.length - 1];
  if (/^(?:[IVXLCM]+|\d+)$/.test(last)) {
    rank = last.toUpperCase();
    tokens.pop();
  }

  const letters = tokens
    .filter((t) => !stopWords.has(t.toLowerCase()))
    .map((t) => t[0]?.toUpperCase())
    .filter(Boolean)
    .join("");

  if (!letters) return rank || raw;
  return rank ? `${letters} ${rank}` : letters;
};

const CACHE_KEY_SELECTION = "dtr_process_selection";
const CACHE_KEY_LOGS = "dtr_process_logs";
const CACHE_KEY_RESOLUTIONS = "dtr_process_resolutions";

/** One shared empty list, so "this employee has no trainings" is a stable value. */
const EMPTY_TRAININGS = Object.freeze([]);

// Auto-Fill chooser: the "Specific employees" option.
const AUTO_FILL_SPECIFIC = "specific";

// Employee-type rule shared by the chooser's counts and the run itself. Anyone
// not marked Contract of Service is treated as Regular, which is how the counts
// already worked — the run used to require empType === "Regular" exactly, so
// employees with no type were counted under Regular and then skipped.
const matchesAutoFillType = (emp, type) =>
  type === "Contract of Service"
    ? emp?.empType === "Contract of Service"
    : emp?.empType !== "Contract of Service";

const DTRProcess = ({ currentUser }) => {
  const { withLoading } = useLoading();
  const restoredFromCache = useRef(false);
  const [employees, setEmployees] = useState([]);
  const [filteredEmployees, setFilteredEmployees] = useState([]);
  const [employeesLoading, setEmployeesLoading] = useState(false);
  const [dtrLogsLoading, setDtrLogsLoading] = useState(false);
  const [dtrLogsProgress, setDtrLogsProgress] = useState({ loaded: 0, total: 0 });
  const [searchText, setSearchText] = useState("");
  const [empTypeFilter, setEmpTypeFilter] = useState("");
  const [sectionOrUnitFilter, setSectionOrUnitFilter] = useState("");
  const [dtrLogs, setDtrLogs] = useState(() => {
    try { return secureSessionGet(CACHE_KEY_LOGS) || {}; } catch { return {}; }
  });
  const [dtrRecords, setDtrRecords] = useState([]);
  const [selectedDtrRecord, setSelectedDtrRecord] = useState(() => {
    try {
      const cached = secureSessionGet(CACHE_KEY_SELECTION);
      if (Array.isArray(cached) && cached.length > 0) {
        restoredFromCache.current = true;
        return cached;
      }
      return [];
    } catch { return []; }
  });
  const [drawerVisible, setDrawerVisible] = useState(false);
  const containerRef = useRef(null);
  const [viewDTRVisible, setViewDTRVisible] = useState(false);
  const [selectedEmployee, setSelectedEmployee] = useState(null);
  const [printerTray, setPrinterTray] = useState([]);
  const [holidaysPH, setHolidaysPH] = useState([]);
  const [localHolidays, setLocalHolidays] = useState([]);
  const [suspensions, setSuspensions] = useState([]);
  const [viewActionLoadingKey, setViewActionLoadingKey] = useState(null);
  const [trayActionLoadingKey, setTrayActionLoadingKey] = useState(null);
  const [employeeTrainings, setEmployeeTrainings] = useState({});
  const [trainingLoading, setTrainingLoading] = useState(false);
  const [selectedRowKeys, setSelectedRowKeys] = useState([]);
  const [dateRangeFilter, setDateRangeFilter] = useState(null);

  // Fill Time Records state
  const [fillSetupVisible, setFillSetupVisible] = useState(false); // setup/preview modal
  const [fillRunning, setFillRunning] = useState(false); // progress phase
  const [fillProgress, setFillProgress] = useState({ current: 0, total: 0, currentName: "", filled: 0, skipped: 0, log: [] });
  const fillCancelRef = useRef(false);
  const [fillDivisionFilter, setFillDivisionFilter] = useState(null);
  const [fillSectionFilter, setFillSectionFilter] = useState(null);
  const [fillEmpTypeFilter, setFillEmpTypeFilter] = useState(null);
  const [fillSearchText, setFillSearchText] = useState("");
  const [fillOnlyMissing, setFillOnlyMissing] = useState(true);
  const [fillResolutions, setFillResolutions] = useState(() => {
    try { return secureSessionGet(CACHE_KEY_RESOLUTIONS) || {}; } catch { return {}; }
  }); // { empId: { dateKey: { timeIn, ... } } }

  // WFH day tracking: { [empId]: { [dateKey]: true } }
  const [wfhDays, setWfhDays] = useState({});
  // Approved leave / offset (CTO) filings for the selected cut-off, expanded to
  // one marker per employee per day. Fetched in ONE request for the whole grid.
  const [leaveOffsetDays, setLeaveOffsetDays] = useState({});

  // Auto-fill state
  const [autoFillPending, setAutoFillPending] = useState(false);
  const [autoFillModalVisible, setAutoFillModalVisible] = useState(false);
  // null = all, "Regular", "Contract of Service", or AUTO_FILL_SPECIFIC (the
  // employees picked in autoFillEmpIds).
  const [autoFillEmpType, setAutoFillEmpType] = useState(null);
  const [autoFillEmpIds, setAutoFillEmpIds] = useState([]);
  const [autoFillRunning, setAutoFillRunning] = useState(false);
  const [autoFillProgress, setAutoFillProgress] = useState({ current: 0, total: 0, currentName: "", filled: 0, skipped: 0 });
  const autoFillCancelRef = useRef(false);

  // Active Timekeeping settings (drive time-record classification windows).
  const tkWindowsRef = useRef({});
  useEffect(() => {
    let mounted = true;
    axiosInstance
      .get("/settings")
      .then((res) => {
        if (mounted) tkWindowsRef.current = res.data?.timekeeping || {};
      })
      .catch(() => {
        /* fall back to built-in default windows */
      });
    return () => {
      mounted = false;
    };
  }, []);

  // ── Cache persistence: save DTR state to encrypted sessionStorage ──
  const cacheTimerRef = useRef(null);
  useEffect(() => {
    // Debounce saving logs (can be large) — save 500ms after last change
    if (cacheTimerRef.current) clearTimeout(cacheTimerRef.current);
    cacheTimerRef.current = setTimeout(() => {
      try {
        if (Object.keys(dtrLogs).length > 0) {
          secureSessionStore(CACHE_KEY_LOGS, dtrLogs);
        } else {
          secureSessionRemove(CACHE_KEY_LOGS);
        }
      } catch { /* storage full — ignore */ }
    }, 500);
    return () => { if (cacheTimerRef.current) clearTimeout(cacheTimerRef.current); };
  }, [dtrLogs]);

  useEffect(() => {
    try {
      if (selectedDtrRecord.length > 0) {
        secureSessionStore(CACHE_KEY_SELECTION, selectedDtrRecord);
      } else {
        secureSessionRemove(CACHE_KEY_SELECTION);
        secureSessionRemove(CACHE_KEY_LOGS);
        secureSessionRemove(CACHE_KEY_RESOLUTIONS);
      }
    } catch { /* ignore */ }
  }, [selectedDtrRecord]);

  useEffect(() => {
    try {
      if (Object.keys(fillResolutions).length > 0) {
        secureSessionStore(CACHE_KEY_RESOLUTIONS, fillResolutions);
      } else {
        secureSessionRemove(CACHE_KEY_RESOLUTIONS);
      }
    } catch { /* ignore */ }
  }, [fillResolutions]);

  // Reset date range filter when DTR record selection changes
  useEffect(() => {
    setDateRangeFilter(null);
    setAutoFillPending(false);
    setAutoFillModalVisible(false);
    setAutoFillRunning(false);
    setAutoFillEmpIds([]);
  }, [selectedDtrRecord]);

  const location = useLocation();

  const getEmployeeUiKey = (emp) =>
    emp?.stableKey || emp?._id || emp?.empId || emp?.empNo || emp?.name;

  const runRowAction = async (setter, key, fn) => {
    setter(key);
    try {
      await Promise.resolve(fn());
    } finally {
      // Small delay so the spinner is visible even for sync actions
      setTimeout(() => setter(null), 250);
    }
  };

  const fetchEmployees = async () => {
    try {
      setEmployeesLoading(true);
      const res = await axiosInstance.get(`/employees`);
      const sortedData = sortEmployees(res.data).map((emp, idx) => ({
        ...emp,
        stableKey:
          emp._id || emp.empId || emp.empNo || `${emp.name || "emp"}__${idx}`,
      }));
      setEmployees(sortedData);
      setFilteredEmployees(sortedData);
      // Defer DTR logs loading until a record is selected to reduce initial load
      // Apply deep-link empId filter if present in query params
      const params = new URLSearchParams(location.search);
      const empIdParam = params.get("empId");
      if (empIdParam) {
        setSearchText(empIdParam);
        setFilteredEmployees(
          sortedData.filter((e) =>
            [e.empId, e.empNo, e.name, e.normalizedName]
              .filter(Boolean)
              .some((v) =>
                String(v).toLowerCase().includes(empIdParam.toLowerCase()),
              ),
          ),
        );
      }
    } catch (err) {
      console.error("Failed to fetch employees:", err);
      swalError("Unable to load employees");
    } finally {
      setEmployeesLoading(false);
    }
  };


  // Fetch logs for a specific DTR record (handles pagination and robust candidate mapping)
  const fetchDtrLogsByRecord = async (selectedRecord, employees) => {
    try {
      setDtrLogsLoading(true);
      setDtrLogsProgress({ loaded: 0, total: 0 });

      // Keep query payload small: send only primary empIds. Server expands to alternateEmpIds.
      const employeeEmpIds = Array.from(
        new Set(
          employees
            .map((emp) => emp?.empId)
            .filter(Boolean)
            .map(String),
        ),
      );

      // Always fetch by cut-off date range; recordName filter can be too strict for ad-hoc cut-off records.
      const cutStartParam = parseInLocalTz(
        selectedRecord?.DTR_Cut_Off?.start,
      ).format("YYYY-MM-DD");
      const cutEndParam = parseInLocalTz(
        selectedRecord?.DTR_Cut_Off?.end,
      ).format("YYYY-MM-DD");

      // Pages after the first go out together rather than one behind the next,
      // which is what took a month-long cut-off from ~22 s to ~3 s. See
      // src/utils/fetchMergedDtrLogs.js for the measurements.
      const fetchAllMergedLogs = (baseParams) =>
        fetchMergedDtrLogs(axiosInstance, baseParams, (loaded, total) =>
          setDtrLogsProgress({ loaded, total }),
        );

      const commonParams = {
        empIds: employeeEmpIds.join(","),
        startDate: cutStartParam,
        endDate: cutEndParam,
      };

      // Attempt 1: include recordName (keeps behavior for logs tied to a DTR_ID)
      let { allLogs, total } = await fetchAllMergedLogs({
        ...commonParams,
        recordName: selectedRecord.DTR_Record_Name,
      });

      // Fallback: if recordName yields nothing, refetch without recordName (date-range-only)
      if ((!total || total === 0) && allLogs.length === 0) {
        setDtrLogsProgress({ loaded: 0, total: 0 });
        ({ allLogs, total } = await fetchAllMergedLogs(commonParams));
      }

      let logsPayload = allLogs;
      if (!logsPayload) {
        swalError("Failed to load DTR logs");
        setDtrLogs({});
        return;
      }

      // Pre-filter logs to the selected record's cut-off window and to names matching our employees
      try {
        const cutStart = parseInLocalTz(
          selectedRecord.DTR_Cut_Off.start,
        ).startOf("day");
        const cutEnd = parseInLocalTz(selectedRecord.DTR_Cut_Off.end).endOf(
          "day",
        );

        const STOP_NAME_TOKENS = new Set([
          "de",
          "del",
          "dela",
          "la",
          "las",
          "los",
          "da",
          "dos",
          "das",
          "san",
          "sta",
          "sto",
          "mr",
          "ms",
          "mrs",
        ]);

        const normalizeTextLocal = (s) => {
          if (!s) return "";
          return String(s)
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, " ")
            .replace(/\s+/g, " ")
            .trim();
        };

        const empNameNorms = employees
          .map((e) => e.normalizedName || normalizeTextLocal(e.name || ""))
          .filter(Boolean);

        logsPayload = logsPayload.filter((log) => {
          // Filter by time within cut-off
          const t = dayjs.tz(log.time, LOCAL_TZ);
          if (!t.isValid()) return false;
          if (t.isBefore(cutStart) || t.isAfter(cutEnd)) return false;

          // If the log has a name, try to match any normalized employee name token (similar to /Sabalbosa/)
          const logName = normalizeTextLocal(log.name || log.Name || "");
          if (logName) {
            for (const en of empNameNorms) {
              if (!en) continue;
              if (logName.includes(en) || en.includes(logName)) return true;
              // fallback: match on any token (e.g., last name)
              const tokens = en.split(" ").filter(Boolean);
              for (const tk of tokens) {
                if (!tk) continue;
                if (tk.length < 3) continue;
                if (STOP_NAME_TOKENS.has(tk)) continue;
                if (logName.includes(tk)) return true;
              }
            }
          }

          // If no name match, still keep logs that contain numeric identifiers matching employees (AC-No, empNo, cardNo)
          const numeric = (v) =>
            v ? String(v).replace(/\D/g, "").replace(/^0+/, "") : "";
          const fields = [
            log.acNo,
            log["AC-No"],
            log["AC No"],
            log.empNo,
            log.cardNo,
            log.badge,
            log.userid,
            log.userId,
          ];
          for (const f of fields) {
            if (!f) continue;
            const nf = numeric(f);
            if (!nf) continue;
            for (const emp of employees) {
              if (!emp) continue;
              const cand = [
                emp.empId,
                ...(emp.alternateEmpIds || []),
                emp.empNo,
                emp.acNo,
                emp.cardNo,
                emp.badge,
              ]
                .filter(Boolean)
                .map(numeric);
              if (cand.includes(nf)) return true;
            }
          }

          return false;
        });
      } catch (e) {
        // Non-fatal: if anything goes wrong here, fall back to unfiltered payload
        console.warn("DTR pre-filter failed, using unfiltered logs:", e);
      }

      // Yield to the browser so the UI stays responsive during heavy processing
      await new Promise((resolve) => setTimeout(resolve, 0));

      const logsByEmpDay = {};

      // Build robust client-side mapping from AC-No/name → empId
      const normalizeDigits = (v) =>
        v ? String(v).replace(/\D/g, "").replace(/^0+/, "") : "";
      const normalizeText = (s) => {
        if (!s) return "";
        let t = String(s).toLowerCase().trim();
        if (t.includes(",")) {
          const parts = t.split(",");
          const left = parts.shift().trim();
          const right = parts.join(" ").trim();
          t = (right + " " + left).trim();
        }
        t = t.replace(/\b(jr|sr|ii|iii|iv|jr\.|sr\.)\b/g, " ");
        t = t.replace(/[^a-z0-9\s]/g, " ");
        return t.replace(/\s+/g, " ").trim();
      };

      const empIdByCandidate = new Map();
      const empIdByNameNorm = new Map();
      // token -> Set(empId)
      const nameTokensMap = new Map();
      const empTokensMap = new Map();
      // digits -> Set(empId) for robust numeric/suffix matching
      const digitsToEmpIds = new Map();
      const addCandidate = (key, id) => {
        if (!key) return;
        const s = String(key);
        empIdByCandidate.set(s, id);
        const digits = normalizeDigits(s);
        if (digits) empIdByCandidate.set(digits, id);
        if (digits) {
          if (!digitsToEmpIds.has(digits))
            digitsToEmpIds.set(digits, new Set());
          digitsToEmpIds.get(digits).add(id);
        }
        const lowered = s.toLowerCase().trim();
        if (lowered) empIdByCandidate.set(lowered, id);
        const compact = lowered.replace(/\s+/g, "");
        if (compact) empIdByCandidate.set(compact, id);
      };

      employees.forEach((emp) => {
        if (!emp) return;
        const primaryEmpId = emp.empId;
        if (!primaryEmpId) return;
        const candidates = [
          emp.empId,
          emp.empNo,
          emp.acNo,
          emp.cardNo,
          emp.badge,
          ...(emp.alternateEmpIds || []),
        ]
          .filter(Boolean)
          .map(String);
        candidates.forEach((c) => addCandidate(c, primaryEmpId));

        // also add empId, empNo lowercased/no-spaces
        addCandidate(emp.empId, primaryEmpId);
        addCandidate(emp.empNo, primaryEmpId);

        const nameNorm = emp.normalizedName || normalizeText(emp.name);
        if (nameNorm) empIdByNameNorm.set(nameNorm, primaryEmpId);

        // Build token index for keyword matching
        const tokens = (nameNorm || "").split(/\s+/).filter(Boolean);
        empTokensMap.set(primaryEmpId, tokens);
        tokens.forEach((tk) => {
          if (!nameTokensMap.has(tk)) nameTokensMap.set(tk, new Set());
          nameTokensMap.get(tk).add(primaryEmpId);
        });
      });

      logsPayload.forEach((log) => {
        // Prefer server-resolved empId
        let empKey = log.empId || null;

        // Normalize helper for lookup: try raw, digits-only, lowercased, compact
        const tryLookup = (val) => {
          if (!val && val !== 0) return null;
          const s = String(val);
          let found = null;
          if (empIdByCandidate.has(s)) found = empIdByCandidate.get(s);
          const d = normalizeDigits(s);
          // exact digits match
          if (!found && d && digitsToEmpIds.has(d)) {
            const set = digitsToEmpIds.get(d);
            if (set.size === 1) found = Array.from(set)[0];
          }
          // suffix match: e.g., device prefix -> '31007' should match '1007'
          if (!found && d) {
            for (const [candDigits, idSet] of digitsToEmpIds.entries()) {
              if (!candDigits) continue;
              if (d.endsWith(candDigits)) {
                if (idSet.size === 1) {
                  found = Array.from(idSet)[0];
                  break;
                }
                // ambiguous: if multiple empIds share the same digits, skip
              }
            }
          }
          if (!found && d && empIdByCandidate.has(d))
            found = empIdByCandidate.get(d);
          const low = s.toLowerCase().trim();
          if (!found && empIdByCandidate.has(low))
            found = empIdByCandidate.get(low);
          const compact = low.replace(/\s+/g, "");
          if (!found && empIdByCandidate.has(compact))
            found = empIdByCandidate.get(compact);

          return found;
        };

        // Try common fields from the log object
        if (!empKey) {
          const tryFields = [
            "empId",
            "empNo",
            "acNo",
            "AC-No",
            "AC No",
            "cardNo",
            "badge",
            "userid",
            "userId",
          ];
          for (const f of tryFields) {
            if (log[f]) {
              const hit = tryLookup(log[f]);
              if (hit) {
                empKey = hit;
                break;
              }
            }
          }
        }

        // Fallback: match by normalized name (exact approximate)
        if (!empKey && log.name) {
          const ln = normalizeText(log.name);
          if (empIdByNameNorm.has(ln)) empKey = empIdByNameNorm.get(ln);
        }

        // If still unknown, attempt keyword/token-based matching using the name tokens
        if (!empKey && log.name) {
          const ln = normalizeText(log.name);
          const logTokens = (ln || "").split(/\s+/).filter(Boolean);
          const score = new Map();
          logTokens.forEach((tk) => {
            if (!tk) return;
            const set = nameTokensMap.get(tk);
            if (!set) return;
            set.forEach((eid) => {
              score.set(eid, (score.get(eid) || 0) + 1);
            });
          });

          if (score.size) {
            // pick best candidate + check if it's a clear winner
            let best = null;
            let bestCount = 0;
            let secondBestCount = 0;
            for (const [eid, cnt] of score.entries()) {
              if (cnt > bestCount) {
                secondBestCount = bestCount;
                best = eid;
                bestCount = cnt;
              } else if (cnt === bestCount) {
                // tie → prefer exact last-name match if present
                const eidTokens = empTokensMap.get(eid) || [];
                const bestTokens = empTokensMap.get(best) || [];
                const lastLog = logTokens[logTokens.length - 1];
                if (
                  lastLog &&
                  eidTokens.includes(lastLog) &&
                  !bestTokens.includes(lastLog)
                ) {
                  best = eid;
                }
                secondBestCount = Math.max(secondBestCount, cnt);
              } else if (cnt > secondBestCount) {
                secondBestCount = cnt;
              }
            }

            // Accept only if:
            // - at least 2 tokens match AND best is a clear winner, OR
            // - a unique long token maps to exactly one employee (high confidence)
            const hasUniqueLongToken = logTokens.some((t) => {
              if (!t || t.length < 4) return false;
              const set = nameTokensMap.get(t);
              return set && set.size === 1 && set.has(best);
            });

            if (
              best &&
              ((bestCount >= 2 && bestCount > secondBestCount) ||
                (bestCount === 1 && hasUniqueLongToken))
            ) {
              empKey = best;
            }
            // If the empKey is still ambiguous but the log contains numeric identifiers that map strongly, prefer numeric
            if (!empKey) {
              const numeric = (v) =>
                v ? String(v).replace(/\D/g, "").replace(/^0+/, "") : "";
              const fields = [
                log.acNo,
                log["AC-No"],
                log["AC No"],
                log.empNo,
                log.cardNo,
                log.badge,
                log.userid,
                log.userId,
              ];
              for (const f of fields) {
                if (!f) continue;
                const nf = numeric(f);
                if (!nf) continue;
                // exact digits or suffix matching
                if (digitsToEmpIds.has(nf)) {
                  const set = digitsToEmpIds.get(nf);
                  if (set.size === 1) {
                    empKey = Array.from(set)[0];
                    break;
                  }
                }
                for (const [candDigits, idSet] of digitsToEmpIds.entries()) {
                  if (!candDigits) continue;
                  if (nf.endsWith(candDigits) && idSet.size === 1) {
                    empKey = Array.from(idSet)[0];
                    break;
                  }
                }
                if (empKey) break;
              }
            }
          }
        }

        if (!empKey) return; // still unknown, skip

        const dateKey = dayjs(log.time).tz(LOCAL_TZ).format("YYYY-MM-DD");

        if (!logsByEmpDay[empKey]) logsByEmpDay[empKey] = {};
        if (!logsByEmpDay[empKey][dateKey]) {
          logsByEmpDay[empKey][dateKey] = {
            _rawLogs: [],
          };
        }

        // Collect raw log into the day bucket
        logsByEmpDay[empKey][dateKey]._rawLogs.push(log);
      });

      // Resolve each day using chronological position-based detection
      Object.keys(logsByEmpDay).forEach((empKey) => {
        Object.keys(logsByEmpDay[empKey]).forEach((dateKey) => {
          const dayObj = logsByEmpDay[empKey][dateKey];
          const rawLogs = dayObj._rawLogs || [];
          delete dayObj._rawLogs;

          const resolved = resolveTimePunches(rawLogs, {
            format: "hh:mm A",
            defaultBreak: false,
          });
          dayObj["Time In"] = resolved.timeIn ? [resolved.timeIn] : [];
          dayObj["Break Out"] = resolved.breakOut ? [resolved.breakOut] : [];
          dayObj["Break In"] = resolved.breakIn ? [resolved.breakIn] : [];
          dayObj["Time Out"] = resolved.timeOut ? [resolved.timeOut] : [];

          // Preserve OT punches (extracted by State since they're separate from normal punches)
          const otInLogs = rawLogs.filter((l) => {
            const st = l.state || l.State || "";
            return st === "Overtime In" || st === "OT In";
          });
          const otOutLogs = rawLogs.filter((l) => {
            const st = l.state || l.State || "";
            return st === "Overtime Out" || st === "OT Out";
          });
          dayObj["OT In"] = otInLogs.map((l) =>
            dayjs(l.time).tz(LOCAL_TZ).format("hh:mm A"),
          );
          dayObj["OT Out"] = otOutLogs.map((l) =>
            dayjs(l.time).tz(LOCAL_TZ).format("hh:mm A"),
          );
        });
      });

      // ── Merge WFH prescribed times for dates without biometric data ──
      const wfhDaysMap = {};
      const isValidWfhTime = (v) => {
        if (!v || typeof v !== "string") return false;
        const s = v.trim();
        return s && s !== "-" && s !== "\u2014" && s !== "\u2013" && s.toLowerCase() !== "n/a";
      };
      try {
        const wfhRes = await axiosInstance.get("/work-from-home/public", {
          params: { start: cutStartParam, end: cutEndParam },
        });
        const wfhRecords = wfhRes.data?.data || [];
        wfhRecords.forEach((w) => {
          // Determine which empId(s) this WFH record applies to
          const wfhStart = dayjs(w.date).startOf("day");
          const wfhEnd = w.endDate ? dayjs(w.endDate).startOf("day") : wfhStart;
          let d = wfhStart;
          while (d.isBefore(wfhEnd.add(1, "day"))) {
            const dateKey = d.format("YYYY-MM-DD");
            // If empId specified, apply only to that employee; otherwise apply to all
            const targets = w.empId ? [w.empId] : Object.keys(logsByEmpDay);
            targets.forEach((empKey) => {
              if (!logsByEmpDay[empKey]) logsByEmpDay[empKey] = {};
              if (!logsByEmpDay[empKey][dateKey]) {
                logsByEmpDay[empKey][dateKey] = {
                  "Time In": [],
                  "Break Out": [],
                  "Break In": [],
                  "Time Out": [],
                  "OT In": [],
                  "OT Out": [],
                };
              }
              const entry = logsByEmpDay[empKey][dateKey];
              if ((!entry["Time In"] || !entry["Time In"].length) && isValidWfhTime(w.timeIn))
                entry["Time In"] = [w.timeIn];
              if (
                (!entry["Break Out"] || !entry["Break Out"].length) &&
                isValidWfhTime(w.breakOut)
              )
                entry["Break Out"] = [w.breakOut];
              if (
                (!entry["Break In"] || !entry["Break In"].length) &&
                isValidWfhTime(w.breakIn)
              )
                entry["Break In"] = [w.breakIn];
              if (
                (!entry["Time Out"] || !entry["Time Out"].length) &&
                isValidWfhTime(w.timeOut)
              )
                entry["Time Out"] = [w.timeOut];
              // Track WFH day
              if (!wfhDaysMap[empKey]) wfhDaysMap[empKey] = {};
              wfhDaysMap[empKey][dateKey] = true;
            });
            d = d.add(1, "day");
          }
        });
      } catch (_) {
        /* WFH merge is optional */
      }

      setWfhDays(wfhDaysMap);

      // ── Merge saved dtr-resolutions (manual entries from Find Time Record) ──
      try {
        const empIds = [...new Set(employees.map((e) => e?.empId).filter(Boolean))];
        const resPromises = empIds.map((eid) =>
          axiosInstance.get("/dtr-resolutions", {
            params: { empId: eid, recordId: selectedRecord._id },
          }).then((r) => ({ empId: eid, data: r.data?.data || {} })).catch(() => ({ empId: eid, data: {} }))
        );
        const resResults = await Promise.all(resPromises);
        for (const { empId: eid, data } of resResults) {
          if (!data || !Object.keys(data).length) continue;
          if (!logsByEmpDay[eid]) logsByEmpDay[eid] = {};
          for (const [dateKey, r] of Object.entries(data)) {
            // Intentional blank override: force the whole day empty so it prints
            // blank on the generated/batch DTR form (overriding any biometric).
            if (r.blank) {
              logsByEmpDay[eid][dateKey] = {
                "Time In": [], "Break Out": [], "Break In": [],
                "Time Out": [], "OT In": [], "OT Out": [],
                __blank: true,
              };
              continue;
            }
            if (!logsByEmpDay[eid][dateKey]) {
              logsByEmpDay[eid][dateKey] = {
                "Time In": [], "Break Out": [], "Break In": [],
                "Time Out": [], "OT In": [], "OT Out": [],
              };
            }
            const entry = logsByEmpDay[eid][dateKey];
            if (r.timeIn && (!entry["Time In"] || !entry["Time In"].length))
              entry["Time In"] = [r.timeIn];
            if (r.breakOut && (!entry["Break Out"] || !entry["Break Out"].length))
              entry["Break Out"] = [r.breakOut];
            if (r.breakIn && (!entry["Break In"] || !entry["Break In"].length))
              entry["Break In"] = [r.breakIn];
            if (r.timeOut && (!entry["Time Out"] || !entry["Time Out"].length))
              entry["Time Out"] = [r.timeOut];
          }
        }
      } catch (_) {
        /* dtr-resolution merge is optional */
      }

      setDtrLogs(logsByEmpDay);
    } catch (error) {
      console.error("Failed to fetch DTR logs (by record):", error);
      swalError("Error loading DTR logs for selected record");
      setDtrLogs({});
    } finally {
      setDtrLogsLoading(false);
    }
  };

  useEffect(() => {
    fetchEmployees();
  }, []);

  useEffect(() => {
    const fetchDtrRecords = async () => {
      try {
        const res = await axiosInstance.get(`/dtrdatas`);
        const list = Array.isArray(res?.data?.data)
          ? res.data.data
          : Array.isArray(res?.data)
            ? res.data
            : [];
        // Sort by cut-off start date descending (newest first)
        list.sort((a, b) => {
          const aStart = a.DTR_Cut_Off?.start
            ? new Date(a.DTR_Cut_Off.start).getTime()
            : 0;
          const bStart = b.DTR_Cut_Off?.start
            ? new Date(b.DTR_Cut_Off.start).getTime()
            : 0;
          return bStart - aStart;
        });
        setDtrRecords(list);
      } catch (err) {
        swalError("Unable to load DTR records");
        setDtrRecords([]);
      }
    };
    fetchDtrRecords();
  }, []);

  const sortEmployees = (data) => {
    return [...data].sort((a, b) => {
      const empTypeOrder = {
        "Contract of Service": 1,
        Regular: 2,
      };
      const typeA = empTypeOrder[a.empType] || 99;
      const typeB = empTypeOrder[b.empType] || 99;
      if (typeA !== typeB) return typeA - typeB;

      const numA = extractNumberFromEmpNo(a.empNo);
      const numB = extractNumberFromEmpNo(b.empNo);
      return numA - numB;
    });
  };

  const extractNumberFromEmpNo = (empNo) => {
    if (!empNo) return 0;
    const match = empNo.match(/\d+$/);
    return match ? parseInt(match[0], 10) : 0;
  };

  useEffect(() => {
    let data = sortEmployees(employees);

    // Trimmed, because a trailing space pasted along with an employee number
    // matched nothing and looked like the record was missing. Section and
    // division are searched too: the filter bar offers a section dropdown, so
    // typing a section name here and getting no rows was a surprise.
    const needle = searchText.trim().toLowerCase();
    if (needle) {
      data = data.filter((emp) =>
        [emp.name, emp.empNo, emp.empId, emp.sectionOrUnit, emp.division].some((field) =>
          String(field || "").toLowerCase().includes(needle),
        ),
      );
    }

    if (empTypeFilter) {
      data = data.filter((emp) => emp.empType === empTypeFilter);
    }

    if (sectionOrUnitFilter) {
      data = data.filter((emp) => emp.sectionOrUnit === sectionOrUnitFilter);
    }

    setFilteredEmployees(sortEmployees(data));
  }, [searchText, empTypeFilter, sectionOrUnitFilter, employees]);

  const recordsSafe = Array.isArray(dtrRecords) ? dtrRecords : [];

  // Resolve a dropdown value: plain name or "containerName||start||end||childName"
  const resolveDropdownValue = (val) => {
    if (!val) return null;
    if (val.includes("||")) {
      const [containerName, childStart, childEnd] = val.split("||");
      const parentRec = recordsSafe.find((r) => r.DTR_Record_Name === containerName);
      if (!parentRec) return null;
      return {
        ...parentRec,
        DTR_Cut_Off: { start: childStart, end: childEnd },
      };
    }
    return recordsSafe.find((r) => r.DTR_Record_Name === val) || null;
  };

  const selectedRecord = useMemo(() => {
    const names = Array.isArray(selectedDtrRecord)
      ? selectedDtrRecord
      : selectedDtrRecord
        ? [selectedDtrRecord]
        : [];
    if (!names.length) return null;
    return resolveDropdownValue(names[0]);
  }, [recordsSafe, selectedDtrRecord]);

  // All selected record objects (for multi-record merging)
  const selectedRecords = useMemo(() => {
    const names = Array.isArray(selectedDtrRecord)
      ? selectedDtrRecord
      : selectedDtrRecord
        ? [selectedDtrRecord]
        : [];
    return names
      .map((name) => resolveDropdownValue(name))
      .filter(Boolean);
  }, [recordsSafe, selectedDtrRecord]);

  const dtrDays = useMemo(() => {
    if (
      !selectedRecord ||
      !selectedRecord.DTR_Cut_Off?.start ||
      !selectedRecord.DTR_Cut_Off?.end
    ) {
      return [];
    }
    const start = parseInLocalTz(selectedRecord.DTR_Cut_Off.start);
    const end = parseInLocalTz(selectedRecord.DTR_Cut_Off.end);

    if (!start.isValid() || !end.isValid()) {
      console.error(
        "Invalid DTR_Cut_Off dates:",
        selectedRecord.DTR_Cut_Off.start,
        selectedRecord.DTR_Cut_Off.end,
      );
      return [];
    }

    const recordName = selectedRecord.DTR_Record_Name || "";
    if (recordName.includes("1-15")) {
      return Array.from({ length: 15 }, (_, i) => i + 1);
    } else if (recordName.includes("16-")) {
      const endOfMonth = start.endOf("month").date();
      const numDays = endOfMonth - 16 + 1;
      return Array.from({ length: numDays }, (_, i) => i + 16);
    } else {
      const days = [];
      let curr = start.clone();
      while (curr.isSameOrBefore(end, "day")) {
        days.push(curr.date());
        curr = curr.add(1, "day");
      }
      return days;
    }
  }, [selectedRecord]);

  // Visible days filtered by optional date range picker
  const visibleDtrDays = useMemo(() => {
    if (!dateRangeFilter || !dateRangeFilter[0] || !dateRangeFilter[1] || !selectedRecord) {
      return dtrDays;
    }
    const rangeStart = dateRangeFilter[0].startOf('day');
    const rangeEnd = dateRangeFilter[1].endOf('day');
    const cutOffStart = parseInLocalTz(selectedRecord.DTR_Cut_Off.start);
    const cutOffEnd = parseInLocalTz(selectedRecord.DTR_Cut_Off.end);
    if (!cutOffStart.isValid() || !cutOffEnd.isValid()) return dtrDays;

    // Build a map of dayNum → actual date by iterating through cut-off period
    const dayNumToDate = new Map();
    let curr = cutOffStart.clone();
    while (curr.isSameOrBefore(cutOffEnd, 'day')) {
      dayNumToDate.set(curr.date(), curr.clone());
      curr = curr.add(1, 'day');
    }

    return dtrDays.filter((dayNum) => {
      const date = dayNumToDate.get(dayNum);
      if (!date) return false;
      return date.isSameOrAfter(rangeStart, 'day') && date.isSameOrBefore(rangeEnd, 'day');
    });
  }, [dtrDays, dateRangeFilter, selectedRecord]);

  // Fetch and merge logs for one or more selected DTR records
  const fetchAndMergeMultipleRecords = async (records, employees) => {
    try {
      setDtrLogsLoading(true);
      setDtrLogsProgress({ loaded: 0, total: 0 });

      const employeeEmpIds = Array.from(
        new Set(
          employees
            .map((emp) => emp?.empId)
            .filter(Boolean)
            .map(String),
        ),
      );

      // Use first record's cut-off (all selected records share the same range after validation)
      const cutStartParam = parseInLocalTz(
        records[0]?.DTR_Cut_Off?.start,
      ).format("YYYY-MM-DD");
      const cutEndParam = parseInLocalTz(records[0]?.DTR_Cut_Off?.end).format(
        "YYYY-MM-DD",
      );
      const cutStart = parseInLocalTz(records[0].DTR_Cut_Off.start).startOf(
        "day",
      );
      const cutEnd = parseInLocalTz(records[0].DTR_Cut_Off.end).endOf("day");

      // Helper to paginate /dtrlogs/merged. Pages after the first are fetched
      // together — see src/utils/fetchMergedDtrLogs.js. `multiTotalFetched`
      // accumulates across the selected records, so progress keeps climbing
      // rather than restarting at each one.
      let multiTotalFetched = 0;
      let multiTotalExpected = 0;
      const fetchAllMergedLogs = async (baseParams) => {
        let fetchedHere = 0;
        const { allLogs } = await fetchMergedDtrLogs(
          axiosInstance,
          baseParams,
          (loaded, total) => {
            fetchedHere = loaded;
            setDtrLogsProgress({
              loaded: multiTotalFetched + loaded,
              total: multiTotalExpected || multiTotalFetched + total,
            });
          },
        );
        multiTotalFetched += fetchedHere;
        return allLogs;
      };

      // Fetch logs for each selected record and pool them together
      let allRawLogs = [];
      for (const rec of records) {
        const commonParams = {
          empIds: employeeEmpIds.join(","),
          startDate: cutStartParam,
          endDate: cutEndParam,
          recordName: rec.DTR_Record_Name,
        };
        let batch = await fetchAllMergedLogs(commonParams);
        // Fallback: if recordName yields nothing, refetch without it
        if (!batch.length) {
          batch = await fetchAllMergedLogs({
            empIds: employeeEmpIds.join(","),
            startDate: cutStartParam,
            endDate: cutEndParam,
          });
        }
        allRawLogs = allRawLogs.concat(batch);
      }

      // Deduplicate by _id (same log may appear in fallback fetches)
      const seenIds = new Set();
      allRawLogs = allRawLogs.filter((log) => {
        if (!log._id) return true;
        if (seenIds.has(log._id)) return false;
        seenIds.add(log._id);
        return true;
      });

      // Pre-filter logs to cut-off window and matching employee names/IDs
      const STOP_NAME_TOKENS = new Set([
        "de",
        "del",
        "dela",
        "la",
        "las",
        "los",
        "da",
        "dos",
        "das",
        "san",
        "sta",
        "sto",
        "mr",
        "ms",
        "mrs",
      ]);
      const normalizeTextLocal = (s) => {
        if (!s) return "";
        return String(s)
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, " ")
          .replace(/\s+/g, " ")
          .trim();
      };
      const empNameNorms = employees
        .map((e) => e.normalizedName || normalizeTextLocal(e.name || ""))
        .filter(Boolean);

      allRawLogs = allRawLogs.filter((log) => {
        const t = dayjs.tz(log.time, LOCAL_TZ);
        if (!t.isValid()) return false;
        if (t.isBefore(cutStart) || t.isAfter(cutEnd)) return false;

        const logName = normalizeTextLocal(log.name || log.Name || "");
        if (logName) {
          for (const en of empNameNorms) {
            if (!en) continue;
            if (logName.includes(en) || en.includes(logName)) return true;
            const tokens = en.split(" ").filter(Boolean);
            for (const tk of tokens) {
              if (!tk || tk.length < 3 || STOP_NAME_TOKENS.has(tk)) continue;
              if (logName.includes(tk)) return true;
            }
          }
        }

        const numeric = (v) =>
          v ? String(v).replace(/\D/g, "").replace(/^0+/, "") : "";
        const fields = [
          log.acNo,
          log["AC-No"],
          log["AC No"],
          log.empNo,
          log.cardNo,
          log.badge,
          log.userid,
          log.userId,
        ];
        for (const f of fields) {
          if (!f) continue;
          const nf = numeric(f);
          if (!nf) continue;
          for (const emp of employees) {
            if (!emp) continue;
            const cand = [
              emp.empId,
              ...(emp.alternateEmpIds || []),
              emp.empNo,
              emp.acNo,
              emp.cardNo,
              emp.badge,
            ]
              .filter(Boolean)
              .map(numeric);
            if (cand.includes(nf)) return true;
          }
        }
        return false;
      });

      await new Promise((resolve) => setTimeout(resolve, 0));

      // Build robust client-side mapping from AC-No/name → empId (same as fetchDtrLogsByRecord)
      const normalizeDigits = (v) =>
        v ? String(v).replace(/\D/g, "").replace(/^0+/, "") : "";
      const normalizeText = (s) => {
        if (!s) return "";
        let t = String(s).toLowerCase().trim();
        if (t.includes(",")) {
          const parts = t.split(",");
          const left = parts.shift().trim();
          const right = parts.join(" ").trim();
          t = (right + " " + left).trim();
        }
        t = t.replace(/\b(jr|sr|ii|iii|iv|jr\.|sr\.)\b/g, " ");
        t = t.replace(/[^a-z0-9\s]/g, " ");
        return t.replace(/\s+/g, " ").trim();
      };

      const empIdByCandidate = new Map();
      const empIdByNameNorm = new Map();
      const nameTokensMap = new Map();
      const empTokensMap = new Map();
      const digitsToEmpIds = new Map();
      const addCandidate = (key, id) => {
        if (!key) return;
        const s = String(key);
        empIdByCandidate.set(s, id);
        const digits = normalizeDigits(s);
        if (digits) empIdByCandidate.set(digits, id);
        if (digits) {
          if (!digitsToEmpIds.has(digits))
            digitsToEmpIds.set(digits, new Set());
          digitsToEmpIds.get(digits).add(id);
        }
        const lowered = s.toLowerCase().trim();
        if (lowered) empIdByCandidate.set(lowered, id);
        const compact = lowered.replace(/\s+/g, "");
        if (compact) empIdByCandidate.set(compact, id);
      };

      employees.forEach((emp) => {
        if (!emp) return;
        const primaryEmpId = emp.empId;
        if (!primaryEmpId) return;
        const candidates = [
          emp.empId,
          emp.empNo,
          emp.acNo,
          emp.cardNo,
          emp.badge,
          ...(emp.alternateEmpIds || []),
        ]
          .filter(Boolean)
          .map(String);
        candidates.forEach((c) => addCandidate(c, primaryEmpId));
        addCandidate(emp.empId, primaryEmpId);
        addCandidate(emp.empNo, primaryEmpId);
        const nameNorm = emp.normalizedName || normalizeText(emp.name);
        if (nameNorm) empIdByNameNorm.set(nameNorm, primaryEmpId);
        const tokens = (nameNorm || "").split(/\s+/).filter(Boolean);
        empTokensMap.set(primaryEmpId, tokens);
        tokens.forEach((tk) => {
          if (!nameTokensMap.has(tk)) nameTokensMap.set(tk, new Set());
          nameTokensMap.get(tk).add(primaryEmpId);
        });
      });

      // Map each log to empId + date, collecting raw logs per day
      const logsByEmpDay = {};

      allRawLogs.forEach((log) => {
        let empKey = log.empId || null;

        const tryLookup = (val) => {
          if (!val && val !== 0) return null;
          const s = String(val);
          let found = empIdByCandidate.get(s) || null;
          const d = normalizeDigits(s);
          if (!found && d && digitsToEmpIds.has(d)) {
            const set = digitsToEmpIds.get(d);
            if (set.size === 1) found = Array.from(set)[0];
          }
          if (!found && d) {
            for (const [candDigits, idSet] of digitsToEmpIds.entries()) {
              if (!candDigits) continue;
              if (d.endsWith(candDigits) && idSet.size === 1) {
                found = Array.from(idSet)[0];
                break;
              }
            }
          }
          if (!found && d && empIdByCandidate.has(d))
            found = empIdByCandidate.get(d);
          const low = s.toLowerCase().trim();
          if (!found && empIdByCandidate.has(low))
            found = empIdByCandidate.get(low);
          const compact = low.replace(/\s+/g, "");
          if (!found && empIdByCandidate.has(compact))
            found = empIdByCandidate.get(compact);
          return found;
        };

        if (!empKey) {
          const tryFields = [
            "empId",
            "empNo",
            "acNo",
            "AC-No",
            "AC No",
            "cardNo",
            "badge",
            "userid",
            "userId",
          ];
          for (const f of tryFields) {
            if (log[f]) {
              const hit = tryLookup(log[f]);
              if (hit) {
                empKey = hit;
                break;
              }
            }
          }
        }
        if (!empKey && log.name) {
          const ln = normalizeText(log.name);
          if (empIdByNameNorm.has(ln)) empKey = empIdByNameNorm.get(ln);
        }
        if (!empKey && log.name) {
          const ln = normalizeText(log.name);
          const logTokens = (ln || "").split(/\s+/).filter(Boolean);
          const score = new Map();
          logTokens.forEach((tk) => {
            if (!tk) return;
            const set = nameTokensMap.get(tk);
            if (!set) return;
            set.forEach((eid) => score.set(eid, (score.get(eid) || 0) + 1));
          });
          if (score.size) {
            let best = null,
              bestCount = 0,
              secondBestCount = 0;
            for (const [eid, cnt] of score.entries()) {
              if (cnt > bestCount) {
                secondBestCount = bestCount;
                best = eid;
                bestCount = cnt;
              } else if (cnt === bestCount) {
                const eidTokens = empTokensMap.get(eid) || [];
                const bestTokens = empTokensMap.get(best) || [];
                const lastLog = logTokens[logTokens.length - 1];
                if (
                  lastLog &&
                  eidTokens.includes(lastLog) &&
                  !bestTokens.includes(lastLog)
                )
                  best = eid;
                secondBestCount = Math.max(secondBestCount, cnt);
              } else if (cnt > secondBestCount) secondBestCount = cnt;
            }
            const hasUniqueLongToken = logTokens.some((t) => {
              if (!t || t.length < 4) return false;
              const set = nameTokensMap.get(t);
              return set && set.size === 1 && set.has(best);
            });
            if (
              best &&
              ((bestCount >= 2 && bestCount > secondBestCount) ||
                (bestCount === 1 && hasUniqueLongToken))
            ) {
              empKey = best;
            }
            if (!empKey) {
              const numeric = (v) =>
                v ? String(v).replace(/\D/g, "").replace(/^0+/, "") : "";
              const fields = [
                log.acNo,
                log["AC-No"],
                log["AC No"],
                log.empNo,
                log.cardNo,
                log.badge,
                log.userid,
                log.userId,
              ];
              for (const f of fields) {
                if (!f) continue;
                const nf = numeric(f);
                if (!nf) continue;
                if (digitsToEmpIds.has(nf)) {
                  const set = digitsToEmpIds.get(nf);
                  if (set.size === 1) {
                    empKey = Array.from(set)[0];
                    break;
                  }
                }
                for (const [candDigits, idSet] of digitsToEmpIds.entries()) {
                  if (!candDigits) continue;
                  if (nf.endsWith(candDigits) && idSet.size === 1) {
                    empKey = Array.from(idSet)[0];
                    break;
                  }
                }
                if (empKey) break;
              }
            }
          }
        }

        if (!empKey) return;
        const dateKey = dayjs(log.time).tz(LOCAL_TZ).format("YYYY-MM-DD");
        if (!logsByEmpDay[empKey]) logsByEmpDay[empKey] = {};
        if (!logsByEmpDay[empKey][dateKey])
          logsByEmpDay[empKey][dateKey] = { _rawLogs: [] };
        logsByEmpDay[empKey][dateKey]._rawLogs.push(log);
      });

      // Resolve each day using chronological position-based detection
      Object.keys(logsByEmpDay).forEach((empKey) => {
        Object.keys(logsByEmpDay[empKey]).forEach((dateKey) => {
          const dayObj = logsByEmpDay[empKey][dateKey];
          const rawLogs = dayObj._rawLogs || [];
          delete dayObj._rawLogs;

          const resolved = resolveTimePunches(rawLogs, {
            format: "hh:mm A",
            defaultBreak: false,
          });
          dayObj["Time In"] = resolved.timeIn ? [resolved.timeIn] : [];
          dayObj["Break Out"] = resolved.breakOut ? [resolved.breakOut] : [];
          dayObj["Break In"] = resolved.breakIn ? [resolved.breakIn] : [];
          dayObj["Time Out"] = resolved.timeOut ? [resolved.timeOut] : [];

          const otInLogs = rawLogs.filter((l) => {
            const st = l.state || l.State || "";
            return st === "Overtime In" || st === "OT In";
          });
          const otOutLogs = rawLogs.filter((l) => {
            const st = l.state || l.State || "";
            return st === "Overtime Out" || st === "OT Out";
          });
          dayObj["OT In"] = otInLogs.map((l) =>
            dayjs(l.time).tz(LOCAL_TZ).format("hh:mm A"),
          );
          dayObj["OT Out"] = otOutLogs.map((l) =>
            dayjs(l.time).tz(LOCAL_TZ).format("hh:mm A"),
          );
        });
      });

      // Merge WFH prescribed times for dates without biometric data
      try {
        const wfhRes = await axiosInstance.get("/work-from-home/public", {
          params: { start: cutStartParam, end: cutEndParam },
        });
        const wfhRecords = wfhRes.data?.data || [];
        wfhRecords.forEach((w) => {
          const wfhStart = dayjs(w.date).startOf("day");
          const wfhEnd = w.endDate ? dayjs(w.endDate).startOf("day") : wfhStart;
          let d = wfhStart;
          while (d.isBefore(wfhEnd.add(1, "day"))) {
            const dateKey = d.format("YYYY-MM-DD");
            const targets = w.empId ? [w.empId] : Object.keys(logsByEmpDay);
            targets.forEach((empKey) => {
              if (!logsByEmpDay[empKey]) logsByEmpDay[empKey] = {};
              if (!logsByEmpDay[empKey][dateKey]) {
                logsByEmpDay[empKey][dateKey] = {
                  "Time In": [],
                  "Break Out": [],
                  "Break In": [],
                  "Time Out": [],
                  "OT In": [],
                  "OT Out": [],
                };
              }
              const entry = logsByEmpDay[empKey][dateKey];
              if ((!entry["Time In"] || !entry["Time In"].length) && w.timeIn)
                entry["Time In"] = [w.timeIn];
              if (
                (!entry["Break Out"] || !entry["Break Out"].length) &&
                w.breakOut
              )
                entry["Break Out"] = [w.breakOut];
              if (
                (!entry["Break In"] || !entry["Break In"].length) &&
                w.breakIn
              )
                entry["Break In"] = [w.breakIn];
              if (
                (!entry["Time Out"] || !entry["Time Out"].length) &&
                w.timeOut
              )
                entry["Time Out"] = [w.timeOut];
            });
            d = d.add(1, "day");
          }
        });
      } catch (_) {
        /* WFH merge is optional */
      }

      setDtrLogs(logsByEmpDay);
    } catch (err) {
      console.error("Failed to merge logs from multiple records:", err);
      swalError("Error merging DTR logs from selected records");
      setDtrLogs({});
    } finally {
      setDtrLogsLoading(false);
    }
  };

  useEffect(() => {
    if (selectedRecords.length > 0 && employees.length) {
      // If restored from cache and we already have logs, skip re-fetching
      if (restoredFromCache.current && Object.keys(dtrLogs).length > 0) {
        restoredFromCache.current = false;
        return;
      }
      restoredFromCache.current = false;
      const loadAndFill = async () => {
        if (selectedRecords.length === 1) {
          await fetchDtrLogsByRecord(selectedRecords[0], employees);
        } else {
          await fetchAndMergeMultipleRecords(selectedRecords, employees);
        }
        // Show auto-fill chooser modal instead of auto-triggering
        setAutoFillPending(true);
      };
      loadAndFill();
    } else {
      setDtrLogs({});
    }
  }, [selectedRecords, employees]);

  useEffect(() => {
    async function getHolidays() {
      if (
        selectedRecord &&
        selectedRecord.DTR_Cut_Off?.start &&
        selectedRecord.DTR_Cut_Off?.end
      ) {
        const start = parseInLocalTz(selectedRecord.DTR_Cut_Off.start);
        const end = parseInLocalTz(selectedRecord.DTR_Cut_Off.end);

        if (!start.isValid() || !end.isValid()) {
          setHolidaysPH([]);
          setLocalHolidays([]);
          setSuspensions([]);
          return;
        }

        const years = Array.from(new Set([start.year(), end.year()])).filter(
          (y) => Number.isFinite(y),
        );
        const yearHolidayLists = await Promise.all(
          years.map((y) => fetchPhilippineHolidays(y)),
        );

        const holidays = yearHolidayLists.flat();
        const filtered = holidays
          .filter((h) => {
            const hDate = parseInLocalTz(h.date);
            if (!hDate.isValid()) return false;
            return (
              hDate.isSameOrAfter(start, "day") &&
              hDate.isSameOrBefore(end, "day")
            );
          })
          .map((h) => ({
            date: parseInLocalTz(h.date).format("YYYY-MM-DD"),
            name: h.localName,
            type: h.type,
          }));
        setHolidaysPH(filtered);
        // Fetch local holidays and suspensions in the same window
        try {
          const [lh, ss] = await Promise.all([
            axiosInstance.get(`/local-holidays`, {
              params: {
                start: start.format("YYYY-MM-DD"),
                end: end.format("YYYY-MM-DD"),
              },
            }),
            axiosInstance.get(`/suspensions`, {
              params: {
                start: start.format("YYYY-MM-DD"),
                end: end.format("YYYY-MM-DD"),
              },
            }),
          ]);
          setLocalHolidays(
            (lh.data?.data || []).map((h) => ({
              date: parseInLocalTz(h.date).isValid()
                ? parseInLocalTz(h.date).format("YYYY-MM-DD")
                : dayjs(h.date).format("YYYY-MM-DD"),
              endDate: h.endDate
                ? parseInLocalTz(h.endDate).isValid()
                  ? parseInLocalTz(h.endDate).format("YYYY-MM-DD")
                  : dayjs(h.endDate).format("YYYY-MM-DD")
                : null,
              name: h.name,
              type: "Local Holiday",
              location: h.location,
              notes: h.notes,
            })),
          );
          setSuspensions(
            (ss.data?.data || []).map((s) => ({
              date: parseInLocalTz(s.date).isValid()
                ? parseInLocalTz(s.date).format("YYYY-MM-DD")
                : dayjs(s.date).format("YYYY-MM-DD"),
              endDate: s.endDate
                ? parseInLocalTz(s.endDate).isValid()
                  ? parseInLocalTz(s.endDate).format("YYYY-MM-DD")
                  : dayjs(s.endDate).format("YYYY-MM-DD")
                : null,
              name: s.title,
              type: "Suspension",
              // Carried through so View DTR can name the time work was actually
              // suspended, the same way the printed form does.
              startTime: s.startTime || "",
              scope: s.scope,
              location: s.location,
              referenceType: s.referenceType,
              referenceNo: s.referenceNo,
              notes: s.notes,
            })),
          );
        } catch (e) {
          // Non-fatal
        }
      } else {
        setHolidaysPH([]);
        setLocalHolidays([]);
        setSuspensions([]);
      }
    }
    getHolidays();
  }, [selectedRecord]);

  // The trainings handed to the View DTR modal. Memoised because the modal now
  // rebuilds its rows when this prop changes: `employeeTrainings[id] || []`
  // minted a fresh empty array on every render of this page, which would have
  // rebuilt the table on every keystroke in the search box.
  const selectedEmployeeTrainings = useMemo(
    () => (selectedEmployee?.empId && employeeTrainings[selectedEmployee.empId]) || EMPTY_TRAININGS,
    [employeeTrainings, selectedEmployee]
  );

  // Approved leave / offset filings for the whole cut-off, in one request.
  useEffect(() => {
    let cancelled = false;
    async function loadLeaveOffsets() {
      if (!selectedRecord?.DTR_Cut_Off?.start) {
        setLeaveOffsetDays({});
        return;
      }
      const start = parseInLocalTz(selectedRecord.DTR_Cut_Off.start).format("YYYY-MM-DD");
      const end = parseInLocalTz(selectedRecord.DTR_Cut_Off.end).format("YYYY-MM-DD");
      const map = await fetchLeaveOffsetDaysBulk(start, end);
      if (!cancelled) setLeaveOffsetDays(map);
    }
    loadLeaveOffsets();
    return () => {
      cancelled = true;
    };
  }, [selectedRecord]);

  useEffect(() => {
    async function fetchTrainingsBulk() {
      if (!employees.length || !selectedRecord) {
        setEmployeeTrainings({});
        return;
      }
      try {
        setTrainingLoading(true);
        const start = dayjs(selectedRecord.DTR_Cut_Off.start).format(
          "YYYY-MM-DD",
        );
        const end = dayjs(selectedRecord.DTR_Cut_Off.end).format("YYYY-MM-DD");
        const res = await axiosInstance.get(`/trainings`, {
          params: { start, end },
        });
        const list = Array.isArray(res?.data?.data)
          ? res.data.data
          : Array.isArray(res?.data)
            ? res.data
            : [];

        // Filter to trainings overlapping the selected cut-off
        const startD = dayjs(selectedRecord.DTR_Cut_Off.start);
        const endD = dayjs(selectedRecord.DTR_Cut_Off.end);

        const inRange = list.filter((t) => {
          // `trainingDate` may hold one date, two ends, or every attended day,
          // so the span is its min and max. Reading index 1 as the end dropped
          // single-day trainings entirely and cut listed multi-day ones short.
          const span = trainingSpan(t);
          if (!span) return false;
          const s = dayjs(span.first);
          const e = dayjs(span.last);
          if (!s.isValid() || !e.isValid()) return false;
          return (
            s.isSameOrBefore(endD, "day") && e.isSameOrAfter(startD, "day")
          );
        });

        // Map per employee. Participation may be recorded against any of an
        // employee's biometric IDs, so alternates resolve back to the primary.
        const primaryByAnyId = new Map();
        employees.forEach((emp) => {
          if (!emp?.empId) return;
          [emp.empId, ...(emp.alternateEmpIds || [])]
            .filter(Boolean)
            // Trimmed on both sides: a stray space in an imported participant
            // row is enough to detach a training from its employee.
            .forEach((id) => primaryByAnyId.set(String(id).trim(), emp.empId));
        });
        const map = {};
        inRange.forEach((t) => {
          const parts = Array.isArray(t.participants) ? t.participants : [];
          parts.forEach((p) => {
            if (!p?.empId) return;
            const primary = primaryByAnyId.get(String(p.empId).trim());
            if (!primary) return;
            if (!map[primary]) map[primary] = [];
            if (!map[primary].includes(t)) map[primary].push(t);
          });
        });

        setEmployeeTrainings(map);
      } catch (_) {
        setEmployeeTrainings({});
      } finally {
        setTrainingLoading(false);
      }
    }
    fetchTrainingsBulk();
  }, [employees, selectedRecord]);

  const hasAnyDTRLogs = (emp, dtrDays, dtrLogs, selectedRecord) => {
    const ids = [emp?.empId, ...(emp?.alternateEmpIds || [])]
      .filter(Boolean)
      .map(String);
    if (!ids.length) return false;

    return dtrDays.some((dayNum) => {
      const cutStart = parseInLocalTz(selectedRecord?.DTR_Cut_Off?.start);
      if (!cutStart.isValid()) return false;
      const dateKey = cutStart.clone().date(dayNum).format("YYYY-MM-DD");
      for (const id of ids) {
        const dayLogs = dtrLogs?.[id]?.[dateKey];
        if (hasAnyPunches(dayLogs)) return true;
      }
      return false;
    });
  };

  // Memoize the list of employees with missing DTR to avoid O(n×m) on every render
  const missingDtrEmployees = useMemo(() => {
    if (!selectedRecord || !dtrDays.length) return [];
    return employees.filter(
      (emp) => !hasAnyDTRLogs(emp, dtrDays, dtrLogs, selectedRecord),
    );
  }, [employees, dtrDays, dtrLogs, selectedRecord]);

  // Memoize combined holidays to avoid creating new arrays on every render
  const allHolidays = useMemo(
    () => [...holidaysPH, ...localHolidays, ...suspensions],
    [holidaysPH, localHolidays, suspensions],
  );

  const dtrHeaderTitle = useMemo(() => {
    if (
      selectedRecord &&
      selectedRecord.DTR_Cut_Off?.start &&
      selectedRecord.DTR_Cut_Off?.end
    ) {
      const start = dayjs(selectedRecord.DTR_Cut_Off.start);
      const end = dayjs(selectedRecord.DTR_Cut_Off.end);

      if (start.isValid() && end.isValid()) {
        const monthName = start.format("MMMM");
        const startDay = start.date();
        const endDay = end.date();

        return `Daily Time Record (${monthName} ${startDay}-${endDay} Cut Off)`;
      }
    }
    return "Daily Time Record";
  }, [selectedRecord]);

  const handleViewDTR = (employee) => {
    setSelectedEmployee(employee);
    setViewDTRVisible(true);
  };

  const logDTRRecord = async (employee, selectedRecord, currentUser) => {
    if (!employee?.empId || !selectedRecord) return;

    const cutOff = `${dayjs(selectedRecord.DTR_Cut_Off.start).format(
      "MMMM DD, YYYY",
    )}-${dayjs(selectedRecord.DTR_Cut_Off.end).format("MMMM DD, YYYY")}`;

    const payload = {
      empId: employee.empId,
      docType: "DTR",
      reference: selectedRecord.DTR_Record_Name || "DTR Record",
      period: cutOff,
      description: `DTR for ${cutOff}`,
      createdBy: currentUser?.name || "HR",
      dateIssued: new Date(),
    };

    try {
      const existingRes = await axiosInstance.get(
        `/employee-docs/by-employee/${employee.empId}`,
      );

      const existingDocs = existingRes.data?.data || [];

      const isDuplicate = existingDocs.some(
        (doc) =>
          doc.docType === payload.docType &&
          doc.reference === payload.reference &&
          doc.period === payload.period,
      );

      if (isDuplicate) {
        return;
      }

      const res = await axiosInstance.post("/employee-docs", payload);

      if (!res.data?.success) {
        console.error("Failed to log DTR record:", res.data);
      }
    } catch (err) {
      console.error(
        "Failed to log DTR record:",
        err.response?.data || err.message,
      );
    }
  };

  const handleDownloadDTR = async (item) => {
    if (!item || !item.employee || !item.selectedRecord) return;

    await withLoading(async ({ updateProgress }) => {
      try {
        updateProgress(20, "Generating DTR PDF…");
        const pdfBlob = await generateDTRPdf({ ...item, download: true });

        updateProgress(60, "Preparing download…");
        const cutOff = `${dayjs(item.selectedRecord.DTR_Cut_Off.start).format(
          "MMMM DD, YYYY",
        )}-${dayjs(item.selectedRecord.DTR_Cut_Off.end).format("MMMM DD, YYYY")}`;

        const link = document.createElement("a");
        link.href = URL.createObjectURL(pdfBlob);
        link.download = `DTR_${item.employee.name}_${cutOff}.pdf`;
        link.click();

        updateProgress(80, "Logging record…");
        await logDTRRecord(item.employee, item.selectedRecord, currentUser);
      } catch (err) {
        console.error("Error downloading/logging DTR:", err);
        swalError("Failed to download or log DTR");
      }
    }, "Downloading DTR…");
  };

  // Validate printer-tray items before batch printing: each selected employee
  // should have Time In + Time Out on every day that has any record.
  const validateBatchPrint = () => {
    const employees = [];
    let ready = 0;
    let withMissing = 0;
    for (const item of printerTray) {
      const emp = item.employee || {};
      const logs = item.dtrLogs || {};
      const ids = [emp.empId, ...(emp.alternateEmpIds || [])].filter(Boolean).map(String);
      const dateKeys = new Set();
      ids.forEach((id) => {
        const byDate = logs[id];
        if (byDate) Object.keys(byDate).forEach((dk) => dateKeys.add(dk));
      });
      let missingDays = 0;
      dateKeys.forEach((dk) => {
        let ti = false;
        let to = false;
        ids.forEach((id) => {
          const d = logs[id]?.[dk];
          if (!d) return;
          const g = (k) => (Array.isArray(d[k]) ? d[k][0] : d[k]);
          if (isNonEmptyTimeString(g("Time In"))) ti = true;
          if (isNonEmptyTimeString(g("Time Out"))) to = true;
        });
        if (!(ti && to)) missingDays += 1;
      });
      if (missingDays > 0) {
        withMissing += 1;
        employees.push({ name: emp.name || emp.empId, missingDays });
      } else {
        ready += 1;
      }
    }
    return { total: printerTray.length, ready, withMissing, employees };
  };

  const handleDownloadAllDTRs = async () => {
    if (!printerTray.length) {
      swalWarning("Printer tray is empty");
      return;
    }

    // Pre-print validation: warn (but allow override) when records are incomplete.
    const validation = validateBatchPrint();
    if (validation.withMissing > 0) {
      const proceed = await new Promise((resolve) => {
        Modal.confirm({
          title: "Batch Print Validation",
          icon: <ExclamationCircleOutlined />,
          width: 480,
          content: (
            <div style={{ fontSize: 13 }}>
              <p style={{ margin: "4px 0" }}>Employees selected: <b>{validation.total}</b></p>
              <p style={{ margin: "4px 0" }}>Ready for printing: <b style={{ color: "#3f8600" }}>{validation.ready}</b></p>
              <p style={{ margin: "4px 0" }}>With missing records: <b style={{ color: "#cf1322" }}>{validation.withMissing}</b></p>
              <ul style={{ maxHeight: 150, overflowY: "auto", paddingLeft: 18, marginTop: 8 }}>
                {validation.employees.slice(0, 25).map((e, i) => (
                  <li key={i}>{e.name} — {e.missingDays} day(s) missing Time In/Out</li>
                ))}
              </ul>
              <p style={{ marginTop: 8 }}>Please review flagged records before printing. You may still proceed.</p>
            </div>
          ),
          okText: "Print anyway",
          cancelText: "Review first",
          onOk: () => resolve(true),
          onCancel: () => resolve(false),
        });
      });
      if (!proceed) return;
    }

    await withLoading(async ({ updateProgress }) => {
      try {
        updateProgress(10, "Generating batch DTR PDF…");
        await generateBatchDTRPdf(printerTray);
        swalSuccess("Batch DTR PDF downloaded.");

        const total = printerTray.length;
        for (let i = 0; i < total; i++) {
          const item = printerTray[i];
          const { employee, selectedRecord } = item;
          if (!employee || !selectedRecord) continue;

          updateProgress(
            10 + Math.round(((i + 1) / total) * 80),
            `Logging DTR ${i + 1} of ${total}…`,
          );

          try {
            await logDTRRecord(employee, selectedRecord, currentUser);
          } catch (err) {
            console.error(
              `Failed to log DTR for ${employee.name}:`,
              err.response?.data || err.message,
            );
          }
        }

        swalSuccess("All DTRs logged successfully.");
      } catch (err) {
        console.error("Failed to download or log batch DTRs:", err);
        swalError("Failed to download or log batch DTRs.");
      }
    }, "Downloading all DTRs…");
  };

  const handlePrintSelected = async (item) => {
    if (!item || !item.selectedRecord) return;

    const { employee, dtrDays, dtrLogs, selectedRecord } = item;

    try {
      const pdfBlob = await generateDTRPdf({
        employee,
        dtrDays,
        dtrLogs,
        selectedRecord,
        download: true,
      });

      const pdfUrl = URL.createObjectURL(pdfBlob);
      const iframe = document.createElement("iframe");
      iframe.style.display = "none";
      iframe.src = pdfUrl;
      document.body.appendChild(iframe);

      iframe.onload = async () => {
        iframe.contentWindow.focus();
        iframe.contentWindow.print();

        await logDTRRecord(employee, selectedRecord, currentUser);
      };
    } catch (err) {
      console.error("Failed to print/log DTR:", err);
      swalError("Failed to print DTR");
    }
  };

  const handleAddToPrinterTray = (employee, mergedLogs) => {
    setPrinterTray((prev) => {
      const exists = prev.some(
        (item) =>
          item.employee.empId === employee.empId &&
          item.selectedRecord.DTR_Record_Name ===
            selectedRecord.DTR_Record_Name,
      );
      if (exists) return prev;
      return [
        ...prev,
        {
          employee,
          dtrDays,
          dtrLogs: mergedLogs || dtrLogs,
          selectedRecord,
        },
      ];
    });

    swalSuccess(`${employee.name} DTR added to Printer Tray.`);
  };

  const handleClearPrinterTray = () => {
    setPrinterTray([]);
    swalSuccess("Printer Tray cleared.");
  };

  // ── Fill Time Records (bulk) ──
  // Delegates to the centralized mapper so Auto Fill, Flash Fill, Find Time
  // Record and batch printing classify punches identically (explicit biometric
  // type first, then Timekeeping-settings time windows).
  const resolveBioPunches = (bioPunches) => {
    const mapped = mapTimeRecordsToDtrFields({
      records: bioPunches,
      timekeepingSettings: tkWindowsRef.current,
    });
    const entry = {};
    if (mapped.timeIn) entry.timeIn = mapped.timeIn;
    if (mapped.breakOut) entry.breakOut = mapped.breakOut;
    if (mapped.breakIn) entry.breakIn = mapped.breakIn;
    if (mapped.timeOut) entry.timeOut = mapped.timeOut;
    return Object.keys(entry).length > 0 ? entry : null;
  };

  // Helper: get missing date count for employee
  const getEmployeeMissingCount = useCallback((emp, workDates) => {
    const ids = [emp.empId, ...(emp.alternateEmpIds || [])].filter(Boolean).map(String);
    let count = 0;
    for (const dateKey of workDates) {
      let found = false;
      for (const id of ids) {
        const dayLogs = dtrLogs?.[id]?.[dateKey];
        if (dayLogs) {
          const hasTI = isNonEmptyTimeString(Array.isArray(dayLogs["Time In"]) ? dayLogs["Time In"][0] : dayLogs["Time In"]);
          const hasTO = isNonEmptyTimeString(Array.isArray(dayLogs["Time Out"]) ? dayLogs["Time Out"][0] : dayLogs["Time Out"]);
          if (hasTI && hasTO) { found = true; break; }
        }
      }
      if (!found) count++;
    }
    return count;
  }, [dtrLogs]);

  // Build workDates from selected record (memoized)
  const fillWorkDates = useMemo(() => {
    if (!selectedRecord?.DTR_Cut_Off?.start || !selectedRecord?.DTR_Cut_Off?.end) return [];
    const cutStart = parseInLocalTz(selectedRecord.DTR_Cut_Off.start);
    const cutEnd = parseInLocalTz(selectedRecord.DTR_Cut_Off.end);
    if (!cutStart.isValid() || !cutEnd.isValid()) return [];

    const allDates = [];
    let d = cutStart.clone();
    while (d.isSameOrBefore(cutEnd, "day")) {
      const dow = d.day();
      if (dow !== 0 && dow !== 6) allDates.push(d.format("YYYY-MM-DD"));
      d = d.add(1, "day");
    }
    const holidaySet = new Set();
    [...holidaysPH, ...localHolidays, ...suspensions].forEach((h) => {
      const hs = parseInLocalTz(h.date);
      const he = h.endDate ? parseInLocalTz(h.endDate) : hs;
      let cur = hs.clone();
      while (cur.isSameOrBefore(he, "day")) {
        holidaySet.add(cur.format("YYYY-MM-DD"));
        cur = cur.add(1, "day");
      }
    });
    return allDates.filter((dt) => !holidaySet.has(dt));
  }, [selectedRecord, holidaysPH, localHolidays, suspensions]);

  // Employees filtered by the Fill modal filters
  const fillFilteredEmployees = useMemo(() => {
    let data = employees;
    if (fillDivisionFilter) data = data.filter((e) => e.division === fillDivisionFilter);
    if (fillSectionFilter) data = data.filter((e) => e.sectionOrUnit === fillSectionFilter);
    if (fillEmpTypeFilter) data = data.filter((e) => e.empType === fillEmpTypeFilter);
    if (fillSearchText) {
      const q = fillSearchText.toLowerCase();
      data = data.filter((e) =>
        (e.name || "").toLowerCase().includes(q) ||
        (e.empId || "").toLowerCase().includes(q) ||
        (e.empNo || "").toLowerCase().includes(q)
      );
    }
    if (fillOnlyMissing && fillWorkDates.length) {
      data = data.filter((e) => getEmployeeMissingCount(e, fillWorkDates) > 0);
    }
    return data;
  }, [employees, fillDivisionFilter, fillSectionFilter, fillEmpTypeFilter, fillSearchText, fillOnlyMissing, fillWorkDates, getEmployeeMissingCount]);

  // Options lists for the fill modal selects
  const fillDivisionOptions = useMemo(
    () => [...new Set(employees.map((e) => e.division).filter(Boolean))].sort().map((v) => ({ label: v, value: v })),
    [employees],
  );
  const fillSectionOptions = useMemo(() => {
    let data = employees;
    if (fillDivisionFilter) data = data.filter((e) => e.division === fillDivisionFilter);
    return [...new Set(data.map((e) => e.sectionOrUnit).filter(Boolean))].sort().map((v) => ({ label: v, value: v }));
  }, [employees, fillDivisionFilter]);
  const fillEmpTypeOptions = useMemo(
    () => [...new Set(employees.map((e) => e.empType).filter(Boolean))].sort().map((v) => ({ label: v, value: v })),
    [employees],
  );

  const openFillSetup = () => {
    // Opening the manual Flash Fill tool is an explicit "refresh/re-run" action,
    // so clear any cached "already filled" marker for this record/cut-off.
    const ctx = buildFlashFillCtx();
    if (ctx) {
      clearFlashFillDone(ctx);
      // The session record has to be cleared alongside the stored marker, or a
      // deliberate manual re-run would still be suppressed by this session's
      // earlier dismissal.
      flashFillAnsweredRef.current.delete(`${ctx.recordId}|${ctx.start}|${ctx.end}`);
    }
    setFillDivisionFilter(null);
    setFillSectionFilter(null);
    setFillEmpTypeFilter(null);
    setFillSearchText("");
    setFillOnlyMissing(true);
    setFillSetupVisible(true);
  };

  // ── Auto-fill missing time records after log loading ──
  // Employees with at least one missing time record this cut-off — the only
  // ones Auto-Fill can act on. Feeds the per-type counts and the
  // "Specific employees" picker.
  const autoFillCandidates = useMemo(() => {
    if (!fillWorkDates.length || !employees.length) return [];
    return employees
      .map((emp) => ({ emp, missing: getEmployeeMissingCount(emp, fillWorkDates) }))
      .filter((c) => c.missing > 0 && c.emp.empId);
  }, [employees, fillWorkDates, getEmployeeMissingCount]);

  const autoFillCounts = useMemo(() => {
    let regular = 0;
    let cos = 0;
    for (const { emp } of autoFillCandidates) {
      if (matchesAutoFillType(emp, "Contract of Service")) cos++;
      else regular++;
    }
    return { regular, cos, total: regular + cos };
  }, [autoFillCandidates]);

  const autoFillEmployeeOptions = useMemo(
    () =>
      autoFillCandidates
        .map(({ emp, missing }) => ({
          value: String(emp.empId),
          label: `${emp.name || emp.empId} (${emp.empId})`,
          empType: emp.empType,
          missing,
        }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [autoFillCandidates],
  );

  // Selections that are still candidates (a pick can stop being one once its
  // records are filled by another route).
  const autoFillSelectedIds = useMemo(() => {
    const valid = new Set(autoFillEmployeeOptions.map((o) => o.value));
    return autoFillEmpIds.filter((id) => valid.has(id));
  }, [autoFillEmpIds, autoFillEmployeeOptions]);

  // Cache context for Flash Fill — scoped by record + cut-off range so a marker
  // can never be re-used across a different record, date range or cut-off.
  const buildFlashFillCtx = useCallback(() => {
    if (!selectedRecord?._id) return null;
    const start = selectedRecord?.DTR_Cut_Off?.start
      ? dayjs(selectedRecord.DTR_Cut_Off.start).isValid()
        ? dayjs(selectedRecord.DTR_Cut_Off.start).format("YYYY-MM-DD")
        : ""
      : "";
    const end = selectedRecord?.DTR_Cut_Off?.end
      ? dayjs(selectedRecord.DTR_Cut_Off.end).isValid()
        ? dayjs(selectedRecord.DTR_Cut_Off.end).format("YYYY-MM-DD")
        : ""
      : "";
    return { recordId: String(selectedRecord._id), start, end };
  }, [selectedRecord]);

  /**
   * Cut-offs whose Flash Fill prompt has already been answered in this session.
   *
   * The localStorage marker is the durable record, but it is only written when
   * a run FINISHES. Answering the chooser with Skip, the X or the mask wrote
   * nothing, so the prompt reappeared on the very next selection of the same
   * record — which is the nag being reported. A dismissal is an answer, so it
   * now settles the question too.
   *
   * The ref backs the marker up rather than replacing it: localStorage can be
   * unavailable (private window, storage disabled) and `markFlashFillDone` is a
   * silent no-op there, which would leave the prompt un-suppressible.
   */
  const flashFillAnsweredRef = useRef(new Set());

  const flashFillKeyOf = (ctx) =>
    ctx ? `${ctx.recordId}|${ctx.start}|${ctx.end}` : null;

  /** Record that the chooser has been answered for this cut-off, however. */
  const dismissFlashFillPrompt = useCallback(
    (how) => {
      const ctx = buildFlashFillCtx();
      if (!ctx) return;
      flashFillAnsweredRef.current.add(flashFillKeyOf(ctx));
      markFlashFillDone(ctx, { dismissed: how, at: Date.now() });
    },
    [buildFlashFillCtx],
  );

  /** True once this cut-off's prompt has been answered, by either record. */
  const flashFillAlreadyAnswered = useCallback(() => {
    const ctx = buildFlashFillCtx();
    if (!ctx) return false;
    return (
      flashFillAnsweredRef.current.has(flashFillKeyOf(ctx)) || isFlashFillDone(ctx)
    );
  }, [buildFlashFillCtx]);

  const runAutoFill = async (empTypeFilter, empIds = []) => {
    if (!selectedRecord || autoFillRunning) return;
    const cutStart = parseInLocalTz(selectedRecord.DTR_Cut_Off.start);
    const cutEnd = parseInLocalTz(selectedRecord.DTR_Cut_Off.end);
    if (!cutStart.isValid() || !cutEnd.isValid()) return;

    const s = cutStart.format("YYYY-MM-DD");
    const e = cutEnd.format("YYYY-MM-DD");

    // Target employees: the picked ones, or everyone of the chosen type.
    let targetEmployees = autoFillCandidates.map((c) => c.emp);
    if (empTypeFilter === AUTO_FILL_SPECIFIC) {
      const picked = new Set(empIds.map(String));
      targetEmployees = targetEmployees.filter((emp) => picked.has(String(emp.empId)));
    } else if (empTypeFilter) {
      targetEmployees = targetEmployees.filter((emp) => matchesAutoFillType(emp, empTypeFilter));
    }
    if (!targetEmployees.length) {
      setAutoFillRunning(false);
      setAutoFillPending(false);
      setAutoFillModalVisible(false);
      // Nothing to fill still settles the question for this cut-off. Without
      // this the marker was never written, so re-selecting the record opened
      // the chooser again to offer a job with no work in it.
      dismissFlashFillPrompt("nothing-to-fill");
      return;
    }

    const total = targetEmployees.length;
    autoFillCancelRef.current = false;
    setAutoFillProgress({ current: 0, total, currentName: "", filled: 0, skipped: 0 });
    setAutoFillRunning(true);

    let totalFilled = 0;
    let totalSkipped = 0;
    const newResolutions = {};

    // Process in concurrent batches of 5
    const BATCH_SIZE = 5;
    for (let batchStart = 0; batchStart < total; batchStart += BATCH_SIZE) {
      if (autoFillCancelRef.current) break;
      const batch = targetEmployees.slice(batchStart, batchStart + BATCH_SIZE);

      const results = await Promise.allSettled(
        batch.map(async (emp, idx) => {
          const globalIdx = batchStart + idx;
          const empLabel = emp.name || emp.empId;
          setAutoFillProgress((prev) => ({ ...prev, current: globalIdx + 1, currentName: empLabel }));

          const ids = [emp.empId, ...(emp.alternateEmpIds || [])].filter(Boolean).map(String);
          const missingDates = fillWorkDates.filter((dateKey) => {
            for (const id of ids) {
              const dayLogs = dtrLogs?.[id]?.[dateKey];
              if (dayLogs) {
                const hasTI = isNonEmptyTimeString(Array.isArray(dayLogs["Time In"]) ? dayLogs["Time In"][0] : dayLogs["Time In"]);
                const hasTO = isNonEmptyTimeString(Array.isArray(dayLogs["Time Out"]) ? dayLogs["Time Out"][0] : dayLogs["Time Out"]);
                if (hasTI && hasTO) return false;
              }
            }
            return true;
          });

          if (!missingDates.length) return { empId: emp.empId, status: "skipped" };

          const bioRes = await axiosInstance.get("/dtr-resolutions/search-biometric", {
            params: { empId: emp.empId, startDate: s, endDate: e },
          });
          const bioData = bioRes.data?.success ? (bioRes.data.data || {}) : {};

          const entries = [];
          for (const dateKey of missingDates) {
            const punches = bioData[dateKey];
            if (!punches || !punches.length) continue;
            const resolved = resolveBioPunches(punches);
            if (resolved) entries.push({ dateKey, ...resolved, source: "biometric" });
          }

          if (!entries.length) return { empId: emp.empId, status: "skipped" };

          await axiosInstance.post("/dtr-resolutions/bulk", {
            empId: emp.empId,
            recordId: selectedRecord._id,
            entries,
          });

          return { empId: emp.empId, status: "filled", entries };
        })
      );

      for (const result of results) {
        if (result.status === "fulfilled" && result.value) {
          if (result.value.status === "filled") {
            totalFilled++;
            const empResMap = {};
            result.value.entries.forEach((ent) => { empResMap[ent.dateKey] = ent; });
            newResolutions[result.value.empId] = empResMap;
          } else {
            totalSkipped++;
          }
        } else {
          totalSkipped++;
        }
      }

      setAutoFillProgress((prev) => ({
        ...prev,
        current: Math.min(batchStart + BATCH_SIZE, total),
        filled: totalFilled,
        skipped: totalSkipped,
      }));
    }

    setFillResolutions((prev) => {
      const merged = { ...prev };
      for (const [empId, dateMap] of Object.entries(newResolutions)) {
        merged[empId] = { ...(merged[empId] || {}), ...dateMap };
      }
      return merged;
    });

    setAutoFillRunning(false);
    setAutoFillPending(false);
    setAutoFillModalVisible(false);

    // Remember that this record/cut-off has been Flash-Filled so the automatic
    // chooser does not pop up again on re-selection.
    const ctx = buildFlashFillCtx();
    if (ctx) {
      flashFillAnsweredRef.current.add(`${ctx.recordId}|${ctx.start}|${ctx.end}`);
      markFlashFillDone(ctx, { filled: totalFilled, processed: total });
    }

    // Batch summary
    swalInfo(
      `Auto Fill completed.\n\nEmployees processed: ${total}\nFilled from biometrics: ${totalFilled}\nSkipped (already complete or no biometric data): ${totalSkipped}`
    );
  };

  // Show auto-fill chooser modal when logs are loaded and fillWorkDates are available.
  // Skip the automatic popup if this record/cut-off was already Flash-Filled
  // (cached) — HR can still re-run manually via the toolbar Auto-fill button.
  useEffect(() => {
    if (autoFillPending && !dtrLogsLoading && !autoFillRunning && fillWorkDates.length > 0 && employees.length > 0) {
      if (flashFillAlreadyAnswered()) {
        setAutoFillPending(false);
        return;
      }
      setAutoFillModalVisible(true);
    }
  }, [
    autoFillPending,
    dtrLogsLoading,
    autoFillRunning,
    fillWorkDates,
    employees,
    flashFillAlreadyAnswered,
  ]);

  const startFill = async () => {
    if (!selectedRecord) return;
    const cutStart = parseInLocalTz(selectedRecord.DTR_Cut_Off.start);
    const cutEnd = parseInLocalTz(selectedRecord.DTR_Cut_Off.end);
    if (!cutStart.isValid() || !cutEnd.isValid()) return;

    const s = cutStart.format("YYYY-MM-DD");
    const e = cutEnd.format("YYYY-MM-DD");

    const targetEmployees = fillFilteredEmployees;
    if (!targetEmployees.length) {
      swalWarning("No employees match the current filters.");
      return;
    }

    const total = targetEmployees.length;
    fillCancelRef.current = false;
    setFillProgress({ current: 0, total, currentName: "", filled: 0, skipped: 0, log: [] });
    setFillRunning(true);

    let totalFilled = 0;
    let totalSkipped = 0;
    const log = [];
    const newResolutions = {};

    for (let i = 0; i < total; i++) {
      if (fillCancelRef.current) break;
      const emp = targetEmployees[i];
      const empLabel = emp.name || emp.empId;
      setFillProgress((prev) => ({ ...prev, current: i + 1, currentName: empLabel }));

      try {
        const ids = [emp.empId, ...(emp.alternateEmpIds || [])].filter(Boolean).map(String);
        const missingDates = fillWorkDates.filter((dateKey) => {
          for (const id of ids) {
            const dayLogs = dtrLogs?.[id]?.[dateKey];
            if (dayLogs) {
              const hasTI = isNonEmptyTimeString(Array.isArray(dayLogs["Time In"]) ? dayLogs["Time In"][0] : dayLogs["Time In"]);
              const hasTO = isNonEmptyTimeString(Array.isArray(dayLogs["Time Out"]) ? dayLogs["Time Out"][0] : dayLogs["Time Out"]);
              if (hasTI && hasTO) return false;
            }
          }
          return true;
        });

        if (!missingDates.length) {
          totalSkipped++;
          log.push({ name: empLabel, status: "complete", detail: "All dates already have records" });
          setFillProgress((prev) => ({ ...prev, skipped: totalSkipped, log: [...log] }));
          continue;
        }

        const bioRes = await axiosInstance.get("/dtr-resolutions/search-biometric", {
          params: { empId: emp.empId, startDate: s, endDate: e },
        });
        const bioData = bioRes.data?.success ? (bioRes.data.data || {}) : {};

        const entries = [];
        for (const dateKey of missingDates) {
          const punches = bioData[dateKey];
          if (!punches || !punches.length) continue;
          const resolved = resolveBioPunches(punches);
          if (resolved) entries.push({ dateKey, ...resolved, source: "biometric" });
        }

        if (!entries.length) {
          totalSkipped++;
          log.push({ name: empLabel, status: "no-data", detail: `${missingDates.length} missing date(s), no biometric data found` });
          setFillProgress((prev) => ({ ...prev, skipped: totalSkipped, log: [...log] }));
          continue;
        }

        await axiosInstance.post("/dtr-resolutions/bulk", {
          empId: emp.empId,
          recordId: selectedRecord._id,
          entries,
        });

        // Store filled resolutions for DayTiles overlay
        const empResMap = {};
        entries.forEach((ent) => { empResMap[ent.dateKey] = ent; });
        newResolutions[emp.empId] = empResMap;

        totalFilled++;
        log.push({ name: empLabel, status: "filled", detail: `${entries.length} date(s) filled from ${missingDates.length} missing` });
        setFillProgress((prev) => ({ ...prev, filled: totalFilled, log: [...log] }));
      } catch {
        totalSkipped++;
        log.push({ name: empLabel, status: "error", detail: "API error" });
        setFillProgress((prev) => ({ ...prev, skipped: totalSkipped, log: [...log] }));
      }
    }

    // Merge filled resolutions into state so DayTiles reflect them
    setFillResolutions((prev) => {
      const merged = { ...prev };
      for (const [empId, dateMap] of Object.entries(newResolutions)) {
        merged[empId] = { ...(merged[empId] || {}), ...dateMap };
      }
      return merged;
    });

    setFillRunning(false);
    // A completed manual Flash Fill also satisfies the cache so the automatic
    // chooser won't re-prompt for this record/cut-off.
    if (!fillCancelRef.current) {
      const ctx = buildFlashFillCtx();
      if (ctx) markFlashFillDone(ctx, { filled: totalFilled, manual: true });
      swalSuccess(
        `Done! Filled time records for ${totalFilled} employee${totalFilled !== 1 ? "s" : ""}.` +
          (totalSkipped > 0 ? ` ${totalSkipped} skipped.` : "")
      );
    } else {
      swalInfo(`Cancelled. Filled ${totalFilled} employee${totalFilled !== 1 ? "s" : ""} before cancellation.`);
    }
  };

  const handleAddSelectedToTray = () => {
    const keySet = new Set(selectedRowKeys);
    const selectedEmployees = employees.filter((emp) =>
      keySet.has(
        emp.stableKey || emp._id || emp.empId || emp.empNo || emp.name,
      ),
    );

    let newItemsCount = 0;
    setPrinterTray((prev) => {
      const newItems = [];
      selectedEmployees.forEach((employee) => {
        const exists = prev.some(
          (item) =>
            item.employee.empId === employee.empId &&
            item.selectedRecord.DTR_Record_Name ===
              selectedRecord.DTR_Record_Name,
        );
        if (!exists) {
          newItems.push({
            employee,
            dtrDays,
            dtrLogs,
            selectedRecord,
          });
        }
      });

      newItemsCount = newItems.length;
      return [...prev, ...newItems];
    });

    if (newItemsCount > 0) {
      swalSuccess(`${newItemsCount} DTR(s) added to Printer Tray.`);
    } else {
      swalInfo("Selected DTR(s) are already in the tray.");
    }
    setSelectedRowKeys([]);
  };

  const columnsBase = useMemo(
    () => [
      {
        title: "Employee No / Type",
        key: "empNoType",
        width: 100,
        render: (_, record) => {
          const color = record.empType === "Regular" ? "#389e0d" : "#fa8c16";
          return (
            <div style={{ width: 150, minWidth: 150, maxWidth: 150 }}>
              <div style={{ fontWeight: "bold", fontSize: "14px", color }}>
                {record.empNo}
              </div>
              <div style={{ fontSize: "12px", color, fontWeight: 500 }}>
                {record.empType}
              </div>
            </div>
          );
        },
      },
      {
        title: "Name / Position",
        key: "namePosition",
        width: 230,
        render: (_, record) => {
          const divisionAcronym =
            divisionAcronyms[record.division] || record.division;
          const sectionAcronym =
            sectionUnitAcronymsFlat[record.sectionOrUnit] ||
            record.sectionOrUnit ||
            "";

          const posAcr = computePositionAcronym(record.position);
          const showAcronym = record.empType === "Regular";
          const positionDisplay = showAcronym
            ? posAcr || record.position
            : record.position;

          return (
            <div style={{ width: 250, minWidth: 250, maxWidth: 250 }}>
              <strong>{record.name}</strong>
              {record.position && (
                <div
                  style={{ fontSize: "12px", color: "#888" }}
                  title={showAcronym ? record.position : undefined}
                >
                  {positionDisplay}
                </div>
              )}
              {(record.division || record.sectionOrUnit) && (
                <div style={{ fontSize: "12px", color: "#666" }}>
                  {divisionAcronym} {sectionAcronym && `| ${sectionAcronym}`}
                </div>
              )}
            </div>
          );
        },
      },
      {
        title: "Employee ID",
        dataIndex: "empId",
        key: "empId",
        width: 70,
        align: "center",
        render: (_, record) => {
          const ids = [record.empId, ...(record.alternateEmpIds || [])]
            .filter(Boolean)
            .join(", ");

          return (
            <div style={{ width: 70, minWidth: 70, maxWidth: 70 }}>{ids}</div>
          );
        },
      },
      {
        title: dtrHeaderTitle,
        key: "dailyTimeRecord",
        width: 500,
        render: (_, record) =>
          visibleDtrDays.length > 0 ? (
            <DTRDayTiles
              days={visibleDtrDays}
              emp={record}
              selectedRecord={selectedRecord}
              divisionColors={divisionColors}
              divisionAcronyms={divisionAcronyms}
              holidaysPH={allHolidays}
              trainingLoading={trainingLoading}
              fillResolutions={fillResolutions}
              wfhDays={wfhDays}
              leaveOffsetDays={leaveOffsetDays}
              getEmployeeDayLogs={(emp, dateKey) => {
                const ids = [emp.empId, ...(emp.alternateEmpIds || [])].filter(
                  Boolean,
                );
                for (const id of ids) {
                  if (dtrLogs[id]?.[dateKey]) return dtrLogs[id][dateKey];
                }
                return null;
              }}
              getTrainingDetailsOnDay={(emp, dateKey) => {
                const trainings = employeeTrainings[emp.empId] || [];
                const d = parseInLocalTz(dateKey);
                const ids = new Set(
                  [emp.empId, ...(emp.alternateEmpIds || [])]
                    .filter(Boolean)
                    .map((v) => String(v).trim()),
                );
                return trainings.find((t) =>
                  trainingCoversDay(t, d, parseInLocalTz, ids),
                );
              }}
            />
          ) : (
            <span style={{ color: "#888" }}>Select DTR Record</span>
          ),
      },
    ],
    [
      visibleDtrDays,
      dtrLogs,
      selectedRecord,
      dtrHeaderTitle,
      allHolidays,
      employeeTrainings,
      trainingLoading,
      fillResolutions,
      wfhDays,
      leaveOffsetDays,
    ],
  );

  const actionsColumn = useMemo(
    () => ({
      title: "Actions",
      key: "actions",
      width: 100,
      render: (_, record) => (
        <Space size="middle">
          <Button
            type="primary"
            size="small"
            icon={<EyeOutlined />}
            loading={viewActionLoadingKey === getEmployeeUiKey(record)}
            onClick={() =>
              runRowAction(
                setViewActionLoadingKey,
                getEmployeeUiKey(record),
                () => handleViewDTR(record),
              )
            }
            style={{ fontSize: 12 }}
          />

          <Button
            type="default"
            size="small"
            icon={<PrinterOutlined />}
            loading={trayActionLoadingKey === getEmployeeUiKey(record)}
            onClick={() =>
              runRowAction(
                setTrayActionLoadingKey,
                getEmployeeUiKey(record),
                () => handleAddToPrinterTray(record),
              )
            }
            style={{ fontSize: 12 }}
          />
        </Space>
      ),
    }),
    [viewActionLoadingKey, trayActionLoadingKey],
  );

  const columns = useMemo(
    () =>
      selectedDtrRecord.length > 0
        ? [...columnsBase, actionsColumn]
        : columnsBase,
    [selectedDtrRecord, columnsBase, actionsColumn],
  );

  const empTypeOptions = useMemo(
    () =>
      [...new Set(employees.map((emp) => emp.empType).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b))
        .map((type) => ({ label: type, value: type })),
    [employees],
  );

  const sectionOrUnitOptions = useMemo(
    () =>
      [...new Set(employees.map((emp) => emp.sectionOrUnit).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b))
        .map((s) => ({ label: s, value: s })),
    [employees],
  );

  const handlePreviewForm48 = (employee, record, trayItem) => {
    // A tray item's dtrLogs can be a truthy-but-empty object if it was added
    // to the tray before the live dtrLogs fetch had finished — `||` alone
    // wouldn't fall back in that case, producing a DTR form with a correct
    // header but blank time-record cells. Fall back whenever the tray item
    // has no actual per-employee log data.
    const trayLogsHaveData = trayItem?.dtrLogs && Object.keys(trayItem.dtrLogs).length > 0;
    return generateDTRPdf({
      employee,
      dtrDays: trayItem?.dtrDays || dtrDays,
      dtrLogs: trayLogsHaveData ? trayItem.dtrLogs : dtrLogs,
      selectedRecord: record,
    });
  };

  const onSelectChange = (newSelectedRowKeys) => {
    setSelectedRowKeys(newSelectedRowKeys);
  };

  const rowSelection = {
    selectedRowKeys,
    onChange: onSelectChange,
  };

  return (
    <div ref={containerRef} style={{ position: "relative" }}>
      <Title level={3} style={{ marginBottom: 16 }}>
        Process Daily Time Records
      </Title>

      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          marginBottom: 16,
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        <DTRFilters
          selectedDtrRecord={selectedDtrRecord}
          setSelectedDtrRecord={setSelectedDtrRecord}
          dtrRecords={dtrRecords}
          searchText={searchText}
          setSearchText={setSearchText}
          empTypeFilter={empTypeFilter}
          setEmpTypeFilter={setEmpTypeFilter}
          empTypeOptions={empTypeOptions}
          sectionOrUnitFilter={sectionOrUnitFilter}
          setSectionOrUnitFilter={setSectionOrUnitFilter}
          sectionOrUnitOptions={sectionOrUnitOptions}
          dtrLogsLoading={dtrLogsLoading}
          dateRangeFilter={dateRangeFilter}
          setDateRangeFilter={setDateRangeFilter}
          selectedRecord={selectedRecord}
          filteredCount={filteredEmployees.length}
          totalCount={employees.length}
        />

        <Space size={4}>
          {selectedDtrRecord.length > 0 && (
            <>
              <Tooltip title="No time records">
                <Button
                  type="primary"
                  danger
                  icon={<ExclamationCircleOutlined />}
                  onClick={() => {
                    if (!selectedRecord) return;
                    setFilteredEmployees(missingDtrEmployees);
                    swalWarning(
                      `Showing ${missingDtrEmployees.length} employees with no DTR at all`,
                    );
                  }}
                >
                  ({missingDtrEmployees.length})
                </Button>
              </Tooltip>
              <Tooltip title="Reset Filter">
                <Button
                  type="primary"
                  icon={<UndoOutlined />}
                  onClick={() => {
                    setFilteredEmployees(sortEmployees(employees));
                  }}
                />
              </Tooltip>
              <Tooltip title="Add to Tray">
                <Button
                  type="primary"
                  icon={<PlusSquareOutlined />}
                  onClick={handleAddSelectedToTray}
                  disabled={!selectedRowKeys.length}
                >
                  ({selectedRowKeys.length})
                </Button>
              </Tooltip>
              <Tooltip title="Auto-fill missing time records from DTR Data">
                <Button
                  icon={<ThunderboltOutlined />}
                  onClick={openFillSetup}
                />
              </Tooltip>
            </>
          )}
          <Tooltip title="Printer Tray">
            <Badge count={printerTray.length} overflowCount={99}>
              <Button
                icon={<MenuOutlined />}
                type="primary"
                onClick={() => setDrawerVisible(true)}
                disabled={printerTray.length === 0}
              />
            </Badge>
          </Tooltip>
        </Space>
      </div>

      {employeesLoading ? (
        <Spin size="large" style={{ display: "block", margin: "48px auto" }} />
      ) : (
        <>
          {dtrLogsLoading && (
            <div style={{ marginBottom: 12, padding: "8px 0" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
                <Spin size="small" />
                <span style={{ fontSize: 13, color: "#555" }}>
                  {dtrLogsProgress.total > 0
                    ? `Loading time records… ${dtrLogsProgress.loaded.toLocaleString()} / ${dtrLogsProgress.total.toLocaleString()}`
                    : "Preparing time records…"}
                </span>
              </div>
              <Progress
                percent={
                  dtrLogsProgress.total > 0
                    ? Math.round((dtrLogsProgress.loaded / dtrLogsProgress.total) * 100)
                    : 0
                }
                size="small"
                status="active"
              />
            </div>
          )}
          {/* The day tiles are only meaningful once the WHOLE cut-off has
              arrived. Rendering the table against a half-loaded (or previously
              cached) log set made records appear, change and disappear as pages
              streamed in, so the grid is held behind a skeleton until the data
              is complete and consistent. */}
          {dtrLogsLoading ? (
            <Skeleton active title={false} paragraph={{ rows: 8 }} />
          ) : (
            <DTRTable
              columns={columns}
              dataSource={filteredEmployees}
              loading={false}
              dtrDays={dtrDays}
              dtrLogs={dtrLogs}
              selectedRecord={selectedRecord}
              hasAnyDTRLogs={hasAnyDTRLogs}
              handleViewDTR={handleViewDTR}
              handlePrintSelected={handlePrintSelected}
              handleAddToPrinterTray={handleAddToPrinterTray}
              selectedDtrRecord={selectedDtrRecord}
              rowSelection={selectedDtrRecord.length > 0 ? rowSelection : null}
            />
          )}
        </>
      )}

      <PrinterTrayDrawer
        visible={drawerVisible}
        onClose={() => setDrawerVisible(false)}
        printerTray={printerTray}
        handleViewDTR={handleViewDTR}
        handlePrintSelected={handlePrintSelected}
        handleDownloadDTR={handleDownloadDTR}
        handleDownloadAllDTRs={handleDownloadAllDTRs}
        handleClearPrinterTray={handleClearPrinterTray}
        handlePreviewForm48={handlePreviewForm48}
      />

      {selectedEmployee && (
        <ViewDTR
          visible={viewDTRVisible}
          onClose={() => setViewDTRVisible(false)}
          employee={selectedEmployee}
          dtrDays={dtrDays}
          dtrLogs={dtrLogs}
          selectedRecord={selectedRecord}
          holidaysPH={allHolidays}
          trainings={selectedEmployeeTrainings}
          trainingLoading={trainingLoading}
          onSaveToTray={handleAddToPrinterTray}
          onPreviewForm48={handlePrintSelected}
        />
      )}

      {/* Auto-Fill Missing Time Records — Chooser Modal */}
      <Modal
        title={
          <Space size={8}>
            <ThunderboltOutlined style={{ color: "#faad14" }} />
            <span style={{ fontWeight: 600 }}>Auto-Fill Missing Time Records</span>
          </Space>
        }
        open={autoFillModalVisible}
        onCancel={() => {
          if (autoFillRunning) {
            autoFillCancelRef.current = true;
          } else {
            setAutoFillModalVisible(false);
            setAutoFillPending(false);
            // Closing IS an answer — don't ask again for this cut-off.
            dismissFlashFillPrompt("closed");
          }
        }}
        footer={autoFillRunning ? (
          <Button
            danger
            onClick={() => { autoFillCancelRef.current = true; }}
          >
            Cancel
          </Button>
        ) : (
          <Space>
            <Button
              onClick={() => {
                setAutoFillModalVisible(false);
                setAutoFillPending(false);
                dismissFlashFillPrompt("skipped");
              }}
            >
              Skip
            </Button>
            <Button
              type="primary"
              icon={<ThunderboltOutlined />}
              disabled={
                autoFillCounts.total === 0 ||
                (autoFillEmpType === AUTO_FILL_SPECIFIC && autoFillSelectedIds.length === 0)
              }
              onClick={() => runAutoFill(autoFillEmpType, autoFillSelectedIds)}
            >
              {autoFillEmpType === AUTO_FILL_SPECIFIC && autoFillSelectedIds.length
                ? `Start Auto-Fill (${autoFillSelectedIds.length})`
                : "Start Auto-Fill"}
            </Button>
          </Space>
        )}
        width={480}
        maskClosable={!autoFillRunning}
        closable={!autoFillRunning}
        destroyOnClose
      >
        {!autoFillRunning ? (
          <div>
            <p style={{ marginBottom: 12, color: "#555" }}>
              Choose which employees to auto-fill: everyone, one employee type, or
              specific employees.
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <Button
                block
                type={autoFillEmpType === null ? "primary" : "default"}
                ghost={autoFillEmpType === null}
                onClick={() => setAutoFillEmpType(null)}
                style={{ textAlign: "left", height: "auto", padding: "10px 16px" }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span><TeamOutlined /> All Employees</span>
                  <Tag>{autoFillCounts.total} with missing records</Tag>
                </div>
              </Button>
              <Button
                block
                type={autoFillEmpType === "Regular" ? "primary" : "default"}
                ghost={autoFillEmpType === "Regular"}
                onClick={() => setAutoFillEmpType("Regular")}
                style={{ textAlign: "left", height: "auto", padding: "10px 16px" }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ color: "#389e0d" }}>● Regular</span>
                  <Tag color="green">{autoFillCounts.regular} with missing records</Tag>
                </div>
              </Button>
              <Button
                block
                type={autoFillEmpType === "Contract of Service" ? "primary" : "default"}
                ghost={autoFillEmpType === "Contract of Service"}
                onClick={() => setAutoFillEmpType("Contract of Service")}
                style={{ textAlign: "left", height: "auto", padding: "10px 16px" }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ color: "#fa8c16" }}>● Contract of Service</span>
                  <Tag color="orange">{autoFillCounts.cos} with missing records</Tag>
                </div>
              </Button>
              <Button
                block
                type={autoFillEmpType === AUTO_FILL_SPECIFIC ? "primary" : "default"}
                ghost={autoFillEmpType === AUTO_FILL_SPECIFIC}
                onClick={() => setAutoFillEmpType(AUTO_FILL_SPECIFIC)}
                disabled={autoFillCounts.total === 0}
                style={{ textAlign: "left", height: "auto", padding: "10px 16px" }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span><UserOutlined /> Specific employees</span>
                  <Tag color={autoFillSelectedIds.length ? "blue" : undefined}>
                    {autoFillSelectedIds.length} selected
                  </Tag>
                </div>
              </Button>
              {autoFillEmpType === AUTO_FILL_SPECIFIC && (
                <Select
                  mode="multiple"
                  allowClear
                  showSearch
                  autoFocus
                  placeholder="Search by name or employee ID"
                  value={autoFillSelectedIds}
                  onChange={setAutoFillEmpIds}
                  options={autoFillEmployeeOptions}
                  optionFilterProp="label"
                  maxTagCount="responsive"
                  style={{ width: "100%" }}
                  notFoundContent="No employee with missing records matches"
                  optionRender={(opt) => (
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{opt.data.label}</span>
                      <span style={{ flexShrink: 0 }}>
                        <Tag
                          color={opt.data.empType === "Contract of Service" ? "orange" : "green"}
                          style={{ marginInlineEnd: 4 }}
                        >
                          {opt.data.empType === "Contract of Service" ? "COS" : "Regular"}
                        </Tag>
                        <Tag>{opt.data.missing} missing</Tag>
                      </span>
                    </div>
                  )}
                />
              )}
            </div>
          </div>
        ) : (
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
              <Spin size="small" />
              <span style={{ fontSize: 13, color: "#555" }}>
                Auto-filling
                {autoFillEmpType === AUTO_FILL_SPECIFIC
                  ? " selected"
                  : autoFillEmpType
                    ? ` ${autoFillEmpType}`
                    : ""}{" "}
                employees... {autoFillProgress.current} / {autoFillProgress.total}
                {autoFillProgress.currentName ? ` — ${autoFillProgress.currentName}` : ""}
              </span>
            </div>
            <Progress
              percent={autoFillProgress.total > 0 ? Math.round((autoFillProgress.current / autoFillProgress.total) * 100) : 0}
              size="small"
              status="active"
            />
            <div style={{ display: "flex", gap: 16, marginTop: 8, fontSize: 12, color: "#888" }}>
              <span><CheckCircleOutlined style={{ color: "#52c41a" }} /> Filled: {autoFillProgress.filled}</span>
              <span><CloseCircleOutlined style={{ color: "#ff4d4f" }} /> Skipped: {autoFillProgress.skipped}</span>
            </div>
          </div>
        )}
      </Modal>

      {/* Fill Time Records — Setup/Preview Modal */}
      <Modal
        title={
          <Space size={8}>
            <ThunderboltOutlined style={{ color: "#faad14" }} />
            <span style={{ fontWeight: 600 }}>Fill Time Records</span>
          </Space>
        }
        open={fillSetupVisible}
        onCancel={() => { if (!fillRunning) setFillSetupVisible(false); }}
        maskClosable={!fillRunning}
        closable={!fillRunning}
        width={700}
        footer={fillRunning ? [
          <Button key="cancel" danger onClick={() => { fillCancelRef.current = true; }}>
            Cancel
          </Button>,
        ] : [
          <Button key="close" onClick={() => setFillSetupVisible(false)}>
            Close
          </Button>,
          <Button
            key="start"
            type="primary"
            icon={<ThunderboltOutlined />}
            onClick={startFill}
            disabled={!fillFilteredEmployees.length}
          >
            Start Fill ({fillFilteredEmployees.length})
          </Button>,
        ]}
      >
        {/* Phase 1: Filters & Preview */}
        {!fillRunning && (
          <>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
              <Select
                allowClear
                placeholder="Division"
                style={{ width: 170 }}
                value={fillDivisionFilter}
                onChange={(v) => { setFillDivisionFilter(v || null); setFillSectionFilter(null); }}
                options={fillDivisionOptions}
                showSearch
                filterOption={(input, opt) => (opt?.label || "").toLowerCase().includes(input.toLowerCase())}
              />
              <Select
                allowClear
                placeholder="Section / Unit"
                style={{ width: 170 }}
                value={fillSectionFilter}
                onChange={(v) => setFillSectionFilter(v || null)}
                options={fillSectionOptions}
                showSearch
                filterOption={(input, opt) => (opt?.label || "").toLowerCase().includes(input.toLowerCase())}
              />
              <Select
                allowClear
                placeholder="Employee Type"
                style={{ width: 140 }}
                value={fillEmpTypeFilter}
                onChange={(v) => setFillEmpTypeFilter(v || null)}
                options={fillEmpTypeOptions}
              />
              <Select
                allowClear
                showSearch
                placeholder="Search name or ID..."
                style={{ width: 180 }}
                value={fillSearchText || undefined}
                onChange={(v) => setFillSearchText(v || "")}
                onSearch={(v) => setFillSearchText(v)}
                filterOption={false}
                suffixIcon={<SearchOutlined />}
                notFoundContent={null}
                options={
                  fillSearchText
                    ? employees
                        .filter((e) => {
                          const q = fillSearchText.toLowerCase();
                          return (
                            (e.name || "").toLowerCase().includes(q) ||
                            (e.empId || "").toLowerCase().includes(q) ||
                            (e.empNo || "").toLowerCase().includes(q)
                          );
                        })
                        .slice(0, 20)
                        .map((e) => ({ label: `${e.name} (${e.empId})`, value: e.name }))
                    : []
                }
              />
            </div>
            <div style={{ marginBottom: 8 }}>
              <Checkbox checked={fillOnlyMissing} onChange={(e) => setFillOnlyMissing(e.target.checked)}>
                Only employees with missing time records
              </Checkbox>
            </div>
            <div style={{ marginBottom: 8, color: "#666", fontSize: 12 }}>
              <TeamOutlined style={{ marginRight: 4 }} />
              {fillFilteredEmployees.length} employee{fillFilteredEmployees.length !== 1 ? "s" : ""} will be processed
            </div>
            <Table
              dataSource={fillFilteredEmployees}
              rowKey={(r) => r.empId || r._id || r.name}
              size="small"
              pagination={{ pageSize: 8, size: "small", showSizeChanger: false }}
              scroll={{ y: 260 }}
              columns={[
                {
                  title: "Employee",
                  key: "name",
                  render: (_, r) => (
                    <span>
                      <span style={{ fontWeight: 600 }}>{r.name}</span>
                      <span style={{ color: "#999", marginLeft: 6, fontSize: 11 }}>{r.empId}</span>
                    </span>
                  ),
                },
                {
                  title: "Division",
                  dataIndex: "division",
                  key: "division",
                  width: 130,
                  ellipsis: true,
                },
                {
                  title: "Section",
                  dataIndex: "sectionOrUnit",
                  key: "section",
                  width: 120,
                  ellipsis: true,
                },
                {
                  title: "Missing",
                  key: "missing",
                  width: 70,
                  align: "center",
                  render: (_, r) => {
                    const cnt = getEmployeeMissingCount(r, fillWorkDates);
                    return cnt > 0
                      ? <Tag color="red" style={{ fontSize: 11 }}>{cnt}</Tag>
                      : <Tag color="green" style={{ fontSize: 11 }}>0</Tag>;
                  },
                },
              ]}
            />
          </>
        )}

        {/* Phase 2: Running Progress */}
        {fillRunning && (
          <div style={{ padding: "8px 0" }}>
            <Progress
              percent={fillProgress.total ? Math.round((fillProgress.current / fillProgress.total) * 100) : 0}
              status="active"
              style={{ marginBottom: 16 }}
            />
            <div style={{ marginBottom: 8 }}>
              <span style={{ fontWeight: 600 }}>Processing: </span>
              <span>{fillProgress.currentName || "—"}</span>
              <span style={{ color: "#999", marginLeft: 8 }}>
                ({fillProgress.current} / {fillProgress.total})
              </span>
            </div>
            <Space size={16} style={{ marginBottom: 12 }}>
              <Tag icon={<CheckCircleOutlined />} color="success">
                Filled: {fillProgress.filled}
              </Tag>
              <Tag icon={<CloseCircleOutlined />} color="default">
                Skipped: {fillProgress.skipped}
              </Tag>
            </Space>
            {fillProgress.log.length > 0 && (
              <div style={{ maxHeight: 200, overflowY: "auto", border: "1px solid var(--app-border-color, #f0f0f0)", borderRadius: 6, padding: 8, fontSize: 12 }}>
                {fillProgress.log.map((entry, idx) => (
                  <div key={idx} style={{ display: "flex", gap: 8, marginBottom: 4, alignItems: "center" }}>
                    {entry.status === "filled" && <CheckCircleOutlined style={{ color: "#52c41a", flexShrink: 0 }} />}
                    {entry.status === "complete" && <CheckCircleOutlined style={{ color: "#8c8c8c", flexShrink: 0 }} />}
                    {entry.status === "no-data" && <CloseCircleOutlined style={{ color: "#faad14", flexShrink: 0 }} />}
                    {entry.status === "error" && <CloseCircleOutlined style={{ color: "#ff4d4f", flexShrink: 0 }} />}
                    <span style={{ fontWeight: 500 }}>{entry.name}</span>
                    <span style={{ color: "#999" }}>— {entry.detail}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
};

export default DTRProcess;
