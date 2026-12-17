/**
 * Payment service — wraps /api/payments endpoints.
 *
 * Contract:
 *   POST   /payments                 -> Payment  (payments:create)
 *   GET    /payments                 -> Payment[] (payments:read:*) ?page&pageSize
 *   GET    /payments/quote?requestId -> { commission, amount, ... } (payments:read:own)
 *   GET    /payments/:id             -> Payment with transactions
 *   POST   /payments/:id/confirm-local -> (SUPER_ADMIN/RESPONSABLE_OPERATIONS) { status, notes }
 *   PATCH  /payments/:id/cancel      -> (payments:cancel) { reason }
 */

import { api } from '../api/client';
import { ENDPOINTS } from '../api/endpoints';
import type { CreatePaymentInput, CancelPaymentInput, ConfirmLocalPaymentInput } from '../api/api.types';
import type { PaginatedResponse } from '../api/api.types';

export class PaymentService {
  async list(page?: number, pageSize?: number): Promise<unknown[]> {
    const params = new URLSearchParams();
    if (page) params.set('page', String(page));
    if (pageSize) params.set('pageSize', String(pageSize));
    const qs = params.toString() ? `?${params.toString()}` : '';
    const response = await api.get<PaginatedResponse<unknown>>(
      `${ENDPOINTS.payments.list}${qs}`,
    );
    return response.data;
  }

  async create(input: CreatePaymentInput): Promise<unknown> {
    return api.post<unknown>(ENDPOINTS.payments.create, input);
  }

  async quote(requestId: string): Promise<unknown> {
    return api.get<unknown>(`${ENDPOINTS.payments.quote}?requestId=${encodeURIComponent(requestId)}`);
  }

  async byId(id: string): Promise<unknown> {
    return api.get<unknown>(ENDPOINTS.payments.byId(id));
  }

  async confirmLocal(id: string, input: ConfirmLocalPaymentInput): Promise<unknown> {
    return api.post<unknown>(ENDPOINTS.payments.confirmLocal(id), input);
  }

  async cancel(id: string, input?: CancelPaymentInput): Promise<unknown> {
    return api.patch<unknown>(ENDPOINTS.payments.cancel(id), input ?? {});
  }
}

export const paymentService = new PaymentService();
