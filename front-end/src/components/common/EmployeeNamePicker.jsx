import { useCallback, useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { AutoComplete, Spin } from "antd";
import { lookupEmployees } from "../../api/leaveOffsetAPI";

/**
 * Type-ahead over the CURRENT employee list that yields a name.
 *
 * Organisational settings used to be typed by hand, which meant a chief's name
 * on the dashboard chart could drift from the same person's name on their
 * employee record — a rename in Employees left the chart stale, and a typo was
 * invisible. Picking from the records keeps the two spelling the same person
 * the same way, and hands back the employee id so the chart can re-resolve the
 * name later if the record changes.
 *
 * Free text is still accepted: not every position on a chart is filled by
 * somebody who exists in the employee collection.
 */
export default function EmployeeNamePicker({
  value,
  onChange,
  onPick,
  placeholder = "Search employees by name or ID",
  disabled = false,
  allowClear = true,
}) {
  const [options, setOptions] = useState([]);
  const [loading, setLoading] = useState(false);
  const debounce = useRef();
  const abort = useRef();
  const seq = useRef(0);
  const cache = useRef(new Map());

  // A late answer for an abandoned keystroke must never overwrite the list.
  useEffect(
    () => () => {
      clearTimeout(debounce.current);
      abort.current?.abort();
    },
    []
  );

  const run = useCallback(async (q) => {
    const cached = cache.current.get(q);
    if (cached) {
      setOptions(cached);
      setLoading(false);
      return;
    }
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await lookupEmployees(q, controller.signal);
      if (mine !== seq.current) return;
      const opts = (res?.data || []).map((e) => ({
        key: e._id,
        // The input takes the plain name; the label carries the id so two
        // people with similar names stay distinguishable in the list.
        value: e.name || "",
        empId: e.empId || "",
        label: `${e.empId || "—"} — ${e.name}${
          e.sectionOrUnit ? ` · ${e.sectionOrUnit}` : ""
        }`,
      }));
      if (cache.current.size > 50) cache.current.clear();
      cache.current.set(q, opts);
      setOptions(opts);
    } catch (err) {
      // Aborting is the expected outcome of typing, not a failure.
      if (err?.name === "CanceledError" || err?.code === "ERR_CANCELED") return;
      if (mine === seq.current) setOptions([]);
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, []);

  const search = useCallback(
    (text) => {
      const q = String(text || "").trim();
      clearTimeout(debounce.current);
      if (q.length < 2) {
        setOptions([]);
        setLoading(false);
        return;
      }
      debounce.current = setTimeout(() => run(q), 250);
    },
    [run]
  );

  return (
    <AutoComplete
      value={value}
      options={options}
      onSearch={search}
      onChange={onChange}
      onSelect={(val, option) => {
        onChange?.(val);
        onPick?.({ name: val, empId: option?.empId || "" });
      }}
      placeholder={placeholder}
      disabled={disabled}
      allowClear={allowClear}
      filterOption={false}
      notFoundContent={loading ? <Spin size="small" /> : "No matching employee"}
      style={{ width: "100%" }}
    />
  );
}

EmployeeNamePicker.propTypes = {
  value: PropTypes.string,
  onChange: PropTypes.func,
  onPick: PropTypes.func,
  placeholder: PropTypes.string,
  disabled: PropTypes.bool,
  allowClear: PropTypes.bool,
};
