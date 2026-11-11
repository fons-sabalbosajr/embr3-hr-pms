/**
 * VERA — does this email address belong to the employee who is requesting?
 *
 * The portal already proves the requester controls the inbox (a code is sent
 * there before anything is filed). This check answers the other half: is that
 * inbox plausibly the EMPLOYEE's? It is a deterministic rule check — the same
 * answer every time, no model call, nothing leaves the server.
 *
 *   trusted     the address is already on the employee's record
 *   likely      not on record, but it carries the employee's name
 *               (e.g. juan.delacruz@, jdelacruz@, delacruz.j@)
 *   suspicious  it is on ANOTHER employee's record, was recently used for
 *               another employee's request, or bears no relation to the
 *               employee's name → the request is HELD for HR to review
 */
import Employee from "../models/Employee.js";
import DTRRequest from "../models/DTRRequest.js";
import PayslipRequest from "../models/PayslipRequest.js";
import { nameTokens } from "./portalGuard.js";

const RECENT_DAYS = 60;

const localPart = (email) =>
  String(email || "")
    .toLowerCase()
    .split("@")[0]
    .split("+")[0] // gmail sub-addressing
    .replace(/[^a-z]/g, ""); // dots, digits, underscores do not identify anyone

/** Does the mailbox name carry the employee's name? */
export function emailResemblesName(email, name) {
  const local = localPart(email);
  if (local.length < 3) return false;
  const tokens = nameTokens(name);
  if (!tokens.length) return false;

  // Any full name word of 3+ letters ("juan", "cruz", "santos").
  if (tokens.some((t) => t.length >= 3 && local.includes(t))) return true;

  // Compound surnames written together ("dela" + "cruz" → "delacruz").
  for (let i = 0; i < tokens.length - 1; i++) {
    if (local.includes(tokens[i] + tokens[i + 1])) return true;
  }

  // Initials + a 2-letter surname, or all initials joined ("jdc", "jddc").
  const initials = tokens.map((t) => t[0]).join("");
  return initials.length >= 3 && local.includes(initials);
}

/**
 * @param {object} employee  Employee doc (needs _id, empId, name, emails)
 * @param {string} email
 * @returns {Promise<{ verdict: "trusted"|"likely"|"suspicious", reasons: string[] }>}
 */
export async function assessEmailOwnership(employee, email) {
  const addr = String(email || "").trim().toLowerCase();
  const onRecord = (employee.emails || []).map((e) => String(e).trim().toLowerCase());
  if (onRecord.includes(addr)) {
    return { verdict: "trusted", reasons: ["The address is on the employee's record."] };
  }

  const reasons = [];

  // On someone else's record?
  const other = await Employee.findOne({
    _id: { $ne: employee._id },
    emails: { $elemMatch: { $regex: `^${addr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
  })
    .select("empId")
    .lean();
  if (other) reasons.push("The address is on another employee's record.");

  // Used recently for a different employee's request?
  const since = new Date(Date.now() - RECENT_DAYS * 24 * 60 * 60 * 1000);
  const emailRx = new RegExp(`^${addr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i");
  const [dtrOther, payOther] = await Promise.all([
    DTRRequest.exists({ email: emailRx, employeeId: { $ne: String(employee.empId) }, createdAt: { $gte: since } }),
    PayslipRequest.exists({ email: emailRx, employeeId: { $ne: String(employee.empId) }, createdAt: { $gte: since } }),
  ]);
  if (dtrOther || payOther) {
    reasons.push(`The address was used for another employee's request in the last ${RECENT_DAYS} days.`);
  }

  const resembles = emailResemblesName(addr, employee.name);
  if (!resembles) reasons.push("The address is not on record and does not resemble the employee's name.");

  if (reasons.length) return { verdict: "suspicious", reasons };
  return {
    verdict: "likely",
    reasons: ["The address is not on record yet, but it carries the employee's name."],
  };
}
