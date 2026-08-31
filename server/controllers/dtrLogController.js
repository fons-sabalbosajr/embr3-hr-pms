import DTRLog from "../models/DTRLog.js";
import Employee from "../models/Employee.js";
import DTRData from "../models/DTRData.js";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezone from "dayjs/plugin/timezone.js";
import mongoose from "mongoose";
import User from "../models/User.js";
import { recordAudit } from '../utils/auditHelper.js';

dayjs.extend(utc);
dayjs.extend(timezone);

const LOCAL_TZ = "Asia/Manila";

const parseInLocalTz = (value) => {
  if (!value) return dayjs(NaN); // invalid dayjs instance (dayjs.invalid() is not a valid API)
  if (value instanceof Date || typeof value === "number") return dayjs(value).tz(LOCAL_TZ);
  const s = String(value);
  const hasZone = /([zZ]|[+-]\d{2}:\d{2})$/.test(s);
  return hasZone ? dayjs(s).tz(LOCAL_TZ) : dayjs.tz(s, LOCAL_TZ);
};

// Identity normalizers, at module scope so the cached index below and the
// per-request matching share exactly one definition of "the same person".
const normalizeDigits = (v) => (v ? String(v).replace(/\D/g, "").replace(/^0+/, "") : "");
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

/**
 * The employee identity list used to match a biometric scan to a person, with
 * its normalised forms precomputed.
 *
 * Held for a short TTL and shared by every merged-logs request. The list is
 * small, changes rarely, and is only ever used to attach a NAME to a scan — a
 * newly added employee showing up a few seconds late costs nothing, whereas
 * re-reading and re-normalising it on every page cost most of the request.
 *
 * `invalidateEmployeeIndex()` is exported so an employee write can clear it
 * rather than waiting the TTL out.
 */
const EMPLOYEE_INDEX_TTL_MS = 30_000;
let employeeIndexCache = null; // { expires, employees, employeeIndex }

export const invalidateEmployeeIndex = () => {
  employeeIndexCache = null;
};

async function getEmployeeIndex() {
  if (employeeIndexCache && employeeIndexCache.expires > Date.now()) {
    return employeeIndexCache;
  }
  const employees = await Employee.find()
    .select("empId empNo name alternateEmpIds")
    .lean();

  // Normalising a name or an ID is regex work, and the matching loop further
  // down used to redo it for every employee on every log — 1,000 logs against
  // ~300 employees meant ~300,000 normalisations per page. Doing it once here
  // leaves that loop with plain string comparisons.
  const employeeIndex = employees.map((emp) => ({
    emp,
    nameNorm: normalizeText(emp.name),
    idDigits: [emp.empId, ...(emp.alternateEmpIds || []), emp.empNo]
      .filter(Boolean)
      .map(normalizeDigits)
      .filter(Boolean),
  }));

  employeeIndexCache = {
    expires: Date.now() + EMPLOYEE_INDEX_TTL_MS,
    employees,
    employeeIndex,
  };
  return employeeIndexCache;
}

/**
 * Every distinct AC-No the log collection actually holds, in both its raw and
 * normalised forms.
 *
 * This is what lets the suffix rule above be answered with an indexed `$in`
 * instead of a regex: the candidate list IS the full set of values present, so
 * resolving the rule against it matches exactly the documents the regex would
 * have, without asking the database to read every row.
 *
 * The set is tiny — a few hundred values for tens of thousands of logs — and a
 * `distinct()` over the indexed column returns in tens of milliseconds, so a
 * short TTL keeps it effectively free.
 */
const ACNO_UNIVERSE_TTL_MS = 60_000;
let acNoUniverseCache = null; // { expires, normalizedValues, rawValues }

export const invalidateAcNoUniverse = () => {
  acNoUniverseCache = null;
};

async function getAcNoUniverse() {
  if (acNoUniverseCache && acNoUniverseCache.expires > Date.now()) {
    return acNoUniverseCache;
  }
  const [normalizedValues, rawValues] = await Promise.all([
    DTRLog.distinct("normalizedAcNo"),
    DTRLog.distinct("AC-No"),
  ]);
  acNoUniverseCache = {
    expires: Date.now() + ACNO_UNIVERSE_TTL_MS,
    // Null/empty entries exist on legacy rows and would match every suffix test.
    normalizedValues: normalizedValues.map((v) => String(v ?? "")).filter(Boolean),
    rawValues: rawValues.map((v) => String(v ?? "")).filter(Boolean),
  };
  return acNoUniverseCache;
}

export const getMergedDTRLogs = async (req, res) => {
  try {
    const { recordName, acNo, startDate, endDate, names, empIds, q } = req.query;
    const deduplicate = req.query.deduplicate === 'true';
    const page = Math.max(parseInt(req.query.page || '1', 10), 1);
    // Raised from 500: the Edit DTR Data preview's "Select All" asks for a whole
    // record in one call, and a silently clamped page meant it selected only the
    // first 500 of a larger record without saying so.
    const limit = Math.min(Math.max(parseInt(req.query.limit || '20', 10), 1), 1000);

  const filter = {};

    // Restrict by DTR Data record if provided
    if (recordName) {
      const rn = String(recordName).trim();
      const matchedRecords = await DTRData.find({ DTR_Record_Name: rn }).select("_id");
      if (matchedRecords.length) {
        filter.DTR_ID = { $in: matchedRecords.map((r) => r._id) };
      } else {
        return res.json({ success: true, data: [], page, limit, total: 0 });
      }
    }

    // Restrict by date range first to keep dataset small (interpret as PH calendar days)
    if (startDate || endDate) {
      filter.Time = {};
      if (startDate) {
        const s = parseInLocalTz(startDate);
        if (s.isValid()) filter.Time.$gte = s.startOf("day").toDate();
      }
      if (endDate) {
        const e = parseInLocalTz(endDate);
        if (e.isValid()) filter.Time.$lte = e.endOf("day").toDate();
      }
    }

    // Build robust target sets from query. Only the identity fields are needed
    // here — pulling whole employee documents moved a great deal of unrelated
    // data over the wire on every page of logs.
    //
    // This read, plus the normalisation that follows it, is identical for every
    // page of every request, and it measured ~780 ms against the remote cluster.
    // The Biometrics tab pages through a busy employee's whole history, so it
    // was paying that cost three or four times over for a list that had not
    // changed. Cached briefly and shared across requests instead.
    const { employees, employeeIndex } = await getEmployeeIndex();
    const nameList = (names ? String(names).split(",") : [])
      .map((n) => n && n.trim())
      .filter(Boolean);
    const empIdList = (empIds ? String(empIds).split(",") : [])
      .map((e) => e && e.trim())
      .filter(Boolean);
    const acNoList = (acNo ? String(acNo).split(",") : [])
      .map((a) => a && a.trim())
      .filter(Boolean);

    // Quick query 'q' support: if provided, push into name list and digits candidates
    if (q && String(q).trim().length > 0) {
      const qStr = String(q).trim();
      nameList.push(qStr);
      const qDigits = normalizeDigits(qStr);
      if (qDigits) {
        // include digits into acNo candidates
        acNoList.push(qDigits);
      }
    }

    const allowedDigits = new Set();
    const rawAcNoCandidates = new Set();
    // From acNo query
    acNoList.forEach((a) => {
      const d = normalizeDigits(a);
      if (d) allowedDigits.add(d);
      if (a) rawAcNoCandidates.add(String(a));
    });
    // From empIds
    if (empIdList.length) {
      empIdList.forEach((eid) => {
        const emp = employees.find((e) => e.empId === eid);
        if (emp) {
          [emp.empId, ...(emp.alternateEmpIds || []), emp.empNo]
            .filter(Boolean)
            .map(normalizeDigits)
            .forEach((d) => d && allowedDigits.add(d));
          // Also allow raw forms exactly as stored in some biometric systems
          [emp.empId, ...(emp.alternateEmpIds || []), emp.empNo]
            .filter(Boolean)
            .forEach((v) => rawAcNoCandidates.add(String(v)));
        }
      });
    }
    // From names
    if (nameList.length) {
      const normTargets = nameList.map((n) => normalizeText(n));
      const targetEmps = employees.filter((e) => {
        const en = normalizeText(e.name);
        return en && normTargets.some((t) => en.includes(t) || t.includes(en));
      });
      targetEmps.forEach((emp) => {
        [emp.empId, ...(emp.alternateEmpIds || []), emp.empNo]
          .filter(Boolean)
          .map(normalizeDigits)
          .forEach((d) => d && allowedDigits.add(d));
      });
    }

    // When we have targets, prefer an $or on normalizedAcNo and (fallback) Name regex
    const or = [];
    if (allowedDigits.size > 0) {
      or.push({ normalizedAcNo: { $in: Array.from(allowedDigits) } });
      // Fallback for legacy logs without normalizedAcNo
      or.push({ "AC-No": { $in: Array.from(allowedDigits) } });

      // Some biometric systems prefix IDs (e.g., device code + employee digits). Allow suffix matches.
      // Keep this conservative: require >=4 digits and cap the work.
      const suffixDigits = Array.from(allowedDigits)
        .filter((d) => typeof d === "string" && d.length >= 4)
        .slice(0, 250);
      if (suffixDigits.length) {
        // These used to be `$regex: /<digits>$/` clauses. An anchored-at-the-end
        // regex cannot use an index, and one of them inside an $or forced the
        // WHOLE query to a collection scan: fetching a single employee's logs
        // examined all 83,846 documents to return 398 (explain: docsExamined
        // 83846, executionTimeMillis 496).
        //
        // The column only holds a few hundred distinct values, so the suffix
        // rule is resolved against that small cached set here and the query gets
        // a plain indexed $in. Same documents match — the candidate list IS every
        // value present in the column — but the scan drops to the rows returned
        // (docsExamined 398, executionTimeMillis 1).
        const { normalizedValues, rawValues } = await getAcNoUniverse();
        const endsWithAny = (v) => suffixDigits.some((d) => v.endsWith(d));
        const normHits = normalizedValues.filter(endsWithAny);
        const rawHits = rawValues.filter(endsWithAny);
        if (normHits.length) or.push({ normalizedAcNo: { $in: normHits } });
        // Extra fallback if normalizedAcNo is missing on some legacy docs
        if (rawHits.length) or.push({ "AC-No": { $in: rawHits } });
      }
    }
    if (nameList.length > 0) {
      const nameRegex = nameList.map((n) => new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"));
      or.push({ Name: { $in: nameRegex } });
    }
    if (rawAcNoCandidates.size > 0) {
      or.push({ "AC-No": { $in: Array.from(rawAcNoCandidates) } });
    }
    if (or.length > 0) {
      filter.$or = or;
    } else if (acNoList.length > 0) {
      // Fallback to raw AC-No list if provided and no digits
      filter["AC-No"] = { $in: acNoList };
    }

    // Count total BEFORE pagination
    let total;
    let logs;

    if (deduplicate) {
      // Server-side deduplication: group by normalizedAcNo + Time and keep only the first document per group.
      // This eliminates duplicate punches (same AC-No and exact same timestamp).
      const matchStage = { $match: filter };
      const sortStage = { $sort: { Time: 1 } };
      const groupStage = {
        $group: {
          _id: {
            acNo: { $ifNull: ["$normalizedAcNo", "$AC-No"] },
            time: "$Time",
          },
          doc: { $first: "$$ROOT" },
        },
      };
      const replaceRootStage = { $replaceRoot: { newRoot: "$doc" } };
      const reSortStage = { $sort: { Time: 1 } };

      // One pass instead of two. This previously ran the whole pipeline twice —
      // once to count, once to page — so every request scanned and grouped the
      // matched set a second time for nothing. $facet shares the indexed $match
      // between both branches.
      //
      // allowDiskUse matters here: $group over a large record can exceed the
      // 100MB in-memory aggregation limit and fail outright, which is how a big
      // import turned into a hard error rather than a slow page.
      const [faceted] = await DTRLog.aggregate([
        matchStage,
        {
          $facet: {
            total: [groupStage, { $count: "cnt" }],
            rows: [
              sortStage,
              groupStage,
              replaceRootStage,
              reSortStage,
              { $skip: (page - 1) * limit },
              { $limit: limit },
            ],
          },
        },
      ]).allowDiskUse(true);

      total = faceted?.total?.[0]?.cnt || 0;
      logs = faceted?.rows || [];

      // Populate DTR_ID manually for aggregation results
      if (logs.length) {
        const dtrIds = [...new Set(logs.filter(l => l.DTR_ID).map(l => String(l.DTR_ID)))];
        const dtrRecords = dtrIds.length ? await DTRData.find({ _id: { $in: dtrIds } }).select("DTR_Record_Name").lean() : [];
        const dtrMap = Object.fromEntries(dtrRecords.map(r => [String(r._id), r]));
        logs.forEach(l => {
          if (l.DTR_ID) l.DTR_ID = dtrMap[String(l.DTR_ID)] || null;
        });
      }
    } else {
      total = await DTRLog.countDocuments(filter);

      // Query DTRLogs, sort ascending by time with pagination
      logs = await DTRLog.find(filter)
        .populate("DTR_ID", "DTR_Record_Name")
        .sort({ Time: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean();
    }

    // a and b are digit-only strings. Hoisted out of the row loop — it was being
    // redefined for every log.
    const digitMatch = (a, b) => {
      if (!a || !b) return false;
      if (a === b) return true; // exact
      // allow suffix match conservatively: shorter length must be >=3 and lengths not too different
      if (a.endsWith(b) || b.endsWith(a)) {
        const shorter = Math.min(a.length, b.length);
        const longer = Math.max(a.length, b.length);
        if (shorter >= 3 && longer - shorter <= 3) return true;
      }
      return false;
    };

    // A page of logs is mostly the same few dozen people scanning repeatedly, so
    // the same (name, AC-No) pair resolves over and over. Caching the result
    // collapses a page of 1,000 logs to one scan per distinct employee.
    // Scan order and the match predicates are unchanged, so this returns exactly
    // what the previous per-log search did.
    const matchCache = new Map();
    const resolveEmployee = (logNameNorm, acNoDigits) => {
      const cacheKey = `${logNameNorm}|${acNoDigits}`;
      if (matchCache.has(cacheKey)) return matchCache.get(cacheKey);

      let hit = null;
      if (logNameNorm) {
        hit =
          employeeIndex.find(
            ({ nameNorm }) =>
              nameNorm &&
              (nameNorm.includes(logNameNorm) || logNameNorm.includes(nameNorm))
          ) || null;
      }
      if (!hit && acNoDigits) {
        hit =
          employeeIndex.find(({ idDigits }) =>
            idDigits.some((d) => digitMatch(d, acNoDigits))
          ) || null;
      }

      const matched = hit ? hit.emp : null;
      matchCache.set(cacheKey, matched);
      return matched;
    };

    // Map logs → include matched employee via robust rules
    const mergedData = logs.map((log, index) => {
      const acNoRaw = log["AC-No"] || "";
      const acNoDigits = normalizeDigits(acNoRaw);
      const logNameNorm = normalizeText(log.Name);

      const matchedEmployee = resolveEmployee(logNameNorm, acNoDigits);

      return {
        _id: log._id,
        no: index + 1,
        time: log.Time,
        state: log.State,
        acNo: log["AC-No"] || "-",
        name: log.Name,
        employeeName: matchedEmployee ? matchedEmployee.name : "Unknown Employee",
        empId: matchedEmployee ? matchedEmployee.empId : null,
        newState: log["New State"],
        newStateEmployeeName: matchedEmployee ? matchedEmployee.name : "Unknown Employee",
        DTR_Record_Name: log.DTR_ID?.DTR_Record_Name || null,
      };
    });

    res.json({ success: true, data: mergedData, page, limit, total });
  } catch (error) {
    console.error("Error merging DTR logs:", error);
    res.status(500).json({ success: false, message: "Server Error" });
  }
};

export const getWorkCalendarLogs = async (req, res) => {
  try {
    const { employeeId, startDate, endDate } = req.query;
    const filter = {};

    // 🔹 Employee resolution
    if (employeeId) {
      let acNos = [];

      // Case 1: If employeeId is a MongoDB ObjectId → fetch employee
      if (mongoose.Types.ObjectId.isValid(employeeId)) {
        const emp = await Employee.findById(employeeId).lean();
        if (emp) {
          acNos = [
            emp.empId.replace(/\D/g, ""), // normalize "03-946" → "3946"
            ...(emp.alternateEmpIds || []).map(id => id.replace(/\D/g, ""))
          ];
        }
      }

      // Case 2: If employeeId looks like "03-946" (empId format)
      if (!acNos.length && /\d{2,}-\d{2,}/.test(employeeId)) {
        const emp = await Employee.findOne({ empId: employeeId }).lean();
        if (emp) {
          acNos = [
            emp.empId.replace(/\D/g, ""),
            ...(emp.alternateEmpIds || []).map(id => id.replace(/\D/g, ""))
          ];
        }
      }

      // Case 3: Otherwise assume it's an AC-No already ("3946")
      if (!acNos.length) {
        acNos = [employeeId.replace(/\D/g, "")];
      }

      filter["AC-No"] = { $in: acNos };
    }

    // 🔹 Date filtering
    if (startDate || endDate) {
      filter.Time = {};
      if (startDate) filter.Time.$gte = dayjs(startDate).startOf("day").toDate();
      if (endDate) filter.Time.$lte = dayjs(endDate).endOf("day").toDate();
    }

    // 🔹 Fetch logs
    const logs = await DTRLog.find(filter).sort({ Time: 1 }).lean();

    // 🔹 Map State → human-readable
    const mappedLogs = logs.map((log) => {
      let stateLabel;
      switch (log.State) {
        case "C/In": stateLabel = "Time In"; break;
        case "C/Out": stateLabel = "Time Out"; break;
        case "Out": stateLabel = "Break Out"; break;
        case "Out Back": stateLabel = "Break In"; break;
        case "Overtime In": stateLabel = "OT In"; break;
        case "Overtime Out": stateLabel = "OT Out"; break;
        default: stateLabel = log.State;
      }

      return {
        id: log._id,
        acNo: log["AC-No"] || "-",
        name: log.Name,
        time: log.Time,
        state: stateLabel,
      };
    });

    res.json({ success: true, data: mappedLogs });
  } catch (error) {
    console.error("Error in getWorkCalendarLogs:", error);
    res.status(500).json({ success: false, message: "Server Error" });
  }
};

export const markDTRLogAsRead = async (req, res) => {
  try {
    const { id } = req.params;
    const log = await DTRLog.findById(id);

    if (!log) {
      return res.status(404).json({ success: false, message: "Log not found" });
    }

    log.read = true;
    await log.save();

    res.json({ success: true, data: log });
  } catch (error) {
    console.error("Error marking log as read:", error);
    res.status(500).json({ success: false, message: "Server Error" });
  }
};

export const markAllDTRLogsAsRead = async (req, res) => {
  try {
    await DTRLog.updateMany({}, { $set: { read: true } });
    res.json({ success: true, message: "All logs marked as read" });
  } catch (error) {
    console.error("Error marking all logs as read:", error);
    res.status(500).json({ success: false, message: "Server Error" });
  }
};

export const deleteDTRLog = async (req, res) => {
  try {
    const callerId = req.user?.id || req.user?._id;
    const caller = callerId ? await User.findById(callerId) : null;
    if (!caller || !(caller.canManipulateBiometrics || caller.userType === 'developer')) {
      return res.status(403).json({ success: false, message: 'Forbidden: only developers or users with Edit Time Records permission can delete time records' });
    }

    const { id } = req.params;
    const deleted = await DTRLog.findByIdAndDelete(id);
    if (!deleted) return res.status(404).json({ success: false, message: 'Not found' });
    recordAudit('dtrlog:deleted', req, { logId: id, acNo: deleted['AC-No'], name: deleted.Name, time: deleted.Time });
    res.json({ success: true, data: deleted });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Failed to delete dtr log' });
  }
};

// Update DTR log (supports toggling 'hidden')
export const updateDTRLog = async (req, res) => {
  try {
    const callerId = req.user?.id || req.user?._id;
    let caller = null;
    if (callerId) caller = await User.findById(callerId);
    if (!caller && req.user && typeof req.user === 'object') caller = req.user;
    if (!caller) {
      console.warn('updateDTRLog: no caller resolved', { callerId, tokenPayload: req.user });
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }

  const allowedToManage = !!(caller.canManipulateBiometrics || caller.userType === 'developer');
    if (!allowedToManage) {
      console.warn('updateDTRLog: permission denied', { callerId, caller: { id: caller._id || caller.id, userType: caller.userType, canManipulateBiometrics: caller.canManipulateBiometrics } });
      return res.status(403).json({ success: false, message: 'Forbidden: only developers or users with Edit Time Records permission can edit time records' });
    }

    const { id } = req.params;
    const body = req.body || {};
    const allowed = ['hidden', 'State', 'New State', 'Time', 'AC-No', 'Name'];
    const changes = {};
    Object.keys(body).forEach(k => { if (allowed.includes(k)) changes[k] = body[k]; });
    // If Time is updated as string, convert to Date
    if (changes.Time && typeof changes.Time === 'string') {
      changes.Time = new Date(changes.Time);
    }
    const updated = await DTRLog.findByIdAndUpdate(id, { $set: changes }, { new: true });
    if (!updated) return res.status(404).json({ success: false, message: 'Not found' });
    recordAudit('dtrlog:updated', req, { logId: id, changes });
    res.json({ success: true, data: updated });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Failed to update dtr log' });
  }
};

// Create a single DTR log entry (for biometrics data editing)
export const createDTRLogEntry = async (req, res) => {
  try {
    const callerId = req.user?.id || req.user?._id;
    const caller = callerId ? await User.findById(callerId) : null;
    if (!caller || !(caller.canManipulateBiometrics || caller.userType === 'developer')) {
      return res.status(403).json({ success: false, message: 'Forbidden: only developers or users with Edit Time Records permission can add time records' });
    }

    const { 'AC-No': acNo, Name, Time, State, 'New State': newState } = req.body;
    if (!acNo || !Time || !State) {
      return res.status(400).json({ success: false, message: 'AC-No, Time, and State are required' });
    }

    const log = await DTRLog.create({
      'AC-No': acNo,
      Name: Name || '',
      Time: new Date(Time),
      State: State,
      'New State': newState || '',
    });

    recordAudit('dtrlog:created', req, { logId: String(log._id), acNo, name: Name, time: Time, state: State });

    res.status(201).json({ success: true, data: log });
  } catch (err) {
    console.error('createDTRLogEntry error:', err);
    res.status(500).json({ success: false, message: 'Failed to create DTR log entry' });
  }
};