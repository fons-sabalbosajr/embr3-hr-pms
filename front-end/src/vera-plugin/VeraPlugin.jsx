/*!
 * VERA plugin, React wrapper · v1.0.0
 * Copy this file unchanged from the VERA repo (integrations/vera-plugin/client/), next to veraPlugin.js.
 *
 *   <VeraPlugin
 *     system="dtrms"
 *     chatKey={import.meta.env.VITE_VERA_CHAT_KEY}
 *     userId={user?._id}
 *     enabled={!!user}
 *     fetchToken={() => api.get("/vera/token").then((r) => r.data.token)}
 *   />
 *
 * Render it once, in the layout every signed-in page shares. It shows VERA while `enabled` is true,
 * clears the conversation when `userId` changes, and removes VERA when it unmounts or `enabled`
 * turns false (sign-out).
 */
import { useEffect, useRef } from "react";
import { mountVera, unmountVera, VERA_WIDGET_SRC } from "./veraPlugin.js";

export default function VeraPlugin({ system, chatKey, fetchToken, userId = "", enabled = true, src = VERA_WIDGET_SRC, position, open = false }) {
  // Keep the latest fetchToken without re-mounting the widget on every render.
  const tokenRef = useRef(fetchToken);
  useEffect(() => { tokenRef.current = fetchToken; }, [fetchToken]);

  useEffect(() => {
    if (!enabled || !system || !chatKey) { unmountVera(); return; }
    mountVera({
      system, key: chatKey, src, position, open, user: userId || "",
      fetchToken: () => (typeof tokenRef.current === "function" ? tokenRef.current() : ""),
    });
  }, [enabled, system, chatKey, userId, src, position, open]);

  useEffect(() => () => unmountVera(), []);
  return null;
}
