import React, { useEffect, useState, lazy, Suspense, useRef, useMemo } from "react";
import dayjs from "dayjs";
import {
  Alert,
  Row,
  Col,
  Card,
  Skeleton,
  AutoComplete,
  Input,
  Modal,
  Descriptions,
  Button,
  Space,
  Divider,
  Spin,
  DatePicker, Tooltip
} from "antd";
import axiosInstance from "../../api/axiosInstance";
import { swalConfirm, swalSuccess, swalError, swalWarning } from "../../utils/swalHelper";
import { generateDTRPdf } from "../../../utils/generateDTRpdf";
import { resolveTimePunches } from "../../../utils/resolveTimePunches";
import {
  EyeOutlined,
  FileTextOutlined,
  FieldTimeOutlined,
  DashboardOutlined,
  ReloadOutlined,
  InfoCircleOutlined,
} from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import { getEmployees } from "../../api/employeeAPI";
import { getUsers } from "../../api/userAPI";
import "./dashboard.css";
import OnlineUsers from "./component/OnlineUsers";
import useAuth from "../../hooks/useAuth";
import socket from "../../../utils/socket";
import useDemoMode from "../../hooks/useDemoMode";

const PieChartComponent = lazy(() =>
  import("../Dashboard/component/PieChart/PieChartComponent")
);

import EmployeesPerSectionTable from "./component/EmployeesPerSectionTable";
import DashboardKpiStrip from "./component/DashboardKpiStrip";
import AttendanceStatusPanel from "./component/AttendanceStatusPanel";
import AttendanceTrendPanel from "./component/AttendanceTrendPanel";
import AttendanceByUnitPanel from "./component/AttendanceByUnitPanel";
import AttendanceHeatmap from "./component/AttendanceHeatmap";
import { getAttendanceSummary } from "../../api/attendanceAPI";

const Dashboard = () => {
  const [employees, setEmployees] = useState([]);
  const [, setUsers] = useState([]);
  const employeesRef = useRef(employees);
  employeesRef.current = employees;

  const [appSettings, setAppSettings] = useState(null);
  const [attendanceRefresh, setAttendanceRefresh] = useState(0);

  const [totalEmployees, setTotalEmployees] = useState(0);
  const [employeeTypeCounts, setEmployeeTypeCounts] = useState({});
  /**
   * The whole displayed cut-off, aggregated server-side: per-day counts, the
   * per-employee status grid for the heatmap, and which cut-off it describes.
   * Replaces `attendanceRows`, which only ever held the last two days.
   */
  const [summary, setSummary] = useState(null);
  const [loadingAttendance, setLoadingAttendance] = useState(true);
  const [employeesPerSection, setEmployeesPerSection] = useState([]);
  const [loadingEmployees, setLoadingEmployees] = useState(true);
  const [error, setError] = useState(null);
  const [onlineUsers, setOnlineUsers] = useState([]);
  const [offlineUsers, setOfflineUsers] = useState([]);
  const { user } = useAuth();
  const navigate = useNavigate();
  const { isDemoActive, isDemoUser } = useDemoMode();
  const demoDisabled = isDemoActive && isDemoUser;

  const [searchValue, setSearchValue] = useState("");
  const [searchOptions, setSearchOptions] = useState([]);
  const [selectedEmployee, setSelectedEmployee] = useState(null);
  const [employeeModalVisible, setEmployeeModalVisible] = useState(false);
  const [dtrModalVisible, setDtrModalVisible] = useState(false);
  const [dtrRecordList, setDtrRecordList] = useState([]);
  const [selectedDtrRecord, setSelectedDtrRecord] = useState(null);

  const [tileLoading, setTileLoading] = useState({});
  const COLORS = [
    "#0050b3",
    "#d46b08",
    "#52c41a",
    "#eb2f96",
    "#722ed1",
    "#faad14",
    "#13c2c2",
    "#f5222d",
  ];

  const fetchUsers = async () => {
    try {
      const usersArray = await getUsers(); // always returns an array
      // Only count verified accounts for overview stats
      const verified = usersArray.filter((u) => u.isVerified !== false);
      setUsers(verified);
      setOnlineUsers(verified.filter((u) => u.isOnline));
      setOfflineUsers(verified.filter((u) => !u.isOnline));
    } catch (err) {
      console.error("Failed to fetch users:", err);
      setUsers([]); // fallback
      setOnlineUsers([]);
      setOfflineUsers([]);
    }
  };

  useEffect(() => {
    fetchUsers();

    socket.on("user-status-changed", fetchUsers);
    socket.on("user-deleted", fetchUsers);

    return () => {
      socket.off("user-status-changed", fetchUsers);
      socket.off("user-deleted", fetchUsers);
    };
  }, []);

  useEffect(() => {
    const fetchEmployees = async () => {
      try {
        setLoadingEmployees(true);
        const res = await getEmployees();
        const fetchedEmployees = res.data;

        setEmployees(fetchedEmployees); // <-- store all employees
        setTotalEmployees(fetchedEmployees.length);

        const regularCount = fetchedEmployees.filter(
          (emp) => emp.empType === "Regular"
        ).length;
        const cosCount = fetchedEmployees.filter(
          (emp) => emp.empType === "Contract of Service"
        ).length;
        setEmployeeTypeCounts({ Regular: regularCount, COS: cosCount });

        // Employees per Section
        const sectionMap = {};
        fetchedEmployees.forEach((emp) => {
          const section = emp.sectionOrUnit || "N/A";
          sectionMap[section] = (sectionMap[section] || 0) + 1;
        });
        const sectionArray = Object.entries(sectionMap).map(
          ([section, count]) => ({
            section,
            count,
          })
        );
        setEmployeesPerSection(sectionArray);
        // Build search options for AutoComplete
        setSearchOptions(
          fetchedEmployees.map((emp) => ({
            label: `${emp.name || emp.empId || "Unknown"} ${
              emp.empId ? `(${emp.empId})` : ""
            }`,
            value:
              emp._id ||
              emp.id ||
              emp.empId ||
              emp.empNo ||
              emp.acNo ||
              emp.name,
          }))
        );
      } catch (err) {
        console.error("Failed to fetch employees:", err);
        setError("Failed to load employees.");
      } finally {
        setLoadingEmployees(false);
      }
    };
    fetchEmployees();
  }, []);

  // Load settings and refresh attendance when Developer Settings updates occur
  useEffect(() => {
    let mounted = true;
    const loadSettings = async () => {
      try {
        const res = await axiosInstance.get("/settings");
        if (!mounted) return;
        setAppSettings(res.data);
      } catch (_) {
        // Non-fatal if not accessible
      }
    };

    loadSettings();

    const onUpdated = () => {
      loadSettings();
      setAttendanceRefresh((v) => v + 1);
    };
    window.addEventListener("app-settings-updated", onUpdated);
    return () => {
      mounted = false;
      window.removeEventListener("app-settings-updated", onUpdated);
    };
  }, []);

  // The whole-DTR-record fetch that used to sit here — reading every DTRData
  // document just to find the newest cut-off — is gone. The attendance summary
  // endpoint resolves the displayed cut-off itself (override first, then the
  // newest imported record) and returns it, so the header label and the panels
  // read the same answer instead of deriving it twice and risking disagreement.

  // ── Attendance for the DISPLAYED cut-off ────────────────────────────────────
  // One request to the server, which decides which cut-off that is: the
  // developer override in Settings › DTR wins when enabled, otherwise the most
  // recent imported biometric record's own cut-off. Every panel below therefore
  // describes the same period the rest of the app previews.
  //
  // This replaces a client-side loop that fetched ONE DAY AT A TIME through
  // /dtrlogs/merged, paging up to 25 times per day and re-reading the whole
  // employee collection on every page. It covered only two days, so a "trend"
  // was two points; a full cut-off would have been hundreds of round-trips.
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoadingAttendance(true);
      try {
        const res = await getAttendanceSummary();
        if (cancelled) return;
        setSummary(res?.data || null);
      } catch (e) {
        if (cancelled) return;
        console.error("Failed to load the attendance summary", e);
        setSummary(null);
      } finally {
        if (!cancelled) setLoadingAttendance(false);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
    // The override values are dependencies so that changing the preview cut-off
    // in Settings re-reads the dashboard against the new period.
  }, [
    appSettings?.dtr?.overrideCutoff?.enabled,
    appSettings?.dtr?.overrideCutoff?.startDate,
    appSettings?.dtr?.overrideCutoff?.endDate,
    attendanceRefresh,
  ]);

  // ── Derived dashboard figures ──────────────────────────────────────────────
  // Everything below reads the ONE summary payload, so the KPI tiles, the donut,
  // the trend and the heatmap cannot disagree about the same day or the same
  // period. Previously the tiles recomputed present/absent from raw punches in
  // the browser while other panels used their own derivations.

  /** The latest working day in the cut-off that actually has scans. */
  const latestDay = summary?.latest || null;
  const latestDateKey = summary?.latestDate || null;

  const kpiData = useMemo(() => {
    const counted =
      (latestDay?.present || 0) + (latestDay?.absent || 0);
    const lateRule =
      summary?.rules?.standardStart
        ? `${summary.rules.standardStart}${
            summary.rules.gracePeriodMinutes
              ? ` + ${summary.rules.gracePeriodMinutes}m grace`
              : ""
          }`
        : "";
    return {
      totalEmployees,
      regular: employeeTypeCounts.Regular || 0,
      cos: employeeTypeCounts.COS || 0,
      present: latestDay?.present || 0,
      late: latestDay?.late || 0,
      absent: latestDay?.absent || 0,
      // Rated against the employees the day actually covered, not against total
      // headcount, so a partial import cannot dilute the figure.
      counted,
      presentRate: counted
        ? Number((((latestDay?.present || 0) / counted) * 100).toFixed(1))
        : 0,
      hasAttendance: counted > 0,
      latestDateLabel: latestDateKey
        ? dayjs(latestDateKey).format("MMM D, YYYY")
        : "—",
      lateRule,
    };
  }, [latestDay, latestDateKey, summary, totalEmployees, employeeTypeCounts]);

  /** "Jun 1 – Jun 15, 2026", or the record name when there is one. */
  const cutoffLabel = useMemo(() => {
    const c = summary?.cutoff;
    if (!c) return "";
    const range = `${dayjs(c.start).format("MMM D")} – ${dayjs(c.end).format("MMM D, YYYY")}`;
    return c.label ? `${c.label} · ${range}` : range;
  }, [summary]);

  // Biometric data older than a week is worth flagging: HR reads these numbers
  // as current, and a silent stale dashboard is how a whole cut-off gets missed.
  const attendanceIsStale = useMemo(() => {
    if (!latestDateKey) return true;
    const d = dayjs(latestDateKey);
    return !d.isValid() || dayjs().diff(d, "day") > 7;
  }, [latestDateKey]);

  const handleViewProfile = (emp) => {
    setEmployeeModalVisible(false);
    navigate("/employeeinfo", { state: { empId: emp.empId || emp._id } });
  };

  const { MonthPicker } = DatePicker;

  const handleGenerateReports = async (emp) => {
    // confirm payslip generation with SweetAlert2
    const result = await swalConfirm({
      title: "Confirm payslip generation",
      text: `Generate payslip/report for ${emp.name || emp.empId}?`,
      icon: "question",
      confirmText: "Generate",
      cancelText: "Cancel",
    });
    if (!result.isConfirmed) return;
    try {
      setTileLoading((s) => ({ ...s, payslip: true }));
      const period = new Date().toISOString().slice(0, 7);
      navigate(`/dtr/reports?payslip=1&empId=${encodeURIComponent(
        emp.empId || emp._id
      )}&period=${encodeURIComponent(period)}`);
      setEmployeeModalVisible(false);
    } catch (err) {
      console.error("Failed to navigate to payslip reports", err);
      swalError("Failed to open payslip generator");
    } finally {
      setTileLoading((s) => ({ ...s, payslip: false }));
    }
  };

  const handleOpenDTR = async (emp) => {
    // Open a controlled modal so user can pick the biometrics (DTRData) record
    setSelectedEmployee(emp);
    setDtrModalVisible(true);
    try {
      const res = await axiosInstance.get("/dtrdatas");
      setDtrRecordList(res.data.data || []);
      setSelectedDtrRecord(null);
    } catch (err) {
      console.error("Failed to fetch DTR records", err);
      swalError("Failed to load available biometrics records");
      setDtrRecordList([]);
    }
  };

  const handleConfirmDtrGeneration = async () => {
    if (!selectedEmployee) return;
    if (!selectedDtrRecord) {
      swalWarning("Please choose a biometrics record (DTR data)");
      return;
    }
    try {
      setTileLoading((s) => ({ ...s, dtr: true }));

      // Prefer to request logs by the DTR record cut-off range to avoid mismatches
      const startDate = selectedDtrRecord?.DTR_Cut_Off?.start;
      const endDate = selectedDtrRecord?.DTR_Cut_Off?.end;
      const baseParams = { recordName: selectedDtrRecord.DTR_Record_Name, startDate, endDate, deduplicate: true, limit: 500 };

      // Fetch all deduplicated logs for the employee across pages
      const fetchAllDedupLogs = async (extraParams) => {
        let allLogs = [];
        let pg = 1;
        let totalCount = Infinity;
        while (allLogs.length < totalCount) {
          const res = await axiosInstance.get(`/dtrlogs/merged`, { params: { ...baseParams, ...extraParams, page: pg } });
          const batch = res.data?.data || [];
          totalCount = Number(res.data?.total ?? allLogs.length + batch.length);
          allLogs.push(...batch);
          if (!batch.length) break;
          pg += 1;
          if (pg > 200) break; // safety cap
        }
        return allLogs;
      };

      // First try by employee name (more tolerant for AC-No formatting differences)
      let dtrLogs = await fetchAllDedupLogs({ names: selectedEmployee.name });

      // Fallback: try several AC-No variants (original empId, normalized digits, last 4 digits)
      if (!dtrLogs.length) {
        const rawEmpId = selectedEmployee.empId || '';
        const normalized = rawEmpId.replace(/\D/g, '');
        const last4 = normalized.slice(-4);
        const acCandidates = [rawEmpId, normalized, last4].filter(Boolean).join(',');
        dtrLogs = await fetchAllDedupLogs({ acNo: acCandidates });
      }

      if (!dtrLogs.length) {
        swalWarning('No biometric time records found for this employee in the chosen DTR record. Tried name and AC-No variants.');
        setTileLoading((s) => ({ ...s, dtr: false }));
        return;
      }

      // Group raw logs by date, then resolve using chronological position
      const rawByDate = {};
      dtrLogs.forEach((log) => {
        const dateKey = new Date(log.time).toISOString().slice(0, 10);
        if (!rawByDate[dateKey]) rawByDate[dateKey] = [];
        rawByDate[dateKey].push(log);
      });

      const logsByDay = {};
      Object.entries(rawByDate).forEach(([dateKey, dayLogs]) => {
        const resolved = resolveTimePunches(dayLogs, { format: "hh:mm A" });
        logsByDay[dateKey] = {
          "Time In": resolved.timeIn || "",
          "Break Out": resolved.breakOut || "",
          "Break In": resolved.breakIn || "",
          "Time Out": resolved.timeOut || "",
        };
      });

      const dtrLogsForPdf = { [selectedEmployee.empId]: logsByDay };

      // Generate PDF in browser
      await generateDTRPdf({
        employee: selectedEmployee,
        dtrLogs: dtrLogsForPdf,
        selectedRecord: selectedDtrRecord,
      });

      // Log generation server-side
      await axiosInstance.post("/dtr/log-generation", {
        employeeId: selectedEmployee._id || selectedEmployee.empId,
        period: `${selectedDtrRecord.DTR_Cut_Off.start} to ${selectedDtrRecord.DTR_Cut_Off.end}`,
        generatedBy: user?.name || user?.username || "system",
      });

      // Audit
      await axiosInstance.post("/dev/audit-logs", {
        action: "dtr:requested",
        details: { employeeId: selectedEmployee._id || selectedEmployee.empId, recordId: selectedDtrRecord._id },
      });

      swalSuccess("DTR generated");
      setDtrModalVisible(false);
      setEmployeeModalVisible(false);
    } catch (err) {
      console.error("DTR generation error", err);
      swalError("Failed to generate DTR");
    } finally {
      setTileLoading((s) => ({ ...s, dtr: false }));
    }
  };

  if (error) {
    return <Alert message="Error" description={error} type="error" showIcon />;
  }

  return (
    <>
      <div className="dashboard-container dashboard-page">
        {/* ── Identity header ──────────────────────────────────────────────────
            Follows the reference design: an icon tile, the title and a subtitle
            naming the period the figures describe, then the tools on the right
            and a freshness stamp. The period matters — every attendance figure
            below is "as of" the latest imported biometric day, and a dashboard
            that does not say which day invites someone to read last week's
            numbers as today's. */}
        <div className="dash-head">
          <span className="dash-head__tile" aria-hidden="true">
            <DashboardOutlined />
          </span>
          <div className="dash-head__titles">
            <h2 className="dash-head__title">DASHBOARD</h2>
            {/* The period every figure below describes. It is the developer
                override from Settings › DTR when that is on, so the dashboard
                and the rest of the app are always previewing the same cut-off. */}
            <div className="dash-head__sub">
              DENR–EMB Region III
              {cutoffLabel ? ` · ${cutoffLabel}` : ""}
              {summary?.cutoff?.isOverride ? "" : ""}
            </div>
          </div>
          <div className="dash-head__tools">
            <span className="dash-head__stamp">
              <span
                className={`dash-head__dot${attendanceIsStale ? " dash-head__dot--stale" : ""}`}
              />
              {latestDateKey
                ? `Attendance as of ${dayjs(latestDateKey).format("MMM D, YYYY")}`
                : "No biometric data imported"}
            </span>
            <Tooltip title="Re-read employees and the latest biometric records">
              <Button
                size="small"
                icon={<ReloadOutlined />}
                onClick={() => setAttendanceRefresh((n) => n + 1)}
                loading={loadingEmployees || loadingAttendance}
              >
                Refresh
              </Button>
            </Tooltip>
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "flex-end",
            marginBottom: 12,
          }}
        >
          <div className="employee-search-bar">
            <AutoComplete
              options={searchOptions}
              value={searchValue}
              onChange={(val) => setSearchValue(val)}
              onSelect={(val, option) => {
                // Show the human-friendly label in the input instead of raw id
                const label = option?.label || val;
                setSearchValue(typeof label === "string" ? label : String(label));

                // Determine the option value (may be an id/empId/etc.)
                const optionValue = option?.value ?? val;

                // find by several possible identifiers
                const emp = employeesRef.current.find((e) =>
                  e._id === optionValue ||
                  e.id === optionValue ||
                  e.empId === optionValue ||
                  e.empNo === optionValue ||
                  e.acNo === optionValue ||
                  `${e.name} (${e.empId})` === option?.label ||
                  `${e.name}` === option?.label
                );
                if (emp) {
                  setSelectedEmployee(emp);
                  setEmployeeModalVisible(true);
                }
              }}
              filterOption={(inputValue, option) =>
                option?.label
                  ?.toLowerCase()
                  .includes((inputValue || "").toLowerCase())
              }
            >
              <Input.Search
                style={{ width: 300 }}
                placeholder={
                  loadingEmployees
                    ? "Loading employees..."
                    : "Search employee by name or ID"
                }
                enterButton
              />
            </AutoComplete>
          </div>
        </div>

        <DashboardKpiStrip loading={loadingEmployees || loadingAttendance} data={kpiData} />

        {/* ── Analysis row ─────────────────────────────────────────────────────
            Three panels, matching the reference: a status ring for the latest
            day with records, a day-by-day trend across the WHOLE cut-off, and a
            ranked comparison of units. All three read the one summary payload,
            so they cannot disagree with each other or with the KPI strip. */}
        <Row gutter={[12, 12]}>
          <Col xs={24} lg={8}>
            <Card size="small" className="dash-panel" title="Attendance Status Overview">
              {loadingAttendance ? (
                <Skeleton active paragraph={{ rows: 5 }} />
              ) : (
                <AttendanceStatusPanel
                  day={latestDay}
                  unenrolled={summary?.unenrolledEmployees || 0}
                  dateLabel={
                    latestDateKey ? dayjs(latestDateKey).format("MMM D, YYYY") : null
                  }
                />
              )}
            </Card>
          </Col>
          <Col xs={24} lg={8}>
            <Card size="small" className="dash-panel" title="Daily Attendance Trend">
              {loadingAttendance ? (
                <Skeleton active paragraph={{ rows: 5 }} />
              ) : (
                <AttendanceTrendPanel days={summary?.days} cutoffLabel={cutoffLabel} />
              )}
            </Card>
          </Col>
          <Col xs={24} lg={8}>
            <Card size="small" className="dash-panel" title="Attendance by Unit">
              {loadingAttendance ? (
                <Skeleton active paragraph={{ rows: 5 }} />
              ) : (
                <AttendanceByUnitPanel
                  employees={summary?.employees}
                  dateKey={latestDateKey}
                />
              )}
            </Card>
          </Col>
        </Row>

        {/* ── Heatmap ───────────────────────────────────────────────────────────
            One row per employee across the whole cut-off, as in the reference
            design. It replaces the Recent Employee Attendance table: that showed
            two days of punch times, which answered "what time did this person
            scan" but never "who has a pattern of being late". */}
        <Row gutter={[12, 12]} style={{ marginTop: 12 }}>
          <Col xs={24}>
            <Card
              size="small"
              className="dash-panel"
              title={`Attendance Heatmap${cutoffLabel ? ` — ${cutoffLabel}` : ""}`}
            >
              {loadingAttendance ? (
                <Skeleton active paragraph={{ rows: 8 }} />
              ) : (
                <AttendanceHeatmap
                  days={summary?.days}
                  employees={summary?.employees}
                />
              )}
            </Card>
          </Col>
        </Row>

        {/* ── Composition + presence row ── */}
        <Row gutter={[12, 12]} style={{ marginTop: 12 }}>
          <Col xs={24} lg={16}>
            <Card size="small" className="dash-panel" title="Workforce Composition">
              {loadingEmployees ? (
                <Skeleton active paragraph={{ rows: 6 }} />
              ) : (
                <Suspense fallback={<Skeleton active paragraph={{ rows: 6 }} />}>
                  <PieChartComponent
                    data={employeeTypeCounts}
                    employees={employees}
                  />
                </Suspense>
              )}
            </Card>
          </Col>
          <Col xs={24} lg={8} style={{ display: "flex", flexDirection: "column" }}>
            <OnlineUsers onlineUsers={onlineUsers} offlineUsers={offlineUsers} />
          </Col>
        </Row>

        <Row gutter={[12, 12]} style={{ marginTop: 12 }}>
          <Col xs={24}>
            <EmployeesPerSectionTable
              loadingEmployees={loadingEmployees}
              employeesPerSection={employeesPerSection}
              employees={employees}
            />
          </Col>
        </Row>

        {/* The reference design closes with a formula note. The equivalent here
            is what these words actually mean, because a punch is not the same
            thing as a paid day and reading it that way causes real mistakes. */}
        <div className="dash-footnote">
          <InfoCircleOutlined />
          <span>
            All attendance figures describe the cut-off named above
            {summary?.cutoff?.isOverride
              ? " — currently the preview cut-off set in Settings › DTR"
              : ""}
            . <strong>Present</strong> counts an employee with at least one biometric
            punch on the day shown. <strong>Late</strong> uses the same rule payroll
            uses — arrival after{" "}
            {summary?.rules?.standardStart || "the standard start"}
            {summary?.rules?.gracePeriodMinutes
              ? ` plus a ${summary.rules.gracePeriodMinutes}-minute grace period`
              : ""}
            . <strong>Absent</strong> means no punch was found, which is not by itself
            an unpaid absence: leave, official travel, training and a scanner failure
            all look the same here, and holidays, suspensions and Flash Fill are not
            applied. Payroll decides what is paid; this dashboard reports what was
            scanned.
          </span>
        </div>
      </div>

      <Modal
        title={
          selectedEmployee
            ? `${selectedEmployee.name || selectedEmployee.empId}`
            : "Employee"
        }
        open={employeeModalVisible}
        onCancel={() => setEmployeeModalVisible(false)}
        footer={null}
      >
        {selectedEmployee ? (
          <div>
            <Descriptions column={1} size="small">
              <Descriptions.Item label="Employee ID">
                {selectedEmployee.empId || selectedEmployee.empNo || "-"}
              </Descriptions.Item>
              <Descriptions.Item label="Name">
                {selectedEmployee.name || "-"}
              </Descriptions.Item>
              <Descriptions.Item label="Type">
                {selectedEmployee.empType || "-"}
              </Descriptions.Item>
              <Descriptions.Item label="Position">
                {selectedEmployee.position || "-"}
              </Descriptions.Item>
              <Descriptions.Item label="Division">
                {selectedEmployee.division || "-"}
              </Descriptions.Item>
              <Descriptions.Item label="Section / Unit">
                {selectedEmployee.sectionOrUnit || "-"}
              </Descriptions.Item>
              <Descriptions.Item label="AC No">
                {selectedEmployee.acNo || "-"}
              </Descriptions.Item>
              <Descriptions.Item label="Emails">
                {(selectedEmployee.emails || []).join(", ") || "-"}
              </Descriptions.Item>
              <Descriptions.Item label="Signatory">
                {selectedEmployee.isSignatory
                  ? selectedEmployee.isSignatoryActive
                    ? "Active"
                    : "Inactive"
                  : "No"}
              </Descriptions.Item>
              <Descriptions.Item label="Remarks">
                {selectedEmployee.remarks || "-"}
              </Descriptions.Item>
            </Descriptions>

            <Divider />

            <div className="emp-tiles" style={{ marginTop: 8 }}>
              <div
                role="button"
                tabIndex={0}
                className="emp-tile emp-tile--blue"
                onClick={() => handleViewProfile(selectedEmployee)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ")
                    handleViewProfile(selectedEmployee);
                }}
                aria-label="View Profile"
              >
                <EyeOutlined
                  className="emp-tile-icon"
                  style={{ color: "#096dd9" }}
                />
                <div className="emp-tile-label">View Profile</div>
              </div>

              <div
                role="button"
                tabIndex={0}
                className="emp-tile emp-tile--amber"
                onClick={() => {
                  if (demoDisabled) {
                    swalWarning("Generate Reports is disabled in demo mode.");
                    return;
                  }
                  handleGenerateReports(selectedEmployee);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    if (demoDisabled) {
                      e.preventDefault();
                      swalWarning("Generate Reports is disabled in demo mode.");
                      return;
                    }
                    handleGenerateReports(selectedEmployee);
                  }
                }}
                aria-label="Generate Reports"
                aria-disabled={demoDisabled}
                style={demoDisabled ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
              >
                {tileLoading.payslip ? (
                  <div className="emp-tile-icon">
                    <Spin size="small" />
                  </div>
                ) : (
                  <FileTextOutlined
                    className="emp-tile-icon"
                    style={{ color: "#d48806" }}
                  />
                )}
                <div className="emp-tile-label">Generate Reports</div>
              </div>

              <div
                role="button"
                tabIndex={0}
                className="emp-tile emp-tile--green"
                onClick={() => {
                  if (demoDisabled) {
                    swalWarning("Open DTR is disabled in demo mode.");
                    return;
                  }
                  handleOpenDTR(selectedEmployee);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    if (demoDisabled) {
                      e.preventDefault();
                      swalWarning("Open DTR is disabled in demo mode.");
                      return;
                    }
                    handleOpenDTR(selectedEmployee);
                  }
                }}
                aria-label="Open DTR"
                aria-disabled={demoDisabled}
                style={demoDisabled ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
              >
                {tileLoading.dtr ? (
                  <div className="emp-tile-icon">
                    <Spin size="small" />
                  </div>
                ) : (
                  <FieldTimeOutlined
                    className="emp-tile-icon"
                    style={{ color: "#389e0d" }}
                  />
                )}
                <div className="emp-tile-label">Open DTR</div>
              </div>
            </div>
          </div>
        ) : (
          <Skeleton active />
        )}
      </Modal>

      <Modal
        title={selectedEmployee ? `Select biometrics record for ${selectedEmployee.name || selectedEmployee.empId}` : "Select biometrics record"}
        open={dtrModalVisible}
        onCancel={() => setDtrModalVisible(false)}
        onOk={handleConfirmDtrGeneration}
        okText="Generate DTR"
        confirmLoading={tileLoading.dtr}
      >
        {dtrRecordList.length ? (
          <div>
            <p style={{ marginBottom: 8 }}>Choose biometrics data (DTR record) to use for generation:</p>
            <select style={{ width: '100%', padding: 8 }} value={selectedDtrRecord?._id || ''} onChange={(e) => setSelectedDtrRecord(dtrRecordList.find(r=>r._id===e.target.value))}>
              <option value="">-- select record --</option>
              {dtrRecordList.map((r) => (
                <option key={r._id} value={r._id}>{`${r.DTR_Record_Name} — ${new Date(r.DTR_Cut_Off.start).toLocaleDateString()} to ${new Date(r.DTR_Cut_Off.end).toLocaleDateString()}`}</option>
              ))}
            </select>
          </div>
        ) : (
          <p>No biometrics records found. Upload DTR data first.</p>
        )}
      </Modal>
    </>
  );
};

export default Dashboard;
