import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { formatName } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// 4Movie: TypeScript source, bundled to build/providers/4movie.js.
// Only endpoints documented in status/4movie.json and providers/4movie.js:
//   - GET /api/tmdb/search/multi?query=<title>
//       -> TMDB search JSON {page, results[]} with id, media_type,
//          title/name, release_date, vote_average, overview, poster_path.
//   - GET /api/extract?tmdb_id=<id>&type=movie|tv&first=1
//       (+ &season=&episode= for tv) -> documented /api/extract contract, but
//       the Cloudflare Pages deployment answers 501 (no Chromium) and the site
//       front end only embeds third-party iframes.
// TODO: no direct m3u8/mp4 has ever been observed from /api/extract. Until a
// real response returns results[].hls_url, getPlayableStreams() returns [] and
// no third-party embed is returned as a stream. No eval, no invented URL.

export const config: ProviderConfig = {
  id: '4movie',
  name: '4Movie',
  base: 'https://4movie.in',
  // Studied: /api/tmdb/search/multi returns rows with media_type 'movie' and
  // 'tv', and the front end uses /api/tmdb/tv/<id>/season/1 for series.
  supportedTypes: ['movie', 'tv'],
  // Studied: the proxy search is language=en-US and observed rows carry
  // original_language 'en' with English titles/overviews.
  contentLanguage: ['en'],
  // Studied: /api/extract advertises hls_url but is disabled (HTTP 501), so no
  // playable format was ever observed.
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

interface FourMovieMedia extends Media {
  kind?: string;
  originalLanguage?: string;
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

// The site's own TMDB proxy is the only search endpoint used here.
export function findMedia(title: string, mediaType: string): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '').trim();
  if (!query) return Promise.resolve(null);
  const url = config.base + '/api/tmdb/search/multi?query=' + encodeURIComponent(query);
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
    const media: FourMovieMedia = {
      id: String(pick.id),
      title: String(pick.title || pick.name || query),
      year: String(pick.release_date || '').slice(0, 4) || null,
      overview: pick.overview ? String(pick.overview) : '',
      rating: pick.vote_average != null ? Number(pick.vote_average) : null,
      imdbId: null,
      runtime: null,
      cast: [],
      genres: [],
      kind: String(pick.media_type || type),
      originalLanguage: pick.original_language ? String(pick.original_language) : ''
    };
    return media;
  }).catch(function () { return null; });
}

// 4Movie-specific metadata hook. The documented /api/extract result exposes
// hls_url, name, quality and ref/referer fields; if a working backend ever
// returns them, these become technical stream info. Nothing is invented and no
// player/embed URL is accepted as a stream.
export function enrichMetadata(configArg: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;
  const label = source.server || source.fansub || source.name || source.provider;
  if (label) updated.server = String(label);
  if (source.quality || source.height || source.resolution) {
    updated.quality = normalizeQuality(String(source.quality || source.height || source.resolution));
  }
  if (source.audioLanguages || source.audio) {
    const raw = source.audioLanguages || source.audio;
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
  // TODO: /api/extract?tmdb_id=<id>&type=<movie|tv>&first=1 (tv adds
  // &season=<s>&episode=<e>) is the documented contract from
  // modules/community/vidsrc.js, but the live deployment answers HTTP 501
  // "extract disabled on Cloudflare Pages (no Chromium)" and the site front
  // end falls back to third-party iframes. No results[].hls_url was ever
  // observed, so there is no direct media URL to return. Do not probe or
  // return an iframe/player page, and do not guess a quality or a CDN URL.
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
