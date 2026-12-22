import type { BrandConfiguration, BrandState } from "./branding-api.service";
import type { OrganizationAdministrationDto } from "../administration/organization-administration-api.service";

type BrandingSeed = Pick<OrganizationAdministrationDto, "organizationId" | "logoLabel" | "loginTagline" | "primaryColor" | "secondaryColor">;

/** Only an explicitly uninitialized organization may inherit administration settings.
 * A stored state with no revisions represents the native theme (including a reset).
 * When talking to an older API without the state marker, fail safe: do not seed.
 */
export async function resolveBrandingConfiguration(
  organizationId: string,
  state: BrandState,
  loadAdministration: () => Promise<BrandingSeed>,
): Promise<Partial<BrandConfiguration>> {
  if (state.organizationId !== organizationId) throw new Error("Branding organization mismatch");
  for (const revision of [state.draft, state.published]) {
    if (revision && revision.organizationId !== organizationId) throw new Error("Branding revision organization mismatch");
  }
  const saved = state.draft?.configuration ?? state.published?.configuration;
  if (saved) return saved;
  if (state.hasStoredState !== false || state.draftRevisionId || state.publishedRevisionId) return {};

  const admin = await loadAdministration();
  if (admin.organizationId !== organizationId) throw new Error("Administration organization mismatch");
  return {
    name: admin.logoLabel,
    tagline: admin.loginTagline,
    primaryColor: admin.primaryColor,
    secondaryColor: admin.secondaryColor,
  };
}
