import { describe, expect, it, vi, beforeEach } from 'vitest';
import * as bookController from '../controller/BookController.js';
import * as seatController from '../controller/SeatController.js';
import registryService from '../services/registry.service.js';
import Book from '../model/Book.js';
import * as seatService from '../services/seat.service.js';
import { registryRepository } from '../repositories/registry.js';
import { userRepository } from '../repositories/user.js';

vi.mock('../model/Book.js');
vi.mock('../services/seat.service.js');
vi.mock('../repositories/registry.js');
vi.mock('../repositories/user.js');
vi.mock('../socket/socketEmitter.js', () => ({
  socketEmitter: {
    emitDashboardStatsUpdated: vi.fn(),
  },
}));

describe('No-Redis Direct Data Flow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('BookController without Redis', () => {
    it('listPublicBooks queries database directly', async () => {
      const mockBooks = [{ _id: 'b1', title: 'Book 1' }];
      Book.find.mockReturnValue({
        select: vi.fn().mockReturnValue({
          sort: vi.fn().mockReturnValue({
            skip: vi.fn().mockReturnValue({
              limit: vi.fn().mockReturnValue({
                lean: vi.fn().mockResolvedValue(mockBooks),
              }),
            }),
          }),
        }),
      });
      Book.countDocuments.mockResolvedValue(1);

      const req = { query: { page: 1, limit: 10, search: '' } };
      const res = { json: vi.fn() };
      const next = vi.fn();

      await bookController.listPublicBooks(req, res, next);

      expect(Book.find).toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: mockBooks,
        books: mockBooks,
        pagination: {
          page: 1,
          limit: 10,
          total: 1,
          totalPages: 1,
        },
      });
    });

    it('getPublicBook queries database directly', async () => {
      const mockBook = { _id: 'b1', title: 'Book 1' };
      Book.findOne.mockReturnValue({
        select: vi.fn().mockResolvedValue(mockBook),
      });

      const req = { params: { id: 'b1' } };
      const res = { json: vi.fn() };
      const next = vi.fn();

      await bookController.getPublicBook(req, res, next);

      expect(Book.findOne).toHaveBeenCalledWith({ _id: 'b1', status: 'active' });
      expect(res.json).toHaveBeenCalledWith({ success: true, data: mockBook });
    });
  });

  describe('SeatController without Redis', () => {
    it('getSeats calls fetchSeatMap directly without cache lookup', async () => {
      const mockSeats = [{ id: 's1', number: 101 }];
      seatService.fetchSeatMap.mockResolvedValue(mockSeats);

      const req = {};
      const res = { json: vi.fn() };

      await seatController.getSeats(req, res);

      expect(seatService.fetchSeatMap).toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith(mockSeats);
    });

    it('createSeat calls createSeatService and returns seat', async () => {
      const newSeat = { id: 's2', number: 102 };
      seatService.createSeatService.mockResolvedValue(newSeat);

      const req = { body: { number: 102 } };
      const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };

      await seatController.createSeat(req, res);

      expect(seatService.createSeatService).toHaveBeenCalledWith({ number: 102 });
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith(newSeat);
    });
  });

  describe('registryService without Redis', () => {
    it('checkUniversityId checks database directly and returns result', async () => {
      const mockRecord = {
        universityId: 'UNI123',
        role: 'student',
        department: 'CS',
        isClaimed: false,
        status: 'active',
      };
      registryRepository.findByUniversityId.mockResolvedValue(mockRecord);

      const result = await registryService.checkUniversityId('UNI123');

      expect(registryRepository.findByUniversityId).toHaveBeenCalledWith('UNI123');
      expect(result).toEqual({
        universityId: 'UNI123',
        accountType: 'student',
        role: 'student',
        department: 'CS',
        isAvailable: true,
      });
    });
  });
});
