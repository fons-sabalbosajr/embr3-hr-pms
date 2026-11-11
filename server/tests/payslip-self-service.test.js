/**
 * Payslip self-service — VERA readiness check and the code-gated instant download.
 */
import crypto from "crypto";
import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";
import jwt from "jsonwebtoken";

import app from "../app.js";
import User from "../models/User.js";
import Employee from "../models/Employee.js";
import EmployeeSalary from "../models/EmployeeSalary.js";
import EmployeeDeduction from "../models/EmployeeDeduction.js";
import DTRData from "../models/DTRData.js";
import Settings from "../models/Settings.js";
import PayslipRequest from "../models/PayslipRequest.js";
import PayslipSelfServiceCode from "../models/PayslipSelfServiceCode.js";
import PortalVerification from "../models/PortalVerification.js";
import EmployeeDoc from "../models/employeeDocModel.js";

let mongoServer;
let employee;
let adminToken;

const EMAIL = "juan.delacruz@gmail.com";
const PERIOD = "2026-05";

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

const enable = (enabled = true) =>
  Settings.findOneAndUpdate(
    { singleton: "singleton" },
    { $set: { payslipSelfService: { enabled, codeTtlMinutes: 15 } } },
    { upsert: true }
  );

beforeEach(async () => {
  const admin = await User.create({
    name: "Admin",
    username: "admin",
    email: "admin@example.com",
    password: "x",
    userType: "co-admin",
    canAccessSettings: true,
    canViewPayroll: true,
  });
  adminToken = jwt.sign({ id: admin._id }, process.env.JWT_SECRET);

  employee = await Employee.create({ name: "Dela Cruz, Juan", empId: "03-0946", empType: "Contract of Service", emails: [EMAIL] });
  await EmployeeSalary.create({
    employeeId: employee._id,
    salaryType: "Contract of Service",
    ratePerMonth: 24000,
    benefitsAndAllowances: [{ name: "Rice Allowance", amount: 500 }],
  });
  await EmployeeDeduction.create({ employeeId: employee._id, name: "Pag-IBIG", amount: 200 });
  await DTRData.create({ DTR_Record_Name: "May 1-15", DTR_Cut_Off: { start: new Date("2026-04-30T16:00:00Z"), end: new Date("2026-05-15T15:59:59Z") } });
  await DTRData.create({ DTR_Record_Name: "May 16-31", DTR_Cut_Off: { start: new Date("2026-05-15T16:00:00Z"), end: new Date("2026-05-31T15:59:59Z") } });
  await enable(true);
});

afterEach(async () => {
  await Promise.all(
    [User, Employee, EmployeeSalary, EmployeeDeduction, DTRData, Settings, PayslipRequest, PayslipSelfServiceCode, PortalVerification, EmployeeDoc].map((m) =>
      m.deleteMany({})
    )
  );
});

// The portal files a request only after the emailed code is entered (email is
// disabled in tests, so a known code is planted the way the server stores it).
const file = async ({ email = EMAIL, periods = [PERIOD] } = {}) => {
  const start = await request(app)
    .post("/api/portal/verify/start")
    .send({ kind: "payslip", employee: "03-0946", email, periods });
  expect(start.statusCode).toBe(200);
  const id = start.body.verificationId;
  const hash = crypto.createHash("sha256").update(`${id}:654321`).digest("hex");
  await PortalVerification.updateOne({ _id: id }, { $set: { codeHash: hash } });
  return request(app).post("/api/portal/verify/confirm").send({ verificationId: id, code: "654321" });
};

const plant = async (codeId, code = "123456") => {
  const hash = crypto.createHash("sha256").update(`${codeId}:${code}`).digest("hex");
  await PayslipSelfServiceCode.updateOne({ _id: codeId }, { $set: { codeHash: hash } });
};

describe("VERA readiness check on a payslip request", () => {
  it("offers an instant download when the record is complete", async () => {
    const res = await file();
    expect(res.statusCode).toBe(201);
    expect(res.body.instant.available).toBe(true);
    expect(res.body.instant.periods).toEqual([PERIOD]);
    const reqDoc = await PayslipRequest.findOne({}).lean();
    expect(reqDoc.veraCheck.ready).toBe(true);
  });

  it("records what HR must encode and does not offer a download", async () => {
    await EmployeeDeduction.deleteMany({});
    const res = await file();
    expect(res.body.instant.available).toBe(false);
    const reqDoc = await PayslipRequest.findOne({}).lean();
    expect(reqDoc.veraCheck.ready).toBe(false);
    expect(reqDoc.veraCheck.missing.join(" ")).toMatch(/deductions/i);
  });

  it("flags a month whose time records are not fully uploaded", async () => {
    const res = await file({ periods: ["2026-06"] });
    expect(res.body.instant.available).toBe(false);
    const reqDoc = await PayslipRequest.findOne({ period: "2026-06" }).lean();
    expect(reqDoc.veraCheck.missing.join(" ")).toMatch(/June 2026/);
  });

  it("never sends a code to an address that is not on the employee's record", async () => {
    const res = await file({ email: "someone.else@gmail.com" });
    expect(res.body.instant.available).toBe(false);
    expect(await PayslipSelfServiceCode.countDocuments({})).toBe(0);
  });

  it("does nothing when the setting is off", async () => {
    await enable(false);
    const res = await file();
    expect(res.body.instant.available).toBe(false);
    const reqDoc = await PayslipRequest.findOne({}).lean();
    expect(reqDoc.veraCheck?.checkedAt).toBeUndefined();
  });
});

describe("POST /api/payslip-requests/instant/verify", () => {
  it("returns the computed payslip with incentives once, then marks it delivered", async () => {
    const { body } = await file();
    await plant(body.instant.codeId);

    const ok = await request(app).post("/api/payslip-requests/instant/verify").send({ codeId: body.instant.codeId, code: "123456" });
    expect(ok.statusCode).toBe(200);
    const slip = ok.body.payslips[0];
    expect(slip.period).toBe(PERIOD);
    expect(slip.employee.name).toBe("Dela Cruz, Juan");
    expect(slip.deductions.some((d) => d.name === "Pag-IBIG" && d.amount === 200)).toBe(true);
    expect(slip.incentives).toEqual([{ name: "Rice Allowance", amount: 500 }]);
    expect(slip.netPay).toBeCloseTo(slip.grossPay - slip.totalDeductions + 500, 2);

    // The official payslip form's data, numbered and recorded on the employee's documents.
    expect(slip.official.cutoffs).toHaveLength(2);
    expect(slip.official.payslipNo).toBe(1);
    const rec = await EmployeeDoc.findOne({ empId: "03-0946", docType: "Payslip" }).lean();
    expect(rec.period).toBe("2026-05-01 - 2026-05-31");
    expect(rec.docNo).toBe(1);

    const reqDoc = await PayslipRequest.findOne({}).lean();
    expect(reqDoc.status).toBe("sent");
    expect(reqDoc.deliveredVia).toBe("self-service");

    const again = await request(app).post("/api/payslip-requests/instant/verify").send({ codeId: body.instant.codeId, code: "123456" });
    expect(again.statusCode).toBe(400);
  });

  it("burns the code after five wrong guesses", async () => {
    const { body } = await file();
    await plant(body.instant.codeId);
    for (let i = 0; i < 5; i++) {
      await request(app).post("/api/payslip-requests/instant/verify").send({ codeId: body.instant.codeId, code: "000000" });
    }
    const res = await request(app).post("/api/payslip-requests/instant/verify").send({ codeId: body.instant.codeId, code: "123456" });
    expect(res.statusCode).toBe(400);
  });
});

describe("self-service settings and readiness report", () => {
  it("lets settings admins toggle it and exposes only on/off publicly", async () => {
    const put = await request(app)
      .put("/api/payslip-requests/self-service/settings")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ enabled: false, codeTtlMinutes: 30 });
    expect(put.body.data).toMatchObject({ enabled: false, codeTtlMinutes: 30 });
    const pub = await request(app).get("/api/payslip-requests/self-service/status");
    expect(pub.body).toEqual({ success: true, enabled: false });
  });

  it("refuses an anonymous settings change", async () => {
    const res = await request(app).put("/api/payslip-requests/self-service/settings").send({ enabled: true });
    expect(res.statusCode).toBe(401);
  });

  it("lists who is ready and what is missing", async () => {
    await Employee.create({ name: "Santos, Ana", empId: "03-0001", empType: "Regular" });
    const res = await request(app)
      .get(`/api/payslip-requests/self-service/readiness?period=${PERIOD}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(res.statusCode).toBe(200);
    const juan = res.body.data.find((r) => r.empId === "03-0946");
    const ana = res.body.data.find((r) => r.empId === "03-0001");
    expect(juan.ready).toBe(true);
    expect(ana.ready).toBe(false);
    expect(ana.missing.length).toBe(2); // salary + deductions
  });
});
