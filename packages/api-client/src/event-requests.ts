import type {
  EventPipelineSummary,
  EventProposalBody,
  EventProposalSent,
  EventProposalSummary,
  EventRequestBody,
  EventRequestList,
  EventRequestStatus,
  EventRequestSummary,
} from "@mbe/types/schemas";
import {
  EventPipelineSummarySchema,
  EventProposalListSchema,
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

  /** Staff-entered event inquiry (phone/email lead). */
  create(venueId: string, body: EventRequestBody): Promise<EventRequestSummary> {
    return this.client.postOne<EventRequestSummary>(
      `${EVENT_REQUESTS_PATH}?venueId=${encodeURIComponent(venueId)}`,
      body,
      EventRequestSummarySchema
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

  /** Venue-wide pipeline revenue summary (`NEW` / `PROPOSED` / `ACCEPTED`) in cents. */
  pipeline(venueId: string): Promise<EventPipelineSummary> {
    return this.client.getOne<EventPipelineSummary>(
      `${EVENT_REQUESTS_PATH}/pipeline`,
      { venueId },
      EventPipelineSummarySchema
    );
  }

  /** Declines an event request and any open proposals attached to it. */
  decline(venueId: string, id: string): Promise<EventRequestSummary> {
    return this.client.postOne<EventRequestSummary>(
      `${EVENT_REQUESTS_PATH}/${encodeURIComponent(id)}/decline?venueId=${encodeURIComponent(venueId)}`,
      {},
      EventRequestSummarySchema
    );
  }

  /** Lists proposals created for an event request, newest first. */
  listProposals(venueId: string, requestId: string): Promise<EventProposalSummary[]> {
    return this.client.getOne<EventProposalSummary[]>(
      `${EVENT_REQUESTS_PATH}/${encodeURIComponent(requestId)}/proposals`,
      { venueId },
      EventProposalListSchema
    );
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

  /** Rotates the link token of a SENT proposal so staff can copy a fresh shareable link. */
  reissueProposalLink(
    venueId: string,
    requestId: string,
    proposalId: string
  ): Promise<EventProposalSent> {
    return this.client.postOne<EventProposalSent>(
      `${EVENT_REQUESTS_PATH}/${encodeURIComponent(requestId)}/proposals/${encodeURIComponent(proposalId)}/reissue-link?venueId=${encodeURIComponent(venueId)}`,
      {},
      EventProposalSentSchema
    );
  }
}
