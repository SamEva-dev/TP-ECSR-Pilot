/** Non-authoritative, tab-local resume hint. No credentials or permissions. */
export interface ResumeHint { subject: string; epoch: string; }

export function readResumeHint(raw: string | null, epoch: string | null): ResumeHint | null {
  if (!raw || !epoch || !/^[a-f0-9]{64}$/.test(epoch)) return null;
  try {
    const value = JSON.parse(raw) as Partial<ResumeHint> | null;
    if (!value || typeof value.subject !== 'string' || !value.subject || value.subject.length > 256 || value.epoch !== epoch) return null;
    return { subject: value.subject, epoch };
  } catch { return null; }
}

export function matchesResumeSubject(hint: ResumeHint | null, subject: string): boolean {
  return !!hint && hint.subject === subject;
}
