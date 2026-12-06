import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const context = vm.createContext({ globalThis: {}, Uint8Array, DataView, ArrayBuffer, String, Math });
context.globalThis = context;
vm.runInContext(readFileSync(path.join(root, 'shared', 'mp4-audio.js'), 'utf8'), context, { filename: 'mp4-audio.js' });
const api = context.DownloaderKit.mp4Audio;

function u32(value) {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value >>> 0);
  return out;
}
function ascii(value) { return Uint8Array.from(value, (ch) => ch.charCodeAt(0)); }
function concat(parts) {
  const size = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(size);
  let offset = 0;
  parts.forEach((part) => { out.set(part, offset); offset += part.length; });
  return out;
}
function box(type, payload) { return concat([u32(8 + payload.length), ascii(type), payload]); }

function sampleEntry(payload) {
  return box('mp4a', concat([
    new Uint8Array(6), u32(1).slice(2), u16(1), u16(0), u32(0), u32(0),
    payload
  ]));
}
function u16(value) {
  const out = new Uint8Array(2);
  new DataView(out.buffer).setUint16(0, value);
  return out;
}

const sampleA = ascii('AAAAAAA1');
const sampleB = ascii('BBBBBBB2');
const ftyp = box('ftyp', concat([ascii('isom'), u32(0), ascii('isom')]));
const mdhd = box('mdhd', concat([u32(0), u32(0), u32(0), u32(44100), u32(2048), u16(0x55c4), u16(0)]));
const hdlr = box('hdlr', concat([u32(0), u32(0), ascii('soun'), ascii('appl'), new Uint8Array(12)]));
const stsd = box('stsd', concat([u32(0), u32(1), sampleEntry(new Uint8Array(0))]));
const stts = box('stts', concat([u32(0), u32(1), u32(2), u32(1024)]));
const stsc = box('stsc', concat([u32(0), u32(1), u32(1), u32(2), u32(1)]));
const stsz = box('stsz', concat([u32(0), u32(0), u32(2), u32(sampleA.length), u32(sampleB.length)]));
const stco = box('stco', concat([u32(0), u32(1), u32(0)]));
const stbl = box('stbl', concat([stsd, stts, stsc, stsz, stco]));
const minf = box('minf', concat([box('smhd', new Uint8Array(8)), box('dinf', box('dref', concat([u32(0), u32(1), box('url ', u32(1))]))), stbl]));
const mdia = box('mdia', concat([mdhd, hdlr, minf]));
const trak = box('trak', concat([box('tkhd', new Uint8Array(84)), mdia]));
const moov = box('moov', concat([box('mvhd', new Uint8Array(100)), trak]));
const mdat = box('mdat', concat([sampleA, sampleB]));
const file = concat([ftyp, moov, mdat]);
const sampleOffset = ftyp.length + moov.length + 8;
const marker = ascii('stco');
let stcoAt = -1;
for (let i = 4; i + 4 < file.length; i += 1) {
  if (file[i] === marker[0] && file[i + 1] === marker[1] && file[i + 2] === marker[2] && file[i + 3] === marker[3]) stcoAt = i - 4;
}
assert.ok(stcoAt >= 0);
new DataView(file.buffer).setUint32(stcoAt + 16, sampleOffset);

const extracted = api.extractAudioM4a(file);
assert.equal(extracted.ok, true);
assert.equal(extracted.codec, 'mp4a');
const text = new TextDecoder().decode(extracted.bytes);
assert.ok(text.includes('AAAAAAA1'));
assert.ok(text.includes('BBBBBBB2'));
const again = api.extractAudioM4a(extracted.bytes);
assert.equal(again.ok, true, again.errorCode || '');

const videoOnly = box('moov', box('trak', box('mdia', box('hdlr', concat([u32(0), u32(0), ascii('vide'), new Uint8Array(16)])))));
assert.equal(api.extractAudioM4a(concat([ftyp, videoOnly, mdat])).errorCode, 'no_audio');
console.log('mp4 audio extract passed');
