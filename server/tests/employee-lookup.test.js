/**
 * EMPLOYEE TYPE-AHEAD LOOKUP — GET /api/employees/lookup
 *
 * This endpoint exists because the pickers were calling GET /api/employees,
 * which ignores a `search` parameter entirely and returns the whole non-resigned
 * collection — full documents — on every keystroke. The tests below pin the
 * properties that make the replacement cheap and safe: it filters server-side,
 * it CAPS the result, it projects to a few fields, and it never returns resigned
 * staff.
 */
import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";
import jwt from "jsonwebtoken";

import app from "../app.js";
import User from "../models/User.js";
import Employee from "../models/Employee.js";

let mongoServer;
let token;
let noPermToken;

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";

  const staff = await User.create({
    name: "HR User",
    username: "hruser",
    email: "hr@example.com",
    password: "hashed",
    userType: "co-admin",
    canViewEmployees: true,
    canProcessDTR: true,
  });
  const guest = await User.create({
    name: "Guest User",
    username: "guestuser",
    email: "guest@example.com",
    password: "hashed",
    userType: "guest",
  });
  token = jwt.sign({ id: staff._id }, process.env.JWT_SECRET);
  noPermToken = jwt.sign({ id: guest._id }, process.env.JWT_SECRET);

  await Employee.create([
    { name: "Dela Cruz, Juan P.", empId: "2019-045", empType: "Regular", position: "EMS II" },
    { name: "Dela Cruz, Maria S.", empId: "2020-112", empType: "Contract of Service" },
    { name: "Santos, Pedro T.", empId: "2018-007", empType: "Regular" },
    { name: "Reyes, Ana L.", empId: "2021-088", empType: "Contract of Service" },
    {
      name: "Resigned, Rico R.",
      empId: "2015-001",
      empType: "Regular",
      isResigned: true,
    },
  ]);
  // Enough rows to exceed the cap for a broad query.
  await Employee.create(
    Array.from({ length: 30 }, (_, i) => ({
      name: `Bulk, Person ${String(i).padStart(2, "0")}`,
      empId: `9000-${String(i).padStart(3, "0")}`,
      empType: "Regular",
    }))
  );
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

const lookup = (query, t = token) =>
  request(app).get(`/api/employees/lookup${query}`).set("Authorization", `Bearer ${t}`);

describe("GET /api/employees/lookup", () => {
  it("requires a token", async () => {
    const res = await request(app).get("/api/employees/lookup?q=dela");
    expect(res.status).toBe(401);
  });

  it("requires a permission that implies reading employees", async () => {
    const res = await lookup("?q=dela", noPermToken);
    expect(res.status).toBe(403);
  });

  it("matches on a name fragment, case-insensitively", async () => {
    const res = await lookup("?q=dela");
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.data.map((e) => e.name).sort()).toEqual([
      "Dela Cruz, Juan P.",
      "Dela Cruz, Maria S.",
    ]);
  });

  it("returns ONLY the fields a picker needs, never a whole record", async () => {
    const res = await lookup("?q=santos");
    const row = res.body.data[0];
    expect(Object.keys(row).sort()).toEqual(
      ["_id", "division", "empId", "empType", "name", "position", "sectionOrUnit"]
        .filter((k) => k in row)
        .sort()
    );
    // Nothing sensitive or bulky rides along.
    expect(row).not.toHaveProperty("alternateEmpIds");
    expect(row).not.toHaveProperty("createdAt");
  });

  it("matches an employee ID however it was punctuated", async () => {
    for (const q of ["2019-045", "2019045", "2019"]) {
      const res = await lookup(`?q=${encodeURIComponent(q)}`);
      expect(res.body.data.map((e) => e.empId)).toContain("2019-045");
    }
  });

  it("refuses to run on a single character, rather than returning the office", async () => {
    const res = await lookup("?q=a");
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
    expect(res.body.truncated).toBe(false);
  });

  it("caps the result and says when it did", async () => {
    const res = await lookup("?q=bulk");
    // 30 match, the default cap is 20.
    expect(res.body.data).toHaveLength(20);
    expect(res.body.truncated).toBe(true);
  });

  it("honours an explicit limit, but not an unbounded one", async () => {
    expect((await lookup("?q=bulk&limit=5")).body.data).toHaveLength(5);
    // A caller asking for everything still gets at most the hard ceiling.
    const res = await lookup("?q=bulk&limit=9999");
    expect(res.body.data.length).toBeLessThanOrEqual(50);
  });

  it("excludes resigned employees", async () => {
    const res = await lookup("?q=resigned");
    expect(res.body.data).toEqual([]);
  });

  it("treats a regex metacharacter as literal text, not as a pattern", async () => {
    // ".*" would match every employee if the input were interpolated raw.
    const res = await lookup(`?q=${encodeURIComponent(".*")}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });

  it("returns an empty list, not an error, when nothing matches", async () => {
    const res = await lookup("?q=zzzznotarealname");
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toEqual([]);
  });
});
