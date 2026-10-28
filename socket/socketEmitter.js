/**
 * ============================================================================
 * Socket Emitter Service
 * ============================================================================
 * 
 * Central location for ALL socket.io emissions.
 * Eliminates scattered io.emit() calls across controllers.
 * 
 * Pattern: Each method corresponds to a specific domain event
 * 
 * Usage in controllers:
 * ────────────────────
 * import { socketEmitter } from "./socket/socketEmitter.js";
 * 
 * socketEmitter.emitReservationCreated(reservation);
 * socketEmitter.emitReservationUpdated(reservation);
 * socketEmitter.emitSeatUpdated(seat);
 */

let io = null;

export const initializeSocketEmitter = (socketIOInstance) => {
    io = socketIOInstance;
};

export const getIO = () => io;

export const getSocketEmitter = () => socketEmitter;

export const socketEmitter = {
    /**
     * ─── RESERVATIONS ──────────────────────────────────────────────────────
     */
    emitReservationCreated: (data) => {
        if (!io) return;
        const payload = {
            _id: data._id,
            user: data.user,
            seat: data.seat,
            startTime: data.startTime,
            endTime: data.endTime,
            status: data.status,
            qrCode: data.qrCode,
            createdAt: data.createdAt,
        };
        io.emit("reservation:created", payload);
    },

    emitReservationUpdated: (data) => {
        if (!io) return;
        const payload = {
            _id: data._id,
            user: data.user,
            seat: data.seat,
            status: data.status,
            startTime: data.startTime,
            endTime: data.endTime,
            checkedInAt: data.checkedInAt,
            updatedAt: data.updatedAt,
        };
        io.emit("reservation:updated", payload);
        io.emit("reservationUpdated", payload);
    },

    emitReservationCancelled: (data) => {
        if (!io) return;
        const payload = {
            _id: data._id,
            user: data.user,
            seat: data.seat,
            status: data.status || "cancelled",
            cancelledAt: data.cancelledAt,
            reason: data.cancellationReason,
        };
        io.emit("reservation:cancelled", payload);
        io.emit("reservationUpdated", payload);
    },

    /**
     * ─── SEATS ────────────────────────────────────────────────────────────
     */
    emitSeatUpdated: (data) => {
        if (!io) return;
        io.emit("seat:updated", {
            _id: data._id,
            seatNumber: data.seatNumber,
            floor: data.floor,
            section: data.section,
            zone: data.zone,
            status: data.status,
            reservedBy: data.reservedBy,
            updatedAt: data.updatedAt,
        });
    },

    emitSeatsAvailable: (seats) => {
        if (!io) return;
        io.emit("seats:available", seats);
    },

    /**
     * ─── BORROWS ──────────────────────────────────────────────────────────
     */
    emitBorrowCreated: (data) => {
        if (!io) return;
        io.emit("borrow:created", {
            _id: data._id,
            book: data.book,
            user: data.user,
            status: data.status,
            issueDate: data.issueDate,
            dueDate: data.dueDate,
        });
    },

    emitBorrowReturned: (data) => {
        if (!io) return;
        io.emit("borrow:returned", {
            _id: data._id,
            book: data.book,
            user: data.user,
            returnDate: data.returnDate,
            status: "returned",
        });
    },

    emitBorrowOverdue: (data) => {
        if (!io) return;
        io.emit("borrow:overdue", {
            _id: data._id,
            book: data.book,
            user: data.user,
            dueDate: data.dueDate,
            status: "overdue",
            daysOverdue: Math.floor(
                (new Date() - new Date(data.dueDate)) / (1000 * 60 * 60 * 24)
            ),
        });
    },

    emitBorrowUpdated: (data) => {
        if (!io) return;
        io.emit("borrow:updated", {
            _id: data._id,
            book: data.book,
            user: data.user,
            status: data.status,
            dueDate: data.dueDate,
            updatedAt: data.updatedAt,
        });
    },

    emitNotificationNew: (data) => {
        if (!io) return;
        io.emit("notification:new", {
            _id: data._id,
            user: data.user,
            type: data.type,
            message: data.message,
            read: data.read,
            createdAt: data.createdAt,
        });
    },

    emitNotificationRead: (data) => {
        if (!io) return;
        io.emit("notification:read", {
            _id: data._id,
            user: data.user,
            read: true,
            readAt: data.readAt,
        });
    },

    /**
     * ─── USER STATUS ──────────────────────────────────────────────────────
     */
    emitUserStatusChanged: (data) => {
        if (!io) return;
        const status = data.accountStatus || data.status;
        io.emit("user:status_changed", {
            _id: data._id,
            status,
            accountStatus: status,
            email: data.email,
            reason: data.banReason || undefined,
        });
    },

    /**
     * Emit an event only to a specific user's room (joined as `user:<id>`)
     */
    emitToUser: (userId, event, data) => {
        if (!io) return;
        try {
            io.to(`user:${userId}`).emit(event, data);
        } catch (err) {
            console.warn(`[SocketEmitter] emitToUser error: ${err.message}`);
        }
    },

    /**
     * Forcefully disconnect all sockets for a given user room.
     * Useful to immediately kick a banned user out.
     */
    disconnectUser: async (userId) => {
        if (!io) return;
        try {
            // fetchSockets is available in Socket.IO v4+ and returns connected sockets
            const sockets = await io.in(`user:${userId}`).fetchSockets();
            for (const s of sockets) {
                try {
                    s.disconnect(true);
                } catch (err) {
                    // ignore per-socket errors
                }
            }
        } catch (err) {
            console.warn(`[SocketEmitter] disconnectUser error: ${err.message}`);
        }
    },

    /**
     * ─── ADMIN DASHBOARD ──────────────────────────────────────────────────
     */
    emitDashboardStatsUpdated: (stats = {}) => {
        if (!io) return;
        io.emit("dashboard:stats_updated", {
            activeReservations: stats.activeReservations ?? 0,
            availableSeats: stats.availableSeats ?? 0,
            totalBorrows: stats.totalBorrows ?? 0,
            overdueCount: stats.overdueCount ?? 0,
            newNotifications: stats.newNotifications ?? 0,
            timestamp: new Date(),
        });
    },

    /**
     * ─── COMMUNITY ────────────────────────────────────────────────────────
     */
    emitPostCreated: (post) => {
        if (!io) return;
        io.to("community:feed").emit("post:created", post);
    },

    emitPostDeleted: ({ postId }) => {
        if (!io) return;
        io.to("community:feed").emit("post:deleted", { postId });
    },

    emitPostLiked: (data) => {
        if (!io) return;
        io.to("community:feed").emit("post:like", data);
    },

    emitCommentNew: (data) => {
        if (!io) return;
        io.to("community:feed").emit("comment:new", data);
    },

    emitCommentDeleted: (data) => {
        if (!io) return;
        io.to("community:feed").emit("comment:deleted", data);
    },

    emitChatMessage: (conversationId, message, participants = []) => {
        if (!io) return;
        io.to(`chat:${conversationId}`).emit("chat:message", message);
        const update = {
            conversationId: String(conversationId),
            lastMessage: message?.text,
            lastMessageAt: message?.createdAt,
        };
        for (const participant of participants) {
            const userId = participant?.user?._id ?? participant?.user;
            if (userId) io.to(`user:${userId}`).emit("chat:conversation_updated", update);
        }
    },

    emitChatRead: (conversationId, userId, messageIds) => {
        if (!io) return;
        io.to(`chat:${conversationId}`).emit("chat:read", {
            conversationId: String(conversationId),
            userId: String(userId),
            messageIds,
        });
    },

    emitChatMessageDeleted: (conversationId, messageId) => {
        if (!io) return;
        io.to(`chat:${conversationId}`).emit("chat:message_deleted", {
            conversationId: String(conversationId),
            messageId: String(messageId),
        });
    },

    /**
     * ─── MEETINGS ─────────────────────────────────────────────────────────
     */
    emitMeetingUpdated: (meeting) => {
        if (!io) return;
        io.to("meetings:lobby").emit("meeting:updated", meeting);
        if (meeting?.meetingCode) {
            io.to(`meeting:${meeting.meetingCode}`).emit("meeting:updated", meeting);
        }
    },

    emitMeetingEnded: (meetingCode) => {
        if (!io) return;
        io.to(`meeting:${meetingCode}`).emit("meeting:ended", { meetingCode });
        io.to("meetings:lobby").emit("meeting:ended", { meetingCode });
    },

    emitMeetingChatMessage: (meetingCode, message) => {
        if (!io) return;
        io.to(`meeting:${meetingCode}`).emit("meeting:chat", message);
    },

    /**
     * ─── GENERIC HELPER ───────────────────────────────────────────────────
     * Use only for custom events not covered above
     */
    emit: (event, data) => {
        if (!io) {
            console.warn(`[Socket] io not initialized. Cannot emit "${event}"`);
            return;
        }
        io.emit(event, data);
    },

    /**
     * ─── GROUP MEMBERS ─────────────────────────────────────────────────────
     * Real-time member status and admin level changes
     */
    emitGroupMemberStatusChanged: (data) => {
        if (!io) return;
        io.emit("group:member_status_changed", {
            groupId: data.groupId,
            userId: data.userId,
            status: data.status,
            timestamp: new Date(),
        });
    },

    emitGroupMemberAdminLevelChanged: (data) => {
        if (!io) return;
        io.emit("group:member_admin_level_changed", {
            groupId: data.groupId,
            userId: data.userId,
            adminLevel: data.adminLevel,
            timestamp: new Date(),
        });
    },

    emitGroupMemberRemoved: (data) => {
        if (!io) return;
        io.emit("group:member_removed", {
            groupId: data.groupId,
            userId: data.userId,
            timestamp: new Date(),
        });
    },
};
