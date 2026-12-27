// Reserved names (RFC 2606) that can never receive mail.
const FAKE = /@(.+\.)?(test|example|invalid|localhost)(\.(com|net|org|tn|fr))?$/i;

export const isFakeEmail = (email: string): boolean => FAKE.test(email.trim());
