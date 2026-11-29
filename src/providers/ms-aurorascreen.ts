import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { resolveTitle, searchMulti, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// AuroraScreen (Multi-Server). Endpoints observed in the static site bundles:
//   - https://api.themoviedb.org/3/search/multi?query=<title> (real search)
//   - /movie.html?id=<tmdbId>, /tv.html?id=<tmdbId>, /Anime/
//   - /player.html?name=<title>&year=<year>&id=<tmdbId>&type=movie
//   - https://stream-site.aurorascreen.workers.dev/?name=<title> -> servers[]
//     with resolve_url; resolve_url returns { stream_url } (cloud server)
//   - soapy.to/embed/movies.php?tmdbid=<id>&player=romio,
//     atlantic.st/embed/movie/<id>, vidfast.pro/movie/<id>, vidup.to/movie/<id>,
//     iframe.pstream.mov (postMessage player)
// The cloud worker answers "Access Denied: 403" for generic origins and
// "Not found" for the tested titles; the other players are client-rendered
// iframes. No direct HLS/mp4 URL was observed, so playback is a TODO.

export const config: ProviderConfig = {
  id: 'ms-aurorascreen',
  name: 'AuroraScreen',
  base: 'https://www.aurorascreen.mov',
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

function wantedType(mediaType: string): string {
  const value = String(mediaType).toLowerCase();
  if (value.indexOf('anime') !== -1) return 'tv';
  return value.indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '');
  const list = keys(userConfig);
  return searchMulti(query, list[0], HEADERS).then(function (rows: any[]) {
    const sameType = rows.filter(function (row: any) {
      return row && String(row.media_type || '') === type;
    });
    const picked = pickByTitle(sameType.length ? sameType : rows, query, function (row: any) {
      return row ? String(row.title || row.name || '') : '';
    });
    if (!picked || !picked.id) return null;
    return {
      id: String(picked.id),
      title: String(picked.title || picked.name || query),
      year: String(((picked.release_date || picked.first_air_date) || '').slice(0, 4)),
      overview: picked.overview ? String(picked.overview) : '',
      poster: picked.poster_path ? IMG + picked.poster_path : '',
      backdrop: picked.backdrop_path ? IMG + picked.backdrop_path : '',
      rating: picked.vote_average ? Number(picked.vote_average) : null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: []
    } as Media;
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

// TODO: the cloud API needs a title present in its own catalog and rejects
// generic origins; all tested titles returned 403 or "Not found". When a real
// servers[].resolve_url response is available, fetch it and return only its
// stream_url after verifying it is direct HLS/mp4 (never an iframe).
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
