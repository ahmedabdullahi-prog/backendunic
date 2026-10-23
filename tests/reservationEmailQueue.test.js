import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  jobs: { findOneAndUpdate: vi.fn() },
  sendCreated: vi.fn(),
}));

vi.mock("../model/ReservationEmailJob.js", () => ({ default: mocks.jobs }));
vi.mock("../model/Reservation.js", () => ({ default: { findById: vi.fn() } }));
vi.mock("../services/emailService.js", () => ({
  sendReservationCreatedEmail: mocks.sendCreated,
  sendReservation10minEmail: vi.fn(),
  sendReservationArrivalEmail: vi.fn(),
  sendReservationStartWarningEmail: vi.fn(),
  sendReservationAutoCancelledEmail: vi.fn(),
  sendReservationCompletedEmail: vi.fn(),
}));

const { enqueueReservationEmail, processReservationEmailJobs } =
  await import("../services/reservationEmailQueue.js");

describe("reservation email queue", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-10T00:00:00.000Z"));
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("deduplicates identical event keys but differentiates changed scheduled times", async () => {
    mocks.jobs.findOneAndUpdate.mockResolvedValue({});
    const reservation = { _id: "reservation-1" };

    await enqueueReservationEmail({
      reservation,
      kind: "arrival",
      recipient: "user@example.test",
      payload: { time: "2026-10-11T04:00:00.000Z" },
    });
    await enqueueReservationEmail({
      reservation,
      kind: "arrival",
      recipient: "user@example.test",
      payload: { time: "2026-10-11T04:30:00.000Z" },
    });

    expect(mocks.jobs.findOneAndUpdate.mock.calls.map(([query]) => query.key)).toEqual([
      "reservation-1:arrival:2026-10-11T04:00:00.000Z",
      "reservation-1:arrival:2026-10-11T04:30:00.000Z",
    ]);
  });

  it("records delivery errors and schedules exponential retry", async () => {
    mocks.sendCreated.mockRejectedValue(new Error("SMTP unavailable"));
    const job = {
      reservation: "reservation-1",
      key: "reservation-1:confirmed",
      kind: "confirmed",
      recipient: "user@example.test",
      payload: { name: "Student", seatNumber: "A1", date: "Oct 11", start: "7:00 AM", end: "8:00 AM" },
      attempts: 1,
      save: vi.fn().mockResolvedValue(undefined),
    };
    mocks.jobs.findOneAndUpdate
      .mockResolvedValueOnce(job)
      .mockResolvedValueOnce(null);

    await processReservationEmailJobs(new Date("2026-10-10T00:00:00.000Z"), 1);

    expect(job.status).toBe("pending");
    expect(job.lastError).toBe("SMTP unavailable");
    expect(job.nextAttemptAt.toISOString()).toBe("2026-10-10T00:02:00.000Z");
    expect(job.save).toHaveBeenCalledOnce();
  });
});
