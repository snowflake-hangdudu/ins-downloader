(function initInstagramWorkbench() {
  'use strict';

  const EXT = globalThis.DownloaderKit?.runtime?.getApi?.() || (typeof browser !== 'undefined' ? browser : chrome);
  const SETTINGS_KEY = 'instagram-dl-settings-v1';
  const CREATORS_KEY = 'instagram-dl-creators-v1';
  const THEME_KEY = 'instagram-dl-theme-v1';
  const FAQ_URL = 'https://snowflake-hangdudu.github.io/ins-downloader/faq.html';

  const DEFAULT_SETTINGS = {
    panelLayout: 'auto',
    imageQuality: 'highest',
    videoQuality: 'highest',
    maxConcurrentDownloads: 1,
    filenameTemplate: '{title} - {author}',
    directoryTemplate: '',
    folderLayout: 'flat',
    skipDownloaded: true,
    recordHistory: true,
    showFloatingButton: true,
    downloadLocation: 'default',
    hideAds: true,
    creatorFolders: false,
    carouselFolders: false,
    saveMetadata: false,
    imageConvert: 'original',
    keepOriginalImages: true,
    extractAudio: false,
    zipPackaging: false,
    validateMedia: false
  };

  const FALLBACK = {
    'zh-CN': {
      wbNavOverview: '总览',
      wbNavBatch: '批量下载',
      wbOverviewLead: '下载队列与历史摘要',
      wbExportCsv: '导出 CSV',
      wbExportJson: '导出 JSON',
      wbCreatorsHint: '扫描在 Instagram 页面进行；此处仅显示本地归档。',
      wbCreatorsPlaceholder: '创作者扫描请在 Instagram 主页进行。本地尚无归档。',
      wbBatchLead: '仅接受 https://…instagram.com/ 路径链接',
      wbBatchUrls: 'Instagram 链接',
      wbParse: '解析',
      wbSettingsGeneral: '通用',
      wbSettingsDownload: '下载',
      wbSettingsData: '数据',
      wbSettingsAbout: '关于',
      wbOpenWorkbench: '打开管理工作台',
      wbRecentEmpty: '暂无内容',
      wbInvalidUrl: '仅支持 https Instagram 链接',
      wbParsedCount: '已解析 {count} 条有效链接',
      wbResolveProgress: '正在解析并入队 {current}/{total}…',
      wbBatchDone: '入队 {added} · 失败 {failed} · 跳过 {skipped}',
      wbSelectParsed: '请先解析并勾选链接',
      wbSaved: '已保存',
      wbClearDataConfirm: '清除本机下载任务与历史？此操作不可恢复。',
      wbNoExport: '没有可导出的历史记录',
      wbStatDownloading: '下载中',
      wbStatWaiting: '等待中',
      wbStatCompleted: '已完成',
      wbStatFailed: '失败',
      wbStatToday: '今日完成',
      wbStatSpeed: '总速度',
      wbActiveTop: '进行中（前 5）',
      wbPageOf: '第 {page} / {total} 页',
      wbPrev: '上一页',
      wbNext: '下一页',
      wbSelectedCount: '已选 {count}',
      wbOpenPage: '打开页面',
      wbRedownload: '重新下载',
      wbHistoryGroup: '按 shortcode / postId 分组',
      wbHistoryDeleteSkip: '删除历史记录不会删除磁盘文件。',
      wbBatchImportTxt: '导入 TXT',
      wbBatchStop: '停止',
      wbBatchStopped: '已停止 · 入队 {added} · 失败 {failed} · 跳过 {skipped}',
      wbBatchExportFailed: '导出失败 URL',
      wbNoFailedUrls: '没有失败 URL',
      wbFavorite: '收藏',
      wbUnfavorite: '取消收藏',
      wbExportSettings: '导出设置 JSON',
      wbImportSettings: '导入设置 JSON',
      wbDirectoryPreview: '预览',
      wbGroupItems: '{key} · {count} 项',
      wbDetails: '详情',
      wbShowFile: '显示文件',
      wbFileMissing: '磁盘上找不到这个文件',
      wbSourceAll: '全部来源',
      wbTypeAll: '全部类型',
      wbClearHistory: '只清历史记录',
      wbClearFinished: '只清终态任务',
      wbClearCache: '清资源缓存',
      wbClearIndex: '重置去重索引',
      wbClearAll: '清全部本地数据',
      wbImportPreview: '将写入这些字段：{keys}',
      wbUnsupportedLink: '暂不支持',
      wbBatchLimit: '单次最多 100 条链接',
      extractAudio: '提取音轨',
      audioExtractNote: '只从已下载的 MP4 中本地拆出 AAC 音轨并保存为 M4A，同时保留视频。没有音轨或不支持的结构会提示失败。',
      wbPrioritize: '优先',
      wbSkipCreator: '跳过新下载',
      wbAllowCreator: '允许下载',
      creatorSkipped: '已按创作者规则跳过新下载'
    },
    en: {
      wbNavOverview: 'Overview',
      wbNavBatch: 'Batch download',
      wbOverviewLead: 'Queue and history snapshot',
      wbExportCsv: 'Export CSV',
      wbExportJson: 'Export JSON',
      wbCreatorsHint: 'Scanning happens on Instagram pages. This view shows the local archive only.',
      wbCreatorsPlaceholder: 'Scan creators on Instagram. No local archive yet.',
      wbBatchLead: 'Only https://…instagram.com/ paths are accepted',
      wbBatchUrls: 'Instagram URLs',
      wbParse: 'Parse',
      wbSettingsGeneral: 'General',
      wbSettingsDownload: 'Download',
      wbSettingsData: 'Data',
      wbSettingsAbout: 'About',
      wbOpenWorkbench: 'Open workbench',
      wbRecentEmpty: 'Nothing here yet',
      wbInvalidUrl: 'Only https Instagram URLs are supported',
      wbParsedCount: 'Parsed {count} valid links',
      wbResolveProgress: 'Resolving and queuing {current}/{total}…',
      wbBatchDone: 'Queued {added} · Failed {failed} · Skipped {skipped}',
      wbSelectParsed: 'Parse and select links first',
      wbSaved: 'Saved',
      wbClearDataConfirm: 'Clear local download tasks and history? This cannot be undone.',
      wbNoExport: 'No history to export',
      wbStatDownloading: 'Downloading',
      wbStatWaiting: 'Waiting',
      wbStatCompleted: 'Completed',
      wbStatFailed: 'Failed',
      wbStatToday: 'Today done',
      wbStatSpeed: 'Total speed',
      wbActiveTop: 'Active (top 5)',
      wbPageOf: 'Page {page} / {total}',
      wbPrev: 'Prev',
      wbNext: 'Next',
      wbSelectedCount: '{count} selected',
      wbOpenPage: 'Open page',
      wbRedownload: 'Redownload',
      wbHistoryGroup: 'Group by shortcode / postId',
      wbHistoryDeleteSkip: 'Deleting a history record does not delete files on disk.',
      wbBatchImportTxt: 'Import TXT',
      wbBatchStop: 'Stop',
      wbBatchStopped: 'Stopped · Queued {added} · Failed {failed} · Skipped {skipped}',
      wbBatchExportFailed: 'Export failed URLs',
      wbNoFailedUrls: 'No failed URLs',
      wbFavorite: 'Favorite',
      wbUnfavorite: 'Unfavorite',
      wbExportSettings: 'Export settings JSON',
      wbImportSettings: 'Import settings JSON',
      wbDirectoryPreview: 'Preview',
      wbGroupItems: '{key} · {count} items',
      wbDetails: 'Details',
      wbShowFile: 'Show file',
      wbFileMissing: 'That file is not on disk',
      wbSourceAll: 'All sources',
      wbTypeAll: 'All types',
      wbClearHistory: 'Clear history only',
      wbClearFinished: 'Clear finished tasks',
      wbClearCache: 'Clear resource cache',
      wbClearIndex: 'Reset dedupe index',
      wbClearAll: 'Clear all local data',
      wbImportPreview: 'These fields will be written: {keys}',
      wbUnsupportedLink: 'Not supported',
      wbBatchLimit: 'At most 100 links per batch',
      extractAudio: 'Extract audio',
      audioExtractNote: 'Locally remux an AAC track from a video you can already save, write a real M4A, and keep the video. Missing or unsupported audio is reported.',
      wbPrioritize: 'Prioritize',
      wbSkipCreator: 'Skip new downloads',
      wbAllowCreator: 'Allow downloads',
      creatorSkipped: 'New downloads for this creator are skipped'
    }
  };

  const PAGE_SIZE = 50;

  const state = {
    route: 'overview',
    settingsSection: 'general',
    tasks: [],
    history: [],
    creators: [],
    taskFilter: 'all',
    taskSource: 'all',
    taskType: 'all',
    taskQuery: '',
    taskPage: 1,
    detailTaskId: '',
    selectedTaskIds: {},
    historyQuery: '',
    historyAuthor: '',
    historyStatus: 'all',
    historyType: 'all',
    historyPage: 1,
    creatorQuery: '',
    batchJob: 0,
    historyGroupBy: false,
    settings: { ...DEFAULT_SETTINGS },
    batchItems: [],
    batchStop: false,
    batchFailedUrls: [],
    themeController: null,
    refreshTimer: 0
  };

  const $ = (id) => document.getElementById(id);

  function lang() {
    return DownloaderKit?.i18n?.language?.() || document.documentElement.lang || 'en';
  }

  function t(key, values) {
    const fromKit = DownloaderKit?.i18n?.t?.(key, values);
    if (fromKit && fromKit !== key) return fromKit;
    const pack = FALLBACK[lang()] || FALLBACK.en;
    const template = pack[key] || FALLBACK.en[key] || FALLBACK['zh-CN'][key] || key;
    return String(template).replace(/\{(\w+)\}/g, (_, name) => String(values?.[name] ?? ''));
  }

  function applyI18n(scope) {
    const root = scope || document;
    if (DownloaderKit?.i18n?.apply) {
      DownloaderKit.i18n.apply(root);
    }
    root.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.dataset.i18n;
      const value = t(key);
      if (value && value !== key) el.textContent = value;
    });
    root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      el.placeholder = t(el.dataset.i18nPlaceholder);
    });
    root.querySelectorAll('[data-i18n-aria]').forEach((el) => {
      el.setAttribute('aria-label', t(el.dataset.i18nAria));
    });
  }

  function send(type, extra) {
    return DownloaderKit.runtime.sendMessage({ type, ...(extra || {}) }, EXT).then((result) => {
      if (result && result.ok === false) throw new Error(result.error || t('actionFailed'));
      return result || { ok: true };
    });
  }

  function storageGet(keys) {
    return DownloaderKit.runtime.storageGet(keys, EXT);
  }

  function storageSet(value) {
    return DownloaderKit.runtime.storageSet(value, EXT);
  }

  function parseHash() {
    const raw = String(location.hash || '').replace(/^#\/?/, '');
    const parts = raw.split('/').filter(Boolean);
    const route = parts[0] || 'overview';
    if (route === 'settings') {
      return { route: 'settings', settingsSection: parts[1] || 'general' };
    }
    const allowed = new Set(['overview', 'tasks', 'history', 'creators', 'batch', 'settings']);
    return { route: allowed.has(route) ? route : 'overview', settingsSection: 'general' };
  }

  function setHash(route, section) {
    if (route === 'settings') location.hash = '#/settings/' + (section || 'general');
    else location.hash = '#/' + route;
  }

  function statusLabel(status) {
    return ({
      resolving: t('statusResolving'),
      waiting: t('statusWaiting'),
      downloading: t('statusDownloading'),
      paused: t('statusPaused'),
      completed: t('statusCompleted'),
      failed: t('statusFailed'),
      cancelled: t('statusCancelled')
    })[status] || t('statusUnknown');
  }

  function taskActions(task) {
    if (task.status === 'downloading' || task.status === 'resolving') return [['pause', t('pause')], ['cancel', t('cancel')]];
    if (task.status === 'paused') return [['resume', t('resume')], ['cancel', t('cancel')]];
    if (task.status === 'waiting') return [['prioritize', t('wbPrioritize')], ['cancel', t('cancel')]];
    if (task.status === 'failed' || task.status === 'cancelled') return [['retry', t('retryTask')]];
    return [];
  }

  function formatTime(value) {
    const ts = Number(value) || 0;
    if (!ts) return '';
    try { return new Date(ts).toLocaleString(); } catch (_) { return ''; }
  }

  function emptyNode(text) {
    const p = document.createElement('p');
    p.className = 'wb-meta';
    p.textContent = text || t('wbRecentEmpty');
    return p;
  }

  function formatBytes(value) {
    const bytes = Number(value) || 0;
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1048576).toFixed(1) + ' MB';
  }
  function formatSpeed(bps, showZero) {
    const speed = Number(bps) || 0;
    if (speed < 1) return showZero ? '0 B/s' : '';
    if (speed < 1024) return speed + ' B/s';
    if (speed < 1048576) return (speed / 1024).toFixed(1) + ' KB/s';
    return (speed / 1048576).toFixed(1) + ' MB/s';
  }

  function startOfToday() {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }

  function pageSlice(items, page) {
    const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
    const safePage = Math.min(Math.max(1, page || 1), totalPages);
    const start = (safePage - 1) * PAGE_SIZE;
    return {
      page: safePage,
      totalPages,
      items: items.slice(start, start + PAGE_SIZE)
    };
  }

  function renderPager(container, page, totalPages, onChange) {
    if (!container) return;
    container.replaceChildren();
    if (totalPages <= 1) {
      container.hidden = true;
      return;
    }
    container.hidden = false;
    const prev = document.createElement('button');
    prev.type = 'button';
    prev.className = 'wb-btn';
    prev.textContent = t('wbPrev');
    prev.disabled = page <= 1;
    prev.addEventListener('click', () => onChange(page - 1));
    const label = document.createElement('span');
    label.className = 'wb-meta';
    label.textContent = t('wbPageOf', { page, total: totalPages });
    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'wb-btn';
    next.textContent = t('wbNext');
    next.disabled = page >= totalPages;
    next.addEventListener('click', () => onChange(page + 1));
    container.append(prev, label, next);
  }

  function previewDirectoryTemplate(template, folderLayout) {
    const values = {
      author: 'alice',
      username: 'alice',
      shortcode: 'ABCDEF',
      id: 'ABCDEF',
      type: 'Posts',
      year: '2026',
      month: '2026-12',
      title: 'Sample'
    };
    const custom = String(template || '').trim();
    if (custom) {
      if (/^[\\/]/.test(custom) || /^[a-zA-Z]:/.test(custom) || /(^|[\\/])\.\.([\\/]|$)/.test(custom)) return '(invalid)';
      const rendered = custom.replace(/\{([a-zA-Z]+)\}/g, (_, token) => values[token] || '').replace(/\\/g, '/');
      if (/(^|\/)\.\.(\/|$)/.test(rendered) || rendered.startsWith('/')) return '(invalid)';
      const parts = rendered.split('/').map((part) => part.trim()).filter(Boolean);
      return parts.length ? parts.join('/') + '/' : '(flat)';
    }
    const layout = folderLayout || 'flat';
    if (layout === 'author') return 'Instagram/alice/';
    if (layout === 'author-type') return 'Instagram/alice/Posts/';
    if (layout === 'author-month') return 'Instagram/alice/2026-12/';
    if (layout === 'author-shortcode' || layout === 'archive') return 'Instagram/alice/ABCDEF/';
    return '(flat)';
  }

  function selectedTaskIdList() {
    return Object.keys(state.selectedTaskIds).filter((id) => state.selectedTaskIds[id]);
  }

  function rowCard(item) {
    const row = document.createElement('article');
    row.className = 'wb-row';
    const main = document.createElement('div');
    main.className = 'wb-row-main';
    const title = document.createElement('h3');
    title.className = 'wb-row-title';
    title.textContent = item.title || item.filename || item.author || t('downloadTask');
    title.title = item.filename || item.title || '';
    const sub = document.createElement('p');
    sub.className = 'wb-row-sub';
    const progressBits = [];
    if (item.status === 'downloading' || item.status === 'paused') {
      const received = Number(item.bytesReceived) || 0;
      const total = Number(item.totalBytes) || 0;
      if (total > 0) progressBits.push(formatBytes(received) + ' / ' + formatBytes(total));
      else if (received) progressBits.push(formatBytes(received));
      if (item.status === 'downloading') {
        const speed = formatSpeed(item.speedBps);
        if (speed) progressBits.push(speed);
        if (Number(item.progress) > 0) progressBits.push(Math.min(100, Number(item.progress)) + '%');
      }
    }
    sub.textContent = [item.author, item.filename || item.pageUrl, progressBits.join(' · '), formatTime(item.updatedAt || item.time || item.downloadedAt)]
      .filter(Boolean).join(' · ');
    const badge = document.createElement('span');
    badge.className = 'wb-badge is-' + (item.status || 'unknown');
    badge.textContent = statusLabel(item.status);
    main.append(title, sub, badge);
    const actions = document.createElement('div');
    actions.className = 'wb-row-actions';
    row.append(main, actions);
    return { row, actions, main };
  }

  function uniqueRecords(items, status, since) {
    const seen = new Set();
    let count = 0;
    items.forEach((item) => {
      if (status && item.status !== status) return;
      const at = Number(item.downloadedAt || item.time || item.updatedAt) || 0;
      if (since && at < since) return;
      const key = String(item.attemptId || '') || (String(item.id || '') + ':' + String(item.downloadKey || item.mediaId || ''));
      if (!key || seen.has(key)) return;
      seen.add(key);
      count += 1;
    });
    return { count, seen };
  }

  function renderOverview() {
    const todayStart = startOfToday();
    const speedBps = state.tasks
      .filter((task) => task.status === 'downloading')
      .reduce((sum, task) => sum + (Number(task.speedBps) || 0), 0);
    const historyDone = uniqueRecords(state.history, 'completed');
    const historyFail = uniqueRecords(state.history, 'failed');
    const taskDone = uniqueRecords(state.tasks.filter((task) => !historyDone.seen.has(String(task.attemptId || task.id || ''))), 'completed');
    const taskFail = uniqueRecords(state.tasks.filter((task) => !historyFail.seen.has(String(task.attemptId || task.id || ''))), 'failed');
    const today = uniqueRecords(state.history, 'completed', todayStart);
    const statsSource = state.stats || {};
    const counts = {
      downloading: Number.isFinite(statsSource.downloading) ? statsSource.downloading : state.tasks.filter((task) => task.status === 'downloading').length,
      resolving: Number.isFinite(statsSource.resolving) ? statsSource.resolving : state.tasks.filter((task) => task.status === 'resolving').length,
      waiting: Number.isFinite(statsSource.waiting) ? statsSource.waiting : state.tasks.filter((task) => task.status === 'waiting').length,
      paused: Number.isFinite(statsSource.paused) ? statsSource.paused : state.tasks.filter((task) => task.status === 'paused').length,
      completed: Number.isFinite(statsSource.completed) ? statsSource.completed : historyDone.count + taskDone.count,
      failed: Number.isFinite(statsSource.failed) ? statsSource.failed : historyFail.count + taskFail.count,
      today: Number.isFinite(statsSource.today) ? statsSource.today : today.count,
      speed: formatSpeed(speedBps, true)
    };
    const stats = $('overview-stats');
    stats.replaceChildren();
    [
      ['wbStatDownloading', counts.downloading + (counts.resolving ? counts.resolving : 0), 'tasks', 'downloading'],
      ['wbStatWaiting', counts.waiting, 'tasks', 'waiting'],
      ['wbStatToday', counts.today, 'history', ''],
      ['wbStatCompleted', counts.completed, 'history', ''],
      ['wbStatFailed', counts.failed, 'history', ''],
      ['wbStatSpeed', counts.speed, 'tasks', 'downloading']
    ].forEach(([key, value, route, filter]) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'wb-stat-card wb-stat-card-btn';
      card.addEventListener('click', () => {
        if (route === 'tasks' && filter) state.taskFilter = filter;
        setHash(route);
      });
      const label = document.createElement('span');
      label.className = 'label';
      const extra = key === 'wbStatWaiting' && counts.paused
        ? (' · ' + counts.paused + ' ' + (t('statusPaused') || 'paused'))
        : (key === 'wbStatDownloading' && counts.resolving ? (' · ' + counts.resolving + ' ' + (t('statusResolving') || 'resolving')) : '');
      label.textContent = t(key) + extra;
      const num = document.createElement('span');
      num.className = 'value';
      num.textContent = String(value);
      card.append(label, num);
      stats.appendChild(card);
    });

    const taskList = $('overview-tasks');
    taskList.replaceChildren();
    const head = $('overview-tasks-title');
    if (head) head.textContent = t('wbActiveTop');
    const activeTasks = state.tasks
      .filter((task) => ['downloading', 'resolving', 'waiting', 'paused'].includes(task.status))
      .slice(0, 5);
    if (!activeTasks.length) {
      taskList.appendChild(emptyNode(t('noTasks')));
      const links = document.createElement('p');
      links.className = 'wb-meta';
      const batch = document.createElement('a');
      batch.className = 'wb-text-link';
      batch.href = '#/batch';
      batch.textContent = t('wbNavBatch');
      const ig = document.createElement('a');
      ig.className = 'wb-text-link';
      ig.href = 'https://www.instagram.com/';
      ig.target = '_blank';
      ig.rel = 'noopener';
      ig.textContent = t('openInstagram') || 'Instagram';
      links.append(batch, document.createTextNode(' · '), ig);
      taskList.appendChild(links);
    }
    else activeTasks.forEach((task) => {
      const { row } = rowCard(task);
      row.classList.add('wb-row-clickable');
      row.tabIndex = 0;
      row.addEventListener('click', () => setHash('tasks'));
      row.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          setHash('tasks');
        }
      });
      taskList.appendChild(row);
    });

    const historyList = $('overview-history');
    historyList.replaceChildren();
    const recentHistory = state.history.slice(0, 8);
    if (!recentHistory.length) historyList.appendChild(emptyNode(t('historyEmpty')));
    else recentHistory.forEach((item) => {
      const { row } = rowCard(item);
      row.classList.add('wb-row-clickable');
      row.tabIndex = 0;
      row.addEventListener('click', () => setHash('history'));
      row.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          setHash('history');
        }
      });
      historyList.appendChild(row);
    });
  }

  function filteredTasks() {
    const q = state.taskQuery.trim().toLowerCase();
    return state.tasks.filter((task) => {
      if (state.taskFilter !== 'all' && task.status !== state.taskFilter) {
        if (!(state.taskFilter === 'downloading' && task.status === 'resolving')) return false;
      }
      if (state.taskSource !== 'all' && (task.queue || 'current') !== state.taskSource) return false;
      if (state.taskType !== 'all' && (task.mediaType || task.type || '') !== state.taskType) return false;
      if (!q) return true;
      const hay = [task.title, task.author, task.filename, task.shortcode, task.id].join(' ').toLowerCase();
      return hay.includes(q);
    });
  }

  function renderTasks() {
    const tabs = $('task-status-tabs');
    const filters = [
      ['all', t('statusAll')],
      ['downloading', t('statusDownloading')],
      ['waiting', t('statusWaiting')],
      ['paused', t('statusPaused')],
      ['completed', t('statusCompleted')],
      ['failed', t('statusFailed')]
    ];
    tabs.replaceChildren();
    filters.forEach(([value, label]) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'wb-tab' + (state.taskFilter === value ? ' active' : '');
      btn.textContent = label;
      btn.addEventListener('click', () => {
        state.taskFilter = value;
        state.taskPage = 1;
        renderTasks();
      });
      tabs.appendChild(btn);
    });

    const tasks = filteredTasks();
    const knownIds = new Set(tasks.map((task) => task.id));
    Object.keys(state.selectedTaskIds).forEach((id) => {
      if (!knownIds.has(id)) delete state.selectedTaskIds[id];
    });
    const paged = pageSlice(tasks, state.taskPage);
    state.taskPage = paged.page;

    const selectedIds = selectedTaskIdList();
    const selectedBar = $('task-selected-bulk');
    const selectedCount = $('task-selected-count');
    if (selectedBar) selectedBar.hidden = !selectedIds.length;
    if (selectedCount) selectedCount.textContent = selectedIds.length ? t('wbSelectedCount', { count: selectedIds.length }) : '';

    const list = $('tasks-list');
    list.replaceChildren();
    if (!tasks.length) {
      list.appendChild(emptyNode(t('noTasks')));
      renderPager($('tasks-pager'), 1, 1, () => {});
      return;
    }
    paged.items.forEach((task) => {
      const { row, actions, main } = rowCard(task);
      row.classList.add('wb-check-row');
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.checked = !!state.selectedTaskIds[task.id];
      check.addEventListener('change', () => {
        if (check.checked) state.selectedTaskIds[task.id] = true;
        else delete state.selectedTaskIds[task.id];
        renderTasks();
      });
      row.insertBefore(check, main);
      const details = document.createElement('button');
      details.type = 'button';
      details.className = 'wb-btn';
      details.textContent = t('wbDetails');
      details.addEventListener('click', () => {
        state.detailTaskId = state.detailTaskId === task.id ? '' : task.id;
        renderTasks();
      });
      actions.appendChild(details);
      if (state.detailTaskId === task.id) {
        const info = document.createElement('p');
        info.className = 'wb-meta';
        info.textContent = [
          task.scopeKey, task.shortcode, task.mediaId, task.outputVariant,
          task.actualFilename || task.filename, task.failureKind || task.error, task.downloadId ? ('#' + task.downloadId) : ''
        ].filter(Boolean).join(' · ');
        main.appendChild(info);
      }
      if (task.downloadId) {
        const show = document.createElement('button');
        show.type = 'button';
        show.className = 'wb-btn';
        show.textContent = t('wbShowFile');
        show.addEventListener('click', async () => {
          try {
            await send('INSTAGRAM_DL_SHOW_DOWNLOAD', { downloadId: task.downloadId });
          } catch (error) {
            alert(String(error.message || '').includes('file_missing') ? t('wbFileMissing') : (error.message || t('actionFailed')));
          }
        });
        actions.appendChild(show);
      }
      if (task.pageUrl) {
        const open = document.createElement('a');
        open.className = 'wb-btn';
        open.href = task.pageUrl;
        open.target = '_blank';
        open.rel = 'noopener';
        open.textContent = t('wbOpenPage');
        actions.appendChild(open);
      }
      taskActions(task).forEach(([action, label]) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'wb-btn' + (action === 'cancel' ? ' wb-btn-danger' : '');
        btn.textContent = label;
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          try {
            await send('INSTAGRAM_DL_QUEUE_CONTROL', { id: task.id, action });
            await refreshData();
          } catch (error) {
            alert(error.message || t('actionFailed'));
          } finally {
            btn.disabled = false;
          }
        });
        actions.appendChild(btn);
      });
      list.appendChild(row);
    });
    renderPager($('tasks-pager'), paged.page, paged.totalPages, (nextPage) => {
      state.taskPage = nextPage;
      renderTasks();
    });
  }

  function filteredHistory() {
    const q = state.historyQuery.trim().toLowerCase();
    const author = state.historyAuthor.trim().toLowerCase();
    return state.history.filter((item) => {
      if (state.historyStatus !== 'all' && item.status !== state.historyStatus) return false;
      if (state.historyType !== 'all' && (item.mediaType || item.type || '') !== state.historyType) return false;
      if (author && !String(item.author || '').toLowerCase().includes(author)) return false;
      if (!q) return true;
      const hay = [item.title, item.author, item.filename, item.shortcode, item.videoId, item.id, item.scopeKey].join(' ').toLowerCase();
      return hay.includes(q);
    });
  }

  async function redownloadHistoryItem(item) {
    const postId = item.postId || item.videoId || item.shortcode || '';
    const base = {
      id: 'rd-' + (item.id || postId || 'item') + '-' + Date.now().toString(36),
      postId,
      shortcode: item.shortcode || '',
      mediaId: item.mediaId || '',
      index: Number(item.index) || 1,
      totalCount: Number(item.totalCount) || 1,
      mediaType: item.mediaType || item.type || 'image',
      type: item.type || item.mediaType || 'image',
      author: item.author || '',
      title: item.title || item.shortcode || postId,
      pageUrl: item.pageUrl || '',
      url: item.url || '',
      format: item.format || '',
      coverUrl: item.coverUrl || '',
      width: Number(item.width) || 0,
      height: Number(item.height) || 0,
      downloadKey: item.downloadKey || '',
      queue: 'current',
      forceDuplicate: true
    };
    if (!base.url && base.shortcode) {
      const resolved = await send('INSTAGRAM_DL_RESOLVE_POST_TAB', {
        shortcode: base.shortcode,
        kind: /reel/i.test(String(item.pageUrl || '')) ? 'reel' : 'p'
      }).catch(() => ({ ok: false }));
      const post = resolved?.post;
      if (!resolved?.ok || !post?.media?.length) throw new Error(t('actionFailed'));
      const media = (base.mediaId
        ? post.media.find((entry) => String(entry.id || '') === String(base.mediaId))
        : post.media.find((entry) => Number(entry.index) === (Number(base.index) || 1))) || null;
      const resource = pickMediaUrl(media, media?.type === 'video' || base.type === 'video');
      if (!resource?.url) throw new Error(t('actionFailed'));
      base.url = resource.url;
      base.postId = post.id || post.shortcode || base.postId;
      base.shortcode = post.shortcode || base.shortcode;
      base.pageUrl = post.pageUrl || base.pageUrl;
      base.author = post.author?.username || base.author;
      base.title = post.title || base.title;
      base.coverUrl = media.posterUrl || base.coverUrl;
      base.width = resource.width || media.width || base.width;
      base.height = resource.height || media.height || base.height;
      base.mediaType = media.type === 'video' ? 'video' : 'image';
      base.type = base.mediaType;
      base.format = media.type === 'video' ? 'mp4' : (base.format || 'jpg');
      const sameType = media.type === 'video' ? (media.videoCandidates || []) : (media.imageCandidates || []);
      base.backupUrls = sameType
        .map((candidate) => candidate.url)
        .filter((url) => url && url !== base.url)
        .slice(0, 8);
    }
    if (!base.url || !base.postId) throw new Error(t('actionFailed'));
    return send('INSTAGRAM_DL_QUEUE_ADD', { tasks: [base] });
  }

  function historyGroupKey(item) {
    return [item.scopeKey || 'unknown', item.shortcode || item.postId || item.videoId || item.id || 'unknown'].join(' · ');
  }

  function renderHistory() {
    const items = filteredHistory();
    const list = $('history-list');
    list.replaceChildren();
    const groupToggle = $('history-group-toggle');
    if (groupToggle) groupToggle.checked = !!state.historyGroupBy;

    if (!items.length) {
      $('history-summary').textContent = t('historySummary', { shown: 0, total: state.history.length });
      list.appendChild(emptyNode(state.history.length ? t('noHistoryMatch') : t('historyEmpty')));
      renderPager($('history-pager'), 1, 1, () => {});
      return;
    }

    const appendHistoryRow = (item) => {
      const { row, actions } = rowCard(item);
      if (item.pageUrl) {
        const open = document.createElement('a');
        open.className = 'wb-btn';
        open.href = item.pageUrl;
        open.target = '_blank';
        open.rel = 'noopener';
        open.textContent = t('historyOpen');
        actions.appendChild(open);
      }
      const redo = document.createElement('button');
      redo.type = 'button';
      redo.className = 'wb-btn';
      redo.textContent = t('wbRedownload');
      redo.addEventListener('click', async () => {
        redo.disabled = true;
        try {
          await redownloadHistoryItem(item);
          await refreshData();
        } catch (error) {
          alert(error.message || t('actionFailed'));
        } finally {
          redo.disabled = false;
        }
      });
      actions.appendChild(redo);
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'wb-btn wb-btn-danger';
      del.textContent = t('delete') || 'Delete';
      del.addEventListener('click', async () => {
        if (!confirm(t('confirmDeleteHistory') || 'Delete this history record only (files on disk are kept)?')) return;
        del.disabled = true;
        try {
          await send('INSTAGRAM_DL_HISTORY_DELETE', { id: item.id, attemptId: item.attemptId || '' });
          await refreshData();
        } catch (error) {
          alert(error.message || t('actionFailed'));
        } finally {
          del.disabled = false;
        }
      });
      actions.appendChild(del);
      list.appendChild(row);
    };

    if (state.historyGroupBy) {
      const groups = new Map();
      items.forEach((item) => {
        const key = historyGroupKey(item);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(item);
      });
      const groupEntries = [...groups.entries()];
      const paged = pageSlice(groupEntries, state.historyPage);
      state.historyPage = paged.page;
      $('history-summary').textContent = t('historySummary', {
        shown: paged.items.reduce((sum, [, rows]) => sum + rows.length, 0),
        total: state.history.length
      });
      paged.items.forEach(([key, rows]) => {
        const header = document.createElement('div');
        header.className = 'wb-group-head';
        header.textContent = t('wbGroupItems', { key, count: rows.length });
        list.appendChild(header);
        rows.forEach(appendHistoryRow);
      });
      renderPager($('history-pager'), paged.page, paged.totalPages, (nextPage) => {
        state.historyPage = nextPage;
        renderHistory();
      });
      return;
    }

    const paged = pageSlice(items, state.historyPage);
    state.historyPage = paged.page;
    $('history-summary').textContent = t('historySummary', { shown: paged.items.length, total: state.history.length });
    paged.items.forEach(appendHistoryRow);
    renderPager($('history-pager'), paged.page, paged.totalPages, (nextPage) => {
      state.historyPage = nextPage;
      renderHistory();
    });
  }

  async function persistCreators(list) {
    const payload = list.map((creator) => ({
      username: creator.username || '',
      displayName: creator.displayName || '',
      profileUrl: creator.profileUrl || '',
      postCount: creator.postCount,
      updatedAt: creator.updatedAt || creator.savedAt || 0,
      favorite: creator.favorite === true,
      rule: creator.rule === 'skip' ? 'skip' : 'allow'
    }));
    await storageSet({ [CREATORS_KEY]: payload });
    state.creators = creatorsFromSources(payload, state.history);
  }

  async function toggleCreatorFavorite(username) {
    const key = String(username || '').toLowerCase();
    if (!key) return;
    const next = state.creators.map((creator) => {
      if (String(creator.username || '').toLowerCase() !== key) return { ...creator };
      return { ...creator, favorite: !creator.favorite };
    });
    if (!next.some((creator) => String(creator.username || '').toLowerCase() === key)) return;
    await persistCreators(next);
    renderCreators();
  }

  function renderCreators() {
    const empty = $('creators-empty');
    const list = $('creators-list');
    list.replaceChildren();
    if (!state.creators.length) {
      empty.hidden = false;
      return;
    }
    empty.hidden = true;
    const ordered = [...state.creators].sort((a, b) => {
      if (!!a.favorite !== !!b.favorite) return a.favorite ? -1 : 1;
      return (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0);
    });
    ordered.forEach((creator) => {
      const { row, actions } = rowCard({
        title: creator.username ? '@' + creator.username : (creator.displayName || t('creator')),
        author: creator.displayName || '',
        filename: creator.profileUrl || '',
        status: 'completed',
        time: creator.updatedAt || creator.savedAt
      });
      row.querySelector('.wb-badge').textContent = creator.postCount != null
        ? t('listVideoCount', { count: creator.postCount })
        : t('creator');
      const fav = document.createElement('button');
      fav.type = 'button';
      fav.className = 'wb-btn' + (creator.favorite ? ' wb-btn-primary' : '');
      fav.textContent = creator.favorite ? t('wbUnfavorite') : t('wbFavorite');
      fav.addEventListener('click', async () => {
        fav.disabled = true;
        try {
          await toggleCreatorFavorite(creator.username);
        } catch (error) {
          alert(error.message || t('actionFailed'));
        } finally {
          fav.disabled = false;
        }
      });
      actions.appendChild(fav);
      const skip = document.createElement('button');
      skip.type = 'button';
      skip.className = 'wb-btn' + (creator.rule === 'skip' ? ' wb-btn-danger' : '');
      skip.textContent = creator.rule === 'skip' ? t('wbAllowCreator') : t('wbSkipCreator');
      skip.addEventListener('click', async () => {
        skip.disabled = true;
        try {
          const next = state.creators.map((item) => {
            if (String(item.username || '').toLowerCase() !== String(creator.username || '').toLowerCase()) return item;
            return { ...item, rule: item.rule === 'skip' ? 'allow' : 'skip' };
          });
          await persistCreators(next);
        } catch (error) {
          alert(error.message || t('actionFailed'));
        } finally {
          skip.disabled = false;
        }
      });
      actions.appendChild(skip);
      const detail = document.createElement('button');
      detail.type = 'button';
      detail.className = 'wb-btn';
      detail.textContent = t('wbDetails');
      detail.addEventListener('click', () => {
        const existing = row.querySelector('.wb-creator-detail');
        if (existing) {
          existing.remove();
          return;
        }
        const key = String(creator.username || '').toLowerCase();
        const rows = state.history.filter((item) => String(item.author || '').replace(/^@/, '').toLowerCase() === key).slice(0, 8);
        const box = document.createElement('div');
        box.className = 'wb-meta wb-creator-detail';
        box.textContent = rows.length
          ? rows.map((item) => [item.status, item.filename || item.shortcode].filter(Boolean).join(' ')).join(' · ')
          : t('historyEmpty');
        row.appendChild(box);
      });
      actions.appendChild(detail);
      if (creator.profileUrl || creator.username) {
        const open = document.createElement('a');
        open.className = 'wb-btn';
        open.href = creator.profileUrl || ('https://www.instagram.com/' + creator.username + '/');
        open.target = '_blank';
        open.rel = 'noopener';
        open.textContent = t('openCreatorPage');
        actions.appendChild(open);
      }
      list.appendChild(row);
    });
  }

  function parseInstagramUrl(value) {
    let url;
    try { url = new URL(String(value || '').trim()); } catch (_) { return null; }
    if (url.protocol !== 'https:') return null;
    if (!/(^|\.)instagram\.com$/i.test(url.hostname)) return null;
    const parts = url.pathname.split('/').filter(Boolean);
    if (!parts.length) return null;
    const first = parts[0].toLowerCase();
    if (first === 'p' || first === 'reel' || first === 'reels' || first === 'tv') {
      const shortcode = parts[1];
      if (!shortcode || !/^[a-zA-Z0-9_-]{3,40}$/.test(shortcode)) return null;
      const kind = first === 'reel' || first === 'reels' ? 'reel' : 'p';
      return {
        url: 'https://www.instagram.com/' + kind + '/' + shortcode + '/',
        kind,
        shortcode,
        title: shortcode,
        selected: true
      };
    }
    if (first === 'stories') {
      const user = parts[1];
      const storyId = parts[2];
      if (!user) return null;
      return {
        url: url.origin + url.pathname.replace(/\/?$/, '/'),
        kind: 'story',
        shortcode: storyId || '',
        author: user,
        title: 'Story · ' + user,
        selected: true
      };
    }
    if (/^[A-Za-z0-9._]+$/.test(parts[0]) && !['accounts', 'explore', 'direct', 'about', 'legal'].includes(first)) {
      return {
        url: 'https://www.instagram.com/' + parts[0] + '/',
        kind: 'profile',
        shortcode: '',
        author: parts[0],
        title: '@' + parts[0],
        selected: true
      };
    }
    return null;
  }

  function renderBatch() {
    const list = $('batch-list');
    list.replaceChildren();
    const exportFailed = $('btn-batch-export-failed');
    if (exportFailed) exportFailed.disabled = !state.batchFailedUrls.length;
    if (!state.batchItems.length) {
      $('btn-batch-submit').disabled = true;
      return;
    }
    state.batchItems.forEach((item, index) => {
      const row = document.createElement('label');
      row.className = 'wb-row wb-check-row';
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.checked = item.selected !== false && item.supported !== false;
      check.disabled = item.supported === false;
      check.addEventListener('change', () => { item.selected = check.checked; });
      const main = document.createElement('div');
      main.className = 'wb-row-main';
      const title = document.createElement('h3');
      title.className = 'wb-row-title';
      title.textContent = item.title || item.shortcode || item.url;
      const sub = document.createElement('p');
      sub.className = 'wb-row-sub';
      sub.textContent = [item.supported === false ? t('wbUnsupportedLink') : '', item.kind, item.url].filter(Boolean).join(' · ');
      main.append(title, sub);
      row.append(check, main);
      list.appendChild(row);
      void index;
    });
    $('btn-batch-submit').disabled = !state.batchItems.some((item) => item.selected !== false && item.kind !== 'profile');
  }

  function pickMediaUrl(media, preferVideo) {
    const video = Array.isArray(media?.videoCandidates) ? media.videoCandidates : [];
    const image = Array.isArray(media?.imageCandidates) ? media.imageCandidates : [];
    const videoHit = video.find((candidate) => /^https:\/\//i.test(candidate?.url));
    const imageHit = image.find((candidate) => /^https:\/\//i.test(candidate?.url));
    if (media?.type === 'video' || preferVideo) return videoHit || null;
    return imageHit || null;
  }

  async function resolveAndQueueItem(item, job) {
    if (item.kind === 'profile' || item.kind === 'story') {
      return { status: 'skipped' };
    }
    const resolved = await send('INSTAGRAM_DL_RESOLVE_POST_TAB', {
      shortcode: item.shortcode,
      kind: item.kind === 'reel' ? 'reel' : 'p'
    }).catch(() => ({ ok: false }));
    const post = resolved?.post;
    if (!resolved?.ok || !post?.media?.length) return { status: 'failed' };
    const tasks = [];
    post.media.forEach((media, index) => {
      const resource = pickMediaUrl(media, media.type === 'video');
      if (!resource?.url) return;
      const backups = (media.type === 'video' ? (media.videoCandidates || []) : (media.imageCandidates || []))
        .map((candidate) => candidate.url)
        .filter((url) => url && url !== resource.url)
        .slice(0, 8);
      tasks.push({
        id: 'wb-' + (post.shortcode || item.shortcode) + '-' + (media.id || index + 1) + '-' + Date.now().toString(36),
        postId: post.id || post.shortcode || item.shortcode,
        shortcode: post.shortcode || item.shortcode,
        mediaId: media.id || '',
        index: media.index || index + 1,
        totalCount: post.media.length,
        mediaType: media.type === 'video' ? 'video' : 'image',
        type: media.type === 'video' ? 'video' : 'image',
        author: post.author?.username || item.author || '',
        title: post.title || item.title || item.shortcode,
        caption: post.caption || '',
        publishTime: post.publishTime || '',
        pageUrl: post.pageUrl || item.url,
        url: resource.url,
        backupUrls: backups,
        format: media.type === 'video' ? 'mp4' : 'jpg',
        filename: (post.title || item.shortcode || 'instagram') + (media.type === 'video' ? '.mp4' : '.jpg'),
        coverUrl: media.posterUrl || '',
        width: resource.width || media.width || 0,
        height: resource.height || media.height || 0,
        queue: 'current',
        scopeKey: post.scopeKey || item.scopeKey || '',
        recordHistory: state.settings.recordHistory !== false,
        saveAs: state.settings.downloadLocation === 'ask',
        saveMetadata: state.settings.saveMetadata === true,
        clientRequestId: 'wb-batch-' + (item.shortcode || index),
        forceDuplicate: false
      });
    });
    if (!tasks.length) return { status: 'failed' };
    if (job != null && (state.batchStop || state.batchJob !== job)) return { status: 'cancelled' };
    const result = await send('INSTAGRAM_DL_QUEUE_ADD', { tasks });
    return {
      status: result.added ? 'added' : (result.duplicateCount ? 'skipped' : 'failed'),
      added: result.added || 0,
      skipped: (result.skipped || 0) + (result.duplicateCount || 0),
      failed: result.invalidCount || 0
    };
  }

  function settingsSectionTitle(section) {
    return ({
      general: t('wbSettingsGeneral'),
      download: t('wbSettingsDownload'),
      file: t('filename'),
      appearance: t('appearance'),
      data: t('wbSettingsData'),
      about: t('wbSettingsAbout')
    })[section] || t('settings');
  }

  function switchRow(parent, label, checked, onChange) {
    const row = document.createElement('label');
    row.className = 'wb-switch-row';
    const text = document.createElement('span');
    text.textContent = label;
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = checked;
    input.addEventListener('change', () => onChange(input.checked));
    row.append(text, input);
    parent.appendChild(row);
    return input;
  }

  function fieldSelect(parent, label, value, options, onChange) {
    const wrap = document.createElement('label');
    wrap.className = 'wb-field';
    const span = document.createElement('span');
    span.textContent = label;
    const select = document.createElement('select');
    select.className = 'wb-select';
    options.forEach(([val, text]) => {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = text;
      select.appendChild(opt);
    });
    select.value = String(value);
    select.addEventListener('change', () => onChange(select.value));
    wrap.append(span, select);
    parent.appendChild(wrap);
    return select;
  }

  async function saveSettings(patch) {
    const result = await DownloaderKit.runtime.sendMessage({
      type: 'INSTAGRAM_DL_SETTINGS_UPDATE',
      patch,
      expectedRevision: state.settings.revision
    }, EXT);
    if (result?.ok === false && result.errorCode === 'revision_conflict') {
      state.settings = { ...DEFAULT_SETTINGS, ...(result.settings || {}) };
      const retry = await DownloaderKit.runtime.sendMessage({
        type: 'INSTAGRAM_DL_SETTINGS_UPDATE',
        patch,
        expectedRevision: state.settings.revision
      }, EXT);
      if (retry?.ok === false) throw new Error(retry.error || t('actionFailed'));
      if (retry?.settings) state.settings = { ...DEFAULT_SETTINGS, ...retry.settings };
      return state.settings;
    }
    if (result?.ok === false) throw new Error(result?.error || t('actionFailed'));
    if (result?.settings) state.settings = { ...DEFAULT_SETTINGS, ...result.settings };
    else throw new Error(t('actionFailed'));
    return state.settings;
  }

  function renderSettings() {
    document.querySelectorAll('.wb-settings-nav a').forEach((link) => {
      link.classList.toggle('active', link.dataset.settings === state.settingsSection);
    });
    const body = $('settings-body');
    body.replaceChildren();
    const title = document.createElement('h2');
    title.textContent = settingsSectionTitle(state.settingsSection);
    body.appendChild(title);
    const form = document.createElement('div');
    form.className = 'wb-form-grid';
    body.appendChild(form);
    const prefs = state.settings;

    if (state.settingsSection === 'general') {
      switchRow(form, t('showFloating'), prefs.showFloatingButton !== false, (checked) => saveSettings({ showFloatingButton: checked }));
      switchRow(form, t('hideAds'), prefs.hideAds === true, (checked) => saveSettings({ hideAds: checked }));
      fieldSelect(form, t('panelLayout'), prefs.panelLayout || 'auto', [
        ['auto', t('panelLayoutAuto')],
        ['standard', t('panelLayoutStandard')],
        ['compact', t('panelLayoutCompact')]
      ], (value) => saveSettings({ panelLayout: value }));
      const langLabel = document.createElement('label');
      langLabel.className = 'wb-field';
      langLabel.innerHTML = '<span></span>';
      langLabel.querySelector('span').textContent = t('language');
      const langSelect = document.createElement('select');
      langSelect.className = 'wb-select';
      (DownloaderKit.i18n?.languages || [['en', 'English'], ['zh-CN', '简体中文']]).forEach(([code, label]) => {
        const opt = document.createElement('option');
        opt.value = code;
        opt.textContent = label;
        langSelect.appendChild(opt);
      });
      langSelect.value = DownloaderKit.i18n?.language?.() || 'en';
      langSelect.addEventListener('change', async () => {
        await DownloaderKit.i18n.save(langSelect.value);
        applyI18n(document);
        render();
      });
      langLabel.appendChild(langSelect);
      form.appendChild(langLabel);
    }

    if (state.settingsSection === 'download') {
      fieldSelect(form, t('concurrentDownloads'), prefs.maxConcurrentDownloads || 1, [
        ['1', '1'], ['2', '2'], ['3', '3']
      ], (value) => saveSettings({ maxConcurrentDownloads: Number(value) || 1 }));
      fieldSelect(form, t('imageQuality'), prefs.imageQuality || 'highest', [
        ['highest', t('highestAvailable')],
        ['display', t('currentlyShown')]
      ], (value) => saveSettings({ imageQuality: value }));
      fieldSelect(form, t('videoQuality'), prefs.videoQuality || 'highest', [
        ['highest', t('highestAvailable')],
        ['display', t('currentlyShown')]
      ], (value) => saveSettings({ videoQuality: value }));
      switchRow(form, t('skipDownloaded'), prefs.skipDownloaded !== false, (checked) => saveSettings({ skipDownloaded: checked }));
      switchRow(form, t('recordHistory'), prefs.recordHistory !== false, (checked) => saveSettings({ recordHistory: checked }));
      const openBrowser = document.createElement('button');
      openBrowser.type = 'button';
      openBrowser.className = 'wb-btn';
      openBrowser.textContent = t('browserDownloadLocation');
      openBrowser.addEventListener('click', () => send('INSTAGRAM_DL_OPEN_DOWNLOAD_SETTINGS').catch(() => {}));
      form.appendChild(openBrowser);
    }

    if (state.settingsSection === 'file') {
      fieldSelect(form, t('folderLayout') || 'Folder layout', prefs.folderLayout || 'flat', [
        ['flat', t('folderFlat') || 'Flat'],
        ['author', t('folderAuthor') || 'By author'],
        ['author-type', t('folderAuthorType') || 'Author + type'],
        ['author-month', t('folderAuthorMonth') || 'Author + month'],
        ['author-shortcode', t('folderAuthorShortcode') || 'Author + shortcode'],
        ['archive', t('folderArchive') || 'Archive']
      ], (value) => saveSettings({
        folderLayout: value,
        creatorFolders: value !== 'flat',
        carouselFolders: value === 'author-shortcode' || value === 'archive'
      }));
      switchRow(form, t('saveMetadata') || 'Save metadata', prefs.saveMetadata === true, (checked) => saveSettings({ saveMetadata: checked }));
      switchRow(form, t('zipPackaging') || 'ZIP packaging', prefs.zipPackaging === true, (checked) => saveSettings({ zipPackaging: checked }));
      fieldSelect(form, t('imageConvert') || 'Image convert', prefs.imageConvert || 'original', [
        ['original', t('imageConvertOriginal') || 'Original'],
        ['jpeg', 'JPEG'],
        ['png', 'PNG'],
        ['webp', 'WebP']
      ], (value) => saveSettings({ imageConvert: value }));
      switchRow(form, t('validateMedia') || 'Probe video headers', prefs.validateMedia === true, (checked) => saveSettings({ validateMedia: checked }));
      const field = document.createElement('label');
      field.className = 'wb-field';
      const span = document.createElement('span');
      span.textContent = t('filenameTemplate');
      const input = document.createElement('input');
      input.className = 'wb-input';
      input.maxLength = 180;
      input.value = prefs.filenameTemplate || DEFAULT_SETTINGS.filenameTemplate;
      const hint = document.createElement('p');
      hint.className = 'wb-meta';
      hint.textContent = t('availableFields', { fields: '{title} {author} {id} {shortcode} {mediaId} {index} {type} {quality} {format} {date} {year} {month}' });
      const dirField = document.createElement('label');
      dirField.className = 'wb-field';
      const dirSpan = document.createElement('span');
      dirSpan.textContent = t('directoryTemplate') || 'Custom directory';
      const dirInput = document.createElement('input');
      dirInput.className = 'wb-input';
      dirInput.maxLength = 180;
      dirInput.placeholder = '{author}/{year}/{month}';
      dirInput.value = prefs.directoryTemplate || '';
      const dirPreview = document.createElement('p');
      dirPreview.className = 'wb-meta';
      const updateDirPreview = () => {
        dirPreview.textContent = (t('wbDirectoryPreview') || 'Preview') + ': '
          + previewDirectoryTemplate(dirInput.value, prefs.folderLayout || 'flat');
      };
      updateDirPreview();
      dirInput.addEventListener('input', updateDirPreview);
      dirField.append(dirSpan, dirInput);
      const mediaNote = document.createElement('p');
      mediaNote.className = 'wb-meta';
      mediaNote.textContent = t('audioExtractNote');
      switchRow(form, t('extractAudio'), prefs.extractAudio === true, (checked) => saveSettings({ extractAudio: checked }));
      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'wb-btn wb-btn-primary';
      saveBtn.textContent = t('saveSettings');
      saveBtn.addEventListener('click', async () => {
        const directoryTemplate = dirInput.value.trim();
        try {
          if (directoryTemplate && DownloaderKit.settings?.validateDirectoryTemplate) {
            DownloaderKit.settings.validateDirectoryTemplate(directoryTemplate);
          }
          await saveSettings({
            filenameTemplate: input.value.trim() || DEFAULT_SETTINGS.filenameTemplate,
            directoryTemplate
          });
          hint.textContent = t('wbSaved');
          updateDirPreview();
        } catch (error) {
          alert(error.message || t('actionFailed'));
        }
      });
      field.append(span, input);
      form.append(field, hint, dirField, dirPreview, mediaNote, saveBtn);
    }

    if (state.settingsSection === 'appearance') {
      const hint = document.createElement('p');
      hint.className = 'wb-meta';
      hint.textContent = t('themeSyncHint');
      form.appendChild(hint);
      const openTheme = document.createElement('button');
      openTheme.type = 'button';
      openTheme.className = 'wb-btn wb-btn-primary';
      openTheme.textContent = t('chooseTheme');
      openTheme.addEventListener('click', () => openThemePopover());
      form.appendChild(openTheme);
    }

    if (state.settingsSection === 'data') {
      const exportSettings = document.createElement('button');
      exportSettings.type = 'button';
      exportSettings.className = 'wb-btn';
      exportSettings.textContent = t('wbExportSettings');
      exportSettings.addEventListener('click', async () => {
        try {
          const result = await send('INSTAGRAM_DL_SETTINGS_GET');
          const payload = result?.settings || state.settings;
          const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
          downloadBlob('instagram-settings-' + stamp + '.json', new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
        } catch (error) {
          alert(error.message || t('actionFailed'));
        }
      });
      const importInput = document.createElement('input');
      importInput.type = 'file';
      importInput.accept = 'application/json,.json';
      importInput.hidden = true;
      const importSettings = document.createElement('button');
      importSettings.type = 'button';
      importSettings.className = 'wb-btn';
      importSettings.textContent = t('wbImportSettings');
      importSettings.addEventListener('click', () => importInput.click());
      importInput.addEventListener('change', async () => {
        const file = importInput.files && importInput.files[0];
        importInput.value = '';
        if (!file) return;
        try {
          const parsed = JSON.parse(await file.text());
          const patch = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : parsed)
            : null;
          if (!patch) throw new Error(t('actionFailed'));
          const allowed = Object.keys(DEFAULT_SETTINGS);
          const keys = Object.keys(patch).filter((key) => allowed.includes(key) && key !== 'revision' && key !== 'version');
          const skipped = Object.keys(patch).filter((key) => !allowed.includes(key) && key !== 'revision' && key !== 'version');
          const next = {};
          keys.forEach((key) => { next[key] = patch[key]; });
          if (!confirm(t('wbImportPreview', { keys: keys.join(', ') || '-' }) + (skipped.length ? '\n' + skipped.join(', ') : ''))) return;
          await saveSettings(next);
          renderSettings();
        } catch (error) {
          alert(error.message || t('actionFailed'));
        }
      });
      const clearHistory = document.createElement('button');
      clearHistory.type = 'button';
      clearHistory.className = 'wb-btn wb-btn-danger';
      clearHistory.textContent = t('historyClear');
      clearHistory.addEventListener('click', async () => {
        if (!confirm(t('historyClearConfirm'))) return;
        await send('INSTAGRAM_DL_HISTORY_CLEAR');
        await refreshData();
      });
      const clearFinished = document.createElement('button');
      clearFinished.type = 'button';
      clearFinished.className = 'wb-btn';
      clearFinished.textContent = t('wbClearFinished');
      clearFinished.addEventListener('click', async () => {
        if (!confirm(t('wbClearFinished'))) return;
        await send('INSTAGRAM_DL_DATA_CLEAR', { scope: 'finished' });
        await refreshData();
      });
      const clearCache = document.createElement('button');
      clearCache.type = 'button';
      clearCache.className = 'wb-btn wb-btn-danger';
      clearCache.textContent = t('wbClearCache');
      clearCache.addEventListener('click', async () => {
        if (!confirm(t('wbClearCache'))) return;
        await send('INSTAGRAM_DL_DATA_CLEAR', { scope: 'cache' });
      });
      const clearAll = document.createElement('button');
      clearAll.type = 'button';
      clearAll.className = 'wb-btn wb-btn-danger';
      clearAll.textContent = t('wbClearAll');
      clearAll.addEventListener('click', async () => {
        if (!confirm(t('wbClearDataConfirm'))) return;
        await send('INSTAGRAM_DL_DATA_CLEAR', { scope: 'all' });
        await refreshData();
      });
      const resetIndex = document.createElement('button');
      resetIndex.type = 'button';
      resetIndex.className = 'wb-btn wb-btn-danger';
      resetIndex.textContent = t('resetDownloadIndex') || 'Reset download index';
      resetIndex.addEventListener('click', async () => {
        if (!confirm(t('resetDownloadIndexConfirm') || 'Reset completed-media index? History files stay.')) return;
        await send('INSTAGRAM_DL_INDEX_RESET', { confirm: true });
      });
      clearHistory.textContent = t('wbClearHistory');
      resetIndex.textContent = t('wbClearIndex');
      form.append(exportSettings, importSettings, importInput, clearHistory, clearFinished, clearCache, resetIndex, clearAll);
    }

    if (state.settingsSection === 'about') {
      const version = document.createElement('p');
      version.textContent = t('extVersion', { version: EXT.runtime.getManifest().version });
      const links = document.createElement('div');
      links.className = 'wb-actions';
      const faq = document.createElement('a');
      faq.className = 'wb-btn';
      faq.href = FAQ_URL;
      faq.target = '_blank';
      faq.rel = 'noopener';
      faq.textContent = t('faq');
      const privacy = document.createElement('a');
      privacy.className = 'wb-btn';
      privacy.href = 'https://snowflake-hangdudu.github.io/ins-downloader/';
      privacy.target = '_blank';
      privacy.rel = 'noopener';
      privacy.textContent = t('privacy');
      links.append(faq, privacy);
      const disclaimer = document.createElement('p');
      disclaimer.className = 'wb-meta';
      disclaimer.textContent = t('disclaimer');
      form.append(version, links, disclaimer);
    }
  }

  function render() {
    const pages = {
      overview: 'page-overview',
      tasks: 'page-tasks',
      history: 'page-history',
      creators: 'page-creators',
      batch: 'page-batch',
      settings: 'page-settings'
    };
    Object.entries(pages).forEach(([route, id]) => {
      const page = $(id);
      if (page) page.hidden = state.route !== route;
    });
    document.querySelectorAll('.wb-nav-item').forEach((link) => {
      link.classList.toggle('active', link.dataset.route === state.route);
    });
    if (state.route === 'overview') renderOverview();
    if (state.route === 'tasks') renderTasks();
    if (state.route === 'history') renderHistory();
    if (state.route === 'creators') renderCreators();
    if (state.route === 'batch') renderBatch();
    if (state.route === 'settings') renderSettings();
    applyI18n(document);
  }

  function csvEscape(value) {
    let text = String(value ?? '');
    if (/^[=+\-@|]/.test(text)) text = "'" + text;
    if (/[",\n\r]/.test(text)) return '"' + text.replace(/"/g, '""') + '"';
    return text;
  }

  function downloadBlob(filename, blob) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function exportHistory(format) {
    try {
      const result = await send('INSTAGRAM_DL_HISTORY_EXPORT', {
        format,
        query: state.historyQuery,
        author: state.historyAuthor,
        status: state.historyStatus,
        mediaType: state.historyType
      });
      const count = Number(result.count) || 0;
      if (!count) {
        alert(t('wbNoExport'));
        return;
      }
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      if (format === 'json') {
        downloadBlob('instagram-history-' + stamp + '.json', new Blob([JSON.stringify({ version: 1, count, items: result.items || [] }, null, 2)], { type: 'application/json' }));
      } else {
        downloadBlob('instagram-history-' + stamp + '.csv', new Blob([result.csv || ''], { type: 'text/csv;charset=utf-8' }));
      }
      const summary = $('history-summary');
      if (summary) summary.textContent = (summary.textContent || '') + ' · ' + count;
    } catch (error) {
      alert(error.message || t('actionFailed'));
    }
  }

  function creatorsFromSources(storedCreators, history) {
    const favoriteMap = new Map();
    (Array.isArray(storedCreators) ? storedCreators : []).forEach((item) => {
      const username = String(item.username || item.author || '').replace(/^@/, '').trim();
      if (!username) return;
      favoriteMap.set(username.toLowerCase(), item.favorite === true);
    });
    const map = new Map();
    (history || []).forEach((item) => {
      const username = String(item.author || '').replace(/^@/, '').trim();
      if (!username) return;
      const prev = map.get(username.toLowerCase()) || {
        username,
        displayName: username,
        profileUrl: 'https://www.instagram.com/' + username + '/',
        postCount: 0,
        updatedAt: 0,
        favorite: favoriteMap.get(username.toLowerCase()) === true
      };
      prev.postCount += 1;
      prev.updatedAt = Math.max(prev.updatedAt, Number(item.time || item.downloadedAt) || 0);
      prev.favorite = prev.favorite || favoriteMap.get(username.toLowerCase()) === true;
      map.set(username.toLowerCase(), prev);
    });
    (Array.isArray(storedCreators) ? storedCreators : []).forEach((item) => {
      const username = String(item.username || item.author || '').replace(/^@/, '').trim();
      if (!username) return;
      const key = username.toLowerCase();
      const prev = map.get(key) || {
        username,
        displayName: item.displayName || username,
        profileUrl: item.profileUrl || ('https://www.instagram.com/' + username + '/'),
        postCount: 0,
        updatedAt: 0,
        favorite: item.favorite === true
      };
      prev.displayName = item.displayName || prev.displayName;
      prev.favorite = item.favorite === true || prev.favorite === true;
      prev.rule = item.rule === 'skip' ? 'skip' : (prev.rule || 'allow');
      prev.updatedAt = Math.max(prev.updatedAt, Number(item.updatedAt || item.savedAt) || 0);
      map.set(key, prev);
    });
    return [...map.values()].sort((a, b) => {
      if (!!a.favorite !== !!b.favorite) return a.favorite ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
  }

  async function refreshData(options) {
    const tasksOnly = options && options.tasksOnly === true;
    try {
      const jobs = [
        send('INSTAGRAM_DL_TASK_QUERY', { limit: 200, offset: 0 }),
        tasksOnly ? Promise.resolve(null) : send('INSTAGRAM_DL_HISTORY_LIST', { limit: 200, offset: 0 }),
        storageGet([SETTINGS_KEY, CREATORS_KEY])
      ];
      const [queue, historyResult, stored] = await Promise.all(jobs);
      state.tasks = Array.isArray(queue.items) ? queue.items : [];
      state.stats = queue.stats || state.stats || null;
      state.taskTotal = Number(queue.total) || state.tasks.length;
      if (!tasksOnly && historyResult) {
        state.history = Array.isArray(historyResult.history) ? historyResult.history : [];
        state.historyTotal = Number(historyResult.total) || state.history.length;
        if (historyResult.stats) state.stats = historyResult.stats;
      }
      state.settings = { ...DEFAULT_SETTINGS, ...(stored?.[SETTINGS_KEY] || {}) };
      state.creators = creatorsFromSources(stored?.[CREATORS_KEY], state.history);
      state.loadError = '';
      state.dataState = state.tasks.length || state.history.length ? 'ready' : 'empty';
    } catch (error) {
      state.loadError = error?.message || t('actionFailed');
      state.dataState = state.tasks.length || state.history.length ? 'stale' : 'error';
    }
    const editingSettings = state.route === 'settings' && document.activeElement
      && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName);
    if (!editingSettings) render();
    if (state.loadError) {
      const bar = document.querySelector('.wb-main');
      let note = document.getElementById('wb-load-error');
      if (!note && bar) {
        note = document.createElement('p');
        note.id = 'wb-load-error';
        note.className = 'wb-meta';
        note.setAttribute('role', 'status');
        bar.prepend(note);
      }
      if (note) note.textContent = (t('loadFailed') || 'Could not refresh. Showing the last data.') + ' ' + state.loadError;
    } else {
      document.getElementById('wb-load-error')?.remove();
    }
  }

  async function openThemePopover() {
    const pop = $('theme-popover');
    const options = $('theme-options');
    options.replaceChildren();
    const controller = state.themeController;
    await controller?.ready?.catch(() => {});
    const catalog = await DownloaderKit.theme?.loadCatalog?.().catch(() => []) || [];
    const current = controller?.current?.() || 'default';
    const items = [{ id: 'default', name: t('defaultTheme') }].concat(catalog);
    items.forEach((theme) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'wb-theme-option' + (theme.id === current ? ' active' : '');
      const swatch = document.createElement('span');
      swatch.className = 'wb-theme-swatch';
      if (theme.colors?.primary) swatch.style.background = theme.colors.primary;
      const label = document.createElement('span');
      const themed = theme.id === 'default' ? t('themeInstagram') : t('theme-' + theme.id);
      label.textContent = themed.startsWith('theme-') ? (theme.name || theme.id) : themed;
      btn.append(swatch, label);
      btn.addEventListener('click', async () => {
        await controller?.set?.(theme.id);
        openThemePopover();
      });
      options.appendChild(btn);
    });
    pop.classList.remove('hidden');
  }

  function bindEvents() {
    window.addEventListener('hashchange', () => {
      const next = parseHash();
      state.route = next.route;
      state.settingsSection = next.settingsSection;
      render();
    });

    $('task-search').addEventListener('input', (event) => {
      state.taskQuery = event.target.value || '';
      state.taskPage = 1;
      renderTasks();
    });
    $('history-search').addEventListener('input', (event) => {
      state.historyQuery = event.target.value || '';
      state.historyPage = 1;
      renderHistory();
    });
    const fillSelect = (id, options, current, onChange) => {
      const el = $(id);
      if (!el || el.dataset.ready === '1') return;
      options.forEach(([value, label]) => {
        const opt = document.createElement('option');
        opt.value = value;
        opt.textContent = label;
        el.appendChild(opt);
      });
      el.dataset.ready = '1';
      el.value = current;
      el.addEventListener('change', () => onChange(el.value));
    };
    fillSelect('task-source', [['all', t('wbSourceAll')], ['current', 'current'], ['creator', 'creator']], state.taskSource, (value) => {
      state.taskSource = value;
      state.taskPage = 1;
      renderTasks();
    });
    fillSelect('task-type', [['all', t('wbTypeAll')], ['video', 'video'], ['image', 'image'], ['audio', 'audio'], ['zip', 'zip']], state.taskType, (value) => {
      state.taskType = value;
      state.taskPage = 1;
      renderTasks();
    });
    fillSelect('history-status', [['all', t('statusAll') || 'All'], ['completed', t('statusCompleted') || 'Completed'], ['failed', t('statusFailed') || 'Failed']], state.historyStatus, (value) => {
      state.historyStatus = value;
      state.historyPage = 1;
      renderHistory();
    });
    fillSelect('history-type', [['all', t('wbTypeAll')], ['video', 'video'], ['image', 'image'], ['audio', 'audio'], ['zip', 'zip']], state.historyType, (value) => {
      state.historyType = value;
      state.historyPage = 1;
      renderHistory();
    });
    $('history-author')?.addEventListener('input', (event) => {
      state.historyAuthor = event.target.value || '';
      state.historyPage = 1;
      renderHistory();
    });
    $('history-group-toggle')?.addEventListener('change', (event) => {
      state.historyGroupBy = !!event.target.checked;
      state.historyPage = 1;
      renderHistory();
    });

    $('task-bulk').addEventListener('click', async (event) => {
      const btn = event.target.closest('[data-bulk]');
      if (!btn) return;
      btn.disabled = true;
      try {
        await send('INSTAGRAM_DL_QUEUE_BULK', { action: btn.dataset.bulk });
        await refreshData();
      } catch (error) {
        alert(error.message || t('actionFailed'));
      } finally {
        btn.disabled = false;
      }
    });

    $('task-selected-bulk')?.addEventListener('click', async (event) => {
      const btn = event.target.closest('[data-selected-bulk]');
      if (!btn) return;
      const action = btn.dataset.selectedBulk;
      const ids = selectedTaskIdList();
      if (!ids.length) return;
      btn.disabled = true;
      try {
        const result = await send('INSTAGRAM_DL_QUEUE_BULK', { action, ids: ids.slice(0, 200) });
        const failed = new Set(result.failedIds || []);
        state.selectedTaskIds = {};
        failed.forEach((id) => { state.selectedTaskIds[id] = true; });
        await refreshData();
      } catch (error) {
        alert(error.message || t('actionFailed'));
      } finally {
        btn.disabled = false;
      }
    });

    $('btn-export-csv').addEventListener('click', () => exportHistory('csv'));
    $('btn-export-json').addEventListener('click', () => exportHistory('json'));
    $('btn-history-clear').addEventListener('click', async () => {
      if (!confirm(t('historyClearConfirm'))) return;
      await send('INSTAGRAM_DL_HISTORY_CLEAR');
      await refreshData();
    });

    $('btn-batch-file')?.addEventListener('click', () => $('batch-file')?.click());
    $('batch-file')?.addEventListener('change', async () => {
      const file = $('batch-file')?.files && $('batch-file').files[0];
      if ($('batch-file')) $('batch-file').value = '';
      if (!file) return;
      try {
        const text = await file.text();
        const current = String($('batch-input').value || '').trim();
        $('batch-input').value = current ? (current + '\n' + text) : text;
      } catch (error) {
        alert(error.message || t('actionFailed'));
      }
    });

    $('btn-batch-parse').addEventListener('click', () => {
      const lines = String($('batch-input').value || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const parsed = [];
      const seen = new Set();
      let invalid = 0;
      lines.slice(0, 100).forEach((line) => {
        const item = parseInstagramUrl(line);
        if (!item) { invalid += 1; return; }
        if (seen.has(item.url)) return;
        seen.add(item.url);
        item.supported = item.kind === 'p' || item.kind === 'reel';
        item.selected = item.supported;
        parsed.push(item);
      });
      const truncated = lines.length > 100;
      state.batchItems = parsed;
      $('batch-status').textContent = invalid && !parsed.length
        ? t('wbInvalidUrl')
        : t('wbParsedCount', { count: parsed.length }) + (invalid ? ' · invalid ' + invalid : '') + (truncated ? ' · ' + t('wbBatchLimit') : '');
      renderBatch();
    });

    $('btn-batch-stop')?.addEventListener('click', () => {
      state.batchStop = true;
    });

    $('btn-batch-export-failed')?.addEventListener('click', () => {
      if (!state.batchFailedUrls.length) {
        alert(t('wbNoFailedUrls'));
        return;
      }
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      downloadBlob('instagram-batch-failed-' + stamp + '.txt', new Blob([state.batchFailedUrls.join('\n') + '\n'], { type: 'text/plain;charset=utf-8' }));
    });

    $('btn-batch-submit').addEventListener('click', async () => {
      const selected = state.batchItems.filter((item) => item.selected !== false && (item.kind === 'p' || item.kind === 'reel'));
      if (!selected.length) {
        $('batch-status').textContent = t('wbSelectParsed');
        return;
      }
      const btn = $('btn-batch-submit');
      const stopBtn = $('btn-batch-stop');
      btn.disabled = true;
      if (stopBtn) stopBtn.hidden = false;
      state.batchJob += 1;
      const job = state.batchJob;
      state.batchStop = false;
      state.batchFailedUrls = [];
      state.batchUnprocessed = [];
      let added = 0;
      let failed = 0;
      let skipped = 0;
      let stopped = false;
      try {
      for (let i = 0; i < selected.length; i += 1) {
        if (state.batchStop) {
          stopped = true;
          break;
        }
        $('batch-status').textContent = t('wbResolveProgress', { current: i + 1, total: selected.length });
        let result = { status: 'failed' };
        try {
          result = await resolveAndQueueItem(selected[i], job);
        } catch (error) {
          result = { status: 'failed', error: error?.message || '' };
        }
        if (state.batchStop || state.batchJob !== job) {
          stopped = true;
          state.batchUnprocessed = selected.slice(i).map((item) => item.url).filter(Boolean);
          if (result.status === 'added') added += result.added || 1;
          break;
        }
        if (result.status === 'added') added += result.added || 1;
        else if (result.status === 'skipped') skipped += 1;
        else {
          failed += 1;
          if (selected[i].url) state.batchFailedUrls.push(selected[i].url);
        }
      }
      } finally {
        btn.disabled = false;
        if (stopBtn) stopBtn.hidden = true;
        state.batchStop = false;
      }
      $('batch-status').textContent = stopped
        ? t('wbBatchStopped', { added, failed, skipped })
        : t('wbBatchDone', { added, failed, skipped });
      renderBatch();
      await refreshData();
    });

    $('btn-theme').addEventListener('click', () => openThemePopover());
    $('btn-theme-close').addEventListener('click', () => $('theme-popover').classList.add('hidden'));
    document.addEventListener('click', (event) => {
      const pop = $('theme-popover');
      if (pop.classList.contains('hidden')) return;
      if (event.target.closest('#theme-popover, #btn-theme')) return;
      pop.classList.add('hidden');
    });

    EXT.runtime?.onMessage?.addListener?.((message) => {
      if (message?.type === 'INSTAGRAM_DL_TASKS_CHANGED') {
        if (document.hidden) return;
        clearTimeout(state.refreshTimer);
        const delay = message.kind === 'progress' ? 500 : 220;
        state.refreshTimer = setTimeout(() => { refreshData({ tasksOnly: message.kind === 'progress' }).catch(() => {}); }, delay);
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        clearTimeout(state.refreshTimer);
        return;
      }
      refreshData().catch(() => {});
    });
  }

  async function init() {
    $('wb-version').textContent = 'v' + (EXT.runtime.getManifest().version || '');
    $('btn-help').href = FAQ_URL;
    state.themeController = DownloaderKit.theme?.createController({
      storageKey: THEME_KEY,
      fallbackTheme: 'instagram',
      initialTheme: 'default'
    });
    state.themeController?.attach(document.body);
    try { await DownloaderKit.i18n?.ready; } catch (_) {}
    DownloaderKit.i18n?.onChange?.(() => {
      applyI18n(document);
      render();
    });
    const route = parseHash();
    state.route = route.route;
    state.settingsSection = route.settingsSection;
    if (!location.hash) setHash('overview');
    bindEvents();
    applyI18n(document);
    await refreshData();
  }

  init().catch((error) => {
    console.error('[instagram-workbench]', error);
  });
})();
