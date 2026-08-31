import { useCallback, useRef, useState } from "react";
import axiosInstance from "../api/axiosInstance";

/**
 * UPLOADING WITH SOMETHING TO LOOK AT
 * ===================================
 * Every upload in the app was a button that went into a spinner and stayed
 * there. On a scanned PDF over a slow office connection that is twenty seconds
 * of no information at all — the user cannot tell a large file from a stalled
 * one, so they click again and send it twice.
 *
 * axios reports upload progress through `onUploadProgress`; this wraps it in
 * the small amount of state a progress bar needs, plus the two details that are
 * easy to get wrong:
 *
 *  - `percent` is capped at 99 until the server actually answers. Reaching 100%
 *    means the BYTES are sent, not that the file is stored — Drive still has to
 *    accept it, and a bar that sits at "100%" for another five seconds reads as
 *    a hang.
 *  - `total` can be absent (a stream with no known length), in which case the
 *    bar goes indeterminate rather than showing a nonsense percentage.
 *
 * Returns { upload, percent, status, uploading, loadedBytes, totalBytes, reset }.
 */
export default function useUploadProgress() {
  const [percent, setPercent] = useState(0);
  const [status, setStatus] = useState("idle"); // idle | uploading | finalizing | done | error
  const [loadedBytes, setLoadedBytes] = useState(0);
  const [totalBytes, setTotalBytes] = useState(0);
  const abortRef = useRef(null);

  const reset = useCallback(() => {
    setPercent(0);
    setStatus("idle");
    setLoadedBytes(0);
    setTotalBytes(0);
    abortRef.current = null;
  }, []);

  const cancel = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  /**
   * POST `formData` to `url`, reporting progress.
   * @returns the axios response data
   */
  const upload = useCallback(async (url, formData, config = {}) => {
    const controller = new AbortController();
    abortRef.current = controller;
    setStatus("uploading");
    setPercent(0);
    setLoadedBytes(0);
    setTotalBytes(0);

    try {
      const res = await axiosInstance.post(url, formData, {
        ...config,
        signal: controller.signal,
        headers: { "Content-Type": "multipart/form-data", ...(config.headers || {}) },
        onUploadProgress: (e) => {
          setLoadedBytes(e.loaded || 0);
          if (e.total) {
            setTotalBytes(e.total);
            const pct = Math.round((e.loaded * 100) / e.total);
            // Held at 99 — see the note above about the last percent.
            setPercent(Math.min(99, pct));
            if (pct >= 100) setStatus("finalizing");
          }
        },
      });
      setPercent(100);
      setStatus("done");
      return res.data;
    } catch (err) {
      // A cancel is not a failure; leave the caller to decide what to say.
      setStatus(controller.signal.aborted ? "idle" : "error");
      throw err;
    } finally {
      abortRef.current = null;
    }
  }, []);

  return {
    upload,
    cancel,
    reset,
    percent,
    status,
    uploading: status === "uploading" || status === "finalizing",
    loadedBytes,
    totalBytes,
  };
}

/** Human-readable byte count for the progress caption. */
export function formatBytes(n) {
  const b = Number(n) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`;
  return `${(b / (1024 * 1024)).toFixed(1)} MB`;
}
