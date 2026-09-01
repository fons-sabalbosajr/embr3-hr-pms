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
