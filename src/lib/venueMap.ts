import venueData from '../data/mapVenues.json' with {type: 'json'};
import { activeArticles, eventSessionData, eventScheduleLabel, isFreeEvent, siteNow, type Article } from './content.ts';
import { makePlannerEntry } from './planner.ts';
import { addressKey, lookupCountyPoints, normalized, parseStreetAddress, type StreetAddress } from './countyAddresses.ts';

interface RegisteredVenue {
  name: string; town: string; address: string; lat: number; lon: number; source: string;
  aliases: string[]; towns?: string[]; addressAliases?: string[];
}
interface VenuePin {
  id: string; name: string; town: string; address: string; lat: number; lon: number; directions: string;
}
const directionsTo = (address: string) => 'https://www.google.com/maps/dir/?' +
  new URLSearchParams({api:'1', destination: address}).toString();

const registered = Object.entries(venueData as Record<string, RegisteredVenue>).map(([id, data]) => {
  const addresses = [data.address, ...(data.addressAliases || [])].map(a => parseStreetAddress(a, data.town));
  if (!addresses[0] || !data.source.startsWith('https://') ||
      !(data.lat > 26 && data.lat < 27 && data.lon > -83 && data.lon < -81)) {
    throw new Error('Invalid verified event map venue: ' + id);
  }
  return {
    addresses,
    names: [data.name, ...data.aliases].map(normalized),
    towns: [data.town, ...(data.towns || [])].map(normalized),
    pin: {id, name: data.name, town: data.town, address:data.address, lat:data.lat, lon:data.lon,
      directions: directionsTo(data.address)} satisfies VenuePin
  };
});

function registryMatch(name: string, town: string, address: StreetAddress | null) {
  const local = registered.filter(record => record.towns.includes(normalized(town)));
  let candidates = local;
  if (address) {
    candidates = local.filter(record => record.addresses.some(a => a && a.street === address.street &&
      a.city === address.city && a.unit === address.unit && (!address.zip || address.zip === a.zip)));
  }
  const byName = candidates.filter(record => record.names.includes(normalized(name)));
  if (byName.length === 1) return byName[0].pin;
  return address && candidates.length === 1 ? candidates[0].pin : null;
}

type MapStop = NonNullable<Article['data']['mapStops']>[number];

const onlineVenue = /\b(?:virtual|online|webinar|digital (?:program|discussion))\b/i;
const multipleVenues = /\b(?:multiple|various) (?:locations|venues)\b|\s\/\s/i;
function locationText(data: Article['data']) {
  return [data.venue, data.location === data.city ? '' : data.location].filter(Boolean).join(' ');
}

function locationsFor(article: Article): {article: Article; stop?: MapStop}[] {
  const {data} = article;
  if (!data.mapStops?.length || onlineVenue.test(locationText(data))) return [{article}];
  return data.mapStops.map(stop => ({
    stop,
    article: {...article, data: {...data, city:stop.town, venue:stop.venue, location:stop.venue,
      address:stop.address, cost:stop.cost ?? data.cost, eventTime:stop.time ?? data.eventTime,
      // Noon UTC selects the stated Lee County day without parsing it as local midnight.
      eventDate:stop.date ? new Date(stop.date + 'T12:00:00Z') : data.eventDate,
      eventEndDate:stop.date ? undefined : data.eventEndDate,
      eventSessions:stop.date ? undefined : data.eventSessions,
      eventSchedule:stop.date ? undefined : data.eventSchedule}}
  }));
}

export async function buildVenueMap(articles: Article[], now = siteNow(), lookup = lookupCountyPoints) {
  const pins = new Map<string, VenuePin>();
  const pending: {index: number; address: StreetAddress}[] = [];
  const active = activeArticles(articles.filter(article => article.data.contentKind === 'event'), now);
  const locations = active.flatMap(locationsFor);
  const events = locations.map(({article, stop}, index) => {
    const data = article.data;
    const summary = makePlannerEntry(article, now);
    const sessions = eventSessionData(article).filter(session => session.endsAt > now.getTime());
    const venue = data.venue?.trim() || '';
    const town = data.city?.trim() || 'Lee County';
    const location = locationText(data);
    const online = onlineVenue.test(location);
    const nonDestination = online || multipleVenues.test(location);
    const rawAddress = data.address?.trim() || '';
    const address = nonDestination ? null : parseStreetAddress(rawAddress, town);
    // An explicit conflicting or malformed location must never default to a venue's usual address.
    const pin = !nonDestination && (!rawAddress || address) ? registryMatch(venue, town, address) : null;
    if (pin) pins.set(pin.id, pin);
    else if (address) pending.push({index, address});
    const displayAddress = pin?.address || address?.display || '';
    return {
      stopLabel: stop?.label, stopSource: stop?.sourceUrl, online, slug:article.slug, href:summary.href, title:data.title, town, venue:venue || town,
      start:sessions[0]?.startKey || '', end:sessions.at(-1)?.endKey || '', sessions,
      until:summary.endsAt, dateText:summary.dateText, time:eventScheduleLabel(article, now),
      free:isFreeEvent(article), cost:data.cost || '',
      venueId:pin?.id ?? null, address:displayAddress,
      directions:displayAddress ? directionsTo(displayAddress) : null
    };
  });
  const points = await lookup(pending.map(item => item.address));
  for (const {index, address} of pending) {
    const point = points.get(addressKey(address));
    if (!point) continue;
    const event = events[index];
    const id = 'address-' + [address.street, point.lat, point.lon].join('-').replace(/[^a-z0-9]+/g, '-');
    const existing = pins.get(id);
    if (!existing) {
      pins.set(id, {id, ...point, name:event.venue, town:event.town, address:event.address, directions:directionsTo(event.address)});
    } else if (existing.name !== event.venue) {
      // Two venues can share a street address. Label the shared pin with the destination both use.
      existing.name = event.address;
    }
    event.venueId = id;
  }
  events.sort((a,b) => (a.sessions[0]?.startsAt ?? Infinity) - (b.sessions[0]?.startsAt ?? Infinity) || a.title.localeCompare(b.title));
  const upcoming = events.filter(event => event.until === null || event.until > now.getTime());
  const used = new Set(upcoming.map(event => event.venueId));
  return {events:upcoming, venues:[...pins.values()].filter(pin => used.has(pin.id))};
}
