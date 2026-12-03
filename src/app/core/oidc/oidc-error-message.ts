/** UI-only mapping. Never expose arbitrary provider error text or change access decisions. */
export function oidcErrorKey(code: string, translate: (key: string) => string): string {
  const fallback = 'auth.errors.OIDC_AUTH_ERROR';
  if (!/^(?:OIDC|AUTHGATE|PEDAGORA_INVITATION)_[A-Z0-9_]+$/.test(code)) return fallback;
  for (const prefix of ['auth.errors.', 'errors.']) {
    const key = prefix + code;
    if (translate(key) !== key) return key;
  }
  const http = /^(?:OIDC_(?:BUSINESS_HTTP|REGISTRATION_HTTP|API_IDENTITY_HTTP|TOKEN_EXCHANGE_FAILED)|PEDAGORA_INVITATION_HTTP)_(\d{3})$/.exec(code);
  if (http) {
    const status = Number(http[1]);
    if (status === 401) return 'auth.errors.AUTHGATE_SESSION_EXPIRED';
    if (status === 403) return 'auth.errors.AUTHGATE_HTTP_FORBIDDEN';
    if (status === 429) return 'auth.errors.AUTHGATE_HTTP_RATE_LIMITED';
    if (status >= 500) return 'auth.errors.AUTHGATE_HTTP_UNAVAILABLE';
    return 'auth.errors.AUTHGATE_HTTP_FAILURE';
  }
  return fallback;
}
