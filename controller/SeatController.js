import * as seatService from "../services/seat.service.js";
import redisClient from "../config/redis.js";
import { socketEmitter } from "../socket/socketEmitter.js";
const SEATS_CACHE_KEY = "seats:map";
const SEATS_CACHE_TTL = 15; // seconds

// ─── PUBLIC SEATS (cached) ────────────────────
export const getSeats = async (req, res) => {
  try {
    const cached = await redisClient.get(SEATS_CACHE_KEY);
    if (cached) {
      return res.json(JSON.parse(cached));
    }

    const data = await seatService.fetchSeatMap();
    await redisClient.set(SEATS_CACHE_KEY, JSON.stringify(data), { EX: SEATS_CACHE_TTL });
    res.json(data);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ─── ADMIN SEATS (not cached — has pagination/search/sort params) ──
export const getAllSeats = async (req, res) => {
  try {
    const data = await seatService.fetchAdminSeats(req.query);
    res.json(data);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ─── CREATE ───────────────────────────────────
export const createSeat = async (req, res) => {
  try {
    const seat = await seatService.createSeatService(req.body);
    await redisClient.del(SEATS_CACHE_KEY);
    res.status(201).json(seat);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ─── UPDATE ───────────────────────────────────
export const updateSeat = async (req, res) => {
  try {
    const seat = await seatService.updateSeatService(req.params.id, req.body);
    await redisClient.del(SEATS_CACHE_KEY);
    res.json(seat);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ─── DELETE ───────────────────────────────────
export const deleteSeat = async (req, res) => {
  try {
    await seatService.deleteSeatService(req.params.id);
    await redisClient.del(SEATS_CACHE_KEY);
    res.json({ message: "Deleted" });
    socketEmitter.emitDashboardStatsUpdated();
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ─── BULK GENERATE ───────────────────────────
export const bulkGenerateSeats = async (req, res) => {
  try {
    const result = await seatService.bulkGenerateSeatsService(req.body);
    await redisClient.del(SEATS_CACHE_KEY);
    res.status(201).json(result);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ─── TIMELINE (not cached — per-seat, per-date) ──
export const getSeatTimeline = async (req, res) => {
  try {
    const data = await seatService.getSeatTimelineService(req.params.id, req.query.date);
    res.json(data);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};