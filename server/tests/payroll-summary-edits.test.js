/**
 * Payroll Summary edits — remarks, the employee's deductions, and day markers.
 *
 * Every edit in the Payroll Summary modal writes to a SOURCE record and the
 * payroll engine recomputes from it. These tests pin the server half: who may
 * write, what is written, and that a recompute never wipes HR's input.
 */
import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";
import jwt from "jsonwebtoken";

import app from "../app.js";
import User from "../models/User.js";
import Employee from "../models/Employee.js";
import EmployeeSalary from "../models/EmployeeSalary.js";
import EmployeeDeduction from "../models/EmployeeDeduction.js";
import PayrollComputation from "../models/PayrollComputation.js";
import DTRData from "../models/DTRData.js";
import DTRResolution from "../models/DTRResolution.js";
import Settings from "../models/Settings.js";

let mongoServer;
let hr;
let viewer;
let hrToken;
let viewerToken;
let employee;
let payroll;
let record;

const CUTOFF = {
  start: new Date("2026-06-01T00:00:00.000Z"),
  end: new Date("2026-06-15T23:59:59.999Z"),
  label: "June 1-15, 2026",
};

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  hr = await User.create({
    name: "HR User",
    username: "hruser",
    email: "hr@example.com",
    password: "hashed",
    userType: "co-admin",
    canViewPayroll: true,
    canProcessPayroll: true,
    canProcessDTR: true,
    canViewDTR: true,
    canChangeDeductions: true,
  });
  viewer = await User.create({
    name: "Viewer",
    username: "viewer",
    email: "viewer@example.com",
    password: "hashed",
    userType: "co-admin",
    canViewPayroll: true,
  });
  hrToken = jwt.sign({ id: hr._id }, process.env.JWT_SECRET);
  viewerToken = jwt.sign({ id: viewer._id }, process.env.JWT_SECRET);

  employee = await Employee.create({ name: "Dela Cruz, Juan", empId: "101", empType: "Contract of Service" });
  await EmployeeSalary.create({ employeeId: employee._id, salaryType: "Contract of Service", ratePerMonth: 24000 });
  record = await DTRData.create({ DTR_Record_Name: "June 1-15", DTR_Cut_Off: { start: CUTOFF.start, end: CUTOFF.end } });
  payroll = await PayrollComputation.create({
    employeeId: employee._id,
    empId: "101",
    name: employee.name,
    cutoff: CUTOFF,
    status: "calculated",
    netPay: 1000,
  });
});

afterEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Employee.deleteMany({}),
    EmployeeSalary.deleteMany({}),
    EmployeeDeduction.deleteMany({}),
    PayrollComputation.deleteMany({}),
    DTRData.deleteMany({}),
    DTRResolution.deleteMany({}),
    Settings.deleteMany({}),
  ]);
});

const auth = (t) => ({ Authorization: `Bearer ${t}` });

describe("PUT /api/payroll/computations/:id/remarks", () => {
  it("saves HR remarks and keeps them through a recompute", async () => {
    const res = await request(app)
      .put(`/api/payroll/computations/${payroll._id}/remarks`)
      .set(auth(hrToken))
      .send({ hrRemarks: "  Verified with the division chief.  " });
    expect(res.status).toBe(200);
    expect(res.body.data.hrRemarks).toBe("Verified with the division chief.");

    const save = await request(app)
      .post("/api/payroll/save")
      .set(auth(hrToken))
      .send({ cutoffStart: CUTOFF.start, cutoffEnd: CUTOFF.end, employeeIds: [String(employee._id)] });
    expect(save.status).toBe(200);

    const after = await PayrollComputation.findById(payroll._id).lean();
    expect(after.hrRemarks).toBe("Verified with the division chief.");
    expect(after.history.some((h) => h.action === "remarks")).toBe(true);

    const preview = await request(app)
      .post("/api/payroll/preview")
      .set(auth(hrToken))
      .send({ cutoffStart: CUTOFF.start, cutoffEnd: CUTOFF.end, employeeIds: [String(employee._id)] });
    expect(preview.body.rows[0].hrRemarks).toBe("Verified with the division chief.");
  });

  it("refuses a locked payroll", async () => {
    await PayrollComputation.updateOne({ _id: payroll._id }, { status: "locked" });
    const res = await request(app)
      .put(`/api/payroll/computations/${payroll._id}/remarks`)
      .set(auth(hrToken))
      .send({ hrRemarks: "late note" });
    expect(res.status).toBe(409);
  });

  it("refuses a read-only payroll user", async () => {
    const res = await request(app)
      .put(`/api/payroll/computations/${payroll._id}/remarks`)
      .set(auth(viewerToken))
      .send({ hrRemarks: "x" });
    expect(res.status).toBe(403);
  });
});

describe("PUT /api/payroll/employee/:employeeId/deduction", () => {
  const url = () => `/api/payroll/employee/${employee._id}/deduction`;

  it("creates the employee's own record when the figure came from the catalog", async () => {
    const res = await request(app)
      .put(url())
      .set(auth(hrToken))
      .send({ name: "Pag-IBIG", category: "Pag-IBIG", method: "fixed", amount: 200 });
    expect(res.status).toBe(200);
    const docs = await EmployeeDeduction.find({ employeeId: employee._id }).lean();
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ name: "Pag-IBIG", amount: 200, calculationType: "fixed", active: true });
  });

  it("updates an existing record matched by normalized name", async () => {
    await EmployeeDeduction.create({ employeeId: employee._id, name: "PAG-IBIG", amount: 100 });
    await request(app).put(url()).set(auth(hrToken)).send({ name: "Pag-ibig ", method: "fixed", amount: 250 });
    const docs = await EmployeeDeduction.find({ employeeId: employee._id }).lean();
    expect(docs).toHaveLength(1);
    expect(docs[0].amount).toBe(250);
  });

  it("feeds the recomputed payroll", async () => {
    await request(app).put(url()).set(auth(hrToken)).send({ name: "Cash Advance", method: "fixed", amount: 300 });
    const preview = await request(app)
      .post("/api/payroll/preview")
      .set(auth(hrToken))
      .send({ cutoffStart: CUTOFF.start, cutoffEnd: CUTOFF.end, employeeIds: [String(employee._id)] });
    const ded = preview.body.rows[0].deductions.find((d) => d.name === "Cash Advance");
    expect(ded?.appliedAmount).toBe(300);
  });

  it("validates the amount and the permission", async () => {
    const bad = await request(app).put(url()).set(auth(hrToken)).send({ name: "SSS", method: "fixed", amount: -1 });
    expect(bad.status).toBe(400);
    const denied = await request(app).put(url()).set(auth(viewerToken)).send({ name: "SSS", method: "fixed", amount: 1 });
    expect(denied.status).toBe(403);
  });
});

describe("POST /api/dtr-resolutions keeps the day marker on a times-only edit", () => {
  it("does not wipe workStatus when it is omitted", async () => {
    const base = { empId: "101", recordId: String(record._id), dateKey: "2026-06-03" };
    await request(app)
      .post("/api/dtr-resolutions")
      .set(auth(hrToken))
      .send({ ...base, workStatus: "CTO", source: "manual" });
    await request(app)
      .post("/api/dtr-resolutions")
      .set(auth(hrToken))
      .send({ ...base, timeIn: "8:00 AM", timeOut: "5:00 PM", source: "manual" });
    const doc = await DTRResolution.findOne({ dateKey: "2026-06-03" }).lean();
    expect(doc.workStatus).toBe("CTO");
    expect(doc.timeIn).toBe("8:00 AM");
  });
});
