import React from "react";
import { Typography, Grid, ConfigProvider, theme } from "antd";
import { Link } from "react-router-dom";
import {
  FileTextOutlined,
  ClockCircleOutlined,
  ArrowRightOutlined,
  SafetyCertificateOutlined,
} from "@ant-design/icons";
import emblogo from "../../assets/emblogo.svg";
import DtrmsVera from "../../components/VeraPlugin/DtrmsVera";
import "./publicrequests.css";

const { Title, Text } = Typography;

const REQUEST_TYPES = [
  {
    to: "/payslip",
    icon: <FileTextOutlined />,
    title: "Payslip Request",
    desc: "A copy of your pay statement for one or more months.",
    color: "#1677ff",
    bg: "rgba(22,119,255,0.07)",
    border: "rgba(22,119,255,0.2)",
  },
  {
    to: "/dtr-employee-request",
    icon: <ClockCircleOutlined />,
    title: "DTR Request",
    desc: "A certified copy of your Daily Time Record for one or more months.",
    color: "#52c41a",
    bg: "rgba(82,196,26,0.07)",
    border: "rgba(82,196,26,0.2)",
  },
];

const PublicRequests = () => {
  const screens = Grid.useBreakpoint();
  const isMobile = !screens.md;

  return (
    <ConfigProvider theme={{ inherit: false, algorithm: theme.defaultAlgorithm }}>
      <div className="pr-root theme-exempt">
        {/* Background decoratives */}
        <div className="pr-bg-circle pr-bg-circle--1" />
        <div className="pr-bg-circle pr-bg-circle--2" />

        <div className="pr-center">
          {/* Header */}
          <div className="pr-header">
            <img src={emblogo} alt="EMB" className="pr-logo" />
            <div>
              <Title level={isMobile ? 4 : 3} className="pr-title">Employee Request Portal</Title>
              <Text className="pr-sub">DENR – Environmental Management Bureau, Region III</Text>
            </div>
          </div>

          <div className="pr-divider" />

          <p className="pr-desc">Select the type of request you would like to submit. Your request will be reviewed and processed by the HR office.</p>

          {/* Request cards */}
          <div className="pr-cards">
            {REQUEST_TYPES.map((rt, i) => (
              <Link key={i} to={rt.to} className="pr-card-link" aria-label={`${rt.title}: ${rt.desc}`}>
                <div className="pr-card" style={{ "--ic": rt.color, "--ib": rt.bg, "--ibr": rt.border }}>
                  <div className="pr-card-icon-wrap">
                    <span className="pr-card-icon">{rt.icon}</span>
                  </div>
                  <div className="pr-card-body">
                    <div className="pr-card-title">{rt.title}</div>
                    <div className="pr-card-desc">{rt.desc}</div>
                  </div>
                  {/* The whole card is the link; the arrow only signals it. A
                      full button here squeezed the description into a narrow
                      column that wrapped onto three lines. */}
                  <span className="pr-card-go" aria-hidden="true">
                    <ArrowRightOutlined />
                  </span>
                </div>
              </Link>
            ))}
          </div>

          <div className="pr-footer-note">
            <SafetyCertificateOutlined /> A one-time code sent to your email confirms every request. For
            assistance, contact the HR/Personnel Unit.
          </div>
        </div>

        {/* VERA on the portal — a narrow, lookup-free assistant that explains
            how to submit a request. See RequestDTRClient for the full posture. */}
        <DtrmsVera variant="public" />
      </div>
    </ConfigProvider>
  );
};

export default PublicRequests;
