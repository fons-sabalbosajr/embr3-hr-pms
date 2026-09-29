/**
 * PAYROLL API — authorization, validation and locked-payroll protection.
 *
 * These tests exercise the HTTP surface, not the arithmetic (see
 * payrollEngine.test.js for the Excel-to-system verification). The point is that
 * the SERVER enforces the rules regardless of what the UI allows: a normal user
 * must never be able to move payroll money through a direct API request.
 */
import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";
import jwt from "jsonwebtoken";

import app from "../app.js";
import User from "../models/User.js";
import Employee from "../models/Employee.js";
import EmployeeSalary from "../models/EmployeeSalary.js";
import PayrollComputation from "../models/PayrollComputation.js";
import Settings from "../models/Settings.js";
import DTRData from "../models/DTRData.js";
import DTRResolution from "../models/DTRResolution.js";
import LocalHoliday from "../models/LocalHoliday.js";
import DTRLog from "../models/DTRLog.js";
import Suspension from "../models/Suspension.js";
import EmployeeDeduction from "../models/EmployeeDeduction.js";
import DeductionType from "../models/DeductionType.js";
import LeaveOffset from "../models/LeaveOffset.js";
import AuditLog from "../models/AuditLog.js";

let mongoServer;
let developer;
let guest;
let coAdmin;
let devToken;
let guestToken;
let coAdminToken;
let employee;
let payroll;

const CUTOFF = {
  start: new Date("2026-06-01T00:00:00.000Z"),
  end: new Date("2026-06-15T23:59:59.999Z"),
  label: "June 1-15, 2026",
};

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  developer = await User.create({
    name: "Dev User",
    username: "devuser",
    email: "dev@example.com",
    password: "hashed",
    userType: "developer",
    canAccessDeveloper: true,
    canViewPayroll: true,
    canProcessPayroll: true,
  });
  guest = await User.create({
    name: "Guest User",
    username: "guestuser",
    email: "guest@example.com",
    password: "hashed",
    userType: "guest",
  });
  // An HR operator: allowed to read payroll, not to move money.
  coAdmin = await User.create({
    name: "Co-Admin User",
    username: "coadminuser",
    email: "coadmin@example.com",
    password: "hashed",
    userType: "co-admin",
    canViewPayroll: true,
  });
  devToken = jwt.sign({ id: developer._id }, process.env.JWT_SECRET);
  guestToken = jwt.sign({ id: guest._id }, process.env.JWT_SECRET);
  coAdminToken = jwt.sign({ id: coAdmin._id }, process.env.JWT_SECRET);

  employee = await Employee.create({
    name: "Catua, Marshalle Julluice V.",
    empId: "101",
    position: "Project Development Officer I",
  });
  await EmployeeSalary.create({
    employeeId: employee._id,
    salaryType: "Contract of Service",
    ratePerMonth: 24304,
  });

  payroll = await PayrollComputation.create({
    employeeId: employee._id,
    empId: "101",
    name: employee.name,
    position: employee.position,
    cutoff: CUTOFF,
    status: "calculated",
    monthlyRate: 24304,
    workingDaysPerMonth: 17,
    baseSalary: 12152,
    grossPay: 12152,
    lateMinutes: 51,
    lateDeduction: 121.52,
    absenceDeduction: 0,
    taxRatePercent: 3,
    taxAmount: 360.91,
    totalDeductions: 482.43,
    netPay: 11669.57,
  });
});

afterEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Employee.deleteMany({}),
    EmployeeSalary.deleteMany({}),
    PayrollComputation.deleteMany({}),
    Settings.deleteMany({}),
  ]);
});

const overrideUrl = (id) => `/api/payroll/computations/${id}/override`;

describe("payroll authorization", () => {
  it("rejects an unauthenticated request", async () => {
    const res = await request(app).get("/api/payroll/computations");
    expect(res.status).toBe(401);
  });

  it("rejects a normal user attempting to read payroll", async () => {
    const res = await request(app)
      .get("/api/payroll/computations")
      .set("Authorization", `Bearer ${guestToken}`);
    expect(res.status).toBe(403);
  });

  it("rejects a normal user attempting to override payroll money", async () => {
    const res = await request(app)
      .post(overrideUrl(payroll._id))
      .set("Authorization", `Bearer ${guestToken}`)
      .send({ field: "netPay", value: 999999, reason: "nice try" });
    expect(res.status).toBe(403);

    const fresh = await PayrollComputation.findById(payroll._id).lean();
    expect(fresh.netPay).toBe(11669.57);
    expect(fresh.overrides).toHaveLength(0);
  });

  it("rejects a normal user attempting to approve or lock payroll", async () => {
    for (const action of ["approve", "lock"]) {
      const res = await request(app)
        .post(`/api/payroll/computations/${payroll._id}/${action}`)
        .set("Authorization", `Bearer ${guestToken}`)
        .send({});
      expect(res.status).toBe(403);
    }
    const fresh = await PayrollComputation.findById(payroll._id).lean();
    expect(fresh.status).toBe("calculated");
  });

  // Payroll authorization is driven by the permission flags, not by the role
  // name: a co-admin with canViewPayroll reads payroll like any other operator.
  it("allows a co-admin with canViewPayroll to read payroll", async () => {
    for (const url of [
      "/api/payroll/computations",
      `/api/payroll/computations/${payroll._id}`,
      `/api/payroll/summary?cutoffStart=${CUTOFF.start.toISOString()}&cutoffEnd=${CUTOFF.end.toISOString()}`,
    ]) {
      const res = await request(app)
        .get(url)
        .set("Authorization", `Bearer ${coAdminToken}`);
      expect(res.status).toBe(200);
    }
  });

  it("rejects a co-admin without a processing permission from overriding payroll money", async () => {
    const res = await request(app)
      .post(overrideUrl(payroll._id))
      .set("Authorization", `Bearer ${coAdminToken}`)
      .send({ field: "netPay", value: 999999, reason: "read-only account" });
    expect(res.status).toBe(403);

    const fresh = await PayrollComputation.findById(payroll._id).lean();
    expect(fresh.netPay).toBe(11669.57);
  });

  // Legacy co-admins were migrated with isAdmin=true, so the blanket admin
  // bypass would hand them payroll the User Access switches never granted.
  it("does not let a co-admin's isAdmin flag bypass the payroll permissions", async () => {
    await User.findByIdAndUpdate(coAdmin._id, {
      isAdmin: true,
      canViewPayroll: false,
    });

    const read = await request(app)
      .get("/api/payroll/computations")
      .set("Authorization", `Bearer ${coAdminToken}`);
    expect(read.status).toBe(403);

    const write = await request(app)
      .post(overrideUrl(payroll._id))
      .set("Authorization", `Bearer ${coAdminToken}`)
      .send({ field: "netPay", value: 999999, reason: "admin flag, no payroll" });
    expect(write.status).toBe(403);
  });

  it("keeps the isAdmin bypass for an administrator", async () => {
    const administrator = await User.create({
      name: "Administrator User",
      username: "adminuser",
      email: "admin@example.com",
      password: "hashed",
      userType: "administrator",
      isAdmin: true,
    });
    const adminToken = jwt.sign({ id: administrator._id }, process.env.JWT_SECRET);

    const res = await request(app)
      .get("/api/payroll/computations")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
  });

  it("allows a co-admin with canProcessPayroll to override payroll money", async () => {
    await User.findByIdAndUpdate(coAdmin._id, { canProcessPayroll: true });

    const res = await request(app)
      .post(overrideUrl(payroll._id))
      .set("Authorization", `Bearer ${coAdminToken}`)
      .send({ field: "lateDeduction", value: 100, reason: "verified with HR" });
    expect(res.status).toBe(200);
  });

  it("allows an authorized user to list computations, with pagination", async () => {
    const res = await request(app)
      .get("/api/payroll/computations?pageSize=10")
      .set("Authorization", `Bearer ${devToken}`);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.pagination).toMatchObject({ page: 1, pageSize: 10, total: 1 });
    // The per-day breakdown is excluded unless asked for.
    expect(res.body.data[0].days).toBeUndefined();
  });
});

describe("override validation", () => {
  it("rejects an unknown payroll field", async () => {
    const res = await request(app)
      .post(overrideUrl(payroll._id))
      .set("Authorization", `Bearer ${devToken}`)
      // `grossPay` is derived and never overridable. This used to be `netPay`,
      // which is now overridable in its own right behind a settings switch —
      // see the final-total tests below.
      .send({ field: "grossPay", value: 1, reason: "not overridable" });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/not an overridable/i);
  });

  // The final total is the one override that replaces the computed answer
  // instead of feeding the computation, so it carries its own settings switch
  // rather than riding on `allowHrOverride`.
  it("refuses a final-total override while the setting is off", async () => {
    const res = await request(app)
      .post(overrideUrl(payroll._id))
      .set("Authorization", `Bearer ${devToken}`)
      .send({ field: "netPay", value: 10000, reason: "Manual figure" });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/switched off in payroll settings/i);

    const fresh = await PayrollComputation.findById(payroll._id).lean();
    expect(fresh.overrides).toHaveLength(0);
  });

  it("accepts a final-total override once the setting is on, and records the gap", async () => {
    const setFinalTotalAllowed = async (on) => {
      const s = await Settings.getSingleton();
      s.payroll = {
        ...(s.payroll?.toObject?.() || s.payroll || {}),
        allowFinalTotalOverride: on,
      };
      await s.save();
    };

    await setFinalTotalAllowed(true);
    try {
      const res = await request(app)
        .post(overrideUrl(payroll._id))
        .set("Authorization", `Bearer ${devToken}`)
        .send({ field: "netPay", value: 10000, reason: "Court-ordered figure" });
      expect(res.status).toBe(200);

      const fresh = await PayrollComputation.findById(payroll._id).lean();
      expect(fresh.netPay).toBe(10000);
      expect(fresh.finalTotalOverridden).toBe(true);

      // Asserted as relationships rather than absolute pesos: this record has
      // accumulated overrides from the tests above, so its computed figure is
      // not the one the suite started with. What must hold is that the machine's
      // own total is still there, that it is what the pipeline arrives at, and
      // that the gap to the typed figure is reported.
      expect(fresh.computedNetPay).toBeCloseTo(fresh.grossPay - fresh.totalDeductions, 2);
      expect(fresh.netPayAdjustment).toBeCloseTo(10000 - fresh.computedNetPay, 2);
      expect(fresh.netPayAdjustment).not.toBe(0);
    } finally {
      // Removed through the endpoint so the record is properly recomputed rather
      // than left with a stripped override array and stale money on it.
      await request(app)
        .delete(`${overrideUrl(payroll._id)}/netPay`)
        .set("Authorization", `Bearer ${devToken}`);
      await setFinalTotalAllowed(false);
    }
  });

  it("rejects a non-numeric value", async () => {
    const res = await request(app)
      .post(overrideUrl(payroll._id))
      .set("Authorization", `Bearer ${devToken}`)
      .send({ field: "lateDeduction", value: "abc", reason: "bad input" });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/numeric/i);
  });

  it("rejects a negative amount", async () => {
    const res = await request(app)
      .post(overrideUrl(payroll._id))
      .set("Authorization", `Bearer ${devToken}`)
      .send({ field: "lateDeduction", value: -100, reason: "negative" });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/less than/i);
  });

  it("rejects a missing reason while a reason is required", async () => {
    const res = await request(app)
      .post(overrideUrl(payroll._id))
      .set("Authorization", `Bearer ${devToken}`)
      .send({ field: "lateDeduction", value: 100 });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/reason is required/i);
  });

  it("rejects an override when HR overrides are disabled in settings", async () => {
    await Settings.findOneAndUpdate(
      { singleton: "singleton" },
      { $set: { "payroll.allowHrOverride": false } },
      { upsert: true, new: true }
    );
    const res = await request(app)
      .post(overrideUrl(payroll._id))
      .set("Authorization", `Bearer ${devToken}`)
      .send({ field: "lateDeduction", value: 100, reason: "should be blocked" });
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/disabled/i);
  });

  it("rejects an invalid payroll record id", async () => {
    const res = await request(app)
      .post(overrideUrl("not-an-id"))
      .set("Authorization", `Bearer ${devToken}`)
      .send({ field: "lateDeduction", value: 100, reason: "bad id" });
    expect(res.status).toBe(400);
  });

  it("returns 404 for a payroll record that does not exist", async () => {
    const res = await request(app)
      .post(overrideUrl(new mongoose.Types.ObjectId()))
      .set("Authorization", `Bearer ${devToken}`)
      .send({ field: "lateDeduction", value: 100, reason: "missing" });
    expect(res.status).toBe(404);
  });
});

describe("override lifecycle", () => {
  it("applies an override, preserves the system value and re-derives net pay", async () => {
    const res = await request(app)
      .post(overrideUrl(payroll._id))
      .set("Authorization", `Bearer ${devToken}`)
      .send({ field: "lateDeduction", value: 100, reason: "Approved adjustment" });

    expect(res.status).toBe(200);
    const doc = res.body.data;
    expect(doc.status).toBe("adjusted");
    expect(doc.overrides).toHaveLength(1);

    const o = doc.overrides[0];
    expect(o.field).toBe("lateDeduction");
    expect(o.overrideValue).toBe(100);
    expect(o.finalValue).toBe(100);
    expect(o.reason).toBe("Approved adjustment");
    expect(o.changedByName).toBe("Dev User");
    // The machine figure is never destroyed.
    expect(o.systemValue).not.toBeNull();
    expect(doc.systemComputed).toBeTruthy();
    expect(doc.lateDeduction).toBe(100);
    // Tax follows the overridden deduction rather than the stored value.
    expect(doc.netPay).toBeCloseTo(doc.grossPay - doc.totalDeductions, 2);
    // An override is recorded in the append-only history.
    expect(doc.history.some((h) => h.action === "override:set")).toBe(true);
  });

  it("removing the override restores the system computation", async () => {
    await request(app)
      .post(overrideUrl(payroll._id))
      .set("Authorization", `Bearer ${devToken}`)
      .send({ field: "lateDeduction", value: 100, reason: "Approved adjustment" });

    const res = await request(app)
      .delete(`${overrideUrl(payroll._id)}/lateDeduction`)
      .set("Authorization", `Bearer ${devToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.overrides).toHaveLength(0);
    expect(res.body.data.status).toBe("calculated");
    expect(res.body.data.history.some((h) => h.action === "override:cleared")).toBe(true);
  });

  it("returns 404 when clearing an override that is not set", async () => {
    const res = await request(app)
      .delete(`${overrideUrl(payroll._id)}/taxAmount`)
      .set("Authorization", `Bearer ${devToken}`);
    expect(res.status).toBe(404);
  });

  it("surfaces the override in the override report", async () => {
    await request(app)
      .post(overrideUrl(payroll._id))
      .set("Authorization", `Bearer ${devToken}`)
      .send({ field: "lateDeduction", value: 100, reason: "Approved adjustment" });

    const res = await request(app)
      .get("/api/payroll/overrides")
      .set("Authorization", `Bearer ${devToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({
      name: employee.name,
      field: "lateDeduction",
      overrideValue: 100,
      reason: "Approved adjustment",
      changedByName: "Dev User",
    });
  });
});

describe("payroll lifecycle states", () => {
  const post = (action, body = {}) =>
    request(app)
      .post(`/api/payroll/computations/${payroll._id}/${action}`)
      .set("Authorization", `Bearer ${devToken}`)
      .send(body);

  it("walks calculated -> under_review -> approved -> locked", async () => {
    let res = await post("review");
    expect(res.body.updated[0].status).toBe("under_review");

    res = await post("approve", { reason: "Verified against the DTR" });
    expect(res.body.updated[0].status).toBe("approved");
    let doc = await PayrollComputation.findById(payroll._id).lean();
    expect(doc.approvedByName).toBe("Dev User");
    expect(doc.approvedAt).toBeTruthy();

    res = await post("lock");
    expect(res.body.updated[0].status).toBe("locked");
    doc = await PayrollComputation.findById(payroll._id).lean();
    expect(doc.lockedByName).toBe("Dev User");
    expect(doc.history.map((h) => h.action)).toEqual(
      expect.arrayContaining(["review", "approve", "lock"])
    );
  });

  it("refuses to lock a payroll that was never approved", async () => {
    const res = await post("lock");
    expect(res.body.updated).toHaveLength(0);
    expect(res.body.rejected[0].reason).toMatch(/Cannot lock/i);
  });

  it("refuses an override on a locked payroll", async () => {
    await post("approve");
    await post("lock");

    const res = await request(app)
      .post(overrideUrl(payroll._id))
      .set("Authorization", `Bearer ${devToken}`)
      .send({ field: "lateDeduction", value: 100, reason: "too late" });

    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/locked/i);
    const doc = await PayrollComputation.findById(payroll._id).lean();
    expect(doc.overrides).toHaveLength(0);
  });

  it("refuses an override on an approved payroll", async () => {
    await post("approve");
    const res = await request(app)
      .post(overrideUrl(payroll._id))
      .set("Authorization", `Bearer ${devToken}`)
      .send({ field: "lateDeduction", value: 100, reason: "after approval" });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/approved/i);
  });

  it("refuses to delete a locked payroll record", async () => {
    await post("approve");
    await post("lock");
    const res = await request(app)
      .delete(`/api/payroll/computations/${payroll._id}`)
      .set("Authorization", `Bearer ${devToken}`);
    expect(res.status).toBe(409);
    expect(await PayrollComputation.countDocuments({})).toBe(1);
  });

  it("requires a reason to unlock a locked payroll", async () => {
    await post("approve");
    await post("lock");
    let res = await post("unlock");
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/requires a reason/i);

    res = await post("unlock", { reason: "Corrected DTR received from the section" });
    expect(res.status).toBe(200);
    expect(res.body.updated[0].status).toBe("approved");
  });

  it("reopening an approved payroll clears the approval", async () => {
    await post("approve");
    const res = await post("reopen", { reason: "Late DTR correction" });
    expect(res.body.updated[0].status).toBe("calculated");
    const doc = await PayrollComputation.findById(payroll._id).lean();
    expect(doc.approvedBy).toBeFalsy();
  });

  it("a recalculation leaves a locked record untouched", async () => {
    await post("approve");
    await post("lock");
    const before = await PayrollComputation.findById(payroll._id).lean();

    const res = await request(app)
      .post("/api/payroll/save")
      .set("Authorization", `Bearer ${devToken}`)
      .send({
        cutoffStart: CUTOFF.start.toISOString(),
        cutoffEnd: CUTOFF.end.toISOString(),
      });

    expect(res.status).toBe(200);
    expect(res.body.protected).toHaveLength(1);
    expect(res.body.protected[0].status).toBe("locked");

    const after = await PayrollComputation.findById(payroll._id).lean();
    expect(after.netPay).toBe(before.netPay);
    expect(after.status).toBe("locked");
  });
});

describe("payroll settings validation", () => {
  it("rejects an invalid salary computation method", async () => {
    const res = await request(app)
      .put("/api/settings")
      .set("Authorization", `Bearer ${devToken}`)
      .send({ payroll: { salaryComputationMethod: "made-up" } });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/salaryComputationMethod/);
  });

  it("rejects an out-of-range tax rate", async () => {
    const res = await request(app)
      .put("/api/settings")
      .set("Authorization", `Bearer ${devToken}`)
      .send({ payroll: { taxRatePercent: 250 } });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/taxRatePercent/);
  });

  it("rejects an invalid day-status treatment", async () => {
    const res = await request(app)
      .put("/api/settings")
      .set("Authorization", `Bearer ${devToken}`)
      .send({ payroll: { dayStatusHandling: { cto: "sometimes" } } });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/dayStatusHandling\.cto/);
  });

  it("accepts a valid partial patch without dropping the other rules", async () => {
    await request(app)
      .put("/api/settings")
      .set("Authorization", `Bearer ${devToken}`)
      .send({ payroll: { premiumEnabled: true, premiumRatePercent: 20 } })
      .expect(200);

    const res = await request(app)
      .put("/api/settings")
      .set("Authorization", `Bearer ${devToken}`)
      .send({ payroll: { taxRatePercent: 5 } })
      .expect(200);

    expect(res.body.payroll.taxRatePercent).toBe(5);
    // The earlier premium settings survive the partial patch.
    expect(res.body.payroll.premiumEnabled).toBe(true);
    expect(res.body.payroll.premiumRatePercent).toBe(20);
  });
});

describe("payroll computation endpoints", () => {
  it("requires a valid cut-off for a preview", async () => {
    const res = await request(app)
      .post("/api/payroll/preview")
      .set("Authorization", `Bearer ${devToken}`)
      .send({});
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/cut-off/i);
  });

  it("computes a preview and returns rules, totals and exceptions", async () => {
    const res = await request(app)
      .post("/api/payroll/preview")
      .set("Authorization", `Bearer ${devToken}`)
      .send({
        cutoffStart: CUTOFF.start.toISOString(),
        cutoffEnd: CUTOFF.end.toISOString(),
      });

    expect(res.status).toBe(200);
    expect(res.body.rows).toHaveLength(1);
    expect(res.body.meta.payrollRules).toBeTruthy();
    expect(res.body.meta.totals).toBeTruthy();
    expect(Array.isArray(res.body.meta.exceptions)).toBe(true);

    // Cut-off salary is monthly / 2 for a semi-monthly period.
    expect(res.body.rows[0].baseSalary).toBe(12152);
  });

  it("flags an employee with no encoded salary instead of paying them zero", async () => {
    const other = await Employee.create({ name: "No Salary, Employee", empId: "999" });
    const res = await request(app)
      .post("/api/payroll/preview")
      .set("Authorization", `Bearer ${devToken}`)
      .send({
        cutoffStart: CUTOFF.start.toISOString(),
        cutoffEnd: CUTOFF.end.toISOString(),
        employeeIds: [String(other._id)],
      });

    expect(res.status).toBe(200);
    const row = res.body.rows[0];
    expect(row.disabled).toBe(true);
    expect(row.netPay).toBeNull();
    expect(res.body.meta.exceptions[0].code).toBe("MISSING_SALARY_RATE");
  });

  it("reports the payroll summary for a saved period", async () => {
    const res = await request(app)
      .get("/api/payroll/summary")
      .query({
        cutoffStart: CUTOFF.start.toISOString(),
        cutoffEnd: CUTOFF.end.toISOString(),
      })
      .set("Authorization", `Bearer ${devToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.employees).toBe(1);
    expect(res.body.data.netPay).toBeCloseTo(11669.57, 2);
    expect(res.body.data.byStatus).toMatchObject({ calculated: 1 });
  });

  it("requires a period for the payroll summary", async () => {
    const res = await request(app)
      .get("/api/payroll/summary")
      .set("Authorization", `Bearer ${devToken}`);
    expect(res.status).toBe(400);
  });

  it("builds the salary-equivalence report with per-fund totals", async () => {
    const res = await request(app)
      .get("/api/payroll/salary-equivalence")
      .set("Authorization", `Bearer ${devToken}`);

    expect(res.status).toBe(200);
    expect(res.body.rule).toBe("higher");
    expect(res.body.data[0].currentSalary).toBe(24304);
    expect(res.body.data[0].currentAnnualSalary).toBe(291648); // 24,304 x 12
    expect(res.body.data[0].equivalentSalary).toBe(24304);
    // No salary-table rate is encoded, so the gap is reported rather than hidden.
    expect(res.body.data[0].dataGap).toBeTruthy();
    expect(res.body.perFund).toHaveLength(1);
  });

  it("builds the premium report from saved cut-offs", async () => {
    await Settings.findOneAndUpdate(
      { singleton: "singleton" },
      { $set: { "payroll.premiumEnabled": true, "payroll.premiumRatePercent": 20 } },
      { upsert: true }
    );
    const res = await request(app)
      .get("/api/payroll/premium")
      .query({ year: 2026 })
      .set("Authorization", `Bearer ${devToken}`);

    expect(res.status).toBe(200);
    expect(res.body.enabled).toBe(true);
    expect(res.body.data[0].accumulatedPay).toBeCloseTo(11669.57, 2);
    expect(res.body.data[0].premium).toBeCloseTo(2333.91, 2);
  });
});

describe("DTR integration — HR day markers reach payroll", () => {
  let dtrData;

  beforeEach(async () => {
    dtrData = await DTRData.create({
      DTR_Record_Name: "June 1-15, 2026",
      DTR_Cut_Off: { start: CUTOFF.start, end: CUTOFF.end },
    });
  });

  afterEach(async () => {
    await Promise.all([DTRData.deleteMany({}), DTRResolution.deleteMany({})]);
  });

  const preview = () =>
    request(app)
      .post("/api/payroll/preview")
      .set("Authorization", `Bearer ${devToken}`)
      .send({ dtrDataId: String(dtrData._id) });

  /** A resolved DTR day carrying only a status marker (no punches). */
  const markDay = (dateKey, workStatus) =>
    DTRResolution.create({
      empId: "101",
      recordId: dtrData._id,
      dateKey,
      workStatus,
      source: "manual",
      blank: true,
    });

  it("resolves the cut-off from the DTR record", async () => {
    const res = await preview();
    expect(res.status).toBe(200);
    expect(res.body.meta.cutoff.label).toBe("June 1-15, 2026");
    expect(res.body.rows).toHaveLength(1);
  });

  it("a day marked CTO is paid, not deducted as an absence", async () => {
    const before = await preview();
    // With no biometric data every working day is an absence.
    expect(before.body.rows[0].absentDays).toBeGreaterThan(0);
    const absentBefore = before.body.rows[0].absentDays;

    await markDay("2026-06-01", "CTO");
    const after = await preview();
    const row = after.body.rows[0];

    expect(row.ctoDays).toBe(1);
    expect(row.absentDays).toBe(absentBefore - 1);
    expect(row.days.find((d) => d.date === "2026-06-01")).toMatchObject({
      type: "cto",
      status: "cto",
      statusRaw: "CTO",
      deductionMinutes: 0,
    });
  });

  it("a day marked RSO is paid", async () => {
    await markDay("2026-06-02", "RSO No. 2026-114");
    const row = (await preview()).body.rows[0];
    expect(row.rsoDays).toBe(1);
    expect(row.days.find((d) => d.date === "2026-06-02").status).toBe("rso");
  });

  it("a day marked ABSENT is deducted a full day", async () => {
    await markDay("2026-06-03", "ABSENT");
    const row = (await preview()).body.rows[0];
    const day = row.days.find((d) => d.date === "2026-06-03");
    expect(day.type).toBe("absent");
    expect(day.deductionMinutes).toBe(row.requiredMinutesPerDay);
  });

  it("a marker on a rest day does not create a paid working day", async () => {
    // 2026-06-06 is a Saturday.
    await markDay("2026-06-06", "CTO");
    const row = (await preview()).body.rows[0];
    expect(row.days.find((d) => d.date === "2026-06-06").type).toBe("restDay");
    expect(row.ctoDays).toBe(0);
  });

  it("the day-status treatment follows Payroll Settings", async () => {
    await markDay("2026-06-01", "CTO");
    await Settings.findOneAndUpdate(
      { singleton: "singleton" },
      { $set: { "payroll.dayStatusHandling.cto": "unpaid" } },
      { upsert: true }
    );
    const row = (await preview()).body.rows[0];
    const day = row.days.find((d) => d.date === "2026-06-01");
    expect(day.type).toBe("absent");
    expect(day.deductionMinutes).toBe(row.requiredMinutesPerDay);
  });
});

describe("holiday & suspension calendars reach payroll", () => {
  const MON = new Date("2026-06-01T00:00:00.000+08:00"); // Monday
  const TUE = new Date("2026-06-02T00:00:00.000+08:00");
  const SAT = new Date("2026-06-06T00:00:00.000+08:00"); // Saturday

  afterEach(async () => {
    await Promise.all([LocalHoliday.deleteMany({}), Suspension.deleteMany({})]);
  });

  const preview = (extra = {}) =>
    request(app)
      .post("/api/payroll/preview")
      .set("Authorization", `Bearer ${devToken}`)
      .send({
        cutoffStart: CUTOFF.start.toISOString(),
        cutoffEnd: CUTOFF.end.toISOString(),
        ...extra,
      });

  const dayOf = (row, iso) => row.days.find((d) => d.date === iso);

  it("an encoded local holiday is paid and credits a full day", async () => {
    await LocalHoliday.create({ name: "Founding Anniversary", date: MON });
    const res = await preview();
    const row = res.body.rows[0];
    const day = dayOf(row, "2026-06-01");

    expect(day.type).toBe("localHoliday");
    expect(day.excused).toBe(true);
    expect(day.label).toBe("Founding Anniversary");
    expect(day.renderedMinutes).toBe(row.requiredMinutesPerDay);
    expect(day.deductionMinutes).toBe(0);
    expect(row.holidayDays).toBe(1);
    expect(row.paidExcusedDays).toBe(1);
  });

  it("an encoded suspension of work is paid and credits a full day", async () => {
    await Suspension.create({
      title: "Typhoon Signal No. 2",
      date: MON,
      referenceType: "Memorandum",
      referenceNo: "2026-11",
    });
    const res = await preview();
    const row = res.body.rows[0];
    const day = dayOf(row, "2026-06-01");

    expect(day.type).toBe("suspension");
    expect(day.excused).toBe(true);
    // The official reference is preferred over the free-text title.
    expect(day.label).toBe("Memorandum No. 2026-11");
    expect(day.renderedMinutes).toBe(row.requiredMinutesPerDay);
    expect(day.deductionMinutes).toBe(0);
    expect(row.suspensionDays).toBe(1);
    expect(row.paidExcusedDays).toBe(1);
  });

  it("a holiday removes the absence it displaces", async () => {
    // No biometric data exists, so every working day is otherwise an absence.
    const before = (await preview()).body.rows[0];
    expect(before.absentDays).toBeGreaterThan(0);

    await LocalHoliday.create({ name: "Founding Anniversary", date: MON });
    const after = (await preview()).body.rows[0];

    expect(after.absentDays).toBe(before.absentDays - 1);
    expect(after.absenceDeduction).toBeLessThan(before.absenceDeduction);
    expect(after.holidayDays).toBe(1);
  });

  it("a multi-day suspension range is expanded across the period", async () => {
    await Suspension.create({
      title: "Extended work suspension",
      date: MON,
      endDate: TUE,
      referenceType: "Order",
      referenceNo: "9",
    });
    const row = (await preview()).body.rows[0];
    expect(row.suspensionDays).toBe(2);
    expect(dayOf(row, "2026-06-01").type).toBe("suspension");
    expect(dayOf(row, "2026-06-02").type).toBe("suspension");
  });

  it("an inactive suspension is ignored", async () => {
    await Suspension.create({ title: "Cancelled", date: MON, active: false });
    const row = (await preview()).body.rows[0];
    expect(row.suspensionDays).toBe(0);
    expect(dayOf(row, "2026-06-01").type).toBe("absent");
  });

  it("a suspension outranks a holiday declared on the same day", async () => {
    await LocalHoliday.create({ name: "Founding Anniversary", date: MON });
    await Suspension.create({
      title: "Typhoon",
      date: MON,
      referenceType: "Memorandum",
      referenceNo: "2026-11",
    });
    const row = (await preview()).body.rows[0];
    expect(dayOf(row, "2026-06-01").type).toBe("suspension");
    expect(row.suspensionDays).toBe(1);
    expect(row.holidayDays).toBe(0);
  });

  it("a national holiday supplied by the client calendar is honoured", async () => {
    const row = (
      await preview({
        nationalHolidays: [{ date: "2026-06-12", name: "Independence Day" }],
      })
    ).body.rows[0];
    const day = dayOf(row, "2026-06-12");
    expect(day.type).toBe("nationalHoliday");
    expect(day.label).toBe("Independence Day");
    expect(day.deductionMinutes).toBe(0);
    expect(day.renderedMinutes).toBe(row.requiredMinutesPerDay);
  });

  it("a holiday on a rest day changes nothing and does not inflate the count", async () => {
    await LocalHoliday.create({ name: "Weekend closure", date: SAT });
    const row = (await preview()).body.rows[0];
    const day = dayOf(row, "2026-06-06");
    expect(day.type).toBe("restDay");
    expect(day.deductionMinutes).toBe(0);
    expect(row.holidayDays).toBe(0);
    expect(row.paidExcusedDays).toBe(0);
  });

  it("returns the applied holidays and suspensions in meta for the UI panel", async () => {
    await LocalHoliday.create({ name: "Founding Anniversary", date: MON });
    await Suspension.create({
      title: "Typhoon",
      date: TUE,
      referenceType: "Memorandum",
      referenceNo: "2026-11",
    });
    const res = await preview({
      nationalHolidays: [{ date: "2026-06-12", name: "Independence Day" }],
    });

    const byDate = Object.fromEntries(
      res.body.meta.specialDays.map((d) => [d.date, d])
    );
    expect(byDate["2026-06-01"]).toMatchObject({ type: "localHoliday" });
    expect(byDate["2026-06-02"]).toMatchObject({ type: "suspension" });
    expect(byDate["2026-06-12"]).toMatchObject({
      type: "nationalHoliday",
      label: "Independence Day",
    });
  });

  it("holidays and suspensions never reduce the cut-off salary", async () => {
    await LocalHoliday.create({ name: "Founding Anniversary", date: MON });
    await Suspension.create({ title: "Typhoon", date: TUE });
    const row = (await preview()).body.rows[0];

    // Cut-off salary is the fixed half-month regardless of the closures.
    expect(row.baseSalary).toBe(12152);
    // Neither closure contributes a deduction.
    const closureDays = ["2026-06-01", "2026-06-02"].map((d) => dayOf(row, d));
    for (const d of closureDays) {
      expect(d.deductionMinutes).toBe(0);
      expect(d.deductionAmount).toBe(0);
    }
  });

  it("a holiday set to require attendance is deducted instead", async () => {
    await LocalHoliday.create({ name: "Founding Anniversary", date: MON });
    await Settings.findOneAndUpdate(
      { singleton: "singleton" },
      { $set: { "timekeeping.holidayHandling": "deducted" } },
      { upsert: true }
    );
    const row = (await preview()).body.rows[0];
    const day = dayOf(row, "2026-06-01");
    expect(day.type).toBe("localHoliday");
    expect(day.excused).toBe(false);
    expect(day.deductionMinutes).toBe(row.requiredMinutesPerDay);
  });
});

describe("Flash Fill and manual time records reach payroll", () => {
  let dtrData;

  beforeEach(async () => {
    dtrData = await DTRData.create({
      DTR_Record_Name: "June 1-15, 2026",
      DTR_Cut_Off: { start: CUTOFF.start, end: CUTOFF.end },
    });
  });

  afterEach(async () => {
    await Promise.all([DTRData.deleteMany({}), DTRResolution.deleteMany({}), DTRLog.deleteMany({})]);
  });

  const preview = () =>
    request(app)
      .post("/api/payroll/preview")
      .set("Authorization", `Bearer ${devToken}`)
      .send({ dtrDataId: String(dtrData._id) });

  const dayOf = (row, iso) => row.days.find((d) => d.date === iso);

  /** One raw biometric punch, as an uploaded DTRLog row. */
  const log = (iso, hm, state) =>
    DTRLog.create({
      "AC-No": "101",
      normalizedAcNo: "101",
      Name: "Catua, Marshalle Julluice V.",
      Time: new Date(`${iso}T${hm}:00.000+08:00`),
      State: state,
    });

  /** A saved resolution, as Flash Fill or a manual HR correction writes it. */
  const resolution = (iso, fields, source = "biometric") =>
    DTRResolution.create({
      empId: "101",
      recordId: dtrData._id,
      dateKey: iso,
      source,
      ...fields,
    });

  const FULL = {
    timeIn: "7:30 AM",
    breakOut: "12:00 PM",
    breakIn: "1:00 PM",
    timeOut: "6:30 PM",
  };

  it("a Flash Fill completes a day that has NO biometric scan", async () => {
    await resolution("2026-06-01", FULL);
    const row = (await preview()).body.rows[0];
    const day = dayOf(row, "2026-06-01");

    expect(day.timeIn).toBe("7:30 AM");
    expect(day.timeOut).toBe("6:30 PM");
    expect(day.presentPunches).toBe(4);
    expect(day.incomplete).toBe(false);
    expect(day.deductionMinutes).toBe(0);
    expect(day.dataSource).toBe("flashFill");
    expect(row.flashFilledDays).toBe(1);
  });

  it("a Flash Fill completes a day whose biometric scan is PARTIAL", async () => {
    // The regression this guards: Flash Fill exists to complete partial days, but
    // payroll used to ignore any non-manual resolution on a day that already had
    // a punch — so the day stayed incomplete and cost a full day's pay even
    // though the printed DTR form showed it complete.
    await log("2026-06-01", "07:30", "C/In"); // only a Time In was scanned
    const beforeFill = (await preview()).body.rows[0];
    const rawDay = dayOf(beforeFill, "2026-06-01");
    expect(rawDay.presentPunches).toBeLessThan(4);
    expect(rawDay.incomplete).toBe(true);
    expect(rawDay.deductionMinutes).toBe(beforeFill.requiredMinutesPerDay);

    await resolution("2026-06-01", FULL);
    const afterFill = (await preview()).body.rows[0];
    const day = dayOf(afterFill, "2026-06-01");

    expect(day.presentPunches).toBe(4);
    expect(day.incomplete).toBe(false);
    expect(day.deductionMinutes).toBe(0);
    expect(day.dataSource).toBe("flashFill");
    expect(afterFill.flashFilledDays).toBe(1);
    // The full-day deduction is gone.
    expect(afterFill.absenceDeduction).toBeLessThan(beforeFill.absenceDeduction);
    expect(afterFill.netPay).toBeGreaterThan(beforeFill.netPay);
  });

  it("a Flash Fill supplies only the missing punches and keeps the scanned ones", async () => {
    await log("2026-06-01", "08:15", "C/In"); // a real, late arrival
    // The fill only carries the punches the scan was missing.
    await resolution("2026-06-01", {
      breakOut: "12:00 PM",
      breakIn: "1:00 PM",
      timeOut: "6:30 PM",
    });
    const row = (await preview()).body.rows[0];
    const day = dayOf(row, "2026-06-01");

    // The scanned arrival is preserved — the fill must not overwrite it.
    expect(day.timeIn).toBe("8:15 AM");
    expect(day.breakOut).toBe("12:00 PM");
    expect(day.timeOut).toBe("6:30 PM");
    expect(day.presentPunches).toBe(4);
    // 08:15-12:00 (225) + 13:00-18:30 (330) = 555 rendered, 45 min short.
    expect(day.renderedMinutes).toBe(555);
    expect(day.deductionMinutes).toBe(45);
  });

  it("a manual HR correction overrides the scanned punch and is reported as manual", async () => {
    await log("2026-06-01", "09:20", "C/In");
    await resolution("2026-06-01", FULL, "manual");
    const row = (await preview()).body.rows[0];
    const day = dayOf(row, "2026-06-01");

    expect(day.timeIn).toBe("7:30 AM");
    expect(day.dataSource).toBe("manual");
    expect(row.manualDays).toBe(1);
    expect(row.flashFilledDays).toBe(0);
    expect(day.deductionMinutes).toBe(0);
  });

  it("a day with only a raw scan is reported as biometric", async () => {
    await log("2026-06-01", "07:30", "C/In");
    await log("2026-06-01", "12:00", "C/Out");
    await log("2026-06-01", "13:00", "C/In");
    await log("2026-06-01", "18:30", "C/Out");
    const row = (await preview()).body.rows[0];
    const day = dayOf(row, "2026-06-01");

    expect(day.presentPunches).toBe(4);
    expect(day.dataSource).toBe("biometric");
    expect(row.biometricDays).toBe(1);
    expect(row.flashFilledDays).toBe(0);
    expect(day.deductionMinutes).toBe(0);
  });

  it("a blank override clears the day, is reported, and raises an exception", async () => {
    await log("2026-06-01", "07:30", "C/In");
    await log("2026-06-01", "18:30", "C/Out");
    await DTRResolution.create({
      empId: "101",
      recordId: dtrData._id,
      dateKey: "2026-06-01",
      blank: true,
      source: "manual",
    });
    const row = (await preview()).body.rows[0];
    const day = dayOf(row, "2026-06-01");

    expect(day.timeIn).toBe("");
    expect(day.presentPunches).toBe(0);
    expect(day.dataSource).toBe("blank");
    expect(row.blankDays).toBe(1);
    // Deducted, but stated rather than left to be discovered in the net pay.
    expect(day.deductionMinutes).toBe(row.requiredMinutesPerDay);
    expect(row.exceptions.some((e) => e.code === "BLANK_DTR_DAYS")).toBe(true);
  });

  it("payroll agrees with the DTR form on a Flash-Filled day", async () => {
    // The generated DTR form reads the same resolutions through
    // GET /dtr-resolutions and merges them field-by-field. Both surfaces must
    // end up with the same four times.
    await log("2026-06-02", "07:30", "C/In");
    await resolution("2026-06-02", FULL);

    const formRes = await request(app)
      .get("/api/dtr-resolutions")
      .query({ empId: "101", recordId: String(dtrData._id) })
      .set("Authorization", `Bearer ${devToken}`);
    const formDay = formRes.body.data["2026-06-02"];
    expect(formDay).toBeTruthy();

    const day = dayOf((await preview()).body.rows[0], "2026-06-02");
    expect(day.timeIn).toBe(formDay.timeIn);
    expect(day.breakOut).toBe(formDay.breakOut);
    expect(day.breakIn).toBe(formDay.breakIn);
    expect(day.timeOut).toBe(formDay.timeOut);
  });

  it("a resolution on a rest day never counts as a pay-bearing filled day", async () => {
    await resolution("2026-06-06", FULL); // a Saturday
    const row = (await preview()).body.rows[0];
    expect(dayOf(row, "2026-06-06").type).toBe("restDay");
    expect(row.flashFilledDays).toBe(0);
  });

  it("a marked day carries its status alongside the fill", async () => {
    await DTRResolution.create({
      empId: "101",
      recordId: dtrData._id,
      dateKey: "2026-06-01",
      workStatus: "CTO",
      blank: true,
      source: "manual",
    });
    const row = (await preview()).body.rows[0];
    const day = dayOf(row, "2026-06-01");
    expect(day.status).toBe("cto");
    expect(day.type).toBe("cto");
    expect(day.deductionMinutes).toBe(0);
    // A paid marker is not an unpaid blank, so it must not raise the blank warning.
    expect(row.exceptions.some((e) => e.code === "BLANK_DTR_DAYS")).toBe(false);
  });
});

describe("deduction cut-off application", () => {
  /**
   * COS contributions and loans are commonly collected once a month. Applying
   * such a deduction to both cut-offs would take it twice, so each deduction
   * carries the cut-off it belongs to and payroll filters on the range.
   */
  const FIRST = {
    cutoffStart: "2026-06-01T00:00:00.000+08:00",
    cutoffEnd: "2026-06-15T23:59:59.000+08:00",
  };
  const SECOND = {
    cutoffStart: "2026-06-16T00:00:00.000+08:00",
    cutoffEnd: "2026-06-30T23:59:59.000+08:00",
  };
  const WHOLE_MONTH = {
    cutoffStart: "2026-06-01T00:00:00.000+08:00",
    cutoffEnd: "2026-06-30T23:59:59.000+08:00",
  };

  const preview = (range) =>
    request(app)
      .post("/api/payroll/preview")
      .set("Authorization", `Bearer ${devToken}`)
      .send(range);

  const deductionNames = (body) =>
    (body.rows[0].deductions || []).map((d) => d.name).sort();

  const addEmployeeDeduction = (name, cutoffApplication, amount = 500) =>
    EmployeeDeduction.create({
      employeeId: employee._id,
      empId: "101",
      employeeName: employee.name,
      employeeType: "Contract of Service",
      name,
      category: "Other",
      calculationType: "fixed",
      amount,
      cutoffApplication,
      active: true,
    });

  afterEach(async () => {
    await Promise.all([EmployeeDeduction.deleteMany({}), DeductionType.deleteMany({})]);
  });

  it("defaults to every cut-off", async () => {
    await addEmployeeDeduction("Union Dues", undefined, 100);
    for (const range of [FIRST, SECOND]) {
      const res = await preview(range);
      expect(deductionNames(res.body)).toContain("Union Dues");
      expect(res.body.rows[0].otherDeductions).toBe(100);
    }
  });

  it("a first-cut-off deduction is taken only on the 1st cut-off", async () => {
    await addEmployeeDeduction("SSS", "first", 750);

    const first = await preview(FIRST);
    expect(deductionNames(first.body)).toContain("SSS");
    expect(first.body.rows[0].otherDeductions).toBe(750);

    const second = await preview(SECOND);
    expect(deductionNames(second.body)).not.toContain("SSS");
    expect(second.body.rows[0].otherDeductions).toBe(0);
  });

  it("a second-cut-off deduction is taken only on the 2nd cut-off", async () => {
    await addEmployeeDeduction("Pag-IBIG Loan", "second", 1200);

    const first = await preview(FIRST);
    expect(deductionNames(first.body)).not.toContain("Pag-IBIG Loan");
    expect(first.body.rows[0].otherDeductions).toBe(0);

    const second = await preview(SECOND);
    expect(deductionNames(second.body)).toContain("Pag-IBIG Loan");
    expect(second.body.rows[0].otherDeductions).toBe(1200);
  });

  it("a once-a-month deduction is taken exactly once across the two cut-offs", async () => {
    // The whole point: the total collected over a month must equal the amount,
    // not twice the amount.
    await addEmployeeDeduction("PhilHealth", "second", 400);
    const first = await preview(FIRST);
    const second = await preview(SECOND);
    const collected =
      first.body.rows[0].otherDeductions + second.body.rows[0].otherDeductions;
    expect(collected).toBe(400);
  });

  it("a full-month range includes both cut-offs' deductions", async () => {
    await addEmployeeDeduction("SSS", "first", 750);
    await addEmployeeDeduction("Pag-IBIG", "second", 200);
    const res = await preview(WHOLE_MONTH);
    expect(deductionNames(res.body)).toEqual(["Pag-IBIG", "SSS"]);
    expect(res.body.rows[0].otherDeductions).toBe(950);
  });

  it("applies to the mandatory deduction catalog too", async () => {
    await DeductionType.create({
      name: "Provident Fund",
      type: "deduction",
      calculationType: "fixed",
      amount: 300,
      isDefault: true,
      enabled: true,
      applicableTo: "Both",
      cutoffApplication: "first",
    });

    const first = await preview(FIRST);
    expect(deductionNames(first.body)).toContain("Provident Fund");

    const second = await preview(SECOND);
    expect(deductionNames(second.body)).not.toContain("Provident Fund");
  });

  it("carries the setting through to the payroll breakdown", async () => {
    await addEmployeeDeduction("SSS", "first", 750);
    const res = await preview(FIRST);
    const sss = res.body.rows[0].deductions.find((d) => d.name === "SSS");
    expect(sss.cutoffApplication).toBe("first");
  });

  it("an employee's own figure replaces the catalog default of the same name, not adds to it", async () => {
    // The catalog says everyone pays 100 Pag-IBIG per cut-off; this employee
    // has a declared 50. Net pay must be short by 50, not by 150.
    await DeductionType.create({
      name: "Pag-IBIG",
      type: "deduction",
      calculationType: "fixed",
      amount: 100,
      isDefault: true,
      enabled: true,
      applicableTo: "Both",
    });
    await addEmployeeDeduction("pag-ibig", "every", 50); // case/spacing must not matter

    const res = await preview(FIRST);
    const names = (res.body.rows[0].deductions || []).map((d) => d.name);
    expect(names.filter((n) => /pag-?ibig/i.test(n))).toHaveLength(1);
    expect(res.body.rows[0].otherDeductions).toBe(50);
    const pagibig = res.body.rows[0].deductions.find((d) => /pag-?ibig/i.test(d.name));
    expect(pagibig.source).toBe("employee");
  });

  it("a catalog default still applies to employees without their own figure", async () => {
    await DeductionType.create({
      name: "Pag-IBIG",
      type: "deduction",
      calculationType: "fixed",
      amount: 100,
      isDefault: true,
      enabled: true,
      applicableTo: "Both",
    });
    await addEmployeeDeduction("SSS", "every", 500);

    const res = await preview(FIRST);
    expect(deductionNames(res.body)).toEqual(["Pag-IBIG", "SSS"]);
    expect(res.body.rows[0].otherDeductions).toBe(600);
  });

  it("rejects an invalid cut-off value rather than defaulting it", async () => {
    const res = await request(app)
      .post("/api/employee-deductions")
      .set("Authorization", `Bearer ${devToken}`)
      .send({
        employeeId: String(employee._id),
        name: "Bad Deduction",
        amount: 100,
        cutoffApplication: "third",
      });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/every, first or second/i);
  });
});

describe("leaves and offsets reach payroll", () => {
  const MON = new Date("2026-06-01T00:00:00.000+08:00"); // Monday
  const TUE = new Date("2026-06-02T00:00:00.000+08:00");
  const SAT = new Date("2026-06-06T00:00:00.000+08:00"); // Saturday

  afterEach(async () => {
    await LeaveOffset.deleteMany({});
  });

  const preview = () =>
    request(app)
      .post("/api/payroll/preview")
      .set("Authorization", `Bearer ${devToken}`)
      .send({
        cutoffStart: CUTOFF.start.toISOString(),
        cutoffEnd: CUTOFF.end.toISOString(),
      });

  const dayOf = (row, iso) => row.days.find((d) => d.date === iso);

  const file = (extra = {}) =>
    LeaveOffset.create({
      employeeId: employee._id,
      empId: "101",
      employeeName: employee.name,
      employeeType: "Contract of Service",
      kind: "leave",
      leaveType: "Vacation Leave",
      date: MON,
      status: "Approved",
      withPay: true,
      active: true,
      ...extra,
    });

  it("an approved paid leave is a paid day, not an absence", async () => {
    // Without the leave the day has no record at all -> full-day absence.
    const before = (await preview()).body.rows[0];
    expect(dayOf(before, "2026-06-01").type).toBe("absent");

    await file();
    const after = (await preview()).body.rows[0];
    const day = dayOf(after, "2026-06-01");

    expect(day.status).toBe("leave");
    expect(day.type).toBe("leave");
    expect(day.deductionMinutes).toBe(0);
    expect(day.renderedMinutes).toBe(after.requiredMinutesPerDay);
    expect(after.leaveDays).toBe(1);
    expect(after.absentDays).toBe(before.absentDays - 1);
    expect(after.netPay).toBeGreaterThan(before.netPay);
  });

  it("an approved offset is treated as CTO", async () => {
    await file({ kind: "offset", leaveType: "Compensatory Time Off (CTO)" });
    const row = (await preview()).body.rows[0];
    const day = dayOf(row, "2026-06-01");
    expect(day.status).toBe("cto");
    expect(day.type).toBe("cto");
    expect(row.ctoDays).toBe(1);
    expect(day.deductionMinutes).toBe(0);
  });

  it("a multi-day leave covers the whole range", async () => {
    await file({ endDate: TUE });
    const row = (await preview()).body.rows[0];
    expect(row.leaveDays).toBe(2);
    expect(dayOf(row, "2026-06-01").type).toBe("leave");
    expect(dayOf(row, "2026-06-02").type).toBe("leave");
  });

  test.each(["Pending", "Rejected", "Cancelled"])(
    "a %s filing changes no payroll figure",
    async (status) => {
      const before = (await preview()).body.rows[0];
      await file({ status });
      const after = (await preview()).body.rows[0];
      expect(after.leaveDays).toBe(0);
      expect(after.netPay).toBe(before.netPay);
      expect(dayOf(after, "2026-06-01").type).toBe("absent");
    }
  );

  it("an inactive record is ignored", async () => {
    await file({ active: false });
    const row = (await preview()).body.rows[0];
    expect(row.leaveDays).toBe(0);
  });

  it("an UNPAID leave is left to the ordinary absence rules", async () => {
    await file({ withPay: false });
    const row = (await preview()).body.rows[0];
    // Not marked as a paid day, so the day is deducted as it would be anyway.
    expect(row.leaveDays).toBe(0);
    expect(dayOf(row, "2026-06-01").type).toBe("absent");
  });

  it("a leave on a rest day changes nothing", async () => {
    await file({ date: SAT });
    const row = (await preview()).body.rows[0];
    expect(dayOf(row, "2026-06-06").type).toBe("restDay");
    expect(row.leaveDays).toBe(0);
  });

  it("an explicit DTR marker for the same day wins over the filed leave", async () => {
    const dtrData = await DTRData.create({
      DTR_Record_Name: "June 1-15, 2026",
      DTR_Cut_Off: { start: CUTOFF.start, end: CUTOFF.end },
    });
    await file(); // filed as Vacation Leave
    await DTRResolution.create({
      empId: "101",
      recordId: dtrData._id,
      dateKey: "2026-06-01",
      workStatus: "RSO",
      blank: true,
      source: "manual",
    });

    const row = (await preview()).body.rows[0];
    const day = dayOf(row, "2026-06-01");
    // The per-day HR action is the more specific record.
    expect(day.status).toBe("rso");
    expect(row.rsoDays).toBe(1);
    expect(row.leaveDays).toBe(0);

    await Promise.all([DTRData.deleteMany({}), DTRResolution.deleteMany({})]);
  });
});

describe("leave & offset API", () => {
  afterEach(async () => {
    await LeaveOffset.deleteMany({});
  });

  const post = (body, token = devToken) =>
    request(app).post("/api/leave-offsets").set("Authorization", `Bearer ${token}`).send(body);

  const valid = () => ({
    employeeId: String(employee._id),
    kind: "leave",
    leaveType: "Vacation Leave",
    date: "2026-06-01",
    status: "Approved",
  });

  it("requires a token", async () => {
    const res = await request(app).get("/api/leave-offsets");
    expect(res.status).toBe(401);
  });

  it("serves the type catalogue so the form cannot offer an invalid category", async () => {
    const res = await request(app)
      .get("/api/leave-offsets/catalog")
      .set("Authorization", `Bearer ${devToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.leaveTypes).toContain("Vacation Leave");
    expect(res.body.data.offsetTypes).toContain("Compensatory Time Off (CTO)");
    expect(res.body.data.statuses).toContain("Approved");
  });

  it("creates a record and denormalises the employee", async () => {
    const res = await post(valid());
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      empId: "101",
      employeeName: employee.name,
      kind: "leave",
      leaveType: "Vacation Leave",
      status: "Approved",
    });
    // Approving it records who and when.
    expect(res.body.data.approvedBy).toBe("Dev User");
    expect(res.body.data.approvedAt).toBeTruthy();
    // The day count is derived, not stored by the client.
    expect(res.body.data.dayCount).toBe(1);
  });

  it("computes the day count for a range and a half day", async () => {
    const range = await post({ ...valid(), endDate: "2026-06-03" });
    expect(range.body.data.dayCount).toBe(3);
    const half = await post({ ...valid(), date: "2026-06-08", halfDay: true });
    expect(half.body.data.dayCount).toBe(0.5);
  });

  it("rejects a category that does not belong to the chosen kind", async () => {
    const res = await post({ ...valid(), kind: "offset", leaveType: "Vacation Leave" });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/not a valid offset type/i);
  });

  it("rejects an end date before the start date", async () => {
    const res = await post({ ...valid(), date: "2026-06-10", endDate: "2026-06-02" });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/cannot be earlier/i);
  });

  it("rejects an unknown employee rather than orphaning the record", async () => {
    const res = await post({ ...valid(), employeeId: undefined, empId: "does-not-exist" });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/employee not found/i);
  });

  it("rejects an invalid status", async () => {
    const res = await post({ ...valid(), status: "Maybe" });
    expect(res.status).toBe(400);
  });

  it("filters by date range, kind and status", async () => {
    await post(valid());
    await post({ ...valid(), kind: "offset", leaveType: "Offset", date: "2026-07-01" });

    const june = await request(app)
      .get("/api/leave-offsets?start=2026-06-01&end=2026-06-15")
      .set("Authorization", `Bearer ${devToken}`);
    expect(june.body.data).toHaveLength(1);
    expect(june.body.data[0].leaveType).toBe("Vacation Leave");

    const offsets = await request(app)
      .get("/api/leave-offsets?kind=offset")
      .set("Authorization", `Bearer ${devToken}`);
    expect(offsets.body.data).toHaveLength(1);
    expect(offsets.body.data[0].kind).toBe("offset");
  });

  it("updates a record and validates the merged result", async () => {
    const created = await post(valid());
    const id = created.body.data._id;

    const ok = await request(app)
      .put(`/api/leave-offsets/${id}`)
      .set("Authorization", `Bearer ${devToken}`)
      .send({ endDate: "2026-06-03", notes: "Extended" });
    expect(ok.status).toBe(200);
    expect(ok.body.data.dayCount).toBe(3);

    // Switching kind without switching the category is caught on the MERGE, not
    // just on the fields that were sent.
    const bad = await request(app)
      .put(`/api/leave-offsets/${id}`)
      .set("Authorization", `Bearer ${devToken}`)
      .send({ kind: "offset" });
    expect(bad.status).toBe(400);
  });

  it("records the approver when a pending filing is approved", async () => {
    const created = await post({ ...valid(), status: "Pending" });
    expect(created.body.data.approvedAt).toBeFalsy();

    const res = await request(app)
      .put(`/api/leave-offsets/${created.body.data._id}`)
      .set("Authorization", `Bearer ${devToken}`)
      .send({ status: "Approved" });
    expect(res.body.data.approvedBy).toBe("Dev User");
    expect(res.body.data.approvedAt).toBeTruthy();
  });

  it("deletes a record and audits it", async () => {
    const created = await post(valid());
    const res = await request(app)
      .delete(`/api/leave-offsets/${created.body.data._id}`)
      .set("Authorization", `Bearer ${devToken}`);
    expect(res.status).toBe(200);
    expect(await LeaveOffset.countDocuments({})).toBe(0);
    const audit = await AuditLog.findOne({ action: "leaveOffset:deleted" }).lean();
    expect(audit).toBeTruthy();
  });

  it("returns 404 for a record that does not exist", async () => {
    const res = await request(app)
      .put(`/api/leave-offsets/${new mongoose.Types.ObjectId()}`)
      .set("Authorization", `Bearer ${devToken}`)
      .send({ notes: "x" });
    expect(res.status).toBe(404);
  });

  it("rejects an upload with no file", async () => {
    const res = await request(app)
      .post("/api/leave-offsets/upload")
      .set("Authorization", `Bearer ${devToken}`);
    expect([400, 503]).toContain(res.status);
  });
});

// ───────────────────────────────────────────────────────────────────────────────
// SALARY CHANGES REACH SAVED PAYROLL
// ───────────────────────────────────────────────────────────────────────────────
// Payroll PREVIEW always read the live salary, so it was already correct. A
// SAVED computation is a stored result and did not move when HR corrected a
// rate, so Salary Information and Payroll Management showed different money for
// the same employee and period with nothing on screen explaining why.
//
// The boundary is the payroll lifecycle: unlocked records are recomputed;
// approved and locked ones are flagged, never rewritten.
describe("a salary change updates saved payroll", () => {
  const putSalary = async (body, token = devToken) => {
    const salaryDoc = await EmployeeSalary.findOne({ employeeId: employee._id });
    return request(app)
      .put(`/api/employee-salaries/${salaryDoc._id}`)
      .set("Authorization", `Bearer ${token}`)
      .send(body);
  };

  /**
   * The fixture already stores one calculated PayrollComputation for this
   * employee and cut-off — exactly the situation the sync exists for.
   */
  const stored = () => PayrollComputation.findById(payroll._id);

  it("recomputes an unlocked record so payroll follows the new rate", async () => {
    const before = await stored();
    expect(before.status).toBe("calculated");
    const oldRate = before.monthlyRate;
    expect(oldRate).toBeGreaterThan(0);

    const res = await putSalary({ ratePerMonth: oldRate * 2 });
    expect(res.status).toBe(200);

    const after = await stored();
    // The saved record moved with the salary — this is the whole point.
    expect(after.monthlyRate).toBeCloseTo(oldRate * 2, 2);
    // The cut-off salary follows too, which is what actually reaches the payslip.
    expect(after.baseSalary).toBeCloseTo(before.baseSalary * 2, 0);
    expect(after.salaryStale?.isStale).toBeFalsy();

    // NOTE: netPay is deliberately not asserted to increase here. This fixture
    // has no biometric data for the cut-off, so the employee is fully absent and
    // the absence deduction scales with the rate alongside the base salary —
    // doubling the rate doubles both sides. The engine reports that as an
    // exception rather than quietly paying zero, which is the behaviour worth
    // pinning.
    expect(after.exceptions.some((e) => e.code === "NEGATIVE_NET_PAY")).toBe(true);

    // The snapshot now describes what the record was actually computed from.
    expect(after.salarySnapshot.ratePerMonth).toBeCloseTo(oldRate * 2, 2);

    // And the caller is told, rather than the change happening silently.
    expect(res.body.payrollSync).toMatch(/1 saved payroll record recomputed/i);
  });

  it("records the recomputation in the record's history", async () => {
    await putSalary({ ratePerMonth: 40000 });
    const after = await stored();
    const entry = after.history.find((h) => h.action === "recompute:salary-change");
    expect(entry).toBeTruthy();
    expect(entry.reason).toMatch(/Monthly rate changed from .* to 40000/);
    expect(entry.performedByName).toBe("Dev User");
  });

  test.each(["approved", "locked"])(
    "never rewrites a %s record — it flags it instead",
    async (status) => {
      const doc = await stored();
      const oldRate = doc.monthlyRate;
      const oldNet = doc.netPay;
      await PayrollComputation.updateOne({ _id: doc._id }, { $set: { status } });

      const res = await putSalary({ ratePerMonth: oldRate * 3 });
      expect(res.status).toBe(200);

      const after = await stored();
      // Untouched: silently changing a figure somebody signed would destroy the
      // audit trail the lifecycle exists to protect.
      expect(after.status).toBe(status);
      expect(after.monthlyRate).toBeCloseTo(oldRate, 2);
      expect(after.netPay).toBeCloseTo(oldNet, 2);

      // But it is not silent — the record says the salary moved underneath it.
      expect(after.salaryStale.isStale).toBe(true);
      expect(after.salaryStale.computedWithRate).toBeCloseTo(oldRate, 2);
      expect(after.salaryStale.currentRate).toBeCloseTo(oldRate * 3, 2);
      expect(after.salaryStale.changedByName).toBe("Dev User");
      expect(res.body.payrollSync).toMatch(/flagged for review/i);
    }
  );

  it("does not flag an approved record when the RATE did not change", async () => {
    const doc = await stored();
    await PayrollComputation.updateOne({ _id: doc._id }, { $set: { status: "approved" } });

    // An unrelated edit: a TIN, not money. Flagging here would train HR to
    // ignore the flag.
    const res = await putSalary({ tin: "123-456-789" });
    expect(res.status).toBe(200);

    const after = await stored();
    expect(after.salaryStale?.isStale).toBeFalsy();
    expect(res.body.payrollSync).toBeUndefined();
  });

  it("surfaces the stale flag on the payroll preview row", async () => {
    const doc = await stored();
    await PayrollComputation.updateOne({ _id: doc._id }, { $set: { status: "locked" } });
    await putSalary({ ratePerMonth: doc.monthlyRate * 2 });

    const res = await request(app)
      .post("/api/payroll/preview")
      .set("Authorization", `Bearer ${devToken}`)
      .send({
        cutoffStart: CUTOFF.start.toISOString(),
        cutoffEnd: CUTOFF.end.toISOString(),
      });
    const row = res.body.rows[0];
    expect(row.salaryStale).toBeTruthy();
    expect(row.salaryStale.currentRate).toBeCloseTo(doc.monthlyRate * 2, 2);
  });

  it("has no stale flag on a row whose salary never moved", async () => {
    const res = await request(app)
      .post("/api/payroll/preview")
      .set("Authorization", `Bearer ${devToken}`)
      .send({
        cutoffStart: CUTOFF.start.toISOString(),
        cutoffEnd: CUTOFF.end.toISOString(),
      });
    expect(res.body.rows[0].salaryStale).toBeNull();
  });

  it("clears the stale flag once the record is recomputed", async () => {
    const doc = await stored();
    const baseRate = doc.monthlyRate;
    await PayrollComputation.updateOne({ _id: doc._id }, { $set: { status: "approved" } });
    await putSalary({ ratePerMonth: baseRate * 2 });
    expect((await stored()).salaryStale.isStale).toBe(true);

    // Reopening the period returns it to an unlocked state; the next salary
    // change then recomputes it and the flag goes.
    await PayrollComputation.updateOne({ _id: doc._id }, { $set: { status: "calculated" } });
    await putSalary({ ratePerMonth: baseRate * 3 });

    const after = await stored();
    expect(after.salaryStale?.isStale).toBeFalsy();
    expect(after.monthlyRate).toBeCloseTo(baseRate * 3, 2);
  });

  it("saves the salary even when payroll cannot be recomputed", async () => {
    // A stored record the engine chokes on must not be able to block a valid
    // salary edit — the edit the user asked for was correct.
    await PayrollComputation.updateOne(
      { _id: payroll._id },
      { $unset: { "cutoff.start": "", "cutoff.end": "" } }
    );

    const res = await putSalary({ ratePerMonth: 51000 });
    expect(res.status).toBe(200);
    const salaryNow = await EmployeeSalary.findOne({ employeeId: employee._id });
    expect(salaryNow.ratePerMonth).toBe(51000);
  });

  it("is refused for a user without payroll permission", async () => {
    const res = await putSalary({ ratePerMonth: 90000 }, guestToken);
    expect(res.status).toBe(403);
    // And nothing was recomputed on the back of a rejected request.
    const after = await stored();
    expect(after.monthlyRate).toBeCloseTo(payroll.monthlyRate, 2);
  });
});
