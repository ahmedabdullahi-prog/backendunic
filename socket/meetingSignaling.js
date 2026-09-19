/**
 * WebRTC signaling for UNISO meetings.
 * In-memory room state for live participant controls.
 */


import Meeting from "../model/Meeting.js";

const liveRooms = new Map();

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

  socket.on("meetings:join-lobby", () => {
    socket.join("meetings:lobby");
  });

  socket.on("meeting:create-room", ({ meetingCode, userId, name, photo, role, universityId }) => {
    if (!meetingCode || !userId) return;
    const code = meetingCode.toUpperCase();
    currentRoom = code;
    currentUserId = userId;

    socket.join(`meeting:${code}`);
    const room = getRoom(code);

    room.participants.set(socket.id, {
      socketId: socket.id,
      userId,
      name: name || "User",
      photo: photo ?? null,
      role: role || "participant",
      isMuted: true,
      hasCameraOn: false,
      handRaised: false,
      isScreenSharing: false,
      universityId: universityId ?? null,
      joinedAt: Date.now(),
    });

    socket.to(`meeting:${code}`).emit("meeting:user-joined", {
      socketId:    socket.id,
      userId,
      name:        name || "User",
      photo:       photo ?? null,
      role:        role || "participant",
      universityId: universityId ?? null,
      meetingCode: code,
      participants: serializeParticipants(room),
    });

    io.to(`meeting:${code}`).emit("meeting:participants-updated", {
      meetingCode: code,
      participants: serializeParticipants(room),
    });
  });

  socket.on("meeting:join-room", async ({ meetingCode, userId, name, photo, role, universityId }) => {
    if (!meetingCode || !userId) return;
    const code = meetingCode.toUpperCase();

    try {
      const meeting = await Meeting.findOne({ meetingCode: code }).lean();
      if (meeting && meeting.bannedUsers?.some((id) => String(id) === String(userId))) {
        socket.emit("meeting:kicked");
        return;
      }
    } catch (err) {
      console.error("Error checking meeting ban status:", err);
    }

    currentRoom = code;
    currentUserId = userId;
    socket.join(`meeting:${code}`);
    const room = getRoom(code);

    const existingPeers = [...room.participants.keys()].filter((id) => id !== socket.id);

    room.participants.set(socket.id, {
      socketId: socket.id,
      userId,
      name: name || "User",
      photo: photo ?? null,
      role: role || "participant",
      isMuted: true,
      hasCameraOn: false,
      handRaised: false,
      isScreenSharing: false,
      universityId: universityId ?? null,
      joinedAt: Date.now(),
    });

    socket.emit("meeting:existing-peers", { peers: existingPeers });
    socket.to(`meeting:${code}`).emit("meeting:user-joined", {
      socketId: socket.id,
      userId,
      name: name || "User",
      photo: photo ?? null,
      role: role || "participant",
      universityId: universityId ?? null,
    });

    socket.emit("meeting:room-state", {
      meetingCode: code,
      participants: serializeParticipants(room),
    });

    io.to(`meeting:${code}`).emit("meeting:participants-updated", {
      meetingCode: code,
      participants: serializeParticipants(room),
    });
  });

  socket.on("meeting:offer", ({ to, offer }) => {
    if (!to || !offer) return;
    io.to(to).emit("meeting:offer", { from: socket.id, offer });
  });

  socket.on("meeting:answer", ({ to, answer }) => {
    if (!to || !answer) return;
    io.to(to).emit("meeting:answer", { from: socket.id, answer });
  });

  socket.on("meeting:ice-candidate", ({ to, candidate }) => {
    if (!to || !candidate) return;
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
      io.to(`meeting:${currentRoom}`).emit("meeting:presenter-changed", { presenterId });
    }

    io.to(`meeting:${currentRoom}`).emit("meeting:participants-updated", {
      meetingCode: currentRoom,
      participants: serializeParticipants(room),
    });
  });

  socket.on("meeting:host-action", ({ action, targetSocketId, targetUserId }) => {
    if (!currentRoom) return;
    const room = getRoom(currentRoom);
    const actor = room.participants.get(socket.id);
    if (!actor || (actor.role !== "host" && actor.role !== "moderator")) return;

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
      io.to(targetSocketId).emit("meeting:force-camera-off");
    } else if (action === "make-presenter" && targetSocketId) {
      const target = room.participants.get(targetSocketId);
      if (target) {
        target.role = "presenter";
      }
    } else if (action === "remove-user" && targetSocketId) {
      io.to(targetSocketId).emit("meeting:kicked");
      const targetSocket = io.sockets.sockets.get(targetSocketId);
      if (targetSocket) {
        targetSocket.leave(`meeting:${currentRoom}`);
        room.participants.delete(targetSocketId);
      }

      if (targetUserId) {
        Meeting.findOne({ meetingCode: currentRoom })
          .then((meeting) => {
            if (!meeting) return;
            const userIdStr = String(targetUserId);
            const alreadyBanned = meeting.bannedUsers?.some((id) => String(id) === userIdStr);
            if (!alreadyBanned) {
              meeting.bannedUsers.push(targetUserId);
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
  socket.on("meeting:relay-event", ({ event, payload }) => {
    if (!currentRoom) return;
    socket.to(`meeting:${currentRoom}`).emit(event, payload);
  });

  // Dedicated focus-timer relay — validated so only host controls propagate.
  // Clients use: socket.emit("meeting:focus-timer", { meetingCode, action, phase, secs })
  socket.on("meeting:focus-timer", ({ action, phase, secs }) => {
    if (!currentRoom) return;
    const room  = getRoom(currentRoom);
    const actor = room.participants.get(socket.id);
    // Only host or moderator may broadcast timer actions
    if (!actor || (actor.role !== "host" && actor.role !== "moderator")) return;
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
