import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const listeners = { message: [], startup: [], installed: [], storage: [], downloadsChanged: [], determiningFilename: [] };
const stored = {};
const nativeItems = new Map();
const nativeOptions = [];
const cancelledIds = [];
const erasedIds = [];
const createdTabs = [];
const removedTabs = [];
const extensionId = 'test-extension-id';
let nextDownloadId = 1;
let deferNextDownload = null;
let failNextDownload = false;

function event(name) {
  return {
    addListener(listener) { listeners[name].push(listener); },
    removeListener(listener) { listeners[name] = listeners[name].filter((item) => item !== listener); }
  };
}

const storageLocal = {
  async get(keys) {
    if (keys === null || keys === undefined) return { ...stored };
    if (typeof keys === 'string') return { [keys]: stored[keys] };
    if (Array.isArray(keys)) return Object.fromEntries(keys.map((key) => [key, stored[key]]));
    const result = {};
    Object.entries(keys).forEach(([key, fallback]) => { result[key] = stored[key] ?? fallback; });
    return result;
  },
  async set(values) {
    const changes = {};
    Object.entries(values).forEach(([key, newValue]) => {
      changes[key] = { oldValue: stored[key], newValue };
      stored[key] = newValue;
    });
    listeners.storage.forEach((listener) => listener(changes, 'local'));
  },
  async remove(keys) {
    const list = Array.isArray(keys) ? keys : [keys];
    list.forEach((key) => { delete stored[key]; });
  }
};

const api = {
  runtime: {
    id: extensionId,
    getManifest: () => ({ version: '1.0.0' }),
    getURL: (value) => 'chrome-extension://' + extensionId + '/' + String(value || '').replace(/^\/+/, ''),
    onMessage: event('message'),
    onStartup: event('startup'),
    onInstalled: event('installed'),
    async sendMessage() { return { ok: true }; }
  },
  storage: { local: storageLocal, onChanged: event('storage') },
  tabs: {
    create(options, callback) { createdTabs.push(options); callback({ id: 91 }); },
    sendMessage(_id, message, callback) {
      callback({ ok: true, post: {
        shortcode: message.shortcode,
        media: [{ type: 'video', videoCandidates: [{ url: 'https://scontent.cdninstagram.com/v/resolved.mp4' }] }]
      } });
    },
    remove(id, callback) { removedTabs.push(id); callback(); }
  },
  downloads: {
    onChanged: event('downloadsChanged'),
    onDeterminingFilename: event('determiningFilename'),
    async download(options) {
      if (failNextDownload) {
        failNextDownload = false;
        throw new Error('simulated network failure');
      }
      const id = nextDownloadId++;
      nativeOptions.push(options);
      nativeItems.set(id, { id, byExtensionId: extensionId, state: 'in_progress', bytesReceived: 0, totalBytes: 100000, url: options.url });
      if (deferNextDownload) {
        const pending = deferNextDownload;
        deferNextDownload = null;
        await new Promise((resolve) => { pending.resolve = resolve; });
      }
      return id;
    },
    async search(query) {
      const requested = Array.isArray(query) ? query[0] : query;
      return [...nativeItems.values()].filter((item) => {
        if (requested?.id && item.id !== requested.id) return false;
        if (requested?.url && item.url !== requested.url) return false;
        return true;
      }).map((item) => ({ ...item }));
    },
    async pause(id) {
      const item = nativeItems.get(id);
      if (!item || item.state !== 'in_progress') throw new Error('download is not active');
      item.state = 'paused';
    },
    async resume(id) {
      const item = nativeItems.get(id);
      if (!item || item.state !== 'paused') throw new Error('download is not paused');
      item.state = 'in_progress';
    },
    async cancel(id) {
      const item = nativeItems.get(id);
      if (item) item.state = 'interrupted';
      cancelledIds.push(id);
    },
    async removeFile() {},
    async erase(query) {
      const id = Array.isArray(query) ? query[0]?.id : query?.id;
      erasedIds.push(id);
      nativeItems.delete(id);
    }
  }
};

const idbStores = new Map();
function mockStore(name) {
  if (!idbStores.has(name)) idbStores.set(name, new Map());
  const data = idbStores.get(name);
  return {
    clear() { data.clear(); return {}; },
    get(key) {
      const request = { result: data.get(key) };
      queueMicrotask(() => request.onsuccess?.());
      return request;
    },
    put(value) {
      data.set(value.id || value.shortcode || JSON.stringify(value), value);
      const request = {};
      queueMicrotask(() => request.onsuccess?.());
      return request;
    },
    index() {
      return {
        openCursor() {
          const entries = [...data.values()];
          let i = 0;
          const request = {};
          const step = () => {
            if (i >= entries.length) {
              request.result = null;
            } else {
              const value = entries[i++];
              request.result = {
                value,
                delete() { data.delete(value.id || value.shortcode); },
                continue() { queueMicrotask(step); }
              };
            }
            request.onsuccess?.();
          };
          queueMicrotask(step);
          return request;
        }
      };
    }
  };
}
const context = vm.createContext({
  indexedDB: {
    open() {
      const request = {
        result: {
          objectStoreNames: { contains() { return false; } },
          createObjectStore(name) { mockStore(name); return { createIndex() {} }; },
          transaction(names) {
            const list = Array.isArray(names) ? names : [names];
            const tx = {
              objectStore(name) { return mockStore(name); },
              oncomplete: null,
              onerror: null,
              onabort: null
            };
            queueMicrotask(() => tx.oncomplete?.());
            return tx;
          }
        }
      };
      queueMicrotask(() => {
        request.onupgradeneeded?.();
        request.onsuccess?.();
      });
      return request;
    }
  },
  IDBKeyRange: { only(value) { return value; } },
  TextEncoder,
  chrome: api, browser: undefined, crypto: globalThis.crypto, URL, Promise, Date, Math, Set, Map, Object, Array, String, Number, Error, console, setTimeout, clearTimeout,
  importScripts(...files) {
    files.forEach((file) => {
      vm.runInContext(readFileSync(path.join(root, file), 'utf8'), context, { filename: file });
    });
  }
});
vm.runInContext(readFileSync(path.join(root, 'background.js'), 'utf8'), context, { filename: 'background.js' });

function send(message) {
  return new Promise((resolve, reject) => {
    let asyncResponse = false;
    const sender = { id: extensionId, url: 'chrome-extension://' + extensionId + '/workbench/index.html' };
    for (const listener of listeners.message) {
      const result = listener(message, sender, resolve);
      if (result === true) asyncResponse = true;
      else if (result && typeof result.then === 'function') result.then(resolve, reject);
    }
    if (!asyncResponse) resolve(undefined);
  });
}

const resolvedTab = await send({ type: 'INSTAGRAM_DL_RESOLVE_POST_TAB', shortcode: 'REEL99', kind: 'reel' });
assert.equal(resolvedTab.post.shortcode, 'REEL99');
assert.equal(createdTabs[0].active, false);
assert.equal(createdTabs[0].url, 'https://www.instagram.com/reel/REEL99/');
assert.deepEqual(removedTabs, [91]);

async function waitFor(predicate, label) {
  const deadline = Date.now() + 2500;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('Timed out waiting for ' + label);
}

function task(postId, id, extra = {}) {
  const index = extra.index || 1;
  return {
    id,
    postId,
    mediaId: extra.mediaId || postId + '-' + index,
    index,
    type: extra.type || 'video',
    mediaType: extra.type || 'video',
    author: 'Creator',
    title: extra.title || ('Video ' + postId),
    url: extra.url || ('https://scontent.cdninstagram.com/v/video-' + postId + '-' + index + '.mp4'),
    pageUrl: 'https://www.instagram.com/p/' + postId + '/',
    format: extra.type === 'image' ? 'jpg' : 'mp4',
    filename: extra.filename || ('Creator - ' + postId + ' - ' + String(index).padStart(2, '0') + '.mp4'),
    ...extra
  };
}

await storageLocal.set({ 'instagram-dl-settings-v1': { maxConcurrentDownloads: 1 } });

const firstGate = {};
deferNextDownload = firstGate;
const postPath = 'Coffee time/Coffee time - 01.mp4';
await send({ type: 'INSTAGRAM_DL_QUEUE_ADD', tasks: [task('1001', 'task-1001', { filename: postPath })] });
await waitFor(() => nativeOptions.length === 1 && typeof firstGate.resolve === 'function', 'first download start');
assert.equal(nativeOptions[0].filename, postPath, 'relative folder paths are preserved for V1.2 layouts');
assert.ok(stored['instagram-dl-tasks-v1'][0].requestUrl, 'persist requestUrl for reconcile rebinding');
assert.match(stored['instagram-dl-tasks-v1'][0].requestUrl, /#instagram-dl-/);
const suggested = await new Promise(resolve => listeners.determiningFilename[0](nativeItems.get(1), resolve));
assert.equal(suggested.filename, postPath, 'suggest keeps relative folder filename');
assert.equal(suggested.conflictAction, 'uniquify');
assert.ok(!String(stored['instagram-dl-tasks-v1'][0].filename || '').includes('..'));
const unrelated = await new Promise(resolve => listeners.determiningFilename[0]({ ...nativeItems.get(1), byExtensionId: 'another-extension' }, resolve));
assert.equal(unrelated, undefined, 'do not rename downloads owned by another extension');
const secondAdd = send({ type: 'INSTAGRAM_DL_QUEUE_ADD', tasks: [task('1002', 'task-1002')] });
await secondAdd;
assert.equal(stored['instagram-dl-tasks-v1'].some((item) => item.postId === '1002'), true, 'queue add stays available during native download');
assert.equal(nativeOptions.length, 1, 'concurrency cap holds the next download');
firstGate.resolve();
nativeItems.get(1).state = 'complete';
nativeItems.get(1).bytesReceived = 100;
listeners.downloadsChanged.forEach((listener) => listener({ id: 1, state: { current: 'complete' } }));
await waitFor(() => nativeOptions.length === 2, 'second start');
assert.equal(stored['instagram-dl-history-v1'].filter((item) => item.postId === '1001' && item.status === 'completed').length, 1);

const duplicate = await send({ type: 'INSTAGRAM_DL_QUEUE_ADD', tasks: [task('1001', 'duplicate-1001')] });
assert.equal(duplicate.added, 0);

const second = stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1002');
nativeItems.get(second.downloadId).state = 'complete';
nativeItems.get(second.downloadId).bytesReceived = 100;
listeners.downloadsChanged.forEach((listener) => listener({ id: second.downloadId, state: { current: 'complete' } }));
await waitFor(() => stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1002')?.status === 'completed', 'second complete');

failNextDownload = true;
await send({ type: 'INSTAGRAM_DL_QUEUE_ADD', tasks: [task('1004', 'task-1004')] });
await waitFor(() => stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1004')?.status === 'failed', 'failed persist');
await send({ type: 'INSTAGRAM_DL_QUEUE_CONTROL', id: 'task-1004', action: 'retry' });
await waitFor(() => stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1004')?.status === 'downloading', 'retry');
const retried = stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1004');
nativeItems.get(retried.downloadId).state = 'complete';
nativeItems.get(retried.downloadId).bytesReceived = 100;
listeners.downloadsChanged.forEach((listener) => listener({ id: retried.downloadId, state: { current: 'complete' } }));
await waitFor(() => stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1004')?.status === 'completed', 'retry complete');

const backupTask = {
  ...task('1005', 'task-1005'),
  backupUrls: ['https://scontent.cdninstagram.com/v/backup-1005.mp4']
};
await send({ type: 'INSTAGRAM_DL_QUEUE_ADD', tasks: [backupTask] });
await waitFor(() => stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1005')?.status === 'downloading', 'backup primary');
const failedId = stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1005').downloadId;
nativeItems.get(failedId).state = 'interrupted';
nativeItems.get(failedId).error = 'SERVER_BAD_CONTENT';
listeners.downloadsChanged.forEach((listener) => listener({ id: failedId, state: { current: 'interrupted' } }));
await waitFor(() => stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1005')?.url.includes('backup-1005'), 'backup used');
const backupNow = stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1005');
nativeItems.get(backupNow.downloadId).state = 'complete';
nativeItems.get(backupNow.downloadId).bytesReceived = 100;
listeners.downloadsChanged.forEach((listener) => listener({ id: backupNow.downloadId, state: { current: 'complete' } }));
await waitFor(() => stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1005')?.status === 'completed', 'backup complete');

const storageTask = {
  ...task('1010', 'task-1010'),
  backupUrls: ['https://scontent.cdninstagram.com/v/backup-1010.mp4']
};
await send({ type: 'INSTAGRAM_DL_QUEUE_ADD', tasks: [storageTask] });
await waitFor(() => stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1010')?.status === 'downloading', 'storage start');
const storageId = stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1010').downloadId;
Object.assign(nativeItems.get(storageId), { state: 'interrupted', error: 'FILE_NO_SPACE' });
listeners.downloadsChanged.forEach((listener) => listener({ id: storageId, state: { current: 'interrupted' } }));
await waitFor(() => stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1010')?.status === 'failed', 'storage failed');
const storageNow = stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1010');
assert.equal(storageNow.url.includes('backup-1010'), false, 'storage errors do not consume backup URLs');
assert.match(storageNow.error, /磁盘|disk|failStorage/i);

await send({ type: 'INSTAGRAM_DL_QUEUE_ADD', tasks: [{
  ...task('1011', 'task-1011'),
  backupUrls: ['https://scontent.cdninstagram.com/v/backup-1011.mp4']
}] });
await waitFor(() => stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1011')?.status === 'downloading', 'cancel start');
const cancelId = stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1011').downloadId;
Object.assign(nativeItems.get(cancelId), { state: 'interrupted', error: 'USER_CANCELED' });
listeners.downloadsChanged.forEach((listener) => listener({ id: cancelId, state: { current: 'interrupted' } }));
await waitFor(() => stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1011')?.status === 'cancelled', 'user cancel');
const cancelled = stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1011');
assert.equal(cancelled.url.includes('backup-1011'), false, 'user cancel does not retry backups');

await send({ type: 'INSTAGRAM_DL_QUEUE_ADD', tasks: [task('1012', 'task-1012')] });
await waitFor(() => stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1012')?.status === 'downloading', 'network start');
for (let round = 1; round <= 3; round++) {
  const current = stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1012');
  const failedDownloadId = current.downloadId;
  Object.assign(nativeItems.get(failedDownloadId), { state: 'interrupted', error: 'NETWORK_FAILED' });
  listeners.downloadsChanged.forEach((listener) => listener({ id: failedDownloadId, state: { current: 'interrupted' } }));
  if (round < 3) {
    await waitFor(() => {
      const row = stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1012');
      return row?.status === 'downloading' && Number.isInteger(row.downloadId) && row.downloadId !== failedDownloadId;
    }, 'network retry ' + round);
  }
}
await waitFor(() => stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1012')?.status === 'failed', 'network retries exhausted');
assert.match(stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1012').error, /网络|Network|failNetwork/i);

await send({ type: 'INSTAGRAM_DL_QUEUE_ADD', tasks: [task('1013', 'task-1013')] });
await waitFor(() => stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1013')?.status === 'downloading', 'denied start');
const deniedId = stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1013').downloadId;
Object.assign(nativeItems.get(deniedId), { state: 'interrupted', error: 'SERVER_FORBIDDEN' });
listeners.downloadsChanged.forEach((listener) => listener({ id: deniedId, state: { current: 'interrupted' } }));
await waitFor(() => stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1013')?.status === 'failed', 'denied failed');
assert.match(stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1013').error, /拒绝|denied|failDenied/i);

await send({ type: 'INSTAGRAM_DL_QUEUE_ADD', tasks: [task('1009', 'task-1009')] });
await waitFor(() => Number.isInteger(stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1009')?.downloadId), 'html start');
const invalid = stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1009');
Object.assign(nativeItems.get(invalid.downloadId), { state: 'complete', bytesReceived: 425, totalBytes: 425, filename: 'denied.htm', mime: 'text/html' });
listeners.downloadsChanged.forEach((listener) => listener({ id: invalid.downloadId, state: { current: 'complete' } }));
await waitFor(() => stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-1009')?.status === 'failed', 'HTML rejected');

const carousel = Array.from({ length: 10 }, (_, index) => task('CARO', 'caro-' + (index + 1), {
  index: index + 1,
  type: index === 2 ? 'video' : 'image',
  url: 'https://scontent.cdninstagram.com/v/slide-' + (index + 1) + (index === 2 ? '.mp4' : '.jpg'),
  filename: 'Caption - user - ' + String(index + 1).padStart(2, '0') + (index === 2 ? '.mp4' : '.jpg')
}));
await send({ type: 'INSTAGRAM_DL_QUEUE_ADD', tasks: carousel });
await waitFor(() => stored['instagram-dl-tasks-v1'].filter((item) => item.postId === 'CARO').length === 10, 'carousel queued');
const ordered = stored['instagram-dl-tasks-v1'].filter((item) => item.postId === 'CARO').sort((a, b) => a.index - b.index);
assert.equal(ordered.map((item) => Number(item.index)).join(','), '1,2,3,4,5,6,7,8,9,10');
assert.equal(ordered[2].type, 'video');
assert.ok(ordered[0].filename.includes('01'));

await send({ type: 'INSTAGRAM_DL_QUEUE_BULK', action: 'cancel-all' });
await storageLocal.set({ 'instagram-dl-settings-v1': { maxConcurrentDownloads: 3 } });
const partial = Array.from({ length: 3 }, (_, index) => task('PART', 'part-' + (index + 1), { index: index + 1, mediaId: 'm' + index, type: 'image', url: 'https://scontent.cdninstagram.com/v/p' + index + '.jpg', filename: 'p-' + String(index + 1).padStart(2, '0') + '.jpg' }));
await send({ type: 'INSTAGRAM_DL_QUEUE_ADD', tasks: partial });
await waitFor(() => stored['instagram-dl-tasks-v1'].filter((item) => item.postId === 'PART' && Number.isInteger(item.downloadId)).length === 3, 'partial started');
for (const item of stored['instagram-dl-tasks-v1'].filter((row) => row.postId === 'PART')) {
  const fail = item.index === 2;
  Object.assign(nativeItems.get(item.downloadId), fail
    ? { state: 'interrupted', error: 'FILE_NO_SPACE' }
    : { state: 'complete', bytesReceived: 5000, totalBytes: 5000 });
  listeners.downloadsChanged.forEach((listener) => listener({ id: item.downloadId, state: { current: fail ? 'interrupted' : 'complete' } }));
}
await waitFor(() => stored['instagram-dl-tasks-v1'].filter((item) => item.postId === 'PART' && item.status === 'failed').length === 1, 'partial failures recorded');
const completedBefore = stored['instagram-dl-history-v1'].filter((item) => item.postId === 'PART' && item.status === 'completed').length;
assert.equal(completedBefore, 2, 'successful media items stay saved');
await send({ type: 'INSTAGRAM_DL_QUEUE_BULK', action: 'retry-failed' });
assert.equal(stored['instagram-dl-history-v1'].filter((item) => item.postId === 'PART' && item.status === 'completed').length, 2);


await send({ type: 'INSTAGRAM_DL_QUEUE_BULK', action: 'cancel-all' });
const redownload = await send({ type: 'INSTAGRAM_DL_QUEUE_ADD', tasks: [task('1001', 'redownload-1001', { forceDuplicate: true })] });
assert.equal(redownload.added, 1, 'an explicitly requested redownload is queued');
await send({ type: 'INSTAGRAM_DL_DATA_CLEAR', scope: 'all' });
assert.equal(stored['instagram-dl-tasks-v1'], undefined);

console.log('instagram queue serialization, media-item dedupe, carousel order, classified failures, HTML reject and partial retry passed');

// Exercise the same refresh function used by manual and bulk retry.
const originalResolver = context.resolvePostInTab;
context.resolvePostInTab = async () => ({ post: { shortcode: 'abc123', media: [1, 2, 3].map(index => ({
  id: String(index), index, type: 'image',
  imageCandidates: [{ url: 'https://scontent.cdninstagram.com/fresh-' + index + '.jpg' }]
})) } });
const refresh = {
  shortcode: 'abc123', pageUrl: 'https://www.instagram.com/p/abc123/',
  mediaId: '3', index: 3, type: 'image', filename: 'original-03.jpg'
};
assert.equal(await context.refreshTaskResource({ ...refresh, mediaId: '2' }), false);
assert.equal(await context.refreshTaskResource({ ...refresh, shortcode: 'other' }), false);
const storyRefresh = {
  shortcode: '', pageUrl: 'https://www.instagram.com/stories/name/123/',
  mediaId: '3', index: 3, type: 'image', filename: 'story-03.jpg'
};
assert.equal(await context.refreshTaskResource(storyRefresh), true, 'story pages can refresh matching media');
assert.equal(await context.refreshTaskResource(refresh), true);
assert.match(refresh.primaryUrl, /fresh-3\.jpg$/);
assert.equal(refresh.filename, 'original-03.jpg');
context.resolvePostInTab = originalResolver;
const offlineTask = {};
await context.applyDownloadFailure(offlineTask, { errorCode: 'NETWORK_DISCONNECTED' });
assert.equal(offlineTask.status, 'failed');

// OPT-15/23/25: compact task query, progress speed, and light list payloads.
await send({ type: 'INSTAGRAM_DL_DATA_CLEAR', scope: 'all' });
await send({ type: 'INSTAGRAM_DL_QUEUE_ADD', tasks: [
  task('2101', 'task-2101', { title: 'Speed Sample Alpha' }),
  task('2102', 'task-2102', { title: 'Other Beta', author: 'other_user' })
] });
await waitFor(() => stored['instagram-dl-tasks-v1'].filter((item) => item.id.startsWith('task-210')).length === 2, 'query fixtures queued');
const queryAll = await send({ type: 'INSTAGRAM_DL_TASK_QUERY', limit: 50 });
assert.equal(queryAll.ok, true);
assert.equal(Array.isArray(queryAll.items), true);
assert.equal(queryAll.tasks, undefined, 'TASK_QUERY omits full tasks array');
assert.ok(queryAll.items.every((item) => Object.prototype.hasOwnProperty.call(item, 'speedBps')));
const queryOne = await send({ type: 'INSTAGRAM_DL_TASK_QUERY', query: 'speed sample', limit: 10 });
assert.equal(queryOne.total, 1);
assert.equal(queryOne.items[0].id, 'task-2101');
const lightList = await send({ type: 'INSTAGRAM_DL_QUEUE_LIST', light: true, status: 'active', limit: 20 });
assert.equal(lightList.ok, true);
assert.ok(Array.isArray(lightList.tasks));
assert.ok(lightList.tasks.every((item) => !Object.prototype.hasOwnProperty.call(item, 'backupUrls')));
assert.ok(lightList.tasks.some((item) => item.id === 'task-2101'));

await waitFor(() => Number.isInteger(stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-2101')?.downloadId), 'speed download started');
const speedTask = stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-2101');
const speedDownloadId = speedTask.downloadId;
Object.assign(nativeItems.get(speedDownloadId), { bytesReceived: 1000, totalBytes: 10000, state: 'in_progress' });
listeners.downloadsChanged.forEach((listener) => listener({ id: speedDownloadId, bytesReceived: { current: 1000 } }));
await new Promise((resolve) => setTimeout(resolve, 40));
Object.assign(nativeItems.get(speedDownloadId), { bytesReceived: 3500, totalBytes: 10000, state: 'in_progress' });
listeners.downloadsChanged.forEach((listener) => listener({ id: speedDownloadId, bytesReceived: { current: 3500 } }));
{
  const deadline = Date.now() + 2500;
  let progressQuery = null;
  while (Date.now() < deadline) {
    progressQuery = await send({ type: 'INSTAGRAM_DL_TASK_QUERY', query: 'task-2101' });
    if (Number(progressQuery?.items?.[0]?.bytesReceived) >= 3500) break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(Number(progressQuery?.items?.[0]?.bytesReceived) >= 3500, true, 'live progress patch visible');
  assert.equal(progressQuery.items[0].status, 'downloading');
  assert.ok(Object.prototype.hasOwnProperty.call(progressQuery.items[0], 'speedBps'));
}
await waitFor(() => Number(stored['instagram-dl-tasks-v1'].find((item) => item.id === 'task-2101')?.bytesReceived) >= 3500, 'coalesced progress persisted');

