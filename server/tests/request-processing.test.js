/**
 * HR processing of portal requests from the notification modal:
 *   - DTR: every month of a request sent in one email (send-batch)
 *   - Payslip: deduction quick-check and the computed payslip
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
import DeductionType from "../models/DeductionType.js";
import DTRData from "../models/DTRData.js";
import DTRRequest from "../models/DTRRequest.js";
import PayslipRequest from "../models/PayslipRequest.js";
import AuditLog from "../models/AuditLog.js";

let mongoServer;
let token;
let viewerToken;

// A minimal but real PDF header so the server's PDF check passes.
const PDF = `data:application/pdf;base64,${Buffer.from("%PDF-1.4\n" + "x".repeat(200)).toString("base64")}`;

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  const hr = await User.create({
    name: "HR", username: "hr", email: "hr@example.com", password: "x", userType: "co-admin",
    canProcessDTR: true, canViewDTR: true, canProcessPayroll: true, canViewPayroll: true, canChangeDeductions: true,
  });
  const viewer = await User.create({ name: "V", username: "v", email: "v@example.com", password: "x", userType: "co-admin", canViewPayroll: true });
  token = jwt.sign({ id: hr._id }, process.env.JWT_SECRET);
  viewerToken = jwt.sign({ id: viewer._id }, process.env.JWT_SECRET);
});

afterEach(async () => {
  await Promise.all(
    [User, Employee, EmployeeSalary, EmployeeDeduction, DeductionType, DTRData, DTRRequest, PayslipRequest, AuditLog].map((m) => m.deleteMany({}))
  );
});

const auth = (t = token) => ({ Authorization: `Bearer ${t}` });

const dtrReq = (over = {}) =>
  DTRRequest.create({ employeeId: "03-0946", email: "juan@gmail.com", startDate: "2026-05-01", endDate: "2026-05-31", batchId: "B1", ...over });

describe("POST /api/dtr-requests/send-batch", () => {
  it("sends every month in one email and marks each request sent", async () => {
    const may = await dtrReq();
    const june = await dtrReq({ startDate: "2026-06-01", endDate: "2026-06-30" });
    const res = await request(app)
      .post("/api/dtr-requests/send-batch")
      .set(auth())
      .send({ items: [{ id: june._id, pdfBase64: PDF, filename: "June.pdf" }, { id: may._id, pdfBase64: PDF, filename: "May.pdf" }] });
    expect(res.statusCode).toBe(200);
    expect(res.body.sentCount).toBe(2);
    const rows = await DTRRequest.find({}).lean();
    expect(rows.every((r) => r.status === "sent" && r.sentAt)).toBe(true);
    const audit = await AuditLog.findOne({ action: "dtr:email-sent" }).lean();
    expect(audit.details.files).toEqual(["May.pdf", "June.pdf"]); // oldest month first
  });

  it("refuses a held request", async () => {
    const held = await dtrReq({ status: "on_hold" });
    const res = await request(app).post("/api/dtr-requests/send-batch").set(auth()).send({ items: [{ id: held._id, pdfBase64: PDF }] });
    expect(res.statusCode).toBe(409);
  });

  it("refuses mixing employees or addresses in one email", async () => {
    const a = await dtrReq();
    const b = await dtrReq({ employeeId: "03-1200", email: "other@gmail.com" });
    const res = await request(app)
      .post("/api/dtr-requests/send-batch")
      .set(auth())
      .send({ items: [{ id: a._id, pdfBase64: PDF }, { id: b._id, pdfBase64: PDF }] });
    expect(res.statusCode).toBe(400);
  });

  it("rejects a file that is not a PDF", async () => {
    const a = await dtrReq();
    const res = await request(app)
      .post("/api/dtr-requests/send-batch")
      .set(auth())
      .send({ items: [{ id: a._id, pdfBase64: Buffer.from("not a pdf at all".repeat(20)).toString("base64") }] });
    expect(res.statusCode).toBe(400);
  });

  it("requires the DTR processing permission", async () => {
    const a = await dtrReq();
    const res = await request(app).post("/api/dtr-requests/send-batch").set(auth(viewerToken)).send({ items: [{ id: a._id, pdfBase64: PDF }] });
    expect(res.statusCode).toBe(403);
  });
});

describe("payslip deduction quick-check", () => {
  let employee;
  beforeEach(async () => {
    employee = await Employee.create({ name: "Dela Cruz, Juan", empId: "03-0946", empType: "Contract of Service" });
    await EmployeeSalary.create({
      employeeId: employee._id,
      salaryType: "Contract of Service",
      ratePerMonth: 24000,
      benefitsAndAllowances: [{ name: "Rice Allowance", amount: 500 }],
    });
    await EmployeeDeduction.create({ employeeId: employee._id, name: "Pag-IBIG", amount: 200 });
    await DeductionType.create([
      { name: "PAG-IBIG", type: "deduction", isDefault: true, calculationType: "fixed", amount: 100, applicableTo: "Both" },
      { name: "PhilHealth", type: "deduction", isDefault: true, calculationType: "percentage", percentage: 2.5, applicableTo: "Both" },
      { name: "GSIS", type: "deduction", isDefault: true, calculationType: "fixed", amount: 900, applicableTo: "Regular" },
    ]);
    await DTRData.create({ DTR_Record_Name: "May", DTR_Cut_Off: { start: new Date("2026-04-30T16:00:00Z"), end: new Date("2026-05-31T15:59:59Z") } });
  });

  it("lists the rate, own deductions, applicable defaults and allowances with VERA's verdict", async () => {
    const res = await request(app).get("/api/payslip-requests/deduction-check/03-0946?period=2026-05").set(auth(viewerToken));
    expect(res.statusCode).toBe(200);
    const d = res.body.data;
    expect(d.salary.monthlyRate).toBe(24000);
    expect(d.deductions.map((x) => x.name)).toEqual(["Pag-IBIG"]);
    // GSIS is for Regular staff only; PAG-IBIG is replaced by the employee's own figure.
    expect(d.defaults.map((x) => x.name).sort()).toEqual(["PAG-IBIG", "PhilHealth"]);
    expect(d.defaults.find((x) => x.name === "PAG-IBIG").replacedByEmployee).toBe(true);
    expect(d.salary.allowances[0].name).toBe("Rice Allowance");
    expect(d.readiness.ready).toBe(true);
    expect(d.employee.emails).toBeUndefined();
  });

  it("computes the request's payslip from the current records", async () => {
    const reqDoc = await PayslipRequest.create({ employeeId: "03-0946", period: "2026-05", email: "juan@gmail.com" });
    const res = await request(app).get(`/api/payslip-requests/${reqDoc._id}/computed`).set(auth());
    expect(res.statusCode).toBe(200);
    expect(res.body.payslip.deductions.some((x) => x.name === "Pag-IBIG" && x.amount === 200)).toBe(true);
    expect(res.body.payslip.incentives).toEqual([{ name: "Rice Allowance", amount: 500 }]);

    // The official payslip form's data: both pay periods, each through the engine.
    const o = res.body.official;
    expect(o.docPeriod).toBe("2026-05-01 - 2026-05-31");
    expect(o.monthlyRate).toBe(24000);
    expect(o.cutoffs.map((c) => [c.startDate, c.endDate])).toEqual([
      ["2026-05-01", "2026-05-15"],
      ["2026-05-16", "2026-05-31"],
    ]);
    // "Every cut-off" deductions come off each pay period.
    for (const c of o.cutoffs) {
      expect(c.deductions.some((x) => x.name === "Pag-IBIG" && x.amount === 200)).toBe(true);
      expect(c.netPay).toBeCloseTo(c.earned - c.totalDeductions, 2);
    }
    expect(o.allowances).toEqual([{ name: "Rice Allowance", amount: 500 }]);
  });

  it("refuses to compute while the record is incomplete, and says what is missing", async () => {
    await EmployeeDeduction.deleteMany({});
    const reqDoc = await PayslipRequest.create({ employeeId: "03-0946", period: "2026-05", email: "juan@gmail.com" });
    const res = await request(app).get(`/api/payslip-requests/${reqDoc._id}/computed`).set(auth());
    expect(res.statusCode).toBe(409);
    expect(res.body.missing.join(" ")).toMatch(/deductions/i);
  });
});
