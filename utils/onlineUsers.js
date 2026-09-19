// onlineUsers.js
const onlineUsers = new Set();

export const addOnlineUser = (userId) => onlineUsers.add(userId);
export const removeOnlineUser = (userId) => onlineUsers.delete(userId);
export const getOnlineUsers = () => onlineUsers.size;