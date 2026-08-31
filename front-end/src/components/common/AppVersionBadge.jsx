import React from "react";
import { Tooltip } from "antd";
import dayjs from "dayjs";
import "./appversionbadge.css";

/**
 * WHICH BUILD AM I LOOKING AT
 * ===========================
 * Sits at the foot of the sider. After a release, "did the update actually go
 * out?" and "is this the build with the fix?" were questions that could only be
 * answered by asking someone; now the running app says so itself.
 *
 * The values come from Vite's `define` at build time (see vite.config.js), so
 * they describe the BUNDLE — not whatever package.json happens to say on the
 * machine reading this.
 *
 * A trailing "+" on the commit means the bundle was built from a working tree
 * with uncommitted changes, so it matches no commit in the repository. That is
 * normal locally and worth noticing on a server.
 */

// Guarded so the component still renders under a runner that does not apply
// Vite's define (a unit test, Storybook), instead of throwing on an undefined
// global and taking the whole sider down with it.
const VERSION = typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "dev";
const BUILD = typeof __APP_BUILD__ !== "undefined" ? __APP_BUILD__ : "local";
const BUILD_TIME = typeof __APP_BUILD_TIME__ !== "undefined" ? __APP_BUILD_TIME__ : null;

const AppVersionBadge = () => {
  const built = BUILD_TIME ? dayjs(BUILD_TIME) : null;
  const builtLabel = built?.isValid() ? built.format("MMM D, YYYY h:mm A") : "unknown";
  const isDirty = BUILD.endsWith("+");

  const tip = (
    <div style={{ fontSize: 12, lineHeight: 1.6 }}>
      <div>
        <strong>EMBR3 DTR &amp; Payroll</strong>
      </div>
      <div>Version {VERSION}</div>
      <div>Build {BUILD}</div>
      <div>Built {builtLabel}</div>
      {isDirty && (
        <div style={{ marginTop: 4 }}>
          &ldquo;+&rdquo; = built from uncommitted changes
        </div>
      )}
    </div>
  );

  return (
    <Tooltip title={tip} placement="right">
      <div
        className="app-version"
        // The commit is not on screen, but it belongs in the accessible name —
        // it is what support actually needs.
        aria-label={`Version ${VERSION}, build ${BUILD}`}
      >
        {/* Version only. The commit and build time stay in the tooltip —
            they answer a support question, not a glance. */}
        <span className="app-version__version">v{VERSION}</span>
      </div>
    </Tooltip>
  );
};

export default AppVersionBadge;
