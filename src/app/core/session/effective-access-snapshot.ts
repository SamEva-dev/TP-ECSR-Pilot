/** API-verified UI snapshot. Contextual scope codes participate in change
 * detection, but are not an authentication credential or a new grant source. */
export interface EffectiveAccessSnapshot {
  userId: string;
  organizationId: string;
  roles: string[];
  permissions: string[];
}

export interface AccessIdentity { userId: string; organizationId: string; }
export function accessIdentityKey(identity: AccessIdentity): string {
  return JSON.stringify([identity.userId.toLowerCase(), identity.organizationId.toLowerCase()]);
}
function validCodes(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(code =>
    typeof code === "string" && code.length > 0 && code === code.trim());
}
export function readEffectiveAccess(value: unknown, identity: AccessIdentity): EffectiveAccessSnapshot | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Partial<EffectiveAccessSnapshot>;
  if (typeof row.userId !== "string" || typeof row.organizationId !== "string" ||
      !row.userId || !row.organizationId ||
      accessIdentityKey({userId: row.userId, organizationId: row.organizationId}) !== accessIdentityKey(identity) ||
      !validCodes(row.roles) || !validCodes(row.permissions)) return null;
  return {userId: row.userId, organizationId: row.organizationId,
    roles: [...row.roles], permissions: [...row.permissions]};
}
function codes(values: readonly string[]): string {
  return JSON.stringify([...new Set(values.map(value => value.toLowerCase()))].sort());
}
export function accessFingerprint(value: EffectiveAccessSnapshot): string {
  return JSON.stringify([accessIdentityKey(value), codes(value.roles), codes(value.permissions)]);
}
export function matchesUiGrants(value: EffectiveAccessSnapshot,
    roles: readonly string[], permissions: readonly string[], oidc: boolean): boolean {
  // OIDC bootstrap contains product grants, not the contextual scopes appended
  // by the API middleware. Compare those scopes separately in accessFingerprint.
  const product = (items: readonly string[]) => oidc
    ? items.filter(code => !code.toLowerCase().startsWith("pedagora.scope.")) : items;
  return codes(value.roles) === codes(roles) && codes(product(value.permissions)) === codes(product(permissions));
}

const RELOAD_KEY = "pedagora.workspace-access-reload";
type ReloadStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
/** One automatic document reset per unresolved change. No tokens, IDs, roles,
 * permissions or data are persisted. Storage failure must not create a loop. */
export function reserveAccessReload(storage: ReloadStorage, now: number): boolean {
  try {
    if (storage.getItem(RELOAD_KEY) !== null) return false;
    storage.setItem(RELOAD_KEY, String(now));
    return storage.getItem(RELOAD_KEY) === String(now);
  } catch { return false; }
}
export function clearAccessReload(storage: ReloadStorage): void {
  try { storage.removeItem(RELOAD_KEY); } catch { /* a later explicit sign-in is still possible */ }
}
