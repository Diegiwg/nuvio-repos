import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { request, requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { fetchDetails, resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Play4U: TypeScript source, bundled to build/providers/ds-play4u.js.
// Only endpoints observed in the legacy provider, the status file and live
// responses are used:
//   - /api/search.php?q=<title>&per_page=24   (JSON rows with imdb_id, langs,
//     industry, qualities, stream_count, ...)
//   - /watch/<imdb>                           (server-rendered player; series
//     imdb ids redirect to the site's default episode)
//   - window.__PA_PLAY__ in that page carries "pa!~" + base64url values whose
//     unseal is base64url decode followed by XOR with the public seal key that
//     the page itself exposes (window.__PA_SEAL_KEY__); the result is a real
//     HLS master manifest on uprising.best, disguised with a .css/.js suffix.
// No eval, no invented URL and no embed/player page is ever returned as a
// stream. The manifest URL is immutable CDN content (cache-control public,
// max-age=31536000, immutable; no Expires/Signature), so pre-fetch is safe.

export const config: ProviderConfig = {
  id: 'ds-play4u',
  name: 'Play4U',
  base: 'https://play4u.org',
  // Search rows expose media_type 'movie' and 'series'; /watch/<imdb> answers
  // with a real playable config for both (series redirect to an episode).
  supportedTypes: ['movie', 'tv'],
  // <html lang="en">, English UI and en-US TMDB text. EN/HI/TA/TE/ML/KN/BN/MR
  // values in the search rows are per-stream audio dubs, not catalogue locales.
  contentLanguage: ['en'],
  // Only #EXTM3U masters were observed; the file suffix is deliberately .css.
  formats: ['m3u8'],
  // The decoded URL is a stable, immutable CDN object with no signed ticket
  // and no TTL, so the shared pre-flight may probe it.
  allow_pre_fetch: true,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const HEADERS: { [key: string]: string } = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/html, */*',
  'Referer': config.base + '/'
};

// Public seal key printed by the player page (window.__PA_SEAL_KEY__).
const PA_SEAL_KEY = 'pa4u-stream-seal-v1';
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

interface Play4uMedia extends Media {
  mediaType?: string;
}

function siteType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'series';
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

// Optional TMDB details (rating/cast/backdrop). The site search row is already
// enough to build a usable Media, so a failing key never breaks discovery.
function details(tmdbId: string, type: string, userConfig: any): Promise<Media | null> {
  if (!/^\d+$/.test(String(tmdbId || ''))) return Promise.resolve(null);
  const list = keys(userConfig);
  let index = 0;
  function next(): Promise<Media | null> {
    if (index >= list.length) return Promise.resolve(null);
    return fetchDetails(tmdbId, type, list[index++], HEADERS).then(function (info: Media | null) {
      return info || next();
    });
  }
  return next();
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const site = siteType(mediaType);
  const query = String(title || '');
  const url = config.base + '/api/search.php?q=' + encodeURIComponent(query) + '&per_page=24';
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    const rows = data && Array.isArray(data.items) ? data.items : [];
    const sameType = rows.filter(function (row: any) {
      return row && String(row.media_type || '') === site;
    });
    const pick = pickByTitle(sameType.length ? sameType : rows, query, function (row: any) {
      return row ? String(row.title || row.name || '') : '';
    });
    if (!pick || !pick.id) return null;
    const id = String(pick.key || pick.imdb_id || pick.tmdb_id || pick.id || '');
    if (!id) return null;
    const year = String(pick.year || '').slice(0, 4);
    const basic: Play4uMedia = {
      id: id,
      title: String(pick.title || pick.name || query),
      year: year,
      overview: pick.overview ? String(pick.overview) : '',
      poster: String(pick.poster || pick.poster_url || ''),
      backdrop: String(pick.backdrop || ''),
      rating: null,
      genres: Array.isArray(pick.genre_names) ? pick.genre_names : [],
      imdbId: pick.imdb_id ? String(pick.imdb_id) : null,
      runtime: pick.runtime_minutes != null ? parseInt(pick.runtime_minutes, 10) || null : null,
      cast: [],
      mediaType: type,
      source: 'Play4U search'
    };
    return details(String(pick.tmdb_id || ''), type, userConfig).then(function (info: Media | null) {
      if (!info) return basic;
      if (!basic.overview && info.overview) basic.overview = info.overview;
      if (!basic.poster && info.poster) basic.poster = info.poster;
      if (!basic.backdrop && info.backdrop) basic.backdrop = info.backdrop;
      if (info.rating) basic.rating = info.rating;
      if (info.genres && info.genres.length && !basic.genres.length) basic.genres = info.genres;
      if (info.cast && info.cast.length) basic.cast = info.cast;
      return basic;
    });
  }).catch(function () { return null; });
}

// Play4U-specific metadata hook. Real fields come from the search row, the
// __PA_PLAY__ item/stream objects and (when pre-fetch succeeds) the HLS master.
// Nothing is fabricated: imdb, quality, server, audio and TTL are only mapped
// when the source actually exposes them.
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  const label = source.server || source.domain_name || source.fansub || source.provider;
  if (label) updated.server = String(label);

  const quality = source.quality || source.resolution || source.height;
  if (quality && String(quality) !== 'auto') updated.quality = normalizeQuality(String(quality));

  let audio: string[] = [];
  const rawAudio = source.audioLanguages || source.audio || source.languages;
  if (Array.isArray(rawAudio)) {
    for (let i = 0; i < rawAudio.length; i++) {
      const track = rawAudio[i];
      const value = typeof track === 'string' ? track :
        (track && (track.code || track.name || track.language || track.label)) || '';
      if (value && audio.indexOf(String(value)) === -1) audio.push(String(value));
    }
  } else if (rawAudio) {
    audio = [String(rawAudio)];
  }
  if (audio.length) updated.audioLanguages = audio;

  let subtitles: string[] = [];
  const rawSubs = source.subtitleLanguages || source.subtitles || source.captions;
  if (Array.isArray(rawSubs)) {
    for (let i = 0; i < rawSubs.length; i++) {
      const sub = rawSubs[i];
      const value = typeof sub === 'string' ? sub :
        (sub && (sub.language || sub.label || sub.name)) || '';
      if (value && subtitles.indexOf(String(value)) === -1) subtitles.push(String(value));
    }
  } else if (rawSubs) {
    subtitles = [String(rawSubs)];
  }
  if (subtitles.length) updated.subtitleLanguages = subtitles;

  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.latencyMs) updated.latency = String(source.latencyMs) + 'ms';
  // No signed/expiring URL was observed on this host; keep a TTL in the name
  // only if a future source actually provides one.
  if (source.expiresIn) updated.expiresIn = String(source.expiresIn);

  const notes: string[] = [];
  if (source.imdbId) notes.push('IMDb: ' + String(source.imdbId));
  if (source.version || source.label) notes.push('Version: ' + String(source.version || source.label));
  if (source.qualities && source.qualities.length) {
    notes.push('Qualities: ' + source.qualities.join(', '));
  }
  if (notes.length) updated.description = (updated.description || '') + ' — ' + notes.join(' • ');

  updated.name = formatName(config, updated);
  return updated;
}

// "pa!~" + base64url, XORed with the public seal key. Ported literally from
// the site bundle (no eval / no atob dependency).
function unsealValue(value: string): string {
  const v = String(value || '');
  if (v.indexOf('pa!~') !== 0) return v;
  let s = v.slice(4).replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  let raw = '';
  let i: number;
  for (i = 0; i < s.length; i += 4) {
    const a = B64.indexOf(s.charAt(i));
    const b = B64.indexOf(s.charAt(i + 1));
    const c = B64.indexOf(s.charAt(i + 2));
    const d = B64.indexOf(s.charAt(i + 3));
    if (a < 0 || b < 0) break;
    const n = (a << 18) | (b << 12) | ((c < 0 ? 0 : c) << 6) | (d < 0 ? 0 : d);
    raw += String.fromCharCode((n >> 16) & 255);
    if (c >= 0) raw += String.fromCharCode((n >> 8) & 255);
    if (d >= 0) raw += String.fromCharCode(n & 255);
  }
  let out = '';
  for (i = 0; i < raw.length; i++) {
    out += String.fromCharCode(raw.charCodeAt(i) ^ PA_SEAL_KEY.charCodeAt(i % PA_SEAL_KEY.length));
  }
  return out;
}

// Balanced-brace JSON extraction for `window.__PA_PLAY__ = {...}`; the page is
// server-rendered, so no script execution is needed.
function extractConfig(text: string, marker: string): any {
  const src = String(text || '');
  const at = src.indexOf(marker);
  if (at < 0) return null;
  const start = src.indexOf('{', at);
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < src.length; i++) {
    const ch = src.charAt(i);
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try { return JSON.parse(src.slice(start, i + 1)); } catch (err) { return null; }
      }
    }
  }
  return null;
}

function hostFromUrl(url: string): string {
  const match = /^https?:\/\/([^\/]+)/.exec(String(url));
  return match ? match[1] : config.name;
}

function maxHeight(list: any[]): number {
  let max = 0;
  if (!Array.isArray(list)) return 0;
  for (let i = 0; i < list.length; i++) {
    const row = list[i];
    const value = row && (row.height || row.slug || row.label);
    const height = parseInt(value, 10) || 0;
    if (height > max) max = height;
  }
  return max;
}

// The watch config exposes languages/qualities on both the stream row and the
// item. Prefer the stream row; fall back to the item, never guess a height.
function streamQuality(entry: any, item: any): string {
  const height = maxHeight(entry && entry.qualities) || maxHeight(item && item.qualities);
  return height ? normalizeQuality(String(height) + 'p') : 'auto';
}

function dedupe(urls: string[], url: string): boolean {
  for (let i = 0; i < urls.length; i++) {
    if (urls[i] === url) return true;
  }
  urls.push(url);
  return false;
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  const start = Date.now();
  return request(config.base + '/watch/' + encodeURIComponent(String(media.id)), {}, HEADERS)
    .then(function (html: any) {
      const latency = Date.now() - start;
      const cfg = extractConfig(typeof html === 'string' ? html : '', 'window.__PA_PLAY__');
      if (!cfg || cfg.ok !== true || !Array.isArray(cfg.streams)) return [];
      const item = cfg.item || {};
      const enriched: Play4uMedia = Object.assign({}, media) as Play4uMedia;
      if (item.imdb_id) enriched.imdbId = String(item.imdb_id);
      if (item.vote_average) enriched.rating = Number(item.vote_average);
      if (item.runtime_minutes) enriched.runtime = parseInt(item.runtime_minutes, 10) || enriched.runtime;
      if (item.categories && item.categories.length) enriched.genres = item.categories;
      if (Array.isArray(item.cast) && item.cast.length) {
        const cast: string[] = [];
        for (let i = 0; i < item.cast.length && cast.length < 6; i++) {
          if (item.cast[i] && item.cast[i].name) cast.push(String(item.cast[i].name));
        }
        if (cast.length) enriched.cast = cast;
      }
      // For series the item is one episode; keep the episode title in the
      // descriptive title, never in the technical stream name.
      if (item.episode_title && item.show_title) {
        enriched.title = String(item.show_title) + ' — ' + String(item.episode_title);
      } else if (item.title) {
        enriched.title = String(item.title);
      }

      const streams: Stream[] = [];
      const seen: string[] = [];
      for (let i = 0; i < cfg.streams.length; i++) {
        const entry = cfg.streams[i] || {};
        const url = unsealValue(entry.m3u8_url || entry.video_url);
        if (!/^https?:\/\//.test(url) || dedupe(seen, url)) continue;
        const quality = streamQuality(entry, item);
        const host = entry.domain_name ? String(entry.domain_name) : hostFromUrl(url);
        const stream = makeStream(config, url, quality, host, {
          'User-Agent': HEADERS['User-Agent'],
          'Referer': config.base + '/'
        }, enriched);
        // The HLS master is served with a .css suffix: makeStream's extension
        // check cannot see it, so the real format is restored explicitly.
        stream.format = 'm3u8';
        stream.type = 'm3u8';

        const source: any = {
          server: host,
          domain_name: host,
          quality: quality === 'auto' ? '' : quality,
          audio: Array.isArray(entry.languages) ? entry.languages : [],
          imdbId: item.imdb_id ? String(item.imdb_id) : '',
          version: entry.version_slug || '',
          label: entry.label || '',
          qualities: Array.isArray(item.qualities) ? item.qualities.map(function (q: any) {
            return q && (q.label || q.slug || q.height);
          }) : [],
          latencyMs: latency
        };
        streams.push(enrichMetadata(config, applySourceInfo(config, stream, source), source));
      }
      return streams;
    })
    .catch(function () { return []; });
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
