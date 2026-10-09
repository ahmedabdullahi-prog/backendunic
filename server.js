import express from 'express';
import { connectDB } from './config/db.js';
import passport from 'passport';
import './config/config.js'
import './config/passport.js';
import apiRoutes from './routes/index.js';
import Role from './model/userrole.js';
import cors from "cors";
import path from "path";
import helmet from 'helmet';
import hpp from 'hpp';
import cookieParser from 'cookie-parser';
import { sanitizeMongo, sanitizeXSS } from './utils/sinitize.js';
import { notFoundHandler, errorHandler } from './middleware/errorHandler.js';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { initializeSocketEmitter } from './socket/socketEmitter.js';
import jwt from 'jsonwebtoken';
import { JWT_SECRET } from './config/config.js';
import { startReservationCron, stopReservationCron } from "./services/reminderCron.js";
import { getOnlineUsersCount, userConnected, userDisconnected } from './services/OnlineUser.js';
import { ensureSandboxImage } from './services/DockerService.js';
import { registerMeetingSignaling } from './socket/meetingSignaling.js';
import seatRoutes from './routes/seatsRoutes.js';
import adminRoutes from './routes/admin.js';
import dns from "dns";
import mongoose from "mongoose";
import redisClient from "./config/redis.js";

import { DateTime } from "luxon";

const app = express();
const port = Number(process.env.PORT) || 3000;
const httpServer = createServer(app);


// ── Allowed origins 
const defaultOrigins = [
  "https://www.unicores.tech",
  "https://unicores.tech",
  "http://localhost:5173",
  "http://127.0.0.1:5173"
];

const envOrigins = [
  process.env.FRONTEND_URL,
  process.env.CLIENT_URL,
  ...(process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(",") : []),
].filter(Boolean).map(url => url.trim().replace(/\/+$/, ""));

const allowedOrigins = Array.from(new Set([...defaultOrigins, ...envOrigins]));

dns.setServers([
  "8.8.8.8",
  "8.8.4.4"
]);
// ── Security headers ──────────────────────────────────────────────────────────
app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" },
}));

// ── CORS — must be before routes and cookieParser ─────────────────────────────
// credentials: true is required for the browser to accept Set-Cookie from the API.
// The origin function dynamically allows any origin in ALLOWED_ORIGINS so that
// both localhost and production work without duplicating config.
app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    callback(new Error(`CORS: origin ${origin} is not allowed`));
  },

  credentials: true,

  methods: [
    "GET",
    "POST",
    "PUT",
    "PATCH",
    "DELETE",
    "OPTIONS"
  ],

  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "Cache-Control",
    "X-Requested-With"
  ],

  exposedHeaders: [
    "Set-Cookie"
  ]
}));

// ── Static uploads ────────────────────────────────────────────────────────────
app.use("/uploads", (req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", req.headers.origin || "*");
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
  next();
}, express.static(path.join(process.cwd(), "uploads")));

// ── Body + cookie parsing ─────────────────────────────────────────────────────
app.use(express.json({ limit: "50mb" }));
app.use(cookieParser());         

// ── Passport ──────────────────────────────────────────────────────────────────
app.use(passport.initialize());

// ── Sanitization + misc protection ───────────────────────────────────────────
app.use(sanitizeMongo);
app.use(sanitizeXSS);
app.use(hpp());

// ── Trust proxy (needed for rate limiters behind Nginx / Vite proxy) ──────────
app.set('trust proxy', 1);

app.use((req, res, next) => {
  const startedAt = process.hrtime.bigint();
  res.once("finish", () => {
    const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    if (elapsedMs >= 1000) {
      const route = req.route?.path ? `${req.baseUrl}${req.route.path}` : "unmatched";
      console.warn(`[slow-request] ${req.method} ${route} ${res.statusCode} ${elapsedMs.toFixed(1)}ms`);
    }
  });
  next();
});

const healthResponse = (_req, res) => res.status(200).json({ success: true, status: "ok" });
app.get(["/health", "/api/health", "/api/v1/health"], healthResponse);

// ── DB + cron ─────────────────────────────────────────────────────────────────
await connectDB();
try {
  await Role.seedDefaults();
} catch (err) {
  console.error("Failed to seed default roles:", err.message);
}
startReservationCron();

if (process.env.ENABLE_DOCKER_SANDBOX === "true" && !process.env.EXECUTION_SERVER_URL) {
  await ensureSandboxImage();
} else if (process.env.EXECUTION_SERVER_URL) {
  console.log("Docker sandbox disabled on this backend; using remote execution server.");
} else {
  console.log("Docker sandbox disabled.");
}
// ── API routes ────────────────────────────────────────────────────────────────
app.use("/api/v1", apiRoutes);
app.use("/api", apiRoutes);
app.use("/uploads", express.static(path.resolve("uploads")));

// ── Socket.IO ─────────────────────────────────────────────────────────────────
const io = new Server(httpServer, {
  cors: {
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      callback(new Error(`Socket CORS: origin ${origin} is not allowed`));
    },
    credentials: true
  }
});

initializeSocketEmitter(io);

io.on("connection", (socket) => {
  console.log("User connected:", socket.id);
  let userId = null;

  // Authenticate socket via the httpOnly accessToken cookie
  try {
    const cookieHeader = socket.handshake?.headers?.cookie;
    if (cookieHeader) {
      const match = cookieHeader
        .split(';')
        .map((c) => c.trim())
        .find((c) => c.startsWith('accessToken='));

      if (match) {
        const token = match.split('=')[1];
        const decoded = jwt.verify(token, JWT_SECRET);
        if (decoded?.id) {
          userId = decoded.id.toString();
          socket.join(`user:${userId}`);
          socket.join("community:feed");
          userConnected(userId, socket.id);
          io.emit("onlineUsers", getOnlineUsersCount());
        }
      }
    }
  } catch {
    // Invalid / expired token — socket stays anonymous
  }

  socket.on("chat:join", (conversationId) => {
    if (conversationId) socket.join(`chat:${conversationId}`);
  });

  registerMeetingSignaling(io, socket);

  socket.on("identify", (payload) => {
    const id = payload?.userId?.toString();
    if (!id) return;
    if (userId && userId !== id) {
      socket.leave(`user:${userId}`);
      userDisconnected(userId, socket.id);
    }
    userId = id;
    socket.join(`user:${userId}`);
    socket.join("community:feed");
    userConnected(userId, socket.id);
    io.emit("onlineUsers", getOnlineUsersCount());
  });

  socket.on("disconnect", () => {
    console.log("User disconnected:", socket.id);
    if (userId) {
      userDisconnected(userId, socket.id);
      io.emit("onlineUsers", getOnlineUsersCount());
    }
  });
});

// ── HTTP server ───────────────────────────────────────────────────────────────
httpServer.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${port} is already in use.`);
    process.exit(1);
  }
  throw err;
});

httpServer.listen(port, "0.0.0.0", () => {
  console.log(`Server is running on port ${port}`);
});

const shutdown = async (signal) => {
  console.log(`Received ${signal}; shutting down gracefully.`);
  stopReservationCron();
  try {
    await new Promise((resolve) => io.close(resolve));
    if (redisClient.isOpen) await redisClient.quit();
    await mongoose.disconnect();
  } catch (err) {
    console.error("Graceful shutdown failed:", err.message);
    process.exitCode = 1;
  }
};

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

// ── Error handlers (must be last) ─────────────────────────────────────────────
app.use(notFoundHandler);
app.use(errorHandler);

export { io };
