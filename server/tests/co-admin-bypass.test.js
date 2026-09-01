/**
 * CO-ADMIN AUTHORIZATION — the `isAdmin` flag is not a bypass for co-admins.
 *
 * Legacy accounts were migrated as "isAdmin AND canManageUsers → administrator,
 * isAdmin alone → co-admin" (scripts/migrateUserTypes.js), so nearly every
 * co-admin still carries isAdmin=true. These tests pin the rule that their
 * permission flags — not that leftover flag — decide what they can reach, both
 * through `requirePermissions()` and through the controllers that check
 * permissions inline.
 */
import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";
import jwt from "jsonwebtoken";

import app from "../app.js";
import User from "../models/User.js";
import Notification from "../models/Notification.js";
import { hasAdminBypass } from "../utils/permissions.js";

let mongoServer;

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

afterEach(async () => {
  await User.deleteMany({});
  await Notification.deleteMany({});
});

const makeUser = async (overrides) => {
  const user = await User.create({
    name: overrides.username,
    username: overrides.username,
    email: `${overrides.username}@example.com`,
    password: "hashed",
    ...overrides,
  });
  return [user, jwt.sign({ id: user._id }, process.env.JWT_SECRET)];
};

describe("hasAdminBypass", () => {
  it("grants the bypass to every role except co-admin", () => {
    expect(hasAdminBypass({ isAdmin: true, userType: "administrator" })).toBe(true);
    expect(hasAdminBypass({ isAdmin: true, userType: "developer" })).toBe(true);
    expect(hasAdminBypass({ isAdmin: true, userType: "co-admin" })).toBe(false);
    expect(hasAdminBypass({ isAdmin: false, userType: "administrator" })).toBe(false);
    expect(hasAdminBypass(null)).toBe(false);
  });
});

describe("co-admin cannot ride isAdmin past an inline permission check", () => {
  it("refuses to let a co-admin edit user access without canManageUsers", async () => {
    const [coAdmin, token] = await makeUser({
      username: "coadminusers",
      userType: "co-admin",
      isAdmin: true,
    });
    const [target] = await makeUser({ username: "targetuser", userType: "guest" });

    const res = await request(app)
      .put(`/api/users/${target._id}/access`)
      .set("Authorization", `Bearer ${token}`)
      .send({ canViewPayroll: true });
    expect(res.status).toBe(403);

    const fresh = await User.findById(target._id).lean();
    expect(fresh.canViewPayroll).toBe(false);

    // The co-admin cannot grant permissions to itself either.
    const selfRes = await request(app)
      .put(`/api/users/${coAdmin._id}/access`)
      .set("Authorization", `Bearer ${token}`)
      .send({ canManageUsers: true });
    expect(selfRes.status).toBe(403);
  });

  it("still allows a co-admin that actually holds canManageUsers", async () => {
    const [, token] = await makeUser({
      username: "coadminmanager",
      userType: "co-admin",
      isAdmin: true,
      canManageUsers: true,
    });
    const [target] = await makeUser({ username: "targetuser2", userType: "guest" });

    const res = await request(app)
      .put(`/api/users/${target._id}/access`)
      .set("Authorization", `Bearer ${token}`)
      .send({ canViewPayroll: true });
    expect(res.status).toBe(200);
  });

  it("refuses a co-admin the developer notification tools", async () => {
    const [, token] = await makeUser({
      username: "coadmindev",
      userType: "co-admin",
      isAdmin: true,
    });
    const notif = await Notification.create({ title: "Test", body: "Secret" });

    const res = await request(app)
      .delete(`/api/dev/notifications/${notif._id}`)
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(403);
    expect(await Notification.findById(notif._id)).not.toBeNull();
  });

  it("keeps the same tools working for an administrator", async () => {
    const [, token] = await makeUser({
      username: "adminuser",
      userType: "administrator",
      isAdmin: true,
    });
    const notif = await Notification.create({ title: "Test", body: "Secret" });

    const res = await request(app)
      .delete(`/api/dev/notifications/${notif._id}`)
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(await Notification.findById(notif._id)).toBeNull();
  });
});
