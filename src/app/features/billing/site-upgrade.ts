type Capacities = Record<"sites"|"learners"|"trainers"|"programs"|"storage"|"cohorts",number|null>;
export function canAddSite(plan: Capacities, usage: RequiredUsage): boolean {
  return (Object.keys(usage) as (keyof Capacities)[]).every(key =>
    (plan[key] ?? Infinity) >= usage[key] + (key === "sites" ? 1 : 0));
}
type RequiredUsage = Record<keyof Capacities,number>;

// Recheck the centre after the asynchronous access request to avoid stale redirects.
export async function routeSiteLimit(
  sameCentre: () => boolean,
  ownerAccess: () => Promise<boolean>,
  openPlans: () => Promise<boolean>,
): Promise<"changed" | "contact" | "opened"> {
  if (!sameCentre()) return "changed";
  try {
    const owner = await ownerAccess();
    if (!sameCentre()) return "changed";
    if (owner && await openPlans()) return "opened";
  } catch { /* Missing access or navigation failure must not grant billing access. */ }
  return sameCentre() ? "contact" : "changed";
}
