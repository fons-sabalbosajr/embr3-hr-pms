import { useEffect, useRef, useState } from "react";
import { Input } from "antd";
import { IdcardOutlined, CheckCircleFilled, LoadingOutlined, InfoCircleOutlined } from "@ant-design/icons";
import axiosInstance from "../../api/axiosInstance";

/**
 * Employee ID / full name field for the public request portal.
 *
 * There is no dropdown and no list of staff. The server answers only an EXACT
 * match — the full employee ID, or the full name as on record — and then only
 * with that one employee's ID and name, which is shown back here so the
 * requester can confirm it is them.
 *
 * Controlled like an antd input (value / onChange); `onResolved` receives the
 * matched { empId, name } or null.
 */
export default function EmployeeIdentityField({ value = "", onChange, onResolved, id }) {
  const [state, setState] = useState("idle"); // idle | checking | found | none | limited
  const [match, setMatch] = useState(null);
  const timer = useRef();
  const seq = useRef(0);

  useEffect(() => {
    clearTimeout(timer.current);
    const q = String(value || "").trim();
    setMatch(null);
    onResolved?.(null);
    if (q.length < 3) {
      setState("idle");
      return undefined;
    }
    setState("checking");
    const mine = ++seq.current;
    timer.current = setTimeout(async () => {
      try {
        const { data } = await axiosInstance.get("/employees/public/search", { params: { q } });
        if (mine !== seq.current) return;
        const hit = (data?.data || [])[0] || null;
        setMatch(hit);
        setState(hit ? "found" : "none");
        onResolved?.(hit);
      } catch (err) {
        if (mine !== seq.current) return;
        setState(err?.response?.status === 429 ? "limited" : "none");
      }
    }, 450);
    return () => clearTimeout(timer.current);
    // onResolved is a setter from the page; re-running on its identity is not wanted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <div className="rq-identity">
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange?.(e.target.value)}
        placeholder="Full employee ID (e.g. 03-0946) or full name"
        prefix={<IdcardOutlined className="rq-input-icon" />}
        suffix={
          state === "checking" ? (
            <LoadingOutlined className="rq-input-icon" />
          ) : state === "found" ? (
            <CheckCircleFilled style={{ color: "#52c41a" }} />
          ) : (
            <span />
          )
        }
        autoComplete="off"
        allowClear
      />
      <div className={`rq-identity__status rq-identity__status--${state}`} aria-live="polite">
        {state === "found" && match ? (
          <>
            <CheckCircleFilled /> <strong>{match.name}</strong>
            <span className="rq-identity__id">· {match.empId}</span>
          </>
        ) : state === "none" ? (
          <>
            <InfoCircleOutlined /> No exact match. Enter your complete employee ID, or your full name as it
            appears on your records.
          </>
        ) : state === "limited" ? (
          <>
            <InfoCircleOutlined /> Too many lookups — please wait a few minutes.
          </>
        ) : (
          <>For your privacy, other employees&apos; names are never listed.</>
        )}
      </div>
    </div>
  );
}
