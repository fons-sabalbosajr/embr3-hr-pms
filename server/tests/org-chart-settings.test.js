/**
 * ORGANIZATIONAL CHART SETTINGS — defaults, authorization and persistence.
 *
 * The Dashboard chart reads these values on every load, so the contract that
 * matters is: any authenticated user can READ, only a settings administrator
 * can WRITE, and what is written comes back on the next read (the "refresh the
 * dashboard and the new values are still there" requirement).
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
let admin;
let guest;
let adminToken;
let guestToken;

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
  admin = await User.create({
    name: "Settings Admin",
    username: "settingsadmin",
    email: "admin@example.com",
    password: "hashed",
    userType: "administrator",
    canAccessSettings: true,
  });
  guest = await User.create({
    name: "Guest User",
    username: "guestuser",
    email: "guest@example.com",
    password: "hashed",
    userType: "guest",
  });
  adminToken = jwt.sign({ id: admin._id }, process.env.JWT_SECRET);
  guestToken = jwt.sign({ id: guest._id }, process.env.JWT_SECRET);
});

afterEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Settings.deleteMany({}),
    AuditLog.deleteMany({}),
  ]);
});

const URL = "/api/settings/org-chart";

describe("GET /api/settings/org-chart", () => {
  it("rejects an unauthenticated request", async () => {
    const res = await request(app).get(URL);
    expect(res.status).toBe(401);
  });

  it("serves the defaults to any authenticated user", async () => {
    const res = await request(app)
      .get(URL)
      .set("Authorization", `Bearer ${guestToken}`);

    expect(res.status).toBe(200);
    const cfg = res.body.data;
    expect(cfg.regionalDirector.name).toBe("Martin Jose V. Despi, CESO V.");
    expect(cfg.regionalDirector.designation).toBe("Regional Director");

    // Four regular divisions plus one Specialized Unit — the unit is NOT one
    // of the four.
    const codes = cfg.divisions.map((d) => d.code);
    expect(codes).toEqual(
      expect.arrayContaining(["CPD", "EMED", "FAD", "ORD", "Specialized Units"])
    );
    expect(cfg.divisions.filter((d) => d.kind === "division")).toHaveLength(4);
    expect(cfg.divisions.filter((d) => d.kind === "unit")).toHaveLength(1);
  });
});

describe("PUT /api/settings/org-chart", () => {
  it("rejects a user without settings access", async () => {
    const res = await request(app)
      .put(URL)
      .set("Authorization", `Bearer ${guestToken}`)
      .send({ regionalDirector: { name: "Nice Try" } });

    expect(res.status).toBe(403);
  });

  it("persists edits and serves them back on the next read", async () => {
    const payload = {
      title: "EMB R3 Org Chart",
      regionalDirector: {
        name: "Martin Jose V. Despi, CESO V.",
        designation: "Regional Executive Director",
        empId: "03-0001",
      },
      divisions: [
        {
          code: "CPD",
          name: "Clearance and Permitting Division",
          chiefName: "Dela Cruz, Juan",
          chiefDesignation: "Division Chief",
          chiefEmpId: "03-016",
          kind: "division",
        },
        {
          code: "EMED",
          name: "Environmental Monitoring and Enforcement Division",
          chiefName: "",
          chiefDesignation: "Division Chief",
          chiefEmpId: "03-673",
          kind: "division",
        },
        {
          code: "FAD",
          name: "Finance and Administrative Division",
          chiefName: "",
          chiefDesignation: "Division Chief",
          chiefEmpId: "03-024",
          kind: "division",
        },
        {
          code: "ORD",
          name: "Office of the Regional Director",
          chiefName: "",
          chiefDesignation: "Division Chief",
          chiefEmpId: "",
          kind: "division",
        },
        {
          code: "Specialized Units",
          name: "Specialized Unit",
          chiefName: "Santos, Maria",
          chiefDesignation: "Unit Head",
          chiefEmpId: "",
          kind: "unit",
        },
      ],
    };

    const put = await request(app)
      .put(URL)
      .set("Authorization", `Bearer ${adminToken}`)
      .send(payload);
    expect(put.status).toBe(200);
    expect(put.body.success).toBe(true);

    // A fresh read — this is what the Dashboard does after a refresh.
    const get = await request(app)
      .get(URL)
      .set("Authorization", `Bearer ${guestToken}`);
    expect(get.status).toBe(200);

    const cfg = get.body.data;
    expect(cfg.title).toBe("EMB R3 Org Chart");
    expect(cfg.regionalDirector.designation).toBe("Regional Executive Director");
    expect(cfg.divisions).toHaveLength(5);
    expect(cfg.divisions.find((d) => d.code === "CPD").chiefName).toBe(
      "Dela Cruz, Juan"
    );
    expect(cfg.divisions.find((d) => d.code === "Specialized Units").kind).toBe(
      "unit"
    );
    expect(cfg.divisions.filter((d) => d.kind === "division")).toHaveLength(4);
  });

  it("drops branches with no code and refuses an empty chart", async () => {
    const res = await request(app)
      .put(URL)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ divisions: [{ code: "  ", name: "Nameless" }] });

    expect(res.status).toBe(400);

    // The stored chart is untouched.
    const get = await request(app)
      .get(URL)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(get.body.data.divisions.length).toBeGreaterThan(0);
  });

  it("leaves other settings blocks alone", async () => {
    await Settings.findOneAndUpdate(
      { singleton: "singleton" },
      { $set: { "dtrForm.supervisorLabel": "Custom Supervisor Label" } },
      { upsert: true, new: true }
    );

    await request(app)
      .put(URL)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ regionalDirector: { name: "Martin Jose V. Despi, CESO V." } });

    const stored = await Settings.findOne({ singleton: "singleton" }).lean();
    expect(stored.dtrForm.supervisorLabel).toBe("Custom Supervisor Label");
  });
});
