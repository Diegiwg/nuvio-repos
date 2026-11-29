import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';
import { resolveTitle, TMDB_KEYS } from '../lib/tmdb';

// BRFLIX provider. The site's /zeus-resolve and /best-stream-resolve endpoints
// answer with an AES-256-GCM envelope whose key is public in /app.js
// (STREAM_ENC_KEY_HEX). This is obfuscation, not a secret: no credential is
// persisted here. The wire format, read from the bundle's decryptStreamPayload,
// is packed = base64(iv):base64(tag):base64(ciphertext), with a 96-bit IV, a
// 128-bit tag, no AAD, and plaintext = UTF-8 JSON.
//
// crypto.subtle is NOT assumed (Hermes/QuickJS may lack it), so the standard
// NIST SP 800-38D algorithm is implemented inline in plain ES5-compatible JS:
// AES-256 block encryption + CTR keystream + GHASH. No eval, no dependencies,
// no custom/invented cipher. The GCM authentication tag is verified BEFORE any
// plaintext is returned, so a wrong implementation or a changed key/payload
// fails closed to [] instead of emitting bogus URLs. This implementation was
// checked against NIST AES-256 GCM vectors, against Node's AES implementation,
// and against live resolver responses.

export const config: ProviderConfig = {
  id: 'br-brflix',
  name: 'BRFLIX',
  base: 'https://brflix.lat',
  supportedTypes: ['movie', 'tv'],
  contentLanguage: ['pt-BR'],
  formats: ['m3u8', 'mp4'],
  // Resolver URLs carry short-lived wsSecret/wsTime (or auth_key/expire, or
  // token) parameters. Never pre-fetch: a probe can burn the ticket or bind it
  // to a different IP. A fresh resolve happens on every getStreams call.
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const BASE = 'https://brflix.lat';
const STREAM_ENC_KEY_HEX = '4f9c2d1e8a7b6c5d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d';
const IMG = 'https://image.tmdb.org/t/p/w500';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const HEADERS: { [key: string]: string } = {
  'User-Agent': USER_AGENT,
  'Accept': 'application/json, text/html, */*',
  'Referer': BASE + '/'
};
// Cloudflare on the resolver routes answers 403 when a Referer header is sent,
// while the /tmdb-cached/* routes accept it. Keep the resolver headers minimal.
const RESOLVER_HEADERS: { [key: string]: string } = {
  'User-Agent': USER_AGENT,
  'Accept': 'application/json, text/html, */*'
};
const ENC_HEADERS: { [key: string]: string } = { 'X-Brflix-Enc': '1' };

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

// ---------------------------------------------------------------------------
// Pure-JS AES-256-GCM (decrypt only). Standard NIST SP 800-38D, no WebCrypto.
// ---------------------------------------------------------------------------

const SBOX: number[] = [
  0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
  0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
  0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
  0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
  0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
  0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
  0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
  0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
  0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
  0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
  0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
  0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
  0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
  0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
  0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
  0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16
];
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function zeros16(): number[] {
  return [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0];
}

function xtime(x: number): number {
  return ((x << 1) ^ ((x & 0x80) ? 0x1b : 0)) & 0xff;
}

function hexToBytes(hex: string): number[] {
  const out: number[] = [];
  const s = String(hex || '');
  for (let i = 0; i + 1 < s.length; i += 2) out.push(parseInt(s.substr(i, 2), 16));
  return out;
}

function base64Decode(value: string): number[] {
  const str = String(value || '').replace(/[^A-Za-z0-9+/=]/g, '');
  const out: number[] = [];
  for (let i = 0; i < str.length; i += 4) {
    const c1 = B64.indexOf(str.charAt(i));
    const c2 = B64.indexOf(str.charAt(i + 1));
    if (c1 < 0 || c2 < 0) break;
    const c3 = B64.indexOf(str.charAt(i + 2));
    const c4 = B64.indexOf(str.charAt(i + 3));
    let n = (c1 << 18) | (c2 << 12);
    if (c3 >= 0) n |= (c3 << 6);
    if (c4 >= 0) n |= c4;
    out.push((n >>> 16) & 0xff);
    if (c3 >= 0) out.push((n >>> 8) & 0xff);
    if (c4 >= 0) out.push(n & 0xff);
  }
  return out;
}

function utf8Decode(bytes: number[]): string {
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i++];
    if (b < 0x80) {
      out += String.fromCharCode(b);
    } else if ((b & 0xe0) === 0xc0) {
      const b2 = bytes[i++] & 0x3f;
      out += String.fromCharCode(((b & 0x1f) << 6) | b2);
    } else if ((b & 0xf0) === 0xe0) {
      const b2 = bytes[i++] & 0x3f;
      const b3 = bytes[i++] & 0x3f;
      out += String.fromCharCode(((b & 0x0f) << 12) | (b2 << 6) | b3);
    } else if ((b & 0xf8) === 0xf0) {
      const b2 = bytes[i++] & 0x3f;
      const b3 = bytes[i++] & 0x3f;
      const b4 = bytes[i++] & 0x3f;
      let cp = ((b & 0x07) << 18) | (b2 << 12) | (b3 << 6) | b4;
      cp -= 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    } else {
      out += String.fromCharCode(0xfffd);
    }
  }
  return out;
}

interface KeySchedule { words: number[][]; rounds: number; }

function expandKey(key: number[]): KeySchedule {
  const Nk = key.length / 4;
  const rounds = Nk + 6;
  const words: number[][] = [];
  let i: number;
  let j: number;
  for (i = 0; i < Nk; i++) words.push([key[4*i], key[4*i+1], key[4*i+2], key[4*i+3]]);
  let rcon = 1;
  for (i = Nk; i < 4 * (rounds + 1); i++) {
    const temp = words[i - 1].slice();
    if (i % Nk === 0) {
      const t = temp[0];
      temp[0] = temp[1]; temp[1] = temp[2]; temp[2] = temp[3]; temp[3] = t;
      for (j = 0; j < 4; j++) temp[j] = SBOX[temp[j]];
      temp[0] ^= rcon;
      rcon = xtime(rcon);
    } else if (Nk > 6 && i % Nk === 4) {
      for (j = 0; j < 4; j++) temp[j] = SBOX[temp[j]];
    }
    const prev = words[i - Nk];
    words.push([prev[0]^temp[0], prev[1]^temp[1], prev[2]^temp[2], prev[3]^temp[3]]);
  }
  return { words: words, rounds: rounds };
}

function encryptBlock(schedule: KeySchedule, input: number[]): number[] {
  const state = input.slice(0, 16);
  const w = schedule.words;
  let t: number, k: number, c: number;
  let a0: number, a1: number, a2: number, a3: number, x: number;
  function addRoundKey(r: number): void {
    for (let col = 0; col < 4; col++) {
      const idx = 4 * r + col;
      state[4*col]   ^= w[idx][0];
      state[4*col+1] ^= w[idx][1];
      state[4*col+2] ^= w[idx][2];
      state[4*col+3] ^= w[idx][3];
    }
  }
  function shiftRows(): void {
    t = state[1]; state[1] = state[5]; state[5] = state[9]; state[9] = state[13]; state[13] = t;
    t = state[2]; state[2] = state[10]; state[10] = t;
    t = state[6]; state[6] = state[14]; state[14] = t;
    t = state[3]; state[3] = state[15]; state[15] = state[11]; state[11] = state[7]; state[7] = t;
  }
  addRoundKey(0);
  for (let round = 1; round < schedule.rounds; round++) {
    for (k = 0; k < 16; k++) state[k] = SBOX[state[k]];
    shiftRows();
    for (c = 0; c < 4; c++) {
      const i0 = 4*c;
      a0 = state[i0]; a1 = state[i0+1]; a2 = state[i0+2]; a3 = state[i0+3];
      x = a0 ^ a1 ^ a2 ^ a3;
      state[i0]   = a0 ^ x ^ xtime(a0 ^ a1);
      state[i0+1] = a1 ^ x ^ xtime(a1 ^ a2);
      state[i0+2] = a2 ^ x ^ xtime(a2 ^ a3);
      state[i0+3] = a3 ^ x ^ xtime(a3 ^ a0);
    }
    addRoundKey(round);
  }
  for (k = 0; k < 16; k++) state[k] = SBOX[state[k]];
  shiftRows();
  addRoundKey(schedule.rounds);
  return state;
}

// Carry-less multiplication in GF(2^128) with the reflected GCM reduction.
function gfMul(x: number[], y: number[]): number[] {
  const z = zeros16();
  const v = y.slice();
  for (let i = 0; i < 128; i++) {
    const bit = (x[i >> 3] >> (7 - (i & 7))) & 1;
    if (bit) for (let j = 0; j < 16; j++) z[j] ^= v[j];
    const lsb = v[15] & 1;
    for (let j = 15; j > 0; j--) v[j] = (v[j] >> 1) | ((v[j-1] & 1) << 7);
    v[0] >>= 1;
    if (lsb) v[0] ^= 0xe1;
  }
  return z;
}

function write64(arr: number[], offset: number, value: number): void {
  let v = value;
  for (let i = 7; i >= 0; i--) {
    arr[offset + i] = v & 0xff;
    v = Math.floor(v / 256);
  }
}

function ghash(h: number[], aad: number[], ct: number[]): number[] {
  let x = zeros16();
  function absorb(data: number[]): void {
    for (let i = 0; i < data.length; i += 16) {
      const block = zeros16();
      for (let j = 0; j < 16 && i + j < data.length; j++) block[j] = data[i+j];
      for (let j = 0; j < 16; j++) x[j] ^= block[j];
      x = gfMul(x, h);
    }
  }
  absorb(aad);
  absorb(ct);
  const lenBlock = zeros16();
  write64(lenBlock, 0, aad.length * 8);
  write64(lenBlock, 8, ct.length * 8);
  for (let k = 0; k < 16; k++) x[k] ^= lenBlock[k];
  return gfMul(x, h);
}

function inc32(counter: number[]): void {
  for (let i = 15; i >= 12; i--) {
    counter[i] = (counter[i] + 1) & 0xff;
    if (counter[i] !== 0) break;
  }
}

// Returns plaintext bytes only after the 128-bit GCM tag authenticates.
function gcmDecrypt(key: number[], iv: number[], ct: number[], tag: number[]): number[] | null {
  if (key.length !== 32 || iv.length !== 12 || tag.length !== 16) return null;
  const schedule = expandKey(key);
  const h = encryptBlock(schedule, zeros16());
  const j0 = iv.concat([0, 0, 0, 1]);
  const s = ghash(h, [], ct);
  const tagMask = encryptBlock(schedule, j0);
  for (let i = 0; i < 16; i++) {
    if ((s[i] ^ tagMask[i]) !== tag[i]) return null;
  }
  const counter = j0.slice();
  const out: number[] = [];
  for (let pos = 0; pos < ct.length; pos += 16) {
    inc32(counter);
    const ks = encryptBlock(schedule, counter);
    for (let j = 0; j < 16 && pos + j < ct.length; j++) out.push(ct[pos+j] ^ ks[j]);
  }
  return out;
}

function decryptPayload(packed: string, keyHex: string): any {
  try {
    const parts = String(packed || '').split(':');
    if (parts.length !== 3) return null;
    const plain = gcmDecrypt(
      hexToBytes(keyHex),
      base64Decode(parts[0]),
      base64Decode(parts[2]),
      base64Decode(parts[1])
    );
    if (!plain) return null;
    return JSON.parse(utf8Decode(plain));
  } catch (err) {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Search / metadata (cached TMDB proxy, no key needed)
// ---------------------------------------------------------------------------

function toMedia(row: any, type: string): Media {
  const date = String((row && (row.release_date || row.first_air_date)) || '');
  const year = parseInt(date.slice(0, 4), 10);
  return {
    id: String(row && row.id || ''),
    title: (row && (row.title || row.name || row.original_title || row.original_name)) || '',
    year: isNaN(year) ? null : year,
    imdbId: (row && row.imdb_id) || null,
    overview: (row && row.overview) || '',
    poster: (row && row.poster_path) ? IMG + row.poster_path : '',
    backdrop: (row && row.backdrop_path) ? IMG + row.backdrop_path : '',
    rating: (row && row.vote_average) || null,
    source: 'brflix'
  };
}

function cachedDetails(id: string, type: string): Promise<any> {
  if (!/^\d+$/.test(String(id || ''))) return Promise.resolve(null);
  const url = BASE + '/tmdb-cached/' + (type === 'movie' ? 'movie' : 'tv') + '/' +
    encodeURIComponent(String(id));
  return requestJson(url, {}, HEADERS).catch(function () { return null; });
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const url = BASE + '/tmdb-cached/search/multi?query=' +
    encodeURIComponent(String(title || '')) + '&include_adult=false';
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    const results = (data && data.results) || [];
    const rows: any[] = [];
    for (let i = 0; i < results.length; i++) {
      const row = results[i] || {};
      if (row._brflix_status && row._brflix_status !== 'available') continue;
      if (row._brflix_coming_soon === true) continue;
      const rowType = String(row.media_type || (type === 'movie' ? 'movie' : 'tv'));
      if (type === 'movie' && rowType !== 'movie') continue;
      if (type === 'tv' && rowType !== 'tv') continue;
      rows.push(row);
    }
    const match = pickByTitle(rows, String(title || ''), function (row: any) {
      return row.title || row.name || row.original_title || row.original_name || '';
    });
    if (!match || !match.id) return null;
    return toMedia(match, type);
  }).catch(function () { return null; });
}

function captionsToSubtitles(captions: any[]): any[] {
  const out: any[] = [];
  if (!Array.isArray(captions)) return out;
  for (let i = 0; i < captions.length; i++) {
    const caption = captions[i] || {};
    const file = caption.url || caption.file || caption.src || '';
    if (!file) continue;
    out.push({
      id: caption.id || '',
      file: file,
      label: caption.lang || caption.language || 'Subtitle',
      kind: 'captions'
    });
  }
  return out;
}

// BRFLIX-specific metadata hook: the decrypted candidate object carries the
// technical fields we can honestly show (server label, dubbed flag, subtitle
// languages, height/quality, uncertain-match warning).
export function enrichMetadata(configIn: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;
  const server = source.provider || source.source;
  if (server) updated.server = String(server);
  if (source.dubbed === true || source.dubbed === 'true' || source.dubbed === 1) {
    updated.audio = 'dubbed';
    updated.audioLanguages = ['DUB'];
  }
  if (Array.isArray(source.subtitles) && source.subtitles.length) {
    const langs: string[] = [];
    for (let i = 0; i < source.subtitles.length; i++) {
      const caption = source.subtitles[i] || {};
      const lang = caption.lang || caption.language || '';
      if (lang && langs.indexOf(String(lang)) === -1) langs.push(String(lang));
    }
    if (langs.length) updated.subtitleLanguages = langs;
  }
  if (source.height || source.quality) {
    updated.quality = normalizeQuality(String(source.height || source.quality));
  }
  if (source.type === 'hls' || /\.m3u8/i.test(String(source.url || ''))) {
    updated.format = 'm3u8';
    updated.type = 'm3u8';
  } else if (source.type === 'mp4' || /\.mp4/i.test(String(source.url || ''))) {
    updated.format = 'mp4';
    updated.type = 'mp4';
  }
  if (source.uncertainMatch === true) {
    updated.description = (updated.description || '') + ' — uncertain match';
  }
  updated.name = formatName(configIn, updated);
  return updated;
}

function candidateHeaders(raw: any): { [key: string]: string } {
  const headers: { [key: string]: string } = {};
  const names = Object.keys(raw || {});
  for (let i = 0; i < names.length; i++) {
    const value = raw[names[i]];
    if (value !== null && value !== undefined) headers[names[i]] = String(value);
  }
  if (!names.length) {
    headers['User-Agent'] = USER_AGENT;
    headers['Referer'] = BASE + '/';
  }
  return headers;
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  const isMovie = wantedType(mediaType) === 'movie';
  let url = BASE + '/zeus-resolve?mediaType=' + (isMovie ? 'movie' : 'tv') +
    '&tmdbId=' + encodeURIComponent(String(media.id));
  if (!isMovie) {
    url += '&season=' + encodeURIComponent(String(season || 1)) +
      '&episode=' + encodeURIComponent(String(episode || 1));
  }

  return requestJson(url, { headers: ENC_HEADERS }, RESOLVER_HEADERS).then(function (data: any) {
    let payload: any = null;
    if (data && data.enc && data.payload) {
      payload = decryptPayload(data.payload, STREAM_ENC_KEY_HEX);
    } else if (data && typeof data === 'object' && !data.enc) {
      // The bundle also accepts an unencrypted resolver response.
      payload = data;
    }
    if (!payload || typeof payload !== 'object') return [];
    if (payload.ok === false && !Array.isArray(payload.candidates)) return [];

    const candidates = (Array.isArray(payload.candidates) && payload.candidates.length) ?
      payload.candidates : [payload];
    const streams: Stream[] = [];
    const seen: { [key: string]: boolean } = {};
    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i] || {};
      // rawUrl is the direct http(s) link. The /dynamic-proxy/ variant is
      // same-origin and timed out during research, so it is not emitted.
      const raw = String(cand.rawUrl || cand.url || '');
      if (!/^https?:\/\//.test(raw) || seen[raw]) continue;
      seen[raw] = true;
      const sourceName = String(cand.provider || cand.source || config.name);
      const stream = makeStream(
        config,
        raw,
        String(cand.quality || cand.height || '1080p'),
        sourceName,
        candidateHeaders(cand.headers),
        media,
        captionsToSubtitles(cand.subtitles)
      );
      streams.push(enrichMetadata(config, applySourceInfo(config, stream, cand), cand));
    }
    return streams;
  }).catch(function () { return []; });
}

export function getStreams(
  tmdbId: string,
  mediaType: string,
  season: number,
  episode: number,
  userConfig?: any
): Promise<Stream[]> {
  const id = String(tmdbId || '');
  const type = wantedType(mediaType);
  return cachedDetails(id, type).then(function (detail: any) {
    if (detail && (detail.title || detail.name)) {
      const media = toMedia(detail, type);
      return findMedia(media.title, mediaType, userConfig).then(function (matched: Media | null) {
        if (!matched) return media;
        if (detail.genres && !matched.genres) matched.genres = detail.genres.map(function (g: any) {
          return g && g.name || String(g);
        });
        if (detail.runtime || detail.episode_run_time) {
          matched.runtime = detail.runtime || detail.episode_run_time;
        }
        if (detail.imdb_id) matched.imdbId = detail.imdb_id;
        return matched;
      });
    }
    return resolveTitle(id, mediaType, keys(userConfig), HEADERS).then(function (title: string) {
      if (!title) throw new Error('title unavailable');
      return findMedia(title, mediaType, userConfig);
    });
  }).then(function (media: Media | null) {
    if (!media) return [];
    return getPlayableStreams(media, mediaType, season, episode);
  }).then(function (streams: Stream[]) { return preflightStreams(streams, config); })
    .then(function (streams: Stream[]) {
      const result: Stream[] = [];
      for (let i = 0; i < streams.length; i++) {
        if (streams[i] && streams[i].url && /^https?:\/\//.test(streams[i].url)) result.push(streams[i]);
      }
      console.log('[' + config.id + '] ' + result.length + ' stream(s)');
      return result;
    })
    .catch(function (err: any) {
      console.log('[' + config.id + '] ' + (err && err.message ? err.message : String(err)));
      return [];
    });
}

// Exposed for verification (NIST vectors / live payload) and consistent with
// the legacy provider's test hook; harmless at runtime.
export const _internals: any = {
  findMedia: findMedia,
  getPlayableStreams: getPlayableStreams,
  decryptPayload: decryptPayload,
  gcmDecrypt: gcmDecrypt,
  expandKey: expandKey,
  encryptBlock: encryptBlock
};

const api: ProviderModule = {
  getStreams: getStreams,
  config: config,
  enrichMetadata: enrichMetadata
};

if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') (globalThis as any).getStreams = getStreams;
if (typeof global !== 'undefined') (global as any).getStreams = getStreams;
