import { useEffect, useState } from "react";
import axios from "axios";

// The on/off switch (Settings → Application Settings → Appearance), read from
// the public endpoint so the sign-in pages can use it before anyone logs in.
// Plain axios on purpose: the shared axiosInstance pops an error dialog on a
// failed request, which a decoration must never do. Fetched once per page load
// and shared. Starts "off" so a switched-off season never flashes.
const API_BASE = import.meta.env.VITE_API_URL || "/api";
let settingPromise = null;

export function useHolidayDecorSetting() {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    let alive = true;
    if (!settingPromise) {
      settingPromise = axios
        .get(`${API_BASE}/public/holiday-decor`)
        .then(({ data }) => data?.enabled !== false)
        .catch(() => true);
    }
    settingPromise.then((value) => {
      if (alive) setEnabled(value);
    });
    return () => {
      alive = false;
    };
  }, []);

  return enabled;
}
