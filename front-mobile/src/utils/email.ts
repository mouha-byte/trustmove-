/**
 * Privacy-conscious email masking for display: keeps the first character of
 * the local part and the full domain so the user can recognize the address,
 * e.g. "j***@example.com". Never used for matching or submission.
 */
export function maskEmail(email: string): string {
  const trimmed = email.trim();
  const at = trimmed.lastIndexOf('@');
  if (at <= 0 || at === trimmed.length - 1) return '***';
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  const head = local.slice(0, 1);
  return `${head}***@${domain}`;
}
