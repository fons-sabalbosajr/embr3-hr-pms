import React, { useState, useEffect } from "react";
import "./piechartcomponent.css";
import {
  PieChart,
  Pie,
  Cell,
  Legend,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { Row, Col, Typography, Modal, Table, Tag } from "antd";
import "./piechartcomponent.css";

const { Title } = Typography;

const sectionUnitAcronyms = {
  CPD: {
    "Air and Water Permitting Section": "AIR & WATER",
    "Environmental Impact Assessment Section": "EIA",
    "Chemical and Hazardous Waste Permitting Section": "CHWPS",
  },
  FAD: {
    "Budget Unit": "BUDGET UNIT",
    "Cashier Unit": "CASHIER UNIT",
    "Finance Section": "FINANCE UNIT",
    "Personnel Unit": "PERSONNEL UNIT",
    "Property and General Services Unit": "PGSU",
    "Records Unit": "RECORDS",
  },
  EMED: {
    "Ecological Solid Waste Management Section": "ESWM",
    // Renamed from "Air, Water and ECC Compliance Monitoring and Enforcement
    // Section" (AWECMES), which is what the employee records already say.
    "Water and Air Quality Monitoring Section": "WAQMS",
    "Ambient Monitoring and Technical Services Section": "AMTSS",
    "Chemicals and Hazardous Waste Monitoring Section": "CHWMS",
  },
  ORD: {
    "Environmental Education and Information Unit": "EEIU",
    "Environmental Laboratory Unit": "LABORATORY",
    "Legal Services Unit": "LSU",
    "Manila Bay Unit": "MBU",
    "Planning and Information System Management Unit": "PISMU",
    "Provincial Environmental Management Unit": "PEMU",
  },
  Specialized: {
    "Commission On Audit": "COA",
  },
};

const divisionAcronyms = {
  "Office of the Regional Director": "ORD",
  "Finance and Administrative Division": "FAD",
  "Environmental Monitoring and Enforcement Division": "EMED",
  "Clearance and Permitting Division": "CPD",
};

const sectionColorMap = {
  "Legal Services Unit": "magenta",
  "Ambient Monitoring and Technical Services Section": "volcano",
  "Provincial Environmental Management Unit": "gold",
  "Environmental Laboratory Unit": "lime",
  "Ecological Solid Waste Management Section": "green",
  "Personnel Unit": "cyan",
  "Property and General Services Unit": "blue",
  "Manila Bay Unit": "geekblue",
  "Chemical and Hazardous Waste Permitting Section": "purple",
  "Planning and Information System Management Unit": "red",
  "Commission On Audit": "orange",
  "Records Unit": "lime",
  "Budget Unit": "green",
  "Office of the Regional Director": "cyan",
  "Environmental Education and Information Unit": "blue",
  "Water and Air Quality Monitoring Section": "geekblue",
  "Air and Water Permitting Section": "purple",
  "Cashier Unit": "red",
  "Environmental Impact Assessment Section": "orange",
  "Accounting Unit": "magenta",
  "Chemicals and Hazardous Waste Monitoring Section": "volcano",
  "Finance Section": "gold",
  "N/A": "default",
};

const divisionColorMap = {
  ORD: "cyan",
  EMED: "blue",
  FAD: "geekblue",
  CPD: "purple",
};

/**
 * STABLE CHART COLOURS
 * ====================
 * Slices used to be filled with `colors[index % colors.length]`. Index is a
 * position in an array built from object-key order, so any change in the order
 * employees arrived in — a refetch, a socket update, one new hire — moved a
 * division to a different index and gave it a different colour. Users saw the
 * legend colours "keep changing".
 *
 * A colour is now derived from the slice's NAME, so a division keeps its colour
 * for as long as it is called the same thing. Known divisions and employee types
 * are pinned explicitly; anything unmapped gets a deterministic colour from a
 * hash of its name, which is stable across renders, reloads and machines.
 */
const FIXED_SLICE_COLORS = {
  // Employee types
  Regular: "#1677ff",
  "Contract of Service": "#faad14",
  // Divisions, matching the tag colours used elsewhere on the page
  ORD: "#13c2c2",
  EMED: "#1677ff",
  FAD: "#2f54eb",
  CPD: "#722ed1",
  "N/A": "#8c8c8c",
};

const PALETTE = [
  "#0050b3", "#d46b08", "#52c41a", "#eb2f96",
  "#722ed1", "#faad14", "#13c2c2", "#f5222d",
];

const sliceColor = (name) => {
  const key = String(name ?? "");
  if (FIXED_SLICE_COLORS[key]) return FIXED_SLICE_COLORS[key];
  // djb2-style hash: same name, same colour, every time.
  let h = 5381;
  for (let i = 0; i < key.length; i++) h = ((h << 5) + h + key.charCodeAt(i)) | 0;
  return PALETTE[Math.abs(h) % PALETTE.length];
};

const getSectionAcronym = (sectionName) => {
  for (const division in sectionUnitAcronyms) {
    if (sectionUnitAcronyms[division][sectionName]) {
      return sectionUnitAcronyms[division][sectionName];
    }
  }
  return sectionName || "N/A";
};

const getDivisionAcronym = (sectionName) => {
  for (const division in sectionUnitAcronyms) {
    if (sectionUnitAcronyms[division][sectionName]) {
      return divisionAcronyms[division] || division;
    }
  }
  return "N/A";
};

const divisionShortNames = {
  "Environmental Monitoring and Enforcement Division": "EMED",
  "Office of the Regional Director": "ORD",
  "Finance and Administrative Division": "FAD",
  "Clearance and Permitting Division": "CPD",
};

const shortDivisionNames = {
  EMED: "Environmental Monitoring and Enforcement Division",
  ORD: "Office of the Regional Director",
  FAD: "Finance and Administrative Division",
  CPD: "Clearance and Permitting Division",
};

// The `colors` prop is gone: colours are resolved from the slice NAME by
// sliceColor() above, so a caller can no longer hand in a palette whose order
// silently decides which division is which colour.
const PieChartComponent = ({ data, employees = [] }) => {
  const [isModalVisible, setIsModalVisible] = useState(false);
  const [selectedDivision, setSelectedDivision] = useState(null);
  const [vw, setVw] = useState(
    typeof window !== "undefined" ? window.innerWidth : 0
  );

  useEffect(() => {
    const onResize = () => setVw(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const isTablet = vw >= 768 && vw <= 1080;

  const renderPieLabel = ({ name, percent, cx, cy, midAngle, outerRadius }) => {
    const RAD = Math.PI / 180;
    const r = outerRadius + 10;
    const x = cx + r * Math.cos(-midAngle * RAD);
    const y = cy + r * Math.sin(-midAngle * RAD);
    const label = `${name}: ${(percent * 100).toFixed(0)}%`;
    return (
      <text
        className="pie-label"
        x={x}
        y={y}
        fill="#666"
        textAnchor={x > cx ? "start" : "end"}
        dominantBaseline="central"
      >
        {label}
      </text>
    );
  };

  const handlePieClick = (entry) => {
    setSelectedDivision(entry.name);
    setIsModalVisible(true);
  };

  const handleClose = () => {
    setIsModalVisible(false);
    setSelectedDivision(null);
  };

  const pieData = [
    { name: "Regular", value: data.Regular || 0 },
    { name: "Contract of Service", value: data.COS || 0 },
  ];

  const employeesByDivision = employees.reduce((acc, employee) => {
    const division = employee.division || "N/A";
    const shortName = divisionShortNames[division] || division;
    acc[shortName] = (acc[shortName] || 0) + 1;
    return acc;
  }, {});

  // Sorted by NAME, not by whatever order the employee list produced. Object key
  // order follows insertion, so re-fetching employees could reorder these slices
  // — which, combined with index-based colouring below, is why the legend
  // colours appeared to change on their own between refreshes.
  const divisionData = Object.entries(employeesByDivision)
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const filteredEmployees = employees.filter((emp) => {
    const fullDivisionName = shortDivisionNames[selectedDivision];
    return emp.division === fullDivisionName;
  });

  const columns = [
    { title: "ID", dataIndex: "empId", key: "empId" },
    { title: "Name", dataIndex: "name", key: "name" },
    { title: "Type", dataIndex: "empType", key: "empType" },
    {
      title: "Section/Unit",
      key: "sectionOrUnit",
      render: (text, record) => {
        if (record.sectionOrUnit) {
          return (
            <Tag color={sectionColorMap[record.sectionOrUnit] || "default"}>
              {`${getSectionAcronym(
                record.sectionOrUnit
              )} (${getDivisionAcronym(record.sectionOrUnit)})`}
            </Tag>
          );
        }
        const divisionAcronym =
          divisionShortNames[record.division] || record.division;
        return (
          <Tag color={divisionColorMap[divisionAcronym] || "default"}>
            {divisionAcronym}
          </Tag>
        );
      },
      sorter: (a, b) => {
        const sectionA = a.sectionOrUnit || a.division;
        const sectionB = b.sectionOrUnit || b.division;
        return sectionA.localeCompare(sectionB);
      },
      defaultSortOrder: "ascend",
    },
  ];

  return (
    <>
      <Row gutter={[16, 16]}>
        <Col xs={24} md={12}>
          <Title level={5} className="piechart-title">
            Employee Type Distribution
          </Title>
          <ResponsiveContainer width="100%" height={300}>
            <PieChart>
              <Pie
                data={pieData}
                dataKey="value"
                nameKey="name"
                cx="50%"
                cy="50%"
                outerRadius={isTablet ? 65 : 100}
                label={renderPieLabel}
              >
                {pieData.map((entry) => (
                  // Keyed and coloured by NAME, so neither a re-render nor a
                  // reordered data array can hand a colour to a different slice.
                  <Cell key={entry.name} fill={sliceColor(entry.name)} />
                ))}
              </Pie>
              <Tooltip className="pie-tooltip" />
              <Legend className="pie-legend" iconSize={isTablet ? 8 : 10} />
            </PieChart>
          </ResponsiveContainer>
        </Col>
        <Col xs={24} md={12}>
          <Title level={5} className="piechart-title">
            Employees per Division
          </Title>
          <ResponsiveContainer width="100%" height={300}>
            <PieChart>
              <Pie
                data={divisionData}
                dataKey="value"
                nameKey="name"
                cx="50%"
                cy="50%"
                outerRadius={isTablet ? 65 : 100}
                label={renderPieLabel}
                onClick={handlePieClick}
              >
                {divisionData.map((entry) => (
                  <Cell
                    key={entry.name}
                    fill={sliceColor(entry.name)}
                    style={{ cursor: "pointer" }}
                  />
                ))}
              </Pie>
              <Tooltip className="pie-tooltip" />
              <Legend className="pie-legend" iconSize={isTablet ? 8 : 10} />
            </PieChart>
          </ResponsiveContainer>
        </Col>
      </Row>
      <Modal
        title={`Employees - ${selectedDivision || ""}`}
        open={isModalVisible}
        onCancel={handleClose}
        footer={null}
        className="pie-modal"
        width={isTablet ? 900 : 1100}
      >
        <Table
          dataSource={filteredEmployees}
          columns={columns}
          rowKey="empId"
          size="small"
          pagination={{ pageSize: 10 }}
        />
      </Modal>
    </>
  );
};

export default PieChartComponent;
