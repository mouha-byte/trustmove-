import { realApi } from './realApi';
import type { ApiClient } from './client';

export const apiClient: ApiClient = realApi;
export { ApiError, API_BASE_URL } from './http';
export type { ApiClient, RegisterInput, ProProfileInput, RequestInput, OfferInput, StepInput, CreateFeePaymentResult, ProData } from './client';
