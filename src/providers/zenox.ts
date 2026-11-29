import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { request, requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { fetchDetails, resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Zenox: TypeScript source, bundled to build/providers/zenox.js.
// Endpoints observed on the live site / legacy provider (nothing invented):
//   - GET  /api/search?q=                       (JSON rows with mediaType + originalLanguage)
//   - POST /api/v1/playback/session             (JSON with streamUrl, serverName, expiresIn)
//   - GET  /api/s/<server>/...?s=...&t=...       (signed HLS #EXTM3U manifest, site Referer/Origin)
// Server keys and indices were read from the site's own Next.js chunk
// (delta/community/primary/atlas/polaris/orion/...); the session response is
// authoritative for the chosen server. Short-lived /playback/temporary/
// tickets (expiresIn 30) are deliberately ignored, never probed or returned.
// The HLS URL is signed and expires (expiresIn 3600 observed), so
// allow_pre_fetch is false; the manifest is validated once here instead and
// its real fields feed enrichMetadata().

export const config: ProviderConfig = {
  id: 'zenox',
  name: 'Zenox',
  base: 'https://zenox.lol',
  supportedTypes: ['movie', 'tv'],
  // Search rows expose originalLanguage: en dominates, ja is frequent
  // (One Piece, Attack on Titan); it/ar/uk/zh appear occasionally.
  contentLanguage: ['en', 'ja'],
  formats: ['m3u8'],
  // Signed, expiring URL with s/t tokens: shared preflight must not re-probe it.
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const IMG = 'https://image.tmdb.org/t/p/w500';
const HEADERS: { [key: string]: string } = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/html, */*',
  'Referer': config.base + '/',
  'Origin': config.base
};
const STREAM_HEADERS: { [key: string]: string } = {
  'User-Agent': HEADERS['User-Agent'],
  'Accept': 'application/vnd.apple.mpegurl, application/json, */*',
  'Referer': config.base + '/',
  'Origin': config.base
};
// Only names/indices that produced real /api/s/... HLS URLs in live responses.
const ATTEMPTS = [
  { name: 'Primary', index: 0 },
  { name: 'Atlas', index: 9 },
  { name: 'Nova', index: 9 }
];

interface ZenoxMedia extends Media {
  mediaType?: string;
  originalLanguage?: string;
}

interface ManifestInfo {
  quality: string;
  resolution: string;
  audio: string[];
  subtitles: string[];
  bitrate: string;
  codec: string;
  hdr: boolean;
  encrypted: boolean;
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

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
  const url = config.base + '/api/search?q=' + encodeURIComponent(query);
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    const rows = data && Array.isArray(data.results) ? data.results : [];
    const sameType = rows.filter(function (row: any) {
      return row && String(row.mediaType || '') === type;
    });
    const pick = pickByTitle(sameType.length ? sameType : rows, query, function (row: any) {
      return row ? String(row.title || row.name || '') : '';
    });
    if (!pick || !pick.id) return null;
    const id = String(pick.id);
    const date = String(pick.releaseDate || pick.year || '');
    const basic: ZenoxMedia = {
      id: id,
      title: String(pick.title || pick.name || query),
      year: date.slice(0, 4),
      overview: pick.overview ? String(pick.overview) : '',
      poster: pick.posterPath ? IMG + String(pick.posterPath) : '',
      backdrop: pick.backdropPath ? IMG + String(pick.backdropPath) : '',
      rating: pick.voteAverage != null ? Number(pick.voteAverage) : null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: [],
      mediaType: type,
      originalLanguage: pick.originalLanguage ? String(pick.originalLanguage) : ''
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

// Maps the fields actually available from Zenox: session server/TTL and,
// after the single manifest read, resolution, audio, subtitles, bitrate,
// codec, encryption and the measured latency.
export function enrichMetadata(preset: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  const label = source.server || source.serverName || source.fansub || source.provider;
  if (label) updated.server = String(label);

  let audio: string[] = [];
  if (Array.isArray(source.audioTracks) && source.audioTracks.length) {
    for (let i = 0; i < source.audioTracks.length; i++) {
      const track = source.audioTracks[i] || {};
      const value = track.label || track.language || track.name || '';
      if (value && audio.indexOf(String(value)) === -1) audio.push(String(value));
    }
  }
  if (!audio.length && (source.audio || source.audioLanguages)) {
    const raw = source.audio || source.audioLanguages;
    audio = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (audio.length) {
    updated.audioLanguages = audio;
    updated.audio = audio[0];
  }

  let subtitles: string[] = [];
  if (Array.isArray(source.subtitles) && source.subtitles.length) {
    for (let i = 0; i < source.subtitles.length; i++) {
      const sub = source.subtitles[i];
      const value = typeof sub === 'string' ? sub :
        (sub && (sub.label || sub.language || sub.name)) || 'Subtitle ' + (i + 1);
      if (value && subtitles.indexOf(String(value)) === -1) subtitles.push(String(value));
    }
  }
  if (!subtitles.length && (source.subtitleLanguages || source.captions)) {
    const raw = source.subtitleLanguages || source.captions;
    subtitles = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (subtitles.length) updated.subtitleLanguages = subtitles;

  const quality = source.quality || source.resolution || source.height;
  if (quality) updated.quality = normalizeQuality(String(quality));
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.hdr) updated.hdr = String(source.hdr);
  if (source.encrypted) updated.encrypted = true;
  if (source.latencyMs) updated.latency = String(source.latencyMs) + 'ms';

  // session.expiresIn is seconds (3600 observed); present it as a TTL.
  const ttl = source.expiresIn || source.ttl;
  if (typeof ttl === 'number' && ttl > 0) {
    updated.expiresIn = ttl > 60 ? Math.round(ttl / 60) + 'min' : ttl + 's';
  } else if (ttl) {
    updated.expiresIn = String(ttl);
  }

  updated.name = formatName(preset, updated);
  return updated;
}

function attr(line: string, key: string): string {
  const quoted = new RegExp(key + '="([^"]*)"').exec(line);
  if (quoted && quoted[1]) return quoted[1];
  const plain = new RegExp(key + '=([^,\\s]+)').exec(line);
  return plain && plain[1] ? plain[1] : '';
}

// Site-specific HLS metadata reader. Shared preflight is disabled for the
// signed Zenox URL, so the one validation GET also provides the real fields.
function parseManifest(body: string): ManifestInfo {
  const audio: string[] = [];
  const subtitles: string[] = [];
  const mediaRegex = /#EXT-X-MEDIA:([^\n]+)/g;
  let match: RegExpExecArray | null;
  while ((match = mediaRegex.exec(body)) !== null) {
    const line = match[1];
    const type = attr(line, 'TYPE');
    const language = attr(line, 'LANGUAGE');
    const value = language && language !== 'und' ? language :
      (attr(line, 'NAME') || type);
    if (!value) continue;
    if (type === 'AUDIO' && audio.indexOf(value) === -1) audio.push(value);
    if (type === 'SUBTITLES' && subtitles.indexOf(value) === -1) subtitles.push(value);
  }

  let bandwidth = 0;
  let resolution = '';
  let codec = '';
  let height = 0;
  const variants = /#EXT-X-STREAM-INF:([^\n]+)/g;
  let variant: RegExpExecArray | null;
  while ((variant = variants.exec(body)) !== null) {
    const line = variant[1];
    const currentResolution = attr(line, 'RESOLUTION');
    const size = /(\d+)x(\d+)/.exec(currentResolution);
    const currentHeight = size ? parseInt(size[2], 10) : 0;
    const currentBandwidth = parseInt(attr(line, 'BANDWIDTH') || '0', 10);
    if (currentHeight > height || (currentHeight === height && currentBandwidth > bandwidth)) {
      height = currentHeight;
      resolution = currentResolution;
      bandwidth = currentBandwidth;
      codec = attr(line, 'CODECS');
    }
  }

  return {
    quality: resolution ? normalizeQuality(resolution) : '',
    resolution: resolution,
    audio: audio,
    subtitles: subtitles,
    bitrate: bandwidth > 0 ? (bandwidth / 1000000).toFixed(1) + 'Mbps' : '',
    codec: codec ? codec.split(',')[0] : '',
    hdr: /dvh1|dvhe|hvc1|hev1/.test(codec),
    encrypted: /#EXT-X-KEY:METHOD=AES-128/.test(body)
  };
}

function absoluteUrl(value: any): string {
  const url = typeof value === 'string' ? value : '';
  if (/^https?:\/\//.test(url)) return url;
  if (url.indexOf('/') === 0) return config.base + url;
  return '';
}

function validateSession(session: any): boolean {
  if (!session || session.success !== true) return false;
  if (String(session.streamType || '').toLowerCase() !== 'hls') return false;
  const ttl = Number(session.expiresIn || 0);
  if (ttl > 0 && ttl <= 60) return false; // temporary/single-use ticket
  const url = absoluteUrl(session.streamUrl);
  // Only the documented signed relay; never a page, embed or temp playback.
  return !!url && /\/api\/s\//.test(url);
}

function streamFromSession(session: any, attempt: any, media: Media): Promise<Stream | null> {
  if (!validateSession(session)) return Promise.resolve(null);
  const url = absoluteUrl(session.streamUrl);
  const start = Date.now();
  return request(url, {}, STREAM_HEADERS).then(function (body: any) {
    const text = typeof body === 'string' ? body : '';
    if (text.indexOf('#EXTM3U') === -1) return null;
    const info = parseManifest(text);
    const subtitles = info.subtitles.slice();
    const stream = makeStream(config, url, info.quality || 'auto',
      String(session.serverName || attempt.name), STREAM_HEADERS, media, subtitles);
    // /api/s/... has no .m3u8 suffix, but the session says hls and the body
    // is an observed #EXTM3U manifest: correct makeStream's extension guess.
    stream.format = 'm3u8';
    stream.type = 'm3u8';
    const source = {
      server: session.serverName || attempt.name,
      quality: info.quality,
      resolution: info.resolution,
      audio: info.audio,
      subtitles: info.subtitles,
      bitrate: info.bitrate,
      codec: info.codec,
      hdr: info.hdr ? 'HDR/DV' : '',
      encrypted: info.encrypted,
      expiresIn: session.expiresIn,
      latencyMs: Date.now() - start
    };
    const enriched = enrichMetadata(config, applySourceInfo(config, stream, source), source);
    // Unknown resolution stays 'auto' instead of claiming an invented 1080p.
    if (!info.quality) {
      enriched.quality = 'auto';
      enriched.name = formatName(config, enriched);
    }
    enriched.description = (enriched.description || '') +
      ' — HLS verified (' + source.latencyMs + 'ms, TTL ' + String(session.expiresIn) + 's)';
    return enriched;
  }).catch(function () { return null; });
}

function tryAttempt(attempt: any, media: Media, type: string, season: number, episode: number): Promise<Stream | null> {
  const body = JSON.stringify({
    mediaType: type,
    mediaId: media.id,
    season: parseInt(String(season), 10) || 1,
    episode: parseInt(String(episode), 10) || 1,
    serverName: attempt.name,
    serverIndex: attempt.index,
    title: media.title,
    year: media.year || null,
    imdbId: media.imdbId || null
  });
  return requestJson(config.base + '/api/v1/playback/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body
  }, HEADERS).then(function (session: any) {
    return streamFromSession(session, attempt, media);
  }).catch(function () { return null; });
}

function nextAttempt(
  media: Media,
  type: string,
  season: number,
  episode: number,
  streams: Stream[],
  index: number
): Promise<Stream[]> {
  if (index >= ATTEMPTS.length) return Promise.resolve(streams);
  return tryAttempt(ATTEMPTS[index], media, type, season, episode).then(function (stream: Stream | null) {
    if (stream) {
      let exists = false;
      for (let i = 0; i < streams.length; i++) {
        if (streams[i].url === stream.url) { exists = true; break; }
      }
      if (!exists) streams.push(stream);
    }
    return nextAttempt(media, type, season, episode, streams, index + 1);
  });
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  return nextAttempt(media, wantedType(mediaType), season, episode, [], 0);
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
        if (streams[i] && /^https?:\/\//.test(streams[i].url)) result.push(streams[i]);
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
