import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { fetchDetails, resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// ThugTV: TypeScript source, bundled to build/providers/thugtv.js.
// Real endpoints only (from status/thugtv.json, providers/thugtv.js and the
// live site; www.thugtv.online redirects to the canonical thugtv.st):
//   - GET /api/tmdb/search?q=<title>
//       -> TMDB-style array with id, media_type "movie"|"tv", title/name,
//          release_date/first_air_date, overview, vote_average, poster_path.
//   - GET /api/stream/movie/<tmdbId>
//   - GET /api/stream/tv/<tmdbId>/<season>/<episode>
//       -> { sources: [...], pending: false }. Only sources of type "hls"
//       with a real .m3u8 URL are playable: Citadel and Velvet. Sources of
//       type "embed" are player pages, and resolver rows expose only an
//       internal resolvePath with an empty url; neither is returned here,
//       and no additional route is invented to follow them.
// The HLS URLs carry a signed Expires= ticket (about 3h); they are never
// probed by pre-flight. Repeated GETs of a fresh ticket returned HTTP 200
// with an #EXTM3U playlist during research.

export const config: ProviderConfig = {
  id: 'thugtv',
  name: 'ThugTV',
  base: 'https://thugtv.st',
  // Studied from live responses: one /api/tmdb/search?q=Breaking Bad answer
  // contains media_type "tv" (1396) and "movie" rows, and both stream routes
  // returned direct HLS sources (Citadel for movie 559969 and TV 1396 S01E01).
  supportedTypes: ['movie', 'tv'],
  // Studied: the site ships <html lang="en"> with an English UI and English
  // TMDB titles/overviews in the search proxy. audioStreams (en/es/ja/de/hi)
  // and subtitles (en/da/de/es/ar/... ) are per-track renditions, not the
  // catalogue locale, so only "en" describes the site's metadata language.
  contentLanguage: ['en'],
  // Studied: every playable source observed is type "hls" and every returned
  // URL is a signed .m3u8 manifest. Embed pages are excluded; no mp4 source
  // was observed in the real stream responses.
  formats: ['m3u8'],
  // Signed Expires= tickets (~3h) are single-purpose playback URLs; probing
  // them in pre-flight can burn or bind a ticket, so it is disabled.
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const TMDB_IMG = 'https://image.tmdb.org/t/p/w500';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const HEADERS: { [key: string]: string } = {
  'User-Agent': USER_AGENT,
  'Accept': 'application/json, application/vnd.apple.mpegurl, */*',
  'Referer': config.base + '/'
};

interface ThugMedia extends Media {
  mediaType?: string;
}

interface TimedResult {
  data: any;
  latencyMs: number;
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

// TMDB details are optional; the site's own search row is always enough to
// build a usable Media, so an unavailable key never breaks discovery.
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
  const url = config.base + '/api/tmdb/search?q=' + encodeURIComponent(query);
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    const rows = Array.isArray(data) ? data : (data && Array.isArray(data.results) ? data.results : []);
    const sameType = rows.filter(function (row: any) {
      return row && String(row.media_type || '') === type;
    });
    const pick = pickByTitle(sameType.length ? sameType : rows, query, function (row: any) {
      return row ? String(row.title || row.name || row.original_title || row.original_name || '') : '';
    });
    if (!pick || !pick.id) return null;
    const id = String(pick.id);
    const date = String(pick.release_date || pick.first_air_date || '');
    const basic: ThugMedia = {
      id: id,
      title: String(pick.title || pick.name || query),
      year: date.slice(0, 4),
      overview: pick.overview ? String(pick.overview) : '',
      poster: pick.poster_path ? TMDB_IMG + String(pick.poster_path) : '',
      backdrop: pick.backdrop_path ? TMDB_IMG + String(pick.backdrop_path) : '',
      rating: pick.vote_average != null ? Number(pick.vote_average) : null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: [],
      source: config.id,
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

function truncate(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max - 1) + '…';
}

function ttl(seconds: number): string {
  const value = Number(seconds) || 0;
  if (value >= 3600) return (value / 3600).toFixed(1) + 'h';
  if (value >= 60) return Math.round(value / 60) + 'min';
  return value + 's';
}

// Expires is part of the real signed URL returned by /api/stream.
function expiresFrom(url: string): string {
  const match = /[?&]Expires=(\d+)/.exec(String(url));
  if (!match) return '';
  const remaining = parseInt(match[1], 10) - Math.floor(Date.now() / 1000);
  return remaining > 0 ? 'TTL ' + ttl(remaining) : '';
}

function hlsUrl(value: any): string {
  const url = String(value || '');
  return /^https?:\/\//i.test(url) && /\.m3u8(?:[?#]|$)/i.test(url) ? url : '';
}

function httpUrl(value: any): string {
  const url = String(value || '');
  return /^https?:\/\//i.test(url) ? url : '';
}

// Real audioStreams/subtitles rows are {lang, label, url}; the label is the
// human-readable language shown by the site player.
function trackLanguages(rows: any): string[] {
  const out: string[] = [];
  if (!Array.isArray(rows)) return out;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] || {};
    const label = typeof row === 'string' ? row :
      (row.label || row.language || row.lang || '');
    const value = label ? String(label) : (row && row.lang ? String(row.lang).toUpperCase() : '');
    if (value && out.indexOf(value) === -1) out.push(value);
  }
  return out;
}

function subtitleFiles(rows: any): any[] {
  const out: any[] = [];
  if (!Array.isArray(rows)) return out;
  for (let i = 0; i < rows.length && out.length < 8; i++) {
    const row = rows[i] || {};
    const file = httpUrl(row.url || row.file || row.src);
    if (!file) continue;
    out.push({
      file: file,
      label: String(row.label || row.language || row.lang || 'Subtitle ' + (i + 1)),
      kind: 'captions'
    });
  }
  return out;
}

// qualityVariants is a real field of the Citadel source: alternate signed
// .m3u8 renditions with labels such as 720p / 480p.
function qualityVariants(rows: any): any[] {
  const out: any[] = [];
  if (!Array.isArray(rows)) return out;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] || {};
    const url = hlsUrl(row.url);
    if (!url || out.some(function (item: any) { return item.url === url; })) continue;
    const label = String(row.label || row.quality || 'HLS');
    out.push({ label: label, quality: normalizeQuality(label), url: url });
  }
  return out;
}

function serverLabel(source: any): string {
  return String((source && (source.label || source.name || source.id)) || config.name);
}

function noteFromName(name: any): string {
  const match = /\(([^)]{2,60})\)\s*$/.exec(String(name || ''));
  return match ? match[1] : '';
}

function buildSource(source: any, url: string, latencyMs: number): any {
  const variants = qualityVariants(source.qualityVariants);
  const labels: string[] = [];
  for (let i = 0; i < variants.length; i++) {
    if (labels.indexOf(variants[i].label) === -1) labels.push(variants[i].label);
  }
  return {
    server: serverLabel(source),
    serverNote: noteFromName(source.name),
    quality: String(source.quality || ''),
    audio: trackLanguages(source.audioStreams),
    subtitleLanguages: trackLanguages(source.subtitles),
    qualityVariants: variants,
    variantLabels: labels,
    expiresIn: expiresFrom(url),
    latencyMs: Number(latencyMs) || 0,
    container: String(source.type || 'hls').toUpperCase(),
    sourceId: String(source.id || '')
  };
}

// ThugTV-specific metadata hook. /api/stream reports server labels, quality,
// qualityVariants, audioStreams, subtitles and signed-URL TTL; all of them are
// folded into the stream and rendered by the shared formatName() helper.
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  if (source.server) updated.server = String(source.server);
  if (source.quality || source.resolution) {
    updated.quality = normalizeQuality(String(source.quality || source.resolution));
  }
  if (Array.isArray(source.audio) && source.audio.length) {
    updated.audioLanguages = source.audio.slice(0, 4);
    updated.audio = source.audio[0];
  } else if (Array.isArray(source.audioLanguages) && source.audioLanguages.length) {
    updated.audioLanguages = source.audioLanguages.slice(0, 4);
  }
  if (Array.isArray(source.subtitleLanguages) && source.subtitleLanguages.length) {
    updated.subtitleLanguages = source.subtitleLanguages.slice(0, 8);
  }
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.codec) updated.codec = String(source.codec);
  if (source.hdr || source.dolby) updated.hdr = String(source.hdr || source.dolby);
  if (source.expiresIn) updated.expiresIn = String(source.expiresIn);
  if (Number(source.latencyMs) > 0) updated.latency = Math.round(Number(source.latencyMs)) + 'ms';

  const variants = Array.isArray(source.qualityVariants) ? source.qualityVariants : [];
  if (variants.length) (updated as any).qualityVariants = variants;

  updated.name = formatName(config, updated);
  const labels: string[] = Array.isArray(source.variantLabels) ? source.variantLabels : [];
  if (labels.length > 1) {
    updated.name = truncate(updated.name + ' • 📺 ' + labels.slice(0, 4).join('/'), 200);
    updated.description = (updated.description || '') + ' — Variants: ' + labels.join(', ');
  }
  if (source.serverNote) {
    updated.description = (updated.description || '') + ' — ' + String(source.serverNote);
  }
  return updated;
}

function timedJson(url: string): Promise<TimedResult> {
  const start = Date.now();
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    return { data: data, latencyMs: Date.now() - start };
  });
}

function toStreams(data: any, media: Media, latencyMs: number): Stream[] {
  const rows = data && Array.isArray(data.sources) ? data.sources : [];
  const streams: Stream[] = [];
  for (let i = 0; i < rows.length; i++) {
    const source = rows[i] || {};
    // Embeds are player pages, resolver rows have an empty url. Only direct
    // HLS sources from this endpoint may become streams.
    if (String(source.type || '').toLowerCase() !== 'hls') continue;
    const url = hlsUrl(source.url);
    if (!url) continue;
    let exists = false;
    for (let j = 0; j < streams.length; j++) {
      if (streams[j].url === url) { exists = true; break; }
    }
    if (exists) continue;
    const meta = buildSource(source, url, latencyMs);
    const stream = makeStream(config, url, String(source.quality || ''),
      meta.server, HEADERS, media, subtitleFiles(source.subtitles));
    streams.push(enrichMetadata(config, applySourceInfo(config, stream, meta), meta));
  }
  return streams;
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  const isMovie = wantedType(mediaType) === 'movie';
  const s = parseInt(String(season), 10) || 1;
  const e = parseInt(String(episode), 10) || 1;
  const url = isMovie ?
    config.base + '/api/stream/movie/' + encodeURIComponent(String(media.id)) :
    config.base + '/api/stream/tv/' + encodeURIComponent(String(media.id)) + '/' + s + '/' + e;
  return timedJson(url).then(function (result: TimedResult) {
    const streams = toStreams(result.data, media, result.latencyMs);
    // pending=true means sources were still being assembled; retry the same
    // documented endpoint once instead of inventing a new route.
    if (!streams.length && result.data && result.data.pending === true) {
      return timedJson(url).then(function (second: TimedResult) {
        return toStreams(second.data, media, second.latencyMs);
      }).catch(function () { return streams; });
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
