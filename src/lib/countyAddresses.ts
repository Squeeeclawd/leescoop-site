// Exact Lee County address points, not approximate geocoder results or town centers.
const countyPoints = 'https://services2.arcgis.com/LvWGAAhHwbCJ2GMP/arcgis/rest/services/NG911_Address_Points/FeatureServer/0/query';
const streetWords: Record<string, string> = {
  avenue: 'ave', boulevard: 'blvd', circle: 'cir', court: 'ct', drive: 'dr', highway: 'hwy',
  lane: 'ln', parkway: 'pkwy', place: 'pl', road: 'rd', square: 'sq', street: 'st',
  terrace: 'ter', trail: 'trl', north: 'n', south: 's', east: 'e', west: 'w',
  northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw'
};
export function normalized(value: string) {
  return value.toLowerCase().replace(/&/g, ' and ').replace(/[.’']/g, '').replace(/\s+/g, ' ').trim();
}
const streetKey = (value: string) => normalized(value).split(' ').map(word => streetWords[word] || word).join(' ');

export function parseStreetAddress(value: string, town: string) {
  // Preserve unit details. Never silently discard a second street, venue or a conflicting locality.
  const trimmed = value.trim();
  if (!/^\d+[a-z]?(?:-\d+)?\s+[\w\s.'’#,-]+$/i.test(trimmed) || /\b(?:P\.?O\.? Box|intersection|various|multiple|locations?)\b/i.test(trimmed)) return null;
  const zip = trimmed.match(/\b(\d{5})(?:-\d{4})?$/)?.[1] || '';
  const withoutRegion = trimmed.replace(/(?:,?\s+)(?:FL(?:ORIDA)?(?:\s+\d{5}(?:-\d{4})?)?|\d{5}(?:-\d{4})?)$/i, '').trim();
  const parts = withoutRegion.split(',').map(s => s.trim());
  let street = parts.shift() || '';
  let unit = '';
  if (/^(?:apt\.?|suite|ste\.?|unit|#)\s*[-\w]+$/i.test(parts[0] || '')) unit = parts.shift()!;
  if (parts.length > 1) return null;
  const city = parts[0] || town;
  if (!city || (parts[0] && !/^[\p{L} .'-]+$/u.test(city))) return null;
  if (!parts.length && town && normalized(street).endsWith(' ' + normalized(town))) street = street.slice(0, -town.length).trim();
  const embeddedUnit = street.match(/\s+((?:suite|ste\.?|apt\.?|unit|#)\s*[-\w]+)$/i);
  if (embeddedUnit) {
    if (unit) return null;
    unit = embeddedUnit[1]; street = street.slice(0, embeddedUnit.index).trim();
  }
  const key = streetKey(street);
  if (!/^\d+[a-z]?(?:-\d+)? [\w -]+$/.test(key) || !/[a-z]/.test(key.split(' ').slice(1).join(' '))) return null;
  return {street: key, city: normalized(city), zip, unit: normalized(unit),
    display: [street, unit, city, 'FL' + (zip ? ' ' + zip : '')].filter(Boolean).join(', ')};
}
export type StreetAddress = NonNullable<ReturnType<typeof parseStreetAddress>>;
export type Point = {lat: number; lon: number};
export function addressKey(address: StreetAddress) {
  return [address.street, address.city, address.zip, address.unit].join('|');
}

type AddressFeature = {
  attributes: {Full_Address?: string; Post_Comm?: string; Post_Code?: string; Inc_Muni?: string; Unit?: string};
  geometry?: {x: number; y: number};
};

export async function lookupCountyPoints(addresses: StreetAddress[], request: typeof fetch = fetch) {
  const points = new Map<string, Point>();
  // NG911 unit-level matches need additional verification: do not place a building pin on their behalf.
  const candidates = new Map(addresses.filter(a => !a.unit).map(a => [addressKey(a), a]));
  if (!candidates.size) return points;
  const streets = [...new Set([...candidates.values()].map(a => a.street))];
  const deadline = AbortSignal.timeout(9000);
  for (let offset = 0; offset < streets.length && !deadline.aborted; offset += 24) {
    const batch = streets.slice(offset, offset + 24);
    const fields = 'Full_Address,Post_Comm,Post_Code,Inc_Muni,Unit';
    const where = 'Full_Address IN (' + batch.map(street => "'" + street.toUpperCase() + "'").join(',') + ')';
    const query = new URLSearchParams({f:'json', where, outFields:fields, outSR:'4326', returnGeometry:'true'});
    try {
      const response = await request(countyPoints + '?' + query, {signal: deadline});
      if (!response.ok) continue;
      const result = await response.json();
      // Partial responses cannot establish that an address is unique.
      if (!Array.isArray(result.features) || result.exceededTransferLimit) continue;
      for (const [key, address] of candidates) {
        if (!batch.includes(address.street)) continue;
        const matches = (result.features as AddressFeature[]).filter(({attributes: a}) => {
          const municipal = normalized(a.Inc_Muni || '').replace(/^(city|town|village) of /, '');
          return !a.Unit && streetKey(a.Full_Address || '') === address.street &&
            [normalized(a.Post_Comm || ''), municipal].includes(address.city) &&
            (!address.zip || String(a.Post_Code) === address.zip);
        });
        if (matches.length !== 1) continue;
        const geometry = matches[0].geometry;
        if (geometry && geometry.y > 26 && geometry.y < 27 && geometry.x > -83 && geometry.x < -81) {
          points.set(key, {lat:geometry.y, lon:geometry.x});
        }
      }
    } catch {
      // A county service outage must not block a publication or drop any listings.
      console.warn('Lee County address lookup unavailable; unresolved events remain in the map list.');
      break;
    }
  }
  return points;
}
