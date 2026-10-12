import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  meeting: null,
  conversation: null,
}));

vi.mock("../model/Meeting.js", () => ({
  default: { findOne: vi.fn(() => ({ lean: async () => mocks.meeting })) },
}));
vi.mock("../model/Conversation.js", () => ({
  default: {
    findOne: vi.fn(() => ({
      select: () => ({ lean: async () => mocks.conversation }),
    })),
  },
}));

import { registerMeetingSignaling } from "../socket/meetingSignaling.js";
import { registerChatSocketHandlers } from "../socket/chatRooms.js";
import { initializeSocketEmitter, socketEmitter } from "../socket/socketEmitter.js";

const makeSocket = (id, userId) => {
  const handlers = new Map();
  const emitted = [];
  const joined = new Set();
  const left = [];
  const socket = {
    id,
    data: userId ? { userId } : {},
    handlers,
    emitted,
    joined,
    left,
    on: (event, handler) => handlers.set(event, handler),
    emit: (event, payload) => emitted.push({ event, payload }),
    join: (room) => joined.add(room),
    leave: (room) => { joined.delete(room); left.push(room); },
    to: (room) => ({ emit: (event, payload) => emitted.push({ room, event, payload }) }),
  };
  return socket;
};

const makeIo = () => {
  const emitted = [];
  return {
    emitted,
    sockets: { sockets: new Map() },
    to: (room) => ({ emit: (event, payload) => emitted.push({ room, event, payload }) }),
  };
};

const meetingWith = (participants) => ({
  meetingCode: "ABC123",
  hostId: "host-user",
  participants: participants.map(({ user, role }) => ({ user, role })),
  bannedUsers: [],
  isLocked: false,
});

describe("collaboration socket authorization", () => {
  beforeEach(() => {
    mocks.meeting = null;
    mocks.conversation = null;
  });

  it("rejects unauthenticated meeting joins", async () => {
    mocks.meeting = meetingWith([{ user: "user-1", role: "participant" }]);
    const socket = makeSocket("socket-anon");
    const io = makeIo();
    registerMeetingSignaling(io, socket);

    await socket.handlers.get("meeting:join-room")({ meetingCode: "ABC123", userId: "user-1" });

    expect(socket.joined.has("meeting:ABC123")).toBe(false);
    expect(socket.emitted).toContainEqual({
      event: "meeting:join-error",
      payload: { message: "Authentication required" },
    });
  });

  it("uses the authenticated identity and stored role, ignoring spoofed join fields", async () => {
    mocks.meeting = meetingWith([
      { user: "guest-user", role: "participant" },
      { user: "host-user", role: "host" },
    ]);
    const socket = makeSocket("socket-guest", "guest-user");
    const io = makeIo();
    registerMeetingSignaling(io, socket);

    await socket.handlers.get("meeting:join-room")({
      meetingCode: "ABC123",
      userId: "host-user",
      role: "host",
      name: "Spoofed host",
    });

    const state = socket.emitted.find(({ event }) => event === "meeting:room-state");
    expect(socket.joined.has("meeting:ABC123")).toBe(true);
    expect(state.payload.participants).toMatchObject([
      { userId: "guest-user", role: "participant" },
    ]);
  });

  it("does not grant host actions from a client-supplied host role", async () => {
    mocks.meeting = meetingWith([
      { user: "guest-user", role: "participant" },
      { user: "host-user", role: "host" },
    ]);
    const guest = makeSocket("socket-guest", "guest-user");
    const io = makeIo();
    registerMeetingSignaling(io, guest);
    await guest.handlers.get("meeting:join-room")({
      meetingCode: "ABC123",
      role: "host",
    });
    io.emitted.length = 0;

    guest.handlers.get("meeting:host-action")({
      action: "mute-all",
      role: "host",
    });

    expect(io.emitted).toEqual([]);
  });

  it("denies nonparticipants and permits participants to join conversation rooms", async () => {
    const socket = makeSocket("socket-user", "user-1");
    registerChatSocketHandlers(socket);
    mocks.conversation = null;

    await socket.handlers.get("chat:join")("conversation-1");

    expect(socket.joined.size).toBe(0);
    expect(socket.emitted).toContainEqual({
      event: "chat:join-denied",
      payload: { conversationId: "conversation-1" },
    });

    mocks.conversation = { _id: "conversation-1" };
    await socket.handlers.get("chat:join")("conversation-1");
    expect(socket.joined.has("chat:conversation-1")).toBe(true);
  });

  it("scopes private conversation updates to its participants' user rooms", () => {
    const deliveries = [];
    initializeSocketEmitter({
      to: (room) => ({ emit: (event, payload) => deliveries.push({ room, event, payload }) }),
    });

    socketEmitter.emitChatMessage(
      "conversation-1",
      { conversationId: "conversation-1", text: "private message", createdAt: "now" },
      [{ user: "user-1" }, { user: { _id: "user-2" } }],
    );

    expect(deliveries.filter(({ event }) => event === "chat:conversation_updated").map(({ room }) => room))
      .toEqual(["user:user-1", "user:user-2"]);
    expect(deliveries.some(({ room }) => room === undefined || room === "*")).toBe(false);
  });
});
