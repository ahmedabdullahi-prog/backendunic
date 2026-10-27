import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  meeting: null,
  conversation: null,
}));

vi.mock("../model/Meeting.js", () => ({
  default: { findOne: vi.fn(() => ({ lean: async () => mocks.meeting })) },
}));
vi.mock("../model/User.js", () => ({
  default: {
    findById: vi.fn(() => ({
      select: () => ({
        lean: async () => ({
          name: "Ada Lovelace",
          photo: "https://example.com/ada.jpg",
          universityId: "UNI-001",
        }),
      }),
    })),
  },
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
  allowScreenShare: true,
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
      { userId: "guest-user", role: "participant", name: "Ada Lovelace", universityId: "UNI-001" },
    ]);
  });

  it("grants the camera to only one concurrent participant and releases it when switched off", async () => {
    mocks.meeting = meetingWith([
      { user: "host-user", role: "host" },
      { user: "guest-user", role: "participant" },
    ]);
    const host = makeSocket("socket-host", "host-user");
    const guest = makeSocket("socket-guest", "guest-user");
    const io = makeIo();
    registerMeetingSignaling(io, host);
    registerMeetingSignaling(io, guest);
    await host.handlers.get("meeting:join-room")({ meetingCode: "CAM001" });
    await guest.handlers.get("meeting:join-room")({ meetingCode: "CAM001" });

    let firstClaim;
    host.handlers.get("meeting:camera-request")({}, (result) => { firstClaim = result; });
    let secondClaim;
    guest.handlers.get("meeting:camera-request")({}, (result) => { secondClaim = result; });
    expect(firstClaim.granted).toBe(true);
    expect(secondClaim.granted).toBe(false);

    host.handlers.get("meeting:camera-release")();
    guest.handlers.get("meeting:camera-request")({}, (result) => { secondClaim = result; });
    expect(secondClaim.granted).toBe(true);
  });

  it("ignores client camera and screen-share state without server-granted ownership", async () => {
    mocks.meeting = meetingWith([{ user: "guest-user", role: "participant" }]);
    const guest = makeSocket("socket-guest", "guest-user");
    const io = makeIo();
    registerMeetingSignaling(io, guest);
    await guest.handlers.get("meeting:join-room")({ meetingCode: "STATE01" });

    guest.handlers.get("meeting:update-state")({
      hasCameraOn: true,
      isScreenSharing: true,
      cameraTrackId: "spoofed-camera",
      screenTrackId: "spoofed-screen",
    });
    const update = io.emitted.filter(({ event }) => event === "meeting:participants-updated").at(-1);
    expect(update.payload.participants[0]).toMatchObject({
      hasCameraOn: false,
      isScreenSharing: false,
      cameraTrackId: null,
      screenTrackId: null,
    });
  });

  it("requires a host-approved screen-share reservation and enforces one active sharer", async () => {
    mocks.meeting = meetingWith([
      { user: "host-user", role: "host" },
      { user: "guest-user", role: "participant" },
      { user: "other-user", role: "participant" },
    ]);
    const host = makeSocket("socket-host", "host-user");
    const guest = makeSocket("socket-guest", "guest-user");
    const other = makeSocket("socket-other", "other-user");
    const io = makeIo();
    registerMeetingSignaling(io, host);
    registerMeetingSignaling(io, guest);
    registerMeetingSignaling(io, other);
    await host.handlers.get("meeting:join-room")({ meetingCode: "SHARE1" });
    await guest.handlers.get("meeting:join-room")({ meetingCode: "SHARE1" });
    await other.handlers.get("meeting:join-room")({ meetingCode: "SHARE1" });

    guest.handlers.get("meeting:relay-event")({
      event: "meeting:screen-share-requested",
      payload: { requesterSocketId: "socket-other", requesterName: "Spoofed" },
    });
    const request = guest.emitted.find(({ event }) => event === "meeting:screen-share-requested");
    expect(request.payload).toMatchObject({
      requesterSocketId: "socket-guest",
      requesterName: "Ada Lovelace",
    });

    host.handlers.get("meeting:relay-event")({
      event: "meeting:screen-share-approved",
      payload: { requesterSocketId: "socket-guest" },
    });
    let guestLease;
    guest.handlers.get("meeting:screen-share-start")((result) => { guestLease = result; });
    expect(guestLease.granted).toBe(true);

    let otherLease;
    other.handlers.get("meeting:screen-share-start")((result) => { otherLease = result; });
    expect(otherLease.granted).toBe(false);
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
