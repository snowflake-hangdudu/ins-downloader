// Publish preferences early; catch sponsored articles already rendered at startup.
(() => {
  const api = typeof browser !== 'undefined' ? browser : chrome;
  let current;
  let scheduled = false;
  const hiddenArticles = new Map();
  const marker = 'data-instagram-dl-sponsored';
  const labels = new Set(['sponsored', '赞助内容', '贊助內容', '赞助', '贊助',
    '広告', '광고', 'sponsorisé', 'gesponsert', 'patrocinado', 'publicidad', 'реклама']);
  const style = document.createElement('style');
  style.textContent = `article[${marker}] { display: none !important; }`;
  function scan() {
    scheduled = false;
    const enabled = current && current['instagram-dl-settings-v1']?.hideAds !== false && location.pathname === '/';
    for (const [article, label] of hiddenArticles) {
      if (!enabled || !article.isConnected || !article.contains(label) || !labels.has(label.textContent.trim().toLowerCase())) {
        article.removeAttribute(marker);
        hiddenArticles.delete(article);
      }
    }
    if (!enabled) return;
    if (!style.isConnected) (document.head || document.documentElement)?.append(style);
    for (const article of document.querySelectorAll('article')) {
      if (hiddenArticles.has(article)) continue;
      const media = [...article.querySelectorAll('video, img')].find(node => node.getBoundingClientRect().width >= 150);
      if (!media) continue;
      const mediaTop = media.getBoundingClientRect().top;
      for (const label of article.querySelectorAll('span, a')) {
        if (label.children.length || !labels.has(label.textContent.trim().toLowerCase())) continue;
        const rect = label.getBoundingClientRect();
        // Only visible metadata before the media; captions and comments are excluded.
        if (rect.width <= 0 || rect.height <= 0 || rect.bottom > mediaTop + 2 ||
            !(label.compareDocumentPosition(media) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
        hiddenArticles.set(article, label);
        article.setAttribute(marker, '');
        break;
      }
    }
  }
  function scheduleScan() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(scan, 100);
  }
  let lastPath = location.pathname;
  new MutationObserver(records => {
    if (lastPath !== location.pathname) {
      lastPath = location.pathname;
      scheduleScan();
      return;
    }
    if (!current || current['instagram-dl-settings-v1']?.hideAds === false || location.pathname !== '/') return;
    // Progress bars, chat updates and the extension panel should not rescan the feed.
    const touchesArticle = records.some(record => {
      const target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
      if (target?.closest?.('article')) return true;
      return [...record.addedNodes, ...record.removedNodes].some(node =>
        node.nodeType === 1 && (node.matches?.('article') || node.querySelector?.('article')));
    });
    if (touchesArticle) scheduleScan();
  }).observe(document, { childList: true, subtree: true, characterData: true });
  window.addEventListener('popstate', scheduleScan);
  document.addEventListener('load', event => {
    if (event.target?.closest?.('article')) scheduleScan();
  }, true);
  const publish = (stored) => {
    current = stored;
    window.postMessage({ source: 'instagram-downloader-content', type: 'AD_SETTINGS', hideAds: stored?.['instagram-dl-settings-v1']?.hideAds !== false }, location.origin);
    scheduleScan();
  };
  window.addEventListener('message', (event) => {
    if (event.source === window && event.origin === location.origin && event.data?.source === 'instagram-downloader-page-agent' && event.data.type === 'AD_SETTINGS_REQUEST' && current) publish(current);
  });
  if (typeof browser !== 'undefined') api.storage.local.get('instagram-dl-settings-v1').then(publish).catch(() => {});
  else api.storage.local.get('instagram-dl-settings-v1', stored => {
    if (!api.runtime.lastError) publish(stored);
  });
  api.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes['instagram-dl-settings-v1']) publish({ 'instagram-dl-settings-v1': changes['instagram-dl-settings-v1'].newValue }); });
})();
