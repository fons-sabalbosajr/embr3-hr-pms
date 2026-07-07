import React, { useEffect, useState } from "react";
import {
  Card,
  Form,
  AutoComplete,
  Input,
  Switch,
  Button,
  Space,
  Typography,
  Alert,
  Spin,
} from "antd";
import { SaveOutlined, CrownOutlined } from "@ant-design/icons";
import axiosInstance from "../../../../../api/axiosInstance";
import { getEmployees } from "../../../../../api/employeeAPI";
import { swalSuccess, swalError } from "../../../../../utils/swalHelper";
import useDemoMode from "../../../../../hooks/useDemoMode";

const { Text, Paragraph } = Typography;

/**
 * Regional Director Signatory tab. Assigns a configurable higher-level signatory
 * (typically the Regional Director) that is printed on generated DTR forms in
 * addition to each employee's immediate supervisor. The name is not hard-coded —
 * it is chosen from the employee list (or typed) and stored in settings.dtrForm.
 */
export default function RegionalDirectorSignatory() {
  const [form] = Form.useForm();
  const { readOnly, isDemoActive, isDemoUser } = useDemoMode();
  const disabled = readOnly && isDemoActive && isDemoUser;
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [{ data: cfg }, empRes] = await Promise.all([
        axiosInstance.get("/public/dtr-form-settings"),
        getEmployees().catch(() => ({ data: [] })),
      ]);
      const list = Array.isArray(empRes?.data) ? empRes.data : empRes?.data?.data || [];
      setEmployees(list.filter((e) => !e.isResigned));
      form.setFieldsValue({
        showRegionalDirector: !!cfg?.showRegionalDirector,
        regionalDirectorName: cfg?.regionalDirectorName || "",
        regionalDirectorTitle: cfg?.regionalDirectorTitle || "Regional Director",
      });
    } catch {
      swalError("Failed to load Regional Director configuration.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onSave = async () => {
    let values;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    setSaving(true);
    try {
      await axiosInstance.put("/settings/dtr-form", {
        showRegionalDirector: !!values.showRegionalDirector,
        regionalDirectorName: (values.regionalDirectorName || "").trim(),
        regionalDirectorTitle: (values.regionalDirectorTitle || "Regional Director").trim(),
      });
      swalSuccess("Regional Director signatory saved.");
    } catch (err) {
      swalError(err?.response?.data?.message || "Failed to save. You may not have permission.");
    } finally {
      setSaving(false);
    }
  };

  const empOptions = employees.map((e) => ({
    value: e.name,
    label: `${e.name}${e.position ? ` — ${e.position}` : ""}`,
  }));

  return (
    <Spin spinning={loading}>
      <Card
        variant={false}
        title={
          <Space size={8}>
            <CrownOutlined />
            <span>Regional Director Signatory</span>
          </Space>
        }
      >
        <Paragraph type="secondary" style={{ fontSize: 13 }}>
          Assign a higher-level signatory (typically the Regional Director) that is printed on
          generated DTR forms beneath each employee&apos;s immediate supervisor. This applies to all
          DTR signatories — both COS and Regular employees.
        </Paragraph>

        <Form form={form} layout="vertical" style={{ maxWidth: 560 }} disabled={disabled || saving}>
          <Form.Item
            name="showRegionalDirector"
            label="Print Regional Director on generated DTR forms"
            valuePropName="checked"
          >
            <Switch checkedChildren="Shown" unCheckedChildren="Hidden" />
          </Form.Item>

          <Form.Item
            noStyle
            shouldUpdate={(p, c) => p.showRegionalDirector !== c.showRegionalDirector}
          >
            {({ getFieldValue }) =>
              getFieldValue("showRegionalDirector") ? (
                <>
                  <Form.Item
                    name="regionalDirectorName"
                    label="Regional Director"
                    rules={[{ required: true, message: "Select or enter the signatory name" }]}
                    tooltip="Pick from the employee list or type a name."
                  >
                    <AutoComplete
                      allowClear
                      placeholder="Select or type the Regional Director"
                      options={empOptions}
                      filterOption={(input, opt) =>
                        String(opt?.label || opt?.value || "").toLowerCase().includes(input.toLowerCase())
                      }
                    />
                  </Form.Item>
                  <Form.Item name="regionalDirectorTitle" label="Signatory title">
                    <Input placeholder="Regional Director" allowClear />
                  </Form.Item>
                </>
              ) : (
                <Alert
                  type="info"
                  showIcon
                  message="The Regional Director signature block is hidden on generated DTR forms."
                />
              )
            }
          </Form.Item>

          <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={onSave} disabled={disabled}>
            Save Regional Director
          </Button>
        </Form>
      </Card>
    </Spin>
  );
}
