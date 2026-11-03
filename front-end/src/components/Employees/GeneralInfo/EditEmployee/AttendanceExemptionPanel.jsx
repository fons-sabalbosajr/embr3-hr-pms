import React, { useEffect, useState } from "react";
import { Alert, Button, DatePicker, Form, Input, Space, Switch, Tag, Typography } from "antd";
import dayjs from "dayjs";
import { swalSuccess, swalError } from "../../../../utils/swalHelper";
import axios from "../../../../api/axiosInstance";

const { Text } = Typography;

/**
 * HR-approved attendance exemption for one employee.
 *
 * Waives late / undertime deductions on days the employee reported for. The
 * recorded biometric times are never changed and the DTR form is untouched;
 * the deduction is waived in payroll, which lists the waived minutes.
 * Saved through its own audited endpoint, separate from the employee form.
 */
const AttendanceExemptionPanel = ({ employee, onSaved }) => {
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const enabled = Form.useWatch("enabled", form);
  const current = employee?.attendanceExemption || {};

  useEffect(() => {
    form.setFieldsValue({
      enabled: !!current.enabled,
      reference: current.reference || "",
      approvedByName: current.approvedByName || "",
      reason: current.reason || "",
      range: [
        current.effectiveFrom ? dayjs(current.effectiveFrom) : null,
        current.effectiveTo ? dayjs(current.effectiveTo) : null,
      ],
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employee?._id]);

  const save = async () => {
    try {
      const values = await form.validateFields();
      const [from, to] = values.range || [];
      setSaving(true);
      const res = await axios.put(`/employees/${employee._id}/attendance-exemption`, {
        enabled: !!values.enabled,
        reference: values.reference,
        approvedByName: values.approvedByName,
        reason: values.reason,
        effectiveFrom: from ? from.format("YYYY-MM-DD") : null,
        effectiveTo: to ? to.format("YYYY-MM-DD") : null,
      });
      swalSuccess(values.enabled ? "Attendance exemption saved." : "Attendance exemption turned off.");
      onSaved?.(res.data?.data?.attendanceExemption);
    } catch (err) {
      if (err?.errorFields) return; // form validation message already shown
      swalError(err?.response?.data?.message || "Failed to save attendance exemption.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Form form={form} layout="vertical">
      <Space style={{ marginBottom: 8 }}>
        <Form.Item name="enabled" valuePropName="checked" noStyle>
          <Switch />
        </Form.Item>
        <Text strong>Waive late / undertime deductions</Text>
        {current.enabled ? <Tag color="blue">Active</Tag> : null}
      </Space>

      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12, fontSize: 12 }}
        message="Waives the late / undertime deduction in payroll only, citing the HR reference there. Recorded times are not changed, and the DTR form still prints the actual times and undertime. Days with no time record remain absences. You cannot set this on your own record."
      />

      {enabled ? (
        <>
          <Form.Item
            name="reference"
            label="HR reference (memo / approval no.)"
            rules={[{ required: true, whitespace: true, message: "HR reference is required" }]}
          >
            <Input placeholder="e.g. HR Memo No. 2026-014" />
          </Form.Item>
          <Form.Item name="approvedByName" label="Approved by">
            <Input placeholder="Name of approving HR officer" />
          </Form.Item>
          <Form.Item
            name="range"
            label="Effective dates (leave end blank if open-ended)"
            rules={[
              {
                validator: (_, v) =>
                  v?.[0] ? Promise.resolve() : Promise.reject(new Error("Start date is required")),
              },
            ]}
          >
            <DatePicker.RangePicker allowEmpty={[false, true]} style={{ width: "100%" }} />
          </Form.Item>
          <Form.Item name="reason" label="Reason">
            <Input.TextArea rows={2} placeholder="e.g. Official errands as system developer" />
          </Form.Item>
        </>
      ) : null}

      {current.updatedByName ? (
        <Text type="secondary" style={{ fontSize: 11, display: "block", marginBottom: 8 }}>
          Last changed by {current.updatedByName}
          {current.updatedAt ? ` on ${dayjs(current.updatedAt).format("MMM D, YYYY h:mm A")}` : ""}
        </Text>
      ) : null}

      <Button onClick={save} loading={saving} block>
        Save exemption
      </Button>
    </Form>
  );
};

export default AttendanceExemptionPanel;
