import type { WaitlistEntry, CreateWaitlistEntryRequest } from "@mbe/types";
import { waitlistEndpoints } from "@mbe/types";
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
   * Notify a guest their table is ready
   */
  async notify(id: string): Promise<WaitlistEntry> {
    return (await this.client.call(waitlistEndpoints.notify, { params: { id } })).data;
  }

  /**
   * Mark a waitlist entry as expired
   */
  async expire(id: string): Promise<WaitlistEntry> {
    return (await this.client.call(waitlistEndpoints.expire, { params: { id } })).data;
  }
}
