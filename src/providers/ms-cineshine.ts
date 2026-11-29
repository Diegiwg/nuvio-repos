import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { searchMulti, resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Cineshine: TypeScript source, bundled to build/providers/ms-cineshine.js.
// Real endpoints only, discovered in the site HTML (a 500 KB inline React
// bundle) and in the HTML of its own listed flaxmovies embed:
//   - https://api.themoviedb.org/3/search/multi (public key in the site HTML)
//   - https://flaxmovies.xyz/embed/movie/<id> (one of the site's server list)
//   - https://astra0.thatis3word.dev/api/resolve?type=movie&id=<tmdbId>
//   - https://astra0.thatis3word.dev/api/resolve?type=tv&id=<id>&season=&episode=&s=&e=
// The resolver returned real direct HLS/MP4 URLs; GET on the first HLS URL
// produced a valid #EXTM3U playlist. URLs are short-lived signed links, so
// allow_pre_fetch is false and no embed/iframe is returned as a stream.

export const config: ProviderConfig = {
  id: 'ms-cineshine',
  name: 'Cineshine',
  base: 'https://cineshine.org',
  supportedTypes: ['movie', 'tv'],
  contentLanguage: ['en'],
  formats: ['m3u8', 'mp4'],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const RESOLVER = 'https://astra0.thatis3word.dev';
const EMBED_BASE = 'https://flaxmovies.xyz';
const SITE_TMDB_KEY = '59cb9a7a8e33c06f855a255953bed9b4';
const HEADERS: { [key: string]: string } = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/html, */*',
  'Origin': EMBED_BASE,
  'Referer': EMBED_BASE + '/'
};

interface ShineMedia extends Media {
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
      const media: ShineMedia = {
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

// Site-specific metadata hook: the resolver exposes server, provider, quality
// strings such as "720p | English", subtitle tracks and a referer hint.
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;
  if (source.server || source.provider) updated.server = String(source.server || source.provider);
  const quality = String(source.quality || source.height || source.resolution || '');
  if (quality) updated.quality = normalizeQuality(quality);
  const pieces = quality.split('|');
  if (pieces.length > 1 && pieces[1].trim()) updated.audioLanguages = [pieces[1].trim()];
  if (source.audioLanguages && source.audioLanguages.length) updated.audioLanguages = source.audioLanguages;
  if (source.subtitleLanguages && source.subtitleLanguages.length) {
    updated.subtitleLanguages = source.subtitleLanguages;
  }
  if (source.subtitles && source.subtitles.length) updated.subtitleLanguages = source.subtitles;
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  updated.name = formatName(config, updated);
  return updated;
}

function resolverUrl(type: string, id: string, season: number, episode: number): string {
  const s = parseInt(String(season), 10) || 1;
  const e = parseInt(String(episode), 10) || 1;
  if (type === 'tv') {
    return RESOLVER + '/api/resolve?type=tv&id=' + encodeURIComponent(id) +
      '&season=' + s + '&episode=' + e + '&s=' + s + '&e=' + e;
  }
  return RESOLVER + '/api/resolve?type=movie&id=' + encodeURIComponent(id);
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  const type = wantedType(mediaType || (media as ShineMedia).mediaType || 'movie');
  return requestJson(resolverUrl(type, String(media.id), season, episode), {}, HEADERS)
    .then(function (data: any) {
      const rows = data && Array.isArray(data.sources) ? data.sources : [];
      const streams: Stream[] = [];
      for (let i = 0; i < rows.length; i++) {
        const source = rows[i] || {};
        const raw = String(source.url || source.proxied_url || '');
        if (!/^https?:\/\//.test(raw)) continue;
        if (!/\.m3u8(?:[?#]|$)/i.test(raw) && !/\.mp4(?:[?#]|$)/i.test(raw)) continue;
        let exists = false;
        for (let j = 0; j < streams.length; j++) {
          if (streams[j].url === raw) { exists = true; break; }
        }
        if (exists) continue;
        const quality = String(source.quality || '1080p');
        const server = String(source.server || source.provider || 'Cineshine');
        const headers: { [key: string]: string } = {
          'User-Agent': HEADERS['User-Agent'],
          'Referer': source.referer ? String(source.referer) : EMBED_BASE + '/'
        };
        const stream = makeStream(config, raw, quality, server, headers, media);
        streams.push(enrichMetadata(config, applySourceInfo(config, stream, source), source));
      }
      return streams;
    }).catch(function () { return []; });
}

export function getStreams(
  tmdbId: string,
  mediaType: string,
  season: number,
  episode: number,
  userConfig?: any
): Promise<Stream[]> {
  const id = String(tmdbId || '');
  const type = wantedType(mediaType);
  return resolveTitle(id, mediaType, keys(userConfig), HEADERS).then(function (title: string) {
    if (!title) return getPlayableStreams({ id: id, title: id }, type, season, episode);
    return findMedia(title, type, userConfig).then(function (media: Media | null) {
      if (!media) return getPlayableStreams({ id: id, title: title }, type, season, episode);
      return getPlayableStreams(media, type, season, episode);
    });
  }).then(function (streams: Stream[]) { return preflightStreams(streams, config); })
    .then(function (streams: Stream[]) {
      const result: Stream[] = [];
      for (let i = 0; i < streams.length; i++) {
        if (streams[i] && /^https?:\/\//.test(streams[i].url)) result.push(streams[i]);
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
