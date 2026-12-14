/**
 * REMOVING A RESIGNED HR USER (POST /api/users/:userId/remove).
 *
 * Pins what the developer's "Remove account" does:
 *  - only a developer may do it, never on their own account, and only after
 *    typing the account's username;
 *  - the login is deleted and its old tokens stop working;
 *  - the person's audit logs stay, with their name on them;
 *  - the linked employee record moves to Resigned Employees.
 * And that the old DELETE /api/users/:userId only deletes signup requests.
 */
import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";
import jwt from "jsonwebtoken";

import app from "../app.js";
import User from "../models/User.js";
import Employee from "../models/Employee.js";
import AuditLog from "../models/AuditLog.js";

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
  await Employee.deleteMany({});
  await AuditLog.deleteMany({});
});

const makeUser = async (overrides) => {
  const user = await User.create({
    name: overrides.username,
    email: `${overrides.username}@example.com`,
    password: "hashed",
    isVerified: true,
    approvalStatus: "approved",
    ...overrides,
  });
  return [user, jwt.sign({ id: user._id }, process.env.JWT_SECRET)];
};

const setup = async () => {
  const [dev, devToken] = await makeUser({ username: "devuser", userType: "developer", isAdmin: true });
  const [hr, hrToken] = await makeUser({
    username: "hrjuan",
    name: "Juan Dela Cruz",
    email: "juan.delacruz@example.com",
    userType: "co-admin",
    canManageUsers: true,
  });
  const employee = await Employee.create({
    empId: "03-0101",
    name: "DELA CRUZ, JUAN A.",
    empType: "Regular",
    emails: ["Juan.DelaCruz@example.com"],
  });
  return { dev, devToken, hr, hrToken, employee };
};

describe("POST /api/users/:userId/remove", () => {
  it("removes the account, keeps its logs and moves the employee to Resigned", async () => {
    const { dev, devToken, hr, hrToken, employee } = await setup();
    // Logs the HR user left behind; one was recorded without a name.
    await AuditLog.create({ action: "payroll:computed", performedBy: hr._id, performedByName: "Juan Dela Cruz" });
    await AuditLog.create({ action: "dtr:generated", performedBy: hr._id, performedByName: "system" });

    const res = await request(app)
      .post(`/api/users/${hr._id}/remove`)
      .set("Authorization", `Bearer ${devToken}`)
      .send({ confirm: "hrjuan", employeeId: String(employee._id), reason: "Resigned", resignedAt: "2026-12-01" });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.employee.empId).toBe("03-0101");

    // Login is gone.
    expect(await User.findById(hr._id)).toBeNull();

    // Employee is under Resigned Employees.
    const emp = await Employee.findById(employee._id).lean();
    expect(emp.isResigned).toBe(true);
    expect(emp.resignedReason).toBe("Resigned");
    expect(new Date(emp.resignedAt).toISOString().slice(0, 10)).toBe("2026-12-01");

    // Logs stay, all with the person's name.
    const logs = await AuditLog.find({ performedBy: hr._id }).lean();
    expect(logs).toHaveLength(2);
    expect(logs.every((l) => l.performedByName === "Juan Dela Cruz")).toBe(true);

    // The removal itself is logged with a snapshot (no password).
    const removal = await AuditLog.findOne({ action: "user:account-removed" }).lean();
    expect(removal.performedBy.toString()).toBe(String(dev._id));
    expect(removal.details).toMatchObject({
      targetUserId: String(hr._id),
      username: "hrjuan",
      email: "juan.delacruz@example.com",
      empId: "03-0101",
    });
    expect(JSON.stringify(removal.details)).not.toMatch(/hashed/);
    const resignLog = await AuditLog.findOne({ action: "employee:resign" }).lean();
    expect(resignLog.details.source).toBe("user-account-removal");

    // A token the removed user still holds no longer works.
    const after = await request(app).get("/api/users").set("Authorization", `Bearer ${hrToken}`);
    expect(after.status).toBe(401);
  });

  it("allows removing an account that has no employee record, when said so", async () => {
    const { devToken, hr } = await setup();
    const missing = await request(app)
      .post(`/api/users/${hr._id}/remove`)
      .set("Authorization", `Bearer ${devToken}`)
      .send({ confirm: "hrjuan" });
    expect(missing.status).toBe(400);
    expect(await User.findById(hr._id)).not.toBeNull();

    const res = await request(app)
      .post(`/api/users/${hr._id}/remove`)
      .set("Authorization", `Bearer ${devToken}`)
      .send({ confirm: "hrjuan", noEmployeeRecord: true });
    expect(res.status).toBe(200);
    expect(res.body.data.employee).toBeNull();
    expect(await User.findById(hr._id)).toBeNull();
  });

  it("requires the username to be typed", async () => {
    const { devToken, hr, employee } = await setup();
    const res = await request(app)
      .post(`/api/users/${hr._id}/remove`)
      .set("Authorization", `Bearer ${devToken}`)
      .send({ confirm: "wrong", employeeId: String(employee._id) });
    expect(res.status).toBe(400);
    expect(await User.findById(hr._id)).not.toBeNull();
    expect((await Employee.findById(employee._id)).isResigned).toBe(false);
  });

  it("is refused to non-developers, even administrators who manage users", async () => {
    const { hr, employee } = await setup();
    const [, adminToken] = await makeUser({
      username: "adminuser",
      userType: "administrator",
      isAdmin: true,
      canManageUsers: true,
    });
    const res = await request(app)
      .post(`/api/users/${hr._id}/remove`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ confirm: "hrjuan", employeeId: String(employee._id) });
    expect(res.status).toBe(403);
    expect(await User.findById(hr._id)).not.toBeNull();
  });

  it("will not let a developer remove their own account", async () => {
    const { dev, devToken } = await setup();
    const res = await request(app)
      .post(`/api/users/${dev._id}/remove`)
      .set("Authorization", `Bearer ${devToken}`)
      .send({ confirm: "devuser", noEmployeeRecord: true });
    expect(res.status).toBe(400);
    expect(await User.findById(dev._id)).not.toBeNull();
  });
});

describe("GET /api/users/:userId/employee-match", () => {
  it("suggests the employee record by email and by name", async () => {
    const { devToken, hr, employee } = await setup();
    await Employee.create({ empId: "03-0202", name: "Juana Santos", emails: [] });

    const res = await request(app)
      .get(`/api/users/${hr._id}/employee-match`)
      .set("Authorization", `Bearer ${devToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]._id).toBe(String(employee._id));
    expect(res.body.data[0].matchedBy).toBe("email");

    // Name alone: "Juan Dela Cruz" finds "DELA CRUZ, JUAN A.".
    await Employee.updateOne({ _id: employee._id }, { $set: { emails: [] } });
    const byName = await request(app)
      .get(`/api/users/${hr._id}/employee-match`)
      .set("Authorization", `Bearer ${devToken}`);
    expect(byName.body.data.map((e) => e.empId)).toEqual(["03-0101"]);
    expect(byName.body.data[0].matchedBy).toBe("name");
  });

  it("is refused to non-developers", async () => {
    const { hr, hrToken } = await setup();
    const res = await request(app)
      .get(`/api/users/${hr._id}/employee-match`)
      .set("Authorization", `Bearer ${hrToken}`);
    expect(res.status).toBe(403);
  });
});

describe("DELETE /api/users/:userId (signup requests)", () => {
  it("deletes a pending signup for someone who manages users", async () => {
    const { hrToken } = await setup();
    const [pending] = await makeUser({ username: "newbie", isVerified: false, approvalStatus: "pending" });
    const res = await request(app)
      .delete(`/api/users/${pending._id}`)
      .set("Authorization", `Bearer ${hrToken}`);
    expect(res.status).toBe(200);
    expect(await User.findById(pending._id)).toBeNull();
  });

  it("refuses callers without user-management rights", async () => {
    await setup();
    const [, guestToken] = await makeUser({ username: "guestuser", userType: "guest" });
    const [pending] = await makeUser({ username: "newbie", isVerified: false, approvalStatus: "pending" });
    const res = await request(app)
      .delete(`/api/users/${pending._id}`)
      .set("Authorization", `Bearer ${guestToken}`);
    expect(res.status).toBe(403);
    expect(await User.findById(pending._id)).not.toBeNull();
  });

  it("does not delete an active account (that goes through Remove account)", async () => {
    const { devToken, hr } = await setup();
    const res = await request(app)
      .delete(`/api/users/${hr._id}`)
      .set("Authorization", `Bearer ${devToken}`);
    expect(res.status).toBe(409);
    expect(await User.findById(hr._id)).not.toBeNull();
  });
});
