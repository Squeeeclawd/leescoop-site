import assert from 'node:assert/strict';
import { similarEvents } from '../src/lib/relatedEvents.ts';
import { hasPublishedPrice, organizerLink, isActiveArticle } from '../src/lib/content.ts';
const sourceUrl='https://example.org/calendar/';
const article={data:{contentKind:'event',sourceUrl},body:'[Details](https://example.org/show/) [Source](https://example.org/calendar/)'};
assert.equal(organizerLink(article),'https://example.org/show/');
assert.equal(organizerLink({...article,body:'[Other](https://another.org/show/)'}),sourceUrl);
assert.equal(organizerLink({...article,body:article.body+' [More](https://example.org/other/)'}),sourceUrl);
for (const [cost,yes] of [['Free',true],['Price not listed.',false],['Parking $10',false],['Tickets $39. Parking $10.',true],['Suggested donation $10',false]]) {
  assert.equal(hasPublishedPrice({data:{contentKind:'event',cost}}),yes,cost);
}
const now=Date.parse('2027-01-01T14:00:00Z');
const story={slug:'old',city:'Fort Myers',venue:'Gallery',outings:'social'};
const event=(id,city,venue,outings,date='2027-01-03')=>({id,title:id,city,venue,outings,sessions:[{date,start:date+'T20:00:00Z',expiresAt:date+'T21:00:00Z'}]});
const list=[event('old','Fort Myers','Gallery','social'),event('early','Fort Myers','Gallery','social','2026-12-31'),event('nearby','Fort Myers'),event('similar','Fort Myers','Gallery','social'),event('other','Estero'),event('other-town','Estero','Club','social')];
assert.deepEqual(similarEvents(story,list,now).map(r=>r.title),['similar','other-town']);
assert.deepEqual(similarEvents(story,[list[0],list[1],list[4]],now),[]);
const news={data:{contentKind:'news',date:new Date('2026-12-25T09:00:00Z'),newsEndsOn:'2026-12-31'}};
assert(isActiveArticle(news,new Date('2027-01-01T04:59:59Z')));
assert(!isActiveArticle(news,new Date('2027-01-01T05:00:00Z')));
console.log('Related suggestions, prices, registration links and local midnight passed');
