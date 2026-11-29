import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { formatName } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Comvie: TypeScript source, bundled to build/providers/ms-comvie.js.
// Real endpoints only, discovered in /assets/index-CIsdqJZ_-2.js:
//   - /api/tmdb?path=<URL-encoded TMDB path including its query string>
//     (confirmed live: /search/multi?query=avatar -> TMDB id 19995)
//   - a hardcoded list of third-party EMBED templates (cinesrc, videasy.xyz,
//     vidfast.vc, 111movies.net, mapple.fun, cinemaos.tech, ...).
// The listed embeds were checked: their HTML contains no direct media URL
// (111movies.net only has player-side JS that fetches a private API; the
// api.111movies.net host does not resolve). No embed/iframe is returned as a
// playable stream.

export const config: ProviderConfig = {
  id: 'ms-comvie',
  name: 'Comvie',
  base: 'https://comvie.lol',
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

interface ComvieMedia extends Media {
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

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const path = '/search/multi?query=' + encodeURIComponent(String(title || '')) +
    '&page=1&include_adult=false';
  const url = config.base + '/api/tmdb?path=' + encodeURIComponent(path);
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    const rows = data && Array.isArray(data.results) ? data.results : [];
    const sameType = rows.filter(function (row: any) {
      return row && String(row.media_type || '') === type;
    });
    const pick = pickByTitle(sameType.length ? sameType : rows, String(title || ''), function (row: any) {
      return row ? String(row.title || row.name || '') : '';
    });
    if (!pick || !pick.id) return null;
    const date = String(pick.release_date || pick.first_air_date || '');
    const media: ComvieMedia = {
      id: String(pick.id),
      title: String(pick.title || pick.name || title),
      year: date.slice(0, 4),
      overview: pick.overview ? String(pick.overview) : '',
      poster: pick.poster_path ? 'https://image.tmdb.org/t/p/w500' + pick.poster_path : '',
      backdrop: pick.backdrop_path ? 'https://image.tmdb.org/t/p/w1280' + pick.backdrop_path : '',
      rating: pick.vote_average != null ? Number(pick.vote_average) : null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: [],
      mediaType: type
    };
    return media;
  }).catch(function () { return null; });
}

// Site-specific metadata hook, ready for the day a real direct source route
// is identified; current player responses expose only label/quality text.
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;
  if (source.server || source.label || source.provider) {
    updated.server = String(source.server || source.label || source.provider);
  }
  const quality = source.quality || source.height || source.resolution;
  if (quality) updated.quality = normalizeQuality(String(quality));
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  updated.name = formatName(config, updated);
  return updated;
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  // TODO: Comvie's server list in /assets/index-CIsdqJZ_-2.js contains only
  // embeds (cinesrc, videasy.xyz, vidfast.vc, 111movies.net, ...). Checked
  // embeds expose no direct .m3u8/mp4 in their HTML; their media APIs are
  // private/JS-driven and no site-owned playback endpoint exists. Find a real
  // direct HLS route before returning streams here.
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
      if (!title) return null;
      return findMedia(title, mediaType, userConfig);
    })
    .then(function (media: Media | null) {
      if (!media) return [];
      return getPlayableStreams(media, mediaType, season, episode);
    })
    .then(function (streams: Stream[]) { return preflightStreams(streams, config); })
    .then(function (streams: Stream[]) {
      console.log('[' + config.id + '] ' + streams.length + ' stream(s)');
      return streams;
    })
    .catch(function () { return []; });
}

const api: ProviderModule = {
  getStreams: getStreams,
  config: config,
  enrichMetadata: enrichMetadata
};

if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') (globalThis as any).getStreams = getStreams;
if (typeof global !== 'undefined') (global as any).getStreams = getStreams;
