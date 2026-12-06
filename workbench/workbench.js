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
      wbStatFailed: '失败'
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
      wbStatFailed: 'Failed'
    }
  };

  const state = {
    route: 'overview',
    settingsSection: 'general',
    tasks: [],
    history: [],
    creators: [],
    taskFilter: 'all',
    taskQuery: '',
    historyQuery: '',
    settings: { ...DEFAULT_SETTINGS },
    batchItems: [],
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
    if (task.status === 'waiting') return [['cancel', t('cancel')]];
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
  function formatSpeed(bps) {
    const speed = Number(bps) || 0;
    if (speed < 1) return '';
    if (speed < 1024) return speed + ' B/s';
    if (speed < 1048576) return (speed / 1024).toFixed(1) + ' KB/s';
    return (speed / 1048576).toFixed(1) + ' MB/s';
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

  function renderOverview() {
    const counts = {
      downloading: state.tasks.filter((task) => task.status === 'downloading' || task.status === 'resolving').length,
      waiting: state.tasks.filter((task) => task.status === 'waiting' || task.status === 'paused').length,
      completed: state.tasks.filter((task) => task.status === 'completed').length + state.history.filter((item) => item.status === 'completed').length,
      failed: state.tasks.filter((task) => task.status === 'failed').length + state.history.filter((item) => item.status === 'failed').length
    };
    const stats = $('overview-stats');
    stats.replaceChildren();
    [
      ['wbStatDownloading', counts.downloading],
      ['wbStatWaiting', counts.waiting],
      ['wbStatCompleted', counts.completed],
      ['wbStatFailed', counts.failed]
    ].forEach(([key, value]) => {
      const card = document.createElement('div');
      card.className = 'wb-stat-card';
      const label = document.createElement('span');
      label.className = 'label';
      label.textContent = t(key);
      const num = document.createElement('span');
      num.className = 'value';
      num.textContent = String(value);
      card.append(label, num);
      stats.appendChild(card);
    });

    const taskList = $('overview-tasks');
    taskList.replaceChildren();
    const recentTasks = state.tasks.slice(0, 8);
    if (!recentTasks.length) taskList.appendChild(emptyNode(t('noTasks')));
    else recentTasks.forEach((task) => {
      const { row } = rowCard(task);
      taskList.appendChild(row);
    });

    const historyList = $('overview-history');
    historyList.replaceChildren();
    const recentHistory = state.history.slice(0, 8);
    if (!recentHistory.length) historyList.appendChild(emptyNode(t('historyEmpty')));
    else recentHistory.forEach((item) => {
      const { row } = rowCard(item);
      historyList.appendChild(row);
    });
  }

  function filteredTasks() {
    const q = state.taskQuery.trim().toLowerCase();
    return state.tasks.filter((task) => {
      if (state.taskFilter !== 'all' && task.status !== state.taskFilter) {
        if (!(state.taskFilter === 'downloading' && task.status === 'resolving')) return false;
      }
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
        renderTasks();
      });
      tabs.appendChild(btn);
    });

    const list = $('tasks-list');
    list.replaceChildren();
    const tasks = filteredTasks();
    if (!tasks.length) {
      list.appendChild(emptyNode(t('noTasks')));
      return;
    }
    tasks.forEach((task) => {
      const { row, actions } = rowCard(task);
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
  }

  function filteredHistory() {
    const q = state.historyQuery.trim().toLowerCase();
    if (!q) return state.history;
    return state.history.filter((item) => {
      const hay = [item.title, item.author, item.filename, item.shortcode, item.videoId, item.id].join(' ').toLowerCase();
      return hay.includes(q);
    });
  }

  function renderHistory() {
    const items = filteredHistory();
    $('history-summary').textContent = t('historySummary', { shown: items.length, total: state.history.length });
    const list = $('history-list');
    list.replaceChildren();
    if (!items.length) {
      list.appendChild(emptyNode(state.history.length ? t('noHistoryMatch') : t('historyEmpty')));
      return;
    }
    items.slice(0, 500).forEach((item) => {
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
      list.appendChild(row);
    });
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
    state.creators.forEach((creator) => {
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
    if (!state.batchItems.length) return;
    state.batchItems.forEach((item, index) => {
      const row = document.createElement('label');
      row.className = 'wb-row wb-check-row';
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.checked = item.selected !== false;
      check.addEventListener('change', () => { item.selected = check.checked; });
      const main = document.createElement('div');
      main.className = 'wb-row-main';
      const title = document.createElement('h3');
      title.className = 'wb-row-title';
      title.textContent = item.title || item.shortcode || item.url;
      const sub = document.createElement('p');
      sub.className = 'wb-row-sub';
      sub.textContent = [item.kind, item.url].filter(Boolean).join(' · ');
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
    const list = preferVideo || media?.type === 'video' ? (video.length ? video : image) : (image.length ? image : video);
    return list.find((candidate) => /^https:\/\//i.test(candidate?.url)) || null;
  }

  async function resolveAndQueueItem(item) {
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
      const backups = [...(media.videoCandidates || []), ...(media.imageCandidates || [])]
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
        pageUrl: post.pageUrl || item.url,
        url: resource.url,
        backupUrls: backups,
        format: media.type === 'video' ? 'mp4' : 'jpg',
        coverUrl: media.posterUrl || '',
        width: resource.width || media.width || 0,
        height: resource.height || media.height || 0,
        queue: 'current',
        forceDuplicate: false
      });
    });
    if (!tasks.length) return { status: 'failed' };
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
    const result = await send('INSTAGRAM_DL_SETTINGS_UPDATE', {
      patch,
      expectedRevision: state.settings.revision
    }).catch(async () => {
      const next = { ...state.settings, ...patch, revision: (Number(state.settings.revision) || 0) + 1 };
      await storageSet({ [SETTINGS_KEY]: next });
      return { ok: true, settings: next };
    });
    if (result?.settings) state.settings = { ...DEFAULT_SETTINGS, ...result.settings };
    else state.settings = { ...state.settings, ...patch };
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
        ['author-shortcode', t('folderAuthorShortcode') || 'Author + shortcode']
      ], (value) => saveSettings({
        folderLayout: value,
        creatorFolders: value !== 'flat',
        carouselFolders: value !== 'flat'
      }));
      switchRow(form, t('saveMetadata') || 'Save metadata', prefs.saveMetadata === true, (checked) => saveSettings({ saveMetadata: checked }));
      switchRow(form, t('zipPackaging') || 'ZIP packaging', prefs.zipPackaging === true, (checked) => saveSettings({ zipPackaging: checked }));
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
      const mediaNote = document.createElement('p');
      mediaNote.className = 'wb-meta';
      mediaNote.textContent = t('mediaProcessingUnavailable') || 'Audio extract / image convert are not available in this MV3 build.';
      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'wb-btn wb-btn-primary';
      saveBtn.textContent = t('saveSettings');
      saveBtn.addEventListener('click', async () => {
        await saveSettings({ filenameTemplate: input.value.trim() || DEFAULT_SETTINGS.filenameTemplate });
        hint.textContent = t('wbSaved');
      });
      field.append(span, input);
      form.append(field, hint, mediaNote, saveBtn);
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
      const clearHistory = document.createElement('button');
      clearHistory.type = 'button';
      clearHistory.className = 'wb-btn wb-btn-danger';
      clearHistory.textContent = t('historyClear');
      clearHistory.addEventListener('click', async () => {
        if (!confirm(t('historyClearConfirm'))) return;
        await send('INSTAGRAM_DL_HISTORY_CLEAR');
        await refreshData();
      });
      const clearAll = document.createElement('button');
      clearAll.type = 'button';
      clearAll.className = 'wb-btn wb-btn-danger';
      clearAll.textContent = t('wbSettingsData') + ' · Clear';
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
      form.append(clearHistory, clearAll, resetIndex);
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

  function exportHistory(format) {
    const items = filteredHistory();
    if (!items.length) {
      alert(t('wbNoExport'));
      return;
    }
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const sanitized = items.map((item) => ({
      id: item.id || '',
      attemptId: item.attemptId || '',
      status: item.status || '',
      title: item.title || '',
      author: item.author || '',
      shortcode: item.shortcode || item.postId || '',
      index: item.index || 1,
      mediaType: item.mediaType || item.type || '',
      filename: item.filename || '',
      pageUrl: String(item.pageUrl || '').replace(/[?#].*$/, ''),
      time: item.time || item.downloadedAt || 0,
      error: item.error || '',
      failureCode: item.failureCode || '',
      width: item.width || 0,
      height: item.height || 0
    }));
    if (format === 'json') {
      downloadBlob('instagram-history-' + stamp + '.json', new Blob([JSON.stringify(sanitized, null, 2)], { type: 'application/json' }));
      return;
    }
    const headers = Object.keys(sanitized[0]);
    const lines = [headers.join(',')].concat(sanitized.map((item) => headers.map((key) => csvEscape(item[key])).join(',')));
    downloadBlob('instagram-history-' + stamp + '.csv', new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
  }

  function creatorsFromSources(storedCreators, history) {
    if (Array.isArray(storedCreators) && storedCreators.length) {
      return storedCreators.map((item) => ({
        username: item.username || item.author || '',
        displayName: item.displayName || item.name || '',
        profileUrl: item.profileUrl || (item.username ? 'https://www.instagram.com/' + item.username + '/' : ''),
        postCount: item.postCount,
        updatedAt: item.updatedAt || item.savedAt || 0
      })).filter((item) => item.username || item.displayName);
    }
    const map = new Map();
    (history || []).forEach((item) => {
      const username = String(item.author || '').replace(/^@/, '').trim();
      if (!username) return;
      const prev = map.get(username.toLowerCase()) || {
        username,
        displayName: username,
        profileUrl: 'https://www.instagram.com/' + username + '/',
        postCount: 0,
        updatedAt: 0
      };
      prev.postCount += 1;
      prev.updatedAt = Math.max(prev.updatedAt, Number(item.time || item.downloadedAt) || 0);
      map.set(username.toLowerCase(), prev);
    });
    return [...map.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async function refreshData() {
    const [queue, historyResult, stored] = await Promise.all([
      send('INSTAGRAM_DL_QUEUE_LIST').catch(() => ({ tasks: [] })),
      send('INSTAGRAM_DL_HISTORY_LIST').catch(() => ({ history: [] })),
      storageGet([SETTINGS_KEY, CREATORS_KEY]).catch(() => ({}))
    ]);
    state.tasks = Array.isArray(queue.tasks) ? queue.tasks : [];
    state.history = Array.isArray(historyResult.history) ? historyResult.history : [];
    state.settings = { ...DEFAULT_SETTINGS, ...(stored?.[SETTINGS_KEY] || {}) };
    state.creators = creatorsFromSources(stored?.[CREATORS_KEY], state.history);
    render();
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
      renderTasks();
    });
    $('history-search').addEventListener('input', (event) => {
      state.historyQuery = event.target.value || '';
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

    $('btn-export-csv').addEventListener('click', () => exportHistory('csv'));
    $('btn-export-json').addEventListener('click', () => exportHistory('json'));
    $('btn-history-clear').addEventListener('click', async () => {
      if (!confirm(t('historyClearConfirm'))) return;
      await send('INSTAGRAM_DL_HISTORY_CLEAR');
      await refreshData();
    });

    $('btn-batch-parse').addEventListener('click', () => {
      const lines = String($('batch-input').value || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const parsed = [];
      const seen = new Set();
      let invalid = 0;
      lines.forEach((line) => {
        const item = parseInstagramUrl(line);
        if (!item) { invalid += 1; return; }
        if (seen.has(item.url)) return;
        seen.add(item.url);
        parsed.push(item);
      });
      state.batchItems = parsed;
      $('batch-status').textContent = invalid && !parsed.length
        ? t('wbInvalidUrl')
        : t('wbParsedCount', { count: parsed.length }) + (invalid ? ' · invalid ' + invalid : '');
      renderBatch();
    });

    $('btn-batch-submit').addEventListener('click', async () => {
      const selected = state.batchItems.filter((item) => item.selected !== false && (item.kind === 'p' || item.kind === 'reel'));
      if (!selected.length) {
        $('batch-status').textContent = t('wbSelectParsed');
        return;
      }
      const btn = $('btn-batch-submit');
      btn.disabled = true;
      let added = 0;
      let failed = 0;
      let skipped = 0;
      for (let i = 0; i < selected.length; i += 1) {
        $('batch-status').textContent = t('wbResolveProgress', { current: i + 1, total: selected.length });
        const result = await resolveAndQueueItem(selected[i]);
        if (result.status === 'added') added += result.added || 1;
        else if (result.status === 'skipped') skipped += 1;
        else failed += 1;
      }
      $('batch-status').textContent = t('wbBatchDone', { added, failed, skipped });
      btn.disabled = false;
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
        state.refreshTimer = setTimeout(() => { refreshData().catch(() => {}); }, delay);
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
