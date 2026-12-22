import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** Internal payment status, as stored in payments.status. */
export type ClicToPayState =
  | 'processing'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'refunded';

export interface ClicToPayOrder {
  orderId: string;
  state: ClicToPayState;
  orderStatus: number | null;
  amountMinor: number | null;
  currency: string | null;
  orderNumber: string | null;
  message: string | null;
}

/** ISO 4217 numeric code of the Tunisian dinar, the only currency accepted. */
const TND = '788';
const REQUEST_TIMEOUT_MS = 15_000;

/** Only 2 (deposited) means the money was collected. */
const ORDER_STATUS: Record<number, ClicToPayState> = {
  0: 'processing', // registered, not paid yet
  1: 'processing', // amount held, not collected
  2: 'succeeded',
  3: 'cancelled', // authorization reversed
  4: 'refunded',
  5: 'processing', // 3-D Secure in progress
  6: 'failed', // declined or session expired
};

/** TND has 3 decimals: 12.5 DT -> 12500 millimes. */
export const toMillimes = (amount: number | string) =>
  Math.round(Number(amount) * 1000);

/**
 * ClicToPay (SMT) hosted payment page. The card is typed on ClicToPay's own
 * page and never reaches TrustMove. ClicToPay sends no signed webhook: the
 * payment state is always read server-to-server with `fetchOrder`.
 */
@Injectable()
export class ClicToPayService {
  private readonly logger = new Logger(ClicToPayService.name);

  constructor(private config: ConfigService) {}

  private get settings() {
    return {
      // Accept the full ".../register.do" URL as printed on the merchant sheet.
      baseUrl: this.config
        .get<string>('clictopay.apiUrl', '')
        .replace(/\/(register\.do)?$/, ''),
      userName: this.config.get<string>('clictopay.userName', ''),
      password: this.config.get<string>('clictopay.password', ''),
    };
  }

  isConfigured(): boolean {
    const s = this.settings;
    return !!(s.baseUrl && s.userName && s.password);
  }

  /** POST body, not query string, so the password never lands in URL logs. */
  private async call(action: string, params: Record<string, string>) {
    const { baseUrl, userName, password } = this.settings;
    const res = await fetch(`${baseUrl}/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ userName, password, ...params }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`ClicToPay ${action}: HTTP ${res.status}`);
    const data = (await res.json()) as Record<string, any>;
    const code = String(data.errorCode ?? data.ErrorCode ?? '0');
    if (code !== '0') {
      throw new Error(
        `ClicToPay ${action}: erreur ${code} ${data.errorMessage ?? data.ErrorMessage ?? ''}`,
      );
    }
    return data;
  }

  async register(input: {
    orderNumber: string;
    amount: number;
    currency: string;
    description: string;
    returnUrl: string;
    language?: string;
  }): Promise<{ orderId: string; formUrl: string }> {
    if (input.currency !== 'TND') {
      throw new Error(`ClicToPay: devise non prise en charge ${input.currency}`);
    }
    const data = await this.call('register.do', {
      orderNumber: input.orderNumber,
      amount: String(toMillimes(input.amount)),
      currency: TND,
      returnUrl: input.returnUrl,
      failUrl: input.returnUrl,
      description: input.description,
      language: input.language ?? 'fr',
    });
    if (!data.orderId || !data.formUrl) {
      throw new Error('ClicToPay register.do: réponse incomplète');
    }
    this.logger.log(`Order registered for ${input.orderNumber}`);
    return { orderId: data.orderId, formUrl: data.formUrl };
  }

  async fetchOrder(orderId: string): Promise<ClicToPayOrder> {
    const data = await this.call('getOrderStatusExtended.do', { orderId });
    const raw = data.orderStatus ?? data.OrderStatus;
    const orderStatus = raw === undefined || raw === null ? null : Number(raw);
    const amount = data.amount ?? data.Amount;
    return {
      orderId,
      orderStatus,
      // An unknown status is never treated as final.
      state:
        (orderStatus !== null && ORDER_STATUS[orderStatus]) || 'processing',
      amountMinor: amount === undefined ? null : Number(amount),
      currency: data.currency === undefined ? null : String(data.currency),
      orderNumber: data.orderNumber ?? data.OrderNumber ?? null,
      message: data.actionCodeDescription ?? null,
    };
  }

  /** The paid order must be exactly the one we asked for. */
  matches(
    order: ClicToPayOrder,
    payment: { amount: number | string; reference_number: string },
  ): boolean {
    return (
      order.amountMinor === toMillimes(payment.amount) &&
      order.currency === TND &&
      order.orderNumber === payment.reference_number
    );
  }
}
