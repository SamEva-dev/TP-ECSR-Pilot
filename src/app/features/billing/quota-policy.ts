export const resources = ["cohorts","learners","trainers","storage"] as const;
export type Resource = typeof resources[number];
export type Preview = { metric: Resource; amount: number };
export function previewFor(method: string, path: string, body: unknown): Preview | null {
  if (method !== "POST") return null;
  const data = (body ?? {}) as Record<string, unknown>;
  if (path === "/cohorts" && !["completed","draft"].includes(String(data["initialStatus"]).toLowerCase()))
    return {metric:"cohorts", amount:1};
  if (/^\/cohorts\/[^/]+\/invitations$/.test(path)) return {metric:"learners", amount:1};
  if (path === "/access/invite") {
    const role = String(data["role"]).trim().toLowerCase().split(".").pop() ?? "";
    if (["trainer","formateur","pedagogicalmanager","pedagogical_manager"].includes(role))
      return {metric:"trainers", amount:1};
    if (["student","stagiaire"].includes(role)) return {metric:"learners", amount:1};
  }
  if (/^\/documents(?:\/stage-agreements\/[^/]+|\/[^/]+\/versions)?$/.test(path) && body instanceof FormData) {
    const file = body.get("file") ?? body.get("File");
    if (file instanceof Blob && file.size>0) return {metric:"storage", amount:file.size};
  }
  return null;
}
export function quotaReason(code: string) {
  return resources.find(key => code === "BILLING_QUOTA_"+key.toUpperCase());
}
export function upgradeTarget(metric:Resource, amount:number) {
  return {quota:metric, plan:"business", ...(metric==="storage" ? {bytes:amount} : {})};
}
export function fitsRequest(metric: Resource, cap: number|null, used: number, currentLimit: number|null, amount:number) {
  if(cap===null) return true;
  // A reserved invitation can fill the quota even before the profile is active.
  return cap >= used+amount && (currentLimit===null || cap>currentLimit);
}
