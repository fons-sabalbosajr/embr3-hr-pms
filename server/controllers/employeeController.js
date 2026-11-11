import Employee from "../models/Employee.js";
import User from "../models/User.js";
import AuditLog from "../models/AuditLog.js";
import UploadLog from "../models/UploadLog.js";
import DTRLog from "../models/DTRLog.js"; // detailed biometric logs
import DTRRequest from "../models/DTRRequest.js"; // employee DTR requests
import Settings from "../models/Settings.js";
import { getSocketInstance } from "../socket.js";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezone from "dayjs/plugin/timezone.js";
import EmployeeDoc from "../models/employeeDocModel.js";
import EmployeeSalary from "../models/EmployeeSalary.js";
import PayslipRequest from "../models/PayslipRequest.js";
import DTRGenerationLog from "../models/DTRGenerationLog.js";
import Training from "../models/Training.js";
import { hasAdminBypass } from "../utils/permissions.js";
import { nameTokens } from "../utils/portalGuard.js";

dayjs.extend(utc);
dayjs.extend(timezone);

const LOCAL_TZ = "Asia/Manila";

/** Escape a user string for safe use inside a RegExp. */
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * GET /api/employees/lookup?q=&limit=
 *
 * A type-ahead picker. Deliberately NOT `getEmployees`, which ignores `search`
 * altogether: a picker calling it downloaded the entire non-resigned employee
 * collection — full documents, plus a Settings read — on EVERY keystroke, then
 * threw away all but the first 30 in the browser. Typing a four-letter name
 * meant four whole-table transfers.
 *
 * This does the filtering in Mongo, returns four fields, and caps the result, so
 * the cost is bounded by `limit` instead of by headcount.
 */
export const lookupEmployees = async (req, res) => {
  try {
    const q = String(req.query.q || req.query.search || "").trim();
    const limit = Math.min(Math.max(parseInt(req.query.limit || "20", 10) || 20, 1), 50);

    // Two characters is the shortest query worth running: one letter matches
    // most of the office and would defeat the point of the cap.
    if (q.length < 2) {
      return res.json({ success: true, data: [], truncated: false });
    }

    const rx = new RegExp(escapeRe(q), "i");
    // An employee ID is matched on its digits alone, so "2019-045", "2019045"
    // and "045" all find the same person regardless of how it was encoded.
    const digits = q.replace(/\D/g, "");
    const or = [{ name: rx }, { empId: rx }];
    if (digits.length >= 2) {
      const digitRx = new RegExp(digits.replace(/\d/g, (d) => `${d}\\D*`), "i");
      or.push({ empId: digitRx }, { alternateEmpIds: digitRx });
    }

    const filter = { isResigned: { $ne: true }, $or: or };
    const rows = await Employee.find(filter)
      .select("empId name empType position division sectionOrUnit")
      .sort({ name: 1 })
      .limit(limit + 1) // one extra, purely to detect truncation
      .lean();

    const truncated = rows.length > limit;
    return res.json({
      success: true,
      data: truncated ? rows.slice(0, limit) : rows,
      truncated,
    });
  } catch (error) {
    console.error("Error in lookupEmployees:", error);
    return res.status(500).json({ success: false, message: "Employee lookup failed" });
  }
};

// Public: search employees by empId prefix with smart variants (hyphen/zero handling)
export const searchEmployeesByEmpId = async (req, res) => {
  try {
    const q = (req.query.q || "").toString().trim();
    if (!q) return res.status(400).json({ success: false, message: "Missing q" });

    // Build candidate variants for empId matching
    const variants = new Set();
    const raw = q;
    variants.add(raw);
    const digitsOnly = raw.replace(/\D/g, "");
    if (digitsOnly) variants.add(digitsOnly);
    if (raw.includes("-")) {
      const [a, b = ""] = raw.split("-");
      if (b && /^\d+$/.test(b) && b.length < 4) {
        variants.add(`${a}-${b.padStart(4, "0")}`);
      }
      variants.add(raw.replace(/-/g, ""));
    } else if (/^\d+$/.test(raw) && raw.length > 2) {
      const a = raw.slice(0, 2);
      const b = raw.slice(2);
      variants.add(`${a}-${b.padStart(4, "0")}`);
    }

    // Create anchored regexes for prefix search (start-with behavior)
    const regexes = Array.from(variants)
      .filter(Boolean)
      .map((v) => {
        const esc = v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        return new RegExp(`^${esc}`, "i");
      });

    // Also build a name regex for substring matching
    const nameEsc = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const nameRegex = new RegExp(nameEsc, "i");

    // Combine: match empId/alternateEmpIds OR name
    const orConditions = [];
    if (regexes.length > 0) {
      orConditions.push({ empId: { $in: regexes } });
      orConditions.push({ alternateEmpIds: { $in: regexes } });
    }
    orConditions.push({ name: nameRegex });

    // Exclude resigned employees
    const results = await Employee.find({
      isResigned: { $ne: true },
      $or: orConditions,
    })
      .select("empId name position sectionOrUnit")
      .limit(10)
      .lean();

    res.json({ success: true, data: results || [] });
  } catch (err) {
    console.error("Error in searchEmployeesByEmpId:", err);
    res.status(500).json({ success: false, message: "Server Error" });
  }
};

const stripZeros = (s) => s.replace(/^0+/, "") || "0";

// Name words are compared accent-folded ("Peña" → "pena"), so the database
// pre-filter must accept the accented spellings too or it never finds them.
const ACCENTS = { a: "aàáâäã", e: "eèéêë", i: "iìíîï", o: "oòóôöõ", u: "uùúûü", n: "nñ", c: "cç" };
const accentTolerant = (word) =>
  [...word].map((ch) => (ACCENTS[ch] ? `[${ACCENTS[ch]}]` : ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).join("");

/**
 * Comparable keys for an employee ID. Records use "03-579" and "03-0579" side
 * by side (147 of the active staff have a 3-digit suffix), one field holds two
 * IDs ("1234, 56789"), and some carry stray spaces — so an ID is compared per
 * dash segment with leading zeros dropped ("03-579" ≡ "03-0579" → "3-579"),
 * and also as plain digits.
 *
 * `typed` adds the "first two digits, then the rest" reading for an ID typed
 * without its dash ("030579" → "3-579"). Stored values never get that reading,
 * so a bare biometric number cannot be mistaken for a dashed employee ID.
 */
const idKeys = (value, { typed = false } = {}) => {
  const keys = new Set();
  for (const part of String(value || "").split(/[,;/]/)) {
    const segs = part.split("-").map((s) => s.replace(/\D/g, "")).filter(Boolean);
    const digits = part.replace(/\D/g, "");
    if (!digits) continue;
    if (segs.length >= 2) keys.add(segs.map(stripZeros).join("-"));
    keys.add(stripZeros(digits));
    if (typed && segs.length < 2 && digits.length >= 5) {
      keys.add(`${stripZeros(digits.slice(0, 2))}-${stripZeros(digits.slice(2))}`);
    }
  }
  return keys;
};

/**
 * Resolve ONE active employee from an exact employee ID or a full name.
 * Shared by the public portal lookup and the portal verification step.
 *
 *   ID    every segment must match, leading zeros and the dash optional:
 *         "03-579", "03-0579", "030579" and "03579" all match 03-579;
 *         "03-57" or "579" alone match nothing.
 *   name  every word typed must be one of the employee's name words, and it
 *         must include both a surname word and a given-name word when the
 *         record is "Surname, Given Middle". The middle name may be left out:
 *         "Juan Dela Cruz" matches "Dela Cruz, Juan Miguel D."; "Juan" or
 *         "Dela Cruz" alone match nothing.
 *
 * Returns null when nothing matches OR when more than one employee does — two
 * people who share a name must use their ID, never a list.
 */
export async function resolveEmployeeExact(q) {
  const raw = String(q || "").trim().slice(0, 80);
  if (!raw) return null;

  const looksLikeId = /^[\d\s-]+$/.test(raw);
  if (looksLikeId) {
    const segs = raw.split("-").map((s) => s.replace(/\D/g, "")).filter(Boolean);
    const digits = raw.replace(/\D/g, "");
    // A whole ID: a 3+ digit suffix after the dash (as typed, so "03-005" is
    // fine), or at least four digits typed without a dash (biometric numbers
    // are four digits; a shorter string would be a fragment).
    const typedSuffix = segs[segs.length - 1] || "";
    if (segs.length >= 2 ? typedSuffix.length < 3 : digits.length < 4) return null;
    const lastSeg = stripZeros(typedSuffix);

    const wanted = idKeys(raw, { typed: true });
    // Narrow with the last three significant digits, then compare keys exactly.
    const tail = (segs.length >= 2 ? lastSeg : stripZeros(digits)).slice(-3);
    const candidates = await Employee.find({
      isResigned: { $ne: true },
      $or: [{ empId: { $regex: tail } }, { alternateEmpIds: { $regex: tail } }],
    })
      .select("_id empId name emails alternateEmpIds")
      .lean();
    const hits = candidates.filter((e) =>
      [e.empId, ...(e.alternateEmpIds || [])].some((v) => [...idKeys(v)].some((k) => wanted.has(k)))
    );
    return hits.length === 1 ? hits[0] : null;
  }

  const typedWords = [...new Set(nameTokens(raw))];
  if (typedWords.length < 2) return null; // a full name has at least two words
  const longest = [...typedWords].sort((a, b) => b.length - a.length)[0];
  const candidates = await Employee.find({
    isResigned: { $ne: true },
    name: { $regex: accentTolerant(longest), $options: "i" },
  })
    .select("_id empId name emails")
    .lean();

  const hits = candidates.filter((e) => {
    const name = String(e.name || "");
    const all = new Set(nameTokens(name));
    if (!typedWords.every((w) => all.has(w))) return false;
    const comma = name.indexOf(",");
    const surname = comma === -1 ? [] : nameTokens(name.slice(0, comma));
    const given = comma === -1 ? [] : nameTokens(name.slice(comma + 1));
    // "Juan Dela Cruz" style, or a comma that only precedes a suffix
    // ("Juan D. Cruz, Jr."): every typed word being a name word is enough.
    if (!surname.length || !given.length) return true;
    return typedWords.some((w) => surname.includes(w)) && typedWords.some((w) => given.includes(w));
  });
  return hits.length === 1 ? hits[0] : null;
}

// @route GET /api/employees/public/search?q=   (public, rate limited)
// Exact match only, and only the employee's own ID and name — never a list of
// other staff, never position, section or email.
export const publicEmployeeLookup = async (req, res) => {
  try {
    const emp = await resolveEmployeeExact(req.query.q);
    if (!emp) return res.json({ success: true, data: [] });
    return res.json({ success: true, data: [{ empId: emp.empId, name: emp.name }] });
  } catch (err) {
    console.error("Error in publicEmployeeLookup:", err);
    return res.status(500).json({ success: false, message: "Server Error" });
  }
};

export const uploadEmployees = async (req, res) => {
  try {
    const { employees } = req.body;

    if (!Array.isArray(employees) || !employees.length) {
      return res.status(400).json({ message: "Invalid or empty data." });
    }

    const normalized = employees.map((row) => ({
      empNo: row["Emp_No"]?.toString().trim() || "",
      empId: row["Emp_ID"]?.toString().trim() || "", // always use provided empId, no generation
      alternateEmpIds: row["Alternate_Emp_IDs"]
        ? row["Alternate_Emp_IDs"].split(",").map((id) => id.trim())
        : [],
      empType: row["Emp_Type"]?.toString().trim() || "",
      name: row["Name"]?.toString().trim() || "",
      position: row["Position"]?.toString().trim() || "",
      sectionOrUnit: row["Unit/Section"]?.toString().trim() || "",
      division: row["Division"]?.toString().trim() || "",
    }));

    const bulkOps = normalized.map((emp) => ({
      updateOne: {
        filter: { empId: emp.empId },
        update: { $set: emp },
        upsert: true,
      },
    }));

    await Employee.bulkWrite(bulkOps);

    const uploadLog = await UploadLog.create({
      uploadedBy: req.headers["x-uploaded-by"] || "Anonymous",
      totalRecords: normalized.length,
      fileType: "excel-or-csv",
    });

    const io = getSocketInstance();
    io.emit("employeeUploadSuccess", {
      message: `Uploaded ${normalized.length} employees`,
      count: normalized.length,
      uploadedBy: uploadLog.uploadedBy,
      timestamp: uploadLog.createdAt,
    });

    res.status(200).json({ message: "Employees uploaded successfully." });
  } catch (error) {
    console.error("Upload error:", error);
    res.status(500).json({ message: "Server error." });
  }
};

export const getEmployees = async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page || '0', 10), 0); // 0-based for backward compat
    const pageSizeParam = parseInt(req.query.pageSize || '0', 10);
    const includeAttendance = String(req.query.includeAttendance || 'false').toLowerCase() === 'true';
    const pageSize = pageSizeParam > 0 ? Math.min(pageSizeParam, 200) : 0; // cap to avoid huge pages

    // Default: exclude resigned employees unless developer/admin explicitly asks
    let canSeeResigned = false;
    try {
      const callerId = req.user?.id || req.user?._id;
      if (callerId) {
        const caller = await User.findById(callerId).lean();
        if (caller) {
          canSeeResigned = Boolean(
            caller.userType === 'developer' ||
            hasAdminBypass(caller) ||
            caller.canAccessDeveloper ||
            caller.canSeeDev
          );
        }
      }
    } catch (_) {}
    const includeResigned = String(req.query.includeResigned || 'false').toLowerCase() === 'true';
    const baseQuery = includeResigned && canSeeResigned ? {} : { isResigned: { $ne: true } };
    const cursor = Employee.find(baseQuery).sort({ createdAt: -1 });
    if (pageSize > 0) {
      cursor.skip(page * pageSize).limit(pageSize);
    }
    const employees = await cursor.lean();

    // Check settings for developer override
    const settings = await Settings.getSingleton();
    let startOfCutoff;
    let endOfCutoff;

    if (settings?.dtr?.overrideCutoff?.enabled && settings.dtr.overrideCutoff.startDate && settings.dtr.overrideCutoff.endDate) {
      startOfCutoff = settings.dtr.overrideCutoff.startDate;
      endOfCutoff = settings.dtr.overrideCutoff.endDate;
    } else {
      const now = dayjs().tz(LOCAL_TZ);

      if (now.date() <= 15) {
        // Previous cut-off was 16th to end of last month
        const lastMonth = now.subtract(1, "month");
        startOfCutoff = lastMonth.date(16).startOf("day").toDate();
        endOfCutoff = lastMonth.endOf("month").toDate();
      } else {
        // Previous cut-off was 1st to 15th of this month
        startOfCutoff = now.date(1).startOf("day").toDate();
        endOfCutoff = now.date(15).endOf("day").toDate();
      }
    }

    const timeFilter = { Time: { $gte: startOfCutoff, $lte: endOfCutoff } };

    let matchedCount = 0;
    let noMatchCount = 0;

    const employeesWithAttendance = includeAttendance
      ? await Promise.all(
      employees.map(async (employee) => {
        // 🔹 Candidate IDs (normalized)
        const candidateIds = [];
        if (employee.empId) {
          candidateIds.push(
            employee.empId.replace(/\D/g, "").replace(/^0+/, "")
          );
        }
        if (employee.alternateEmpIds?.length > 0) {
          employee.alternateEmpIds.forEach((altId) => {
            if (altId) {
              candidateIds.push(altId.replace(/\D/g, "").replace(/^0+/, ""));
            }
          });
        }
        const cleanCandidates = candidateIds.filter(Boolean);

        // 🔹 Attendance structure
        let attendance = {
          date: null,
          timeIn: null,
          breakOut: null,
          breakIn: null,
          timeOut: null,
          acNo: null,
        };

        let latestLog = null;

        // 1️⃣ Try AC-No match
        if (cleanCandidates.length > 0) {
          latestLog = await DTRLog.findOne({
            normalizedAcNo: { $in: cleanCandidates },
            ...timeFilter,
          })
            .sort({ Time: -1 })
            .lean();
        }

        // 2️⃣ If no AC-No match → try name match
        if (!latestLog && employee.normalizedName) {
          latestLog = await DTRLog.findOne({
            normalizedName: employee.normalizedName,
            ...timeFilter,
          })
            .sort({ Time: -1 })
            .lean();
        }

        // 3️⃣ If match found → build attendance
        if (latestLog) {
          matchedCount++;

          const latestDate = dayjs(latestLog.Time).tz(LOCAL_TZ);
          const startOfDay = latestDate.startOf("day").toDate();
          const endOfDay = latestDate.endOf("day").toDate();

          const dailyLogsQuery = {
            Time: { $gte: startOfDay, $lte: endOfDay },
          };

          if (latestLog.normalizedAcNo) {
            dailyLogsQuery.normalizedAcNo = latestLog.normalizedAcNo;
          }

          const dailyLogs = await DTRLog.find(dailyLogsQuery)
            .sort({ Time: 1 })
            .lean();

          attendance.date = latestDate.format("MM/DD/YYYY");
          if (dailyLogs.length > 0) {
            attendance.acNo = dailyLogs[0]["AC-No"];
          }

          const timeInLog = dailyLogs.find(log => dayjs(log.Time).tz(LOCAL_TZ).hour() < 12);
          if (timeInLog) attendance.timeIn = dayjs(timeInLog.Time).tz(LOCAL_TZ).format("hh:mm A");

          const breakOutLog = dailyLogs.find(log => {
              const hour = dayjs(log.Time).tz(LOCAL_TZ).hour();
              return hour >= 12 && hour < 14;
          });
          if (breakOutLog) attendance.breakOut = dayjs(breakOutLog.Time).tz(LOCAL_TZ).format("hh:mm A");

          const breakInLog = dailyLogs.find(log => {
              const logTime = dayjs(log.Time).tz(LOCAL_TZ);
              const hour = logTime.hour();
              const minute = logTime.minute();
              return (hour > 12 || (hour === 12 && minute > 0)) && hour < 15 && logTime.format("hh:mm A") !== attendance.breakOut;
          });
          if (breakInLog) attendance.breakIn = dayjs(breakInLog.Time).tz(LOCAL_TZ).format("hh:mm A");

          const timeOutLogs = dailyLogs.filter(log => dayjs(log.Time).tz(LOCAL_TZ).hour() >= 13);
          if (timeOutLogs.length > 0) {
              attendance.timeOut = dayjs(timeOutLogs[timeOutLogs.length - 1].Time).tz(LOCAL_TZ).format("hh:mm A");
          }

          // Auto-fill blank values (use 24-hour style for consistency)
          if (attendance.timeIn && !attendance.breakOut) {
            attendance.breakOut = "12:00";
          }
          if (attendance.timeOut && !attendance.breakIn) {
            attendance.breakIn = "1:00";
          }
        } else {
          noMatchCount++;
        }

        return { ...employee, attendance };
      })
    )
      : employees;

    // If paginated, also include total for the client
    if (pageSize > 0) {
      const total = await Employee.countDocuments(baseQuery);
      return res.status(200).json({ data: employeesWithAttendance, page, pageSize, total });
    }
    res.status(200).json(employeesWithAttendance);
  } catch (err) {
    console.error("Error in getEmployees:", err);
    res.status(500).json({ error: err.message });
  }
};
// Add this new controller function:
export const checkEmpIdUnique = async (req, res) => {
  try {
    const { empId, excludeId } = req.query;
    if (!empId) {
      return res.status(400).json({ message: "empId query param is required" });
    }

    const existing = await Employee.findOne({
      empId,
      ...(excludeId ? { _id: { $ne: excludeId } } : {}),
    });

    res.json({ isUnique: !existing });
  } catch (error) {
    console.error("Error checking empId uniqueness:", error);
    res.status(500).json({ message: "Server error" });
  }
};

// Modify updateEmployeeById to catch duplicate key error specifically
export const updateEmployeeById = async (req, res) => {
  try {
    const { id } = req.params;
    let updateData = { ...req.body };
    // Only settable through setAttendanceExemption, which audit-logs the change.
    delete updateData.attendanceExemption;

    if (typeof updateData.emails === "string") {
      updateData.emails = updateData.emails
        .split(",")
        .map((email) => email.trim())
        .filter(Boolean);
    }

    const updated = await Employee.findByIdAndUpdate(id, updateData, {
      new: true,
      runValidators: true,
    });

    if (!updated) {
      return res.status(404).json({ message: "Employee not found" });
    }

    res.json({ success: true, data: updated });
  } catch (error) {
    console.error("Employee update failed:", error);

    // Handle Mongo duplicate key error on empId
    if (
      error.name === "MongoServerError" &&
      error.code === 11000 &&
      error.keyPattern?.empId
    ) {
      return res.status(400).json({
        message: `Employee ID "${error.keyValue.empId}" already exists.`,
      });
    }

    res.status(500).json({ message: "Server error" });
  }
};

export const addEmployee = async (req, res) => {
  try {
    let data = { ...req.body };
    delete data.attendanceExemption; // see setAttendanceExemption

    if (typeof data.emails === "string") {
      data.emails = data.emails
        .split(",")
        .map((email) => email.trim())
        .filter(Boolean);
    }

    if (typeof data.alternateEmpIds === "string") {
      data.alternateEmpIds = data.alternateEmpIds
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean);
    }

    // Auto-generate empNo based on empType
    if (data.empType) {
      const prefix = data.empType === "Regular" ? "R3-REG" : "R3-COS";

      const employees = await Employee.find({ empType: data.empType }).lean();

      let maxNum = 0;
      employees.forEach((emp) => {
        if (emp.empNo && emp.empNo.startsWith(prefix)) {
          const match = emp.empNo.match(/\d+$/);
          if (match) {
            const num = parseInt(match[0], 10);
            if (num > maxNum) maxNum = num;
          }
        }
      });

      const newNum = maxNum + 1;
      data.empNo = `${prefix}${String(newNum).padStart(3, "0")}`;
    }

    // IMPORTANT: do NOT auto-generate or overwrite empId here.
    // Use the empId as sent from frontend (HR input).

    const newEmployee = await Employee.create(data);

    const io = getSocketInstance();
    io.emit("employeeAdded", {
      message: `Added new employee: ${newEmployee.name}`,
      employee: newEmployee,
      timestamp: newEmployee.createdAt,
    });

    res.status(201).json({
      success: true,
      message: "Employee added successfully",
      data: newEmployee,
    });
  } catch (error) {
    console.error("Error adding employee:", error);
    res.status(500).json({ message: "Server error" });
  }
};

export const getLatestEmpNo = async (req, res) => {
  try {
    const { type } = req.params;
    const prefix = type === "Regular" ? "R3-REG" : "R3-COS";

    // Get all employees of the selected type
    const employees = await Employee.find({ empType: type }).lean();

    // Extract the numeric suffix and find the max
    let maxNum = 0;
    employees.forEach((emp) => {
      if (emp.empNo && emp.empNo.startsWith(prefix)) {
        const match = emp.empNo.match(/\d+$/);
        if (match) {
          const num = parseInt(match[0], 10);
          if (num > maxNum) {
            maxNum = num;
          }
        }
      }
    });

    // Generate the next number
    const newNum = maxNum + 1;
    const empNo = `${prefix}${String(newNum).padStart(3, "0")}`; // pad to 3 digits

    res.json({ empNo });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error fetching latest empNo" });
  }
};

export const getSignatoryEmployees = async (req, res) => {
  try {
    const signatories = await Employee.find({ isSignatory: true }).sort({ name: 1 });
    res.json(signatories);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const getUniqueSectionOrUnits = async (req, res) => {
  try {
    const uniqueSectionOrUnits = await Employee.distinct("sectionOrUnit");
    const uniqueDivisions = await Employee.distinct("division");
    const combined = [...new Set([...uniqueDivisions, ...uniqueSectionOrUnits])];
    res.json(combined.filter(Boolean)); // Filter out null/empty strings
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const getEmployeeByEmpId = async (req, res) => {
  try {
    const { empId } = req.params;
    const raw = decodeURIComponent(empId || "");
    const digits = (raw.match(/\d+/g) || []).join("").replace(/^0+/, "");
    // Build a regex that matches the same sequence of digits while ignoring non-digits and leading zeros
    // e.g., raw `03-579` or `03579` -> digits `3579` -> regex /^0*3\D*5\D*7\D*9$/i
    const regex = digits
      ? new RegExp(`^0*${digits.split("").join("\\D*")}$`, "i")
      : null;

    // Try multiple matching strategies: exact empId, normalizedEmpId, alternateEmpIds (both raw and digits)
    const employee = await Employee.findOne({
      $or: [
        { empId: raw },
        ...(regex ? [{ empId: { $regex: regex } }] : []),
        { alternateEmpIds: raw },
        ...(regex ? [{ alternateEmpIds: { $regex: regex } }] : []),
      ],
    });
    if (!employee) {
      return res.status(404).json({ success: false, message: "Employee not found" });
    }
    // Hide resigned employees from non-privileged callers
    if (employee.isResigned) {
      let canSee = false;
      try {
        const callerId = req.user?.id || req.user?._id;
        if (callerId) {
          const caller = await User.findById(callerId).lean();
          canSee = Boolean(
            caller && (
              caller.userType === 'developer' ||
              hasAdminBypass(caller) ||
              caller.canAccessDeveloper ||
              caller.canSeeDev ||
              caller.canAccessNotifications ||
              caller.canManageNotifications ||
              caller.canViewNotifications
            )
          );
        }
      } catch (_) {}
      if (!canSee) {
        return res.status(404).json({ success: false, message: "Employee not found" });
      }
    }
    res.json({ success: true, data: employee });
  } catch (err) {
    console.error("Error in getEmployeeByEmpId:", err);
    res.status(500).json({ success: false, message: "Server Error" });
  }
};

/**
 * Turn an HR-approved attendance exemption on or off for one employee.
 *
 * The exemption waives late / undertime deductions only; recorded punches are
 * never altered (see utils/attendanceExemption.js). Because it moves money, it
 * is gated three ways:
 *   - the caller must hold canApproveAttendanceExemptions, with no admin or
 *     developer bypass (route),
 *   - enabling it requires an HR reference (memo / approval no.) and a start date,
 *   - nobody may grant or change their OWN exemption — the caller's account is
 *     matched to the employee record by email. This is what stops the
 *     developer account (or any admin) from exempting itself; HR has to do it.
 * Every change is written to the audit log with the before/after values.
 */
export const setAttendanceExemption = async (req, res) => {
  try {
    const { id } = req.params;
    const body = req.body || {};
    const enabled = body.enabled === true;

    const employee = await Employee.findById(id);
    if (!employee) return res.status(404).json({ success: false, message: "Employee not found" });

    const callerId = req.user?.id || req.user?._id;
    const caller = callerId ? await User.findById(callerId).lean() : null;
    if (!caller) return res.status(401).json({ success: false, message: "Unauthorized" });

    const callerEmail = String(caller.email || "").trim().toLowerCase();
    const empEmails = (employee.emails || []).map((e) => String(e).trim().toLowerCase());
    if (callerEmail && empEmails.includes(callerEmail)) {
      return res.status(403).json({
        success: false,
        message:
          "You cannot set an attendance exemption on your own employee record. Ask HR to apply it.",
      });
    }

    const reference = String(body.reference || "").trim();
    const effectiveFrom = body.effectiveFrom ? dayjs(body.effectiveFrom) : null;
    const effectiveTo = body.effectiveTo ? dayjs(body.effectiveTo) : null;

    if (enabled) {
      if (!reference) {
        return res.status(400).json({
          success: false,
          message: "An HR reference (memo or approval number) is required.",
        });
      }
      if (!effectiveFrom?.isValid()) {
        return res.status(400).json({ success: false, message: "An effective start date is required." });
      }
      if (effectiveTo && (!effectiveTo.isValid() || effectiveTo.isBefore(effectiveFrom, "day"))) {
        return res.status(400).json({
          success: false,
          message: "The end date must be on or after the start date.",
        });
      }
    }

    const before = employee.attendanceExemption?.toObject?.() || employee.attendanceExemption || null;
    const prev = before || {};

    employee.attendanceExemption = {
      enabled,
      // Turning it off keeps the last approval details for the record.
      reference: enabled ? reference : prev.reference || "",
      reason: enabled ? String(body.reason || "").trim() : prev.reason || "",
      approvedByName: enabled ? String(body.approvedByName || "").trim() : prev.approvedByName || "",
      effectiveFrom: enabled ? effectiveFrom.toDate() : prev.effectiveFrom,
      effectiveTo: enabled ? (effectiveTo ? effectiveTo.toDate() : undefined) : prev.effectiveTo,
      updatedBy: caller._id,
      updatedByName: caller.name || caller.email,
      updatedAt: new Date(),
    };
    await employee.save();

    try {
      await AuditLog.create({
        action: enabled ? "employee:attendance-exemption:set" : "employee:attendance-exemption:cleared",
        performedBy: caller._id,
        performedByName: caller.name || caller.email,
        details: {
          employeeId: employee._id,
          empId: employee.empId,
          name: employee.name,
          before,
          after: employee.attendanceExemption,
        },
      });
    } catch (e) { /* non-fatal */ }

    res.json({ success: true, data: employee });
  } catch (err) {
    console.error("setAttendanceExemption error", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

// Mark an employee as resigned (developer/admin only)
export const resignEmployee = async (req, res) => {
  try {
    const { id } = req.params;
    const { reason, resignedAt } = req.body || {};

    // Permission check
    const callerId = req.user?.id || req.user?._id;
    const caller = callerId ? await User.findById(callerId).lean() : null;
    if (!caller || !(
      caller.userType === 'developer' || hasAdminBypass(caller) || caller.canAccessDeveloper || caller.canSeeDev
    )) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }

    const update = {
      isResigned: true,
      resignedAt: resignedAt ? new Date(resignedAt) : new Date(),
      resignedReason: reason || undefined,
    };
  const employee = await Employee.findByIdAndUpdate(id, { $set: update }, { new: true });
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found' });

    // Graylist trainings: mark participant as resigned
    try {
      const empId = employee.empId;
      if (empId) {
        const Training = (await import('../models/Training.js')).default;
        await Training.updateMany(
          { 'participants.empId': empId },
          { $set: { 'participants.$[elem].resigned': true } },
          { arrayFilters: [{ 'elem.empId': empId }] }
        );
      }
    } catch (e) {
      console.error('Failed to graylist trainings for resigned employee', e);
    }

    // Audit log
    try {
      await AuditLog.create({
        action: 'employee:resign',
        performedBy: caller?._id,
        performedByName: caller?.name || caller?.email,
        details: {
          employeeId: employee._id,
          empId: employee.empId,
          name: employee.name,
          resignedAt: employee.resignedAt,
          reason: employee.resignedReason,
        },
      });
    } catch (e) { /* non-fatal */ }

    res.json({ success: true, data: employee });
  } catch (err) {
    console.error('resignEmployee error', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Undo resign (developer/admin only)
export const undoResignEmployee = async (req, res) => {
  try {
    const { id } = req.params;
    const { reason, restoredAt } = req.body || {};

    const callerId = req.user?.id || req.user?._id;
    const caller = callerId ? await User.findById(callerId).lean() : null;
    if (!caller || !(
      caller.userType === 'developer' || hasAdminBypass(caller) || caller.canAccessDeveloper || caller.canSeeDev
    )) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }

    const employee = await Employee.findByIdAndUpdate(
      id,
      {
        $set: {
          isResigned: false,
          restoredAt: restoredAt ? new Date(restoredAt) : new Date(),
          restorationReason: reason || undefined,
          restoredByName: caller?.name || caller?.email,
        },
        $unset: { resignedAt: '', resignedReason: '' },
      },
      { new: true }
    );
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found' });

    // Remove graylist flag on trainings participants
    try {
      const empId = employee.empId;
      if (empId) {
        const Training = (await import('../models/Training.js')).default;
        await Training.updateMany(
          { 'participants.empId': empId },
          { $unset: { 'participants.$[elem].resigned': '' } },
          { arrayFilters: [{ 'elem.empId': empId }] }
        );
      }
    } catch (e) {
      console.error('Failed to un-graylist trainings for employee', e);
    }

    // Audit log
    try {
      await AuditLog.create({
        action: 'employee:undo-resign',
        performedBy: caller?._id,
        performedByName: caller?.name || caller?.email,
        details: {
          employeeId: employee._id,
          empId: employee.empId,
          name: employee.name,
          restoredAt: restoredAt ? new Date(restoredAt) : new Date(),
          restorationReason: reason || undefined,
        },
      });
    } catch (e) { /* non-fatal */ }

    res.json({ success: true, data: employee });
  } catch (err) {
    console.error('undoResignEmployee error', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Aggregate all records tied to an employee (developer/admin only)
export const getEmployeeRecords = async (req, res) => {
  try {
    const { id } = req.params; // Employee _id
    const { page = 1, pageSize = 500, dateFrom, dateTo } = req.query;
    // Permission check
    const callerId = req.user?.id || req.user?._id;
    const caller = callerId ? await User.findById(callerId).lean() : null;
    if (!caller || !(
      caller.userType === 'developer' || hasAdminBypass(caller) || caller.canAccessDeveloper || caller.canSeeDev
    )) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }

    const employee = await Employee.findById(id).lean();
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found' });

    const empId = employee.empId;
    const employeeObjectId = employee._id;

    // --- Biometric matching strategy ---
    // 1) Try exact AC-No match using Emp ID digits-only, with and without leading zeros.
    // 2) If no AC-No results, fallback to strict first+last name token match on normalizedName.
    const normalizedFullName = employee.name ? String(employee.name)
      .toLowerCase()
      .replace(/\b(jr|sr|ii|iii|iv|jr\.|sr\.)\b/g,' ')
      .replace(/[^a-z0-9\s]/g,' ')
      .replace(/\s+/g,' ').trim() : null;
    const rawEmpDigits = employee.empId ? String(employee.empId).replace(/\D/g,'') : null;
    const strippedEmpDigits = rawEmpDigits ? rawEmpDigits.replace(/^0+/,'') : null;
    const acCandidates = [];
    if (rawEmpDigits) acCandidates.push(rawEmpDigits);
    if (strippedEmpDigits && strippedEmpDigits !== rawEmpDigits) acCandidates.push(strippedEmpDigits);

    const tokens = normalizedFullName ? normalizedFullName.split(' ') : [];
    const firstToken = tokens[0];
    const lastToken = tokens.length > 1 ? tokens[tokens.length - 1] : null;

    // Build base biometric query (two phase)
    let baseQuery = null;
    if (acCandidates.length) {
      baseQuery = { normalizedAcNo: { $in: acCandidates } };
    } else if (firstToken && lastToken) {
      baseQuery = { $and: [
        { normalizedName: new RegExp(`(^| )${firstToken}( |$)`, 'i') },
        { normalizedName: new RegExp(`(^| )${lastToken}( |$)`, 'i') },
      ]};
    }

    const numericPage = Math.max(1, parseInt(page, 10) || 1);
    const numericPageSize = Math.min(2000, Math.max(1, parseInt(pageSize, 10) || 500)); // safety cap

    let dateRangeFilter = {};
    const dateFromValid = dateFrom ? new Date(dateFrom) : null;
    const dateToValid = dateTo ? new Date(dateTo) : null;
    if (dateFromValid && !isNaN(dateFromValid.getTime()) && dateToValid && !isNaN(dateToValid.getTime())) {
      dateRangeFilter = { Time: { $gte: dateFromValid, $lte: dateToValid } };
    } else if (dateFromValid && !isNaN(dateFromValid.getTime())) {
      dateRangeFilter = { Time: { $gte: dateFromValid } };
    } else if (dateToValid && !isNaN(dateToValid.getTime())) {
      dateRangeFilter = { Time: { $lte: dateToValid } };
    }

    let biometricLogs = [];
    let biometricTotal = 0;
    if (baseQuery) {
      const fullQuery = { ...baseQuery, ...dateRangeFilter };
      biometricTotal = await DTRLog.countDocuments(fullQuery);
      biometricLogs = await DTRLog.find(fullQuery)
        .sort({ Time: -1 })
        .skip((numericPage - 1) * numericPageSize)
        .limit(numericPageSize)
        .lean();
    }

    const [docs, payslipRequests, genLogs, dtrRequests, salary, trainings, emailLogs] = await Promise.all([
      empId ? EmployeeDoc.find({ empId }).sort({ createdAt: -1 }).lean() : [],
      empId ? PayslipRequest.find({ employeeId: empId }).sort({ createdAt: -1 }).lean() : [],
      empId ? DTRGenerationLog.find({ employeeId: empId }).sort({ createdAt: -1 }).lean() : [],
      empId ? DTRRequest.find({ employeeId: empId }).sort({ createdAt: -1 }).lean() : [],
      EmployeeSalary.findOne({ employeeId: employeeObjectId }).lean(),
      empId ? Training.find({ 'participants.empId': empId }).sort({ trainingDate: -1 }).lean() : [],
      empId ? AuditLog.find({ action: 'payslip:email-sent', 'details.empId': empId }).sort({ createdAt: -1 }).lean() : [],
    ]);

    // Enrich docs with a derived download URL for convenience
    const enrichedDocs = (docs || []).map(d => ({
      ...d,
      downloadUrl: d.storageProvider === 'drive' && d.fileId
        ? `/api/uploads/${d.fileId}`
        : (d.reference ? `/api/uploads/${d.reference}` : null)
    }));

    res.json({
      success: true,
      data: {
        employee,
        docs: enrichedDocs,
        payslipRequests: payslipRequests || [],
        dtrGenerationLogs: genLogs || [],
        biometricLogs: biometricLogs || [],
        biometricMeta: {
          total: biometricTotal,
          page: numericPage,
          pageSize: numericPageSize,
          returned: biometricLogs.length,
          hasMore: numericPage * numericPageSize < biometricTotal,
          dateFiltered: !!(dateFromValid || dateToValid),
        },
        dtrRequests: dtrRequests || [],
        salary: salary || null,
        trainings: trainings || [],
        emailLogs: emailLogs || [],
      }
    });
  } catch (err) {
    console.error('getEmployeeRecords error', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Delete an employee and cascade delete related records (developer/admin only)
export const deleteEmployeeCascade = async (req, res) => {
  try {
    const { id } = req.params; // Employee _id

    // Permission check
    const callerId = req.user?.id || req.user?._id;
    const caller = callerId ? await User.findById(callerId).lean() : null;
    if (!caller || !(
      caller.userType === 'developer' || hasAdminBypass(caller) || caller.canAccessDeveloper || caller.canSeeDev
    )) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }

    const employee = await Employee.findById(id).lean();
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found' });

    const empId = employee.empId;

    // Perform deletions/removals
    const deletions = [];
    if (empId) {
      // Best-effort delete of underlying stored files for EmployeeDocs
      try {
        const docs = await EmployeeDoc.find({ empId }).select('storageProvider fileId reference').lean();
        if (docs && docs.length) {
          const { storageDelete } = await import('../utils/storageProvider.js');
          await Promise.allSettled(docs.map(d => {
            if (d.storageProvider === 'drive' && d.fileId) return storageDelete(d.fileId);
            if (d.reference) return storageDelete(d.reference);
            return Promise.resolve();
          }));
        }
      } catch (e) {
        console.warn('EmployeeDoc file cleanup failed for empId', empId, e?.message || e);
      }
      deletions.push(EmployeeDoc.deleteMany({ empId }));
      deletions.push(PayslipRequest.deleteMany({ employeeId: empId }));
      deletions.push(DTRGenerationLog.deleteMany({ employeeId: empId }));
      deletions.push(DTRRequest.deleteMany({ employeeId: empId }));
      // Biometric logs removal: replicate two-phase logic
      const rawEmpDigits = String(empId).replace(/\D/g,'');
      const strippedEmpDigits = rawEmpDigits.replace(/^0+/,'');
      const acCandidates = [];
      if (rawEmpDigits) acCandidates.push(rawEmpDigits);
      if (strippedEmpDigits && strippedEmpDigits !== rawEmpDigits) acCandidates.push(strippedEmpDigits);
      if (acCandidates.length) {
        deletions.push(DTRLog.deleteMany({ normalizedAcNo: { $in: acCandidates } }));
      } else if (employee.name) {
        const normName = String(employee.name).toLowerCase()
          .replace(/\b(jr|sr|ii|iii|iv|jr\.|sr\.)\b/g,' ')
          .replace(/[^a-z0-9\s]/g,' ')
          .replace(/\s+/g,' ').trim();
        const parts = normName.split(' ');
        const firstToken = parts[0];
        const lastToken = parts.length > 1 ? parts[parts.length - 1] : null;
        if (firstToken && lastToken) {
          deletions.push(DTRLog.deleteMany({ $and: [
            { normalizedName: new RegExp(`(^| )${firstToken}( |$)`, 'i') },
            { normalizedName: new RegExp(`(^| )${lastToken}( |$)`, 'i') },
          ] }));
        }
      }
      deletions.push(Training.updateMany(
        { 'participants.empId': empId },
        { $pull: { participants: { empId } } }
      ));
    }
    deletions.push(EmployeeSalary.deleteOne({ employeeId: employee._id }));

    await Promise.all(deletions);

    // Finally delete the employee
    await Employee.findByIdAndDelete(id);

    // Resequence empNo to fill gaps (simple ascending reassignment)
    try {
      const remaining = await Employee.find({}).sort({ createdAt: 1 }).select('_id').lean();
      let seq = 1;
      const bulk = remaining.map(r => ({ updateOne: { filter: { _id: r._id }, update: { $set: { empNo: String(seq++) } } } }));
      if (bulk.length) await Employee.bulkWrite(bulk);
    } catch (reErr) {
      console.error('EmpNo resequence error', reErr);
    }

    try {
      await AuditLog.create({
        action: 'employee:delete',
        performedBy: caller?._id,
        performedByName: caller?.name || caller?.email,
        details: { employeeId: id, empId, name: employee.name },
      });
    } catch (_) {}

  res.json({ success: true, message: 'Employee and related records deleted; Emp No reordered' });
  } catch (err) {
    console.error('deleteEmployeeCascade error', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Purge all resigned employees and cascade delete related records (developer/admin only)
export const purgeResignedEmployeesCascade = async (req, res) => {
  try {
    const confirm = (req.body?.confirm || '').toString().trim();
    if (confirm !== 'DELETE RESIGNED') {
      return res.status(400).json({
        success: false,
        message: 'Confirmation required. Type: DELETE RESIGNED',
      });
    }

    // Permission check
    const callerId = req.user?.id || req.user?._id;
    const caller = callerId ? await User.findById(callerId).lean() : null;
    if (!caller || !(
      caller.userType === 'developer' || hasAdminBypass(caller) || caller.canAccessDeveloper || caller.canSeeDev
    )) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }

    const resignedEmployees = await Employee.find({ isResigned: true })
      .select('_id empId name')
      .lean();

    if (!resignedEmployees?.length) {
      return res.json({ success: true, message: 'No resigned employees to delete', deleted: 0 });
    }

    let storageDelete;
    try {
      ({ storageDelete } = await import('../utils/storageProvider.js'));
    } catch (e) {
      storageDelete = null;
    }

    // Cascade cleanup per employee (best-effort, sequential to avoid DB overload)
    for (const emp of resignedEmployees) {
      const empId = emp.empId;

      if (empId) {
        // Best-effort delete of underlying stored files for EmployeeDocs
        if (storageDelete) {
          try {
            const docs = await EmployeeDoc.find({ empId })
              .select('storageProvider fileId reference')
              .lean();
            if (docs?.length) {
              await Promise.allSettled(
                docs.map((d) => {
                  if (d.storageProvider === 'drive' && d.fileId) return storageDelete(d.fileId);
                  if (d.reference) return storageDelete(d.reference);
                  return Promise.resolve();
                }),
              );
            }
          } catch (e) {
            console.warn('EmployeeDoc file cleanup failed for empId', empId, e?.message || e);
          }
        }

        await Promise.all([
          EmployeeDoc.deleteMany({ empId }),
          PayslipRequest.deleteMany({ employeeId: empId }),
          DTRGenerationLog.deleteMany({ employeeId: empId }),
          DTRRequest.deleteMany({ employeeId: empId }),
          (async () => {
            const rawEmpDigits = String(empId).replace(/\D/g, '');
            const strippedEmpDigits = rawEmpDigits.replace(/^0+/, '');
            const acCandidates = [];
            if (rawEmpDigits) acCandidates.push(rawEmpDigits);
            if (strippedEmpDigits && strippedEmpDigits !== rawEmpDigits) acCandidates.push(strippedEmpDigits);
            if (acCandidates.length) {
              await DTRLog.deleteMany({ normalizedAcNo: { $in: acCandidates } });
            }
          })(),
          Training.updateMany(
            { 'participants.empId': empId },
            { $pull: { participants: { empId } } },
          ),
        ]);
      }

      await EmployeeSalary.deleteOne({ employeeId: emp._id });
    }

    const ids = resignedEmployees.map((e) => e._id);
    await Employee.deleteMany({ _id: { $in: ids } });

    // Resequence empNo once to fill gaps (simple ascending reassignment)
    try {
      const remaining = await Employee.find({}).sort({ createdAt: 1 }).select('_id').lean();
      let seq = 1;
      const bulk = remaining.map((r) => ({
        updateOne: {
          filter: { _id: r._id },
          update: { $set: { empNo: String(seq++) } },
        },
      }));
      if (bulk.length) await Employee.bulkWrite(bulk);
    } catch (reErr) {
      console.error('EmpNo resequence error', reErr);
    }

    try {
      await AuditLog.create({
        action: 'employee:purge-resigned',
        performedBy: caller?._id,
        performedByName: caller?.name || caller?.email,
        details: { deleted: resignedEmployees.length },
      });
    } catch (_) {}

    res.json({
      success: true,
      message: `Deleted ${resignedEmployees.length} resigned employee(s) and related records`,
      deleted: resignedEmployees.length,
    });
  } catch (err) {
    console.error('purgeResignedEmployeesCascade error', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};
