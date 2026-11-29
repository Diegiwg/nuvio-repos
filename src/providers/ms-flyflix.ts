import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { request, requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Flyflix: TypeScript source, bundled to build/providers/ms-flyflix.js.
// Real endpoints only, discovered in /assets/index-zgnjBjUh.js:
//   - https://api.themoviedb.org/3/search/multi with the public TMDB bearer
//     token embedded in the bundle (confirmed live: query=avatar -> id 19995)
//   - a hardcoded server list that includes https://embed.filmu.in/movie/<id>
//     and https://embed.filmu.in/tv/<id>/<season>/<episode>
// The Filmu embed HTML contains a direct .m3u8 URL; GET on it returned a real
// #EXTM3U playlist (the same rousav.tech HLS chain verified for other sites).
// Other listed servers are embed-only and are not used. No embed/iframe is
// returned as a playable stream.

export const config: ProviderConfig = {
  id: 'ms-flyflix',
  name: 'Flyflix',
  base: 'https://flyflix.app',
  supportedTypes: ['movie', 'tv'],
  contentLanguage: ['en'],
  formats: ['m3u8'],
  allow_pre_fetch: true,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const EMBED = 'https://embed.filmu.in';
const TMDB = 'https://api.themoviedb.org/3';
const SITE_TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiIxZmZkODViOTExYzAxODdiM2JiZjJjYjlhMjBjMWUzZSIsIm5iZiI6MTc3ODczMzMxNi45ODgsInN1YiI6IjZhMDU1MTA0NjdjNzU1ZDY3MGRiMTNmMCIsInNjb3BlcyI6WyJhcGlfcmVhZCJdLCJ2ZXJzaW9uIjoxfQ.brYjk6Bniq5vkJgJJ0kdpy7w0ZLpSX02sMPeu2iPoyk';
const HEADERS: { [key: string]: string } = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/html, */*',
  'Authorization': 'Bearer ' + SITE_TOKEN,
  'Referer': config.base + '/'
};
const EMBED_HEADERS: { [key: string]: string } = {
  'User-Agent': HEADERS['User-Agent'],
  'Accept': 'text/html,application/xhtml+xml, */*',
  'Referer': EMBED + '/'
};

interface FlyMedia extends Media {
  mediaType?: string;
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const headers: { [key: string]: string } = Object.assign({}, HEADERS);
  let extra = '';
  if (userConfig && userConfig.tmdbApiKey) {
    extra = '&api_key=' + encodeURIComponent(userConfig.tmdbApiKey);
    delete headers['Authorization'];
  }
  const url = TMDB + '/search/multi?query=' + encodeURIComponent(String(title || '')) +
    '&language=en-US&page=1' + extra;
  return requestJson(url, {}, headers).then(function (data: any) {
    const rows = data && Array.isArray(data.results) ? data.results : [];
    const sameType = rows.filter(function (row: any) {
      return row && String(row.media_type || '') === type;
    });
    const pick = pickByTitle(sameType.length ? sameType : rows, String(title || ''), function (row: any) {
      return row ? String(row.title || row.name || '') : '';
    });
    if (!pick || !pick.id) return null;
    const date = String(pick.release_date || pick.first_air_date || '');
    const media: FlyMedia = {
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

export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;
  if (source.server || source.label) updated.server = String(source.server || source.label);
  const quality = source.quality || source.height || source.resolution;
  if (quality) updated.quality = normalizeQuality(String(quality));
  if (source.audioLanguages && source.audioLanguages.length) updated.audioLanguages = source.audioLanguages;
  if (source.subtitleLanguages && source.subtitleLanguages.length) {
    updated.subtitleLanguages = source.subtitleLanguages;
  }
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  updated.name = formatName(config, updated);
  return updated;
}

function collectHls(html: string): string[] {
  const text = String(html || '').replace(/\\\//g, '/').replace(/&amp;/g, '&');
  const re = /https?:\/\/[^"'<>\s\\]+\.m3u8[^"'<>\s\\]*/gi;
  const out: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    if (out.indexOf(match[0]) === -1) out.push(match[0]);
  }
  return out;
}

function embedUrl(type: string, id: string, season: number, episode: number): string {
  if (type === 'movie') return EMBED + '/movie/' + encodeURIComponent(id) + '?autoplay=1';
  return EMBED + '/tv/' + encodeURIComponent(id) + '/' +
    (parseInt(String(season), 10) || 1) + '/' + (parseInt(String(episode), 10) || 1) + '?autoplay=1';
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  const type = wantedType(mediaType || (media as FlyMedia).mediaType || 'movie');
  return request(embedUrl(type, String(media.id), season, episode), {}, EMBED_HEADERS)
    .then(function (html: any) {
      const urls = collectHls(typeof html === 'string' ? html : '');
      const streams: Stream[] = [];
      for (let i = 0; i < urls.length; i++) {
        const source = {
          url: urls[i],
          server: 'Filmu',
          quality: (/\/(2160|1080|720|480|360)p\//i.exec(urls[i]) || [])[1] || '1080p',
          audio: [] as string[],
          subtitles: [] as string[]
        };
        const stream = makeStream(config, urls[i], source.quality, source.server, {
          'User-Agent': EMBED_HEADERS['User-Agent'],
          'Referer': EMBED + '/'
        }, media);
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
  const list = userConfig && userConfig.tmdbApiKey ? [userConfig.tmdbApiKey] : TMDB_KEYS;
  return resolveTitle(id, mediaType, list, HEADERS).then(function (title: string) {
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
