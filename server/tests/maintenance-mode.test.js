/**
 * MAINTENANCE MODE — and the developer bypass that could never fire
 *
 * The gate is mounted with `app.use(...)` in app.js, BEFORE any router, and
 * `verifyToken` is applied inside those routers. So `req.user` is undefined at
 * the point the gate runs, and the old check
 *
 *     if (req.user && req.user.userType === 'developer') return next();
 *
 * was dead code: switching maintenance on locked the developer out with
 * everyone else. `/api/settings` sits behind the same gate, so the only switch
 * that turns maintenance off was itself unreachable — recovery meant editing
 * the database by hand.
 *
 * These tests pin down that a developer gets through, that nobody else does,
 * and that a developer can still reach the settings API to lift it.
 */
import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";
import jwt from "jsonwebtoken";

import app from "../app.js";
import User from "../models/User.js";
import Settings from "../models/Settings.js";
import { maintenanceIsActive } from "../middleware/maintenanceMiddleware.js";

let mongoServer;
let devToken;
let hrToken;

// Behind the maintenance gate AND behind verifyToken, so it exercises the
// ordering the bug came from.
const GATED = "/api/settings/feature-maintenance";

const setMaintenance = async (patch) => {
  const s = await Settings.getSingleton();
  s.maintenance = patch;
  await s.save();
};

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";

  const dev = await User.create({
    name: "Dev User",
    username: "devmaint",
    email: "devmaint@example.com",
    password: "hashed",
    userType: "developer",
    canSeeDev: true,
    canAccessSettings: true,
  });
  const hr = await User.create({
    name: "HR User",
    username: "hrmaint",
    email: "hrmaint@example.com",
    password: "hashed",
    userType: "co-admin",
    canAccessSettings: true,
  });
  devToken = jwt.sign({ id: dev._id }, process.env.JWT_SECRET);
  hrToken = jwt.sign({ id: hr._id }, process.env.JWT_SECRET);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

afterEach(async () => {
  await setMaintenance({ enabled: false });
});

describe("maintenanceIsActive", () => {
  const at = (iso) => new Date(iso);

  it("is off when maintenance is disabled", () => {
    expect(maintenanceIsActive({ enabled: false })).toBe(false);
    expect(maintenanceIsActive(null)).toBe(false);
    expect(maintenanceIsActive(undefined)).toBe(false);
  });

  it("with no window, stays on until it is switched off", () => {
    // The case an unplanned outage needs: "down now, back when I say so".
    expect(maintenanceIsActive({ enabled: true })).toBe(true);
    expect(maintenanceIsActive({ enabled: true, startDate: null, endDate: null })).toBe(true);
  });

  it("with a window, is on only inside it", () => {
    const window = {
      enabled: true,
      startDate: "2026-08-31T20:00:00+08:00",
      endDate: "2026-08-31T22:00:00+08:00",
    };
    expect(maintenanceIsActive(window, at("2026-08-31T19:59:00+08:00"))).toBe(false);
    expect(maintenanceIsActive(window, at("2026-08-31T21:00:00+08:00"))).toBe(true);
    expect(maintenanceIsActive(window, at("2026-08-31T22:01:00+08:00"))).toBe(false);
  });

  it("honours a one-sided window", () => {
    const fromOnly = { enabled: true, startDate: "2026-08-31T20:00:00+08:00" };
    expect(maintenanceIsActive(fromOnly, at("2026-08-31T19:00:00+08:00"))).toBe(false);
    expect(maintenanceIsActive(fromOnly, at("2026-09-05T00:00:00+08:00"))).toBe(true);

    const untilOnly = { enabled: true, endDate: "2026-08-31T22:00:00+08:00" };
    expect(maintenanceIsActive(untilOnly, at("2026-08-01T00:00:00+08:00"))).toBe(true);
    expect(maintenanceIsActive(untilOnly, at("2026-09-01T00:00:00+08:00"))).toBe(false);
  });
});

describe("who gets through while maintenance is on", () => {
  it("lets everyone through when it is off", async () => {
    const res = await request(app).get(GATED).set("Authorization", `Bearer ${hrToken}`);
    expect(res.status).toBe(200);
  });

  it("blocks a non-developer with 503 and the configured message", async () => {
    await setMaintenance({ enabled: true, message: "Back at 10 PM." });
    const res = await request(app).get(GATED).set("Authorization", `Bearer ${hrToken}`);
    expect(res.status).toBe(503);
    expect(res.body.message).toBe("Back at 10 PM.");
    expect(res.body.maintenance).toMatchObject({ enabled: true });
  });

  it("blocks an anonymous caller", async () => {
    await setMaintenance({ enabled: true });
    const res = await request(app).get(GATED);
    expect(res.status).toBe(503);
  });

  // The regression this whole file exists for.
  it("lets a DEVELOPER through", async () => {
    await setMaintenance({ enabled: true, message: "Updating." });
    const res = await request(app).get(GATED).set("Authorization", `Bearer ${devToken}`);
    expect(res.status).toBe(200);
    expect(res.body.isDeveloper).toBe(true);
  });

  it("tells the developer that maintenance is running", async () => {
    await setMaintenance({ enabled: true, message: "Updating." });
    const res = await request(app).get(GATED).set("Authorization", `Bearer ${devToken}`);
    expect(res.headers["x-maintenance-mode"]).toBe("active");
    expect(res.body.maintenance).toMatchObject({ enabled: true, active: true });
  });

  it("leaves a developer a way to switch it back off", async () => {
    // If this ever fails, enabling maintenance is a one-way door.
    await setMaintenance({ enabled: true });
    const res = await request(app)
      .put("/api/settings")
      .set("Authorization", `Bearer ${devToken}`)
      .send({ maintenance: { enabled: false } });
    expect(res.status).toBe(200);

    const fresh = await Settings.getSingleton();
    expect(fresh.maintenance.enabled).toBe(false);
  });

  it("treats a garbage token as 'not a developer', not as a server error", async () => {
    await setMaintenance({ enabled: true });
    const res = await request(app).get(GATED).set("Authorization", "Bearer not-a-real-token");
    expect(res.status).toBe(503);
  });

  it("still allows the auth routes so people can sign in", async () => {
    await setMaintenance({ enabled: true });
    const res = await request(app)
      .post("/api/users/login")
      .send({ username: "nobody", password: "wrong" });
    // Whatever login answers, it must not be the maintenance 503 — otherwise a
    // developer whose token expired mid-outage could never get back in.
    expect(res.status).not.toBe(503);
  });

  it("does not block outside a configured window", async () => {
    await setMaintenance({
      enabled: true,
      startDate: new Date(Date.now() + 86400000),
      endDate: new Date(Date.now() + 172800000),
    });
    const res = await request(app).get(GATED).set("Authorization", `Bearer ${hrToken}`);
    expect(res.status).toBe(200);
  });
});

/**
 * The Developer Settings screen now PATCHes only its own slice
 * (`{ maintenance }` / `{ featureMaintenance }`) instead of round-tripping the
 * whole settings document. That is only safe because updateSettings writes with
 * `$set: body`, touching just the keys it was given. If that ever changes to a
 * whole-document replace, saving maintenance would silently wipe payroll,
 * timekeeping and the org chart — so it is pinned here.
 */
describe("saving one settings slice leaves the others alone", () => {
  it("does not disturb unrelated sections", async () => {
    const before = await Settings.getSingleton();
    before.payroll = { ...(before.payroll?.toObject?.() || {}), taxRatePercent: 7 };
    before.orgChart = { ...(before.orgChart?.toObject?.() || {}), title: "Keep me" };
    await before.save();

    const res = await request(app)
      .put("/api/settings")
      .set("Authorization", `Bearer ${devToken}`)
      .send({ maintenance: { enabled: true, message: "Slice only." } });
    expect(res.status).toBe(200);

    const after = await Settings.getSingleton();
    expect(after.maintenance.enabled).toBe(true);
    expect(after.maintenance.message).toBe("Slice only.");
    expect(after.payroll.taxRatePercent).toBe(7);
    expect(after.orgChart.title).toBe("Keep me");
  });

  it("replaces the feature map wholesale, which is what 'Save All' means", async () => {
    await request(app)
      .put("/api/settings")
      .set("Authorization", `Bearer ${devToken}`)
      .send({ featureMaintenance: { "/dtr/process": { enabled: true, hidden: false, message: "Down" } } });

    let after = await Settings.getSingleton();
    expect(after.featureMaintenance.get("/dtr/process").enabled).toBe(true);

    await request(app)
      .put("/api/settings")
      .set("Authorization", `Bearer ${devToken}`)
      .send({ featureMaintenance: {} });

    after = await Settings.getSingleton();
    expect(after.featureMaintenance.size).toBe(0);
  });
});
