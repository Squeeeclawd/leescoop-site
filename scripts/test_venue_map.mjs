import assert from 'node:assert/strict';
import { buildVenueMap } from '../src/lib/venueMap.ts';
import { lookupCountyPoints, parseStreetAddress } from '../src/lib/countyAddresses.ts';

const now = new Date('2026-12-03T15:00:00-05:00');
const event = (slug, fields = {}) => ({
  slug, data: { title: slug, draft:false, contentKind:'event', date:new Date('2026-12-02T15:00:00Z'),
    eventDate:new Date('2026-12-10T17:00:00-05:00'), venue:'Alliance for the Arts', city:'Fort Myers', ...fields }
});
const street = '1234 Test Boulevard, Fort Myers, FL 33901';
const feature = (attributes = {}) => ({
  attributes:{Full_Address:'1234 TEST BLVD', Post_Comm:'FORT MYERS', Post_Code:'33901', ...attributes},
  geometry:{x:-81.9,y:26.6}
});
let requests = 0;
const lookup = (addresses) => lookupCountyPoints(addresses, async url => {
  const where = new URL(url).searchParams.get('where');
  assert.equal(where.match(/1234 TEST BLVD/g).length, 1, 'query each street only once');
  ++requests;
  return Response.json({features:[feature()]});
});
const result = await buildVenueMap([
  event('known', {cost:'Free admission'}), event('alias', {venue:'Foulds Theatre, Alliance for the Arts'}),
  event('different-town', {city:'North Fort Myers'}), event('conflicting-address', {address:street}),
  event('new-venue', {venue:'The new venue', address:street, cost:'Free RSVP to paid options'}),
  event('virtual', {location:'Online', address:street}), event('two-islands', {venue:'Sanibel Island / Captiva Island'}),
  event('wrong-zip', {address:street.replace('33901','33909')}), event('unit', {address:street.replace(', Fort',', Suite 5, Fort')}),
  event('bad-address', {address:'Location to be announced'}), event('news',{contentKind:'news'}), event('draft',{draft:true}),
  event('expired',{eventEndDate:new Date('2026-12-03T10:00:00-05:00')}), event('scheduled',{date:new Date('2026-12-04T10:00:00Z')})
], now, lookup);
const bySlug = Object.fromEntries(result.events.map(e => [e.slug,e]));
assert.equal(result.events.length, 10);
assert.equal(result.venues.length, 2);
assert.equal(requests, 1);
assert.equal(bySlug.known.venueId,'alliance');
assert.equal(bySlug.alias.venueId,'alliance');
assert.equal(bySlug.known.free,true);
assert.equal(bySlug['new-venue'].free,false);
assert.equal(new URL(bySlug.known.directions).searchParams.get('destination'), bySlug.known.address);
assert.ok(bySlug['new-venue'].venueId?.startsWith('address-'));
assert.equal(bySlug['conflicting-address'].venueId, bySlug['new-venue'].venueId);
assert.equal(bySlug['new-venue'].address,street);
for (const name of ['different-town','two-islands','virtual','bad-address','wrong-zip','unit']) {
  assert.equal(bySlug[name].venueId,null,name);
}
assert.equal(bySlug.virtual.directions,null);
assert.equal(bySlug['bad-address'].directions,null);
assert.ok(bySlug.unit.address.includes('Suite 5'));
const address = parseStreetAddress(street,'Fort Myers');
for (const result of [
  {features:[feature(),feature()]}, {features:[feature()],exceededTransferLimit:true},
  {features:[feature({Post_Comm:'ESTERO'})]}, {features:[feature({Unit:'2'})]}, {error:{code:499}}
]) {
  assert.equal((await lookupCountyPoints([address], async () => Response.json(result))).size, 0);
}
const offline = await buildVenueMap([event('new-post',{venue:'New venue',address:street})],now,
  addresses => lookupCountyPoints(addresses,async () => {throw new Error('offline')}));
assert.equal(offline.events[0].address,street);
assert.equal(offline.events[0].venueId,null);
console.log('PASS: event publication, exact verified addresses, ambiguous/nonphysical locations and offline fallback');
