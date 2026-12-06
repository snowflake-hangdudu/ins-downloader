(function (root) {
  'use strict';
  const kit = root.DownloaderKit = root.DownloaderKit || {};

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i += 1) {
      crc ^= bytes[i];
      for (let j = 0; j < 8; j += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function u16(value) {
    return [value & 255, (value >>> 8) & 255];
  }

  function u32(value) {
    return [value & 255, (value >>> 8) & 255, (value >>> 16) & 255, (value >>> 24) & 255];
  }

  function encodeName(name) {
    const raw = String(name || 'file').replace(/^\/+/, '').replace(/\\/g, '/');
    if (!raw || raw.includes('..') || /^[a-zA-Z]:/.test(raw)) throw new Error('invalid zip path');
    return new TextEncoder().encode(raw);
  }

  function concat(chunks) {
    const total = chunks.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of chunks) {
      out.set(part, offset);
      offset += part.length;
    }
    return out;
  }

  /**
   * Build an uncompressed ZIP (store method). Files: [{ name, data: Uint8Array|ArrayBuffer|string }]
   */
  function buildStoreZip(files) {
    const list = Array.isArray(files) ? files : [];
    if (!list.length) throw new Error('empty zip');
    if (list.length > 100) throw new Error('zip file limit');
    const localParts = [];
    const centralParts = [];
    let offset = 0;
    let totalBytes = 0;
    for (const file of list) {
      const nameBytes = encodeName(file.name);
      let data;
      if (typeof file.data === 'string') data = new TextEncoder().encode(file.data);
      else if (file.data instanceof ArrayBuffer) data = new Uint8Array(file.data);
      else data = file.data || new Uint8Array();
      totalBytes += data.length;
      if (totalBytes > 200 * 1024 * 1024) throw new Error('zip size limit');
      const crc = crc32(data);
      const local = concat([
        new Uint8Array([0x50, 0x4b, 0x03, 0x04]),
        new Uint8Array(u16(20)),
        new Uint8Array(u16(0x0800)),
        new Uint8Array(u16(0)),
        new Uint8Array(u16(0)),
        new Uint8Array(u16(0)),
        new Uint8Array(u32(crc)),
        new Uint8Array(u32(data.length)),
        new Uint8Array(u32(data.length)),
        new Uint8Array(u16(nameBytes.length)),
        new Uint8Array(u16(0)),
        nameBytes,
        data
      ]);
      const central = concat([
        new Uint8Array([0x50, 0x4b, 0x01, 0x02]),
        new Uint8Array(u16(20)),
        new Uint8Array(u16(20)),
        new Uint8Array(u16(0x0800)),
        new Uint8Array(u16(0)),
        new Uint8Array(u16(0)),
        new Uint8Array(u16(0)),
        new Uint8Array(u32(crc)),
        new Uint8Array(u32(data.length)),
        new Uint8Array(u32(data.length)),
        new Uint8Array(u16(nameBytes.length)),
        new Uint8Array(u16(0)),
        new Uint8Array(u16(0)),
        new Uint8Array(u16(0)),
        new Uint8Array(u16(0)),
        new Uint8Array(u32(0)),
        new Uint8Array(u32(offset)),
        nameBytes
      ]);
      localParts.push(local);
      centralParts.push(central);
      offset += local.length;
    }
    const centralDir = concat(centralParts);
    const end = concat([
      new Uint8Array([0x50, 0x4b, 0x05, 0x06]),
      new Uint8Array(u16(0)),
      new Uint8Array(u16(0)),
      new Uint8Array(u16(list.length)),
      new Uint8Array(u16(list.length)),
      new Uint8Array(u32(centralDir.length)),
      new Uint8Array(u32(offset)),
      new Uint8Array(u16(0))
    ]);
    return concat([...localParts, centralDir, end]);
  }

  function toBlob(files) {
    return new Blob([buildStoreZip(files)], { type: 'application/zip' });
  }

  kit.zipStore = { buildStoreZip, toBlob, crc32 };
  if (typeof module === 'object' && module.exports) module.exports = kit.zipStore;
})(globalThis);
