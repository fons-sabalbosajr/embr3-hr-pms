import React, { useEffect, useState } from "react";
import { Alert, Space, Switch, Typography } from "antd";
import dayjs from "dayjs";
import axiosInstance from "../../../api/axiosInstance";
import { swalSuccess, swalError } from "../../../utils/swalHelper";

const { Text } = Typography;

/**
 * Master switch for HR-approved attendance exemptions (developer account only;
 * the server enforces the same with requireDeveloperOnly). Per-employee grants
 * are made by the designated HR approver in Employees > Edit.
 */
const AttendanceExemptionSwitch = () => {
  const [state, setState] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    axiosInstance
      .get("/dev/attendance-exemptions")
      .then((res) => setState(res.data))
      .catch(() => setState({ enabled: false, error: true }));
  }, []);

  const toggle = async (enabled) => {
    setSaving(true);
    try {
      const res = await axiosInstance.put("/dev/attendance-exemptions", { enabled });
      setState(res.data);
      swalSuccess(`Attendance exemptions turned ${enabled ? "on" : "off"}.`);
    } catch (err) {
      swalError(err?.response?.data?.message || "Failed to update the setting.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Space style={{ marginBottom: 8 }}>
        <Switch
          checked={!!state?.enabled}
          loading={!state || saving}
          disabled={state?.error}
          onChange={toggle}
          checkedChildren="On"
          unCheckedChildren="Off"
        />
        <Text strong>Honour HR-approved attendance exemptions</Text>
      </Space>
      <Alert
        type="info"
        showIcon
        style={{ fontSize: 12 }}
        message="When on, employees granted an exemption by the designated HR approver have the late / undertime deduction waived in payroll on days they reported for — including new biometric uploads. Recorded times and the printed DTR form are never changed. When off, no exemption applies to anyone."
      />
      {state?.updatedByName ? (
        <Text type="secondary" style={{ fontSize: 11, display: "block", marginTop: 6 }}>
          Last changed by {state.updatedByName}
          {state.updatedAt ? ` on ${dayjs(state.updatedAt).format("MMM D, YYYY h:mm A")}` : ""}
        </Text>
      ) : null}
    </>
  );
};

export default AttendanceExemptionSwitch;
