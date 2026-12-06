(function initLocalConfig(root, factory) {
  const api = factory();
  root.DownloaderKit = root.DownloaderKit || {};
  root.DownloaderKit.localConfig = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function localConfigFactory() {
  const EMPTY_CONTENT = Object.freeze({
    notice: { enabled: false, title: '公告', body: '', pinned: [], recent: [], knownIssues: [], roadmap: {} },
    coop: { enabled: false, title: '开发合作', body: '' },
    rating: { enabled: false, url: '', edge: '', chrome: '', firefox: '', minSuccess: 3, minimumVersion: '' }
  });

  function section(value) {
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  }

  function mergeLocalContent(value, defaults) {
    const source = section(value);
    const base = defaults || EMPTY_CONTENT;
    const notice = { ...section(base.notice), ...section(source.notice) };
    notice.roadmap = { ...section(base.notice?.roadmap), ...section(source.notice?.roadmap) };
    return {
      notice,
      coop: { ...section(base.coop), ...section(source.coop) },
      rating: { ...section(base.rating), ...section(source.rating) }
    };
  }

  function httpsUrl(value) {
    try {
      const url = new URL(String(value || ''));
      return url.protocol === 'https:' ? url.href : '';
    } catch (_) {
      return '';
    }
  }

  function pickRatingUrl(rating, store) {
    const data = section(rating);
    const href = httpsUrl(data[store]);
    if (!href) return '';
    const host = new URL(href).hostname.toLowerCase();
    const hosts = { edge: ['microsoftedge.microsoft.com'], chrome: ['chromewebstore.google.com', 'chrome.google.com'], firefox: ['addons.mozilla.org'] };
    return hosts[store]?.includes(host) ? href : '';
  }

  function compareVersions(left, right) {
    const a = String(left || '').split('.').map((part) => Number(part) || 0);
    const b = String(right || '').split('.').map((part) => Number(part) || 0);
    const length = Math.max(a.length, b.length);
    for (let i = 0; i < length; i += 1) {
      if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0) ? 1 : -1;
    }
    return 0;
  }

  function ratingEnabled(rating, version, store) {
    const data = section(rating);
    if (data.enabled !== true || !pickRatingUrl(data, store)) return false;
    return !data.minimumVersion || compareVersions(version, data.minimumVersion) >= 0;
  }


  return {
    EMPTY_CONTENT,
    mergeLocalContent,
    httpsUrl,
    pickRatingUrl,
    compareVersions,
    ratingEnabled
  };
});
