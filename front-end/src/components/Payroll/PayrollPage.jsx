import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Card,
  Row,
  Col,
  Select,
  DatePicker,
  Button,
  Table,
  Tag,
  Space,
  Typography,
  Empty,
  Alert,
  Popconfirm,
  Tooltip,
  Segmented,
  Modal,
  Input,
  Divider,
  Dropdown,
  Collapse,
  Grid,
} from "antd";
import {
  CalculatorOutlined,
  FileExcelOutlined,
  SaveOutlined,
  EyeOutlined,
  ReloadOutlined,
  WarningOutlined,
  DatabaseOutlined,
  ApartmentOutlined,
  TeamOutlined,
  IdcardOutlined,
  EditOutlined,
  LockOutlined,
  UnlockOutlined,
  CheckCircleOutlined,
  FileTextOutlined,
  FilePdfOutlined,
  FileWordOutlined,
  DownOutlined,
  AuditOutlined,
  ExclamationCircleOutlined,
  CalendarOutlined,
  StopOutlined,
  SearchOutlined,
  CloseCircleOutlined,
  ThunderboltOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";

import useNotify from "../../hooks/useNotify";
import useAuth from "../../hooks/useAuth";
import {
  previewPayroll,
  savePayroll,
  getCutoffs,
  getNationalHolidaysForRange,
  reviewPayrollRecords,
  approvePayrollRecords,
  lockPayrollRecords,
  reopenPayrollRecords,
  getPayrollOverrideReport,
  setPayrollOverride,
  clearPayrollOverride,
  setPayrollRemarks,
  setEmployeeDeductionFromPayroll,
} from "../../api/payrollAPI";
import axiosInstance from "../../api/axiosInstance";
import { getEmployees } from "../../api/employeeAPI";
import { peso, exportPayrollToExcel } from "../../../utils/exportPayroll";
import {
  divisionAcronym,
  sectionAcronym,
  positionAcronym,
} from "../../utils/orgAcronyms";
import {
  payrollSlipPdf,
  payrollSlipDocx,
  payrollRegisterPdf,
  payrollRegisterDocx,
  payrollSummaryPdf,
  payrollSummaryDocx,
  payrollOverrideReportPdf,
  payrollOverrideReportDocx,
  payrollSlipsBatch,
  statusLabel,
} from "../../../utils/payrollReports";
import PayrollDetailModal from "./PayrollDetailModal";
import PayrollOverrideModal from "./PayrollOverrideModal";
import "./payroll.css";

const { Title, Text } = Typography;
const { RangePicker } = DatePicker;
const { useBreakpoint } = Grid;

const asArray = (data) => (Array.isArray(data) ? data : data?.data || []);

/**
 * Compact labels for long office names come from the OFFICIAL acronym maps in
 * the front-end environment (see src/utils/orgAcronyms.js). This page used to
 * derive initials mechanically, which produced labels the office does not use —
 * "Provincial Environmental Management Unit - Bataan" became "PEMUB" instead of
 * "PEMU - Bataan". The full name is always kept in the tooltip.
 */

/**
 * Office-wide day types that come from the holiday / suspension calendars, with
 * how each is labelled in the "Holidays & Suspensions" panel.
 */
const SPECIAL_DAY_META = {
  nationalHoliday: { label: "National Holiday", color: "gold", icon: <CalendarOutlined /> },
  localHoliday: { label: "Local Holiday", color: "orange", icon: <CalendarOutlined /> },
  suspension: { label: "Suspension of Work", color: "volcano", icon: <StopOutlined /> },
};

/**
 * Where a day's time records came from. Flash Fill / Fill Time Records
 * completes days whose biometric scan is missing or partial, and payroll now
 * consumes those the same way the printed DTR form does — so HR needs to see
 * which days rest on a fill rather than a raw scan.
 */
const RECORD_SOURCE_META = {
  biometric: { label: "Biometric scan", color: "green", short: "scan" },
  flashFill: { label: "Filled from biometrics", color: "blue", short: "filled" },
  manual: { label: "Manual HR correction", color: "orange", short: "manual" },
  blank: { label: "Left blank for hand-writing", color: "red", short: "blank" },
};

/** Per-employee paid non-working day counters, for the breakdown tooltip. */
const PAID_NONWORK_PARTS = [
  ["holidayDays", "Holiday"],
  ["suspensionDays", "Suspension"],
  ["trainingDays", "Training"],
  ["ctoDays", "CTO / Offset"],
  ["rsoDays", "RSO"],
  ["leaveDays", "Leave"],
];

const STATUS_COLORS = {
  draft: "default",
  calculated: "blue",
  under_review: "gold",
  adjusted: "orange",
  approved: "green",
  locked: "red",
  finalized: "green",
};

/** The furthest-along lifecycle state present in a set of rows. */
const periodStatus = (rows) => {
  const saved = rows.filter((r) => r.payrollStatus);
  if (!saved.length) return { key: "unsaved", label: "Not saved", color: "default" };
  const order = ["draft", "calculated", "under_review", "adjusted", "approved", "locked", "finalized"];
  const counts = new Map();
  for (const r of saved) counts.set(r.payrollStatus, (counts.get(r.payrollStatus) || 0) + 1);
  if (counts.size === 1) {
    const k = [...counts.keys()][0];
    return { key: k, label: statusLabel(k), color: STATUS_COLORS[k] || "default" };
  }
  const lowest = order.find((k) => counts.has(k));
  return { key: lowest, label: `Mixed — earliest: ${statusLabel(lowest)}`, color: "gold" };
};

export default function PayrollPage({ embedded = false }) {
  const { message } = useNotify();
  const { hasPermission, user } = useAuth();
  // The server independently enforces this on every write; the UI only hides
  // controls the operator cannot use.
  const canProcess = hasPermission
    ? hasPermission(["canProcessPayroll"]) || hasPermission(["canProcessDTR"])
    : false;
  // Editing a deduction in the Payroll Summary writes the employee's standing
  // deduction record, so it needs the Deductions page permission too.
  const canChangeDeductions = hasPermission ? hasPermission(["canChangeDeductions"]) : false;
  const screens = useBreakpoint();
  const isCompact = !screens.lg;

  const [cutoffs, setCutoffs] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [initLoading, setInitLoading] = useState(true);

  const [mode, setMode] = useState("record"); // record | manual
  const [selectedCutoffId, setSelectedCutoffId] = useState(null);
  const [manualRange, setManualRange] = useState(null);
  const [empFilter, setEmpFilter] = useState([]);
  const [divisionFilter, setDivisionFilter] = useState(null);
  const [sectionFilter, setSectionFilter] = useState(null);
  const [empTypeFilter, setEmpTypeFilter] = useState(null); // null | "Regular" | "COS"

  const [rows, setRows] = useState([]);
  const [meta, setMeta] = useState(null);
  const [computed, setComputed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState(null);
  const [selectedKeys, setSelectedKeys] = useState([]);

  const [detailRow, setDetailRow] = useState(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [overrideRow, setOverrideRow] = useState(null);
  const [overrideOpen, setOverrideOpen] = useState(false);

  const rules = meta?.payrollRules || null;

  useEffect(() => {
    (async () => {
      setInitLoading(true);
      try {
        const [cRes, eRes] = await Promise.all([getCutoffs(), getEmployees()]);
        const list = asArray(cRes)
          .filter((r) => !r.hiddenFromDropdown)
          .sort(
            (a, b) =>
              new Date(b?.DTR_Cut_Off?.start || 0) - new Date(a?.DTR_Cut_Off?.start || 0)
          );
        setCutoffs(list);
        setEmployees(asArray(eRes.data ?? eRes));
      } catch {
        message.error("Failed to load cut-offs / employees");
      } finally {
        setInitLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const divisions = useMemo(
    () => [...new Set(employees.map((e) => e.division).filter(Boolean))].sort(),
    [employees]
  );
  const sections = useMemo(
    () =>
      [
        ...new Set(
          employees
            .filter((e) => !divisionFilter || e.division === divisionFilter)
            .map((e) => e.sectionOrUnit)
            .filter(Boolean)
        ),
      ].sort(),
    [employees, divisionFilter]
  );

  // COS employees are stored under a handful of non-"Regular" labels; treat
  // anything not exactly "Regular" as COS, matching the isCOS convention used
  // elsewhere (e.g. GeneratePayslipModal).
  const matchesEmpType = useCallback(
    (e) => {
      if (!empTypeFilter) return true;
      const isRegular = e.empType === "Regular";
      return empTypeFilter === "Regular" ? isRegular : !isRegular;
    },
    [empTypeFilter]
  );

  const employeeOptions = useMemo(
    () =>
      employees
        .filter((e) => !divisionFilter || e.division === divisionFilter)
        .filter((e) => !sectionFilter || e.sectionOrUnit === sectionFilter)
        .filter(matchesEmpType)
        .map((e) => ({ label: `${e.name}${e.empNo ? ` (${e.empNo})` : ""}`, value: e._id })),
    [employees, divisionFilter, sectionFilter, matchesEmpType]
  );

  const buildCutoffPayload = () => {
    if (mode === "record") {
      if (!selectedCutoffId) return null;
      return { dtrDataId: selectedCutoffId };
    }
    if (!manualRange || !manualRange[0] || !manualRange[1]) return null;
    return {
      cutoffStart: manualRange[0].startOf("day").toISOString(),
      cutoffEnd: manualRange[1].endOf("day").toISOString(),
    };
  };

  const getCutoffRange = () => {
    if (mode === "record") {
      const rec = cutoffs.find((c) => c._id === selectedCutoffId);
      if (!rec?.DTR_Cut_Off) return null;
      return [rec.DTR_Cut_Off.start, rec.DTR_Cut_Off.end];
    }
    if (manualRange?.[0] && manualRange?.[1]) return [manualRange[0], manualRange[1]];
    return null;
  };

  const withNationalHolidays = async (payload) => {
    const range = getCutoffRange();
    if (!range) return payload;
    const nationalHolidays = await getNationalHolidaysForRange(range[0], range[1]);
    return { ...payload, nationalHolidays };
  };

  const requestPayload = async () => {
    const cutoffPayload = buildCutoffPayload();
    if (!cutoffPayload) return null;
    return withNationalHolidays({
      ...cutoffPayload,
      employeeIds: empFilter,
      division: divisionFilter || undefined,
      sectionOrUnit: sectionFilter || undefined,
      empType:
        empTypeFilter === "Regular"
          ? "Regular"
          : empTypeFilter === "COS"
          ? "Contract of Service"
          : undefined,
    });
  };

  const handleCompute = async () => {
    const payload = await requestPayload();
    if (!payload) {
      message.warning("Select a payroll period first.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await previewPayroll(payload);
      setRows(res.rows || []);
      setMeta(res.meta || null);
      setComputed(true);
      setSelectedKeys([]);
      if (!res.rows?.length) message.info("No employees matched the selected filters.");
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to compute payroll.");
      setRows([]);
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    const payload = await requestPayload();
    if (!payload) return;
    setSaving(true);
    try {
      const res = await savePayroll(payload);
      const skipped = res.skipped?.length || 0;
      const held = res.protected?.length || 0;
      message.success(
        `Saved ${res.savedCount} computation(s)` +
          (skipped ? `, skipped ${skipped} without a salary rate` : "") +
          (held ? `, left ${held} approved/locked record(s) untouched` : "") +
          "."
      );
      if (held) {
        Modal.info({
          title: "Some records were preserved",
          content: (
            <div style={{ fontSize: 13 }}>
              {res.protected.map((p) => (
                <div key={p.empId}>
                  <strong>{p.name}</strong> — {p.reason}
                </div>
              ))}
            </div>
          ),
        });
      }
      await handleCompute(); // refresh so payroll ids / statuses appear
    } catch (err) {
      message.error(err?.response?.data?.message || "Failed to save computations.");
    } finally {
      setSaving(false);
    }
  };

  /** Run a lifecycle transition against the selected (or all saved) records. */
  const runLifecycle = async (action, fn, { needsReason = false } = {}) => {
    const targets = (selectedKeys.length
      ? rows.filter((r) => selectedKeys.includes(r.employeeId))
      : rows
    ).filter((r) => r.payrollId);

    if (!targets.length) {
      message.warning("Save the payroll period first — there is nothing to " + action + ".");
      return;
    }

    const submit = async (reason) => {
      setWorking(true);
      try {
        const res = await fn(targets.map((r) => r.payrollId), reason);
        const ok = res.updated?.length || 0;
        const no = res.rejected?.length || 0;
        if (ok) message.success(`${ok} record(s) ${action}d.`);
        if (no) {
          Modal.warning({
            title: `${no} record(s) could not be ${action}d`,
            content: (
              <div style={{ fontSize: 13 }}>
                {res.rejected.map((r, i) => (
                  <div key={i}>
                    <strong>{r.name || r.id}</strong> — {r.reason}
                  </div>
                ))}
              </div>
            ),
          });
        }
        await handleCompute();
      } catch (err) {
        message.error(err?.response?.data?.message || `Failed to ${action} payroll.`);
      } finally {
        setWorking(false);
      }
    };

    if (!needsReason) return submit("");

    let reason = "";
    Modal.confirm({
      title: `${action[0].toUpperCase()}${action.slice(1)} ${targets.length} payroll record(s)`,
      content: (
        <Input.TextArea
          rows={3}
          placeholder="Reason (recorded in the audit trail)"
          onChange={(e) => {
            reason = e.target.value;
          }}
        />
      ),
      okText: action[0].toUpperCase() + action.slice(1),
      onOk: () => submit(reason),
    });
  };

  const handleExportExcel = () => {
    if (!rows.length) return;
    exportPayrollToExcel(rows, meta, {
      generatedBy: user?.name || user?.username,
      office: divisionFilter || undefined,
    });
    message.success("Payroll worksheet exported.");
  };

  /** Report generation. Reports consume the payroll result — never recompute. */
  const generateReport = async (kind, format) => {
    if (!rows.length) {
      message.warning("Compute the payroll period first.");
      return;
    }
    try {
      if (kind === "register") {
        (format === "pdf" ? payrollRegisterPdf : payrollRegisterDocx)(rows, meta);
      } else if (kind === "summary") {
        (format === "pdf" ? payrollSummaryPdf : payrollSummaryDocx)(rows, meta);
      } else if (kind === "slips") {
        payrollSlipsBatch(rows, meta, format);
      } else if (kind === "overrides") {
        // The override report is authoritative from the server so it also covers
        // records saved outside this preview.
        const range = getCutoffRange();
        let data = [];
        try {
          const res = await getPayrollOverrideReport(
            range
              ? {
                  cutoffStart: dayjs(range[0]).startOf("day").toISOString(),
                  cutoffEnd: dayjs(range[1]).endOf("day").toISOString(),
                }
              : {}
          );
          data = res.data || [];
        } catch {
          // Fall back to the overrides already present on the computed rows.
          data = rows.flatMap((r) =>
            (r.overrides || []).map((o) => ({ ...o, name: r.name, empId: r.empId, empNo: r.empNo, position: r.position }))
          );
        }
        (format === "pdf" ? payrollOverrideReportPdf : payrollOverrideReportDocx)(data, meta);
      }
      message.success(`${format.toUpperCase()} generated.`);
    } catch (err) {
      message.error(err?.message || "Failed to generate the report.");
    }
  };

  const reportMenu = {
    items: [
      { key: "register-pdf", icon: <FilePdfOutlined />, label: "Payroll Register (PDF)" },
      { key: "register-docx", icon: <FileWordOutlined />, label: "Payroll Register (DOCX)" },
      { type: "divider" },
      { key: "summary-pdf", icon: <FilePdfOutlined />, label: "Payroll Summary (PDF)" },
      { key: "summary-docx", icon: <FileWordOutlined />, label: "Payroll Summary (DOCX)" },
      { type: "divider" },
      { key: "slips-pdf", icon: <FilePdfOutlined />, label: "All Payroll Slips (PDF)" },
      { key: "slips-docx", icon: <FileWordOutlined />, label: "All Payroll Slips (DOCX)" },
      { type: "divider" },
      { key: "overrides-pdf", icon: <FilePdfOutlined />, label: "Override Report (PDF)" },
      { key: "overrides-docx", icon: <FileWordOutlined />, label: "Override Report (DOCX)" },
    ],
    onClick: ({ key }) => {
      const [kind, format] = key.split("-");
      generateReport(kind, format);
    },
  };

  const rowReportMenu = (row) => ({
    items: [
      { key: "pdf", icon: <FilePdfOutlined />, label: "Payroll slip (PDF)" },
      { key: "docx", icon: <FileWordOutlined />, label: "Payroll slip (DOCX)" },
    ],
    onClick: ({ key }) => {
      (key === "pdf" ? payrollSlipPdf : payrollSlipDocx)(row, meta);
      message.success(`Payroll slip generated for ${row.name}.`);
    },
  });

  const openDetail = (row) => {
    setDetailRow(row);
    setDetailOpen(true);
  };
  const openOverride = (row) => {
    setOverrideRow(row);
    setOverrideOpen(true);
  };

  /** Refresh the affected row in place after an override is applied/removed. */
  const handleOverrideSaved = (doc) => {
    if (!doc) return;
    setRows((prev) =>
      prev.map((r) =>
        String(r.employeeId) === String(doc.employeeId)
          ? {
              ...r,
              ...pickPayrollFields(doc),
              payrollStatus: doc.status,
              payrollId: String(doc._id),
              hasOverrides: (doc.overrides || []).length > 0,
              overrides: doc.overrides || [],
              systemComputed: doc.systemComputed || r.systemComputed,
            }
          : r
      )
    );
    setOverrideRow((prev) =>
      prev && String(prev.employeeId) === String(doc.employeeId)
        ? {
            ...prev,
            ...pickPayrollFields(doc),
            payrollStatus: doc.status,
            hasOverrides: (doc.overrides || []).length > 0,
            overrides: doc.overrides || [],
            systemComputed: doc.systemComputed || prev.systemComputed,
          }
        : prev
    );
  };

  // ── Payroll Summary edits ──────────────────────────────────────────────────
  // Every edit made in the modal writes to the employee's SOURCE record (the
  // DTR correction, the employee's deduction, the saved computation's
  // overrides / remarks) and then re-runs the payroll engine for that one
  // employee. A saved computation is re-saved so the stored figures follow,
  // and the row on this page and in the modal are replaced with the result —
  // the register, the DTR and the payslip can never disagree.

  /** The exact period these rows were computed for (not the current dropdown). */
  const computedCutoffPayload = () => {
    const c = meta?.cutoff;
    if (!c?.start || !c?.end) return buildCutoffPayload();
    return c.dtrDataId
      ? { dtrDataId: c.dtrDataId }
      : { cutoffStart: dayjs(c.start).toISOString(), cutoffEnd: dayjs(c.end).toISOString() };
  };

  const nationalHolidaysForComputed = async () => {
    const c = meta?.cutoff;
    return c?.start && c?.end ? getNationalHolidaysForRange(c.start, c.end) : [];
  };

  /** Re-save (when saved) and re-preview one employee; swap the row in place. */
  const refreshEmployee = async (employeeId, { save = true } = {}) => {
    const cutoffPayload = computedCutoffPayload();
    if (!cutoffPayload) return null;
    const nationalHolidays = await nationalHolidaysForComputed();
    const current = rows.find((r) => String(r.employeeId) === String(employeeId));
    if (save && current?.payrollId) {
      await savePayroll({ ...cutoffPayload, employeeIds: [employeeId], includeResigned: true, nationalHolidays });
    }
    const res = await previewPayroll({ ...cutoffPayload, employeeIds: [employeeId], nationalHolidays });
    const next = (res.rows || []).find((r) => String(r.employeeId) === String(employeeId));
    if (!next) return null;
    const merged = { ...next, hasOverrides: (next.overrides || []).length > 0 };
    setRows((prev) => prev.map((r) => (String(r.employeeId) === String(employeeId) ? merged : r)));
    setDetailRow((prev) => (prev && String(prev.employeeId) === String(employeeId) ? merged : prev));
    return merged;
  };

  /** Overrides and remarks live on the saved computation — save it first if needed. */
  const ensureSaved = async (row) => {
    if (row.payrollId) return row.payrollId;
    const cutoffPayload = computedCutoffPayload();
    const nationalHolidays = await nationalHolidaysForComputed();
    const res = await savePayroll({
      ...cutoffPayload,
      employeeIds: [row.employeeId],
      includeResigned: true,
      nationalHolidays,
    });
    if (res.skipped?.length) throw new Error("Not saved: this employee has no salary rate encoded.");
    const fresh = await refreshEmployee(row.employeeId, { save: false });
    if (!fresh?.payrollId) throw new Error("Could not save this payroll record.");
    return fresh.payrollId;
  };

  const editErr = (err, fallback) =>
    message.error(err?.response?.data?.message || err?.message || fallback);

  /** DTR record a correction belongs to: the computed record, else one covering the day. */
  const recordIdForDate = (dateKey) => {
    if (meta?.cutoff?.dtrDataId) return meta.cutoff.dtrDataId;
    const hit = cutoffs.find(
      (c) =>
        c?.DTR_Cut_Off?.start &&
        !dayjs(dateKey).isBefore(dayjs(c.DTR_Cut_Off.start), "day") &&
        !dayjs(dateKey).isAfter(dayjs(c.DTR_Cut_Off.end), "day")
    );
    return hit?._id || null;
  };

  /** Daily Breakdown / Special Days: write a DTR correction, then recompute. */
  const handleEditDay = async (row, dateKey, entry) => {
    const recordId = recordIdForDate(dateKey);
    if (!recordId) {
      message.error("No uploaded DTR record covers this date, so the correction has nowhere to be saved.");
      return;
    }
    try {
      await axiosInstance.post("/dtr-resolutions", {
        empId: row.empId,
        recordId,
        dateKey,
        timeIn: entry.timeIn || "",
        breakOut: entry.breakOut || "",
        breakIn: entry.breakIn || "",
        timeOut: entry.timeOut || "",
        // Sent only when the editor changed it, so a times-only edit keeps the
        // day's existing marker.
        ...(entry.workStatus !== undefined ? { workStatus: entry.workStatus } : {}),
        source: "manual",
      });
      await refreshEmployee(row.employeeId);
      message.success(`${dayjs(dateKey).format("MMM D")} updated — payroll recomputed.`);
    } catch (err) {
      editErr(err, "Could not save that time record.");
      throw err;
    }
  };

  /** Deductions tab: set the amount on the employee's own deduction record. */
  const handleEditDeduction = async (row, deduction, values) => {
    try {
      await setEmployeeDeductionFromPayroll(row.employeeId, {
        name: deduction.name,
        category: deduction.category,
        ...values,
      });
      await refreshEmployee(row.employeeId);
      message.success(`${deduction.name} updated on ${row.name}'s record — payroll recomputed.`);
    } catch (err) {
      editErr(err, "Could not update the deduction.");
      throw err;
    }
  };

  /** Overrides tab: change or add one override. */
  const handleSaveOverride = async (row, override) => {
    try {
      const id = await ensureSaved(row);
      await setPayrollOverride(id, override);
      await refreshEmployee(row.employeeId, { save: false });
      message.success("Override saved — payroll recomputed.");
    } catch (err) {
      editErr(err, "Could not save the override.");
      throw err;
    }
  };

  const handleClearOverride = async (row, field) => {
    try {
      await clearPayrollOverride(row.payrollId, field);
      await refreshEmployee(row.employeeId, { save: false });
      message.success("Override removed — payroll recomputed.");
    } catch (err) {
      editErr(err, "Could not remove the override.");
      throw err;
    }
  };

  /** Remarks tab: HR's note on the saved computation. */
  const handleSaveRemarks = async (row, text) => {
    try {
      const id = await ensureSaved(row);
      await setPayrollRemarks(id, text);
      await refreshEmployee(row.employeeId, { save: false });
      message.success("Remarks saved.");
    } catch (err) {
      editErr(err, "Could not save the remarks.");
      throw err;
    }
  };

  /** How many filters are narrowing the view (drives the Clear control). */
  const activeFilterCount = [
    divisionFilter,
    sectionFilter,
    empTypeFilter,
    empFilter.length ? empFilter : null,
  ].filter(Boolean).length;

  const clearFilters = () => {
    setDivisionFilter(null);
    setSectionFilter(null);
    setEmpTypeFilter(null);
    setEmpFilter([]);
  };

  // ── Filtered view ──────────────────────────────────────────────────────────
  // The division / section / type / employee filters are applied when the run
  // is BUILT (they choose who is computed), so every row that comes back is
  // already in scope. The status filter that used to narrow the table further
  // has been removed — the Status column and the period banner report standing
  // without hiding rows.
  const visibleRows = rows;

  const totals = useMemo(() => {
    const active = visibleRows.filter((r) => !r.disabled);
    const sum = (fn) => active.reduce((s, r) => s + (Number(fn(r)) || 0), 0);
    return {
      employees: visibleRows.length,
      disabled: visibleRows.length - active.length,
      overridden: visibleRows.filter((r) => r.hasOverrides).length,
      exceptions: (meta?.exceptions || []).length,
      // Time-record provenance across the period, so a payroll resting on
      // Flash Fill or on blanked days is visible before it is approved.
      flashFilledDays: sum((r) => r.flashFilledDays),
      manualDays: sum((r) => r.manualDays),
      blankDays: sum((r) => r.blankDays),
      grossPay: sum((r) => r.grossPay),
      premium: sum((r) => r.premium),
      totalDeductions: sum((r) => r.totalDeductions),
      taxAmount: sum((r) => r.taxAmount),
      netPay: sum((r) => r.netPay),
    };
  }, [visibleRows, meta]);

  const status = useMemo(() => periodStatus(rows), [rows]);

  /**
   * The office-wide holidays and suspensions this run applied, annotated with
   * their actual payroll effect. HR needs to confirm the calendar is right
   * *before* approving, so the panel states plainly whether each day was paid,
   * required attendance, or fell on a rest day and changed nothing.
   */
  const specialDays = useMemo(() => {
    const list = meta?.specialDays || [];
    if (!list.length) return [];
    const tkSettings = meta?.settings || {};
    const workingDays = Array.isArray(tkSettings.workingDays)
      ? tkSettings.workingDays
      : [1, 2, 3, 4, 5];

    return list
      .map((d) => {
        const day = dayjs(d.date);
        const isWorkingDay = workingDays.includes(day.day());
        const handling =
          d.type === "suspension"
            ? tkSettings.suspensionHandling
            : tkSettings.holidayHandling;
        const paid = handling !== "deducted";
        return {
          ...d,
          weekday: day.format("dddd"),
          isWorkingDay,
          effect: !isWorkingDay
            ? "restDay"
            : paid
            ? "paid"
            : "deducted",
        };
      })
      .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  }, [meta]);

  const appliedSpecialDays = specialDays.filter((d) => d.isWorkingDay);

  const cutoffRange = getCutoffRange();
  const periodText = cutoffRange
    ? `${dayjs(cutoffRange[0]).format("MMM D")} – ${dayjs(cutoffRange[1]).format("MMM D, YYYY")}`
    : "No period selected";

  const anyLocked = rows.some((r) => r.locked);
  const savedCount = rows.filter((r) => r.payrollId).length;

  // ── Table ──────────────────────────────────────────────────────────────────
  // A payroll worksheet is unavoidably wide, so the columns are GROUPED under
  // three headers — Attendance, Deductions, Pay — which is what makes 15
  // numeric columns readable instead of a wall of figures. Money is right
  // aligned with tabular figures so columns line up digit-for-digit, and the
  // numeric columns are sortable because "who was deducted the most?" is the
  // first question HR asks of this screen.
  //
  // No column is hidden by viewport breakpoint. The table scrolls sideways
  // inside its own card, and the alternative — antd's `responsive` — silently
  // dropped "Other" and "Total" deductions below 1200px (a 1366px laptop at
  // 125% scaling is 1093px), so HR saw Late + Absence + Tax not add up to the
  // net pay and reported the payroll as "missing" the 20–50 pesos of SSS /
  // Pag-IBIG that were simply off-screen.
  const money = (v, { strong = false, danger = false } = {}) => (
    <span
      className="payroll-num"
      style={{
        fontWeight: strong ? 600 : 400,
        color: danger ? "#cf1322" : strong ? "#3f8600" : undefined,
      }}
    >
      {peso(v)}
    </span>
  );

  const numSorter = (key) => (a, b) => (Number(a[key]) || 0) - (Number(b[key]) || 0);

  const columns = [
    {
      title: "Employee",
      key: "employee",
      fixed: isCompact ? undefined : "left",
      width: 210,
      sorter: (a, b) => String(a.name || "").localeCompare(String(b.name || "")),
      defaultSortOrder: "ascend",
      render: (_, r) => (
        <div className="payroll-emp-cell">
          <div className="payroll-emp-cell__name">{r.name}</div>
          <div className="payroll-emp-cell__meta">
            <Text type="secondary" style={{ fontSize: 10 }}>
              {r.empNo || r.empId}
            </Text>
            {r.position || r.designation ? (
              <Tooltip title={r.position || r.designation}>
                <Text type="secondary" style={{ fontSize: 10 }} ellipsis>
                  · {positionAcronym(r.position || r.designation)}
                </Text>
              </Tooltip>
            ) : null}
          </div>
          <Space size={3} wrap style={{ marginTop: 2 }}>
            {r.hasOverrides ? (
              <Tag color="orange" className="payroll-minitag">adjusted</Tag>
            ) : null}
            {r.locked ? <Tag color="red" className="payroll-minitag">locked</Tag> : null}
            {r.fund ? <Tag className="payroll-minitag">{r.fund}</Tag> : null}
          </Space>
        </div>
      ),
    },

    // ── Attendance ─────────────────────────────────────────────────────────
    {
      title: "Attendance",
      key: "grp-attendance",
      children: [
        {
          title: "Present",
          key: "days",
          width: 78,
          align: "right",
          sorter: numSorter("daysPresent"),
          render: (_, r) => (
            <Tooltip
              title={`${r.daysPresent || 0} present of ${r.numWorkingDays || 0} attendance-required working day(s)`}
            >
              <span className="payroll-num">
                {r.daysPresent || 0}
                <Text type="secondary" style={{ fontSize: 10 }}>
                  /{r.numWorkingDays || 0}
                </Text>
              </span>
            </Tooltip>
          ),
        },
        {
          // Provenance of the time records this row was computed from. Flash
          // Fill completions and manual corrections are now applied by payroll,
          // so which days rest on a fill must be visible before approval.
          title: "Records",
          key: "records",
          width: 104,
          render: (_, r) => {
            const parts = [
              ["biometric", r.biometricDays || 0],
              ["flashFill", r.flashFilledDays || 0],
              ["manual", r.manualDays || 0],
              ["blank", r.blankDays || 0],
            ].filter(([, n]) => n > 0);
            if (!parts.length) {
              return <Text type="secondary" style={{ fontSize: 10 }}>no records</Text>;
            }
            return (
              <Tooltip
                title={
                  <div style={{ fontSize: 12 }}>
                    {parts.map(([k, n]) => (
                      <div key={k}>
                        {RECORD_SOURCE_META[k].label}: {n} day{n === 1 ? "" : "s"}
                      </div>
                    ))}
                  </div>
                }
              >
                <Space size={2} wrap>
                  {parts.map(([k, n]) => (
                    <Tag key={k} color={RECORD_SOURCE_META[k].color} className="payroll-minitag">
                      {k === "flashFill" ? <ThunderboltOutlined /> : null}
                      {n} {RECORD_SOURCE_META[k].short}
                    </Tag>
                  ))}
                </Space>
              </Tooltip>
            );
          },
        },
        {
          title: "Paid Non-Work",
          key: "paidNonWork",
          width: 104,
          align: "right",
          sorter: numSorter("paidExcusedDays"),
          render: (_, r) => {
            const parts = PAID_NONWORK_PARTS.map(([key, label]) => [label, r[key] || 0]).filter(
              ([, n]) => n > 0
            );
            const total = r.paidExcusedDays || 0;
            if (!total && !parts.length) {
              return <Text type="secondary" style={{ fontSize: 11 }}>—</Text>;
            }
            return (
              <Tooltip
                title={
                  parts.length ? (
                    <div style={{ fontSize: 12 }}>
                      {parts.map(([label, n]) => (
                        <div key={label}>
                          {label}: {n} day{n === 1 ? "" : "s"}
                        </div>
                      ))}
                    </div>
                  ) : (
                    "Paid days with no attendance requirement"
                  )
                }
              >
                <span className="payroll-num">
                  {total}
                  <Text type="secondary" style={{ fontSize: 10 }}> day{total === 1 ? "" : "s"}</Text>
                </span>
              </Tooltip>
            );
          },
        },
        {
          title: "Late (min)",
          dataIndex: "lateMinutes",
          key: "lateMinutes",
          width: 82,
          align: "right",
          sorter: numSorter("lateMinutes"),
          render: (v, r) =>
            r.disabled ? (
              "—"
            ) : (
              <span className="payroll-num">{Math.round(v || 0)}</span>
            ),
        },
        {
          title: "Absent",
          dataIndex: "absentDays",
          key: "absentDays",
          width: 74,
          align: "right",
          sorter: numSorter("absentDays"),
          render: (v, r) =>
            r.disabled ? (
              "—"
            ) : (
              <span className="payroll-num">
                {v || 0}
                {r.incompleteDays ? (
                  <Tooltip title={`${r.incompleteDays} incomplete DTR day(s)`}>
                    <Text type="warning" style={{ fontSize: 10 }}> +{r.incompleteDays}</Text>
                  </Tooltip>
                ) : null}
              </span>
            ),
        },
      ],
    },

    // ── Deductions ─────────────────────────────────────────────────────────
    {
      title: "Deductions",
      key: "grp-deductions",
      children: [
        {
          title: "Late",
          dataIndex: "lateDeduction",
          key: "lateDeduction",
          width: 106,
          align: "right",
          sorter: numSorter("lateDeduction"),
          render: (v, r) => (r.disabled ? "—" : money(v || 0, { danger: !!v })),
        },
        {
          title: "Absence",
          dataIndex: "absenceDeduction",
          key: "absenceDeduction",
          width: 112,
          align: "right",
          sorter: numSorter("absenceDeduction"),
          render: (v, r) => (r.disabled ? "—" : money(v || 0, { danger: !!v })),
        },
        {
          title: "Other",
          dataIndex: "otherDeductions",
          key: "otherDeductions",
          width: 106,
          align: "right",
          sorter: numSorter("otherDeductions"),
          render: (v, r) => (r.disabled ? "—" : money(v || 0, { danger: !!v })),
        },
        {
          title: "Tax",
          dataIndex: "taxAmount",
          key: "taxAmount",
          width: 100,
          align: "right",
          sorter: numSorter("taxAmount"),
          render: (v, r) =>
            r.disabled ? (
              "—"
            ) : r.taxExempt ? (
              <Tooltip title={r.taxExemptReason}>
                <Tag className="payroll-minitag">exempt</Tag>
              </Tooltip>
            ) : (
              money(v || 0, { danger: !!v })
            ),
        },
        {
          title: "Total",
          dataIndex: "totalDeductions",
          key: "totalDeductions",
          width: 112,
          align: "right",
          sorter: numSorter("totalDeductions"),
          render: (v, r) => (r.disabled ? "—" : money(v || 0, { danger: !!v })),
        },
      ],
    },

    // ── Pay ────────────────────────────────────────────────────────────────
    {
      title: "Pay",
      key: "grp-pay",
      children: [
        {
          title: "Monthly",
          dataIndex: "monthlyRate",
          key: "monthlyRate",
          width: 110,
          align: "right",
          sorter: numSorter("monthlyRate"),
          render: (v, r) =>
            r.disabled ? (
              <Tag color="warning" className="payroll-minitag">Not set</Tag>
            ) : (
              money(v)
            ),
        },
        {
          title: "Cut-off",
          dataIndex: "baseSalary",
          key: "baseSalary",
          width: 112,
          align: "right",
          sorter: numSorter("baseSalary"),
          render: (v, r) => (r.disabled ? "—" : money(v)),
        },
        {
          title: "Premium",
          dataIndex: "premium",
          key: "premium",
          width: 100,
          align: "right",
          sorter: numSorter("premium"),
          render: (v, r) => (r.disabled ? "—" : money(v || 0)),
        },
        {
          title: "Gross",
          dataIndex: "grossPay",
          key: "grossPay",
          width: 112,
          align: "right",
          sorter: numSorter("grossPay"),
          render: (v, r) => (r.disabled ? "—" : money(v)),
        },
        {
          title: "Net Pay",
          dataIndex: "netPay",
          key: "netPay",
          width: 124,
          align: "right",
          fixed: isCompact ? undefined : "right",
          sorter: numSorter("netPay"),
          render: (v, r) =>
            r.disabled ? (
              <Tooltip title={r.reason}>
                <Tag icon={<WarningOutlined />} color="error" className="payroll-minitag">
                  No rate
                </Tag>
              </Tooltip>
            ) : (
              money(v, { strong: true })
            ),
        },
      ],
    },

    {
      title: "Status",
      key: "status",
      width: 104,
      render: (_, r) => (
        <Space direction="vertical" size={2}>
          <Tag color={STATUS_COLORS[r.payrollStatus] || "default"} className="payroll-minitag">
            {r.payrollStatus ? statusLabel(r.payrollStatus) : "Unsaved"}
          </Tag>
          {r.exceptions?.length ? (
            <Tooltip title={r.exceptions.map((e) => e.message).join("\n")}>
              <Tag color="volcano" icon={<ExclamationCircleOutlined />} className="payroll-minitag">
                {r.exceptions.length}
              </Tag>
            </Tooltip>
          ) : null}
          {/* The salary changed after this record was approved or locked. An
              unlocked record would have been recomputed automatically; this one
              is left alone on purpose, so the row says so. */}
          {r.salaryStale ? (
            <Tooltip
              title={
                <span>
                  The salary changed after this payroll was {statusLabel(r.payrollStatus)}.
                  <br />
                  Computed with {peso(r.salaryStale.computedWithRate)} · now{" "}
                  {peso(r.salaryStale.currentRate)}
                  <br />
                  {r.salaryStale.note}
                  {r.salaryStale.changedByName ? ` — ${r.salaryStale.changedByName}` : ""}
                  <br />
                  Approved and locked records are never rewritten automatically. Reopen
                  the period to apply the new rate.
                </span>
              }
            >
              <Tag color="gold" icon={<WarningOutlined />} className="payroll-minitag">
                Salary changed
              </Tag>
            </Tooltip>
          ) : null}
        </Space>
      ),
    },
    {
      title: "",
      key: "action",
      fixed: isCompact ? undefined : "right",
      width: 104,
      render: (_, r) => (
        <Space size={0}>
          <Tooltip title="View breakdown">
            <Button size="small" type="text" icon={<EyeOutlined />} onClick={() => openDetail(r)} />
          </Tooltip>
          {canProcess ? (
            <Tooltip title={r.payrollId ? "HR override" : "Save the period to enable overrides"}>
              <Button
                size="small"
                type="text"
                icon={r.locked ? <LockOutlined /> : <EditOutlined />}
                disabled={!r.payrollId || r.disabled}
                onClick={() => openOverride(r)}
              />
            </Tooltip>
          ) : null}
          <Dropdown menu={rowReportMenu(r)} trigger={["click"]} disabled={r.disabled}>
            <Tooltip title="Payroll slip">
              <Button size="small" type="text" icon={<FileTextOutlined />} />
            </Tooltip>
          </Dropdown>
        </Space>
      ),
    },
  ];

  // Grouped columns render one cell per LEAF, so the summary must span the leaf
  // count — plus the always-present expand column and the selection column when
  // it is shown — rather than the top-level column count.
  const leafColumnCount =
    columns.reduce((n, c) => n + (c.children ? c.children.length : 1), 0) +
    1 + // expand toggle
    (canProcess ? 1 : 0); // row selection

  const summary = () => {
    if (!visibleRows.length) return null;
    return (
      <Table.Summary fixed>
        <Table.Summary.Row className="payroll-summary-row">
          <Table.Summary.Cell index={0} colSpan={leafColumnCount}>
            <Space size={16} wrap style={{ fontSize: 12 }}>
              <span>
                <Text type="secondary">Employees</Text> <Text strong>{totals.employees}</Text>
              </span>
              <span>
                <Text type="secondary">Gross</Text> <Text strong>{peso(totals.grossPay)}</Text>
              </span>
              <span>
                <Text type="secondary">Deductions</Text>{" "}
                <Text strong type="danger">{peso(totals.totalDeductions)}</Text>
              </span>
              <span>
                <Text type="secondary">Tax</Text>{" "}
                <Text strong type="danger">{peso(totals.taxAmount)}</Text>
              </span>
              {/* Premium and Overrides were only on the removed summary tiles.
                  Shown only when non-zero, so the common case stays a short row
                  and a non-zero value is the thing that draws the eye. */}
              {totals.premium ? (
                <span>
                  <Text type="secondary">Premium</Text> <Text strong>{peso(totals.premium)}</Text>
                </span>
              ) : null}
              <span>
                <Text type="secondary">Net</Text>{" "}
                <Text strong style={{ color: "#3f8600" }}>{peso(totals.netPay)}</Text>
              </span>
              {totals.overridden ? (
                <span>
                  <Text type="secondary">Overrides</Text>{" "}
                  <Text strong style={{ color: "#d46b08" }}>{totals.overridden}</Text>
                </span>
              ) : null}
            </Space>
          </Table.Summary.Cell>
        </Table.Summary.Row>
      </Table.Summary>
    );
  };

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="payroll-page">
      {/* ── Header: period + status + workflow actions ── */}
      <Card size="small" className="payroll-header-card">
        <div className="payroll-header">
          <div className="payroll-header__title">
            {!embedded && (
              <Space align="center" size={8}>
                <CalculatorOutlined style={{ fontSize: 20 }} />
                <Title level={4} style={{ margin: 0 }}>
                  Payroll Management
                </Title>
              </Space>
            )}
            <Space size={6} wrap style={{ marginTop: embedded ? 0 : 4 }}>
              <Tag icon={<DatabaseOutlined />}>{periodText}</Tag>
              {cutoffRange ? (
                <Tag>
                  {dayjs(cutoffRange[0]).format("YYYY")} · {dayjs(cutoffRange[0]).format("MMMM")}
                </Tag>
              ) : null}
              <Tag color={status.color}>{status.label}</Tag>
              {savedCount ? <Tag>{savedCount} saved</Tag> : null}
              {computed && totals.flashFilledDays ? (
                <Tooltip title="Employee-days whose time records were completed by Flash Fill from the biometric logs. Payroll uses them exactly as the printed DTR form does.">
                  <Tag color="blue" icon={<ThunderboltOutlined />}>
                    {totals.flashFilledDays} filled
                  </Tag>
                </Tooltip>
              ) : null}
              {computed && totals.manualDays ? (
                <Tooltip title="Employee-days corrected by hand in View DTR.">
                  <Tag color="orange">{totals.manualDays} manual</Tag>
                </Tooltip>
              ) : null}
              {computed && totals.blankDays ? (
                <Tooltip title="Employee-days deliberately left blank on the DTR. They carry no times, so payroll deducts them as absences.">
                  <Tag color="red">{totals.blankDays} blank</Tag>
                </Tooltip>
              ) : null}
            </Space>
          </div>

          <Space size={6} wrap className="payroll-header__actions">
            <Button
              type="primary"
              size="small"
              icon={<CalculatorOutlined />}
              loading={loading}
              onClick={handleCompute}
            >
              {computed ? "Recalculate" : "Generate Payroll"}
            </Button>
            {canProcess && (
              <Popconfirm
                title="Save payroll computations?"
                description="Employees without a salary rate are skipped. Approved and locked records are preserved."
                okText="Save"
                disabled={!rows.length || saving}
                onConfirm={handleSave}
              >
                <Button size="small" icon={<SaveOutlined />} loading={saving} disabled={!rows.length}>
                  Save
                </Button>
              </Popconfirm>
            )}
            {canProcess && (
              <>
                <Button
                  size="small"
                  icon={<AuditOutlined />}
                  disabled={!savedCount || working}
                  onClick={() => runLifecycle("review", reviewPayrollRecords)}
                >
                  Review
                </Button>
                <Button
                  size="small"
                  icon={<CheckCircleOutlined />}
                  disabled={!savedCount || working}
                  onClick={() => runLifecycle("approve", approvePayrollRecords, { needsReason: true })}
                >
                  Approve
                </Button>
                <Popconfirm
                  title="Lock the payroll period?"
                  description="Locked records cannot be recalculated or adjusted. Unlocking needs an administrator."
                  okText="Lock"
                  disabled={!savedCount || working}
                  onConfirm={() => runLifecycle("lock", lockPayrollRecords)}
                >
                  <Button size="small" icon={<LockOutlined />} disabled={!savedCount || working}>
                    Lock
                  </Button>
                </Popconfirm>
                {anyLocked || rows.some((r) => r.payrollStatus === "approved") ? (
                  <Button
                    size="small"
                    icon={<UnlockOutlined />}
                    disabled={working}
                    onClick={() => runLifecycle("reopen", reopenPayrollRecords, { needsReason: true })}
                  >
                    Reopen
                  </Button>
                ) : null}
              </>
            )}
            <Button
              size="small"
              icon={<FileExcelOutlined />}
              disabled={!rows.length}
              onClick={handleExportExcel}
            >
              Export
            </Button>
            <Dropdown menu={reportMenu} trigger={["click"]} disabled={!rows.length}>
              <Button size="small" icon={<FileTextOutlined />}>
                Reports <DownOutlined style={{ fontSize: 9 }} />
              </Button>
            </Dropdown>
          </Space>
        </div>
        {selectedKeys.length ? (
          <Alert
            type="info"
            showIcon
            style={{ marginTop: 8 }}
            message={`${selectedKeys.length} employee(s) selected — Review / Approve / Lock will apply to the selection only.`}
            action={
              <Button size="small" type="link" onClick={() => setSelectedKeys([])}>
                Clear
              </Button>
            }
          />
        ) : null}
      </Card>

      {/* ── Filter toolbar ──────────────────────────────────────────────────
          One fluid row. Each control flexes to fill the available width and
          only wraps when the viewport genuinely cannot hold it, so the whole
          payroll period + filter set is reachable without opening a panel.
          Rarely-used filters live behind "More" so the row stays one line. */}
      <Card size="small" className="payroll-toolbar-card">
        <div className="payroll-toolbar">
          <Segmented
            className="payroll-toolbar__mode"
            size="small"
            value={mode}
            onChange={setMode}
            options={[
              { label: "DTR Record", value: "record" },
              { label: "Manual", value: "manual" },
            ]}
          />

          <div className="payroll-toolbar__period">
            {mode === "record" ? (
              <Select
                showSearch
                allowClear
                loading={initLoading}
                size="small"
                style={{ width: "100%" }}
                placeholder="Select a DTR cut-off period"
                value={selectedCutoffId}
                onChange={setSelectedCutoffId}
                optionFilterProp="label"
                options={cutoffs.map((c) => ({
                  value: c._id,
                  label: `${c.DTR_Record_Name} · ${dayjs(c.DTR_Cut_Off?.start).format(
                    "MMM D"
                  )}–${dayjs(c.DTR_Cut_Off?.end).format("MMM D, YYYY")}`,
                }))}
              />
            ) : (
              <RangePicker
                size="small"
                style={{ width: "100%" }}
                value={manualRange}
                onChange={setManualRange}
              />
            )}
          </div>

          <Select
            allowClear
            size="small"
            className="payroll-toolbar__filter"
            placeholder={<><ApartmentOutlined /> Division</>}
            value={divisionFilter}
            onChange={(v) => {
              setDivisionFilter(v);
              setSectionFilter(null);
            }}
            options={divisions.map((d) => ({
              value: d,
              label: <Tooltip title={d}><span>{divisionAcronym(d)}</span></Tooltip>,
            }))}
          />

          <Select
            allowClear
            size="small"
            className="payroll-toolbar__filter"
            placeholder="Section"
            value={sectionFilter}
            onChange={setSectionFilter}
            options={sections.map((s) => ({
              value: s,
              label: <Tooltip title={s}><span>{sectionAcronym(s)}</span></Tooltip>,
            }))}
          />

          <Select
            allowClear
            size="small"
            className="payroll-toolbar__filter payroll-toolbar__filter--narrow"
            placeholder={<><IdcardOutlined /> Type</>}
            value={empTypeFilter}
            onChange={setEmpTypeFilter}
            options={[
              { value: "Regular", label: "Regular" },
              { value: "COS", label: "COS" },
            ]}
          />

          {/* The employee picker used to sit behind a "More" button. It is the
              filter that actually narrows a payroll run, so it now shares the
              lane with the rest and takes the slack width — nothing about the
              filter set is hidden behind a click any more.

              The Status dropdown was removed: the Status column and the period
              banner already say where each row stands, and filtering a payroll
              run by its own saved status hid rows HR then wondered about. */}
          <Select
            mode="multiple"
            allowClear
            size="small"
            maxTagCount="responsive"
            className="payroll-toolbar__filter payroll-toolbar__filter--wide"
            placeholder={<><TeamOutlined /> All employees</>}
            value={empFilter}
            onChange={setEmpFilter}
            optionFilterProp="label"
            options={employeeOptions}
          />

          {activeFilterCount > 0 ? (
            <Tooltip title="Clear all filters">
              <Button size="small" type="text" icon={<CloseCircleOutlined />} onClick={clearFilters} />
            </Tooltip>
          ) : null}
        </div>
      </Card>

      {/* ── Alerts ── */}
      {error && (
        <Alert
          type="error"
          showIcon
          closable
          message={error}
          style={{ marginTop: 12 }}
          onClose={() => setError(null)}
        />
      )}
      {computed && totals.disabled > 0 && (
        <Alert
          type="warning"
          showIcon
          style={{ marginTop: 12 }}
          message={`${totals.disabled} employee(s) have no encoded monthly rate — payroll computation is disabled for them.`}
          description="Encode the monthly rate in Employees › Salary Information to include them."
        />
      )}
      {computed && meta?.biometric && !meta.biometric.hasData && (
        <Alert
          type="warning"
          showIcon
          style={{ marginTop: 12 }}
          message="No biometric records found within the selected payroll period."
          description="Employees will appear as absent. Verify that the selected period matches an uploaded biometric data range."
        />
      )}
      {computed && meta?.exceptions?.length ? (
        <Collapse
          size="small"
          style={{ marginTop: 12 }}
          items={[
            {
              key: "x",
              label: (
                <Space size={6}>
                  <ExclamationCircleOutlined style={{ color: "#d4380d" }} />
                  <Text strong style={{ fontSize: 12 }}>
                    {meta.exceptions.length} computation exception(s)
                  </Text>
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    payroll never silently returns zero
                  </Text>
                </Space>
              ),
              children: (
                <Table
                  size="small"
                  className="payroll-detail-table"
                  rowKey={(_, i) => i}
                  pagination={{ pageSize: 8, size: "small", hideOnSinglePage: true }}
                  dataSource={meta.exceptions}
                  scroll={{ x: "max-content" }}
                  columns={[
                    {
                      title: "Severity",
                      dataIndex: "severity",
                      width: 90,
                      render: (v) => (
                        <Tag color={v === "error" ? "red" : v === "info" ? "blue" : "gold"} style={{ fontSize: 10 }}>
                          {v || "warning"}
                        </Tag>
                      ),
                    },
                    { title: "Employee", dataIndex: "name", width: 170 },
                    { title: "Detail", dataIndex: "message" },
                  ]}
                />
              ),
            },
          ]}
        />
      ) : null}

      {/* ── Holidays & suspensions applied to this period ── */}
      {computed && specialDays.length ? (
        <Collapse
          size="small"
          style={{ marginTop: 12 }}
          defaultActiveKey={isCompact ? [] : ["sd"]}
          items={[
            {
              key: "sd",
              label: (
                <Space size={6} wrap>
                  <CalendarOutlined style={{ color: "#d4a017" }} />
                  <Text strong style={{ fontSize: 12 }}>
                    Holidays &amp; Suspensions
                  </Text>
                  <Tag color="gold" style={{ fontSize: 10 }}>
                    {appliedSpecialDays.length} paid non-working day
                    {appliedSpecialDays.length === 1 ? "" : "s"}
                  </Tag>
                  {specialDays.length > appliedSpecialDays.length ? (
                    <Tag style={{ fontSize: 10 }}>
                      {specialDays.length - appliedSpecialDays.length} on rest days
                    </Tag>
                  ) : null}
                </Space>
              ),
              children: (
                <>
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    Declared holidays and suspensions of work are paid in full and require no
                    attendance, so they never reduce the cut-off salary. A day that falls on a rest
                    day displaces no work and changes nothing.
                  </Text>
                  <Table
                    size="small"
                    className="payroll-detail-table"
                    style={{ marginTop: 8 }}
                    rowKey={(r) => `${r.date}-${r.type}`}
                    dataSource={specialDays}
                    pagination={false}
                    scroll={{ x: "max-content" }}
                    columns={[
                      {
                        title: "Date",
                        dataIndex: "date",
                        width: 150,
                        render: (v, r) => (
                          <div style={{ fontSize: 12 }}>
                            <div>{dayjs(v).format("MMM D, YYYY")}</div>
                            <Text type="secondary" style={{ fontSize: 11 }}>
                              {r.weekday}
                            </Text>
                          </div>
                        ),
                      },
                      {
                        title: "Type",
                        dataIndex: "type",
                        width: 170,
                        render: (v) => {
                          const m = SPECIAL_DAY_META[v] || { label: v, color: "default" };
                          return (
                            <Tag color={m.color} icon={m.icon} style={{ fontSize: 10 }}>
                              {m.label}
                            </Tag>
                          );
                        },
                      },
                      {
                        title: "Reference / Name",
                        key: "ref",
                        render: (_, r) => (
                          <span style={{ fontSize: 12, whiteSpace: "normal" }}>
                            {r.detail || r.label || "—"}
                          </span>
                        ),
                      },
                      {
                        title: "Payroll Effect",
                        dataIndex: "effect",
                        width: 230,
                        render: (v) =>
                          v === "paid" ? (
                            <Tag color="green" style={{ fontSize: 10 }}>
                              Paid — no attendance required
                            </Tag>
                          ) : v === "deducted" ? (
                            <Tooltip title="Change this in Settings › Payroll › Attendance.">
                              <Tag color="red" style={{ fontSize: 10 }}>
                                Attendance required — deducted if absent
                              </Tag>
                            </Tooltip>
                          ) : (
                            <Tag style={{ fontSize: 10 }}>Rest day — no effect</Tag>
                          ),
                      },
                    ]}
                  />
                  {specialDays.some((d) => d.effect === "deducted") ? (
                    <Alert
                      type="warning"
                      showIcon
                      style={{ marginTop: 8 }}
                      message="Some holidays or suspensions are set to require attendance"
                      description="Employees with no DTR record on those days are deducted a full day. The payroll rules taken from the reference workbook treat holidays and suspensions as with pay — review Settings › Payroll › Attendance if that is not intended."
                    />
                  ) : null}
                </>
              ),
            },
          ]}
        />
      ) : null}

      {/* The summary tiles that used to sit here were removed at the office's
          request. Every figure they carried is still available and is now in one
          place rather than two: the table's own summary row totals the visible
          rows (and follows the filters, which the tiles did not), and the
          per-employee breakdown lives in the detail modal. */}

      {/* ── Payroll table ── */}
      {!computed ? (
        <Card style={{ marginTop: 12 }}>
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="Select a payroll period and press Generate Payroll to begin."
          />
        </Card>
      ) : (
        <Card size="small" style={{ marginTop: 12 }}>
          <Table
            rowKey={(r) => r.employeeId}
            columns={columns}
            dataSource={visibleRows}
            loading={loading || working}
            size="small"
            bordered
            sticky
            className="payroll-summary-table payroll-page-table payroll-worksheet"
            scroll={{ x: "max-content" }}
            pagination={{
              pageSize: 25,
              showSizeChanger: true,
              size: "small",
              showTotal: (t, r) => `${r[0]}–${r[1]} of ${t}`,
            }}
            rowClassName={(r) =>
              [
                r.disabled ? "payroll-row--disabled" : "",
                r.hasOverrides ? "payroll-row--overridden" : "",
                r.locked ? "payroll-row--locked" : "",
              ]
                .filter(Boolean)
                .join(" ")
            }
            rowSelection={
              canProcess
                ? {
                    selectedRowKeys: selectedKeys,
                    onChange: setSelectedKeys,
                    getCheckboxProps: (r) => ({ disabled: !r.payrollId }),
                  }
                : undefined
            }
            // The expandable "+" row was replaced by the detail modal. It had
            // become the worse of two overlapping surfaces: it duplicated most
            // of the modal's Summary tab, it could not show the day-by-day
            // breakdown or the override history, and on a narrow screen the
            // expanded grid pushed the row it belonged to off the viewport.
            // Clicking anywhere on a row now opens the one full breakdown.
            onRow={(r) => ({
              onClick: (e) => {
                // Let the row's own controls work. The whole selection CELL is
                // excluded, not just the checkbox: its padding is part of the
                // click target a user aims at, and opening a modal when someone
                // meant to tick a box is the worse failure.
                if (
                  e.target.closest(
                    "button, a, input, label, .ant-checkbox, .ant-dropdown, .ant-table-selection-column"
                  )
                )
                  return;
                openDetail(r);
              },
              style: { cursor: "pointer" },
            })}
            summary={summary}
            locale={{ emptyText: <Empty description="No payroll rows match the filters." /> }}
          />
        </Card>
      )}

      <PayrollDetailModal
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        row={detailRow}
        meta={meta}
        editing={
          canProcess && detailRow
            ? {
                onEditDay: (dateKey, entry) => handleEditDay(detailRow, dateKey, entry),
                onEditDeduction: canChangeDeductions
                  ? (d, values) => handleEditDeduction(detailRow, d, values)
                  : undefined,
                onSaveOverride: rules?.allowHrOverride === false
                  ? undefined
                  : (o) => handleSaveOverride(detailRow, o),
                onClearOverride: (field) => handleClearOverride(detailRow, field),
                onSaveRemarks: (text) => handleSaveRemarks(detailRow, text),
              }
            : null
        }
      />

      <PayrollOverrideModal
        open={overrideOpen}
        onClose={() => setOverrideOpen(false)}
        row={overrideRow}
        rules={rules}
        onSaved={handleOverrideSaved}
      />
    </div>
  );
}

/**
 * Copy the payroll money fields off a saved PayrollComputation document onto a
 * preview row, so an override result can be reflected without a full refetch.
 */
function pickPayrollFields(doc) {
  const keys = [
    "monthlyRate", "annualRate", "workingDaysPerMonth", "dailyRate", "hourlyRate", "minuteRate",
    "baseSalary", "grossCutOffPay", "cutoffBaseSalary", "premium", "grossPay",
    "lateMinutes", "absentDays", "lateDeduction", "absenceDeduction", "attendanceDeduction",
    "netBeforeStatutory", "taxExempt", "taxExemptReason", "taxRatePercent", "taxableIncome",
    "taxAmount", "deductions", "totalConfiguredDeductions", "otherDeductions",
    "totalDeductions", "netPay", "netCutoffSalary", "exceptions",
    "approvedByName", "approvedAt", "lockedByName", "lockedAt",
  ];
  const out = {};
  for (const k of keys) if (doc[k] !== undefined) out[k] = doc[k];
  out.locked = doc.status === "locked";
  return out;
}
