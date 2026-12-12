export interface AuthGatePasswordCriterion {
  code: string;
  required: boolean;
  isValid: boolean;
}

export interface AuthGatePasswordEvaluation {
  isValid: boolean;
  length: number;
  minLength: number;
  maxLength: number;
  criteriaMetPercentage: number;
  criteria: AuthGatePasswordCriterion[];
}

// Validate the transport contract, not the password. AuthGate owns all rules.
export function readPasswordEvaluation(value: unknown): AuthGatePasswordEvaluation {
  if (!value || typeof value !== "object") throw new Error("PASSWORD_VALIDATION_INVALID_RESPONSE");
  const v = value as Record<string, unknown>;
  const integer = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
  if (typeof v["isValid"] !== "boolean" || !integer(v["length"]) ||
      !integer(v["minLength"]) || !integer(v["maxLength"]) || v["minLength"] > v["maxLength"] ||
      !integer(v["criteriaMetPercentage"]) || v["criteriaMetPercentage"] > 100 ||
      !Array.isArray(v["criteria"]) || !v["criteria"].length ||
      !v["criteria"].every(c => c && typeof c.code === "string" && typeof c.required === "boolean" && typeof c.isValid === "boolean") ||
      !v["criteria"].some(c => c.required)) {
    throw new Error("PASSWORD_VALIDATION_INVALID_RESPONSE");
  }
  return value as AuthGatePasswordEvaluation;
}

export const passwordCriterionTranslation = (code: string): string => {
  switch (code) {
    case "NOT_BLANK": case "MIN_LENGTH": case "MAX_LENGTH": case "UNIQUE_CHARACTERS":
    case "DIGIT": case "LOWERCASE": case "UPPERCASE": case "SPECIAL_CHARACTER":
      return `auth.passwordValidation.criteria.${code}`;
    default: return "auth.passwordValidation.criteria.OTHER";
  }
};
