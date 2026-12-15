// Browser URL and navigation events for the deterministic homepage DOM fixtures.
export function discoveryTestWindow(handlers, setInterval = () => {}) {
  const location = {href: 'https://leescoop.com/?ref=newsletter'};
  return {
    location,
    history: {replaceState(_state, _title, href) { location.href = href; }},
    addEventListener(name, handler) { handlers[name] = handler; },
    setInterval
  };
}

// Exercise the shipped browser module against the same deterministic DOM clock.
// Older fixtures describe one continuous session. New fixtures can supply the
// real data-sessions JSON directly to cover closed dates between performances.
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as windows from '../src/lib/discoveryWindows.ts';
import * as sessions from '../src/lib/eventSessions.ts';
export function runDiscovery(context) {
  for (const tile of context.document.querySelectorAll('.home-tile')) {
    if (tile.getAttribute('data-sessions') || tile.getAttribute('data-kind') === 'news') continue;
    const startKey = tile.getAttribute('data-date-key');
    const endKey = tile.getAttribute('data-end-date-key');
    tile.setAttribute('data-sessions', JSON.stringify([{
      startKey, endKey, startsAt: Date.parse(startKey + 'T16:00:00Z'),
      endsAt: Date.parse(tile.getAttribute('data-active-until')), timeLabel: '', hasStartTime: false, hasEndTime: false
    }]));
  }
  const source = fs.readFileSync('src/scripts/discoveryFeed.js', 'utf8');
  const compiled = ts.transpileModule(source, {compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS
  }}).outputText;
  const imports = {'../lib/discoveryWindows.ts': windows, '../lib/eventSessions.ts': sessions};
  vm.runInNewContext(compiled, {...context, exports: {}, require: name => imports[name]});
}
