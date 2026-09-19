import mongoose from "mongoose";

const userSessionSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
  },
  refreshTokenHash: {
    type: String,
    required: true,
  },
  deviceInfo: {
    type: String,
  },
  ip: {
    type: String,
  },
  userAgent: {
    type: String,
  },
  expiresAt: {
    type: Date,
    required: true,
  },
  revoked: {
    type: Boolean,
    default: false,
  },
}, { timestamps: true });

export default mongoose.model("UserSession", userSessionSchema);
