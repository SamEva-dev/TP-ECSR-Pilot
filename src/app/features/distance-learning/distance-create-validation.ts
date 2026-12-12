import { parisInstant } from '../../core/training-delivery/paris-time';

export type DistanceCreateField = 'title' | 'date' | 'start' | 'end' | 'platform' | 'joinUrl' | 'estimatedMinutes' | 'dueDate';
export type DistanceCreateErrors = Partial<Record<DistanceCreateField, string>>;
export interface DistanceCreateValue {
  kind: 'live' | 'async';
  title: string;
  date: string;
  start: string;
  end: string;
  platform: string;
  joinUrl: string;
  estimatedMinutes: number | null;
  dueDate: string;
}

export function isWebMeetingUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return (url.protocol === 'https:' || url.protocol === 'http:') && !!url.hostname;
  } catch { return false; }
}

export function validateDistanceCreate(value: DistanceCreateValue): DistanceCreateErrors {
  const errors: DistanceCreateErrors = {};
  if (!value.title.trim()) errors.title = 'required';
  else if (value.title.trim().length > 240) errors.title = 'titleTooLong';
  if (value.kind === 'live') {
    if (!value.date) errors.date = 'required';
    if (!value.start) errors.start = 'required';
    if (!value.end) errors.end = 'required';
    if (!value.platform) errors.platform = 'required';
    if (!value.joinUrl.trim()) errors.joinUrl = 'required';
    else if (value.joinUrl.trim().length > 2000) errors.joinUrl = 'linkTooLong';
    else if (!isWebMeetingUrl(value.joinUrl)) errors.joinUrl = 'invalidLink';
    if (value.date && value.start && value.end) {
      const start = parisInstant(value.date, value.start);
      const end = parisInstant(value.date, value.end);
      if (!start) errors.start = 'invalidTime';
      if (!end) errors.end = 'invalidTime';
      if (start && end && end <= start) errors.end = 'endAfterStart';
    }
  } else {
    if (value.estimatedMinutes == null) errors.estimatedMinutes = 'required';
    else if (!Number.isInteger(value.estimatedMinutes) || value.estimatedMinutes <= 0 || value.estimatedMinutes > 2147483647) errors.estimatedMinutes = 'invalidDuration';
    if (!value.dueDate) errors.dueDate = 'required';
    else {
      const date = new Date(`${value.dueDate}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value.dueDate) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value.dueDate) errors.dueDate = 'invalidDate';
    }
  }
  return errors;
}
