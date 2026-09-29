import Employee from "../models/Employee.js";

/**
 * Biometric AC-No ↔ employee resolution.
 *
 * Some biometric exports leave the Name column blank (the device only knows
 * the enrolment number). Employees carry that number in `acNo`, and older
 * records reuse `empId` / `alternateEmpIds` / `empNo` for it, so all four are
 * consulted. Matching is on digits only with leading zeros stripped, the same
 * rule DTRLog uses for `normalizedAcNo`, so "0012", "12" and "AC-12" agree.
 */

export const normalizeAcNo = (value) =>
  String(value ?? "")
    .replace(/\D/g, "")
    .replace(/^0+/, "");

/**
 * Map of normalized AC-No → { name, empId, acNo }.
 * `acNo` is authoritative; the id fields only fill gaps so an employee whose
 * acNo differs from their empId is never overwritten by another's id.
 */
export const buildAcNoNameMap = async () => {
  const employees = await Employee.find({})
    .select("name empId empNo acNo alternateEmpIds isResigned")
    .lean();

  const map = new Map();
  const put = (raw, emp, force = false) => {
    const key = normalizeAcNo(raw);
    if (!key || !emp?.name) return;
    if (force || !map.has(key)) {
      map.set(key, { name: emp.name, empId: emp.empId || "", acNo: emp.acNo || "" });
    }
  };

  // Active staff first so a re-used number resolves to the current holder.
  const ordered = [...employees].sort(
    (a, b) => Number(Boolean(a.isResigned)) - Number(Boolean(b.isResigned))
  );
  for (const emp of ordered) put(emp.acNo, emp, true);
  for (const emp of ordered) {
    put(emp.empId, emp);
    put(emp.empNo, emp);
    for (const alt of emp.alternateEmpIds || []) put(alt, emp);
  }
  return map;
};

/**
 * Fill blank `Name` fields on biometric rows from the employee list.
 * Rows are mutated in place. Returns counts plus the AC-Nos that could not be
 * matched, so the caller can tell the HR user exactly what to fix.
 */
const looksLikeAcNo = (v) => /^\s*(ac[-\s]?)?0*\d{1,8}\s*$/i.test(String(v ?? ""));

export const fillMissingNames = (rows, acNoMap) => {
  let autoNamed = 0;
  const unresolved = new Set();
  for (const row of rows || []) {
    if (!row) continue;
    // Device export with the enrolment number under a "Name" header and no
    // AC-No column: the number is the AC-No, and the name is still to find.
    if (!String(row["AC-No"] ?? "").trim() && looksLikeAcNo(row.Name)) {
      row["AC-No"] = String(row.Name).trim();
      row.Name = "";
    }
    const name = String(row.Name ?? "").trim();
    if (name) continue;
    const key = normalizeAcNo(row["AC-No"]);
    const hit = key ? acNoMap.get(key) : null;
    if (hit) {
      row.Name = hit.name;
      autoNamed += 1;
    } else if (String(row["AC-No"] ?? "").trim()) {
      unresolved.add(String(row["AC-No"]).trim());
    }
  }
  return { autoNamed, unresolved: [...unresolved] };
};
