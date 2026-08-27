import axiosInstance from "./axiosInstance";

/**
 * Leaves & Offsets API.
 *
 * A record only affects payroll when its status is **Approved** and it is
 * active — the server enforces that, so a pending filing is safe to record.
 * Approved days are fed to the payroll engine as day markers ("LEAVE" / "CTO"),
 * the same mechanism a marker typed on the DTR uses.
 */

/** The valid leave / offset categories and statuses, served by the API so the
 *  form can never offer a value the server would reject. */
export const getLeaveOffsetCatalog = async () => {
  const res = await axiosInstance.get("/leave-offsets/catalog");
  return res.data;
};

/**
 * @param {{start?:string, end?:string, empId?:string, kind?:"leave"|"offset",
 *          status?:string, includeInactive?:boolean}} [params]
 */
export const listLeaveOffsets = async (params) => {
  const res = await axiosInstance.get("/leave-offsets", { params });
  return res.data;
};

export const createLeaveOffset = async (payload) => {
  const res = await axiosInstance.post("/leave-offsets", payload);
  return res.data;
};

export const updateLeaveOffset = async (id, payload) => {
  const res = await axiosInstance.put(`/leave-offsets/${id}`, payload);
  return res.data;
};

export const deleteLeaveOffset = async (id) => {
  const res = await axiosInstance.delete(`/leave-offsets/${id}`);
  return res.data;
};

/**
 * Type-ahead employee lookup for the filing form.
 *
 * Uses the dedicated `/employees/lookup` endpoint rather than `/employees`:
 * the latter ignores a `search` parameter entirely and returns the whole
 * employee collection, which on a per-keystroke picker meant one full-table
 * download per letter typed. This one filters and caps server-side.
 *
 * @param {string} q       At least 2 characters; shorter returns nothing.
 * @param {AbortSignal} [signal] Cancels a superseded keystroke.
 */
export const lookupEmployees = async (q, signal) => {
  const res = await axiosInstance.get("/employees/lookup", {
    params: { q, limit: 20 },
    signal,
  });
  return res.data;
};

/**
 * Upload the filled leave / CTO form. Returns the attachment fields to save
 * with the record — the upload and the record are two steps so a failed upload
 * never blocks filing the leave itself.
 */
export const uploadLeaveOffsetForm = async (file) => {
  const formData = new FormData();
  formData.append("file", file);
  const res = await axiosInstance.post("/leave-offsets/upload", formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return res.data;
};
