import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Primeshows (Multi-Server). Endpoints observed in the site HTML/bundles:
//   - /api/proxy/tmdb?endpoint=/search/multi&query=<title>  -> real search JSON
//   - /watch/movie/<tmdbId>, /watch/tv/<tmdbId>?season=&episode=,
//     /watch/anime/<id>?episode=                            -> real player routes
// The watch page is client-rendered and the JS bundles are padded with
// decoy "TEE/enclave/quorum" strings; no direct HLS/mp4 URL was observed in
// either the HTML or the bundles. Playback is therefore an explicit TODO.

export const config: ProviderConfig = {
  id: 'ms-primeshows',
  name: 'Primeshows',
  base: 'https://primeshows.org',
  supportedTypes: ['movie', 'tv', 'anime'],
  contentLanguage: ['en'],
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
const IMG = 'https://image.tmdb.org/t/p/w500';

interface PrimeMedia extends Media {
  mediaType?: string;
}

function wantedType(mediaType: string): string {
  const value = String(mediaType).toLowerCase();
  if (value.indexOf('anime') !== -1) return 'anime';
  return value.indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

function toMedia(row: any, type: string): PrimeMedia {
  return {
    id: String((row && row.id) || ''),
    title: String((row && (row.title || row.name)) || ''),
    year: String(((row && (row.release_date || row.first_air_date)) || '').slice(0, 4)),
    overview: (row && row.overview) ? String(row.overview) : '',
    poster: (row && row.poster_path) ? IMG + row.poster_path : '',
    backdrop: (row && row.backdrop_path) ? IMG + row.backdrop_path : '',
    rating: (row && row.vote_average) ? Number(row.vote_average) : null,
    genres: [],
    imdbId: null,
    runtime: null,
    cast: [],
    mediaType: type
  };
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '');
  const url = config.base + '/api/proxy/tmdb?endpoint=/search/multi&query=' +
    encodeURIComponent(query);
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    const rows = data && Array.isArray(data.results) ? data.results : [];
    const wanted = type === 'anime' ? 'tv' : type;
    const sameType = rows.filter(function (row: any) {
      return row && String(row.media_type || '') === wanted;
    });
    const picked = pickByTitle(sameType.length ? sameType : rows, query, function (row: any) {
      return row ? String(row.title || row.name || '') : '';
    });
    return picked ? toMedia(picked, type) : null;
  }).catch(function () { return null; });
}

export function enrichMetadata(providerConfig: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;
  const label = source.serverLabel || source.server || source.provider;
  if (label) updated.server = String(label);
  if (source.quality || source.resolution) {
    updated.quality = normalizeQuality(String(source.quality || source.resolution));
  }
  if (source.audioLanguages) {
    updated.audioLanguages = Array.isArray(source.audioLanguages) ?
      source.audioLanguages : [String(source.audioLanguages)];
  }
  if (source.subtitleLanguages) {
    updated.subtitleLanguages = Array.isArray(source.subtitleLanguages) ?
      source.subtitleLanguages : [String(source.subtitleLanguages)];
  }
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.latencyMs) updated.latency = String(source.latencyMs) + 'ms';
  updated.name = formatName(providerConfig, updated);
  return updated;
}

// TODO: the /watch/<type>/<id> pages render their player client-side and their
// server list is fetched by browser-only code. Neither the page HTML nor the
// downloaded JS bundles contain a direct HLS/mp4 URL, and the bundles are
// deliberately padded with decoy TEE/enclave/quorum endpoints and fake tokens.
// Once a real player API is identified, resolve its sources, verify each media
// URL with a real GET and return it here via makeStream(). Never return an
// iframe/embed URL as a playable stream.
export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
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
      return findMedia(title, mediaType, userConfig).then(function (media: Media | null) {
        if (!media) throw new Error('media not found: ' + title);
        return getPlayableStreams(media, mediaType, season, episode);
      });
    })
    .then(function (streams: Stream[]) { return preflightStreams(streams, config); })
    .then(function (streams: Stream[]) {
      console.log('[' + config.id + '] ' + streams.length + ' stream(s)');
      return streams;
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
