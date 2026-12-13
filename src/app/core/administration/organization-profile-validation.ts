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

/** ISO 3166-1 alpha-2, shared with the API's explicit allowlist. */
export const countryCodes = "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW".split(" ");
export type ProfileField = IdentityField | "website" | "siret" | "trainingDeclarationNumber";
export type ProfileValues = Partial<Record<ProfileField, string | null>>;
export const formatErrorKeys = {
  country: "ORGANIZATION_COUNTRY_CODE_INVALID", email: "ORGANIZATION_EMAIL_INVALID",
  phone: "ORGANIZATION_PHONE_INVALID", postalCode: "ORGANIZATION_POSTAL_CODE_INVALID",
  website: "ORGANIZATION_WEBSITE_INVALID", siret: "ORGANIZATION_SIRET_INVALID",
  trainingDeclarationNumber: "ORGANIZATION_NDA_INVALID",
} as const;
export function profileFormatErrors(profile: ProfileValues): Partial<Record<ProfileField, string>> {
  const errors: Partial<Record<ProfileField, string>> = {};
  const value = (f: ProfileField) => profile[f]?.trim() ?? "";
  const check = (f: keyof typeof formatErrorKeys, valid: boolean) => { if (value(f) && !valid) errors[f] = formatErrorKeys[f]; };
  const iso = value("country").toUpperCase() || "FR";
  check("country", countryCodes.includes(iso));
  check("email", /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value("email")));
  const tel = value("phone"), digits = tel.replace(/[^0-9]/g, "").length;
  check("phone", /^\+?[0-9 ().-]+$/.test(tel) && digits >= 7 && digits <= 15 && (iso !== "FR" || tel.startsWith("+") || tel.startsWith("00") || digits === 10));
  check("postalCode", iso !== "FR" || /^[0-9]{5}$/.test(value("postalCode")));
  let validUrl = false;
  try { const u = new URL(value("website")); validUrl = /^https?:\/\//i.test(value("website")) && !/[\s\\]/.test(value("website")) && !u.username && !u.password && u.hostname.replace(/\.$/, "").includes(".") && !/^[0-9.]+$/.test(u.hostname); } catch { /* invalid */ }
  check("website", validUrl);
  const siret = value("siret");
  const checksum = [...siret].reduce((sum, d, i) => { const n = Number(d) * (i % 2 === 0 ? 2 : 1); return sum + (n > 9 ? n - 9 : n); }, 0);
  check("siret", /^[0-9]{14}$/.test(siret) && (iso !== "FR" || checksum % 10 === 0));
  check("trainingDeclarationNumber", /^[A-Z0-9]{11}$/i.test(value("trainingDeclarationNumber")));
  return errors;
}
export type RegistryField = "siret" | "trainingDeclarationNumber";
export type RegistryRequirements = { requireSiretVerification: boolean; requireTrainingDeclarationVerification: boolean };
export const registryRequiredKeys: Record<RegistryField, string> = {
  siret: "ORGANIZATION_SIRET_REQUIRED", trainingDeclarationNumber: "ORGANIZATION_NDA_REQUIRED",
};
// NDA is checked against the SIREN extracted from SIRET, even if the separate SIRET check is disabled.
export function registryRequired(field: RegistryField, requirements: RegistryRequirements | null): boolean {
  return !!requirements && (field === "siret" ? requirements.requireSiretVerification || requirements.requireTrainingDeclarationVerification : requirements.requireTrainingDeclarationVerification);
}
export function missingRegistryFields(profile: ProfileValues, requirements: RegistryRequirements | null): RegistryField[] {
  return (["siret", "trainingDeclarationNumber"] as const).filter(field => registryRequired(field, requirements) && blank(profile[field]));
}
export function registryDisplayStatus(required: boolean, value: string | null | undefined, persistedValue: string | null | undefined, storedStatus: string, invalid: boolean, checking: boolean, dependencyChanged = false): string {
  if (!required) return "NotRequired";
  if (blank(value)) return "Missing";
  if (invalid) return "FormatInvalid";
  if (checking) return "Checking";
  if (value?.trim() !== persistedValue?.trim() || dependencyChanged) return "NotChecked";
  return storedStatus;
}
export function profileFieldForError(code: string): ProfileField | undefined {
  return (Object.entries(identityErrorKeys).find(([, key]) => key === code)?.[0] ?? Object.entries(formatErrorKeys).find(([, key]) => key === code)?.[0] ?? Object.entries(registryRequiredKeys).find(([, key]) => key === code)?.[0]) as ProfileField | undefined;
}
