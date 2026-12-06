(function initDownloadThemes(root, factory) {
  const api = factory();
  root.DownloaderKit = root.DownloaderKit || {};
  root.DownloaderKit.theme = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function themeFactory() {
  const THEME_ID = /^[a-z][a-z0-9-]{0,40}$/;
  const VARIABLE_NAMES = ['background', 'surface', 'surfaceHover', 'surfaceStrong', 'border', 'borderSoft', 'textPrimary', 'textSecondary', 'textMuted', 'primary', 'primaryStrong', 'primaryHover', 'primarySoft', 'primaryBorder', 'accent', 'accentSecondary'];
  const APPLIED_VARIABLES = [
    ...VARIABLE_NAMES.flatMap((name) => {
      const suffix = name.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
      return ['--theme-' + suffix, '--dl-' + suffix];
    }),
    '--dl-bg', '--dl-surface', '--dl-border', '--dl-text', '--dl-text-secondary', '--dl-text-muted', '--dl-header-text',
    '--dl-primary', '--dl-primary-strong', '--dl-primary-hover', '--dl-primary-soft', '--dl-primary-border', '--dl-accent', '--dl-accent-strong', '--dl-accent-soft',
    '--bg', '--surface', '--surface-hover', '--surface-strong', '--border', '--border-soft', '--text', '--text-primary', '--text-secondary', '--text-muted', '--muted', '--soft-muted',
    '--brand', '--brand-strong', '--brand-hover', '--brand-soft', '--brand-border', '--brand-cta', '--brand-header', '--brand-preview',
    '--theme-gradient-background', '--theme-gradient-button', '--theme-gradient-preview', '--theme-gradient-header', '--theme-surface-blur', '--theme-header-blur', '--theme-noise-opacity', '--theme-shadow'
  ];

  function paint(element, theme, fallback) {
    if (!element?.dataset || !element.style) return;
    element.dataset.theme = theme ? theme.id : fallback;
    if (!theme) {
      element.removeAttribute('data-theme-mode');
      element.style.removeProperty('color-scheme');
      APPLIED_VARIABLES.forEach((name) => element.style.removeProperty(name));
      return;
    }
    element.dataset.themeMode = theme.mode || 'dark';
    element.style.colorScheme = theme.mode || 'dark';
    const colors = theme.colors || {};
    for (const name of VARIABLE_NAMES) {
      const value = colors[name];
      const suffix = name.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
      if (value != null) {
        element.style.setProperty('--theme-' + suffix, value);
        element.style.setProperty('--dl-' + suffix, value);
      }
    }
    const gradients = theme.gradients || {};
    const effects = theme.effects || {};
    const set = (name, value) => { if (value != null) element.style.setProperty(name, value); };
    set('--dl-bg', colors.background); set('--dl-surface', colors.surface); set('--dl-border', colors.border);
    set('--dl-text', colors.textPrimary); set('--dl-text-secondary', colors.textSecondary); set('--dl-text-muted', colors.textMuted);
    set('--dl-header-text', colors.textPrimary); set('--dl-primary', colors.primary); set('--dl-primary-strong', colors.primaryStrong);
    set('--dl-primary-hover', colors.primaryHover); set('--dl-primary-soft', colors.primarySoft); set('--dl-primary-border', colors.primaryBorder);
    set('--dl-accent', colors.accent || colors.primary); set('--dl-accent-strong', colors.accentSecondary || colors.primaryStrong); set('--dl-accent-soft', colors.primarySoft);
    set('--bg', colors.background); set('--surface', colors.surface); set('--surface-hover', colors.surfaceHover); set('--surface-strong', colors.surfaceStrong);
    set('--border', colors.border); set('--border-soft', colors.borderSoft); set('--text', colors.textPrimary); set('--text-primary', colors.textPrimary);
    set('--text-secondary', colors.textSecondary); set('--text-muted', colors.textMuted); set('--muted', colors.textSecondary); set('--soft-muted', colors.textMuted);
    set('--brand', colors.primary); set('--brand-strong', colors.primaryStrong); set('--brand-hover', colors.primaryHover); set('--brand-soft', colors.primarySoft); set('--brand-border', colors.primaryBorder);
    set('--brand-strong', colors.primaryStrong); set('--brand-hover', colors.primaryHover); set('--brand-soft', colors.primarySoft); set('--brand-border', colors.primaryBorder);
    set('--brand-cta', gradients.primaryButton); set('--brand-header', gradients.header); set('--brand-preview', gradients.preview);
    element.style.setProperty('--theme-gradient-background', gradients.background || 'none');
    element.style.setProperty('--theme-gradient-button', gradients.primaryButton || 'none');
    element.style.setProperty('--theme-gradient-preview', gradients.preview || 'none');
    element.style.setProperty('--theme-gradient-header', gradients.header || 'none');
    element.style.setProperty('--theme-surface-blur', effects.surfaceBlur || '0px');
    element.style.setProperty('--theme-header-blur', effects.headerBlur || '0px');
    element.style.setProperty('--theme-noise-opacity', String(effects.noiseOpacity ?? 0));
    element.style.setProperty('--theme-shadow', effects.shadow || 'none');
  }

  async function loadCatalog() {
    const api = globalThis.DownloaderKit?.runtime?.getApi?.();
    if (!api?.runtime?.getURL) return [];
    try {
      const response = await fetch(api.runtime.getURL('shared/themes.json'));
      if (!response.ok) return [];
      const data = await response.json();
      if (!Array.isArray(data?.themes)) return [];
      const seen = new Set();
      return data.themes.filter((theme) => {
        if (!theme || !THEME_ID.test(theme.id || '') || typeof theme.name !== 'string') return false;
        if (seen.has(theme.id) || !theme.colors || !theme.gradients) return false;
        seen.add(theme.id);
        return true;
      });
    } catch (_) {
      return [];
    }
  }

  function createController(options) {
    const opts = options || {};
    const api = globalThis.DownloaderKit?.runtime?.getApi?.();
    const storage = api?.storage?.local;
    const storageKey = String(opts.storageKey || 'downloadKitTheme_v1');
    const fallback = String(opts.fallbackTheme || 'default');
    const roots = new Set();
    let catalog = [];
    let selected = 'default';

    function isAvailable(value) {
      return value === 'default' || catalog.some((theme) => theme.id === value);
    }

    function apply(rootElement) {
      paint(rootElement, selected === 'default' ? null : catalog.find((theme) => theme.id === selected), fallback);
    }

    function applyAll() {
      for (const element of roots) apply(element);
    }

    async function set(value) {
      await ready;
      const next = isAvailable(value) ? value : 'default';
      const previous = selected;
      selected = next;
      applyAll();
      try {
        if (storage) await storage.set({ [storageKey]: selected });
      } catch (error) {
        selected = previous;
        applyAll();
        throw error;
      }
      return selected;
    }

    const ready = Promise.all([
      loadCatalog(),
      storage ? storage.get(storageKey) : Promise.resolve({})
    ]).then(([definitions, data]) => {
      catalog = definitions;
      const saved = data?.[storageKey];
      selected = isAvailable(saved) ? saved : 'default';
      applyAll();
      return { themes: list(), selected };
    }).catch(() => {
      catalog = [];
      selected = 'default';
      applyAll();
      return { themes: list(), selected };
    });

    const onStorageChanged = (changes, areaName) => {
      if (areaName !== 'local' || !Object.prototype.hasOwnProperty.call(changes, storageKey)) return;
      const next = changes[storageKey]?.newValue;
      selected = isAvailable(next) ? next : 'default';
      applyAll();
    };
    api?.storage?.onChanged?.addListener?.(onStorageChanged);

    function list() {
      return [{ id: 'default', name: '平台默认' }, ...catalog.map(({ id, name }) => ({ id, name }))];
    }

    function preview(id) {
      if (id === 'default') return '';
      return catalog.find((theme) => theme.id === id)?.gradients?.preview || '';
    }

    return {
      ready,
      list,
      preview,
      current: () => selected,
      attach(element) {
        roots.add(element);
        apply(element);
        return () => roots.delete(element);
      },
      set,
      destroy() { api?.storage?.onChanged?.removeListener?.(onStorageChanged); roots.clear(); }
    };
  }

  return { loadCatalog, createController };
});
