import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  conversation: null,
  messageFindOne: vi.fn(),
  uploadBuffer: vi.fn(),
  signedUrl: vi.fn(),
}));

vi.mock("../model/Conversation.js", () => ({
  default: { findById: vi.fn(() => mocks.conversation) },
}));
vi.mock("../model/ChatMessage.js", () => ({
  default: { findOne: mocks.messageFindOne },
}));
vi.mock("../model/User.js", () => ({
  default: { find: vi.fn() },
}));
vi.mock("../model/Group.js", () => ({ default: {} }));
vi.mock("../model/SemesterGroup.js", () => ({ default: {} }));
vi.mock("../socket/socketEmitter.js", () => ({ socketEmitter: {} }));
vi.mock("../services/communityHelpers.js", () => ({ enrichAuthor: vi.fn() }));
vi.mock("../services/notificationService.js", () => ({ notifyNewChatMessage: vi.fn() }));
vi.mock("../services/OnlineUser.js", () => ({ getOnlineUsersList: vi.fn(() => []) }));
vi.mock("../services/chatUniversity.js", () => ({
  hasSameUniversityUsers: vi.fn().mockResolvedValue(true),
  resolveCanonicalUniversityIds: vi.fn(),
}));
vi.mock("../utils/cloudinaryFiles.js", () => ({
  deleteCloudinaryResource: vi.fn(),
  getSignedEbookUrl: mocks.signedUrl,
  uploadBufferToCloudinary: mocks.uploadBuffer,
}));

const { uploadChatAttachment, readChatAttachment } = await import("../controller/ChatController.js");
const CURRENT_USER = "507f191e810c19729de860ea";
const OTHER_USER = "507f1f77bcf86cd799439012";

const makeResponse = () => ({
  headersSent: false,
  status: vi.fn(function status(code) {
    this.statusCode = code;
    return this;
  }),
  json: vi.fn(function json(body) {
    this.body = body;
    return this;
  }),
});

describe("private chat attachment access", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.conversation = {
      _id: "507f1f77bcf86cd799439011",
      participants: [{ user: OTHER_USER }],
      select: vi.fn().mockReturnThis(),
      lean: vi.fn(async () => ({
        _id: "507f1f77bcf86cd799439011",
        participants: [{ user: OTHER_USER }],
      })),
    };
  });

  it("does not accept an attachment upload from a non-member", async () => {
    const response = makeResponse();
    await uploadChatAttachment({
      params: { id: "507f1f77bcf86cd799439011" },
      user: { _id: CURRENT_USER },
      file: { buffer: Buffer.from([0xff, 0xd8, 0xff, 0x00]), mimetype: "image/jpeg" },
      body: {},
    }, response);

    expect(response.statusCode).toBe(403);
    expect(mocks.uploadBuffer).not.toHaveBeenCalled();
  });

  it("does not sign or serve an attachment to a non-member", async () => {
    const response = makeResponse();
    await readChatAttachment({
      params: {
        id: "507f1f77bcf86cd799439011",
        messageId: "507f1f77bcf86cd799439099",
        attachmentIndex: "0",
      },
      user: { _id: CURRENT_USER },
    }, response);

    expect(response.statusCode).toBe(404);
    expect(mocks.messageFindOne).not.toHaveBeenCalled();
    expect(mocks.signedUrl).not.toHaveBeenCalled();
  });
});
