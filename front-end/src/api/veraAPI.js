import axiosInstance from "./axiosInstance";

/**
 * VERA assistant API client.
 *
 * The browser never talks to a model vendor — every call goes to this server,
 * which holds the API key in its environment. Nothing here sends an employee
 * record, a salary or a payroll figure: only the typed question, the recent
 * conversation, and the NAME of the current page.
 */

/** Launcher state, starters and whether answers are model-phrased. */
export const getVeraStatus = async () => {
  const res = await axiosInstance.get("/vera/status");
  return res.data;
};

/**
 * Ask VERA a question.
 * @param {{message: string, history?: Array<{role:"user"|"assistant", content:string}>, page?: string}} payload
 */
export const askVera = async ({ message, history = [], page = "", model }) => {
  // `model`: "provider|model" chosen in the chat (developer only); absent for
  // VERA's own choice. The server ignores it for anyone else.
  const res = await axiosInstance.post("/vera/chat", {
    message,
    history,
    page,
    ...(model ? { model } : {}),
  });
  return res.data;
};

/** The models the developer may choose in the chat, with how each stands. */
export const getVeraChatModels = async () => {
  const res = await axiosInstance.get("/vera/chat-models");
  return res.data;
};

// ── Public employee request portal (no authentication) ───────────────────────
// A separate, deliberately narrow surface: the portal knowledge base only, every
// record lookup refused server-side, and IP rate limited. Off unless an
// administrator has enabled it.

/**
 * @param {string} [page] Which public surface is asking. The sign-in page and
 *   the request portal share one knowledge base and one set of guards, but open
 *   with different greetings and starter questions.
 */
export const getVeraPublicStatus = async (page = "") => {
  const res = await axiosInstance.get("/vera/public-status", {
    params: page ? { page } : undefined,
  });
  return res.data;
};

export const askVeraPublic = async ({ message, history = [], page = "" }) => {
  const res = await axiosInstance.post("/vera/public-chat", { message, history, page });
  return res.data;
};

// ── Administration ───────────────────────────────────────────────────────────

export const getVeraConfig = async () => {
  const res = await axiosInstance.get("/vera/config");
  return res.data;
};

export const updateVeraConfig = async (config) => {
  const res = await axiosInstance.put("/vera/config", config);
  return res.data;
};

/** Low-token round-trip proving the server's key and model work. */
export const testVeraConnection = async () => {
  const res = await axiosInstance.post("/vera/test");
  return res.data;
};

export const getVeraUsage = async () => {
  const res = await axiosInstance.get("/vera/usage");
  return res.data;
};

/** Each model VERA may use: status, rest, today's and 14 days' use (the Models tab). */
export const getVeraModels = async () => {
  const res = await axiosInstance.get("/vera/models");
  return res.data.data;
};

/**
 * VERA activity log. Metadata only — no question or answer is ever stored, so
 * none can be listed.
 * @param {{action?:string, role?:string, source?:string, usedModel?:string,
 *          page?:string, dateFrom?:string, dateTo?:string, search?:string,
 *          pageNum?:number, pageSize?:number}} params
 */
export const getVeraLogs = async (params) => {
  const res = await axiosInstance.get("/vera/logs", { params });
  return res.data;
};

/**
 * Map a router path to the page key the server's PAGE_LABELS understands, so
 * VERA can tailor navigation guidance to where the user actually is.
 * Only a coarse key is sent — never a record id or a query string.
 */
export const pageKeyFromPath = (pathname) => {
  const p = String(pathname || "").toLowerCase();
  const rules = [
    // Sign-in first: it is its own public surface and must not fall through to
    // a staff page key. In this app the sign-in card is served at "/admin"
    // (see App.jsx) — matched EXACTLY, so a future "/administration" page would
    // not be mistaken for the login screen. The other spellings are here so the
    // mapping survives the route being renamed.
    [/^\/(?:admin|login|signin|sign-in|auth)\/?$/, "signin"],
    [/payroll/, "payroll-management"],
    [/view-?dtr|viewdtr/, "view-dtr"],
    [/dtr-?logs|biometric/, "dtr-logs"],
    [/payslip/, "payslip"],
    [/signator/, "signatory"],
    [/system-?report/, "system-reports"],
    [/dtr-?report/, "dtr-reports"],
    [/dtr/, "dtr-process"],
    [/salary/, "salary-info"],
    [/employee/, "employees"],
    [/training/, "trainings"],
    [/holiday|suspension/, "holidays"],
    [/deduction/, "deduction-settings"],
    [/timekeeping|payroll-?setting/, "timekeeping-settings"],
    [/access|user/, "user-access"],
    [/setting/, "settings"],
    [/notification/, "notifications"],
    [/message/, "messaging"],
    [/dashboard|home/, "dashboard"],
  ];
  for (const [re, key] of rules) if (re.test(p)) return key;
  return "";
};
