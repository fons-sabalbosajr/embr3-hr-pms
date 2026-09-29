/**
 * Per-suite safety net: release long-lived resources the application module
 * graph owns, so a suite cannot leave a handle open and stall the runner.
 *
 * Individual suites still close what they create (their in-memory MongoDB, their
 * mongoose connection); this only covers module-level singletons a test has no
 * natural place to clean up.
 */
import { jest } from "@jest/globals";
import { closeEmailTransport } from "../utils/email.js";
import { MongoMemoryServer } from "mongodb-memory-server";

// The first mongod spawn in a process can take ~20 s on Windows (the binary is
// scanned by Defender on every fresh process), which is past the library's
// 10 s default and made every API suite fail in `beforeAll` before a single
// test ran. Every suite calls MongoMemoryServer.create() with no options, so
// the longer launch timeout is applied here once rather than in each file.
// The instance still starts as soon as mongod is ready; this is only a ceiling.
const originalCreate = MongoMemoryServer.create.bind(MongoMemoryServer);
MongoMemoryServer.create = (opts = {}) =>
  originalCreate({
    ...opts,
    instance: { launchTimeout: 120_000, ...(opts.instance || {}) },
  });

// Hooks that wait on that spawn need the same headroom as the spawn itself.
// A hook's own explicit timeout still wins.
jest.setTimeout(150_000);

afterAll(() => {
  // Pooled SMTP transports hold sockets and a keep-alive timer. Harmless no-op
  // when the suite never sent mail.
  closeEmailTransport();
});
