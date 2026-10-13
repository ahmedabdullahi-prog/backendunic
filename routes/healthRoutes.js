import express from "express";
import mongoose from "mongoose";

const healthRouter = express.Router();

/**
 * Lightweight Liveness Check.
 * Promptly reports whether the API process is alive and able to handle HTTP traffic.
 * Does not perform database scans, external service calls, or expensive operations.
 */
export const livenessHandler = (_req, res) => {
  res.status(200).json({
    success: true,
    status: "ok",
    uptime: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
};

/**
 * Dependency Readiness Check.
 * Checks whether core dependencies (MongoDB) are connected and ready to accept requests.
 * Uses mongoose.connection.readyState (0 = disconnected, 1 = connected, 2 = connecting, 3 = disconnecting).
 * Does not execute queries or external network calls.
 */
export const readinessHandler = (_req, res) => {
  const dbState = mongoose.connection.readyState;
  const isReady = dbState === 1;
  const dbStateName = {
    0: "disconnected",
    1: "connected",
    2: "connecting",
    3: "disconnecting",
  }[dbState] || "unknown";

  res.status(isReady ? 200 : 503).json({
    success: isReady,
    status: isReady ? "ok" : "degraded",
    services: {
      database: dbStateName,
    },
    timestamp: new Date().toISOString(),
  });
};

healthRouter.get(["/", "/health", "/healthz", "/live"], livenessHandler);
healthRouter.get(["/ready", "/readyz"], readinessHandler);

export default healthRouter;
