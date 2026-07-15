import axiosInstance from "../api/axiosInstance";

let lastKey = "";
let lastAt = 0;

/**
 * Best-effort, fire-and-forget report of an unhandled runtime error to the
 * backend (POST /bug-report/runtime). The server dedupes by message+page and
 * increments a count instead of creating duplicate records; this client-side
 * throttle just avoids flooding the network if the same error fires in a
 * tight loop (e.g. a repeatedly re-thrown render error).
 */
export default function reportRuntimeError({ message, stack, pageUrl } = {}) {
  try {
    if (!message) return;
    const page = pageUrl || (typeof window !== "undefined" ? window.location.href : "");
    const key = `${message}|${page}`;
    const now = Date.now();
    if (key === lastKey && now - lastAt < 5000) return;
    lastKey = key;
    lastAt = now;

    axiosInstance
      .post("/bug-report/runtime", {
        message: String(message).slice(0, 500),
        stack: stack ? String(stack).slice(0, 4000) : "",
        pageUrl: page,
        userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "",
      })
      .catch(() => {});
  } catch {
    // Error reporting must never itself throw.
  }
}
