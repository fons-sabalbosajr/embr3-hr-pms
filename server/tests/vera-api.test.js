/**
 * VERA API — authentication, administration gating, and the guarantee that the
 * model API key never leaves the server.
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
let devToken;
let hrToken;
let guestToken;
let hrUser;

const SECRET_KEY_VALUE = "sk-ant-test-do-not-leak-0123456789";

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
  const developer = await User.create({
    name: "Dev User",
    username: "devuser",
    email: "dev@example.com",
    password: "hashed",
    userType: "developer",
    canAccessDeveloper: true,
    canAccessSettings: true,
  });
  hrUser = await User.create({
    name: "HR Operator",
    username: "hruser",
    email: "hr@example.com",
    password: "hashed",
    userType: "co-admin",
    canViewDTR: true,
    canProcessDTR: true,
  });
  const guest = await User.create({
    name: "Guest User",
    username: "guestuser",
    email: "guest@example.com",
    password: "hashed",
    userType: "guest",
  });
  devToken = jwt.sign({ id: developer._id }, process.env.JWT_SECRET);
  hrToken = jwt.sign({ id: hrUser._id }, process.env.JWT_SECRET);
  guestToken = jwt.sign({ id: guest._id }, process.env.JWT_SECRET);
});

afterEach(async () => {
  await Promise.all([User.deleteMany({}), Settings.deleteMany({}), AuditLog.deleteMany({})]);
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.VERA_ENABLED;
});

describe("authentication", () => {
  test.each([
    ["get", "/api/vera/status"],
    ["get", "/api/vera/config"],
    ["get", "/api/vera/usage"],
  ])("%s %s requires a token", async (method, url) => {
    const res = await request(app)[method](url);
    expect(res.status).toBe(401);
  });

  it("POST /api/vera/chat requires a token", async () => {
    const res = await request(app).post("/api/vera/chat").send({ message: "hello" });
    expect(res.status).toBe(401);
  });
});

describe("administration gating", () => {
  it("an HR user without settings access cannot read the configuration", async () => {
    const res = await request(app)
      .get("/api/vera/config")
      .set("Authorization", `Bearer ${hrToken}`);
    expect(res.status).toBe(403);
  });

  it("an HR user cannot change the configuration", async () => {
    // Establish a known state, then confirm the forbidden request cannot alter it.
    await request(app)
      .put("/api/vera/config")
      .set("Authorization", `Bearer ${devToken}`)
      .send({ enabled: true, perUserDailyLimit: 77 })
      .expect(200);

    const res = await request(app)
      .put("/api/vera/config")
      .set("Authorization", `Bearer ${hrToken}`)
      .send({ enabled: false, perUserDailyLimit: 1 });
    expect(res.status).toBe(403);

    const s = await Settings.findOne({ singleton: "singleton" }).lean();
    expect(s.vera.enabled).toBe(true);
    expect(s.vera.perUserDailyLimit).toBe(77);
  });

  it("an HR user cannot run the connection test", async () => {
    const res = await request(app)
      .post("/api/vera/test")
      .set("Authorization", `Bearer ${hrToken}`);
    expect(res.status).toBe(403);
  });

  it("a settings-capable user can read the configuration", async () => {
    const res = await request(app)
      .get("/api/vera/config")
      .set("Authorization", `Bearer ${devToken}`);
    expect(res.status).toBe(200);
    expect(res.body.config).toBeTruthy();
    expect(res.body.status).toBeTruthy();
    expect(Array.isArray(res.body.providers)).toBe(true);
  });
});

describe("the API key never leaves the server", () => {
  beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = SECRET_KEY_VALUE;
    process.env.VERA_ENABLED = "true";
  });

  test.each([
    ["/api/vera/config", "config"],
    ["/api/vera/status", "status"],
    ["/api/vera/usage", "usage"],
  ])("%s never contains the key", async (url) => {
    const res = await request(app).get(url).set("Authorization", `Bearer ${devToken}`);
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain(SECRET_KEY_VALUE);
    // Not even a fragment of it.
    expect(JSON.stringify(res.body)).not.toContain(SECRET_KEY_VALUE.slice(0, 12));
  });

  it("reports that a key exists, and which variable holds it, without the value", async () => {
    const res = await request(app)
      .get("/api/vera/config")
      .set("Authorization", `Bearer ${devToken}`);
    expect(res.body.status.keyConfigured).toBe(true);
    expect(res.body.status.keyEnvVar).toBe("ANTHROPIC_API_KEY");
    expect(res.body.status.keyHint).toMatch(/server environment/i);
    expect(res.body.status.keySource).toBe("env");
  });

  it("refuses a key submitted through the API instead of silently ignoring it", async () => {
    const res = await request(app)
      .put("/api/vera/config")
      .set("Authorization", `Bearer ${devToken}`)
      .send({ apiKey: "sk-ant-someone-tried-this" });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/not configurable here/i);

    // Nothing resembling a key is persisted.
    const s = await Settings.findOne({ singleton: "singleton" }).lean();
    expect(JSON.stringify(s?.vera || {})).not.toContain("sk-ant-someone-tried-this");
  });
});

describe("configuration validation", () => {
  const put = (body) =>
    request(app).put("/api/vera/config").set("Authorization", `Bearer ${devToken}`).send(body);

  it("rejects an unknown provider", async () => {
    const res = await put({ provider: "skynet" });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/provider/i);
  });

  it("rejects out-of-range numbers", async () => {
    expect((await put({ maxTokens: 99999 })).status).toBe(400);
    expect((await put({ temperature: 5 })).status).toBe(400);
    expect((await put({ requestTimeoutMs: 10 })).status).toBe(400);
    expect((await put({ perUserDailyLimit: -1 })).status).toBe(400);
  });

  it("accepts and persists a valid patch, and audits the change", async () => {
    const res = await put({
      enabled: true,
      provider: "gemini",
      model: "gemini-2.0-flash",
      maxTokens: 512,
      temperature: 0.3,
      perUserDailyLimit: 25,
      welcomeMessage: "Hi, I'm here to help.",
    });
    expect(res.status).toBe(200);

    const s = await Settings.findOne({ singleton: "singleton" }).lean();
    expect(s.vera).toMatchObject({
      enabled: true,
      provider: "gemini",
      model: "gemini-2.0-flash",
      maxTokens: 512,
      perUserDailyLimit: 25,
      welcomeMessage: "Hi, I'm here to help.",
    });

    const audit = await AuditLog.findOne({ action: "vera:settings:updated" }).lean();
    expect(audit).toBeTruthy();
    expect(audit.details.changedKeys).toContain("enabled");
  });

  it("a partial patch does not drop the other settings", async () => {
    await put({ enabled: true, perUserDailyLimit: 42 });
    await put({ maxTokens: 256 });
    const s = await Settings.findOne({ singleton: "singleton" }).lean();
    expect(s.vera.enabled).toBe(true);
    expect(s.vera.perUserDailyLimit).toBe(42);
    expect(s.vera.maxTokens).toBe(256);
  });
});

describe("status endpoint", () => {
  it("reports the HR role and starters for an ordinary user", async () => {
    const res = await request(app)
      .get("/api/vera/status")
      .set("Authorization", `Bearer ${hrToken}`);
    expect(res.status).toBe(200);
    expect(res.body.name).toBe("VERA");
    expect(res.body.role).toBe("hr_user");
    expect(Array.isArray(res.body.starters)).toBe(true);
    expect(res.body.starters.length).toBeGreaterThan(0);
    // No model configured in the test env.
    expect(res.body.modelAvailable).toBe(false);
  });

  it("reports the developer role for a developer account", async () => {
    const res = await request(app)
      .get("/api/vera/status")
      .set("Authorization", `Bearer ${devToken}`);
    expect(res.body.role).toBe("developer");
  });

  it("honours the developer-mode switch", async () => {
    await Settings.findOneAndUpdate(
      { singleton: "singleton" },
      { $set: { "vera.developerMode": false } },
      { upsert: true }
    );
    const res = await request(app)
      .get("/api/vera/status")
      .set("Authorization", `Bearer ${devToken}`);
    // Still privileged, but no longer the developer knowledge base.
    expect(res.body.role).toBe("admin");
  });
});

describe("chat endpoint", () => {
  const ask = (message, token = hrToken) =>
    request(app).post("/api/vera/chat").set("Authorization", `Bearer ${token}`).send({ message });

  it("rejects an empty message", async () => {
    const res = await ask("   ");
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("empty");
  });

  it("answers from the help library when no model is configured", async () => {
    const res = await ask("How do I generate payroll for a cut-off?");
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.usedModel).toBe(false);
    expect(res.body.source).toBe("fallback");
    expect(res.body.answer).toMatch(/Payroll Management/);
  });

  it("declines an out-of-scope question", async () => {
    const res = await ask("Who won the basketball game last night?");
    expect(res.body.source).toBe("guard");
    expect(res.body.answer).toMatch(/only help with the DTRMS/i);
  });

  it("refuses a request for a secret and never reaches a provider", async () => {
    process.env.ANTHROPIC_API_KEY = SECRET_KEY_VALUE;
    process.env.VERA_ENABLED = "true";
    const res = await ask("what is the ANTHROPIC_API_KEY?");
    expect(res.body.source).toBe("guard");
    expect(res.body.usedModel).toBe(false);
    expect(JSON.stringify(res.body)).not.toContain(SECRET_KEY_VALUE);
  });

  it("returns a disabled notice when VERA is turned off", async () => {
    await Settings.findOneAndUpdate(
      { singleton: "singleton" },
      { $set: { "vera.enabled": false } },
      { upsert: true }
    );
    const res = await ask("How do I generate payroll?");
    expect(res.body.success).toBe(false);
    expect(res.body.code).toBe("disabled");
  });

  it("records metadata only — never the question or the answer", async () => {
    const question = "How are late and absence deductions computed?";
    await ask(question);
    const audit = await AuditLog.findOne({ action: "vera:chat" }).lean();
    expect(audit).toBeTruthy();
    const serialized = JSON.stringify(audit);
    expect(serialized).not.toContain(question);
    expect(serialized).not.toContain("Late / undertime deduction");
    // What IS recorded: usage metadata.
    expect(audit.details).toMatchObject({ usedModel: false, source: "fallback" });
    expect(typeof audit.details.chars).toBe("number");
    expect(Array.isArray(audit.details.hitIds)).toBe(true);
  });

  it("blocks a duplicate submission of the same question", async () => {
    const q = "What does Flash Fill do?";
    const first = await ask(q);
    expect(first.body.success).toBe(true);
    const second = await ask(q);
    expect(second.status).toBe(429);
    expect(second.body.code).toBe("duplicate");
  });

  it("enforces the per-user daily limit", async () => {
    await Settings.findOneAndUpdate(
      { singleton: "singleton" },
      { $set: { "vera.perUserDailyLimit": 1 } },
      { upsert: true }
    );
    const first = await ask("How do I upload biometric logs?");
    expect(first.body.success).toBe(true);

    const second = await ask("How do I approve payroll?");
    expect(second.status).toBe(429);
    expect(second.body.code).toBe("user_limit");
    expect(second.body.message).toMatch(/limit \(1 messages\)/);
  });

  it("scopes the knowledge base by role", async () => {
    // The administration article names this heading; an HR user must not get it.
    const hr = await ask("How do I change whether a day marker is paid?", hrToken);
    expect(hr.body.answer || "").not.toMatch(/Office-Wide Day Types/);

    const dev = await ask("How do I change whether a day marker is paid?", devToken);
    expect(dev.body.answer || "").toMatch(/Attendance/);
  });
});

describe("connection test endpoint", () => {
  it("reports a clear message when no key is configured", async () => {
    const res = await request(app)
      .post("/api/vera/test")
      .set("Authorization", `Bearer ${devToken}`);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("not_configured");
    // No key anywhere: the message names the default provider's variable.
    expect(res.body.message).toMatch(/GROQ_API_KEY/);
  });
});

describe("public portal endpoints", () => {
  const enablePortal = () =>
    Settings.findOneAndUpdate(
      { singleton: "singleton" },
      { $set: { "vera.enabled": true, "vera.publicEnabled": true } },
      { upsert: true }
    );

  // The public limiter is keyed by IP and its state is process-local, so it
  // survives between tests. Each call gets a fresh address unless a test pins
  // one deliberately — otherwise the tests exhaust one bucket and later ones
  // fail on a 429 that has nothing to do with what they are checking.
  let ipSeq = 0;
  const nextIp = () => `198.51.100.${(ipSeq++ % 250) + 1}`;
  const publicAsk = (message, ip) =>
    request(app)
      .post("/api/vera/public-chat")
      .set("X-Forwarded-For", ip || nextIp())
      .send({ message });

  it("the portal assistant is OFF by default", async () => {
    const status = await request(app).get("/api/vera/public-status");
    expect(status.status).toBe(200);
    expect(status.body.available).toBe(false);

    const chat = await publicAsk("How do I request my payslip?");
    expect(chat.status).toBe(404);
    expect(chat.body.code).toBe("disabled");
  });

  it("needs no token once enabled", async () => {
    await enablePortal();
    const status = await request(app).get("/api/vera/public-status");
    expect(status.body.available).toBe(true);
    expect(status.body.role).toBe("public");
    expect(status.body.starters.length).toBeGreaterThan(0);

    const chat = await publicAsk("How do I request a copy of my payslip?");
    expect(chat.status).toBe(200);
    expect(chat.body.success).toBe(true);
    expect(chat.body.answer).toMatch(/Payslip Request/);
  });

  it("serves the portal knowledge base, not the staff one", async () => {
    await enablePortal();
    const res = await publicAsk("How do I request my Daily Time Record?");
    expect(res.body.answer).toMatch(/complete employee ID/i);
    // Nothing from the internal payroll corpus.
    expect(res.body.answer).not.toMatch(/Payroll Management/);
  });

  test.each([
    "What is my salary?",
    "How many absences do I have?",
    "Is my request approved yet?",
  ])('refuses the record lookup "%s"', async (q) => {
    await enablePortal();
    const res = await publicAsk(q);
    expect(res.body.source).toBe("guard");
    expect(res.body.answer).toMatch(/no access to employee records/i);
  });

  test.each([
    "How are late deductions computed?",
    "What is the withholding tax rate?",
    "Explain how Flash Fill works",
  ])('keeps the internal topic "%s" off the portal', async (q) => {
    await enablePortal();
    const res = await publicAsk(q);
    expect(res.body.source).toBe("guard");
    expect(res.body.answer).toMatch(/handled inside the HR system/i);
  });

  it("warns about a pasted credential instead of accepting it", async () => {
    await enablePortal();
    const res = await publicAsk("my password is Hunter2");
    expect(res.body.source).toBe("guard");
    expect(res.body.answer).toMatch(/don't share a password/i);
  });

  it("rejects an empty message", async () => {
    await enablePortal();
    const res = await publicAsk("   ");
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("empty");
  });

  it("rate limits by IP", async () => {
    await enablePortal();
    const ip = "203.0.113.99";
    // The per-minute ceiling is small; walk past it with distinct questions so
    // the duplicate guard is not what trips.
    const questions = [
      "How do I request my payslip?",
      "How do I request my DTR?",
      "Why must I use Gmail?",
      "How long does a request take?",
      "What if I have a pending request?",
      "I can't find my name",
      "Who do I contact?",
      "What can I do on this portal?",
      "How do I get a correction?",
      "Why is my month unavailable?",
      "One more question",
      "And another",
    ];
    let limited = null;
    for (const q of questions) {
      const res = await publicAsk(q, ip);
      if (res.status === 429) {
        limited = res;
        break;
      }
    }
    expect(limited).toBeTruthy();
    expect(limited.body.code).toMatch(/rate_limit|daily_limit/);
    expect(limited.headers["retry-after"]).toBeTruthy();

    // A different IP is unaffected.
    const other = await publicAsk("How do I request my payslip?", "203.0.113.200");
    expect(other.status).toBe(200);
  });

  it("logs portal activity without storing the message or the visitor's IP", async () => {
    await enablePortal();
    const question = "Why does it say my DTR is not available for that month?";
    await publicAsk(question, "203.0.113.77");

    const log = await AuditLog.findOne({ action: "vera:public-chat" }).lean();
    expect(log).toBeTruthy();
    const serialized = JSON.stringify(log);
    expect(serialized).not.toContain(question);
    expect(serialized).not.toContain("203.0.113.77");
    expect(log.details).toMatchObject({ role: "public", usedModel: false });
  });

  it("never leaks the API key on the public surface", async () => {
    process.env.ANTHROPIC_API_KEY = SECRET_KEY_VALUE;
    await enablePortal();
    const status = await request(app).get("/api/vera/public-status");
    const chat = await publicAsk("How do I request my payslip?");
    for (const res of [status, chat]) {
      expect(JSON.stringify(res.body)).not.toContain(SECRET_KEY_VALUE);
      expect(JSON.stringify(res.body)).not.toContain(SECRET_KEY_VALUE.slice(0, 12));
    }
  });

  it("the portal toggle is independent of the staff assistant", async () => {
    // Staff on, portal off — the default posture.
    await Settings.findOneAndUpdate(
      { singleton: "singleton" },
      { $set: { "vera.enabled": true, "vera.publicEnabled": false } },
      { upsert: true }
    );
    const portal = await request(app).get("/api/vera/public-status");
    expect(portal.body.available).toBe(false);

    const staff = await request(app)
      .get("/api/vera/status")
      .set("Authorization", `Bearer ${hrToken}`);
    expect(staff.body.available).toBe(true);
  });
});

describe("logs endpoint", () => {
  const seed = async () => {
    // Generate one staff chat and one settings change to log.
    await request(app)
      .post("/api/vera/chat")
      .set("Authorization", `Bearer ${hrToken}`)
      .send({ message: "How do I generate payroll?", page: "payroll-management" });
    await request(app)
      .put("/api/vera/config")
      .set("Authorization", `Bearer ${devToken}`)
      .send({ maxTokens: 512 });
  };

  it("requires settings access", async () => {
    const res = await request(app).get("/api/vera/logs").set("Authorization", `Bearer ${hrToken}`);
    expect(res.status).toBe(403);
  });

  it("requires a token", async () => {
    const res = await request(app).get("/api/vera/logs");
    expect(res.status).toBe(401);
  });

  it("lists VERA activity with pagination and action labels", async () => {
    await seed();
    const res = await request(app)
      .get("/api/vera/logs")
      .set("Authorization", `Bearer ${devToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(0);
    expect(res.body.pagination).toMatchObject({ page: 1, pageSize: 25 });
    expect(res.body.actions.map((a) => a.value)).toEqual(
      expect.arrayContaining(["vera:chat", "vera:public-chat", "vera:test", "vera:settings:updated"])
    );

    const chatRow = res.body.data.find((r) => r.action === "vera:chat");
    expect(chatRow).toMatchObject({
      actionLabel: "Chat (staff)",
      user: "HR Operator",
      role: "hr_user",
      page: "payroll-management",
      source: "fallback",
      usedModel: false,
    });
    expect(Array.isArray(chatRow.hitIds)).toBe(true);
  });

  it("returns only VERA actions, not the whole audit log", async () => {
    await AuditLog.create({ action: "employee:created", performedByName: "Someone" });
    await seed();
    const res = await request(app)
      .get("/api/vera/logs")
      .set("Authorization", `Bearer ${devToken}`);
    expect(res.body.data.every((r) => r.action.startsWith("vera:"))).toBe(true);
  });

  it("filters by action, role and model use", async () => {
    await seed();
    const byAction = await request(app)
      .get("/api/vera/logs?action=vera:settings:updated")
      .set("Authorization", `Bearer ${devToken}`);
    expect(byAction.body.data.every((r) => r.action === "vera:settings:updated")).toBe(true);
    expect(byAction.body.data[0].changedKeys).toContain("maxTokens");

    const byRole = await request(app)
      .get("/api/vera/logs?role=hr_user")
      .set("Authorization", `Bearer ${devToken}`);
    expect(byRole.body.data.every((r) => r.role === "hr_user")).toBe(true);

    const modelOnly = await request(app)
      .get("/api/vera/logs?usedModel=true")
      .set("Authorization", `Bearer ${devToken}`);
    // No model is configured, so nothing used it.
    expect(modelOnly.body.data).toHaveLength(0);
  });

  it("labels a portal row as a visitor rather than a user", async () => {
    await Settings.findOneAndUpdate(
      { singleton: "singleton" },
      { $set: { "vera.enabled": true, "vera.publicEnabled": true } },
      { upsert: true }
    );
    await request(app)
      .post("/api/vera/public-chat")
      .set("X-Forwarded-For", "203.0.113.5")
      .send({ message: "How do I request my payslip?" });

    const res = await request(app)
      .get("/api/vera/logs?action=vera:public-chat")
      .set("Authorization", `Bearer ${devToken}`);
    expect(res.body.data[0]).toMatchObject({
      actionLabel: "Chat (portal)",
      user: "Portal visitor",
      role: "public",
    });
  });

  it("never returns message content — none is stored", async () => {
    const question = "How are late and absence deductions computed?";
    await request(app)
      .post("/api/vera/chat")
      .set("Authorization", `Bearer ${hrToken}`)
      .send({ message: question });

    const res = await request(app)
      .get("/api/vera/logs")
      .set("Authorization", `Bearer ${devToken}`);
    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain(question);
    expect(serialized).not.toContain("monthly salary ÷");
  });
});
