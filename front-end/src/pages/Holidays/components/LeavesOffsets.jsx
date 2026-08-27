import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Table,
  Button,
  Space,
  Modal,
  Form,
  Input,
  DatePicker,
  Select,
  Segmented,
  Switch,
  Upload,
  Tag,
  Tooltip,
  Typography,
  Grid,
  Popconfirm,
  Alert,
  Statistic,
  Card,
  Row,
  Col,
  Empty,
} from "antd";
import {
  PlusOutlined,
  UploadOutlined,
  LinkOutlined,
  EditOutlined,
  DeleteOutlined,
  ReloadOutlined,
  SearchOutlined,
  CloseCircleOutlined,
  PaperClipOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  SwapOutlined,
  CalendarOutlined,
} from "@ant-design/icons";
import PropTypes from "prop-types";
import dayjs from "dayjs";

import {
  getLeaveOffsetCatalog,
  listLeaveOffsets,
  createLeaveOffset,
  updateLeaveOffset,
  deleteLeaveOffset,
  uploadLeaveOffsetForm,
  lookupEmployees,
} from "../../../api/leaveOffsetAPI";
import useDemoMode from "../../../hooks/useDemoMode";
import { swalSuccess, swalError, swalWarning } from "../../../utils/swalHelper";
import "./leavesOffsets.css";

const { Text, Paragraph } = Typography;
const { RangePicker } = DatePicker;

const STATUS_META = {
  Approved: { color: "green", icon: <CheckCircleOutlined /> },
  Pending: { color: "gold", icon: <ClockCircleOutlined /> },
  Rejected: { color: "red" },
  Cancelled: { color: "default" },
};

const KIND_META = {
  leave: { label: "Leave", color: "blue", icon: <CalendarOutlined /> },
  offset: { label: "Offset / CTO", color: "purple", icon: <SwapOutlined /> },
};

/**
 * Leaves & Offsets — files a leave or a compensatory time off (CTO) for any
 * employee, Regular or Contract of Service, with the signed form attached.
 *
 * Only an APPROVED record affects payroll, and it does so through the same day
 * markers a DTR entry uses — so a filed leave and a hand-typed one are treated
 * identically. The panel says this plainly, because "why didn't my leave show
 * up in payroll?" is otherwise a support ticket.
 */
export default function LeavesOffsets({ onCountChange }) {
  const screens = Grid.useBreakpoint();
  const isMobile = !screens.md;
  const { isDemoActive, isDemoUser } = useDemoMode();
  const readOnly = isDemoActive && isDemoUser;

  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [catalog, setCatalog] = useState({ leaveTypes: [], offsetTypes: [], statuses: [] });

  // Filters
  const [kindFilter, setKindFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState();
  const [range, setRange] = useState(null);
  const [search, setSearch] = useState("");

  // Form
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form] = Form.useForm();
  const [kind, setKind] = useState("leave");
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [attachment, setAttachment] = useState(null);

  // Employee lookup
  const [empOptions, setEmpOptions] = useState([]);
  const [empLoading, setEmpLoading] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const searchSeq = useRef(0);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listLeaveOffsets({ includeInactive: true });
      setRows((res?.data || []).map((d) => ({ key: d._id, ...d })));
    } catch (e) {
      swalError(e?.response?.data?.message || "Failed to load leaves / offsets");
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    getLeaveOffsetCatalog()
      .then((res) => setCatalog(res?.data || {}))
      .catch(() => {
        /* the form falls back to a free-text category if the catalogue fails */
      });
  }, [load]);

  // Report the count upward for the tab badge on every change.
  useEffect(() => {
    onCountChange?.(rows.length);
  }, [rows, onCountChange]);

  /**
   * Employee type-ahead.
   *
   * Three things keep this cheap, because the naive version was the slowest
   * thing on the page:
   *   • It calls `/employees/lookup`, which filters and caps in Mongo. The old
   *     call went to `/employees`, which ignores `search` and returns the ENTIRE
   *     employee collection — one full-table download per keystroke.
   *   • Keystrokes are DEBOUNCED, so a burst of typing is one request, not one
   *     per letter.
   *   • The previous request is ABORTED, and results are memoised per query, so
   *     backspacing through a name replays from memory.
   */
  const searchDebounce = useRef(null);
  const searchAbort = useRef(null);
  const empCache = useRef(new Map());

  const runEmployeeSearch = useCallback(async (q) => {
    const cached = empCache.current.get(q);
    if (cached) {
      setEmpOptions(cached);
      setEmpLoading(false);
      return;
    }

    // Drop the in-flight request: its answer is for a query the user has
    // already moved past.
    searchAbort.current?.abort();
    const controller = new AbortController();
    searchAbort.current = controller;

    const seq = ++searchSeq.current;
    setEmpLoading(true);
    try {
      const res = await lookupEmployees(q, controller.signal);
      if (seq !== searchSeq.current) return;
      const opts = (res?.data || []).map((e) => ({
        value: e._id,
        label: `${e.empId || "—"} — ${e.name}`,
        empId: e.empId,
        name: e.name,
        empType: e.empType,
      }));
      // Bounded so a long session cannot grow the cache without limit.
      if (empCache.current.size > 50) empCache.current.clear();
      empCache.current.set(q, opts);
      setEmpOptions(opts);
      setTruncated(Boolean(res?.truncated));
    } catch (err) {
      // An aborted request is the expected outcome of typing, not a failure.
      if (err?.name === "CanceledError" || err?.code === "ERR_CANCELED") return;
      if (seq === searchSeq.current) setEmpOptions([]);
    } finally {
      if (seq === searchSeq.current) setEmpLoading(false);
    }
  }, []);

  const searchEmployees = useCallback(
    (text) => {
      const q = String(text || "").trim();
      clearTimeout(searchDebounce.current);
      if (q.length < 2) {
        searchAbort.current?.abort();
        setEmpOptions([]);
        setEmpLoading(false);
        setTruncated(false);
        return;
      }
      // Show the spinner immediately — the debounce would otherwise make the
      // field look unresponsive for a third of a second.
      setEmpLoading(true);
      searchDebounce.current = setTimeout(() => runEmployeeSearch(q), 300);
    },
    [runEmployeeSearch]
  );

  // Typing then closing the modal must not leave a timer or a request running.
  useEffect(
    () => () => {
      clearTimeout(searchDebounce.current);
      searchAbort.current?.abort();
    },
    []
  );

  const openCreate = () => {
    setEditing(null);
    setAttachment(null);
    setKind("leave");
    form.resetFields();
    form.setFieldsValue({ kind: "leave", status: "Approved", withPay: true, halfDay: false });
    setOpen(true);
  };

  const openEdit = (record) => {
    setEditing(record);
    setKind(record.kind);
    setAttachment(
      record.attachmentUrl
        ? {
            attachmentUrl: record.attachmentUrl,
            attachmentName: record.attachmentName,
            attachmentDriveId: record.attachmentDriveId,
          }
        : null
    );
    setEmpOptions(
      record.employeeId
        ? [
            {
              value: record.employeeId,
              label: `${record.empId} — ${record.employeeName}`,
              empId: record.empId,
              name: record.employeeName,
            },
          ]
        : []
    );
    form.setFieldsValue({
      employeeId: record.employeeId,
      kind: record.kind,
      leaveType: record.leaveType,
      dates:
        record.endDate && !dayjs(record.endDate).isSame(record.date, "day")
          ? [dayjs(record.date), dayjs(record.endDate)]
          : [dayjs(record.date), null],
      singleDate: dayjs(record.date),
      halfDay: !!record.halfDay,
      withPay: record.withPay !== false,
      status: record.status,
      referenceNo: record.referenceNo,
      reason: record.reason,
      notes: record.notes,
    });
    setOpen(true);
  };

  const handleUpload = async (file) => {
    setUploading(true);
    try {
      const res = await uploadLeaveOffsetForm(file);
      if (res?.success) {
        setAttachment(res.data);
        // The server falls back to local storage when Google Drive is not set
        // up for a service account. That succeeds, but HR should know the form
        // is on the server rather than in Drive.
        if (res.notice) swalWarning(res.notice);
        else swalSuccess("Form uploaded");
      }
    } catch (e) {
      // Upload and record are separate steps precisely so this is recoverable.
      swalWarning(
        `${e?.response?.data?.message || "Upload failed"}. You can still save the record and attach the form later.`
      );
    } finally {
      setUploading(false);
    }
    return false; // stop antd from uploading on its own
  };

  const submit = async () => {
    let v;
    try {
      v = await form.validateFields();
    } catch {
      return;
    }
    const [start, end] = v.dates || [];
    if (!start) {
      swalWarning("Choose the date, or a date range.");
      return;
    }

    const payload = {
      employeeId: v.employeeId,
      kind: v.kind,
      leaveType: v.leaveType,
      date: start.format("YYYY-MM-DD"),
      endDate: end ? end.format("YYYY-MM-DD") : undefined,
      halfDay: !!v.halfDay,
      withPay: v.withPay !== false,
      status: v.status,
      referenceNo: v.referenceNo || "",
      reason: v.reason || "",
      notes: v.notes || "",
      ...(attachment || {}),
    };

    setSaving(true);
    try {
      if (editing) {
        await updateLeaveOffset(editing.key, payload);
        swalSuccess("Record updated");
      } else {
        await createLeaveOffset(payload);
        swalSuccess("Record filed");
      }
      setOpen(false);
      setEditing(null);
      setAttachment(null);
      form.resetFields();
      load();
    } catch (e) {
      swalError(e?.response?.data?.message || "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (record) => {
    try {
      await deleteLeaveOffset(record.key);
      swalSuccess("Record deleted");
      load();
    } catch (e) {
      swalError(e?.response?.data?.message || "Delete failed");
    }
  };

  // ── Filtering ────────────────────────────────────────────────────────────
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (kindFilter !== "all" && r.kind !== kindFilter) return false;
      if (statusFilter && r.status !== statusFilter) return false;
      if (range?.[0] && range?.[1]) {
        const s = dayjs(r.date);
        const e = dayjs(r.endDate || r.date);
        if (e.isBefore(range[0], "day") || s.isAfter(range[1], "day")) return false;
      }
      if (!q) return true;
      return [r.employeeName, r.empId, r.leaveType, r.referenceNo, r.reason]
        .filter(Boolean)
        .some((x) => String(x).toLowerCase().includes(q));
    });
  }, [rows, kindFilter, statusFilter, range, search]);

  const activeFilters = [
    kindFilter !== "all" ? kindFilter : null,
    statusFilter,
    range,
    search.trim() || null,
  ].filter(Boolean).length;

  const clearFilters = () => {
    setKindFilter("all");
    setStatusFilter(undefined);
    setRange(null);
    setSearch("");
  };

  // ── Summary ──────────────────────────────────────────────────────────────
  const totals = useMemo(() => {
    const days = (r) => Number(r.dayCount) || 0;
    const approved = visible.filter((r) => r.status === "Approved" && r.active !== false);
    return {
      records: visible.length,
      pending: visible.filter((r) => r.status === "Pending").length,
      leaveDays: approved.filter((r) => r.kind === "leave").reduce((s, r) => s + days(r), 0),
      offsetDays: approved.filter((r) => r.kind === "offset").reduce((s, r) => s + days(r), 0),
      withForm: visible.filter((r) => r.attachmentUrl).length,
    };
  }, [visible]);

  const columns = [
    {
      title: "Employee",
      key: "employee",
      fixed: isMobile ? undefined : "left",
      width: 200,
      render: (_, r) => (
        <div style={{ lineHeight: 1.35 }}>
          <div style={{ fontSize: 12 }}>{r.employeeName || "—"}</div>
          <Text type="secondary" style={{ fontSize: 10 }}>
            {r.empId}
            {r.employeeType ? ` · ${r.employeeType === "Regular" ? "Regular" : "COS"}` : ""}
          </Text>
        </div>
      ),
    },
    {
      title: "Type",
      key: "kind",
      width: 170,
      render: (_, r) => {
        const m = KIND_META[r.kind] || {};
        return (
          <Space direction="vertical" size={2}>
            <Tag color={m.color} icon={m.icon} style={{ fontSize: 10, marginInlineEnd: 0 }}>
              {m.label}
            </Tag>
            <Text style={{ fontSize: 11 }}>{r.leaveType}</Text>
          </Space>
        );
      },
    },
    {
      title: "Dates",
      key: "dates",
      width: 190,
      render: (_, r) => {
        const s = dayjs(r.date);
        const e = r.endDate ? dayjs(r.endDate) : null;
        const label =
          e && !e.isSame(s, "day")
            ? `${s.format("MMM D")} – ${e.format("MMM D, YYYY")}`
            : s.format("MMM D, YYYY");
        return (
          <div style={{ lineHeight: 1.35 }}>
            <div style={{ fontSize: 12 }}>{label}</div>
            <Text type="secondary" style={{ fontSize: 10 }}>
              {r.dayCount} day{r.dayCount === 1 ? "" : "s"}
              {r.halfDay ? " · half day" : ""}
            </Text>
          </div>
        );
      },
    },
    {
      title: "Pay",
      dataIndex: "withPay",
      key: "withPay",
      width: 96,
      render: (v) =>
        v === false ? (
          <Tooltip title="Not credited — the day follows the ordinary absence rules.">
            <Tag color="red" style={{ fontSize: 10 }}>Without pay</Tag>
          </Tooltip>
        ) : (
          <Tag color="green" style={{ fontSize: 10 }}>With pay</Tag>
        ),
    },
    {
      title: "Status",
      dataIndex: "status",
      key: "status",
      width: 118,
      render: (v, r) => {
        const m = STATUS_META[v] || {};
        return (
          <Space direction="vertical" size={2}>
            <Tag color={m.color} icon={m.icon} style={{ fontSize: 10, marginInlineEnd: 0 }}>
              {v}
            </Tag>
            {v !== "Approved" ? (
              <Tooltip title="Only an approved record affects payroll.">
                <Text type="secondary" style={{ fontSize: 9 }}>no payroll effect</Text>
              </Tooltip>
            ) : null}
            {r.active === false ? (
              <Tag style={{ fontSize: 9 }}>inactive</Tag>
            ) : null}
          </Space>
        );
      },
    },
    {
      title: "Reference",
      key: "reference",
      responsive: ["lg"],
      render: (_, r) => (
        <div style={{ lineHeight: 1.35 }}>
          {r.referenceNo ? <div style={{ fontSize: 11 }}>{r.referenceNo}</div> : null}
          {r.reason ? (
            <Text type="secondary" style={{ fontSize: 10 }} ellipsis>
              {r.reason}
            </Text>
          ) : null}
          {!r.referenceNo && !r.reason ? (
            <Text type="secondary" style={{ fontSize: 11 }}>—</Text>
          ) : null}
        </div>
      ),
    },
    {
      title: "Form",
      key: "attachment",
      width: 90,
      render: (_, r) =>
        r.attachmentUrl ? (
          <Tooltip title={r.attachmentName || "View the uploaded form"}>
            <a href={r.attachmentUrl} target="_blank" rel="noopener noreferrer">
              <LinkOutlined /> View
            </a>
          </Tooltip>
        ) : (
          <Text type="secondary" style={{ fontSize: 11 }}>—</Text>
        ),
    },
    {
      title: "",
      key: "action",
      width: 88,
      fixed: isMobile ? undefined : "right",
      render: (_, r) => (
        <Space size={0}>
          <Tooltip title="Edit">
            <Button
              size="small"
              type="text"
              icon={<EditOutlined />}
              disabled={readOnly}
              onClick={() => openEdit(r)}
            />
          </Tooltip>
          <Popconfirm
            title="Delete this record?"
            description="If it is approved, payroll will no longer credit those days."
            okText="Delete"
            okButtonProps={{ danger: true }}
            disabled={readOnly}
            onConfirm={() => remove(r)}
          >
            <Tooltip title="Delete">
              <Button size="small" type="text" danger icon={<DeleteOutlined />} disabled={readOnly} />
            </Tooltip>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const typeOptions =
    (kind === "offset" ? catalog.offsetTypes : catalog.leaveTypes) || [];

  return (
    <div className="lo-panel">
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message="How these affect payroll"
        description={
          <span style={{ fontSize: 12 }}>
            An <Text strong>approved</Text> record with pay marks those days as{" "}
            <Text code>LEAVE</Text> or <Text code>CTO</Text> in payroll — the same markers a DTR
            entry uses — so the day is paid in full and never deducted as an absence. A{" "}
            <Text strong>pending</Text> or <Text strong>without-pay</Text> record is stored and
            visible here but changes no payroll figure. Applies to Regular and COS staff alike.
          </span>
        }
      />

      {/* ── Summary ── */}
      <Row gutter={[8, 8]} style={{ marginBottom: 12 }}>
        {[
          { title: "Records", value: totals.records },
          { title: "Pending", value: totals.pending, color: totals.pending ? "#d48806" : undefined },
          { title: "Leave days", value: totals.leaveDays, suffix: "d" },
          { title: "Offset days", value: totals.offsetDays, suffix: "d" },
          { title: "With form", value: totals.withForm },
        ].map((s) => (
          <Col xs={12} sm={8} md={4} key={s.title}>
            <Card size="small" className="lo-stat">
              <Statistic
                title={s.title}
                value={s.value}
                suffix={s.suffix}
                valueStyle={{ fontSize: 15, color: s.color }}
              />
            </Card>
          </Col>
        ))}
      </Row>

      {/* ── Toolbar: one fluid row ── */}
      <div className="lo-toolbar">
        <Segmented
          size="small"
          value={kindFilter}
          onChange={setKindFilter}
          options={[
            { label: "All", value: "all" },
            { label: "Leaves", value: "leave" },
            { label: "Offsets", value: "offset" },
          ]}
        />
        <Select
          allowClear
          size="small"
          className="lo-toolbar__f"
          placeholder="Status"
          value={statusFilter}
          onChange={setStatusFilter}
          options={(catalog.statuses || []).map((s) => ({ value: s, label: s }))}
        />
        <RangePicker size="small" className="lo-toolbar__range" value={range} onChange={setRange} />
        <Input
          size="small"
          allowClear
          className="lo-toolbar__search"
          prefix={<SearchOutlined style={{ color: "#bfbfbf" }} />}
          placeholder="Employee, reference or reason"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {activeFilters > 0 && (
          <Tooltip title="Clear filters">
            <Button size="small" type="text" icon={<CloseCircleOutlined />} onClick={clearFilters} />
          </Tooltip>
        )}
        <span className="lo-toolbar__spacer" />
        <Tooltip title="Refresh">
          <Button size="small" icon={<ReloadOutlined />} onClick={load} loading={loading} />
        </Tooltip>
        <Button
          size="small"
          type="primary"
          icon={<PlusOutlined />}
          onClick={openCreate}
          disabled={readOnly}
        >
          File Leave / Offset
        </Button>
      </div>

      <Table
        size="small"
        rowKey="key"
        columns={columns}
        dataSource={visible}
        loading={loading}
        bordered
        scroll={{ x: "max-content" }}
        pagination={{
          pageSize: 15,
          size: "small",
          showSizeChanger: true,
          showTotal: (t, r) => `${r[0]}–${r[1]} of ${t}`,
        }}
        rowClassName={(r) => (r.status !== "Approved" || r.active === false ? "lo-row--inactive" : "")}
        locale={{
          emptyText: (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={
                rows.length
                  ? "No records match these filters."
                  : "No leaves or offsets filed yet."
              }
            />
          ),
        }}
      />

      {/* ── Create / edit ── */}
      <Modal
        open={open}
        title={editing ? "Edit Leave / Offset" : "File a Leave or Offset"}
        onCancel={() => {
          setOpen(false);
          setEditing(null);
          setAttachment(null);
        }}
        onOk={submit}
        okText={editing ? "Save changes" : "File record"}
        confirmLoading={saving}
        width={640}
        destroyOnClose
      >
        <Form form={form} layout="vertical" size="small" disabled={saving}>
          <Form.Item
            name="employeeId"
            label="Employee"
            rules={[{ required: true, message: "Choose the employee" }]}
            tooltip="Applies to Regular and Contract of Service staff alike."
            extra={
              truncated
                ? "Showing the first 20 matches — type more of the name to narrow it down."
                : undefined
            }
          >
            <Select
              showSearch
              placeholder="Type at least 2 characters of a name or employee ID"
              // The server does the matching, so antd must not also filter the
              // options it was given.
              filterOption={false}
              onSearch={searchEmployees}
              loading={empLoading}
              options={empOptions}
              notFoundContent={empLoading ? "Searching…" : null}
            />
          </Form.Item>

          <Space size={12} style={{ display: "flex", flexWrap: "wrap" }}>
            <Form.Item name="kind" label="Record type" style={{ minWidth: 180 }}>
              <Segmented
                options={[
                  { label: "Leave", value: "leave" },
                  { label: "Offset / CTO", value: "offset" },
                ]}
                onChange={(v) => {
                  setKind(v);
                  // The categories differ per kind, so a stale one would be
                  // rejected by the server on save.
                  form.setFieldValue("leaveType", undefined);
                }}
              />
            </Form.Item>
            <Form.Item
              name="leaveType"
              label="Category"
              rules={[{ required: true, message: "Choose a category" }]}
              style={{ minWidth: 260, flex: 1 }}
            >
              <Select
                placeholder={kind === "offset" ? "Select an offset type" : "Select a leave type"}
                options={typeOptions.map((t) => ({ value: t, label: t }))}
              />
            </Form.Item>
          </Space>

          <Form.Item
            name="dates"
            label="Date(s)"
            rules={[{ required: true, message: "Choose the date or range" }]}
            tooltip="Pick the same day twice for a single-day filing."
          >
            <RangePicker style={{ width: "100%" }} allowEmpty={[false, true]} />
          </Form.Item>

          <Space size={16} style={{ display: "flex", flexWrap: "wrap", marginBottom: 8 }}>
            <Form.Item
              name="status"
              label="Status"
              style={{ minWidth: 150 }}
              tooltip="Only an approved record affects payroll."
            >
              <Select
                options={(catalog.statuses || ["Approved", "Pending", "Rejected", "Cancelled"]).map(
                  (s) => ({ value: s, label: s })
                )}
              />
            </Form.Item>
            <Form.Item
              name="withPay"
              label="With pay"
              valuePropName="checked"
              style={{ marginBottom: 0 }}
              tooltip="A without-pay leave is not credited; the day follows the ordinary absence rules."
            >
              <Switch checkedChildren="Yes" unCheckedChildren="No" />
            </Form.Item>
            <Form.Item
              name="halfDay"
              label="Half day"
              valuePropName="checked"
              style={{ marginBottom: 0 }}
              tooltip="Recorded for the file. Payroll works in whole days, so a half day is still credited as a full paid day."
            >
              <Switch checkedChildren="Yes" unCheckedChildren="No" />
            </Form.Item>
          </Space>

          <Space size={12} style={{ display: "flex", flexWrap: "wrap" }}>
            <Form.Item name="referenceNo" label="Reference No." style={{ minWidth: 200, flex: 1 }}>
              <Input placeholder="Application / CTO slip number" allowClear />
            </Form.Item>
            <Form.Item name="reason" label="Reason" style={{ minWidth: 240, flex: 2 }}>
              <Input placeholder="Optional" allowClear />
            </Form.Item>
          </Space>

          <Form.Item label="Signed form" tooltip="PDF or image of the approved application, up to 10 MB.">
            <Space direction="vertical" style={{ width: "100%" }}>
              <Upload
                beforeUpload={handleUpload}
                showUploadList={false}
                maxCount={1}
                accept=".pdf,.png,.jpg,.jpeg,.doc,.docx"
              >
                <Button icon={<UploadOutlined />} loading={uploading}>
                  {attachment ? "Replace form" : "Upload form"}
                </Button>
              </Upload>
              {attachment ? (
                <Space size={6}>
                  <PaperClipOutlined />
                  <a href={attachment.attachmentUrl} target="_blank" rel="noopener noreferrer">
                    {attachment.attachmentName}
                  </a>
                  <Button
                    size="small"
                    type="text"
                    danger
                    icon={<CloseCircleOutlined />}
                    onClick={() => setAttachment(null)}
                  />
                </Space>
              ) : (
                <Text type="secondary" style={{ fontSize: 11 }}>
                  Optional — the record can be filed now and the form attached later.
                </Text>
              )}
            </Space>
          </Form.Item>

          <Form.Item name="notes" label="Notes">
            <Input.TextArea rows={2} placeholder="Optional" />
          </Form.Item>

          <Paragraph type="secondary" style={{ fontSize: 11, margin: 0 }}>
            A day that also carries an explicit marker on the DTR keeps that marker — the per-day
            entry is the more specific record.
          </Paragraph>
        </Form>
      </Modal>
    </div>
  );
}

LeavesOffsets.propTypes = {
  /** Reports the record count upward so the tab badge stays current. */
  onCountChange: PropTypes.func,
};
