import axiosInstance from "./axiosInstance";
import dayjs from "dayjs";
import { fetchPhilippineHolidays } from "./holidayPH";

// Resolve PH national holidays overlapping a cut-off range as [{ date, name }].
export const getNationalHolidaysForRange = async (start, end) => {
  try {
    const sy = dayjs(start).year();
    const ey = dayjs(end).year();
    const years = sy === ey ? [sy] : [sy, ey];
    const lists = await Promise.all(years.map((y) => fetchPhilippineHolidays(y).catch(() => [])));
    const s = dayjs(start).format("YYYY-MM-DD");
    const e = dayjs(end).format("YYYY-MM-DD");
    return lists
      .flat()
      .filter((h) => h?.date >= s && h?.date <= e)
      .map((h) => ({ date: h.date, name: h.name || h.localName || "National Holiday" }));
  } catch {
    return [];
  }
};

// Compute payroll preview (not persisted) for a cut-off + filters.
export const previewPayroll = async (payload) => {
  const res = await axiosInstance.post("/payroll/preview", payload);
  return res.data; // { success, rows, meta }
};

// Compute + persist payroll computations for a cut-off.
export const savePayroll = async (payload) => {
  const res = await axiosInstance.post("/payroll/save", payload);
  return res.data; // { success, savedCount, skipped, meta }
};

// Compute payroll for a single employee (employee profile modal).
export const computePayrollForEmployee = async (employeeId, params) => {
  const res = await axiosInstance.get(`/payroll/employee/${employeeId}`, { params });
  return res.data; // { success, data, meta }
};

// List saved payroll computations.
export const listPayrollComputations = async (params) => {
  const res = await axiosInstance.get("/payroll/computations", { params });
  return res.data; // { success, data }
};

// Get one saved computation by id.
export const getPayrollComputation = async (id) => {
  const res = await axiosInstance.get(`/payroll/computations/${id}`);
  return res.data; // { success, data }
};

// Delete a saved computation.
export const deletePayrollComputation = async (id) => {
  const res = await axiosInstance.delete(`/payroll/computations/${id}`);
  return res.data; // { success }
};

// Fetch DTR cut-off records (reused as cut-off selector source).
export const getCutoffs = async () => {
  const res = await axiosInstance.get("/dtrdatas");
  return res.data;
};

// ── Lifecycle ────────────────────────────────────────────────────────────────
// Every write goes through the server so the payroll computation engine stays
// the single authoritative source of every figure.

export const reviewPayrollRecords = async (ids, reason) => {
  const res = await axiosInstance.post("/payroll/review", { ids, reason });
  return res.data;
};

export const approvePayrollRecords = async (ids, reason) => {
  const res = await axiosInstance.post("/payroll/approve", { ids, reason });
  return res.data;
};

export const lockPayrollRecords = async (ids, reason) => {
  const res = await axiosInstance.post("/payroll/lock", { ids, reason });
  return res.data;
};

export const reopenPayrollRecords = async (ids, reason) => {
  const res = await axiosInstance.post("/payroll/reopen", { ids, reason });
  return res.data;
};

export const unlockPayrollRecord = async (id, reason) => {
  const res = await axiosInstance.post(`/payroll/computations/${id}/unlock`, { reason });
  return res.data;
};

// ── HR overrides ─────────────────────────────────────────────────────────────

/** Apply one or more overrides. Each entry: { field, value, reason }. */
export const setPayrollOverride = async (id, overrides) => {
  const res = await axiosInstance.post(`/payroll/computations/${id}/override`, {
    overrides: Array.isArray(overrides) ? overrides : [overrides],
  });
  return res.data;
};

/** Remove one override field, or every override when `field` is omitted. */
export const clearPayrollOverride = async (id, field) => {
  const url = field
    ? `/payroll/computations/${id}/override/${encodeURIComponent(field)}`
    : `/payroll/computations/${id}/override`;
  const res = await axiosInstance.delete(url);
  return res.data;
};

// ── Payroll Summary edits ────────────────────────────────────────────────────

/** HR's own remarks on a saved computation (kept across recomputes). */
export const setPayrollRemarks = async (id, hrRemarks) => {
  const res = await axiosInstance.put(`/payroll/computations/${id}/remarks`, { hrRemarks });
  return res.data;
};

/**
 * Set one deduction on the employee's standing record (EmployeeDeduction).
 * Body: { name, category?, method: "fixed"|"percentage", amount?, percentage? }
 */
export const setEmployeeDeductionFromPayroll = async (employeeId, body) => {
  const res = await axiosInstance.put(`/payroll/employee/${employeeId}/deduction`, body);
  return res.data;
};

// ── Report data (aggregates over saved computations — never recomputed here) ──

export const getPayrollSummary = async (params) => {
  const res = await axiosInstance.get("/payroll/summary", { params });
  return res.data;
};

export const getPayrollOverrideReport = async (params) => {
  const res = await axiosInstance.get("/payroll/overrides", { params });
  return res.data;
};

export const getPremiumReport = async (params) => {
  const res = await axiosInstance.get("/payroll/premium", { params });
  return res.data;
};

export const getSalaryEquivalenceReport = async (params) => {
  const res = await axiosInstance.get("/payroll/salary-equivalence", { params });
  return res.data;
};
