import React from "react";
import { Tabs } from "antd";
import WorkCalendar from "./Tabs/WorkCalendar";
import Trainings from "./Tabs/Trainings";
import OtherDetails from "./Tabs/OtherDetails";
import BiometricsData from "./Tabs/BiometricsData";
import EmployeePayrollModal from "../../../Payroll/EmployeePayrollModal";
import useAuth from "../../../../hooks/useAuth";

/**
 * Employee Reports — the tabbed body of the Personnel ▸ Employee Details modal.
 *
 * antd only mounts a pane the first time it is opened, so each tab pays for its
 * own data and an unopened tab costs nothing.
 */
const GenerateReport = ({ employee }) => {
  const { hasPermission } = useAuth();
  // The Payroll tab talks to /payroll/*, which requires canViewPayroll on the
  // server. Without this gate the tab renders for anyone who can open an
  // employee and then fails every request with 403.
  const canViewPayroll = hasPermission(["canViewPayroll"]);

  const items = [
    {
      key: "1",
      label: "Work / Office Calendar",
      children: <WorkCalendar employee={employee} />,
    },
    {
      key: "2",
      label: "Trainings",
      children: <Trainings employee={employee} />,
    },
    {
      key: "3",
      label: "Employee Records",
      children: <OtherDetails employee={employee} />,
    },
    {
      key: "4",
      label: "Biometrics Data",
      children: <BiometricsData employee={employee} />,
    },
  ];

  if (canViewPayroll) {
    items.push({
      key: "5",
      label: "Payroll",
      // The very component the Payroll menu opens, rendered inline. Both go
      // through /payroll/employee/:id, so this tab and that menu can never
      // disagree about a figure.
      children: <EmployeePayrollModal employee={employee} embedded />,
    });
  }

  return (
    <div>
      <Tabs defaultActiveKey="1" type="card" items={items} />
    </div>
  );
};

export default GenerateReport;
