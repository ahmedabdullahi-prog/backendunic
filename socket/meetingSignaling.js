/**
 * WebRTC signaling for UNISO meetings.
 * In-memory room state for live participant controls.
 */


import Meeting from "../model/Meeting.js";
import User from "../model/User.js";

const liveRooms = new Map();

const RELAY_EVENTS = new Set([
  "meeting:whiteboard-clear",
  "meeting:whiteboard-draw",
  "meeting:whiteboard-laser",
  "meeting:whiteboard-laser-end",
  "meeting:whiteboard-shape",
  "meeting:whiteboard-sticky",
  "meeting:whiteboard-sticky-remove",
  "meeting:whiteboard-text",
  "meeting:notes-updated",
  "meeting:file-shared",
  "meeting:force-tab",
  "meeting:screen-share-requested",
  "meeting:screen-share-approved",
  "meeting:screen-share-denied",
  "meeting:screen-share-request-cancelled",
  "meeting:screen-share-ended",
  "meeting:screen-share-force-stop",
]);
const HOST_RELAY_EVENTS = new Set([
  "meeting:whiteboard-clear",
  "meeting:notes-updated",
  "meeting:file-shared",
  "meeting:force-tab",
  "meeting:screen-share-approved",
  "meeting:screen-share-denied",
  "meeting:screen-share-force-stop",
]);

const idString = (id) => String(id?._id ?? id);

const getRoom = (code) => {
  const key = code.toUpperCase();
  if (!liveRooms.has(key)) {
    liveRooms.set(key, {
      participants: new Map(),
      approvedCameraSocketIds: new Set(),
      pendingCameraSocketIds: new Set(),
      screenShareOwnerSocketId: null,
      approvedScreenShareSocketIds: new Set(),
      pendingScreenShareSocketIds: new Set(),
      allowScreenShare: true,
    });
  }
  return liveRooms.get(key);
};

const serializeParticipants = (room) =>
  [...room.participants.values()].map((p) => ({
    socketId: p.socketId,
    userId: p.userId,
    name: p.name,
    photo: p.photo ?? null,
    role: p.role,
    isMuted: p.isMuted,
    hasCameraOn: p.hasCameraOn,
    handRaised: p.handRaised,
    isScreenSharing: p.isScreenSharing ?? false,
    universityId: p.universityId ?? null,
    screenTrackId: p.screenTrackId ?? null,
    cameraTrackId: p.cameraTrackId ?? null,
    connectionStatus: p.connectionStatus ?? "connected",
  }));

const DISCONNECT_GRACE_MS = 10000;

const clearMediaOwnership = (room, socketId) => {
  room.approvedCameraSocketIds.delete(socketId);
  room.pendingCameraSocketIds.delete(socketId);
  room.approvedScreenShareSocketIds.delete(socketId);
  room.pendingScreenShareSocketIds.delete(socketId);
  if (room.screenShareOwnerSocketId === socketId) room.screenShareOwnerSocketId = null;
};

const forceCamerasOffExcept = (io, room, _code, allowedSocketId) => {
  room.participants.forEach((other, otherSocketId) => {
    if (otherSocketId === allowedSocketId) return;
    const shouldStopCamera = other.hasCameraOn
      || room.approvedCameraSocketIds.has(otherSocketId)
      || room.pendingCameraSocketIds.has(otherSocketId);
    room.approvedCameraSocketIds.delete(otherSocketId);
    room.pendingCameraSocketIds.delete(otherSocketId);
    if (other.hasCameraOn) {
      other.hasCameraOn = false;
      other.cameraTrackId = null;
    }
    if (shouldStopCamera) io.to(otherSocketId).emit("meeting:force-camera-off");
  });
};

export const registerMeetingSignaling = (io, socket) => {
  let currentRoom = null;
  let currentUserId = null;

  const joinMeetingRoom = async ({ meetingCode } = {}) => {
    const userId = socket.data?.userId;
    if (!userId || !meetingCode) {
      socket.emit("meeting:join-error", { message: "Authentication required" });
      return;
    }
    const code = String(meetingCode).toUpperCase();
    let meeting;
    try {
      meeting = await Meeting.findOne({ meetingCode: code }).lean();
    } catch (err) {
      console.error("Error checking meeting authorization:", err);
      socket.emit("meeting:join-error", { message: "Unable to join meeting" });
      return;
    }

    if (!meeting) {
      socket.emit("meeting:join-error", { message: "Meeting not found" });
      return;
    }
    if (meeting.endedAt) {
      socket.emit("meeting:join-error", { message: "Meeting has ended" });
      return;
    }
    const participant = (meeting.participants ?? []).find(
      (p) => idString(p.user) === String(userId)
    );
    const isHost = idString(meeting.hostId) === String(userId) || participant?.role === "host";
    if (!participant || meeting.bannedUsers?.some((id) => idString(id) === String(userId))) {
      socket.emit("meeting:join-error", { message: "Not authorized to join meeting" });
      return;
    }
    if (meeting.isLocked && !isHost) {
      socket.emit("meeting:join-error", { message: "Meeting is locked" });
      return;
    }

    let user;
    try {
      user = await User.findById(userId)
        .select("name photo universityId studentId")
        .lean();
    } catch (err) {
      console.error("Error loading meeting participant profile:", err);
      socket.emit("meeting:join-error", { message: "Unable to load participant profile" });
      return;
    }
    if (!user) {
      socket.emit("meeting:join-error", { message: "User account not found" });
      return;
    }

    if (currentRoom && currentRoom !== code) await leaveRoom();
    const room = getRoom(code);

    const currentParticipant = room.participants.get(socket.id);
    if (currentRoom === code && currentParticipant) {
      if (currentParticipant.disconnectTimer) clearTimeout(currentParticipant.disconnectTimer);
      currentParticipant.disconnectTimer = null;
      currentParticipant.connectionStatus = "connected";
      const existingPeers = [...room.participants.keys()].filter((id) => id !== socket.id);
      socket.emit("meeting:existing-peers", { peers: existingPeers });
      socket.emit("meeting:room-state", {
        meetingCode: code,
        participants: serializeParticipants(room),
      });
      io.to(`meeting:${code}`).emit("meeting:participants-updated", {
        meetingCode: code,
        participants: serializeParticipants(room),
      });
      return;
    }

    let reconnectState = null;
    for (const [existingSocketId, existing] of room.participants) {
      if (existing.userId !== String(userId) || existingSocketId === socket.id) continue;
      const reconnected = existing.connectionStatus === "reconnecting";
      if (reconnected) {
        reconnectState = {
          isMuted: existing.isMuted,
          handRaised: existing.handRaised,
          joinedAt: existing.joinedAt,
          cameraWasApproved: existing.cameraWasApproved,
          cameraWasOn: existing.cameraWasOn,
        };
      }
      if (existing.disconnectTimer) clearTimeout(existing.disconnectTimer);
      room.participants.delete(existingSocketId);
      clearMediaOwnership(room, existingSocketId);
      if (!reconnected) {
        io.to(existingSocketId).emit("meeting:duplicate-session");
      }
      io.to(existingSocketId).emit("meeting:force-camera-off");
      io.to(existingSocketId).emit("meeting:screen-share-force-stop", { targetSocketId: existingSocketId });
      io.to(`meeting:${code}`).emit("meeting:user-disconnected", {
        socketId: existingSocketId,
        userId: String(userId),
        temporary: reconnected,
      });
      const existingSocket = io.sockets.sockets.get(existingSocketId);
      existingSocket?.leave(`meeting:${code}`);
    }

    currentRoom = code;
    currentUserId = String(userId);
    socket.join(`meeting:${code}`);
    room.allowScreenShare = meeting.allowScreenShare !== false;
    if (
      reconnectState?.cameraWasApproved &&
      reconnectState.cameraWasOn &&
      !room.screenShareOwnerSocketId
    ) {
      room.approvedCameraSocketIds.add(socket.id);
    }
    const existingPeers = [...room.participants.keys()].filter((id) => id !== socket.id);
    room.participants.set(socket.id, {
      socketId: socket.id,
      userId: String(userId),
      name: user.name || "Participant",
      photo: user.photo ?? null,
      role: isHost ? "host" : (participant.role || "participant"),
      authRole: isHost ? "host" : (participant.role || "participant"),
      isMuted: reconnectState?.isMuted ?? true,
      hasCameraOn: false,
      handRaised: reconnectState?.handRaised ?? false,
      isScreenSharing: false,
      universityId: user.universityId || user.studentId || null,
      joinedAt: reconnectState?.joinedAt ?? Date.now(),
      connectionStatus: "connected",
    });
    if (room.screenShareOwnerSocketId && room.screenShareOwnerSocketId !== socket.id) {
      socket.emit("meeting:force-camera-off");
    }

    socket.emit("meeting:existing-peers", { peers: existingPeers });
    socket.to(`meeting:${code}`).emit("meeting:user-joined", {
      socketId: socket.id,
      userId: String(userId),
      role: isHost ? "host" : (participant.role || "participant"),
      meetingCode: code,
      reconnected: Boolean(reconnectState),
    });
    socket.emit("meeting:room-state", {
      meetingCode: code,
      participants: serializeParticipants(room),
    });
    io.to(`meeting:${code}`).emit("meeting:participants-updated", {
      meetingCode: code,
      participants: serializeParticipants(room),
    });
  };

  socket.on("meetings:join-lobby", () => {
    socket.join("meetings:lobby");
  });

  socket.on("meeting:create-room", joinMeetingRoom);
  socket.on("meeting:join-room", joinMeetingRoom);

  socket.on("meeting:offer", ({ to, offer }) => {
    const room = currentRoom && liveRooms.get(currentRoom);
    if (!room?.participants.has(socket.id) || !to || !offer || !room.participants.has(to)) return;
    io.to(to).emit("meeting:offer", { from: socket.id, offer });
  });

  socket.on("meeting:answer", ({ to, answer }) => {
    const room = currentRoom && liveRooms.get(currentRoom);
    if (!room?.participants.has(socket.id) || !to || !answer || !room.participants.has(to)) return;
    io.to(to).emit("meeting:answer", { from: socket.id, answer });
  });

  socket.on("meeting:ice-candidate", ({ to, candidate }) => {
    const room = currentRoom && liveRooms.get(currentRoom);
    if (!room?.participants.has(socket.id) || !to || !candidate || !room.participants.has(to)) return;
    io.to(to).emit("meeting:ice-candidate", { from: socket.id, candidate });
  });

  socket.on("meeting:camera-request", (_payload, acknowledge) => {
    const room = currentRoom && liveRooms.get(currentRoom);
    const participant = room?.participants.get(socket.id);
    if (!room || !participant) {
      acknowledge?.({ granted: false, reason: "Join the meeting before enabling your camera." });
      return;
    }
    if (room.screenShareOwnerSocketId && room.screenShareOwnerSocketId !== socket.id) {
      acknowledge?.({ granted: false, reason: "Only the screen-sharing participant can use a camera right now." });
      return;
    }
    const isHostActor = participant.authRole === "host" || participant.authRole === "moderator";
    const alreadyApproved = room.approvedCameraSocketIds.has(socket.id);
    const isPresenter = room.screenShareOwnerSocketId === socket.id;
    if (isHostActor || alreadyApproved || isPresenter) {
      room.pendingCameraSocketIds.delete(socket.id);
      room.approvedCameraSocketIds.add(socket.id);
      acknowledge?.({ granted: true });
      return;
    }
    room.pendingCameraSocketIds.add(socket.id);
    room.participants.forEach((other, otherSocketId) => {
      if (other.authRole !== "host" && other.authRole !== "moderator") return;
      io.to(otherSocketId).emit("meeting:camera-requested", {
        requesterSocketId: socket.id,
        requesterName: participant.name,
      });
    });
    acknowledge?.({ granted: false, pending: true, reason: "Waiting for the host to approve your camera." });
  });

  socket.on("meeting:camera-respond", ({ accept, targetSocketId } = {}) => {
    const room = currentRoom && liveRooms.get(currentRoom);
    const actor = room?.participants.get(socket.id);
    if (!room || !actor || (actor.authRole !== "host" && actor.authRole !== "moderator")) return;
    if (!targetSocketId || !room.participants.has(targetSocketId)) return;
    if (!room.pendingCameraSocketIds.has(targetSocketId)) return;
    room.pendingCameraSocketIds.delete(targetSocketId);
    if (accept) {
      if (room.screenShareOwnerSocketId && room.screenShareOwnerSocketId !== targetSocketId) {
        io.to(targetSocketId).emit("meeting:camera-denied", {
          requesterSocketId: targetSocketId,
          reason: "Only the screen-sharing participant can use a camera right now.",
        });
        return;
      }
      room.approvedCameraSocketIds.add(targetSocketId);
      io.to(targetSocketId).emit("meeting:camera-approved", { requesterSocketId: targetSocketId });
      return;
    }
    io.to(targetSocketId).emit("meeting:camera-denied", { requesterSocketId: targetSocketId });
  });

  socket.on("meeting:camera-cancel", () => {
    const room = currentRoom && liveRooms.get(currentRoom);
    if (!room) return;
    room.pendingCameraSocketIds.delete(socket.id);
    room.participants.forEach((other, otherSocketId) => {
      if (other.authRole !== "host" && other.authRole !== "moderator") return;
      io.to(otherSocketId).emit("meeting:camera-request-cancelled", { requesterSocketId: socket.id });
    });
  });

  socket.on("meeting:camera-release", () => {
    const room = currentRoom && liveRooms.get(currentRoom);
    const participant = room?.participants.get(socket.id);
    if (!room || !participant) return;
    room.approvedCameraSocketIds.delete(socket.id);
    room.pendingCameraSocketIds.delete(socket.id);
    participant.hasCameraOn = false;
    participant.cameraTrackId = null;
    io.to(`meeting:${currentRoom}`).emit("meeting:participants-updated", {
      meetingCode: currentRoom,
      participants: serializeParticipants(room),
    });
  });

  socket.on("meeting:screen-share-start", (acknowledge) => {
    const room = currentRoom && liveRooms.get(currentRoom);
    const participant = room?.participants.get(socket.id);
    if (!room || !participant) {
      acknowledge?.({ granted: false, reason: "Join the meeting before sharing your screen." });
      return;
    }
    const isAuthorized = participant.authRole === "host"
      || room.approvedScreenShareSocketIds.has(socket.id);
    if (!isAuthorized || (!room.allowScreenShare && participant.authRole !== "host")) {
      acknowledge?.({ granted: false, reason: "Screen sharing is not authorized for this meeting." });
      return;
    }
    if (room.screenShareOwnerSocketId && room.screenShareOwnerSocketId !== socket.id) {
      acknowledge?.({ granted: false, reason: "Another participant is already sharing their screen." });
      return;
    }
    room.screenShareOwnerSocketId = socket.id;
    room.approvedScreenShareSocketIds.delete(socket.id);
    room.pendingScreenShareSocketIds.delete(socket.id);
    forceCamerasOffExcept(io, room, currentRoom, socket.id);
    io.to(`meeting:${currentRoom}`).emit("meeting:participants-updated", {
      meetingCode: currentRoom,
      participants: serializeParticipants(room),
    });
    acknowledge?.({ granted: true });
  });

  socket.on("meeting:screen-share-ended", () => {
    const room = currentRoom && liveRooms.get(currentRoom);
    const participant = room?.participants.get(socket.id);
    if (!room || !participant || room.screenShareOwnerSocketId !== socket.id) return;
    room.screenShareOwnerSocketId = null;
    participant.isScreenSharing = false;
    participant.screenTrackId = null;
    io.to(`meeting:${currentRoom}`).emit("meeting:presenter-changed", { presenterId: null });
    io.to(`meeting:${currentRoom}`).emit("meeting:participants-updated", {
      meetingCode: currentRoom,
      participants: serializeParticipants(room),
    });
  });

  socket.on("meeting:update-state", ({ isMuted, hasCameraOn, handRaised, isScreenSharing, presenterId, screenTrackId, cameraTrackId }) => {
    if (!currentRoom) return;
    const room = getRoom(currentRoom);
    const p = room.participants.get(socket.id);
    if (!p) return;

    if (typeof isMuted        === "boolean") p.isMuted        = isMuted;
    if (typeof handRaised     === "boolean") p.handRaised     = handRaised;
    if (hasCameraOn === true && room.approvedCameraSocketIds.has(socket.id)) p.hasCameraOn = true;
    if (hasCameraOn === false) {
      p.hasCameraOn = false;
      p.cameraTrackId = null;
      room.approvedCameraSocketIds.delete(socket.id);
    }
    if (isScreenSharing === true && room.screenShareOwnerSocketId === socket.id) {
      p.isScreenSharing = true;
    }
    if (isScreenSharing === false && room.screenShareOwnerSocketId === socket.id) {
      p.isScreenSharing = false;
      p.screenTrackId = null;
      room.screenShareOwnerSocketId = null;
    }

    if (room.approvedCameraSocketIds.has(socket.id) && cameraTrackId !== undefined) p.cameraTrackId = cameraTrackId;
    if (room.screenShareOwnerSocketId === socket.id && screenTrackId !== undefined) p.screenTrackId = screenTrackId;

    // Broadcast presenter change separately so clients can react
    if (presenterId !== undefined && room.screenShareOwnerSocketId === socket.id) {
      io.to(`meeting:${currentRoom}`).emit("meeting:presenter-changed", {
        presenterId: p.isScreenSharing ? socket.id : null,
      });
    }

    io.to(`meeting:${currentRoom}`).emit("meeting:participants-updated", {
      meetingCode: currentRoom,
      participants: serializeParticipants(room),
    });
  });

  socket.on("meeting:host-action", ({ action, targetSocketId }) => {
    if (!currentRoom) return;
    const room = getRoom(currentRoom);
    const actor = room.participants.get(socket.id);
    if (!actor || (actor.authRole !== "host" && actor.authRole !== "moderator")) return;

    if (action === "mute-all") {
      room.participants.forEach((p, sid) => {
        if (sid !== socket.id) {
          p.isMuted = true;
          io.to(sid).emit("meeting:force-mute");
        }
      });
    } else if (action === "mute-user" && targetSocketId) {
      const target = room.participants.get(targetSocketId);
      if (target) {
        target.isMuted = true;
        io.to(targetSocketId).emit("meeting:force-mute");
      }
    } else if (action === "camera-off" && targetSocketId) {
      if (!room.participants.has(targetSocketId)) return;
      const target = room.participants.get(targetSocketId);
      target.hasCameraOn = false;
      target.cameraTrackId = null;
      room.approvedCameraSocketIds.delete(targetSocketId);
      room.pendingCameraSocketIds.delete(targetSocketId);
      io.to(targetSocketId).emit("meeting:force-camera-off");
    } else if (action === "make-presenter" && targetSocketId) {
      const target = room.participants.get(targetSocketId);
      if (target) {
        target.role = "presenter";
      }
    } else if (action === "remove-user" && targetSocketId) {
      const target = room.participants.get(targetSocketId);
      if (!target || target.authRole === "host") return;
      const wasSharing = room.screenShareOwnerSocketId === targetSocketId;
      clearMediaOwnership(room, targetSocketId);
      if (wasSharing) {
        io.to(`meeting:${currentRoom}`).emit("meeting:presenter-changed", { presenterId: null });
      }
      io.to(targetSocketId).emit("meeting:kicked");
      const targetSocket = io.sockets.sockets.get(targetSocketId);
      if (targetSocket) {
        targetSocket.leave(`meeting:${currentRoom}`);
        room.participants.delete(targetSocketId);
      }

      if (target.userId) {
        Meeting.findOne({ meetingCode: currentRoom })
          .then((meeting) => {
            if (!meeting) return;
            const userIdStr = String(target.userId);
            const alreadyBanned = meeting.bannedUsers?.some((id) => String(id) === userIdStr);
            if (!alreadyBanned) {
              meeting.bannedUsers.push(target.userId);
            }
            meeting.participants = (meeting.participants ?? []).filter(
              (p) => String(p.user) !== userIdStr
            );
            return meeting.save();
          })
          .catch((err) => {
            console.error("Error banning meeting participant:", err);
          });
      }
    }

    io.to(`meeting:${currentRoom}`).emit("meeting:participants-updated", {
      meetingCode: currentRoom,
      participants: serializeParticipants(room),
    });
  });

  const leaveRoom = async () => {
    if (!currentRoom) return;
    const code = currentRoom;
    const userId = currentUserId;
    const roomName = `meeting:${code}`;
    const room = liveRooms.get(code);
    const p = room.participants.get(socket.id);
    currentRoom = null;
    currentUserId = null;
    socket.leave(roomName);

    if (p) {
      if (p.disconnectTimer) clearTimeout(p.disconnectTimer);
      const durationSeconds = Math.floor((Date.now() - p.joinedAt) / 1000);
      room.participants.delete(socket.id);
      clearMediaOwnership(room, socket.id);

      // Update DB with attendance
      try {
        const meeting = await Meeting.findOne({ meetingCode: code });
        if (meeting) {
          let att = meeting.attendanceLog.find((a) => a.user.toString() === p.userId.toString());
          if (!att) {
            meeting.attendanceLog.push({
              user: p.userId,
              name: p.name,
              universityId: p.universityId,
              role: p.role,
              totalDurationSeconds: durationSeconds,
              joinedAt: new Date(p.joinedAt),
              leftAt: new Date()
            });
          } else {
            att.totalDurationSeconds += durationSeconds;
            att.leftAt = new Date();
          }
          await meeting.save();
        }
      } catch (err) {
        console.error("Error saving attendance:", err);
      }
    }

    socket.to(roomName).emit("meeting:user-disconnected", {
      socketId: socket.id,
      userId: p?.userId ?? userId,
      temporary: false,
    });

    io.to(roomName).emit("meeting:participants-updated", {
      meetingCode: code,
      participants: serializeParticipants(room),
    });

    if (room.participants.size === 0) {
      liveRooms.delete(code);
    }
  };

  // Generic relay for whiteboard, notes, etc.
  socket.on("meeting:relay-event", ({ event, payload } = {}) => {
    if (!currentRoom) return;
    const room = liveRooms.get(currentRoom);
    const actor = room?.participants.get(socket.id);
    if (!actor || !RELAY_EVENTS.has(event)) return;
    if (HOST_RELAY_EVENTS.has(event) && actor.authRole !== "host" && actor.authRole !== "moderator") return;

    if (event === "meeting:screen-share-requested") {
      if (actor.authRole === "host" || !room.allowScreenShare) return;
      if (room.screenShareOwnerSocketId && room.screenShareOwnerSocketId !== socket.id) {
        io.to(socket.id).emit("meeting:screen-share-denied", {
          requesterSocketId: socket.id,
          reason: "Another participant is already sharing their screen.",
        });
        return;
      }
      if (room.pendingScreenShareSocketIds.has(socket.id)) return;
      if (room.pendingScreenShareSocketIds.size > 0 && !room.pendingScreenShareSocketIds.has(socket.id)) {
        io.to(socket.id).emit("meeting:screen-share-denied", {
          requesterSocketId: socket.id,
          reason: "Another screen-share request is already pending.",
        });
        return;
      }
      room.pendingScreenShareSocketIds.add(socket.id);
      socket.to(`meeting:${currentRoom}`).emit(event, {
        requesterSocketId: socket.id,
        requesterName: actor.name,
      });
      return;
    }
    if (event === "meeting:screen-share-approved") {
      const targetSocketId = payload?.requesterSocketId;
      if (!room.participants.has(targetSocketId) || !room.pendingScreenShareSocketIds.has(targetSocketId)) return;
      room.pendingScreenShareSocketIds.delete(targetSocketId);
      const activeOwnerId = room.screenShareOwnerSocketId;
      if (activeOwnerId && activeOwnerId !== targetSocketId) {
        io.to(targetSocketId).emit("meeting:screen-share-denied", {
          requesterSocketId: targetSocketId,
          reason: "Another participant is already sharing their screen.",
        });
        socket.to(`meeting:${currentRoom}`).emit("meeting:screen-share-request-cancelled", {
          requesterSocketId: targetSocketId,
        });
        return;
      }
      room.screenShareOwnerSocketId = targetSocketId;
      room.approvedScreenShareSocketIds.add(targetSocketId);
      forceCamerasOffExcept(io, room, currentRoom, targetSocketId);
      io.to(`meeting:${currentRoom}`).emit("meeting:participants-updated", {
        meetingCode: currentRoom,
        participants: serializeParticipants(room),
      });
      io.to(targetSocketId).emit(event, { requesterSocketId: targetSocketId });
      return;
    }
    if (event === "meeting:screen-share-denied") {
      const targetSocketId = payload?.requesterSocketId;
      if (room.participants.has(targetSocketId) && room.pendingScreenShareSocketIds.has(targetSocketId)) {
        room.pendingScreenShareSocketIds.delete(targetSocketId);
        io.to(targetSocketId).emit(event, { requesterSocketId: targetSocketId });
      }
      return;
    }
    if (event === "meeting:screen-share-request-cancelled") {
      room.pendingScreenShareSocketIds.delete(socket.id);
      socket.to(`meeting:${currentRoom}`).emit(event, { requesterSocketId: socket.id });
      return;
    }
    if (event === "meeting:screen-share-force-stop") {
      const targetSocketId = payload?.targetSocketId;
      if (room.participants.has(targetSocketId)) {
        io.to(targetSocketId).emit(event, { targetSocketId });
      }
      return;
    }
    if (event === "meeting:screen-share-ended") {
      if (room.screenShareOwnerSocketId !== socket.id) return;
      room.screenShareOwnerSocketId = null;
      actor.isScreenSharing = false;
      actor.screenTrackId = null;
      io.to(`meeting:${currentRoom}`).emit("meeting:presenter-changed", { presenterId: null });
      io.to(`meeting:${currentRoom}`).emit("meeting:participants-updated", {
        meetingCode: currentRoom,
        participants: serializeParticipants(room),
      });
      return;
    }
    socket.to(`meeting:${currentRoom}`).emit(event, payload);
  });

  // Dedicated focus-timer relay — validated so only host controls propagate.
  // Clients use: socket.emit("meeting:focus-timer", { meetingCode, action, phase, secs })
  socket.on("meeting:focus-timer", ({ action, phase, secs }) => {
    if (!currentRoom) return;
    const room  = getRoom(currentRoom);
    const actor = room.participants.get(socket.id);
    // Only host or moderator may broadcast timer actions
    if (!actor || (actor.authRole !== "host" && actor.authRole !== "moderator")) return;
    socket.to(`meeting:${currentRoom}`).emit("meeting:focus-timer", { action, phase, secs });
  });

  // BUG 1 FIX: Client reconnect — send fresh participant list so the
  // reconnecting client can rebuild its peer connections from current socket IDs.
  socket.on("meeting:request-state", () => {
    if (!currentRoom) return;
    const room = getRoom(currentRoom);
    socket.emit("meeting:room-state", {
      meetingCode:  currentRoom,
      participants: serializeParticipants(room),
    });
  });

  socket.on("meeting:leave-room", leaveRoom);

  socket.on("disconnect", () => {
    if (!currentRoom) return;
    const room = liveRooms.get(currentRoom);
    const p = room?.participants.get(socket.id);
    if (!p) {
      leaveRoom();
      return;
    }
    p.connectionStatus = "reconnecting";
    p.cameraWasApproved = room.approvedCameraSocketIds.has(socket.id);
    p.cameraWasOn = p.hasCameraOn;
    p.hasCameraOn = false;
    p.cameraTrackId = null;
    if (room.screenShareOwnerSocketId === socket.id) {
      p.isScreenSharing = false;
      p.screenTrackId = null;
      room.screenShareOwnerSocketId = null;
      io.to(`meeting:${currentRoom}`).emit("meeting:presenter-changed", { presenterId: null });
    }
    room.approvedCameraSocketIds.delete(socket.id);
    room.pendingCameraSocketIds.delete(socket.id);
    io.to(`meeting:${currentRoom}`).emit("meeting:user-disconnected", {
      socketId: socket.id,
      userId: currentUserId,
      temporary: true,
    });
    io.to(`meeting:${currentRoom}`).emit("meeting:participants-updated", {
      meetingCode: currentRoom,
      participants: serializeParticipants(room),
    });
    p.disconnectTimer = setTimeout(() => {
      p.connectionStatus = "offline";
      leaveRoom();
    }, DISCONNECT_GRACE_MS);
  });
};
