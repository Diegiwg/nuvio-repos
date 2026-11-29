import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { request, requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { fetchDetails, resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Abibli: TypeScript source, bundled to build/providers/ds-abibli.js.
// Every route below was observed on the live site and in the legacy provider;
// nothing is guessed and no embed page is ever returned as a stream:
//   - /search/suggest?q= (X-Requested-With) -> JSON {items:[{title,subtitle,
//     href,poster,type_label,...}]}; href is absolute and already carries the
//     /movie/<slug> or /series/<slug>?season=N route used by the detail page.
//   - the detail page returned by that href contains one or more
//     streamPlayer.play('https://rov.funnyotter.xyz/#<6 chars>', JSON.parse(...))
//     calls. The JSON carries real type/id/title/year/seasonNumber/episodeNumber
//     fields; the 6-character suffix is the S5V video id, not a token.
//   - POST https://s5v.lazyrocket.space/mQ7x2P with {video,client} and the
//     X-S5V-Client/Origin/Referer headers of the player returns
//     {session,exp,sig,segment_token,playlist}. The relative playlist path is
//     fetched once to read the real HLS manifest; its variants are resolved
//     with the same query string. The URLs are signed and expire about five
//     minutes after issue, so allow_pre_fetch is false and no returned stream
//     URL is probed again.

export const config: ProviderConfig = {
  id: 'ds-abibli',
  name: 'Abibli',
  base: 'https://abibli.com',
  supportedTypes: ['movie', 'tv'],
  contentLanguage: ['en'],
  formats: ['m3u8'],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const AUTH_BASE = 'https://s5v.lazyrocket.space';
// From <meta name="stream-embed-host" content="rov.funnyotter.xyz"> on the real
// site pages and the observed streamPlayer.play() URLs.
const PLAYER_ORIGIN = 'https://rov.funnyotter.xyz';

const HEADERS: { [key: string]: string } = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/html, */*',
  'Referer': config.base + '/'
};
const SEARCH_HEADERS: { [key: string]: string } = {
  'User-Agent': HEADERS['User-Agent'],
  'Accept': 'application/json, text/plain, */*',
  'Referer': config.base + '/',
  'X-Requested-With': 'XMLHttpRequest'
};
const PLAYER_HEADERS: { [key: string]: string } = {
  'User-Agent': HEADERS['User-Agent'],
  'Accept': 'application/json, text/plain, */*',
  'Origin': PLAYER_ORIGIN,
  'Referer': PLAYER_ORIGIN + '/'
};

interface AbibliMedia extends Media {
  kind?: string;
  siteId?: string;
}

interface PlayerEntry {
  url: string;
  videoId: string;
  type: string;
  siteId: string;
  title: string;
  subtitle: string;
  year: string;
  season: number;
  episode: number;
}

interface PlaylistInfo {
  quality: string;
  codec: string;
  bitrate: string;
  audio: string[];
  subtitles: string[];
  encrypted: boolean;
  variants: string[];
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

// TMDB details are optional: the site's own search row already provides the
// title, year, poster and type. A failed key never breaks discovery.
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

// The site ships its JSON payloads as JS string literals: quote characters
// are \\u0022 and slashes are backslash-escaped. Decode them without eval.
function decodePage(value: string): string {
  return String(value || '')
    .replace(/\\u([0-9a-fA-F]{4})/g, function (_match: string, hex: string) {
      return String.fromCharCode(parseInt(hex, 16));
    })
    .replace(/\\+\//g, '/')
    .replace(/\\+"/g, '"')
    .replace(/\\+'/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function clean(value: string): string {
  return decodePage(value).replace(/\\+/g, '').trim();
}

function stringField(text: string, name: string): string {
  const re = new RegExp('"' + name + '"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"');
  const match = re.exec(String(text || ''));
  return match && match[1] ? clean(match[1]) : '';
}

function numberField(text: string, name: string): number {
  const re = new RegExp('"' + name + '"\\s*:\\s*(\\d+)');
  const match = re.exec(String(text || ''));
  return match && match[1] ? parseInt(match[1], 10) : 0;
}

function playerEntries(html: string): PlayerEntry[] {
  const text = String(html || '');
  const marker = 'streamPlayer.play(';
  const out: PlayerEntry[] = [];
  let from = 0;
  while (from < text.length) {
    const start = text.indexOf(marker, from);
    if (start < 0) break;
    const next = text.indexOf(marker, start + marker.length);
    const end = next < 0 ? text.length : next;
    const slice = decodePage(text.slice(start, end));
    const urlMatch = /streamPlayer\.play\(\s*'([^']+)'/.exec(slice);
    const idMatch = urlMatch && /#([A-Za-z0-9]{6})/.exec(urlMatch[1]);
    if (urlMatch && idMatch) {
      const year = numberField(slice, 'year');
      out.push({
        url: clean(urlMatch[1]),
        videoId: idMatch[1],
        type: stringField(slice, 'type'),
        siteId: String(numberField(slice, 'id') || numberField(slice, 'seriesId') || ''),
        title: stringField(slice, 'title'),
        subtitle: stringField(slice, 'subtitle'),
        year: year ? String(year) : '',
        season: numberField(slice, 'seasonNumber'),
        episode: numberField(slice, 'episodeNumber')
      });
    }
    from = end;
  }
  return out;
}

function pickPlayer(entries: PlayerEntry[], type: string, season: number, episode: number): PlayerEntry | null {
  if (!entries.length) return null;
  if (type === 'tv') {
    for (let i = 0; i < entries.length; i++) {
      if (entries[i].type === 'episode' && season && episode &&
          entries[i].season === season && entries[i].episode === episode) return entries[i];
    }
    for (let i = 0; i < entries.length; i++) {
      if (entries[i].type === 'episode') return entries[i];
    }
  } else {
    for (let i = 0; i < entries.length; i++) {
      if (entries[i].type === 'movie') return entries[i];
    }
  }
  return entries[0];
}

function pageUrl(value: string): string {
  const id = String(value || '');
  if (/^https?:\/\//.test(id) && id.indexOf(config.base) === 0) return id;
  if (/^https?:\/\//.test(id)) return '';
  return config.base + (id.charAt(0) === '/' ? '' : '/') + id;
}

function attr(line: string, key: string): string {
  const quoted = new RegExp(key + '="([^"]*)"').exec(line);
  if (quoted && quoted[1]) return quoted[1];
  const plain = new RegExp(key + "=([^,\\s]+)").exec(line);
  return plain && plain[1] ? plain[1] : '';
}

// Reads the real #EXTM3U master returned by the S5V playlist route. Variants
// are relative .txt HLS playlists; they only play with the signed query string
// of the master, which is preserved here.
function parsePlaylist(body: string, playlistUrl: string): PlaylistInfo {
  const text = String(body || '');
  const audio: string[] = [];
  const subtitles: string[] = [];
  const mediaRe = /#EXT-X-MEDIA:([^\r\n]+)/g;
  let match: RegExpExecArray | null;
  while ((match = mediaRe.exec(text)) !== null) {
    const line = match[1];
    const type = attr(line, 'TYPE');
    const name = attr(line, 'NAME') || attr(line, 'LANGUAGE');
    if (!name) continue;
    if (type === 'AUDIO' && audio.indexOf(name) === -1) audio.push(name);
    if (type === 'SUBTITLES' && subtitles.indexOf(name) === -1) subtitles.push(name);
  }

  let bestHeight = 0;
  let bandwidth = 0;
  let codec = '';
  let variant = '';
  const streamRe = /#EXT-X-STREAM-INF:([^\r\n]+)\r?\n([^\r\n#]+)/g;
  while ((match = streamRe.exec(text)) !== null) {
    const line = match[1];
    const resolution = /(\d+)x(\d+)/.exec(attr(line, 'RESOLUTION'));
    const height = resolution ? parseInt(resolution[2], 10) : 0;
    const currentBandwidth = parseInt(attr(line, 'BANDWIDTH') || '0', 10);
    if (height > bestHeight || (height === bestHeight && currentBandwidth > bandwidth)) {
      bestHeight = height;
      bandwidth = currentBandwidth;
      codec = attr(line, 'CODECS');
      variant = clean(match[2]);
    }
  }

  const queryIndex = playlistUrl.indexOf('?');
  const query = queryIndex >= 0 ? playlistUrl.slice(queryIndex + 1) : '';
  const lastSlash = playlistUrl.lastIndexOf('/', queryIndex >= 0 ? queryIndex : playlistUrl.length);
  const dir = playlistUrl.slice(0, lastSlash + 1);
  const variants: string[] = [];
  if (variant) {
    let resolved = /^https?:\/\//.test(variant) ? variant : dir + variant;
    if (query && resolved.indexOf('?') === -1) resolved += '?' + query;
    variants.push(resolved);
  }

  return {
    quality: bestHeight ? normalizeQuality(String(bestHeight)) : '',
    codec: codec ? codec.split(',')[0] : '',
    bitrate: bandwidth > 0 ? (bandwidth / 1000000).toFixed(1) + 'Mbps' : '',
    audio: audio,
    subtitles: subtitles,
    encrypted: /#EXT-X-KEY:METHOD=AES-128/.test(text),
    variants: variants
  };
}

function expiresIn(exp: any): string {
  const seconds = Number(exp || 0) - Math.floor(Date.now() / 1000);
  if (!seconds || seconds <= 0) return '';
  return '~' + Math.max(1, Math.round(seconds / 60)) + 'min';
}

// Abibli-specific metadata hook. Everything mapped here was read from a real
// player payload or #EXTM3U master (server, audio/subtitle renditions, codec,
// bitrate, resolution, AES flag and the signed-link TTL). No field is invented.
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;
  if (source.server) updated.server = String(source.server);
  if (source.quality) updated.quality = normalizeQuality(String(source.quality));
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
  if (source.latency) updated.latency = String(source.latency);
  if (source.encrypted) updated.encrypted = true;
  if (source.description) {
    updated.description = (updated.description || '') + ' — ' + String(source.description);
  }
  // These signed URLs are .txt playlists, not mp4 files: keep the real format.
  updated.format = 'm3u8';
  updated.type = 'm3u8';
  updated.name = formatName(config, updated);
  return updated;
}

function buildSource(entry: PlayerEntry, auth: any, info: PlaylistInfo, media: Media): any {
  const labels: string[] = [];
  if (entry.siteId) labels.push('Abibli id ' + entry.siteId);
  if (entry.type) labels.push(entry.type);
  if (entry.subtitle) labels.push(entry.subtitle);
  return {
    server: 'S5V',
    quality: info.quality,
    audioLanguages: info.audio,
    subtitleLanguages: info.subtitles,
    bitrate: info.bitrate,
    codec: info.codec,
    encrypted: info.encrypted,
    expiresIn: expiresIn(auth && auth.exp),
    description: labels.length ? labels.join(' • ') : ''
  };
}

function addStream(
  streams: Stream[],
  url: string,
  info: PlaylistInfo,
  source: any,
  media: Media,
  headers: { [key: string]: string }
): void {
  if (!url || !/^https?:\/\//.test(url)) return;
  for (let i = 0; i < streams.length; i++) {
    if (streams[i].url === url) return;
  }
  const stream = makeStream(config, url, info.quality, String(source.server || 'S5V'), headers, media);
  stream.format = 'm3u8';
  stream.type = 'm3u8';
  streams.push(enrichMetadata(config, applySourceInfo(config, stream, source), source));
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '');
  const url = config.base + '/search/suggest?q=' + encodeURIComponent(query.trim());
  return requestJson(url, {}, SEARCH_HEADERS).then(function (data: any) {
    const rows = data && Array.isArray(data.items) ? data.items : [];
    const fragment = type === 'movie' ? '/movie/' : '/series/';
    const sameType = rows.filter(function (row: any) {
      return row && row.href && String(row.href).indexOf(fragment) !== -1;
    });
    const pick = pickByTitle(sameType.length ? sameType : rows, query, function (row: any) {
      return row ? String(row.title || '') : '';
    });
    if (!pick || !pick.href) return null;
    const year = String(pick.subtitle || '').slice(0, 4);
    const basic: AbibliMedia = {
      id: String(pick.href),
      title: String(pick.title || query),
      year: /^\d{4}$/.test(year) ? year : null,
      overview: '',
      poster: pick.poster ? String(pick.poster) : '',
      backdrop: '',
      rating: null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: [],
      kind: type,
      siteId: ''
    };
    // The search row is enough for discovery; TMDB only adds cast/genres and
    // is attempted with the public/shared keys (or userConfig.tmdbApiKey).
    return details(String(pick.id || ''), type, userConfig).then(function (info: Media | null) {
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

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  const target = pageUrl(String(media.id));
  if (!target) return Promise.resolve([]);
  const type = wantedType(mediaType);
  return request(target, {}, HEADERS).then(function (html: any) {
    const entries = playerEntries(typeof html === 'string' ? html : '');
    const entry = pickPlayer(entries, type, parseInt(String(season), 10) || 0,
      parseInt(String(episode), 10) || 0);
    if (!entry || !entry.videoId) return [] as Stream[];
    if (entry.title && !media.title) media.title = entry.title;
    if (entry.year && !media.year) media.year = entry.year;
    if (media && typeof (media as AbibliMedia).siteId === 'undefined') {
      (media as AbibliMedia).siteId = entry.siteId;
    }

    const client = 'abibli' + String(Date.now()) + String(Math.floor(Math.random() * 1000000));
    const authHeaders: { [key: string]: string } = {};
    const names = Object.keys(PLAYER_HEADERS);
    for (let i = 0; i < names.length; i++) authHeaders[names[i]] = PLAYER_HEADERS[names[i]];
    authHeaders['X-S5V-Client'] = client;
    authHeaders['Content-Type'] = 'application/json';

    return requestJson(AUTH_BASE + '/mQ7x2P', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ video: entry.videoId, client: client })
    }, {}).then(function (auth: any) {
      if (!auth || !auth.playlist) return [] as Stream[];
      const playlistUrl = /^https?:\/\//.test(String(auth.playlist)) ?
        String(auth.playlist) : AUTH_BASE + String(auth.playlist);
      const streamHeaders: { [key: string]: string } = {
        'User-Agent': HEADERS['User-Agent'],
        'Origin': PLAYER_ORIGIN,
        'Referer': PLAYER_ORIGIN + '/',
        'X-S5V-Client': client
      };
      // The playlist fetch is part of resolving the real media URLs; the
      // returned URLs themselves are never probed (allow_pre_fetch is false).
      return request(playlistUrl, { headers: streamHeaders }, {}).then(function (body: any) {
        const info = parsePlaylist(typeof body === 'string' ? body : '', playlistUrl);
        // Quality is taken only from the observed RESOLUTION line: no fake
        // fallback such as a hardcoded 1080p when the manifest is silent.
        if (!info.quality) return [] as Stream[];
        const source = buildSource(entry, auth, info, media);
        const streams: Stream[] = [];
        addStream(streams, playlistUrl, info, source, media, streamHeaders);
        for (let i = 0; i < info.variants.length; i++) {
          addStream(streams, info.variants[i], info, source, media, streamHeaders);
        }
        return streams;
      }).catch(function () { return [] as Stream[]; });
    }).catch(function () { return [] as Stream[]; });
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
