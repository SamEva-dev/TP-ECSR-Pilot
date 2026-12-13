import { profileFormatErrors } from "../../../core/administration/organization-profile-validation";
export const siteFields = ["code", "name", "city", "postalCode", "address", "phone", "email"] as const;
export type SiteField = typeof siteFields[number];
const limits: Record<SiteField, number> = { code: 32, name: 160, city: 120, postalCode: 32, address: 240, phone: 40, email: 240 };
export const siteRequiredCodes: Record<SiteField, string> = { code: "SITE_CODE_REQUIRED", name: "SITE_NAME_REQUIRED", city: "SITE_CITY_REQUIRED", postalCode: "SITE_POSTAL_CODE_REQUIRED", address: "SITE_ADDRESS_REQUIRED", phone: "SITE_PHONE_REQUIRED", email: "SITE_EMAIL_REQUIRED" };
export function siteFieldError(field: SiteField, values: Partial<Record<SiteField, string>>, country: string): string {
  const value = values[field]?.trim() ?? "";
  if (!value) return `errors.${siteRequiredCodes[field]}`;
  if (field === "code" && !/^[A-Z0-9][A-Z0-9_-]*$/i.test(value)) return "errors.SITE_CODE_INVALID";
  if (value.length > limits[field]) return "sites.validation.tooLong";
  if (field === "postalCode" || field === "phone" || field === "email") {
    const code = profileFormatErrors({ country, [field]: value })[field];
    if (code) return `errors.${code}`;
  }
  return "";
}
export function siteApiField(key: string | null): SiteField | "managerAuthGateUserId" | undefined {
  const code = key?.split(".").pop();
  if (!code) return undefined;
  if (["SITE_MANAGER_ID_REQUIRED", "SITE_MANAGER_REQUIRED", "SITE_MANAGER_MEMBER_REQUIRED", "SITE_MANAGER_DIRECTION_REQUIRED"].includes(code)) return "managerAuthGateUserId";
  if (code === "SITE_CODE_ALREADY_EXISTS" || code === "SITE_CODE_INVALID") return "code";
  if (code === "ORGANIZATION_EMAIL_INVALID") return "email";
  if (code === "ORGANIZATION_PHONE_INVALID") return "phone";
  if (code === "ORGANIZATION_POSTAL_CODE_INVALID") return "postalCode";
  return siteFields.find(field => siteRequiredCodes[field] === code);
}
