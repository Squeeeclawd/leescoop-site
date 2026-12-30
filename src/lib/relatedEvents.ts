export type Suggestion = {
  id: string; title: string; city?: string; venue?: string; outings?: string;
  sessions: { start: string | null; date: string; label: string; expiresAt: string }[];
};
type Story = { slug?: string; city?: string; venue?: string; outings?: string };

// Use only scheduled, still-upcoming choices. An old shared link is often the reader's first visit.
export function similarEvents(story: Story, events: Suggestion[], now: number) {
  const types = new Set((story.outings || '').split(' ').filter(Boolean));
  return events.flatMap(event => {
    if (event.id === story.slug || !/^[a-z0-9-]+$/.test(event.id)) return [];
    const slot = event.sessions.find(s => Date.parse(s.expiresAt) > now && (!s.start || Date.parse(s.start) > now));
    if (!slot) return [];
    const related = (event.outings || '').split(' ').some(t => types.has(t));
    const sameVenue = !!story.venue && story.venue === event.venue;
    const local = !!story.city && story.city === event.city;
    const score = (related ? 4 : 0) + (sameVenue ? 3 : 0) + (local ? 2 : 0);
    if (!score) return [];
    const show = slot.start && event.sessions.length > 1 ? '?show=' + Date.parse(slot.start) : '';
    return [{ score, date: slot.date, title: event.title, href: '/' + event.id + '/' + show }];
  }).sort((a,b) => b.score - a.score || a.date.localeCompare(b.date)).slice(0,2);
}
