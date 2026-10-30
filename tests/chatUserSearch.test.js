import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  userFind: vi.fn(),
  conversationFind: vi.fn(),
  groupExists: vi.fn(),
  semesterGroupExists: vi.fn(),
  onlineUsers: vi.fn(),
  resolveAffiliations: vi.fn(),
}));

vi.mock("../model/User.js", () => ({
  default: { find: mocks.userFind },
}));
vi.mock("../model/Group.js", () => ({
  default: { exists: mocks.groupExists },
}));
vi.mock("../model/SemesterGroup.js", () => ({
  default: { exists: mocks.semesterGroupExists },
}));
vi.mock("../services/OnlineUser.js", () => ({
  getOnlineUsersList: mocks.onlineUsers,
}));
vi.mock("../services/chatUniversity.js", () => ({
  hasSameUniversityUsers: vi.fn().mockResolvedValue(true),
  resolveCanonicalUniversityIds: mocks.resolveAffiliations,
}));
vi.mock("../model/Conversation.js", () => ({ default: { find: mocks.conversationFind } }));
vi.mock("../model/ChatMessage.js", () => ({ default: {} }));
vi.mock("../socket/socketEmitter.js", () => ({ socketEmitter: {} }));
vi.mock("../services/communityHelpers.js", () => ({ enrichAuthor: vi.fn() }));
vi.mock("../services/notificationService.js", () => ({ notifyNewChatMessage: vi.fn() }));
vi.mock("../utils/cloudinaryFiles.js", () => ({
  deleteCloudinaryResource: vi.fn(),
  getSignedEbookUrl: vi.fn(),
  uploadBufferToCloudinary: vi.fn(),
}));

const { searchChatUsers } = await import("../controller/ChatController.js");
const CURRENT_USER = "507f191e810c19729de860ea";
const OTHER_USER = "507f1f77bcf86cd799439012";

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

describe("private chat user search", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.onlineUsers.mockReturnValue([OTHER_USER]);
    mocks.groupExists.mockResolvedValue(false);
    mocks.semesterGroupExists.mockResolvedValue(false);
    mocks.resolveAffiliations.mockImplementation(async (userIds) =>
      new Map(userIds.map((userId) => [String(userId), "UNISO"]))
    );
    mocks.conversationFind.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue([]),
    });
    mocks.userFind.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue([]),
    });
  });

  it("requires a two-character search term", async () => {
    const response = makeResponse();
    await searchChatUsers({ query: { q: "a" }, user: { _id: CURRENT_USER } }, response);
    expect(response.statusCode).toBe(400);
    expect(mocks.userFind).not.toHaveBeenCalled();
  });

  it("supports usernames entered with an @ prefix", async () => {
    const response = makeResponse();

    await searchChatUsers({
      query: { q: "@ari" },
      user: { _id: CURRENT_USER, universityId: "UNI-1" },
    }, response);

    expect(mocks.userFind.mock.calls[0][0].$or).toContainEqual({
      username: { $regex: "ari", $options: "i" },
    });
  });

  it("does not return users whose canonical institution differs from the requester", async () => {
    mocks.userFind.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue([{
        _id: OTHER_USER,
        name: "Ari",
        privacyPrefs: { allowMessagesFrom: "groups" },
      }]),
    });
    mocks.resolveAffiliations.mockResolvedValue(new Map([
      [CURRENT_USER, "UNISO"],
      [OTHER_USER, "OTHER-UNIVERSITY"],
    ]));
    const response = makeResponse();

    await searchChatUsers({
      query: { q: "Ari" },
      user: { _id: CURRENT_USER, universityId: "STUDENT-01" },
    }, response);

    expect(response.body.users).toEqual([]);
    expect(mocks.groupExists).not.toHaveBeenCalled();
  });

  it("allows admins to search verified Registry users without a student affiliation", async () => {
    mocks.userFind.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue([{
        _id: OTHER_USER,
        name: "Ari",
        role: "student",
        privacyPrefs: { allowMessagesFrom: "nobody" },
      }]),
    });
    mocks.resolveAffiliations.mockResolvedValue(new Map([
      [CURRENT_USER, null],
      [OTHER_USER, "UNISO"],
    ]));
    const response = makeResponse();

    await searchChatUsers({
      query: { q: "Ari" },
      user: { _id: CURRENT_USER, role: "admin" },
    }, response);

    expect(response.statusCode).toBeUndefined();
    expect(response.body.users).toHaveLength(1);
    expect(response.body.users[0]).toMatchObject({
      _id: OTHER_USER,
      name: "Ari",
      canMessage: false,
    });
  });

  it("escapes regex input and only searches permitted same-university profile fields", async () => {
    const response = makeResponse();
    await searchChatUsers({
      query: { q: "A.*" },
      user: { _id: CURRENT_USER, universityId: "UNI-1" },
    }, response);

    const query = mocks.userFind.mock.calls[0][0];
    expect(query).toMatchObject({
      _id: { $ne: CURRENT_USER },
      status: "active",
    });
    expect(query).not.toHaveProperty("universityId");
    expect(query.$or).toEqual([
      { name: { $regex: "A\\.\\*", $options: "i" } },
      { fullName: { $regex: "A\\.\\*", $options: "i" } },
      { displayName: { $regex: "A\\.\\*", $options: "i" } },
      { username: { $regex: "A\\.\\*", $options: "i" } },
      { department: { $regex: "A\\.\\*", $options: "i" } },
    ]);
    expect(mocks.userFind.mock.results[0].value.select).toHaveBeenCalledWith(
      "name fullName displayName username photo avatar role department privacyPrefs"
    );
    expect(response.body.users).toEqual([]);
  });

  it("does not expose contact fields and honors message and online privacy", async () => {
    mocks.userFind.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue([{
        _id: OTHER_USER,
        name: "Ari",
        fullName: "Ari Alin",
        displayName: "Ari A.",
        username: "ari",
        photo: null,
        avatar: "avatar.png",
        email: "private@example.test",
        phone: "555-0100",
        role: "student",
        department: "Computing",
        privacyPrefs: { allowMessagesFrom: "nobody", showOnlineStatus: false },
      }]),
    });
    const response = makeResponse();
    await searchChatUsers({
      query: { q: "Ari" },
      user: { _id: CURRENT_USER, universityId: "UNI-1" },
    }, response);

    expect(response.body.users).toEqual([{
      _id: OTHER_USER,
      name: "Ari",
      fullName: "Ari Alin",
      displayName: "Ari A.",
      username: "ari",
      photo: "avatar.png",
      role: "student",
      department: "Computing",
      isOnline: false,
      hasConversation: false,
      canMessage: false,
    }]);
    expect(JSON.stringify(response.body)).not.toContain("private@example.test");
    expect(JSON.stringify(response.body)).not.toContain("555-0100");
    expect(mocks.groupExists).not.toHaveBeenCalled();
  });

  it("only allows new messages to group members when the recipient permits messages from groups", async () => {
    mocks.userFind.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue([{
        _id: OTHER_USER,
        name: "Ari",
        privacyPrefs: { allowMessagesFrom: "groups" },
      }]),
    });
    mocks.groupExists.mockResolvedValue(true);
    const response = makeResponse();
    await searchChatUsers({
      query: { q: "Ari" },
      user: { _id: CURRENT_USER, universityId: "UNI-1" },
    }, response);

    expect(response.body.users[0].canMessage).toBe(true);
    expect(mocks.groupExists).toHaveBeenCalledWith({
      "members.user": { $all: [CURRENT_USER, OTHER_USER] },
    });
  });

  it("keeps an existing private conversation available even when new-message privacy is closed", async () => {
    mocks.userFind.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue([{
        _id: OTHER_USER,
        name: "Ari",
        privacyPrefs: { allowMessagesFrom: "nobody" },
      }]),
    });
    const key = [CURRENT_USER, OTHER_USER].sort().join(":");
    mocks.conversationFind.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue([{ privateKey: key }]),
    });
    const response = makeResponse();

    await searchChatUsers({
      query: { q: "Ari" },
      user: { _id: CURRENT_USER, universityId: "UNI-1" },
    }, response);

    expect(response.body.users[0]).toMatchObject({
      hasConversation: true,
      canMessage: true,
    });
  });
});
