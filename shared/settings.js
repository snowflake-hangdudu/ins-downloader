(function (root) {
  const kit = root.DownloaderKit = root.DownloaderKit || {};
  const TOKENS = ['title', 'author', 'id', 'shortcode', 'mediaId', 'index', 'partTitle', 'quality', 'format', 'date', 'publishDate', 'downloadDate', 'views', 'likes', 'comments', 'type', 'year', 'month'];
  const DIR_TOKENS = ['author', 'username', 'shortcode', 'id', 'type', 'year', 'month', 'title'];
  const FOLDER_LAYOUTS = ['flat', 'author', 'author-type', 'author-month', 'author-shortcode', 'archive'];

  function err(key, fallback) {
    try {
      const translated = kit.i18n?.t?.(key);
      if (translated && translated !== key) return translated;
    } catch (_) {}
    return fallback;
  }

  function validate(value) {
    const template = String(value || '').trim();
    if (!template || template.length > 180) throw new Error(err('filenameTemplateLength', 'Filename template must be 1–180 characters'));
    if (/[\\/<>:"|?*\x00-\x1f]/.test(template)) throw new Error(err('filenameTemplateIllegal', 'Filename template cannot contain path or illegal characters'));
    const rest = template.replace(/\{([a-zA-Z]+)\}/g, (_, token) => {
      if (!TOKENS.includes(token)) throw new Error(err('filenameUnknownField', 'Unknown field: ') + token);
      return '';
    });
    if (/[{}]/.test(rest)) throw new Error(err('filenameFieldFormat', 'Fields must look like {title}'));
    return template;
  }

  function validateDirectoryTemplate(value) {
    const template = String(value || '').trim();
    if (!template) return '';
    if (template.length > 180) throw new Error(err('directoryTemplateLength', 'Directory template must be at most 180 characters'));
    if (/^[\\/]/.test(template) || /^[a-zA-Z]:/.test(template) || /(^|[\\/])\.\.([\\/]|$)/.test(template)) {
      throw new Error(err('directoryTemplateIllegal', 'Directory template must be a relative path without ..'));
    }
    const rest = template.replace(/\{([a-zA-Z]+)\}/g, (_, token) => {
      if (!DIR_TOKENS.includes(token)) throw new Error(err('directoryUnknownField', 'Unknown directory field: ') + token);
      return 'x';
    });
    if (/[{}]/.test(rest)) throw new Error(err('filenameFieldFormat', 'Fields must look like {title}'));
    if (/[<>:"|?*\x00-\x1f]/.test(rest.replace(/[\\/]/g, ''))) {
      throw new Error(err('directoryTemplateIllegal', 'Directory template must be a relative path without ..'));
    }
    return template;
  }

  function filename(template, meta = {}, format = 'mp4') {
    const ext = String(format).toLowerCase();
    if (!/^[a-z0-9]{1,10}$/.test(ext)) throw new Error(err('invalidFileFormat', 'Invalid file format'));
    const publishDate = meta.publishDate || meta.date || 'unknown-date';
    const downloadDate = meta.downloadDate || new Date().toISOString().slice(0, 10);
    const dateToken = String(publishDate || 'unknown-date');
    const knownDate = /^\d{4}-\d{2}(?:-\d{2})?$/.test(dateToken);
    const values = {
      title: meta.title || 'untitled',
      author: meta.author || '',
      id: meta.id || '',
      shortcode: meta.shortcode || meta.id || '',
      mediaId: meta.mediaId || '',
      index: meta.index == null ? 1 : meta.index,
      partTitle: meta.partTitle || '',
      quality: meta.quality || '',
      views: meta.views == null ? '' : meta.views,
      likes: meta.likes == null ? '' : meta.likes,
      comments: meta.comments == null ? '' : meta.comments,
      type: meta.type || '',
      year: knownDate ? dateToken.slice(0, 4) : 'unknown-date',
      month: knownDate ? dateToken.slice(0, 7) : 'unknown-date',
      date: knownDate ? dateToken : 'unknown-date',
      publishDate: knownDate ? dateToken : 'unknown-date',
      downloadDate,
      format: ext
    };
    const base = validate(template).replace(/\{([a-zA-Z]+)\}/g, (_, token) => String(values[token] ?? ''))
      .replace(/[\\/<>:"|?*\x00-\x1f]/g, '_').replace(/[. ]+$/g, '').slice(0, 180) || 'untitled';
    const stem = base.replace(/\.[^.]+$/i, '');
    const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(base) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(stem);
    return (reserved ? '_' : '') + base + '.' + ext;
  }

  function normalizePrefs(raw) {
    const folderLayout = FOLDER_LAYOUTS.includes(raw?.folderLayout) ? raw.folderLayout : 'flat';
    let directoryTemplate = '';
    try { directoryTemplate = validateDirectoryTemplate(raw?.directoryTemplate || ''); }
    catch (_) { directoryTemplate = ''; }
    let filenameTemplate = '{title} - {author}';
    try { filenameTemplate = validate(raw?.filenameTemplate || '{title} - {author}'); }
    catch (_) {
      // Keep a previously stored custom template when present but only soft-invalid under other keys.
      filenameTemplate = typeof raw?.filenameTemplate === 'string' && raw.filenameTemplate.trim()
        ? raw.filenameTemplate.trim().slice(0, 180)
        : '{title} - {author}';
      try { filenameTemplate = validate(filenameTemplate); }
      catch (_) { filenameTemplate = '{title} - {author}'; }
    }
    const concurrent = Math.min(3, Math.max(1, Number(raw?.maxConcurrentDownloads) || 1));
    return {
      version: Math.max(1, Number(raw?.version) || 1),
      revision: Math.max(0, Number(raw?.revision) || 0),
      filenameTemplate,
      directoryTemplate,
      folderLayout,
      creatorFolders: raw?.creatorFolders === true,
      carouselFolders: raw?.carouselFolders === true,
      saveMetadata: raw?.saveMetadata === true,
      zipPackaging: raw?.zipPackaging === true,
      imageConvert: ['original', 'jpeg', 'png', 'webp'].includes(raw?.imageConvert) ? raw.imageConvert : 'original',
      keepOriginalImages: raw?.keepOriginalImages !== false,
      extractAudio: raw?.extractAudio === true,
      validateMedia: raw?.validateMedia === true,
      panelLayout: ['auto', 'standard', 'compact'].includes(raw?.panelLayout) ? raw.panelLayout : 'auto',
      imageQuality: raw?.imageQuality === 'display' ? 'display' : 'highest',
      videoQuality: 'highest',
      maxConcurrentDownloads: concurrent,
      skipDownloaded: raw?.skipDownloaded !== false,
      recordHistory: raw?.recordHistory !== false,
      showFloatingButton: raw?.showFloatingButton !== false,
      downloadLocation: raw?.downloadLocation === 'ask' ? 'ask' : 'default',
      hideAds: raw?.hideAds !== false
    };
  }

  function create(options = {}) {
    const runtime = kit.runtime, key = options.storageKey || 'downloadKitSettings_v1';
    let value = normalizePrefs({ filenameTemplate: '{title}' });
    function normalize(raw) {
      return normalizePrefs(raw && typeof raw === 'object' ? raw : {});
    }
    const ready = runtime.storageGet(key).then(stored => { value = normalize(stored[key]); return { ...value }; }).catch(() => ({ ...value }));
    runtime.getApi?.().storage?.onChanged?.addListener((changes, areaName) => {
      if (areaName === 'local' && changes[key]) value = normalize(changes[key].newValue);
    });
    return {
      ready, current: () => ({ ...value }), tokens: TOKENS, dirTokens: DIR_TOKENS, folderLayouts: FOLDER_LAYOUTS,
      filename: (meta, format) => filename(value.filenameTemplate, meta, format),
      async save(template) {
        return this.patch({ filenameTemplate: template });
      },
      async patch(partial) {
        await ready;
        const latest = await runtime.storageGet(key).then((stored) => normalize(stored[key])).catch(() => ({ ...value }));
        const merged = normalize({ ...latest, ...partial, revision: (Number(latest.revision) || 0) + 1 });
        if (partial && Object.prototype.hasOwnProperty.call(partial, 'filenameTemplate')) {
          merged.filenameTemplate = validate(partial.filenameTemplate);
        }
        if (partial && Object.prototype.hasOwnProperty.call(partial, 'directoryTemplate')) {
          merged.directoryTemplate = validateDirectoryTemplate(partial.directoryTemplate);
        }
        await runtime.storageSet({ [key]: merged });
        value = merged;
        return { ...value };
      },
      reset() { return this.patch({ filenameTemplate: '{title}', directoryTemplate: '', folderLayout: 'flat', creatorFolders: false, carouselFolders: false, saveMetadata: false, zipPackaging: false }); }
    };
  }
  kit.settings = { create, validate, validateDirectoryTemplate, filename, normalizePrefs, TOKENS, DIR_TOKENS, FOLDER_LAYOUTS };
  if (typeof module === 'object' && module.exports) module.exports = kit.settings;
})(globalThis);
