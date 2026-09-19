const onlineUsers = new Map(); 
// userId -> Set of socketIds

export function userConnected(userId, socketId) {
  if (!onlineUsers.has(userId)) {
    onlineUsers.set(userId, new Set());
  }
  onlineUsers.get(userId).add(socketId);
}

export function userDisconnected(userId, socketId) {
  if (onlineUsers.has(userId)) {
    const sockets = onlineUsers.get(userId);
    sockets.delete(socketId);
    if (sockets.size === 0) {
      onlineUsers.delete(userId);
    }
  }
}

export function getOnlineUsersCount() {
  return onlineUsers.size;
}

export function getOnlineUsersList() {
  return Array.from(onlineUsers.keys());
}