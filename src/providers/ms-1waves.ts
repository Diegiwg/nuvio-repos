import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { request, requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// 1Waves (Multi-Server). Endpoints observed in the site's Next.js HTML/bundles:
//   - https://1waves.gd/api/search/query?query=<title>  -> real TMDB-like JSON
//   - https://api.viduki.net/embed_providers?site=1waves -> player provider list
//     (the site bundle expects { providers: [{ id, movie, tv }] } with
//      {id}/{s}/{e} placeholders; it currently returns only an expired HLS URL
//      that answers HTTP 410, so no playable stream can be built yet).
// Search is implemented for real; playback extraction is a documented TODO.

export const config: ProviderConfig = {
  id: 'ms-1waves',
  name: '1Waves',
  base: 'https://1waves.gd',
  supportedTypes: ['movie', 'tv'],
  contentLanguage: ['en'],
  formats: ['m3u8'],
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

interface WavesMedia extends Media {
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

function toMedia(row: any, type: string): WavesMedia {
  const title = String((row && (row.title || row.name)) || '');
  return {
    id: String((row && row.id) || ''),
    title: title,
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
  const url = config.base + '/api/search/query?query=' + encodeURIComponent(query);
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    const rows = data && Array.isArray(data.results) ? data.results : [];
    const sameType = rows.filter(function (row: any) {
      return row && String(row.media_type || '') === type;
    });
    const picked = pickByTitle(sameType.length ? sameType : rows, query, function (row: any) {
      return row ? String(row.title || row.name || '') : '';
    });
    return picked ? toMedia(picked, type) : null;
  }).catch(function () { return null; });
}

// Site-specific metadata hook. Server/quality/audio/subtitle/size fields are
// normalized into the stream name via formatName(); the player API currently
// exposes no such fields, so this is a no-op until the provider list returns.
export function enrichMetadata(providerConfig: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;
  if (source.server || source.fansub || source.provider) {
    updated.server = String(source.server || source.fansub || source.provider);
  }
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

function validHls(url: string): Promise<boolean> {
  if (!/^https?:\/\//.test(url) || !/\.m3u8/i.test(url)) return Promise.resolve(false);
  return request(url, {}, HEADERS).then(function (body: any) {
    return typeof body === 'string' && body.indexOf('#EXTM3U') !== -1;
  }).catch(function () { return false; });
}

// Only direct media from the documented provider API is accepted. The endpoint
// used to return a providers[] array of embed templates; today it returns a
// single signed HLS URL whose token has expired (HTTP 410). TODO: when the
// provider list is restored, resolve its {id}/{s}/{e} templates, extract the
// direct HLS from each player page and return those URLs here. Embeds and
// iframes themselves must never be returned as playable streams.
export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  const url = 'https://api.viduki.net/embed_providers?site=1waves';
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    const direct = data && data.stream && data.stream.url ? String(data.stream.url) : '';
    if (!direct) return [] as Stream[];
    return validHls(direct).then(function (ok: boolean) {
      if (!ok) return [] as Stream[];
      const stream = makeStream(config, direct, '1080p', '1Waves Main', HEADERS, media);
      return [enrichMetadata(config, applySourceInfo(config, stream, {
        server: '1Waves Main', quality: '1080p'
      }), { server: '1Waves Main', quality: '1080p' })];
    });
  }).catch(function () { return [] as Stream[]; });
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
