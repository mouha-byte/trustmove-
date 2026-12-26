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

import { api, invalidateGetCache } from '../api/client';
import { ENDPOINTS } from '../api/endpoints';
import type { CreatePaymentInput, CancelPaymentInput, ConfirmLocalPaymentInput } from '../api/api.types';
import type { PaginatedResponse } from '../api/api.types';

/** Row of GET /payments for an admin (table `payments` + client and request labels). */
export interface PaymentRow {
  id: string;
  reference_number: string | null;
  status: string;
  payment_method: string | null;
  payment_provider: string | null;
  amount: number | null;
  paid_at: string | null;
  created_at: string;
  client_name: string | null;
  request_id: string | null;
  request_reference: string | null;
  goods_description: string | null;
}

export class PaymentService {
  /** Every payment, all pages: the totals on the page must be complete. */
  async listAll(): Promise<PaymentRow[]> {
    invalidateGetCache(/^payments/);
    const rows: PaymentRow[] = [];
    for (let page = 1; ; page++) {
      const r = await api.get<PaginatedResponse<PaymentRow>>(`${ENDPOINTS.payments.list}?page=${page}&pageSize=100`);
      rows.push(...r.data);
      if (page >= r.totalPages) return rows;
    }
  }

  /** Asks ClicToPay for the real state of a payment and stores it. */
  async verifyGateway(id: string): Promise<unknown> {
    return api.post<unknown>(ENDPOINTS.payments.verifyGateway(id), {});
  }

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
