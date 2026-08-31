/**
 * WFH GROUPS — the date filter that silently returned nothing
 *
 * `listGroups` built its range filter by spreading the operators into an object
 * that could end up empty:
 *
 *   query.$or = [{
 *     startDate: { ...(start ? { $lte: ... } : {}) },
 *     endDate:   { ...(end   ? { $gte: ... } : {}) },
 *   }];
 *
 * With only one bound supplied, the other side became `{ endDate: {} }` — which
 * in MongoDB matches documents whose `endDate` EQUALS an empty object, i.e.
 * none. Asking for groups from a start date returned an empty list rather than
 * everything from that date onward, and looked exactly like "there are no
 * groups".
 *
 * Also covered: an edit may not empty a group's membership. `createGroup`
 * refused an empty member list but `updateGroup` accepted one, so a group could
 * be saved crediting nobody while still occupying its dates.
 */
import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";
import jwt from "jsonwebtoken";

import app from "../app.js";
import User from "../models/User.js";
import WfhGroup from "../models/WfhGroup.js";

let mongoServer;
let token;

const d = (iso) => new Date(`${iso}T00:00:00+08:00`);

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";
  const staff = await User.create({
    name: "HR User",
    username: "hrwfh",
    email: "hrwfh@example.com",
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

beforeEach(async () => {
  await WfhGroup.deleteMany({});
  await WfhGroup.create([
    {
      name: "January batch",
      startDate: d("2026-01-05"),
      endDate: d("2026-01-09"),
      members: [{ empId: "03-100", employeeName: "Dela Cruz, Ana" }],
    },
    {
      name: "August batch",
      startDate: d("2026-08-10"),
      endDate: d("2026-08-14"),
      members: [
        { empId: "03-200", employeeName: "Santos, Ben" },
        { empId: "03-201", employeeName: "Reyes, Carla" },
      ],
    },
  ]);
});

const list = (qs = "") =>
  request(app).get(`/api/wfh-groups${qs}`).set("Authorization", `Bearer ${token}`);

describe("GET /api/wfh-groups date filtering", () => {
  it("returns everything with no filter", async () => {
    const res = await list();
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
  });

  // The regression: this used to come back empty.
  it("honours a start bound on its own", async () => {
    const res = await list("?start=2026-06-01");
    expect(res.status).toBe(200);
    expect(res.body.data.map((g) => g.name)).toEqual(["August batch"]);
  });

  it("honours an end bound on its own", async () => {
    const res = await list("?end=2026-06-01");
    expect(res.status).toBe(200);
    expect(res.body.data.map((g) => g.name)).toEqual(["January batch"]);
  });

  it("returns groups that overlap a window", async () => {
    // Window sits inside the August group's range — an overlap, not containment.
    const res = await list("?start=2026-08-12&end=2026-08-13");
    expect(res.body.data.map((g) => g.name)).toEqual(["August batch"]);
  });

  it("excludes a group that ends before the window opens", async () => {
    const res = await list("?start=2026-02-01&end=2026-03-01");
    expect(res.body.data).toHaveLength(0);
  });

  it("hides inactive groups unless asked for", async () => {
    await WfhGroup.updateOne({ name: "August batch" }, { $set: { active: false } });
    expect((await list()).body.data).toHaveLength(1);
    expect((await list("?includeInactive=true")).body.data).toHaveLength(2);
  });
});

describe("PUT /api/wfh-groups/:id membership", () => {
  it("refuses to empty a group's membership", async () => {
    const group = await WfhGroup.findOne({ name: "August batch" });
    const res = await request(app)
      .put(`/api/wfh-groups/${group._id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ members: [] });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/at least one member/i);

    const fresh = await WfhGroup.findById(group._id);
    expect(fresh.members).toHaveLength(2);
  });

  it("still allows a genuine membership change", async () => {
    const group = await WfhGroup.findOne({ name: "August batch" });
    const res = await request(app)
      .put(`/api/wfh-groups/${group._id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ members: [{ empId: "03-300", employeeName: "Cruz, Dina" }] });
    expect(res.status).toBe(200);
    expect(res.body.data.members).toHaveLength(1);
    // The name must survive — the picker used to resolve it out of the current
    // search results and store the raw empId when the search had moved on.
    expect(res.body.data.members[0].employeeName).toBe("Cruz, Dina");
  });

  it("leaves membership alone when the field is not sent", async () => {
    const group = await WfhGroup.findOne({ name: "August batch" });
    const res = await request(app)
      .put(`/api/wfh-groups/${group._id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "August batch (revised)" });
    expect(res.status).toBe(200);
    expect(res.body.data.members).toHaveLength(2);
  });
});
