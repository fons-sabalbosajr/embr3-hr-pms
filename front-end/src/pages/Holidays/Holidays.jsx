import React, { useEffect, useState, useRef, useCallback } from "react";
import {
  Tabs,
  Table,
  Button,
  Space,
  Modal,
  Form,
  Input,
  DatePicker,
  Select,
  Typography,
  Upload,
  Switch,
  Grid,
  TimePicker,
  Tag,
  Tooltip,
  AutoComplete,
  Badge,
  Popconfirm,
  Empty,
  Row,
  Col,
  Alert,
} from "antd";
import {
  UploadOutlined,
  LinkOutlined,
  TeamOutlined,
  DeleteOutlined,
  EditOutlined,
  CalendarOutlined,
  FlagOutlined,
  StopOutlined,
  FileProtectOutlined,
  LaptopOutlined,
  PlusOutlined,
  SearchOutlined,
  CloudUploadOutlined,
  ClockCircleOutlined,
  DownloadOutlined,
  InboxOutlined,
  FileExcelOutlined,
} from "@ant-design/icons";
import * as XLSX from "xlsx";
import dayjs from "dayjs";
import axiosInstance from "../../api/axiosInstance";
import { fetchPhilippineHolidays } from "../../api/holidayPH";
import useDemoMode from "../../hooks/useDemoMode";
import { swalSuccess, swalError, swalWarning, swalInfo } from "../../utils/swalHelper";
import useLoading from "../../hooks/useLoading";
import { formatSuspensionTime } from "../../utils/suspensionLabel";
import { secureSessionGet, secureSessionStore } from "../../../utils/secureStorage";
import LeavesOffsets from "./components/LeavesOffsets";
import "./holidays.css";

const { RangePicker } = DatePicker;

/* ═══════════════════════════════════════════════════════════════════
   SHARED PRESENTATION — National Holidays / Local Holidays / Suspensions

   The three calendar tabs describe the same shape of record: a named thing
   that occupies one or more dates and may or may not be in force. They had
   drifted into three different presentations of it — different column orders,
   raw ISO dates, "Active"/"Inactive" as bare text, and full-width "Edit"/"Del"
   buttons that shouted louder than the data. These helpers give all three one
   corporate treatment, so the columns below stay declarative.
   ═══════════════════════════════════════════════════════════════════ */

/** Panel header: what the tab is, and the actions that create records in it. */
const PanelHead = ({ icon, title, subtitle, actions }) => (
  <div className="cal-panel__head">
    <div className="cal-panel__titles">
      <h4 className="cal-panel__title">
        {icon}
        {title}
      </h4>
      <p className="cal-panel__subtitle">{subtitle}</p>
    </div>
    {actions ? <div className="cal-panel__actions">{actions}</div> : null}
  </div>
);

/**
 * The date cell. A bare "2026-08-10" makes the reader work out the weekday, and
 * a range printed as two ISO dates hides how long it runs — both matter when
 * checking a holiday against a DTR.
 */
const DateCell = ({ date, endDate, extra }) => {
  const start = dayjs(date);
  if (!start.isValid()) return <span>—</span>;
  const end = endDate ? dayjs(endDate) : null;
  const isRange = end?.isValid() && !end.isSame(start, "day");
  const days = isRange ? end.diff(start, "day") + 1 : 1;

  return (
    <div className="cal-date">
      <span className="cal-date__main">
        {start.format("MMM D, YYYY")}
        {isRange ? ` – ${end.format("MMM D, YYYY")}` : ""}
      </span>
      <span className="cal-date__meta">
        {isRange ? `${days} days` : start.format("dddd")}
        {extra ? ` · ${extra}` : ""}
      </span>
    </div>
  );
};

/** A name with its secondary detail underneath rather than in its own column. */
const NameCell = ({ name, meta }) => (
  <div className="cal-name">
    <span className="cal-name__main">{name || "—"}</span>
    {meta ? <span className="cal-name__meta">{meta}</span> : null}
  </div>
);

/** In force, or kept for the record but ignored by DTR logic. */
const StatusTag = ({ active }) =>
  active === false ? (
    <Tag color="default">Inactive</Tag>
  ) : (
    <Tag color="success">Active</Tag>
  );

/**
 * Row actions. Icon buttons with tooltips, and delete always behind a
 * confirmation — these records feed DTR and payroll, and the old one-click
 * "Del" removed one with no undo and no warning.
 */
const RowActions = ({ onEdit, onDelete, deleteDisabled, deleteTitle, deleteNote }) => (
  <div className="cal-actions">
    <Tooltip title="Edit">
      <Button type="text" size="small" icon={<EditOutlined />} onClick={onEdit} />
    </Tooltip>
    {deleteDisabled ? (
      <Tooltip title="Only records you added this session can be deleted in demo mode">
        <Button type="text" size="small" danger icon={<DeleteOutlined />} disabled />
      </Tooltip>
    ) : (
      <Popconfirm
        title={deleteTitle || "Delete this record?"}
        description={deleteNote}
        okText="Delete"
        okButtonProps={{ danger: true }}
        cancelText="Cancel"
        onConfirm={onDelete}
      >
        <Tooltip title="Delete">
          <Button
            type="text"
            size="small"
            className="cal-actions__danger"
            icon={<DeleteOutlined />}
          />
        </Tooltip>
      </Popconfirm>
    )}
  </div>
);

/** Toolbar above a table: search on the left, record count on the right. */
const PanelToolbar = ({ search, onSearch, placeholder, count, total, extra }) => (
  <div className="cal-panel__toolbar">
    <Input
      allowClear
      prefix={<SearchOutlined style={{ color: "#94a3b8" }} />}
      placeholder={placeholder}
      value={search}
      onChange={(e) => onSearch(e.target.value)}
      style={{ width: 260, maxWidth: "100%" }}
    />
    {extra}
    <span className="cal-panel__toolbar-spacer" />
    <Tag className="cal-panel__count">
      {search ? `${count} of ${total}` : `${total} record${total === 1 ? "" : "s"}`}
    </Tag>
  </div>
);

/** Shared empty state — says why the table is empty, not just that it is. */
const emptyFor = (search, subject) => ({
  emptyText: (
    <Empty
      image={Empty.PRESENTED_IMAGE_SIMPLE}
      description={
        search
          ? `No ${subject} match “${search}”.`
          : `No ${subject} recorded yet.`
      }
    />
  ),
});

/** Shared table props so the three tabs cannot drift apart again. */
const calTableProps = {
  className: "cal-table",
  size: "small",
  rowKey: "key",
  pagination: {
    pageSize: 10,
    showSizeChanger: true,
    pageSizeOptions: [10, 20, 50, 100],
    size: "small",
    showTotal: (t, r) => `${r[0]}–${r[1]} of ${t}`,
  },
  rowClassName: (r) => (r.active === false ? "cal-row--inactive" : ""),
};

/** Case-insensitive match of a row across the given fields. */
const matchesSearch = (row, fields, needle) => {
  const q = needle.trim().toLowerCase();
  if (!q) return true;
  return fields.some((f) => String(row?.[f] ?? "").toLowerCase().includes(q));
};

const NationalHolidays = ({ onCountChange }) => {
  const screens = Grid.useBreakpoint();
  const isMobile = !screens.md;
  const [year, setYear] = useState(dayjs().year());
  const [data, setData] = useState([]);
  useEffect(() => {
    (async () => {
      const res = await fetchPhilippineHolidays(year);
      setData(
        res.map((h, idx) => ({
          key: idx,
          date: h.date,
          name: h.localName,
          type: h.type,
        }))
      );
    })();
  }, [year]);
  useEffect(() => { onCountChange?.(data.length); }, [data, onCountChange]);

  const [search, setSearch] = useState("");
  const visible = data.filter((r) => matchesSearch(r, ["name", "type"], search));

  return (
    <div className="cal-panel">
      <PanelHead
        icon={<CalendarOutlined />}
        title="National Holidays"
        subtitle="The official Philippine holiday calendar, read from the national source. It is not editable here — use Local Holidays for office-specific non-working days."
        actions={
          <DatePicker
            picker="year"
            allowClear={false}
            value={dayjs(String(year))}
            onChange={(d) => setYear(d?.year() || dayjs().year())}
          />
        }
      />
      <div>
        <PanelToolbar
          search={search}
          onSearch={setSearch}
          placeholder="Search holiday or type"
          count={visible.length}
          total={data.length}
        />
        <div className="cal-panel__table-wrap">
          <Table
            {...calTableProps}
            dataSource={visible}
            locale={emptyFor(search, "holidays")}
            scroll={{ x: isMobile ? 420 : undefined }}
            columns={[
              {
                title: "Date",
                dataIndex: "date",
                key: "date",
                width: isMobile ? 150 : 200,
                sorter: (a, b) => dayjs(a.date).valueOf() - dayjs(b.date).valueOf(),
                defaultSortOrder: "ascend",
                render: (d) => <DateCell date={d} />,
              },
              {
                title: "Holiday",
                dataIndex: "name",
                key: "name",
                render: (v) => <NameCell name={v} />,
              },
              {
                title: "Type",
                dataIndex: "type",
                key: "type",
                width: isMobile ? 110 : 140,
                render: (t) => (t ? <Tag color="blue">{t}</Tag> : "—"),
              },
            ]}
          />
        </div>
      </div>
    </div>
  );
};

const LocalHolidays = ({ onCountChange }) => {
  const screens = Grid.useBreakpoint();
  const isMobile = !screens.md;
  const { isDemoActive, isDemoUser } = useDemoMode();
  const { withLoading } = useLoading();
  const DEMO_SESSION_KEY = "__demo_new_local_holiday__";
  const [demoNewIds, setDemoNewIds] = useState(() => {
    try {
      return secureSessionGet(DEMO_SESSION_KEY) || [];
    } catch {
      return [];
    }
  });
  const markSessionNew = (id) => {
    if (!id) return;
    setDemoNewIds((prev) => {
      const base = Array.isArray(prev) ? prev : [];
      const next = Array.from(new Set([...base, id]));
      try {
        secureSessionStore(DEMO_SESSION_KEY, next);
      } catch {}
      return next;
    });
  };
  const [list, setList] = useState([]);
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [previewRows, setPreviewRows] = useState([]);
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [form] = Form.useForm();
  const [editForm] = Form.useForm();
  useEffect(() => { onCountChange?.(list.length); }, [list, onCountChange]);

  const load = async () => {
    const { data } = await axiosInstance.get("/local-holidays");
    setList((data?.data || []).map((d) => ({ key: d._id, ...d })));
  };
  useEffect(() => {
    load();
  }, []);

  const onSubmit = async () => {
    const values = await form.validateFields();
    const payload = {
      name: values.name,
      date: values.range ? values.range[0] : values.date,
      endDate: values.range ? values.range[1] : undefined,
      location: values.location,
      notes: values.notes,
    };
    const res = await axiosInstance.post("/local-holidays", payload);
    if (isDemoActive && isDemoUser && res?.data?.data?._id) {
      markSessionNew(res.data.data._id);
    }
    swalSuccess("Local holiday saved");
    setOpen(false);
    form.resetFields();
    load();
  };

  const remove = async (record) => {
    if (isDemoActive && isDemoUser && !demoNewIds.includes(record.key)) {
      swalWarning(
        "Delete is disabled in demo mode. You can only delete items you added this session."
      );
      return;
    }
    await axiosInstance.delete(`/local-holidays/${record.key}`);
    swalSuccess("Deleted");
    load();
  };

  const startEdit = (record) => {
    setEditing(record);
    editForm.setFieldsValue({
      name: record.name,
      date: record.date ? dayjs(record.date) : null,
      range: record.endDate
        ? [dayjs(record.date), dayjs(record.endDate)]
        : undefined,
      location: record.location,
      notes: record.notes,
    });
    setEditOpen(true);
  };

  const submitEdit = async () => {
    const values = await editForm.validateFields();
    const payload = {
      name: values.name,
      date: values.range ? values.range[0] : values.date,
      endDate: values.range ? values.range[1] : undefined,
      location: values.location,
      notes: values.notes,
    };
    await axiosInstance.put(`/local-holidays/${editing.key}`, payload);
    swalSuccess("Updated");
    setEditOpen(false);
    setEditing(null);
    load();
  };

  const parseFile = async (file) => {
    const ext = file.name.split(".").pop().toLowerCase();
    const data = await file.arrayBuffer();
    let rows = [];
    if (["xlsx", "xls"].includes(ext)) {
      const wb = XLSX.read(data, { type: "array" });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      rows = XLSX.utils.sheet_to_json(sheet, { defval: "" });
    } else if (ext === "csv") {
      const text = new TextDecoder().decode(data);
      const [headerLine, ...lines] = text
        .split(/\r?\n/)
        .filter((l) => l.trim());
      const headers = headerLine.split(",").map((h) => h.trim());
      rows = lines.map((line) => {
        const cols = line.split(",");
        const obj = {};
        headers.forEach((h, i) => (obj[h] = cols[i]));
        return obj;
      });
    } else {
      throw new Error("Unsupported file type");
    }
    return rows;
  };

  const handleBulkFile = async ({ file }) => {
    setUploading(true);
    try {
      const rows = await parseFile(file);
      if (!rows.length) throw new Error("No rows parsed");
      setPreviewRows(rows);
      setPreviewModalOpen(true);
      swalInfo(`${rows.length} rows parsed. Preview before confirm.`);
    } catch (e) {
      swalError(e.message || "Failed to parse file");
    } finally {
      setUploading(false);
    }
    return false;
  };

  const confirmBulkUpload = async () => {
    await withLoading(async ({ updateProgress }) => {
      try {
        updateProgress(20, "Uploading holidays…");
        await axiosInstance.post("/local-holidays/bulk-upload", {
          rows: previewRows,
        });
        updateProgress(90, "Finalising…");
        swalSuccess("Bulk upload complete");
        setPreviewModalOpen(false);
        setBulkOpen(false);
        setPreviewRows([]);
        load();
      } catch (e) {
        swalError(e?.response?.data?.message || "Bulk upload failed");
      }
    }, "Uploading holidays…");
  };

  const visible = list.filter((r) =>
    matchesSearch(r, ["name", "location", "notes"], search)
  );

  return (
    <div className="cal-panel">
      <PanelHead
        icon={<FlagOutlined />}
        title="Local Holidays"
        subtitle="Non-working days declared for this office, city or province, on top of the national calendar. These are treated as holidays when a DTR is computed."
        actions={
          <>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              size={isMobile ? "small" : "middle"}
              onClick={() => setOpen(true)}
            >
              Add Local Holiday
            </Button>
            <Button
              icon={<CloudUploadOutlined />}
              size={isMobile ? "small" : "middle"}
              onClick={() => setBulkOpen(true)}
            >
              Bulk Upload
            </Button>
          </>
        }
      />
      <div>
        <PanelToolbar
          search={search}
          onSearch={setSearch}
          placeholder="Search name, location or notes"
          count={visible.length}
          total={list.length}
        />
        <div className="cal-panel__table-wrap">
          <Table
            {...calTableProps}
            dataSource={visible}
            locale={emptyFor(search, "local holidays")}
            scroll={{ x: isMobile ? 560 : undefined }}
            columns={[
              {
                title: "Date",
                dataIndex: "date",
                key: "date",
                width: isMobile ? 170 : 230,
                sorter: (a, b) => dayjs(a.date).valueOf() - dayjs(b.date).valueOf(),
                defaultSortOrder: "descend",
                render: (d, r) => <DateCell date={d} endDate={r.endDate} />,
              },
              {
                title: "Holiday",
                dataIndex: "name",
                key: "name",
                render: (v, r) => <NameCell name={v} meta={r.notes} />,
              },
              ...(!isMobile
                ? [
                    {
                      title: "Location",
                      dataIndex: "location",
                      key: "location",
                      width: 180,
                      render: (v) => v || <Text type="secondary">—</Text>,
                    },
                  ]
                : []),
              {
                title: "Actions",
                key: "action",
                width: 90,
                align: "right",
                fixed: isMobile ? "right" : undefined,
                render: (_, r) => (
                  <RowActions
                    onEdit={() => startEdit(r)}
                    onDelete={() => remove(r)}
                    deleteDisabled={isDemoActive && isDemoUser && !demoNewIds.includes(r.key)}
                    deleteTitle="Delete this local holiday?"
                    deleteNote="Any DTR generated afterwards will treat these dates as ordinary working days."
                  />
                ),
              },
            ]}
          />
        </div>
      </div>

      <Modal
        open={open}
        onCancel={() => setOpen(false)}
        onOk={onSubmit}
        title="Add Local Holiday"
      >
        <Form layout="vertical" form={form}>
          <Form.Item label="Name" name="name" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item
            label="Date Range"
            name="range"
            tooltip="Choose a range for multi-day holidays"
          >
            <RangePicker />
          </Form.Item>
          <Form.Item label="Or Single Date" name="date">
            <DatePicker />
          </Form.Item>
          <Form.Item label="Location" name="location">
            <Input placeholder="e.g., EMBR3, Region, City" />
          </Form.Item>
          <Form.Item label="Notes" name="notes">
            <Input.TextArea rows={3} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={editOpen}
        onCancel={() => {
          setEditOpen(false);
          setEditing(null);
        }}
        onOk={submitEdit}
        title={`Edit Local Holiday`}
      >
        <Form layout="vertical" form={editForm}>
          <Form.Item label="Name" name="name" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item label="Date Range" name="range">
            <RangePicker />
          </Form.Item>
          <Form.Item label="Or Single Date" name="date">
            <DatePicker />
          </Form.Item>
          <Form.Item label="Location" name="location">
            <Input />
          </Form.Item>
          <Form.Item label="Notes" name="notes">
            <Input.TextArea rows={3} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={bulkOpen}
        onCancel={() => setBulkOpen(false)}
        footer={null}
        title="Bulk Upload Local Holidays (CSV/Excel)"
      >
        <p style={{ marginBottom: 8 }}>
          Columns: name | date or startDate/from | endDate/to (optional) |
          location (optional) | notes (optional)
        </p>
        <Upload
          beforeUpload={(file) => handleBulkFile({ file })}
          showUploadList={false}
          disabled={uploading}
          accept=".csv,.xlsx,.xls"
        >
          <Button icon={<UploadOutlined />} loading={uploading}>
            Select CSV / Excel File
          </Button>
        </Upload>
      </Modal>

      <Modal
        width={800}
        open={previewModalOpen}
        onCancel={() => {
          setPreviewModalOpen(false);
        }}
        onOk={confirmBulkUpload}
        title="Preview Local Holidays"
      >
        <Table
          className="compact-table"
          size="small"
          pagination={{
            pageSize: 10,
            showSizeChanger: true,
            pageSizeOptions: [5, 10, 20, 50],
          }}
          dataSource={previewRows.map((r, i) => ({ key: i, ...r }))}
          columns={Object.keys(previewRows[0] || {}).map((k) => ({
            title: k,
            dataIndex: k,
          }))}
        />
      </Modal>
    </div>
  );
};

const { Title, Paragraph, Text } = Typography;

const Suspensions = ({ onCountChange }) => {
  const screens = Grid.useBreakpoint();
  const isMobile = !screens.md;
  const { isDemoActive, isDemoUser } = useDemoMode();
  const { withLoading } = useLoading();
  const DEMO_SESSION_KEY = "__demo_new_suspension__";
  const [demoNewIds, setDemoNewIds] = useState(() => {
    try {
      return secureSessionGet(DEMO_SESSION_KEY) || [];
    } catch {
      return [];
    }
  });
  const markSessionNew = (id) => {
    if (!id) return;
    setDemoNewIds((prev) => {
      const base = Array.isArray(prev) ? prev : [];
      const next = Array.from(new Set([...base, id]));
      try {
        secureSessionStore(DEMO_SESSION_KEY, next);
      } catch {}
      return next;
    });
  };
  const [list, setList] = useState([]);
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [previewRows, setPreviewRows] = useState([]);
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [form] = Form.useForm();
  const [editForm] = Form.useForm();
  useEffect(() => { onCountChange?.(list.length); }, [list, onCountChange]);

  const load = async () => {
    const { data } = await axiosInstance.get("/suspensions");
    setList((data?.data || []).map((d) => ({ key: d._id, ...d })));
  };
  useEffect(() => {
    load();
  }, []);

  const onSubmit = async () => {
    const values = await form.validateFields();
    const payload = {
      title: values.title,
      date: values.range ? values.range[0] : values.date,
      endDate: values.range ? values.range[1] : undefined,
      // "" means the whole day was suspended, which is the default.
      startTime: values.startTime ? dayjs(values.startTime).format("HH:mm") : "",
      scope: values.scope,
      location: values.location,
      referenceType: values.referenceType,
      referenceNo: values.referenceNo,
      notes: values.notes,
    };
    const res = await axiosInstance.post("/suspensions", payload);
    if (isDemoActive && isDemoUser && res?.data?.data?._id) {
      markSessionNew(res.data.data._id);
    }
    swalSuccess("Suspension saved");
    setOpen(false);
    form.resetFields();
    load();
  };

  const remove = async (record) => {
    if (isDemoActive && isDemoUser && !demoNewIds.includes(record.key)) {
      swalWarning(
        "Delete is disabled in demo mode. You can only delete items you added this session."
      );
      return;
    }
    await axiosInstance.delete(`/suspensions/${record.key}`);
    swalSuccess("Deleted");
    load();
  };

  const startEdit = (record) => {
    setEditing(record);
    editForm.setFieldsValue({
      title: record.title,
      date: record.date ? dayjs(record.date) : null,
      range: record.endDate
        ? [dayjs(record.date), dayjs(record.endDate)]
        : undefined,
      startTime: record.startTime ? dayjs(record.startTime, "HH:mm") : null,
      scope: record.scope,
      location: record.location,
      referenceType: record.referenceType,
      referenceNo: record.referenceNo,
      notes: record.notes,
      active: record.active !== false,
    });
    setEditOpen(true);
  };

  const submitEdit = async () => {
    const values = await editForm.validateFields();
    const payload = {
      title: values.title,
      date: values.range ? values.range[0] : values.date,
      endDate: values.range ? values.range[1] : undefined,
      startTime: values.startTime ? dayjs(values.startTime).format("HH:mm") : "",
      scope: values.scope,
      location: values.location,
      referenceType: values.referenceType,
      referenceNo: values.referenceNo,
      notes: values.notes,
      active: values.active,
    };
    await axiosInstance.put(`/suspensions/${editing.key}`, payload);
    swalSuccess("Updated");
    setEditOpen(false);
    setEditing(null);
    load();
  };

  const parseFile = async (file) => {
    const ext = file.name.split(".").pop().toLowerCase();
    const data = await file.arrayBuffer();
    let rows = [];
    if (["xlsx", "xls"].includes(ext)) {
      const wb = XLSX.read(data, { type: "array" });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      rows = XLSX.utils.sheet_to_json(sheet, { defval: "" });
    } else if (ext === "csv") {
      const text = new TextDecoder().decode(data);
      const [headerLine, ...lines] = text
        .split(/\r?\n/)
        .filter((l) => l.trim());
      const headers = headerLine.split(",").map((h) => h.trim());
      rows = lines.map((line) => {
        const cols = line.split(",");
        const obj = {};
        headers.forEach((h, i) => (obj[h] = cols[i]));
        return obj;
      });
    } else {
      throw new Error("Unsupported file type");
    }
    return rows;
  };

  const handleBulkFile = async ({ file }) => {
    setUploading(true);
    try {
      const rows = await parseFile(file);
      if (!rows.length) throw new Error("No rows parsed");
      setPreviewRows(rows);
      setPreviewModalOpen(true);
      swalInfo(`${rows.length} rows parsed. Preview before confirm.`);
    } catch (e) {
      swalError(e.message || "Failed to parse file");
    } finally {
      setUploading(false);
    }
    return false;
  };

  const confirmBulkUpload = async () => {
    await withLoading(async ({ updateProgress }) => {
      try {
        updateProgress(20, "Uploading suspensions…");
        const res = await axiosInstance.post("/suspensions/bulk-upload", {
          rows: previewRows,
        });
        updateProgress(90, "Finalising…");
        const { count = 0, skipped = 0 } = res?.data || {};
        if (skipped > 0) {
          swalWarning(
            `Uploaded ${count} suspension(s). ${skipped} row(s) were skipped due to missing/invalid data.`
          );
        } else {
          swalSuccess(`Bulk upload complete — ${count} suspension(s) added.`);
        }
        setPreviewModalOpen(false);
        setBulkOpen(false);
        setPreviewRows([]);
        load();
      } catch (e) {
        swalError(e?.response?.data?.message || "Bulk upload failed");
      }
    }, "Uploading suspensions…");
  };

  // Column headers accepted by the bulk-upload endpoint, with one sample row so
  // HR sees the exact format (whole-day vs. partial via startTime).
  const downloadSuspensionTemplate = () => {
    const headers = [
      "title",
      "date",
      "endDate",
      "startTime",
      "scope",
      "location",
      "referenceType",
      "referenceNo",
      "notes",
      "active",
    ];
    const sample = [
      {
        title: "Suspension of Work due to Typhoon",
        date: "2026-07-15",
        endDate: "",
        startTime: "12:00 PM",
        scope: "Local",
        location: "EMB Region III",
        referenceType: "Memorandum",
        referenceNo: "MC-2026-001",
        notes: "Half-day suspension",
        active: "true",
      },
      {
        title: "Regional Holiday Suspension",
        date: "2026-08-19",
        endDate: "2026-08-20",
        startTime: "",
        scope: "Regional",
        location: "Region III",
        referenceType: "Proclamation",
        referenceNo: "PROC-1234",
        notes: "Whole-day suspension across two days",
        active: "true",
      },
    ];
    const ws = XLSX.utils.json_to_sheet(sample, { header: headers });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Suspensions");
    XLSX.writeFile(wb, "suspensions-template.xlsx");
  };

  const visible = list.filter((r) =>
    matchesSearch(r, ["title", "location", "notes", "referenceNo", "scope"], search)
  );

  return (
    <div className="cal-panel">
      <PanelHead
        icon={<StopOutlined />}
        title="Suspension Days"
        subtitle="Temporary office closures and work suspensions. A suspension accounts for the day on a DTR; set a start time when work was suspended part-way through rather than for the whole day."
        actions={
          <>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              size={isMobile ? "small" : "middle"}
              onClick={() => setOpen(true)}
            >
              Add Suspension
            </Button>
            <Button
              icon={<CloudUploadOutlined />}
              size={isMobile ? "small" : "middle"}
              onClick={() => setBulkOpen(true)}
            >
              Bulk Upload
            </Button>
          </>
        }
      />
      <div>
        <PanelToolbar
          search={search}
          onSearch={setSearch}
          placeholder="Search title, reference, location"
          count={visible.length}
          total={list.length}
        />
        <div className="cal-panel__table-wrap">
          <Table
            {...calTableProps}
            dataSource={visible}
            locale={emptyFor(search, "suspensions")}
            scroll={{ x: isMobile ? 620 : 900 }}
            columns={[
              {
                title: "Date",
                dataIndex: "date",
                key: "date",
                width: isMobile ? 175 : 235,
                sorter: (a, b) => dayjs(a.date).valueOf() - dayjs(b.date).valueOf(),
                defaultSortOrder: "descend",
                render: (d, r) => (
                  <DateCell
                    date={d}
                    endDate={r.endDate}
                    // A blank start time is a whole-day suspension, so there is
                    // nothing extra to say about it.
                    extra={
                      formatSuspensionTime(r.startTime)
                        ? `from ${formatSuspensionTime(r.startTime)}`
                        : ""
                    }
                  />
                ),
              },
              {
                title: "Suspension",
                dataIndex: "title",
                key: "title",
                render: (v, r) => (
                  <NameCell
                    name={v}
                    meta={[r.location, r.notes].filter(Boolean).join(" · ")}
                  />
                ),
              },
              ...(!isMobile
                ? [
                    {
                      title: "Scope",
                      dataIndex: "scope",
                      key: "scope",
                      width: 110,
                      render: (v) =>
                        v ? (
                          <Tag
                            color={
                              v === "National" ? "red" : v === "Regional" ? "orange" : "blue"
                            }
                          >
                            {v}
                          </Tag>
                        ) : (
                          <Text type="secondary">—</Text>
                        ),
                    },
                    {
                      title: "Reference",
                      key: "ref",
                      width: 190,
                      render: (_, r) => {
                        const label = [r.referenceType, r.referenceNo]
                          .filter(Boolean)
                          .join(" ");
                        return label ? (
                          <span style={{ fontSize: 12 }}>{label}</span>
                        ) : (
                          <Text type="secondary">—</Text>
                        );
                      },
                    },
                  ]
                : []),
              {
                title: "Status",
                dataIndex: "active",
                key: "active",
                width: 100,
                render: (v) => <StatusTag active={v} />,
              },
              {
                title: "Actions",
                key: "action",
                width: 90,
                align: "right",
                fixed: isMobile ? "right" : undefined,
                render: (_, r) => (
                  <RowActions
                    onEdit={() => startEdit(r)}
                    onDelete={() => remove(r)}
                    deleteDisabled={isDemoActive && isDemoUser && !demoNewIds.includes(r.key)}
                    deleteTitle="Delete this suspension?"
                    deleteNote="Any DTR generated afterwards will treat these dates as ordinary working days. To keep the record but stop it affecting DTRs, edit it and set it Inactive instead."
                  />
                ),
              },
            ]}
          />
        </div>
      </div>

      <Modal
        open={open}
        onCancel={() => setOpen(false)}
        onOk={onSubmit}
        title="Add Suspension Day"
      >
        <Form layout="vertical" form={form}>
          <Form.Item label="Title" name="title" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item label="Date Range" name="range">
            <RangePicker />
          </Form.Item>
          <Form.Item label="Or Single Date" name="date">
            <DatePicker />
          </Form.Item>
          <Form.Item
            label="Suspension started at"
            name="startTime"
            tooltip="Leave blank when the office was closed for the whole day. Set it when work was suspended part-way through — e.g. 12:00 PM or 3:00 PM. On a date range this applies to the FIRST day; the days after it are suspended in full."
            extra="Optional. Blank = whole day suspended."
          >
            <TimePicker
              use12Hours
              format="h:mm A"
              minuteStep={5}
              style={{ width: "100%" }}
              placeholder="Whole day"
            />
          </Form.Item>
          <Form.Item label="Scope" name="scope" initialValue="Local">
            <Select
              options={[
                { value: "National" },
                { value: "Regional" },
                { value: "Local" },
              ]}
            />
          </Form.Item>
          <Form.Item label="Location" name="location">
            <Input placeholder="e.g., EMBR3, Region, City" />
          </Form.Item>
          <Form.Item
            label="Reference Type"
            name="referenceType"
            initialValue="Memorandum"
          >
            <Select
              options={[
                { value: "Memorandum" },
                { value: "Proclamation" },
                { value: "Order" },
                { value: "Other" },
              ]}
            />
          </Form.Item>
          <Form.Item label="Reference No." name="referenceNo">
            <Input />
          </Form.Item>
          <Form.Item label="Notes" name="notes">
            <Input.TextArea rows={3} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={editOpen}
        width={780}
        onCancel={() => {
          setEditOpen(false);
          setEditing(null);
        }}
        onOk={submitEdit}
        title="Edit Suspension"
        okText="Save Changes"
      >
        <Form layout="vertical" form={editForm}>
          <Row gutter={16}>
            <Col xs={24} md={16}>
              <Form.Item
                label="Title"
                name="title"
                rules={[{ required: true, message: "Title is required" }]}
              >
                <Input placeholder="e.g., Suspension of Work due to Typhoon" />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item label="Status" name="active" valuePropName="checked">
                <Switch checkedChildren="Active" unCheckedChildren="Inactive" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={16}>
            <Col xs={24} md={12}>
              <Form.Item label="Date Range" name="range">
                <RangePicker style={{ width: "100%" }} />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item label="Or Single Date" name="date">
                <DatePicker style={{ width: "100%" }} />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={16}>
            <Col xs={24} md={12}>
              <Form.Item
                label="Suspension started at"
                name="startTime"
                tooltip="Leave blank when the office was closed for the whole day. Set it when work was suspended part-way through — e.g. 12:00 PM or 3:00 PM. On a date range this applies to the FIRST day; the days after it are suspended in full."
                extra="Optional. Blank = whole day suspended."
              >
                <TimePicker
                  use12Hours
                  format="h:mm A"
                  minuteStep={5}
                  style={{ width: "100%" }}
                  placeholder="Whole day"
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item label="Scope" name="scope">
                <Select
                  options={[
                    { value: "National" },
                    { value: "Regional" },
                    { value: "Local" },
                  ]}
                />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={16}>
            <Col xs={24} md={12}>
              <Form.Item label="Location" name="location">
                <Input placeholder="e.g., EMBR3, Region, City" />
              </Form.Item>
            </Col>
            <Col xs={24} md={6}>
              <Form.Item label="Reference Type" name="referenceType">
                <Select
                  options={[
                    { value: "Memorandum" },
                    { value: "Proclamation" },
                    { value: "Order" },
                    { value: "Other" },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={6}>
              <Form.Item label="Reference No." name="referenceNo">
                <Input />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item label="Notes" name="notes">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={bulkOpen}
        width={620}
        onCancel={() => setBulkOpen(false)}
        footer={null}
        title={
          <Space>
            <CloudUploadOutlined />
            Bulk Upload Suspensions (CSV / Excel)
          </Space>
        }
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="How it works"
          description="Download the template, fill in your suspension rows, then upload the file. You'll get a preview to review before anything is saved."
        />

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            marginBottom: 16,
            flexWrap: "wrap",
          }}
        >
          <Text type="secondary" style={{ fontSize: 13 }}>
            Required columns: <Text strong>title</Text>, <Text strong>date</Text>.
            Optional: endDate, startTime, scope, location, referenceType,
            referenceNo, notes, active.
          </Text>
          <Button icon={<DownloadOutlined />} onClick={downloadSuspensionTemplate}>
            Download Template
          </Button>
        </div>

        <Upload.Dragger
          beforeUpload={(file) => handleBulkFile({ file })}
          showUploadList={false}
          disabled={uploading}
          accept=".csv,.xlsx,.xls"
          multiple={false}
        >
          <p className="ant-upload-drag-icon">
            <InboxOutlined />
          </p>
          <p className="ant-upload-text">
            Click or drag a CSV / Excel file to this area
          </p>
          <p className="ant-upload-hint">
            Supports .csv, .xlsx and .xls. The file is parsed in your browser and
            shown for review before saving.
          </p>
        </Upload.Dragger>
      </Modal>

      <Modal
        width={860}
        open={previewModalOpen}
        onCancel={() => {
          setPreviewModalOpen(false);
        }}
        onOk={confirmBulkUpload}
        okText={`Confirm & Save ${previewRows.length} Row${
          previewRows.length === 1 ? "" : "s"
        }`}
        title={
          <Space>
            <FileExcelOutlined style={{ color: "#217346" }} />
            Preview Suspensions
          </Space>
        }
      >
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message={`${previewRows.length} row(s) ready to import.`}
          description="Review the parsed data below. Rows missing a title or a valid date will be skipped by the server."
        />
        <Table
          className="compact-table"
          size="small"
          scroll={{ x: "max-content", y: 340 }}
          pagination={{
            pageSize: 10,
            showSizeChanger: true,
            pageSizeOptions: [5, 10, 20, 50],
          }}
          dataSource={previewRows.map((r, i) => ({ key: i, ...r }))}
          columns={Object.keys(previewRows[0] || {}).map((k) => ({
            title: k,
            dataIndex: k,
            ellipsis: true,
            render: (v) =>
              v === "" || v === undefined || v === null ? (
                <Text type="secondary">—</Text>
              ) : (
                String(v)
              ),
          }))}
        />
      </Modal>
    </div>
  );
};

/* ═══════════════════════════════════════════════════════════════════
   WORK FROM HOME TAB
   ═══════════════════════════════════════════════════════════════════ */
const WorkFromHome = ({ onCountChange }) => {
  const screens = Grid.useBreakpoint();
  const isMobile = !screens.md;
  const { isDemoActive, isDemoUser } = useDemoMode();
  const DEMO_SESSION_KEY = "__demo_new_wfh__";
  const [demoNewIds, setDemoNewIds] = useState(() => {
    try {
      return secureSessionGet(DEMO_SESSION_KEY) || [];
    } catch {
      return [];
    }
  });
  const markSessionNew = (id) => {
    if (!id) return;
    setDemoNewIds((prev) => {
      const base = Array.isArray(prev) ? prev : [];
      const next = Array.from(new Set([...base, id]));
      try {
        secureSessionStore(DEMO_SESSION_KEY, next);
      } catch {}
      return next;
    });
  };

  const [list, setList] = useState([]);
  const [search, setSearch] = useState("");
  useEffect(() => { onCountChange?.(list.length); }, [list, onCountChange]);
  const [open, setOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [attachmentData, setAttachmentData] = useState(null);
  const [form] = Form.useForm();
  const [editForm] = Form.useForm();
  const [editAttachmentData, setEditAttachmentData] = useState(null);

  /* ── Employee autocomplete ── */
  const [empOptions, setEmpOptions] = useState([]);
  const [empSearching, setEmpSearching] = useState(false);
  const empSearchRef = useRef();

  const handleEmpSearch = (value) => {
    if (empSearchRef.current) clearTimeout(empSearchRef.current);
    if (!value || value.length < 2) {
      setEmpOptions([]);
      return;
    }
    empSearchRef.current = setTimeout(async () => {
      try {
        setEmpSearching(true);
        const { data } = await axiosInstance.get("/employees/public/search", {
          params: { q: value },
        });
        const rows = data?.data || [];
        setEmpOptions(
          rows.map((r) => ({
            value: r.empId,
            empName: r.name,
            label: `${r.empId} — ${r.name}`,
          }))
        );
      } catch (_) {
        setEmpOptions([]);
      } finally {
        setEmpSearching(false);
      }
    }, 300);
  };

  const handleEmpSelect = (val, option, targetForm) => {
    targetForm.setFieldsValue({
      empId: option.value,
      employeeName: option.empName || "",
    });
  };

  const load = async () => {
    try {
      const { data } = await axiosInstance.get("/work-from-home");
      setList((data?.data || []).map((d) => ({ key: d._id, ...d })));
    } catch (e) {
      swalError(e?.response?.data?.message || "Failed to load WFH records");
    }
  };

  useEffect(() => {
    load();
  }, []);

  /* ── Upload file to Google Drive ── */
  const handleUploadFile = async (file, isEdit = false) => {
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await axiosInstance.post("/work-from-home/upload", formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      if (res.data?.success) {
        const info = res.data.data;
        if (isEdit) {
          setEditAttachmentData(info);
        } else {
          setAttachmentData(info);
        }
        swalSuccess("File uploaded to Google Drive");
      }
    } catch (e) {
      const msg = e?.response?.data?.message || "File upload failed";
      swalWarning(
        `${msg}. You can still save the WFH record without an attachment.`
      );
    } finally {
      setUploading(false);
    }
    return false; // prevent default antd upload
  };

  /* ── Create ── */
  const onSubmit = async () => {
    try {
      const values = await form.validateFields();
      const payload = {
        empId: values.empId || "",
        employeeName: values.employeeName || "",
        date: values.range ? values.range[0] : values.date,
        endDate: values.range ? values.range[1] : undefined,
        timeIn: values.timeIn ? values.timeIn.format("h:mm A") : "",
        breakOut: values.breakOut ? values.breakOut.format("h:mm A") : "",
        breakIn: values.breakIn ? values.breakIn.format("h:mm A") : "",
        timeOut: values.timeOut ? values.timeOut.format("h:mm A") : "",
        notes: values.notes || "",
      };
      if (attachmentData) {
        payload.attachmentUrl = attachmentData.attachmentUrl;
        payload.attachmentName = attachmentData.attachmentName;
        payload.attachmentDriveId = attachmentData.attachmentDriveId;
      }
      const res = await axiosInstance.post("/work-from-home", payload);
      if (isDemoActive && isDemoUser && res?.data?.data?._id) {
        markSessionNew(res.data.data._id);
      }
      swalSuccess("Work From Home record saved");
      setOpen(false);
      form.resetFields();
      setAttachmentData(null);
      load();
    } catch (e) {
      swalError(e?.response?.data?.message || "Failed to save WFH record");
    }
  };

  /* ── Delete ── */
  const removeRecord = async (record) => {
    if (isDemoActive && isDemoUser && !demoNewIds.includes(record.key)) {
      swalWarning(
        "Delete is disabled in demo mode. You can only delete items you added this session."
      );
      return;
    }
    try {
      await axiosInstance.delete(`/work-from-home/${record.key}`);
      swalSuccess("Deleted");
      load();
    } catch (e) {
      swalError(e?.response?.data?.message || "Delete failed");
    }
  };

  /* ── Edit ── */
  const startEdit = (record) => {
    setEditing(record);
    setEditAttachmentData(
      record.attachmentUrl
        ? {
            attachmentUrl: record.attachmentUrl,
            attachmentName: record.attachmentName,
            attachmentDriveId: record.attachmentDriveId,
          }
        : null
    );
    editForm.setFieldsValue({
      empId: record.empId,
      employeeName: record.employeeName,
      date: record.date ? dayjs(record.date) : null,
      range: record.endDate
        ? [dayjs(record.date), dayjs(record.endDate)]
        : undefined,
      timeIn: record.timeIn ? dayjs(record.timeIn, "h:mm A") : null,
      breakOut: record.breakOut ? dayjs(record.breakOut, "h:mm A") : null,
      breakIn: record.breakIn ? dayjs(record.breakIn, "h:mm A") : null,
      timeOut: record.timeOut ? dayjs(record.timeOut, "h:mm A") : null,
      notes: record.notes,
      active: record.active !== false,
    });
    setEditOpen(true);
  };

  const submitEdit = async () => {
    try {
      const values = await editForm.validateFields();
      const payload = {
        empId: values.empId,
        employeeName: values.employeeName,
        date: values.range ? values.range[0] : values.date,
        endDate: values.range ? values.range[1] : undefined,
        timeIn: values.timeIn ? values.timeIn.format("h:mm A") : "",
        breakOut: values.breakOut ? values.breakOut.format("h:mm A") : "",
        breakIn: values.breakIn ? values.breakIn.format("h:mm A") : "",
        timeOut: values.timeOut ? values.timeOut.format("h:mm A") : "",
        notes: values.notes || "",
        active: values.active,
      };
      if (editAttachmentData) {
        payload.attachmentUrl = editAttachmentData.attachmentUrl;
        payload.attachmentName = editAttachmentData.attachmentName;
        payload.attachmentDriveId = editAttachmentData.attachmentDriveId;
      }
      await axiosInstance.put(`/work-from-home/${editing.key}`, payload);
      swalSuccess("Updated");
      setEditOpen(false);
      setEditing(null);
      setEditAttachmentData(null);
      load();
    } catch (e) {
      swalError(e?.response?.data?.message || "Update failed");
    }
  };

  /* ── Time picker helper ── */
  const timeFormat = "h:mm A";

  /* ═══════════════════════════════════════════════════════════════════
     WFH GROUP STATE + HANDLERS
     ═══════════════════════════════════════════════════════════════════ */
  const [wfhGroups, setWfhGroups] = useState([]);
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [groupAddOpen, setGroupAddOpen] = useState(false);
  const [groupEditOpen, setGroupEditOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState(null);
  const [groupForm] = Form.useForm();
  const [groupEditForm] = Form.useForm();

  /* ── Employee multi-search for groups ── */
  const [groupEmpOptions, setGroupEmpOptions] = useState([]);
  const [groupEmpSearching, setGroupEmpSearching] = useState(false);
  const groupEmpSearchRef = useRef();

  /**
   * Every employee this dialog has ever seen, by empId.
   *
   * `groupEmpOptions` holds only the CURRENT search results — each search
   * replaces it. Members were resolved to names out of that list on save, so
   * searching for a second person discarded the first one's name and the group
   * was stored with `employeeName` set to the raw empId. Editing an existing
   * group was worse: one search wiped the names of every member already on it.
   *
   * This map only ever grows, so a name stays resolvable no matter how many
   * searches happen between picking someone and saving.
   */
  const groupEmpNamesRef = useRef(new Map());

  const rememberGroupEmployees = (rows) => {
    rows.forEach(({ value, empName }) => {
      if (value) groupEmpNamesRef.current.set(String(value), empName || "");
    });
  };

  /** The stored member rows for a list of selected empIds. */
  const buildGroupMembers = (ids) =>
    (ids || []).map((empId) => ({
      empId,
      employeeName: groupEmpNamesRef.current.get(String(empId)) || "",
    }));

  const handleGroupEmpSearch = (value) => {
    if (groupEmpSearchRef.current) clearTimeout(groupEmpSearchRef.current);
    if (!value || value.length < 2) {
      setGroupEmpOptions([]);
      return;
    }
    groupEmpSearchRef.current = setTimeout(async () => {
      try {
        setGroupEmpSearching(true);
        const { data } = await axiosInstance.get("/employees/public/search", {
          params: { q: value },
        });
        const rows = data?.data || [];
        const mapped = rows.map((r) => ({
          value: r.empId,
          label: `${r.empId} — ${r.name}`,
          empName: r.name,
        }));
        rememberGroupEmployees(mapped);
        setGroupEmpOptions(mapped);
      } catch (_) {
        setGroupEmpOptions([]);
      } finally {
        setGroupEmpSearching(false);
      }
    }, 300);
  };

  const loadGroups = async () => {
    try {
      const { data } = await axiosInstance.get("/wfh-groups");
      setWfhGroups((data?.data || []).map((d) => ({ key: d._id, ...d })));
    } catch (e) {
      swalError(e?.response?.data?.message || "Failed to load WFH groups");
    }
  };

  useEffect(() => {
    if (groupModalOpen) loadGroups();
  }, [groupModalOpen]);

  const submitGroup = async () => {
    try {
      const values = await groupForm.validateFields();
      if (!values.range && !values.singleDate) {
        swalWarning("Please select a date range or a single date.");
        return;
      }
      const members = buildGroupMembers(values.members);
      const payload = {
        name: values.name || "",
        startDate: values.range ? values.range[0] : values.singleDate,
        endDate: values.range ? values.range[1] : values.singleDate,
        members,
        notes: values.notes || "",
      };
      await axiosInstance.post("/wfh-groups", payload);
      swalSuccess("WFH Group created");
      setGroupAddOpen(false);
      groupForm.resetFields();
      setGroupEmpOptions([]);
      loadGroups();
    } catch (e) {
      swalError(e?.response?.data?.message || "Failed to create WFH group");
    }
  };

  const startGroupEdit = (record) => {
    setEditingGroup(record);
    const isSingleDay =
      record.startDate &&
      record.endDate &&
      dayjs(record.startDate).isSame(dayjs(record.endDate), "day");
    groupEditForm.setFieldsValue({
      name: record.name,
      range: isSingleDay ? undefined : [dayjs(record.startDate), dayjs(record.endDate)],
      singleDate: isSingleDay ? dayjs(record.startDate) : undefined,
      members: (record.members || []).map((m) => m.empId),
      notes: record.notes || "",
      active: record.active !== false,
    });
    // Seed both the visible options and the durable name map, so the members
    // already on the group keep their names through any number of searches.
    const seeded = (record.members || []).map((m) => ({
      value: m.empId,
      label: m.employeeName ? `${m.empId} — ${m.employeeName}` : m.empId,
      empName: m.employeeName,
    }));
    rememberGroupEmployees(seeded);
    setGroupEmpOptions(seeded);
    setGroupEditOpen(true);
  };

  const submitGroupEdit = async () => {
    try {
      const values = await groupEditForm.validateFields();
      if (!values.range && !values.singleDate) {
        swalWarning("Please select a date range or a single date.");
        return;
      }
      const members = buildGroupMembers(values.members);
      const payload = {
        name: values.name || "",
        startDate: values.range ? values.range[0] : values.singleDate,
        endDate: values.range ? values.range[1] : values.singleDate,
        members,
        notes: values.notes || "",
        active: values.active,
      };
      await axiosInstance.put(`/wfh-groups/${editingGroup.key}`, payload);
      swalSuccess("WFH Group updated");
      setGroupEditOpen(false);
      setEditingGroup(null);
      setGroupEmpOptions([]);
      loadGroups();
    } catch (e) {
      swalError(e?.response?.data?.message || "Update failed");
    }
  };

  const removeGroup = async (record) => {
    try {
      await axiosInstance.delete(`/wfh-groups/${record.key}`);
      swalSuccess("WFH Group deleted");
      loadGroups();
    } catch (e) {
      swalError(e?.response?.data?.message || "Delete failed");
    }
  };

  /* ── Group form fields (shared between add / edit) ── */
  const renderGroupFormFields = (formInstance, isEdit = false) => (
    <>
      <Form.Item label="Group Name" name="name">
        <Input placeholder='e.g. "Field Staff – Week 1"' />
      </Form.Item>
      <Form.Item
        label="Date Range"
        name="range"
        tooltip="Select range for multi-day WFH"
      >
        <RangePicker style={{ width: "100%" }} />
      </Form.Item>
      <Form.Item label="Or Single Date" name="singleDate">
        <DatePicker style={{ width: "100%" }} />
      </Form.Item>
      <Form.Item
        label="Members"
        name="members"
        rules={[{ required: true, message: "Add at least 1 member" }]}
      >
        <Select
          mode="multiple"
          placeholder="Search employees…"
          filterOption={false}
          onSearch={handleGroupEmpSearch}
          notFoundContent={groupEmpSearching ? "Searching…" : "Type to search"}
          options={groupEmpOptions}
          optionFilterProp="label"
          // A tag whose option has scrolled out of the current search results
          // would otherwise render as a bare employee ID. The name map keeps
          // every employee this dialog has seen, so already-picked members stay
          // readable while the user searches for the next one.
          tagRender={({ value, closable, onClose }) => {
            const name = groupEmpNamesRef.current.get(String(value));
            return (
              <Tag
                closable={closable}
                onClose={onClose}
                style={{ marginInlineEnd: 4 }}
              >
                {name ? `${value} — ${name}` : value}
              </Tag>
            );
          }}
        />
      </Form.Item>
      <Form.Item label="Notes" name="notes">
        <Input.TextArea rows={2} placeholder="Remarks (optional)" />
      </Form.Item>
      {isEdit && (
        <Form.Item label="Active" name="active" valuePropName="checked">
          <Switch checkedChildren="Active" unCheckedChildren="Inactive" />
        </Form.Item>
      )}
    </>
  );

  const groupColumns = [
    {
      title: "Dates",
      key: "dates",
      width: isMobile ? 165 : 215,
      sorter: (a, b) => dayjs(a.startDate).valueOf() - dayjs(b.startDate).valueOf(),
      defaultSortOrder: "descend",
      render: (_, r) => <DateCell date={r.startDate} endDate={r.endDate} />,
    },
    {
      title: "Group",
      dataIndex: "name",
      render: (v, r) => (
        <NameCell name={v || "(unnamed group)"} meta={r.notes} />
      ),
    },
    {
      title: "Members",
      key: "members",
      width: isMobile ? 90 : 260,
      render: (_, r) => {
        const m = r.members || [];
        if (!m.length) return <Text type="secondary">None</Text>;
        if (isMobile) return <Tag>{m.length}</Tag>;
        // The names, then the overflow count — reading three names tells you
        // which group this is far faster than a bare number does.
        return (
          <Tooltip
            // One member per line. A newline inside a plain string would not
            // break in a tooltip, so the list is rendered as elements.
            title={
              <div>
                {m.map((x) => (
                  <div key={x.empId}>
                    {x.empId} — {x.employeeName || "?"}
                  </div>
                ))}
              </div>
            }
          >
            <div className="cal-name">
              <span className="cal-name__main" style={{ fontWeight: 500 }}>
                {m.slice(0, 2).map((x) => x.employeeName || x.empId).join(", ")}
              </span>
              {m.length > 2 && (
                <span className="cal-name__meta">+{m.length - 2} more</span>
              )}
            </div>
          </Tooltip>
        );
      },
    },
    ...(!isMobile
      ? [
          {
            title: "Status",
            dataIndex: "active",
            width: 100,
            render: (v) => <StatusTag active={v} />,
          },
        ]
      : []),
    {
      title: "Actions",
      key: "action",
      width: 90,
      align: "right",
      render: (_, r) => (
        // Deleting a group removes WFH credit for everyone on it, so the
        // confirmation names how many people that is.
        <RowActions
          onEdit={() => startGroupEdit(r)}
          onDelete={() => removeGroup(r)}
          deleteTitle="Delete this WFH group?"
          deleteNote={`${(r.members || []).length} member(s) will lose their WFH credit for these dates.`}
        />
      ),
    },
  ];

  /* ── Shared form fields ── */
  const renderFormFields = (formInstance, attachment, isEdit = false) => (
    <>
      <Form.Item label="Employee ID" name="empId">
        <AutoComplete
          options={empOptions}
          onSearch={handleEmpSearch}
          onSelect={(val, option) => handleEmpSelect(val, option, formInstance)}
          placeholder="Search by ID or name (e.g. 03-0946 or Juan)"
          allowClear
          notFoundContent={empSearching ? "Searching…" : undefined}
          filterOption={false}
        />
      </Form.Item>
      <Form.Item label="Employee Name" name="employeeName">
        <AutoComplete
          options={empOptions}
          onSearch={handleEmpSearch}
          onSelect={(val, option) => handleEmpSelect(val, option, formInstance)}
          placeholder="Search by name or ID"
          allowClear
          notFoundContent={empSearching ? "Searching…" : undefined}
          filterOption={false}
        />
      </Form.Item>
      <Form.Item label="Date Range" name="range" tooltip="Select range for multi-day WFH">
        <RangePicker style={{ width: "100%" }} />
      </Form.Item>
      <Form.Item label="Or Single Date" name="date">
        <DatePicker style={{ width: "100%" }} />
      </Form.Item>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Form.Item label="Time In" name="timeIn" style={{ flex: 1, minWidth: 120 }}>
          <TimePicker format={timeFormat} use12Hours style={{ width: "100%" }} />
        </Form.Item>
        <Form.Item label="Break Out" name="breakOut" style={{ flex: 1, minWidth: 120 }}>
          <TimePicker format={timeFormat} use12Hours style={{ width: "100%" }} />
        </Form.Item>
        <Form.Item label="Break In" name="breakIn" style={{ flex: 1, minWidth: 120 }}>
          <TimePicker format={timeFormat} use12Hours style={{ width: "100%" }} />
        </Form.Item>
        <Form.Item label="Time Out" name="timeOut" style={{ flex: 1, minWidth: 120 }}>
          <TimePicker format={timeFormat} use12Hours style={{ width: "100%" }} />
        </Form.Item>
      </div>

      <Form.Item label="Notes" name="notes">
        <Input.TextArea rows={2} placeholder="Reason / remarks" />
      </Form.Item>

      {/* Attachment */}
      <Form.Item label="Attachment (Upload to Google Drive)">
        <Upload
          beforeUpload={(file) => handleUploadFile(file, isEdit)}
          showUploadList={false}
          accept=".pdf,.png,.jpg,.jpeg,.doc,.docx"
        >
          <Button icon={<UploadOutlined />} loading={uploading} size="small">
            {attachment ? "Replace File" : "Upload File"}
          </Button>
        </Upload>
        {attachment && (
          <div style={{ marginTop: 4 }}>
            <Tag color="blue" icon={<LinkOutlined />}>
              <a href={attachment.attachmentUrl} target="_blank" rel="noopener noreferrer">
                {attachment.attachmentName}
              </a>
            </Tag>
          </div>
        )}
      </Form.Item>

      {isEdit && (
        <Form.Item label="Active" name="active" valuePropName="checked">
          <Switch checkedChildren="Active" unCheckedChildren="Inactive" />
        </Form.Item>
      )}
    </>
  );

  const visible = list.filter((r) =>
    matchesSearch(r, ["employeeName", "empId", "notes"], search)
  );

  return (
    <div className="cal-panel">
      <PanelHead
        icon={<LaptopOutlined />}
        title="Work From Home"
        subtitle="Days an employee works off-site. Each record prescribes the office-hour times for those days and may carry a supporting attachment; the DTR Work Calendar reflects them. Use a WFH Group to file the same dates for several people at once."
        actions={
          <>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              size={isMobile ? "small" : "middle"}
              onClick={() => setOpen(true)}
            >
              Add WFH Record
            </Button>
            <Button
              icon={<TeamOutlined />}
              size={isMobile ? "small" : "middle"}
              onClick={() => setGroupModalOpen(true)}
            >
              WFH Groups
            </Button>
          </>
        }
      />

      <div>
        <PanelToolbar
          search={search}
          onSearch={setSearch}
          placeholder="Search employee, ID or notes"
          count={visible.length}
          total={list.length}
        />
        <div className="cal-panel__table-wrap">
          <Table
            {...calTableProps}
            dataSource={visible}
            locale={emptyFor(search, "WFH records")}
            scroll={{ x: isMobile ? 620 : 980 }}
            columns={[
              {
                title: "Date",
                dataIndex: "date",
                key: "date",
                width: isMobile ? 170 : 220,
                sorter: (a, b) => dayjs(a.date).valueOf() - dayjs(b.date).valueOf(),
                defaultSortOrder: "descend",
                render: (d, r) => <DateCell date={d} endDate={r.endDate} />,
              },
              {
                title: "Employee",
                key: "emp",
                render: (_, r) => (
                  <NameCell
                    name={r.employeeName || r.empId || "All employees"}
                    meta={[r.employeeName ? r.empId : "", r.notes].filter(Boolean).join(" · ")}
                  />
                ),
              },
              ...(!isMobile
                ? [
                    {
                      // The four punches read as one schedule, not four
                      // unrelated columns — which is how they were printed
                      // before, each with its own header and its own width.
                      title: "Prescribed hours",
                      key: "hours",
                      width: 210,
                      render: (_, r) => {
                        const am = [r.timeIn, r.breakOut].filter(Boolean).join(" – ");
                        const pm = [r.breakIn, r.timeOut].filter(Boolean).join(" – ");
                        if (!am && !pm) return <Text type="secondary">Not set</Text>;
                        return (
                          <div className="cal-date">
                            <span className="cal-date__main">{am || "—"}</span>
                            <span className="cal-date__meta">{pm || "—"}</span>
                          </div>
                        );
                      },
                    },
                    {
                      title: "Attachment",
                      key: "attachment",
                      width: 120,
                      render: (_, r) =>
                        r.attachmentUrl ? (
                          <Tooltip title={r.attachmentName}>
                            <a href={r.attachmentUrl} target="_blank" rel="noopener noreferrer">
                              <LinkOutlined /> View
                            </a>
                          </Tooltip>
                        ) : (
                          <Text type="secondary">—</Text>
                        ),
                    },
                  ]
                : []),
              {
                title: "Status",
                dataIndex: "active",
                key: "active",
                width: 100,
                render: (v) => <StatusTag active={v} />,
              },
              {
                title: "Actions",
                key: "action",
                width: 90,
                align: "right",
                fixed: isMobile ? "right" : undefined,
                render: (_, r) => (
                  <RowActions
                    onEdit={() => startEdit(r)}
                    onDelete={() => removeRecord(r)}
                    deleteDisabled={isDemoActive && isDemoUser && !demoNewIds.includes(r.key)}
                    deleteTitle="Delete this WFH record?"
                    deleteNote="These days will stop counting as work-from-home on the employee's DTR."
                  />
                ),
              },
            ]}
          />
        </div>
      </div>

      {/* Add Modal */}
      <Modal
        open={open}
        onCancel={() => {
          setOpen(false);
          setAttachmentData(null);
          form.resetFields();
        }}
        onOk={onSubmit}
        title="Add Work From Home Record"
        width={600}
      >
        <Form layout="vertical" form={form}>
          {renderFormFields(form, attachmentData, false)}
        </Form>
      </Modal>

      {/* Edit Modal */}
      <Modal
        open={editOpen}
        onCancel={() => {
          setEditOpen(false);
          setEditing(null);
          setEditAttachmentData(null);
        }}
        onOk={submitEdit}
        title="Edit Work From Home Record"
        width={600}
      >
        <Form layout="vertical" form={editForm}>
          {renderFormFields(editForm, editAttachmentData, true)}
        </Form>
      </Modal>

      {/* ── WFH Group Modal (list) ── */}
      <Modal
        open={groupModalOpen}
        onCancel={() => setGroupModalOpen(false)}
        title="Work From Home Groups"
        width={isMobile ? "95vw" : 800}
        footer={[
          <Button key="close" onClick={() => setGroupModalOpen(false)}>
            Close
          </Button>,
        ]}
      >
        <Paragraph type="secondary" style={{ marginBottom: 12 }}>
          Assign employees to WFH groups by date range or single date. Members in an active group
          will show <strong>"WFH (see attch.)"</strong> on their DTR for the
          covered date(s) — time records are filled in by the employees themselves.
        </Paragraph>
        <Button
          type="primary"
          icon={<TeamOutlined />}
          size="small"
          style={{ marginBottom: 12 }}
          onClick={() => {
            setGroupAddOpen(true);
            groupForm.resetFields();
            setGroupEmpOptions([]);
          }}
        >
          Add Group
        </Button>
        <Table
          className="cal-table"
          size="small"
          dataSource={wfhGroups}
          rowKey="key"
          rowClassName={(r) => (r.active === false ? "cal-row--inactive" : "")}
          scroll={{ x: isMobile ? 460 : 780 }}
          columns={groupColumns}
          expandable={{
            expandedRowRender: (record) => (
              <div style={{ paddingLeft: 12 }}>
                <strong>Members:</strong>
                <ul style={{ margin: "4px 0 0 16px", padding: 0 }}>
                  {(record.members || []).map((m, i) => (
                    <li key={i}>
                      {m.empId} — {m.employeeName}
                    </li>
                  ))}
                </ul>
                {record.notes && (
                  <div style={{ marginTop: 4 }}>
                    <strong>Notes:</strong> {record.notes}
                  </div>
                )}
              </div>
            ),
          }}
          pagination={{ pageSize: 10 }}
        />
      </Modal>

      {/* ── Add WFH Group Modal ── */}
      <Modal
        open={groupAddOpen}
        onCancel={() => {
          setGroupAddOpen(false);
          groupForm.resetFields();
          setGroupEmpOptions([]);
        }}
        onOk={submitGroup}
        title="Add WFH Group"
        width={550}
      >
        <Form layout="vertical" form={groupForm}>
          {renderGroupFormFields(groupForm, false)}
        </Form>
      </Modal>

      {/* ── Edit WFH Group Modal ── */}
      <Modal
        open={groupEditOpen}
        onCancel={() => {
          setGroupEditOpen(false);
          setEditingGroup(null);
          setGroupEmpOptions([]);
        }}
        onOk={submitGroupEdit}
        title="Edit WFH Group"
        width={550}
      >
        <Form layout="vertical" form={groupEditForm}>
          {renderGroupFormFields(groupEditForm, true)}
        </Form>
      </Modal>
    </div>
  );
};

/**
 * A tab label with its record count.
 *
 * Two things make the badge trustworthy:
 *   • `showZero` — an empty tab shows "0" rather than nothing. Previously the
 *     badge was rendered only when `count > 0`, so "empty" and "not counted"
 *     looked identical.
 *   • `forceRender` on every tab item (below) — antd mounts only the ACTIVE
 *     panel's children, so an unopened tab never reported and its badge sat at
 *     0 however many records it held.
 * The dash is the first-paint placeholder, before any panel has reported.
 */
const tabLabelWithCount = (label, count, icon) => (
  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
    {icon}
    {label}
    {count === null || count === undefined ? (
      <Badge
        count="–"
        style={{ background: "transparent", color: "#bfbfbf", boxShadow: "none", fontSize: 11 }}
      />
    ) : (
      <Badge
        count={count}
        showZero
        color={count > 0 ? "var(--ant-color-primary, #1677ff)" : "#d9d9d9"}
        overflowCount={999}
      />
    )}
  </span>
);

const Holidays = () => {
  // `null` = the panel has not reported yet. Every panel is force-rendered
  // below, so all five report on the first load rather than only when their tab
  // is opened — previously an unopened tab's badge stayed at 0 no matter how
  // many records it held, because antd only mounts the ACTIVE panel's children.
  const [counts, setCounts] = useState({
    national: null,
    local: null,
    suspensions: null,
    wfh: null,
    leaves: null,
  });

  // A stable callback per key: an inline arrow would be a new function on every
  // render, and each panel reports its count from an effect that depends on it —
  // which would re-fire the effect on every parent render.
  const countSetters = useRef({});
  const setCount = useCallback((key) => {
    if (!countSetters.current[key]) {
      countSetters.current[key] = (n) =>
        setCounts((prev) => (prev[key] === n ? prev : { ...prev, [key]: n }));
    }
    return countSetters.current[key];
  }, []);

  return (
    <div>
      <Title level={3}>Holidays, Suspensions, Leaves & WFH</Title>
      <Paragraph type="secondary">
        Configure national and local holidays, suspension days, filed leaves and
        offsets, and work-from-home entries. All of these affect timekeeping and
        payroll computation.
      </Paragraph>
      <Tabs
        type="card"
        defaultActiveKey="1"
        items={[
          {
            key: "1",
            // Every panel is mounted up-front so its badge is accurate before the
            // tab is ever opened, and updates the moment a record is added or
            // deleted in it.
            forceRender: true,
            label: tabLabelWithCount("National Holidays", counts.national, <CalendarOutlined />),
            children: <NationalHolidays onCountChange={setCount("national")} />,
          },
          {
            key: "2",
            forceRender: true,
            label: tabLabelWithCount("Local Holidays", counts.local, <FlagOutlined />),
            children: <LocalHolidays onCountChange={setCount("local")} />,
          },
          {
            key: "3",
            forceRender: true,
            label: tabLabelWithCount("Suspension Days", counts.suspensions, <StopOutlined />),
            children: <Suspensions onCountChange={setCount("suspensions")} />,
          },
          {
            key: "5",
            forceRender: true,
            label: tabLabelWithCount("Leaves & Offsets", counts.leaves, <FileProtectOutlined />),
            children: <LeavesOffsets onCountChange={setCount("leaves")} />,
          },
          {
            key: "4",
            forceRender: true,
            label: tabLabelWithCount("Work From Home", counts.wfh, <LaptopOutlined />),
            children: <WorkFromHome onCountChange={setCount("wfh")} />,
          },
        ]}
      />
    </div>
  );
};

export default Holidays;
