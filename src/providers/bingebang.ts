import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { request, requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { formatName } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// BingeBang: TypeScript source, bundled to build/providers/bingebang.js.
// Only endpoints documented in status/bingebang.json and providers/bingebang.js:
//   - GET /                        -> HTML with meta[name="bb-st"] search token
//   - GET /api/search/multi?query= -> JSON results (requires X-BB-Search header)
//   - GET /api/search/{type}?query=, GET /help?st=<ts> (token renewal) and
//     GET /api/player/subtitle?id=<id> are documented but carry no media URL.
// The /movie/play/<slug> player loads player.bundle.min.js with an obfuscated
// sourcesUrl and window.BBSecureFetch; no public m3u8/mp4 endpoint was observed.
// TODO: getPlayableStreams() returns [] until a real direct media URL is seen.

export const config: ProviderConfig = {
  id: 'bingebang',
  name: 'BingeBang',
  base: 'https://bingebang.sx',
  // Studied: /api/search/multi returns rows with media_type 'movie' and the
  // typed /api/search/{type} route plus /movie/play/<slug> exist for TV too.
  supportedTypes: ['movie', 'tv'],
  // Studied: English query 'Inception' returned English title/original_title
  // and English overview rows; the site UI is English.
  contentLanguage: ['en'],
  // Studied: no m3u8 or mp4 URL was observed in search or player responses.
  formats: [],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const HEADERS: { [key: string]: string } = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/html, */*',
  'Referer': config.base + '/'
};

interface BingeMedia extends Media {
  kind?: string;
  playUrl?: string;
  certification?: string;
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

function searchToken(): Promise<string> {
  return request(config.base + '/', {}, HEADERS).then(function (html: any) {
    const text = typeof html === 'string' ? html : '';
    const match = /name="bb-st"\s+content="([^"]+)"/i.exec(text) ||
      /content="([^"]+)"\s+name="bb-st"/i.exec(text);
    return match && match[1] ? match[1] : '';
  }).catch(function () { return ''; });
}

// The site requires X-BB-Search from the homepage meta tag; without it the
// same search endpoint answers 403. This is the only search path used.
export function findMedia(title: string, mediaType: string): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '').trim();
  if (!query) return Promise.resolve(null);
  return searchToken().then(function (token: string) {
    const headers: { [key: string]: string } = {
      'User-Agent': HEADERS['User-Agent'],
      'Accept': HEADERS['Accept'],
      'Referer': config.base + '/'
    };
    if (token) headers['X-BB-Search'] = token;
    const url = config.base + '/api/search/multi?query=' + encodeURIComponent(query);
    return requestJson(url, { headers: headers }, HEADERS);
  }).then(function (payload: any) {
    const rows = payload && Array.isArray(payload.results) ? payload.results : [];
    const sameType: any[] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i] || {};
      if (String(row.media_type || '') === type && row.id) sameType.push(row);
    }
    const pick = pickByTitle(sameType.length ? sameType : rows, query, function (row: any) {
      return row ? String(row.title || row.name || row.original_title || '') : '';
    });
    if (!pick || !pick.id) return null;
    const year = parseInt(String(pick.year || String(pick.release_date || '').slice(0, 4)), 10);
    const media: BingeMedia = {
      id: String(pick.id),
      title: String(pick.title || pick.original_title || query),
      year: isNaN(year) ? null : year,
      overview: pick.overview ? String(pick.overview) : '',
      rating: pick.vote_average != null ? Number(pick.vote_average) : null,
      runtime: parseInt(String(pick.runtime || ''), 10) || null,
      genres: [],
      imdbId: null,
      cast: [],
      kind: String(pick.media_type || type),
      playUrl: pick.play_url ? String(pick.play_url) : '',
      certification: pick.certification ? String(pick.certification) : ''
    };
    return media;
  }).catch(function () { return null; });
}

// BingeBang-specific metadata hook. The player/subtitle endpoint and the
// obfuscated player bundle describe captions, server/quality and size fields;
// only real fields are mapped and rendered with a technical rich name.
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
  // TODO: GET /api/search/multi and GET /api/search/{type} only return catalogue
  // rows with /movie/play/<slug> (or tv) URLs, and GET /api/player/subtitle?id=
  // returns captions, not media. /movie/play/<slug> loads player.bundle.min.js
  // with an obfuscated sourcesUrl and window.BBSecureFetch; no response with a
  // direct m3u8/mp4 URL was observed. Do not return the player page, the
  // /help?st= renewal ticket or a guessed CDN URL as a stream.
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
