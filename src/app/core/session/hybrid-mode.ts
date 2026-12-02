/** Session routing only; neither a marker nor a token's presence grants access. */
export type AuthenticationMode = 'legacy' | 'oidc';
export function restoreAuthenticationMode(configured: AuthenticationMode, tab: string | null,
  persistent: string | null, hasPersistentCredential: boolean): AuthenticationMode {
  if (configured === 'legacy') return 'legacy';
  if (tab === 'legacy' || tab === 'oidc') return tab;
  return persistent === 'legacy' && hasPersistentCredential ? 'legacy' : 'oidc';
}
