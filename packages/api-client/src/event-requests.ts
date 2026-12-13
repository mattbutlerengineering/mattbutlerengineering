import type {
  EventProposalBody,
  EventProposalSent,
  EventProposalSummary,
  EventRequestList,
  EventRequestStatus,
  EventRequestSummary,
} from "@mbe/types/schemas";
import {
  EventProposalSentSchema,
  EventProposalSummarySchema,
  EventRequestListSchema,
  EventRequestNewCountSchema,
  EventRequestSummarySchema,
} from "@mbe/types/schemas";
import type { ApiClient } from "./client.js";

export interface ListEventRequestsParams {
  venueId: string;
  status?: EventRequestStatus;
  page?: number;
  pageSize?: number;
}

const API_PREFIX = "/api";
const EVENT_REQUESTS_PATH = `${API_PREFIX}/v1/event-requests`;

/** Owner inbox for guests' event requests (The Big Table, #11811). */
export class EventRequestsClient {
  constructor(private client: ApiClient) {}

  list(params: ListEventRequestsParams): Promise<EventRequestList> {
    return this.client.get<EventRequestList>(
      EVENT_REQUESTS_PATH,
      { ...params },
      EventRequestListSchema
    );
  }

  get(venueId: string, id: string): Promise<EventRequestSummary> {
    return this.client.getOne<EventRequestSummary>(
      `${EVENT_REQUESTS_PATH}/${encodeURIComponent(id)}`,
      { venueId },
      EventRequestSummarySchema
    );
  }

  /** Requests still awaiting a response: the nav entry's unread count. */
  async newCount(venueId: string): Promise<number> {
    const result = await this.client.getOne(
      `${EVENT_REQUESTS_PATH}/new-count`,
      { venueId },
      EventRequestNewCountSchema
    );
    return result.count;
  }

  /** Creates or revises the request's draft proposal (The Big Table, #11812). */
  saveProposal(
    venueId: string,
    requestId: string,
    body: EventProposalBody
  ): Promise<EventProposalSummary> {
    return this.client.postOne<EventProposalSummary>(
      `${EVENT_REQUESTS_PATH}/${encodeURIComponent(requestId)}/proposals?venueId=${encodeURIComponent(venueId)}`,
      body,
      EventProposalSummarySchema
    );
  }

  /** Mints the public link. It is returned once and never readable again. */
  sendProposal(venueId: string, requestId: string, proposalId: string): Promise<EventProposalSent> {
    return this.client.postOne<EventProposalSent>(
      `${EVENT_REQUESTS_PATH}/${encodeURIComponent(requestId)}/proposals/${encodeURIComponent(proposalId)}/send?venueId=${encodeURIComponent(venueId)}`,
      {},
      EventProposalSentSchema
    );
  }
}
