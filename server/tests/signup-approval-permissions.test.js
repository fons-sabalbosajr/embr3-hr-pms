/**
 * SIGNUP REQUESTS NEED USER-MANAGEMENT RIGHTS.
 *
 * GET /api/users/signups, PUT /api/users/:userId/approve and
 * PUT /api/users/:userId/reject used to accept any signed-in user, so anyone
 * with an account could approve a stranger's signup (letting them in) or read
 * every pending applicant's details. They now follow the same rule as editing
 * user access (utils/permissions.js canManageAccounts).
 */
import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";
import jwt from "jsonwebtoken";

import app from "../app.js";
import User from "../models/User.js";
import { canManageAccounts } from "../utils/permissions.js";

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

const pendingSignup = async () => {
  const [user] = await makeUser({ username: "applicant", isVerified: true, approvalStatus: "pending" });
  return user;
};

describe("canManageAccounts", () => {
  it("allows administrators, user managers and developers only", () => {
    expect(canManageAccounts({ isAdmin: true, userType: "administrator" })).toBe(true);
    expect(canManageAccounts({ canManageUsers: true, userType: "co-admin" })).toBe(true);
    expect(canManageAccounts({ userType: "developer" })).toBe(true);
    expect(canManageAccounts({ canAccessDeveloper: true })).toBe(true);
    // A co-admin's leftover isAdmin flag is not enough.
    expect(canManageAccounts({ isAdmin: true, userType: "co-admin" })).toBe(false);
    expect(canManageAccounts({ userType: "guest", canViewPayroll: true })).toBe(false);
    expect(canManageAccounts(null)).toBe(false);
  });
});

describe("without user-management rights", () => {
  let token;
  beforeEach(async () => {
    [, token] = await makeUser({ username: "plainhr", userType: "guest", canViewEmployees: true });
  });

  it("cannot approve a signup", async () => {
    const applicant = await pendingSignup();
    const res = await request(app)
      .put(`/api/users/${applicant._id}/approve`)
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(403);
    expect((await User.findById(applicant._id)).approvalStatus).toBe("pending");
  });

  it("cannot reject a signup", async () => {
    const applicant = await pendingSignup();
    const res = await request(app)
      .put(`/api/users/${applicant._id}/reject`)
      .set("Authorization", `Bearer ${token}`)
      .send({ reason: "no" });
    expect(res.status).toBe(403);
    expect((await User.findById(applicant._id)).approvalStatus).toBe("pending");
  });

  it("cannot list signup requests", async () => {
    await pendingSignup();
    const res = await request(app)
      .get("/api/users/signups?status=all")
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(403);
    expect(res.body.data).toBeUndefined();
  });

  it("a co-admin holding only the leftover isAdmin flag is refused too", async () => {
    const [, coAdminToken] = await makeUser({ username: "coadmin", userType: "co-admin", isAdmin: true });
    const applicant = await pendingSignup();
    const res = await request(app)
      .put(`/api/users/${applicant._id}/approve`)
      .set("Authorization", `Bearer ${coAdminToken}`);
    expect(res.status).toBe(403);
    expect((await User.findById(applicant._id)).approvalStatus).toBe("pending");
  });
});

describe("with user-management rights", () => {
  it("a user manager can list, approve and reject signups", async () => {
    const [, token] = await makeUser({ username: "manager", userType: "co-admin", canManageUsers: true });
    const applicant = await pendingSignup();
    const [other] = await makeUser({ username: "other", isVerified: true, approvalStatus: "pending" });

    const list = await request(app).get("/api/users/signups").set("Authorization", `Bearer ${token}`);
    expect(list.status).toBe(200);
    expect(list.body.data.map((u) => u.username).sort()).toEqual(["applicant", "other"]);

    const approve = await request(app)
      .put(`/api/users/${applicant._id}/approve`)
      .set("Authorization", `Bearer ${token}`);
    expect(approve.status).toBe(200);
    expect((await User.findById(applicant._id)).approvalStatus).toBe("approved");

    const reject = await request(app)
      .put(`/api/users/${other._id}/reject`)
      .set("Authorization", `Bearer ${token}`)
      .send({ reason: "Not an EMB R3 employee" });
    expect(reject.status).toBe(200);
    const rejected = await User.findById(other._id).lean();
    expect(rejected.approvalStatus).toBe("rejected");
    expect(rejected.rejectionReason).toBe("Not an EMB R3 employee");
  });

  it("a developer can approve", async () => {
    const [, token] = await makeUser({ username: "dev", userType: "developer" });
    const applicant = await pendingSignup();
    const res = await request(app)
      .put(`/api/users/${applicant._id}/approve`)
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
  });

  it("answers 400 for a malformed id instead of a server error", async () => {
    const [, token] = await makeUser({ username: "dev", userType: "developer" });
    const res = await request(app)
      .put("/api/users/not-an-id/approve")
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(400);
  });
});
