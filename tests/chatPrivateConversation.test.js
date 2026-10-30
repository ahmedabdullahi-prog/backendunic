import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  userFind: vi.fn(),
  userFindById: vi.fn(),
  conversationFindOne: vi.fn(),
  conversationFindById: vi.fn(),
  conversationCreate: vi.fn(),
  groupExists: vi.fn(),
  semesterGroupExists: vi.fn(),
  onlineUsers: vi.fn(),
  sameUniversity: vi.fn(),
}));

vi.mock("../model/User.js", () => ({
  default: { find: mocks.userFind, findById: mocks.userFindById },
}));
vi.mock("../model/Conversation.js", () => ({
  default: {
    findOne: mocks.conversationFindOne,
    findById: mocks.conversationFindById,
    create: mocks.conversationCreate,
  },
}));
vi.mock("../model/Group.js", () => ({ default: { exists: mocks.groupExists } }));
vi.mock("../model/SemesterGroup.js", () => ({ default: { exists: mocks.semesterGroupExists } }));
vi.mock("../services/chatUniversity.js", () => ({
  hasSameUniversityUsers: mocks.sameUniversity,
  resolveCanonicalUniversityIds: vi.fn(),
}));
vi.mock("../services/OnlineUser.js", () => ({ getOnlineUsersList: mocks.onlineUsers }));
vi.mock("../socket/socketEmitter.js", () => ({ socketEmitter: {} }));
vi.mock("../services/communityHelpers.js", () => ({
  enrichAuthor: vi.fn(async (author) => author),
}));
vi.mock("../services/notificationService.js", () => ({ notifyNewChatMessage: vi.fn() }));
vi.mock("../utils/cloudinaryFiles.js", () => ({
  deleteCloudinaryResource: vi.fn(),
  getSignedEbookUrl: vi.fn(),
  uploadBufferToCloudinary: vi.fn(),
}));

const { getOrCreatePrivate } = await import("../controller/ChatController.js");
const CURRENT_USER = "507f191e810c19729de860ea";
const OTHER_USER = "507f1f77bcf86cd799439012";
const OTHER_PARTICIPANT = "507f1f77bcf86cd799439013";
const CONVERSATION_ID = "507f1f77bcf86cd799439099";
const PRIVATE_KEY = [CURRENT_USER, OTHER_USER].sort().join(":");

const existingConversation = {
  _id: CONVERSATION_ID,
  type: "private",
  privateKey: PRIVATE_KEY,
  participants: [{ user: CURRENT_USER }, { user: OTHER_USER }],
  createdBy: CURRENT_USER,
};

const populatedConversation = {
  ...existingConversation,
  participants: [
    { user: { _id: CURRENT_USER, name: "Sam" }, unreadCount: 0 },
    { user: { _id: OTHER_USER, name: "Riley" }, unreadCount: 0 },
  ],
  createdBy: { _id: CURRENT_USER, name: "Sam" },
};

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

const makeRequest = (userId = OTHER_USER, role = "student") => ({
  params: { userId },
  user: { _id: CURRENT_USER, role },
});

const configureUsers = (
  privacyPrefs = { allowMessagesFrom: "groups" },
  recipientRole = "student",
  recipientUniversityId = "UNI-1"
) => {
  mocks.userFind.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    lean: vi.fn().mockResolvedValue([
      { _id: CURRENT_USER, universityId: "UNI-1" },
      { _id: OTHER_USER, universityId: "UNI-1" },
    ]),
  });
  let firstRecipientLookup = true;
  mocks.userFindById.mockImplementation((id) => ({
    select: vi.fn((fields) => {
      if (firstRecipientLookup && String(id).toLowerCase() === OTHER_USER) {
        firstRecipientLookup = false;
        return Promise.resolve({
          _id: OTHER_USER,
          status: "active",
          role: recipientRole,
          universityId: recipientUniversityId,
          privacyPrefs,
        });
      }
      return {
        lean: vi.fn().mockResolvedValue({
          privacyPrefs: { showOnlineStatus: true },
        }),
      };
    }),
  }));
  mocks.conversationFindById.mockImplementation(() => {
    const query = {
      populate: vi.fn(() => query),
      lean: vi.fn().mockResolvedValue(populatedConversation),
    };
    return query;
  });
};

describe("private conversation creation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    configureUsers();
    mocks.conversationFindOne.mockResolvedValue(null);
    mocks.conversationCreate.mockResolvedValue(existingConversation);
    mocks.groupExists.mockResolvedValue(false);
    mocks.semesterGroupExists.mockResolvedValue(false);
    mocks.onlineUsers.mockReturnValue([]);
    mocks.sameUniversity.mockResolvedValue(true);
  });

  it("reuses an existing conversation even if the recipient has closed new-message requests", async () => {
    configureUsers({ allowMessagesFrom: "nobody" }, "teacher", "UNI-2");
    mocks.sameUniversity.mockResolvedValue(false);
    mocks.conversationFindOne.mockResolvedValue(existingConversation);
    const response = makeResponse();

    await getOrCreatePrivate(makeRequest(), response);

    expect(response.body).toMatchObject({
      success: true,
      conversation: { _id: CONVERSATION_ID, type: "private" },
    });
    expect(mocks.conversationCreate).not.toHaveBeenCalled();
    expect(mocks.sameUniversity).not.toHaveBeenCalled();
  });

  it("finds and preserves a legacy conversation without a private key", async () => {
    configureUsers({ allowMessagesFrom: "nobody" });
    const legacyConversation = {
      ...existingConversation,
      privateKey: null,
      save: vi.fn().mockResolvedValue(undefined),
    };
    mocks.conversationFindOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(legacyConversation);
    const response = makeResponse();

    await getOrCreatePrivate(makeRequest(), response);

    expect(legacyConversation.privateKey).toBe(PRIVATE_KEY);
    expect(legacyConversation.save).toHaveBeenCalledOnce();
    expect(mocks.conversationCreate).not.toHaveBeenCalled();
    expect(response.body).toMatchObject({
      success: true,
      conversation: { _id: CONVERSATION_ID },
    });
  });

  it("does not create a new conversation against the recipient's group-only privacy setting", async () => {
    const response = makeResponse();

    await getOrCreatePrivate(makeRequest(), response);

    expect(response.statusCode).toBe(403);
    expect(mocks.conversationCreate).not.toHaveBeenCalled();
  });

  it.each([
    ["student", "student", "UNI-2"],
    ["student", "teacher", "UNI-2"],
    ["teacher", "student", "UNI-2"],
    ["teacher", "teacher", "UNI-2"],
    ["admin", "student", "UNI-2"],
    ["student", "student", null],
    ["admin", "teacher", null],
  ])("allows %s to message a %s with cross-institution or missing affiliation", async (
    senderRole,
    recipientRole,
    recipientUniversityId
  ) => {
    configureUsers({ allowMessagesFrom: "groups" }, recipientRole, recipientUniversityId);
    mocks.sameUniversity.mockResolvedValue(false);
    mocks.groupExists.mockResolvedValue(true);
    const response = makeResponse();

    await getOrCreatePrivate(makeRequest(OTHER_USER, senderRole), response);

    expect(mocks.conversationCreate).toHaveBeenCalledWith(expect.objectContaining({
      type: "private",
      privateKey: PRIVATE_KEY,
      participants: [{ user: CURRENT_USER }, { user: OTHER_USER }],
    }));
    expect(response.body).toMatchObject({
      success: true,
      conversation: { _id: CONVERSATION_ID },
    });
    expect(mocks.sameUniversity).not.toHaveBeenCalled();
  });

  it("recovers a concurrent create through the unique private key", async () => {
    configureUsers();
    mocks.groupExists.mockResolvedValue(true);
    mocks.conversationFindOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(existingConversation);
    mocks.conversationCreate.mockRejectedValue({ code: 11000 });
    const response = makeResponse();

    await getOrCreatePrivate(makeRequest(), response);

    expect(mocks.conversationCreate).toHaveBeenCalledWith(expect.objectContaining({
      privateKey: PRIVATE_KEY,
      type: "private",
    }));
    expect(response.body).toMatchObject({
      success: true,
      conversation: { _id: CONVERSATION_ID },
    });
  });

  it("rejects opening a private conversation with the current account", async () => {
    const response = makeResponse();

    await getOrCreatePrivate(makeRequest(CURRENT_USER.toUpperCase()), response);

    expect(response.statusCode).toBe(400);
    expect(mocks.conversationCreate).not.toHaveBeenCalled();
  });

  it("does not let an admin open a conversation they are not a participant in", async () => {
    mocks.conversationFindOne.mockResolvedValue({
      ...existingConversation,
      participants: [{ user: CURRENT_USER }, { user: OTHER_PARTICIPANT }],
    });
    const response = makeResponse();

    await getOrCreatePrivate(makeRequest(OTHER_USER, "admin"), response);

    expect(response.statusCode).toBe(403);
    expect(response.body.message).toBe("Not a participant");
  });
});
