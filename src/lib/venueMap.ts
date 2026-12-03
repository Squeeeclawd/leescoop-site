import venueData from '../data/mapVenues.json' with {type: 'json'};
import { activeArticles, leeCountyDateKey, siteNow, type Article } from './content.ts';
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
const singleAdmission = /^free(?: (?:general admission|admission|entry|to attend|performance))?[.!]?(?:\s*;.*)?$/i;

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

export async function buildVenueMap(articles: Article[], now = siteNow(), lookup = lookupCountyPoints) {
  const pins = new Map<string, VenuePin>();
  const pending: {index: number; address: StreetAddress}[] = [];
  const events = activeArticles(articles.filter(article => article.data.contentKind === 'event'), now).map((article, index) => {
    const data = article.data;
    const summary = makePlannerEntry(article, now);
    const venue = data.venue?.trim() || '';
    const town = data.city?.trim() || 'Lee County';
    const eventLocation = data.location === town ? venue : [venue, data.location].join(' ');
    const nonDestination = /\b(?:virtual|online|webinar|digital (?:program|discussion)|multiple (?:locations|venues)|various (?:locations|venues))\b|\s\/\s/i.test(
      eventLocation
    );
    const rawAddress = data.address?.trim() || '';
    const address = nonDestination ? null : parseStreetAddress(rawAddress, town);
    // An explicit conflicting or malformed location must never default to a venue's usual address.
    const pin = !nonDestination && (!rawAddress || address) ? registryMatch(venue, town, address) : null;
    if (pin) pins.set(pin.id, pin);
    else if (address) pending.push({index, address});
    const displayAddress = pin?.address || address?.display || '';
    return {
      slug:article.slug, href:summary.href, title:data.title, town, venue:venue || town,
      start:data.eventDate ? leeCountyDateKey(data.eventDate) : '',
      end:data.eventEndDate ? leeCountyDateKey(data.eventEndDate) : '',
      until:summary.endsAt, dateText:summary.dateText, time:data.eventTime || '',
      free:singleAdmission.test(data.cost?.trim() || ''), cost:data.cost || '',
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
  events.sort((a,b) => (a.start || '9999').localeCompare(b.start || '9999') || a.title.localeCompare(b.title));
  return {events, venues:[...pins.values()]};
}
