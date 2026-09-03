import React, { useMemo, useState } from "react";
import {
  Modal,
  Table,
  Tag,
  Input,
  Segmented,
  Button,
  Space,
  Typography,
  Badge,
  Empty,
  Tooltip,
} from "antd";
import {
  BellOutlined,
  FileTextOutlined,
  FieldTimeOutlined,
  CalendarOutlined,
  CheckOutlined,
  SearchOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";

const { Text } = Typography;

/**
 * Corporate-styled modal that lists every notification (payslip + DTR requests
 * and developer notices) with search, type/status filters and a per-row view
 * action. It reuses the same raw arrays the bell popover renders so the two
 * stay in sync without a second network round-trip.
 */
const typeMeta = {
  PayslipRequest: {
    label: "Payslip",
    color: "blue",
    icon: <FileTextOutlined style={{ color: "#1677ff" }} />,
  },
  DTRRequest: {
    label: "DTR",
    color: "green",
    icon: <FieldTimeOutlined style={{ color: "#52c41a" }} />,
  },
  default: {
    label: "Notice",
    color: "default",
    icon: <BellOutlined style={{ color: "#8c8c8c" }} />,
  },
};

const NotificationsListModal = ({
  open,
  onClose,
  notifications = [],
  devNotifications = [],
  loading = false,
  onMarkAllRead,
  onView,
  canManage = false,
}) => {
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("All");
  const [statusFilter, setStatusFilter] = useState("All");

  const merged = useMemo(() => {
    const visibleDev = devNotifications
      .filter((d) => !d.hidden)
      .map((d) => ({
        ...d,
        title: d.dataVisible === false ? "[hidden]" : d.title,
        body: d.dataVisible === false ? "[hidden]" : d.body,
      }));
    const list = [...visibleDev, ...notifications.filter((n) => !n.hidden)];
    return list.sort((a, b) => {
      if ((a.read ? 1 : 0) !== (b.read ? 1 : 0)) {
        return (a.read ? 1 : 0) - (b.read ? 1 : 0);
      }
      const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return tb - ta;
    });
  }, [notifications, devNotifications]);

  const unreadCount = useMemo(
    () => merged.filter((n) => !n.read).length,
    [merged]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return merged.filter((n) => {
      if (typeFilter !== "All") {
        const label = (typeMeta[n.type] || typeMeta.default).label;
        if (label !== typeFilter) return false;
      }
      if (statusFilter === "Unread" && n.read) return false;
      if (statusFilter === "Read" && !n.read) return false;
      if (!q) return true;
      const haystack = [
        n.employeeId,
        n.employeeName,
        n.title,
        n.body,
        n.period,
        (typeMeta[n.type] || typeMeta.default).label,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [merged, search, typeFilter, statusFilter]);

  const columns = [
    {
      title: "Type",
      dataIndex: "type",
      key: "type",
      width: 110,
      render: (type) => {
        const meta = typeMeta[type] || typeMeta.default;
        return (
          <Tag color={meta.color} icon={meta.icon} style={{ marginInlineEnd: 0 }}>
            {meta.label}
          </Tag>
        );
      },
    },
    {
      title: "Subject",
      key: "subject",
      render: (_, n) => (
        <div style={{ minWidth: 0 }}>
          <Text strong style={{ fontSize: 13 }}>
            {n.employeeId || n.title || "Notification"}
          </Text>
          {n.employeeName && (
            <Text
              type="secondary"
              style={{ display: "block", fontSize: 12 }}
            >
              {n.employeeName}
            </Text>
          )}
          {n.body && n.type !== "PayslipRequest" && (
            <Text type="secondary" style={{ display: "block", fontSize: 12 }}>
              {n.body}
            </Text>
          )}
        </div>
      ),
    },
    {
      title: "Period",
      dataIndex: "period",
      key: "period",
      width: 160,
      render: (period) =>
        period ? (
          <Space size={4}>
            <CalendarOutlined style={{ fontSize: 12, color: "#8c8c8c" }} />
            <Text style={{ fontSize: 12 }}>{period}</Text>
          </Space>
        ) : (
          <Text type="secondary">—</Text>
        ),
    },
    {
      title: "Status",
      dataIndex: "read",
      key: "read",
      width: 100,
      render: (read) =>
        read ? (
          <Tag color="default">Read</Tag>
        ) : (
          <Tag color="volcano">Unread</Tag>
        ),
    },
    {
      title: "Received",
      dataIndex: "createdAt",
      key: "createdAt",
      width: 170,
      render: (date) =>
        date ? (
          <Tooltip title={dayjs(date).format("dddd, MMM D, YYYY h:mm A")}>
            <Text style={{ fontSize: 12 }}>
              {dayjs(date).format("MMM D, YYYY h:mm A")}
            </Text>
          </Tooltip>
        ) : (
          "—"
        ),
    },
    {
      title: "",
      key: "action",
      width: 80,
      align: "right",
      render: (_, n) =>
        onView ? (
          <Button type="link" size="small" onClick={() => onView(n)}>
            View
          </Button>
        ) : null,
    },
  ];

  return (
    <Modal
      open={open}
      onCancel={onClose}
      width={920}
      footer={null}
      title={
        <Space size={10} align="center">
          <Badge count={unreadCount} size="small" offset={[2, -2]}>
            <BellOutlined style={{ fontSize: 18, color: "#1677ff" }} />
          </Badge>
          <span>Notifications</span>
          <Text type="secondary" style={{ fontSize: 13, fontWeight: 400 }}>
            {merged.length} total · {unreadCount} unread
          </Text>
        </Space>
      }
    >
      <div
        style={{
          display: "flex",
          gap: 12,
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          margin: "4px 0 16px",
        }}
      >
        <Space wrap>
          <Input
            allowClear
            prefix={<SearchOutlined style={{ color: "#bfbfbf" }} />}
            placeholder="Search employee, subject or period"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ width: 280 }}
          />
          <Segmented
            value={typeFilter}
            onChange={setTypeFilter}
            options={["All", "Payslip", "DTR", "Notice"]}
          />
          <Segmented
            value={statusFilter}
            onChange={setStatusFilter}
            options={["All", "Unread", "Read"]}
          />
        </Space>
        {canManage && unreadCount > 0 && onMarkAllRead && (
          <Button icon={<CheckOutlined />} onClick={onMarkAllRead}>
            Mark all as read
          </Button>
        )}
      </div>

      <Table
        className="compact-table"
        size="small"
        rowKey={(n) => n.id || n._id || `${n.type}-${n.createdAt}`}
        loading={loading}
        dataSource={filtered}
        columns={columns}
        rowClassName={(n) => (n.read ? "" : "notif-row-unread")}
        locale={{
          emptyText: (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="No notifications"
            />
          ),
        }}
        pagination={{
          pageSize: 10,
          showSizeChanger: true,
          pageSizeOptions: [10, 20, 50],
          showTotal: (total, range) => `${range[0]}-${range[1]} of ${total}`,
        }}
        scroll={{ x: 720 }}
      />
    </Modal>
  );
};

export default NotificationsListModal;
