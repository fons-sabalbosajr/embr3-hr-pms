/**
 * ATTENDANCE SUMMARY — GET /api/attendance/summary
 *
 * Two properties matter most here:
 *
 *   1. The summary describes the CUT-OFF THE APP IS PREVIEWING. When the
 *      developer override in Settings › DTR is on, every dashboard figure must
 *      follow it — otherwise the dashboard silently reports a different period
 *      from the rest of the app.
 *   2. "Late" and "Absent" are the SAME judgement payroll makes. They come from
 *      the payroll engine's own `computeDay`, so the dashboard and the payroll
 *      register cannot drift apart.
 */
import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";
import jwt from "jsonwebtoken";

import app from "../app.js";
import User from "../models/User.js";
import Employee from "../models/Employee.js";
import DTRLog from "../models/DTRLog.js";
import DTRData from "../models/DTRData.js";
import Settings from "../models/Settings.js";
import DTRResolution from "../models/DTRResolution.js";
import LocalHoliday from "../models/LocalHoliday.js";
import Suspension from "../models/Suspension.js";
import { invalidateAttendanceSummary } from "../controllers/attendanceSummaryController.js";

let mongoServer;
let token;
let alice;

let carol;

/** A punch at a local Manila time on a given date. */
const punch = (empId, date, hhmm) => {
  const [h, m] = hhmm.split(":").map(Number);
  // +08:00 is Asia/Manila, which the controller reads dates in.
  return {
    "AC-No": empId,
    normalizedAcNo: String(empId).replace(/\D/g, "").replace(/^0+/, ""),
    Name: "x",
    Time: new Date(
      `${date}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00.000+08:00`
    ),
    State: "C/In",
  };
};

/** A full, on-time day: in, out for lunch, back, out. */
const fullDay = (empId, date, inAt = "07:30") => [
  punch(empId, date, inAt),
  punch(empId, date, "12:00"),
  punch(empId, date, "13:00"),
  punch(empId, date, "17:30"),
];

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";

  const staff = await User.create({
    name: "HR User",
    username: "hruser2",
    email: "hr2@example.com",
    password: "hashed",
    userType: "co-admin",
    canViewDTR: true,
    canViewEmployees: true,
  });
  token = jwt.sign({ id: staff._id }, process.env.JWT_SECRET);

  [alice, , carol] = await Employee.create([
    { name: "Alpha, Alice", empId: "101", empType: "Regular", division: "EMED" },
    { name: "Beta, Bob", empId: "102", empType: "Regular", division: "EMED" },
    { name: "Gamma, Carol", empId: "103", empType: "Contract of Service", division: "FAD" },
  ]);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

/**
 * A historical scan for every fixture employee, well before the periods these
 * tests query.
 *
 * The summary only counts employees the biometric scanner actually covers — an
 * id that never appears in the logs cannot produce a punch, and counting it
 * reported the same person as "No record" every single day. The fixture staff
 * are therefore enrolled here, so the absent counts below are about the day
 * under test rather than about enrolment.
 */
const ENROLMENT_DAY = "2026-03-02";

beforeEach(async () => {
  await Promise.all([
    DTRLog.deleteMany({}),
    DTRData.deleteMany({}),
    DTRResolution.deleteMany({}),
    LocalHoliday.deleteMany({}),
    Suspension.deleteMany({}),
    Settings.deleteMany({}),
  ]);
  // The summary is served from a short-lived read cache keyed by the resolved
  // cut-off. Most tests below ask for the SAME range, so without clearing it
  // each one would be handed the first test's answer.
  invalidateAttendanceSummary();
  await DTRLog.insertMany([
    punch("101", ENROLMENT_DAY, "08:00"),
    punch("102", ENROLMENT_DAY, "08:00"),
    punch("103", ENROLMENT_DAY, "08:00"),
  ]);
  // Standard start 08:00, no grace, Mon–Fri, 10-hour day.
  await Settings.create({
    timekeeping: {
      standardStart: "08:00",
      gracePeriodMinutes: 0,
      requiredHoursPerDay: 10,
      workingDays: [1, 2, 3, 4, 5],
      flexiWindowStart: "07:00",
      flexiWindowEnd: "19:00",
      lunchStart: "12:00",
      lunchEnd: "13:00",
    },
  });
});

const get = (qs = "") =>
  request(app).get(`/api/attendance/summary${qs}`).set("Authorization", `Bearer ${token}`);

// 2026-06-01 is a Monday; 06-06 and 06-07 are the weekend.
const MON = "2026-06-01";
const TUE = "2026-06-02";
const SAT = "2026-06-06";

describe("authorization", () => {
  it("requires a token", async () => {
    const res = await request(app).get("/api/attendance/summary");
    expect(res.status).toBe(401);
  });
});

describe("which cut-off it describes", () => {
  it("follows the developer override when it is enabled", async () => {
    // A newer imported record exists, and must be IGNORED while the override is
    // on — the override is what the app is previewing.
    await DTRData.create({
      DTR_Record_Name: "September 2026",
      DTR_Cut_Off: { start: new Date("2026-09-01"), end: new Date("2026-09-15") },
    });
    await Settings.updateOne(
      {},
      {
        $set: {
          "dtr.overrideCutoff.enabled": true,
          "dtr.overrideCutoff.startDate": new Date(`${MON}T00:00:00+08:00`),
          "dtr.overrideCutoff.endDate": new Date(`${TUE}T23:59:59+08:00`),
        },
      }
    );

    const res = await get();
    expect(res.status).toBe(200);
    expect(res.body.data.cutoff.isOverride).toBe(true);
    expect(res.body.data.cutoff.source).toBe("override");
    expect(res.body.data.days.map((d) => d.date)).toEqual([MON, TUE]);
  });

  it("falls back to the newest imported record when there is no override", async () => {
    await DTRData.create({
      DTR_Record_Name: "June 1-15, 2026",
      DTR_Cut_Off: {
        start: new Date(`${MON}T00:00:00+08:00`),
        end: new Date(`${TUE}T23:59:59+08:00`),
      },
    });
    const res = await get();
    expect(res.body.data.cutoff.source).toBe("latest-record");
    expect(res.body.data.cutoff.isOverride).toBe(false);
    expect(res.body.data.cutoff.label).toBe("June 1-15, 2026");
  });

  it("reports no cut-off rather than inventing one when nothing is imported", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.body.data.cutoff).toBeNull();
    expect(res.body.data.days).toEqual([]);
  });

  it("refuses a range too long to build a grid for", async () => {
    const res = await get("?startDate=2026-01-01&endDate=2026-12-31");
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/62 days/);
  });
});

describe("late and absent match the payroll rules", () => {
  const range = `?startDate=${MON}&endDate=${MON}`;

  it("counts an on-time full day as present and complete, not late", async () => {
    await DTRLog.insertMany(fullDay("101", MON, "07:30"));
    const res = await get(range);
    const day = res.body.data.days[0];
    expect(day.present).toBe(1);
    expect(day.complete).toBe(1);
    expect(day.late).toBe(0);
    expect(day.incomplete).toBe(0);
    // The other two employees have no scan.
    expect(day.absent).toBe(2);
  });

  it("counts arrival after the configured start as late", async () => {
    await DTRLog.insertMany(fullDay("101", MON, "08:45"));
    const res = await get(range);
    expect(res.body.data.days[0].late).toBe(1);
    expect(res.body.data.days[0].totalLateMinutes).toBe(45);
  });

  it("honours the grace period rather than hard-coding it", async () => {
    await Settings.updateOne({}, { $set: { "timekeeping.gracePeriodMinutes": 30 } });
    await DTRLog.insertMany(fullDay("101", MON, "08:20"));
    const res = await get(range);
    // 08:20 is inside 08:00 + 30m, so not late.
    expect(res.body.data.days[0].late).toBe(0);
  });

  it("honours a changed standard start", async () => {
    await Settings.updateOne({}, { $set: { "timekeeping.standardStart": "09:00" } });
    await DTRLog.insertMany(fullDay("101", MON, "08:30"));
    const res = await get(range);
    expect(res.body.data.days[0].late).toBe(0);
    expect(res.body.data.days[0].present).toBe(1);
  });

  it("counts a partial scan as incomplete, not as absent", async () => {
    await DTRLog.insertMany([punch("101", MON, "07:30"), punch("101", MON, "12:00")]);
    const res = await get(range);
    const day = res.body.data.days[0];
    expect(day.present).toBe(1);
    expect(day.incomplete).toBe(1);
    expect(day.complete).toBe(0);
    expect(day.absent).toBe(2);
  });

  it("reports the rules it used, so the UI can state them", async () => {
    const res = await get(range);
    expect(res.body.data.rules).toMatchObject({
      standardStart: "08:00",
      gracePeriodMinutes: 0,
      requiredHoursPerDay: 10,
    });
  });
});

describe("rest days", () => {
  it("never counts a weekend as an absence", async () => {
    const res = await get(`?startDate=${SAT}&endDate=${SAT}`);
    const day = res.body.data.days[0];
    expect(day.isWorkingDay).toBe(false);
    expect(day.absent).toBe(0);
    // And the grid marks it as a rest day rather than leaving it blank.
    const row = res.body.data.employees.find((e) => e.empId === "101");
    expect(row.statuses[SAT]).toBe("restDay");
  });

  it("marks a scan on a rest day distinctly", async () => {
    await DTRLog.insertMany(fullDay("101", SAT, "08:00"));
    const res = await get(`?startDate=${SAT}&endDate=${SAT}`);
    const row = res.body.data.employees.find((e) => e.empId === "101");
    expect(row.statuses[SAT]).toBe("restDayWorked");
    expect(res.body.data.days[0].absent).toBe(0);
  });

  it("excludes rest days from the period totals", async () => {
    const res = await get(`?startDate=${MON}&endDate=${SAT}`);
    // Mon–Fri only.
    expect(res.body.data.workingDayCount).toBe(5);
    expect(res.body.data.totals.expected).toBe(3 * 5);
  });
});

describe("the heatmap grid", () => {
  it("gives every employee a status for every day in the period", async () => {
    await DTRLog.insertMany([...fullDay("101", MON, "07:30"), ...fullDay("102", MON, "09:15")]);
    const res = await get(`?startDate=${MON}&endDate=${TUE}`);

    const rows = res.body.data.employees;
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(Object.keys(row.statuses).sort()).toEqual([MON, TUE]);
    }

    const byId = Object.fromEntries(rows.map((r) => [r.empId, r]));
    expect(byId["101"].statuses[MON]).toBe("present");
    expect(byId["102"].statuses[MON]).toBe("late");
    expect(byId["103"].statuses[MON]).toBe("absent");
    // Nobody scanned on Tuesday.
    expect(byId["101"].statuses[TUE]).toBe("absent");
  });

  it("prefers 'incomplete' over 'late' — the record has to be fixed first", async () => {
    // Late AND incomplete: only two punches, the first well after the start.
    await DTRLog.insertMany([punch("101", MON, "10:00"), punch("101", MON, "12:00")]);
    const res = await get(`?startDate=${MON}&endDate=${MON}`);
    const row = res.body.data.employees.find((e) => e.empId === "101");
    expect(row.statuses[MON]).toBe("incomplete");
    // It is still counted in the late tally, which is a different question.
    expect(res.body.data.days[0].late).toBe(1);
  });

  it("carries the division so units can be compared", async () => {
    const res = await get(`?startDate=${MON}&endDate=${MON}`);
    const row = res.body.data.employees.find((e) => e.empId === "103");
    expect(row.division).toBe("FAD");
    expect(row.empType).toBe("Contract of Service");
  });
});

describe("the latest day with data", () => {
  it("is the newest working day that has scans, not the end of the cut-off", async () => {
    // The cut-off runs to Friday, but the last import is Tuesday.
    await DTRLog.insertMany(fullDay("101", TUE, "07:30"));
    const res = await get(`?startDate=${MON}&endDate=2026-06-05`);
    expect(res.body.data.latestDate).toBe(TUE);
    expect(res.body.data.latest.present).toBe(1);
  });

  it("is null when the period has no scans at all", async () => {
    const res = await get(`?startDate=${MON}&endDate=${TUE}`);
    expect(res.body.data.latestDate).toBeNull();
  });
});

describe("unmatched scans", () => {
  it("ignores a scan whose AC-No matches no employee", async () => {
    await DTRLog.insertMany(fullDay("999", MON, "07:30"));
    const res = await get(`?startDate=${MON}&endDate=${MON}`);
    // Three employees, all absent — the stray scan is not attendance.
    expect(res.body.data.days[0].present).toBe(0);
    expect(res.body.data.days[0].absent).toBe(3);
  });

  it("matches an employee id however it was punctuated in the import", async () => {
    // The office writes an id as "2019-045"; the biometric export writes the
    // same person as "2019045", and sometimes zero-padded. All three are the
    // same digits and must resolve to the same employee.
    await Employee.updateOne({ _id: alice._id }, { $set: { empId: "2019-045" } });
    for (const acNo of ["2019045", "2019-045", "0002019045"]) {
      await DTRLog.deleteMany({});
      await DTRLog.insertMany(fullDay(acNo, MON, "07:30"));
      // Same range each pass, so the read cache has to be cleared between them.
      invalidateAttendanceSummary();
      const res = await get(`?startDate=${MON}&endDate=${MON}`);
      expect(res.body.data.days[0].present).toBe(1);
    }
    await Employee.updateOne({ _id: alice._id }, { $set: { empId: "101" } });
  });

  it("does not conflate two ids that merely share a suffix", async () => {
    // "2019-0101" and "101" are different people, and normalising to digits
    // must not merge them.
    await Employee.updateOne({ _id: alice._id }, { $set: { empId: "2019-0101" } });
    await DTRLog.insertMany(fullDay("101", MON, "07:30"));
    const res = await get(`?startDate=${MON}&endDate=${MON}`);
    // The scan belongs to nobody now, so nobody is present.
    expect(res.body.data.days[0].present).toBe(0);
    await Employee.updateOne({ _id: alice._id }, { $set: { empId: "101" } });
  });

  it("excludes resigned employees", async () => {
    await Employee.updateOne({ _id: carol._id }, { $set: { isResigned: true } });
    const res = await get(`?startDate=${MON}&endDate=${MON}`);
    expect(res.body.data.totalEmployees).toBe(2);
    expect(res.body.data.employees.map((e) => e.empId)).not.toContain("103");
    await Employee.updateOne({ _id: carol._id }, { $set: { isResigned: false } });
  });
});

describe("who the scanner covers", () => {
  it("leaves an employee the scanner has never seen out of the counts", async () => {
    // Dave is on the roster but has no biometric id in any log.
    const dave = await Employee.create({
      name: "Delta, Dave",
      empId: "104",
      empType: "Regular",
      division: "FAD",
    });
    invalidateAttendanceSummary();

    const res = await get(`?startDate=${MON}&endDate=${MON}`);
    // The three enrolled employees are absent; Dave is not counted at all,
    // because he could not have produced a punch either way.
    expect(res.body.data.days[0].absent).toBe(3);
    expect(res.body.data.totalEmployees).toBe(4);
    expect(res.body.data.trackedEmployees).toBe(3);
    expect(res.body.data.unenrolledEmployees).toBe(1);
    expect(res.body.data.employees.map((e) => e.empId)).not.toContain("104");

    await Employee.deleteOne({ _id: dave._id });
  });
});

describe("days completed the way the DTR form completes them", () => {
  it("treats an in-and-out day with no lunch scan as complete, not incomplete", async () => {
    // The generated DTR form supplies 12:00 / 1:00 for exactly this case, so
    // the dashboard must not keep flagging the day as needing a fix.
    await DTRLog.insertMany([punch("101", MON, "07:30"), punch("101", MON, "17:30")]);
    invalidateAttendanceSummary();

    const res = await get(`?startDate=${MON}&endDate=${MON}`);
    const day = res.body.data.days[0];
    expect(day.complete).toBe(1);
    expect(day.incomplete).toBe(0);

    const row = res.body.data.employees.find((e) => e.empId === "101");
    expect(row.statuses[MON]).toBe("present");
    // The hover card says which punches came from the form rather than a scan.
    expect(row.details[MON].breakOut).toBe("12:00 PM");
    expect(row.details[MON].breakOutInferred).toBe(true);
    expect(row.details[MON].breakInInferred).toBe(true);
    expect(row.details[MON].scans).toBe(2);
  });

  it("still calls a day with only one punch incomplete", async () => {
    await DTRLog.insertMany([punch("101", MON, "07:30")]);
    invalidateAttendanceSummary();

    const res = await get(`?startDate=${MON}&endDate=${MON}`);
    expect(res.body.data.days[0].incomplete).toBe(1);
    expect(res.body.data.days[0].complete).toBe(0);
  });

  it("applies a saved Flash Fill so a filled day stops reading as no record", async () => {
    const record = await DTRData.create({
      DTR_Record_Name: "June 1-15",
      DTR_Cut_Off: { start: new Date(`${MON}T00:00:00+08:00`), end: new Date(`${TUE}T23:59:59+08:00`) },
    });
    await DTRResolution.create({
      empId: "101",
      recordId: record._id,
      dateKey: MON,
      timeIn: "7:30 AM",
      breakOut: "12:00 PM",
      breakIn: "1:00 PM",
      timeOut: "5:30 PM",
      source: "biometric",
    });
    invalidateAttendanceSummary();

    const res = await get(`?startDate=${MON}&endDate=${MON}`);
    const day = res.body.data.days[0];
    expect(day.present).toBe(1);
    expect(day.complete).toBe(1);
    expect(day.absent).toBe(2);

    const row = res.body.data.employees.find((e) => e.empId === "101");
    expect(row.statuses[MON]).toBe("present");
    expect(row.details[MON].filledSource).toBe("biometric");

    await DTRResolution.deleteMany({});
  });

  it("keeps a deliberately blank day out of the present tally", async () => {
    const record = await DTRData.create({
      DTR_Record_Name: "June 1-15",
      DTR_Cut_Off: { start: new Date(`${MON}T00:00:00+08:00`), end: new Date(`${TUE}T23:59:59+08:00`) },
    });
    await DTRLog.insertMany(fullDay("101", MON, "07:30"));
    await DTRResolution.create({
      empId: "101",
      recordId: record._id,
      dateKey: MON,
      blank: true,
      source: "manual",
    });
    invalidateAttendanceSummary();

    const res = await get(`?startDate=${MON}&endDate=${MON}`);
    const row = res.body.data.employees.find((e) => e.empId === "101");
    expect(row.statuses[MON]).toBe("absent");
    expect(row.details[MON].blank).toBe(true);
    expect(res.body.data.days[0].present).toBe(0);

    await DTRResolution.deleteMany({});
  });
});

describe("holidays and suspensions are not absences", () => {
  it("reports an encoded local holiday as a holiday, not as no record", async () => {
    await LocalHoliday.create({ name: "Founding Anniversary", date: new Date(`${MON}T00:00:00+08:00`) });
    invalidateAttendanceSummary();

    const res = await get(`?startDate=${MON}&endDate=${MON}`);
    const day = res.body.data.days[0];
    expect(day.holiday).toBe(3);
    expect(day.absent).toBe(0);
    expect(day.specialType).toBe("holiday");
    expect(day.specialLabel).toBe("Founding Anniversary");

    const row = res.body.data.employees.find((e) => e.empId === "101");
    expect(row.statuses[MON]).toBe("holiday");
    expect(row.details[MON].specialLabel).toBe("Founding Anniversary");
  });

  it("reports a suspension of work by its authority", async () => {
    await Suspension.create({
      title: "Typhoon Egay",
      date: new Date(`${MON}T00:00:00+08:00`),
      referenceType: "Memorandum",
      referenceNo: "204",
    });
    invalidateAttendanceSummary();

    const res = await get(`?startDate=${MON}&endDate=${MON}`);
    const day = res.body.data.days[0];
    expect(day.suspension).toBe(3);
    expect(day.absent).toBe(0);
    expect(day.specialLabel).toBe("Memorandum No. 204");

    const row = res.body.data.employees.find((e) => e.empId === "101");
    expect(row.statuses[MON]).toBe("suspension");
  });

  it("lets a suspension outrank a holiday on the same day", async () => {
    await LocalHoliday.create({ name: "Local Fiesta", date: new Date(`${MON}T00:00:00+08:00`) });
    await Suspension.create({ title: "Typhoon", date: new Date(`${MON}T00:00:00+08:00`) });
    invalidateAttendanceSummary();

    const res = await get(`?startDate=${MON}&endDate=${MON}`);
    expect(res.body.data.days[0].specialType).toBe("suspension");
    expect(res.body.data.days[0].suspension).toBe(3);
    expect(res.body.data.days[0].holiday).toBe(0);
  });

  it("expands a multi-day suspension across its whole range", async () => {
    await Suspension.create({
      title: "Flooding",
      date: new Date(`${MON}T00:00:00+08:00`),
      endDate: new Date(`${TUE}T00:00:00+08:00`),
    });
    invalidateAttendanceSummary();

    const res = await get(`?startDate=${MON}&endDate=${TUE}`);
    expect(res.body.data.days.map((d) => d.suspension)).toEqual([3, 3]);
    expect(res.body.data.specialDays).toHaveLength(2);
  });

  it("ignores an inactive suspension", async () => {
    await Suspension.create({
      title: "Cancelled advisory",
      date: new Date(`${MON}T00:00:00+08:00`),
      active: false,
    });
    invalidateAttendanceSummary();

    const res = await get(`?startDate=${MON}&endDate=${MON}`);
    expect(res.body.data.days[0].suspension).toBe(0);
    expect(res.body.data.days[0].absent).toBe(3);
  });

  it("still counts somebody who worked through a suspension as present", async () => {
    await Suspension.create({ title: "Typhoon", date: new Date(`${MON}T00:00:00+08:00`) });
    await DTRLog.insertMany(fullDay("101", MON, "07:30"));
    invalidateAttendanceSummary();

    const res = await get(`?startDate=${MON}&endDate=${MON}`);
    const day = res.body.data.days[0];
    expect(day.present).toBe(1);
    expect(day.suspension).toBe(2);
    expect(day.absent).toBe(0);

    const row = res.body.data.employees.find((e) => e.empId === "101");
    expect(row.statuses[MON]).toBe("present");
    // The day is still named, so hovering a scan on a suspended day explains it.
    expect(row.details[MON].specialType).toBe("suspension");
  });

  it("leaves a weekend alone — a rest day is not a holiday", async () => {
    await LocalHoliday.create({ name: "Fiesta", date: new Date(`${SAT}T00:00:00+08:00`) });
    invalidateAttendanceSummary();

    const res = await get(`?startDate=${SAT}&endDate=${SAT}`);
    expect(res.body.data.days[0].holiday).toBe(0);
    const row = res.body.data.employees.find((e) => e.empId === "101");
    expect(row.statuses[SAT]).toBe("restDay");
  });
});

describe("the status donut's slices", () => {
  it("reports late-and-complete separately so slices cannot double-count", async () => {
    // 101 is late but complete; 102 is late AND incomplete.
    await DTRLog.insertMany([
      ...fullDay("101", MON, "09:00"),
      punch("102", MON, "10:00"),
      punch("102", MON, "12:00"),
    ]);
    invalidateAttendanceSummary();

    const res = await get(`?startDate=${MON}&endDate=${MON}`);
    const day = res.body.data.days[0];
    expect(day.late).toBe(2); // both arrived late
    expect(day.lateComplete).toBe(1); // only 101 is otherwise complete
    expect(day.incomplete).toBe(1);
    expect(day.complete).toBe(1);
    // complete + incomplete + absent covers every tracked employee exactly once.
    expect(day.complete + day.incomplete + day.absent).toBe(
      res.body.data.trackedEmployees
    );
  });
});

describe("the response says what it is not", () => {
  it("states that payroll adjustments are not applied", async () => {
    await DTRData.create({
      DTR_Record_Name: "June",
      DTR_Cut_Off: {
        start: new Date(`${MON}T00:00:00+08:00`),
        end: new Date(`${TUE}T23:59:59+08:00`),
      },
    });
    const res = await get();
    // Reading a "no record" day as an unpaid absence is the mistake this guards
    // against, so the basis is part of the contract. Holidays, suspensions,
    // trainings and saved fills ARE now reflected; leave and CTO are still not,
    // and the basis has to keep saying so.
    expect(res.body.data.basis).toMatch(/Leave and CTO are NOT applied/i);
    expect(res.body.data.basis).toMatch(/payroll is the authority/i);
    expect(res.body.data.basis).toMatch(/no record rather than as an unpaid absence/i);
  });
});
