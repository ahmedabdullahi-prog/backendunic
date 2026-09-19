import Reservation from "../model/Reservation.js";
import Seat from "../model/Seat.js";
import User from "../model/User.js";
import { sendSuccess } from "../utils/apiResponse.js";

// ─── GET /api/admin/analytics ─────────────────────────────────────────────────
export const getAnalytics = async (req, res) => {
  try {
    const now = new Date();
    const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
    const todayEnd = new Date(); todayEnd.setHours(23, 59, 59, 999);
    const thirtyDaysAgo = new Date(now); thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    // ── KPIs ────────────────────────────────────────────────────────────────
    const [totalUsers, totalReservations, activeToday] = await Promise.all([
      User.countDocuments({ role: "student" }),
      Reservation.countDocuments(),
      Reservation.countDocuments({
        status: { $in: ["active", "pending"] },
        startTime: { $lte: todayEnd },
        endTime: { $gte: todayStart },
      }),
    ]);

    // ── Peak hour ────────────────────────────────────────────────────────────
    const peakHourAgg = await Reservation.aggregate([
      { $project: { hour: { $hour: "$startTime" } } },
      { $group: { _id: "$hour", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 1 },
    ]);
    const peakHour = peakHourAgg[0]
      ? `${peakHourAgg[0]._id > 12 ? peakHourAgg[0]._id - 12 : peakHourAgg[0]._id}${peakHourAgg[0]._id >= 12 ? "PM" : "AM"}`
      : "—";

    // ── Reservations over last 14 days ───────────────────────────────────────
    const fourteenDaysAgo = new Date(now); fourteenDaysAgo.setDate(fourteenDaysAgo.getDate() - 14);
    const resOverTimeAgg = await Reservation.aggregate([
      { $match: { createdAt: { $gte: fourteenDaysAgo } } },
      {
        $group: {
          _id: { $dateToString: { format: "%m/%d", date: "$createdAt" } },
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]);
    const reservationsOverTime = resOverTimeAgg.map((r) => ({ date: r._id, count: r.count }));

    // ── Zone breakdown ───────────────────────────────────────────────────────
    const zoneAgg = await Reservation.aggregate([
      {
        $lookup: {
          from: "seats", localField: "seat", foreignField: "_id", as: "seatDoc",
        },
      },
      { $unwind: "$seatDoc" },
      { $group: { _id: "$seatDoc.zone", value: { $sum: 1 } } },
    ]);
    const zoneLabels = { general: "General", girls_only: "Girls Only" };
    const zoneBreakdown = zoneAgg.map((z) => ({ name: zoneLabels[z._id] || z._id, value: z.value }));

    // ── Top seats ────────────────────────────────────────────────────────────
    const topSeatsAgg = await Reservation.aggregate([
      { $group: { _id: "$seat", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 8 },
      {
        $lookup: {
          from: "seats", localField: "_id", foreignField: "_id", as: "seatDoc",
        },
      },
      { $unwind: "$seatDoc" },
      { $project: { seatNumber: "$seatDoc.seatNumber", count: 1 } },
    ]);
    const topSeats = topSeatsAgg.map((s) => ({ seatNumber: s.seatNumber, count: s.count }));

    // ── Top students ─────────────────────────────────────────────────────────
    const topStudentsAgg = await Reservation.aggregate([
      { $group: { _id: "$user", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 7 },
      {
        $lookup: {
          from: "users", localField: "_id", foreignField: "_id", as: "userDoc",
        },
      },
      { $unwind: "$userDoc" },
      {
        $project: {
          fullName: "$userDoc.fullName",
          email: "$userDoc.email",
          studentId: "$userDoc.studentId",
          count: 1,
        },
      },
    ]);
    const topStudents = topStudentsAgg;

    // ── Heatmap (day × hour) 7 days × 10 hours (7AM-5PM) ────────────────────
    const heatmapAgg = await Reservation.aggregate([
      {
        $project: {
          dayOfWeek: { $subtract: [{ $dayOfWeek: "$startTime" }, 2] }, // Mon=0
          hour: { $subtract: [{ $hour: "$startTime" }, 7] },       // 7AM=0
        },
      },
      {
        $match: {
          dayOfWeek: { $gte: 0, $lte: 6 },
          hour: { $gte: 0, $lte: 9 },
        },
      },
      {
        $group: {
          _id: { day: "$dayOfWeek", hour: "$hour" },
          count: { $sum: 1 },
        },
      },
    ]);

    const heatmap = Array.from({ length: 7 }, (_, day) => ({
      values: Array.from({ length: 10 }, (__, hour) => {
        const found = heatmapAgg.find((h) => h._id.day === day && h._id.hour === hour);
        return found?.count ?? 0;
      }),
    }));

    // ── Morning vs afternoon (last 7 days by day label) ──────────────────────
    const sevenDaysAgo = new Date(now); sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
    const mvAfternoonAgg = await Reservation.aggregate([
      { $match: { createdAt: { $gte: sevenDaysAgo } } },
      {
        $project: {
          dayOfWeek: { $dayOfWeek: "$startTime" },
          isMorning: { $lt: [{ $hour: "$startTime" }, 12] },
        },
      },
      {
        $group: {
          _id: { dayOfWeek: "$dayOfWeek", isMorning: "$isMorning" },
          count: { $sum: 1 },
        },
      },
    ]);

    const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const mvMap = {};
    for (const r of mvAfternoonAgg) {
      const label = DAY_LABELS[(r._id.dayOfWeek || 1) - 1] || "Unknown";
      const { isMorning } = r._id;
      if (!mvMap[label]) mvMap[label] = { label, morning: 0, afternoon: 0 };
      if (isMorning) mvMap[label].morning += r.count;
      else mvMap[label].afternoon += r.count;
    }
    const morningVsAfternoon = Object.values(mvMap);

    sendSuccess(res, {
      totalUsers,
      totalReservations,
      activeToday,
      peakHour,
      reservationsOverTime,
      zoneBreakdown,
      topSeats,
      topStudents,
      heatmap,
      morningVsAfternoon,
    });
  } catch (err) {
    console.error("getAnalytics error:", err);
    res.status(500).json({ success: false, message: "Error fetching analytics", error: err.message });
  }
};