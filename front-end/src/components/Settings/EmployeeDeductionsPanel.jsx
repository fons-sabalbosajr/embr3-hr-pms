import React, { useEffect, useMemo, useState } from "react";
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
  Tag,
  Switch,
  DatePicker,
  Typography,
} from "antd";
import { PlusOutlined, EditOutlined, DeleteOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import axiosInstance from "../../api/axiosInstance.js";
import { swalSuccess, swalError, swalConfirm } from "../../utils/swalHelper";
import useDemoMode from "../../hooks/useDemoMode";

const { Option } = Select;

/**
 * Per-employee deduction manager for one employee type (COS or Regular).
 * Configurable SSS / tax / custom deductions per employee. Kept separate from
 * the global deduction catalog and from the other employee type's table.
 */
export default function EmployeeDeductionsPanel({ employeeType }) {
  const { readOnly, isDemoActive, isDemoUser } = useDemoMode();
  const disabled = readOnly && isDemoActive && isDemoUser;

  const [rows, setRows] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form] = Form.useForm();

  const fetchRows = async () => {
    setLoading(true);
    try {
      const { data } = await axiosInstance.get("/employee-deductions", {
        params: { employeeType },
      });
      setRows(data?.data || []);
    } catch {
      swalError("Failed to load employee deductions.");
    } finally {
      setLoading(false);
    }
  };

  const fetchEmployees = async () => {
    try {
      const { data } = await axiosInstance.get("/employees");
      const list = Array.isArray(data) ? data : data?.data || [];
      setEmployees(list.filter((e) => e.empType === employeeType && !e.isResigned));
    } catch {
      /* non-fatal */
    }
  };

  useEffect(() => {
    fetchRows();
    fetchEmployees();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employeeType]);

  const openAdd = () => {
    setEditing(null);
    form.resetFields();
    form.setFieldsValue({ calculationType: "fixed", active: true, category: "SSS" });
    setModalOpen(true);
  };

  const openEdit = (record) => {
    setEditing(record);
    form.setFieldsValue({
      ...record,
      effectiveDate: record.effectiveDate ? dayjs(record.effectiveDate) : null,
    });
    setModalOpen(true);
  };

  const handleDelete = async (id) => {
    try {
      await axiosInstance.delete(`/employee-deductions/${id}`);
      swalSuccess("Deduction removed.");
      fetchRows();
    } catch {
      swalError("Failed to delete deduction.");
    }
  };

  const handleOk = async () => {
    let values;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    const payload = {
      ...values,
      employeeType,
      effectiveDate:
        values.effectiveDate && dayjs(values.effectiveDate).isValid()
          ? dayjs(values.effectiveDate).toISOString()
          : undefined,
    };
    try {
      if (editing) {
        await axiosInstance.put(`/employee-deductions/${editing._id}`, payload);
        swalSuccess("Deduction updated.");
      } else {
        await axiosInstance.post("/employee-deductions", payload);
        swalSuccess("Deduction added.");
      }
      setModalOpen(false);
      form.resetFields();
      fetchRows();
    } catch (err) {
      swalError(err?.response?.data?.message || "Failed to save deduction.");
    }
  };

  const employeeOptions = useMemo(
    () =>
      employees.map((e) => ({
        value: e._id,
        label: `${e.name}${e.empNo ? ` (${e.empNo})` : ""}`,
      })),
    [employees],
  );

  const columns = [
    {
      title: "Employee",
      dataIndex: "employeeName",
      key: "employeeName",
      render: (v, r) => (
        <span style={{ fontSize: 12 }}>
          {v || r.empId}
          {r.empId ? <Typography.Text type="secondary" style={{ fontSize: 11 }}> · {r.empId}</Typography.Text> : null}
        </span>
      ),
    },
    { title: "Deduction", dataIndex: "name", key: "name", render: (v) => <span style={{ fontSize: 12 }}>{v}</span> },
    {
      title: "Category",
      dataIndex: "category",
      key: "category",
      render: (v) => <Tag style={{ fontSize: 11 }}>{v || "Other"}</Tag>,
    },
    {
      title: "Amount / Rate",
      key: "amount",
      align: "right",
      render: (_, r) =>
        r.calculationType === "percentage" ? (
          <span style={{ fontSize: 12 }}>{Number(r.percentage || 0)}% of gross</span>
        ) : (
          <span style={{ fontSize: 12 }}>₱{Number(r.amount || 0).toLocaleString()}</span>
        ),
    },
    {
      // Which cut-off the amount comes off. A once-a-month contribution set to
      // "Every cut-off" would be collected twice, so this is worth seeing in the
      // list rather than only inside the edit form.
      title: "Deduct on",
      dataIndex: "cutoffApplication",
      key: "cutoffApplication",
      render: (v) => {
        const meta = {
          first: { label: "1st cut-off", color: "blue" },
          second: { label: "2nd cut-off", color: "purple" },
        }[v];
        return meta ? (
          <Tag color={meta.color} style={{ fontSize: 10 }}>{meta.label}</Tag>
        ) : (
          <Tag style={{ fontSize: 10 }}>Every cut-off</Tag>
        );
      },
    },
    {
      title: "Effective",
      dataIndex: "effectiveDate",
      key: "effectiveDate",
      render: (v) => <span style={{ fontSize: 11 }}>{v ? dayjs(v).format("MMM D, YYYY") : "—"}</span>,
    },
    {
      title: "Status",
      dataIndex: "active",
      key: "active",
      render: (v) =>
        v === false ? (
          <Tag color="default" style={{ fontSize: 10 }}>Inactive</Tag>
        ) : (
          <Tag color="green" style={{ fontSize: 10 }}>Active</Tag>
        ),
    },
    {
      title: "Actions",
      key: "actions",
      render: (_, r) => (
        <Space size={4}>
          <Button size="small" icon={<EditOutlined />} onClick={() => openEdit(r)} disabled={disabled}>
            Edit
          </Button>
          <Button
            size="small"
            danger
            icon={<DeleteOutlined />}
            disabled={disabled}
            onClick={async () => {
              const res = await swalConfirm({
                title: "Delete this deduction?",
                text: "This action cannot be undone.",
                confirmText: "Yes",
                cancelText: "No",
                dangerMode: true,
              });
              if (res.isConfirmed) handleDelete(r._id);
            }}
          >
            Delete
          </Button>
        </Space>
      ),
    },
  ];

  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
        <Space>
          <Tag color="blue" style={{ fontSize: 11 }}>Total: {rows.length}</Tag>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            Per-employee deductions for {employeeType} staff (e.g. individual SSS).
          </Typography.Text>
        </Space>
        <Button type="primary" size="small" icon={<PlusOutlined />} onClick={openAdd} disabled={disabled}>
          New Deduction
        </Button>
      </div>
      <Table
        columns={columns}
        dataSource={rows}
        loading={loading}
        rowKey="_id"
        size="small"
        className="compact-table"
        scroll={{ x: "max-content" }}
        locale={{ emptyText: `No deductions configured for ${employeeType} employees yet.` }}
        pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [5, 10, 20, 50] }}
      />

      <Modal
        title={editing ? "Edit Employee Deduction" : `Add ${employeeType} Deduction`}
        open={modalOpen}
        onOk={handleOk}
        onCancel={() => setModalOpen(false)}
        width={520}
        okButtonProps={{ disabled }}
      >
        <Form form={form} layout="vertical" size="small">
          <Form.Item
            name="employeeId"
            label="Employee"
            rules={[{ required: true, message: "Select an employee" }]}
          >
            <Select
              showSearch
              placeholder="Select employee"
              optionFilterProp="label"
              options={employeeOptions}
              disabled={disabled || !!editing}
            />
          </Form.Item>
          <Space size={12} style={{ display: "flex", flexWrap: "wrap" }}>
            <Form.Item
              name="name"
              label="Deduction Name"
              rules={[{ required: true, message: "Enter a name" }]}
              style={{ minWidth: 200, flex: 1 }}
            >
              <Input placeholder="e.g. SSS Contribution" disabled={disabled} />
            </Form.Item>
            <Form.Item name="category" label="Category" initialValue="SSS" style={{ minWidth: 150, flex: 1 }}>
              <Select
                disabled={disabled}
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
          </Space>
          <Form.Item name="calculationType" label="Computation Method" initialValue="fixed">
            <Radio.Group disabled={disabled}>
              <Radio value="fixed">Fixed Amount</Radio>
              <Radio value="percentage">Percentage of Gross</Radio>
            </Radio.Group>
          </Form.Item>
          <Form.Item noStyle shouldUpdate={(p, c) => p.calculationType !== c.calculationType}>
            {({ getFieldValue }) =>
              getFieldValue("calculationType") === "percentage" ? (
                <Form.Item
                  name="percentage"
                  label="Percentage of gross cut-off pay"
                  rules={[{ required: true, message: "Enter a percentage" }]}
                >
                  <InputNumber style={{ width: "100%" }} min={0} max={100} step={0.5} addonAfter="%" disabled={disabled} />
                </Form.Item>
              ) : (
                <Form.Item name="amount" label="Amount (₱)" rules={[{ required: true, message: "Enter an amount" }]}>
                  <InputNumber
                    style={{ width: "100%" }}
                    min={0}
                    disabled={disabled}
                    formatter={(v) => `₱ ${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}
                    parser={(v) => (v || "").replace(/₱\s?|,/g, "")}
                  />
                </Form.Item>
              )
            }
          </Form.Item>
          <Space size={16} style={{ display: "flex", flexWrap: "wrap", marginBottom: 8 }}>
            <Form.Item
              name="cutoffApplication"
              label="Deduct on"
              initialValue="every"
              style={{ minWidth: 220 }}
              tooltip="Contributions and loans are often collected once a month. Choosing a single cut-off takes the amount once per month instead of twice."
            >
              <Select
                disabled={disabled}
                options={[
                  { value: "every", label: "Every cut-off" },
                  { value: "first", label: "1st cut-off only (1–15)" },
                  { value: "second", label: "2nd cut-off only (16–end)" },
                ]}
              />
            </Form.Item>
            <Form.Item name="effectiveDate" label="Effective Date (optional)" style={{ minWidth: 180 }}>
              <DatePicker style={{ width: "100%" }} disabled={disabled} />
            </Form.Item>
            <Form.Item name="active" label="Active" valuePropName="checked" initialValue={true} style={{ marginBottom: 0 }}>
              <Switch checkedChildren="On" unCheckedChildren="Off" disabled={disabled} />
            </Form.Item>
          </Space>
          <Form.Item name="remarks" label="Remarks">
            <Input.TextArea rows={2} placeholder="Optional notes" disabled={disabled} style={{ fontSize: 12 }} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
