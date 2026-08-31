/**
 * SUSPENSION START TIME — the hour work was actually suspended
 *
 * A work suspension is often partial: the office is released at noon or at 3 PM
 * rather than closed all day. Before `Suspension.startTime` the record could
 * only say "this date was suspended", so a half day of real work read on the DTR
 * exactly like a day nobody reported at all.
 *
 * Empty stays the default and means a whole-day suspension, so every record that
 * predates the field keeps behaving as it always did.
 */
import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";
import jwt from "jsonwebtoken";

import app from "../app.js";
import User from "../models/User.js";
import Suspension from "../models/Suspension.js";
import {
  normalizeSuspensionStartTime,
  isValidSuspensionStartTime,
} from "../utils/suspensionTime.js";

let mongoServer;
let token;

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";
  const staff = await User.create({
    name: "HR User",
    username: "hrsuspension",
    email: "hrsuspension@example.com",
    password: "hashed",
    userType: "co-admin",
    canViewDTR: true,
    canProcessDTR: true,
  });
  token = jwt.sign({ id: staff._id }, process.env.JWT_SECRET);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

afterEach(async () => {
  await Suspension.deleteMany({});
});

describe("reading a start time", () => {
  test.each([
    ["15:00", "15:00"],
    ["3:00 PM", "15:00"],
    ["3 PM", "15:00"],
    ["8:00 am", "08:00"],
    ["12:00 PM", "12:00"], // noon, the common half-day release
    ["12:00 AM", "00:00"], // midnight, not noon
    ["1500", "15:00"], // bare 24h reading, as pasted from a memo
    ["  15:30  ", "15:30"],
  ])("reads %s as %s", (input, expected) => {
    expect(normalizeSuspensionStartTime(input)).toBe(expected);
  });

  test.each([["25:00"], ["12:75"], ["13:00 PM"], ["9:5"], ["banana"], [""], [null], [undefined]])(
    "refuses %s",
    (input) => {
      expect(normalizeSuspensionStartTime(input)).toBe("");
    }
  );

  test("the schema validator accepts only stored-form times or blank", () => {
    for (const ok of ["", "00:00", "09:30", "15:00", "23:59"]) {
      expect(isValidSuspensionStartTime(ok)).toBe(true);
    }
    // Display forms and out-of-range values must never reach the database.
    for (const bad of ["3:00 PM", "24:00", "9:00", "15:0"]) {
      expect(isValidSuspensionStartTime(bad)).toBe(false);
    }
  });
});

describe("POST /api/suspensions", () => {
  const create = (body) =>
    request(app).post("/api/suspensions").set("Authorization", `Bearer ${token}`).send(body);

  test("stores a half-day suspension with its start time", async () => {
    const res = await create({
      title: "Typhoon Egay",
      date: "2026-08-10",
      startTime: "15:00",
    });
    expect(res.status).toBe(200);
    expect(res.body.data.startTime).toBe("15:00");
  });

  test("accepts the time as HR would write it and stores the 24-hour form", async () => {
    const res = await create({ title: "Brownout", date: "2026-08-10", startTime: "3:00 PM" });
    expect(res.status).toBe(200);
    expect(res.body.data.startTime).toBe("15:00");
  });

  test("a suspension with no start time is a whole-day suspension", async () => {
    const res = await create({ title: "Holiday closure", date: "2026-08-10" });
    expect(res.status).toBe(200);
    expect(res.body.data.startTime).toBe("");
  });

  test("refuses an unreadable time rather than silently widening it to a whole day", async () => {
    const res = await create({ title: "Bad", date: "2026-08-10", startTime: "25:99" });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/not a valid suspension start time/i);
    expect(await Suspension.countDocuments()).toBe(0);
  });
});

describe("PUT /api/suspensions/:id", () => {
  const makeOne = () =>
    Suspension.create({ title: "Typhoon Egay", date: new Date("2026-08-10T00:00:00+08:00") });

  test("adds a start time to an existing whole-day suspension", async () => {
    const doc = await makeOne();
    const res = await request(app)
      .put(`/api/suspensions/${doc._id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ startTime: "12:00" });
    expect(res.status).toBe(200);
    expect(res.body.data.startTime).toBe("12:00");
  });

  test("clears it back to a whole-day suspension", async () => {
    const doc = await Suspension.create({
      title: "Typhoon Egay",
      date: new Date("2026-08-10T00:00:00+08:00"),
      startTime: "15:00",
    });
    const res = await request(app)
      .put(`/api/suspensions/${doc._id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ startTime: "" });
    expect(res.status).toBe(200);
    expect(res.body.data.startTime).toBe("");
  });

  test("refuses an unreadable time and leaves the stored one alone", async () => {
    const doc = await Suspension.create({
      title: "Typhoon Egay",
      date: new Date("2026-08-10T00:00:00+08:00"),
      startTime: "15:00",
    });
    const res = await request(app)
      .put(`/api/suspensions/${doc._id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ startTime: "half past noon" });
    expect(res.status).toBe(400);

    const fresh = await Suspension.findById(doc._id).lean();
    expect(fresh.startTime).toBe("15:00");
  });

  test("an update to another field leaves the start time untouched", async () => {
    const doc = await Suspension.create({
      title: "Typhoon Egay",
      date: new Date("2026-08-10T00:00:00+08:00"),
      startTime: "15:00",
    });
    const res = await request(app)
      .put(`/api/suspensions/${doc._id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ title: "Typhoon Egay (revised)" });
    expect(res.status).toBe(200);
    expect(res.body.data.startTime).toBe("15:00");
  });
});
