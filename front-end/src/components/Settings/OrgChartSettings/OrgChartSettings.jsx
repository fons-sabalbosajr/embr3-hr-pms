import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Card,
  Form,
  Input,
  Button,
  Row,
  Col,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
  Typography,
  Modal,
  Popconfirm,
  Empty,
  Alert,
  message,
} from "antd";
import {
  ApartmentOutlined,
  ReloadOutlined,
  SaveOutlined,
  PlusOutlined,
  DeleteOutlined,
  EditOutlined,
  UserOutlined,
  CrownOutlined,
} from "@ant-design/icons";
import axiosInstance from "../../../api/axiosInstance";
import EmployeeNamePicker from "../../common/EmployeeNamePicker";
import "./orgchartsettings.css";

const { Text, Title } = Typography;

/**
 * ORGANIZATIONAL CHART SETTINGS
 * =============================
 * Rebuilt from a single long form into a table of branches plus an edit dialog.
 *
 * The old screen rendered every branch as a `Form.List` row of five inputs
 * stacked down the page: five branches meant twenty-five fields visible at once
 * with no summary, no way to see at a glance which branches still had no chief,
 * and no room to add anything further.
 *
 * "Anything further" is now the point — a division's SECTIONS can each name
 * their own chief. That is per-section data nested inside per-division data,
 * which a flat form cannot show honestly. The table answers "what does the
 * chart look like"; the dialog answers "what should this one branch say".
 */

/** Mirrors the server defaults so the screen is usable even if the GET fails. */
const DEFAULTS = {
  title: "EMBR3 Organizational Chart",
  regionalDirector: {
    name: "Martin Jose V. Despi, CESO V.",
    designation: "Regional Director",
    empId: "",
  },
  divisions: [
    { code: "CPD", name: "Clearance and Permitting Division", chiefName: "", chiefDesignation: "Division Chief", chiefEmpId: "03-016", kind: "division", sectionChiefs: [] },
    { code: "EMED", name: "Environmental Monitoring and Enforcement Division", chiefName: "", chiefDesignation: "Division Chief", chiefEmpId: "03-673", kind: "division", sectionChiefs: [] },
    { code: "FAD", name: "Finance and Administrative Division", chiefName: "", chiefDesignation: "Division Chief", chiefEmpId: "03-024", kind: "division", sectionChiefs: [] },
    { code: "ORD", name: "Office of the Regional Director", chiefName: "", chiefDesignation: "Division Chief", chiefEmpId: "", kind: "division", sectionChiefs: [] },
    { code: "Specialized Units", name: "Specialized Unit", chiefName: "", chiefDesignation: "Unit Head", chiefEmpId: "", kind: "unit", sectionChiefs: [] },
  ],
};

/**
 * Employee records carry a division's full NAME; the chart is keyed by CODE.
 * Same aliases the dashboard uses, so the section list offered here is exactly
 * the set of sections the chart will draw under that branch.
 */
const LEGACY_DIVISION_ALIASES = {
  "Environmental Monitoring and Enforcement Division": "EMED",
  "Office of the Regional Director": "ORD",
  "Finance and Administrative Division": "FAD",
  "Clearance and Permitting Division": "CPD",
  "Specialized Team": "Specialized Units",
};

const OrgChartSettings = () => {
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // The branch list is held as state rather than in a Form.List: it is edited
  // through a dialog, and a table is a better readout of it than form rows.
  const [divisions, setDivisions] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [editing, setEditing] = useState(null); // { index, draft } | null
  const [dirty, setDirty] = useState(false);

  const applyToForm = useCallback(
    (cfg) => {
      const src = cfg && cfg.divisions?.length ? cfg : DEFAULTS;
      form.setFieldsValue({
        title: src.title || DEFAULTS.title,
        rdName: src.regionalDirector?.name || "",
        rdDesignation: src.regionalDirector?.designation || "Regional Director",
        rdEmpId: src.regionalDirector?.empId || "",
      });
      setDivisions(
        src.divisions.map((d) => ({ ...d, sectionChiefs: [...(d.sectionChiefs || [])] }))
      );
      setDirty(false);
    },
    [form]
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await axiosInstance.get("/settings/org-chart");
      applyToForm(data?.data);
    } catch {
      message.error("Failed to load organizational chart settings");
      applyToForm(DEFAULTS);
    } finally {
      setLoading(false);
    }
  }, [applyToForm]);

  useEffect(() => {
    load();
  }, [load]);

  // Employees give two things the chart cannot be configured without: the real
  // section list under each branch, and the headcount that says whether a
  // section is worth naming a chief for.
  useEffect(() => {
    let alive = true;
    axiosInstance
      .get("/employees")
      .then(({ data }) => {
        if (alive) setEmployees(Array.isArray(data) ? data : data?.data || []);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  /** code -> [{ section, count }], derived from the employee records. */
  const sectionsByCode = useMemo(() => {
    const nameToCode = { ...LEGACY_DIVISION_ALIASES };
    divisions.forEach((d) => {
      if (d.name) nameToCode[d.name] = d.code;
    });

    const out = {};
    employees.forEach((e) => {
      const code = nameToCode[e.division];
      const section = e.sectionOrUnit;
      if (!code || !section) return;
      out[code] = out[code] || new Map();
      out[code].set(section, (out[code].get(section) || 0) + 1);
    });
    return Object.fromEntries(
      Object.entries(out).map(([code, m]) => [
        code,
        [...m.entries()]
          .map(([section, count]) => ({ section, count }))
          .sort((a, b) => a.section.localeCompare(b.section)),
      ])
    );
  }, [employees, divisions]);

  /** A chief's displayed name: the typed one, else the linked employee record. */
  const resolveChief = useCallback(
    (chiefName, chiefEmpId) => {
      if (chiefName) return chiefName;
      if (!chiefEmpId) return "";
      return employees.find((e) => e.empId === chiefEmpId)?.name || "";
    },
    [employees]
  );

  const mutate = (next) => {
    setDivisions(next);
    setDirty(true);
  };

  const onSave = async () => {
    let values;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }

    const codes = divisions.map((d) => (d.code || "").trim());
    if (codes.some((c) => !c)) {
      message.error("Every branch needs a code.");
      return;
    }
    if (new Set(codes).size !== codes.length) {
      message.error("Branch codes must be unique — they are how staff are matched to a branch.");
      return;
    }

    setSaving(true);
    try {
      const { data } = await axiosInstance.put("/settings/org-chart", {
        title: values.title,
        regionalDirector: {
          name: values.rdName,
          designation: values.rdDesignation,
          empId: values.rdEmpId,
        },
        divisions,
      });
      applyToForm(data?.data);
      message.success("Organizational chart saved. The Dashboard chart now shows these values.");
    } catch (err) {
      message.error(
        err?.response?.data?.message || "Failed to save organizational chart settings"
      );
    } finally {
      setSaving(false);
    }
  };

  const divisionCount = divisions.filter((d) => d?.kind !== "unit").length;
  const unitCount = divisions.filter((d) => d?.kind === "unit").length;
  const assignedSectionChiefs = divisions.reduce(
    (n, d) => n + (d.sectionChiefs || []).filter((sc) => sc.chiefName || sc.chiefEmpId).length,
    0
  );
  const totalSections = divisions.reduce(
    (n, d) => n + (sectionsByCode[d.code]?.length || 0),
    0
  );

  const openEditor = (index) =>
    setEditing({
      index,
      draft: {
        ...divisions[index],
        sectionChiefs: [...(divisions[index].sectionChiefs || [])],
      },
    });

  const addBranch = () => {
    const next = [
      ...divisions,
      {
        code: "",
        name: "",
        chiefName: "",
        chiefDesignation: "Division Chief",
        chiefEmpId: "",
        kind: "division",
        sectionChiefs: [],
      },
    ];
    mutate(next);
    setEditing({ index: next.length - 1, draft: { ...next[next.length - 1] } });
  };

  const columns = [
    {
      title: "Code",
      dataIndex: "code",
      width: 130,
      render: (v) =>
        v ? <Tag className="ocs__code">{v}</Tag> : <Tag color="error">not set</Tag>,
    },
    {
      title: "Branch",
      dataIndex: "name",
      render: (v, r) => (
        <div className="ocs__branch">
          <span className="ocs__branch-name">{v || <Text type="secondary">Unnamed branch</Text>}</span>
          <span className="ocs__branch-meta">
            {r.kind === "unit" ? "Specialized unit" : "Division"}
          </span>
        </div>
      ),
    },
    {
      title: "Chief",
      key: "chief",
      width: 260,
      render: (_, r) => {
        const name = resolveChief(r.chiefName, r.chiefEmpId);
        return name ? (
          <div className="ocs__branch">
            <span className="ocs__branch-name">
              <CrownOutlined /> {name}
            </span>
            <span className="ocs__branch-meta">
              {r.chiefDesignation || "Division Chief"}
              {!r.chiefName && r.chiefEmpId ? ` · from ${r.chiefEmpId}` : ""}
            </span>
          </div>
        ) : (
          <Tag color="warning">No chief named</Tag>
        );
      },
    },
    {
      title: "Section chiefs",
      key: "sections",
      width: 160,
      render: (_, r) => {
        const total = sectionsByCode[r.code]?.length || 0;
        const named = (r.sectionChiefs || []).filter(
          (sc) => sc.chiefName || sc.chiefEmpId
        ).length;
        if (!total) return <Text type="secondary">No sections</Text>;
        return (
          <Tooltip title={`${named} of ${total} sections have a chief assigned`}>
            <Tag color={named === 0 ? "default" : named === total ? "success" : "processing"}>
              {named} / {total}
            </Tag>
          </Tooltip>
        );
      },
    },
    {
      title: "Actions",
      key: "actions",
      width: 100,
      align: "right",
      render: (_, r, index) => (
        <Space size={2}>
          <Tooltip title="Edit branch and its section chiefs">
            <Button type="text" size="small" icon={<EditOutlined />} onClick={() => openEditor(index)} />
          </Tooltip>
          <Popconfirm
            title="Remove this branch?"
            description="Staff in it stop appearing on the chart until another branch carries the same code."
            okText="Remove"
            okButtonProps={{ danger: true }}
            onConfirm={() => mutate(divisions.filter((_, i) => i !== index))}
          >
            <Tooltip title="Remove">
              <Button type="text" size="small" danger icon={<DeleteOutlined />} />
            </Tooltip>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <Spin spinning={loading}>
      <Card
        className="ocs"
        title={
          <Space>
            <ApartmentOutlined />
            <span>Organizational Chart</span>
          </Space>
        }
        extra={
          <Space>
            <Button icon={<ReloadOutlined />} onClick={load} disabled={loading || saving}>
              Reset
            </Button>
            <Button
              type="primary"
              icon={<SaveOutlined />}
              loading={saving}
              onClick={onSave}
              disabled={loading}
            >
              Save
            </Button>
          </Space>
        }
      >
        <Text type="secondary">
          These names and designations drive the Dashboard organizational chart. Staff counts and
          the section lists under each branch stay derived from the employee records — only the
          labels are configured here.
        </Text>

        {dirty && (
          <Alert
            type="warning"
            showIcon
            style={{ marginTop: 12 }}
            message="Unsaved changes"
            description="Branch edits are held here until you press Save."
          />
        )}

        <Form form={form} layout="vertical" style={{ marginTop: 16 }}>
          <div className="ocs__section-title">Chart heading</div>
          <Row gutter={16}>
            <Col xs={24} md={8}>
              <Form.Item
                name="title"
                label="Chart title"
                rules={[{ required: true, message: "A title is required" }]}
              >
                <Input placeholder="EMBR3 Organizational Chart" />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item name="rdName" label="Regional Director">
                <EmployeeNamePicker placeholder="Search or type the name" />
              </Form.Item>
            </Col>
            <Col xs={24} md={4}>
              <Form.Item name="rdDesignation" label="Designation">
                <Input placeholder="Regional Director" />
              </Form.Item>
            </Col>
            <Col xs={24} md={4}>
              <Form.Item
                name="rdEmpId"
                label="Employee ID"
                tooltip="Optional. Used to resolve the name from the employee records when the name above is blank."
              >
                <Input placeholder="03-000" />
              </Form.Item>
            </Col>
          </Row>
        </Form>

        <div className="ocs__section-title ocs__section-title--spaced">
          Branches
          <span className="ocs__summary">
            <Tag>{divisionCount} divisions</Tag>
            <Tag>{unitCount} units</Tag>
            <Tag color={assignedSectionChiefs ? "success" : "default"}>
              {assignedSectionChiefs} of {totalSections} section chiefs named
            </Tag>
          </span>
          <Button size="small" icon={<PlusOutlined />} onClick={addBranch}>
            Add branch
          </Button>
        </div>

        <Table
          className="ocs__table"
          size="small"
          rowKey={(r, i) => `${r.code || "new"}-${i}`}
          dataSource={divisions}
          columns={columns}
          pagination={false}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="No branches configured. The chart needs at least one."
              />
            ),
          }}
        />
      </Card>

      <BranchEditor
        editing={editing}
        sections={editing ? sectionsByCode[divisions[editing.index]?.code] || [] : []}
        onCancel={() => setEditing(null)}
        onSave={(draft) => {
          const next = divisions.map((d, i) => (i === editing.index ? draft : d));
          mutate(next);
          setEditing(null);
        }}
      />
    </Spin>
  );
};

/**
 * Edits one branch, including a chief for each of its sections.
 *
 * The section list is not typed in — it is exactly the set of sections the
 * employee records place under this branch, which is the same set the chart
 * draws. Inventing a section here that no employee belongs to would produce a
 * row on the chart with nobody in it.
 */
const BranchEditor = ({ editing, sections, onCancel, onSave }) => {
  const [draft, setDraft] = useState(null);

  useEffect(() => {
    setDraft(editing ? { ...editing.draft } : null);
  }, [editing]);

  if (!draft) return null;

  const set = (patch) => setDraft((d) => ({ ...d, ...patch }));

  const chiefFor = (section) =>
    (draft.sectionChiefs || []).find((sc) => sc.section === section) || {};

  const setSectionChief = (section, patch) => {
    const list = [...(draft.sectionChiefs || [])];
    const i = list.findIndex((sc) => sc.section === section);
    const base = i >= 0 ? list[i] : { section, chiefName: "", chiefDesignation: "Section Chief", chiefEmpId: "" };
    const merged = { ...base, ...patch };

    // An entry with neither a name nor an ID says nothing — drop it rather than
    // storing a row that only records "this section exists", which the section
    // list already tells us.
    if (!merged.chiefName && !merged.chiefEmpId) {
      if (i >= 0) list.splice(i, 1);
    } else if (i >= 0) {
      list[i] = merged;
    } else {
      list.push(merged);
    }
    set({ sectionChiefs: list });
  };

  return (
    <Modal
      open
      width={840}
      title={
        <Space>
          <ApartmentOutlined />
          <span>{draft.name || draft.code || "New branch"}</span>
        </Space>
      }
      onCancel={onCancel}
      onOk={() => onSave(draft)}
      okText="Apply"
      destroyOnHidden
    >
      <div className="ocs__section-title">Branch</div>
      <Row gutter={12}>
        <Col xs={24} md={7}>
          <label className="ocs__label">
            Code
            <Tooltip title="How employee records are matched to this branch. Changing it re-parents everyone in it.">
              <span className="ocs__hint"> ⓘ</span>
            </Tooltip>
          </label>
          <Input
            value={draft.code}
            onChange={(e) => set({ code: e.target.value })}
            placeholder="EMED"
          />
        </Col>
        <Col xs={24} md={12}>
          <label className="ocs__label">Branch name</label>
          <Input
            value={draft.name}
            onChange={(e) => set({ name: e.target.value })}
            placeholder="Environmental Monitoring and Enforcement Division"
          />
        </Col>
        <Col xs={24} md={5}>
          <label className="ocs__label">Type</label>
          <Select
            style={{ width: "100%" }}
            value={draft.kind === "unit" ? "unit" : "division"}
            onChange={(v) => set({ kind: v })}
            options={[
              { value: "division", label: "Division" },
              { value: "unit", label: "Specialized unit" },
            ]}
          />
        </Col>
      </Row>

      <div className="ocs__section-title ocs__section-title--spaced">Branch chief</div>
      <Row gutter={12}>
        <Col xs={24} md={12}>
          <label className="ocs__label">Name</label>
          <EmployeeNamePicker
            value={draft.chiefName}
            onChange={(v) => set({ chiefName: v })}
            placeholder="Search or type the name"
          />
        </Col>
        <Col xs={24} md={7}>
          <label className="ocs__label">Designation</label>
          <Input
            value={draft.chiefDesignation}
            onChange={(e) => set({ chiefDesignation: e.target.value })}
            placeholder="Division Chief"
          />
        </Col>
        <Col xs={24} md={5}>
          <label className="ocs__label">
            Employee ID
            <Tooltip title="Optional fallback: when the name is blank the chart resolves it from this record.">
              <span className="ocs__hint"> ⓘ</span>
            </Tooltip>
          </label>
          <Input
            value={draft.chiefEmpId}
            onChange={(e) => set({ chiefEmpId: e.target.value })}
            placeholder="03-000"
          />
        </Col>
      </Row>

      <div className="ocs__section-title ocs__section-title--spaced">
        Section / unit chiefs
        <Text type="secondary" style={{ fontWeight: 400, fontSize: 12 }}>
          Leave a row blank to keep that section unnamed on the chart.
        </Text>
      </div>

      <Table
        className="ocs__table"
        size="small"
        rowKey="section"
        pagination={false}
        scroll={{ y: 260 }}
        dataSource={sections}
        locale={{
          emptyText: (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="No employee records place a section under this branch yet."
            />
          ),
        }}
        columns={[
          {
            title: "Section / unit",
            dataIndex: "section",
            render: (v, r) => (
              <div className="ocs__branch">
                <span className="ocs__branch-name">{v}</span>
                <span className="ocs__branch-meta">
                  <UserOutlined /> {r.count} personnel
                </span>
              </div>
            ),
          },
          {
            title: "Chief",
            key: "chief",
            width: 260,
            render: (_, r) => (
              <EmployeeNamePicker
                value={chiefFor(r.section).chiefName || ""}
                onChange={(v) => setSectionChief(r.section, { chiefName: v })}
                placeholder="Search or type"
              />
            ),
          },
          {
            title: "Designation",
            key: "designation",
            width: 170,
            render: (_, r) => (
              <Input
                size="small"
                value={chiefFor(r.section).chiefDesignation || ""}
                onChange={(e) =>
                  setSectionChief(r.section, { chiefDesignation: e.target.value })
                }
                placeholder="Section Chief"
              />
            ),
          },
          {
            title: "Employee ID",
            key: "empId",
            width: 130,
            render: (_, r) => (
              <Input
                size="small"
                value={chiefFor(r.section).chiefEmpId || ""}
                onChange={(e) => setSectionChief(r.section, { chiefEmpId: e.target.value })}
                placeholder="03-000"
              />
            ),
          },
        ]}
      />
    </Modal>
  );
};

export default OrgChartSettings;
