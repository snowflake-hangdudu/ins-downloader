(function (root) {
  const kit = root.DownloaderKit = root.DownloaderKit || {};

  function ascii(value) {
    return Uint8Array.from(String(value).slice(0, 4), (ch) => ch.charCodeAt(0));
  }

  function concat(parts) {
    const size = parts.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(size);
    let offset = 0;
    parts.forEach((part) => {
      out.set(part, offset);
      offset += part.length;
    });
    return out;
  }

  function u32(value) {
    const out = new Uint8Array(4);
    new DataView(out.buffer).setUint32(0, value >>> 0);
    return out;
  }

  function u16(value) {
    const out = new Uint8Array(2);
    new DataView(out.buffer).setUint16(0, value & 0xffff);
    return out;
  }

  function box(type, payload) {
    return concat([u32(8 + payload.length), ascii(type), payload]);
  }

  function boxes(data, start, end) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const found = [];
    let offset = start;
    while (offset + 8 <= end) {
      let size = view.getUint32(offset);
      const type = String.fromCharCode(data[offset + 4], data[offset + 5], data[offset + 6], data[offset + 7]);
      let header = 8;
      if (size === 1) {
        if (offset + 16 > end) break;
        const hi = view.getUint32(offset + 8);
        const lo = view.getUint32(offset + 12);
        size = hi * 4294967296 + lo;
        header = 16;
      } else if (size === 0) size = end - offset;
      if (!Number.isFinite(size) || size < header || offset + size > end) break;
      found.push({ type, start: offset, payload: offset + header, end: offset + size });
      offset += size;
    }
    return found;
  }

  function child(data, parent, type) {
    return boxes(data, parent.payload, parent.end).find((item) => item.type === type) || null;
  }

  function children(data, parent) {
    return boxes(data, parent.payload, parent.end);
  }

  function sliceBox(data, item) {
    return data.slice(item.start, item.end);
  }

  function handlerType(data, trak) {
    const mdia = child(data, trak, 'mdia');
    const hdlr = mdia && child(data, mdia, 'hdlr');
    if (!hdlr || hdlr.payload + 12 > hdlr.end) return '';
    return String.fromCharCode(data[hdlr.payload + 8], data[hdlr.payload + 9], data[hdlr.payload + 10], data[hdlr.payload + 11]);
  }

  function readSamples(data, trak) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const mdia = child(data, trak, 'mdia');
    const minf = mdia && child(data, mdia, 'minf');
    const stbl = minf && child(data, minf, 'stbl');
    if (!stbl) return { errorCode: 'unsupported_layout' };
    const stsd = child(data, stbl, 'stsd');
    const stts = child(data, stbl, 'stts');
    const stsc = child(data, stbl, 'stsc');
    const stsz = child(data, stbl, 'stsz');
    const stco = child(data, stbl, 'stco') || child(data, stbl, 'co64');
    const mdhd = child(data, mdia, 'mdhd');
    const hdlr = child(data, mdia, 'hdlr');
    if (!stsd || !stts || !stsc || !stsz || !stco || !mdhd || !hdlr) return { errorCode: 'unsupported_layout' };
    if (stsd.payload + 16 > stsd.end) return { errorCode: 'unsupported_layout' };
    const codec = String.fromCharCode(data[stsd.payload + 12], data[stsd.payload + 13], data[stsd.payload + 14], data[stsd.payload + 15]);
    if (codec !== 'mp4a' && codec !== 'alac') return { errorCode: 'unsupported_codec', codec };
    const sampleSize = view.getUint32(stsz.payload + 4);
    const sampleCount = view.getUint32(stsz.payload + 8);
    if (!sampleCount || sampleCount > 200000) return { errorCode: 'unsupported_layout' };
    const sizes = [];
    if (sampleSize) {
      for (let i = 0; i < sampleCount; i += 1) sizes.push(sampleSize);
    } else {
      if (stsz.payload + 12 + sampleCount * 4 > stsz.end) return { errorCode: 'truncated' };
      for (let i = 0; i < sampleCount; i += 1) sizes.push(view.getUint32(stsz.payload + 12 + i * 4));
    }
    const chunkCount = view.getUint32(stco.payload + 4);
    const wide = stco.type === 'co64';
    if (stco.payload + 8 + chunkCount * (wide ? 8 : 4) > stco.end) return { errorCode: 'truncated' };
    const chunkOffsets = [];
    for (let i = 0; i < chunkCount; i += 1) {
      if (wide) {
        const hi = view.getUint32(stco.payload + 8 + i * 8);
        const lo = view.getUint32(stco.payload + 12 + i * 8);
        chunkOffsets.push(hi * 4294967296 + lo);
      } else chunkOffsets.push(view.getUint32(stco.payload + 8 + i * 4));
    }
    const stscCount = view.getUint32(stsc.payload + 4);
    if (stsc.payload + 8 + stscCount * 12 > stsc.end) return { errorCode: 'truncated' };
    const runs = [];
    for (let i = 0; i < stscCount; i += 1) {
      const at = stsc.payload + 8 + i * 12;
      runs.push({
        first: view.getUint32(at),
        perChunk: view.getUint32(at + 4)
      });
    }
    const ranges = [];
    let sampleIndex = 0;
    for (let chunk = 0; chunk < chunkOffsets.length; chunk += 1) {
      let perChunk = 0;
      runs.forEach((run) => {
        if (run.first <= chunk + 1) perChunk = run.perChunk;
      });
      let offset = chunkOffsets[chunk];
      for (let n = 0; n < perChunk && sampleIndex < sizes.length; n += 1) {
        const size = sizes[sampleIndex];
        if (!size || offset + size > data.length) return { errorCode: 'truncated' };
        ranges.push(data.slice(offset, offset + size));
        offset += size;
        sampleIndex += 1;
      }
    }
    if (sampleIndex !== sizes.length || !ranges.length) return { errorCode: 'unsupported_layout' };
    const version = data[mdhd.payload];
    const timescale = version === 1 ? view.getUint32(mdhd.payload + 20) : view.getUint32(mdhd.payload + 12);
    const duration = version === 1 ? view.getUint32(mdhd.payload + 28) : view.getUint32(mdhd.payload + 16);
    return {
      codec,
      ranges,
      timescale: timescale || 44100,
      duration: duration || 0,
      mdhd: sliceBox(data, mdhd),
      hdlr: sliceBox(data, hdlr),
      stsd: sliceBox(data, stsd),
      stts: sliceBox(data, stts),
      stsz: sliceBox(data, stsz)
    };
  }

  function matrix() {
    return concat([u32(0x00010000), u32(0), u32(0), u32(0), u32(0x00010000), u32(0), u32(0), u32(0), u32(0x40000000)]);
  }

  function buildM4a(audio) {
    const sample = concat(audio.ranges);
    const stsc = box('stsc', concat([u32(0), u32(1), u32(1), u32(1), u32(1)]));
    const stcoBody = [u32(0), u32(audio.ranges.length)];
    audio.ranges.forEach(() => stcoBody.push(u32(0)));
    const stco = box('stco', concat(stcoBody));
    const stbl = box('stbl', concat([audio.stsd, audio.stts, stsc, audio.stsz, stco]));
    const smhd = box('smhd', new Uint8Array(8));
    const dref = box('dref', concat([u32(0), u32(1), box('url ', u32(1))]));
    const minf = box('minf', concat([smhd, box('dinf', dref), stbl]));
    const mdia = box('mdia', concat([audio.mdhd, audio.hdlr, minf]));
    const tkhd = box('tkhd', concat([
      u32(3), u32(0), u32(0), u32(1), u32(0), u32(audio.duration),
      new Uint8Array(8), u16(0), u16(0), u16(0), u16(0), matrix(), u32(0), u32(0)
    ]));
    const trak = box('trak', concat([tkhd, mdia]));
    const mvhd = box('mvhd', concat([
      u32(0), u32(0), u32(0), u32(audio.timescale), u32(audio.duration),
      u32(0x00010000), u16(0x0100), u16(0), new Uint8Array(8), matrix(), new Uint8Array(24), u32(2)
    ]));
    const moov = box('moov', concat([mvhd, trak]));
    const ftyp = box('ftyp', concat([ascii('M4A '), u32(0), ascii('M4A '), ascii('isom')]));
    const mdatStart = ftyp.length + moov.length + 8;
    let cursor = mdatStart;
    const view = new DataView(stco.buffer, stco.byteOffset, stco.byteLength);
    for (let i = 0; i < audio.ranges.length; i += 1) {
      view.setUint32(16 + i * 4, cursor);
      cursor += audio.ranges[i].length;
    }
    const file = concat([ftyp, moov, u32(8 + sample.length), ascii('mdat'), sample]);
    return file;
  }

  function extractAudioM4a(input) {
    const data = input instanceof Uint8Array ? input : new Uint8Array(input || new ArrayBuffer(0));
    if (data.length < 16 || data.length > 80 * 1024 * 1024) return { ok: false, errorCode: 'unsupported_layout' };
    const top = boxes(data, 0, data.length);
    const moov = top.find((item) => item.type === 'moov');
    if (!moov) return { ok: false, errorCode: 'unsupported_layout' };
    const tracks = children(data, moov).filter((item) => item.type === 'trak');
    const audioTrak = tracks.find((trak) => handlerType(data, trak) === 'soun');
    if (!audioTrak) return { ok: false, errorCode: tracks.length ? 'no_audio' : 'unsupported_layout' };
    const parsed = readSamples(data, audioTrak);
    if (parsed.errorCode) return { ok: false, errorCode: parsed.errorCode, codec: parsed.codec || '' };
    return { ok: true, codec: parsed.codec, bytes: buildM4a(parsed) };
  }

  kit.mp4Audio = { extractAudioM4a };
  if (typeof module === 'object' && module.exports) module.exports = kit.mp4Audio;
})(globalThis);
