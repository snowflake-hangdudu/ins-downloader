import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source = readFileSync(new URL('../content/content.js', import.meta.url), 'utf8');
const label = {};
const toggle = { style: {}, getAttribute: () => 'false', setAttribute(name, value) { this[name] = value; }, querySelector: () => label };
const context = vm.createContext({ document: { getElementById: () => toggle }, prefs: { showFloatingButton: true }, t: key => key });
vm.runInContext(source.slice(source.indexOf('  function syncFloatingEntry()'), source.indexOf('  function feedMediaBox(')), context);
context.syncFloatingEntry();
assert.equal(toggle.style.display, '');
assert.equal(toggle['aria-label'], 'openPanel');
assert.equal(toggle.title, 'openPanel');
context.prefs.showFloatingButton = false;
context.syncFloatingEntry();
assert.equal(toggle.style.display, 'none');
const viewport = vm.createContext({ FAB_SIZE: 64, FAB_MARGIN: 8, window: { innerWidth: 320, innerHeight: 480 } });
vm.runInContext(source.slice(source.indexOf('    function clampFabPos('), source.indexOf('    function applyFabPos(')), viewport);
for (const [width, height] of [[320, 480], [800, 600], [1920, 1080]]) {
  Object.assign(viewport.window, { innerWidth: width, innerHeight: height });
  for (const point of [[-100, -100], [9999, 9999], [width - 100, height / 2 - 40]]) {
    const pos = viewport.clampFabPos(...point);
    assert.ok(pos.left >= 8 && pos.top >= 8);
    assert.ok(pos.left + 64 <= width - 8 && pos.top + 64 <= height - 8);
  }
}
console.log('global entry: always available, accessible label, saved visibility preference and viewport bounds passed');
