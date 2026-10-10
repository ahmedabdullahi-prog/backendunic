import * as seatService from "../services/seat.service.js";
import { socketEmitter } from "../socket/socketEmitter.js";

// ─── PUBLIC SEATS ────────────────────────────
export const getSeats = async (req, res) => {
  try {
    const data = await seatService.fetchSeatMap();
    res.json(data);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ─── ADMIN SEATS (has pagination/search/sort params) ──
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
    res.status(201).json(seat);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ─── UPDATE ───────────────────────────────────
export const updateSeat = async (req, res) => {
  try {
    const seat = await seatService.updateSeatService(req.params.id, req.body);
    res.json(seat);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ─── DELETE ───────────────────────────────────
export const deleteSeat = async (req, res) => {
  try {
    await seatService.deleteSeatService(req.params.id);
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