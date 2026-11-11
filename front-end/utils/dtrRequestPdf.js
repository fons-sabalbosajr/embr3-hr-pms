/**
 * Build the DTR (CS Form 48) for a portal DTR request without HR opening the
 * DTR screens — used by "Generate & send" on the request notification.
 *
 * The form is produced by the same generator every other DTR screen uses
 * (generateDTRpdf → buildForm48Data), from the same inputs the Employee
 * Reports tab uses: the employee's punches for the period (work-calendar),
 * WFH prescribed times, and every uploaded cut-off record the month touches so
 * that HR corrections saved on either half of the month are applied.
 */
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import axiosInstance from "../src/api/axiosInstance";
import { generateDTRPdf } from "./generateDTRpdf.js";
import { resolveTimePunches } from "./resolveTimePunches.js";

dayjs.extend(utc);
dayjs.extend(timezone);

const TZ = "Asia/Manila";

/**
 * Flat biometric logs → { [empId]: { [YYYY-MM-DD]: { "Time In", … } } }, with
 * WFH prescribed times filling days that have no punch. Same transform as the
 * Employee Reports DTR (OtherDetails.jsx).
 */
export function transformLogsForDTR(logs, employee, wfhRecords = []) {
  const empId = employee.empId;
  const out = { [empId]: {} };

  const byDate = {};
  for (const log of logs || []) {
    const dateKey = dayjs(log.time).tz(TZ).format("YYYY-MM-DD");
    (byDate[dateKey] ||= []).push(log);
  }
  for (const [dateKey, dayLogs] of Object.entries(byDate)) {
    const r = resolveTimePunches(dayLogs, { format: "h:mm A" });
    const day = {};
    if (r.timeIn) day["Time In"] = r.timeIn;
    if (r.breakOut) day["Break Out"] = r.breakOut;
    if (r.breakIn) day["Break In"] = r.breakIn;
    if (r.timeOut) day["Time Out"] = r.timeOut;
    out[empId][dateKey] = day;
  }

  for (const w of wfhRecords) {
    const start = dayjs(w.date).startOf("day");
    const end = w.endDate ? dayjs(w.endDate).startOf("day") : start;
    for (let d = start; !d.isAfter(end, "day"); d = d.add(1, "day")) {
      const dateKey = d.format("YYYY-MM-DD");
      const e = (out[empId][dateKey] ||= {});
      if (!e["Time In"] && w.timeIn) e["Time In"] = w.timeIn;
      if (!e["Break Out"] && w.breakOut) e["Break Out"] = w.breakOut;
      if (!e["Break In"] && w.breakIn) e["Break In"] = w.breakIn;
      if (!e["Time Out"] && w.timeOut) e["Time Out"] = w.timeOut;
    }
  }
  return out;
}

const blobToDataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });

/**
 * @param {object} args
 * @param {object} args.employee      Employee document (needs _id, empId, name …)
 * @param {Date|string} args.startDate request start
 * @param {Date|string} args.endDate   request end
 * @param {Array} args.records        DTR cut-off records (GET /dtrdatas)
 * @returns {Promise<{ blob: Blob, dataUrl: string, filename: string, label: string, recordCount: number }>}
 */
export async function buildRequestDtrPdf({ employee, startDate, endDate, records = [] }) {
  const start = dayjs(startDate).tz(TZ).format("YYYY-MM-DD");
  const end = dayjs(endDate).tz(TZ).format("YYYY-MM-DD");

  // Every uploaded cut-off this period touches (usually the 1–15 and 16–31 halves).
  const overlapping = records
    .filter((r) => r?.DTR_Cut_Off?.start && r?.DTR_Cut_Off?.end)
    .filter((r) => {
      const rs = dayjs(r.DTR_Cut_Off.start).tz(TZ).format("YYYY-MM-DD");
      const re = dayjs(r.DTR_Cut_Off.end).tz(TZ).format("YYYY-MM-DD");
      return rs <= end && re >= start;
    })
    .sort((a, b) => new Date(a.DTR_Cut_Off.start) - new Date(b.DTR_Cut_Off.start));

  const [logsRes, wfhRes] = await Promise.all([
    axiosInstance.get("/dtrlogs/work-calendar", {
      params: { employeeId: employee._id, startDate: start, endDate: end },
    }),
    axiosInstance
      .get("/work-from-home/public", { params: { empId: employee.empId, start, end } })
      .catch(() => ({ data: { data: [] } })),
  ]);

  const dtrLogs = transformLogsForDTR(logsRes.data?.data || [], employee, wfhRes.data?.data || []);
  const label = dayjs.tz(start, TZ).isSame(dayjs.tz(end, TZ), "month")
    ? dayjs.tz(start, TZ).format("MMMM YYYY")
    : `${dayjs.tz(start, TZ).format("MMM D, YYYY")} – ${dayjs.tz(end, TZ).format("MMM D, YYYY")}`;

  const selectedRecord = {
    _id: overlapping[0]?._id,
    resolutionRecordIds: overlapping.map((r) => r._id),
    DTR_Record_Name: overlapping.map((r) => r.DTR_Record_Name).filter(Boolean).join(" + ") || label,
    DTR_Cut_Off: { start, end },
  };

  const blob = await generateDTRPdf({ employee, dtrLogs, selectedRecord, download: true });
  const safe = String(employee.name || employee.empId || "employee").replace(/[^\w.-]+/g, "_");
  return {
    blob,
    dataUrl: await blobToDataUrl(blob),
    filename: `DTR_${safe}_${dayjs.tz(start, TZ).format("YYYY-MM")}.pdf`,
    label,
    recordCount: overlapping.length,
  };
}
