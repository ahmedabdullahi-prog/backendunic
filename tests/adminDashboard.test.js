import express from "express";
import { get as httpGet } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../services/adminService.js", async (importOriginal) => ({
  ...await importOriginal(),
  getDashboard: vi.fn(),
}));

const { default: adminRoutes } = await import("../routes/admin.js");
const { protect } = await import("../middleware/AuthMiddleware.js");
const { getDashboard: getDashboardController } = await import("../controller/adminController.js");
const { getDashboard: getDashboardService } = await import("../services/adminService.js");

describe("admin dashboard route and cache behavior", () => {
  let server;

  afterEach(async () => {
    if (server?.listening) {
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    }
    server = null;
    vi.clearAllMocks();
  });

  it("keeps dashboard access behind authentication and admin-or-librarian authorization", () => {
    const dashboardLayer = adminRoutes.stack.find((layer) => layer.route?.path === "/dashboard");
    const protectLayer = adminRoutes.stack.find((layer) => layer.handle === protect);

    expect(protectLayer).toBeDefined();
    expect(dashboardLayer.route.methods.get).toBe(true);
    expect(dashboardLayer.route.stack).toHaveLength(2);

    const checkRole = dashboardLayer.route.stack[0].handle;
    const check = (role) => {
      let nextError;
      const response = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn(),
      };
      checkRole({ user: role ? { role } : undefined }, response, (error) => {
        nextError = error;
      });
      return { nextError, response };
    };

    expect(check("admin").nextError).toBeUndefined();
    expect(check("librarian").nextError).toBeUndefined();
    expect(check("student").response.status).toHaveBeenCalledWith(403);
    expect(check(undefined).response.status).toHaveBeenCalledWith(401);
  });

  it("keeps user details and audit history restricted to authenticated administrators", () => {
    const checkAdminOnlyRoute = (path) => {
      const route = adminRoutes.stack.find(
        (layer) => layer.route?.path === path && layer.route.methods.get,
      )?.route;
      expect(route).toBeDefined();
      expect(route.stack).toHaveLength(2);
      const authorizeAdmin = route.stack[0].handle;
      const invoke = (role) => {
        let nextError;
        const response = {
          status: vi.fn().mockReturnThis(),
          json: vi.fn(),
        };
        authorizeAdmin({ user: role ? { role } : undefined }, response, (error) => {
          nextError = error;
        });
        return { nextError, response };
      };

      expect(invoke("admin").nextError).toBeUndefined();
      expect(invoke("student").response.status).toHaveBeenCalledWith(403);
      expect(invoke(undefined).response.status).toHaveBeenCalledWith(401);
    };

    const protectLayer = adminRoutes.stack.find((layer) => layer.handle === protect);
    expect(protectLayer).toBeDefined();
    checkAdminOnlyRoute("/users/:id");
    checkAdminOnlyRoute("/users/:id/audit-logs");
  });

  it("returns dashboard data and supports a normal conditional ETag response", async () => {
    const dashboard = { stats: { totalStudents: 12 }, lineData: [] };
    getDashboardService.mockResolvedValue(dashboard);

    const app = express();
    app.get("/api/v1/admin/dashboard", getDashboardController);
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });

    const url = `http://127.0.0.1:${server.address().port}/api/v1/admin/dashboard`;
    const firstResponse = await new Promise((resolve, reject) => {
      httpGet(url, (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => { body += chunk; });
        response.on("end", () => resolve({ status: response.statusCode, body, headers: response.headers }));
      }).on("error", reject);
    });
    const firstBody = JSON.parse(firstResponse.body);
    const etag = firstResponse.headers.etag;

    expect(firstResponse.status).toBe(200);
    expect(firstBody).toMatchObject({ success: true, stats: dashboard.stats });
    expect(etag).toBeTruthy();
    expect(firstResponse.headers["cache-control"]).toBe("private, no-cache");

    const conditionalResponse = await new Promise((resolve, reject) => {
      httpGet(url, { headers: { "If-None-Match": etag } }, (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => { body += chunk; });
        response.on("end", () => resolve({ status: response.statusCode, body }));
      }).on("error", reject);
    });

    expect(conditionalResponse.status).toBe(304);
    expect(conditionalResponse.body).toBe("");
    expect(getDashboardService).toHaveBeenCalledTimes(2);
  });
});
