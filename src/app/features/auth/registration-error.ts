/** Translate only known registration failures; never display raw server payloads. */
export function registrationErrorKey(error: unknown): string {
  const obj = (value: unknown): Record<string, unknown> | undefined =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown> : undefined;
  const outer = obj(error);
  const original = obj(outer?.['original']);
  const status = original?.['status'] ?? outer?.['status'];
  if (status === 0 || (typeof status === 'number' && status >= 500)) return 'auth.errors.technical';
  if (status === 429) return 'auth.errors.registrationRateLimited';
  if (status === 401) return 'auth.errors.invalidCredentials';
  if (status === 400 || status === 403 || status === 409 || status === 422) {
    let body = original?.['error'] ?? outer?.['error'];
    if (typeof body === 'string' && body.trim().startsWith('{') && body.length < 10000) {
      try { body = JSON.parse(body); } catch { /* use generic refusal */ }
    }
    const record = obj(body);
    const code = typeof body === 'string' ? body.trim() :
      record?.['error'] ?? record?.['code'] ?? outer?.['code'];
    switch (code) {
      case 'auth.application_already_registered': return 'auth.errors.applicationAlreadyRegistered';
      case 'auth.existing_identity_requires_oidc': return 'auth.errors.registrationRequiresSso';
      case 'auth.application_registration.incomplete': return 'auth.errors.registrationIncomplete';
      case 'auth.application_access.not_active':
      case 'auth.account_inactive': return 'auth.errors.registrationAccessInactive';
      case 'Invalid email or password': return 'auth.errors.invalidCredentials';
      default: return 'auth.errors.registrationRejected';
    }
  }
  return 'auth.errors.technical';
}
