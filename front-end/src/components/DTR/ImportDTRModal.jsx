import {
  Modal,
  Upload,
  Button,
  Table,
  Input,
  DatePicker,
  Form,
  Alert,
  Tag,
  Tooltip,
} from "antd";
import { UploadOutlined, RobotOutlined } from "@ant-design/icons";
import { swalSuccess, swalError, swalWarning } from "../../utils/swalHelper";
import * as XLSX from "xlsx";
import PropTypes from "prop-types";
import { useState, useRef } from "react";
import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat";
import axios from "../../api/axiosInstance";

dayjs.extend(customParseFormat);

import "./importdtrmodal.css";

const requiredHeaders = [
  "AC-No",
  "Name",
  "Time",
  "State",
  "New State",
  "Exception",
];

// What the biometric device actually writes in its header row. The reference
// exports in feature/ carry only three columns — one file "AC-No. | Time |
// State", the other "Name | Time | State" with the enrolment NUMBER under
// "Name" — so each canonical column accepts the spellings seen in the wild.
// Compared after normalizeHeader(): lower-case, single spaces, no trailing dot.
const HEADER_ALIASES = {
  "AC-No": ["ac-no", "ac no", "acno", "ac_no", "enroll no", "enrollno", "enroll id", "user id", "userid", "emp no", "empno", "employee no", "biometric id", "badge no", "id"],
  Name: ["name", "employee name", "employee", "full name"],
  Time: ["time", "date/time", "datetime", "date time", "punch time", "timestamp", "date"],
  State: ["state", "status", "punch", "punch state", "in/out", "type"],
  "New State": ["new state", "newstate"],
  Exception: ["exception", "exceptions", "remarks"],
};

// An enrolment number, possibly zero-padded or typed as "AC-12".
const looksLikeAcNo = (v) => /^\s*(ac[-\s]?)?0*\d{1,8}\s*$/i.test(String(v ?? ""));

const { Dragger } = Upload;
const { RangePicker } = DatePicker;

// Same rule the server uses for DTRLog.normalizedAcNo: digits only, no
// leading zeros — so "0012", "12" and "AC-12" are one enrolment number.
const normalizeAcNo = (v) =>
  String(v ?? "")
    .replace(/\D/g, "")
    .replace(/^0+/, "");

const isBlank = (v) => !v || String(v).trim() === "";

const EditableCell = ({
  editing,
  dataIndex,
  title,
  record: _record, // destructured so it is not forwarded to the DOM
  children,
  inputType: _inputType, // destructured so it is not forwarded to the DOM
  ...restProps
}) => (
  <td {...restProps}>
    {editing ? (
      <Form.Item
        name={dataIndex}
        style={{ margin: 0 }}
        rules={[
          {
            // Name is checked at submit time instead: a blank Name with a
            // known AC-No is completed from the employee list on save.
            required: ["AC-No", "Time", "State"].includes(dataIndex),
            message: `${title} is required`,
          },
        ]}
      >
        <Input />
      </Form.Item>
    ) : (
      children
    )}
  </td>
);

const ImportDTRModal = ({ open, onClose, currentUser, isDemo }) => {
  const [data, setData] = useState([]);
  const [filteredData, setFilteredData] = useState([]); // NEW for search
  const [columns, setColumns] = useState([]);
  const [fileUploaded, setFileUploaded] = useState(false);
  const [form] = Form.useForm();
  const [uploading, setUploading] = useState(false);
  const [editingKey, setEditingKey] = useState("");
  const [submitModalVisible, setSubmitModalVisible] = useState(false);
  const [submitForm] = Form.useForm();
  const [hasSubmitted, setHasSubmitted] = useState(false);
  // VERA name detection: what the employee list said about the AC-Nos in this
  // file. `acNoNamesRef` caches normalized AC-No → employee so a row edited
  // later (e.g. a corrected AC-No) is completed without another request.
  const [nameResolution, setNameResolution] = useState(null);
  const [resolvingNames, setResolvingNames] = useState(false);
  const acNoNamesRef = useRef(new Map());

  const isEditing = (record) => record.key === editingKey;

  /**
   * Fill blank Name cells from the employee records, matched on AC-No.
   * Biometric exports often carry only the enrolment number; the employee
   * list already knows who that is, so the HR user should not have to type
   * every name by hand. Unmatched AC-Nos are reported so they can be fixed.
   */
  const resolveMissingNames = async (rows) => {
    const blankRows = rows.filter(
      (r) => isBlank(r.Name) && !isBlank(r["AC-No"])
    );
    if (!blankRows.length) {
      setNameResolution(null);
      return rows;
    }
    const acNos = [...new Set(blankRows.map((r) => String(r["AC-No"]).trim()))];
    setResolvingNames(true);
    try {
      const res = await axios.post("/dtr/resolve-names", { acNos });
      const found = res.data?.data || {};
      Object.entries(found).forEach(([raw, emp]) => {
        const key = normalizeAcNo(raw);
        if (key && emp?.name) acNoNamesRef.current.set(key, emp);
      });
      let autoNamed = 0;
      const unresolved = new Set();
      const next = rows.map((r) => {
        if (!isBlank(r.Name) || isBlank(r["AC-No"])) return r;
        const emp = acNoNamesRef.current.get(normalizeAcNo(r["AC-No"]));
        if (emp) {
          autoNamed += 1;
          return { ...r, Name: emp.name, autoNamed: true };
        }
        unresolved.add(String(r["AC-No"]).trim());
        return r;
      });
      setNameResolution({
        autoNamed,
        blankRows: blankRows.length,
        unresolved: [...unresolved],
      });
      return next;
    } catch (err) {
      console.error("AC-No name resolution failed:", err);
      setNameResolution({
        autoNamed: 0,
        blankRows: blankRows.length,
        unresolved: acNos,
        failed: true,
      });
      return rows;
    } finally {
      setResolvingNames(false);
    }
  };

  const edit = (record) => {
    form.setFieldsValue({ ...record });
    setEditingKey(record.key);
  };

  const save = async (key) => {
    try {
      const row = await form.validateFields();
      const newData = [...data];
      const index = newData.findIndex((item) => key === item.key);
      if (index > -1) {
        const prev = newData[index];
        let merged = { ...prev, ...row };
        // A hand-typed name is the user's; only keep the "auto" badge while
        // the name is still the one VERA supplied.
        if (merged.Name !== prev.Name) merged.autoNamed = false;
        // Name cleared but AC-No known → complete it again from the cache.
        if (isBlank(merged.Name)) {
          const emp = acNoNamesRef.current.get(normalizeAcNo(merged["AC-No"]));
          if (emp) merged = { ...merged, Name: emp.name, autoNamed: true };
        }
        newData.splice(index, 1, merged);
        setData(newData);
        setFilteredData(newData);
        setEditingKey("");
      }
    } catch (err) {
      console.error("Save failed:", err);
    }
  };

  const cancel = () => {
    setEditingKey("");
  };

  const parseExcel = (file) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const dataArr = new Uint8Array(e.target.result);
      const workbook = XLSX.read(dataArr, { type: "array" });
      const sheetName = workbook.SheetNames[0];
      const worksheet = workbook.Sheets[sheetName];
      const jsonData = XLSX.utils.sheet_to_json(worksheet, { header: 1 });

      const normalizeHeader = (h) =>
        (h || "")
          .toString()
          .trim()
          .toLowerCase()
          .replace(/\u00A0/g, " ")
          .replace(/\s+/g, " ")
          .replace(/[.\s]+$/, "");

      const rawHeaders = (jsonData[0] || []).map(normalizeHeader);

      // Map each canonical column to the first header that matches one of its
      // accepted spellings; the exact canonical name always wins.
      const headerIndexMap = {};
      const taken = new Set();
      requiredHeaders.forEach((h) => {
        const candidates = [normalizeHeader(h), ...(HEADER_ALIASES[h] || [])];
        let idx = -1;
        for (const c of candidates) {
          const found = rawHeaders.findIndex((rh, i) => rh === c && !taken.has(i));
          if (found >= 0) {
            idx = found;
            break;
          }
        }
        if (idx >= 0) taken.add(idx);
        headerIndexMap[h] = idx;
      });

      if (headerIndexMap["Time"] < 0 || (headerIndexMap["AC-No"] < 0 && headerIndexMap["Name"] < 0)) {
        swalError(
          "This file does not look like a biometric export: it needs a Time column and an AC-No (or Name) column. " +
            `Found: ${jsonData[0]?.filter(Boolean).join(", ") || "no header row"}.`
        );
        return;
      }

      let body = jsonData.slice(1).map((row, i) => {
        const obj = { key: i };
        requiredHeaders.forEach((h) => {
          let value =
            headerIndexMap[h] >= 0 ? row[headerIndexMap[h]] ?? "" : "";

          if (h === "Time" && value) {
            let isoDate = null;
            if (typeof value === "number") {
              const parsedDate = XLSX.SSF.parse_date_code(value);
              if (parsedDate) {
                isoDate = new Date(
                  parsedDate.y,
                  parsedDate.m - 1,
                  parsedDate.d,
                  parsedDate.H,
                  parsedDate.M,
                  parsedDate.S
                ).toISOString();
              }
            } else {
              const raw = String(value).trim();
              // Try native Date first
              let jsDate = new Date(raw);
              if (isNaN(jsDate)) {
                // Try common date formats via dayjs
                const fmts = [
                  "MM/DD/YYYY hh:mm:ss A",
                  "MM/DD/YYYY hh:mm A",
                  "MM/DD/YYYY HH:mm:ss",
                  "MM/DD/YYYY HH:mm",
                  "M/D/YYYY h:mm:ss A",
                  "M/D/YYYY h:mm A",
                  "M/D/YYYY H:mm:ss",
                  "M/D/YYYY H:mm",
                  "DD/MM/YYYY hh:mm:ss A",
                  "DD/MM/YYYY HH:mm:ss",
                  "DD/MM/YYYY HH:mm",
                  "YYYY-MM-DD HH:mm:ss",
                  "YYYY-MM-DD HH:mm",
                  "YYYY/MM/DD HH:mm:ss",
                ];
                for (const fmt of fmts) {
                  const d = dayjs(raw, fmt, true);
                  if (d.isValid()) {
                    jsDate = d.toDate();
                    break;
                  }
                }
              }
              if (!isNaN(jsDate)) isoDate = jsDate.toISOString();
            }
            obj[h] = isoDate
              ? dayjs(isoDate).format("MM/DD/YYYY hh:mm A")
              : value.toString(); // fallback to raw string
            obj["TimeISO"] = isoDate || "";
          } else {
            obj[h] = value;
          }
        });
        // Some devices label the enrolment-number column "Name". When the
        // AC-No is blank and the "Name" is just a number, that number IS the
        // AC-No; the real name is then completed from the employee list.
        if (isBlank(obj["AC-No"]) && looksLikeAcNo(obj["Name"])) {
          obj["AC-No"] = String(obj["Name"]).trim();
          obj["Name"] = "";
        }
        // Numeric AC-Nos come out of xlsx as numbers; keep them as text so
        // "0012" and the server's string comparisons behave.
        if (obj["AC-No"] !== undefined && obj["AC-No"] !== "") obj["AC-No"] = String(obj["AC-No"]).trim();
        return obj;
      });

      // Deduplicate: use AC-No + TimeISO + State so different punch types are preserved
      const seen = new Set();
      body = body
        .filter((row) =>
          requiredHeaders.some((h) => row[h] !== undefined && row[h] !== "")
        )
        .filter((row) => {
          const key = `${row["AC-No"] || ""}_${row.Name}_${row.TimeISO || row.Time || ""}_${row.State || ""}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });

      setData(body);
      setFilteredData(body); // sync with searchable data
      setColumns(
        requiredHeaders.map((header) => ({
          title: header,
          dataIndex: header,
          editable: true,
        }))
      );
      setFileUploaded(true);
      setHasSubmitted(false);
      setNameResolution(null);

      // Complete blank names from the employee list (by AC-No). Runs after
      // the preview is on screen so a large file is never held up by it.
      resolveMissingNames(body).then((completed) => {
        if (completed !== body) {
          setData(completed);
          setFilteredData(completed);
        }
      });
    };

    reader.readAsArrayBuffer(file);
    return false;
  };

  const openSubmitModal = () => {
    if (uploading || hasSubmitted) {
      swalWarning("Upload in progress or already submitted.");
      return;
    }
    if (resolvingNames) {
      swalWarning("Still matching AC-Nos to employee names — one moment.");
      return;
    }
    const hasEmptyRequired = data.some((row) =>
      ["AC-No", "Time", "State"].some((field) => isBlank(row[field]))
    );
    if (hasEmptyRequired) {
      swalError("Please fill all required fields before submitting.");
      return;
    }
    const unnamed = [
      ...new Set(
        data
          .filter((row) => isBlank(row.Name))
          .map((row) => String(row["AC-No"] ?? "").trim())
      ),
    ];
    if (unnamed.length) {
      const shown = unnamed.slice(0, 10).join(", ");
      const more = unnamed.length > 10 ? ` and ${unnamed.length - 10} more` : "";
      swalError(
        `No employee is registered with AC-No ${shown}${more}. ` +
          "Add the AC-No to the employee's record (or type the name in the row) and try again."
      );
      return;
    }
    // In demo, enforce a safe max rows limit to keep UX responsive
    if (isDemo && data.length > 1500) {
      swalWarning("Demo mode: Limiting to first 1500 records for simulation.");
      setFilteredData((prev) => prev.slice(0, 1500));
      setData((prev) => prev.slice(0, 1500));
    }
    submitForm.resetFields();
    setSubmitModalVisible(true);
  };

  const handleSubmitModalOk = async () => {
    if (hasSubmitted) return;
    try {
      const values = await submitForm.validateFields();

      const seen = new Set();
      const uniqueRows = data.filter((row) => {
        const key = `${row["AC-No"] || ""}_${row.Name}_${row.TimeISO || row.Time || ""}_${row.State || ""}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });

      const uploadRows = uniqueRows.map((row) => ({
        ...row,
        Time: row.TimeISO || row.Time,
        TimeISO: undefined,
        key: undefined,
        autoNamed: undefined,
      }));

      const payload = {
        recordName: values.recordName,
        cutOffStart: values.cutOffRange[0].startOf("day").toISOString(),
        cutOffEnd: values.cutOffRange[1].endOf("day").toISOString(),
        userId: currentUser._id,
        uploadedBy: currentUser.name,
        rows: uploadRows, // server expects `rows`
      };

      setUploading(true);
      setHasSubmitted(true);

      // In demo mode: simulate success without uploading to server
      if (isDemo) {
        await new Promise((r) => setTimeout(r, 600));
        swalSuccess("Demo mode: Import simulated successfully (no data saved).");
        // Log demo import for diagnostics (non-blocking)
        try {
          const total = uploadRows.length;
          await axios.post("/public/demo-import-log", {
            userId: currentUser?._id,
            uploadedBy: currentUser?.name,
            totalRecords: total,
            cutOffStart: values.cutOffRange?.[0]?.toISOString?.() || undefined,
            cutOffEnd: values.cutOffRange?.[1]?.toISOString?.() || undefined,
            note: "import-biometrics-simulated",
          });
        } catch (_) { /* ignore logging failure */ }
        setFileUploaded(false);
        setData([]);
        setFilteredData([]);
        setColumns([]);
        setSubmitModalVisible(false);
        onClose();
      } else {
        const res = await axios.post("/dtr/upload", payload);
        // The server streams SSE progress events and always answers 200, so
        // the outcome is in the events themselves: an `error` event means the
        // insert stopped part-way; the `done` event carries the name-detection
        // summary.
        const events = String(res.data || "")
          .split(/\n\n+/)
          .map((chunk) => chunk.replace(/^data:\s*/, "").trim())
          .filter(Boolean)
          .map((json) => {
            try {
              return JSON.parse(json);
            } catch {
              return null;
            }
          })
          .filter(Boolean);
        const failed = events.find((e) => e.error);
        const done = events.find((e) => e.done);
        if (failed) {
          swalError(`Import stopped: ${failed.error}`);
          setHasSubmitted(false);
        } else if (res.status === 200) {
          const named = Number(done?.autoNamed || 0);
          swalSuccess(
            named
              ? `DTR Data imported successfully. VERA filled in ${named} employee name${named === 1 ? "" : "s"} by AC-No.`
              : "DTR Data imported successfully."
          );
          setFileUploaded(false);
          setData([]);
          setFilteredData([]);
          setColumns([]);
          setSubmitModalVisible(false);
          onClose();
        } else {
          swalError("Unexpected response from server.");
          setHasSubmitted(false);
        }
      }
    } catch (err) {
      console.error(err);
      swalError("Error submitting DTR data.");
      setHasSubmitted(false);
    } finally {
      setUploading(false);
    }
  };

  const handleSubmitModalCancel = () => {
    setSubmitModalVisible(false);
  };

  const handleReupload = () => {
    setData([]);
    setFilteredData([]);
    setFileUploaded(false);
    setEditingKey("");
    setHasSubmitted(false);
    setNameResolution(null);
    form.resetFields();
  };

  const mergedColumns = columns.map((col) => {
    if (!col.editable) return col;
    const base = {
      ...col,
      onCell: (record) => ({
        record,
        inputType: "text",
        dataIndex: col.dataIndex,
        title: col.title,
        editing: isEditing(record),
      }),
    };
    if (col.dataIndex !== "Name") return base;
    return {
      ...base,
      render: (value, record) =>
        record.autoNamed ? (
          <span className="import-dtr-autoname">
            {value}{" "}
            <Tooltip title="Name detected from the employee record with this AC-No">
              <Tag icon={<RobotOutlined />} color="geekblue" style={{ marginInlineStart: 4 }}>
                auto
              </Tag>
            </Tooltip>
          </span>
        ) : (
          value
        ),
    };
  });

  const renderNameResolution = () => {
    if (resolvingNames) {
      return (
        <Alert
          style={{ marginBottom: 8 }}
          type="info"
          showIcon
          icon={<RobotOutlined />}
          message="VERA is matching AC-Nos to employee names…"
        />
      );
    }
    if (!nameResolution) return null;
    const { autoNamed, unresolved, failed } = nameResolution;
    if (failed) {
      return (
        <Alert
          style={{ marginBottom: 8 }}
          type="warning"
          showIcon
          message="Could not look up employee names for the blank Name cells."
          description="Check your connection and re-upload the file, or type the names in the highlighted rows."
        />
      );
    }
    if (!unresolved.length) {
      return (
        <Alert
          style={{ marginBottom: 8 }}
          type="success"
          showIcon
          icon={<RobotOutlined />}
          message={`VERA filled in ${autoNamed} name${autoNamed === 1 ? "" : "s"} from the employee records (matched by AC-No).`}
        />
      );
    }
    return (
      <Alert
        style={{ marginBottom: 8 }}
        type="warning"
        showIcon
        icon={<RobotOutlined />}
        message={
          autoNamed
            ? `VERA filled in ${autoNamed} name${autoNamed === 1 ? "" : "s"} by AC-No; ${unresolved.length} AC-No${unresolved.length === 1 ? "" : "s"} matched no employee.`
            : `${unresolved.length} AC-No${unresolved.length === 1 ? "" : "s"} matched no employee record.`
        }
        description={
          <>
            Not registered to any employee:{" "}
            {unresolved.slice(0, 15).map((ac) => (
              <Tag key={ac}>{ac}</Tag>
            ))}
            {unresolved.length > 15 && <>… and {unresolved.length - 15} more</>}
            <div style={{ marginTop: 4 }}>
              Add the AC-No to the employee&apos;s record, or type the name in
              the highlighted rows before saving.
            </div>
          </>
        }
      />
    );
  };

  return (
    <>
      <Modal
        title="Import DTR"
        open={open}
        onCancel={onClose}
        footer={null}
        width={1000}
      >
        {isDemo && (
          <Alert
            style={{ marginBottom: 12 }}
            type="info"
            showIcon
            message="Demo Simulation"
            description="This is a demo environment. Import will simulate success and will not save any data."
          />
        )}
        {!fileUploaded && (
          <Dragger
            beforeUpload={parseExcel}
            accept=".xlsx,.xls"
            showUploadList={false}
            maxCount={1}
            multiple={false}
            disabled={uploading}
          >
            <p className="ant-upload-drag-icon">
              <UploadOutlined />
            </p>
            <p className="ant-upload-text">
              Click or drag file to this area to upload
            </p>
            <p className="ant-upload-hint">
              Only Excel (.xlsx, .xls) and CSV files are supported.
            </p>
          </Dragger>
        )}

        {fileUploaded && (
          <Form form={form} component={false}>
            {renderNameResolution()}
            {/* Search + Re-upload bar */}
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 8,
                gap: 8,
                flexWrap: "wrap",
              }}
            >
              <Input.Search
                placeholder="Search by Name"
                allowClear
                onSearch={(value) => {
                  if (!value) {
                    setFilteredData(data);
                  } else {
                    setFilteredData(
                      data.filter((row) =>
                        row.Name?.toLowerCase().includes(value.toLowerCase())
                      )
                    );
                  }
                }}
                style={{ width: 220 }}
                size="small"
              />
              <span style={{ fontSize: 12, color: "#666" }}>
                Total Records: <b>{filteredData.length}</b>
                {filteredData.length !== data.length && (
                  <> (of {data.length})</>)}
              </span>
              <Button onClick={handleReupload} disabled={uploading} size="small">
                Re-upload Excel File
              </Button>
            </div>

            <Table
              components={{
                body: { cell: EditableCell },
              }}
              bordered
              dataSource={filteredData}
              size="small"
              className="import-dtr-table"
              scroll={{ y: 380 }}
              columns={[
                ...mergedColumns,
                {
                  title: "Action",
                  dataIndex: "action",
                  width: 80,
                  render: (_, record) => {
                    const editable = isEditing(record);
                    return editable ? (
                      <span>
                        <a
                          onClick={() => save(record.key)}
                          style={{ marginRight: 8 }}
                        >
                          Save
                        </a>
                        <a onClick={cancel}>Cancel</a>
                      </span>
                    ) : (
                      <a
                        disabled={editingKey !== ""}
                        onClick={() => edit(record)}
                      >
                        Edit
                      </a>
                    );
                  },
                },
              ]}
              rowClassName={(record) => {
                const missingRequired = ["AC-No", "Name", "Time", "State"].some(
                  (f) => !record[f] || record[f].toString().trim() === ""
                );
                return missingRequired ? "table-row-error" : "";
              }}
              pagination={{
                defaultPageSize: 20,
                pageSizeOptions: [10, 20, 50, 100, 200],
                showSizeChanger: true,
                showTotal: (total, range) =>
                  `${range[0]}-${range[1]} of ${total} records`,
                size: "small",
              }}
            />

            <Button
              type="primary"
              style={{ marginTop: 16 }}
              onClick={openSubmitModal}
              disabled={uploading || hasSubmitted}
            >
              Submit / Save Dataset
            </Button>
          </Form>
        )}
      </Modal>

      {/* Submit Modal */}
      <Modal
        title="Save Dataset"
        open={submitModalVisible}
        onOk={handleSubmitModalOk}
        onCancel={handleSubmitModalCancel}
        okText="Save"
        confirmLoading={uploading}
      >
        <Form form={submitForm} layout="vertical" name="submitForm">
          <Form.Item
            label="Dataset Name"
            name="recordName"
            rules={[{ required: true, message: "Please input dataset name" }]}
          >
            <Input placeholder="Enter dataset name" />
          </Form.Item>

          <Form.Item
            label="Cutoff Date Range"
            name="cutOffRange"
            rules={[{ required: true, message: "Please select cutoff date range" }]}
          >
            <RangePicker format="MM/DD/YYYY" />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
};

ImportDTRModal.propTypes = {
  open: PropTypes.bool.isRequired,
  onClose: PropTypes.func.isRequired,
  currentUser: PropTypes.shape({
    _id: PropTypes.string.isRequired,
    name: PropTypes.string.isRequired,
  }).isRequired,
  isDemo: PropTypes.bool,
};

export default ImportDTRModal;
