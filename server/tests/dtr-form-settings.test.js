/**
 * DTR FORM SETTINGS — the Undertime display choice.
 *
 * Settings > Payroll & Timekeeping > DTR Generation decides which undertime
 * figures the generated CS Form 48 prints. The generator reads the PUBLIC
 * endpoint (it also runs in the unauthenticated employee preview), so the
 * contract is: what an administrator saves comes back there, an unknown value
 * falls back to printing everything, and saving the supervisor label through
 * the dedicated endpoint never resets the choice.
 */
import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";
import jwt from "jsonwebtoken";

import app from "../app.js";
import User from "../models/User.js";
import Settings from "../models/Settings.js";
import AuditLog from "../models/AuditLog.js";

let mongoServer;
let adminToken;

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
  const admin = await User.create({
    name: "Settings Admin",
    username: "settingsadmin",
    email: "admin@example.com",
    password: "hashed",
    userType: "administrator",
    canAccessSettings: true,
  });
  adminToken = jwt.sign({ id: admin._id }, process.env.JWT_SECRET);
});

afterEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Settings.deleteMany({}),
    AuditLog.deleteMany({}),
  ]);
});

const PUBLIC_URL = "/api/public/dtr-form-settings";

const saveDtrForm = (dtrForm) =>
  request(app)
    .put("/api/settings")
    .set("Authorization", `Bearer ${adminToken}`)
    .send({ dtrForm });

describe("DTR form undertime display", () => {
  it("prints per-day figures and the total by default", async () => {
    const res = await request(app).get(PUBLIC_URL);
    expect(res.status).toBe(200);
    expect(res.body.undertimeDisplay).toBe("both");
  });

  it.each(["total", "daily", "none"])(
    "serves a saved '%s' choice on the public endpoint",
    async (choice) => {
      const put = await saveDtrForm({
        supervisorLabel: "Section Chief",
        undertimeDisplay: choice,
      });
      expect(put.status).toBe(200);

      const res = await request(app).get(PUBLIC_URL);
      expect(res.body.undertimeDisplay).toBe(choice);
      expect(res.body.supervisorLabel).toBe("Section Chief");
    }
  );

  it("falls back to 'both' for an unknown value", async () => {
    const put = await saveDtrForm({ undertimeDisplay: "sometimes" });
    expect(put.status).toBe(200);

    const res = await request(app).get(PUBLIC_URL);
    expect(res.body.undertimeDisplay).toBe("both");
  });

  it("keeps the choice when only the supervisor label is updated", async () => {
    await saveDtrForm({ undertimeDisplay: "none" });

    const put = await request(app)
      .put("/api/settings/dtr-form")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ supervisorLabel: "Unit Head" });
    expect(put.status).toBe(200);

    const res = await request(app).get(PUBLIC_URL);
    expect(res.body.supervisorLabel).toBe("Unit Head");
    expect(res.body.undertimeDisplay).toBe("none");
  });
});

describe("DTR form schedule under a Compressed Work Week", () => {
  const saveTimekeeping = (timekeeping) =>
    request(app)
      .put("/api/settings")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ timekeeping });

  it("serves the flexi window and Mon-Fri when it is off", async () => {
    const res = await request(app).get(PUBLIC_URL);
    expect(res.body.compressedWorkWeek).toBe(false);
    expect(res.body.flexiWindowEnd).toBe("19:00");
    expect(res.body.workingDays).toEqual([1, 2, 3, 4, 5]);
  });

  it("serves the fixed schedule, so the form measures undertime against it", async () => {
    const put = await saveTimekeeping({
      requiredHoursPerDay: 8,
      compressedWorkWeek: { enabled: true, workDays: [1, 2, 3, 4], start: "07:00", end: "18:00" },
    });
    expect(put.status).toBe(200);

    const res = await request(app).get(PUBLIC_URL);
    expect(res.body.compressedWorkWeek).toBe(true);
    expect(res.body.flexiWindowStart).toBe("07:00");
    expect(res.body.flexiWindowEnd).toBe("18:00");
    expect(res.body.workingDays).toEqual([1, 2, 3, 4]);
    // From the schedule, not the stale stored 8.
    expect(res.body.requiredHoursPerDay).toBe(10);
  });

  it("keeps the schedule when a timekeeping save does not send it", async () => {
    await saveTimekeeping({
      compressedWorkWeek: { enabled: true, workDays: [1, 2, 3, 4], start: "07:00", end: "18:00" },
    });
    await saveTimekeeping({ gracePeriodMinutes: 5 });

    const res = await request(app).get(PUBLIC_URL);
    expect(res.body.compressedWorkWeek).toBe(true);
  });

  it("rejects a schedule that ends before it starts", async () => {
    const put = await saveTimekeeping({
      compressedWorkWeek: { enabled: true, workDays: [1, 2, 3, 4], start: "18:00", end: "07:00" },
    });
    expect(put.status).toBe(400);
  });
});
