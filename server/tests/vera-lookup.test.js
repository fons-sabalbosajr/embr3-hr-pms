/**
 * VERA LOOKUPS — POST /api/vera-plugin/lookup (VERA plugin 1.4.0)
 * Copied into embr3-hr-pms by integrations/vera-plugin/install.mjs (VERA repo). Edit it there.
 *
 * What must hold:
 *   1. Only VERA can ask: a valid signature over the payload, fresh, each nonce once.
 *   2. Both sides must allow a lookup: VERA's level ("counts" < "records") AND the user's own DTRMS
 *      permissions, with DTRMS's rules (developers and admins bypass, co-admins by their flags).
 *   3. The figures are DTRMS's own (the dashboard's attendance computation), and no contact detail leaks.
 */
import crypto from "crypto";
import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";

import app from "../app.js";
import User from "../models/User.js";
import Employee from "../models/Employee.js";
import EmployeeSalary from "../models/EmployeeSalary.js";
import LeaveOffset from "../models/LeaveOffset.js";
import DTRLog from "../models/DTRLog.js";
import Settings from "../models/Settings.js";
import { invalidateAttendanceSummary } from "../controllers/attendanceSummaryController.js";

const SECRET = "test-vera-signing-secret";
let mongoServer;
let dev, viewer, dtrOnly, nobody, pending, demo;
let alice;

// 2026-06-01 is a Monday.
const MON = "2026-06-01";
const TUE = "2026-06-02";

const punch = (acNo, date, hhmm) => ({
  "AC-No": acNo,
  normalizedAcNo: String(acNo).replace(/\D/g, "").replace(/^0+/, ""),
  Name: "x",
  Time: new Date(`${date}T${hhmm}:00.000+08:00`),
  State: "C/In",
});
const day = (acNo, date, inAt = "07:30") => [punch(acNo, date, inAt), punch(acNo, date, "12:00"), punch(acNo, date, "13:00"), punch(acNo, date, "17:30")];

/** Signs and sends a lookup exactly as VERA's lookup.service.js does. */
const sign = (q, { secret = SECRET, t = Math.floor(Date.now() / 1000) } = {}) =>
  `t=${t},v1=${crypto.createHmac("sha256", secret).update(`vera-lookup.dtrms.${t}.${q}`).digest("hex")}`;
const encode = (payload) => Buffer.from(JSON.stringify(payload)).toString("base64url");
const payload = (lookup, user, { level = "records", args = {}, nonce = crypto.randomBytes(18).toString("base64url") } = {}) =>
  ({ v: 1, lookup, args, user: String(user._id), level, nonce });
const ask = (lookup, user, opts = {}) => {
  const q = encode(payload(lookup, user, opts));
  return request(app).post("/api/vera-plugin/lookup").set("X-VERA-Lookup-Sig", sign(q, opts)).send({ q });
};

beforeAll(async () => {
  process.env.VERA_SIGNING_SECRET = SECRET;
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());

  const base = { password: "hashed", isVerified: true, approvalStatus: "approved" };
  [dev, viewer, dtrOnly, nobody, pending, demo] = await User.create([
    { ...base, name: "Dev", username: "dev", email: "dev@example.com", userType: "developer", isVerified: false },
    { ...base, name: "Viewer", username: "viewer", email: "v@example.com", userType: "co-admin", isAdmin: true, canViewDTR: true, canViewPayroll: true, canViewEmployees: true },
    { ...base, name: "DTR only", username: "dtronly", email: "d@example.com", userType: "co-admin", isAdmin: true, canViewDTR: true },
    { ...base, name: "Nobody", username: "nobody", email: "n@example.com", userType: "co-admin", isAdmin: true },
    { ...base, name: "Pending", username: "pending", email: "p@example.com", userType: "administrator", isAdmin: true, approvalStatus: "pending" },
    { ...base, name: "Demo", username: "demo", email: "demo@example.com", userType: "administrator", isAdmin: true, isDemo: true },
  ]);

  [alice] = await Employee.create([
    { name: "Alpha, Alice", empId: "03-101", acNo: "101", empType: "Regular", division: "EMED", position: "Engineer II", emails: ["alice@example.com"] },
    { name: "Beta, Bob", empId: "03-102", acNo: "102", empType: "Regular", division: "EMED" },
    { name: "Gamma, Carol", empId: "03-103", acNo: "103", empType: "Contract of Service", division: "FAD" },
    { name: "Alpha, Albert", empId: "03-104", acNo: "104", empType: "Regular", division: "EMED" },
  ]);
  await EmployeeSalary.create({ employeeId: alice._id, salaryType: "Regular", leaveCredits: [{ type: "Vacation Leave", total: 15, used: 3, remaining: 12 }, { type: "Sick Leave", total: 15, used: 1, remaining: 14 }] });
  await LeaveOffset.create([
    { employeeId: alice._id, empId: "03-101", kind: "leave", leaveType: "Vacation Leave", date: new Date(`${TUE}T00:00:00+08:00`), status: "Approved" },
    { employeeId: alice._id, empId: "03-101", kind: "leave", leaveType: "Sick Leave", date: new Date("2026-03-09T00:00:00+08:00"), endDate: new Date("2026-03-10T00:00:00+08:00"), status: "Approved" },
  ]);
  await Settings.create({
    timekeeping: { standardStart: "08:00", gracePeriodMinutes: 0, requiredHoursPerDay: 10, workingDays: [1, 2, 3, 4, 5], flexiWindowStart: "07:00", flexiWindowEnd: "19:00", lunchStart: "12:00", lunchEnd: "13:00" },
  });
  // Enrolled (a scan in the last 6 months), then: Alice 25 minutes late on Monday and absent Tuesday (on leave);
  // Bob on time both days; Carol on time Monday, absent Tuesday; Albert on time both days.
  await DTRLog.insertMany([
    ...["101", "102", "103", "104"].map((n) => punch(n, "2026-03-02", "08:00")),
    ...day("101", MON, "08:25"),
    ...day("102", MON), ...day("102", TUE),
    ...day("103", MON),
    ...day("104", MON), ...day("104", TUE),
  ]);
  invalidateAttendanceSummary();
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

const RANGE = { startDate: MON, endDate: TUE };

describe("only VERA can ask", () => {
  it("refuses a request with no signature", async () => {
    const res = await request(app).post("/api/vera-plugin/lookup").send({ q: encode(payload("employee-summary", dev)) });
    expect(res.status).toBe(401);
  });
  it("refuses a signature made with another secret", async () => {
    const res = await ask("employee-summary", dev, { secret: "not-the-secret", args: { employee: "03-101" } });
    expect(res.status).toBe(401);
  });
  it("refuses an old signature", async () => {
    const res = await ask("employee-summary", dev, { t: Math.floor(Date.now() / 1000) - 600, args: { employee: "03-101" } });
    expect(res.status).toBe(401);
  });
  it("accepts each nonce once", async () => {
    const q = encode(payload("employee-summary", dev, { args: { employee: "03-101" } }));
    const sig = sign(q);
    const first = await request(app).post("/api/vera-plugin/lookup").set("X-VERA-Lookup-Sig", sig).send({ q });
    const again = await request(app).post("/api/vera-plugin/lookup").set("X-VERA-Lookup-Sig", sig).send({ q });
    expect(first.status).toBe(200);
    expect(again.status).toBe(401);
  });
  it("refuses a payload changed after signing", async () => {
    const q = encode(payload("employee-summary", dev, { args: { employee: "03-101" } }));
    const sig = sign(q);
    const forged = encode(payload("leave-credits", dev, { args: { employee: "03-101" } }));
    const res = await request(app).post("/api/vera-plugin/lookup").set("X-VERA-Lookup-Sig", sig).send({ q: forged });
    expect(res.status).toBe(401);
  });
  it("says so for a lookup it doesn't have", async () => {
    const res = await ask("salaries", dev);
    expect(res.status).toBe(404);
  });
});

describe("both sides must allow it", () => {
  it("refuses a records lookup at VERA's counts level", async () => {
    const res = await ask("employee-attendance", viewer, { level: "counts", args: { employee: "03-101", ...RANGE } });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("level");
  });
  it("refuses accounts DTRMS wouldn't let in: unknown, pending, demo", async () => {
    for (const u of [{ _id: new mongoose.Types.ObjectId() }, pending, demo]) {
      const res = await ask("attendance-summary", u, { level: "counts", args: RANGE });
      expect(res.status).toBe(403);
      expect(res.body.error).toBe("user");
    }
  });
  it("lets a developer in even when unverified, as DTRMS does", async () => {
    const res = await ask("employee-summary", dev, { args: { employee: "03-101" } });
    expect(res.status).toBe(200);
  });
  it("holds a co-admin to their own flags (isAdmin doesn't bypass for co-admins)", async () => {
    const res = await ask("attendance-summary", nobody, { level: "counts", args: RANGE });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("permission");
    const summary = await ask("employee-summary", dtrOnly, { args: { employee: "03-101" } });
    expect(summary.status).toBe(403);
    const att = await ask("employee-attendance", dtrOnly, { args: { employee: "03-101", ...RANGE } });
    expect(att.status).toBe(200);
  });
});

describe("the figures are DTRMS's own", () => {
  it("attendance summary at counts level: totals, and small groups hidden", async () => {
    const res = await ask("attendance-summary", viewer, { level: "counts", args: RANGE });
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.cutoff).toMatchObject({ start: MON, end: TUE });
    expect(d.totals.late).toBe(1);
    expect(d.days.find((x) => x.date === MON).late).toBe(1);
    const fad = d.byDivision.find((g) => g.division === "FAD");
    expect(fad.employees).toBe("fewer than 3");
    const emed = d.byDivision.find((g) => g.division === "EMED");
    expect(emed.employees).toBe(3);
    expect(JSON.stringify(d)).not.toMatch(/Alpha|Beta|Gamma/);
  });
  it("attendance summary at records level shows exact group sizes", async () => {
    const res = await ask("attendance-summary", viewer, { level: "records", args: RANGE });
    expect(res.body.data.byDivision.find((g) => g.division === "FAD").employees).toBe(1);
  });
  it("one employee's attendance: late minutes, absence and the leave filed for it", async () => {
    const res = await ask("employee-attendance", viewer, { args: { employee: "Alice Alpha", ...RANGE } });
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.employee).toMatchObject({ name: "Alpha, Alice", empId: "03-101" });
    expect(d.lateMinutes).toBe(25);
    expect(d.days.find((x) => x.date === MON)).toMatchObject({ status: "late", lateMinutes: 25 });
    expect(d.days.find((x) => x.date === TUE).status).toBe("absent");
    expect(d.leaves).toEqual([expect.objectContaining({ type: "Vacation Leave", from: TUE, to: TUE })]);
  });
  it("asks which one when a name matches several employees", async () => {
    const res = await ask("employee-summary", viewer, { args: { employee: "Alpha" } });
    expect(res.status).toBe(200);
    expect(res.body.data.matches.map((m) => m.empId).sort()).toEqual(["03-101", "03-104"]);
  });
  it("says when nobody matches", async () => {
    const res = await ask("employee-summary", viewer, { args: { employee: "Zeta Zed" } });
    expect(res.body.data.notFound).toMatch(/No employee/);
  });
  it("leave credits need payroll access; the leaves filed need DTR access", async () => {
    const full = await ask("leave-credits", viewer, { args: { employee: "03-101", year: 2026 } });
    expect(full.body.data.credits).toEqual([
      { type: "Vacation Leave", total: 15, used: 3, remaining: 12 },
      { type: "Sick Leave", total: 15, used: 1, remaining: 14 },
    ]);
    expect(full.body.data.filed.weekdaysByType).toEqual({ "Vacation Leave": 1, "Sick Leave": 2 });
    const part = await ask("leave-credits", dtrOnly, { args: { employee: "03-101", year: 2026 } });
    expect(part.body.data.credits).toBeUndefined();
    expect(part.body.data.creditsNote).toMatch(/payroll/);
    expect(part.body.data.filed).toBeDefined();
  });
  it("never returns emails or biometric numbers", async () => {
    const res = await ask("employee-summary", viewer, { args: { employee: "03-101" } });
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/@/);
    expect(res.body.data.employee.acNo).toBeUndefined();
  });
});
