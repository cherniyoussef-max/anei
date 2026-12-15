export const MIN_PASSWORD_LENGTH = 15;
export const MAX_PASSWORD_LENGTH = 128;

export type PasswordPolicyErrorCode =
  | "PASSWORD_TOO_SHORT"
  | "PASSWORD_NO_UPPERCASE"
  | "PASSWORD_NO_LOWERCASE"
  | "PASSWORD_NO_DIGIT"
  | "PASSWORD_NO_SPECIAL"
  | "PASSWORD_CONTAINS_PERSONAL_INFO";

export interface PasswordPolicyContext {
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
}

/**
 * Shared password policy enforcement across client forms and server endpoints.
 * Criteria:
 * - Minimum 15 characters (and at most 128)
 * - Contains uppercase, lowercase, digit, and special character
 * - Does not contain user's name, email local-part, or phone number
 */
export function validatePasswordPolicy(
  password: string,
  context?: PasswordPolicyContext,
): { valid: boolean; errors: PasswordPolicyErrorCode[] } {
  const errors: PasswordPolicyErrorCode[] = [];
  const pwd = password || "";

  if (pwd.length < MIN_PASSWORD_LENGTH) {
    errors.push("PASSWORD_TOO_SHORT");
  }
  if (!/[A-Z]/.test(pwd)) {
    errors.push("PASSWORD_NO_UPPERCASE");
  }
  if (!/[a-z]/.test(pwd)) {
    errors.push("PASSWORD_NO_LOWERCASE");
  }
  if (!/\d/.test(pwd)) {
    errors.push("PASSWORD_NO_DIGIT");
  }
  if (!/[^a-zA-Z0-9\s]/.test(pwd)) {
    errors.push("PASSWORD_NO_SPECIAL");
  }

  if (context) {
    const lowerPwd = pwd.toLowerCase();
    const checks = [
      context.firstName?.trim().toLowerCase(),
      context.lastName?.trim().toLowerCase(),
      context.email ? context.email.split("@")[0]?.toLowerCase() : undefined,
      context.phone?.replace(/\D/g, "").slice(-8),
    ].filter((val): val is string => Boolean(val && val.length >= 3));

    for (const token of checks) {
      if (lowerPwd.includes(token)) {
        errors.push("PASSWORD_CONTAINS_PERSONAL_INFO");
        break;
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

export function getPasswordPolicyErrorMessage(
  errorCodes: readonly string[],
  locale: "fr" | "ar" | "en",
  serverErrorCode?: string,
): string {
  const ar = locale === "ar";
  const en = locale === "en";

  if (errorCodes.includes("PASSWORD_CONTAINS_PERSONAL_INFO")) {
    if (ar) return "يجب ألا تحتوي كلمة المرور على اسمك، بريدك أو رقم هاتفك.";
    if (en) return "Password must not contain your name, email, or phone number.";
    return "Le mot de passe ne doit pas contenir votre nom, prénom, e-mail ou téléphone.";
  }

  if (errorCodes.includes("PASSWORD_TOO_SHORT") || serverErrorCode === "INVALID_INPUT") {
    if (ar) return `كلمة المرور يجب أن تحتوي على ${MIN_PASSWORD_LENGTH} حرفًا على الأقل.`;
    if (en) return `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`;
    return `Le mot de passe doit contenir au moins ${MIN_PASSWORD_LENGTH} caractères.`;
  }

  if (
    errorCodes.includes("PASSWORD_NO_UPPERCASE") ||
    errorCodes.includes("PASSWORD_NO_LOWERCASE") ||
    errorCodes.includes("PASSWORD_NO_DIGIT") ||
    errorCodes.includes("PASSWORD_NO_SPECIAL")
  ) {
    if (ar) return "يجب أن تتضمن كلمة المرور حرفًا كبيرًا، حرفًا صغيرًا، رقمًا ورمزًا خاصًا.";
    if (en) return "Password must include uppercase, lowercase, a digit, and a symbol.";
    return "Le mot de passe doit contenir une majuscule, une minuscule, un chiffre et un symbole.";
  }

  if (ar) {
    return `كلمة المرور لا تستوفي المعايير الأمنية المطلوبة (${MIN_PASSWORD_LENGTH} حرفًا على الأقل، أحرف كبيرة وصغيرة، أرقام ورموز خاصة).`;
  }
  if (en) {
    return `Password does not meet security requirements (minimum ${MIN_PASSWORD_LENGTH} characters, upper/lowercase, digit, and symbol).`;
  }
  return `Le mot de passe ne respecte pas les critères de sécurité ANEI (minimum ${MIN_PASSWORD_LENGTH} caractères, majuscule, minuscule, chiffre et symbole).`;
}
