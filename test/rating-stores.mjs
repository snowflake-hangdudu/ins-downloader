import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const runtime = require('../shared/runtime.js');
const localConfig = require('../shared/local-config.js');
const rating = require('../shared/rating.js');
const links = {
  edge: 'https://microsoftedge.microsoft.com/addons/detail/test/test',
  chrome: 'https://chromewebstore.google.com/detail/test/test',
  firefox: 'https://addons.mozilla.org/firefox/addon/test/',
};
for (const [agent, store] of [['Mozilla Edg/140', 'edge'], ['Mozilla Chrome/140', 'chrome'], ['Mozilla Firefox/140', 'firefox']]) {
  assert.equal(runtime.detectStore(agent), store);
  assert.equal(localConfig.pickRatingUrl(links, store), links[store]);
  assert.equal(localConfig.pickRatingUrl({ edge: links.edge, url: links.chrome }, store === 'edge' ? 'firefox' : store), '');
  assert.equal(localConfig.pickRatingUrl({ [store]: 'https://example.com/reviews' }, store), '');
  const controller = rating.createController({ runtime: { detectStore: () => store, getVersion: () => '1.0' }, localConfig, getRating: () => ({ chrome: links.chrome }) });
  assert.equal(controller.storeLabel().toLowerCase(), store);
  assert.equal(controller.url(), store === 'chrome' ? links.chrome : '');
}
console.log('PASS: Edge, Chrome and Firefox use only their matching store; missing links never cross stores');
let saved = {};
const controller = rating.createController({
  localConfig,
  runtime: {
    detectStore: () => 'edge', getVersion: () => '1.0.6',
    storageGet: async () => saved,
    storageSet: async value => { saved = { ...saved, ...value }; }
  },
  getRating: () => ({ enabled: true, edge: links.edge, minSuccess: 3 })
});
assert.equal(await controller.noteSuccess(), false);
assert.equal(await controller.noteSuccess(), false);
assert.equal(await controller.noteSuccess(), true);
await controller.handleAction('never');
assert.equal(await controller.noteSuccess(), false);
console.log('PASS: rating prompts on the third success and respects never-ask');
saved = {};
assert.deepEqual(await Promise.all([controller.noteSuccess(), controller.noteSuccess(), controller.noteSuccess()]), [false, false, true]);
assert.equal((await controller.loadState()).successCount, 3);
await Promise.all([controller.noteSuccess(), controller.handleAction('never')]);
assert.equal((await controller.loadState()).neverAsk, true);
console.log('PASS: concurrent successes retain their count and never-ask is preserved');
