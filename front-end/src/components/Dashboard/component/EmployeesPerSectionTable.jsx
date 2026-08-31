import React, { useEffect, useMemo, useState } from "react";
import { Card, Skeleton, Modal, Table, Typography } from "antd";
import { TeamOutlined, UserOutlined } from "@ant-design/icons";
import axiosInstance from "../../../api/axiosInstance";

const { Text } = Typography;

// Division → Sections mapping
const divisionMap = {
  ORD: [
    "Environmental Education and Information Unit",
    "Environmental Laboratory Unit",
    "Legal Services Unit",
    "Planning and Information System Management Unit",
    "Provincial Environmental Management Unit",
    "Manila Bay Unit",
  ],
  EMED: [
    // Renamed from "Air, Water and ECC Compliance Monitoring and Enforcement
    // Section". The employee records were moved to the new name some time ago —
    // this list was not, so the chart drew the retired section (down to its last
    // record, since resigned) and the 19 people now under the new name matched
    // no leaf at all and went uncounted.
    "Water and Air Quality Monitoring Section",
    "Ecological Solid Waste Management Section",
    "Ambient Monitoring and Technical Services Section",
    "Chemicals and Hazardous Waste Monitoring Section",
  ],
  FAD: [
    "Budget Unit",
    "Cashier Unit",
    "Finance Section",
    "Property and General Services Unit",
    "Records Unit",
    "Accounting Unit",
    "Personnel Unit",
  ],
  CPD: [
    "Air and Water Permitting Section",
    "Environmental Impact Assessment Section",
    "Chemical and Hazardous Waste Permitting Section",
  ],
  "Specialized Units": ["Commission On Audit"],
};

// Section color mapping
const sectionColorMap = {
  "Legal Services Unit": "magenta",
  "Ambient Monitoring and Technical Services Section": "orange",
  "Provincial Environmental Management Unit": "gold",
  "Environmental Laboratory Unit": "lime",
  "Ecological Solid Waste Management Section": "green",
  "Personnel Unit": "cyan",
  "Property and General Services Unit": "blue",
  "Manila Bay Unit": "cyan",
  "Chemical and Hazardous Waste Permitting Section": "purple",
  "Planning and Information System Management Unit": "red",
  "Commission On Audit": "orange",
  "Records Unit": "lime",
  "Budget Unit": "green",
  "Office of the Regional Director": "cyan",
  "Environmental Education and Information Unit": "blue",
  "Water and Air Quality Monitoring Section": "blue",
  "Air and Water Permitting Section": "purple",
  "Cashier Unit": "red",
  "Environmental Impact Assessment Section": "orange",
  "Accounting Unit": "magenta",
  "Chemicals and Hazardous Waste Monitoring Section": "purple",
  "Finance Section": "gold",
  Other: "gold",
  "Section Chief": "blue",
};

/**
 * Fallback organisation used until Settings > Organizational Chart answers (and
 * if it ever fails). EMB Region III has FOUR regular divisions plus ONE
 * Specialized Unit — `kind` keeps the unit out of the division count.
 */
const DEFAULT_ORG = {
  title: "EMBR3 Organizational Chart",
  regionalDirector: {
    name: "Martin Jose V. Despi, CESO V.",
    designation: "Regional Director",
    empId: "",
  },
  divisions: [
    {
      code: "CPD",
      name: "Clearance and Permitting Division",
      chiefName: "",
      chiefDesignation: "Division Chief",
      chiefEmpId: "03-016",
      kind: "division",
    },
    {
      code: "EMED",
      name: "Environmental Monitoring and Enforcement Division",
      chiefName: "",
      chiefDesignation: "Division Chief",
      chiefEmpId: "03-673",
      kind: "division",
    },
    {
      code: "FAD",
      name: "Finance and Administrative Division",
      chiefName: "",
      chiefDesignation: "Division Chief",
      chiefEmpId: "03-024",
      kind: "division",
    },
    {
      code: "ORD",
      name: "Office of the Regional Director",
      chiefName: "",
      chiefDesignation: "Division Chief",
      chiefEmpId: "",
      kind: "division",
    },
    {
      code: "Specialized Units",
      name: "Specialized Unit",
      chiefName: "",
      chiefDesignation: "Unit Head",
      chiefEmpId: "",
      kind: "unit",
    },
  ],
};

// Employee records carry the division's full name; the chart is keyed by code.
// Configured division names are layered on top of these legacy aliases so a
// rename in Settings never orphans staff whose records still hold the old text.
const legacyDivisionAliases = {
  "Environmental Monitoring and Enforcement Division": "EMED",
  "Office of the Regional Director": "ORD",
  "Finance and Administrative Division": "FAD",
  "Clearance and Permitting Division": "CPD",
  // The employee records say "Specialized Team" while divisionMap keys this
  // group "Specialized Units"; without this line its staff fall out of every
  // count on the chart.
  "Specialized Team": "Specialized Units",
};

/**
 * The org chart is derived, not stored: an employee record has a division and a
 * section but no link to a supervisor. The tree is therefore
 *   Regional Director → Division → Section/Unit → staff,
 * using the division/section grouping that already drives this panel. Names and
 * designations come from Settings > Organizational Chart; when a chief name is
 * left blank there, the configured employee ID resolves it from the records.
 */
const RD_RE = /regional director/i;
const findRegionalDirector = (employees) =>
  employees.find(
    (e) => RD_RE.test(e.position || "") || RD_RE.test(e.designation || "")
  ) || null;

/** Surname-first records read better as a plain name on a small node. */
const shortName = (full) => {
  if (!full) return "";
  const s = String(full).trim();
  return s.length > 34 ? `${s.slice(0, 33)}…` : s;
};

const EmployeesPerSectionTable = ({
  loadingEmployees,
  employeesPerSection = [],
  employees = [],
}) => {
  const [isModalVisible, setIsModalVisible] = useState(false);
  const [selectedSection, setSelectedSection] = useState(null);
  const [selectedDivision, setSelectedDivision] = useState(null);
  const [org, setOrg] = useState(DEFAULT_ORG);

  // Names/designations are administrator-configurable. One small read; the
  // chart falls back to DEFAULT_ORG if the endpoint is unavailable.
  useEffect(() => {
    let mounted = true;
    axiosInstance
      .get("/settings/org-chart")
      .then(({ data }) => {
        const cfg = data?.data;
        if (mounted && cfg?.divisions?.length) setOrg(cfg);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  // code → full division name, and full name → code, both including the legacy
  // aliases still present on employee records.
  const codeByDivisionName = useMemo(() => {
    const map = { ...legacyDivisionAliases };
    org.divisions.forEach((d) => {
      if (d.name) map[d.name] = d.code;
    });
    return map;
  }, [org]);

  const divisionByCode = useMemo(
    () => Object.fromEntries(org.divisions.map((d) => [d.code, d])),
    [org]
  );

  const handleCardClick = (sectionName, divisionName) => {
    setSelectedSection(sectionName);
    setSelectedDivision(divisionName);
    setIsModalVisible(true);
  };

  const handleClose = () => {
    setIsModalVisible(false);
    setSelectedSection(null);
    setSelectedDivision(null);
  };

  // Filter employees for modal
  const filteredEmployees = employees
    .filter((emp) => {
      if (selectedSection === "Other") {
        return (
          codeByDivisionName[emp.division] === selectedDivision &&
          !emp.sectionOrUnit
        );
      }
      if (selectedSection === "Division Chief") {
        const chiefId = divisionByCode[selectedDivision]?.chiefEmpId;
        return !!chiefId && emp.empId === chiefId;
      }
      return emp.sectionOrUnit === selectedSection;
    })
    .sort((a, b) => {
      if (a.empType === "Regular" && b.empType !== "Regular") return -1;
      if (a.empType !== "Regular" && b.empType === "Regular") return 1;
      return 0;
    });

  const columns = [
    { title: "ID", dataIndex: "empId", key: "empId" },
    {
      title: "Name",
      dataIndex: "name",
      key: "name",
      render: (text) => text,
    },
    { title: "Type", dataIndex: "empType", key: "empType" },
    { title: "Division", dataIndex: "division", key: "division" },
  ];

  const derivedRD = findRegionalDirector(employees);
  const configuredRD = org.regionalDirector || {};
  const rdFromEmpId = configuredRD.empId
    ? employees.find((e) => e.empId === configuredRD.empId)
    : null;
  const rdName =
    configuredRD.name || rdFromEmpId?.name || derivedRD?.name || "—";

  /** Renders one branch: the division/unit node plus its section leaves. */
  const renderBranch = (cfg) => {
    const code = cfg.code;
    const sections = divisionMap[code] || [];
    const branchEmployees = employees.filter(
      (emp) => codeByDivisionName[emp.division] === code
    );
    const otherEmployeesCount = branchEmployees.filter(
      (emp) => !emp.sectionOrUnit
    ).length;
    const chiefRecord = cfg.chiefEmpId
      ? employees.find((emp) => emp.empId === cfg.chiefEmpId)
      : null;
    // Configured name wins; otherwise the linked record; ORD falls back to the
    // Regional Director, as it did before this became configurable.
    const chiefLabel =
      cfg.chiefName ||
      chiefRecord?.name ||
      (code === "ORD" ? rdName : "") ||
      "—";
    const sectionsWithOther = [...sections, "Other"];

    return (
      <div className="orgchart__branch" key={code}>
        {/* Connector from the trunk into this branch. */}
        <span className="orgchart__connector" aria-hidden="true" />

        <div
          className={`org-node org-node--division${
            cfg.kind === "unit" ? " org-node--specialized" : ""
          }`}
          title={cfg.name || code}
          onClick={() =>
            chiefRecord ? handleCardClick("Division Chief", code) : undefined
          }
        >
          <div className="org-node__role">{cfg.name || code}</div>
          <div className="org-node__name">{shortName(chiefLabel)}</div>
          <div className="org-node__sub">
            {cfg.chiefDesignation ? `${cfg.chiefDesignation} · ` : ""}
            <TeamOutlined /> {branchEmployees.length}
          </div>
        </div>

        {/* ── Level 3: sections and units ── */}
        <ul className="org-sections">
          {sectionsWithOther.map((section) => {
            const isOther = section === "Other";
            const sec = isOther
              ? { count: otherEmployeesCount }
              : employeesPerSection.find((s) => s.section === section) || {
                  count: 0,
                };

            if (isOther && otherEmployeesCount === 0) return null;
            const color = sectionColorMap[section] || "darkgrey";

            // Who runs this section. Configured in Settings > Organizational
            // Chart; a blank name resolves from the linked employee record the
            // same way a division chief's does. Sections were previously
            // anonymous rows with a headcount, so the chart never said who was
            // accountable for one.
            const chiefCfg = isOther
              ? null
              : (cfg.sectionChiefs || []).find((sc) => sc.section === section);
            const chiefFromId = chiefCfg?.chiefEmpId
              ? employees.find((e) => e.empId === chiefCfg.chiefEmpId)
              : null;
            const sectionChief = chiefCfg
              ? chiefCfg.chiefName || chiefFromId?.name || ""
              : "";

            return (
              <li
                key={section}
                className="org-section"
                style={{ "--sec": color }}
                onClick={() => handleCardClick(section, code)}
                title={
                  sectionChief
                    ? `${section} — ${sectionChief} (${chiefCfg.chiefDesignation || "Section Chief"}) — ${sec.count} personnel`
                    : `${section} — ${sec.count} personnel`
                }
              >
                <span className="org-section__text">
                  <span className="org-section__name">
                    {isOther ? "Unassigned to a unit" : section}
                  </span>
                  {sectionChief ? (
                    <span className="org-section__chief">
                      <UserOutlined /> {shortName(sectionChief)}
                    </span>
                  ) : null}
                </span>
                <span className="org-section__count">{sec.count}</span>
              </li>
            );
          })}
        </ul>
      </div>
    );
  };

  const regularDivisions = org.divisions.filter((d) => d.kind !== "unit");
  const specializedUnits = org.divisions.filter((d) => d.kind === "unit");

  return (
    <>
      <Card
        title={org.title || "EMBR3 Organizational Chart"}
        className="dashboard-card"
        size="small"
      >
        {loadingEmployees ? (
          <Skeleton active paragraph={{ rows: 10 }} />
        ) : (
          <div className="orgchart">
            {/* ── Level 1: the Regional Director ── */}
            <div className="orgchart__root">
              <div
                className="org-node org-node--rd"
                onClick={() =>
                  handleCardClick("Office of the Regional Director", "ORD")
                }
              >
                <div className="org-node__role">
                  {configuredRD.designation || "Regional Director"}
                </div>
                <div className="org-node__name">{shortName(rdName)}</div>
                <div className="org-node__sub">
                  <TeamOutlined /> {employees.length} personnel
                </div>
              </div>
            </div>

            {/* The trunk down to the division row. */}
            <div className="orgchart__trunk" aria-hidden="true" />

            {/* ── Level 2: the divisions and the Specialized Unit, on one row ──
                The unit used to hang below on a second, separately labelled row.
                It reports to the Regional Director exactly as the divisions do,
                so it now sits beside them on the same line; its dashed border
                and its own chief designation still mark it as something other
                than a regular division. */}
            <div className="orgchart__divisions">
              {[...regularDivisions, ...specializedUnits].map(renderBranch)}
            </div>

            <Text type="secondary" className="orgchart__note">
              Reporting lines are derived from each employee&apos;s division and
              section — the records hold no explicit supervisor. Names and
              designations come from Settings &gt; Organizational Chart. Select
              any node to list its personnel.
            </Text>
          </div>
        )}
      </Card>

      {/* Modal */}
      <Modal
        title={`Employees - ${selectedSection || ""}`}
        open={isModalVisible}
        onCancel={handleClose}
        footer={null}
        width={800}
        destroyOnHidden
      >
        <Table
          dataSource={filteredEmployees}
          columns={columns}
          rowKey="empId"
          size="small"
          className="section-employees-table"
          pagination={{ pageSize: 10 }}
        />
      </Modal>
    </>
  );
};

export default EmployeesPerSectionTable;
