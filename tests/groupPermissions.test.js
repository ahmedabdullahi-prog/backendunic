import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  group: null,
  findById: vi.fn(),
  eligible: vi.fn(),
  ensureUserGroups: vi.fn(),
}));

vi.mock("../model/Group.js", () => ({
  default: { findById: mocks.findById },
}));
vi.mock("../model/ModerationLog.js", () => ({
  default: { create: vi.fn() },
}));
vi.mock("../services/groupProvisioning.js", () => ({
  ensureUserGroups: mocks.ensureUserGroups,
  isUserEligibleForGroup: mocks.eligible,
}));

const { requireActiveMembership } = await import("../middleware/groupPermissions.js");
const makeResponse = () => ({
  status: vi.fn(function status(code) { this.statusCode = code; return this; }),
  json: vi.fn(function json(body) { this.body = body; return this; }),
});
const makeGroup = (member) => ({
  _id: "group-1",
  type: "teacher_group",
  findMember: vi.fn(() => member),
});
const makeRequest = (role = "student") => ({
  params: { groupId: "group-1" },
  user: { _id: `${role}-1`, role },
});

describe("group API authorization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.group = makeGroup({ user: "student-1", status: "active" });
    mocks.findById.mockImplementation(async () => mocks.group);
    mocks.eligible.mockResolvedValue(true);
    mocks.ensureUserGroups.mockResolvedValue(undefined);
  });

  it("blocks students from teacher-only groups even if a stale membership exists", async () => {
    mocks.group = makeGroup({ user: "student-1", status: "active" });
    mocks.group.type = "teacher_group";
    mocks.eligible.mockResolvedValue(false);
    const req = makeRequest("student");
    const res = makeResponse();
    const next = vi.fn();

    await requireActiveMembership(req, res, next);

    expect(res.statusCode).toBe(403);
    expect(res.body.message).toMatch(/eligible/i);
    expect(next).not.toHaveBeenCalled();
  });

  it("blocks teachers from unrelated restricted groups on direct API requests", async () => {
    mocks.group = makeGroup({ user: "teacher-1", status: "active" });
    mocks.group.type = "course";
    mocks.eligible.mockResolvedValue(false);
    const req = makeRequest("teacher");
    const res = makeResponse();
    const next = vi.fn();

    await requireActiveMembership(req, res, next);

    expect(res.statusCode).toBe(403);
    expect(next).not.toHaveBeenCalled();
  });

  it("allows assigned active members to read group resources", async () => {
    const req = makeRequest("teacher");
    const res = makeResponse();
    const next = vi.fn();

    await requireActiveMembership(req, res, next);

    expect(next).toHaveBeenCalledOnce();
    expect(req.group).toBe(mocks.group);
    expect(req.membership).toMatchObject({ status: "active" });
  });

  it("repairs an eligible user's missing membership before continuing", async () => {
    let calls = 0;
    mocks.group = {
      _id: "group-1",
      findMember: () => (++calls > 1 ? { user: "teacher-1", status: "active" } : null),
    };
    const req = makeRequest("teacher");
    const res = makeResponse();
    const next = vi.fn();

    await requireActiveMembership(req, res, next);

    expect(mocks.ensureUserGroups).toHaveBeenCalledWith(req.user);
    expect(mocks.findById).toHaveBeenCalledTimes(2);
    expect(next).toHaveBeenCalledOnce();
  });

  it("allows administrators to read and manage any group", async () => {
    mocks.group = makeGroup(null);
    const req = makeRequest("admin");
    const res = makeResponse();
    const next = vi.fn();

    await requireActiveMembership(req, res, next);

    expect(req.isUniversityAdmin).toBe(true);
    expect(req.membership).toBeNull();
    expect(next).toHaveBeenCalledOnce();
  });
});
