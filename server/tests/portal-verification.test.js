/**
 * Public request portal security:
 *   - the employee lookup returns only an exact match, never a list
 *   - nothing is filed until the emailed code is entered
 *   - VERA holds a request whose email does not look like the employee's
 */
import crypto from "crypto";
import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";
import jwt from "jsonwebtoken";

import app from "../app.js";
import User from "../models/User.js";
import Employee from "../models/Employee.js";
import DTRRequest from "../models/DTRRequest.js";
import PayslipRequest from "../models/PayslipRequest.js";
import PortalVerification from "../models/PortalVerification.js";
import { emailResemblesName } from "../utils/veraEmailCheck.js";

let mongoServer;
let hrToken;

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  await Employee.create([
    { name: "Dela Cruz, Juan D.", empId: "03-0946", emails: ["juan.records@gmail.com"] },
    { name: "Dela Cruz, Maria", empId: "03-0947" },
    { name: "Santos, Ana", empId: "03-1200", emails: ["ana.santos@gmail.com"] },
    { name: "Reyes, Jose", empId: "03-0500" },
    { name: "Reyes, Jose", empId: "03-0501" }, // same name twice
  ]);
  const hr = await User.create({
    name: "HR", username: "hr", email: "hr@example.com", password: "x", userType: "co-admin",
    canProcessDTR: true, canViewDTR: true, canProcessPayroll: true, canViewPayroll: true,
  });
  hrToken = jwt.sign({ id: hr._id }, process.env.JWT_SECRET);
});

afterEach(async () => {
  await Promise.all([User, Employee, DTRRequest, PayslipRequest, PortalVerification].map((m) => m.deleteMany({})));
});

const lookup = (q) => request(app).get("/api/employees/public/search").query({ q });

describe("public employee lookup", () => {
  it("matches an exact ID in any common format", async () => {
    for (const q of ["03-0946", "030946", "30946"]) {
      const res = await lookup(q);
      expect(res.body.data).toEqual([{ empId: "03-0946", name: "Dela Cruz, Juan D." }]);
    }
  });

  it("returns nothing for a partial ID or a partial name — never a list", async () => {
    for (const q of ["03-09", "094", "Juan", "Dela Cruz", "a"]) {
      const res = await lookup(q);
      expect(res.body.data).toEqual([]);
    }
  });

  it("matches a full name in either order, ignoring initials", async () => {
    const res = await lookup("juan dela cruz");
    expect(res.body.data).toEqual([{ empId: "03-0946", name: "Dela Cruz, Juan D." }]);
  });

  it("matches 3-digit-suffix IDs typed padded or without the dash", async () => {
    await Employee.create({ name: "Garcia, Pedro", empId: "03-579" });
    for (const q of ["03-579", "03-0579", "030579", "03579"]) {
      const res = await lookup(q);
      expect(res.body.data).toEqual([{ empId: "03-579", name: "Garcia, Pedro" }]);
    }
  });

  it("handles a short suffix with zeros, stray spaces and two IDs in one field", async () => {
    await Employee.create([
      { name: "Lim, Carla", empId: "03-005" },
      { name: "Tan, Ben", empId: " 03-1188" },
      { name: "Uy, Dana", empId: "2468, 13579" },
    ]);
    expect((await lookup("03-005")).body.data[0]?.name).toBe("Lim, Carla");
    expect((await lookup("03-1188")).body.data[0]?.name).toBe("Tan, Ben");
    expect((await lookup("13579")).body.data[0]?.name).toBe("Uy, Dana");
  });

  it("accepts a full name without the middle name, but not a surname or first name alone", async () => {
    await Employee.create({ name: "Bautista, Rosa Maria L.", empId: "03-2222" });
    expect((await lookup("Rosa Bautista")).body.data[0]?.empId).toBe("03-2222");
    expect((await lookup("Rosa Maria Bautista")).body.data[0]?.empId).toBe("03-2222");
    expect((await lookup("Rosa Maria")).body.data).toEqual([]);
    expect((await lookup("Bautista")).body.data).toEqual([]);
  });

  it("finds accented names and a comma that only precedes a suffix", async () => {
    await Employee.create([
      { name: "Peña, Lorna S.", empId: "03-3333" },
      { name: "Carlo M. Mendoza, Jr.", empId: "03-4444" },
    ]);
    expect((await lookup("Lorna Pena")).body.data[0]?.empId).toBe("03-3333");
    expect((await lookup("Lorna Peña")).body.data[0]?.empId).toBe("03-3333");
    expect((await lookup("Carlo Mendoza")).body.data[0]?.empId).toBe("03-4444");
  });

  it("refuses an ambiguous name so the employee must use their ID", async () => {
    const res = await lookup("Jose Reyes");
    expect(res.body.data).toEqual([]);
  });

  it("never exposes email, position or section", async () => {
    const res = await lookup("03-1200");
    expect(Object.keys(res.body.data[0]).sort()).toEqual(["empId", "name"]);
  });

  it("no longer serves the whole record publicly", async () => {
    const res = await request(app).get("/api/employees/public/by-emp-id/03-0946");
    expect(res.statusCode).not.toBe(200);
  });
});

/** Start a verification and plant a known code. */
const start = async (body) => {
  const res = await request(app)
    .post("/api/portal/verify/start")
    .send({ kind: "dtr", periods: ["2026-05"], ...body });
  if (res.statusCode !== 200) return { res };
  const id = res.body.verificationId;
  await PortalVerification.updateOne(
    { _id: id },
    { $set: { codeHash: crypto.createHash("sha256").update(`${id}:111222`).digest("hex") } }
  );
  return { res, id };
};
const confirm = (id, code = "111222") =>
  request(app).post("/api/portal/verify/confirm").send({ verificationId: id, code });

describe("email code before filing", () => {
  it("files nothing until the code is entered, and masks the address", async () => {
    const { res, id } = await start({ employee: "03-0946", email: "juan.records@gmail.com" });
    expect(res.body.maskedEmail).toBe("ju••••••••••@gmail.com");
    expect(await DTRRequest.countDocuments({})).toBe(0);

    const ok = await confirm(id);
    expect(ok.statusCode).toBe(201);
    const row = await DTRRequest.findOne({}).lean();
    expect(row).toMatchObject({ employeeId: "03-0946", emailVerified: true, status: "pending" });
    expect(row.veraEmailCheck.verdict).toBe("trusted");
  });

  it("rejects a wrong code and burns it after five tries", async () => {
    const { id } = await start({ employee: "03-0946", email: "juan.records@gmail.com" });
    for (let i = 0; i < 5; i++) expect((await confirm(id, "000000")).statusCode).toBe(400);
    expect((await confirm(id)).statusCode).toBe(400);
    expect(await DTRRequest.countDocuments({})).toBe(0);
  });

  it("works once only", async () => {
    const { id } = await start({ employee: "03-0946", email: "juan.records@gmail.com" });
    await confirm(id);
    expect((await confirm(id)).statusCode).toBe(400);
  });

  it("refuses an employee that is not an exact match", async () => {
    const { res } = await start({ employee: "Juan", email: "juan.records@gmail.com" });
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe("EMPLOYEE_NOT_FOUND");
  });

  it("allows one code per address per minute", async () => {
    await start({ employee: "03-0946", email: "juan.records@gmail.com" });
    const { res } = await start({ employee: "03-0946", email: "juan.records@gmail.com" });
    expect(res.statusCode).toBe(429);
  });

  it("closes the old public create endpoints", async () => {
    const dtr = await request(app).post("/api/dtr-requests").send({ employeeId: "03-0946", email: "x@gmail.com", periods: ["2026-05"] });
    const pay = await request(app).post("/api/payslip-requests").send({ employeeId: "03-0946", email: "x@gmail.com", periods: ["2026-05"] });
    expect(dtr.statusCode).toBe(401);
    expect(pay.statusCode).toBe(401);
  });
});

describe("VERA email ownership check", () => {
  it("accepts an address that carries the employee's name", async () => {
    const { id } = await start({ employee: "03-0946", email: "jdelacruz88@gmail.com" });
    const res = await confirm(id);
    expect(res.body.onHold).toBe(false);
    const row = await DTRRequest.findOne({}).lean();
    expect(row.veraEmailCheck.verdict).toBe("likely");
  });

  it("holds an unrelated address", async () => {
    const { id } = await start({ employee: "03-0946", email: "coolgamer2020@gmail.com" });
    const res = await confirm(id);
    expect(res.body.onHold).toBe(true);
    const row = await DTRRequest.findOne({}).lean();
    expect(row.status).toBe("on_hold");
    expect(row.veraEmailCheck.verdict).toBe("suspicious");
  });

  it("holds another employee's address even if the name matches", async () => {
    // Maria Dela Cruz using Ana Santos's address
    const { id } = await start({ employee: "03-0947", email: "ana.santos@gmail.com" });
    await confirm(id);
    const row = await DTRRequest.findOne({}).lean();
    expect(row.status).toBe("on_hold");
    expect(row.veraEmailCheck.reasons.join(" ")).toMatch(/another employee's record/);
  });

  it("holds an address recently used for someone else's request", async () => {
    await DTRRequest.create({ employeeId: "03-1200", email: "delacruz.family@gmail.com", startDate: "2026-04-01", endDate: "2026-04-30" });
    const { id } = await start({ employee: "03-0946", email: "delacruz.family@gmail.com" });
    await confirm(id);
    const row = await DTRRequest.findOne({ employeeId: "03-0946" }).lean();
    expect(row.status).toBe("on_hold");
  });

  it("blocks sending a held request until HR releases it", async () => {
    const { id } = await start({ kind: "payslip", employee: "03-0946", email: "coolgamer2020@gmail.com" });
    await confirm(id);
    const row = await PayslipRequest.findOne({}).lean();
    expect(row.status).toBe("on_hold");

    const send = await request(app)
      .post(`/api/payslip-requests/${row._id}/send-email`)
      .set("Authorization", `Bearer ${hrToken}`)
      .send({ pdfBase64: "JVBERi0=" });
    expect(send.statusCode).toBe(409);

    const release = await request(app)
      .put(`/api/payslip-requests/${row._id}/release`)
      .set("Authorization", `Bearer ${hrToken}`);
    expect(release.statusCode).toBe(200);
    const after = await PayslipRequest.findById(row._id).lean();
    expect(after.status).toBe("pending");
    expect(after.veraEmailCheck.releasedByName).toBe("HR");
  });

  it("recognises common mailbox shapes", () => {
    const name = "Dela Cruz, Juan D.";
    expect(emailResemblesName("juan.delacruz@gmail.com", name)).toBe(true);
    expect(emailResemblesName("jdelacruz@gmail.com", name)).toBe(true);
    expect(emailResemblesName("cruz_j1990@gmail.com", name)).toBe(true);
    expect(emailResemblesName("xyz123@gmail.com", name)).toBe(false);
  });
});
