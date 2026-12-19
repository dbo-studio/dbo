import type { ColumnType } from '@/types';

const INSTANT = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/;

export const localTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export const isKnownTimeZone = (zone: string): boolean => {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};

/** IANA zone the setting paints in, or null when the grid should keep the database text. */
export const resolveDisplayTimeZone = (setting: string | undefined): string | null => {
  if (!setting || setting === 'stored') {
    return null;
  }
  if (setting === 'local') {
    return localTimeZone();
  }
  return isKnownTimeZone(setting) ? setting : null;
};

const padOffset = (name: string): string => {
  const raw = name.replace(/^GMT/i, '').trim();
  if (raw === '' || raw === 'Z') {
    return '+00:00';
  }
  const match = raw.match(/^([+-])(\d{1,2})(?::(\d{2}))?$/);
  if (!match) {
    return raw;
  }
  return `${match[1]}${match[2].padStart(2, '0')}:${match[3] ?? '00'}`;
};

/** Paint an offset instant in `timeZone`. Returns null when the text is not an instant. */
export const formatInstantInZone = (value: string, timeZone: string): string | null => {
  const trimmed = value.trim();
  const match = trimmed.match(INSTANT);
  if (!match) {
    return null;
  }
  const offset = match[4].includes(':') || match[4] === 'Z' ? match[4] : `${match[4].slice(0, 3)}:${match[4].slice(3)}`;
  const date = new Date(`${match[1]}T${match[2]}${offset}`);
  if (Number.isNaN(date.getTime())) {
    return null;
  }

  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
      timeZoneName: 'longOffset'
    }).formatToParts(date);
  } catch {
    return null;
  }

  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((item) => item.type === type)?.value ?? '';
  let hour = part('hour');
  if (hour === '24') {
    hour = '00';
  }
  const fraction = match[3] ?? '';
  return `${part('year')}-${part('month')}-${part('day')} ${hour}:${part('minute')}:${part('second')}${fraction}${padOffset(part('timeZoneName'))}`;
};

/**
 * Display text for a datetime that already carries an offset (`Z` or `±hh:mm`).
 * A date, a time, or a wall clock with no offset stays as stored.
 */
export const formatZonedDateTime = (
  value: string,
  column: Pick<ColumnType, 'mappedType'> | undefined,
  setting: string | undefined
): string | null => {
  const zone = resolveDisplayTimeZone(setting);
  if (!zone || column?.mappedType !== 'datetime' || !INSTANT.test(value.trim())) {
    return null;
  }
  return formatInstantInZone(value, zone);
};
