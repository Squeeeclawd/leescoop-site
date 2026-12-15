import type { EventSessionData } from './eventSessions.ts';

function validDateKey(key: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
  const parsed = new Date(key + 'T12:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === key;
}

function safeCalendarUrl(url: string, slug: string) {
  const fallback = 'https://leescoop.com/' + encodeURIComponent(slug) + '/';
  try {
    if (/[\u0000-\u001F\u007F]/.test(url)) return fallback;
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : fallback;
  } catch { return fallback; }
}

const escape = (value: string) => value.replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,');
const stamp = (value: Date) => value.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

// RFC 5545 folds at octet boundaries, without splitting UTF-8 code points.
const encoder = new TextEncoder();
function fold(line: string) {
  let result = '', part = '', bytes = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (bytes + size > 75) { result += part + '\r\n'; part = ' '; bytes = 1; }
    part += char;
    bytes += size;
  }
  return result + part;
}

type CalendarSlot = Pick<EventSessionData, 'startKey' | 'endKey'> & Partial<EventSessionData>;
function renderCalendar(slug: string, title: string, slots: CalendarSlot[], location: string, url: string, createdAt: Date) {
  if (!slots.length || !Number.isFinite(createdAt.getTime())) return undefined;
  const uid = slug.replace(/[^A-Za-z0-9._~-]/g, '-');
  const safeUrl = safeCalendarUrl(url, slug);
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'CALSCALE:GREGORIAN', 'PRODID:-//LeeScoop//Date reminders//EN'];
  for (const slot of slots) {
    const { startKey, endKey, startsAt, endsAt } = slot;
    if (!validDateKey(startKey) || !validDateKey(endKey) || endKey < startKey) return undefined;
    const suffix = startsAt == null ? '' : '-' + startsAt;
    lines.push('BEGIN:VEVENT', 'UID:' + uid + suffix + '@leescoop.com', 'DTSTAMP:' + stamp(createdAt));
    if (slot.hasStartTime && startsAt != null) {
      lines.push('DTSTART:' + stamp(new Date(startsAt)));
      if (slot.hasEndTime && endsAt != null) lines.push('DTEND:' + stamp(new Date(endsAt)));
    } else {
      const next = new Date(endKey + 'T12:00:00Z');
      next.setUTCDate(next.getUTCDate() + 1);
      lines.push('DTSTART;VALUE=DATE:' + startKey.replaceAll('-', ''),
        'DTEND;VALUE=DATE:' + next.toISOString().slice(0, 10).replaceAll('-', ''));
    }
    const note = slot.hasStartTime ? 'Check availability with the organizer. ' : 'Date reminder only. Check hours with the organizer. ';
    lines.push('SUMMARY:' + escape(title), 'LOCATION:' + escape(location),
      'DESCRIPTION:' + escape(note + safeUrl), 'URL:' + safeUrl, 'TRANSP:TRANSPARENT', 'END:VEVENT');
  }
  return [...lines, 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n';
}

export function sessionCalendar(slug: string, title: string, sessions: EventSessionData[], location: string, url: string, createdAt = new Date()) {
  // Keep imports stable across rebuilds. One UID per confirmed occurrence, including earlier dates in a live series.
  return renderCalendar(slug, title, sessions, location, url, createdAt);
}

export function calendarReminder(slug: string, title: string, start: string, end: string, location: string, url: string, createdAt = new Date()) {
  return renderCalendar(slug, title, [{startKey:start, endKey:end}], location, url, createdAt);
}
