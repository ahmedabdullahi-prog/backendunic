import './config/config.js';
import express from 'express';
import { connectDB } from './config/db.js';
import passport from 'passport';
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
import { isLinuxTerminalEnabled } from "./utils/linuxTerminal.js";
import { isRemoteExecutionConfigured } from "./services/ExecutionClientService.js";
import { registerMeetingSignaling } from './socket/meetingSignaling.js';
import { registerChatSocketHandlers } from './socket/chatRooms.js';
import seatRoutes from './routes/seatsRoutes.js';
import adminRoutes from './routes/admin.js';
import dns from "dns";
import mongoose from "mongoose";

import { DateTime } from "luxon";
import { createCorsOptions, resolveAllowedOrigins } from "./utils/corsConfig.js";

import { livenessHandler, readinessHandler } from "./routes/healthRoutes.js";
import {
  logSebDiagnostic,
  SEB_DIAGNOSTIC_BUILD_ID,
} from "./utils/sebCheck.js";

const app = express();
console.info("[SEB diagnostic build]", { buildId: SEB_DIAGNOSTIC_BUILD_ID });
const isProductionDeployment =
  process.env.NODE_ENV === "production" ||
  process.env.RENDER === "true" ||
  process.env.VERCEL === "1" ||
  Boolean(process.env.WEBSITE_SITE_NAME || process.env.WEBSITE_INSTANCE_ID);
const port = Number(process.env.PORT) || (isProductionDeployment ? 3000 : 8080);
const httpServer = createServer(app);


const allowedOrigins = resolveAllowedOrigins();

if (process.env.DNS_SERVERS) {
  dns.setServers(process.env.DNS_SERVERS.split(",").map((s) => s.trim()));
}
// ── Security headers ──────────────────────────────────────────────────────────
app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" },
}));

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && !allowedOrigins.includes(origin)) {
    return res.status(403).json({ success: false, message: "Origin is not allowed." });
  }
  next();
});

app.use((req, _res, next) => {
  if (process.env.NODE_ENV !== "production" && req.method === "OPTIONS") {
    const requestedSebHeaders = String(
      req.headers["access-control-request-headers"] || "",
    )
      .split(",")
      .map((header) => header.trim().toLowerCase())
      .filter((header) => /^x-safeexambrowser-/i.test(header));
    if (requestedSebHeaders.length) {
      logSebDiagnostic({
        stage: "cors-preflight",
        reason: "CORS_SEB_HEADER_PREFLIGHT",
        req,
        method: req.headers["access-control-request-method"] || req.method,
        requestedSebHeaders,
        expectedConfigKeyCalculated: false,
        corsAllowlistIncludesRequestedHeaders: requestedSebHeaders.every(
          (header) => [
            "x-safeexambrowser-configkeyhash",
            "x-safeexambrowser-requesthash",
          ].includes(header),
        ),
      });
    }
  }
  next();
});

// ── CORS — must be before routes and cookieParser ─────────────────────────────
// credentials: true is required for the browser to accept Set-Cookie from the API.
// Production origins stay fixed; local development origins are allowlisted separately.
app.use(cors(createCorsOptions()));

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

// ── Health probes (Lightweight Liveness & Dependency Readiness) ─────────────
// Azure App Service probes "/", so it must reflect core dependency readiness.
app.get("/", readinessHandler);
app.get(["/health", "/healthz", "/live", "/api/health", "/api/v1/health"], livenessHandler);
app.get(["/ready", "/readyz", "/health/ready", "/api/health/ready", "/api/v1/health/ready"], readinessHandler);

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
          socket.data.userId = userId;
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

  registerChatSocketHandlers(socket);

  registerMeetingSignaling(io, socket);

  socket.on("identify", (payload) => {
    const id = payload?.userId?.toString();
    // Identity comes only from the signed access-token cookie at handshake.
    if (!userId || id !== userId) return;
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
// ── Error handlers (must be last among Express routes) ─────────────────────────
app.use(notFoundHandler);
app.use(errorHandler);

// ── HTTP server ───────────────────────────────────────────────────────────────
httpServer.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${port} is already in use.`);
    process.exit(1);
  }
  throw err;
});

// ── Database + background services ───────────────────────────────────────────
try {
  await connectDB();
  try {
    await Role.seedDefaults();
  } catch (err) {
    console.error("Failed to seed default roles:", err.message);
  }
  startReservationCron();

  try {
    const linuxTerminalEnabled = isLinuxTerminalEnabled();
    const dockerCodeRunnerEnabled =
      process.env.ENABLE_DOCKER_SANDBOX === "true" ||
      (
        process.env.ENABLE_DOCKER_SANDBOX !== "false" &&
        !isRemoteExecutionConfigured()
      );
    if (linuxTerminalEnabled || dockerCodeRunnerEnabled) {
      // Terminal sessions use isolated Docker containers; code execution remains
      // on its independently configured execution service.
      await ensureSandboxImage({ warmPool: linuxTerminalEnabled });
    }
  } catch (dockerErr) {
    console.warn(`[DockerService] Local lab sandbox unavailable: ${dockerErr.message}`);
  }
} catch (dbErr) {
  console.error("Database initialization failed during startup:", dbErr.message);
  process.exitCode = 1;
  throw dbErr;
}

httpServer.listen(port, "0.0.0.0", () => {
  console.log(`Server is running on port ${port}`);
});

const shutdown = async (signal) => {
  console.log(`Received ${signal}; shutting down gracefully.`);
  stopReservationCron();
  try {
    await new Promise((resolve) => io.close(resolve));
    await mongoose.disconnect();
  } catch (err) {
    console.error("Graceful shutdown failed:", err.message);
    process.exitCode = 1;
  }
};

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

export { io };
