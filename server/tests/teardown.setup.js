/**
 * Per-suite safety net: release long-lived resources the application module
 * graph owns, so a suite cannot leave a handle open and stall the runner.
 *
 * Individual suites still close what they create (their in-memory MongoDB, their
 * mongoose connection); this only covers module-level singletons a test has no
 * natural place to clean up.
 */
import { closeEmailTransport } from "../utils/email.js";

afterAll(() => {
  // Pooled SMTP transports hold sockets and a keep-alive timer. Harmless no-op
  // when the suite never sent mail.
  closeEmailTransport();
});
