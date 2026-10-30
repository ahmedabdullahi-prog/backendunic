import mongoose from "mongoose";

const borrowSchema = new mongoose.Schema(
  {
    book: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Book",
      required: [true, "Book is required"],
    },

    borrower: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Borrower is required"],
    },

    borrowedAt: {
      type: Date,
      default: Date.now,
    },

    dueDate: {
      type: Date,
      required: [true, "Due date is required"],
    },

    returnedAt: {
      type: Date,
      default: null,
    },

    returnedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    lostAt: {
      type: Date,
      default: null,
    },

    lostBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    activeBorrow: {
      type: Boolean,
      default() {
        return ["active", "overdue"].includes(this.status);
      },
      select: false,
    },

    status: {
      type: String,
      enum: ["active", "returned", "overdue", "lost"],
      default: "active",
    },

    issuedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Issued by is required"],
    },

    notes: {
      type: String,
      trim: true,
      default: "",
    },

    // Reminder / due notification flags (cron)
    dueSoonReminderSent: { type: Boolean, default: false },
    dueReachedSent: { type: Boolean, default: false },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// ── Virtual: is this borrow overdue? ─────────────────────────────────────────
borrowSchema.virtual("isOverdue").get(function () {
  if (this.status === "returned" || this.status === "lost") return false;
  return new Date() > new Date(this.dueDate);
});

// ── Virtual: days overdue ─────────────────────────────────────────────────────
borrowSchema.virtual("daysOverdue").get(function () {
  if (!this.isOverdue) return 0;
  const diff = new Date() - new Date(this.dueDate);
  return Math.floor(diff / (1000 * 60 * 60 * 24));
});

// ── Indexes ───────────────────────────────────────────────────────────────────
borrowSchema.index({ borrower: 1, status: 1 });
borrowSchema.index({ book: 1, status: 1 });
borrowSchema.index({ dueDate: 1, status: 1 });
borrowSchema.index({ status: 1 });
borrowSchema.index({ createdAt: -1 });
borrowSchema.index(
  { book: 1, borrower: 1 },
  { unique: true, partialFilterExpression: { activeBorrow: true } }
);

const Borrow = mongoose.model("Borrow", borrowSchema);
export default Borrow;