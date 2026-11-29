import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { request, requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// AniCine (Multi-Server). Endpoints/templates observed in the site HTML and in
// its Next.js bundle (chunk 8567, module 7416):
//   - /api/tmdb?path=/search/multi&query=<title>   -> real search JSON
//   - /watch/movie/<tmdbId>-<slug>, /watch/tv/<tmdbId>-<slug>,
//     /watch/anime/<malId>-<slug>                  -> real player pages
//   - the server list from the bundle points at real player pages such as
//     https://vidly.pro/movie/<id> and https://vidly.pro/tv/<id>/<s>/<e>;
//     their HTML contains the direct HLS URL (no embed is returned as a stream).
// Anime servers use MAL ids; the TMDB-to-MAL mapping is not available server
// side, so anime entries found through TMDB are looked up as TV where possible.

export const config: ProviderConfig = {
  id: 'ms-anicine',
  name: 'AniCine',
  base: 'https://anicine.live',
  supportedTypes: ['movie', 'tv', 'anime'],
  contentLanguage: ['en', 'ja'],
  formats: ['m3u8'],
  allow_pre_fetch: true,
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

interface AniMedia extends Media {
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

function toMedia(row: any, type: string): AniMedia {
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
  const url = config.base + '/api/tmdb?path=/search/multi&query=' + encodeURIComponent(query);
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

// AniCine metadata hook: server ids are labelled "multiAudio" in the bundle,
// anime servers expose sub/dub variants; audio/subtitle languages come from the
// HLS manifest during pre-flight. All technical fields are folded into name.
export function enrichMetadata(providerConfig: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;
  const label = source.serverLabel || source.server || source.fansub || source.provider;
  if (label) updated.server = String(label);
  if (source.quality || source.resolution) {
    updated.quality = normalizeQuality(String(source.quality || source.resolution));
  }
  if (source.audioLanguages) {
    updated.audioLanguages = Array.isArray(source.audioLanguages) ?
      source.audioLanguages : [String(source.audioLanguages)];
    if (updated.audioLanguages.length) updated.audio = updated.audioLanguages[0];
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

function normalizeUrl(value: string): string {
  return String(value || '')
    .replace(/\\\//g, '/')
    .replace(/\\u002F/gi, '/')
    .replace(/&amp;/g, '&')
    .replace(/^\\+/, '');
}

function collectHls(html: string): string[] {
  const text = typeof html === 'string' ? html : '';
  const patterns = [
    /https?:\/\/[^"'<>\s\\]+\.m3u8[^"'<>\s\\]*/gi,
    /https?:\\\/\\\/[^"'<>\s]+\.m3u8[^"'<>\s]*/gi
  ];
  const out: string[] = [];
  for (let p = 0; p < patterns.length; p++) {
    const re = new RegExp(patterns[p].source, 'gi');
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      const url = normalizeUrl(match[0]).split('\\')[0];
      if (!/^https?:\/\//.test(url) || out.indexOf(url) !== -1) continue;
      out.push(url);
    }
  }
  return out;
}

function serverName(url: string): string {
  const match = /^https?:\/\/([^\/]+)/.exec(String(url));
  return match ? match[1].replace(/^www\./, '') : config.name;
}

function qualityFromUrl(url: string): string {
  const match = /(\d{3,4})p/i.exec(String(url));
  return match ? normalizeQuality(match[1]) : '1080p';
}

// Real server templates from the site bundle (module 7416). vidly.pro is first
// because a real GET of https://vidly.pro/movie/19995 exposed a stable HLS URL.
function serverTemplates(type: string, id: string, season: number, episode: number): string[] {
  const s = parseInt(String(season), 10) || 1;
  const e = parseInt(String(episode), 10) || 1;
  if (type === 'anime') {
    return [
      'https://vidly.pro/anime/mal/' + id + '/1/sub',
      'https://megaplay.buzz/stream/mal/' + id + '/1/sub',
      'https://tryembed.us.cc/embed/anime/mal/' + id + '/1/sub'
    ];
  }
  if (type === 'movie') {
    return [
      'https://vidly.pro/movie/' + id,
      'https://embed.vidrift.net/embed/movie/' + id,
      'https://vidstuck.cc/embed/movie/' + id + '?branding=AniCine&loading=2&back=true',
      'https://play.xpass.top/e/movie/' + id,
      'https://vumeto.xyz/embed/movie/' + id + '?autoplay=1&muted=0'
    ];
  }
  return [
    'https://vidly.pro/tv/' + id + '/' + s + '/' + e,
    'https://embed.vidrift.net/embed/tv/tv/' + id + '/' + s + '/' + e,
    'https://vidstuck.cc/embed/tv/' + id + '/' + s + '/' + e + '?branding=AniCine&loading=2&back=true',
    'https://play.xpass.top/e/tv/' + id + '/' + s + '/' + e
  ];
}

function addStreams(html: string, embed: string, media: Media, streams: Stream[]): void {
  const urls = collectHls(html);
  const source = {
    server: serverName(embed),
    quality: '1080p',
    fansub: /multiAudio/.test(embed) ? 'multiAudio' : ''
  };
  for (let i = 0; i < urls.length; i++) {
    const url = urls[i];
    let exists = false;
    for (let j = 0; j < streams.length; j++) {
      if (streams[j].url === url) { exists = true; break; }
    }
    if (exists) continue;
    const headers: { [key: string]: string } = {
      'User-Agent': HEADERS['User-Agent'],
      'Referer': embed + '/'
    };
    const stream = makeStream(config, url, qualityFromUrl(url), serverName(embed), headers, media);
    streams.push(enrichMetadata(config, applySourceInfo(config, stream, source), source));
  }
}

function followServers(
  urls: string[],
  media: Media,
  streams: Stream[],
  index: number
): Promise<Stream[]> {
  if (index >= urls.length) return Promise.resolve(streams);
  const embed = urls[index];
  const headers: { [key: string]: string } = {
    'User-Agent': HEADERS['User-Agent'],
    'Accept': 'text/html,application/xhtml+xml, */*',
    'Referer': config.base + '/'
  };
  return request(embed, {}, headers).then(function (html: any) {
    addStreams(typeof html === 'string' ? html : '', embed, media, streams);
    return followServers(urls, media, streams, index + 1);
  }).catch(function () {
    return followServers(urls, media, streams, index + 1);
  });
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  const type = wantedType(mediaType || String((media as AniMedia).mediaType || 'movie'));
  const templates = serverTemplates(type, String(media.id), season, episode);
  return followServers(templates, media, [], 0);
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
