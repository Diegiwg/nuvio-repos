import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { request, requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { fetchDetails, resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// LE MOVIE: TypeScript source, bundled to build/providers/ds-le-movie.js.
// Only endpoints confirmed in the legacy provider / status file are used:
//   - GET https://lemovie.site/api/tmdb/search/multi?_catalogue_rev=day1&api_key=<public>
//       &query=<title>&language=en-US  -> JSON { results: [...] } with TMDB ids.
//   - GET https://embed.lemovie.site/embed/movie/<tmdbId>?autoPlay=true
//     GET https://embed.lemovie.site/embed/tv/<tmdbId>/<season>/<episode>?autoPlay=true
//       -> the real player HTML contains `const streamUrl = "/playlist-linode/.../master.m3u8?token=..."`.
//   - GET that master.m3u8 on the embed origin (200, #EXTM3U, EXT-X-MEDIA audio/
//       subtitles and one 1920x1080 variant). It is read once for metadata only;
//       the embed page itself is never returned as a stream.
// The token is signed and valid for about eight hours, so allow_pre_fetch is
// false: the shared pre-flight is not used and the ticket is never probed.
// The site's custom HLS loader XOR-scrambles segments with 0xA5 on the client;
// that is a player concern and does not change the real master URL returned here.

export const config: ProviderConfig = {
  id: 'ds-le-movie',
  name: 'LE MOVIE',
  base: 'https://lemovie.site',
  supportedTypes: ['movie', 'tv'],
  contentLanguage: ['en'],
  formats: ['m3u8'],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

// Public key taken from the site bundle (legacy research); userConfig may
// override keys used for TMDB title resolution/details, but the site search
// endpoint keeps its own public key.
const SITE_SEARCH_KEY = 'a41c910ae2d967cf648de17110b7f99e';
const EMBED = 'https://embed.lemovie.site';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const HEADERS: { [key: string]: string } = {
  'User-Agent': USER_AGENT,
  'Accept': 'application/json, text/html, */*',
  'Referer': config.base + '/'
};
const EMBED_HEADERS: { [key: string]: string } = {
  'User-Agent': USER_AGENT,
  'Accept': 'text/html,application/xhtml+xml,application/vnd.apple.mpegurl,application/json, */*',
  'Referer': EMBED + '/'
};
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

interface LeMedia extends Media {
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

function image(path: string): string {
  return path ? 'https://image.tmdb.org/t/p/w500' + String(path) : '';
}

function details(id: string, type: string, userConfig: any): Promise<Media | null> {
  const list = keys(userConfig);
  let index = 0;
  function next(): Promise<Media | null> {
    if (index >= list.length) return Promise.resolve(null);
    return fetchDetails(id, type, list[index++], HEADERS).then(function (info: Media | null) {
      return info || next();
    });
  }
  return next();
}

// TMDB-style local search returns every field needed for a useful Media; TMDB
// details are an optional addition (cast, runtime, genres) and never required
// for discovery.
export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '');
  const url = config.base + '/api/tmdb/search/multi?_catalogue_rev=day1&api_key=' +
    SITE_SEARCH_KEY + '&query=' + encodeURIComponent(query) + '&language=en-US';
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    const rows = data && Array.isArray(data.results) ? data.results : [];
    const sameType = rows.filter(function (row: any) {
      return row && String(row.media_type || '') === type;
    });
    const pick = pickByTitle(sameType.length ? sameType : rows, query, function (row: any) {
      return row ? String(row.title || row.name || '') : '';
    });
    if (!pick || !pick.id) return null;
    const id = String(pick.id);
    const date = String(pick.release_date || pick.first_air_date || '');
    const media: LeMedia = {
      id: id,
      title: String(pick.title || pick.name || query),
      year: date.slice(0, 4),
      overview: pick.overview ? String(pick.overview) : '',
      poster: image(pick.poster_path),
      backdrop: image(pick.backdrop_path),
      rating: pick.vote_average != null ? Number(pick.vote_average) : null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: [],
      mediaType: type
    };
    return details(id, type, userConfig).then(function (info: Media | null) {
      if (!info) return media;
      if (info.title) media.title = info.title;
      if (info.year) media.year = info.year;
      if (info.imdbId) media.imdbId = info.imdbId;
      if (info.overview) media.overview = info.overview;
      if (info.poster) media.poster = info.poster;
      if (info.backdrop) media.backdrop = info.backdrop;
      if (info.rating) media.rating = info.rating;
      // fetchDetails can expose episode_run_time for TV; makeStream expects a
      // single number of minutes, which the shared helper already normalizes.
      if (typeof info.runtime === 'number') media.runtime = info.runtime;
      if (info.genres && info.genres.length) media.genres = info.genres;
      if (info.cast && info.cast.length) media.cast = info.cast;
      return media;
    });
  }).catch(function () { return null; });
}

// LE MOVIE metadata hook: server from the embed path, audio tracks, subtitle
// tracks (including the fansub label) and the only variant's bitrate/codec are
// all read from the real HLS master. formatName renders them as technical info.
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  if (source.server) updated.server = String(source.server);

  let audio: string[] = [];
  if (Array.isArray(source.audio)) {
    for (let i = 0; i < source.audio.length; i++) {
      const value = String(source.audio[i] || '');
      if (value && audio.indexOf(value) === -1) audio.push(value);
    }
  }
  if (audio.length) updated.audioLanguages = audio;

  let subtitles: string[] = [];
  if (Array.isArray(source.subtitles)) {
    for (let i = 0; i < source.subtitles.length; i++) {
      const value = String(source.subtitles[i] || '');
      if (value && subtitles.indexOf(value) === -1) subtitles.push(value);
    }
  }
  if (subtitles.length) updated.subtitleLanguages = subtitles;

  if (source.quality) updated.quality = normalizeQuality(String(source.quality));
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.codec) updated.codec = String(source.codec);
  if (source.expiresIn) updated.expiresIn = String(source.expiresIn);
  if (source.size) updated.size = String(source.size);

  updated.name = formatName(config, updated);
  return updated;
}

function attr(line: string, name: string): string {
  const quoted = new RegExp(name + '="([^"]*)"').exec(String(line || ''));
  if (quoted && quoted[1]) return quoted[1];
  const plain = new RegExp(name + '=([^,\\s]+)').exec(String(line || ''));
  return plain && plain[1] ? plain[1] : '';
}

function qualityFromResolution(resolution: string): string {
  const match = /(\d+)x(\d+)/.exec(String(resolution || ''));
  if (!match) return '';
  return normalizeQuality(match[2]);
}

// Reads only the master playlist (never a segment or a ticket probe).
function parseMaster(body: string): any {
  const text = String(body || '');
  const audio: string[] = [];
  const subtitles: string[] = [];
  const media = /#EXT-X-MEDIA:([^\n]+)/g;
  let match: RegExpExecArray | null;
  while ((match = media.exec(text)) !== null) {
    const line = match[1];
    const type = attr(line, 'TYPE');
    const name = attr(line, 'NAME');
    const language = attr(line, 'LANGUAGE');
    if (!name && !language) continue;
    if (type === 'AUDIO') {
      const tracks = name.split(/,\s*/);
      for (let i = 0; i < tracks.length; i++) audio.push(tracks[i]);
    } else if (type === 'SUBTITLES') {
      subtitles.push(name || language);
    }
  }

  let quality = '';
  let bitrate = '';
  let codec = '';
  let bestHeight = 0;
  const variants = /#EXT-X-STREAM-INF:([^\n]+)/g;
  while ((match = variants.exec(text)) !== null) {
    const line = match[1];
    const heightMatch = /(\d+)x(\d+)/.exec(attr(line, 'RESOLUTION'));
    const height = heightMatch ? parseInt(heightMatch[2], 10) : 0;
    const bandwidth = parseInt(attr(line, 'BANDWIDTH') || '0', 10);
    if (height > bestHeight) {
      bestHeight = height;
      quality = qualityFromResolution(attr(line, 'RESOLUTION'));
      bitrate = bandwidth > 0 ? (bandwidth / 1000000).toFixed(1) + 'Mbps' : '';
      codec = attr(line, 'CODECS').split(',')[0];
    }
  }
  return { audio: audio, subtitles: subtitles, quality: quality, bitrate: bitrate, codec: codec };
}

// The signed token embeds an expiry epoch (v1:type:id:s:e:exp:mac). Decoding it
// locally avoids inventing a TTL and works without Buffer/atob on Hermes.
function decodeToken(token: string): string {
  const clean = String(token || '').split('.')[0].replace(/-/g, '+').replace(/_/g, '/');
  let out = '';
  for (let i = 0; i < clean.length; i += 4) {
    const a = B64.indexOf(clean.charAt(i));
    const b = B64.indexOf(clean.charAt(i + 1));
    const c = B64.indexOf(clean.charAt(i + 2));
    const d = B64.indexOf(clean.charAt(i + 3));
    if (a < 0 || b < 0) break;
    const bits = (a << 18) | (b << 12) | (c << 6) | d;
    out += String.fromCharCode((bits >> 16) & 255);
    if (c >= 0) out += String.fromCharCode((bits >> 8) & 255);
    if (d >= 0) out += String.fromCharCode(bits & 255);
  }
  return out;
}

function tokenTtl(url: string): string {
  const match = /[?&]token=([^&]+)/.exec(String(url || ''));
  if (!match || !match[1]) return '';
  const fields = decodeToken(match[1]).split(':');
  const expiry = parseInt(fields[5], 10);
  if (!expiry) return '';
  const seconds = expiry - Math.floor(Date.now() / 1000);
  if (seconds <= 0) return '';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return (hours ? hours + 'h' : '') + (minutes ? minutes + 'm' : (hours ? '' : '<1m'));
}

function embedPath(id: string, type: string, season: number, episode: number): string {
  if (type === 'movie') return '/embed/movie/' + encodeURIComponent(id) + '?autoPlay=true';
  return '/embed/tv/' + encodeURIComponent(id) + '/' +
    (parseInt(String(season), 10) || 1) + '/' + (parseInt(String(episode), 10) || 1) +
    '?autoPlay=true';
}

function serverFrom(url: string): string {
  return /\/playlist-linode\//.test(String(url)) ? 'Linode' : config.name;
}

function buildStream(html: string, media: Media): Promise<Stream[]> {
  const text = String(html || '');
  const match = /const\s+streamUrl\s*=\s*"([^"]+)"/.exec(text);
  if (!match || !match[1]) return Promise.resolve([]);
  let url = match[1].replace(/\\\//g, '/');
  if (url.charAt(0) === '/') url = EMBED + url;
  // Only the real master announced by the player is used; embeds are never
  // returned as playable streams and no URL is constructed from a guess.
  if (!/^https?:\/\//i.test(url) || !/\.m3u8(?:[?#]|$)/i.test(url)) return Promise.resolve([]);

  return request(url, {}, EMBED_HEADERS).then(function (body: string) {
    const master = typeof body === 'string' ? body : '';
    if (master.indexOf('#EXTM3U') === -1) return [];
    const info = parseMaster(master);
    // Without an observed variant resolution there is no honest quality to
    // report, so no stream is emitted rather than fabricating "1080p".
    if (!info.quality) return [];
    const source = {
      url: url,
      server: serverFrom(url),
      audio: info.audio,
      subtitles: info.subtitles,
      quality: info.quality,
      bitrate: info.bitrate,
      codec: info.codec,
      expiresIn: tokenTtl(url)
    };
    const stream = makeStream(config, url, info.quality, source.server, {
      'User-Agent': USER_AGENT,
      'Referer': EMBED + '/'
    }, media);
    return [enrichMetadata(config, applySourceInfo(config, stream, source), source)];
  }).catch(function () {
    // A failed master read is not a playable stream; no guessed quality here.
    return [];
  });
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  const url = EMBED + embedPath(String(media.id), wantedType(mediaType), season, episode);
  return request(url, {}, EMBED_HEADERS).then(function (html: any) {
    return buildStream(typeof html === 'string' ? html : '', media);
  }).catch(function () { return []; });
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
        if (streams[i] && streams[i].url && /^https?:\/\//.test(streams[i].url)) result.push(streams[i]);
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
