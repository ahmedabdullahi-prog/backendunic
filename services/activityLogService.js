import { DateTime } from 'luxon';
import ActivityLog from '../model/ActivityLog.js';

export const OFFICIAL_TZ = 'Africa/Mogadishu';
export const DAILY_GOAL = 3;

export const getOfficialDateString = (date = new Date()) =>
  DateTime.fromJSDate(date instanceof Date ? date : new Date(date))
    .setZone(OFFICIAL_TZ)
    .toFormat('yyyy-MM-dd');

/**
 * Records a qualifying activity for a user. Idempotent for the same
 * (user, type, refId) pair — upserts so re-runs never double-count.
 */
export const logActivity = async (userId, type, refId = null) => {
  const officialDate = getOfficialDateString();
  try {
    await ActivityLog.updateOne(
      { user: userId, type, ...(refId ? { refId } : { refId: null }) },
      { $setOnInsert: { user: userId, type, refId, officialDate } },
      { upsert: true }
    );
  } catch (err) {
    // Duplicate key on the unique index = already logged, that's fine
    if (err.code !== 11000) console.error('[ActivityLog] write failed:', err.message);
  }
};

/**
 * Returns { streak, completedToday, dailyGoal } for a user.
 * Streak = the number of consecutive calendar days (Africa/Mogadishu)
 * ending today (inclusive) that have at least one qualifying activity.
 * completedToday = distinct activity events logged today (capped at DAILY_GOAL for display).
 */
export const getUserStreakAndGoal = async (userId) => {
  const today = getOfficialDateString();

  // Get distinct officialDate values for this user, sorted descending.
  // Use aggregation to get distinct dates efficiently.
  const distinctDates = await ActivityLog.aggregate([
    { $match: { user: userId } },
    { $group: { _id: '$officialDate' } },
    { $sort: { _id: -1 } },
    { $limit: 365 }, // cap search to last year
  ]);

  const dateSet = new Set(distinctDates.map((d) => d._id));

  // Count today's qualifying activities (distinct type+refId combos)
  const todayActivities = await ActivityLog.countDocuments({
    user: userId,
    officialDate: today,
  });

  // Calculate consecutive streak ending today
  let streak = 0;
  let checkDate = DateTime.fromISO(today, { zone: OFFICIAL_TZ });

  while (true) {
    const dateStr = checkDate.toFormat('yyyy-MM-dd');
    if (!dateSet.has(dateStr)) break;
    streak++;
    checkDate = checkDate.minus({ days: 1 });
  }

  return {
    streak,
    completedToday: Math.min(todayActivities, DAILY_GOAL),
    dailyGoal: DAILY_GOAL,
  };
};
