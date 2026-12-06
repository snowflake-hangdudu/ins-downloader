(function initInstagramDownloaderModel(root) {
  'use strict';

  const AVATAR_HINT = /profile.?pic|profile.?photo|s150x150|s320x320|\/v\/t51\.\d+-19\//i;
  const STATIC_HINT = /\/static\/|\/rsrc\.php|instagram\.com\/accounts\//i;
  const THUMB_HINT = /s150x150|s240x240|s320x320|p150x150/i;

  function text(value, limit) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, limit || 500);
  }

  function httpsUrl(value) {
    const raw = String(value || '').trim();
    if (!raw || raw.startsWith('blob:') || raw.startsWith('data:')) return '';
    try {
      const url = new URL(raw, 'https://www.instagram.com/');
      if (url.protocol !== 'https:') return '';
      return url.href;
    } catch (_) {
      return '';
    }
  }

  function hostOf(value) {
    try { return new URL(value).hostname.toLowerCase(); } catch (_) { return ''; }
  }

  function isMediaHost(url) {
    const host = hostOf(url);
    if (!host) return false;
    if (host === 'www.instagram.com' || host === 'instagram.com') return false;
    return /(^|\.)(cdninstagram\.com|fbcdn\.net|instagram\.com)$/i.test(host);
  }

  function allowedMediaUrl(url) {
    const href = httpsUrl(url);
    return href && isMediaHost(href) ? href : '';
  }

  function looksLikeAvatar(url) {
    return AVATAR_HINT.test(String(url || ''));
  }

  function looksLikeThumb(url) {
    return THUMB_HINT.test(String(url || ''));
  }

  function shortcodeOf(value) {
    const raw = text(value, 80);
    if (/^[A-Za-z0-9_-]{5,15}$/.test(raw) && !/^\d+$/.test(raw)) return raw;
    const href = String(value || '');
    const match = href.match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]{5,15})/i);
    return match ? match[1] : '';
  }

  function idOf(value) {
    const raw = text(value, 80);
    if (/^\d+$/.test(raw)) return raw;
    const fromPk = String(value || '').split('_')[0];
    return /^\d+$/.test(fromPk) ? fromPk : '';
  }

  function unixTime(value) {
    const num = Number(value);
    if (!Number.isFinite(num) || num <= 0) return '';
    const ms = num > 1e12 ? num : num * 1000;
    try { return new Date(ms).toISOString(); } catch (_) { return ''; }
  }

  function captionText(value) {
    if (!value) return '';
    if (typeof value === 'string') return String(value).replace(/\r/g, '').trim().slice(0, 2000);
    if (typeof value.text === 'string') return String(value.text).replace(/\r/g, '').trim().slice(0, 2000);
    const edges = value.edges || value.edge_media_to_caption?.edges;
    if (Array.isArray(edges) && edges[0]?.node?.text) return String(edges[0].node.text).replace(/\r/g, '').trim().slice(0, 2000);
    return '';
  }

  function postTitle(caption, id) {
    const line = text(String(caption || '').split(/\r?\n/)[0], 100);
    const cleaned = line.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim();
    return cleaned || ('Instagram Post ' + (id || 'media'));
  }

  function authorFrom(node) {
    const user = node?.user || node?.owner || node?.author || {};
    return {
      id: idOf(user.pk || user.id) || text(user.pk || user.id, 80),
      username: text(user.username || user.unique_id, 80).replace(/^@/, ''),
      displayName: text(user.full_name || user.fullName || user.username, 120),
      avatar: allowedMediaUrl(user.profile_pic_url_hd || user.profile_pic_url || user.profilePicUrl) || httpsUrl(user.profile_pic_url)
    };
  }

  function candidate(url, extra) {
    const href = allowedMediaUrl(url);
    if (!href) return null;
    const width = Math.max(0, Number(extra?.width || extra?.config_width) || 0);
    const height = Math.max(0, Number(extra?.height || extra?.config_height) || 0);
    return {
      url: href,
      mime: text(extra?.mime || extra?.mime_type, 80),
      width,
      height,
      bitrate: Math.max(0, Number(extra?.bitrate) || 0),
      sizeBytes: Math.max(0, Number(extra?.sizeBytes || extra?.size) || 0),
      source: text(extra?.source, 40) || 'structured',
      backupUrls: []
    };
  }

  function dedupeCandidates(list) {
    const seen = new Set();
    const result = [];
    (Array.isArray(list) ? list : []).forEach((item) => {
      if (!item?.url) return;
      const key = item.url + '|' + (item.width || 0) + '|' + (item.height || 0);
      if (seen.has(key)) return;
      seen.add(key);
      result.push(item);
    });
    return result;
  }

  function area(item) {
    return (Number(item?.width) || 0) * (Number(item?.height) || 0);
  }

  function sortImageCandidates(list) {
    return dedupeCandidates(list).sort((a, b) => {
      const aThumb = looksLikeThumb(a.url) || looksLikeAvatar(a.url) ? 1 : 0;
      const bThumb = looksLikeThumb(b.url) || looksLikeAvatar(b.url) ? 1 : 0;
      if (aThumb !== bThumb) return aThumb - bThumb;
      if (area(b) !== area(a)) return area(b) - area(a);
      const sourceRank = (item) => item.source === 'structured' ? 3 : item.source === 'srcset' ? 2 : 1;
      if (sourceRank(b) !== sourceRank(a)) return sourceRank(b) - sourceRank(a);
      return Math.max(b.width, b.height) - Math.max(a.width, a.height);
    });
  }

  function sortVideoCandidates(list) {
    return dedupeCandidates(list).sort((a, b) => {
      const sourceRank = (item) => item.source === 'structured' ? 2 : 1;
      if (area(b) !== area(a)) return area(b) - area(a);
      if ((b.bitrate || 0) !== (a.bitrate || 0)) return (b.bitrate || 0) - (a.bitrate || 0);
      if (sourceRank(b) !== sourceRank(a)) return sourceRank(b) - sourceRank(a);
      return (b.sizeBytes || 0) - (a.sizeBytes || 0);
    });
  }

  function pickBest(list, kind) {
    const sorted = kind === 'video' ? sortVideoCandidates(list) : sortImageCandidates(list);
    if (!sorted.length) return null;
    const primary = { ...sorted[0], backupUrls: [...new Set(sorted.slice(1).map((item) => item.url).filter((url) => url && url !== sorted[0].url))].slice(0, 12) };
    return primary;
  }

  function imageCandidatesFromApi(node, source) {
    const list = [];
    const versions = node?.image_versions2?.candidates || node?.image_versions2?.additional_candidates;
    const extras = [];
    if (Array.isArray(node?.image_versions2?.candidates)) extras.push(...node.image_versions2.candidates);
    if (node?.image_versions2?.additional_candidates?.igtv_first_frame) extras.push(node.image_versions2.additional_candidates.igtv_first_frame);
    if (Array.isArray(versions)) extras.push(...(Array.isArray(versions) ? versions : []));
    extras.forEach((item) => {
      const next = candidate(item?.url, { ...item, source: source || 'structured' });
      if (next) list.push(next);
    });
    (Array.isArray(node?.display_resources) ? node.display_resources : []).forEach((item) => {
      const next = candidate(item?.src, { width: item?.config_width, height: item?.config_height, source: source || 'structured' });
      if (next) list.push(next);
    });
    ['display_url', 'display_src', 'thumbnail_src', 'thumbnail_url', 'image_url'].forEach((key) => {
      const known = list.find((item) => item.url === node?.[key]);
      const thumbnail = /^thumbnail_/.test(key);
      const resize = String(node?.[key] || '').match(/(?:^|[\/_])(?:s|p)(\d+)x(\d+)(?:[\/_.,?&]|$)/i);
      const width = known?.width || (resize ? Number(resize[1]) : thumbnail ? 0 : node?.original_width || node?.dimensions?.width || node?.width);
      const height = known?.height || (resize ? Number(resize[2]) : thumbnail ? 0 : node?.original_height || node?.dimensions?.height || node?.height);
      const next = candidate(node?.[key], { width, height, source: source || 'structured' });
      if (next) list.push(next);
    });
    return sortImageCandidates(list);
  }

  function mergeMediaCandidates(previous, incoming) {
    if (!previous) return incoming;
    const images = sortImageCandidates([...(incoming?.imageCandidates || []), ...(previous.imageCandidates || [])]);
    const videos = sortVideoCandidates([...(incoming?.videoCandidates || []), ...(previous.videoCandidates || [])]);
    return { ...previous, ...incoming, originalMediaId: incoming?.originalMediaId || previous.originalMediaId, imageCandidates: images, videoCandidates: videos,
      posterUrl: images[0]?.url || incoming?.posterUrl || previous.posterUrl || '' };
  }

  function videoCandidatesFromApi(node, source) {
    const list = [];
    (Array.isArray(node?.video_versions) ? node.video_versions : []).forEach((item) => {
      const next = candidate(item?.url, { ...item, mime: 'video/mp4', source: source || 'structured' });
      if (next) list.push(next);
    });
    ['video_url', 'video_dash_manifest'].forEach((key) => {
      if (key === 'video_dash_manifest') return;
      const next = candidate(node?.[key], { width: node?.original_width, height: node?.original_height, mime: 'video/mp4', source: source || 'structured' });
      if (next) list.push(next);
    });
    (Array.isArray(node?.video_resources) ? node.video_resources : []).forEach((item) => {
      const next = candidate(item?.src || item?.url, { width: item?.config_width, height: item?.config_height, mime: 'video/mp4', source: source || 'structured' });
      if (next) list.push(next);
    });
    return sortVideoCandidates(list);
  }

  function mediaTypeOf(node, fallback) {
    if (fallback) return fallback;
    if (Number(node?.media_type) === 2 || node?.is_video === true || text(node?.__typename).toLowerCase().includes('video')) return 'video';
    if (Number(node?.media_type) === 1) return 'image';
    if (videoCandidatesFromApi(node).length) return 'video';
    return 'image';
  }

  function pageKindOf(node, routeKind) {
    const product = text(node?.product_type || node?.media_product_type).toLowerCase();
    if (routeKind === 'story' || product === 'story') return 'story';
    if (routeKind === 'reel' || product === 'clips' || product === 'reels' || product === 'igtv') return 'reel';
    const children = node?.carousel_media || node?.edge_sidecar_to_children?.edges;
    if ((Array.isArray(children) && children.length > 1) || Number(node?.media_type) === 8 || text(node?.__typename).includes('Sidecar')) return 'carousel';
    if (mediaTypeOf(node) === 'video') return routeKind === 'reel' ? 'reel' : 'video';
    return 'image';
  }

  function makeMediaItem(node, index, source) {
    const type = mediaTypeOf(node);
    const images = imageCandidatesFromApi(node, source);
    const videos = type === 'video' ? videoCandidatesFromApi(node, source) : [];
    const bestImage = pickBest(images, 'image');
    const bestVideo = pickBest(videos, 'video');
    const width = Number(node?.original_width || node?.dimensions?.width || bestVideo?.width || bestImage?.width) || 0;
    const height = Number(node?.original_height || node?.dimensions?.height || bestVideo?.height || bestImage?.height) || 0;
    const originalMediaId = node?.pk == null ? text(node?.id, 80) : text(node.pk, 80);
    const id = idOf(node?.pk || node?.id) || text(node?.id, 80) || String(index);
    return {
      id,
      originalMediaId,
      index,
      type,
      width,
      height,
      duration: Number(node?.video_duration || node?.video_dash_manifest && 0) || Number(node?.duration) || 0,
      posterUrl: bestImage?.url || '',
      mime: type === 'video' ? 'video/mp4' : (bestImage?.mime || 'image/jpeg'),
      imageCandidates: images,
      videoCandidates: videos
    };
  }

  function sidecarNodes(node) {
    if (Array.isArray(node?.carousel_media) && node.carousel_media.length) return node.carousel_media;
    const edges = node?.edge_sidecar_to_children?.edges;
    if (Array.isArray(edges) && edges.length) return edges.map((edge) => edge?.node).filter(Boolean);
    return null;
  }

  function isMediaNode(node) {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return false;
    return Boolean(
      node.image_versions2 || node.video_versions || node.carousel_media
      || node.display_url || node.video_url || node.edge_sidecar_to_children
      || node.display_resources || (node.code && (node.media_type || node.user || node.owner))
      || (node.shortcode && (node.display_url || node.is_video != null || node.edge_sidecar_to_children))
    );
  }

  function postCount(...values) {
    for (const value of values) {
      if (value === null || value === undefined || value === '' || typeof value === 'boolean') continue;
      const number = Number(value);
      if (Number.isSafeInteger(number) && number >= 0) return number;
    }
    return null;
  }

  function makePost(node, extras) {
    if (!isMediaNode(node) && !sidecarNodes(node)) return null;
    const children = sidecarNodes(node);
    const parentIsCarousel = Array.isArray(children) && children.length > 0;
    const source = extras?.source || 'structured';
    const media = parentIsCarousel
      ? children.map((child, index) => makeMediaItem(child, index + 1, source))
      : [makeMediaItem(node, 1, source)];
    const valid = parentIsCarousel ? media : media.filter((item) => item.videoCandidates.length || item.imageCandidates.length);
    if (!valid.length) return null;
    const author = authorFrom(node);
    const shortcode = shortcodeOf(node.code || node.shortcode || extras?.shortcode);
    const id = idOf(node.pk || node.id) || shortcode;
    if (!id && !shortcode) return null;
    const caption = captionText(node.caption || node.edge_media_to_caption);
    const kind = pageKindOf(node, extras?.routeKind);
    const pageUrl = extras?.pageUrl || (shortcode
      ? ('https://www.instagram.com/' + (kind === 'reel' ? 'reel' : 'p') + '/' + shortcode + '/')
      : '');
    return {
      id,
      shortcode,
      pageUrl,
      title: postTitle(caption, shortcode || id),
      caption,
      publishTime: unixTime(node.taken_at || node.taken_at_timestamp || node.device_timestamp),
      views: postCount(node.play_count, node.ig_play_count, node.video_view_count, node.view_count, node.video_play_count),
      likes: postCount(node.like_count, node.edge_media_preview_like?.count, node.edge_liked_by?.count),
      comments: postCount(node.comment_count, node.edge_media_to_parent_comment?.count, node.edge_media_to_comment?.count),
      kind: kind === 'carousel' || valid.length > 1 ? (kind === 'reel' ? 'reel' : valid.length > 1 ? 'carousel' : kind) : kind,
      author,
      authors: [author, ...(Array.isArray(node.coauthor_producers) ? node.coauthor_producers : []).map((user) => authorFrom({ user }))].filter((item, index, list) => item.username && list.findIndex((other) => other.username.toLowerCase() === item.username.toLowerCase()) === index),
      expectedMediaCount: Math.max(valid.length, Number(node.carousel_media_count || node.edge_sidecar_to_children?.count) || 0),
      media: valid
    };
  }

  function downloadKey(postId, media) {
    const type = media?.type === 'video' ? 'video' : 'image';
    if (media?.id) return [postId || '', media.id, type].join(':');
    return [postId || '', Number(media?.index) || 1, type].join(':');
  }

  function padIndex(index, total) {
    const width = Math.max(2, String(Math.max(1, Number(total) || 1)).length);
    return String(Math.max(1, Number(index) || 1)).padStart(width, '0');
  }

  function templateHasIndex(template) {
    return /\{index\}/i.test(String(template || ''));
  }

  function withAutoIndex(filename, index, total, template) {
    if ((Number(total) || 1) <= 1 || templateHasIndex(template)) return filename;
    const raw = String(filename || '');
    const match = raw.match(/\.([a-z0-9]{1,8})$/i);
    const ext = match ? match[0] : '';
    const base = ext ? raw.slice(0, -ext.length) : raw;
    if (new RegExp('[-_ ]0*' + Number(index) + '$').test(base)) return filename;
    const stem = base.replace(/[. ]+$/g, '');
    const separator = /\s/.test(stem) ? ' - ' : '-';
    return stem + separator + padIndex(index, total) + ext;
  }

  function pathSegment(value, limit) {
    const clean = text(value, limit || 80)
      .replace(/[\\/<>:"|?*\x00-\x1f]/g, '_')
      .replace(/[. ]+$/g, '');
    if (!clean || clean === '.' || clean === '..') return '';
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(clean)) return '_' + clean;
    return clean;
  }

  function mediaTypeFolder(post) {
    if (post?.kind === 'reel') return 'Reels';
    if (post?.kind === 'story') return 'Stories';
    if (post?.kind === 'highlight') return 'Highlights';
    if (post?.kind === 'carousel' || (post?.media?.length || 0) > 1) return 'Carousels';
    if (post?.media?.[0]?.type === 'video') return 'Videos';
    return 'Images';
  }

  function publishYearMonth(post) {
    const raw = String(post?.publishTime || '').slice(0, 7);
    return /^\d{4}-\d{2}$/.test(raw) ? raw : 'unknown-date';
  }

  function folderPrefix(prefs, post) {
    const layout = String(prefs?.folderLayout || 'flat');
    const author = pathSegment(post?.author?.username || post?.author?.displayName, 60);
    const shortcode = pathSegment(post?.shortcode || post?.id, 40);
    const multi = (post?.media?.length || 0) > 1;
    const custom = String(prefs?.directoryTemplate || '').trim();
    let parts = [];
    if (custom) {
      if (/^[\\/]/.test(custom) || /^[a-zA-Z]:/.test(custom) || /(^|[\\/])\.\.([\\/]|$)/.test(custom)) return '';
      const stamp = publishYearMonth(post);
      const values = {
        author: author || 'unknown',
        username: author || 'unknown',
        shortcode: shortcode || 'post',
        id: shortcode || 'post',
        type: mediaTypeFolder(post),
        year: stamp === 'unknown-date' ? 'unknown-date' : stamp.slice(0, 4),
        month: stamp,
        title: pathSegment(post?.title, 60) || 'media'
      };
      const rendered = custom
        .replace(/\{([a-zA-Z]+)\}/g, (_, token) => values[token] || '')
        .replace(/\\/g, '/');
      if (/(^|\/)\.\.(\/|$)/.test(rendered) || rendered.startsWith('/')) return '';
      parts = rendered.split('/').map((part) => pathSegment(part, 80)).filter(Boolean);
      if (!parts.length) return '';
    } else if (layout === 'author') {
      if (author) parts = ['Instagram', author];
    } else if (layout === 'author-type') {
      if (author) parts = ['Instagram', author, mediaTypeFolder(post)];
    } else if (layout === 'author-month') {
      if (author) parts = ['Instagram', author, publishYearMonth(post)];
    } else if (layout === 'author-shortcode' || layout === 'archive') {
      if (author && shortcode) parts = ['Instagram', author, shortcode];
      else if (author) parts = ['Instagram', author];
    } else if (prefs?.creatorFolders || prefs?.carouselFolders) {
      if (prefs.creatorFolders && author) parts.push(author);
      if (prefs.carouselFolders && multi && shortcode) parts.push(shortcode);
      if (parts.length) parts.unshift('Instagram');
    }
    // Only nest by shortcode when the user explicitly enabled carousel folders.
    // Named layouts like "author" must not surprise-add a post subdirectory.
    if (!custom && layout !== 'author-shortcode' && layout !== 'archive'
      && prefs?.carouselFolders === true && multi && shortcode && parts.length
      && !parts.includes(shortcode)) {
      parts.push(shortcode);
    }
    return parts.length ? parts.join('/') + '/' : '';
  }

  function postDownloadFilename(prefs, post, filename, index, template) {
    const prefix = folderPrefix(prefs, post);
    const match = String(filename).match(/\.([a-z0-9]{1,8})$/i);
    const ext = match ? match[0] : '';
    const base = ext ? String(filename).slice(0, -ext.length) : String(filename);
    const total = post?.media?.length || 1;
    const forceIndex = total > 1 && base.length + ext.length > 200 - prefix.length;
    const reserve = total > 1 && (!templateHasIndex(template) || forceIndex) ? 3 + padIndex(index, total).length : 0;
    const room = Math.max(1, 200 - prefix.length - ext.length - reserve);
    let shortened = '';
    for (const char of base) {
      if (shortened.length + char.length > room) break;
      shortened += char;
    }
    return prefix + withAutoIndex((shortened.replace(/[. ]+$/g, '') || 'media') + ext, index, total, forceIndex ? '' : template);
  }

  function collectFromJson(data, into, extras) {
    const posts = into?.posts || new Map();
    const stories = into?.stories || [];
    const creators = into?.creators || [];
    const seen = into?.seen || new WeakSet();
    const extrasSafe = extras || {};
    let count = extrasSafe.count || 0;
    function walk(node, depth) {
      if (count > 8000 || depth > 22 || !node || typeof node !== 'object') return;
      if (seen.has(node)) return;
      seen.add(node);
      count += 1;
      if (Array.isArray(node)) {
        node.forEach((item) => walk(item, depth + 1));
        return;
      }
      if (Array.isArray(node.reels_media)) {
        node.reels_media.forEach((reel) => {
          const user = authorFrom(reel);
          (Array.isArray(reel.items) ? reel.items : []).forEach((item, index) => {
            const post = makePost(item, { routeKind: 'story', source: 'structured' });
            if (!post) return;
            post.kind = 'story';
            post.author = post.author?.username ? post.author : user;
            post.media.forEach((media) => { media.index = index + 1; });
            stories.push(post);
          });
        });
      }
      if (isMediaNode(node)) {
        const post = makePost(node, extrasSafe);
        if (post) {
          const key = post.shortcode || post.id;
          const previous = posts.get(key);
          const score = (item) => (item?.media?.length || 0) * 10
            + (item?.media || []).reduce((total, media) => total + (media.videoCandidates?.length || 0) * 3 + (media.imageCandidates?.length || 0), 0);
          if (!previous) posts.set(key, post);
          else {
            const media = (post.media || []).map((item) => mergeMediaCandidates(previous.media?.find((old) => old.id === item.id || old.index === item.index), item));
            (previous.media || []).forEach((item) => { if (!media.some((next) => next.id === item.id || next.index === item.index)) media.push(item); });
            posts.set(key, { ...(score(post) > score(previous) ? post : previous), views: post.views ?? previous.views, likes: post.likes ?? previous.likes, comments: post.comments ?? previous.comments, media: media.sort((a, b) => a.index - b.index) });
          }
        }
      }
      const user = node.user || node.owner;
      if (user && (user.username || user.full_name) && (user.profile_pic_url || user.id || user.pk)) {
        const author = authorFrom(node);
        if (author.username) creators.push(author);
      }
      Object.keys(node).forEach((key) => {
        if (key === 'carousel_media' || key === 'edge_sidecar_to_children') return;
        walk(node[key], depth + 1);
      });
    }
    walk(data, 0);
    into.posts = posts;
    into.stories = stories;
    into.creators = creators;
    into.seen = seen;
    into.count = count;
    return into;
  }

  function parseHtmlPayloads(html) {
    const payloads = [];
    const source = String(html || '');
    const patterns = [
      /<script[^>]*type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi,
      /<script[^>]*id=["']__additional_data["'][^>]*>([\s\S]*?)<\/script>/gi
    ];
    patterns.forEach((pattern) => {
      let match;
      while ((match = pattern.exec(source))) {
        try { payloads.push(JSON.parse(match[1])); } catch (_) {}
      }
    });
    const shared = source.match(/window\._sharedData\s*=\s*(\{[\s\S]*?\});/);
    if (shared) {
      try { payloads.push(JSON.parse(shared[1])); } catch (_) {}
    }
    return payloads;
  }

  function isInstagramHost(hostname) {
    const host = String(hostname || '').toLowerCase();
    return host === 'instagram.com' || host === 'www.instagram.com';
  }

  function decodePathSegment(value) {
    try { return decodeURIComponent(String(value || '')); }
    catch (_) { return ''; }
  }

  function isUsername(value) {
    return /^[A-Za-z0-9._]{1,30}$/.test(String(value || ''));
  }

  function isShortcode(value) {
    return /^[A-Za-z0-9_-]{5,64}$/.test(String(value || ''));
  }

  function isStoryId(value) {
    return /^[A-Za-z0-9_-]{1,64}$/.test(String(value || ''));
  }

  function storyIdentityMatch(story, storyId) {
    const target = String(storyId || '');
    if (!target) return false;
    if (String(story?.id || '') === target) return true;
    if (String(story?.shortcode || '') === target) return true;
    const media = Array.isArray(story?.media) ? story.media : [];
    return media.some((item) => String(item?.id || '') === target);
  }

  function routeFromUrl(href) {
    const raw = String(href || '');
    let url;
    try { url = new URL(raw, 'https://www.instagram.com/'); }
    catch (_) { return { kind: 'unsupported', reason: 'invalidUrl', url: raw }; }
    if (url.protocol !== 'https:') {
      return { kind: 'unsupported', reason: 'invalidProtocol', url: raw };
    }
    if (!isInstagramHost(url.hostname)) {
      return { kind: 'unsupported', reason: 'invalidHost', url: raw };
    }
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const parts = path.split('/').filter(Boolean).map((part) => decodePathSegment(part));
    if (parts.some((part) => !part)) {
      return { kind: 'unsupported', reason: 'invalidPath', url: url.href };
    }
    if (parts.length >= 3 && isUsername(parts[0])
      && (parts[1] === 'p' || parts[1] === 'reel' || parts[1] === 'reels')
      && isShortcode(parts[2])) {
      if (parts.length > 3) return { kind: 'unsupported', reason: 'extraPath', url: url.href };
      return {
        kind: parts[1] === 'p' ? 'post' : 'reel',
        shortcode: parts[2],
        username: parts[0],
        url: url.href
      };
    }
    if (parts[0] === 'p' && isShortcode(parts[1])) {
      if (parts.length > 2) return { kind: 'unsupported', reason: 'extraPath', url: url.href };
      return { kind: 'post', shortcode: parts[1], url: url.href };
    }
    if ((parts[0] === 'reel' || parts[0] === 'reels' || parts[0] === 'tv') && parts[1] && parts[1] !== 'audio') {
      if (!isShortcode(parts[1])) return { kind: 'unsupported', reason: 'invalidShortcode', url: url.href };
      if (parts.length > 2) return { kind: 'unsupported', reason: 'extraPath', url: url.href };
      return { kind: 'reel', shortcode: parts[1], url: url.href };
    }
    if (parts[0] === 'stories') {
      if (parts[1] === 'highlights') {
        const highlightId = parts[2] || '';
        if (!highlightId) return { kind: 'unsupported', reason: 'incompletePath', url: url.href };
        if (!isStoryId(highlightId)) {
          return { kind: 'unsupported', reason: 'invalidHighlight', url: url.href };
        }
        if (parts.length > 3) return { kind: 'unsupported', reason: 'extraPath', url: url.href };
        return { kind: 'highlight', highlightId, url: url.href };
      }
      if (!parts[1] || !isUsername(parts[1])) {
        return { kind: 'unsupported', reason: 'invalidStory', url: url.href };
      }
      const storyId = parts[2] || '';
      if (storyId && !isStoryId(storyId)) {
        return { kind: 'unsupported', reason: 'invalidStory', url: url.href };
      }
      if (parts.length > 3) return { kind: 'unsupported', reason: 'extraPath', url: url.href };
      return { kind: 'story', username: parts[1], storyId, url: url.href };
    }
    if (parts[0] === 'reels' && !parts[1]) return { kind: 'feed', url: url.href };
    if (parts[0] === 'explore') {
      if (!parts[1]) return { kind: 'explore', url: url.href };
      if (parts[1] === 'tags' && parts[2]) return { kind: 'explore', tag: parts[2], url: url.href };
      return { kind: 'explore', url: url.href };
    }
    if (['accounts', 'direct', 'live', 'about', 'legal', 'privacy', 'nametag'].includes(parts[0])) {
      return { kind: 'unsupported', reason: parts[0], url: url.href };
    }
    if (!parts.length) return { kind: 'feed', url: url.href };
    if (['p', 'reel', 'reels', 'stories', 'tv'].includes(parts[0])) {
      return { kind: 'unsupported', reason: 'incompletePath', url: url.href };
    }
    if (!isUsername(parts[0])) {
      return { kind: 'unsupported', reason: 'invalidUsername', url: url.href };
    }
    const section = parts[1] || '';
    if (!section) return { kind: 'profile', category: 'posts', username: parts[0], url: url.href };
    if (section === 'reels' && parts.length === 2) {
      return { kind: 'profile', category: 'reels', username: parts[0], url: url.href };
    }
    if (section === 'saved') {
      return { kind: 'profile', category: 'saved', username: parts[0], url: url.href };
    }
    if (section === 'tagged') {
      return { kind: 'profile', category: 'tagged', username: parts[0], url: url.href };
    }
    if (section === 'highlights') {
      const highlightId = parts[2] || '';
      if (!highlightId || !isStoryId(highlightId)) {
        return { kind: 'unsupported', reason: highlightId ? 'invalidHighlight' : 'incompletePath', url: url.href };
      }
      if (parts.length > 3) return { kind: 'unsupported', reason: 'extraPath', url: url.href };
      return { kind: 'highlight', username: parts[0], highlightId, url: url.href };
    }
    return { kind: 'unsupported', reason: section || 'unsupported', url: url.href };
  }

  function snapshotFromCollected(route, collected) {
    const posts = [...(collected.posts || new Map()).values()];
    const stories = collected.stories || [];
    const creator = route.username
      ? (collected.creators || []).find((item) => item.username?.toLowerCase() === route.username.toLowerCase()) || null
      : collected.creators?.[0] || null;
    if (route.kind === 'post' || route.kind === 'reel') {
      const post = posts.find((item) => item.shortcode === route.shortcode) || null;
      if (!post) return { kind: route.kind, url: route.url, reason: 'unrecognized', post: null, creator, stories: [] };
      if (route.kind === 'reel') post.kind = post.media?.some((item) => item.type === 'video') ? 'reel' : post.kind;
      return { kind: route.kind, url: route.url, post, creator: post.author || creator, stories: [] };
    }
    if (route.kind === 'story') {
      const matched = stories.filter((item) => !route.username || item.author?.username?.toLowerCase() === route.username.toLowerCase());
      if (route.storyId) {
        const current = matched.find((item) => storyIdentityMatch(item, route.storyId)) || null;
        if (!current) {
          return {
            kind: 'story',
            url: route.url,
            reason: 'identityMismatch',
            post: null,
            stories: matched,
            creator
          };
        }
        return { kind: 'story', url: route.url, post: current, stories: matched, creator: current.author || creator };
      }
      return {
        kind: 'story',
        url: route.url,
        reason: 'unrecognized',
        post: null,
        stories: matched,
        creator
      };
    }
    if (route.kind === 'highlight') {
      // Never stamp the route highlightId onto unrelated stories (group vs item IDs differ).
      const matched = stories.filter((item) => {
        if (!route.highlightId) return false;
        if (item.highlightId && String(item.highlightId) !== String(route.highlightId)) return false;
        return storyIdentityMatch(item, route.highlightId)
          || String(item.highlightId || '') === String(route.highlightId);
      }).map((item) => ({ ...item, kind: 'highlight', highlightId: item.highlightId || route.highlightId || '' }));
      if (route.highlightId) {
        const exact = matched.find((item) => storyIdentityMatch(item, route.highlightId)
          || String(item.highlightId || '') === String(route.highlightId)) || null;
        if (!exact) {
          return { kind: 'highlight', highlightId: route.highlightId, url: route.url, reason: 'identityMismatch', post: null, stories: matched, creator };
        }
        return {
          kind: 'highlight',
          highlightId: route.highlightId,
          url: route.url,
          post: exact,
          stories: matched,
          creator: exact.author || creator
        };
      }
      return { kind: 'highlight', url: route.url, post: null, reason: 'unrecognized', stories: [], creator };
    }
    if (route.kind === 'explore') {
      return { kind: 'explore', url: route.url, post: null, reason: 'unrecognized', creator, stories: [], posts };
    }
    if (route.kind === 'profile') {
      const category = ['reels', 'saved', 'tagged'].includes(route.category) ? route.category : 'posts';
      const filtered = category === 'tagged' || category === 'saved'
        ? posts
        : posts.filter((item) => item.author?.username?.toLowerCase() === String(route.username || '').toLowerCase());
      return {
        kind: 'profile',
        category,
        url: route.url,
        creator: creator || { username: route.username, displayName: route.username, id: '', avatar: '' },
        posts: filtered,
        stories: []
      };
    }
    if (route.kind === 'feed') {
      return { kind: 'feed', url: route.url, post: null, reason: 'unrecognized', creator, stories: [] };
    }
    return { kind: 'unsupported', url: route.url, reason: route.reason || 'unsupported', post: null, creator, stories: [] };
  }

  function filterTimelineAds(payload, directTimeline) {
    let removed = 0;
    const isAd = (item) => {
      const node = item?.node || item;
      const unit = node?.explore_story || node;
      const media = unit?.media || node?.media || node;
      return media?.is_ad === true || media?.is_sponsored === true || Boolean(media?.ad_id) ||
        Boolean(node?.ad_id) || Boolean(node?.ad) || Boolean(unit?.ad) || Boolean(node?.ad4ad_in_webfeed);
    };
    const filter = (items) => items.filter((item) => { if (!isAd(item)) return true; removed += 1; return false; });
    const visit = (node, depth) => {
      if (!node || typeof node !== 'object' || depth > 24) return;
      if (Array.isArray(node)) { node.forEach((item) => visit(item, depth + 1)); return; }
      for (const key of Object.keys(node)) {
        const value = node[key];
        if (/^(?:xdt_api__v1__feed__timeline(?:__connection)?|edge_web_feed_timeline|feed_timeline)$/.test(key) && value && typeof value === 'object') {
          if (Array.isArray(value.edges)) value.edges = filter(value.edges);
          if (Array.isArray(value.items)) value.items = filter(value.items);
          if (Array.isArray(value.feed_items)) value.feed_items = filter(value.feed_items);
        } else if (key === 'xdt_injected_story_units' && value && Array.isArray(value.ad_media_items)) {
          removed += value.ad_media_items.length;
          value.ad_media_items = [];
        } else if (key === 'feed_items' && Array.isArray(value)) node[key] = filter(value);
        else if (['data', 'user', 'viewer', 'require', '__bbox', 'result'].includes(key)) visit(value, depth + 1);
      }
    };
    visit(payload, 0);
    if (directTimeline && Array.isArray(payload?.items)) payload.items = filter(payload.items);
    return removed;
  }

  const api = {
    filterTimelineAds,
    text,
    httpsUrl,
    allowedMediaUrl,
    isMediaHost,
    looksLikeAvatar,
    looksLikeThumb,
    shortcodeOf,
    idOf,
    captionText,
    postTitle,
    authorFrom,
    pickBest,
    sortImageCandidates,
    mergeMediaCandidates,
    sortVideoCandidates,
    makePost,
    makeMediaItem,
    downloadKey,
    padIndex,
    templateHasIndex,
    withAutoIndex,
    pathSegment,
    folderPrefix,
    postDownloadFilename,
    collectFromJson,
    parseHtmlPayloads,
    routeFromUrl,
    snapshotFromCollected,
    storyIdentityMatch,
    isInstagramHost,
    STATIC_HINT
  };

  root.InstagramDownloaderModel = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
