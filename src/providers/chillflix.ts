import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { request, requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { fetchDetails, resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Chillflix: TypeScript source, bundled to build/providers/chillflix.js.
// Real endpoints only (all read from status/chillflix.json, the legacy
// providers/chillflix.js and the site's own player-static bundles):
//   - GET /search?q=<title>                         -> HTML cards with data-id,
//     data-type (movie|tv), poster, title, rating and year. Observed: a query
//     for "breaking bad" returned /tv/1396 plus real /movie/<id> cards.
//   - GET /api/cinepro/sources?type=<movie|tv>&tmdbId=<id>[&season=&episode=]
//     -> JSON {sources, subtitles, diagnostics, playbackToken, expiresAt}.
//     The player bundle appends pt=<playbackToken> to relay URLs and uses a
//     10800s (3h) TTL. From this IP the .lol endpoint answers HTTP 502.
//   - GET /embed/movie/<id> or /embed/tv/<id>/<s>/<e> -> the player shell.
//     It is used as the Referer of the sources call; an embed page is never
//     returned as a playable stream.
// The .pw origin hardcoded in the player bundle answers /api/cinepro/sources
// with one fixed "advertise" clip for ANY tmdbId (response id
// "a0000000-advertise-...", token scope "advertise"). Those URLs are real
// media but not the requested title, so they are explicitly filtered out.

export const config: ProviderConfig = {
  id: 'chillflix',
  name: 'Chillflix',
  base: 'https://www.chillflix.lol',
  // Studied: /search?q=breaking bad answered 200 with real cards carrying
  // data-type="tv" (id 1396) and data-type="movie"; the site has separate
  // /movie/<id> and /tv/<id>/<season>/<episode> routes and matching embeds.
  supportedTypes: ['movie', 'tv'],
  // Studied: the live pages ship <html lang="en">, the search form says
  // "Search movies, shows & Live TV", metadata is TMDB en-US and no pt-BR
  // locale is present in the default page. The player's subtitle selector
  // (en/es/fr/de/it/pt) is a per-track preference, not the catalogue language.
  contentLanguage: ['en'],
  // Studied from the real player bundle: CinePro sources are type "hls" or
  // "file" (mp4); the embed HTML is not a media container and is excluded.
  // No title-bound media URL was observed from the test IP (sources: 502),
  // so these are the only playable kinds the code is allowed to expose.
  formats: ['m3u8', 'mp4'],
  // CinePro relays carry playbackToken/pt (TTL 10800s) and can be tied to a
  // playback session. Never probe a ticket; the sources call is fresh on
  // every getStreams() invocation.
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const HEADERS: { [key: string]: string } = {
  'User-Agent': USER_AGENT,
  'Accept': 'text/html,application/json, */*',
  'Referer': config.base + '/'
};
const SOURCE_HEADERS: { [key: string]: string } = {
  'User-Agent': USER_AGENT,
  'Accept': 'application/json, */*',
  'Referer': config.base + '/'
};

interface ChillMedia extends Media {
  mediaType?: string;
}

interface TimedResult {
  data: any;
  latencyMs: number;
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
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

function decode(value: string): string {
  return String(value || '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ');
}

function stripTags(value: string): string {
  return decode(String(value || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
}

// Each search card is a real HTML fragment: data-id/data-type, an <h3> title,
// a poster <img> and a rating/year line. bounding the slice at the next card
// prevents fields from bleeding into one another.
function parseCards(html: string): any[] {
  const text = typeof html === 'string' ? html : '';
  const rows: any[] = [];
  const re = /data-id="(\d+)"\s+data-type="(movie|tv)"/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const next = text.indexOf('data-id="', match.index + 1);
    const end = next !== -1 ? next : Math.min(match.index + 6000, text.length);
    const block = text.slice(match.index, end);
    const heading = /<h3[^>]*>([\s\S]*?)<\/h3>/i.exec(block);
    const alt = /<img[^>]+alt="([^"]+)"/i.exec(block);
    const title = stripTags(heading && heading[1] ? heading[1] : (alt && alt[1] ? alt[1] : ''));
    if (!title) continue;
    const yearMatch = /\b(19|20)\d{2}\b/.exec(block);
    const ratingMatch = /tabular-nums">([\d.]{1,4})/.exec(block);
    const posterMatch = /<img[^>]+src="(https?:[^"]+)"/i.exec(block);
    rows.push({
      id: match[1],
      type: match[2],
      title: title,
      year: yearMatch ? yearMatch[0] : '',
      rating: ratingMatch ? Number(ratingMatch[1]) : null,
      poster: posterMatch ? decode(posterMatch[1]) : ''
    });
  }
  return rows;
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '').trim();
  if (!query) return Promise.resolve(null);
  const url = config.base + '/search?q=' + encodeURIComponent(query);
  // The search route is HTML, so use the raw request helper (requestJson would
  // try to JSON.parse the page and throw).
  return request(url, {}, HEADERS).then(function (data: any) {
    const html = typeof data === 'string' ? data : '';
    const rows = parseCards(html);
    const sameType = rows.filter(function (row: any) { return row.type === type; });
    const pick = pickByTitle(sameType.length ? sameType : rows, query, function (row: any) {
      return row ? String(row.title || '') : '';
    });
    if (!pick || !pick.id) return null;
    const id = String(pick.id);
    const basic: ChillMedia = {
      id: id,
      title: String(pick.title || query),
      year: pick.year ? parseInt(String(pick.year).slice(0, 4), 10) : null,
      overview: '',
      poster: String(pick.poster || ''),
      backdrop: '',
      rating: pick.rating != null ? Number(pick.rating) : null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: [],
      mediaType: type
    };
    // TMDB details are optional enrichment; the site's own card is enough
    // to build a usable Media even when a public key has expired.
    return details(id, type, userConfig).then(function (info: Media | null) {
      if (!info) return basic;
      if (info.title) basic.title = info.title;
      if (info.year) basic.year = info.year;
      if (info.overview) basic.overview = info.overview;
      if (info.poster) basic.poster = info.poster;
      if (info.backdrop) basic.backdrop = info.backdrop;
      if (info.imdbId) basic.imdbId = info.imdbId;
      if (info.rating) basic.rating = info.rating;
      if (typeof info.runtime === 'number') basic.runtime = info.runtime;
      if (info.genres && info.genres.length) basic.genres = info.genres;
      if (info.cast && info.cast.length) basic.cast = info.cast;
      return basic;
    });
  }).catch(function () { return null; });
}

function embedUrl(id: string, type: string, season: number, episode: number): string {
  if (type === 'movie') return config.base + '/embed/movie/' + encodeURIComponent(id);
  return config.base + '/embed/tv/' + encodeURIComponent(id) + '/' + season + '/' + episode;
}

function sourcesUrl(id: string, type: string, season: number, episode: number): string {
  const params = 'type=' + encodeURIComponent(type) + '&tmdbId=' + encodeURIComponent(id) +
    (type === 'tv' ? '&season=' + season + '&episode=' + episode : '');
  return config.base + '/api/cinepro/sources?' + params;
}

function timedJson(url: string, headers: { [key: string]: string }): Promise<TimedResult> {
  const start = Date.now();
  return requestJson(url, {}, headers).then(function (data: any) {
    return { data: data, latencyMs: Date.now() - start };
  });
}

function normalizeUrl(value: string): string {
  return String(value || '')
    .replace(/\\\//g, '/')
    .replace(/&amp;/gi, '&')
    .replace(/^\\+/, '');
}

// The player adds pt=<playbackToken> to CinePro relay URLs (chunk 9776).
// Keep that behaviour so a relay remains playable outside the app.
function absoluteUrl(value: string, token: string): string {
  let url = normalizeUrl(value);
  if (/^\/\//.test(url)) url = 'https:' + url;
  else if (url.charAt(0) === '/') url = config.base + url;
  if (!/^https?:\/\//.test(url)) return '';
  if (token && /\/api\/(cinepro|vidlink|huhu|flixhq)\/(proxy|stream)/i.test(url) &&
      url.indexOf('pt=') === -1) {
    url += (url.indexOf('?') === -1 ? '?' : '&') + 'pt=' + encodeURIComponent(token);
  }
  return url;
}

// The .pw origin returns the same advertisement clip for every id; never
// present that clip as the requested movie/episode.
function isAdvertisement(data: any, url: string): boolean {
  const token = data && data.playbackToken ? String(data.playbackToken) : '';
  const responseId = data && data.cineproResponseId ? String(data.cineproResponseId) : '';
  return /advertise/i.test(token + ' ' + responseId) || /\/stream\/v1\/cf\//i.test(url);
}

function languageName(code: string): string {
  const value = String(code || '').toLowerCase();
  const names: { [key: string]: string } = {
    'en': 'English', 'eng': 'English', 'es': 'Spanish', 'spa': 'Spanish',
    'fr': 'French', 'fre': 'French', 'de': 'German', 'ger': 'German',
    'it': 'Italian', 'ita': 'Italian', 'pt': 'Portuguese', 'por': 'Portuguese',
    'und': 'Original'
  };
  return names[value] || (value ? value.toUpperCase() : 'Original');
}

function trackList(rows: any): string[] {
  const out: string[] = [];
  if (!Array.isArray(rows)) return out;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const value = typeof row === 'string' ? row :
      (row && (row.lang || row.language || row.label || row.name)) || '';
    const name = languageName(String(value));
    if (out.indexOf(name) === -1) out.push(name);
  }
  return out.slice(0, 6);
}

function subtitleFiles(rows: any): any[] {
  const out: any[] = [];
  if (!Array.isArray(rows)) return out;
  for (let i = 0; i < rows.length && out.length < 8; i++) {
    const row = rows[i] || {};
    const url = String(row.url || row.file || '');
    if (!/^https?:\/\//.test(url)) continue;
    const label = languageName(String(row.lang || row.language || row.label || row.name || ''));
    out.push({ file: url, label: label, kind: 'captions' });
  }
  return out;
}

function serverName(source: any, url: string): string {
  const provider = source && source.provider ? source.provider : {};
  const label = String(provider.name || provider.id || '');
  if (label) return label;
  const match = /^https?:\/\/([^\/]+)/.exec(url);
  return match ? match[1] : config.name;
}

function sourceQuality(source: any, url: string): string {
  const raw = String((source && (source.quality || source.resolution)) || '');
  const pixels = /(\d{3,4})/i.exec(raw);
  if (pixels) return normalizeQuality(pixels[1]);
  const inUrl = /(?:^|[^\d])(\d{3,4})p(?:[^\d]|$)/i.exec(url);
  if (inUrl) return normalizeQuality(inUrl[1]);
  // "Auto" is the player's own label when CinePro omits a resolution;
  // no resolution is fabricated here.
  return 'Auto';
}

function mediaTypeFromSource(value: string, url: string): string {
  const kind = String(value || '').toLowerCase();
  if (kind === 'hls' || kind === 'm3u8' || /\.m3u8(?:\?|$)/i.test(url)) return 'm3u8';
  if (kind === 'mp4' || kind === 'file' || /\.mp4(?:\?|$)/i.test(url)) return 'mp4';
  return '';
}

function bitrate(value: any): string {
  const number = Number(value) || 0;
  if (number >= 1000000) return (number / 1000000).toFixed(1) + 'Mbps';
  if (number > 0) return Math.round(number / 1000) + 'kbps';
  return String(value || '');
}

function ttl(seconds: number): string {
  const value = Math.max(0, Math.floor(Number(seconds) || 0));
  if (value >= 3600) return (value / 3600).toFixed(1).replace(/\.0$/, '') + 'h';
  if (value >= 60) return Math.round(value / 60) + 'min';
  return value + 's';
}

function remainingTtl(expiresAt: any): number {
  const value = Number(expiresAt) || 0;
  if (value > 1e12) return Math.max(0, Math.floor((value - Date.now()) / 1000));
  if (value > 1e9) return Math.max(0, Math.floor(value - Date.now() / 1000));
  return 0;
}

export function enrichMetadata(configArg: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  if (source.server) updated.server = String(source.server);
  if (source.quality) updated.quality = String(source.quality);
  if (source.audio && source.audio.length) {
    updated.audioLanguages = source.audio;
    updated.audio = source.audio[0];
  }
  if (source.subtitles && source.subtitles.length) updated.subtitleLanguages = source.subtitles;
  if (source.bitrate) updated.bitrate = bitrate(source.bitrate);
  if (source.codec) updated.codec = String(source.codec);
  if (source.size) updated.size = String(source.size);
  if (source.hdr) updated.hdr = String(source.hdr);
  if (source.encrypted) updated.encrypted = true;
  // expiresAt is returned in milliseconds by CinePro; relay URLs without it
  // carry the player's pt ticket whose constant TTL is 10800s (3h).
  if (Number(source.expiresInSec) > 0) updated.expiresIn = 'TTL ' + ttl(source.expiresInSec);
  else if (source.hasTicket) updated.expiresIn = 'TTL 3h';
  if (Number(source.latencyMs) > 0) updated.latency = Math.round(Number(source.latencyMs)) + 'ms';
  if (source.type) {
    updated.format = source.type;
    updated.type = source.type;
  }

  const notes: string[] = [];
  if (source.providerId) notes.push('server id ' + String(source.providerId));
  if (source.diagnostics && source.diagnostics.length) {
    notes.push('diagnostics: ' + String(source.diagnostics).slice(0, 120));
  }
  if (notes.length) updated.description = (updated.description || '') + ' — ' + notes.join(' • ');

  // Always render technical metadata only; cast/genres stay in title/description.
  updated.name = formatName(configArg, updated);
  return updated;
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  const type = wantedType(mediaType);
  const id = String(media.id);
  const s = parseInt(String(season), 10) || 1;
  const e = parseInt(String(episode), 10) || 1;
  const referer = embedUrl(id, type, s, e);
  const headers = Object.assign({}, SOURCE_HEADERS, { 'Referer': referer });
  const streams: Stream[] = [];

  return timedJson(sourcesUrl(id, type, s, e), headers).then(function (result: TimedResult) {
    const data = result.data || {};
    const rows: any[] = Array.isArray(data.sources) ? data.sources :
      (Array.isArray(data) ? data : []);
    const globalSubs = Array.isArray(data.subtitles) ? data.subtitles : [];
    const token = data.playbackToken ? String(data.playbackToken) : '';
    const expiresInSec = remainingTtl(data.expiresAt);
    const diagnostics: string[] = [];
    if (Array.isArray(data.diagnostics)) {
      for (let d = 0; d < data.diagnostics.length; d++) {
        const diag = data.diagnostics[d] || {};
        if (diag.code) diagnostics.push(String(diag.code));
      }
    }

    for (let i = 0; i < rows.length; i++) {
      const source = rows[i] || {};
      const url = absoluteUrl(source.url, token);
      if (!url || isAdvertisement(data, url)) continue;
      const kind = mediaTypeFromSource(source.type, url);
      // Only the formats declared by this provider are playable: HLS and mp4.
      // .mkv/file relays and the player embed are deliberately not exposed.
      if (!kind) continue;

      const quality = sourceQuality(source, url);
      const server = serverName(source, url);
      const subs = trackList(globalSubs).concat(trackList(source.subtitles));
      const uniqueSubs: string[] = [];
      for (let j = 0; j < subs.length; j++) {
        if (uniqueSubs.indexOf(subs[j]) === -1) uniqueSubs.push(subs[j]);
      }
      const mediaHeaders = Object.assign({}, headers,
        source.clientPlaybackHeaders || source.headers || {});

      const stream = makeStream(config, url, quality, server, mediaHeaders, media,
        subtitleFiles(globalSubs));
      // makeStream defaults an unknown resolution to 1080p; keep the site's
      // own "Auto" label instead of inventing a resolution.
      if (quality === 'Auto') {
        stream.quality = 'Auto';
        stream.title = stream.title.replace('1080p', 'Auto');
        stream.description = stream.description.replace('1080p', 'Auto');
      }
      stream.format = kind;
      stream.type = kind;

      streams.push(enrichMetadata(config, stream, {
        server: server,
        providerId: source.provider && (source.provider.id || source.provider.name) || '',
        quality: quality,
        audio: trackList(source.audioTracks || source.audioLanguages || source.audio),
        subtitles: uniqueSubs,
        bitrate: source.bitrate,
        codec: source.codec,
        size: source.size || source.filesize,
        hdr: source.hdr || source.dolby,
        encrypted: !!source.encrypted,
        expiresInSec: expiresInSec,
        hasTicket: !!token && !!url && url.indexOf('pt=') !== -1,
        latencyMs: result.latencyMs,
        diagnostics: diagnostics,
        type: kind
      }));
    }
    // TODO: if CinePro keeps answering 502, only the embed shell remains;
    // an embed is not a stream and is never returned as one.
    return streams;
  }).catch(function () { return streams; });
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
        const stream = streams[i];
        if (!stream || !stream.url || !/^https?:\/\//.test(stream.url)) continue;
        if (/\/embed\//i.test(stream.url)) continue;
        result.push(stream);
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
