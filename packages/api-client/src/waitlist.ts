import type { WaitlistEntry, CreateWaitlistEntryRequest, TimeWaitlistEntry } from "@mbe/types";
import { TIME_WAITLIST_PREFIX, waitlistEndpoints, TimeWaitlistEntrySchema } from "@mbe/types";
import { z } from "zod";
import type { ApiClient } from "./client.js";

/**
 * Authenticated staff-facing client for the waitlist routes — walk-in queue
 * management (add, list, seat, cancel, notify, expire). Each method runs the
 * endpoint definition the route in `services/reservations/src/routes/waitlist.ts`
 * is registered from.
 */
export class WaitlistClient {
  constructor(private client: ApiClient) {}

  /**
   * List waiting entries for a venue
   */
  async list(venueId: string): Promise<WaitlistEntry[]> {
    return (await this.client.call(waitlistEndpoints.list, { query: { venueId } })).data;
  }

  /**
   * Get a waitlist entry by ID
   */
  async get(id: string): Promise<WaitlistEntry> {
    return (await this.client.call(waitlistEndpoints.get, { params: { id } })).data;
  }

  /**
   * Add a guest to the waitlist
   */
  async create(data: CreateWaitlistEntryRequest): Promise<WaitlistEntry> {
    return (await this.client.call(waitlistEndpoints.create, { body: data })).data;
  }

  /**
   * Mark a waitlist entry as seated
   */
  async seat(id: string): Promise<WaitlistEntry> {
    return (await this.client.call(waitlistEndpoints.seat, { params: { id } })).data;
  }

  /**
   * Cancel a waitlist entry
   */
  async cancel(id: string): Promise<WaitlistEntry> {
    return (await this.client.call(waitlistEndpoints.cancel, { params: { id } })).data;
  }

  /**
   * Notify a guest their table is ready. Never retried: it sends a message, and
   * the route answers 502/503 as its final word.
   */
  async notify(id: string): Promise<WaitlistEntry> {
    const options = { maxRetries: 0 };
    return (await this.client.call(waitlistEndpoints.notify, { params: { id } }, options)).data;
  }

  /**
   * Mark a waitlist entry as expired
   */
  async expire(id: string): Promise<WaitlistEntry> {
    return (await this.client.call(waitlistEndpoints.expire, { params: { id } })).data;
  }

  /**
   * List time-based waitlist entries for a venue (optionally filtered by serviceDate YYYY-MM-DD).
   */
  async listTimeBased(venueId: string, serviceDate?: string): Promise<TimeWaitlistEntry[]> {
    return this.client.getOne<TimeWaitlistEntry[]>(
      TIME_WAITLIST_PREFIX,
      serviceDate ? { venueId, serviceDate } : { venueId },
      z.array(TimeWaitlistEntrySchema)
    );
  }
}
