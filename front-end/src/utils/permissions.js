/**
 * Does this account's `isAdmin` flag act as a blanket permission bypass?
 *
 * For every role except co-admin, yes. A co-admin's permission flags are
 * authoritative, so an account migrated as "isAdmin without canManageUsers →
 * co-admin" only gets what its User Access switches actually grant.
 *
 * Mirrors the server's `utils/permissions.js`; change both together, otherwise
 * the UI offers actions the API refuses.
 */
export const hasAdminBypass = (user) =>
  Boolean(user?.isAdmin) && user?.userType !== "co-admin";
