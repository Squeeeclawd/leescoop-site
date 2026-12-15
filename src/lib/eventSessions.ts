// Lee County day keys are ISO dates. Instants are epoch milliseconds, never host-local times.
export type EventSessionData = {
  startKey: string;
  endKey: string;
  startsAt: number;
  endsAt: number;
  timeLabel: string;
  hasStartTime: boolean;
  hasEndTime: boolean;
};

export function sessionInWindow(sessions: readonly EventSessionData[], startKey: string, endKey: string, nowMs = Date.now()) {
  return sessions.find(session => session.endsAt > nowMs &&
    (!startKey || session.endKey >= startKey) && (!endKey || session.startKey <= endKey));
}

export function matchesEventWindow(sessions: readonly EventSessionData[], startKey: string, endKey: string, nowMs = Date.now()) {
  return !!sessionInWindow(sessions, startKey, endKey, nowMs);
}

const dateFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', year: 'numeric', month: 'short', day: 'numeric'
});

export function sessionDateText(session: EventSessionData) {
  return session.startKey === session.endKey
    ? dateFormat.format(session.startsAt)
    : dateFormat.formatRange(new Date(session.startsAt), new Date(session.endsAt));
}

// A range can cross a year boundary. Only include months with a confirmed session.
export function eventMonths(sessions: readonly EventSessionData[], nowMs = Date.now()) {
  const months = new Set<string>();
  for (const session of sessions) {
    if (session.endsAt <= nowMs) continue;
    const cursor = new Date(session.startKey.slice(0, 7) + '-01T12:00:00Z');
    while (cursor.toISOString().slice(0, 7) <= session.endKey.slice(0, 7)) {
      months.add(cursor.toISOString().slice(0, 7));
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }
  }
  return [...months];
}
