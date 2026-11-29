import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { searchMulti, resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { formatName } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// HDToday (Multi-Server): TypeScript source, bundled to
// build/providers/ms-hdtoday.js.
// Real endpoints only, discovered in the site's own bundles:
//   - /main.bundle.js: TMDB search https://api.themoviedb.org/3/search/multi
//     (public key embedded in the bundle) and /tv/<id>/episodes routes;
//   - /x9f2k1d.js: a hardcoded list of third-party EMBED templates
//     (videasy.net, vidup.to, 111movies.com, vixsrc.to, ...).
// No direct media endpoint was observed on this site. Following the embeds
// leads to tokenized iframes only (e.g. vixsrc.to/api/movie/19995 returns an
// /embed/...?token=... URL whose HTML has no HLS URL without JavaScript).
// Per the project rules no embed/iframe is returned as a playable stream.

export const config: ProviderConfig = {
  id: 'ms-hdtoday',
  name: 'HDToday',
  base: 'https://hdtoday.com.tr',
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

interface HdMedia extends Media {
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
  const list = keys(userConfig);
  let index = 0;
  function next(): Promise<Media | null> {
    if (index >= list.length) return Promise.resolve(null);
    return searchMulti(String(title || ''), list[index++], HEADERS).then(function (rows: any[]) {
      const sameType = rows.filter(function (row: any) {
        return row && String(row.media_type || '') === type;
      });
      const pick = pickByTitle(sameType.length ? sameType : rows, String(title || ''), function (row: any) {
        return row ? String(row.title || row.name || '') : '';
      });
      if (!pick || !pick.id) return null;
      const date = String(pick.release_date || pick.first_air_date || '');
      const media: HdMedia = {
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
    }).catch(function () { return next(); });
  }
  return next();
}

// Site-specific metadata hook. Kept for when a real direct source route is
// discovered; current responses carry only server/quality/text metadata.
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;
  if (source.server || source.name) updated.server = String(source.server || source.name);
  if (source.quality || source.height || source.resolution) {
    updated.quality = normalizeQuality(String(source.quality || source.height || source.resolution));
  }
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
  // TODO: HDToday has no direct playback API in /main.bundle.js. Its
  // /x9f2k1d.js server list contains embed-only URLs; vixsrc.to/api/movie/<id>
  // returns a tokenized iframe and its HTML has no HLS URL. Extracting real
  // m3u8/mp4 would require executing the third-party player in a browser and
  // finding its signed media route. Until then return no stream: an embed is
  // deliberately NOT returned as a playable stream.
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
