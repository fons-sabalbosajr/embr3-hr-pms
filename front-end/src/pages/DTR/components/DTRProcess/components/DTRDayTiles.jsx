import React from "react";
import { Popover, Tag, Spin } from "antd";
import {
  CalendarFilled,
  BookFilled,
  LoadingOutlined,
  ThunderboltOutlined,
  HomeOutlined,
  FileProtectOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import { trainingSpan } from "../../../../../utils/trainingSpan";
import isSameOrBefore from "dayjs/plugin/isSameOrBefore";
import isSameOrAfter from "dayjs/plugin/isSameOrAfter";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";

dayjs.extend(isSameOrBefore);
dayjs.extend(isSameOrAfter);
dayjs.extend(utc);
dayjs.extend(timezone);

const LOCAL_TZ = "Asia/Manila";

const parseInLocalTz = (value) => {
  if (!value) return dayjs(NaN); // invalid dayjs instance (dayjs.invalid() is not a valid API)
  if (dayjs.isDayjs && dayjs.isDayjs(value)) return value.tz(LOCAL_TZ);
  if (value instanceof Date || typeof value === "number") return dayjs(value).tz(LOCAL_TZ);
  const s = String(value);
  // If the string already includes a timezone (Z or ±HH:mm), parse then convert.
  const hasZone = /([zZ]|[+-]\d{2}:\d{2})$/.test(s);
  return hasZone ? dayjs(s).tz(LOCAL_TZ) : dayjs.tz(s, LOCAL_TZ);
};

const isNonEmptyTimeString = (v) => {
  if (v == null) return false;
  if (typeof v !== "string") return false;
  const s = v.trim();
  if (!s) return false;
  if (s === "-" || s.toLowerCase() === "n/a") return false;
  // Accept common DTR display formats (we primarily use hh:mm A)
  const d = dayjs(s, ["hh:mm A", "h:mm A", "HH:mm", "H:mm"], true);
  return d.isValid();
};

const hasAnyPunches = (dayLogs) => {
  if (!dayLogs || typeof dayLogs !== "object") return false;
  const values = Object.values(dayLogs);
  for (const v of values) {
    if (Array.isArray(v)) {
      if (v.some(isNonEmptyTimeString)) return true;
      continue;
    }
    if (isNonEmptyTimeString(v)) return true;
  }
  return false;
};

const DTRDayTiles = ({
  days,
  emp,
  selectedRecord,
  holidaysPH,
  getEmployeeDayLogs,
  getTrainingDetailsOnDay,
  divisionColors,
  divisionAcronyms,
  trainingLoading,
  fillResolutions,
  wfhDays,
  leaveOffsetDays,
}) => {
  const loadingIndicator = (
    <LoadingOutlined style={{ fontSize: 10, color: "#8c8c8c" }} spin />
  );
  return (
    <div style={{ display: "flex", gap: 2, marginBottom: 4 }}>
      {days.map((dayNum) => {
        const cutStart = parseInLocalTz(selectedRecord?.DTR_Cut_Off?.start);
        const dateObj = cutStart.isValid()
          ? cutStart.clone().date(dayNum)
          : parseInLocalTz(selectedRecord?.DTR_Cut_Off?.start).date(dayNum);
        const dateKey = dateObj.tz(LOCAL_TZ).format("YYYY-MM-DD");

        const dayLogs = getEmployeeDayLogs(emp, dateKey);
        const hasLogs = hasAnyPunches(dayLogs);

        // Check if this date was filled via Fill Time Records
        const empFill = fillResolutions?.[emp.empId];
        const hasFillResolution = empFill?.[dateKey] != null;

        // Check if WFH day
        const isWfhDay = [emp.empId, ...(emp.alternateEmpIds || [])].some(
          (id) => wfhDays?.[id]?.[dateKey]
        );

        // An approved leave or offset (CTO) filed for this exact date. A filing
        // is stored as a range; the map arrives already expanded to one marker
        // per calendar day, so the label always lands on the day it covers.
        let leaveMarker = null;
        for (const id of [emp.empId, ...(emp.alternateEmpIds || [])]) {
          const found = id ? leaveOffsetDays?.[id]?.[dateKey] : null;
          if (found) {
            leaveMarker = found;
            break;
          }
        }
        const isOffset = leaveMarker?.kind === "offset";

        const dayOfWeek = dateObj.day();
        const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;

        // Check if holiday or suspension (supports ranges)
        const holiday = holidaysPH.find((h) => {
          if (!h) return false;
          const start = h.date ? parseInLocalTz(h.date).format("YYYY-MM-DD") : null;
          if (!start) return false;
          if (h.endDate) {
            const end = parseInLocalTz(h.endDate).format("YYYY-MM-DD");
            return (
              dayjs.tz(dateKey, LOCAL_TZ).isSameOrAfter(start, "day") &&
              dayjs.tz(dateKey, LOCAL_TZ).isSameOrBefore(end, "day")
            );
          }
          return start === dateKey;
        });

        // Check if training
        const training = getTrainingDetailsOnDay(emp, dateKey);
        const isTrainingDay = !!training;

        const weekendBg = "var(--dtr-weekend-bg, rgba(255,230,230,0.3))";
        const holidayBg = "var(--dtr-holiday-bg, rgba(250,173,20,0.18))";
        const trainingBg = "var(--dtr-training-bg, rgba(114,46,209,0.12))";
        const workedWeekendStyle = {
          border: "2px solid var(--dtr-worked-weekend-border, #fa541c)",
          backgroundColor: "var(--dtr-worked-weekend-bg, rgba(250,84,28,0.15))",
        };
        const holidayStyle = {
          border: "2px solid var(--dtr-holiday-border, #faad14)",
          backgroundColor: holidayBg,
        };
        const trainingStyle = {
          border: "2px solid var(--dtr-training-border, #722ed1)",
          backgroundColor: trainingBg,
        };

        const filledStyle = {
          border: "2px solid #1890ff",
          backgroundColor: "rgba(24,144,255,0.12)",
        };

        const wfhBg = "rgba(19,194,194,0.12)";
        const wfhStyle = {
          border: "2px solid #13c2c2",
          backgroundColor: wfhBg,
        };

        // CTO / offset and leave get their own tints so they read as
        // "accounted for" rather than as an unexplained blank day.
        const leaveColor = isOffset ? "#722ed1" : "#08979c";
        const leaveBg = isOffset
          ? "rgba(114,46,209,0.14)"
          : "rgba(8,151,156,0.14)";
        const leaveStyle = {
          border: `2px solid ${leaveColor}`,
          backgroundColor: leaveBg,
        };

        const tileStyle = {
          width: 45,
          minHeight: 48,
          background: isTrainingDay
            ? trainingBg
            : holiday
            ? holidayBg
            : isWeekend
            ? weekendBg
            : leaveMarker && !hasLogs
            ? leaveBg
            : isWfhDay && hasLogs
            ? wfhBg
            : hasLogs
            ? "var(--dtr-haslogs-bg, rgba(82,196,26,0.18))"
            : hasFillResolution
            ? "rgba(24,144,255,0.12)"
            : "var(--dtr-empty-bg, rgba(255,255,255,0.06))",
          border: "1px solid var(--app-border-color, rgba(0,0,0,0.12))",
          borderRadius: 4,
          padding: 4,
          fontSize: 10,
          color: "var(--app-text-color, #141414)",
          flexShrink: 0,
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          gap: 4,
          textAlign: "center",
          whiteSpace: "nowrap",
          fontWeight: (hasLogs || hasFillResolution) ? "600" : "normal",
          cursor: (hasLogs || hasFillResolution || isWfhDay || leaveMarker) ? "pointer" : "default",
          ...(isWeekend && hasLogs ? workedWeekendStyle : {}),
          ...(leaveMarker && !isWeekend && !holiday ? leaveStyle : {}),
          ...(holiday ? holidayStyle : {}),
          ...(isTrainingDay ? trainingStyle : {}),
          ...(isWfhDay && hasLogs && !isWeekend && !holiday && !isTrainingDay ? wfhStyle : {}),
          ...(!hasLogs && hasFillResolution && !isWeekend && !holiday && !isTrainingDay ? filledStyle : {}),
        };

        // Helper: normalize and sort time strings, returning dayjs objects and formatted strings
        const normalizeTimes = (arr) => {
          const list = (Array.isArray(arr) ? arr : [arr]).filter(Boolean);
          const parsed = list
            .map((t) => ({ raw: t, d: dayjs(t, "hh:mm A") }))
            .filter((o) => o.d && o.d.isValid())
            .sort((a, b) => (a.d.isBefore(b.d) ? -1 : 1));
          // dedupe by formatted time (hh:mm A)
          const seen = new Set();
          const unique = [];
          parsed.forEach((o) => {
            const k = o.d.format("hh:mm A");
            if (!seen.has(k)) {
              seen.add(k);
              unique.push({ raw: o.raw, formatted: k, d: o.d });
            }
          });
          return unique;
        };

        // Decide whether label should pick earliest or latest
        const pickEarliestLabels = new Set(["Time In", "Break Out", "OT In"]);
        const pickLatestLabels = new Set(["Time Out", "Break In", "OT Out"]);

        // Compute primary (earliest/latest) display values for main tile
        const getPrimaryForLabel = (label, times) => {
          const items = normalizeTimes(times);
          if (!items || items.length === 0) return null;
          if (pickEarliestLabels.has(label)) return items[0].formatted;
          if (pickLatestLabels.has(label)) return items[items.length - 1].formatted;
          // default: show all unique times joined
          return items.map((i) => i.formatted).join(", ");
        };

        const primaryOTIn = getPrimaryForLabel("OT In", dayLogs?.["OT In"]);
        const primaryOTOut = getPrimaryForLabel("OT Out", dayLogs?.["OT Out"]);
        const hasOT = !!(primaryOTIn || primaryOTOut);

        const popoverContent = (
          <div style={{ fontSize: 12, lineHeight: 1.5, maxWidth: 350 }}>
            {holiday && (
              <div
                style={{
                  color: "#faad14",
                  fontWeight: "bold",
                  display: "flex",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                <CalendarFilled style={{ color: "#faad14" }} /> {holiday.name}
              </div>
            )}
            {holiday && (
              <div style={{ marginTop: 6, color: "var(--app-text-color)" }}>
                {holiday.type === "Suspension" ? (
                  <>
                    {holiday.scope && (
                      <div>
                        <strong>Scope:</strong> {holiday.scope}
                      </div>
                    )}
                    {holiday.location && (
                      <div>
                        <strong>Location:</strong> {holiday.location}
                      </div>
                    )}
                    {(holiday.referenceType || holiday.referenceNo) && (
                      <div>
                        <strong>Reference:</strong>{" "}
                        {holiday.referenceType || ""}{" "}
                        {holiday.referenceNo ? (
                          holiday.referenceNo.startsWith("http") ? (
                            <a
                              href={holiday.referenceNo}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {holiday.referenceNo}
                            </a>
                          ) : (
                            holiday.referenceNo
                          )
                        ) : (
                          ""
                        )}
                      </div>
                    )}
                    {holiday.endDate && (
                      <div>
                        <strong>Effective:</strong>{" "}
                        {dayjs(holiday.date).format("YYYY-MM-DD")} →{" "}
                        {dayjs(holiday.endDate).format("YYYY-MM-DD")}
                      </div>
                    )}
                    {holiday.notes && (
                      <div style={{ whiteSpace: "pre-wrap" }}>
                        <strong>Notes:</strong> {holiday.notes}
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    {holiday.location && (
                      <div>
                        <strong>Location:</strong> {holiday.location}
                      </div>
                    )}
                    {holiday.endDate && (
                      <div>
                        <strong>Effective:</strong>{" "}
                        {dayjs(holiday.date).format("YYYY-MM-DD")} →{" "}
                        {dayjs(holiday.endDate).format("YYYY-MM-DD")}
                      </div>
                    )}
                    {holiday.notes && (
                      <div style={{ whiteSpace: "pre-wrap" }}>
                        <strong>Notes:</strong> {holiday.notes}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
            {isTrainingDay && (
              <div
                style={{
                  color: "#722ed1",
                  fontWeight: "bold",
                  marginBottom: 4,
                }}
              >
                <BookFilled style={{ color: "#722ed1", marginRight: 4 }} />
                {training.name}
                <div
                  style={{
                    fontWeight: "normal",
                    color: "#444",
                    marginTop: 2,
                  }}
                >
                  <div>
                    <strong>Host:</strong> {training.host}
                  </div>
                  <div>
                    <strong>Venue:</strong> {training.venue}
                  </div>
                  <div>
                    <strong>Date:</strong>{" "}
                    {(() => {
                      // The span is the min and max of `trainingDate`, whatever
                      // its shape — index 1 is not the end of a listed
                      // multi-day training, and does not exist on a one-day one.
                      const span = trainingSpan(training);
                      if (!span) return "—";
                      const from = dayjs(span.first).format("MMM D, YYYY");
                      const to = dayjs(span.last).format("MMM D, YYYY");
                      return from === to ? from : `${from} - ${to}`;
                    })()}
                  </div>
                  <div>
                    <strong>Transaction:</strong> {training.iisTransaction}
                  </div>
                  <div style={{ marginTop: 4 }}>
                    <strong>Participants:</strong>
                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        gap: 4,
                        maxHeight: 80,
                        overflowY: "auto",
                        paddingLeft: 2,
                      }}
                    >
                      {training.participants
                        ?.slice() // create a copy for sorting
                        .sort((a, b) => {
                          const colorA = divisionColors[a.division] || "";
                          const colorB = divisionColors[b.division] || "";
                          return colorA.localeCompare(colorB);
                        })
                        .map((p) => {
                          const divColor = divisionColors[p.division] || "#555";
                          const divAcronym =
                            divisionAcronyms[p.division] || p.division;
                          return (
                            <Tag
                              key={p.empId}
                              style={{
                                backgroundColor: divColor,
                                color: "#fff",
                                fontSize: 9,
                                marginBottom: 1,
                                border: "none",
                              }}
                            >
                              {p.name} ({divAcronym})
                            </Tag>
                          );
                        })}
                    </div>
                  </div>
                </div>
              </div>
            )}
            {leaveMarker && (
              <div style={{ marginBottom: 4 }}>
                <div
                  style={{
                    color: leaveColor,
                    fontWeight: "bold",
                    display: "flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                >
                  <FileProtectOutlined style={{ color: leaveColor }} />
                  {leaveMarker.label}
                </div>
                <div style={{ color: "var(--app-text-color)" }}>
                  {leaveMarker.halfDay ? <div>Half day</div> : null}
                  {!leaveMarker.withPay ? <div>Without pay</div> : null}
                  <div>
                    <strong>Filed as:</strong>{" "}
                    {isOffset ? "Offset / CTO" : "Leave"}
                  </div>
                </div>
              </div>
            )}
            {isWfhDay && (
              <div
                style={{
                  color: "#13c2c2",
                  fontWeight: "bold",
                  display: "flex",
                  alignItems: "center",
                  gap: 4,
                  marginBottom: 4,
                }}
              >
                <HomeOutlined style={{ color: "#13c2c2" }} /> Work From Home
              </div>
            )}
            {dayLogs
              ? Object.entries(dayLogs)
                  .filter(
                    ([_, times]) =>
                      times && (Array.isArray(times) ? times.length > 0 : true)
                  )
                  .map(([label, times]) => {
                    const items = normalizeTimes(times);
                    if (!items || items.length === 0) return null;

                    const display = pickEarliestLabels.has(label)
                      ? items[0].formatted
                      : pickLatestLabels.has(label)
                      ? items[items.length - 1].formatted
                      : items.map((i) => i.formatted).join(", ");

                    return (
                      <div key={label}>
                        <strong>{label}:</strong>{" "}
                        {display}
                      </div>
                    );
                  })
              : hasFillResolution ? (
                  <div>
                    <div style={{ color: "#1890ff", fontWeight: 600, fontSize: 11, marginBottom: 4 }}>
                      <ThunderboltOutlined style={{ marginRight: 4 }} />
                      Filled from DTR Data
                    </div>
                    {empFill[dateKey].timeIn && <div><strong>Time In:</strong> {empFill[dateKey].timeIn}</div>}
                    {empFill[dateKey].breakOut && <div><strong>Break Out:</strong> {empFill[dateKey].breakOut}</div>}
                    {empFill[dateKey].breakIn && <div><strong>Break In:</strong> {empFill[dateKey].breakIn}</div>}
                    {empFill[dateKey].timeOut && <div><strong>Time Out:</strong> {empFill[dateKey].timeOut}</div>}
                  </div>
                )
              : !isTrainingDay && !leaveMarker && (
                  <div
                    style={{
                      color: "var(--app-text-muted, #9ca3af)",
                      fontSize: 11,
                    }}
                  >
                    No Data
                  </div>
                )}
          </div>
        );

        return (
          <Popover
            key={dateKey}
            content={popoverContent}
            trigger="click"
            placement="top"
          >
            <div style={tileStyle}>
              <div
                style={{ fontWeight: "bold", fontSize: 11, marginBottom: 4 }}
                title={`Day ${dayNum}`}
              >
                {dayNum}
                <div
                  style={{
                    fontWeight: "normal",
                    fontSize: isWeekend ? 8 : 10,
                    color: "var(--app-text-muted, #595959)",
                  }}
                >
                  {dateObj.format("ddd")}
                </div>
                {holiday && (
                  <span style={{ fontSize: 8, color: "#faad14" }}>
                    {holiday.type === "Suspension" ? "No work" : "Holiday"}
                  </span>
                )}
                {trainingLoading && (
                  <span style={{ display: "block", marginTop: 2 }}>
                    <Spin indicator={loadingIndicator} size="small" />
                  </span>
                )}
                {!trainingLoading && isTrainingDay && (
                  <span
                    style={{
                      fontSize: 8,
                      color: "#722ed1",
                      whiteSpace: "normal",
                      wordBreak: "break-word",
                      display: "block",
                      maxWidth: 50,
                      marginTop: 2,
                      lineHeight: 1,
                    }}
                  >
                    {training.iisTransaction}
                  </span>
                )}
              </div>
              {/* The short code (CTO / VL / SL …) on the tile itself, so an
                  accounted-for day is legible without opening the popover. */}
              {leaveMarker && !holiday && !isTrainingDay && (
                <div
                  style={{
                    fontSize: 8,
                    fontWeight: 700,
                    color: leaveColor,
                    lineHeight: 1.1,
                    whiteSpace: "normal",
                    wordBreak: "break-word",
                    maxWidth: 42,
                    margin: "0 auto",
                  }}
                  title={leaveMarker.label}
                >
                  {leaveMarker.short}
                  {leaveMarker.halfDay ? " ½" : ""}
                </div>
              )}
              {hasOT && (
                <div
                  style={{
                    marginTop: 4,
                    display: "flex",
                    justifyContent: "center",
                  }}
                >
                  <Tag
                    color="#fa8c16"
                    style={{ fontSize: 10, padding: "0 6px", borderRadius: 3 }}
                  >
                    OT
                  </Tag>
                </div>
              )}
              {isWfhDay && !isTrainingDay && !holiday && (
                <div style={{ display: "flex", justifyContent: "center" }}>
                  <HomeOutlined style={{ color: "#13c2c2", fontSize: 12 }} />
                </div>
              )}
              {!hasLogs && hasFillResolution && !isWeekend && !holiday && !isTrainingDay && (
                <div style={{ display: "flex", justifyContent: "center" }}>
                  <ThunderboltOutlined style={{ color: "#1890ff", fontSize: 12 }} />
                </div>
              )}
            </div>
          </Popover>
        );
      })}
    </div>
  );
};

export default React.memo(DTRDayTiles);
