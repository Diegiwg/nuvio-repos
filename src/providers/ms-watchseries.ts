import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { searchMulti, resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { formatName } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// WatchSeries: TypeScript source, bundled to build/providers/ms-watchseries.js.
// Real endpoints only, decoded from the site's own obfuscated modules:
//   - /assets/js/modules/config.js -> SITE.tmdb: public API key
//     3e20e76d6d210b6cb128d17d233b64dc and https://api.themoviedb.org/3
//   - SITE.player.servers/backups: embed templates only (vidfast.vc,
//     vidnest.fun, cinesrc.st, vixsrc.to, vidstuck.cc, vidrock.to, vidrift).
// The site pages are client-rendered; the checked embeds contain no direct
// .m3u8/mp4 URL in server HTML (vixsrc.to returns a tokenized iframe). No
// site-owned playback API was observed. No embed/iframe is returned as a
// stream. The secondary registered domain watchseries.show timed out.

export const config: ProviderConfig = {
  id: 'ms-watchseries',
  name: 'WatchSeries',
  base: 'https://watchseries.bar',
  supportedTypes: ['movie', 'tv'],
  contentLanguage: ['en'],
  formats: ['m3u8'],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const SITE_TMDB_KEY = '3e20e76d6d210b6cb128d17d233b64dc';
const HEADERS: { [key: string]: string } = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/html, */*',
  'Referer': config.base + '/'
};

interface WatchMedia extends Media {
  mediaType?: string;
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return [SITE_TMDB_KEY].concat(TMDB_KEYS);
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
      const media: WatchMedia = {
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
  // TODO: SITE.player in the site's config.js is a list of embed templates
  // only; the checked embeds (cinesrc.st, vidnest.fun, vidstuck.cc,
  // vidrock.to, vixsrc.to) do not expose a direct HLS/mp4 URL in their server
  // HTML. Find the real media route used by those players before adding
  // streams here. Embeds are deliberately not returned as playable streams.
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
