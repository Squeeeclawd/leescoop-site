import assert from 'node:assert/strict';
import { groupSavedPlans } from '../src/lib/planner.ts';
import { recurringSeries } from '../src/lib/recurring.ts';
import { recurringPlannerEntries } from '../src/lib/recurringPlanner.ts';

const now = new Date('2026-12-16T10:00:00-05:00');
const series = recurringSeries(now);
const entries = recurringPlannerEntries(series);
assert.equal(entries.length, series.length);
assert.equal(new Set(entries.map(row => row.slug)).size, entries.length);
assert.ok(entries.every(entry => entry.calendarHref === null));

const market = series.find(row => row.slug === 'series-fort-myers-farmers-market');
assert.ok(market?.sessions.length >= 2);
const [first, second] = market.sessions;
const saved = [market.slug, market.slug];
const plans = groupSavedPlans(entries, saved, now);
assert.equal(plans.upcoming.length, 1);
const [plan] = plans.upcoming;
assert.equal(plan.href, market.href);
assert.equal(plan.startsAt, first.startsAt);
assert.equal(plan.schedule, first.timeLabel);
assert.ok(new URL(plan.mapHref).searchParams.get('query').includes(market.address));
const next = groupSavedPlans(entries, saved, new Date(first.endsAt)).upcoming[0];
assert.equal(next.startsAt, second.startsAt);
assert.notEqual(next.dateText, plan.dateText);
assert.equal(next.calendarHref, null);
assert.equal(groupSavedPlans(entries, saved, new Date(plan.endsAt)).past.length, 1);
assert.equal(groupSavedPlans(entries, [], now).upcoming.length, 0);

const artWalk = series.find(row => row.name === 'Downtown Fort Myers Art Walk');
const [walk] = groupSavedPlans(entries, [artWalk.slug], now).upcoming;
assert.equal(walk.dateText, 'Feb 5, 2027');
assert.equal(walk.schedule, 'Check with the organizer for hours.');
assert.equal(walk.calendarHref, null);
assert.equal(recurringPlannerEntries([{ ...market, address: '' }])[0].mapHref, undefined);
assert.deepEqual(recurringPlannerEntries([{ ...market, sessions: [] }]), []);
console.log('Recurring planner passed: saved series, dates, missing hours, directions and no calendar downloads.');
