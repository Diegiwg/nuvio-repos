import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { fetchDetails, resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, describe, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// RIVO: TypeScript source, bundled to build/providers/rivo.js.
// Real endpoints only (all observed on 2026-11-28):
//   - https://rivo.st/api/search?q=<title>&type=movie|tv
//       -> { page, total_results, media: [{ id, type, title, date, rating, ... }] }
//       The search rows carry TMDB ids, so the same id can be passed to /api/provider.
//   - https://rivo.st/api/tv/<id>/season/<s>/episode/<e>
//       -> episode JSON (name, overview, still_path, runtime, vote_average).
//   - https://scrapper.rivestream.app/api/providers -> { data: ["riven", ...] }
//   - https://scrapper.rivestream.app/api/provider?provider=<p>&id=<tmdbId>
//       (plus &season=&episode= for TV) -> { data: { sources, captions } }.
// RIVO's own /movie/<id>-<slug> playback page answers 403 (Cloudflare), so no
// player URL is guessed: playable HLS comes from the documented scrapper API.
// Its URLs need Referer/Origin https://www.rivestream.app/ to return #EXTM3U
// (verified HTTP 200 for riven + primevids); Riven URLs also carry exp/sig,
// so allow_pre_fetch stays false and no signed ticket is probed here.

export const config: ProviderConfig = {
  id: 'rivo',
  name: 'RIVO',
  base: 'https://rivo.st',
  supportedTypes: ['movie', 'tv'],
  contentLanguage: ['en'],
  formats: ['m3u8'],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const SCRAPPER = 'https://scrapper.rivestream.app';
const STREAM_ORIGIN = 'https://www.rivestream.app';
const IMAGE = 'https://image.tmdb.org/t/p/w500';
const MAX_PROVIDERS = 6;
// All names below were present in the live /api/providers response; riven and
// primevids are kept first because their HLS playlists were verified with 200.
const DEFAULT_PROVIDERS = ['riven', 'primevids', 'hera', 'astron', 'apollo', 'atlan'];
const HEADERS: { [key: string]: string } = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/html, */*',
  'Referer': config.base + '/'
};
const STREAM_HEADERS: { [key: string]: string } = {
  'User-Agent': HEADERS['User-Agent'],
  'Accept': '*/*',
  'Referer': STREAM_ORIGIN + '/',
  'Origin': STREAM_ORIGIN
};

interface RivoMedia extends Media {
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

function image(path: any): string {
  const value = String(path || '');
  if (!value) return '';
  return /^https?:\/\//.test(value) ? value : IMAGE + value;
}

// TMDB details are optional; the RIVO search row is enough to build a Media.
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
  const query = String(title || '');
  const url = config.base + '/api/search?q=' + encodeURIComponent(query) + '&type=' + type;
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    const rows = data && Array.isArray(data.media) ? data.media : [];
    const sameType = rows.filter(function (row: any) {
      return row && String(row.type || '') === type;
    });
    const pick = pickByTitle(sameType.length ? sameType : rows, query, function (row: any) {
      return row ? String(row.title || row.name || '') : '';
    });
    if (!pick || !pick.id) return null;
    const id = String(pick.id);
    const basic: RivoMedia = {
      id: id,
      title: String(pick.title || pick.name || query),
      year: String(pick.date || '').slice(0, 4),
      overview: pick.overview ? String(pick.overview) : '',
      poster: image(pick.poster),
      backdrop: image(pick.backdrop),
      rating: pick.rating != null ? Number(pick.rating) : null,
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

// The TV endpoint is real but metadata-only; a failure must not hide streams.
function episodeInfo(id: string, season: number, episode: number): Promise<any | null> {
  const url = config.base + '/api/tv/' + encodeURIComponent(id) + '/season/' +
    (parseInt(String(season), 10) || 1) + '/episode/' + (parseInt(String(episode), 10) || 1);
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    return data && typeof data === 'object' ? data : null;
  }).catch(function () { return null; });
}

function decoded(value: string): string {
  try {
    return decodeURIComponent(String(value || ''));
  } catch (err) {
    return String(value || '');
  }
}

function ttl(seconds: number): string {
  const value = Number(seconds) || 0;
  if (value <= 0) return '';
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  if (hours > 0) return hours + 'h' + (minutes ? ' ' + minutes + 'm' : '');
  if (minutes > 0) return minutes + 'min';
  return value + 's';
}

// Riven relays carry ?exp=<epoch>&sig=<hash> inside the proxy URL. Report the
// real remaining lifetime; never probe the signed ticket in the provider.
function ttlFromUrl(url: string): string {
  const match = /[?&]exp=(\d+)/.exec(decoded(url));
  if (!match) return '';
  const left = parseInt(match[1], 10) - Math.floor(Date.now() / 1000);
  return left > 0 ? 'TTL ' + ttl(left) : '';
}

// scrapper quality is often a relay label ("tcloud", "HLS", "dcloud"), not a
// resolution. Only a real resolution (or a real 4K/HDR label) is promoted;
// everything else stays 'auto' instead of fabricating 1080p.
function qualityOf(source: any, url: string): string {
  const raw = String((source && (source.quality || source.resolution || source.height)) || '');
  if (/\b4k\b|2160/i.test(raw)) return '4k';
  if (/\d{3,4}/.test(raw)) return normalizeQuality(raw);
  const fromUrl = /(?:\d{3,4})p/i.exec(decoded(url));
  return fromUrl ? normalizeQuality(fromUrl[0]) : '';
}

function variantOf(source: any): string {
  const raw = String((source && source.quality) || '');
  return raw && !/\d{3,4}|\b4k\b/i.test(raw) && raw.toLowerCase() !== 'hls' ? raw : '';
}

function serverOf(source: any, providerName: string): string {
  const name = String((source && (source.source || source.provider)) || providerName || config.name);
  const variant = variantOf(source);
  return variant ? name + ' (' + variant + ')' : name;
}

function captionsOf(payload: any): { files: any[]; labels: string[] } {
  const files: any[] = [];
  const labels: string[] = [];
  const rows = payload && Array.isArray(payload.captions) ? payload.captions : [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] || {};
    const file = String(row.file || row.url || row.src || '');
    const label = String(row.label || row.language || row.lang || 'Subtitle');
    if (file && /^https?:\/\//.test(file)) files.push({ file: file, label: label, kind: 'captions' });
    if (label && labels.indexOf(label) === -1) labels.push(label);
  }
  return { files: files, labels: labels };
}

// RIVO-specific metadata hook. The scrapper response exposes relay provider,
// source label, format, quality, captions and signed-URL TTL; the TV endpoint
// adds the real episode label. formatName() renders only technical info.
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  const server = source.server || source.provider || source.apiProvider;
  if (server) updated.server = String(server);

  const quality = String(source.quality || '');
  if (quality) {
    if (/\b4k\b|2160/i.test(quality)) updated.quality = '4k';
    else if (/\d{3,4}/.test(quality)) updated.quality = normalizeQuality(quality);
  }
  if (source.hdr) updated.hdr = String(source.hdr);
  if (source.codec) updated.codec = String(source.codec);
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.latencyMs) updated.latency = String(source.latencyMs) + 'ms';
  if (source.expiresIn) updated.expiresIn = String(source.expiresIn);

  if (Array.isArray(source.audioLanguages) && source.audioLanguages.length) {
    updated.audioLanguages = source.audioLanguages;
    updated.audio = source.audioLanguages[0];
  }
  let subs: string[] = [];
  if (Array.isArray(source.subtitleLanguages)) {
    for (let i = 0; i < source.subtitleLanguages.length; i++) {
      const label = String(source.subtitleLanguages[i] || '');
      if (label && subs.indexOf(label) === -1) subs.push(label);
    }
  }
  if (!subs.length && Array.isArray(source.captions)) {
    for (let j = 0; j < source.captions.length; j++) {
      const caption = source.captions[j] || {};
      const label = String(caption.label || caption.language || caption.lang || '');
      if (label && subs.indexOf(label) === -1) subs.push(label);
    }
  }
  if (subs.length) updated.subtitleLanguages = subs;

  const details: string[] = [];
  if (source.apiProvider) details.push('API: ' + String(source.apiProvider));
  if (source.sourceName) details.push('Source: ' + String(source.sourceName));
  if (source.streamFormat) details.push(String(source.streamFormat).toUpperCase());
  if (source.episodeLabel) details.push(String(source.episodeLabel));
  if (details.length) {
    updated.description = (updated.description || '') + ' — ' + details.join(' • ');
  }

  updated.name = formatName(config, updated);
  return updated;
}

function sourceInfo(
  source: any,
  providerName: string,
  url: string,
  captions: { files: any[]; labels: string[] },
  episodeLabel: string
): any {
  const rawQuality = String((source && source.quality) || '');
  const hdr = /\bHDR\b/i.test(rawQuality) ? 'HDR' : '';
  const codec = /HEVC|hvc1/i.test(rawQuality) ? 'HEVC' : '';
  return {
    url: url,
    provider: providerName,
    apiProvider: providerName,
    sourceName: String((source && source.source) || ''),
    server: serverOf(source, providerName),
    quality: qualityOf(source, url),
    hdr: hdr,
    codec: codec,
    audioLanguages: source && source.language ? [String(source.language)] : [],
    subtitleLanguages: captions.labels,
    captions: captions,
    streamFormat: String((source && source.format) || 'hls'),
    expiresIn: ttlFromUrl(url),
    episodeLabel: episodeLabel
  };
}

// makeStream() would render an unknown resolution as a fabricated 1080p in the
// title/description; keep those honest alongside the 'auto' quality field.
function relabel(stream: Stream, media: Media, server: string, quality: string): void {
  const label = describe(media, server, quality);
  stream.title = label;
  stream.description = [label,
    media.overview ? String(media.overview).slice(0, 300) : '',
    media.poster ? 'Poster: ' + media.poster : ''
  ].filter(function (part: string) { return !!part; }).join(' — ');
}

function addSources(
  data: any,
  media: Media,
  streams: Stream[],
  providerName: string,
  episodeLabel: string
): void {
  const payload = data && data.data ? data.data : null;
  if (!payload || !Array.isArray(payload.sources)) return;
  const captions = captionsOf(payload);
  const sources = payload.sources;
  for (let i = 0; i < sources.length; i++) {
    const source = sources[i] || {};
    const url = String(source.url || '');
    if (!/^https?:\/\//.test(url)) continue;
    const kind = String(source.format || '').toLowerCase();
    if (kind === 'embed' || kind === 'iframe') continue;
    if (kind !== 'hls' && kind !== 'mp4' && !/\.m3u8|\.mp4|m3u8\?/i.test(decoded(url))) continue;
    let exists = false;
    for (let j = 0; j < streams.length; j++) {
      if (streams[j].url === url) { exists = true; break; }
    }
    if (exists) continue;
    const info = sourceInfo(source, providerName, url, captions, episodeLabel);
    const stream = makeStream(config, url, info.quality || 'auto', info.server,
      STREAM_HEADERS, media, captions.files);
    if (!info.quality) stream.quality = 'auto';
    relabel(stream, media, info.server, info.quality || 'auto');
    if (kind === 'mp4' || /\.mp4(?:[?#]|$)/i.test(decoded(url))) {
      stream.format = 'mp4';
      stream.type = 'mp4';
    } else {
      stream.format = 'm3u8';
      stream.type = 'm3u8';
    }
    streams.push(enrichMetadata(config, applySourceInfo(config, stream, info), info));
  }
}

function providerUrl(name: string, media: Media, isMovie: boolean, season: number, episode: number): string {
  let params = 'provider=' + encodeURIComponent(name) + '&id=' + encodeURIComponent(String(media.id));
  if (!isMovie) {
    params += '&season=' + encodeURIComponent(String(parseInt(String(season), 10) || 1)) +
      '&episode=' + encodeURIComponent(String(parseInt(String(episode), 10) || 1));
  }
  return SCRAPPER + '/api/provider?' + params;
}

function collect(
  names: string[],
  media: Media,
  isMovie: boolean,
  season: number,
  episode: number,
  episodeLabel: string,
  streams: Stream[],
  index: number
): Promise<Stream[]> {
  if (index >= names.length) return Promise.resolve(streams);
  return requestJson(providerUrl(names[index], media, isMovie, season, episode), {}, HEADERS)
    .then(function (data: any) {
      addSources(data, media, streams, names[index], episodeLabel);
      return collect(names, media, isMovie, season, episode, episodeLabel, streams, index + 1);
    })
    .catch(function () {
      return collect(names, media, isMovie, season, episode, episodeLabel, streams, index + 1);
    });
}

function providerNames(data: any): string[] {
  const rows = data && Array.isArray(data.data) ? data.data : [];
  const names: string[] = [];
  for (let i = 0; i < rows.length && names.length < MAX_PROVIDERS; i++) {
    const name = typeof rows[i] === 'string' ? rows[i] : '';
    if (name && names.indexOf(name) === -1) names.push(name);
  }
  if (names.indexOf('riven') === -1) names.unshift('riven');
  if (names.indexOf('primevids') === -1) names.unshift('primevids');
  return names.slice(0, MAX_PROVIDERS);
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
  let episodeLabel = '';
  const meta = isMovie ? Promise.resolve(null) : episodeInfo(String(media.id), s, e);
  return meta.then(function (info: any) {
    if (info) {
      const label = 'S' + (info.season_number || s) + 'E' + (info.episode_number || e);
      episodeLabel = info.name ? label + ' ' + String(info.name) : label;
      if (media && !media.overview && info.overview) media.overview = String(info.overview);
    }
    return requestJson(SCRAPPER + '/api/providers', {}, HEADERS);
  }).then(function (data: any) {
    return collect(providerNames(data), media, isMovie, s, e, episodeLabel, [], 0);
  }).catch(function () {
    return collect(DEFAULT_PROVIDERS, media, isMovie, s, e, episodeLabel, [], 0);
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
