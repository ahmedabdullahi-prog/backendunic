import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  conversationFindById: vi.fn(),
  messageCreate: vi.fn(),
  messageFind: vi.fn(),
  messageFindOne: vi.fn(),
  userFind: vi.fn(),
  userFindById: vi.fn(),
  emitChatMessage: vi.fn(),
  notifyNewChatMessage: vi.fn(),
  sameUniversity: vi.fn(),
  groupExists: vi.fn(),
  semesterGroupExists: vi.fn(),
}));

vi.mock("../model/Conversation.js", () => ({
  default: { findById: mocks.conversationFindById },
}));
vi.mock("../model/ChatMessage.js", () => ({
  default: {
    create: mocks.messageCreate,
    find: mocks.messageFind,
    findOne: mocks.messageFindOne,
  },
}));
vi.mock("../model/User.js", () => ({
  default: { find: mocks.userFind, findById: mocks.userFindById },
}));
vi.mock("../model/Group.js", () => ({ default: { exists: mocks.groupExists } }));
vi.mock("../model/SemesterGroup.js", () => ({ default: { exists: mocks.semesterGroupExists } }));
vi.mock("../socket/socketEmitter.js", () => ({
  socketEmitter: { emitChatMessage: mocks.emitChatMessage },
}));
vi.mock("../services/communityHelpers.js", () => ({
  enrichAuthor: vi.fn(async (author) => author),
}));
vi.mock("../services/notificationService.js", () => ({
  notifyNewChatMessage: mocks.notifyNewChatMessage,
}));
vi.mock("../services/chatUniversity.js", () => ({
  hasSameUniversityUsers: mocks.sameUniversity,
  resolveCanonicalUniversityIds: vi.fn(),
}));

const { sendMessage, getMessages } = await import("../controller/ChatController.js");

const CONVERSATION_ID = "507f1f77bcf86cd799439011";
const USER_ID = "507f191e810c19729de860ea";
const OTHER_USER_ID = "507f1f77bcf86cd799439012";

const makeConversation = (participantIds = [USER_ID, OTHER_USER_ID]) => ({
  _id: CONVERSATION_ID,
  type: "private",
  participants: participantIds.map((user) => ({ user })),
  save: vi.fn().mockResolvedValue(undefined),
});

const makeMessage = (text = "Hello") => ({
  _id: "507f1f77bcf86cd799439099",
  text,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  populate: vi.fn().mockResolvedValue({
    toObject: () => ({
      _id: "507f1f77bcf86cd799439099",
      text,
      sender: { _id: USER_ID, name: "Sender" },
    }),
  }),
});

const makeResponse = () => ({
  status: vi.fn(function status(code) {
    this.statusCode = code;
    return this;
  }),
  json: vi.fn(function json(body) {
    this.body = body;
    return this;
  }),
});

const makeRequest = (overrides = {}) => ({
  params: { id: CONVERSATION_ID },
  body: { text: "Hello" },
  headers: {},
  user: { _id: USER_ID },
  ...overrides,
});

describe("private and group chat messages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.sameUniversity.mockResolvedValue(false);
    mocks.groupExists.mockResolvedValue(true);
    mocks.semesterGroupExists.mockResolvedValue(false);
    mocks.userFindById.mockReturnValue({
      select: vi.fn().mockResolvedValue({ privacyPrefs: { allowMessagesFrom: "groups" } }),
    });
    mocks.conversationFindById.mockResolvedValue(makeConversation());
    mocks.messageFindOne.mockResolvedValue(null);
    mocks.messageCreate.mockImplementation(async ({ text }) => makeMessage(text));
    mocks.notifyNewChatMessage.mockResolvedValue(undefined);
    mocks.messageFind.mockReturnValue({
      sort: () => ({
        limit: () => ({
          populate: () => ({
            lean: async () => [],
          }),
        }),
      }),
    });
  });

  it("sends a private message across universities for an authorized participant", async () => {
    const res = makeResponse();

    await sendMessage(makeRequest(), res);

    expect(res.statusCode).toBe(201);
    expect(res.body).toMatchObject({ success: true, message: { text: "Hello" } });
    expect(mocks.messageCreate).toHaveBeenCalledWith(expect.objectContaining({
      conversation: CONVERSATION_ID,
      sender: USER_ID,
      text: "Hello",
    }));
    expect(mocks.emitChatMessage).toHaveBeenCalledOnce();
    expect(mocks.notifyNewChatMessage).toHaveBeenCalledOnce();
    expect(mocks.sameUniversity).not.toHaveBeenCalled();
  });

  it("loads existing private conversation messages without university IDs", async () => {
    const res = makeResponse();

    await getMessages(makeRequest(), res);

    expect(res.body).toEqual({ success: true, messages: [] });
    expect(mocks.sameUniversity).not.toHaveBeenCalled();
  });

  it.each([
    ["missing text", { body: {} }],
    ["non-string text", { body: { text: 12 } }],
    ["oversized text", { body: { text: "x".repeat(4001) } }],
    ["malformed conversation ID", { params: { id: "not-an-id" } }],
  ])("rejects %s as invalid input", async (_label, overrides) => {
    const res = makeResponse();

    await sendMessage(makeRequest(overrides), res);

    expect(res.statusCode).toBe(400);
    expect(mocks.messageCreate).not.toHaveBeenCalled();
  });

  it("returns 404 when the conversation does not exist", async () => {
    mocks.conversationFindById.mockResolvedValue(null);
    const res = makeResponse();

    await sendMessage(makeRequest(), res);

    expect(res.statusCode).toBe(404);
    expect(res.body.message).toBe("Conversation not found");
  });

  it("denies message access to users outside the conversation", async () => {
    mocks.conversationFindById.mockResolvedValue(makeConversation([OTHER_USER_ID]));
    const res = makeResponse();

    await sendMessage(makeRequest(), res);

    expect(res.statusCode).toBe(403);
    expect(mocks.messageCreate).not.toHaveBeenCalled();
  });

  it("returns an existing message for a repeated idempotency key", async () => {
    const existing = makeMessage();
    mocks.messageFindOne.mockResolvedValue(existing);
    const res = makeResponse();

    await sendMessage(makeRequest({
      headers: { "idempotency-key": "message-retry-1" },
    }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.message.text).toBe("Hello");
    expect(mocks.messageCreate).not.toHaveBeenCalled();
    expect(mocks.emitChatMessage).not.toHaveBeenCalled();
    expect(mocks.notifyNewChatMessage).not.toHaveBeenCalled();
  });

  it("rejects reuse of an idempotency key with different content", async () => {
    mocks.messageFindOne.mockResolvedValue(makeMessage("Original"));
    const res = makeResponse();

    await sendMessage(makeRequest({
      headers: { "idempotency-key": "message-retry-1" },
    }), res);

    expect(res.statusCode).toBe(409);
    expect(mocks.messageCreate).not.toHaveBeenCalled();
  });

  it("does not report a saved message as failed if push notification delivery fails", async () => {
    mocks.notifyNewChatMessage.mockRejectedValue(new Error("notification service unavailable"));
    const res = makeResponse();

    await sendMessage(makeRequest({
      headers: { "idempotency-key": "message-retry-1" },
    }), res);

    expect(res.statusCode).toBe(201);
    expect(res.body.success).toBe(true);
  });

  it("returns 500 for unexpected message storage errors", async () => {
    mocks.messageCreate.mockRejectedValue(new Error("database unavailable"));
    const res = makeResponse();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await sendMessage(makeRequest(), res);

    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({ success: false, message: "Failed to send message" });
    errorSpy.mockRestore();
  });

  it("returns message history to a participant and denies malformed IDs", async () => {
    const res = makeResponse();
    await getMessages(makeRequest(), res);
    expect(res.body).toEqual({ success: true, messages: [] });

    const invalidResponse = makeResponse();
    await getMessages(makeRequest({ params: { id: "bad-id" } }), invalidResponse);
    expect(invalidResponse.statusCode).toBe(400);
  });
});
