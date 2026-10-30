import mongoose from "mongoose";

const seatSchema = new mongoose.Schema(
  {
    seatNumber: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },

    section: {
      type: String,
      trim: true,
    },

    zone: {
      type: String,
      enum: ["general", "girls_only"],
      default: "general",
      index: true,
    },

    description: String,

    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    status: {
      type: String,
      enum: ["available", "unavailable", "maintenance"],
      default: "available",
      index: true,
    },
  },
  { timestamps: true }
);

// text search
seatSchema.index({ seatNumber: "text", section: "text" });

export default mongoose.model("Seat", seatSchema);