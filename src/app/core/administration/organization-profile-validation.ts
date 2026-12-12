/** UX mirror of the server identity policy. The API remains authoritative. */
export const identityFields = [
  "legalName", "shortName", "country", "address", "postalCode", "city", "email", "phone", "managerName",
] as const;
export type IdentityField = typeof identityFields[number];
export type IdentityValues = Partial<Record<IdentityField, string | null>>;
const blank = (value: string | null | undefined): boolean => !value?.trim();
export const completeIdentity = (profile: IdentityValues | null): boolean =>
  !!profile && identityFields.every(field => !blank(profile[field]));
export const requiredForSave = (field: IdentityField, persisted: IdentityValues | null, enabled: boolean): boolean =>
  field === "legalName" || (enabled && (field === "shortName" || field === "country" || completeIdentity(persisted)));
export const missingIdentityFields = (draft: IdentityValues, persisted: IdentityValues | null, enabled: boolean): IdentityField[] =>
  identityFields.filter(field => requiredForSave(field, persisted, enabled) && blank(draft[field]));
export const identityErrorKeys: Record<IdentityField, string> = {
  legalName: "ORGANIZATION_LEGAL_NAME_REQUIRED", shortName: "ORGANIZATION_SHORT_NAME_REQUIRED",
  country: "ORGANIZATION_COUNTRY_REQUIRED", address: "ORGANIZATION_ADDRESS_REQUIRED",
  postalCode: "ORGANIZATION_POSTAL_CODE_REQUIRED", city: "ORGANIZATION_CITY_REQUIRED",
  email: "ORGANIZATION_EMAIL_REQUIRED", phone: "ORGANIZATION_PHONE_REQUIRED",
  managerName: "ORGANIZATION_MANAGER_REQUIRED",
};
