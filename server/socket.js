// server/socket.js
import { Server } from "socket.io";
import mongoose from "mongoose";
import User from "./models/User.js";
import { getAllowedOrigins } from "./utils/clientUrl.js";

let io;
const userSockets = new Map();

export const initSocket = (server) => {
  // Allowed origins from CLIENT_ORIGIN (comma-separated) + FRONTEND_URL
  const allowedOrigins = getAllowedOrigins();

  io = new Server(server, {
    path: "/socket.io",
    // Speed up presence updates by tuning heartbeat
    // Shorter intervals detect disconnects faster (lower offline lag)
    pingInterval: 5000, // default 25000
    pingTimeout: 10000, // default 20000
    cors: {
      origin: (origin, callback) => {
        const reqOrigin = (origin || "").replace(/\/$/, "");
        if (!reqOrigin) return callback(null, true);
        if (allowedOrigins.length === 0) return callback(null, true);
        if (allowedOrigins.includes(reqOrigin)) return callback(null, true);
        return callback(new Error(`Socket.IO CORS: ${reqOrigin} not allowed`));
      },
      methods: ["GET", "POST"],
      credentials: false,
    },
  });

  io.on("connection", (socket) => {
    const isValidObjectId = (id) => mongoose.Types.ObjectId.isValid(String(id));
    const safeUpdateUser = async (id, update) => {
      try {
        if (!id || !isValidObjectId(id)) return; // skip invalid ids (e.g., "demo" in Demo Mode)
        await User.findByIdAndUpdate(id, update);
      } catch (e) {
        // Swallow errors to avoid crashing the process on socket events
      }
    };

    // Send current online users to the newly connected client
    try {
      const onlineUserIds = Array.from(userSockets.keys());
      socket.emit("presence-snapshot", { onlineUserIds });
    } catch (e) {
      // no-op
    }
    // Optionally, the client may reconnect; ensure we can inform others quickly
    // about current online users if needed (new clients will fetch users list anyway)
    // When client logs in and sends store-user
    socket.on("store-user", async (user) => {
      if (user && user._id) {
        if (!userSockets.has(user._id)) {
          userSockets.set(user._id, new Set());
          await safeUpdateUser(user._id, { isOnline: true });
          io.emit("user-status-changed", { userId: user._id, status: "online" });
        }
        userSockets.get(user._id).add(socket.id);
      }
    });

    // 🔴 Explicit logout event
    socket.on("logout", async (userId) => {
      if (!userId) return;
      if (userSockets.has(userId)) {
        userSockets.delete(userId);
      }
      await safeUpdateUser(userId, { isOnline: false });
      io.emit("user-status-changed", { userId, status: "offline" });
    });

    // ─── Messaging events ────────────────────────────────────────────────
    // Join a conversation room for real-time updates
    socket.on("join-conversation", (conversationId) => {
      if (conversationId) socket.join(`conv:${conversationId}`);
    });

    socket.on("leave-conversation", (conversationId) => {
      if (conversationId) socket.leave(`conv:${conversationId}`);
    });

    // Typing indicators
    socket.on("typing", ({ conversationId, userId, userName }) => {
      if (conversationId) {
        socket.to(`conv:${conversationId}`).emit("user-typing", {
          conversationId,
          userId,
          userName,
        });
      }
    });

    socket.on("stop-typing", ({ conversationId, userId }) => {
      if (conversationId) {
        socket.to(`conv:${conversationId}`).emit("user-stop-typing", {
          conversationId,
          userId,
        });
      }
    });
    // ─── End messaging events ────────────────────────────────────────────

    // Handle disconnect
    socket.on("disconnect", async () => {
      let userIdToDelete;
      for (const [userId, sockets] of userSockets.entries()) {
        if (sockets.has(socket.id)) {
          sockets.delete(socket.id);
          if (sockets.size === 0) {
            userIdToDelete = userId;
          }
          break;
        }
      }

      if (userIdToDelete) {
        userSockets.delete(userIdToDelete);
        const lastSeenAt = new Date();
        await safeUpdateUser(userIdToDelete, { isOnline: false, lastSeenAt });
        io.emit("user-status-changed", { userId: userIdToDelete, status: "offline", lastSeenAt });
      }
    });
  });

  return io;
};

// Returns null (not a throw) before initSocket() has run — e.g. in tests or a
// script. Callers already guard with `if (io)`; throwing here used to turn a
// request whose record was ALREADY SAVED into a 500.
export const getSocketInstance = () => io || null;

// Emit an event to all sockets currently associated with a given userId.
// Falls back to a no-op if socket has not been initialized.
export const emitToUser = (userId, event, payload) => {
  try {
    if (!io) return;
    const id = String(userId || "");
    if (!id) return;
    const sockets = userSockets.get(id);
    if (!sockets || sockets.size === 0) return;
    for (const socketId of sockets) {
      try {
        io.to(socketId).emit(event, payload);
      } catch (_) {
        // ignore per-socket failures
      }
    }
  } catch (_) {
    // ignore
  }
};

// End every live session of a user whose account was removed: tell each of
// their tabs why (so the client can sign out), drop them from presence and
// tell everyone else they are gone. Without this the removed user would stay
// in every Online Users list until their browser happened to disconnect.
export const endUserSessions = (userId, payload = {}) => {
  try {
    if (!io) return;
    const id = String(userId || "");
    if (!id) return;
    const sockets = userSockets.get(id);
    if (sockets) {
      for (const socketId of sockets) {
        try {
          io.to(socketId).emit("account-removed", { userId: id, ...payload });
          // Let the message flush before the socket is closed.
          const s = io.sockets.sockets.get(socketId);
          if (s) setTimeout(() => s.disconnect(true), 250);
        } catch (_) {
          // ignore per-socket failures
        }
      }
      userSockets.delete(id);
    }
    io.emit("user-status-changed", { userId: id, status: "offline", lastSeenAt: new Date() });
    io.emit("user-deleted", { userId: id });
  } catch (_) {
    // ignore
  }
};
