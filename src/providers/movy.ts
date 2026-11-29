import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { request, requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { fetchDetails, resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Movy: TypeScript source, bundled to build/providers/movy.js.
// Real endpoints only (observed in the status file, the legacy provider and the
// Next.js chunk 3be564tl31qqe.js):
//   - https://db.wecollege.net/3/search/multi?api_key=&query= (TMDB search proxy)
//   - https://api.tmdb.org/3/<movie|tv>/<id> (optional TMDB details, via lib/tmdb)
//   - https://api.wecollege.net/seed?mediaId=<tmdbId> (30s decryption seed)
//   - https://api.wecollege.net/miami/sources?...&enc=2&seed= (encrypted sources)
// The encrypted payload is decoded with the site's own algorithm (ported below)
// and yields direct .m3u8 URLs on moon.goldenkite.top. Those URLs are signed and
// require the Movy Referer/Origin; they are never probed by pre-flight and an
// embed page is never returned as a stream.

export const config: ProviderConfig = {
  id: 'movy',
  name: 'Movy',
  base: 'https://www.movy.sx',
  // Studied: /search/multi returns media_type "movie" and "tv" rows, and the
  // /miami/sources endpoint returned real HLS sources for both a movie
  // (157336) and a TV episode (1396 S01E01).
  supportedTypes: ['movie', 'tv'],
  // Studied: the site's search proxy is language=en-US, the matched rows have
  // original_language "en", and the decrypted Miami payload exposes English
  // ("eng") subtitle tracks; the chunk labels Miami "original audio".
  contentLanguage: ['en'],
  // Studied: every source in the decrypted payload is an .m3u8 playlist URL.
  formats: ['m3u8'],
  // The seed lives 30s and the resulting URLs carry a signed ticket; do not
  // spend/probe those tickets in a pre-flight check.
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const SEARCH_API = 'https://db.wecollege.net/3';
const STREAM_API = 'https://api.wecollege.net';
const SEARCH_KEY = '64e02e83fd7fa0197b265ec672aab18f'; // public key from the site bundle
const SERVER = 'Miami'; // the real provider label of /miami/sources in the bundle
const IMG = 'https://image.tmdb.org/t/p/w500';

const HEADERS: { [key: string]: string } = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/plain, */*',
  'Referer': config.base + '/',
  'Origin': config.base
};

// The media host rejects requests without the Movy referer/origin (HTTP 403).
const STREAM_HEADERS: { [key: string]: string } = {
  'User-Agent': HEADERS['User-Agent'],
  'Accept': '*/*',
  'Referer': config.base + '/',
  'Origin': config.base
};

interface MoviesMedia extends Media {
  mediaType?: string;
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

// TMDB details are optional; the site's search row is enough for discovery.
function details(id: string, type: string, userConfig: any): Promise<Media | null> {
  const list = keys(userConfig);
  let index = 0;
  function next(): Promise<Media | null> {
    if (index >= list.length) return Promise.resolve(null);
    return fetchDetails(id, type, list[index++], HEADERS).then(function (info: Media | null) {
      return info || next();
    });
  }
  return next();
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '').trim();
  if (!query) return Promise.resolve(null);
  const url = SEARCH_API + '/search/multi?api_key=' + SEARCH_KEY + '&query=' + encodeURIComponent(query);
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    const rows = data && Array.isArray(data.results) ? data.results : [];
    const sameType = rows.filter(function (row: any) {
      return row && String(row.media_type || '') === type;
    });
    const pick = pickByTitle(sameType.length ? sameType : rows, query, function (row: any) {
      return row ? String(row.title || row.name || '') : '';
    });
    if (!pick || !pick.id) return null;
    const id = String(pick.id);
    const date = String(pick.release_date || pick.first_air_date || '');
    const basic: MoviesMedia = {
      id: id,
      title: String(pick.title || pick.name || query),
      year: parseInt(date.slice(0, 4), 10) || null,
      overview: pick.overview ? String(pick.overview) : '',
      poster: pick.poster_path ? IMG + String(pick.poster_path) : '',
      backdrop: pick.backdrop_path ? IMG + String(pick.backdrop_path) : '',
      rating: pick.vote_average != null ? Number(pick.vote_average) : null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: [],
      mediaType: type
    };
    return details(id, type, userConfig).then(function (info: Media | null) {
      if (!info) return basic;
      if (info.title) basic.title = info.title;
      if (info.year) basic.year = info.year;
      if (info.imdbId) basic.imdbId = info.imdbId;
      if (info.overview) basic.overview = info.overview;
      if (info.poster) basic.poster = info.poster;
      if (info.backdrop) basic.backdrop = info.backdrop;
      if (info.rating) basic.rating = info.rating;
      if (typeof info.runtime === 'number') basic.runtime = info.runtime;
      if (info.genres && info.genres.length) basic.genres = info.genres;
      if (info.cast && info.cast.length) basic.cast = info.cast;
      return basic;
    });
  }).catch(function () { return null; });
}

// Movy-specific hook: the decrypted /miami/sources payload exposes quality,
// subtitle tracks (lang/language/url), a thumbnail and a signed playlist URL.
// Extra fields shared with other sites (audio, size, codec, bitrate, latency)
// are mapped when present. No invented values are added to the stream name.
export function enrichMetadata(cfg: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  const label = source.server || source.fansub || source.provider;
  if (label) updated.server = String(label);

  let audio: string[] = [];
  if (Array.isArray(source.audioTracks) && source.audioTracks.length) {
    for (let i = 0; i < source.audioTracks.length; i++) {
      const track = source.audioTracks[i] || {};
      const value = track.label || track.language || track.name || '';
      if (value && audio.indexOf(String(value)) === -1) audio.push(String(value));
    }
  }
  if (!audio.length && (source.audioLanguages || source.audio)) {
    const raw = source.audioLanguages || source.audio;
    audio = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (audio.length) {
    updated.audioLanguages = audio;
    updated.audio = audio[0];
  }

  let subtitles: string[] = [];
  if (Array.isArray(source.subtitleLanguages) && source.subtitleLanguages.length) {
    subtitles = source.subtitleLanguages;
  } else if (Array.isArray(source.subtitles) && source.subtitles.length) {
    for (let i = 0; i < source.subtitles.length; i++) {
      const item = source.subtitles[i];
      const value = typeof item === 'string' ? item :
        (item && (item.label || item.language || item.lang)) || '';
      if (value && subtitles.indexOf(String(value)) === -1) subtitles.push(String(value));
    }
  } else if (source.captions) {
    const raw = source.captions;
    subtitles = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (subtitles.length) updated.subtitleLanguages = subtitles;

  const quality = source.height || source.resolution || source.quality;
  if (quality) updated.quality = normalizeQuality(String(quality));
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.latencyMs) updated.latency = String(source.latencyMs) + 'ms';
  if (source.hdr) updated.hdr = String(source.hdr);
  if (source.encrypted) updated.encrypted = true;
  if (source.expiresIn) updated.expiresIn = String(source.expiresIn);

  updated.name = formatName(cfg, updated);
  return updated;
}

// --- payload decoder ported from the site's 3be564tl31qqe.js chunk ---

const CRYPTO_D = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174
];
const CRYPTO_MAGIC = [109, 118, 109, 49]; // "vm1" prefix of the plaintext

function cryptoParity(e: number): boolean { return (e * (e + 1) & 1) === 0; }

function cryptoMix(e: number): number {
  e = e >>> 0;
  e = e ^ (e >>> 16);
  e = Math.imul(e, 0x85ebca6b) >>> 0;
  e = e ^ (e >>> 13);
  e = Math.imul(e, 0xc2b2ae35) >>> 0;
  return (e ^ (e >>> 16)) >>> 0;
}

function cryptoRot(e: number, a: number): number {
  e = e >>> 0;
  a = a & 31;
  if (a === 0) return e >>> 0;
  return (e << a | e >>> (32 - a)) >>> 0;
}

function cryptoKeygen(seed: string, mediaId: string): any {
  let n = 0;
  const t = seed.length;
  if (((t * (t + 1)) & 1) === 1) {
    const box: number[] = [];
    for (let k = 0; k < 256; k++) box[k] = k;
    let j = 0;
    for (let q = 0; q < 256; q++) {
      j = (j + box[q] + seed.charCodeAt(q % seed.length)) & 255;
      const tmp = box[q];
      box[q] = box[j];
      box[j] = tmp;
    }
    let acc = 0x67452301;
    for (let w = 0; w < seed.length; w++) {
      acc = cryptoRot((acc ^ Math.imul(seed.charCodeAt(w), CRYPTO_D[15 & w])) >>> 0, 5);
    }
    return { S: box, acc: cryptoMix(acc) };
  }
  let hash = 0x811c9dc5;
  for (let h = 0; h < seed.length; h++) {
    hash = Math.imul(hash ^ seed.charCodeAt(h), 0x1000193) >>> 0;
  }
  n = cryptoMix((cryptoMix(hash) ^ cryptoMix((Number(mediaId) >>> 0) ^ 0x9e3779b9)) >>> 0) >>> 0;
  const table = new Array(61);
  for (let b = 0; b < 8; b++) {
    if (cryptoParity(b)) {
      const idx = n % 61;
      n = cryptoRot((n + 0x9e3779b9) >>> 0, 7 + (7 & b));
      table[idx] = (n ^ cryptoMix(n)) >>> 0;
      n = cryptoMix((n + idx) >>> 0);
    } else {
      table[b] = CRYPTO_D[15 & b];
    }
  }
  return { S: table, acc: cryptoMix((0xa5a5a5a5 ^ n) >>> 0) >>> 0 };
}

function cryptoNext(state: any, count: number): number {
  const n = state.S;
  let l = state.acc;
  const idx = l % 61;
  const missing = 0 - Number(idx in n);
  const value = n[idx] >>> 0;
  const c = Math.imul(0x9e3779b9, count + 1) >>> 0;
  const xor = (value ^ c) >>> 0;
  const b = ((((l ^ xor) >>> 0) | (((l & xor) & missing) >>> 0))) >>> 0;
  const mixed = (cryptoRot((b + l) >>> 0, 31 & idx) ^
    cryptoRot(l, 31 & Math.imul(idx, 7))) >>> 0;
  l = cryptoMix((mixed + 0x9e3779b9) >>> 0);
  n[idx] = l >>> 0;
  state.acc = l;
  return l >>> 0;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

// Base64url decode without atob/Buffer so the bundle also works in Hermes.
function cryptoBase64(text: string): Uint8Array {
  let clean = String(text || '').replace(/-/g, '+').replace(/_/g, '/').trim();
  clean = clean.replace(/[^A-Za-z0-9+/=]/g, '');
  while (clean.length % 4 !== 0) clean += '=';
  const bytes = new Uint8Array(Math.floor(clean.length / 4) * 3);
  let pos = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = B64.indexOf(clean.charAt(i));
    const b = B64.indexOf(clean.charAt(i + 1));
    const c = B64.indexOf(clean.charAt(i + 2));
    const d = B64.indexOf(clean.charAt(i + 3));
    if (a < 0 || b < 0) break;
    bytes[pos++] = (a << 2) | (b >> 4);
    if (c >= 0) bytes[pos++] = ((b & 15) << 4) | (c >> 2);
    if (d >= 0) bytes[pos++] = ((c & 3) << 6) | d;
  }
  return bytes.subarray(0, pos);
}

function utf8Decode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const value = bytes[i];
    if (value < 0x80) { out += String.fromCharCode(value); continue; }
    if (value >= 0xc0 && value < 0xe0 && i + 1 < bytes.length) {
      out += String.fromCharCode(((value & 31) << 6) | (bytes[++i] & 63));
      continue;
    }
    if (value >= 0xe0 && value < 0xf0 && i + 2 < bytes.length) {
      const b1 = bytes[++i] & 63;
      const b2 = bytes[++i] & 63;
      out += String.fromCharCode(((value & 15) << 12) | (b1 << 6) | b2);
      continue;
    }
    if (value >= 0xf0 && value < 0xf8 && i + 3 < bytes.length) {
      const b1 = bytes[++i] & 63;
      const b2 = bytes[++i] & 63;
      const b3 = bytes[++i] & 63;
      const code = ((value & 7) << 18) | (b1 << 12) | (b2 << 6) | b3;
      const pair = code - 0x10000;
      out += String.fromCharCode(0xd800 + (pair >> 10), 0xdc00 + (pair & 1023));
      continue;
    }
    out += String.fromCharCode(value);
  }
  return out;
}

function decryptSources(payload: string, seed: string, mediaId: string): any {
  const bytes = cryptoBase64(payload);
  const keystream = new Uint8Array(bytes.length);
  const state = cryptoKeygen(seed, mediaId);
  let pos = 0;
  let counter = 0;
  while (pos < bytes.length) {
    const word = cryptoNext(state, counter++);
    keystream[pos++] = 255 & word;
    if (pos < bytes.length) keystream[pos++] = (word >>> 8) & 255;
    if (pos < bytes.length) keystream[pos++] = (word >>> 16) & 255;
    if (pos < bytes.length) keystream[pos++] = (word >>> 24) & 255;
  }
  for (let i = 0; i < bytes.length; i++) bytes[i] = bytes[i] ^ keystream[i];
  for (let j = 0; j < CRYPTO_MAGIC.length; j++) {
    if (bytes[j] !== CRYPTO_MAGIC[j]) throw new Error('decrypt failed: bad seed');
  }
  return JSON.parse(utf8Decode(bytes.subarray(CRYPTO_MAGIC.length)));
}

// The signed ticket encodes an expiry epoch; expose only that real value.
function signatureTtl(url: string): string {
  const match = /[?&]s=s1\.(\d{9,11})\./.exec(String(url));
  if (!match) return '';
  const seconds = parseInt(match[1], 10) - Math.floor(Date.now() / 1000);
  if (!(seconds > 0)) return '';
  if (seconds >= 3600) return Math.round(seconds / 3600) + 'h';
  if (seconds >= 60) return Math.round(seconds / 60) + 'm';
  return seconds + 's';
}

function captionsToSubtitles(captions: any): any[] {
  const out: any[] = [];
  if (!Array.isArray(captions)) return out;
  for (let i = 0; i < captions.length; i++) {
    const caption = captions[i] || {};
    const file = caption.url || caption.file || caption.src || '';
    if (!file) continue;
    out.push({
      file: file,
      label: caption.language || caption.lang || caption.label || 'Subtitle',
      kind: 'captions'
    });
  }
  return out;
}

function sourceParams(media: Media, type: string, season: number, episode: number): string {
  let params = 'title=' + encodeURIComponent(String(media.title || '')) +
    '&mediaType=' + type +
    '&year=' + encodeURIComponent(String(media.year || '')) +
    '&tmdbId=' + encodeURIComponent(String(media.id));
  if (type !== 'movie') {
    params += '&season=' + (parseInt(String(season), 10) || 1) +
      '&episode=' + (parseInt(String(episode), 10) || 1);
  }
  return params;
}

interface SourcePayload { text: string; seed: string; }

// The bundle refreshes the short-lived seed once on HTTP 401.
function loadSources(media: Media, type: string, season: number, episode: number,
                     retried: boolean): Promise<SourcePayload> {
  return requestJson(STREAM_API + '/seed?mediaId=' + encodeURIComponent(String(media.id)), {}, HEADERS)
    .then(function (info: any) {
      const seed = info && info.seed ? String(info.seed) : '';
      if (!seed) throw new Error('seed unavailable');
      const params = sourceParams(media, type, season, episode) + '&enc=2&seed=' + encodeURIComponent(seed);
      return request(STREAM_API + '/miami/sources?' + params, {}, HEADERS).then(function (text: any) {
        return { text: String(text || ''), seed: seed };
      }).catch(function (err: any) {
        const message = err && err.message ? String(err.message) : '';
        if (!retried && /401/.test(message)) {
          return loadSources(media, type, season, episode, true);
        }
        throw err;
      });
    });
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  const type = wantedType(mediaType);
  return loadSources(media, type, season, episode, false).then(function (result: SourcePayload) {
    const data = decryptSources(result.text, result.seed, String(media.id));
    const rows = data && Array.isArray(data.sources) ? data.sources : [];
    const captions = captionsToSubtitles(data && data.subtitles);
    const streams: Stream[] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i] || {};
      const url = String(row.url || '');
      if (!/^https?:\/\//.test(url)) continue;
      let exists = false;
      for (let j = 0; j < streams.length; j++) {
        if (streams[j].url === url) { exists = true; break; }
      }
      if (exists) continue;
      const quality = normalizeQuality(String(row.quality || '1080p'));
      const stream = makeStream(config, url, quality, SERVER, STREAM_HEADERS, media, captions);
      const source = {
        server: SERVER,
        quality: row.quality || quality,
        audioLanguages: row.audioLanguages || row.audio,
        subtitles: captions,
        size: row.size || row.filesize,
        codec: row.codec,
        bitrate: row.bitrate,
        latencyMs: row.latencyMs,
        expiresIn: signatureTtl(url)
      };
      streams.push(enrichMetadata(config, applySourceInfo(config, stream, source), source));
    }
    return streams;
  });
}

export function getStreams(
  tmdbId: string,
  mediaType: string,
  season: number,
  episode: number,
  userConfig?: any
): Promise<Stream[]> {
  return resolveTitle(String(tmdbId || ''), mediaType, keys(userConfig), HEADERS)
    .then(function (title: string) {
      if (!title) throw new Error('title unavailable');
      return findMedia(title, mediaType, userConfig).then(function (media: Media | null) {
        if (!media) throw new Error('media not found: ' + title);
        return getPlayableStreams(media, mediaType, season, episode);
      });
    })
    .then(function (streams: Stream[]) { return preflightStreams(streams, config); })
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

const api: ProviderModule = {
  getStreams: getStreams,
  config: config,
  enrichMetadata: enrichMetadata
};

if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') (globalThis as any).getStreams = getStreams;
if (typeof global !== 'undefined') (global as any).getStreams = getStreams;
