/** Presentation only. Never consumes roles, permissions or credentials. */
export interface DisplayProfile {
  firstName: string;
  lastName: string;
  email: string;
}
export const emptyDisplayProfile: Readonly<DisplayProfile> = Object.freeze({ firstName: '', lastName: '', email: '' });

export function readBoundDisplayProfile(value: unknown, subject: string, organizationId: string): DisplayProfile | null {
  if (!value || typeof value !== 'object' || !subject || !organizationId) return null;
  const data = value as Record<string, unknown>;
  if (typeof data['userId'] !== 'string' || typeof data['organizationId'] !== 'string' ||
      data['userId'].toLowerCase() !== subject.toLowerCase() ||
      data['organizationId'].toLowerCase() !== organizationId.toLowerCase()) return null;
  const firstName = data['firstName'], lastName = data['lastName'], email = data['email'];
  if (typeof firstName !== 'string' || typeof lastName !== 'string' || typeof email !== 'string') return null;
  return { firstName: firstName.trim(), lastName: lastName.trim(), email: email.trim() };
}
