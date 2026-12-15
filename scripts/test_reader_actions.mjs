import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { runInNewContext } from 'node:vm';
import { onRequestGet, onRequestPost } from '../functions/api/reader-actions.js';

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const client = read('public/scripts/reader-actions.js');
const origin = 'https://leescoop.com';
const url = origin + '/api/reader-actions';
const sqlite = new DatabaseSync(':memory:');
sqlite.exec(read('migrations/0001_comments.sql'));
const env = { DB: {
  prepare(sql) {
    const statement = sqlite.prepare(sql);
    let params = [];
    return {
      bind(...values) { params = values; return this; },
      run: () => statement.run(...params),
      first: () => statement.get(...params),
      all: () => ({ results: statement.all(...params) })
    };
  }
} };
const post = (action, headers = {}, body) => onRequestPost({ env, request: new Request(url, {
  method: 'POST', headers: { Origin: origin, 'X-Reader-Action': action, ...headers }, body
}) });
const get = (token) => onRequestGet({ env, request: new Request(url, {
  headers: token ? { Cookie: 'leescoop_session=' + token } : {}
}) });
for (const role of ['user', 'moderator']) {
  sqlite.prepare(`INSERT INTO users (id,username,username_normalized,password_hash,role,created_at,updated_at)
    VALUES (?,?,?,'x',?,'2026','2026')`).run(role, role, role, role);
  sqlite.prepare(`INSERT INTO sessions (id,user_id,session_hash,created_at,expires_at)
    VALUES (?,?,?,'2026','2999')`).run(role, role, createHash('sha256').update(role).digest('hex'));
}
assert.equal((await get()).status, 401);
assert.equal((await get('user')).status, 403);
assert.equal((await post('highlights/slug')).status, 400);
assert.equal((await post('calendar', {}, 'extra')).status, 400);
assert.equal((await post('calendar', { Origin: 'https://elsewhere.test' })).status, 403);
assert.equal((await post('calendar', { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
assert.equal((await post('calendar', { DNT: '1' })).status, 204);
assert.equal((await post('calendar', { 'Sec-GPC': '1' })).status, 204);
assert.equal(sqlite.prepare("SELECT 1 FROM sqlite_master WHERE name='reader_actions_daily'").get(), undefined);
assert.equal((await post('calendar', { Origin: 'null', 'Sec-Fetch-Site': 'same-origin' })).status, 204);
assert.equal((await post('calendar')).status, 204);
sqlite.exec("INSERT INTO reader_actions_daily VALUES ('2000-01-01', 'story_open', 99)");
const response = await get('moderator');
assert.equal(response.headers.get('cache-control'), 'no-store');
const report = await response.json();
assert.equal(report.timezone, 'America/New_York');
assert.match(report.through, /^\d{4}-\d{2}-\d{2}$/);
assert.deepEqual(report.counts, [{ day: report.through, action: 'calendar', count: 2 }]);
assert.deepEqual(sqlite.prepare('PRAGMA table_info(reader_actions_daily)').all().map(r => r.name), ['day','action','count']);

function browser(selector, privacy = {}) {
  const sent = [];
  const handlers = {};
  const document = {
    querySelector: s => s === selector,
    addEventListener: (name, handler) => { handlers[name] = handler; }
  };
  runInNewContext(client, {
    document, navigator: privacy, window: {},
    fetch(path, options) {
      assert.equal(path, '/api/reader-actions');
      assert.equal(options.credentials, 'omit');
      assert.equal(options.referrerPolicy, 'no-referrer');
      assert.equal(options.body, undefined);
      assert.deepEqual(Object.keys(options.headers), ['X-Reader-Action']);
      sent.push(options.headers['X-Reader-Action']);
      return Promise.reject(new Error('Offline'));
    }
  });
  return { sent, click: (match, isTrusted = true) => handlers.click?.({
    isTrusted, target: { closest: () => ({ matches: s => s.includes(match) }) }
  }) };
}
for (const privacy of [{ doNotTrack: '1' }, { globalPrivacyControl: true }]) {
  const optedOut = browser('.weekend-edition', privacy);
  optedOut.click('.pick-links');
  assert.deepEqual(optedOut.sent, []);
}
const picks = browser('.weekend-edition');
picks.click('.weekend-pick');
picks.click('.pick-links');
picks.click('.pick-links', false);
assert.deepEqual(picks.sent, ['highlight_arrival', 'highlight_story', 'highlight_organizer']);
const story = browser('article.story');
story.click('.story-source-button');
story.click('a[download]');
story.click('.event-map');
story.click('.unrelated');
assert.deepEqual(story.sent, ['story_open', 'organizer', 'calendar', 'directions']);
for (const action of [...picks.sent, ...story.sent]) assert.equal((await post(action)).status, 204);
sqlite.close();
console.log('Reader actions passed: aggregate counts, auth, date window, opt-outs, clicks and offline behavior.');
