/**
 * Offer service — wraps /api/offers endpoints.
 *
 * Contract:
 *   POST   /offers              -> Offer  (offers:create)
 *   GET    /offers              -> Offer[] (offers:read:own|operational|all) ?page&pageSize
 *   GET    /offers/:id          -> Offer
 *   POST   /offers/:id/accept   -> Offer  (offers:select:own) { offerId }
 */

import { api } from '../api/client';
import { ENDPOINTS } from '../api/endpoints';
import type { Offer, CreateOfferInput, SelectOfferInput } from '../api/api.types';
import type { PaginatedResponse } from '../api/api.types';

export class OfferService {
  async list(page?: number, pageSize?: number): Promise<Offer[]> {
    const params = new URLSearchParams();
    if (page) params.set('page', String(page));
    if (pageSize) params.set('pageSize', String(pageSize));
    const qs = params.toString() ? `?${params.toString()}` : '';
    const response = await api.get<PaginatedResponse<Offer>>(
      `${ENDPOINTS.offers.list}${qs}`,
    );
    return response.data;
  }

  async create(input: CreateOfferInput): Promise<Offer> {
    return api.post<Offer>(ENDPOINTS.offers.create, input);
  }

  async byId(id: string): Promise<Offer> {
    return api.get<Offer>(ENDPOINTS.offers.byId(id));
  }

  async accept(offerId: string): Promise<Offer> {
    return api.post<Offer>(ENDPOINTS.offers.accept(offerId), { offerId } as SelectOfferInput);
  }
}

export const offerService = new OfferService();
