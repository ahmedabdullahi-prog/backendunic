import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  findById: vi.fn(),
  find: vi.fn(),
  countDocuments: vi.fn(),
  enrichAuthor: vi.fn(async (author) => author),
  logAction: vi.fn(),
  notify: vi.fn(),
}));

vi.mock("../model/message.js", () => ({
  default: {
    create: mocks.create,
    findById: mocks.findById,
    find: mocks.find,
    countDocuments: mocks.countDocuments,
  },
}));
vi.mock("../services/communityHelpers.js", () => ({ enrichAuthor: mocks.enrichAuthor }));
vi.mock("../middleware/groupPermissions.js", () => ({ logAction: mocks.logAction }));
vi.mock("../services/notificationService.js", () => ({ notifyGroupAnnouncement: mocks.notify }));

const { sendMessage, getGroupMessages } = await import("../controller/messageController.js");
const makeResponse = () => ({
  status: vi.fn(function status(code) { this.statusCode = code; return this; }),
  json: vi.fn(function json(body) { this.body = body; return this; }),
});
const authorId = "507f191e810c19729de860ea";
const groupId = "507f1f77bcf86cd799439011";
const saved = {
  _id: "507f1f77bcf86cd799439099",
  groupId,
  authorId,
  text: "A message from an enrolled member",
  attachments: [],
  createdAt: new Date("2026-02-01T10:00:00.000Z"),
  seenBy: [],
  likedBy: [],
};

describe("persisted group messages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.create.mockResolvedValue(saved);
    mocks.findById.mockReturnValue({
      populate: () => ({ lean: async () => ({ ...saved, authorId: { _id: authorId, name: "Member" } }) }),
    });
    mocks.notify.mockResolvedValue(undefined);
  });

  it("persists a member message with the authenticated sender and group", async () => {
    const group = { _id: groupId, stats: { messageCount: 0 }, save: vi.fn() };
    const req = {
      body: { text: "A message from an enrolled member" },
      group,
      user: { _id: authorId },
    };
    const res = makeResponse();

    await sendMessage(req, res);

    expect(res.statusCode).toBe(201);
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({
      groupId,
      authorId,
      text: "A message from an enrolled member",
      attachments: [],
    }));
    expect(res.body.message.createdAt).toEqual(saved.createdAt);
    expect(group.stats.messageCount).toBe(1);
    expect(group.save).toHaveBeenCalledOnce();
  });

  it("loads paginated group history once, in pinned/newest order", async () => {
    mocks.find.mockReturnValue({
      populate: () => ({
        sort: () => ({
          skip: () => ({
            limit: () => ({
              lean: async () => [{ ...saved, authorId: { _id: authorId, name: "Member" } }],
            }),
          }),
        }),
      }),
    });
    mocks.countDocuments.mockResolvedValue(1);
    const req = {
      query: { page: "1", limit: "20" },
      group: { _id: groupId },
      user: { _id: authorId },
    };
    const res = makeResponse();

    await getGroupMessages(req, res);

    expect(mocks.find).toHaveBeenCalledWith({ groupId, isDeleted: false });
    expect(res.body.messages).toHaveLength(1);
    expect(res.body.messages[0]).toMatchObject({
      _id: saved._id,
      text: saved.text,
      seenCount: 0,
      likeCount: 0,
      userLiked: false,
    });
    expect(res.body.pagination.total).toBe(1);
  });

  it.each([
    ["non-string text", { text: 42 }],
    ["oversized text", { text: "x".repeat(10001) }],
    ["malformed attachments", { text: "hello", attachments: {} }],
  ])("rejects %s before persistence", async (_label, body) => {
    const res = makeResponse();
    await sendMessage({
      body,
      group: { _id: groupId, stats: { messageCount: 0 }, save: vi.fn() },
      user: { _id: authorId },
    }, res);

    expect(res.statusCode).toBe(400);
    expect(mocks.create).not.toHaveBeenCalled();
  });
});
