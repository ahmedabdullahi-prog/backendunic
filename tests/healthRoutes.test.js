import { afterEach, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import { livenessHandler, readinessHandler } from "../routes/healthRoutes.js";

const originalReadyState = mongoose.connection.readyState;

function createResponse() {
  return {
    statusCode: null,
    body: null,
    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

afterEach(() => {
  mongoose.connection.readyState = originalReadyState;
});

describe("health probes", () => {
  it("keeps liveness independent of database readiness", () => {
    mongoose.connection.readyState = 0;
    const res = createResponse();

    livenessHandler({}, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ success: true, status: "ok" });
  });

  it("reports dependency readiness and returns 2xx only when MongoDB is connected", () => {
    const res = createResponse();

    mongoose.connection.readyState = 0;
    readinessHandler({}, res);
    expect(res.statusCode).toBe(503);
    expect(res.body.services.database).toBe("disconnected");

    mongoose.connection.readyState = 1;
    readinessHandler({}, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.services.database).toBe("connected");
  });
});
