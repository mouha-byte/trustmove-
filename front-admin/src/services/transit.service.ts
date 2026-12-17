/**
 * Transit service — wraps /api/transits endpoints.
 *
 * Contract:
 *   POST   /transits                 -> Transit  (transits:create)
 *   GET    /transits                 -> Transit[] (transits:read:own|compatible|all)
 *   GET    /transits/:id             -> Transit
 *   DELETE /transits/:id             -> (owner)
 *   GET    /transits/:id/eligible-providers -> User[]
 *   PATCH  /transits/:id/step        -> { step, notes } (transits:monitor)
 */

import { api } from '../api/client';
import { ENDPOINTS } from '../api/endpoints';
import type { Transit, CreateTransitInput, UpdateTransitStepInput } from '../api/api.types';

export class TransitService {
  async list(): Promise<Transit[]> {
    return api.get<Transit[]>(ENDPOINTS.transits.list);
  }

  async create(input: CreateTransitInput): Promise<Transit> {
    return api.post<Transit>(ENDPOINTS.transits.create, input);
  }

  async byId(id: string): Promise<Transit> {
    return api.get<Transit>(ENDPOINTS.transits.byId(id));
  }

  async remove(id: string): Promise<void> {
    await api.delete(ENDPOINTS.transits.remove(id));
  }

  async eligibleProviders(transitId: string): Promise<unknown[]> {
    return api.get<unknown[]>(ENDPOINTS.transits.eligibleProviders(transitId));
  }

  async updateStep(id: string, input: UpdateTransitStepInput): Promise<Transit> {
    return api.patch<Transit>(ENDPOINTS.transits.step(id), input);
  }
}

export const transitService = new TransitService();
