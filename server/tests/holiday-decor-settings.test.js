/**
 * HOLIDAY DECORATIONS SWITCH — Settings > Application Settings > Appearance.
 *
 * The Christmas decorations (sider snow, header parols, sign-in page) read
 * this switch from a PUBLIC endpoint, because the sign-in pages show them
 * before anyone logs in. The contract: on unless an administrator turned it
 * off, what is saved through the normal settings form comes back there, and
 * nothing else from Settings is exposed.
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

const PUBLIC_URL = "/api/public/holiday-decor";

const saveGeneral = (general) =>
  request(app)
    .put("/api/settings")
    .set("Authorization", `Bearer ${adminToken}`)
    .send({ general });

describe("Holiday decorations switch", () => {
  it("is on by default and needs no login", async () => {
    const res = await request(app).get(PUBLIC_URL);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ enabled: true });
  });

  it("serves the administrator's choice from the Appearance form", async () => {
    const off = await saveGeneral({
      themeColor: "#1890ff",
      headerColor: "#ffffff",
      siderColor: "#001529",
      holidayDecorEnabled: false,
    });
    expect(off.status).toBe(200);
    expect((await request(app).get(PUBLIC_URL)).body).toEqual({ enabled: false });

    const on = await saveGeneral({
      themeColor: "#1890ff",
      headerColor: "#ffffff",
      siderColor: "#001529",
      holidayDecorEnabled: true,
    });
    expect(on.status).toBe(200);
    expect((await request(app).get(PUBLIC_URL)).body).toEqual({ enabled: true });
  });
});
