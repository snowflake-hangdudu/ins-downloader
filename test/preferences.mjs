import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const languageSource = read('shared/i18n.js');
const themeSource = read('shared/theme.js');
const catalog = JSON.parse(read('shared/themes.json'));
const expected = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'es', 'fr', 'pt-BR', 'de', 'ru'];
const stored = {};
const listeners = new Set();
let failWrite = false;
const api = {
  runtime: { getURL: path => path },
  i18n: { getUILanguage: () => 'de-DE' },
  storage: {
    local: {
      async get(key) { return { [key]: stored[key] }; },
      async set(values) {
        if (failWrite) throw new Error('Storage unavailable');
        Object.assign(stored, values);
        for (const listener of listeners) listener(Object.fromEntries(Object.entries(values).map(([key, newValue]) => [key, { newValue }])), 'local');
      },
    },
    onChanged: { addListener: fn => listeners.add(fn), removeListener: fn => listeners.delete(fn) },
  },
};
function create() {
  const context = vm.createContext({ chrome: api, fetch: async () => ({ ok: true, json: async () => catalog }), DownloaderKit: { runtime: { getApi: () => api } } });
  vm.runInContext(languageSource.replace('  kit.i18n = {', '  root.__messages = messages;\n  kit.i18n = {'), context);
  const keys = Object.keys(context.__messages.en).sort();
  const placeholders = text => Array.from(String(text).matchAll(/\{(\w+)\}/g), match => match[1]).sort();
  for (const code of expected) {
    assert.deepEqual(Object.keys(context.__messages[code]).sort(), keys, `complete keys ${code}`);
    for (const key of keys) {
      const text = context.__messages[code][key];
      assert.ok(typeof text === 'string' && text.length, `${code}:${key} has a translation`);
      assert.deepEqual(placeholders(text), placeholders(context.__messages.en[key]), `${code}:${key} placeholders`);
      if (!key.startsWith('related')) {
        assert.ok(!/Facebook|TikTok|Bilibili|YouTube|抖音|틱톡/.test(text), `${code}:${key} names the correct product`);
      }
    }
  }
  vm.runInContext(themeSource, context);
  return context.DownloaderKit;
}
const kit = create();
await kit.i18n.ready;
assert.equal(kit.i18n.language(), 'de');
assert.deepEqual(Array.from(kit.i18n.languages, entry => entry[0]), expected);
for (const code of expected) {
  await kit.i18n.save(code);
  const reopened = create();
  await reopened.i18n.ready;
  assert.equal(reopened.i18n.language(), code, `persist ${code}`);
  const document = { documentElement: {}, querySelectorAll: () => [] };
  reopened.i18n.apply(document);
  assert.equal(document.documentElement.lang, code);
  assert.ok(!reopened.i18n.t('needReopen', { count: 3 }).includes('{count}'));
}
const otherTab = create();
await otherTab.i18n.ready;
await kit.i18n.save('ja');
assert.equal(otherTab.i18n.language(), 'ja', 'language changes sync across open tabs');
failWrite = true;
await assert.rejects(kit.i18n.save('fr'));
assert.equal(kit.i18n.language(), 'ja', 'failed language writes preserve the saved preference');
failWrite = false;
const languageListenerCount = listeners.size;
const controller = kit.theme.createController({ storageKey: 'instagram-dl-theme-v1', fallbackTheme: 'instagram' });
const popup = kit.theme.createController({ storageKey: 'instagram-dl-theme-v1', fallbackTheme: 'instagram' });
const element = () => ({ dataset: {}, style: { setProperty() {}, removeProperty() {} }, removeAttribute(name) { if (name === 'data-theme-mode') delete this.dataset.themeMode; } });
const root = element(), popupRoot = element();
controller.attach(root); popup.attach(popupRoot);
await Promise.all([controller.ready, popup.ready]);
assert.equal(root.dataset.theme, 'instagram');
for (const { id } of catalog.themes) {
  await controller.set(id);
  assert.equal(popupRoot.dataset.theme, id, `sync ${id}`);
  const reopened = kit.theme.createController({ storageKey: 'instagram-dl-theme-v1', fallbackTheme: 'instagram' });
  await reopened.ready;
  assert.equal(reopened.current(), id);
  reopened.destroy();
}
const previous = controller.current();
failWrite = true;
await assert.rejects(controller.set('default'));
assert.equal(controller.current(), previous);
assert.equal(root.dataset.theme, previous);
failWrite = false;
await controller.set('default');
assert.equal(popupRoot.dataset.theme, 'instagram');
controller.destroy(); popup.destroy();
assert.equal(listeners.size, languageListenerCount);
console.log('PASS: nine language preferences persist; themes persist, sync, reset and roll back failed writes');
