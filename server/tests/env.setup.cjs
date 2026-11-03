/**
 * Test environment guard — runs before any test module is imported.
 *
 * `server/.env` carries real production values (a live Gmail account, real
 * credentials, NODE_ENV=production) and `utils/email.js` calls dotenv.config()
 * at import time. Because dotenv never overwrites variables that are already
 * set, defining these first is what keeps a test run from behaving like
 * production — previously `npm test` opened a real SMTP connection with the
 * production mailbox and actually delivered signup verification emails to the
 * fake addresses in the fixtures.
 *
 * Anything a test genuinely needs to exercise can still be set explicitly in
 * that test; these are only defaults for the process.
 */
process.env.NODE_ENV = "test";

// Never send real mail from a test run.
process.env.DISABLE_EMAIL = "true";
process.env.EMAIL_VERIFY_ON_BOOT = "false";

// Deterministic auth secret so token fixtures do not depend on the local .env.
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";

// Keep tests off the network for integrations that would otherwise dial out.
process.env.DISABLE_GOOGLE_DRIVE = process.env.DISABLE_GOOGLE_DRIVE || "true";

// Never call a real AI vendor from a test. server/.env holds live model keys
// and VERA_ENABLED=true; an empty value here wins over it (dotenv never
// overwrites a variable that is already set). A test that needs a key sets a
// fake one itself.
for (const k of ["GROQ_API_KEY", "GEMINI_API_KEY", "ANTHROPIC_API_KEY", "VERA_ENABLED"]) {
  process.env[k] = "";
}
