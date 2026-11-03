/**
 * TIME RECORD EDITS — /api/dtr-resolutions (the View DTR modal's
 * "Find Time Record", "Replace with Training", "Remove" and "Fill All").
 *
 * A saved entry overrides the biometric punches on the printed DTR and in
 * payroll, so what may be saved, and whether a removal really happened, matter.
 */
import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";
import jwt from "jsonwebtoken";

import app from "../app.js";
import User from "../models/User.js";
import DTRResolution from "../models/DTRResolution.js";
import { validateDayEntry } from "../controllers/dtrResolutionController.js";

let mongoServer;
let token;
let viewerToken;
const recordId = new mongoose.Types.ObjectId().toString();
const empId = "03-579";

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  const hr = await User.create({
    name: "HR", username: "hr", email: "hr@example.com", password: "hashed",
    userType: "co-admin", canViewDTR: true, canProcessDTR: true,
  });
  const viewer = await User.create({
    name: "Viewer", username: "viewer", email: "viewer@example.com", password: "hashed",
    userType: "co-admin", canViewDTR: true,
  });
  token = jwt.sign({ id: hr._id }, process.env.JWT_SECRET);
  viewerToken = jwt.sign({ id: viewer._id }, process.env.JWT_SECRET);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

afterEach(() => DTRResolution.deleteMany({}));

const save = (body, t = token) =>
  request(app).post("/api/dtr-resolutions").set("Authorization", `Bearer ${t}`).send({ empId, recordId, ...body });

describe("validateDayEntry", () => {
  it("normalises valid times to h:mm A", () => {
    expect(validateDayEntry("2026-10-05", { timeIn: "07:10 am", timeOut: "4:00 PM" }).value).toEqual({
      timeIn: "7:10 AM", breakOut: "", breakIn: "", timeOut: "4:00 PM",
    });
  });

  it.each([
    [{ timeIn: "25:00 AM" }, /not a valid time/],
    [{ timeIn: "8:00" }, /not a valid time/],
    [{ timeIn: "8:00 AM", timeOut: "5:00 AM" }, /Time Out \(5:00 AM\) must be later than Time In/],
    [{ timeIn: "8:00 AM", breakOut: "12:00 PM", breakIn: "11:30 AM" }, /Break In .* must be later than Break Out/],
  ])("refuses %o", (entry, re) => {
    expect(validateDayEntry("2026-10-05", entry).error).toMatch(re);
  });

  it("refuses a malformed date", () => {
    expect(validateDayEntry("10/05/2026", {}).error).toMatch(/Invalid date/);
  });
});

describe("POST /api/dtr-resolutions", () => {
  it("saves an edit and returns its id (needed to remove it later)", async () => {
    const res = await save({ dateKey: "2026-10-05", timeIn: "7:10 AM", breakOut: "12:00 PM", breakIn: "1:00 PM", timeOut: "4:00 PM", source: "manual" });
    expect(res.status).toBe(200);
    expect(res.body.data._id).toBeTruthy();
    expect(res.body.data).toMatchObject({ timeIn: "7:10 AM", timeOut: "4:00 PM", source: "manual" });
  });

  it("an edit to the same day replaces it, including cleared fields", async () => {
    await save({ dateKey: "2026-10-05", timeIn: "7:10 AM", breakOut: "12:00 PM", breakIn: "1:00 PM", timeOut: "4:00 PM" });
    await save({ dateKey: "2026-10-05", timeIn: "7:30 AM", timeOut: "5:30 PM" });
    const rows = await DTRResolution.find({ empId, recordId }).lean();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ timeIn: "7:30 AM", breakOut: "", breakIn: "", timeOut: "5:30 PM" });
  });

  it("refuses a Time Out before the Time In (a wrong AM/PM)", async () => {
    const res = await save({ dateKey: "2026-10-05", timeIn: "8:00 AM", timeOut: "5:00 AM" });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/must be later than/);
    expect(await DTRResolution.countDocuments()).toBe(0);
  });

  it("a blank day carries no times whatever was sent", async () => {
    const res = await save({ dateKey: "2026-10-06", timeIn: "8:00 AM", blank: true });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ blank: true, timeIn: "", timeOut: "" });
  });

  it("needs DTR processing rights", async () => {
    const res = await save({ dateKey: "2026-10-05", timeIn: "8:00 AM" }, viewerToken);
    expect(res.status).toBe(403);
  });
});

describe("DELETE /api/dtr-resolutions/:id", () => {
  it("removes the saved entry", async () => {
    const { body } = await save({ dateKey: "2026-10-05", timeIn: "8:00 AM", timeOut: "5:00 PM" });
    const res = await request(app).delete(`/api/dtr-resolutions/${body.data._id}`).set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(await DTRResolution.countDocuments()).toBe(0);
  });

  it("says so when there was nothing to remove", async () => {
    const id = new mongoose.Types.ObjectId().toString();
    const res = await request(app).delete(`/api/dtr-resolutions/${id}`).set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(404);
  });

  it("refuses a malformed id", async () => {
    const res = await request(app).delete("/api/dtr-resolutions/not-an-id").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(400);
  });
});

describe("POST /api/dtr-resolutions/bulk (Fill All)", () => {
  it("saves the valid days and names the one whose scan is out of order", async () => {
    const res = await request(app)
      .post("/api/dtr-resolutions/bulk")
      .set("Authorization", `Bearer ${token}`)
      .send({
        empId,
        recordId,
        entries: [
          { dateKey: "2026-10-05", timeIn: "7:10 AM", timeOut: "4:00 PM", source: "biometric" },
          { dateKey: "2026-10-06", timeIn: "8:00 AM", breakOut: "12:00 PM", breakIn: "11:00 AM", timeOut: "5:00 PM", source: "biometric" },
        ],
      });
    expect(res.status).toBe(200);
    expect(res.body.count).toBe(1);
    expect(res.body.skipped).toEqual([expect.objectContaining({ dateKey: "2026-10-06" })]);
    expect(Object.keys(res.body.data)).toEqual(["2026-10-05"]);
    // Each day comes back whole, so the modal's merge keeps its status.
    expect(res.body.data["2026-10-05"]).toMatchObject({ _id: expect.any(String), workStatus: "", blank: false });
  });

  it("does not disturb a day already replaced with a training", async () => {
    await save({ dateKey: "2026-10-07", workStatus: "Solid Waste Summit", blank: true, source: "training" });
    const res = await request(app)
      .post("/api/dtr-resolutions/bulk")
      .set("Authorization", `Bearer ${token}`)
      .send({ empId, recordId, entries: [{ dateKey: "2026-10-05", timeIn: "7:10 AM", timeOut: "4:00 PM" }] });
    expect(res.body.data["2026-10-07"]).toMatchObject({ workStatus: "Solid Waste Summit", blank: true, source: "training" });
  });
});
