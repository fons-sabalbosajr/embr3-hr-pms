/**
 * Removing an HR user's account (developer only).
 *
 * Used when an HR user has resigned. The login itself is deleted, but nothing
 * that records what the person did is:
 *
 *  - Audit / activity logs stay. Each entry already carries the actor's name
 *    (`performedByName`); entries that lack one are filled in before the
 *    account goes, so the logs still say who did what.
 *  - A `user:account-removed` audit entry keeps a snapshot of the account
 *    (name, username, email, role, linked employee) — never the password.
 *  - Messages, DTR uploads, payroll history etc. keep their references.
 *
 * What goes:
 *  - the User document (so the person drops off Online Users, User Access,
 *    the messaging contact list, and can no longer sign in);
 *  - every live session: open tabs are told and signed out, and any token
 *    they still hold is refused by verifyToken (the account no longer exists);
 *  - their locally stored avatar files.
 *
 * And, since every HR user is also an EMB R3 employee, the linked employee
 * record is moved to Resigned Employees (same as PUT /employees/:id/resign).
 */
import fs from "fs";
import path from "path";
import mongoose from "mongoose";

import User from "../models/User.js";
import Employee from "../models/Employee.js";
import AuditLog from "../models/AuditLog.js";
import { endUserSessions } from "../socket.js";
import { markEmployeeResigned } from "../utils/employeeResignation.js";
import { nameTokens } from "../utils/portalGuard.js";

const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Only developers may remove accounts. */
export const isDeveloperCaller = (u) =>
  Boolean(u && (u.userType === "developer" || u.canAccessDeveloper || u.canSeeDev));

const EMPLOYEE_FIELDS =
  "empId empNo name empType position designation division sectionOrUnit emails isResigned resignedAt";

/**
 * Employee records that are probably this user, best first. Matches the
 * account's email against the employee's emails, then the account's name
 * against the employee's name (every word of the account name must appear, in
 * any order, so "Juan Dela Cruz" finds "DELA CRUZ, JUAN A.").
 */
export const findEmployeeCandidates = async (user, limit = 5) => {
  const out = [];
  const seen = new Set();
  const push = (rows, matchedBy) => {
    for (const r of rows) {
      const k = String(r._id);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ ...r, matchedBy });
    }
  };

  const email = String(user?.email || "").trim();
  if (email) {
    const rows = await Employee.find({
      emails: new RegExp(`^${escapeRe(email)}$`, "i"),
    })
      .select(EMPLOYEE_FIELDS)
      .lean();
    push(rows, "email");
  }

  const tokens = nameTokens(user?.name);
  if (tokens.length >= 2) {
    // Narrow in Mongo by the longest word, then require every word.
    const anchor = [...tokens].sort((a, b) => b.length - a.length)[0];
    const rows = await Employee.find({ name: new RegExp(escapeRe(anchor), "i") })
      .select(EMPLOYEE_FIELDS)
      .limit(200)
      .lean();
    const matches = rows.filter((r) => {
      const have = new Set(nameTokens(r.name));
      return tokens.every((t) => have.has(t));
    });
    push(matches, "name");
  }

  // Active employees before ones already resigned.
  out.sort((a, b) => Number(Boolean(a.isResigned)) - Number(Boolean(b.isResigned)));
  return out.slice(0, limit);
};

/** GET /api/users/:userId/employee-match */
export const getEmployeeMatchForUser = async (req, res) => {
  try {
    if (!isDeveloperCaller(req.user)) {
      return res.status(403).json({ success: false, message: "Only a developer can remove user accounts." });
    }
    const { userId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ success: false, message: "Invalid user id" });
    }
    const user = await User.findById(userId).select("name email username").lean();
    if (!user) return res.status(404).json({ success: false, message: "User not found" });

    const data = await findEmployeeCandidates(user);
    return res.json({ success: true, data });
  } catch (error) {
    console.error("[getEmployeeMatchForUser]", error);
    return res.status(500).json({ success: false, message: "Failed to look up the employee record" });
  }
};

/** Best-effort removal of a user's locally stored avatar folder. */
const removeLocalAvatar = (userId) => {
  try {
    const configured =
      process.env.AVATAR_UPLOAD_DIR || path.resolve(process.cwd(), "server", "uploads");
    const uploadsRoot = path.isAbsolute(configured)
      ? configured
      : path.resolve(process.cwd(), configured);
    const avatarsRoot =
      path.basename(uploadsRoot).toLowerCase() === "avatars"
        ? uploadsRoot
        : path.resolve(uploadsRoot, "avatars");
    const dir = path.resolve(avatarsRoot, String(userId));
    // userId is a validated ObjectId, but never step outside avatarsRoot.
    if (path.dirname(dir) !== avatarsRoot) return;
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  } catch (e) {
    console.warn("[removeUserAccount] avatar cleanup failed:", e.message);
  }
};

/**
 * POST /api/users/:userId/remove
 * body: {
 *   confirm: <the account's username>,
 *   employeeId?: <Employee _id to move to Resigned Employees>,
 *   noEmployeeRecord?: true   // explicitly: this account has no employee record
 *   resignedAt?: <date>, reason?: <string>
 * }
 */
export const removeUserAccount = async (req, res) => {
  try {
    const caller = req.user;
    if (!isDeveloperCaller(caller)) {
      return res.status(403).json({ success: false, message: "Only a developer can remove user accounts." });
    }

    const { userId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ success: false, message: "Invalid user id" });
    }
    const callerId = String(caller._id || caller.id || "");
    if (callerId === String(userId)) {
      return res.status(400).json({ success: false, message: "You cannot remove your own account." });
    }

    const user = await User.findById(userId).select("-password").lean();
    if (!user) return res.status(404).json({ success: false, message: "User not found" });

    const { confirm, employeeId, noEmployeeRecord, resignedAt, reason } = req.body || {};
    if (String(confirm || "").trim() !== String(user.username)) {
      return res.status(400).json({
        success: false,
        message: `Confirmation required: type the username "${user.username}".`,
      });
    }

    // The employee record that goes to Resigned Employees.
    let employee = null;
    if (employeeId) {
      if (!mongoose.Types.ObjectId.isValid(employeeId)) {
        return res.status(400).json({ success: false, message: "Invalid employee id" });
      }
      employee = await Employee.findById(employeeId).lean();
      if (!employee) {
        return res.status(404).json({ success: false, message: "Employee record not found" });
      }
    } else if (noEmployeeRecord !== true) {
      return res.status(400).json({
        success: false,
        message: "Select the employee record of this user, or confirm the account has none.",
      });
    }

    const resignationReason = String(reason || "").trim() || "Resigned";
    let resignedEmployee = null;
    let alreadyResigned = false;
    if (employee) {
      if (employee.isResigned) {
        alreadyResigned = true;
        resignedEmployee = employee;
      } else {
        resignedEmployee = await markEmployeeResigned(
          employee._id,
          { resignedAt, reason: resignationReason, source: "user-account-removal" },
          caller
        );
      }
    }

    const displayName = user.name || user.username || user.email;

    // Keep the logs readable once the account is gone: any entry recorded
    // without a name gets the person's name now.
    try {
      await AuditLog.updateMany(
        {
          performedBy: user._id,
          $or: [
            { performedByName: { $exists: false } },
            { performedByName: null },
            { performedByName: "" },
            { performedByName: "system" },
          ],
        },
        { $set: { performedByName: displayName } }
      );
    } catch (e) {
      console.warn("[removeUserAccount] log backfill failed:", e.message);
    }

    await User.deleteOne({ _id: user._id });

    try {
      await AuditLog.create({
        action: "user:account-removed",
        performedBy: caller._id || caller.id,
        performedByName: caller.name || caller.email || caller.username,
        details: {
          targetUserId: String(user._id),
          targetUserName: displayName,
          username: user.username,
          email: user.email,
          userType: user.userType,
          designation: user.designation,
          position: user.position,
          accountCreatedAt: user.createdAt,
          lastSeenAt: user.lastSeenAt,
          employeeId: resignedEmployee ? String(resignedEmployee._id) : undefined,
          empId: resignedEmployee?.empId,
          employeeName: resignedEmployee?.name,
          employeeAlreadyResigned: alreadyResigned || undefined,
          resignedAt: resignedEmployee?.resignedAt,
          reason: resignationReason,
        },
      });
    } catch (e) {
      console.error("Audit log failed: user:account-removed", e.message);
    }

    endUserSessions(user._id, {
      message: "Your account has been removed by the system administrator.",
    });
    removeLocalAvatar(user._id);

    return res.json({
      success: true,
      message: resignedEmployee
        ? `${displayName}'s account was removed and ${resignedEmployee.name} is now under Resigned Employees.`
        : `${displayName}'s account was removed.`,
      data: {
        userId: String(user._id),
        employee: resignedEmployee
          ? {
              _id: String(resignedEmployee._id),
              empId: resignedEmployee.empId,
              name: resignedEmployee.name,
              resignedAt: resignedEmployee.resignedAt,
              alreadyResigned,
            }
          : null,
      },
    });
  } catch (error) {
    console.error("[removeUserAccount]", error);
    return res.status(500).json({ success: false, message: "Failed to remove the user account" });
  }
};
