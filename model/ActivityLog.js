import mongoose from 'mongoose';

// Tracks qualifying student activities for streak + daily goal calculation.
// Qualifying events: 'borrow' (borrowed a book), 'reservation_checkin' (checked into library seat),
// 'book_view' (viewed a book detail — at most once per book per day per user)
const activityLogSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: {
      type: String,
      enum: ['borrow', 'return', 'reservation_checkin', 'book_view'],
      required: true,
    },
    // Optional reference to the source document
    refId: { type: mongoose.Schema.Types.ObjectId, default: null },
    // The official date (Africa/Mogadishu timezone) on which this activity occurred
    // Stored as a plain date string 'YYYY-MM-DD' to make day-level deduplication easy
    officialDate: { type: String, required: true, index: true },
  },
  { timestamps: true }
);

// One borrow/checkin per refId per user (prevents double-count on upsert)
activityLogSchema.index({ user: 1, type: 1, refId: 1 }, { unique: true, sparse: true });
// Efficient streak/daily-goal queries
activityLogSchema.index({ user: 1, officialDate: 1 });
activityLogSchema.index({ createdAt: -1 });

export default mongoose.model('ActivityLog', activityLogSchema);
