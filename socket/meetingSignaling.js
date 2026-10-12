/**
 * WebRTC signaling for UNISO meetings.
 * In-memory room state for live participant controls.
 */


import Meeting from "../model/Meeting.js";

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
    liveRooms.set(key, { participants: new Map() });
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
  }));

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

    if (currentRoom && currentRoom !== code) await leaveRoom();
    currentRoom = code;
    currentUserId = String(userId);
    socket.join(`meeting:${code}`);
    const room = getRoom(code);
    const existingPeers = [...room.participants.keys()].filter((id) => id !== socket.id);
    room.participants.set(socket.id, {
      socketId: socket.id,
      userId: String(userId),
      name: "User",
      photo: null,
      role: isHost ? "host" : (participant.role || "participant"),
      authRole: isHost ? "host" : (participant.role || "participant"),
      isMuted: true,
      hasCameraOn: false,
      handRaised: false,
      isScreenSharing: false,
      universityId: null,
      joinedAt: Date.now(),
    });

    socket.emit("meeting:existing-peers", { peers: existingPeers });
    socket.to(`meeting:${code}`).emit("meeting:user-joined", {
      socketId: socket.id,
      userId: String(userId),
      role: isHost ? "host" : (participant.role || "participant"),
      meetingCode: code,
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

  socket.on("meeting:update-state", ({ isMuted, hasCameraOn, handRaised, isScreenSharing, presenterId, screenTrackId, cameraTrackId }) => {
    if (!currentRoom) return;
    const room = getRoom(currentRoom);
    const p = room.participants.get(socket.id);
    if (!p) return;

    if (typeof isMuted        === "boolean") p.isMuted        = isMuted;
    if (typeof hasCameraOn    === "boolean") p.hasCameraOn    = hasCameraOn;
    if (typeof handRaised     === "boolean") p.handRaised     = handRaised;
    if (typeof isScreenSharing === "boolean") p.isScreenSharing = isScreenSharing;

    if (screenTrackId !== undefined) p.screenTrackId = screenTrackId;
    if (cameraTrackId !== undefined) p.cameraTrackId = cameraTrackId;

    // Broadcast presenter change separately so clients can react
    if (presenterId !== undefined) {
      io.to(`meeting:${currentRoom}`).emit("meeting:presenter-changed", {
        presenterId: isScreenSharing ? socket.id : null,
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
      io.to(targetSocketId).emit("meeting:force-camera-off");
    } else if (action === "make-presenter" && targetSocketId) {
      const target = room.participants.get(targetSocketId);
      if (target) {
        target.role = "presenter";
      }
    } else if (action === "remove-user" && targetSocketId) {
      const target = room.participants.get(targetSocketId);
      if (!target || target.authRole === "host") return;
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
    const room = getRoom(currentRoom);
    const p = room.participants.get(socket.id);
    if (p) {
      const durationSeconds = Math.floor((Date.now() - p.joinedAt) / 1000);
      room.participants.delete(socket.id);

      // Update DB with attendance
      try {
        const meeting = await Meeting.findOne({ meetingCode: currentRoom });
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

    socket.to(`meeting:${currentRoom}`).emit("meeting:user-disconnected", {
      socketId: socket.id,
      userId: currentUserId,
    });

    io.to(`meeting:${currentRoom}`).emit("meeting:participants-updated", {
      meetingCode: currentRoom,
      participants: serializeParticipants(room),
    });



    if (room.participants.size === 0) {
      liveRooms.delete(currentRoom);
    }

    socket.leave(`meeting:${currentRoom}`);
    currentRoom = null;
    currentUserId = null;
  };

  // Generic relay for whiteboard, notes, etc.
  socket.on("meeting:relay-event", ({ event, payload } = {}) => {
    if (!currentRoom) return;
    const room = liveRooms.get(currentRoom);
    const actor = room?.participants.get(socket.id);
    if (!actor || !RELAY_EVENTS.has(event)) return;
    if (HOST_RELAY_EVENTS.has(event) && actor.authRole !== "host" && actor.authRole !== "moderator") return;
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
    leaveRoom();
  });
};
