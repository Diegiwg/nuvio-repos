import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// frameXTV: TypeScript source, bundled to build/providers/framextv.js.
// Only endpoints observed in the SPA bundle / legacy provider / status are used:
//   - GET api.framextv.cc/api/search?q=&type=movie|tv&page=1  (JSON search rows)
//   - GET api.framextv.cc/api/details?id=&type=movie|tv       (title, genres,
//     runtime, original_language, cast; the type parameter is required or the
//     endpoint mislabels tv/1396 as the movie "Mirror")
//   - GET api.framextv.cc/api/stream?type=&id=&season=&episode=
//     (direct HLS sources, VTT subtitle files, imdbId)
//   - GET themoviebox.uk/api/resolve?id=&type=&s=&e=          (fallback sources)
// No embed/iframe is returned as a stream. The HLS URLs from /api/stream carry
// Expires+Signature tokens (~2.6h observed), so allow_pre_fetch stays false:
// the TTL is displayed from the token but no ticket is probed.

export const config: ProviderConfig = {
  id: 'framextv',
  name: 'frameXTV',
  base: 'https://framextv.cc',
  supportedTypes: ['movie', 'tv'],
  contentLanguage: ['en', 'hi'],
  formats: ['m3u8', 'mp4'],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const API = 'https://api.framextv.cc';
const FALLBACK = 'https://themoviebox.uk';
const HEADERS: { [key: string]: string } = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/html, */*',
  'Referer': config.base + '/'
};

interface FrameMedia extends Media {
  mediaType?: string;
  language?: string;
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

// The site's own details endpoint is also used to recover a title when the
// TMDB title resolver is unavailable (public keys can rotate).
function details(id: string, type: string): Promise<Media | null> {
  const url = API + '/api/details?id=' + encodeURIComponent(id) + '&type=' + type;
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    if (!data || data.success === false || (!data.title && !data.name)) return null;
    const cast: string[] = [];
    if (Array.isArray(data.cast)) {
      for (let i = 0; i < data.cast.length && cast.length < 6; i++) {
        const row = data.cast[i];
        const name = typeof row === 'string' ? row : (row && (row.name || row.character));
        if (name && cast.indexOf(String(name)) === -1) cast.push(String(name));
      }
    }
    const genres: string[] = [];
    if (Array.isArray(data.genres)) {
      for (let i = 0; i < data.genres.length; i++) {
        const genre = data.genres[i];
        const name = typeof genre === 'string' ? genre : (genre && genre.name);
        if (name) genres.push(String(name));
      }
    }
    const rating = Number(data.rating);
    const runtime = parseInt(String(data.runtime || ''), 10);
    return {
      id: String(data.id || id),
      title: String(data.title || data.name || ''),
      year: String(data.year || String(data.release_date || '').slice(0, 4)),
      overview: String(data.overview || ''),
      poster: String(data.poster || ''),
      backdrop: String(data.backdrop || ''),
      rating: isNaN(rating) ? null : rating,
      genres: genres,
      runtime: isNaN(runtime) ? null : runtime,
      cast: cast,
      imdbId: null
    } as Media;
  }).catch(function () { return null; });
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '');
  const url = API + '/api/search?q=' + encodeURIComponent(query) + '&type=' + type + '&page=1';
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    const rows = data && Array.isArray(data.results) ? data.results : [];
    const match = pickByTitle(rows, query, function (row: any) {
      return row ? String(row.title || row.name || '') : '';
    });
    if (!match || !match.id) return null;
    const id = String(match.id);
    const basic: FrameMedia = {
      id: id,
      title: String(match.title || match.name || query),
      year: String(match.year || '').slice(0, 4),
      overview: String(match.overview || ''),
      poster: String(match.poster || match.image || ''),
      backdrop: String(match.backdrop || ''),
      rating: (function () {
        const value = Number(match.rating);
        return isNaN(value) ? null : value;
      })(),
      genres: [],
      runtime: null,
      cast: [],
      imdbId: null,
      mediaType: type
    };
    return details(id, type).then(function (info: Media | null) {
      if (!info) return basic;
      const enriched: FrameMedia = Object.assign({}, basic, info) as FrameMedia;
      enriched.id = id;
      enriched.mediaType = type;
      return enriched;
    });
  }).catch(function () { return null; });
}

// frameXTV-specific metadata hook. The APIs expose server names, per-source
// language labels, VTT subtitle languages, resolution/size and signed URL
// TTLs; all of them are mapped into the stream and rendered by formatName().
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  const server = source.serverLabel || source.server || source.provider;
  if (server) updated.server = String(server);

  let audio: string[] = [];
  if (Array.isArray(source.audioLanguages) && source.audioLanguages.length) {
    audio = source.audioLanguages;
  } else if (Array.isArray(source.audio)) {
    audio = source.audio;
  } else if (source.language || source.audio) {
    audio = [String(source.language || source.audio)];
  }
  if (!audio.length && source.server) {
    const match = /\(([^)]{2,20})\)/.exec(String(source.server));
    if (match) audio = [match[1]];
  }
  if (audio.length) {
    const cleaned: string[] = [];
    for (let i = 0; i < audio.length; i++) {
      const value = String(audio[i] || '').trim();
      if (value && cleaned.indexOf(value) === -1) cleaned.push(value);
    }
    if (cleaned.length) {
      updated.audioLanguages = cleaned;
      updated.audio = cleaned[0];
    }
  }

  if (Array.isArray(source.subtitleLanguages) && source.subtitleLanguages.length) {
    updated.subtitleLanguages = source.subtitleLanguages;
  } else if (typeof source.subtitleLanguages === 'string' && source.subtitleLanguages) {
    updated.subtitleLanguages = [source.subtitleLanguages];
  }

  const quality = qualityOf(source, source.url);
  if (quality) updated.quality = quality;
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.hdr) updated.hdr = String(source.hdr);
  if (source.expiresIn) updated.expiresIn = String(source.expiresIn);
  if (source.latency) updated.latency = String(source.latency);

  updated.name = formatName(config, updated);
  return updated;
}

function decoded(value: string): string {
  try {
    return decodeURIComponent(String(value || ''));
  } catch (err) {
    return String(value || '');
  }
}

// Signed fcxmb/hscow URLs expose a real Expires epoch (about 2.6h ahead when
// observed). Worker/proxy URLs carry the same token in their url= parameter.
// t= on AoNeRoom mp4s was already in the past and is therefore not reported.
function ttlFromUrl(url: string): string {
  const text = decoded(url);
  const signed = /[?&]Expires=(\d{10})/i.exec(text);
  const stamp = signed ? signed[1] : '';
  if (!stamp) return '';
  const left = parseInt(stamp, 10) - Math.floor(Date.now() / 1000);
  if (!isFinite(left) || left <= 0) return '';
  if (left < 3600) return Math.ceil(left / 60) + 'm';
  return Math.ceil(left / 3600) + 'h';
}

// Only real resolution hints are used: the API's resolution field, a quality
// in the server label ("720P") or a /720/ path segment. "Auto" stays "auto".
function qualityOf(source: any, url: string): string {
  const raw = String(url || '');
  const nested = /[?&]url=([^&]+)/i.exec(raw);
  const paths = [raw.split('?')[0], nested ? decoded(nested[1]).split('?')[0] : ''];
  const text = String(source && (source.resolution || source.height || '')) + ' ' +
    String(source && (source.server || source.label || '')) + ' ' + paths.join(' ');
  if (/2160|4k|3840x2160/i.test(text)) return '4k';
  if (/1080|1920x1080/i.test(text)) return '1080p';
  if (/720|1280x720/i.test(text)) return '720p';
  if (/480|854x480/i.test(text)) return '480p';
  if (/360|640x360/i.test(text)) return '360p';
  return '';
}

function refererFrom(url: string): string {
  const text = String(url || '');
  const match = /[?&](?:referer|ref)=([^&]+)/i.exec(text);
  if (match && match[1]) {
    const value = decoded(match[1]);
    if (/^https?:\/\//.test(value)) return value;
  }
  return config.base + '/';
}

function headersFor(url: string): { [key: string]: string } {
  return {
    'User-Agent': HEADERS['User-Agent'],
    'Referer': refererFrom(url)
  };
}

function subtitleFiles(rows: any[]): any[] {
  const out: any[] = [];
  if (!Array.isArray(rows)) return out;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] || {};
    const file = String(row.url || row.file || row.src || '');
    if (!/^https?:\/\//.test(file)) continue;
    out.push({
      file: file,
      label: String(row.lang || row.language || row.label || 'sub'),
      kind: 'captions'
    });
  }
  return out;
}

function subtitleLanguages(rows: any[]): string[] {
  const out: string[] = [];
  if (!Array.isArray(rows)) return out;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] || {};
    const value = String(row.lang || row.language || row.label || '');
    if (value && out.indexOf(value) === -1) out.push(value);
  }
  return out;
}

function sourceInfo(row: any, url: string, provider: string, subs: string[]): any {
  const source = row || {};
  return {
    url: url,
    provider: String(source.provider || provider || config.name),
    server: String(source.server || source.provider || provider || config.name),
    language: source.language || '',
    // "Auto" carries no resolution; keep it out of applySourceInfo so it
    // cannot be turned into a fabricated 1080p label.
    quality: /\d{3,4}/.test(String(source.quality || '')) ? String(source.quality) : '',
    resolution: source.resolution || '',
    size: source.size || source.filesize || '',
    bitrate: source.bitrate || '',
    codec: source.codec || '',
    subtitleLanguages: subs,
    expiresIn: ttlFromUrl(url)
  };
}

function addStream(
  streams: Stream[],
  media: Media,
  url: string,
  quality: string,
  source: any,
  files: any[]
): void {
  if (!/^https?:\/\//.test(url)) return;
  for (let i = 0; i < streams.length; i++) {
    if (streams[i].url === url) return;
  }
  const stream = makeStream(config, url, quality || 'auto',
    String(source.server || source.provider || config.name), headersFor(url), media, files);
  const realQuality = qualityOf(source, url);
  if (!realQuality) {
    // makeStream maps an unknown quality to 1080p; keep the API's honest
    // "auto" instead of claiming an unobserved resolution.
    stream.quality = 'auto';
    stream.name = formatName(config, stream);
  }
  streams.push(enrichMetadata(config, applySourceInfo(config, stream, source), source));
}

// /api/stream returns direct HLS URLs (some proxied by workers or by the
// site's own /api/proxy route). Every URL was observed answering a real
// #EXTM3U manifest; no player page or embed is ever used as a stream.
function fromStreamApi(data: any, media: Media, streams: Stream[]): Stream[] {
  const rows = data && Array.isArray(data.sources) ? data.sources : [];
  const provider = data && data.provider ? String(data.provider) : '';
  const files = subtitleFiles(data && data.subtitles ? data.subtitles : []);
  const subs = subtitleLanguages(data && data.subtitles ? data.subtitles : []);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] || {};
    const url = String(row.url || '');
    if (!/^https?:\/\//.test(url)) continue;
    const type = String(row.type || '').toLowerCase();
    if (type && type !== 'hls' && type !== 'mpegurl' && !/\.m3u8/i.test(decoded(url))) continue;
    const source = sourceInfo(row, url, provider, subs);
    addStream(streams, media, url, qualityOf(source, url), source, files);
  }
  return streams;
}

// The resolved mp4 relays are real video/mp4 URLs (HTTP 200, Range supported).
// The HLS relays behind themoviebox.uk/proxy answer 403 outside the site, so
// they are deliberately not exposed as playable streams.
function fromFallback(data: any, media: Media, streams: Stream[]): Stream[] {
  const rows = data && Array.isArray(data.sources) ? data.sources : [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] || {};
    if (String(row.type || '').toLowerCase() !== 'mp4') continue;
    const url = String(row.url || row.original_url || '');
    const source = sourceInfo(row, url, String(row.provider || ''), []);
    addStream(streams, media, url, qualityOf(source, url), source, []);
    if (streams.length) streams[streams.length - 1].format = 'mp4';
    if (streams.length) streams[streams.length - 1].type = 'mp4';
  }
  return streams;
}

function streamUrl(media: Media, type: string, season: number, episode: number): string {
  let url = API + '/api/stream?type=' + type + '&id=' + encodeURIComponent(String(media.id));
  if (type === 'tv') {
    url += '&season=' + (parseInt(String(season), 10) || 1) +
      '&episode=' + (parseInt(String(episode), 10) || 1);
  }
  return url;
}

function fallbackUrl(media: Media, type: string, season: number, episode: number): string {
  let url = FALLBACK + '/api/resolve?id=' + encodeURIComponent(String(media.id)) + '&type=' + type;
  if (type === 'tv') {
    url += '&s=' + (parseInt(String(season), 10) || 1) +
      '&e=' + (parseInt(String(episode), 10) || 1);
  }
  return url;
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  const type = wantedType(mediaType);
  const streams: Stream[] = [];
  return requestJson(streamUrl(media, type, season, episode), {}, HEADERS)
    .then(function (data: any) { fromStreamApi(data, media, streams); })
    .catch(function () { /* the fallback below also covers an API outage */ })
    .then(function () {
      return requestJson(fallbackUrl(media, type, season, episode), {}, HEADERS)
        .then(function (data: any) { fromFallback(data, media, streams); })
        .catch(function () { return undefined; });
    })
    .then(function () { return streams; });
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
  return resolveTitle(id, mediaType, keys(userConfig), HEADERS)
    .then(function (title: string) {
      if (title) return Promise.resolve(title);
      // Public TMDB keys rotate; the site's own details endpoint is a real
      // fallback for numeric ids.
      return details(id, type).then(function (info: Media | null) {
        return info ? info.title : '';
      });
    })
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
        if (streams[i] && streams[i].url && /^https?:\/\//.test(streams[i].url)) {
          result.push(streams[i]);
        }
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
