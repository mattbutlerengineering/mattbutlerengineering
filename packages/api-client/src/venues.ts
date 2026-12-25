import type { z } from "zod";
import type {
  PaginatedResponse,
  Venue,
  VenueGroup,
  PublicVenue,
  PublicVenueConfig,
  CreateVenueRequest,
  UpdateVenueRequest,
  CreateVenueGroupRequest,
  UpdateVenueGroupRequest,
  VenueGroupTonight,
  ExtractThemeResponse,
} from "@mbe/types";
import {
  VenueSchema,
  PublicVenueSchema,
  PublicVenueConfigSchema,
  paginatedResponseSchema,
  venueGroupEndpoints,
  venueGroupTonightEndpoint,
  venueThemeEndpoints,
} from "@mbe/types";
import type { ApiClient, QueryParams } from "./client.js";

const venueListSchema: z.ZodSchema<PaginatedResponse<Venue>> = paginatedResponseSchema(VenueSchema);

export class VenuesClient {
  constructor(private client: ApiClient) {}

  /**
   * Brand Match: read colour, font and logo candidates off the venue's website.
   * Nothing is saved; saving is `update` with the chosen theme.
   */
  async extractTheme(venueId: string, url: string): Promise<ExtractThemeResponse["data"]> {
    return (
      await this.client.call(venueThemeEndpoints.extract, {
        params: { id: venueId },
        body: { url },
      })
    ).data;
  }

  /**
   * List venues with optional filters
   */
  async list(
    params: { page?: number; limit?: number; venueGroupId?: string } = {}
  ): Promise<PaginatedResponse<Venue>> {
    return this.client.get<PaginatedResponse<Venue>>(
      "/api/v1/venues",
      params as QueryParams,
      venueListSchema
    );
  }

  /**
   * Get a venue by ID
   */
  async get(id: string): Promise<Venue> {
    return this.client.getOne<Venue>(`/api/v1/venues/${id}`, undefined, VenueSchema);
  }

  /**
   * Get a venue's curated public projection by slug (safe for anonymous
   * callers — used by the public booking widget). Omits `venueGroup`,
   * `venueGroupId`, and the raw `settings` blob (#4022).
   */
  async getBySlug(slug: string): Promise<PublicVenue> {
    return this.client.getOne<PublicVenue>(
      `/api/v1/venues/by-slug/${slug}`,
      undefined,
      PublicVenueSchema
    );
  }

  /**
   * Create a new venue
   */
  async create(data: CreateVenueRequest): Promise<Venue> {
    return this.client.postOne<Venue>("/api/v1/venues", data, VenueSchema);
  }

  /**
   * Update a venue
   */
  async update(id: string, data: UpdateVenueRequest): Promise<Venue> {
    return this.client.patchOne<Venue>(`/api/v1/venues/${id}`, data, VenueSchema);
  }

  /**
   * Delete a venue
   */
  async delete(id: string): Promise<void> {
    await this.client.delete(`/api/v1/venues/${id}`);
  }

  /**
   * Get a venue's public booking-widget config by slug (unauthenticated).
   */
  async getPublicConfig(slug: string): Promise<PublicVenueConfig> {
    return this.client.getOne<PublicVenueConfig>(
      `/public/v1/venues/${slug}`,
      undefined,
      PublicVenueConfigSchema
    );
  }
}

/**
 * Venue group administration. Each method runs the endpoint definition the route
 * in `services/reservations/src/routes/venues.ts` is registered from.
 */
export class VenueGroupsClient {
  constructor(private client: ApiClient) {}

  /**
   * List venue groups
   */
  async list(page = 1, limit = 10): Promise<PaginatedResponse<VenueGroup>> {
    return this.client.call(venueGroupEndpoints.list, {
      query: { page: String(page), limit: String(limit) },
    });
  }

  /**
   * Get a venue group by ID
   */
  async get(id: string): Promise<VenueGroup> {
    return (await this.client.call(venueGroupEndpoints.get, { params: { id } })).data;
  }

  /**
   * Create a new venue group
   */
  async create(data: CreateVenueGroupRequest): Promise<VenueGroup> {
    return (await this.client.call(venueGroupEndpoints.create, { body: data })).data;
  }

  /**
   * Update a venue group
   */
  async update(id: string, data: UpdateVenueGroupRequest): Promise<VenueGroup> {
    return (await this.client.call(venueGroupEndpoints.update, { params: { id }, body: data }))
      .data;
  }

  /**
   * Delete a venue group
   */
  async delete(id: string): Promise<void> {
    await this.client.call(venueGroupEndpoints.delete, { params: { id } });
  }

  /**
   * Counts-only live service metrics for authorized venues in a group (#13699).
   */
  async getVenueGroupTonight(groupId: string): Promise<VenueGroupTonight> {
    return (await this.client.call(venueGroupTonightEndpoint, { params: { groupId } })).data;
  }
}
