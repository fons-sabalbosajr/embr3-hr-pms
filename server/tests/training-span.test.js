/**
 * TRAINING DATE SPANS — GET /api/trainings?start&end
 *
 * `Training.trainingDate` is documented as "a single date or a range", and in
 * practice it holds three shapes: one date, two ends, or every attended day.
 * The overlap filter used to read `trainingDate.1` as the END of the training,
 * which is wrong for two of those three:
 *
 *   [day]                 → no index 1, so the training was dropped entirely
 *   [d1, d2, d3]          → index 1 is the SECOND day, so a three-day training
 *                           looked like it ended a day early
 *
 * The visible symptom was a training that never named itself on the DTR screen.
 */
import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";
import jwt from "jsonwebtoken";

import app from "../app.js";
import User from "../models/User.js";
import Training from "../models/Training.js";
import Employee from "../models/Employee.js";

let mongoServer;
let token;

const d = (iso) => new Date(`${iso}T00:00:00+08:00`);

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";
  const staff = await User.create({
    name: "HR User",
    username: "hrtraining",
    email: "hrtraining@example.com",
    password: "hashed",
    userType: "co-admin",
    canViewDTR: true,
    canViewEmployees: true,
    canViewTrainings: true,
  });
  token = jwt.sign({ id: staff._id }, process.env.JWT_SECRET);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

afterEach(async () => {
  await Promise.all([Training.deleteMany({}), Employee.deleteMany({})]);
});

const list = (qs = "") =>
  request(app).get(`/api/trainings${qs}`).set("Authorization", `Bearer ${token}`);

const names = (res) => (res.body || []).map((t) => t.name).sort();

describe("the date-overlap filter", () => {
  it("keeps a single-day training stored as a one-element array", async () => {
    await Training.create({
      name: "One Day Seminar",
      trainingDate: [d("2026-08-10")],
      participants: [{ empId: "03-0946", name: "Dela Cruz, Juan" }],
    });

    const res = await list("?start=2026-08-01&end=2026-08-31");
    expect(res.status).toBe(200);
    expect(names(res)).toEqual(["One Day Seminar"]);
  });

  it("keeps a multi-day training whose dates are listed day by day", async () => {
    // Aug 9-11, stored as three separate days rather than as two ends.
    await Training.create({
      name: "Three Day Orientation",
      trainingDate: [d("2026-08-09"), d("2026-08-10"), d("2026-08-11")],
      participants: [{ empId: "03-0946", name: "Dela Cruz, Juan" }],
    });

    // A window that only touches the LAST day used to miss it, because the
    // filter believed the training ended on the 10th.
    const res = await list("?start=2026-08-11&end=2026-08-11");
    expect(names(res)).toEqual(["Three Day Orientation"]);
  });

  it("keeps a training stored as a start and an end", async () => {
    await Training.create({
      name: "Range Training",
      trainingDate: [d("2026-08-09"), d("2026-08-11")],
      participants: [{ empId: "03-0946" }],
    });

    const res = await list("?start=2026-08-11&end=2026-08-11");
    expect(names(res)).toEqual(["Range Training"]);
  });

  it("keeps a training that spans the whole requested window", async () => {
    await Training.create({
      name: "Long Course",
      trainingDate: [d("2026-07-01"), d("2026-09-30")],
      participants: [{ empId: "03-0946" }],
    });

    const res = await list("?start=2026-08-01&end=2026-08-15");
    expect(names(res)).toEqual(["Long Course"]);
  });

  it("still excludes a training outside the window", async () => {
    await Training.create({
      name: "Last Year",
      trainingDate: [d("2025-08-09"), d("2025-08-11")],
      participants: [{ empId: "03-0946" }],
    });
    await Training.create({
      name: "Next Month",
      trainingDate: [d("2026-09-02")],
      participants: [{ empId: "03-0946" }],
    });

    const res = await list("?start=2026-08-01&end=2026-08-31");
    expect(names(res)).toEqual([]);
  });

  it("returns every training when no window is given", async () => {
    await Training.create({ name: "A", trainingDate: [d("2026-08-10")] });
    await Training.create({ name: "B", trainingDate: [d("2020-01-01")] });

    const res = await list();
    expect(names(res)).toEqual(["A", "B"]);
  });
});

/**
 * GET /api/trainings/employee/:empId — the lookup the View Daily Time Record
 * modal now uses. It has to answer "which trainings is THIS PERSON in",
 * whichever of their ids the participant row happens to carry.
 */
describe("finding an employee's trainings", () => {
  const byEmployee = (empId) =>
    request(app)
      .get(`/api/trainings/by-employee/${encodeURIComponent(empId)}`)
      .set("Authorization", `Bearer ${token}`);

  it("finds a training recorded against the employee's own id", async () => {
    await Employee.create({ name: "Sabalbosa, Alfonso Jr.", empId: "03-946" });
    await Training.create({
      name: "Aug Orientation",
      trainingDate: [d("2026-08-09"), d("2026-08-11")],
      participants: [{ empId: "03-946", name: "Sabalbosa, Alfonso Jr." }],
    });

    const res = await byEmployee("03-946");
    expect(res.status).toBe(200);
    expect((res.body.data || []).map((t) => t.name)).toEqual(["Aug Orientation"]);
  });

  it("finds a training recorded against an ALTERNATE id", async () => {
    // The participant row was written from the employee's biometric id while
    // the DTR screen asks by their employee id. Matching one exact string lost
    // the training entirely.
    await Employee.create({
      name: "Sabalbosa, Alfonso Jr.",
      empId: "03-946",
      alternateEmpIds: ["03-0946"],
    });
    await Training.create({
      name: "Alt Id Training",
      trainingDate: [d("2026-08-09"), d("2026-08-11")],
      participants: [{ empId: "03-0946" }],
    });

    const res = await byEmployee("03-946");
    expect((res.body.data || []).map((t) => t.name)).toEqual(["Alt Id Training"]);
  });

  it("finds a training recorded against the employee NUMBER", async () => {
    await Employee.create({
      name: "Sabalbosa, Alfonso Jr.",
      empId: "03-946",
      empNo: "R3-COS123",
    });
    await Training.create({
      name: "Emp No Training",
      trainingDate: [d("2026-08-10")],
      participants: [{ empId: "R3-COS123" }],
    });

    const res = await byEmployee("03-946");
    expect((res.body.data || []).map((t) => t.name)).toEqual(["Emp No Training"]);
  });

  it("serves the same answer on the public shape the DTR screens read", async () => {
    // View Daily Time Record and the generated form both read this endpoint, so
    // an id recorded any other way has to resolve here too.
    await Employee.create({
      name: "Sabalbosa, Alfonso Jr.",
      empId: "03-946",
      alternateEmpIds: ["03-0946"],
    });
    await Training.create({
      name: "Public Shape Training",
      iisTransaction: "IIS-2026-0043",
      trainingDate: [d("2026-08-09"), d("2026-08-10"), d("2026-08-11")],
      participants: [{ empId: "03-0946", attendanceDates: [d("2026-08-10")] }],
    });

    const res = await request(app).get("/api/trainings/public/by-employee/03-946");
    expect(res.status).toBe(200);
    const [t] = res.body.data || [];
    expect(t?.name).toBe("Public Shape Training");
    // The employee's own attendance dates come through, so a multi-day training
    // still only claims the days they were actually ticked off for.
    expect(t?.attendanceDates).toHaveLength(1);
  });

  it("does not return somebody else's training", async () => {
    await Employee.create({ name: "Sabalbosa, Alfonso Jr.", empId: "03-946" });
    await Employee.create({ name: "Other, Person", empId: "03-0946" });
    await Training.create({
      name: "Not Mine",
      trainingDate: [d("2026-08-10")],
      participants: [{ empId: "03-0946" }],
    });

    const res = await byEmployee("03-946");
    expect(res.body.data || []).toEqual([]);
  });
});
