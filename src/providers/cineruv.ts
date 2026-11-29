import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { fetchDetails, resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Cineruv: TypeScript source, bundled to build/providers/cineruv.js.
// Real endpoints only (all observed on the live site in November 2026):
//   - https://api.cineruv.website/api/media/search?q=<title>
//       JSON {results: [{id, title, originalTitle, type: "movie"|"tv", year,
//       releaseDate, overview, posterUrl, backdropUrl, rating, genreIds}]}.
//   - https://api.cineruv.website/api/stream?tmdbId=<id>&type=movie|tv&
//       title=<title>[&year=<y>][&season=<n>&episode=<n>]
//       JSON {success, activeProvider, title, year, language, season?, episode?,
//       primarySources, allProviders, subtitles}. Every primarySource is HLS
//       with requiresProxy=true and an exp/sig-signed /api/proxy/master.m3u8 URL.
//   - https://api.cineruv.website/api/proxy/master.m3u8?url=...&headers=...&
//       exp=...&sig=...  -> HTTP 200 #EXTM3U with 1080p/720p/360p variants.
// The proxy embeds the upstream Referer/Origin/User-Agent in its signed query;
// sending the source's Origin header to the proxy itself yields 403
// "Forbidden: Origin not authorized", so only Cineruv/player headers are used.
// The site's own /api/subtitles route is deliberately NOT called (not part of
// the documented flow), and no embed/challenge page is ever returned as a stream.

export const config: ProviderConfig = {
  id: 'cineruv',
  name: 'Cineruv',
  base: 'https://cineruv.website',
  // Search rows expose only type "movie" and "tv"; the site has /anime and
  // /series routes but anime rows are ordinary tv entries (e.g. Attack on
  // Titan 1429, type=tv), and /api/stream accepts only type=movie|tv.
  supportedTypes: ['movie', 'tv'],
  // cineruv.website serves <html lang="en"> with an English UI, and search
  // rows/overviews are English TMDB metadata. /api/stream's "language" is the
  // media's original language (ko for Parasite, ja for Attack on Titan) and
  // each source's "language" (english/en/hindi/tamil/korean/japanese) labels an
  // audio rendition, not a catalogue locale -- both are exposed as track info.
  contentLanguage: ['en'],
  // Every observed primarySource is type=hls and every playable URL is a
  // signed /api/proxy/master.m3u8 (HTTP 200 #EXTM3U). No mp4 was observed.
  formats: ['m3u8'],
  // Proxy URLs carry exp/sig and an upstream headers blob and are rejected
  // when replayed with the wrong Origin; they are never pre-fetched.
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const API = 'https://api.cineruv.website';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const HEADERS: { [key: string]: string } = {
  'User-Agent': USER_AGENT,
  'Accept': 'application/json, text/html, */*',
  'Referer': config.base + '/'
};
const PLAYER_HEADERS: { [key: string]: string } = {
  'User-Agent': USER_AGENT,
  'Accept': 'application/vnd.apple.mpegurl, application/json, */*',
  'Referer': config.base + '/'
};

interface CineruvMedia extends Media {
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

// TMDB details are optional: the site's search row already carries title,
// year, artwork, rating and overview, so a bad key never breaks discovery.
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

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '').trim();
  if (!query) return Promise.resolve(null);
  const url = API + '/api/media/search?q=' + encodeURIComponent(query);
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    const rows = data && Array.isArray(data.results) ? data.results : [];
    const sameType = rows.filter(function (row: any) {
      return row && String(row.type || '') === type;
    });
    const pick = pickByTitle(sameType.length ? sameType : rows, query, function (row: any) {
      return row ? String(row.title || row.originalTitle || '') : '';
    });
    if (!pick || !pick.id) return null;
    const id = String(pick.id);
    const date = String(pick.releaseDate || pick.year || '');
    const basic: CineruvMedia = {
      id: id,
      title: String(pick.title || pick.originalTitle || query),
      year: parseInt(date.slice(0, 4), 10) || null,
      overview: pick.overview ? String(pick.overview) : '',
      poster: pick.posterUrl ? String(pick.posterUrl) : '',
      backdrop: pick.backdropUrl ? String(pick.backdropUrl) : '',
      rating: pick.rating != null ? Number(pick.rating) : null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: [],
      mediaType: type
    };
    return details(id, type, userConfig).then(function (info: Media | null) {
      if (!info) return basic;
      if (info.title) basic.title = info.title;
      if (info.year) basic.year = info.year;
      if (info.imdbId) basic.imdbId = info.imdbId;
      if (info.overview) basic.overview = info.overview;
      if (info.poster) basic.poster = info.poster;
      if (info.backdrop) basic.backdrop = info.backdrop;
      if (info.rating) basic.rating = info.rating;
      if (typeof info.runtime === 'number') basic.runtime = info.runtime;
      if (info.genres && info.genres.length) basic.genres = info.genres;
      if (info.cast && info.cast.length) basic.cast = info.cast;
      return basic;
    });
  }).catch(function () { return null; });
}

// Language values seen in primarySources: en, english, hindi, tamil, korean,
// japanese. They label the audio of a specific rendition, never the site UI.
function languageName(value: string): string {
  const code = String(value || '').toLowerCase();
  const names: { [key: string]: string } = {
    'en': 'English', 'eng': 'English', 'english': 'English',
    'hi': 'Hindi', 'hin': 'Hindi', 'hindi': 'Hindi',
    'ta': 'Tamil', 'tam': 'Tamil', 'tamil': 'Tamil',
    'te': 'Telugu', 'tel': 'Telugu', 'telugu': 'Telugu',
    'ko': 'Korean', 'kor': 'Korean', 'korean': 'Korean',
    'ja': 'Japanese', 'jpn': 'Japanese', 'japanese': 'Japanese',
    'es': 'Spanish', 'spa': 'Spanish', 'spanish': 'Spanish',
    'fr': 'French', 'fre': 'French', 'fra': 'French', 'french': 'French',
    'de': 'German', 'deu': 'German', 'german': 'German',
    'pt': 'Portuguese', 'por': 'Portuguese', 'portuguese': 'Portuguese',
    'ru': 'Russian', 'rus': 'Russian', 'russian': 'Russian'
  };
  return names[code] || (code ? code.toUpperCase() : 'Original');
}

// The signed proxy URL encodes the upstream URL (and its headers) in `url=`.
// When that upstream path contains /720/, /480/, etc. it is a more honest
// resolution than the API's marketing label, which claims "1080p Ultra FHD"
// even for 480p renditions. The raw API label is kept in the description.
function upstreamQuality(url: string): string {
  const match = /[?&]url=([^&]+)/.exec(String(url || ''));
  let decoded = '';
  if (match) {
    try { decoded = decodeURIComponent(match[1]); } catch (err) { decoded = ''; }
  }
  const resolution = /\/(\d{3,4})\//.exec(decoded);
  if (!resolution) return '';
  const height = parseInt(resolution[1], 10);
  if (height >= 2160) return '4k';
  if (height >= 1080) return '1080p';
  if (height >= 720) return '720p';
  if (height >= 480) return '480p';
  if (height >= 360) return '360p';
  return '';
}

function bitrateFromName(name: string): string {
  const match = /(\d+(?:\.\d+)?)\s*Mbps/i.exec(String(name || ''));
  return match ? match[1] + 'Mbps' : '';
}

function expiryFromUrl(url: string): number {
  const match = /[?&]exp=(\d+)/.exec(String(url || ''));
  return match ? parseInt(match[1], 10) : 0;
}

function ttl(seconds: number): string {
  const value = Number(seconds) || 0;
  if (value <= 0) return '';
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  if (hours > 0) return hours + 'h' + (minutes ? ' ' + minutes + 'm' : '');
  if (minutes > 0) return minutes + 'min';
  return value + 's';
}

function subtitleLabels(rows: any): string[] {
  const out: string[] = [];
  if (!Array.isArray(rows)) return out;
  for (let i = 0; i < rows.length && out.length < 4; i++) {
    const row = rows[i];
    const raw = typeof row === 'string' ? row :
      (row && (row.label || row.language || row.lang || row.name)) || '';
    const label = languageName(String(raw));
    if (label && out.indexOf(label) === -1) out.push(label);
  }
  return out;
}

// Cineruv-specific metadata hook. primarySources expose id, name, providerId,
// providerName, type, quality, language, is4K, isDirect, requiresProxy, headers
// and the signed url; the response also carries activeProvider, title, year,
// season, episode and subtitles. All of it is mapped onto the shared stream
// fields and rendered as technical info by formatName().
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  if (source.server) updated.server = String(source.server);

  const realQuality = source.upstreamQuality ? String(source.upstreamQuality) : '';
  if (realQuality) updated.quality = realQuality;
  else if (source.quality) updated.quality = normalizeQuality(String(source.quality));
  if (source.is4K === true) updated.quality = '4k';

  if (source.audioLanguages && source.audioLanguages.length) {
    updated.audioLanguages = source.audioLanguages;
    updated.audio = source.audioLanguages[0];
  }
  if (source.subtitleLanguages && source.subtitleLanguages.length) {
    updated.subtitleLanguages = source.subtitleLanguages;
  }
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.codec) updated.codec = String(source.codec);
  if (source.expiresIn) updated.expiresIn = String(source.expiresIn);
  if (Number(source.latencyMs) > 0) {
    updated.latency = Math.round(Number(source.latencyMs)) + 'ms';
  }

  const details: string[] = [];
  if (source.apiLabel) details.push('API: ' + String(source.apiLabel));
  if (source.sourceId) details.push(String(source.sourceId));
  if (source.originalLanguage) {
    details.push('Original: ' + languageName(String(source.originalLanguage)));
  }
  if (source.episodeLabel) details.push(String(source.episodeLabel));
  if (details.length) {
    updated.description = (updated.description || '') + ' — ' + details.join(' • ');
  }

  updated.name = formatName(config, updated);
  return updated;
}

function streamHeaders(source: any): { [key: string]: string } {
  // Only a genuinely direct source needs its upstream headers. The proxy
  // receives them inside the signed URL already; repeating its Origin here
  // makes /api/proxy/master.m3u8 answer 403.
  if (source && source.requiresProxy === false && source.headers) {
    const merged: { [key: string]: string } = {};
    const names = Object.keys(PLAYER_HEADERS);
    for (let i = 0; i < names.length; i++) merged[names[i]] = PLAYER_HEADERS[names[i]];
    const extra = Object.keys(source.headers);
    for (let j = 0; j < extra.length; j++) merged[extra[j]] = String(source.headers[extra[j]]);
    return merged;
  }
  return PLAYER_HEADERS;
}

function buildSource(data: any, source: any, url: string, latencyMs: number, media: CineruvMedia): any {
  const audio = languageName(String(source.language || ''));
  const subs = subtitleLabels(data && data.subtitles);
  const remaining = expiryFromUrl(url) - Math.floor(Date.now() / 1000);
  return {
    url: url,
    // Provider-specific fields, all straight from the response.
    sourceId: String(source.id || ''),
    server: String(source.providerName || source.providerId || data.activeProvider || config.name),
    apiLabel: String(source.name || ''),
    quality: String(source.quality || ''),
    upstreamQuality: upstreamQuality(url),
    is4K: source.is4K === true,
    requiresProxy: source.requiresProxy === true,
    headers: source.headers,
    audioLanguages: [audio],
    subtitleLanguages: subs,
    subtitles: subs,
    bitrate: bitrateFromName(String(source.name || '') + ' ' + String(source.quality || '')),
    expiresIn: remaining > 0 ? 'TTL ' + ttl(remaining) : '',
    latencyMs: Number(latencyMs) || 0,
    originalLanguage: String(data && data.language || ''),
    episodeLabel: media.mediaType === 'tv' && data && data.season && data.episode ?
      'S' + data.season + 'E' + data.episode : ''
  };
}

function streamUrl(media: CineruvMedia, type: string, season: number, episode: number): string {
  const params = 'tmdbId=' + encodeURIComponent(String(media.tmdbId || media.id)) +
    '&type=' + type +
    '&title=' + encodeURIComponent(String(media.title || '')) +
    '&year=' + encodeURIComponent(String(media.year || ''));
  if (type === 'tv') {
    return API + '/api/stream?' + params +
      '&season=' + encodeURIComponent(String(parseInt(String(season), 10) || 1)) +
      '&episode=' + encodeURIComponent(String(parseInt(String(episode), 10) || 1));
  }
  return API + '/api/stream?' + params;
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  const cineruvMedia = media as CineruvMedia;
  const type = wantedType(cineruvMedia.mediaType || mediaType);
  const url = streamUrl(cineruvMedia, type, season, episode);
  const start = Date.now();
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    const latencyMs = Date.now() - start;
    if (!data || data.success === false) return [] as Stream[];
    const rows = Array.isArray(data.primarySources) ? data.primarySources : [];
    const streams: Stream[] = [];
    for (let i = 0; i < rows.length; i++) {
      const source = rows[i];
      if (!source) continue;
      const mediaUrl = String(source.url || '');
      if (!/^https?:\/\//.test(mediaUrl)) continue;
      // Only real HLS sources. An iframe/embed page is never a playable stream.
      if (String(source.type || '').toLowerCase() !== 'hls' &&
          !/\/api\/proxy\/master\.m3u8/.test(mediaUrl) && !/\.m3u8(?:\?|$)/i.test(mediaUrl)) {
        continue;
      }
      const info = buildSource(data, source, mediaUrl, latencyMs, cineruvMedia);
      const stream = makeStream(config, mediaUrl, info.quality, info.server,
        streamHeaders(source), media);
      let exists = false;
      for (let j = 0; j < streams.length; j++) {
        if (streams[j].url === stream.url) { exists = true; break; }
      }
      if (exists) continue;
      streams.push(enrichMetadata(config, applySourceInfo(config, stream, info), info));
    }
    return streams;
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
      const result: Stream[] = [];
      for (let i = 0; i < streams.length; i++) {
        if (streams[i] && streams[i].url && /^https?:\/\//.test(streams[i].url)) {
          result.push(streams[i]);
        }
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
