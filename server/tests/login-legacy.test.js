/**
 * LOGIN — accounts created before newer User fields existed.
 *
 * login() reads the raw document so a missing approvalStatus is seen as
 * "legacy" (auto-approve) rather than the schema default "pending". The
 * response must still carry schema defaults, or fields such as
 * showSalaryAmounts (default true) come back missing and the client treats
 * them as false.
 */
import mongoose from "mongoose";
import request from "supertest";
import bcrypt from "bcrypt";
import { MongoMemoryServer } from "mongodb-memory-server";
import { jest } from "@jest/globals";

import app from "../app.js";
import User from "../models/User.js";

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

// Insert through the driver so Mongoose does not fill in defaults — this is
// what an account created by an older version of the app looks like.
const insertLegacyUser = async () => {
  const password = await bcrypt.hash("Secret123!", 10);
  await User.collection.insertOne({
    name: "Legacy HR",
    username: "legacyhr",
    email: "legacyhr@example.com",
    password,
    isVerified: true,
    canViewDTR: true,
  });
};

describe("POST /api/users/login for a legacy account", () => {
  it("auto-approves it and returns schema defaults for fields never stored", async () => {
    await insertLegacyUser();

    const res = await request(app)
      .post("/api/users/login")
      .send({ username: "legacyhr", password: "Secret123!" });

    expect(res.status).toBe(200);
    expect(res.body.token).toEqual(expect.any(String));
    expect(res.body.user).toMatchObject({
      username: "legacyhr",
      approvalStatus: "approved",
      isOnline: true,
      canViewDTR: true,
      showSalaryAmounts: true,
      userType: "guest",
      theme: "light",
    });
    expect(res.body.user.password).toBeUndefined();

    const stored = await User.collection.findOne({ username: "legacyhr" });
    expect(stored.approvalStatus).toBe("approved");
  });

  it("still refuses a wrong password", async () => {
    await insertLegacyUser();

    const res = await request(app)
      .post("/api/users/login")
      .send({ username: "legacyhr", password: "wrong" });

    expect(res.status).toBe(400);
  });

  it("signs in while the database refuses writes (Atlas storage quota)", async () => {
    await insertLegacyUser();
    const quotaError = Object.assign(
      new Error("you are over your space quota, using 528 MB of 512 MB. Writes are blocked on your cluster."),
      { code: 8000, codeName: "AtlasError" }
    );
    const updateSpy = jest.spyOn(User, "updateOne").mockImplementation(() => Promise.reject(quotaError));
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await request(app)
        .post("/api/users/login")
        .send({ username: "legacyhr", password: "Secret123!" });

      expect(res.status).toBe(200);
      expect(res.body.token).toEqual(expect.any(String));
      expect(res.body.user.approvalStatus).toBe("approved");
      expect(updateSpy).toHaveBeenCalled();
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("[login]"), expect.stringContaining("space quota"));
    } finally {
      updateSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });
});
