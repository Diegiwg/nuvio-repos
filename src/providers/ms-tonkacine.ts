import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// TonkaCine (Multi-Server). Endpoints observed in the site's app.js:
//   - https://tmdb-pl7hhf2cdq-ew.a.run.app/search/multi?query=<title>&page=1
//     (the Cloud Run "tmdb" function; a GET returned real TMDB JSON)
//   - /tmdb (same-site proxy), /api/imdb
//   - /player.html?id=<tmdbId>&type=movie|tv&s=<season>&e=<episode>&voeLink=<id>
//     (the real player route; the voe id is supplied by the page/session)
// The stream list lives in Firebase RTDB paths that answer "Permission denied"
// anonymously, and no direct HLS/mp4 URL appears in the HTML or JS. Playback is TODO.

export const config: ProviderConfig = {
  id: 'ms-tonkacine',
  name: 'TonkaCine',
  base: 'https://tonkacine.watch',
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
const API = 'https://tmdb-pl7hhf2cdq-ew.a.run.app';
const IMG = 'https://image.tmdb.org/t/p/w500';

interface TonkaMedia extends Media {
  mediaType?: string;
}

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
  const url = API + '/search/multi?query=' + encodeURIComponent(query) +
    '&language=en-US&page=1';
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    const rows = data && Array.isArray(data.results) ? data.results : [];
    const sameType = rows.filter(function (row: any) {
      return row && String(row.media_type || '') === type;
    });
    const picked = pickByTitle(sameType.length ? sameType : rows, query, function (row: any) {
      return row ? String(row.title || row.name || '') : '';
    });
    if (!picked || !picked.id) return null;
    const media: TonkaMedia = {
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
      cast: [],
      mediaType: type
    };
    return media;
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

// TODO: the player page needs a per-title voe.sx id supplied by the site's
// authenticated Firebase database; anonymous reads of /streams.json, /links.json,
// /movies.json and /servers.json all return "Permission denied". When a real
// id is available, resolve the player page to its direct HLS/mp4 URL, verify
// it with a GET and return it here through makeStream(). The voe.sx iframe
// itself must never be returned as a playable stream.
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
