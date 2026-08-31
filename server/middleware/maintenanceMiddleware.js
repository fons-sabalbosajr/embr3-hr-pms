import jwt from 'jsonwebtoken';
import Settings from '../models/Settings.js';

/**
 * MAINTENANCE MODE
 * ================
 * Blocks everyone except developers while the system is being updated.
 *
 * THE BYPASS HAS TO IDENTIFY THE CALLER ITSELF
 * --------------------------------------------
 * This runs from `app.use(...)` in app.js, BEFORE any router is mounted — and
 * `verifyToken` is applied inside those routers. So `req.user` is always
 * undefined here, and the old `req.user?.userType === 'developer'` test could
 * never be true: turning maintenance on locked the developer out along with
 * everyone else. Worse, `/api/settings` sits behind this gate, so the only
 * switch that turns maintenance off was itself unreachable — recovery meant
 * editing the database by hand.
 *
 * The token is therefore decoded here, best-effort. A missing or invalid token
 * simply means "not a developer"; it is never an auth error at this layer,
 * because the real auth check still happens downstream.
 */

/** Best-effort: who is calling, if they presented a usable token. */
async function resolveCaller(req) {
  if (req.user) return req.user; // already resolved upstream
  const header = req.headers?.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  try {
    const decoded = jwt.verify(header.split(' ')[1], process.env.JWT_SECRET);
    if (!decoded?.id) return decoded || null;
    const { default: User } = await import('../models/User.js');
    const user = await User.findById(decoded.id).select('userType canSeeDev').lean();
    return user ? { ...decoded, ...user } : decoded;
  } catch {
    // Expired, forged or malformed — not a developer, and not our error to raise.
    return null;
  }
}

const isDeveloper = (user) => user?.userType === 'developer';

/** True when maintenance is on AND we are inside its window (if one is set). */
export function maintenanceIsActive(maintenance, now = new Date()) {
  if (!maintenance?.enabled) return false;
  // No window means "until someone turns it off", which is what an unplanned
  // outage needs. A window means only block inside it.
  const { startDate, endDate } = maintenance;
  if (startDate && now < new Date(startDate)) return false;
  if (endDate && now > new Date(endDate)) return false;
  return true;
}

export default async function maintenanceMiddleware(req, res, next) {
  try {
    const settings = await Settings.getSingleton();
    const maintenance = settings?.maintenance;
    if (!maintenanceIsActive(maintenance)) return next();

    const caller = await resolveCaller(req);
    if (isDeveloper(caller)) {
      // Let the app show the developer that maintenance is on rather than
      // leaving them guessing why other people cannot get in.
      res.setHeader('X-Maintenance-Mode', 'active');
      req.user = req.user || caller;
      return next();
    }

    return res.status(503).json({
      message: maintenance.message || 'The system is under maintenance. Please try again later.',
      maintenance: {
        enabled: true,
        startDate: maintenance.startDate || null,
        endDate: maintenance.endDate || null,
      },
    });
  } catch (err) {
    // A settings read failure must not take the whole API down with it.
    console.error('Maintenance middleware error:', err);
    return next();
  }
}

/**
 * Returns the flat feature-maintenance map for the front-end.
 * Developers see everything — this is only for non-dev users.
 */
export async function getFeatureMaintenanceStatus(req, res) {
  try {
    const settings = await Settings.getSingleton();
    const fm = settings?.featureMaintenance;
    const obj = {};
    if (fm && typeof fm.forEach === 'function') {
      fm.forEach((val, key) => {
        obj[key] = { enabled: val.enabled, message: val.message, hidden: val.hidden };
      });
    } else if (fm && typeof fm === 'object') {
      // A lean() read gives a plain object rather than a Map.
      Object.entries(fm).forEach(([key, val]) => {
        obj[key] = { enabled: val?.enabled, message: val?.message, hidden: val?.hidden };
      });
    }
    const dev = isDeveloper(req.user);
    return res.json({
      features: obj,
      isDeveloper: dev,
      // So the developer's own UI can show that maintenance is running.
      maintenance: {
        enabled: !!settings?.maintenance?.enabled,
        active: maintenanceIsActive(settings?.maintenance),
        message: settings?.maintenance?.message || '',
        startDate: settings?.maintenance?.startDate || null,
        endDate: settings?.maintenance?.endDate || null,
      },
    });
  } catch (err) {
    console.error('Feature maintenance status error:', err);
    return res.json({ features: {}, isDeveloper: false });
  }
}
