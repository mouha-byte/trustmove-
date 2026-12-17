export interface OtpDeliveryProvider {
  send(
    recipient: string,
    code: string,
    purpose: string,
    language?: string,
  ): Promise<boolean>;
}
