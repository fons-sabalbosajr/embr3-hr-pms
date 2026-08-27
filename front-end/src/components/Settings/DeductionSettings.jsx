import React, { useState, useEffect, useMemo } from "react";
import {
  Table,
  Button,
  Modal,
  Form,
  Input,
  Select,
  InputNumber,
  Radio,
  Space,
  Typography,
  Card,
  Tag,
  Divider,
  Switch,
  Tabs,
  DatePicker,
} from "antd";
import { PlusOutlined, EditOutlined, DeleteOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import EmployeeDeductionsPanel from "./EmployeeDeductionsPanel.jsx";
import axiosInstance from "../../api/axiosInstance.js";
import { swalSuccess, swalError, swalConfirm } from "../../utils/swalHelper";
import useDemoMode from "../../hooks/useDemoMode";

const { Option } = Select;

const DeductionSettings = () => {
  const [deductionTypes, setDeductionTypes] = useState([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingDeduction, setEditingDeduction] = useState(null);
  const [form] = Form.useForm();
  const { readOnly, isDemoActive, isDemoUser } = useDemoMode();
  const [newlyAddedIds, setNewlyAddedIds] = useState(new Set());

  const fetchDeductionTypes = async () => {
    try {
      const response = await axiosInstance.get("/deduction-types");
      setDeductionTypes(response.data);
    } catch (error) {
      swalError("Could not fetch deduction types from the server.");
    }
  };

  useEffect(() => {
    fetchDeductionTypes();
  }, []);

  // Split the catalog into payroll deductions/incentives and leave/credit types.
  const deductionsList = useMemo(
    () => deductionTypes.filter((d) => d.type !== "leaveCredit"),
    [deductionTypes],
  );
  const leaveList = useMemo(
    () => deductionTypes.filter((d) => d.type === "leaveCredit"),
    [deductionTypes],
  );

  const handleAdd = (presetType = "deduction") => {
    setEditingDeduction(null);
    form.resetFields();
    form.setFieldsValue({ type: presetType });
    setIsModalOpen(true);
  };

  const handleEdit = (record) => {
    setEditingDeduction(record);
    form.setFieldsValue({
      ...record,
      effectiveDate: record.effectiveDate ? dayjs(record.effectiveDate) : null,
    });
    setIsModalOpen(true);
  };

  const handleDelete = async (id) => {
    try {
      await axiosInstance.delete(`/deduction-types/${id}`);
      swalSuccess("Deduction type deleted successfully");
      fetchDeductionTypes(); // Refresh the list
    } catch (error) {
      swalError("This deduction type might be in use.");
    }
  };

  const handleOk = async () => {
    let values;
    try {
      values = await form.validateFields();
    } catch {
      swalError("Please check the form fields.");
      return;
    }
    // Normalize the effectivity date to an ISO string for the API.
    const payload = {
      ...values,
      effectiveDate:
        values.effectiveDate && dayjs(values.effectiveDate).isValid()
          ? dayjs(values.effectiveDate).toISOString()
          : undefined,
    };
    const isLeave = values.type === "leaveCredit";
    const label = isLeave ? "Leave / credit type" : "Deduction type";
    try {
      if (editingDeduction) {
        await axiosInstance.put(`/deduction-types/${editingDeduction._id}`, payload);
        swalSuccess(`${label} updated successfully`);
      } else {
        const { data } = await axiosInstance.post("/deduction-types", payload);
        swalSuccess(`${label} added successfully`);
        if (data && (data._id || data.id)) {
          setNewlyAddedIds(
            (prev) => new Set([...Array.from(prev), data._id || data.id]),
          );
        }
      }
      fetchDeductionTypes();
      setIsModalOpen(false);
      form.resetFields();
    } catch (error) {
      // Surface the backend validation message (e.g. negative percentage).
      swalError(error?.response?.data?.message || "Failed to save. Please check the form fields.");
    }
  };

  const handleCancel = () => {
    setIsModalOpen(false);
    form.resetFields();
  };

  const canDelete = useMemo(
    () => (record) => {
      if (!(isDemoActive && isDemoUser)) return true; // non-demo unaffected
      // In demo: allow delete only for newly added in this session
      return newlyAddedIds.has(record._id);
    },
    [isDemoActive, isDemoUser, newlyAddedIds],
  );

  const columns = [
    {
      title: "Name",
      dataIndex: "name",
      key: "name",
      render: (text) => (
        <span style={{ fontSize: 12, fontWeight: 500 }}>{text}</span>
      ),
    },
    {
      title: "Type",
      dataIndex: "type",
      key: "type",
      render: (text) => (
        <Tag
          color={text === "incentive" ? "green" : "red"}
          style={{ fontSize: 11, padding: "0 6px", lineHeight: "18px" }}
        >
          {text}
        </Tag>
      ),
    },
    {
      title: "Calculation Type",
      dataIndex: "calculationType",
      key: "calculationType",
      render: (val) => (
        <Tag
          color={val === "formula" ? "purple" : "blue"}
          style={{ fontSize: 11, padding: "0 6px", lineHeight: "18px" }}
        >
          {val}
        </Tag>
      ),
    },
    {
      title: "Amount/Formula",
      dataIndex: "amount",
      key: "amount",
      render: (text, record) => {
        if (record.calculationType === "formula") {
          return <code style={{ fontSize: 11 }}>{record.formula}</code>;
        }
        if (record.calculationType === "percentage") {
          return <span style={{ fontSize: 12 }}>{Number(record.percentage || 0)}% of gross</span>;
        }
        return <span style={{ fontSize: 12 }}>₱{Number(text || 0).toLocaleString()}</span>;
      },
    },
    {
      title: "Applies To",
      dataIndex: "applicableTo",
      key: "applicableTo",
      render: (val) => <span style={{ fontSize: 11 }}>{val || "Both"}</span>,
    },
    {
      title: "Payroll",
      key: "payroll",
      render: (_, record) => (
        <Space size={4} wrap>
          {record.isDefault ? (
            <Tag color="gold" style={{ fontSize: 10 }}>Mandatory</Tag>
          ) : (
            <Tag style={{ fontSize: 10 }}>Optional</Tag>
          )}
          {record.enabled === false ? (
            <Tag color="default" style={{ fontSize: 10 }}>Disabled</Tag>
          ) : (
            <Tag color="green" style={{ fontSize: 10 }}>Enabled</Tag>
          )}
        </Space>
      ),
    },
    {
      title: "Description",
      dataIndex: "description",
      key: "description",
      render: (val) => (
        <span style={{ fontSize: 11, color: "#aaa" }}>{val}</span>
      ),
    },
    {
      title: "Actions",
      key: "actions",
      render: (_, record) => (
        <Space size={4} wrap>
          <Button
            size="small"
            icon={<EditOutlined />}
            onClick={() => handleEdit(record)}
            disabled={readOnly && isDemoActive && isDemoUser}
          >
            Edit
          </Button>
          <Button
            size="small"
            icon={<DeleteOutlined />}
            danger
            disabled={!canDelete(record)}
            onClick={async () => {
              const result = await swalConfirm({
                title: "Delete this deduction type?",
                text: "This action cannot be undone.",
                confirmText: "Yes",
                cancelText: "No",
                dangerMode: true,
              });
              if (result.isConfirmed) handleDelete(record._id);
            }}
          >
            Delete
          </Button>
        </Space>
      ),
    },
  ];

  // Columns for the Leave & Credit Types table.
  const leaveColumns = [
    {
      title: "Name",
      dataIndex: "name",
      key: "name",
      render: (text) => <span style={{ fontSize: 12, fontWeight: 500 }}>{text}</span>,
    },
    {
      title: "Default Credit",
      dataIndex: "creditDays",
      key: "creditDays",
      render: (v, r) => (
        <span style={{ fontSize: 12 }}>
          {Number(v || 0)} {r.unit || "days"}
        </span>
      ),
    },
    {
      title: "Applies To",
      dataIndex: "applicableTo",
      key: "applicableTo",
      render: (val) => <span style={{ fontSize: 11 }}>{val || "Both"}</span>,
    },
    {
      title: "Status",
      key: "status",
      render: (_, record) =>
        record.enabled === false ? (
          <Tag color="default" style={{ fontSize: 10 }}>Inactive</Tag>
        ) : (
          <Tag color="green" style={{ fontSize: 10 }}>Active</Tag>
        ),
    },
    {
      title: "Description",
      dataIndex: "description",
      key: "description",
      render: (val) => <span style={{ fontSize: 11, color: "#aaa" }}>{val}</span>,
    },
    {
      title: "Actions",
      key: "actions",
      render: (_, record) => (
        <Space size={4} wrap>
          <Button
            size="small"
            icon={<EditOutlined />}
            onClick={() => handleEdit(record)}
            disabled={readOnly && isDemoActive && isDemoUser}
          >
            Edit
          </Button>
          <Button
            size="small"
            icon={<DeleteOutlined />}
            danger
            disabled={!canDelete(record)}
            onClick={async () => {
              const result = await swalConfirm({
                title: "Delete this leave / credit type?",
                text: "This action cannot be undone.",
                confirmText: "Yes",
                cancelText: "No",
                dangerMode: true,
              });
              if (result.isConfirmed) handleDelete(record._id);
            }}
          >
            Delete
          </Button>
        </Space>
      ),
    },
  ];

  const demoTag = isDemoActive && isDemoUser && (
    <Tag color="gold" style={{ fontSize: 11 }}>Demo Mode: edits restricted</Tag>
  );

  return (
    <Card
      title={
        <Space direction="vertical" size={2} style={{ width: "100%" }}>
          <Typography.Title
            level={4}
            style={{ margin: 0, fontSize: 18, fontWeight: 600 }}
          >
            Deductions & Credit Settings
          </Typography.Title>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            Configure payroll deductions/incentives and leave &amp; wellness credit types.
          </Typography.Text>
        </Space>
      }
    >
      <Tabs
        defaultActiveKey="deductions"
        items={[
          {
            key: "deductions",
            label: "Deductions & Incentives",
            children: (
              <>
                <div className="corp-toolbar" style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
                  <Space>
                    <Tag color="blue" style={{ fontSize: 11 }}>Total: {deductionsList.length}</Tag>
                    {demoTag}
                  </Space>
                  <Button
                    type="primary"
                    size="small"
                    icon={<PlusOutlined />}
                    onClick={() => handleAdd("deduction")}
                    disabled={readOnly && isDemoActive && isDemoUser}
                  >
                    New Deduction
                  </Button>
                </div>
                <Table
                  columns={columns}
                  dataSource={deductionsList}
                  rowKey="_id"
                  size="small"
                  className="compact-table"
                  scroll={{ x: "max-content" }}
                  pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [5, 10, 20, 50] }}
                />
              </>
            ),
          },
          {
            key: "leave",
            label: "Leave & Credit Types",
            children: (
              <>
                <div className="corp-toolbar" style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
                  <Space>
                    <Tag color="blue" style={{ fontSize: 11 }}>Total: {leaveList.length}</Tag>
                    {demoTag}
                  </Space>
                  <Button
                    type="primary"
                    size="small"
                    icon={<PlusOutlined />}
                    onClick={() => handleAdd("leaveCredit")}
                    disabled={readOnly && isDemoActive && isDemoUser}
                  >
                    New Leave / Credit Type
                  </Button>
                </div>
                <Table
                  columns={leaveColumns}
                  dataSource={leaveList}
                  rowKey="_id"
                  size="small"
                  className="compact-table"
                  scroll={{ x: "max-content" }}
                  locale={{ emptyText: "No leave / wellness credit types configured yet." }}
                  pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [5, 10, 20, 50] }}
                />
              </>
            ),
          },
          {
            key: "cos",
            label: "COS Employee Deductions",
            children: <EmployeeDeductionsPanel employeeType="Contract of Service" />,
          },
          {
            key: "regular",
            label: "Regular Employee Deductions",
            children: <EmployeeDeductionsPanel employeeType="Regular" />,
          },
        ]}
      />

      <Modal
        title={
          editingDeduction
            ? "Edit Type"
            : "Add Type"
        }
        open={isModalOpen}
        onOk={handleOk}
        onCancel={handleCancel}
        width={520}
        okButtonProps={{ disabled: readOnly && isDemoActive && isDemoUser }}
      >
        <Form form={form} layout="vertical" size="small">
          <Form.Item
            name="name"
            label="Name"
            rules={[{ required: true, message: "Please enter a name" }]}
          >
            <Input
              disabled={readOnly && isDemoActive && isDemoUser}
              placeholder="e.g., SSS Contribution"
            />
          </Form.Item>
          <Form.Item
            name="type"
            label="Type"
            rules={[{ required: true, message: "Please select a type" }]}
          >
            <Select
              disabled={readOnly && isDemoActive && isDemoUser}
              placeholder="Select category"
            >
              <Option value="deduction">Deduction</Option>
              <Option value="incentive">Incentive</Option>
              <Option value="leaveCredit">Leave / Wellness Credit</Option>
            </Select>
          </Form.Item>

          {/* Leave / credit types capture default days instead of an amount. */}
          <Form.Item noStyle shouldUpdate={(p, c) => p.type !== c.type}>
            {({ getFieldValue }) =>
              getFieldValue("type") === "leaveCredit" ? (
                <Space size={12} style={{ display: "flex", flexWrap: "wrap" }}>
                  <Form.Item
                    name="creditDays"
                    label="Default credit (days)"
                    initialValue={0}
                    rules={[{ required: true, message: "Enter the default number of days" }]}
                    style={{ minWidth: 160, flex: 1 }}
                  >
                    <InputNumber
                      style={{ width: "100%" }}
                      min={0}
                      step={0.5}
                      addonAfter="days"
                      size="small"
                      disabled={readOnly && isDemoActive && isDemoUser}
                    />
                  </Form.Item>
                  <Form.Item name="effectiveDate" label="Effective date (optional)" style={{ minWidth: 160, flex: 1 }}>
                    <DatePicker style={{ width: "100%" }} size="small" disabled={readOnly && isDemoActive && isDemoUser} />
                  </Form.Item>
                </Space>
              ) : null
            }
          </Form.Item>

          {/* Payroll deduction/incentive fields (hidden for leave credits). */}
          <Form.Item noStyle shouldUpdate={(p, c) => p.type !== c.type}>
            {({ getFieldValue }) =>
              getFieldValue("type") === "leaveCredit" ? null : (
                <>
          <Form.Item
            name="calculationType"
            label="Calculation Type"
            initialValue="fixed"
            rules={[
              { required: true, message: "Please select a calculation type" },
            ]}
          >
            <Radio.Group disabled={readOnly && isDemoActive && isDemoUser}>
              <Radio value="fixed">Fixed Amount</Radio>
              <Radio value="percentage">Percentage</Radio>
              <Radio value="formula">Formula</Radio>
            </Radio.Group>
          </Form.Item>
          <Form.Item
            noStyle
            shouldUpdate={(prevValues, currentValues) =>
              prevValues.calculationType !== currentValues.calculationType
            }
          >
            {({ getFieldValue }) => {
              const ct = getFieldValue("calculationType");
              if (ct === "formula") {
                return (
                  <Form.Item
                    name="formula"
                    label="Formula"
                    rules={[{ required: true, message: "Please enter the formula" }]}
                  >
                    <Input.TextArea
                      rows={2}
                      placeholder="e.g., grossIncome * 0.05"
                      disabled={readOnly && isDemoActive && isDemoUser}
                      style={{ fontSize: 12 }}
                    />
                  </Form.Item>
                );
              }
              if (ct === "percentage") {
                return (
                  <Form.Item
                    name="percentage"
                    label="Percentage of gross cut-off pay"
                    rules={[{ required: true, message: "Please enter a percentage" }]}
                  >
                    <InputNumber
                      style={{ width: "100%" }}
                      min={0}
                      max={100}
                      step={0.5}
                      addonAfter="%"
                      disabled={readOnly && isDemoActive && isDemoUser}
                      size="small"
                    />
                  </Form.Item>
                );
              }
              return (
                <Form.Item
                  name="amount"
                  label="Amount (₱)"
                  rules={[{ required: true, message: "Please enter an amount" }]}
                >
                  <InputNumber
                    style={{ width: "100%" }}
                    min={0}
                    disabled={readOnly && isDemoActive && isDemoUser}
                    size="small"
                    formatter={(v) => `₱ ${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}
                    parser={(v) => (v || "").replace(/₱\s?|,/g, "")}
                  />
                </Form.Item>
              );
            }}
          </Form.Item>

          <Space size={12} style={{ display: "flex", flexWrap: "wrap" }}>
            <Form.Item name="category" label="Category" initialValue="Other" style={{ minWidth: 160, flex: 1 }}>
              <Select
                disabled={readOnly && isDemoActive && isDemoUser}
                options={[
                  { label: "SSS", value: "SSS" },
                  { label: "PhilHealth", value: "PhilHealth" },
                  { label: "Pag-IBIG", value: "Pag-IBIG" },
                  { label: "Tax", value: "Tax" },
                  { label: "Loan", value: "Loan" },
                  { label: "Other", value: "Other" },
                ]}
              />
            </Form.Item>
            <Form.Item name="applicableTo" label="Applies To" initialValue="Both" style={{ minWidth: 160, flex: 1 }}>
              <Select
                disabled={readOnly && isDemoActive && isDemoUser}
                options={[
                  { label: "All employees", value: "Both" },
                  { label: "Regular only", value: "Regular" },
                  { label: "Contract of Service only", value: "Contract of Service" },
                ]}
              />
            </Form.Item>
          </Space>

          <Space size={24} style={{ display: "flex", flexWrap: "wrap", marginBottom: 12 }}>
            <Form.Item
              name="isDefault"
              label="Mandatory (auto-apply in payroll)"
              valuePropName="checked"
              initialValue={false}
              tooltip="When on, this deduction is automatically applied to every eligible employee's payroll."
              style={{ marginBottom: 0 }}
            >
              <Switch disabled={readOnly && isDemoActive && isDemoUser} checkedChildren="Yes" unCheckedChildren="No" />
            </Form.Item>
            <Form.Item name="enabled" label="Enabled" valuePropName="checked" initialValue={true} style={{ marginBottom: 0 }}>
              <Switch disabled={readOnly && isDemoActive && isDemoUser} checkedChildren="On" unCheckedChildren="Off" />
            </Form.Item>
            <Form.Item name="perCutoff" label="Amount is per cut-off" valuePropName="checked" initialValue={true} style={{ marginBottom: 0 }}>
              <Switch disabled={readOnly && isDemoActive && isDemoUser} checkedChildren="Yes" unCheckedChildren="No" />
            </Form.Item>
            <Form.Item
              name="cutoffApplication"
              label="Deduct on"
              initialValue="every"
              style={{ minWidth: 220, marginBottom: 0 }}
              tooltip="Contributions and loans are often collected once a month. Choosing a single cut-off takes the amount once per month instead of twice. A full-month payroll range always includes both."
            >
              <Select
                disabled={readOnly && isDemoActive && isDemoUser}
                options={[
                  { label: "Every cut-off", value: "every" },
                  { label: "1st cut-off only (1–15)", value: "first" },
                  { label: "2nd cut-off only (16–end)", value: "second" },
                ]}
              />
            </Form.Item>
          </Space>
                </>
              )
            }
          </Form.Item>

          {/* Leave / credit: applies-to + active toggle. */}
          <Form.Item noStyle shouldUpdate={(p, c) => p.type !== c.type}>
            {({ getFieldValue }) =>
              getFieldValue("type") === "leaveCredit" ? (
                <Space size={24} style={{ display: "flex", flexWrap: "wrap", marginBottom: 12 }}>
                  <Form.Item name="applicableTo" label="Applies To" initialValue="Both" style={{ minWidth: 180 }}>
                    <Select
                      disabled={readOnly && isDemoActive && isDemoUser}
                      options={[
                        { label: "All employees", value: "Both" },
                        { label: "Regular only", value: "Regular" },
                        { label: "Contract of Service only", value: "Contract of Service" },
                      ]}
                    />
                  </Form.Item>
                  <Form.Item name="enabled" label="Active" valuePropName="checked" initialValue={true} style={{ marginBottom: 0 }}>
                    <Switch disabled={readOnly && isDemoActive && isDemoUser} checkedChildren="On" unCheckedChildren="Off" />
                  </Form.Item>
                </Space>
              ) : null
            }
          </Form.Item>

          <Form.Item
            name="description"
            label="Description"
            rules={[{ required: true, message: "Please enter a description" }]}
          >
            <Input.TextArea
              rows={3}
              disabled={readOnly && isDemoActive && isDemoUser}
              style={{ fontSize: 12 }}
              placeholder="Short description for internal reference"
            />
          </Form.Item>
        </Form>
      </Modal>
    </Card>
  );
};

export default DeductionSettings;
