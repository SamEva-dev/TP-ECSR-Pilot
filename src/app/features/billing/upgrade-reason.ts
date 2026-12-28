export function upgradeReason(action: "certification" | "programs", code: string) {
  if (action === "certification" && code === "BILLING_UPGRADE_REQUIRED") return "certification";
  if (action === "programs" && code === "BILLING_QUOTA_PROGRAMS") return "programs";
  return null;
}

export function upgradeParams(reason: "certification" | "programs") {
  return { quota: reason, plan: "business" };
}

export function fitsPrograms(limit: number | null, used: number): boolean {
  return limit === null || used < limit;
}
