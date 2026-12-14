/**
 * Shared authorization predicates.
 *
 * Kept out of the middleware so controllers that do their own inline permission
 * checks can apply exactly the same rule as `requirePermissions()`.
 */

/**
 * Does this account's `isAdmin` flag act as a blanket permission bypass?
 *
 * For every role except co-admin, yes. A co-admin's permission flags are
 * authoritative: that is the whole point of the role. `migrateUserTypes`
 * classified legacy accounts as "isAdmin AND canManageUsers → administrator,
 * isAdmin alone → co-admin", so nearly every co-admin still carries
 * isAdmin=true and would otherwise inherit every permission the User Access
 * switches deny them.
 *
 * The front-end mirrors this in `src/utils/permissions.js`; change both together.
 */
export const hasAdminBypass = (user) =>
  Boolean(user?.isAdmin) && user?.userType !== "co-admin";

/**
 * May this account manage other user accounts: approve, reject or delete
 * signup requests, list them, and change user access?
 *
 * An administrator (admin bypass), anyone granted canManageUsers, or a
 * developer. A co-admin needs canManageUsers itself (see hasAdminBypass).
 */
export const canManageAccounts = (user) =>
  Boolean(
    user &&
      (hasAdminBypass(user) ||
        user.canManageUsers ||
        user.userType === "developer" ||
        user.canAccessDeveloper ||
        user.canSeeDev)
  );
