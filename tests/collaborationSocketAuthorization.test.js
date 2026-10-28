import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  meeting: null,
  conversation: null,
  universities: [],
}));

vi.mock("../model/Meeting.js", () => ({
  default: {
    findOne: vi.fn(() => ({
      lean: async () => mocks.meeting,
      attendanceLog: mocks.meeting?.attendanceLog ?? [],
      save: vi.fn(async () => {}),
    })),
  },
}));
vi.mock("../model/User.js", () => ({
  default: {
    find: vi.fn(() => ({
      select: () => ({
        lean: async () => mocks.universities,
      }),
    })),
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
    mocks.universities = [{ _id: "user-1", universityId: "UNI-001" }];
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

  it("rejects joins after the host has ended the meeting", async () => {
    mocks.meeting = {
      ...meetingWith([{ user: "host-user", role: "host" }]),
      endedAt: new Date(),
    };
    const socket = makeSocket("socket-ended", "host-user");
    const io = makeIo();
    registerMeetingSignaling(io, socket);

    await socket.handlers.get("meeting:join-room")({ meetingCode: "ABC123" });

    expect(socket.joined.has("meeting:ABC123")).toBe(false);
    expect(socket.emitted).toContainEqual({
      event: "meeting:join-error",
      payload: { message: "Meeting has ended" },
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

  it("treats a retry from the same socket as an idempotent room join", async () => {
    mocks.meeting = meetingWith([{ user: "user-1", role: "participant" }]);
    const socket = makeSocket("socket-retry", "user-1");
    const io = makeIo();
    registerMeetingSignaling(io, socket);

    await socket.handlers.get("meeting:join-room")({ meetingCode: "RETRY1" });
    await socket.handlers.get("meeting:join-room")({ meetingCode: "RETRY1" });

    expect(socket.emitted.filter(({ event }) => event === "meeting:room-state")).toHaveLength(2);
    expect(socket.emitted.filter(({ event }) => event === "meeting:join-error")).toHaveLength(0);
    expect(socket.emitted.filter(({ event }) => event === "meeting:user-joined")).toHaveLength(1);
  });

  it("restores approved camera and meeting state when a participant reconnects", async () => {
    mocks.meeting = meetingWith([
      { user: "host-user", role: "host" },
      { user: "guest-user", role: "participant" },
    ]);
    const host = makeSocket("socket-reconnect-host", "host-user");
    const previousSocket = makeSocket("socket-reconnect-old", "guest-user");
    const io = makeIo();
    registerMeetingSignaling(io, host);
    registerMeetingSignaling(io, previousSocket);
    await host.handlers.get("meeting:join-room")({ meetingCode: "REJOIN1" });
    await previousSocket.handlers.get("meeting:join-room")({ meetingCode: "REJOIN1" });

    previousSocket.handlers.get("meeting:camera-request")({}, () => {});
    host.handlers.get("meeting:camera-respond")({
      accept: true,
      targetSocketId: previousSocket.id,
    });
    previousSocket.handlers.get("meeting:update-state")({
      isMuted: false,
      hasCameraOn: true,
      handRaised: true,
      cameraTrackId: "camera-before-reconnect",
    });
    previousSocket.handlers.get("disconnect")();

    const reconnectedSocket = makeSocket("socket-reconnect-new", "guest-user");
    registerMeetingSignaling(io, reconnectedSocket);
    await reconnectedSocket.handlers.get("meeting:join-room")({ meetingCode: "REJOIN1" });

    const roomState = reconnectedSocket.emitted.find(({ event }) => event === "meeting:room-state");
    const guest = roomState.payload.participants.find(({ userId }) => userId === "guest-user");
    expect(guest).toMatchObject({
      socketId: reconnectedSocket.id,
      isMuted: false,
      hasCameraOn: false,
      handRaised: true,
      connectionStatus: "connected",
    });
    expect(io.emitted).toContainEqual(expect.objectContaining({
      event: "meeting:user-disconnected",
      payload: expect.objectContaining({ temporary: true }),
    }));
    expect(reconnectedSocket.emitted).toContainEqual(expect.objectContaining({
      event: "meeting:user-joined",
      payload: expect.objectContaining({ reconnected: true }),
    }));

    let cameraLease;
    reconnectedSocket.handlers.get("meeting:camera-request")({}, (result) => {
      cameraLease = result;
    });
    expect(cameraLease).toEqual({ granted: true });
  });

  it("removes a disconnected participant after the reconnect grace period", async () => {
    vi.useFakeTimers();
    try {
      mocks.meeting = meetingWith([
        { user: "host-user", role: "host" },
        { user: "guest-user", role: "participant" },
      ]);
      const host = makeSocket("socket-grace-host", "host-user");
      const guest = makeSocket("socket-grace-guest", "guest-user");
      const io = makeIo();
      registerMeetingSignaling(io, host);
      registerMeetingSignaling(io, guest);
      await host.handlers.get("meeting:join-room")({ meetingCode: "GRACE1" });
      await guest.handlers.get("meeting:join-room")({ meetingCode: "GRACE1" });

      guest.handlers.get("disconnect")();
      const reconnectingUpdate = io.emitted
        .filter(({ event }) => event === "meeting:participants-updated")
        .at(-1);
      expect(reconnectingUpdate.payload.participants).toContainEqual(
        expect.objectContaining({ socketId: guest.id, connectionStatus: "reconnecting" })
      );

      await vi.advanceTimersByTimeAsync(10000);
      await Promise.resolve();

      const finalUpdate = io.emitted
        .filter(({ event }) => event === "meeting:participants-updated")
        .at(-1);
      expect(finalUpdate.payload.participants.map(({ socketId }) => socketId))
        .toEqual([host.id]);
      expect(guest.emitted).toContainEqual(expect.objectContaining({
        event: "meeting:user-disconnected",
        payload: expect.objectContaining({ socketId: guest.id, temporary: false }),
      }));
    } finally {
      vi.useRealTimers();
    }
  });

  it("lets the host enable a camera immediately and requires host approval for participants", async () => {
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

    let hostClaim;
    host.handlers.get("meeting:camera-request")({}, (result) => { hostClaim = result; });
    let guestClaim;
    guest.handlers.get("meeting:camera-request")({}, (result) => { guestClaim = result; });
    expect(hostClaim).toEqual({ granted: true });
    expect(guestClaim).toMatchObject({ granted: false, pending: true });
    expect(io.emitted).toContainEqual({
      room: "socket-host",
      event: "meeting:camera-requested",
      payload: { requesterSocketId: "socket-guest", requesterName: "Ada Lovelace" },
    });

    host.handlers.get("meeting:camera-respond")({ accept: true, targetSocketId: "socket-guest" });
    expect(io.emitted).toContainEqual({
      room: "socket-guest",
      event: "meeting:camera-approved",
      payload: { requesterSocketId: "socket-guest" },
    });

    guest.handlers.get("meeting:camera-request")({}, (result) => { guestClaim = result; });
    expect(guestClaim.granted).toBe(true);
  });

  it("blocks a second screen share and non-presenter cameras while someone is presenting", async () => {
    mocks.meeting = meetingWith([
      { user: "host-user", role: "host" },
      { user: "guest-user", role: "participant" },
      { user: "other-user", role: "participant" },
      { user: "fourth-user", role: "participant" },
      { user: "late-user", role: "participant" },
    ]);
    const host = makeSocket("socket-host-share", "host-user");
    const guest = makeSocket("socket-guest-share", "guest-user");
    const other = makeSocket("socket-other-share", "other-user");
    const fourth = makeSocket("socket-fourth-share", "fourth-user");
    const io = makeIo();
    registerMeetingSignaling(io, host);
    registerMeetingSignaling(io, guest);
    registerMeetingSignaling(io, other);
    registerMeetingSignaling(io, fourth);
    await host.handlers.get("meeting:join-room")({ meetingCode: "CAMSHR" });
    await guest.handlers.get("meeting:join-room")({ meetingCode: "CAMSHR" });
    await other.handlers.get("meeting:join-room")({ meetingCode: "CAMSHR" });
    await fourth.handlers.get("meeting:join-room")({ meetingCode: "CAMSHR" });

    let hostShare;
    host.handlers.get("meeting:screen-share-start")((result) => { hostShare = result; });
    expect(hostShare.granted).toBe(true);

    let guestShare;
    guest.handlers.get("meeting:screen-share-start")((result) => { guestShare = result; });
    expect(guestShare.granted).toBe(false);
    let otherShare;
    other.handlers.get("meeting:screen-share-start")((result) => { otherShare = result; });
    expect(otherShare.granted).toBe(false);

    let guestCam;
    guest.handlers.get("meeting:camera-request")({}, (result) => { guestCam = result; });
    expect(guestCam.granted).toBe(false);
    expect(guestCam.pending).toBeUndefined();
    let fourthCam;
    fourth.handlers.get("meeting:camera-request")({}, (result) => { fourthCam = result; });
    expect(fourthCam.granted).toBe(false);
    expect(fourthCam.pending).toBeUndefined();

    const late = makeSocket("socket-late-share", "late-user");
    registerMeetingSignaling(io, late);
    await late.handlers.get("meeting:join-room")({ meetingCode: "CAMSHR" });
    expect(late.emitted).toContainEqual({ event: "meeting:force-camera-off" });
    let lateCam;
    late.handlers.get("meeting:camera-request")({}, (result) => { lateCam = result; });
    expect(lateCam.granted).toBe(false);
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

    other.handlers.get("meeting:relay-event")({
      event: "meeting:screen-share-requested",
      payload: {},
    });
    expect(io.emitted).toContainEqual(expect.objectContaining({
      room: "socket-other",
      event: "meeting:screen-share-denied",
      payload: expect.objectContaining({ reason: "Another participant is already sharing their screen." }),
    }));

    guest.handlers.get("meeting:screen-share-ended")();
    other.handlers.get("meeting:relay-event")({
      event: "meeting:screen-share-requested",
      payload: {},
    });
    host.handlers.get("meeting:relay-event")({
      event: "meeting:screen-share-approved",
      payload: { requesterSocketId: "socket-other" },
    });
    other.handlers.get("meeting:screen-share-start")((result) => { otherLease = result; });
    expect(otherLease.granted).toBe(true);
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

    mocks.conversation = {
      _id: "conversation-1",
      participants: [{ user: "user-1" }],
    };
    await socket.handlers.get("chat:join")("conversation-1");
    expect(socket.joined.has("chat:conversation-1")).toBe(true);
    socket.handlers.get("chat:leave")("conversation-1");
    expect(socket.joined.has("chat:conversation-1")).toBe(false);
  });

  it("denies room joins when conversation participants no longer share a university", async () => {
    const socket = makeSocket("socket-user", "user-1");
    registerChatSocketHandlers(socket);
    mocks.conversation = {
      _id: "conversation-1",
      participants: [{ user: "user-1" }, { user: "user-2" }],
    };
    mocks.universities = [
      { _id: "user-1", universityId: "UNI-001" },
      { _id: "user-2", universityId: "UNI-002" },
    ];

    await socket.handlers.get("chat:join")("conversation-1");

    expect(socket.joined.has("chat:conversation-1")).toBe(false);
    expect(socket.emitted).toContainEqual({
      event: "chat:join-denied",
      payload: { conversationId: "conversation-1" },
    });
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
