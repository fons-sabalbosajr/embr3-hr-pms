import axiosInstance from "./axiosInstance";

/**
 * Aggregated attendance for the cut-off the app is currently displaying.
 *
 * The server decides which cut-off that is, and the developer override in
 * Settings › DTR wins when it is enabled — so every dashboard figure describes
 * the same period the rest of the app previews. Passing an explicit range
 * overrides that, but the dashboard deliberately does not: it asks the server so
 * there is one answer, not a client-side guess that can disagree.
 *
 * One request replaces the old per-day paging through `/dtrlogs/merged`, which
 * cost dozens of round-trips for two days and would have cost hundreds for a
 * full cut-off.
 *
 * @param {{startDate?: string, endDate?: string}} [params]
 */
export const getAttendanceSummary = async (params) => {
  const res = await axiosInstance.get("/attendance/summary", { params });
  return res.data;
};

export default { getAttendanceSummary };
