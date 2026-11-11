import { useEffect, useState } from "react";
import { CalendarOutlined } from "@ant-design/icons";
import dayjs from "dayjs";

/**
 * Today's day and date for the admin header, e.g. "Wednesday · November 11, 2026".
 * Re-checks every minute so it rolls over at midnight without a reload.
 */
export default function HeaderToday() {
  const [now, setNow] = useState(() => dayjs());

  useEffect(() => {
    const t = setInterval(() => {
      setNow((prev) => {
        const next = dayjs();
        return next.isSame(prev, "minute") ? prev : next;
      });
    }, 60_000);
    return () => clearInterval(t);
  }, []);

  return (
    <div className="header-today" title={now.format("dddd, MMMM D, YYYY")}>
      <CalendarOutlined className="header-today-icon" />
      <div className="header-today-text">
        <span className="header-today-day">{now.format("dddd")}</span>
        <span className="header-today-date">{now.format("MMMM D, YYYY")}</span>
      </div>
    </div>
  );
}
