import React, { useState, useEffect, useMemo, useCallback } from "react";
import { Empty } from "antd";
import { getUsers } from "../../../api/userAPI";
import socket from "../../../../utils/socket";
import useAuth from "../../../hooks/useAuth";
import "./OnlineUsers.css";
import UserAvatar from "../../common/UserAvatar";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
dayjs.extend(relativeTime);

// Format like "0 min ago", "1 min ago" for the first hour; fallback to dayjs for longer
// If lastSeenAt is older than 48 hours, treat as Offline
const HOURS_OFFLINE_THRESHOLD = 48;
const formatShortLastSeen = (dateLike) => {
  if (!dateLike) return null;
  const t = new Date(dateLike).getTime();
  if (Number.isNaN(t)) return null;
  const diffMs = Date.now() - t;
  const hours = diffMs / (1000 * 60 * 60);
  if (hours >= HOURS_OFFLINE_THRESHOLD) return null; // signal that user should be considered offline
  const mins = Math.floor(diffMs / 60000);
  if (mins < 60) return `${mins} min ago`;
  return dayjs(t).fromNow();
};

const OnlineUsers = () => {
  const [users, setUsers] = useState([]);
  const { user: currentUser } = useAuth();

  const fetchUsers = useCallback(async () => {
    try {
      const usersArray = await getUsers(); // getUsers() directly returns the array
      if (Array.isArray(usersArray)) {
        // Only show verified accounts in the People list
        const verifiedOnly = usersArray.filter((u) => u.isVerified !== false);
        const enrichedUsers = verifiedOnly.map((u) => {
          let lastSeen = "Offline";
          if (u.isOnline) lastSeen = "Online now";
          else if (u.lastSeenAt) {
            const short = formatShortLastSeen(u.lastSeenAt);
            lastSeen = short ? `Last seen ${short}` : "Offline";
          }
          return { ...u, lastSeen };
        });
        setUsers(enrichedUsers);
      } else {
        console.error("getUsers did not return an array:", usersArray);
        setUsers([]);
      }
    } catch (error) {
      console.error("Failed to fetch users:", error);
      setUsers([]);
    }
  }, []);

  // Effect for initial user fetch
  useEffect(() => {
    fetchUsers();
  }, [fetchUsers]);

  // Effect for real-time socket updates on user status
  useEffect(() => {
    const onPresenceSnapshot = ({ onlineUserIds = [] }) => {
      setUsers((prev) =>
        prev.map((u) => ({
          ...u,
          isOnline: onlineUserIds.includes(u._id),
          lastSeen: onlineUserIds.includes(u._id) ? "Online now" : u.lastSeen,
        }))
      );
    };
    socket.on("presence-snapshot", onPresenceSnapshot);

    const handleStatusChange = ({ userId, status, lastSeenAt }) => {
      setUsers((prevUsers) => {
        const idx = prevUsers.findIndex((u) => u._id === userId);
        if (idx === -1) {
          // User might not be loaded yet; refresh list once
          fetchUsers();
          return prevUsers;
        }
        const effectiveLastSeenAt = lastSeenAt ? new Date(lastSeenAt) : new Date();
        const updated = [...prevUsers];
        updated[idx] = {
          ...updated[idx],
          isOnline: status === "online",
          lastSeenAt: status === "online" ? undefined : effectiveLastSeenAt,
          lastSeen: (function () {
            if (status === "online") return "Online now";
            const short = formatShortLastSeen(effectiveLastSeenAt);
            return short === null ? "Offline" : `Last seen ${short}`;
          })(),
        };
        return updated;
      });
    };

    socket.on("user-status-changed", handleStatusChange);

    // A developer removed the account: take it off the list at once.
    const handleUserDeleted = ({ userId }) => {
      setUsers((prev) => prev.filter((u) => u._id !== userId));
    };
    socket.on("user-deleted", handleUserDeleted);
    return () => {
      socket.off("presence-snapshot", onPresenceSnapshot);
      socket.off("user-status-changed", handleStatusChange);
      socket.off("user-deleted", handleUserDeleted);
    };
  }, [fetchUsers]);

  // Refresh "x min ago" every minute for offline users
  useEffect(() => {
    const interval = setInterval(() => {
      setUsers((prev) =>
        prev.map((u) => {
          if (u.isOnline) return u;
          if (!u.lastSeenAt) return u;
          const short = formatShortLastSeen(u.lastSeenAt);
          return {
            ...u,
            lastSeen: short ? `Last seen ${short}` : "Offline",
          };
        })
      );
    }, 60000);
    return () => clearInterval(interval);
  }, []);

  // Memoize sorted user list for performance
  const sortedUsers = useMemo(() => {
    return [...users].sort((a, b) => {
      // Current user always comes first
      if (a._id === currentUser?._id) return -1;
      if (b._id === currentUser?._id) return 1;
      // Sort by online status (online users first)
      if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
      // For users with the same status, sort alphabetically by name
      return a.name.localeCompare(b.name);
    });
  }, [users, currentUser]);

  // Memoize user counts for performance
  const { onlineCount, offlineCount } = useMemo(() => {
    const online = users.filter((u) => u.isOnline).length;
    return {
      onlineCount: online,
      offlineCount: users.length - online,
    };
  }, [users]);

  // Track viewport width for tablet first-name rendering
  const [viewportWidth, setViewportWidth] = useState(
    typeof window !== "undefined" ? window.innerWidth : 0
  );

  useEffect(() => {
    const handleResize = () => {
      setViewportWidth(window.innerWidth);
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const isTablet = viewportWidth >= 768 && viewportWidth <= 1080;

  const renderName = (fullName, isCurrentUser) => {
    if (!fullName) return fullName;
    if (isTablet) {
      const first = String(fullName).trim().split(/\s+/)[0];
      return (
        <>
          {first} {isCurrentUser && <span className="you-indicator">(You)</span>}
        </>
      );
    }
    return (
      <>
        {fullName} {isCurrentUser && <span className="you-indicator">(You)</span>}
      </>
    );
  };

  /** A user's role, in the words the rest of the app uses. */
  const roleLabel = (user) => {
    if (user.userType === "developer") return "Developer";
    if (user.isAdmin) return "Admin";
    return "Staff";
  };

  const renderUserCard = (user) => {
    const isCurrentUser = user._id === currentUser?._id;
    return (
      <div
        key={user._id}
        className={[
          "user-card",
          user.isOnline ? "user-card--online" : "user-card--offline",
          isCurrentUser ? "user-card--self" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        title={`${user.name} · ${user.lastSeen}`}
      >
        <span className="user-card__avatar">
          <UserAvatar src={user.avatarUrl} name={user.name} size={34} />
          {/* The ring is the presence signal. A dot alone reads as decoration at
              this size, and offline needs to be legible without relying on the
              red/green pair alone. */}
          <span className="user-card__presence" aria-hidden="true" />
        </span>

        <div className="user-card__body">
          <div className="user-card__name">
            {renderName(user.name, isCurrentUser)}
          </div>
          <div className="user-card__meta">
            <span className="user-card__role">{roleLabel(user)}</span>
            <span className="user-card__dot">·</span>
            <span className="user-card__seen">{user.lastSeen}</span>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="online-users-container">
      <div className="online-users-head">
        <h3 className="online-users-header">Current Users</h3>
        <div className="status-counts">
          <span className="status-pill status-pill--online">{onlineCount} online</span>
          <span className="status-pill status-pill--offline">{offlineCount} offline</span>
        </div>
      </div>

      <div className="user-list-wrapper user-list-scroll">
        {sortedUsers.length ? (
          <div className="user-card-grid">{sortedUsers.map(renderUserCard)}</div>
        ) : (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="No users to show."
            style={{ margin: "16px 0" }}
          />
        )}
      </div>
    </div>
  );
};

export default OnlineUsers;
