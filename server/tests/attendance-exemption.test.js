/**
 * HR-APPROVED ATTENDANCE EXEMPTION
 *
 * The exemption waives late / undertime deductions for one employee. It must
 * never alter a recorded time, never turn a day with no record into a present
 * day, and never be grantable by the employee to themselves.
 *
 * Fixture week (Mon 5 – Fri 9 Oct 2026), times as recorded by the biometrics:
 *   Mon 7:10 AM – 4:00 PM    rendered 470, short 130
 *   Tue 7:15 AM – 5:30 PM    rendered 555, short  45
 *   Wed 6:30 AM – 5:00 PM    rendered 540, short  60  (credit starts 7:00)
 *   Thu 8:24 AM – 6:01 PM    rendered 517, short  83
 *   Fri — no record at all   absent
 * Total late/undertime shortfall: 318 minutes.
 */
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezone from "dayjs/plugin/timezone.js";
import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";
import jwt from "jsonwebtoken";

import { computeEmployeePayroll, resolveTimekeepingSettings } from "../utils/payrollEngine.js";
import { resolvePayrollSettings } from "../utils/payrollSettings.js";
import { isAttendanceExemptOn } from "../utils/attendanceExemption.js";
import app from "../app.js";
import User from "../models/User.js";
import Employee from "../models/Employee.js";
import AuditLog from "../models/AuditLog.js";

dayjs.extend(utc);
dayjs.extend(timezone);

const TZ = "Asia/Manila";
const at = (dateKey, hm) => dayjs.tz(`${dateKey} ${hm}`, "YYYY-MM-DD H:mm", TZ).toDate();

const tk = resolveTimekeepingSettings({
  timekeeping: {
    requiredHoursPerDay: 10,
    flexiWindowStart: "07:00",
    flexiWindowEnd: "19:00",
    lunchStart: "12:00",
    lunchEnd: "13:00",
    workingDays: [1, 2, 3, 4, 5],
    workingDaysPerMonth: 22,
    cutoffType: "semi-monthly",
    incompletePunchAsAbsent: true,
  },
  attendanceExemptions: { enabled: true }, // developer-only master switch
});
const tkSwitchedOff = { ...tk, attendanceExemptionsEnabled: false };
const pr = resolvePayrollSettings({ payroll: { salaryComputationMethod: "fixed-cutoff" } });

const WEEK = [
  ["2026-10-05", "7:10", "16:00"],
  ["2026-10-06", "7:15", "17:30"],
  ["2026-10-07", "6:30", "17:00"],
  ["2026-10-08", "8:24", "18:01"],
  // 2026-10-09 (Fri): no biometric record
];

function run(attendanceExemption, settings = tk) {
  const punchesByDate = new Map();
  for (const [dk, tIn, tOut] of WEEK) {
    punchesByDate.set(dk, {
      timeIn: at(dk, tIn),
      breakOut: at(dk, "12:00"),
      breakIn: at(dk, "13:00"),
      timeOut: at(dk, tOut),
    });
  }
  return computeEmployeePayroll({
    employee: { _id: "dev1", empId: "DEV-1", name: "Developer, Sample", attendanceExemption },
    punchesByDate,
    salary: { salaryType: "Contract of Service", ratePerMonth: 30000 },
    tk: settings,
    pr,
    cutoff: {
      start: dayjs.tz("2026-10-05", TZ).toDate(),
      end: dayjs.tz("2026-10-09", TZ).endOf("day").toDate(),
    },
  });
}

const EXEMPT = {
  enabled: true,
  reference: "HR Memo No. 2026-014",
  effectiveFrom: dayjs.tz("2026-10-01", TZ).toDate(),
};

describe("payroll engine — attendance exemption", () => {
  test("baseline: without the exemption the 318-minute shortfall is deducted", () => {
    const r = run(undefined);
    expect(r.lateMinutes).toBe(318);
    expect(r.lateDeduction).toBeGreaterThan(0);
    expect(r.exemptDays).toBe(0);
    expect(r.exemptWaivedMinutes).toBe(0);
  });

  test("with the exemption: no late/undertime deduction, waived minutes reported", () => {
    const r = run(EXEMPT);
    expect(r.lateMinutes).toBe(0);
    expect(r.lateDeduction).toBe(0);
    expect(r.undertimeMinutes).toBe(0);
    expect(r.exemptDays).toBe(4);
    expect(r.exemptWaivedMinutes).toBe(318);
    const notice = r.exceptions.find((e) => e.code === "ATTENDANCE_EXEMPTION_APPLIED");
    expect(notice).toBeTruthy();
    expect(notice.message).toContain("HR Memo No. 2026-014");
  });

  test("recorded times and rendered minutes are left exactly as punched", () => {
    const r = run(EXEMPT);
    const byDate = Object.fromEntries(r.days.map((d) => [d.date, d]));
    expect(byDate["2026-10-05"]).toMatchObject({ timeIn: "7:10 AM", timeOut: "4:00 PM", renderedMinutes: 470 });
    expect(byDate["2026-10-06"]).toMatchObject({ timeIn: "7:15 AM", timeOut: "5:30 PM", renderedMinutes: 555 });
    expect(byDate["2026-10-07"]).toMatchObject({ timeIn: "6:30 AM", timeOut: "5:00 PM", renderedMinutes: 540 });
    expect(byDate["2026-10-08"]).toMatchObject({ timeIn: "8:24 AM", timeOut: "6:01 PM", renderedMinutes: 517 });
    for (const dk of ["2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08"]) {
      expect(byDate[dk].exempted).toBe(true);
      expect(byDate[dk].deductionMinutes).toBe(0);
      expect(byDate[dk].remarks).toBe("Late/undertime waived per HR Memo No. 2026-014");
    }
  });

  test("a day with no time record stays blank and is still an absence", () => {
    const base = run(undefined);
    const r = run(EXEMPT);
    const fri = r.days.find((d) => d.date === "2026-10-09");
    expect(fri).toMatchObject({ type: "absent", timeIn: "", timeOut: "", exempted: false });
    expect(r.absentDays).toBe(1);
    expect(r.absenceDeduction).toBeCloseTo(base.absenceDeduction, 2);
    expect(r.absenceDeduction).toBeGreaterThan(0);
  });

  test("only days inside the effective dates are waived", () => {
    const r = run({ ...EXEMPT, effectiveFrom: dayjs.tz("2026-10-07", TZ).toDate() });
    expect(r.exemptDays).toBe(2); // Wed + Thu
    expect(r.exemptWaivedMinutes).toBe(60 + 83);
    expect(r.lateMinutes).toBe(130 + 45);
  });

  test("a disabled exemption has no effect", () => {
    const r = run({ ...EXEMPT, enabled: false });
    expect(r.lateMinutes).toBe(318);
    expect(r.exemptDays).toBe(0);
  });

  test("with the master switch off, no exemption is honoured", () => {
    const r = run(EXEMPT, tkSwitchedOff);
    expect(r.lateMinutes).toBe(318);
    expect(r.lateDeduction).toBeGreaterThan(0);
    expect(r.exemptDays).toBe(0);
  });

  test("the master switch defaults to off", () => {
    expect(resolveTimekeepingSettings(null).attendanceExemptionsEnabled).toBe(false);
    const r = run(EXEMPT, resolveTimekeepingSettings({ timekeeping: { requiredHoursPerDay: 10 } }));
    expect(r.exemptDays).toBe(0);
  });

  test("the switch is only read from Settings.attendanceExemptions, never from timekeeping", () => {
    const sneaked = resolveTimekeepingSettings({
      timekeeping: { requiredHoursPerDay: 10, attendanceExemptionsEnabled: true },
    });
    expect(sneaked.attendanceExemptionsEnabled).toBe(false);
  });

  test("isAttendanceExemptOn honours both ends of the range", () => {
    const emp = {
      attendanceExemption: {
        enabled: true,
        effectiveFrom: dayjs.tz("2026-10-05", TZ).toDate(),
        effectiveTo: dayjs.tz("2026-10-07", TZ).toDate(),
      },
    };
    expect(isAttendanceExemptOn(emp, "2026-10-04")).toBe(false);
    expect(isAttendanceExemptOn(emp, "2026-10-05")).toBe(true);
    expect(isAttendanceExemptOn(emp, "2026-10-07")).toBe(true);
    expect(isAttendanceExemptOn(emp, "2026-10-08")).toBe(false);
    expect(isAttendanceExemptOn({}, "2026-10-05")).toBe(false);
  });
});

describe("attendance exemption access control", () => {
  let mongoServer;
  let hrToken; // designated HR approver
  let payrollToken; // ordinary HR / payroll user
  let adminToken; // administrator, no approver flag
  let devToken; // developer account, no approver flag
  let devApproverToken; // developer account that was given the approver flag
  let devEmployee;

  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());

    const mk = (o) => User.create({ password: "hashed", ...o });
    const hr = await mk({
      name: "HR Officer",
      username: "hrofficer",
      email: "hr@example.com",
      userType: "co-admin",
      canEditEmployees: true,
      canAccessSettings: true,
      canApproveAttendanceExemptions: true,
    });
    const payroll = await mk({
      name: "Payroll Clerk",
      username: "payroll",
      email: "payroll@example.com",
      userType: "co-admin",
      canEditEmployees: true,
      canProcessPayroll: true,
    });
    const admin = await mk({
      name: "Administrator",
      username: "admin",
      email: "admin@example.com",
      userType: "administrator",
      isAdmin: true,
      canManageUsers: true,
      canAccessDeveloper: true,
    });
    const dev = await mk({
      name: "App Developer",
      username: "appdev",
      email: "dev@example.com",
      userType: "developer",
    });
    const devApprover = await mk({
      name: "Developer Approver",
      username: "devapprover",
      email: "dev2@example.com",
      userType: "developer",
      canApproveAttendanceExemptions: true,
    });
    const sign = (u) => jwt.sign({ id: u._id }, process.env.JWT_SECRET);
    hrToken = sign(hr);
    payrollToken = sign(payroll);
    adminToken = sign(admin);
    devToken = sign(dev);
    devApproverToken = sign(devApprover);

    devEmployee = await Employee.create({
      name: "Developer, App",
      empId: "DEV-1",
      empType: "Contract of Service",
      emails: ["Dev@Example.com", "dev2@example.com"],
    });
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  const put = (body, t) =>
    request(app)
      .put(`/api/employees/${devEmployee._id}/attendance-exemption`)
      .set("Authorization", `Bearer ${t}`)
      .send(body);

  const grant = { enabled: true, reference: "X", effectiveFrom: "2026-10-01" };

  it("refuses ordinary HR / payroll users", async () => {
    expect((await put(grant, payrollToken)).status).toBe(403);
  });

  it("refuses administrators and the developer account — no bypass", async () => {
    expect((await put(grant, adminToken)).status).toBe(403);
    expect((await put(grant, devToken)).status).toBe(403);
  });

  it("refuses an approver granting their own exemption (matched by email)", async () => {
    const res = await put(grant, devApproverToken);
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/your own/i);
    const fresh = await Employee.findById(devEmployee._id).lean();
    expect(fresh.attendanceExemption?.enabled).not.toBe(true);
  });

  it("requires an HR reference and a start date to enable", async () => {
    expect((await put({ enabled: true, effectiveFrom: "2026-10-01" }, hrToken)).status).toBe(400);
    expect((await put({ enabled: true, reference: "HR Memo 14" }, hrToken)).status).toBe(400);
  });

  it("lets HR enable it and writes an audit entry", async () => {
    const res = await put(
      {
        enabled: true,
        reference: "HR Memo No. 2026-014",
        approvedByName: "HR Chief",
        reason: "Official errands",
        effectiveFrom: "2026-10-01",
      },
      hrToken
    );
    expect(res.status).toBe(200);
    expect(res.body.data.attendanceExemption).toMatchObject({
      enabled: true,
      reference: "HR Memo No. 2026-014",
      updatedByName: "HR Officer",
    });
    const log = await AuditLog.findOne({ action: "employee:attendance-exemption:set" }).lean();
    expect(log?.details?.empId).toBe("DEV-1");
  });

  it("cannot be set through the generic employee update", async () => {
    const res = await request(app)
      .put(`/api/employees/${devEmployee._id}`)
      .set("Authorization", `Bearer ${hrToken}`)
      .send({ attendanceExemption: { enabled: false, reference: "tampered" } });
    expect(res.status).toBe(200);
    const fresh = await Employee.findById(devEmployee._id).lean();
    expect(fresh.attendanceExemption).toMatchObject({ enabled: true, reference: "HR Memo No. 2026-014" });
  });

  describe("master switch — /api/dev/attendance-exemptions", () => {
    const sw = (t, body) => {
      const r = body
        ? request(app).put("/api/dev/attendance-exemptions").send(body)
        : request(app).get("/api/dev/attendance-exemptions");
      return r.set("Authorization", `Bearer ${t}`);
    };
    // Read back through the developer endpoint: the switch only affects payroll,
    // so the public DTR-form settings no longer carry it at all.
    const publicFlag = async () => (await sw(devToken)).body.enabled;

    it("is not exposed on the public DTR-form settings", async () => {
      const res = await request(app).get("/api/public/dtr-form-settings");
      expect(res.status).toBe(200);
      expect(res.body).not.toHaveProperty("attendanceExemptionsEnabled");
    });

    it("is off by default", async () => {
      expect(await publicFlag()).toBe(false);
      const res = await sw(devToken);
      expect(res.status).toBe(200);
      expect(res.body.enabled).toBe(false);
    });

    it("is hidden from HR and administrators", async () => {
      expect((await sw(hrToken)).status).toBe(403);
      expect((await sw(adminToken)).status).toBe(403);
      expect((await sw(adminToken, { enabled: true })).status).toBe(403);
      expect(await publicFlag()).toBe(false);
    });

    it("cannot be changed through the general settings endpoint", async () => {
      const res = await request(app)
        .put("/api/settings")
        .set("Authorization", `Bearer ${hrToken}`)
        .send({ attendanceExemptions: { enabled: true } });
      expect(res.status).toBe(200);
      expect(await publicFlag()).toBe(false);
    });

    it("the developer can turn it on, audit-logged", async () => {
      const res = await sw(devToken, { enabled: true });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ enabled: true, updatedByName: "App Developer" });
      expect(await publicFlag()).toBe(true);
      const log = await AuditLog.findOne({ action: "settings:attendance-exemptions:on" }).lean();
      expect(log).toBeTruthy();
    });

    it("survives an HR save of the Timekeeping settings", async () => {
      const res = await request(app)
        .put("/api/settings")
        .set("Authorization", `Bearer ${hrToken}`)
        .send({ timekeeping: { requiredHoursPerDay: 10 } });
      expect(res.status).toBe(200);
      expect(await publicFlag()).toBe(true);
    });
  });

  it("can be turned off by HR, keeping the approval details on record", async () => {
    const res = await put({ enabled: false }, hrToken);
    expect(res.status).toBe(200);
    expect(res.body.data.attendanceExemption).toMatchObject({
      enabled: false,
      reference: "HR Memo No. 2026-014",
    });
  });
});
