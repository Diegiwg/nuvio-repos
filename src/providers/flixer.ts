import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { formatName } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Flixer: TypeScript source, bundled to build/providers/flixer.js.
// Only endpoints documented in status/flixer.json and providers/flixer.js:
//   - GET https://plsdontscrapemelove.flixer.su/api/tmdb/search/multi?query=
//       -> {results[]} with id, media_type, title/name, release_date, ...
//   - GET .../api/tmdb/movie/<id>/images and
//     GET .../api/tmdb/tv/<id>/season/<s>/episode/<e>/images
//       -> 403 "no sources found" without the WASM-generated signed headers.
//   - GET .../api/time?t=<ms> (server time used by the signing scheme).
// TODO: no direct m3u8/mp4 was observed, so getPlayableStreams() returns [].

export const config: ProviderConfig = {
  id: 'flixer',
  name: 'Flixer',
  base: 'https://flixer.gd',
  // Studied: /api/tmdb/search/multi returns movie and tv rows, and both the
  // movie /images and tv season/episode /images routes exist in the player.
  supportedTypes: ['movie', 'tv'],
  // Studied: the English query 'Inception' returned English title/overview
  // rows and the site UI is English.
  contentLanguage: ['en'],
  // Studied: the /images sources endpoint answered 403 without the signed
  // key, so no playable format was ever observed.
  formats: [],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const API = 'https://plsdontscrapemelove.flixer.su';
const HEADERS: { [key: string]: string } = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/html, */*',
  'Referer': config.base + '/'
};

interface FlixerMedia extends Media {
  kind?: string;
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

export function findMedia(title: string, mediaType: string): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '').trim();
  if (!query) return Promise.resolve(null);
  const url = API + '/api/tmdb/search/multi?query=' + encodeURIComponent(query) +
    '&include_adult=false';
  return requestJson(url, {}, HEADERS).then(function (payload: any) {
    const rows = payload && Array.isArray(payload.results) ? payload.results : [];
    const sameType: any[] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i] || {};
      if (String(row.media_type || '') === type && row.id) sameType.push(row);
    }
    const pick = pickByTitle(sameType.length ? sameType : rows, query, function (row: any) {
      return row ? String(row.title || row.name || '') : '';
    });
    if (!pick || !pick.id) return null;
    return {
      id: String(pick.id),
      title: String(pick.title || pick.name || query),
      year: String(pick.release_date || pick.first_air_date || '').slice(0, 4) || null,
      overview: pick.overview ? String(pick.overview) : '',
      rating: pick.vote_average != null ? Number(pick.vote_average) : null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: [],
      kind: String(pick.media_type || type)
    } as FlixerMedia;
  }).catch(function () { return null; });
}

// Flixer-specific metadata hook. The signed /images response would expose
// server/quality/audio/captions/codec/size fields; only technical metadata is
// mapped, and no invented quality or embed URL is ever rendered.
export function enrichMetadata(configArg: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;
  const label = source.server || source.provider || source.label;
  if (label) updated.server = String(label);
  if (source.quality || source.height || source.resolution) {
    updated.quality = normalizeQuality(String(source.quality || source.height || source.resolution));
  }
  if (source.audioLanguages || source.audio || source.lang) {
    const raw = source.audioLanguages || source.audio || source.lang;
    updated.audioLanguages = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (source.subtitleLanguages || source.subtitles || source.captions) {
    const raw = source.subtitleLanguages || source.subtitles || source.captions;
    if (Array.isArray(raw) && raw.length && typeof raw[0] === 'string') updated.subtitleLanguages = raw;
  }
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (Number(source.latencyMs) > 0) updated.latency = Math.round(Number(source.latencyMs)) + 'ms';
  if (source.expiresIn) updated.expiresIn = String(source.expiresIn);
  updated.name = formatName(configArg, updated);
  return updated;
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  // TODO: the real sources endpoints are
  //   GET /api/tmdb/movie/<tmdbId>/images and
  //   GET /api/tmdb/tv/<tmdbId>/season/<s>/episode/<e>/images
  // on https://plsdontscrapemelove.flixer.su. The player generates a 64-char
  // X-Api-Key via WASM (assets/client/tmdb-image-enhancer.js) and sends
  // X-Request-Timestamp, X-Request-Nonce, X-Request-Signature and
  // X-Client-Fingerprint derived from /api/time?t=<ms>. Without that key the
  // endpoint responds 403 {"code":"500","error":"no sources found"}; no
  // m3u8/mp4 URL was ever observed. Do not fake the HMAC, invent a CDN URL or
  // return an embed page as a stream.
  void media;
  void mediaType;
  void season;
  void episode;
  return Promise.resolve([]);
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
      return findMedia(title, mediaType).then(function (media: Media | null) {
        if (!media) throw new Error('media not found: ' + title);
        return getPlayableStreams(media, mediaType, season, episode);
      });
    })
    .then(function (streams: Stream[]) { return preflightStreams(streams, config); })
    .then(function (streams: Stream[]) {
      const result: Stream[] = [];
      for (let i = 0; i < streams.length; i++) {
        const stream = streams[i];
        if (!stream || !stream.url || !/^https?:\/\//.test(stream.url)) continue;
        result.push(stream);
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
