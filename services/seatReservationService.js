import Reservation from "../model/Reservation.js";
import { parsePaginationQuery, buildPaginationMeta } from "../utils/pagination.js";
import { pickAllowedFilters } from "../utils/queryBuilder.js";
import { formatSeatReservation } from "../utils/formatters.js";

export const listSeatReservations = async (query) => {
  const { page, limit, skip } = parsePaginationQuery(query);
  const statusFilter = pickAllowedFilters(query, { status: "status" });

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);

  const filter = {
    ...statusFilter,
    startTime: { $gte: today, $lt: tomorrow },
  };

  const [rows, total] = await Promise.all([
    Reservation.find(filter)
      .populate("user", "name email")
      .populate("seat", "seatNumber zone")
      .sort({ startTime: 1 })
      .skip(skip)
      .limit(limit),
    Reservation.countDocuments(filter),
  ]);

  return {
    data: rows.map(formatSeatReservation),
    pagination: buildPaginationMeta(total, page, limit),
  };
};
