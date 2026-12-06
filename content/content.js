(function bootInstagramDownloader() {
  'use strict';

  const EXT = DownloaderKit.runtime.getApi();
  const Model = globalThis.InstagramDownloaderModel;
  const PREFS_KEY = 'instagram-dl-settings-v1';
  const POSTS_KEY = 'instagram-dl-posts-v1';
  const SOURCE = 'instagram-downloader-page-agent';
  const CONTENT_SOURCE = 'instagram-downloader-content';
  const DEFAULT_PREFS = {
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
    imageConvert: 'original',
    keepOriginalImages: true,
    extractAudio: false,
    validateMedia: false
  };
  if (document.getElementById('instagram-dl-root')) return;

  let snapshot = { kind: 'unsupported', url: location.href };
  let prefs = { ...DEFAULT_PREFS };
  let activeMode = 'current';
  let selectedMedia = new Set();
  let mediaSelectionPost = '';
  let selectedPosts = new Set();
  let creatorPosts = new Map();
  let creatorKey = '';
  const creatorCaches = new Map();
  let creatorPreparing = false;
  let creatorPrepareToken = 0;
  const creatorCategories = new Map();
  let creatorScan = { id: '', state: 'idle', stopRequested: false };
  let zipRun = { cancel: false };
  let creatorFilter = { type: 'all', download: 'all', resolve: 'all', query: '', sort: 'time-desc', timeFrom: '', timeTo: '' };
  let creatorSearchTimer = 0;
  let creatorCompletedCache = { at: 0, keys: new Set() };
  let creatorEnqueueLock = false;
  const creatorCategory = () => {
    const route = Model.routeFromUrl(location.href);
    let category = 'posts';
    if (route.kind === 'profile') {
      if (route.category === 'reels') category = 'reels';
      else if (route.category === 'saved') category = 'saved';
      else if (route.category === 'tagged') category = 'tagged';
    } else if (route.kind === 'highlight') category = 'highlights';
    return creatorKey + ':' + category;
  };
  const creatorScopeKey = () => activeScopeKey || ('creator:' + (creatorKey || 'unknown'));
  function makeScanId() {
    return 'scan-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
  }
  function stopCreatorSession() {
    zipRun.cancel = true;
    creatorScan.stopRequested = true;
    if (['discovering', 'resolving', 'stopping'].includes(creatorScan.state)) creatorScan.state = 'stopping';
    creatorPrepareToken += 1;
    creatorPreparing = false;
    resolveEpoch += 1;
    window.postMessage({ source: CONTENT_SOURCE, type: 'CANCEL_RESOLVE' }, location.origin);
    // Settle immediately so UI is not left busy after token invalidation (FIX-003).
    if (creatorScan.state === 'stopping') creatorScan.state = 'stopped';
    scheduleRenderCreator(true);
  }
  function categoryPosts() {
    const ids = creatorCategories.get(creatorCategory()) || new Set();
    return [...creatorPosts.values()].filter((post) => ids.has(post.shortcode || post.id));
  }
  const RESOURCE_CACHE_KEY = 'instagram-dl-resources-v3';
  // Short-lived signed media addresses only. Long-lived post metadata stays in IndexedDB (background).
  const RESOURCE_TTL = 6 * 60 * 60 * 1000;
  const resourceCache = new Map();
  let activeScopeKey = '';
  function currentScopeKey() {
    try {
      const match = document.cookie.match(/(?:^|;\s*)ds_user_id=([^;]+)/);
      const id = match ? decodeURIComponent(match[1]).trim() : '';
      return id && /^[0-9]{1,32}$/.test(id) ? ('ig:' + id) : '';
    } catch (_) {
      return '';
    }
  }
  function cacheEntryUsable(post) {
    if (!post?.shortcode) return false;
    if (Date.now() - (post.resolvedAt || 0) >= RESOURCE_TTL) return false;
    const scope = String(post.scopeKey || '');
    // Without a reliable account scope, do not reuse persisted media addresses.
    if (!activeScopeKey || !scope || scope !== activeScopeKey) return false;
    return true;
  }
  function invalidateScopedCaches(reason) {
    const previousScope = activeScopeKey;
    resourceCache.clear();
    creatorCaches.clear();
    creatorPosts.clear();
    creatorCategories.clear();
    selectedPosts.clear();
    creatorKey = '';
    viewedPost = null;
    viewedPostArticle = null;
    viewedPostLoading = false;
    viewedPostToken += 1;
    selectedMedia = new Set();
    mediaSelectionPost = '';
    creatorPrepareToken += 1;
    resolveEpoch += 1;
    creatorScan = { id: '', state: 'idle', stopRequested: false };
    creatorPreparing = false;
    window.postMessage({ source: CONTENT_SOURCE, type: 'CANCEL_RESOLVE' }, location.origin);
    window.postMessage({ source: CONTENT_SOURCE, type: 'CLEAR_DETAIL_CACHE' }, location.origin);
    send('INSTAGRAM_DL_CACHE_CLEAR_SCOPE', {
      reason: reason || 'scope-changed',
      scopeKey: previousScope || undefined
    }).catch(() => {});
  }
  function syncViewerScope() {
    const next = currentScopeKey();
    if (activeScopeKey && next && activeScopeKey !== next) invalidateScopedCaches('account-switched');
    else if (activeScopeKey && !next) invalidateScopedCaches('logged-out');
    activeScopeKey = next;
    return activeScopeKey;
  }
  let viewedPost = null;
  let viewedPostToken = 0;
  let viewedPostLoading = false;
  let viewedPostArticle = null;
  let detailResolveActive = 0;
  const detailResolveWaiters = [];
  async function resolveCreatorDetail(post) {
    if (detailResolveActive >= 2) await new Promise((resolve) => detailResolveWaiters.push(resolve));
    else detailResolveActive += 1;
    try { return await send('INSTAGRAM_DL_RESOLVE_POST_TAB', { shortcode: post.shortcode, kind: post.kind }); }
    finally {
      const next = detailResolveWaiters.shift();
      if (next) next();
      else detailResolveActive -= 1;
    }
  }
  function cacheResolved(post, target = creatorPosts) {
    if (!post?.shortcode || !creatorReady(post)) return;
    syncViewerScope();
    if (!activeScopeKey) return;
    const previous = resourceCache.get(post.shortcode);
    if (previous && cacheEntryUsable(previous) &&
        JSON.stringify(previous.media) === JSON.stringify(post.media) && previous.title === post.title && previous.views === post.views && previous.likes === post.likes && previous.comments === post.comments && JSON.stringify(previous.authors || []) === JSON.stringify(post.authors || [])) {
      mergeCreatorPosts([previous], target);
      return;
    }
    const entry = { ...post, cacheVersion: 4, scopeKey: activeScopeKey, resolvedAt: Date.now() };
    resourceCache.delete(post.shortcode);
    resourceCache.set(post.shortcode, entry);
    while (resourceCache.size > 300) resourceCache.delete(resourceCache.keys().next().value);
    mergeCreatorPosts([entry], target);
    send('INSTAGRAM_DL_CACHE_WRITE', { post: entry, scopeKey: activeScopeKey }).catch(() => {});
  }
  const resourceCacheReady = DownloaderKit.runtime.storageGet([RESOURCE_CACHE_KEY], EXT).then((data) => {
    syncViewerScope();
    (Array.isArray(data[RESOURCE_CACHE_KEY]) ? data[RESOURCE_CACHE_KEY] : []).slice(-100).forEach((post) => {
      if (cacheEntryUsable(post)) resourceCache.set(post.shortcode, post);
    });
  }).catch(() => {});
  async function readResourceCache(codes) {
    let timer;
    try {
      syncViewerScope();
      return await Promise.race([
        send('INSTAGRAM_DL_CACHE_READ', { codes, scopeKey: activeScopeKey }).catch(() => null),
        new Promise((resolve) => { timer = setTimeout(() => resolve(null), 2000); })
      ]);
    } finally { clearTimeout(timer); }
  }
  async function loadResourceCache(posts) {
    const codes = posts.map((post) => post.shortcode).filter(Boolean);
    const result = await readResourceCache(codes);
    for (const post of result?.posts || []) {
      if (!cacheEntryUsable(post)) continue;
      resourceCache.set(post.shortcode, post);
      while (resourceCache.size > 300) resourceCache.delete(resourceCache.keys().next().value);
    }
    mergeCreatorPosts(posts);
  }
  function mergeFeedAuthors(post, article) {
    const media = feedMediaBox(article);
    if (!media) return post;
    const authors = [...(post.authors || []), ...(post.author?.username ? [post.author] : [])];
    for (const link of article.querySelectorAll('a[href]')) {
      const path = new URL(link.href, location.href).pathname;
      const match = path.match(/^\/([a-zA-Z0-9_.]+)\/?$/);
      const rect = link.getBoundingClientRect();
      if (!match || !link.textContent.trim() || rect.top >= media.top ||
          /^(?:explore|reels|accounts|direct|stories)$/.test(match[1])) continue;
      authors.push({ username: match[1], displayName: link.textContent.trim() });
    }
    const unique = authors.filter((author, index) => author?.username &&
      authors.findIndex((other) => other?.username?.toLowerCase() === author.username.toLowerCase()) === index);
    let views = post.views;
    if (views == null) {
      // Only use explicit view/play labels; likes and comments are different metrics.
      const pattern = /(?:views?|plays?|просмотр(?:ов|а)?|просмотров|閲覧|再生|조회|visualizaciones|vistas|vues|visualizações|aufrufe|次观看|次播放|浏览|播放)/i;
      for (const element of article.querySelectorAll('[aria-label], [title]')) {
        const label = element.getAttribute('aria-label') || element.getAttribute('title') || '';
        if (!pattern.test(label)) continue;
        const match = label.match(/(\d[\d\s, .]*)\s*([kmb万億亿천만]?)/i);
        if (!match) continue;
        const suffix = match[2].toLowerCase();
        const factor = ({ k: 1e3, m: 1e6, b: 1e9, '万': 1e4, '亿': 1e8, '億': 1e8, '천': 1e3, '만': 1e4 })[suffix] || 1;
        const raw = match[1].trim().replace(/[\s ]/g, '');
        const count = factor === 1 ? Number(raw.replace(/[,.]/g, '')) : Number(raw.replace(',', '.')) * factor;
        if (Number.isSafeInteger(count) && count >= 0) { views = count; break; }
      }
    }
    return { ...post, authors: unique, views };
  }
  async function openFeedPost(article, url) {
    const token = ++viewedPostToken;
    await resourceCacheReady;
    const shortcode = Model.shortcodeOf(url);
    await loadResourceCache([{ shortcode }]);
    if (token !== viewedPostToken) return;
    const video = article.querySelector('video');
    const image = [...article.querySelectorAll('img')].sort((a, b) => b.clientHeight - a.clientHeight)[0];
    const authorAnchor = [...article.querySelectorAll('a[href]')].find((link) => /^\/[a-zA-Z0-9_.]+\/?$/.test(new URL(link.href, location.href).pathname) && link.textContent.trim());
    const username = authorAnchor ? new URL(authorAnchor.href, location.href).pathname.split('/')[1] : '';
    const caption = image?.alt || article.querySelector('h1')?.textContent || [...article.querySelectorAll('span')].map((item) => item.textContent.trim()).find((value) => value.length > 35 && value.length < 1000) || '';
    const videoUrl = Model.httpsUrl(video?.currentSrc || video?.src || '');
    const posterUrl = Model.httpsUrl(video?.poster || '') || imageFromNode(image);
    const cachedPost = resourceCache.get(shortcode);
    viewedPost = cacheEntryUsable(cachedPost) ? cachedPost : {
      shortcode, id: shortcode, pageUrl: url, title: caption || t('instagramPostFallback', { id: shortcode }),
      author: { username }, kind: video || /\/reels?\//.test(url) ? 'reel' : 'image',
      media: [{ id: shortcode + '-1', index: 1, type: video ? 'video' : 'image',
        posterUrl, imageCandidates: [], videoCandidates: videoUrl ? [{ url: videoUrl }] : [] }]
    };
    viewedPost = mergeFeedAuthors(viewedPost, article);
    if (creatorReady(viewedPost)) cacheResolved(viewedPost);
    viewedPostArticle = article;
    viewedPostLoading = !creatorReady(viewedPost);
    activeMode = 'current';
    selectedMedia = new Set();
    mediaSelectionPost = '';
    shell.open?.();
    renderView();
    await shell.settings?.ready;
    if (token !== viewedPostToken) return;
    const needsViews = /\{views\}/.test(shell.settings?.current?.()?.filenameTemplate || '') && viewedPost.views == null;
    if (viewedPostLoading || needsViews) {
      const needsResource = viewedPostLoading;
      try {
        const post = viewedPost;
        const epoch = requestResolve([{ shortcode, pageUrl: url, kind: post.kind, requireViews: needsViews }]);
        await waitForResolve(epoch, 1);
        if (token !== viewedPostToken) return;
        const cached = resourceCache.get(shortcode);
        const result = creatorReady(cached || {}) && (!needsViews || cached.views != null) ? { post: cached } : (needsResource ? await resolveCreatorDetail(post).catch(() => null) : null);
        if (result?.post) {
          const resolved = mergeFeedAuthors(result.post, article);
          cacheResolved(resolved);
          if (token === viewedPostToken) viewedPost = resolved;
        }
      } finally {
        if (token === viewedPostToken) { viewedPostLoading = false; renderView(); }
      }
    }
  }

  let creatorVisibleLimit = 60;
  let settingsBody = null;
  let route = location.href;
  let resolveEpoch = 0;
  const detailResolveAttempted = new Set();
  const isDetailRoute = () => ['post', 'reel', 'story', 'profile'].includes(Model.routeFromUrl(location.href).kind);

  function syncFloatingEntry() {
    const toggle = document.getElementById('instagram-dl-toggle');
    if (toggle) {
      toggle.style.display = prefs.showFloatingButton !== false ? '' : 'none';
      const label = t(toggle.getAttribute('aria-expanded') === 'true' ? 'close' : 'openPanel');
      toggle.setAttribute('aria-label', label);
      toggle.title = label;
    }
  }

  function feedMediaBox(article) {
    const host = article.getBoundingClientRect();
    const left = host.width > 0 ? host.left : 0;
    const right = host.width > 0 ? host.right : innerWidth;
    const boxes = [...article.querySelectorAll('video, img')].map((media) => media.getBoundingClientRect())
      .filter((box) => box.width > 100 && box.height > 100);
    return boxes.sort((a, b) => {
      const visibleWidth = (box) => Math.max(0, Math.min(box.right, right, innerWidth) - Math.max(box.left, left, 0));
      return visibleWidth(b) * b.height - visibleWidth(a) * a.height;
    })[0];
  }
  function positionFeedEntry(article, entry) {
    if (entry.dataset.positioned === 'true') return;
    const box = feedMediaBox(article);
    if (!box) { entry.style.visibility = 'hidden'; return; }
    const host = article.getBoundingClientRect();
    entry.style.visibility = 'visible';
    entry.style.top = (box.bottom - host.top - article.clientTop - 48) + 'px';
    const width = entry.getBoundingClientRect().width || 82;
    entry.style.left = (Math.max(12, Math.min(box.right + 12, innerWidth - width - 12)) - host.left - article.clientLeft) + 'px';
    entry.dataset.positioned = 'true';
  }
  let feedPanelAnchor = null;
  function positionFeedPanel() {
    const panel = document.getElementById('instagram-dl-menu');
    if (!panel) return;
    const compact = prefs.panelLayout === 'compact' ||
      (prefs.panelLayout !== 'standard' && (innerHeight < 720 || innerWidth < 560));
    const preferredWidth = compact ? 350 : 408;
    const preferredHeight = compact ? 480 : 620;
    panel.dataset.layout = compact ? 'compact' : 'standard';
    const entry = viewedPostArticle?.querySelector(':scope > .ig-dl-post-entry');
    if (!viewedPost) {
      // Anchor to the fixed-size wrapper; the button scales on hover/drag.
      const box = document.getElementById('instagram-dl-panel')?.getBoundingClientRect();
      if (!box) return;
      const margin = 12;
      const width = Math.min(preferredWidth, innerWidth - margin * 2);
      const above = Math.max(0, box.top - margin * 2);
      const below = Math.max(0, innerHeight - box.bottom - margin * 2);
      const openBelow = above < preferredHeight && below > above;
      const space = openBelow ? below : above;
      const height = Math.max(1, Math.min(preferredHeight, space >= 360 ? space : innerHeight - margin * 2));
      const top = openBelow ? box.bottom + margin : box.top - margin - height;
      panel.style.position = 'fixed';
      panel.style.width = width + 'px';
      panel.style.height = height + 'px';
      panel.style.maxHeight = height + 'px';
      panel.style.left = Math.max(margin, Math.min(box.right - width, innerWidth - width - margin)) + 'px';
      panel.style.top = Math.max(margin, Math.min(top, innerHeight - height - margin)) + 'px';
      panel.style.right = 'auto';
      panel.style.bottom = 'auto';
      return;
    }
    const margin = 12;
    const width = Math.max(1, Math.min(preferredWidth, innerWidth - margin * 2));
    const height = Math.max(1, Math.min(preferredHeight, innerHeight - margin * 2));
    const postKey = viewedPost.shortcode || viewedPost.id;
    if (!entry?.isConnected) {
      // A recycled article must not transfer its panel to the global entry.
      shell.panel?.hide?.();
      return;
    }
    const box = entry.getBoundingClientRect();
    feedPanelAnchor = { postKey, left: box.right, top: box.top - height - 10 };
    const visibleHeight = Math.max(0, Math.min(innerHeight, feedPanelAnchor.top + height) - Math.max(0, feedPanelAnchor.top));
    if (visibleHeight < height / 2) {
      shell.panel?.hide?.();
      return;
    }
    panel.style.position = 'fixed';
    panel.style.width = width + 'px';
    panel.style.height = height + 'px';
    panel.style.maxHeight = height + 'px';
    panel.style.left = Math.max(margin, Math.min(feedPanelAnchor.left, innerWidth - width - margin)) + 'px';
    panel.style.top = Math.max(margin, Math.min(feedPanelAnchor.top, innerHeight - height - margin)) + 'px';
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
  }

  let feedPositionFrame = 0;
  function scheduleFeedPosition() {
    if (feedPositionFrame) return;
    feedPositionFrame = requestAnimationFrame(() => {
      feedPositionFrame = 0;
      if (shell.panel?.isOpen?.()) positionFeedPanel();
    });
  }
  window.addEventListener('scroll', scheduleFeedPosition, { passive: true, capture: true });
  document.addEventListener('load', (event) => {
    const article = event.target?.closest?.('article.ig-dl-feed-host');
    const entry = article?.querySelector(':scope > .ig-dl-post-entry');
    if (entry) positionFeedEntry(article, entry);
  }, true);
  window.addEventListener('resize', () => {
    document.querySelectorAll('article > .ig-dl-post-entry').forEach((entry) => { delete entry.dataset.positioned; positionFeedEntry(entry.parentElement, entry); });
    scheduleFeedPosition();
  }, { passive: true });
  function readCollaboratorDialog() {
    if (!viewedPost?.author?.username) return;
    const dialog = [...document.querySelectorAll('[role="dialog"]')].find((item) => /合作者|合作创作者|collaborators/i.test(item.textContent || '') && !item.closest('#instagram-dl-root'));
    if (!dialog) return;
    const authors = [];
    for (const link of dialog.querySelectorAll('a[href]')) {
      const match = new URL(link.href, location.href).pathname.match(/^\/([a-zA-Z0-9_.]+)\/?$/);
      if (match && !authors.some((item) => item.username === match[1])) authors.push({ username: match[1], displayName: link.textContent.trim() || match[1] });
    }
    if (!authors.some((item) => item.username.toLowerCase() === viewedPost.author.username.toLowerCase())) return;
    if (authors.length > 1 && JSON.stringify(authors) !== JSON.stringify(viewedPost.authors)) {
      viewedPost = { ...viewedPost, authors };
      cacheResolved(viewedPost);
      if (shell.panel?.isOpen?.()) renderCurrent();
    }
  }
  function updateAdVisibility() {
    // A virtualized feed owns its row heights and spacers. Restore legacy DOM
    // overrides; ad filtering now happens before timeline data reaches that feed.
    document.querySelectorAll('.ig-dl-hidden-ad').forEach((element) => element.classList.remove('ig-dl-hidden-ad'));
    window.postMessage({ source: CONTENT_SOURCE, type: 'AD_SETTINGS', hideAds: prefs.hideAds === true }, location.origin);
  }
  function applyFeedEntryTheme(entry) {
    const root = document.getElementById('instagram-dl-root');
    if (!root || !entry) return;
    const theme = getComputedStyle(root);
    for (const [name, source] of [['--ig-entry-border', '--brand'], ['--ig-entry-surface', '--surface'], ['--ig-entry-text', '--text-primary'], ['--ig-entry-hover', '--surface-hover']]) {
      entry.style.setProperty(name, theme.getPropertyValue(source).trim());
    }
  }

  function addFeedEntries() {
    readCollaboratorDialog();
    updateAdVisibility();
    if (Model.routeFromUrl(location.href).kind !== 'feed') return;
    document.querySelectorAll('article').forEach((article) => {
      if (article.closest('#instagram-dl-root') || article.classList.contains('ig-dl-hidden-ad')) return;
      const existing = article.querySelector(':scope > .ig-dl-post-entry');
      if (existing) {
        const label = t('feedPostEntry');
        if (existing.getAttribute('aria-label') !== label) {
          existing.setAttribute('aria-label', label);
          const textNode = [...existing.childNodes].find((child) => child.nodeType === Node.TEXT_NODE);
          if (textNode) textNode.nodeValue = label;
          else existing.appendChild(document.createTextNode(label));
          delete existing.dataset.positioned;
        }
        const currentLink = [...article.querySelectorAll('a[href]')].find((link) => link !== existing && /\/(?:p|reels?)\//.test(link.getAttribute('href') || ''));
        if (currentLink && existing.href !== currentLink.href) { existing.href = currentLink.href; delete existing.dataset.positioned; }
        positionFeedEntry(article, existing);
        return;
      }
      const postLink = article.querySelector('a[href*="/p/"], a[href*="/reel/"], a[href*="/reels/"]');
      if (!postLink) return;
      const url = new URL(postLink.href, location.href);
      if (url.hostname !== location.hostname || !Model.shortcodeOf(url.href)) return;
      const entry = document.createElement('a');
      entry.className = 'ig-dl-post-entry';
      applyFeedEntryTheme(entry);
      entry.href = url.href;
      const label = t('feedPostEntry');
      entry.setAttribute('aria-label', label);
      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      icon.setAttribute('viewBox', '0 0 24 24');
      icon.setAttribute('width', '16');
      icon.setAttribute('height', '16');
      icon.setAttribute('fill', 'none');
      icon.setAttribute('stroke', 'currentColor');
      icon.setAttribute('stroke-width', '1.8');
      icon.setAttribute('stroke-linecap', 'round');
      icon.setAttribute('stroke-linejoin', 'round');
      icon.setAttribute('aria-hidden', 'true');
      icon.setAttribute('focusable', 'false');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M12 3v12m-4-4 4 4 4-4M5 15v5h14v-5');
      icon.appendChild(path);
      entry.append(icon, document.createTextNode(label));
      entry.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); openFeedPost(article, entry.href).catch((error) => setStatus(error.message, 'error')); });
      article.classList.add('ig-dl-feed-host');
      article.appendChild(entry);
      positionFeedEntry(article, entry);
    });
    scheduleFeedPosition();
  }

  window.addEventListener('resize', () => { clearTimeout(feedEntryTimer); feedEntryTimer = setTimeout(addFeedEntries, 150); });
  let feedEntryTimer = 0;
  const feedEntryObserver = new MutationObserver((mutations) => {
    if (Model.routeFromUrl(location.href).kind !== 'feed') return;
    if (!mutations.some((mutation) => [...mutation.addedNodes].some((item) => item.nodeType === 1 &&
      !item.closest?.('#instagram-dl-root, .ig-dl-post-entry') &&
      (item.matches?.('article, img, video, [role="dialog"], a[href]') || item.querySelector?.('article, img, video, [role="dialog"], a[href]'))))) return;
    clearTimeout(feedEntryTimer);
    feedEntryTimer = setTimeout(addFeedEntries, 250);
  });
  feedEntryObserver.observe(document.documentElement, { childList: true, subtree: true });

  function t(key, values) {
    return DownloaderKit.i18n?.t?.(key, values) || key;
  }

  const shell = DownloaderKit.shell.mount({
    title: 'Instagram Downloader',
    idPrefix: 'instagram-dl',
    theme: 'instagram',
    initialTheme: 'default',
    themeKey: 'instagram-dl-theme-v1',
    settingsKey: 'instagram-dl-filename-v1',
    showDebug: false,
    ratingKey: 'instagram-dl-rating-v1',
    footer: {
      variant: 'actions',
      showHelpLinks: false,
      showSettings: true,
      showRelated: true,
      showNotice: false,
      showDiagnostics: false,
      faqUrl: 'https://snowflake-hangdudu.github.io/ins-downloader/faq.html',
      privacyUrl: 'https://snowflake-hangdudu.github.io/ins-downloader/',
      email: 'hangdudu0@agent.qq.com',
      subject: 'Instagram Downloader feedback'
    },
    onFillSettings: fillSettingsSheet,
    onFillRelated: fillRelatedSheet,
    onFeedback: copyFeedbackEmail,
    defaults: {
      notice: {
        enabled: false,
        title: 'Notice',
        pinned: ['Only save Instagram content you can already access.'],
        recent: [],
        knownIssues: [],
        roadmap: { feedback: [], upcoming: [], planned: [] }
      },
      coop: {
        enabled: true,
        title: 'Custom plugin work',
        body: 'Custom browser extension development.\nEmail: hangdudu0@agent.qq.com'
      },
      rating: { enabled: true, url: '', edge: 'https://microsoftedge.microsoft.com/addons/detail/gohmnhlhakdkfbdmodfaebkgdndeagji', chrome: 'https://chromewebstore.google.com/detail/instagram-downloader-phot/fogoahiibefpalhnjhffjofibckcckpd', firefox: '', minSuccess: 3 }
    },
    messages: {
      openPanel: 'INSTAGRAM_DL_OPEN_PANEL',
      openSheet: 'INSTAGRAM_DL_OPEN_SHEET'
    },
    tasks: {
      list: async () => (await getTasks()).map((task) => ({
        id: task.id,
        title: task.title || t('instagramPost'),
        state: taskStatusLabel(task),
        actions: taskActions(task).map(([action]) => action)
      })),
      cancel: (id) => controlTask(id, 'cancel'),
      pause: (id) => controlTask(id, 'pause'),
      resume: (id) => controlTask(id, 'resume'),
      retry: (id) => controlTask(id, 'retry')
    }
  });

  const themeRoot = document.getElementById('instagram-dl-root');
  if (themeRoot) {
    let themeFrame = 0;
    new MutationObserver(() => {
      if (themeFrame) return;
      themeFrame = requestAnimationFrame(() => {
        themeFrame = 0;
        document.querySelectorAll('article > .ig-dl-post-entry').forEach(applyFeedEntryTheme);
      });
    }).observe(themeRoot, { attributes: true, attributeFilter: ['style', 'data-theme'] });
    shell.theme?.ready?.then(() => document.querySelectorAll('article > .ig-dl-post-entry').forEach(applyFeedEntryTheme)).catch(() => {});
  }

  const ui = document.createElement('div');
  ui.className = 'ig-dl';
  ui.innerHTML = `
    <div class="ig-dl-mode-tabs hidden" role="tablist" data-i18n-aria="modeLabel">
      <button type="button" data-mode="current" class="active" role="tab" data-i18n="currentContent">Current</button>
      <button type="button" data-mode="creator" role="tab" data-i18n="creator">Creator</button>
    </div>
    <div class="ig-dl-current-body"></div>
    <div class="ig-dl-creator-body hidden"></div>
    <div class="ig-dl-job-panel hidden">
      <div class="ig-dl-job-list"></div>
      <div class="ig-dl-job-panel-queue hidden">
        <button type="button" class="ig-dl-action-btn" data-bulk="pause-all" data-i18n="pauseAll">Pause all</button>
        <button type="button" class="ig-dl-action-btn danger" data-bulk="cancel-all" data-i18n="cancelAll">Cancel all</button>
      </div>
      <p class="ig-dl-job-more hidden"></p>
    </div>
    <div class="ig-status" hidden role="status"></div>
  `;
  shell.home.appendChild(ui);

  const tabsEl = ui.querySelector('.ig-dl-mode-tabs');
  const currentBody = ui.querySelector('.ig-dl-current-body');
  const creatorBody = ui.querySelector('.ig-dl-creator-body');
  const jobPanelEl = ui.querySelector('.ig-dl-job-panel');
  const jobListEl = ui.querySelector('.ig-dl-job-list');
  const appStatus = ui.querySelector('.ig-status');
  let jobWatchTimer = 0;
  let shownJobIds = new Set();
  const completionWatchIds = new Set();
  const completedNoticeIds = new Set();
  const failedNoticeIds = new Set();
  jobPanelEl?.querySelectorAll('[data-bulk]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.busy === '1') return;
      btn.dataset.busy = '1';
      btn.disabled = true;
      bulkTask(btn.dataset.bulk).then(() => refreshJobPanel()).catch((error) => setStatus(error.message, 'error')).finally(() => {
        delete btn.dataset.busy;
        btn.disabled = false;
      });
    });
  });
  tabsEl.querySelectorAll('[data-mode]').forEach((button) => {
    button.addEventListener('click', () => {
      activeMode = button.dataset.mode || 'current';
      syncTabs();
      if (activeMode === 'creator' && snapshot.kind === 'profile') scanDomCreatorPosts();
      renderView();
    });
  });

  document.getElementById('instagram-dl-toggle')?.addEventListener('click', () => {
    setTimeout(() => { if (snapshot.kind === 'profile') scanDomCreatorPosts(); renderView(); }, 0);
  });

  function node(parent, tag, className, value) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (value != null) element.textContent = String(value);
    if (parent) parent.appendChild(element);
    return element;
  }
  function creatorEmptyIcon(parent) {
    const wrap = node(parent, 'div', 'ig-empty-icon');
    wrap.setAttribute('aria-hidden', 'true');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '18');
    svg.setAttribute('height', '18');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    [[3, 3], [14, 3], [3, 14], [14, 14]].forEach(([x, y]) => {
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('x', String(x));
      rect.setAttribute('y', String(y));
      rect.setAttribute('width', '7');
      rect.setAttribute('height', '7');
      rect.setAttribute('rx', '1.5');
      svg.appendChild(rect);
    });
    wrap.appendChild(svg);
    return wrap;
  }
  function button(parent, label, className, onClick) {
    const result = node(parent, 'button', className || 'ig-mini-button', label);
    result.type = 'button';
    if (onClick) result.addEventListener('click', (event) => {
      if (result.dataset.busy === '1') return;
      const pending = onClick(event);
      if (!pending || typeof pending.then !== 'function') return;
      result.dataset.busy = '1';
      result.disabled = true;
      Promise.resolve(pending).catch((error) => setStatus(error?.message || t('actionFailed'), 'error')).finally(() => {
        delete result.dataset.busy;
        result.disabled = false;
      });
    });
    return result;
  }
  function send(type, extra) {
    return DownloaderKit.runtime.sendMessage({ type, ...(extra || {}) }, EXT).then((result) => {
      if (result && result.ok === false) throw new Error(result.error || t('actionFailed'));
      return result || { ok: true };
    });
  }
  function copyFeedbackEmail() {
    const email = 'hangdudu0@agent.qq.com';
    navigator.clipboard?.writeText(email).then(() => setStatus(t('copied'), 'info')).catch(() => setStatus(email, 'info'));
  }
  function setStatus(message, kind) {
    if (!appStatus) return;
    clearTimeout(setStatus.timer);
    appStatus.replaceChildren();
    if (!message && kind !== 'success') {
      appStatus.hidden = true;
      return;
    }
    appStatus.hidden = false;
    appStatus.dataset.kind = kind || 'info';
    if (kind === 'success') {
      appStatus.appendChild(document.createTextNode(t('saved')));
      button(appStatus, t('viewDownloads'), 'ig-status-action', () => send('INSTAGRAM_DL_OPEN_DOWNLOADS').catch(() => {}));
    } else appStatus.appendChild(document.createTextNode(String(message)));
    // Successful saves remain accessible in browser downloads; keep errors actionable.
    if (kind === 'info' || kind === 'success') setStatus.timer = setTimeout(() => { appStatus.hidden = true; }, 5000);
  }
  function getTasks() {
    return send('INSTAGRAM_DL_QUEUE_LIST').then((result) => Array.isArray(result.tasks) ? result.tasks : []);
  }
  function getHistory() {
    return send('INSTAGRAM_DL_HISTORY_LIST').then((result) => Array.isArray(result.history) ? result.history : []);
  }
  function controlTask(id, action) {
    return send('INSTAGRAM_DL_QUEUE_CONTROL', { id, action });
  }
  function bulkTask(action) {
    return send('INSTAGRAM_DL_QUEUE_BULK', { action, queue: currentQueue() });
  }
  function taskStatusLabel(task) {
    return ({
      resolving: t('statusResolving'),
      waiting: t('statusWaiting'),
      downloading: t('statusDownloading'),
      paused: t('statusPaused'),
      completed: t('statusCompleted'),
      failed: t('statusFailed'),
      cancelled: t('statusCancelled')
    })[task?.status] || t('statusUnknown');
  }
  function taskActions(task) {
    if (task.status === 'downloading' || task.status === 'resolving') return [['pause', t('pause')], ['cancel', t('cancel')]];
    if (task.status === 'paused') return [['resume', t('resume')], ['cancel', t('cancel')]];
    if (task.status === 'waiting') return [['cancel', t('cancel')]];
    if (task.status === 'failed' || task.status === 'cancelled') return [['retry', t('retryTask')]];
    return [];
  }
  function currentQueue() {
    return activeMode === 'creator' ? 'creator' : 'current';
  }
  function taskQueue(task) {
    return task?.queue === 'creator' ? 'creator' : 'current';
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
  function jobProgressSnapshot(task) {
    const received = Number(task.bytesReceived) || 0;
    const total = Number(task.totalBytes) || 0;
    const pct = task.status === 'completed'
      ? 100
      : (total > 0 ? Math.min(100, Math.round(received * 100 / total)) : Math.max(0, Math.min(100, Number(task.progress) || 0)));
    const known = task.status === 'completed' || total > 0 || pct > 0;
    const transferText = total > 0
      ? formatBytes(received) + ' / ' + formatBytes(total)
      : (received ? formatBytes(received) : '');
    const speedText = task.status === 'downloading' ? formatSpeed(task.speedBps) : '';
    const failureText = task.status === 'failed' ? String(task.error || t('statusFailed')) : '';
    const subText = [transferText, speedText, failureText].filter(Boolean).join(' · ');
    const quality = task.quality || (task.mediaType === 'video' ? t('pageTypeVideo') : t('pageTypeImage'));
    return { received, total, pct, known, subText, quality };
  }
  function bindJobActions(row, task) {
    const actions = row.querySelector('.ig-dl-progress-actions');
    if (!actions) return;
    if (actions.dataset.status === task.status) return;
    actions.dataset.status = task.status;
    actions.replaceChildren();
    actions.classList.toggle('hidden', false);
    if (task.status === 'completed') {
      button(actions, t('viewDownloads'), 'ig-dl-action-btn', () => send('INSTAGRAM_DL_OPEN_DOWNLOADS'));
      return;
    }
    taskActions(task).forEach(([action, label]) => {
      if (!['pause', 'resume', 'cancel', 'retry'].includes(action)) return;
      const actionBtn = button(actions, label, 'ig-dl-action-btn', () => {
        return controlTask(task.id, action).then(() => refreshJobPanel());
      });
      if (action === 'cancel') actionBtn.classList.add('danger');
    });
  }
  function createJobRow(task) {
    const snap = jobProgressSnapshot(task);
    const row = document.createElement('div');
    row.className = 'ig-dl-progress';
    row.dataset.jobId = task.id;
    const meta = node(row, 'div', 'ig-dl-progress-meta');
    const title = node(meta, 'span', 'ig-dl-progress-title', task.title || task.filename || t('downloadTask'));
    title.title = task.filename || task.title || '';
    node(meta, 'span', 'ig-dl-progress-q', snap.quality);
    const head = node(row, 'div', 'ig-dl-progress-head');
    node(head, 'span', 'ig-dl-job-phase', taskStatusLabel(task));
    const pctEl = node(head, 'span', 'ig-dl-job-pct', snap.known ? snap.pct + '%' : '');
    pctEl.classList.toggle('hidden', !snap.known);
    const sub = node(row, 'div', 'ig-dl-progress-sub' + (snap.subText ? '' : ' hidden'), snap.subText);
    if (task.filename) sub.title = task.filename;
    const track = node(row, 'div', 'ig-dl-progress-track');
    const bar = node(track, 'div', 'ig-dl-progress-bar' + (snap.known ? '' : ' indeterminate') + (task.status === 'paused' ? ' paused' : ''));
    bar.style.width = (snap.known ? snap.pct : 35) + '%';
    node(row, 'div', 'ig-dl-progress-actions');
    bindJobActions(row, task);
    return row;
  }
  function updateJobRow(row, task) {
    const snap = jobProgressSnapshot(task);
    const title = row.querySelector('.ig-dl-progress-title');
    if (title) {
      const next = task.title || task.filename || t('downloadTask');
      if (title.textContent !== next) title.textContent = next;
      title.title = task.filename || task.title || '';
    }
    const qualityEl = row.querySelector('.ig-dl-progress-q');
    if (qualityEl && qualityEl.textContent !== snap.quality) qualityEl.textContent = snap.quality;
    const phaseEl = row.querySelector('.ig-dl-job-phase');
    const phase = taskStatusLabel(task);
    if (phaseEl && phaseEl.textContent !== phase) phaseEl.textContent = phase;
    const pctEl = row.querySelector('.ig-dl-job-pct');
    if (pctEl) {
      const next = snap.known ? snap.pct + '%' : '';
      if (pctEl.textContent !== next) pctEl.textContent = next;
      pctEl.classList.toggle('hidden', !snap.known);
    }
    const sub = row.querySelector('.ig-dl-progress-sub');
    if (sub) {
      if (sub.textContent !== snap.subText) sub.textContent = snap.subText;
      sub.classList.toggle('hidden', !snap.subText);
      if (task.filename) sub.title = task.filename;
    }
    const bar = row.querySelector('.ig-dl-progress-bar');
    if (bar) {
      bar.classList.toggle('indeterminate', !snap.known);
      bar.classList.toggle('paused', task.status === 'paused');
      const width = (snap.known ? snap.pct : 35) + '%';
      if (bar.style.width !== width) bar.style.width = width;
    }
    bindJobActions(row, task);
  }
  let jobRefreshEpoch = 0;
  function jobPanelShouldPoll() {
    if (document.hidden) return false;
    if (!shell.panel?.isOpen?.()) return false;
    return true;
  }
  async function refreshJobPanel() {
    if (!jobPanelEl || !jobListEl) return;
    if (!jobPanelShouldPoll()) {
      clearTimeout(jobWatchTimer);
      return;
    }
    const epoch = ++jobRefreshEpoch;
    const listed = await getTasks().catch(() => null);
    if (epoch !== jobRefreshEpoch || !listed) return;
    const scope = currentQueue();
    const active = (Array.isArray(listed) ? listed : []).filter((task) => ['resolving', 'waiting', 'downloading', 'paused'].includes(task.status) && taskQueue(task) === scope);
    const listedIds = new Set((Array.isArray(listed) ? listed : []).map((task) => task.id));
    [completionWatchIds, completedNoticeIds, failedNoticeIds].forEach((ids) => {
      [...ids].forEach((id) => { if (!listedIds.has(id)) ids.delete(id); });
    });
    active.forEach((task) => {
      // A retried task may fail again; its next terminal transition needs fresh feedback.
      completedNoticeIds.delete(task.id);
      failedNoticeIds.delete(task.id);
    });
    const scoped = (Array.isArray(listed) ? listed : []).filter((task) => taskQueue(task) === scope);
    const terminal = scoped.filter((task) =>
      ['completed', 'failed', 'cancelled'].includes(task.status)
      && (completionWatchIds.has(task.id) || shownJobIds.has(task.id)))
      .sort((left, right) => (right.updatedAt || 0) - (left.updatedAt || 0)).slice(0, 20);
    terminal.forEach((task) => completionWatchIds.add(task.id));
    const justFinished = terminal.filter((task) => task.status === 'completed' && !completedNoticeIds.has(task.id));
    if (justFinished.length) {
      setStatus(t('saved'), 'success');
      shell.noteSuccess?.().catch(() => {});
      justFinished.forEach((task) => completedNoticeIds.add(task.id));
    }
    const justFailed = terminal.find((task) => task.status === 'failed' && !failedNoticeIds.has(task.id));
    if (justFailed) {
      setStatus(justFailed.error || t('statusFailed'), 'error');
      failedNoticeIds.add(justFailed.id);
    }
    const current = active.find((task) => task.status === 'downloading')
      || active.find((task) => task.status === 'resolving')
      || active.find((task) => task.status === 'waiting')
      || active[0];
    // The inline panel is a single live progress slot, not task history.
    // Keep one actionable failure only when no pending task needs the slot.
    const visible = current || terminal.find((task) => task.status === 'failed');
    const tasks = visible ? [visible] : [];
    const shouldShow = tasks.length > 0;
    jobPanelEl.classList.toggle('hidden', !shouldShow);
    ui.classList.toggle('is-queue', shouldShow);
    if (!shouldShow) {
      jobListEl.replaceChildren();
      jobPanelEl.querySelector('.ig-dl-job-panel-queue')?.classList.add('hidden');
      jobPanelEl.querySelector('.ig-dl-job-more')?.classList.add('hidden');
      shownJobIds = new Set();
      clearTimeout(jobWatchTimer);
      return;
    }
    const more = jobPanelEl.querySelector('.ig-dl-job-more');
    if (more) {
      const extra = Math.max(0, active.length - (current ? 1 : 0));
      more.classList.toggle('hidden', extra < 1);
      more.textContent = extra ? t('queueMore', { count: active.length }) : '';
    }
    const queueActions = jobPanelEl.querySelector('.ig-dl-job-panel-queue');
    queueActions?.classList.toggle('hidden', active.length < 2);
    const pauseAllBtn = queueActions?.querySelector('[data-bulk="pause-all"], [data-bulk="resume-all"]');
    if (pauseAllBtn) {
      const runnable = active.some((task) => task.status === 'downloading' || task.status === 'waiting' || task.status === 'resolving');
      pauseAllBtn.dataset.bulk = runnable ? 'pause-all' : 'resume-all';
      pauseAllBtn.textContent = runnable ? t('pauseAll') : t('resumeAll');
    }
    shownJobIds = new Set([...active, ...terminal].map((task) => task.id));
    clearTimeout(jobWatchTimer);
    if (active.length && jobPanelShouldPoll()) {
      const downloading = active.some((task) => task.status === 'downloading' || task.status === 'resolving');
      jobWatchTimer = setTimeout(() => { refreshJobPanel().catch(() => {}); }, downloading ? 900 : 1600);
    }
    const keep = new Set(tasks.map((task) => task.id));
    [...jobListEl.children].forEach((row) => {
      if (!keep.has(row.dataset.jobId)) row.remove();
    });
    tasks.forEach((task) => {
      let row = jobListEl.querySelector('[data-job-id="' + CSS.escape(String(task.id)) + '"]');
      if (!row) {
        row = createJobRow(task);
        jobListEl.appendChild(row);
      } else {
        updateJobRow(row, task);
      }
    });
  }
  function coverMediaFrom(media) {
    const candidates = [...(media.imageCandidates || [])];
    if (media.posterUrl && !candidates.some((item) => item.url === media.posterUrl)) {
      candidates.unshift({ url: media.posterUrl, width: media.width || 0, height: media.height || 0, source: 'poster' });
    }
    return {
      ...media,
      type: 'image',
      originalMediaId: media.id || '',
      id: String(media.id || 'media') + '-cover',
      imageCandidates: candidates,
      videoCandidates: [],
      isCover: true
    };
  }
  function postMatchesRoute(post, route) {
    if (!post || !route) return false;
    if (route.kind === 'post' || route.kind === 'reel') {
      return Boolean(route.shortcode) && post.shortcode === route.shortcode;
    }
    if (route.kind === 'story') {
      if (route.username && post.author?.username
        && route.username.toLowerCase() !== String(post.author.username).toLowerCase()) return false;
      if (route.storyId) return Model.storyIdentityMatch(post, route.storyId);
      return false;
    }
    if (route.kind === 'highlight') {
      if (!route.highlightId && !route.storyId) return false;
      if (route.highlightId && post.highlightId && String(post.highlightId) !== String(route.highlightId)) return false;
      const target = route.storyId || route.highlightId;
      return Model.storyIdentityMatch(post, target)
        || (route.highlightId && String(post.highlightId || '') === String(route.highlightId));
    }
    if (route.kind === 'explore') return Boolean(post.shortcode && selectedMedia.size);
    if (route.kind === 'feed') return Boolean(post.shortcode && (viewedPost?.shortcode === post.shortcode || selectedMedia.size));
    if (route.kind === 'profile') return Boolean(post.shortcode);
    return false;
  }

  function currentPost() {
    const route = Model.routeFromUrl(location.href);
    if (route.kind === 'unsupported') return null;
    let post = null;
    if (route.kind === 'profile') post = viewedPost || null;
    else if (route.kind === 'feed' || route.kind === 'explore') post = viewedPost || snapshot.post || null;
    else if (route.kind === 'story' || route.kind === 'highlight') post = snapshot.post || null;
    else if (viewedPost?.shortcode && route.shortcode && viewedPost.shortcode === route.shortcode) post = viewedPost;
    else post = snapshot.post || null;
    if (!postMatchesRoute(post, route)) return null;
    if (!post?.media?.length) return post;
    // Normalize legacy cached duplicates as well as newly recognized media.
    const media = new Map();
    for (const item of post.media) {
      const key = item.type + ':' + item.index;
      media.set(key, Model.mergeMediaCandidates(media.get(key), item));
    }
    return media.size === post.media.length ? post : { ...post, media: [...media.values()] };
  }
  function pageType(post) {
    if (snapshot.kind === 'story' || post?.kind === 'story') return 'story';
    if (snapshot.kind === 'reel' || post?.kind === 'reel') return 'reel';
    if ((post?.media || []).length > 1 || post?.kind === 'carousel') return 'carousel';
    if (post?.media?.[0]?.type === 'video') return 'video';
    return 'image';
  }
  function pageTypeLabel(post) {
    return ({
      image: t('pageTypeImage'),
      video: t('pageTypeVideo'),
      carousel: t('pageTypeCarousel'),
      reel: t('pageTypeReel'),
      story: t('pageTypeStory')
    })[pageType(post)] || t('unsupportedPage');
  }
  function pickResource(media) {
    if (!media) return null;
    if (media.type === 'video') return Model.pickBest(media.videoCandidates, 'video');
    const sorted = Model.sortImageCandidates(media.imageCandidates || []);
    if (prefs.imageQuality === 'display') return sorted.find((item) => item.source === 'dom' || item.source === 'srcset') || sorted[0] || null;
    return Model.pickBest(sorted, 'image');
  }
  function mediaExt(media, resource) {
    if (media?.type === 'video') return 'mp4';
    const url = String(resource?.url || media?.posterUrl || '');
    const match = url.match(/\.(jpe?g|png|webp|heic)(?:$|\?)/i);
    return match ? match[1].toLowerCase().replace('jpeg', 'jpg') : 'jpg';
  }
  let filenameSave = Promise.resolve();

  async function taskFilename(post, media, resource) {
    await shell.settings?.ready;
    await filenameSave.catch(() => {});
    const format = mediaExt(media, resource);
    const quality = resource?.width && resource?.height ? (resource.width + 'x' + resource.height) : '';
    const rawPublish = post?.publishTime ? String(post.publishTime).slice(0, 10) : '';
    const publishDate = /^\d{4}-\d{2}-\d{2}$/.test(rawPublish) ? rawPublish : 'unknown-date';
    const meta = {
      title: post?.title || t('instagramPostFallback', { id: post?.shortcode || post?.id || '' }),
      author: post?.author?.username || post?.author?.displayName || 'Instagram',
      id: post?.shortcode || post?.id || '',
      shortcode: post?.shortcode || '',
      mediaId: media?.originalMediaId || media?.id || '',
      index: media?.index || 1,
      quality: quality || t('highestAvailable'),
      type: post?.kind || media?.type || '',
      year: publishDate === 'unknown-date' ? 'unknown-date' : publishDate.slice(0, 4),
      month: publishDate === 'unknown-date' ? 'unknown-date' : publishDate.slice(0, 7),
      views: post?.views == null ? '' : post.views,
      likes: post?.likes == null ? '' : post.likes,
      comments: post?.comments == null ? '' : post.comments,
      date: publishDate,
      publishDate,
      downloadDate: new Date().toISOString().slice(0, 10)
    };
    // Prefs (SETTINGS_UPDATE) are the single source of truth; shell mirror is display-only (FIX-008).
    const template = prefs.filenameTemplate
      || shell.settings?.current?.()?.filenameTemplate
      || DEFAULT_PREFS.filenameTemplate;
    let name = DownloaderKit.settings?.filename?.(template, meta, format)
      || shell.settings?.filename?.(meta, format)
      || (meta.title + '.' + format);
    return Model.postDownloadFilename(prefs, post, name, media?.index || 1, template);
  }
  function downloadKey(post, media) {
    return Model.downloadKey(post?.id || post?.shortcode, media);
  }
  async function completedKeys() {
    const history = await getHistory().catch(() => []);
    const scope = activeScopeKey;
    return new Set(history.filter((item) => item.status === 'completed' && (!scope || item.scopeKey === scope)).map((item) => item.downloadKey || Model.downloadKey(item.postId, item)));
  }
  async function enqueueAsZip(post, items) {
    if (!DownloaderKit.zipStore?.toBlob) return null;
    if (items.length > 100) {
      setStatus(t('zipTooMany') || 'ZIP supports at most 100 files; split the selection.', 'warn');
      return { added: 0 };
    }
    zipRun.cancel = false;
    setStatus((t('zipBuilding') || 'Building ZIP…') + ' · ~9MiB', 'info');
    const files = [];
    const missing = [];
    let failed = 0;
    let used = 0;
    const zipBudget = Math.floor((12 * 1024 * 1024 - 64) * 3 / 4);
    for (const media of items) {
      if (zipRun.cancel) break;
      const resource = pickResource(media);
      if (!resource?.url) { failed += 1; missing.push(media.id || media.index || ''); continue; }
      try {
        const response = await fetch(resource.url, { credentials: 'include', cache: 'no-store' });
        if (!response.ok) { failed += 1; missing.push(media.id || media.index || ''); continue; }
        const buffer = await response.arrayBuffer();
        if (used + buffer.byteLength > zipBudget) {
          setStatus(t('zipTooLarge') || 'ZIP exceeds the about 9MiB local limit. Nothing was saved.', 'warn');
          return { added: 0, failed: failed + 1, missing };
        }
        used += buffer.byteLength;
        const name = await taskFilename(post, media, resource);
        const leaf = name.replace(/^.*\//, '');
        const unique = files.some((file) => file.name === leaf) ? (files.length + 1 + '-' + leaf) : leaf;
        files.push({ name: unique, data: buffer });
      } catch (_) {
        failed += 1;
        missing.push(media.id || media.index || '');
      }
    }
    if (zipRun.cancel) {
      setStatus(t('wbBatchStopped') || 'ZIP cancelled. No archive was saved.', 'warn');
      return { added: 0, failed, missing };
    }
    if (!files.length) {
      setStatus(t('noResource'), 'warn');
      return { added: 0 };
    }
    if (failed && !confirm((t('zipPartialConfirm') || 'Some items failed. Pack successful files only?'))) {
      return { added: 0, failed };
    }
    try {
      const blob = DownloaderKit.zipStore.toBlob(files);
      // data URL expands ~4/3; background hard-rejects above 12MiB encoded chars (FIX-007).
      const maxBlob = Math.floor((12 * 1024 * 1024 - 64) * 3 / 4);
      if (blob.size > maxBlob) {
        setStatus(t('zipTooLarge') || 'ZIP exceeds size limit; use ordinary download.', 'warn');
        return { added: 0, failed };
      }
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(reader.error || new Error('read failed'));
        reader.readAsDataURL(blob);
      });
      if (dataUrl.length > 12 * 1024 * 1024) {
        setStatus(t('zipTooLarge') || 'ZIP exceeds size limit; use ordinary download.', 'warn');
        return { added: 0, failed };
      }
      const filename = Model.folderPrefix(prefs, post)
        + (post.shortcode || post.id || 'instagram') + '.zip';
      const saved = await send('INSTAGRAM_DL_SAVE_FILE', {
        dataUrl,
        filename,
        saveAs: prefs.downloadLocation === 'ask',
        track: true,
        type: 'zip',
        outputVariant: 'zip',
        shortcode: post.shortcode || '',
        postId: post.id || post.shortcode || '',
        author: post.author?.username || '',
        title: post.title || post.shortcode || 'instagram',
        pageUrl: post.pageUrl || location.href,
        scopeKey: activeScopeKey || '',
        downloadKey: (post.shortcode || post.id || 'zip') + ':zip',
        recordHistory: prefs.recordHistory !== false
      });
      if (!saved?.ok) throw new Error(saved?.error || t('zipFailed') || 'ZIP failed');
      setStatus((t('zipReady') || 'ZIP ready') + ' · ' + files.length, 'info');
      return { added: 1, failed };
    } catch (error) {
      setStatus(error?.message || t('zipFailed') || 'ZIP failed', 'warn');
      return { added: 0, failed };
    }
  }

  async function convertImageResource(url, format) {
    const mime = format === 'png' ? 'image/png' : (format === 'webp' ? 'image/webp' : 'image/jpeg');
    const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
    if (!response.ok) throw new Error('image fetch ' + response.status);
    const blob = await response.blob();
    if (!/^image\//i.test(blob.type) && blob.size < 32) throw new Error('not an image');
    const bitmap = await createImageBitmap(blob);
    try {
      if (bitmap.width * bitmap.height > 16000000 || bitmap.width > 8192 || bitmap.height > 8192) {
        throw new Error('image too large');
      }
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('canvas unavailable');
      if (format === 'jpeg') {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, bitmap.width, bitmap.height);
      }
      ctx.drawImage(bitmap, 0, 0);
      const out = await new Promise((resolve, reject) => {
        canvas.toBlob((result) => result ? resolve(result) : reject(new Error('encode failed')), mime, 0.92);
      });
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(reader.error || new Error('read failed'));
        reader.readAsDataURL(out);
      });
      if (dataUrl.length > 12 * 1024 * 1024) throw new Error('converted image too large');
      return { dataUrl, width: bitmap.width, height: bitmap.height };
    } finally {
      bitmap.close?.();
    }
  }

  async function maybeExtractAudio(post, media, resource) {
    if (prefs.extractAudio !== true || media?.type !== 'video' || !resource?.url) return;
    if (!DownloaderKit.mp4Audio?.extractAudioM4a) {
      setStatus(t('audioExtractFailed') || 'Audio extract is unavailable in this build.', 'warn');
      return;
    }
    try {
      const response = await fetch(resource.url, { credentials: 'include', cache: 'no-store' });
      if (!response.ok) throw new Error('fetch ' + response.status);
      const buffer = await response.arrayBuffer();
      const extracted = DownloaderKit.mp4Audio.extractAudioM4a(buffer);
      if (!extracted?.ok) {
        const reason = extracted?.errorCode === 'no_audio'
          ? (t('audioNoTrack') || 'No audio track')
          : (extracted?.errorCode || 'unsupported');
        setStatus((t('audioExtractFailed') || 'Audio extract failed') + ': ' + reason, 'warn');
        return;
      }
      let binary = '';
      const bytes = extracted.bytes;
      for (let offset = 0; offset < bytes.length; offset += 0x2000) {
        binary += String.fromCharCode.apply(null, bytes.subarray(offset, offset + 0x2000));
      }
      const dataUrl = 'data:audio/mp4;base64,' + btoa(binary);
      if (dataUrl.length > 12 * 1024 * 1024) throw new Error('too large');
      const leaf = String(await taskFilename(post, media, resource) || 'audio.mp4').replace(/^.*\//, '').replace(/\.[a-z0-9]{1,8}$/i, '') + '.m4a';
      const saved = await send('INSTAGRAM_DL_SAVE_FILE', {
        dataUrl,
        filename: Model.folderPrefix(prefs, post) + leaf,
        saveAs: prefs.downloadLocation === 'ask',
        track: true,
        outputVariant: 'm4a',
        shortcode: post.shortcode || '',
        postId: post.id || post.shortcode || '',
        mediaId: media.id || '',
        author: post.author?.username || '',
        title: post.title || '',
        pageUrl: post.pageUrl || location.href,
        scopeKey: activeScopeKey || '',
        downloadKey: downloadKey(post, media) + ':m4a',
        recordHistory: prefs.recordHistory !== false
      });
      if (!saved?.ok) throw new Error(saved?.error || 'save failed');
      setStatus(t('audioExtracted') || 'Audio saved as M4A. The video file is unchanged.', 'info');
    } catch (error) {
      setStatus((t('audioExtractFailed') || 'Audio extract failed') + ' ' + (error?.message || ''), 'warn');
    }
  }

  async function enqueueMedia(post, items, options) {
    const opts = options || {};
    if ((opts.queue || 'current') === 'current') {
      const route = Model.routeFromUrl(location.href);
      if ((route.kind === 'post' || route.kind === 'reel' || route.kind === 'story' || route.kind === 'highlight') && !postMatchesRoute(post, route)) {
        setStatus(t('noResource'), 'warn');
        return { added: 0 };
      }
    }
    if (prefs.zipPackaging === true && items.length > 1 && opts.zip !== false) {
      return enqueueAsZip(post, items);
    }
    const convert = ['jpeg', 'png', 'webp'].includes(prefs.imageConvert) ? prefs.imageConvert : '';
    const tasks = [];
    let converted = 0;
    for (const media of items) {
      const resource = pickResource(media);
      if (!resource?.url) continue;
      if (media.type === 'video') await maybeExtractAudio(post, media, resource);
      if (convert && media.type !== 'video' && media.type !== 'cover') {
        try {
          const image = await convertImageResource(resource.url, convert);
          const filename = (await taskFilename(post, media, resource)).replace(/\.[a-z0-9]{1,8}$/i, '') + '.' + (convert === 'jpeg' ? 'jpg' : convert);
          const saved = await send('INSTAGRAM_DL_SAVE_FILE', {
            dataUrl: image.dataUrl,
            filename: Model.folderPrefix(prefs, post) + filename.replace(/^.*\//, ''),
            saveAs: prefs.downloadLocation === 'ask',
            track: true,
            outputVariant: convert,
            shortcode: post.shortcode || '',
            postId: post.id || post.shortcode || '',
            mediaId: media.id || '',
            index: media.index || 1,
            author: post.author?.username || '',
            title: post.title || '',
            pageUrl: post.pageUrl || location.href,
            scopeKey: opts.scopeKey || activeScopeKey || '',
            downloadKey: downloadKey(post, media) + ':' + convert,
            recordHistory: prefs.recordHistory !== false,
            plannedMediaIds: items.map((item) => String(item.id || '')).filter(Boolean)
          });
          if (!saved?.ok) throw new Error(saved?.error || 'convert failed');
          converted += 1;
          if (prefs.keepOriginalImages === false) continue;
        } catch (error) {
          setStatus((t('imageConvertFailed') || 'Image convert failed; downloading original.') + ' ' + (error?.message || ''), 'warn');
        }
      }
      const key = downloadKey(post, media);
      tasks.push({
        id: 'ig-' + key + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
        postId: post.id || post.shortcode,
        shortcode: post.shortcode || '',
        mediaId: media.id,
        index: media.index,
        totalCount: post.media?.length || 1,
        mediaType: media.type,
        type: media.type,
        author: post.author?.username || '',
        creatorId: post.author?.id || '',
        title: post.title,
        publishTime: post.publishTime || '',
        pageUrl: post.pageUrl || location.href,
        url: resource.url,
        backupUrls: resource.backupUrls || [],
        quality: resource.width && resource.height ? (resource.width + 'x' + resource.height) : t('highestAvailable'),
        format: mediaExt(media, resource),
        filename: await taskFilename(post, media, resource),
        coverUrl: media.posterUrl || '',
        width: resource.width || media.width || 0,
        height: resource.height || media.height || 0,
        caption: post.caption || post.title || '',
        saveMetadata: opts.saveMetadata === true || (opts.saveMetadata !== false && prefs.saveMetadata === true),
        backupMeta: (resource.backupUrls || []).map((url, i) => ({
          url,
          width: resource.backupWidths?.[i] || 0,
          height: resource.backupHeights?.[i] || 0
        })),
        downloadKey: key,
        outputVariant: 'original',
        plannedMediaIds: items.map((item) => String(item.id || '')).filter(Boolean),
        scopeKey: opts.scopeKey || (opts.queue === 'creator' ? creatorScopeKey() : (activeScopeKey || 'legacy')),
        batchId: opts.batchId || '',
        clientRequestId: opts.clientRequestId || '',
        queue: opts.queue || 'current',
        recordHistory: prefs.recordHistory,
        saveAs: prefs.downloadLocation === 'ask',
        validateMedia: prefs.validateMedia === true && media.type === 'video',
        forceDuplicate: opts.forceDuplicate === true || opts.queue !== 'creator' || prefs.skipDownloaded === false
      });
    }
    if (!tasks.length) {
      if (converted) {
        setStatus((t('imageConverted') || 'Image converted') + ' · ' + converted, 'info');
        return { added: converted };
      }
      setStatus(t('noResource'), 'warn');
      return { added: 0 };
    }
    const result = await send('INSTAGRAM_DL_QUEUE_ADD', {
      tasks,
      batchId: opts.batchId || '',
      clientRequestId: opts.clientRequestId || ''
    });
    const notes = [];
    if (result.added) notes.push(t('addedTasks', { count: result.added }));
    if (result.duplicateCount) notes.push(t('alreadyQueued'));
    if (result.invalidCount) notes.push(t('invalidDownloadCount', { count: result.invalidCount }));
    setStatus(notes.join(' · ') || t('noNewTasks'), result.added ? 'info' : 'warn');
    const submitted = new Set(tasks.map((task) => task.id));
    (result.tasks || []).filter((task) => submitted.has(task.id)).forEach((task) => completionWatchIds.add(task.id));
    refreshJobPanel().catch(() => {});
    renderView();
    return result;
  }

  function syncTabs() {
    const isProfile = snapshot.kind === 'profile' && !viewedPost;
    const hasCreator = Boolean(viewedPost) || isProfile || Boolean(snapshot.creator?.username || snapshot.post?.author?.username);
    tabsEl.classList.toggle('hidden', isProfile || !hasCreator);
    if (!hasCreator && activeMode === 'creator') activeMode = 'current';
    if (isProfile && activeMode !== 'current' && activeMode !== 'creator') activeMode = 'creator';
    tabsEl.querySelectorAll('[data-mode]').forEach((button) => {
      const active = button.dataset.mode === activeMode;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
    });
    currentBody.classList.toggle('hidden', activeMode !== 'current');
    creatorBody.classList.toggle('hidden', activeMode !== 'creator');
  }

  function previewUrls(media) {
    const images = [...(media?.imageCandidates || [])].sort((a, b) => (a.width || 0) - (b.width || 0));
    const preferred = images.filter((item) => (item.width || 0) >= 300);
    return [...new Set([...preferred, ...images].map((item) => Model.httpsUrl(item.url)).concat(Model.httpsUrl(media?.posterUrl || '')).filter(Boolean))];
  }
  function setMediaPreview(img, media, failed) {
    const urls = previewUrls(media);
    let index = 0;
    img.removeAttribute('referrerpolicy');
    img.addEventListener('error', () => {
      index += 1;
      if (index < urls.length) img.src = urls[index];
      else { img.remove(); failed?.(); }
    });
    if (urls.length) img.src = urls[0];
    else { img.remove(); failed?.(); }
  }
  function coverUrl(post, media) {
    return previewUrls(media)[0] || Model.httpsUrl(post?.author?.avatar || '');
  }

  function originalPostUrl(post) {
    const stored = Model.httpsUrl(post?.pageUrl || '');
    if (stored) {
      try {
        const url = new URL(stored);
        if (!url.username && !url.password && !url.port && /^(?:www\.)?instagram\.com$/i.test(url.hostname)
          && /^\/(?:p|reels?|stories)\//.test(url.pathname)) return url.href;
      } catch (_) {}
    }
    const current = Model.routeFromUrl(location.href);
    const shortcode = post?.shortcode || current.shortcode || '';
    if (!/^[a-zA-Z0-9_-]+$/.test(shortcode)) return '';
    return 'https://www.instagram.com/' + (post?.kind === 'reel' || current.kind === 'reel' ? 'reel' : 'p') + '/' + shortcode + '/';
  }

  async function retryPostRecognition(post) {
    if (viewedPost && viewedPostArticle) return openFeedPost(viewedPostArticle, originalPostUrl(post) || location.href);
    const current = Model.routeFromUrl(location.href);
    const pageUrl = originalPostUrl(post) || location.href;
    const shortcode = post?.shortcode || current.shortcode || '';
    const epoch = requestResolve([{ pageUrl, shortcode, kind: post?.kind || current.kind }]);
    setStatus(t('recognitionRetrying'), 'info');
    await waitForResolve(epoch, 1);
    window.postMessage({ source: CONTENT_SOURCE, type: 'GET_SNAPSHOT' }, location.origin);
  }

  function openOriginalPost(post) {
    const url = originalPostUrl(post);
    if (url && url !== location.href) location.assign(url);
    else window.postMessage({ source: CONTENT_SOURCE, type: 'GET_SNAPSHOT' }, location.origin);
  }

  function addRecoveryActions(parent, post, disabled) {
    const actions = node(parent, 'div', 'ig-recovery-actions');
    const retry = button(actions, t('rescan'), 'ig-mini-button', () => retryPostRecognition(post));
    retry.disabled = Boolean(disabled);
    const originalUrl = originalPostUrl(post);
    if (originalUrl && originalUrl !== location.href) {
      button(actions, t('openOriginalPost'), 'ig-mini-button', () => openOriginalPost(post));
    }
  }

  function renderCurrent() {
    currentBody.replaceChildren();
    currentBody.classList.remove('has-selection-actions');
    const post = currentPost();
    if (snapshot.kind === 'profile' && !viewedPost) {
      node(currentBody, 'p', 'ig-empty-inline', t('creatorPageDetail'));
      button(currentBody, t('profileBatch'), 'ig-dl-btn', () => { activeMode = 'creator'; syncTabs(); renderView(); });
      return;
    }
    const loadedStories = Array.isArray(snapshot.stories) ? snapshot.stories : [];
    if ((snapshot.kind === 'story' || snapshot.kind === 'highlight') && loadedStories.length && !post?.media?.length) {
      node(currentBody, 'p', 'ig-dl-video-title', snapshot.kind === 'highlight' ? (t('pageTypeHighlight') || 'Highlight') : (t('pageTypeStory') || 'Story'));
      node(currentBody, 'p', 'ig-empty-inline', snapshot.reason === 'needsSelection'
        ? (t('highlightPickItem') || 'Select the visible highlight item. The group id is not a media file.')
        : (t('noCurrentPost') || 'No confirmed item on this page.'));
      loadedStories.forEach((item, index) => {
        const row = node(currentBody, 'article', 'ig-creator-item');
        node(row, 'span', 'ig-muted', String(index + 1));
        node(row, 'span', '', item.title || item.author?.username || (snapshot.kind === 'highlight' ? 'Highlight' : 'Story'));
        button(row, t('downloadSelected'), 'ig-mini-button', () => enqueueMedia(item, item.media || []));
      });
      return;
    }
    if (!post?.media?.length) {
      const path = location.pathname;
      const key = path === '/' ? 'pageHome' : path.startsWith('/direct') ? 'pageMessages'
        : path.startsWith('/accounts') ? 'pageSettings' : path.includes('/search') ? 'pageSearch'
        : path.startsWith('/explore') ? 'pageExplore' : path === '/reels/' || path === '/reels' ? 'pageReels'
        : snapshot.kind === 'profile' ? 'creator' : ['post', 'reel', 'story'].includes(snapshot.kind) ? 'pageType' + ({ post: 'Image', reel: 'Reel', story: 'Story' }[snapshot.kind]) : 'pageOther';
      node(currentBody, 'p', 'ig-dl-video-title', t('currentPage') + ' ' + t(key));
      node(currentBody, 'p', 'ig-empty-inline', t('noCurrentPost'));
      node(currentBody, 'p', 'ig-muted', t('waitPostDetail'));
      if (['post', 'reel', 'story'].includes(snapshot.kind)) addRecoveryActions(currentBody, post, viewedPostLoading);
      return;
    }
    const selectionPost = post.shortcode || post.id || post.pageUrl;
    if (post.media.length > 1 && mediaSelectionPost !== selectionPost) {
      mediaSelectionPost = selectionPost;
      selectedMedia = new Set(post.media.map((item) => downloadKey(post, item)));
    }
    const carousel = post.media.length > 1;
    if (carousel) currentBody.classList.add('has-selection-actions');
    const card = node(currentBody, 'div', 'ig-dl-video-card');
    const coverCol = node(card, 'div', 'ig-dl-cover-column');
    const wrap = node(coverCol, 'div', 'ig-dl-cover-wrap');
    if (pageType(post) === 'reel' || pageType(post) === 'story') wrap.classList.add('is-reel');
    const img = node(wrap, 'img', 'ig-dl-cover');
    img.referrerPolicy = 'no-referrer';
    const first = post.media[0];
    const poster = coverUrl(post, first);
    setMediaPreview(img, first, () => node(wrap, 'div', 'ig-dl-cover-ph'));
    if (first?.type === 'video' && (first.posterUrl || first.imageCandidates?.length)) {
      button(coverCol, t('downloadCover'), 'ig-dl-cover-download', () => enqueueMedia(post, [coverMediaFrom(first)]));
    }
    const side = node(card, 'div', 'ig-dl-video-side');
    node(side, 'div', 'ig-dl-video-title', post.title || t('instagramPost'));
    const authorLine = node(side, 'div', 'ig-dl-video-author');
    const authors = post.authors?.length ? post.authors : [post.author];
    authors.forEach((author) => {
      const authorName = String(author?.username || '').replace(/^@/, '').trim();
      if (!authorName) return;
      const authorLink = node(authorLine, 'a', 'ig-dl-author-link', '@' + authorName);
      authorLink.href = 'https://www.instagram.com/' + encodeURIComponent(authorName) + '/';
      authorLink.title = author.displayName || authorName;
    });
    node(side, 'div', 'ig-dl-video-sub', [pageTypeLabel(post), post.shortcode, t('mediaCount', { count: post.media.length })].filter(Boolean).join(' · '));

    if (post.media.length === 1) {
      const media = post.media[0];
      const resource = pickResource(media);
      if (!resource?.url) {
        node(currentBody, 'p', 'ig-resource-unavailable', t(viewedPostLoading ? 'feedResolving' : 'noResource'));
        node(currentBody, 'p', 'ig-recovery-hint', t('resourceRecoveryHint'));
        addRecoveryActions(currentBody, post, viewedPostLoading);
      } else {
        const previewName = node(currentBody, 'p', 'ig-dl-filename-preview', t('filenameLoading'));
        taskFilename(post, media, resource).then((name) => { previewName.textContent = t('saveAs') + name; }).catch(() => {});
        if (media.type === 'video') button(currentBody, t('downloadVideo'), 'ig-dl-btn ig-dl-start', () => enqueueMedia(post, [media]));
        else button(currentBody, t('downloadImage'), 'ig-dl-btn ig-dl-start', () => enqueueMedia(post, [media]));
      }
    } else {
      const tools = node(currentBody, 'div', 'ig-list-toolbar ig-carousel-toolbar');
      const allSelected = () => post.media.every(item => selectedMedia.has(downloadKey(post, item)));
      const toggleSelection = button(tools, t(allSelected() ? 'clearShort' : 'selectAllShort'), 'ig-mini-button', () => {
        selectedMedia = new Set(allSelected() ? [] : post.media.map(item => downloadKey(post, item)));
        renderCurrent();
      });
      const clearSelection = button(tools, t('clearSelection'), 'ig-mini-button ig-clear-selection', () => {
        selectedMedia.clear();
        renderCurrent();
      });
      clearSelection.disabled = selectedMedia.size === 0;
      if (!post.media.some((media) => pickResource(media)?.url)) {
        node(currentBody, 'p', 'ig-resource-unavailable', t(viewedPostLoading ? 'feedResolving' : 'noResource'));
        node(currentBody, 'p', 'ig-recovery-hint', t('resourceRecoveryHint'));
        addRecoveryActions(currentBody, post, viewedPostLoading);
      }
      const grid = node(currentBody, 'div', 'ig-media-grid');
      post.media.forEach((media) => {
        const key = downloadKey(post, media);
        const row = node(grid, 'label', 'ig-media-item');
        const check = node(row, 'input', 'ig-checkbox');
        check.type = 'checkbox';
        check.checked = selectedMedia.has(key);
        check.addEventListener('change', () => {
          if (check.checked) selectedMedia.add(key);
          else selectedMedia.delete(key);
          bar.textContent = t('selectedOf', { selected: selectedMedia.size, total: post.media.length });
          toggleSelection.textContent = t(allSelected() ? 'clearShort' : 'selectAllShort');
          clearSelection.disabled = selectedMedia.size === 0;
          download.disabled = selectedMedia.size === 0;
        });
        const thumb = node(row, 'img', 'ig-media-thumb');
        setMediaPreview(thumb, media, () => node(row, 'span', 'ig-media-thumb ig-dl-cover-ph')); 
        node(row, 'span', 'ig-media-meta', (media.index + ' / ' + post.media.length) + ' · ' + (media.type === 'video' ? t('pageTypeVideo') : t('pageTypeImage')) + (media.width ? ' · ' + media.width + 'x' + media.height : ''));
      });
      const actions = node(currentBody, 'div', 'ig-dl-selection-actions');
      const bar = node(actions, 'div', 'ig-dl-filename-preview ig-dl-selection-count', t('selectedOf', { selected: selectedMedia.size, total: post.media.length }));
      const download = button(actions, t('downloadSelected'), 'ig-dl-btn ig-dl-start', () => {
        const items = post.media.filter((item) => selectedMedia.has(downloadKey(post, item)));
        return enqueueMedia(post, items);
      });
      download.disabled = selectedMedia.size === 0;
    }

    if ((snapshot.kind === 'story' || snapshot.kind === 'highlight') && loadedStories.length > 1) {
      node(currentBody, 'p', 'ig-muted', t('loadedStories') + ' · ' + loadedStories.length);
      loadedStories.forEach((item, index) => {
        const row = node(currentBody, 'article', 'ig-creator-item');
        node(row, 'span', 'ig-muted', String(index + 1));
        node(row, 'span', '', item.title || item.author?.username || t('pageTypeStory'));
        button(row, t('downloadSelected'), 'ig-mini-button', () => enqueueMedia(item, item.media || []));
      });
    }
  }

  function mergeCreatorPosts(list, target = creatorPosts) {
    (Array.isArray(list) ? list : []).forEach((post) => {
      const key = post.shortcode || post.id;
      if (!key) return;
      const cached = resourceCache.get(key);
      if (cached && Date.now() - cached.resolvedAt < RESOURCE_TTL) post = { ...post, ...cached };
      const previous = target.get(key);
      const previousMedia = Array.isArray(previous?.media) ? previous.media : [];
      const incomingMedia = Array.isArray(post.media) ? post.media : [];
      const media = incomingMedia.map((item) => {
        const existing = previousMedia.find((candidate) => candidate.id === item.id || candidate.index === item.index) || {};
        const hasResource = Boolean(item.imageCandidates?.length || item.videoCandidates?.length);
        return {
          ...existing,
          ...item,
          originalMediaId: item.originalMediaId || existing.originalMediaId,
          type: hasResource ? item.type : (existing.type || item.type),
          posterUrl: item.posterUrl || existing.posterUrl || '',
          imageCandidates: Model.sortImageCandidates([...(item.imageCandidates || []), ...(existing.imageCandidates || [])]),
          videoCandidates: Model.sortVideoCandidates([...(item.videoCandidates || []), ...(existing.videoCandidates || [])])
        };
      });
      previousMedia.forEach((item) => {
        if (!media.some((candidate) => candidate.id === item.id || candidate.index === item.index)) media.push(item);
      });
      const fallbackTitle = !post.title || post.title === key || /^Instagram Post\s/i.test(post.title);
      const title = fallbackTitle && previous?.title ? previous.title : (post.title || key);
      target.set(key, {
        ...previous,
        ...post,
        views: post.views ?? previous?.views,
        likes: post.likes ?? previous?.likes,
        comments: post.comments ?? previous?.comments,
        id: post.id === key && previous?.id ? previous.id : post.id,
        kind: incomingMedia.some((item) => item.imageCandidates?.length || item.videoCandidates?.length)
          ? post.kind : (previous?.kind || post.kind),
        title,
        pageUrl: post.pageUrl || previous?.pageUrl || '',
        author: { ...(previous?.author || {}), ...(post.author || {}) },
        authors: [...(post.authors || []), ...(previous?.authors || [])].filter((author, index, list) =>
          author?.username && list.findIndex((other) => other?.username?.toLowerCase() === author.username.toLowerCase()) === index),
        media
      });
    });
    while (target.size > 1000) {
      const oldest = target.keys().next().value;
      target.delete(oldest);
      for (const ids of creatorCategories.values()) ids.delete(oldest);
    }
  }

  function creatorPostRoute(url) {
    const match = url.pathname.match(/(?:^|\/)(p|reels?)\/([^/?#]+)/i);
    if (!match) return null;
    return { kind: /^reel/i.test(match[1]) ? 'reel' : 'post', shortcode: decodeURIComponent(match[2]) };
  }

  function creatorPostCard(link) {
    let card = link;
    let parent = link.parentElement;
    for (let index = 0; index < 8 && parent; index += 1) {
      const links = parent.querySelectorAll('a[href*="/p/"], a[href*="/reel/"], a[href*="/reels/"]');
      if (links.length > 1) break;
      card = parent;
      parent = parent.parentElement;
    }
    return card;
  }

  function imageFromNode(element) {
    if (!element) return '';
    const image = element.matches?.('img') ? element : element.querySelector?.('img');
    const srcset = image?.getAttribute('srcset') || '';
    const candidates = srcset.split(',').map((item) => item.trim().split(/\s+/)[0]).filter(Boolean);
    const direct = image?.currentSrc || image?.src || candidates[candidates.length - 1] || '';
    if (direct) return Model.httpsUrl(direct);
    const styled = [element, ...element.querySelectorAll?.('[style*="background-image"]') || []];
    for (const item of styled) {
      const value = item.style?.backgroundImage || getComputedStyle(item).backgroundImage || '';
      const match = value.match(/^url\(["']?(.*?)["']?\)$/i);
      if (match?.[1]) return Model.httpsUrl(match[1]);
    }
    return '';
  }

  function creatorPostTitle(link, card, image, shortcode) {
    const candidates = [link.getAttribute('aria-label'), link.getAttribute('title'), image?.alt];
    for (const candidate of candidates) {
      const value = String(candidate || '').trim();
      if (value && value.length <= 500 && !/^instagram post\b/i.test(value)) return value;
    }
    return t('instagramPostFallback', { id: shortcode });
  }

  function scanDomCreatorPosts() {
    if (Model.routeFromUrl(location.href).kind !== 'profile') return;
    const username = snapshot.creator?.username || Model.routeFromUrl(location.href).username || '';
    const posts = [];
    const seen = new Set();
    const category = creatorCategory();
    if (!creatorCategories.has(category)) creatorCategories.set(category, new Set());
    const ids = creatorCategories.get(category);
    for (const link of document.querySelectorAll('main a[href*="/p/"], main a[href*="/reel/"], main a[href*="/reels/"]')) {
      if (seen.size >= 300) break;
      if (link.closest('#instagram-dl-root')) continue;
      let url;
      try { url = new URL(link.href, location.href); } catch (_) { continue; }
      if (url.hostname !== location.hostname) continue;
      const route = creatorPostRoute(url);
      if (!route?.shortcode || seen.has(route.shortcode)) continue;
      seen.add(route.shortcode);
      ids.add(route.shortcode);
      if (creatorPosts.get(route.shortcode)?.media?.[0]?.posterUrl) continue;
      const card = creatorPostCard(link);
      const image = link.querySelector('img') || card.querySelector('img');
      const posterUrl = imageFromNode(link) || imageFromNode(card);
      const title = creatorPostTitle(link, card, image, route.shortcode);
      const pageUrl = 'https://www.instagram.com/' + (route.kind === 'reel' ? 'reel' : 'p') + '/' + route.shortcode + '/';
      posts.push({ id: route.shortcode, shortcode: route.shortcode, pageUrl,
        title, kind: route.kind === 'reel' ? 'reel' : 'image', author: { username },
        media: [{ id: route.shortcode + '-1', index: 1, type: route.kind === 'reel' ? 'video' : 'image', posterUrl,
          imageCandidates: [], videoCandidates: [] }] });
    }
    mergeCreatorPosts(posts);
  }

  function creatorReady(post) {
    return !post.isPartial && (!post.resolvedAt || Date.now() - post.resolvedAt < RESOURCE_TTL) && Boolean(post.media?.length) && (!post.expectedMediaCount || post.media.length >= post.expectedMediaCount) && post.media.every((item) => Boolean(pickResource(item)?.url));
  }

  function creatorResolveState(post) {
    if (creatorReady(post)) return 'ready';
    if (post?.resolveFailed) return 'failed';
    return 'pending';
  }

  async function creatorCompletedKeySet(force) {
    if (!force && Date.now() - creatorCompletedCache.at < 5000) return creatorCompletedCache.keys;
    const historyKeys = await completedKeys().catch(() => new Set());
    const mediaKeys = [];
    for (const post of categoryPosts()) {
      for (const media of post.media || []) mediaKeys.push(downloadKey(post, media));
    }
    const found = [];
    for (let offset = 0; offset < mediaKeys.length; offset += 500) {
      const chunk = mediaKeys.slice(offset, offset + 500);
      const indexed = await send('INSTAGRAM_DL_INDEX_HAS', {
        scopeKey: creatorScopeKey(),
        keys: chunk
      }).catch(() => ({ keys: [] }));
      found.push(...((indexed && indexed.keys) || []));
    }
    const keys = new Set([...(historyKeys || []), ...found]);
    creatorCompletedCache = { at: Date.now(), keys };
    return keys;
  }

  function creatorDownloadState(post, doneKeys) {
    const media = Array.isArray(post?.media) ? post.media : [];
    if (!media.length || post.isPartial || !post.expectedMediaCount) {
      if (!media.length) return 'unknown';
    }
    const keys = media.map((item) => downloadKey(post, item));
    const completed = keys.filter((key) => doneKeys.has(key)).length;
    if (!completed) return 'new';
    if (completed >= keys.length && (!post.expectedMediaCount || keys.length >= post.expectedMediaCount)) return 'done';
    return 'partial';
  }

  function filteredCreatorPosts(doneKeys) {
    const query = String(creatorFilter.query || '').trim().toLowerCase();
    const from = creatorFilter.timeFrom ? Date.parse(creatorFilter.timeFrom) : 0;
    const to = creatorFilter.timeTo ? Date.parse(creatorFilter.timeTo + 'T23:59:59') : 0;
    const list = categoryPosts().filter((post) => {
      if (creatorFilter.type === 'image' && !(pageType(post) === 'image')) return false;
      if (creatorFilter.type === 'video' && !(pageType(post) === 'video')) return false;
      if (creatorFilter.type === 'carousel' && !(pageType(post) === 'carousel')) return false;
      if (creatorFilter.type === 'reel' && !(pageType(post) === 'reel')) return false;
      const resolveState = creatorResolveState(post);
      if (creatorFilter.resolve === 'pending' && resolveState !== 'pending') return false;
      if (creatorFilter.resolve === 'ready' && resolveState !== 'ready') return false;
      if (creatorFilter.resolve === 'failed' && resolveState !== 'failed') return false;
      if (doneKeys) {
        const downloadState = creatorDownloadState(post, doneKeys);
        if (creatorFilter.download === 'new' && downloadState !== 'new' && downloadState !== 'unknown') return false;
        if (creatorFilter.download === 'partial' && downloadState !== 'partial') return false;
        if (creatorFilter.download === 'done' && downloadState !== 'done') return false;
      }
      const published = post.publishTime ? Date.parse(post.publishTime) : NaN;
      if (from && (!Number.isFinite(published) || published < from)) return false;
      if (to && (!Number.isFinite(published) || published > to)) return false;
      if (query) {
        const hay = [post.title, post.shortcode, post.author?.username, post.caption].join(' ').toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
    const sort = creatorFilter.sort || 'time-desc';
    list.sort((a, b) => {
      const at = Date.parse(a.publishTime || '') || 0;
      const bt = Date.parse(b.publishTime || '') || 0;
      if (!at && !bt) return 0;
      if (!at) return 1;
      if (!bt) return -1;
      return sort === 'time-asc' ? at - bt : bt - at;
    });
    return list;
  }

  function visibleCreatorPosts(doneKeys) {
    return filteredCreatorPosts(doneKeys).slice(0, creatorVisibleLimit);
  }

  async function scrollCreatorFeed(token, beforeCount) {
    const main = document.querySelector('main') || document.scrollingElement || document.documentElement;
    if (!main) return;
    const deadline = Date.now() + 12000;
    let stable = 0;
    const baseline = Number(beforeCount) || 0;
    let lastCount = baseline;
    while (Date.now() < deadline && token === creatorPrepareToken && !creatorScan.stopRequested) {
      const top = main.scrollHeight;
      main.scrollTo?.(0, top);
      window.scrollTo?.(0, document.documentElement.scrollHeight);
      await new Promise((resolve) => setTimeout(resolve, 450));
      scanDomCreatorPosts();
      const nowCount = categoryPosts().length;
      if (nowCount >= baseline + 40) break;
      if (nowCount <= lastCount) stable += 1;
      else {
        lastCount = nowCount;
        stable = 0;
      }
      if (stable >= 4) break;
      renderCreator();
    }
  }

  async function discoverCreatorPosts(options = {}) {
    if (snapshot.kind !== 'profile') return;
    if (['discovering', 'resolving', 'stopping'].includes(creatorScan.state) && !options.force) return;
    const key = creatorKey;
    const target = creatorPosts;
    const token = ++creatorPrepareToken;
    creatorScan = { id: makeScanId(), state: 'discovering', stopRequested: false };
    creatorPreparing = true;
    renderCreator();
    try {
      await resourceCacheReady;
      if (token !== creatorPrepareToken || creatorPosts !== target || snapshot.kind !== 'profile') return;
      const before = categoryPosts().length;
      scanDomCreatorPosts();
      if (!creatorScan.stopRequested && options.scroll !== false) await scrollCreatorFeed(token, before);
      if (token !== creatorPrepareToken) return;
      await loadResourceCache(categoryPosts().slice(0, Math.max(creatorVisibleLimit, 60)));
      if (token !== creatorPrepareToken || creatorPosts !== target) return;
      creatorScan.state = creatorScan.stopRequested ? 'stopped' : 'idle';
      setStatus(t('discoveredResolved', {
        discovered: categoryPosts().length,
        resolved: categoryPosts().filter(creatorReady).length
      }), 'info');
    } finally {
      if (token !== creatorPrepareToken) {
        if (['discovering', 'resolving', 'stopping'].includes(creatorScan.state) && creatorScan.stopRequested) {
          creatorScan.state = 'stopped';
          creatorPreparing = false;
          renderCreator();
        }
        return;
      }
      creatorPreparing = false;
      if (creatorScan.state === 'discovering' || creatorScan.state === 'stopping') {
        creatorScan.state = creatorScan.stopRequested ? 'stopped' : 'idle';
      }
      if (creatorKey === key) renderCreator();
    }
  }

  async function resolveCreatorPosts(posts) {
    if (snapshot.kind !== 'profile') return;
    if (creatorScan.state === 'resolving') return;
    const key = creatorKey;
    const target = creatorPosts;
    const token = ++creatorPrepareToken;
    const pending = (Array.isArray(posts) && posts.length ? posts : categoryPosts()).filter((post) => !creatorReady(post));
    if (!pending.length) {
      setStatus(t('creatorPrepared', { ready: categoryPosts().filter(creatorReady).length, total: categoryPosts().length }), 'info');
      return;
    }
    creatorScan.state = 'resolving';
    creatorScan.stopRequested = false;
    creatorPreparing = true;
    renderCreator();
    let stopped = false;
    let batchHaltReason = '';
    try {
      for (let offset = 0; offset < pending.length; offset += 2) {
        if (token !== creatorPrepareToken || creatorKey !== key || snapshot.kind !== 'profile' || creatorScan.stopRequested) {
          stopped = true;
          break;
        }
        const batch = pending.slice(offset, offset + 2);
        setStatus(t('creatorResolveProgress', { current: offset + batch.length, total: pending.length }), 'info');
        const epoch = requestResolve(batch.map((post) => ({ pageUrl: post.pageUrl, shortcode: post.shortcode, kind: post.kind })));
        const settled = await waitForResolve(epoch, batch.length);
        if (settled.halted === 'rate_limited' || settled.halted === 'login_required') {
          batchHaltReason = settled.halted;
          stopped = true;
          batch.forEach((post) => {
            const current = target.get(post.shortcode || post.id);
            if (current) target.set(current.shortcode || current.id, {
              ...current,
              resolveFailed: true,
              resolveErrorCode: settled.halted
            });
          });
          setStatus(settled.halted === 'rate_limited' ? (t('statusRateLimited') || 'Rate limited; batch stopped') : (t('statusLoginRequired') || 'Login required; batch stopped'), 'warn');
          break;
        }
        const denied = new Set(settled.deniedCodes || []);
        const unresolved = batch.filter((post) => {
          const id = post.shortcode || post.id;
          if (denied.has(id)) {
            const current = target.get(id);
            if (current) target.set(id, { ...current, resolveFailed: true, resolveErrorCode: settled.codes?.[id] || 'access_denied' });
            return false;
          }
          return !creatorReady(target.get(id) || post);
        });
        if (token === creatorPrepareToken && !creatorScan.stopRequested) {
          await Promise.all(unresolved.map(async (post) => {
            if (creatorScan.stopRequested || token !== creatorPrepareToken) return;
            const result = await resolveCreatorDetail(post).catch(() => null);
            if (token !== creatorPrepareToken || creatorScan.stopRequested) return;
            if (result?.post?.shortcode === post.shortcode && creatorReady(result.post)) {
              cacheResolved(result.post, target);
            } else {
              const current = target.get(post.shortcode || post.id);
              if (current) target.set(current.shortcode || current.id, { ...current, resolveFailed: true });
            }
            if (creatorPosts === target && snapshot.kind === 'profile') renderCreator();
          }));
        }
        if (token !== creatorPrepareToken || creatorKey !== key || snapshot.kind !== 'profile' || creatorScan.stopRequested) {
          stopped = true;
          break;
        }
        renderCreator();
      }
    } finally {
      if (token !== creatorPrepareToken) {
        if (['discovering', 'resolving', 'stopping'].includes(creatorScan.state) && creatorScan.stopRequested) {
          creatorScan.state = 'stopped';
          creatorPreparing = false;
          renderCreator();
        }
        return;
      }
      creatorPreparing = false;
      const ready = categoryPosts().filter(creatorReady).length;
      const total = categoryPosts().length;
      creatorScan.state = stopped || creatorScan.stopRequested || batchHaltReason
        ? (ready && ready < total ? 'partial' : 'stopped')
        : (ready < total ? 'partial' : 'done');
      renderCreator();
      if (creatorKey === key && !batchHaltReason) setStatus(t('creatorPrepared', { ready, total }), 'info');
    }
  }

  async function refreshCreatorPosts() {
    await discoverCreatorPosts({ scroll: false });
    if (creatorScan.stopRequested || snapshot.kind !== 'profile') return;
    await resolveCreatorPosts(visibleCreatorPosts());
  }

  function profileHeaderDetails() {
    const header = document.querySelector('main header');
    const images = [...(header?.querySelectorAll('img') || [])];
    const avatar = images.find((image) => /头像|profile picture/i.test(image.alt || '')) || images[0];
    const match = String(header?.textContent || '').match(/([\d,.]+)\s*(?:帖子|posts)/i);
    const total = match ? Number(match[1].replace(/[,.]/g, '')) : 0;
    return { avatar: Model.httpsUrl(avatar?.currentSrc || avatar?.src || ''), total };
  }

  let creatorRenderRaf = 0;
  function scheduleRenderCreator(immediate) {
    if (immediate) {
      if (creatorRenderRaf) cancelAnimationFrame(creatorRenderRaf);
      creatorRenderRaf = 0;
      renderCreatorNow();
      return;
    }
    if (creatorRenderRaf) return;
    creatorRenderRaf = requestAnimationFrame(() => {
      creatorRenderRaf = 0;
      renderCreatorNow();
    });
  }
  function renderCreator(immediate) {
    scheduleRenderCreator(immediate === true);
  }
  function renderCreatorNow() {
    const scrollTop = creatorBody.querySelector('.ig-creator-list')?.scrollTop || 0;
    creatorBody.replaceChildren();
    if (snapshot.kind !== 'profile') {
      const post = viewedPost || snapshot.post;
      const authors = (post?.authors?.length ? post.authors : [post?.author || snapshot.creator])
        .filter((author, index, list) => author?.username && list.findIndex((other) =>
          other?.username?.toLowerCase() === author.username.toLowerCase()) === index);
      const gate = node(creatorBody, 'section', 'ig-creator-gate');
      node(gate, 'div', 'ig-creator-gate-icon', '◎');
      node(gate, 'div', 'ig-dl-video-title', t('creator'));
      node(gate, 'p', 'ig-muted', t('creatorGoProfile'));
      authors.forEach((author) => {
        const entry = button(gate, '@' + author.username, 'ig-dl-btn ig-creator-profile-entry', () => {
          location.href = 'https://www.instagram.com/' + encodeURIComponent(author.username) + '/';
        });
        entry.setAttribute('aria-label', '@' + author.username + ' · ' + t('creatorGoProfile'));
      });
      return;
    }
    const profile = snapshot.creator || {};
    const headerDetails = profileHeaderDetails();
    const route = Model.routeFromUrl(location.href);
    const category = route.category === 'reels' ? 'reels'
      : route.category === 'saved' ? 'saved'
        : route.category === 'tagged' ? 'tagged'
          : (route.kind === 'highlight' ? 'highlights' : 'posts');
    const categoryLabel = ({
      reels: 'Reels',
      saved: t('pageTypeSaved') || 'Saved',
      tagged: t('pageTypeTagged') || 'Tagged',
      highlights: t('pageTypeHighlight') || 'Highlights',
      posts: 'Posts'
    })[category] || 'Posts';
    const discovered = categoryPosts().length;
    const resolved = categoryPosts().filter(creatorReady).length;
    const summary = node(creatorBody, 'section', 'ig-creator-summary is-primary');
    const main = node(summary, 'div', 'ig-creator-main');
    const avatar = node(main, 'div', 'ig-creator-avatar');
    const avatarUrl = headerDetails.avatar || Model.httpsUrl(profile.avatar || '');
    if (avatarUrl) {
      const img = node(avatar, 'img', '');
      img.alt = '';
      img.addEventListener('error', () => { img.remove(); avatar.textContent = (profile.username || 'I').slice(0, 1).toUpperCase(); }, { once: true });
      img.src = avatarUrl;
    } else avatar.textContent = (profile.username || 'I').slice(0, 1).toUpperCase();
    const identity = node(main, 'div', 'ig-creator-identity');
    const username = String(profile.username || '').trim();
    const displayName = String(profile.displayName || '').trim();
    node(identity, 'strong', '', username ? '@' + username : (displayName || t('creator')));
    node(identity, 'span', 'ig-creator-handle', categoryLabel);
    node(identity, 'span', 'ig-count', discovered
      ? t('discoveredResolved', { discovered, resolved })
      : t('scanReady'));
    node(identity, 'span', 'ig-muted', t('onlyDiscoveredNote'));
    const actions = node(summary, 'div', 'ig-creator-actions');
    const busy = ['discovering', 'resolving', 'stopping'].includes(creatorScan.state) || creatorPreparing;
    if (busy) {
      const stop = button(actions, t('stopScan'), 'ig-mini-button', () => {
        stopCreatorSession();
        renderCreator();
      });
      stop.disabled = creatorScan.state === 'stopping';
      node(actions, 'span', 'ig-muted', t(creatorScan.state === 'resolving' ? 'scanResolving' : (creatorScan.state === 'stopping' ? 'scanStopped' : 'scanDiscovering')));
    } else {
      button(actions, t(discovered ? 'continueScan' : 'startDiscover'), 'ig-mini-button ig-scan-btn ig-scan-primary', () => {
        discoverCreatorPosts({ scroll: true }).catch((error) => setStatus(error.message, 'error'));
      });
      button(actions, t('resolveDiscovered'), 'ig-mini-button', () => {
        resolveCreatorPosts().catch((error) => setStatus(error.message, 'error'));
      });
      button(actions, t('refreshPosts'), 'ig-mini-button', () => {
        refreshCreatorPosts().catch((error) => setStatus(error.message, 'error'));
      });
    }

    const filters = node(creatorBody, 'div', 'ig-creator-filters');
    const typeSelect = node(filters, 'select', 'ig-filter-select');
    [['all', 'filterAll'], ['image', 'pageTypeImage'], ['video', 'pageTypeVideo'], ['carousel', 'pageTypeCarousel'], ['reel', 'pageTypeReel']].forEach(([value, key]) => {
      const option = node(typeSelect, 'option', '', t(key));
      option.value = value;
    });
    typeSelect.value = creatorFilter.type;
    typeSelect.addEventListener('change', () => { creatorFilter.type = typeSelect.value; renderCreator(); });
    const downloadSelect = node(filters, 'select', 'ig-filter-select');
    [['all', 'filterDownloadAll'], ['new', 'filterNotDownloaded'], ['partial', 'filterPartialDownload'], ['done', 'filterDownloaded']].forEach(([value, key]) => {
      const option = node(downloadSelect, 'option', '', t(key));
      option.value = value;
    });
    downloadSelect.value = creatorFilter.download;
    downloadSelect.addEventListener('change', () => { creatorFilter.download = downloadSelect.value; renderCreator(); });
    const resolveSelect = node(filters, 'select', 'ig-filter-select');
    [['all', 'filterResolveAll'], ['pending', 'filterPendingResolve'], ['ready', 'filterReadyResolve'], ['failed', 'filterFailedResolve']].forEach(([value, key]) => {
      const option = node(resolveSelect, 'option', '', t(key));
      option.value = value;
    });
    resolveSelect.value = creatorFilter.resolve;
    resolveSelect.addEventListener('change', () => { creatorFilter.resolve = resolveSelect.value; renderCreator(); });
    const sortSelect = node(filters, 'select', 'ig-filter-select');
    [['time-desc', 'sortNewest'], ['time-asc', 'sortOldest']].forEach(([value, key]) => {
      const option = node(sortSelect, 'option', '', t(key) || (value === 'time-asc' ? 'Oldest' : 'Newest'));
      option.value = value;
    });
    sortSelect.value = creatorFilter.sort || 'time-desc';
    sortSelect.addEventListener('change', () => { creatorFilter.sort = sortSelect.value; renderCreator(); });
    const timeFrom = node(filters, 'input', 'ig-filter-search');
    timeFrom.type = 'date';
    timeFrom.title = t('filterTimeFrom') || 'From';
    timeFrom.value = creatorFilter.timeFrom || '';
    timeFrom.addEventListener('change', () => { creatorFilter.timeFrom = timeFrom.value || ''; renderCreator(); });
    const timeTo = node(filters, 'input', 'ig-filter-search');
    timeTo.type = 'date';
    timeTo.title = t('filterTimeTo') || 'To';
    timeTo.value = creatorFilter.timeTo || '';
    timeTo.addEventListener('change', () => { creatorFilter.timeTo = timeTo.value || ''; renderCreator(); });
    const search = node(filters, 'input', 'ig-filter-search');
    search.type = 'search';
    search.placeholder = t('searchPosts');
    search.value = creatorFilter.query;
    search.addEventListener('input', () => {
      clearTimeout(creatorSearchTimer);
      creatorSearchTimer = setTimeout(() => {
        creatorFilter.query = search.value || '';
        renderCreator();
      }, 300);
    });

    const tools = node(creatorBody, 'div', 'ig-list-toolbar');
    const filteredCountLabel = node(tools, 'span', 'ig-list-count', t('listVideoCount', { count: 0 }));
    const toolActions = node(tools, 'div', 'ig-list-actions');
    button(toolActions, t('selectAllShort'), 'ig-mini-button', async () => {
      const done = await creatorCompletedKeySet();
      selectedPosts = new Set(filteredCreatorPosts(done).map((item) => item.shortcode || item.id));
      renderCreator();
    });
    button(toolActions, t('invertSelection'), 'ig-mini-button', async () => {
      const done = await creatorCompletedKeySet();
      const next = new Set(selectedPosts);
      filteredCreatorPosts(done).forEach((item) => {
        const id = item.shortcode || item.id;
        if (next.has(id)) next.delete(id);
        else next.add(id);
      });
      selectedPosts = next;
      renderCreator();
    });
    button(toolActions, t('selectNewShort'), 'ig-mini-button', async () => {
      const done = await creatorCompletedKeySet(true);
      selectedPosts = new Set(filteredCreatorPosts(done)
        .filter((post) => creatorDownloadState(post, done) !== 'done')
        .map((item) => item.shortcode || item.id));
      renderCreator();
    });
    button(toolActions, t('clearShort'), 'ig-mini-button', () => { selectedPosts = new Set(); renderCreator(); });

    const list = node(creatorBody, 'div', 'ig-creator-list');
    creatorCompletedKeySet().then((doneKeys) => {
      if (!creatorBody.contains(list)) return;
      const filtered = filteredCreatorPosts(doneKeys);
      const visible = filtered.slice(0, creatorVisibleLimit);
      const hiddenSelected = [...selectedPosts].filter((id) => !filtered.some((post) => (post.shortcode || post.id) === id)).length;
      filteredCountLabel.textContent = t('filteredSelectedCount', {
        discovered,
        filtered: filtered.length,
        selected: selectedPosts.size
      });
      list.replaceChildren();
      if (!visible.length) {
        list.classList.add('is-empty');
        const empty = node(list, 'div', 'ig-empty-card');
        empty.setAttribute('role', 'status');
        creatorEmptyIcon(empty);
        node(empty, 'strong', '', t('creatorEmptyTitle'));
        node(empty, 'p', '', t('creatorEmptyDetail'));
      } else list.classList.remove('is-empty');
      visible.forEach((post) => {
        const row = node(list, 'article', 'ig-creator-item');
        const check = node(row, 'input', 'ig-checkbox');
        check.type = 'checkbox';
        const id = post.shortcode || post.id;
        check.checked = selectedPosts.has(id);
        check.addEventListener('change', () => {
          if (check.checked) selectedPosts.add(id);
          else selectedPosts.delete(id);
          const count = creatorBody.querySelector('.ig-creator-selection-count');
          if (count) count.textContent = t('selectedCount', { count: selectedPosts.size });
          const addButton = creatorBody.querySelector('.ig-creator-selection .ig-dl-btn');
          if (addButton) addButton.disabled = !selectedPosts.size || creatorEnqueueLock;
        });
        const slot = node(row, 'div', 'ig-creator-cover-slot');
        const poster = Model.httpsUrl(post.media?.[0]?.posterUrl || '');
        const placeholder = node(slot, 'div', 'ig-creator-cover ig-creator-cover-ph' + (poster ? ' hidden' : ''));
        if (poster) {
          const thumb = node(slot, 'img', 'ig-creator-cover');
          thumb.alt = '';
          thumb.referrerPolicy = 'no-referrer';
          thumb.loading = 'lazy';
          thumb.addEventListener('error', () => { thumb.remove(); placeholder.classList.remove('hidden'); }, { once: true });
          thumb.src = poster;
        }
        const body = node(row, 'div', 'ig-creator-item-body');
        const link = node(body, 'a', 'ig-creator-item-title', post.title || id);
        link.href = post.pageUrl || ('https://www.instagram.com/p/' + (post.shortcode || '') + '/');
        link.target = '_blank';
        const downloadState = creatorDownloadState(post, doneKeys);
        node(body, 'div', 'ig-creator-item-meta', [
          pageTypeLabel(post),
          post.media?.length ? t('mediaCount', { count: post.media.length }) : '',
          post.publishTime ? post.publishTime.slice(0, 10) : '',
          downloadState === 'done' ? t('filterDownloaded') : (downloadState === 'partial' ? t('filterPartialDownload') : '')
        ].filter(Boolean).join(' · '));
        if (!creatorReady(post)) node(body, 'span', 'ig-creator-resource-status', t(post.resolveFailed ? 'filterFailedResolve' : 'creatorNeedsResolve'));
      });
      if (filtered.length > creatorVisibleLimit) {
        button(list, t('creatorLoadMore'), 'ig-mini-button ig-creator-load-more', () => {
          creatorVisibleLimit += 60;
          renderCreator();
        });
      }
      const selection = creatorBody.querySelector('.ig-creator-selection') || node(creatorBody, 'div', 'ig-creator-selection');
      selection.replaceChildren();
      node(selection, 'p', 'ig-creator-selection-count', t('selectedCount', { count: selectedPosts.size }));
      if (hiddenSelected) node(selection, 'p', 'ig-muted', t('hiddenSelectedCount', { count: hiddenSelected }));
      const add = button(selection, t('addToQueue'), 'ig-dl-btn', () => enqueueSelectedCreator().catch((error) => setStatus(error.message, 'error')));
      add.disabled = !selectedPosts.size || creatorEnqueueLock;
      list.scrollTop = scrollTop;
    }).catch(() => {
      filteredCountLabel.textContent = t('listVideoCount', { count: discovered });
    });
  }

  function requestResolve(posts) {
    resolveEpoch += 1;
    window.postMessage({ source: CONTENT_SOURCE, type: 'RESOLVE_POSTS', epoch: resolveEpoch, posts }, location.origin);
    return resolveEpoch;
  }

  function waitForResolve(epoch, expectedCount) {
    return new Promise((resolve) => {
      const resolved = new Set();
      const deniedCodes = new Set();
      const codes = {};
      let received = 0;
      let halted = '';
      const timer = setTimeout(finish, 30000);
      function finish() {
        clearTimeout(timer);
        window.removeEventListener('message', onMessage);
        resolve({ resolved, deniedCodes: [...deniedCodes], codes, halted });
      }
      function onMessage(event) {
        if (event.source !== window || event.origin !== location.origin) return;
        if (event.data?.source === CONTENT_SOURCE && event.data?.type === 'CANCEL_RESOLVE') {
          finish();
          return;
        }
        if (event.data?.source !== SOURCE || event.data?.epoch !== epoch) return;
        if (event.data.type !== 'RESOLVE_RESULT') return;
        received += 1;
        const code = String(event.data.errorCode || '');
        const shortcode = event.data.target?.shortcode || event.data.post?.shortcode || '';
        if (shortcode && event.data.ok !== false) resolved.add(shortcode);
        if (code === 'access_denied' || code === 'login_required' || code === 'rate_limited') {
          if (shortcode) {
            deniedCodes.add(shortcode);
            codes[shortcode] = code;
          }
          if (code === 'rate_limited' || code === 'login_required') halted = code;
        }
        if (halted || received >= expectedCount) finish();
      }
      window.addEventListener('message', onMessage);
    });
  }

  async function enqueueSelectedCreator() {
    if (creatorEnqueueLock) return;
    const source = creatorPosts;
    const selectedSnapshot = [...selectedPosts];
    const selected = selectedSnapshot
      .map((id) => source.get(id))
      .filter(Boolean);
    if (!selected.length) {
      setStatus(t('noSelectedVideos'), 'warn');
      return;
    }
    const doneKeys = await creatorCompletedKeySet().catch(() => new Set());
    const visibleIds = new Set(filteredCreatorPosts(doneKeys).map((post) => post.shortcode || post.id));
    const hiddenSelected = selectedSnapshot.filter((id) => !visibleIds.has(id)).length;
    const submitCount = selected.length;
    if (hiddenSelected > 0) {
      const ok = confirm((t('submitHiddenConfirm') || 'Selected {selected}, hidden by filters {hidden}. Submit all selected?')
        .replace('{selected}', String(submitCount))
        .replace('{hidden}', String(hiddenSelected)));
      if (!ok) return;
    }
    creatorEnqueueLock = true;
    creatorScan.stopRequested = false;
    renderCreator();
    const batchId = 'batch-' + Date.now().toString(36);
    const clientRequestId = batchId + '-' + Math.random().toString(36).slice(2, 6);
    let added = 0;
    let duplicate = 0;
    let invalid = 0;
    let skipped = 0;
    let cancelled = 0;
    let seen = 0;
    try {
      for (const chosen of selected) {
        if (creatorScan.stopRequested || creatorPosts !== source || snapshot.kind !== 'profile') {
          cancelled += selected.length - seen;
          break;
        }
        seen += 1;
        let post = source.get(chosen.shortcode || chosen.id) || chosen;
        if (!creatorReady(post) && post.shortcode) {
          const result = await resolveCreatorDetail(post).catch(() => null);
          if (creatorScan.stopRequested || creatorPosts !== source || snapshot.kind !== 'profile') {
            cancelled += 1;
            break;
          }
          if (result?.post?.shortcode === post.shortcode && creatorReady(result.post)) {
            cacheResolved(result.post, source);
            post = source.get(post.shortcode) || result.post;
          }
        }
        if (!creatorReady(post)) {
          skipped += 1;
          continue;
        }
        const mediaItems = (post.media || []).filter((media) => pickResource(media)?.url);
        if (!mediaItems.length) {
          invalid += 1;
          continue;
        }
        const result = await enqueueMedia(post, mediaItems, {
          queue: 'creator',
          batchId,
          clientRequestId,
          scopeKey: creatorScopeKey(),
          saveMetadata: prefs.saveMetadata === true
        });
        added += Number(result?.added) || 0;
        duplicate += Number(result?.duplicateCount) || 0;
        invalid += Number(result?.invalidCount) || 0;
      }
      setStatus(t('batchResultSummary', { added, duplicate, invalid, skipped: skipped + Math.max(0, cancelled) }), added ? 'info' : 'warn');
      creatorCompletedCache.at = 0;
    } finally {
      creatorEnqueueLock = false;
      renderCreator();
    }
  }

  const FILENAME_PRESETS = {
    'title-author': '{title} - {author}',
    'author-title': '{author} - {title}',
    title: '{title}',
    'title-id': '{title} - {id}',
    detailed: '{title} - {author} - {quality}'
  };
  const FILENAME_CHIPS = [
    ['title', 'chipTitle'],
    ['shortcode', 'chipShortcode'],
    ['mediaId', 'chipMediaId'],
    ['author', 'chipAuthor'],
    ['index', 'chipIndex'],
    ['type', 'chipType'],
    ['likes', 'chipLikes'],
    ['comments', 'chipComments'],
    ['quality', 'chipQuality'],
    ['date', 'chipDate'],
    ['year', 'chipYear'],
    ['month', 'chipMonth']
  ];

  function themeChoices() {
    const listed = shell.theme?.list?.() || [{ id: 'default', name: t('themeInstagram') }];
    return listed.map((item) => ({
      id: item.id,
      name: item.id === 'default' ? t('themeInstagram') : (DownloaderKit.i18n?.t?.('theme-' + item.id) === 'theme-' + item.id ? item.name : t('theme-' + item.id))
    }));
  }

  function paintThemeSwatch(node, id) {
    const preview = shell.theme?.preview?.(id);
    if (node && preview) node.style.backgroundImage = preview;
  }

  function syncThemePicker(themeControl) {
    if (!themeControl) return;
    const currentId = shell.theme?.current?.() || 'default';
    const current = themeChoices().find((item) => item.id === currentId) || themeChoices()[0];
    const currentLabel = themeControl.querySelector('.ig-dl-settings-theme-current-label');
    const currentSwatch = themeControl.querySelector('.ig-dl-settings-theme-current-swatch');
    if (currentLabel) currentLabel.textContent = current?.name || t('themeInstagram');
    if (currentSwatch) {
      currentSwatch.dataset.theme = currentId === 'default' ? 'instagram' : currentId;
      paintThemeSwatch(currentSwatch, currentId);
    }
    themeControl.querySelectorAll('[data-theme-option]').forEach((option) => {
      option.setAttribute('aria-selected', String(option.dataset.themeOption === currentId));
    });
  }

  function fillRelatedSheet(body) {
    const store = DownloaderKit.runtime.detectStore();
    const extensions = [
      [
        "TikTok",
        "tiktok",
        {
          "chrome": "https://chromewebstore.google.com/detail/hbmppppjeddldpdcpfkhbdahblilefhj",
          "edge": "https://microsoftedge.microsoft.com/addons/detail/bbcmgjhojjhlfcmbfbpgbgdeigeobilo",
          "firefox": "https://addons.mozilla.org/firefox/addon/tiktok-v-downloader/"
        }
      ],
      [
        "Facebook",
        "facebook",
        {
          "chrome": "https://chromewebstore.google.com/detail/mlpibcfbjokgilebjipogfjllpibjjnd",
          "firefox": "https://addons.mozilla.org/firefox/addon/facebook-downloader-videos/"
        }
      ],
      [
        "X (Twitter)",
        "x",
        {
          "chrome": "https://chromewebstore.google.com/detail/faffdoibnllndacnkfcfdeenpaemmoni",
          "edge": "https://microsoftedge.microsoft.com/addons/detail/lnjflngbajdhcpjbeoamfaegldcchbeo",
          "firefox": "https://addons.mozilla.org/firefox/addon/x-downloader-twitter/"
        }
      ]
    ];
    const list = node(body, 'div', 'ig-related-list');
    for (const [name, key, stores] of extensions) {
      if (store === 'edge' && key === 'facebook' && !stores.edge) continue;
      const row = node(list, 'div', 'ig-related-item');
      const icon = node(row, 'img', 'ig-related-icon');
      icon.src = DownloaderKit.runtime.getApi().runtime.getURL('icons/related-' + key + '.png');
      icon.alt = '';
      const details = node(row, 'div', 'ig-related-details');
      node(details, 'strong', '', name);
      node(details, 'p', 'ig-related-description', t('relatedDescription' + key));
      const url = DownloaderKit.localConfig.pickRatingUrl(stores, store);
      if (!url) {
        node(row, 'span', 'ig-muted', t('relatedUnavailable'));
        continue;
      }
      const link = node(row, 'a', 'ig-mini-button', t('relatedViewStore') + ' ↗');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    }
  }

  function fillSettingsSheet(body) {
    settingsBody = body;
    body.replaceChildren();
    const root = document.createElement('div');
    root.className = 'ig-dl-settings';

    const workbenchRow = document.createElement('div');
    workbenchRow.className = 'ig-dl-settings-row';
    const workbenchLabel = document.createElement('span');
    workbenchLabel.textContent = t('tasksCenter');
    const workbenchBtn = document.createElement('button');
    workbenchBtn.type = 'button';
    workbenchBtn.className = 'ig-dl-settings-theme-trigger';
    const workbenchLabelText = {
      'zh-CN': '打开管理工作台',
      'zh-TW': '開啟管理工作台',
      ja: 'ワークベンチを開く',
      ko: '워크벤치 열기',
      ru: 'Открыть workbench'
    };
    workbenchBtn.textContent = workbenchLabelText[DownloaderKit.i18n?.language?.()] || 'Open workbench';
    workbenchBtn.addEventListener('click', () => {
      send('INSTAGRAM_DL_OPEN_WORKBENCH').catch((error) => setStatus(error?.message || t('actionFailed'), 'error'));
    });
    workbenchRow.append(workbenchLabel, workbenchBtn);
    root.appendChild(workbenchRow);

    const themeRow = document.createElement('div');
    themeRow.className = 'ig-dl-settings-row';
    const themeRowLabel = document.createElement('span');
    themeRowLabel.textContent = t('theme');
    const themeControl = document.createElement('div');
    themeControl.className = 'ig-dl-settings-theme-control';
    const themeTrigger = document.createElement('button');
    themeTrigger.type = 'button';
    themeTrigger.className = 'ig-dl-settings-theme-trigger';
    themeTrigger.setAttribute('aria-label', t('theme'));
    themeTrigger.setAttribute('aria-haspopup', 'listbox');
    themeTrigger.setAttribute('aria-expanded', 'false');
    const currentSwatch = document.createElement('span');
    currentSwatch.className = 'ig-dl-settings-theme-swatch ig-dl-settings-theme-current-swatch';
    currentSwatch.setAttribute('aria-hidden', 'true');
    const currentLabel = document.createElement('span');
    currentLabel.className = 'ig-dl-settings-theme-current-label';
    const chevron = document.createElement('span');
    chevron.className = 'ig-dl-settings-theme-chevron';
    chevron.setAttribute('aria-hidden', 'true');
    themeTrigger.append(currentSwatch, currentLabel, chevron);
    const themeOptions = document.createElement('div');
    themeOptions.className = 'ig-dl-settings-theme-options hidden';
    themeOptions.setAttribute('role', 'listbox');
    function renderThemeOptions() {
      themeOptions.replaceChildren();
      themeChoices().forEach((theme) => {
        const option = document.createElement('button');
        option.type = 'button';
        option.className = 'ig-dl-settings-theme-option';
        option.dataset.themeOption = theme.id;
        option.setAttribute('role', 'option');
        const swatch = document.createElement('span');
        swatch.className = 'ig-dl-settings-theme-swatch';
        swatch.dataset.theme = theme.id === 'default' ? 'instagram' : theme.id;
        paintThemeSwatch(swatch, theme.id);
        swatch.setAttribute('aria-hidden', 'true');
        const optionLabel = document.createElement('span');
        optionLabel.textContent = theme.name;
        option.append(swatch, optionLabel);
        option.addEventListener('click', async () => {
          setThemeMenuOpen(false);
          try {
            await shell.theme.set(theme.id);
            syncThemePicker(themeControl);
            status.textContent = t('themeSaved');
          } catch (error) {
            status.textContent = error?.message || t('themeSaveFailed');
          }
        });
        themeOptions.appendChild(option);
      });
      syncThemePicker(themeControl);
    }
    function setThemeMenuOpen(open) {
      themeOptions.classList.toggle('hidden', !open);
      themeTrigger.setAttribute('aria-expanded', String(open));
      themeControl.classList.toggle('is-open', open);
    }
    renderThemeOptions();
    themeTrigger.addEventListener('click', () => {
      setThemeMenuOpen(themeOptions.classList.contains('hidden'));
    });
    themeControl.append(themeTrigger, themeOptions);
    themeRow.append(themeRowLabel, themeControl);
    root.appendChild(themeRow);

    const languageRow = document.createElement('div');
    languageRow.className = 'ig-dl-settings-row';
    const languageLabel = document.createElement('span');
    languageLabel.textContent = t('language');
    const languageControl = document.createElement('div');
    languageControl.className = 'ig-dl-settings-control';
    const languageWrap = document.createElement('div');
    languageWrap.className = 'ig-dl-settings-select-wrap';
    const languageSelect = document.createElement('select');
    languageSelect.className = 'ig-dl-settings-select';
    languageSelect.setAttribute('aria-label', t('language'));
    DownloaderKit.i18n.languages.forEach(([value, label]) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      languageSelect.appendChild(option);
    });
    languageSelect.value = DownloaderKit.i18n?.language?.() || 'en';
    languageSelect.addEventListener('mousedown', () => setThemeMenuOpen(false));
    languageSelect.addEventListener('change', () => {
      const value = languageSelect.value;
      DownloaderKit.i18n.save(value).catch((error) => {
        languageSelect.value = DownloaderKit.i18n.language();
        status.textContent = error?.message || t('themeSaveFailed');
      });
    });
    languageWrap.appendChild(languageSelect);
    languageControl.appendChild(languageWrap);
    languageRow.append(languageLabel, languageControl);
    root.appendChild(languageRow);

    const layoutRow = node(root, 'label', 'ig-dl-settings-row');
    node(layoutRow, 'span', '', t('panelLayout'));
    const layoutControl = node(layoutRow, 'span', 'ig-dl-settings-control');
    const layoutWrap = node(layoutControl, 'span', 'ig-dl-settings-select-wrap');
    const layoutSelect = node(layoutWrap, 'select', 'ig-dl-settings-select');
    for (const [value, label] of [['auto', 'panelLayoutAuto'], ['standard', 'panelLayoutStandard'], ['compact', 'panelLayoutCompact']]) {
      node(layoutSelect, 'option', '', t(label)).value = value;
    }
    layoutSelect.value = prefs.panelLayout || 'auto';
    layoutSelect.addEventListener('change', async () => {
      const previous = prefs.panelLayout;
      try {
        await savePrefs({ panelLayout: layoutSelect.value });
        positionFeedPanel();
      } catch (error) {
        prefs = { ...prefs, panelLayout: previous };
        layoutSelect.value = previous;
        status.textContent = error?.message || t('themeSaveFailed');
      }
    });


    const locationRow = node(root, 'div', 'ig-dl-settings-row ig-dl-settings-location');
    node(locationRow, 'span', '', t('downloadLocation'));
    const locationButton = node(locationRow, 'button', 'ig-dl-settings-theme-trigger', t('browserDownloadLocation'));
    locationButton.type = 'button';
    locationButton.addEventListener('mousedown', () => setThemeMenuOpen(false));
    locationButton.addEventListener('click', async () => {
      try {
        await send('INSTAGRAM_DL_OPEN_DOWNLOAD_SETTINGS');
      } catch (_) {
        locationButton.textContent = t('downloadLocationOpenFailed');
      }
    });

    const presetRow = document.createElement('div');
    presetRow.className = 'ig-dl-settings-row';
    const presetLabel = document.createElement('span');
    presetLabel.textContent = t('filename');
    const filenameControl = document.createElement('div');
    filenameControl.className = 'ig-dl-settings-control';
    const presetWrap = document.createElement('div');
    presetWrap.className = 'ig-dl-settings-select-wrap';
    const preset = document.createElement('select');
    preset.className = 'ig-dl-settings-select';
    preset.setAttribute('aria-label', t('filenameRule'));
    preset.addEventListener('mousedown', () => setThemeMenuOpen(false));
    [
      ['title-author', t('presetDefault')],
      ['author-title', t('presetAuthorTitle')],
      ['title', t('presetTitle')],
      ['title-id', t('presetTitleId')],
      ['detailed', t('presetDetailed')],
      ['custom', t('presetCustom')]
    ].forEach(([value, label]) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      preset.appendChild(option);
    });
    presetWrap.appendChild(preset);
    filenameControl.appendChild(presetWrap);
    presetRow.append(presetLabel, filenameControl);
    root.appendChild(presetRow);

    const customBlock = document.createElement('div');
    customBlock.className = 'ig-dl-settings-custom';
    customBlock.hidden = true;
    const template = document.createElement('input');
    template.type = 'text';
    template.className = 'ig-dl-settings-input';
    template.maxLength = 180;
    template.spellcheck = false;
    template.autocomplete = 'off';
    template.placeholder = '{title} - {author}';
    template.setAttribute('aria-label', t('customTemplate'));
    customBlock.appendChild(template);
    const chips = document.createElement('div');
    chips.className = 'ig-dl-settings-chips';
    FILENAME_CHIPS.forEach(([key, label]) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'ig-dl-settings-chip';
      chip.textContent = t(label);
      chip.title = '{' + key + '}';
      chip.addEventListener('click', () => {
        const start = template.selectionStart ?? template.value.length;
        const end = template.selectionEnd ?? start;
        const token = '{' + key + '}';
        template.value = template.value.slice(0, start) + token + template.value.slice(end);
        const pos = start + token.length;
        template.focus();
        template.setSelectionRange(pos, pos);
        syncPresetFromTemplate();
        refreshPreview();
        queueSave();
      });
      chips.appendChild(chip);
    });
    customBlock.appendChild(chips);
    root.appendChild(customBlock);

    const preview = document.createElement('p');
    preview.className = 'ig-dl-settings-preview';
    const error = document.createElement('p');
    error.className = 'ig-dl-settings-error';
    error.hidden = true;
    root.append(preview, error);
    const foot = document.createElement('div');
    foot.className = 'ig-dl-settings-foot';
    const status = document.createElement('span');
    status.className = 'ig-dl-settings-status';
    status.setAttribute('role', 'status');
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'ig-dl-settings-reset';
    reset.textContent = t('resetDefault');
    foot.append(status, reset);
    root.appendChild(foot);

    const folderRow = node(root, 'label', 'ig-dl-settings-row');
    node(folderRow, 'span', '', t('folderLayout') || 'Folder layout');
    const folderControl = node(folderRow, 'span', 'ig-dl-settings-control');
    const folderWrap = node(folderControl, 'span', 'ig-dl-settings-select-wrap');
    const folderSelect = node(folderWrap, 'select', 'ig-dl-settings-select');
    for (const [value, label] of [
      ['flat', 'folderFlat'],
      ['author', 'folderAuthor'],
      ['author-type', 'folderAuthorType'],
      ['author-month', 'folderAuthorMonth'],
      ['author-shortcode', 'folderAuthorShortcode']
    ]) {
      node(folderSelect, 'option', '', t(label) || label).value = value;
    }
    folderSelect.value = prefs.folderLayout || 'flat';
    folderSelect.addEventListener('change', async () => {
      try {
        await savePrefs({
          folderLayout: folderSelect.value,
          creatorFolders: folderSelect.value !== 'flat',
          carouselFolders: folderSelect.value === 'author-shortcode' || folderSelect.value === 'archive'
        });
        status.textContent = t('saved');
      } catch (err) {
        folderSelect.value = prefs.folderLayout || 'flat';
        status.textContent = err?.message || t('themeSaveFailed');
      }
    });

    const dirRow = node(root, 'label', 'ig-dl-settings-row');
    node(dirRow, 'span', '', t('directoryTemplate') || 'Custom directory');
    const dirControl = node(dirRow, 'span', 'ig-dl-settings-control');
    const dirInput = node(dirControl, 'input', 'ig-dl-settings-input');
    dirInput.type = 'text';
    dirInput.placeholder = '{author}/{year}/{month}';
    dirInput.value = prefs.directoryTemplate || '';
    const dirPreview = node(root, 'p', 'ig-dl-settings-hint', '');
    const updateDirPreview = () => {
      const sample = {
        author: { username: t('sampleAuthor') || 'alice' },
        shortcode: 'ABCDEF',
        title: t('sampleTitle') || 'Sample',
        publishTime: '2026-12-01',
        media: [{}, {}]
      };
      const nextPrefs = { ...prefs, directoryTemplate: dirInput.value.trim() };
      const prefix = Model.folderPrefix(nextPrefs, sample);
      dirPreview.textContent = (t('directoryPreview') || 'Preview') + ': ' + (prefix || '(flat)');
    };
    updateDirPreview();
    dirInput.addEventListener('input', updateDirPreview);
    dirInput.addEventListener('change', async () => {
      try {
        const value = dirInput.value.trim();
        if (value && DownloaderKit.settings?.validateDirectoryTemplate) {
          DownloaderKit.settings.validateDirectoryTemplate(value);
        }
        await savePrefs({ directoryTemplate: value });
        status.textContent = t('saved');
        updateDirPreview();
      } catch (err) {
        dirInput.value = prefs.directoryTemplate || '';
        status.textContent = err?.message || t('themeSaveFailed');
        updateDirPreview();
      }
    });

    const metaRow = node(root, 'label', 'ig-dl-ad-setting');
    const metaToggle = node(metaRow, 'input', '');
    metaToggle.type = 'checkbox';
    metaToggle.checked = prefs.saveMetadata === true;
    const metaText = node(metaRow, 'span', 'ig-dl-ad-setting-text');
    node(metaText, 'strong', 'ig-dl-ad-setting-title', t('saveMetadata') || 'Save metadata files');
    node(metaText, 'span', 'ig-dl-ad-setting-hint', t('saveMetadataHint') || 'Also write caption.txt and metadata.json (no signed URLs).');
    metaToggle.addEventListener('change', async () => {
      try {
        await savePrefs({ saveMetadata: metaToggle.checked });
        status.textContent = t('saved');
      } catch (err) {
        metaToggle.checked = prefs.saveMetadata === true;
        status.textContent = err?.message || t('themeSaveFailed');
      }
    });

    const zipRow = node(root, 'label', 'ig-dl-ad-setting');
    const zipToggle = node(zipRow, 'input', '');
    zipToggle.type = 'checkbox';
    zipToggle.checked = prefs.zipPackaging === true;
    const zipText = node(zipRow, 'span', 'ig-dl-ad-setting-text');
    node(zipText, 'strong', 'ig-dl-ad-setting-title', t('zipPackaging') || 'ZIP packaging');
    node(zipText, 'span', 'ig-dl-ad-setting-hint', t('zipPackagingHint') || 'Pack multiple files into one ZIP. Oversized packs are refused.');
    zipToggle.addEventListener('change', async () => {
      try {
        await savePrefs({ zipPackaging: zipToggle.checked });
        status.textContent = t('saved');
      } catch (err) {
        zipToggle.checked = prefs.zipPackaging === true;
        status.textContent = err?.message || t('themeSaveFailed');
      }
    });

    const convertRow = node(root, 'label', 'ig-dl-settings-row');
    node(convertRow, 'span', '', t('imageConvert') || 'Image convert');
    const convertWrap = node(node(convertRow, 'span', 'ig-dl-settings-control'), 'span', 'ig-dl-settings-select-wrap');
    const convertSelect = node(convertWrap, 'select', 'ig-dl-settings-select');
    [['original', 'imageConvertOriginal'], ['jpeg', 'JPEG'], ['png', 'PNG'], ['webp', 'WebP']].forEach(([value, label]) => {
      node(convertSelect, 'option', '', value === 'original' ? (t(label) || 'Original') : label).value = value;
    });
    convertSelect.value = prefs.imageConvert || 'original';
    convertSelect.addEventListener('change', async () => {
      try {
        await savePrefs({ imageConvert: convertSelect.value });
        status.textContent = t('saved');
      } catch (err) {
        convertSelect.value = prefs.imageConvert || 'original';
        status.textContent = err?.message || t('themeSaveFailed');
      }
    });

    const validateRow = node(root, 'label', 'ig-dl-ad-setting');
    const validateToggle = node(validateRow, 'input', '');
    validateToggle.type = 'checkbox';
    validateToggle.checked = prefs.validateMedia === true;
    const validateText = node(validateRow, 'span', 'ig-dl-ad-setting-text');
    node(validateText, 'strong', 'ig-dl-ad-setting-title', t('validateMedia') || 'Probe video headers');
    node(validateText, 'span', 'ig-dl-ad-setting-hint', t('validateMediaHint') || 'Optional preflight for MP4 ftyp; may skip some valid videos.');
    validateToggle.addEventListener('change', async () => {
      try {
        await savePrefs({ validateMedia: validateToggle.checked });
        status.textContent = t('saved');
      } catch (err) {
        validateToggle.checked = prefs.validateMedia === true;
        status.textContent = err?.message || t('themeSaveFailed');
      }
    });

    const audioRow = node(root, 'label', 'ig-dl-ad-setting');
    const audioToggle = node(audioRow, 'input', '');
    audioToggle.type = 'checkbox';
    audioToggle.checked = prefs.extractAudio === true;
    const audioText = node(audioRow, 'span', 'ig-dl-ad-setting-text');
    node(audioText, 'strong', 'ig-dl-ad-setting-title', t('extractAudio') || 'Extract audio');
    node(audioText, 'span', 'ig-dl-ad-setting-hint', t('extractAudioHint') || 'Local M4A from an AAC audio track. Keeps the video. No track or unsupported layout is reported and skipped.');
    audioToggle.addEventListener('change', async () => {
      try {
        await savePrefs({ extractAudio: audioToggle.checked });
        status.textContent = t('saved');
      } catch (err) {
        audioToggle.checked = prefs.extractAudio === true;
        status.textContent = err?.message || t('themeSaveFailed');
      }
    });

    const adSetting = node(root, 'label', 'ig-dl-ad-setting');
    const adToggle = node(adSetting, 'input', '');
    adToggle.type = 'checkbox';
    adToggle.checked = prefs.hideAds === true;
    const adText = node(adSetting, 'span', 'ig-dl-ad-setting-text');
    node(adText, 'strong', 'ig-dl-ad-setting-title', t('hideAds'));
    node(adText, 'span', 'ig-dl-ad-setting-hint', t('hideAdsHint'));
    adToggle.addEventListener('change', async () => {
      try {
        await savePrefs({ hideAds: adToggle.checked });
        addFeedEntries();
      } catch (error) { setStatus(error.message, 'error'); }
    });
    const feedbackCard = node(root, 'div', 'ig-dl-settings-support-card ig-dl-settings-feedback');
    node(feedbackCard, 'span', 'ig-dl-settings-support-label', t('feedback'));
    node(feedbackCard, 'strong', 'ig-dl-settings-support-email', 'hangdudu0@agent.qq.com');
    const copyEmail = button(feedbackCard, t('copy'), 'ig-dl-settings-support-action', async () => {
      try {
        await navigator.clipboard.writeText('hangdudu0@agent.qq.com');
        copyEmail.textContent = t('copied');
      } catch (_) {
        status.textContent = 'hangdudu0@agent.qq.com';
      }
    });
    const ratingCard = node(root, 'div', 'ig-dl-settings-support-card ig-dl-settings-rating-card');
    node(ratingCard, 'strong', 'ig-dl-settings-rating-title', t('settingsRatingTitle'));
    const store = DownloaderKit.runtime.detectStore();
    const storeLabel = { edge: 'Edge', chrome: 'Chrome', firefox: 'Firefox' }[store];
    let ratingHref = '';
    const rate = button(ratingCard, t('loading'), 'ig-dl-settings-support-action', () => {
      if (ratingHref) window.open(ratingHref, '_blank', 'noopener,noreferrer');
    });
    rate.disabled = true;
    shell.getLocalConfig().then((config) => {
      ratingHref = DownloaderKit.localConfig.pickRatingUrl(config.rating, store);
      rate.textContent = ratingHref ? t('settingsRatingShort', { store: storeLabel }) : t('settingsRatingUnavailable');
      rate.disabled = !ratingHref;
    }).catch(() => {
      rate.textContent = t('settingsRatingUnavailable');
    });
    body.appendChild(root);
    syncThemePicker(themeControl);

    function matchPreset(value) {
      const text = String(value || '').trim();
      for (const [key, tpl] of Object.entries(FILENAME_PRESETS)) {
        if (tpl === text) return key;
      }
      return 'custom';
    }
    function syncCustomVisibility() {
      customBlock.hidden = preset.value !== 'custom';
    }
    function syncPresetFromTemplate() {
      preset.value = matchPreset(template.value.trim());
      syncCustomVisibility();
    }
    function currentTemplate() {
      if (preset.value !== 'custom' && FILENAME_PRESETS[preset.value]) return FILENAME_PRESETS[preset.value];
      return template.value.trim();
    }
    function refreshPreview() {
      try {
        const name = DownloaderKit.settings.filename(currentTemplate(), {
          title: t('sampleTitle'),
          author: t('sampleAuthor'),
          id: 'CxyzSample01',
          shortcode: 'CxyzSample01',
          mediaId: '3456789012345678901',
          index: 2,
          views: 12000,
          likes: 1200,
          comments: 80,
          quality: '1440x1800'
        }, 'jpg');
        error.hidden = true;
        error.textContent = '';
        preview.textContent = t('preview', { name });
        return currentTemplate();
      } catch (err) {
        error.hidden = false;
        error.textContent = err.message || t('invalidTemplate');
        preview.textContent = t('previewEmpty');
        return false;
      }
    }
    function applyForm(settings) {
      template.value = settings?.filenameTemplate || DEFAULT_PREFS.filenameTemplate;
      preset.value = matchPreset(template.value);
      syncCustomVisibility();
      refreshPreview();
    }
    async function persist(showOk) {
      const nextTemplate = refreshPreview();
      if (!nextTemplate) {
        status.textContent = t('invalidTemplate');
        return;
      }
      try {
        filenameSave = filenameSave.catch(() => {}).then(() => shell.settings.save(nextTemplate));
        await filenameSave;
        await savePrefs({ filenameTemplate: nextTemplate });
        if (activeMode === 'current') renderCurrent();
        status.textContent = showOk ? t('saved') : '';
      } catch (err) {
        status.textContent = err?.message || t('themeSaveFailed');
      }
    }
    function queueSave() {
      status.textContent = '';
      void persist(true);
    }
    preset.addEventListener('change', () => {
      if (preset.value !== 'custom' && FILENAME_PRESETS[preset.value]) template.value = FILENAME_PRESETS[preset.value];
      syncCustomVisibility();
      refreshPreview();
      queueSave();
    });
    template.addEventListener('input', () => {
      syncPresetFromTemplate();
      refreshPreview();
      queueSave();
    });
    reset.addEventListener('click', async () => {
      try {
        filenameSave = filenameSave.catch(() => {}).then(() => shell.settings.save(DEFAULT_PREFS.filenameTemplate));
        const saved = await filenameSave;
        await savePrefs({ filenameTemplate: DEFAULT_PREFS.filenameTemplate });
        applyForm(saved);
        if (activeMode === 'current') renderCurrent();
        status.textContent = t('restored');
      } catch (err) {
        status.textContent = err?.message || t('restoreFailed');
      }
    });
    Promise.resolve(shell.settings?.ready)
      .then(() => {
        const fromShell = shell.settings?.current?.()?.filenameTemplate;
        applyForm({ filenameTemplate: fromShell || prefs.filenameTemplate || DEFAULT_PREFS.filenameTemplate });
      })
      .catch((err) => {
        applyForm({ filenameTemplate: prefs.filenameTemplate || DEFAULT_PREFS.filenameTemplate });
        status.textContent = err?.message || t('loadFailed');
      });
    shell.theme?.ready?.then(() => renderThemeOptions()).catch(() => {});
  }

  function applyLanguage() {
    syncFloatingEntry();
    const root = document.getElementById('instagram-dl-root');
    DownloaderKit.i18n.apply(root || ui);
    const toggle = document.getElementById('instagram-dl-toggle');
    if (toggle) toggle.title = t(toggle.getAttribute('aria-expanded') === 'true' ? 'close' : 'openPanel');
    renderView();
    if (settingsBody?.isConnected) {
      const pageTitle = document.getElementById('instagram-dl-info-title');
      const pageDate = document.getElementById('instagram-dl-info-date');
      if (pageTitle) pageTitle.textContent = t('settings');
      if (pageDate) {
        pageDate.textContent = '';
        pageDate.hidden = true;
      }
      fillSettingsSheet(settingsBody);
    }
  }

  DownloaderKit.i18n.onChange(applyLanguage);

  document.addEventListener('pointerdown', (event) => {
    const themeControl = document.querySelector('.ig-dl-settings-theme-control');
    if (!themeControl || themeControl.contains(event.target)) return;
    themeControl.querySelector('.ig-dl-settings-theme-options')?.classList.add('hidden');
    themeControl.querySelector('.ig-dl-settings-theme-trigger')?.setAttribute('aria-expanded', 'false');
    themeControl.classList.remove('is-open');
  });

  async function savePrefs(patch) {
    // Never fall back to raw storageSet on ok:false — that reintroduces revision races (FIX-008).
    const result = await DownloaderKit.runtime.sendMessage({
      type: 'INSTAGRAM_DL_SETTINGS_UPDATE',
      patch,
      expectedRevision: prefs.revision
    }, EXT);
    if (result?.ok === false && result.errorCode === 'revision_conflict') {
      prefs = { ...DEFAULT_PREFS, ...(result.settings || {}) };
      const retry = await DownloaderKit.runtime.sendMessage({
        type: 'INSTAGRAM_DL_SETTINGS_UPDATE',
        patch,
        expectedRevision: prefs.revision
      }, EXT);
      if (retry?.ok === false) throw new Error(retry.error || t('actionFailed'));
      if (retry?.settings) prefs = { ...DEFAULT_PREFS, ...retry.settings };
    } else if (result?.ok === false) {
      throw new Error(result.error || t('actionFailed'));
    } else if (result?.settings) {
      prefs = { ...DEFAULT_PREFS, ...result.settings };
    } else {
      throw new Error(t('actionFailed'));
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'filenameTemplate') && shell.settings?.save) {
      shell.settings.save(prefs.filenameTemplate).catch(() => {});
    }
    syncFloatingEntry();
    updateAdVisibility();
  }

  async function loadPrefs() {
    const remote = await send('INSTAGRAM_DL_SETTINGS_GET').catch(() => null);
    if (remote?.settings) {
      prefs = { ...DEFAULT_PREFS, ...remote.settings };
    } else {
      const stored = await DownloaderKit.runtime.storageGet([PREFS_KEY], EXT);
      if (stored?.[PREFS_KEY] && typeof stored[PREFS_KEY] === 'object') prefs = { ...DEFAULT_PREFS, ...stored[PREFS_KEY] };
    }
    updateAdVisibility();
  }

  function renderView() {
    syncFloatingEntry();
    addFeedEntries();
    if (!shell.panel?.isOpen?.()) { publishPopupInfo(); return; }
    syncTabs();
    if (activeMode === 'creator') renderCreator();
    else renderCurrent();
    refreshJobPanel().catch(() => {});
    publishPopupInfo();
    scheduleFeedPosition();
  }

  function popupInfo() {
    const post = currentPost();
    if (!post) {
      if (snapshot.kind === 'profile') {
        return {
          mode: 'creator',
          title: snapshot.creator?.displayName || snapshot.creator?.username || t('creator'),
          author: snapshot.creator?.username || '',
          cover: snapshot.creator?.avatar || '',
          sub: t('profileBatch'),
          mediaCount: creatorPosts.size
        };
      }
      return null;
    }
    return {
      mode: pageType(post),
      title: post.title || t('instagramPost'),
      author: post.author?.username || '',
      cover: coverUrl(post, post.media?.[0]),
      sub: [pageTypeLabel(post), t('mediaCount', { count: post.media?.length || 0 })].join(' · '),
      mediaCount: post.media?.length || 0,
      qualities: (() => {
        const resource = pickResource(post.media?.[0]);
        return resource?.width ? [resource.width + 'x' + resource.height] : [];
      })()
    };
  }

  function publishPopupInfo() {
    if (window !== window.top) return;
    const info = popupInfo();
    const root = document.getElementById('instagram-dl-root');
    if (root) {
      if (info) root.setAttribute('data-popup-info', JSON.stringify(info));
      else root.removeAttribute('data-popup-info');
    }
    if (!info) return;
    DownloaderKit.runtime.storageSet({ 'instagram-dl-popup-info-v1': { at: Date.now(), tabUrl: location.href, info } }, EXT).catch(() => {});
    EXT.runtime.sendMessage({ type: 'INSTAGRAM_DL_PAGE_INFO', url: location.href, info }, () => { void EXT.runtime.lastError; });
  }

  let snapshotReadToken = 0;
  async function onSnapshot(payload) {
    if (!payload || (payload.url && payload.url !== location.href)) return;
    syncViewerScope();
    const readToken = ++snapshotReadToken;
    const readUrl = location.href;
    const detailRoute = Model.routeFromUrl(readUrl);
    if (detailRoute.kind === 'unsupported') {
      payload = { ...payload, kind: 'unsupported', post: null, posts: [], stories: [] };
      viewedPost = null;
      viewedPostArticle = null;
      viewedPostLoading = false;
      viewedPostToken += 1;
      activeMode = 'current';
    }
    if (['post', 'reel'].includes(detailRoute.kind) && detailRoute.shortcode) {
      let cached = resourceCache.get(detailRoute.shortcode);
      if (!creatorReady(cached || {})) {
        const result = await readResourceCache([detailRoute.shortcode]);
        cached = result?.posts?.find((post) => post.shortcode === detailRoute.shortcode);
      }
      if (readToken !== snapshotReadToken || readUrl !== location.href) return;
      if (cacheEntryUsable(cached) && creatorReady(cached) && cached.shortcode === detailRoute.shortcode) {
        resourceCache.set(detailRoute.shortcode, cached);
        payload = { ...payload, post: cached };
      }
    }
    if (detailRoute.kind === 'story' && payload.post && !postMatchesRoute(payload.post, detailRoute)) {
      payload = { ...payload, post: null, reason: detailRoute.storyId ? 'identityMismatch' : (payload.reason || 'unrecognized') };
    }
    if ((detailRoute.kind === 'post' || detailRoute.kind === 'reel') && payload.post
      && detailRoute.shortcode && payload.post.shortcode !== detailRoute.shortcode) {
      payload = { ...payload, post: null, reason: 'identityMismatch' };
    }
    const previousKind = snapshot.kind;
    const previousCreator = snapshot.creator;
    snapshot = payload;
    if (viewedPost?.shortcode && payload.post?.shortcode === viewedPost.shortcode && creatorReady(payload.post)) {
      viewedPost = viewedPostArticle ? mergeFeedAuthors(payload.post, viewedPostArticle) : payload.post;
      viewedPostLoading = false;
      cacheResolved(viewedPost);
    }
    syncFloatingEntry();
    const currentRoute = Model.routeFromUrl(location.href);
    if (['post', 'reel'].includes(currentRoute.kind) && currentRoute.shortcode &&
        !payload.post?.media?.some((item) => pickResource(item)?.url) &&
        !detailResolveAttempted.has(currentRoute.shortcode)) {
      detailResolveAttempted.add(currentRoute.shortcode);
      requestResolve([{ pageUrl: 'https://www.instagram.com/' + (currentRoute.kind === 'reel' ? 'reel' : 'p') + '/' + currentRoute.shortcode + '/', shortcode: currentRoute.shortcode, kind: currentRoute.kind }]);
    }
    if (payload.kind === 'profile') {
      const key = currentRoute.username || payload.creator?.username || location.pathname;
      if (key.toLowerCase() !== creatorKey) {
        creatorKey = key.toLowerCase();
        selectedPosts = new Set();
        creatorVisibleLimit = 60;
        if (!creatorCaches.has(creatorKey)) creatorCaches.set(creatorKey, new Map());
        creatorPosts = creatorCaches.get(creatorKey);
        while (creatorCaches.size > 5) {
          const oldest = creatorCaches.keys().next().value;
          creatorCaches.delete(oldest);
          creatorCategories.delete(oldest + ':posts');
          creatorCategories.delete(oldest + ':reels');
        }
        if (shell.panel?.isOpen?.()) scanDomCreatorPosts();
      }
    }
    if (payload.post) {
      const owner = payload.post.author?.username?.toLowerCase();
      cacheResolved(payload.post, creatorCaches.get(owner) || new Map());
    }
    const routeChanged = previousKind !== payload.kind || route !== location.href;
    if (routeChanged) {
      viewedPost = null;
      viewedPostLoading = false;
      viewedPostToken += 1;
      creatorPrepareToken += 1;
      creatorPreparing = false;
      creatorScan = { id: '', state: 'idle', stopRequested: false };
      creatorFilter = { type: 'all', download: 'all', resolve: 'all', query: '' };
      creatorCompletedCache = { at: 0, keys: new Set() };
      window.postMessage({ source: CONTENT_SOURCE, type: 'CANCEL_RESOLVE' }, location.origin);
      setStatus('', 'info');
      selectedPosts = new Set();
      creatorVisibleLimit = 60;
      if (payload.kind === 'profile') {
        const expectedUrl = location.href;
        setTimeout(() => { if (location.href === expectedUrl && snapshot.kind === 'profile') { scanDomCreatorPosts(); renderCreator(); } }, 600);
      }
      route = location.href;
      selectedMedia = new Set();
      mediaSelectionPost = '';
      if (payload.kind === 'profile') activeMode = 'creator';
      else if (payload.kind === 'story') activeMode = 'current';
      else activeMode = 'current';
    }
    if (!routeChanged && payload.kind === 'profile' &&
        previousCreator?.username === payload.creator?.username &&
        previousCreator?.displayName === payload.creator?.displayName &&
        previousCreator?.avatar === payload.creator?.avatar) return;
    renderView();
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== location.origin) return;
    if (event.data?.source === SOURCE && event.data?.type === 'SNAPSHOT') onSnapshot(event.data.payload).catch(() => {});
    if (event.data?.source === SOURCE && event.data?.type === 'RESOLVE_RESULT') {
      if (Number.isFinite(Number(event.data.epoch)) && Number(event.data.epoch) !== resolveEpoch) return;
      if (creatorScan.stopRequested && snapshot.kind === 'profile') return;
      if (event.data.ok === false && !event.data.post) {
        const code = String(event.data.errorCode || '');
        if (code === 'access_denied' || code === 'login_required' || code === 'rate_limited') {
          setStatus(code === 'rate_limited'
            ? (t('statusRateLimited') || 'Rate limited')
            : (code === 'login_required' ? (t('statusLoginRequired') || 'Login required') : (t('statusAccessDenied') || 'Access denied')), 'warn');
        }
        return;
      }
      const resolvedPost = event.data.post;
      if (!resolvedPost) return;
      const currentRoute = Model.routeFromUrl(location.href);
      const collectionPage = snapshot.kind === 'profile' && (snapshot.category === 'saved' || snapshot.category === 'tagged');
      const currentProfile = snapshot.kind === 'profile' && (collectionPage
        ? creatorPosts.has(resolvedPost.shortcode)
        : resolvedPost.author?.username?.toLowerCase() === String(creatorKey).toLowerCase());
      if (currentProfile && resolvedPost.shortcode && creatorPosts.has(resolvedPost.shortcode)) cacheResolved(resolvedPost);
      if (viewedPost?.shortcode && resolvedPost.shortcode === viewedPost.shortcode) {
        const resolved = { ...resolvedPost, views: resolvedPost.views ?? viewedPost.views, likes: resolvedPost.likes ?? viewedPost.likes, comments: resolvedPost.comments ?? viewedPost.comments };
        viewedPost = viewedPostArticle ? mergeFeedAuthors(resolved, viewedPostArticle) : resolved;
        cacheResolved(viewedPost);
      }
      if (postMatchesRoute(resolvedPost, currentRoute)) {
        snapshot.post = resolvedPost;
        if (snapshot.reason === 'identityMismatch' || snapshot.reason === 'unrecognized') snapshot.reason = '';
      }
      if (currentProfile || viewedPost?.shortcode === resolvedPost.shortcode || snapshot.post?.shortcode === resolvedPost.shortcode) renderView();
    }
  });
  window.addEventListener('popstate', () => {
    window.postMessage({ source: CONTENT_SOURCE, type: 'GET_SNAPSHOT' }, location.origin);
  });

  EXT.runtime.onMessage.addListener((message, _sender, respond) => {
    if (message?.type === 'INSTAGRAM_DL_GET_POST') {
      const shortcode = String(message.shortcode || '');
      const storyId = String(message.storyId || '');
      const highlightId = String(message.highlightId || '');
      const username = String(message.username || '');
      let post = null;
      if (shortcode) {
        post = snapshot.post?.shortcode === shortcode ? snapshot.post : null;
      } else if (message.kind === 'story' || message.kind === 'highlight') {
        const target = storyId || highlightId;
        const candidate = snapshot.post;
        if (candidate) {
          const userOk = !username || String(candidate.author?.username || '').toLowerCase() === username.toLowerCase();
          const idOk = !target || Model.storyIdentityMatch(candidate, target)
            || (highlightId && String(candidate.highlightId || '') === highlightId);
          if (userOk && idOk) post = candidate;
        }
      }
      respond({ ok: true, post });
      return undefined;
    }
    if (message?.type === 'INSTAGRAM_DL_GET_INFO') {
      if (window !== window.top) return undefined;
      respond({ ok: true, data: { info: popupInfo() || { title: t('waitPost'), sub: t('waitPostDetail') } } });
      return undefined;
    }
    if (message?.type === 'INSTAGRAM_DL_OPEN_PANEL') {
      shell.open?.();
      setTimeout(() => { if (snapshot.kind === 'profile') scanDomCreatorPosts(); renderView(); }, 0);
      respond({ ok: true });
      return undefined;
    }
    if (message?.type === 'INSTAGRAM_DL_TASKS_CHANGED') {
      if (!jobPanelShouldPoll()) {
        clearTimeout(jobWatchTimer);
        return undefined;
      }
      clearTimeout(jobWatchTimer);
      jobWatchTimer = setTimeout(() => { refreshJobPanel().catch(() => {}); }, message.kind === 'progress' ? 900 : 280);
      return undefined;
    }
    return undefined;
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearTimeout(jobWatchTimer);
      return;
    }
    if (jobPanelShouldPoll()) refreshJobPanel().catch(() => {});
  });
  DownloaderKit.i18n?.ready?.then(() => {
    applyLanguage();
  }).catch(() => {});
  loadPrefs().then(() => {
    syncFloatingEntry();
  }).catch(() => {});
  window.postMessage({ source: CONTENT_SOURCE, type: 'GET_SNAPSHOT' }, location.origin);

  const fabPanel = document.getElementById('instagram-dl-panel');
  const toggleBtn = document.getElementById('instagram-dl-toggle');
  if (fabPanel && toggleBtn) {
    let toggleDragged = false;
    let dragActive = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let dragPanelLeft = 0;
    let dragPanelTop = 0;
    let dragMoved = false;
    let dragPointerId = null;
    const FAB_SIZE = 64;
    const FAB_MARGIN = 8;
    const FAB_POS_KEY = 'instagram-dl-fab-pos-v1';
    let customFabPosition = false;
    const defaultFabPos = () => clampFabPos(window.innerWidth - FAB_SIZE - 24, window.innerHeight - FAB_SIZE - 120);

    function clampFabPos(left, top) {
      const maxL = Math.max(FAB_MARGIN, window.innerWidth - FAB_SIZE - FAB_MARGIN);
      const maxT = Math.max(FAB_MARGIN, window.innerHeight - FAB_SIZE - FAB_MARGIN);
      return {
        left: Math.min(Math.max(left, FAB_MARGIN), maxL),
        top: Math.min(Math.max(top, FAB_MARGIN), maxT)
      };
    }

    function applyFabPos(left, top) {
      const pos = clampFabPos(left, top);
      fabPanel.style.left = pos.left + 'px';
      fabPanel.style.top = pos.top + 'px';
      fabPanel.style.right = 'auto';
      fabPanel.style.bottom = 'auto';
      scheduleFeedPosition();
      return pos;
    }

    function onFabPointerMove(event) {
      if (!dragActive || event.pointerId !== dragPointerId) return;
      const dx = event.clientX - dragStartX;
      const dy = event.clientY - dragStartY;
      if (!dragMoved && Math.abs(dx) + Math.abs(dy) > 6) {
        dragMoved = true;
        toggleDragged = true;
        toggleBtn.classList.add('dragging');
      }
      if (dragMoved) {
        customFabPosition = true;
        event.preventDefault();
        applyFabPos(dragPanelLeft + dx, dragPanelTop + dy);
      }
    }

    function onFabPointerUp(event) {
      if (!dragActive || event.pointerId !== dragPointerId) return;
      dragActive = false;
      dragPointerId = null;
      document.removeEventListener('pointermove', onFabPointerMove, true);
      document.removeEventListener('pointerup', onFabPointerUp, true);
      document.removeEventListener('pointercancel', onFabPointerUp, true);
      toggleBtn.classList.remove('dragging');
      fabPanel.style.transition = '';
      if (dragMoved) {
        const rect = fabPanel.getBoundingClientRect();
        const pos = applyFabPos(rect.left, rect.top);
        DownloaderKit.runtime.storageSet({ [FAB_POS_KEY]: pos }, EXT).catch(() => {});
      }
      setTimeout(() => { toggleDragged = false; }, 120);
    }

    toggleBtn.addEventListener('click', (event) => {
      if (!toggleDragged) {
        if (shell.panel?.isOpen?.()) return;
        activeMode = snapshot.kind === 'profile' ? 'creator' : 'current';
        viewedPost = null;
        viewedPostArticle = null;
        viewedPostToken += 1;
        viewedPostLoading = false;
        window.postMessage({ source: CONTENT_SOURCE, type: 'GET_SNAPSHOT' }, location.origin);
        setTimeout(() => { renderView(); positionFeedPanel(); }, 0);
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
    new MutationObserver(() => {
      syncFloatingEntry();
      scheduleFeedPosition();
    }).observe(toggleBtn, { attributes: true, attributeFilter: ['aria-expanded'] });
    toggleBtn.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      dragActive = true;
      dragMoved = false;
      toggleDragged = false;
      dragPointerId = event.pointerId;
      dragStartX = event.clientX;
      dragStartY = event.clientY;
      const rect = fabPanel.getBoundingClientRect();
      dragPanelLeft = rect.right - FAB_SIZE;
      dragPanelTop = rect.bottom - FAB_SIZE;
      if (fabPanel.style.left && fabPanel.style.left !== 'auto') {
        dragPanelLeft = parseFloat(fabPanel.style.left) || dragPanelLeft;
        dragPanelTop = parseFloat(fabPanel.style.top) || dragPanelTop;
      }
      fabPanel.style.transition = 'none';
      applyFabPos(dragPanelLeft, dragPanelTop);
      document.addEventListener('pointermove', onFabPointerMove, true);
      document.addEventListener('pointerup', onFabPointerUp, true);
      document.addEventListener('pointercancel', onFabPointerUp, true);
    });
    toggleBtn.addEventListener('dragstart', (event) => event.preventDefault());

    const defaultPos = defaultFabPos();
    applyFabPos(defaultPos.left, defaultPos.top);
    DownloaderKit.runtime.storageGet([FAB_POS_KEY], EXT).then((data) => {
      const pos = data?.[FAB_POS_KEY];
      if (pos && Number.isFinite(pos.left) && Number.isFinite(pos.top)) {
        customFabPosition = true;
        applyFabPos(pos.left, pos.top);
      }
    }).catch(() => {});

    let fabResizeTimer = 0;
    window.addEventListener('resize', () => {
      clearTimeout(fabResizeTimer);
      fabResizeTimer = setTimeout(() => {
        if (!customFabPosition) {
          const pos = defaultFabPos();
          applyFabPos(pos.left, pos.top);
          scheduleFeedPosition();
          return;
        }
        const left = parseFloat(fabPanel.style.left);
        const top = parseFloat(fabPanel.style.top);
        if (!Number.isFinite(left) || !Number.isFinite(top)) return;
        const pos = applyFabPos(left, top);
        scheduleFeedPosition();
        DownloaderKit.runtime.storageSet({ [FAB_POS_KEY]: pos }, EXT).catch(() => {});
      }, 100);
    });
  }
})();
