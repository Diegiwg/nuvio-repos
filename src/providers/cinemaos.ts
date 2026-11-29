import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { formatName } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// CinemaOS: TypeScript source, bundled to build/providers/cinemaos.js.
// Only endpoints documented in status/cinemaos.json and providers/cinemaos.js:
//   - GET /api/tmdb?requestID=searchMovie|searchTv&query=<title>
//       -> {results[]} with id, title/name, release_date, vote_average, ...
//   - GET /watch/movie/<id> [/watch/tv/<id>?season=&episode=]
//       -> HTML carrying scrapeToken and imdb_id
//   - GET /api/relay/scrape?type=&tmdbId=&imdbId=&secret=&_st=&scraper=cx
//       -> accepted (no 400) but returned HTTP 502 at test time.
// The legacy fallback returned https://vidlink.pro/<type>/<id>, which is a
// player/embed page, not playable media, so it is intentionally dropped.
// TODO: getPlayableStreams() returns [] until the relay yields a real m3u8/mp4.

export const config: ProviderConfig = {
  id: 'cinemaos',
  name: 'CinemaOS',
  base: 'https://cinemaos.in',
  // Studied: both /api/tmdb?requestID=searchMovie and searchTv returned
  // real JSON results, and the watch routes exist for movie and tv.
  supportedTypes: ['movie', 'tv'],
  // Studied: English queries ('matrix', 'breaking bad') returned English
  // titles and original_language 'en'; the site UI is English.
  contentLanguage: ['en'],
  // Studied: the scrape relay returned 502 and the only other URL seen was
  // the vidlink.pro embed; neither is a playable m3u8/mp4 response.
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

interface CinemaMedia extends Media {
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

// The site's own TMDB proxy is the only search endpoint used here.
export function findMedia(title: string, mediaType: string): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '').trim();
  if (!query) return Promise.resolve(null);
  const requestId = type === 'movie' ? 'searchMovie' : 'searchTv';
  const url = config.base + '/api/tmdb?requestID=' + requestId + '&query=' + encodeURIComponent(query);
  return requestJson(url, {}, HEADERS).then(function (payload: any) {
    const rows = payload && Array.isArray(payload.results) ? payload.results : [];
    const pick = pickByTitle(rows, query, function (row: any) {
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
      kind: type
    } as CinemaMedia;
  }).catch(function () { return null; });
}

// CinemaOS-specific metadata hook. The relay response would carry source name,
// quality, audio/captions, codec, size and bitrate fields; only technical
// fields are mapped. An embed URL is never turned into a stream.
export function enrichMetadata(configArg: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;
  const label = source.server || source.provider || source.name || source.source;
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
  // TODO: the player bundle describes
  //   GET /api/relay/scrape?type=&tmdbId=&imdbId=&secret=&_st=&scraper=cx
  // with a double HMAC-SHA256 secret (primary/secondary keys) and the
  // scrapeToken from /watch/<type>/<id>. A correctly signed request was
  // accepted (no HTTP 400) but the relay returned 502, so no source URL,
  // manifest or quality was ever observed. The legacy provider's fallback to
  // https://vidlink.pro/<type>/<id> is a player page, not direct media, and
  // must not be returned as a stream. No endpoint is invented and no ticket
  // is probed while the relay is unusable.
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
        if (/\/embed\//i.test(stream.url)) continue;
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
