import React, { useState, useEffect, useMemo, useCallback } from "react";
import {
  Badge,
  Avatar,
  Card,
  Switch,
  Typography,
  Table,
  Modal,
  Button,
  Collapse,
  List,
  Tag,
  Radio,
  Space,
  Descriptions,
  Tooltip,
  theme,
  Tabs,
  Input,
  Select,
  DatePicker,
  Checkbox,
  Alert,
} from "antd";
import {
  CheckCircleOutlined,
  CloseCircleOutlined,
  DashboardOutlined,
  SettingOutlined,
  DollarOutlined,
  TeamOutlined,
  EditOutlined,
  ClockCircleOutlined,
  ReadOutlined,
  MessageOutlined,
  SaveOutlined,
  SafetyOutlined,
  UserOutlined,
  MailOutlined,
  IdcardOutlined,
  ToolOutlined,
  WarningOutlined,
  SearchOutlined,
  CheckOutlined,
  StopOutlined,
  DeleteOutlined,
  ReloadOutlined,
  UserAddOutlined,
  UserDeleteOutlined,
} from "@ant-design/icons";
import axiosInstance from "../../../api/axiosInstance";
import useAuth from "../../../hooks/useAuth";
import { swalSuccess, swalError, swalConfirm } from "../../../utils/swalHelper";
import UserAvatar from "../../common/UserAvatar";
import dayjs from "dayjs";

const { Title, Text } = Typography;
const { Panel } = Collapse;

const groupIcons = {
  general: <SettingOutlined />,
  employees: <TeamOutlined />,
  dtrPayroll: <ClockCircleOutlined />,
  trainings: <ReadOutlined />,
  messaging: <MessageOutlined />,
  danger: <WarningOutlined />,
};

const permIcons = {
  canViewDashboard: <DashboardOutlined />,
  canAccessSettings: <SettingOutlined />,
  showSalaryAmounts: <DollarOutlined />,
  canViewEmployees: <TeamOutlined />,
  canEditEmployees: <EditOutlined />,
  canViewDTR: <ClockCircleOutlined />,
  canProcessDTR: <ToolOutlined />,
  canViewPayroll: <DollarOutlined />,
  canProcessPayroll: <SaveOutlined />,
  canApproveAttendanceExemptions: <SafetyOutlined />,
  canViewTrainings: <ReadOutlined />,
  canEditTrainings: <EditOutlined />,
  canChangeDeductions: <SettingOutlined />,
  canPerformBackup: <SaveOutlined />,
  canManipulateBiometrics: <ToolOutlined />,
  canViewMessages: <MessageOutlined />,
  canManageMessages: <MessageOutlined />,
  isAdmin: <SafetyOutlined />,
  canManageUsers: <SafetyOutlined />,
  canAccessDeveloper: <ToolOutlined />,
  canSeeDev: <ToolOutlined />,
};

const StatusTag = ({ enabled }) => (
  <Tag
    icon={enabled ? <CheckCircleOutlined /> : <CloseCircleOutlined />}
    color={enabled ? "green" : "default"}
    style={{ marginInlineEnd: 0 }}
  >
    {enabled ? "Enabled" : "Disabled"}
  </Tag>
);

// Permission config for clean mapping
const accessGroups = [
  {
    key: "general",
    title: "General Access",
    permissions: [
      {
        key: "canViewDashboard",
        label: "Can View Dashboard",
        description: "Allows user to view the system dashboard with analytics.",
      },
      {
        key: "canAccessSettings",
        label: "Can Access Settings",
        description:
          "Allows user to configure system settings and preferences.",
      },
      {
        key: "showSalaryAmounts",
        label: "Show Salary Amounts",
        description: "Allows user to view sensitive salary details in payroll.",
      },
    ],
  },
  {
    key: "employees",
    title: "Employee Management",
    permissions: [
      {
        key: "canViewEmployees",
        label: "Can View Employees",
        description: "Allows user to view employee records.",
      },
      {
        key: "canEditEmployees",
        label: "Can Edit Employees",
        description: "Allows user to modify employee records.",
      },
    ],
  },
  {
    key: "dtrPayroll",
    title: "DTR & Payroll",
    permissions: [
      {
        key: "canViewDTR",
        label: "Can View DTR",
        description: "Allows user to view daily time records.",
      },
      {
        key: "canProcessDTR",
        label: "Can Process DTR",
        description: "Allows user to generate or process daily time records.",
      },
      {
        key: "canViewPayroll",
        label: "Can View Payroll",
        description: "Allows user to view payroll data.",
      },
      {
        key: "canProcessPayroll",
        label: "Can Process Payroll",
        description: "Allows user to process payroll runs.",
      },
      {
        key: "canApproveAttendanceExemptions",
        label: "Can Approve Attendance Exemptions",
        description:
          "Designated HR approver: grants or revokes an employee's HR-approved late/undertime exemption. Not covered by the admin bypass, and nobody can set it on their own record.",
      },
    ],
  },
  {
    key: "trainings",
    title: "Trainings & Others",
    permissions: [
      {
        key: "canViewTrainings",
        label: "Can View Trainings",
        description: "Allows user to view training schedules and records.",
      },
      {
        key: "canEditTrainings",
        label: "Can Edit Trainings",
        description: "Allows user to create or modify trainings.",
      },
      {
        key: "canChangeDeductions",
        label: "Can Change Deductions",
        description: "Allows user to configure deductions.",
      },
      {
        key: "canPerformBackup",
        label: "Can Perform Backup",
        description: "Allows user to perform database backups.",
      },
      {
        key: "canManipulateBiometrics",
        label: "Can Edit Time Records",
        description: "Allows user to add, edit, or delete biometrics time records in employee reports.",
      },
    ],
  },
  {
    key: "messaging",
    title: "Messaging",
    permissions: [
      {
        key: "canViewMessages",
        label: "Can View Messages",
        description:
          "Allows user to view real-time DTR messages in the popover.",
      },
      {
        key: "canManageMessages",
        label: "Can Manage Messages",
        description: "Allows user to mark messages as read in the popover.",
      },
    ],
  },
];

// Danger Zone Config
const dangerZone = {
  key: "danger",
  title: "Navigation & Security Hierarchy (Danger Zone)",
  permissions: [
    {
      key: "isAdmin",
      label: "Administrator Access",
      description: "Full admin privileges for this user.",
    },
    {
      key: "canManageUsers",
      label: "Can Manage Users",
      description: "Allows user to create, update, and remove user accounts.",
    },
    {
      key: "canAccessDeveloper",
      label: "Can Access Developer Settings",
      description:
        "Allows user to manage developer settings and other system data.",
    },
    {
      key: "canSeeDev",
      label: "Developer Access (legacy flag)",
      description: "Alternate flag for developer access (can be used by older clients).",
    },
  ],
};

// ═══════════════════════════════════════════════════════════════════════
// Main Component
// ═══════════════════════════════════════════════════════════════════════

const UserAccess = () => {
  const { user: currentUser, updateCurrentUser } = useAuth();
  const { token: themeToken } = theme.useToken();
  const [activeTab, setActiveTab] = useState("accounts");

  const isDeveloper = currentUser?.userType === "developer";
  // Same rule the server applies to POST /users/:userId/remove.
  const canRemoveAccounts = Boolean(
    isDeveloper || currentUser?.canAccessDeveloper || currentUser?.canSeeDev
  );

  // ── Current accounts state ───────────────────────────────────────
  const [users, setUsers] = useState([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [isModalVisible, setIsModalVisible] = useState(false);
  const [selectedUser, setSelectedUser] = useState(null);
  const [userSearch, setUserSearch] = useState("");

  // ── Signup requests state ────────────────────────────────────────
  const [signups, setSignups] = useState([]);
  const [loadingSignups, setLoadingSignups] = useState(false);
  const [signupFilter, setSignupFilter] = useState("pending");
  const [signupSearch, setSignupSearch] = useState("");
  const [rejectModalVisible, setRejectModalVisible] = useState(false);
  const [rejectTarget, setRejectTarget] = useState(null);
  const [rejectReason, setRejectReason] = useState("");

  // ── Remove account (resigned HR user) state ─────────────────────
  const [removeTarget, setRemoveTarget] = useState(null);
  const [removeCandidates, setRemoveCandidates] = useState([]);
  const [removeMatchLoading, setRemoveMatchLoading] = useState(false);
  const [removeEmployeeId, setRemoveEmployeeId] = useState(null);
  const [removeNoEmployee, setRemoveNoEmployee] = useState(false);
  const [removeDate, setRemoveDate] = useState(dayjs());
  const [removeReason, setRemoveReason] = useState("Resigned");
  const [removeConfirm, setRemoveConfirm] = useState("");
  const [removing, setRemoving] = useState(false);
  const [employeeSearchResults, setEmployeeSearchResults] = useState([]);
  const [employeeSearching, setEmployeeSearching] = useState(false);

  // ── Fetch current accounts ──────────────────────────────────────
  const fetchUsers = useCallback(async () => {
    setLoadingUsers(true);
    try {
      const response = await axiosInstance.get("/users");
      if (response.data.success) {
        // Show all verified users in the Current Accounts tab
        setUsers(
          (response.data.data || []).filter(
            (u) => u.isVerified !== false
          )
        );
      }
    } catch (error) {
      swalError("Failed to fetch users");
    } finally {
      setLoadingUsers(false);
    }
  }, []);

  // ── Fetch signup requests ───────────────────────────────────────
  const fetchSignups = useCallback(async () => {
    setLoadingSignups(true);
    try {
      const response = await axiosInstance.get(`/users/signups?status=${signupFilter}`);
      if (response.data.success) {
        setSignups(response.data.data || []);
      }
    } catch (error) {
      swalError("Failed to fetch signup requests");
    } finally {
      setLoadingSignups(false);
    }
  }, [signupFilter]);

  useEffect(() => {
    fetchUsers();
  }, [fetchUsers]);

  useEffect(() => {
    fetchSignups();
  }, [fetchSignups]);

  // ── Access management handlers ──────────────────────────────────
  const handleToggle = async (userId, key, value) => {
    try {
      const response = await axiosInstance.put(`/users/${userId}/access`, {
        [key]: value,
      });
      if (response.data.success) {
        const updatedUser = response.data.data;
        setUsers((prev) =>
          prev.map((u) => (u._id === userId ? updatedUser : u))
        );
        setSelectedUser(updatedUser);
        if (currentUser._id === userId) {
          updateCurrentUser(updatedUser);
        }
        swalSuccess("Updated successfully.");
      } else {
        swalError(response.data.message || "Failed to update user access");
      }
    } catch (error) {
      swalError("Failed to update user access");
    }
  };

  const showModal = (user) => {
    setSelectedUser(user);
    setIsModalVisible(true);
  };

  const handleCancel = () => {
    setIsModalVisible(false);
    setSelectedUser(null);
  };

  // ── Signup approval handlers ────────────────────────────────────
  const handleApprove = async (userId) => {
    try {
      const res = await axiosInstance.put(`/users/${userId}/approve`);
      if (res.data.success) {
        swalSuccess(res.data.message || "User approved");
        fetchSignups();
        fetchUsers();
      }
    } catch (error) {
      swalError("Failed to approve user");
    }
  };

  const handleRejectClick = (user) => {
    setRejectTarget(user);
    setRejectReason("");
    setRejectModalVisible(true);
  };

  const handleRejectConfirm = async () => {
    if (!rejectTarget) return;
    try {
      const res = await axiosInstance.put(`/users/${rejectTarget._id}/reject`, {
        reason: rejectReason,
      });
      if (res.data.success) {
        swalSuccess("User rejected");
        setRejectModalVisible(false);
        setRejectTarget(null);
        fetchSignups();
      }
    } catch (error) {
      swalError("Failed to reject user");
    }
  };

  const handleDeleteUser = async (userId) => {
    try {
      const res = await axiosInstance.delete(`/users/${userId}`);
      if (res.data.success) {
        swalSuccess("User deleted");
        fetchSignups();
        fetchUsers();
      }
    } catch (error) {
      swalError("Failed to delete user");
    }
  };

  // ── Remove account handlers ─────────────────────────────────────
  const openRemoveModal = async (u) => {
    setRemoveTarget(u);
    setRemoveCandidates([]);
    setRemoveEmployeeId(null);
    setRemoveNoEmployee(false);
    setRemoveDate(dayjs());
    setRemoveReason("Resigned");
    setRemoveConfirm("");
    setEmployeeSearchResults([]);
    setRemoveMatchLoading(true);
    try {
      const res = await axiosInstance.get(`/users/${u._id}/employee-match`);
      const rows = Array.isArray(res.data?.data) ? res.data.data : [];
      setRemoveCandidates(rows);
      if (rows.length > 0) setRemoveEmployeeId(rows[0]._id);
    } catch (_) {
      // The developer can still search for the record by hand.
    } finally {
      setRemoveMatchLoading(false);
    }
  };

  const closeRemoveModal = () => {
    if (removing) return;
    setRemoveTarget(null);
  };

  const searchEmployees = useMemo(() => {
    let timer;
    return (q) => {
      clearTimeout(timer);
      const query = String(q || "").trim();
      if (query.length < 2) {
        setEmployeeSearchResults([]);
        return;
      }
      timer = setTimeout(async () => {
        setEmployeeSearching(true);
        try {
          const res = await axiosInstance.get("/employees/lookup", {
            params: { q: query, limit: 20 },
          });
          setEmployeeSearchResults(Array.isArray(res.data?.data) ? res.data.data : []);
        } catch (_) {
          setEmployeeSearchResults([]);
        } finally {
          setEmployeeSearching(false);
        }
      }, 300);
    };
  }, []);

  const employeeOptions = useMemo(() => {
    const seen = new Set();
    const opts = [];
    [...removeCandidates, ...employeeSearchResults].forEach((e) => {
      const id = String(e._id);
      if (seen.has(id)) return;
      seen.add(id);
      const hint = e.matchedBy ? ` · suggested (matched by ${e.matchedBy})` : "";
      const resigned = e.isResigned ? " · already resigned" : "";
      opts.push({
        value: id,
        label: `${e.name || "-"} (${e.empId || "no Emp ID"})${hint}${resigned}`,
      });
    });
    return opts;
  }, [removeCandidates, employeeSearchResults]);

  const canSubmitRemove = Boolean(
    removeTarget &&
      removeConfirm.trim() === String(removeTarget.username || "") &&
      (removeEmployeeId || removeNoEmployee) &&
      !removing
  );

  const handleRemoveAccount = async () => {
    if (!canSubmitRemove) return;
    setRemoving(true);
    try {
      const res = await axiosInstance.post(`/users/${removeTarget._id}/remove`, {
        confirm: removeConfirm.trim(),
        employeeId: removeNoEmployee ? undefined : removeEmployeeId,
        noEmployeeRecord: removeNoEmployee || undefined,
        resignedAt: removeDate ? removeDate.format("YYYY-MM-DD") : undefined,
        reason: removeReason,
      });
      if (res.data?.success) {
        setUsers((prev) => prev.filter((u) => u._id !== removeTarget._id));
        if (selectedUser?._id === removeTarget._id) {
          setIsModalVisible(false);
          setSelectedUser(null);
        }
        setRemoveTarget(null);
        swalSuccess(res.data.message || "Account removed");
      } else {
        swalError(res.data?.message || "Failed to remove the account");
      }
    } catch (error) {
      swalError(error?.response?.data?.message || "Failed to remove the account");
    } finally {
      setRemoving(false);
    }
  };

  // ── Table helpers ───────────────────────────────────────────────
  const tableAccessIcons = useMemo(
    () => [
      { key: "isAdmin", label: "Admin", icon: <SafetyOutlined /> },
      { key: "canManageUsers", label: "Manage Users", icon: <SafetyOutlined /> },
      { key: "canAccessSettings", label: "Settings", icon: <SettingOutlined /> },
      { key: "canProcessDTR", label: "Process DTR", icon: <ClockCircleOutlined /> },
      { key: "canProcessPayroll", label: "Process Payroll", icon: <DollarOutlined /> },
      { key: "canPerformBackup", label: "Backup", icon: <SaveOutlined /> },
      { key: "canAccessDeveloper", label: "Developer", icon: <ToolOutlined /> },
    ],
    []
  );

  const renderAccessIcons = (u) => (
    <Space size={10} wrap>
      {tableAccessIcons.map((a) => {
        const enabled = Boolean(u?.[a.key]);
        const iconStyle = {
          color: enabled ? themeToken.colorSuccess : themeToken.colorTextTertiary,
          fontSize: 16,
          lineHeight: 1,
        };
        return (
          <Tooltip key={a.key} title={`${a.label}: ${enabled ? "Enabled" : "Disabled"}`}>
            <Badge status={enabled ? "success" : "default"}>
              <span style={{ display: "inline-flex", alignItems: "center", ...iconStyle }}>
                {a.icon}
              </span>
            </Badge>
          </Tooltip>
        );
      })}
    </Space>
  );

  // ── Filtered users ──────────────────────────────────────────────
  const filteredUsers = useMemo(() => {
    if (!userSearch.trim()) return users;
    const q = userSearch.trim().toLowerCase();
    return users.filter(
      (u) =>
        (u.name || "").toLowerCase().includes(q) ||
        (u.username || "").toLowerCase().includes(q) ||
        (u.email || "").toLowerCase().includes(q)
    );
  }, [users, userSearch]);

  const filteredSignups = useMemo(() => {
    if (!signupSearch.trim()) return signups;
    const q = signupSearch.trim().toLowerCase();
    return signups.filter(
      (u) =>
        (u.name || "").toLowerCase().includes(q) ||
        (u.username || "").toLowerCase().includes(q) ||
        (u.email || "").toLowerCase().includes(q)
    );
  }, [signups, signupSearch]);

  const pendingCount = useMemo(
    () => signups.filter((s) => (s.approvalStatus || "pending") === "pending").length,
    [signups]
  );

  // ═══════════════════════════════════════════════════════════════
  // TAB 1: Current Accounts
  // ═══════════════════════════════════════════════════════════════

  const userColumns = [
    {
      title: "User",
      key: "user",
      render: (_, record) => (
        <Space size={10} align="center">
          <UserAvatar
            src={record.avatarUrl}
            name={record.name}
            size={32}
            style={{ flex: "none" }}
          />
          <div style={{ lineHeight: 1.2 }}>
            <div style={{ fontWeight: 600 }}>{record.name || "-"}</div>
            <div style={{ fontSize: 12, opacity: 0.75 }}>
              {record.username ? `@${record.username}` : ""}
              {record.email ? (record.username ? " • " : "") + record.email : ""}
            </div>
          </div>
        </Space>
      ),
    },
    {
      title: "Role",
      dataIndex: "userType",
      key: "userType",
      width: 140,
      render: (v) => {
        const role = v || "guest";
        const colorMap = {
          developer: "purple",
          administrator: "gold",
          "co-admin": "blue",
          guest: "default",
        };
        return (
          <Tag icon={<SafetyOutlined />} color={colorMap[role] || "default"} style={{ textTransform: "capitalize" }}>
            {role}
          </Tag>
        );
      },
    },
    {
      title: "Access",
      key: "access",
      render: (_, record) => renderAccessIcons(record),
    },
    {
      title: "Actions",
      key: "actions",
      width: canRemoveAccounts ? 250 : 160,
      render: (_, record) => (
        <Space size={4}>
          <Button type="primary" icon={<SafetyOutlined />} onClick={() => showModal(record)} size="small">
            Manage Access
          </Button>
          {canRemoveAccounts && record._id !== currentUser?._id && (
            <Tooltip title="Remove this account (resigned HR user). Logs are kept; the employee record moves to Resigned Employees.">
              <Button
                size="small"
                danger
                icon={<UserDeleteOutlined />}
                onClick={() => openRemoveModal(record)}
              >
                Remove
              </Button>
            </Tooltip>
          )}
        </Space>
      ),
    },
  ];

  const renderPermItem = (perm) => {
    const enabled = Boolean(selectedUser?.[perm.key]);
    const icon = permIcons[perm.key] || <SettingOutlined />;

    return (
      <List.Item
        actions={[
          <Badge
            key={`${perm.key}-badge`}
            status={enabled ? "success" : "default"}
            text={<StatusTag enabled={enabled} />}
          />,
          <Switch
            key={`${perm.key}-switch`}
            checked={enabled}
            onChange={(val) => handleToggle(selectedUser._id, perm.key, val)}
          />,
        ]}
      >
        <List.Item.Meta
          avatar={<Avatar shape="square" size={28} icon={icon} />}
          title={perm.label}
          description={perm.description}
        />
      </List.Item>
    );
  };

  const allPermissionKeys = useMemo(() => {
    const keys = [];
    (accessGroups || []).forEach((g) => {
      (g.permissions || []).forEach((p) => keys.push(p.key));
    });
    (dangerZone.permissions || []).forEach((p) => keys.push(p.key));
    return Array.from(new Set(keys));
  }, []);

  const accessSummary = useMemo(() => {
    const total = allPermissionKeys.length;
    const enabled = allPermissionKeys.reduce((acc, k) => acc + (selectedUser?.[k] ? 1 : 0), 0);
    return { enabled, total };
  }, [allPermissionKeys, selectedUser]);

  const renderCurrentAccountsTab = () => (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, flexWrap: "wrap", gap: 8 }}>
        <Input
          size="small"
          placeholder="Search users..."
          prefix={<SearchOutlined />}
          value={userSearch}
          onChange={(e) => setUserSearch(e.target.value)}
          allowClear
          style={{ width: 240 }}
        />
        <Space size={8}>
          <Text type="secondary" style={{ fontSize: 12 }}>{filteredUsers.length} accounts</Text>
          <Button size="small" icon={<ReloadOutlined />} onClick={fetchUsers} loading={loadingUsers}>
            Refresh
          </Button>
        </Space>
      </div>

      <Table
        dataSource={filteredUsers}
        columns={userColumns}
        rowKey="_id"
        size="small"
        bordered
        loading={loadingUsers}
        pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 25, 50] }}
      />

      <Modal
        open={Boolean(removeTarget)}
        title={
          <Space>
            <UserDeleteOutlined style={{ color: themeToken.colorError }} />
            <span>Remove account{removeTarget ? `: ${removeTarget.name || removeTarget.username}` : ""}</span>
          </Space>
        }
        onCancel={closeRemoveModal}
        maskClosable={!removing}
        width={560}
        destroyOnHidden
        footer={[
          <Button key="cancel" onClick={closeRemoveModal} disabled={removing}>
            Cancel
          </Button>,
          <Button
            key="remove"
            type="primary"
            danger
            icon={<DeleteOutlined />}
            loading={removing}
            disabled={!canSubmitRemove}
            onClick={handleRemoveAccount}
          >
            Remove account
          </Button>,
        ]}
      >
        {removeTarget && (
          <Space direction="vertical" size={12} style={{ width: "100%" }}>
            <Alert
              type="warning"
              showIcon
              message="For HR users who have resigned"
              description={
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12 }}>
                  <li>The login is deleted: the user is signed out everywhere and drops off the Online Users list.</li>
                  <li>Their activity logs are kept, still under their name.</li>
                  <li>Their employee record moves to Resigned Employees.</li>
                </ul>
              }
            />

            <Descriptions size="small" column={1} bordered>
              <Descriptions.Item label="Name">{removeTarget.name || "-"}</Descriptions.Item>
              <Descriptions.Item label="Username">@{removeTarget.username}</Descriptions.Item>
              <Descriptions.Item label="Email">{removeTarget.email || "-"}</Descriptions.Item>
              <Descriptions.Item label="Role">
                <span style={{ textTransform: "capitalize" }}>{removeTarget.userType || "guest"}</span>
              </Descriptions.Item>
            </Descriptions>

            <div>
              <Text strong>Employee record</Text>
              <Select
                showSearch
                allowClear
                style={{ width: "100%", marginTop: 4 }}
                placeholder={removeMatchLoading ? "Looking for the employee record..." : "Search employee by name or Emp ID"}
                value={removeNoEmployee ? undefined : removeEmployeeId || undefined}
                onChange={(v) => setRemoveEmployeeId(v || null)}
                onSearch={searchEmployees}
                filterOption={false}
                options={employeeOptions}
                loading={removeMatchLoading || employeeSearching}
                disabled={removeNoEmployee}
                notFoundContent={employeeSearching ? "Searching..." : "Type at least 2 characters"}
              />
              {!removeMatchLoading && removeCandidates.length === 0 && !removeNoEmployee && (
                <Text type="secondary" style={{ fontSize: 12 }}>
                  No matching employee record was found automatically. Search for it above.
                </Text>
              )}
              <div style={{ marginTop: 6 }}>
                <Checkbox
                  checked={removeNoEmployee}
                  onChange={(e) => setRemoveNoEmployee(e.target.checked)}
                >
                  This account has no employee record
                </Checkbox>
              </div>
            </div>

            {!removeNoEmployee && (
              <Space size={12} wrap style={{ width: "100%" }}>
                <div>
                  <Text strong>Resignation date</Text>
                  <br />
                  <DatePicker
                    value={removeDate}
                    onChange={setRemoveDate}
                    format="MMM DD, YYYY"
                    allowClear={false}
                    style={{ width: 180, marginTop: 4 }}
                  />
                </div>
                <div style={{ flex: 1, minWidth: 220 }}>
                  <Text strong>Reason</Text>
                  <Input
                    value={removeReason}
                    onChange={(e) => setRemoveReason(e.target.value)}
                    maxLength={200}
                    style={{ marginTop: 4 }}
                  />
                </div>
              </Space>
            )}

            <div>
              <Text>
                Type <Text code>{removeTarget.username}</Text> to confirm
              </Text>
              <Input
                value={removeConfirm}
                onChange={(e) => setRemoveConfirm(e.target.value)}
                placeholder={removeTarget.username}
                autoComplete="off"
                style={{ marginTop: 4 }}
                onPressEnter={handleRemoveAccount}
              />
            </div>
          </Space>
        )}
      </Modal>
    </>
  );

  // ═══════════════════════════════════════════════════════════════
  // TAB 2: Signup Requests
  // ═══════════════════════════════════════════════════════════════

  const approvalStatusColor = (status) => {
    switch (status) {
      case "approved": return "green";
      case "rejected": return "red";
      case "pending":
      default: return "orange";
    }
  };

  const signupColumns = [
    {
      title: "User",
      key: "user",
      render: (_, record) => (
        <Space size={10} align="center">
          <UserAvatar
            src={record.avatarUrl}
            name={record.name}
            size={32}
            style={{ flex: "none" }}
          />
          <div style={{ lineHeight: 1.2 }}>
            <div style={{ fontWeight: 600 }}>{record.name || "-"}</div>
            <div style={{ fontSize: 12, opacity: 0.75 }}>
              @{record.username || "-"} • {record.email || "-"}
            </div>
          </div>
        </Space>
      ),
    },
    {
      title: "Signed Up",
      dataIndex: "createdAt",
      key: "createdAt",
      width: 150,
      sorter: (a, b) => dayjs(a.createdAt).valueOf() - dayjs(b.createdAt).valueOf(),
      defaultSortOrder: "descend",
      render: (v) => {
        const d = dayjs(v);
        return d.isValid() ? d.format("MMM DD, YYYY hh:mm A") : "-";
      },
    },
    {
      title: "Verified",
      dataIndex: "isVerified",
      key: "isVerified",
      width: 100,
      render: (v) => (
        <Tag
          icon={v ? <CheckCircleOutlined /> : <CloseCircleOutlined />}
          color={v ? "green" : "default"}
        >
          {v ? "Yes" : "No"}
        </Tag>
      ),
    },
    {
      title: "Status",
      dataIndex: "approvalStatus",
      key: "approvalStatus",
      width: 110,
      render: (v) => {
        const status = v || "pending";
        return (
          <Tag color={approvalStatusColor(status)} style={{ textTransform: "capitalize" }}>
            {status}
          </Tag>
        );
      },
    },
    {
      title: "Actions",
      key: "actions",
      width: 220,
      render: (_, record) => {
        const status = record.approvalStatus || "pending";
        return (
          <Space size={4}>
            {status === "pending" && (
              <>
                <Button type="primary" size="small" icon={<CheckOutlined />} onClick={async () => { const r = await swalConfirm({ title: "Approve this account?", text: `${record.name} will receive an email and can log in.` }); if (r.isConfirmed) handleApprove(record._id); }}>
                    Approve
                </Button>
                <Button size="small" danger icon={<StopOutlined />} onClick={() => handleRejectClick(record)}>
                  Reject
                </Button>
              </>
            )}
            {status === "rejected" && (
              <Button type="primary" size="small" icon={<CheckOutlined />} onClick={async () => { const r = await swalConfirm({ title: "Approve this previously rejected account?" }); if (r.isConfirmed) handleApprove(record._id); }}>
                  Approve
              </Button>
            )}
            {status === "approved" && (
              <Tag color="green" icon={<CheckCircleOutlined />}>Approved</Tag>
            )}
            <Button size="small" danger type="text" icon={<DeleteOutlined />} onClick={async () => { const r = await swalConfirm({ title: "Delete this account permanently?", text: "This action cannot be undone.", dangerMode: true }); if (r.isConfirmed) handleDeleteUser(record._id); }} />
          </Space>
        );
      },
    },
  ];

  const renderSignupRequestsTab = () => (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, flexWrap: "wrap", gap: 8 }}>
        <Space size={8}>
          <Input
            size="small"
            placeholder="Search signups..."
            prefix={<SearchOutlined />}
            value={signupSearch}
            onChange={(e) => setSignupSearch(e.target.value)}
            allowClear
            style={{ width: 200 }}
          />
          <Select
            size="small"
            value={signupFilter}
            onChange={setSignupFilter}
            style={{ width: 130 }}
            options={[
              { value: "pending", label: "Pending" },
              { value: "approved", label: "Approved" },
              { value: "rejected", label: "Rejected" },
              { value: "all", label: "All Signups" },
            ]}
          />
        </Space>
        <Space size={8}>
          <Text type="secondary" style={{ fontSize: 12 }}>{filteredSignups.length} signups</Text>
          <Button size="small" icon={<ReloadOutlined />} onClick={fetchSignups} loading={loadingSignups}>
            Refresh
          </Button>
        </Space>
      </div>

      <Table
        dataSource={filteredSignups}
        columns={signupColumns}
        rowKey="_id"
        size="small"
        bordered
        loading={loadingSignups}
        pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 25, 50] }}
        expandable={{
          expandedRowRender: (record) => {
            const status = record.approvalStatus || "pending";
            return (
              <div style={{ padding: "4px 8px", fontSize: 12 }}>
                {status === "rejected" && record.rejectionReason && (
                  <div style={{ marginBottom: 4 }}>
                    <Text type="danger" strong>Rejection Reason: </Text>
                    <Text>{record.rejectionReason}</Text>
                  </div>
                )}
                {status === "approved" && record.approvedAt && (
                  <div>
                    <Text type="success" strong>Approved: </Text>
                    <Text>{dayjs(record.approvedAt).format("MMM DD, YYYY hh:mm A")}</Text>
                  </div>
                )}
                {status === "rejected" && record.rejectedAt && (
                  <div>
                    <Text type="danger" strong>Rejected: </Text>
                    <Text>{dayjs(record.rejectedAt).format("MMM DD, YYYY hh:mm A")}</Text>
                  </div>
                )}
                <div style={{ marginTop: 4 }}>
                  <Text type="secondary">Designation: </Text>
                  <Text>{record.designation || "—"}</Text>
                  <Text type="secondary" style={{ marginLeft: 16 }}>Position: </Text>
                  <Text>{record.position || "—"}</Text>
                </div>
              </div>
            );
          },
          rowExpandable: (record) =>
            (record.approvalStatus === "rejected" && record.rejectionReason) ||
            record.approvalStatus === "approved" ||
            record.designation ||
            record.position,
        }}
      />
    </>
  );

  // ═══════════════════════════════════════════════════════════════
  // Render
  // ═══════════════════════════════════════════════════════════════

  return (
    <Card
      style={{ margin: "10px", borderRadius: 12 }}
      title={
        <Space size={8} align="center">
          <TeamOutlined />
          <span>User Accounts</span>
        </Space>
      }
    >
      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={[
          {
            key: "accounts",
            label: (
              <Space size={6}>
                <UserOutlined />
                <span>Current Accounts</span>
              </Space>
            ),
            children: renderCurrentAccountsTab(),
          },
          {
            key: "signups",
            label: (
              <Badge count={pendingCount} size="small" offset={[8, 0]}>
                <Space size={6}>
                  <UserAddOutlined />
                  <span>Signup Requests</span>
                </Space>
              </Badge>
            ),
            children: renderSignupRequestsTab(),
          },
        ]}
      />

      {/* ── Access Control Modal ────────────────────────────────── */}
      {selectedUser && (
        <Modal
          title={
            <Space size={10} align="center">
              <Avatar icon={<UserOutlined />} />
              <div style={{ lineHeight: 1.2 }}>
                <div style={{ fontWeight: 600 }}>Access Control</div>
                <div style={{ fontSize: 12, opacity: 0.8 }}>{selectedUser.name}</div>
              </div>
              {selectedUser.isVerified && <Tag color="green">Verified</Tag>}
            </Space>
          }
          open={isModalVisible}
          onCancel={handleCancel}
          footer={[
            <Button key="back" onClick={handleCancel}>
              Close
            </Button>,
          ]}
          width={700}
          style={{ top: 40 }}
        >
          <Descriptions size="small" column={1} style={{ marginBottom: 12 }}>
            <Descriptions.Item label={<Space size={6}><IdcardOutlined />Username</Space>}>
              {selectedUser.username || "-"}
            </Descriptions.Item>
            <Descriptions.Item label={<Space size={6}><MailOutlined />Email</Space>}>
              {selectedUser.email || "-"}
            </Descriptions.Item>
            <Descriptions.Item label={<Space size={6}><SafetyOutlined />Role</Space>}>
              {selectedUser.userType || "guest"}
            </Descriptions.Item>
            <Descriptions.Item label={<Space size={6}><DashboardOutlined />Access Summary</Space>}>
              <Space size={8} wrap>
                <Tag icon={<CheckCircleOutlined />} color="green" style={{ marginInlineEnd: 0 }}>
                  Enabled: {accessSummary.enabled}
                </Tag>
                <Tag style={{ marginInlineEnd: 0 }}>
                  Total: {accessSummary.total}
                </Tag>
              </Space>
            </Descriptions.Item>
          </Descriptions>

          <Collapse defaultActiveKey={["general"]} bordered={false}>
            {accessGroups.map((group) => (
              <Panel
                header={
                  <Space size={8} align="center">
                    {groupIcons[group.key] || <SettingOutlined />}
                    <span>{group.title}</span>
                  </Space>
                }
                key={group.key}
              >
                <List
                  itemLayout="horizontal"
                  dataSource={group.permissions}
                  renderItem={renderPermItem}
                />
              </Panel>
            ))}

            {/* Danger Zone */}
            <Panel
              header={
                <Space size={8} align="center">
                  {groupIcons.danger}
                  <Text strong type="danger">
                    {dangerZone.title}
                  </Text>
                </Space>
              }
              key={dangerZone.key}
            >
              <List
                itemLayout="horizontal"
                dataSource={
                  isDeveloper
                    ? dangerZone.permissions
                    : dangerZone.permissions.filter(
                        (p) => p.key !== "canAccessDeveloper" && p.key !== "canSeeDev"
                      )
                }
                renderItem={renderPermItem}
              />
              <div style={{ marginTop: 16 }}>
                <Text strong>User Hierarchy</Text>
                <br />
                <Radio.Group
                  value={selectedUser.userType || "guest"}
                  onChange={(e) =>
                    handleToggle(selectedUser._id, "userType", e.target.value)
                  }
                  style={{ marginTop: 8 }}
                >
                  {isDeveloper && <Radio value="developer">Developer</Radio>}
                  <Radio value="administrator">Administrator</Radio>
                  <Radio value="co-admin">Co-Admin</Radio>
                  <Radio value="guest">Guest User</Radio>
                </Radio.Group>
              </div>
            </Panel>
          </Collapse>
        </Modal>
      )}

      {/* ── Rejection Reason Modal ──────────────────────────────── */}
      <Modal
        title="Reject Account Registration"
        open={rejectModalVisible}
        onOk={handleRejectConfirm}
        onCancel={() => { setRejectModalVisible(false); setRejectTarget(null); }}
        okText="Reject"
        okButtonProps={{ danger: true }}
        width={480}
      >
        {rejectTarget && (
          <div style={{ marginBottom: 12 }}>
            <Text>Rejecting account for <Text strong>{rejectTarget.name}</Text> ({rejectTarget.email})</Text>
          </div>
        )}
        <Input.TextArea
          rows={3}
          placeholder="Reason for rejection (optional, will be sent via email)"
          value={rejectReason}
          onChange={(e) => setRejectReason(e.target.value)}
        />
      </Modal>
    </Card>
  );
};

export default UserAccess;
