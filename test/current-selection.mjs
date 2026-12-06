import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Exercise the actual renderer and button handlers, including repeated renders.
const source = readFileSync(new URL('../content/content.js', import.meta.url), 'utf8');
const renderer = source.slice(source.indexOf('  function renderCurrent() {'), source.indexOf('  function mergeCreatorPosts('));
const controls = [];
const elements = [];
const element = () => ({ classList: { add() {}, remove() {} }, addEventListener(type, callback) { this[type] = callback; }, replaceChildren() {} });
const context = vm.createContext({
  Set, snapshot: { kind: 'feed', stories: [] }, viewedPost: {}, viewedPostLoading: false, viewedPostToken: 1,
  selectedMedia: new Set(), mediaSelectionPost: '', currentBody: element(),
  post: { shortcode: 'one', author: { username: 'creator' }, media: [1, 2, 3].map(index => ({ index, type: 'image' })) },
  t: key => key, currentPost() { return context.post; }, downloadKey: (post, media) => `${post.shortcode}:${media.index}`,
  pageType: () => 'image', pageTypeLabel: () => 'Photo', coverUrl: () => '', setMediaPreview() {}, creatorReady: () => true,
  completedKeys: async () => new Set(['one:1', 'one:2', 'one:3']),
  pickResource: () => ({ url: 'https://example.com/media.jpg' }),
  node(parent, tag, cls, text) { const el = element(); el.tag = tag; el.text = text; elements.push(el); return el; },
  button(parent, label, cls, callback) { const el = element(); el.label = label; el.callback = callback; controls.push(el); return el; },
  enqueueMedia() {},
});
vm.runInContext(renderer, context);
const render = () => { controls.length = 0; elements.length = 0; context.renderCurrent(); };
const click = async label => { await controls.findLast(control => control.label === label).callback(); };
render();
assert.equal(context.selectedMedia.size, 3);
await click('clearShort');
assert.equal(context.selectedMedia.size, 0);
assert.equal(controls.findLast(control => control.label === 'downloadSelected').disabled, true);
render();
assert.equal(context.selectedMedia.size, 0, 'a redraw must preserve explicit empty selection');
assert.equal(controls.findLast(control => control.label === 'clearSelection').disabled, true);
assert.equal(controls.some(control => ['selectImages', 'selectVideos'].includes(control.label)), false);
await click('selectAllShort');
assert.equal(context.selectedMedia.size, 3);
assert.equal(controls.some(control => control.label === 'selectNewShort'), false);
await click('clearShort');
assert.equal(context.selectedMedia.size, 0, 'the same control clears an All selection');
context.post = { ...context.post, shortcode: 'two' };
render();
assert.equal(context.selectedMedia.size, 3, 'a new post gets the initial default selection');
const checks = elements.filter(el => el.tag === 'input');
checks[0].checked = false;
checks[0].change();
assert.equal(context.selectedMedia.size, 2);
await click('clearSelection');
assert.equal(context.selectedMedia.size, 0);
assert.equal(controls.findLast(control => control.label === 'downloadSelected').disabled, true);
console.log('current selection: clear, partial selection, redraw, new post and download disabling passed');

