import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { request, requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { fetchDetails, resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Vumeto: TypeScript source, bundled to build/providers/vumeto.js.
// Real endpoints only (all observed with live responses):
//   - https://vumeto.live/api/search?q=<title>            -> {items:[...]}
//   - https://vumeto.live/api/config                      -> {embedOrigin}
//   - https://player.vumeto.live/embed/movie/<id> and
//     https://player.vumeto.live/embed/tv/<id>/<season>/<episode>
//     HTML <meta name="vumeto-session" content="..." data-providers="...">
//   - https://player.vumeto.live/_player/health (X-Vumeto-Session)
//   - https://player.vumeto.live/_player/resolve?type=...&id=...&provider=...
//     (X-Vumeto-Session) -> {providers:[...], sources:[...]}
// The embed page is never returned as a stream. Only absolute media URLs from
// the resolve response are used: source.directUrl or an absolute source.url.
// Relative /media/... relay URLs are player-only (HTTP 403 outside the app).
// The session meta is a target-bound, effectively single-use ticket, so
// allow_pre_fetch is false and no media/signed URL is ever probed here.

export const config: ProviderConfig = {
  id: 'vumeto',
  name: 'Vumeto',
  base: 'https://vumeto.live',
  // /api/search rows expose type=movie|tv (anime is a "kind" played via
  // type=tv), and /_player/resolve accepts type=movie|tv only.
  supportedTypes: ['movie', 'tv'],
  // Both site and player ship <html lang="en"> with no locale switch; search
  // rows are titled/overviewed in English. Per-title "language" values
  // (en/pt/ja/es/...) and audioOptions language codes are audio metadata.
  contentLanguage: ['en'],
  // Playable standalone URLs are HLS. /media/*.mp4 relay sources are
  // player-only (403 outside the player) and are deliberately not exposed.
  formats: ['m3u8'],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const PLAYER = 'https://player.vumeto.live';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const HEADERS: { [key: string]: string } = {
  'User-Agent': USER_AGENT,
  'Accept': 'application/json, text/html, */*',
  'Referer': config.base + '/'
};
const EMBED_HEADERS: { [key: string]: string } = {
  'User-Agent': USER_AGENT,
  'Accept': 'text/html,application/xhtml+xml, */*',
  'Referer': config.base + '/'
};
const RESOLVE_HEADERS: { [key: string]: string } = {
  'User-Agent': USER_AGENT,
  'Accept': 'application/json, text/html, */*',
  'Referer': PLAYER + '/'
};
// Read from the embed meta data-providers attribute and /_player/health.
const DEFAULT_PROVIDERS = [
  'stream-library', 'cinelite-vault', 'uwu', 'moviebox-0930', 'streamm4u',
  'vidy-miami', 'play4u', 'hdmoviepoint', 'aniembed'
];
// Display names from the real inline player bundle / health response.
const PROVIDER_NAMES: { [key: string]: string } = {
  'stream-library': 'Astra',
  'cinelite-vault': 'Vault',
  'uwu': 'Kumo',
  'moviebox-0930': 'Orion',
  'streamm4u': 'Flux',
  'vidy-miami': 'Vega',
  'play4u': 'Nova',
  'hdmoviepoint': 'Atlas',
  'aniembed': 'Zen Anime'
};
// Legacy Vumeto key plus the shared public keys; userConfig wins.
const VUMETO_KEYS = ['1865f43a0549ae50d7878097d6244770'];

interface VumetoMedia extends Media {
  mediaType?: string;
  kind?: string;
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return VUMETO_KEYS.concat(TMDB_KEYS);
}

// TMDB details are optional: a real /api/search row is always enough to build
// a usable Media, so an unavailable key never breaks discovery.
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
  const query = String(title || '');
  const anime = String(mediaType).toLowerCase().indexOf('anime') !== -1;
  const url = config.base + '/api/search?q=' + encodeURIComponent(query);
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    const rows = data && Array.isArray(data.items) ? data.items : [];
    const matches = function (row: any): boolean {
      if (!row) return false;
      if (anime) return String(row.kind || '').toLowerCase() === 'anime';
      return String(row.type || '') === type;
    };
    const sameType = rows.filter(matches);
    const pick = pickByTitle(sameType.length ? sameType : rows, query, function (row: any) {
      return row ? String(row.title || row.originalTitle || '') : '';
    });
    if (!pick || !pick.id) return null;
    const id = String(pick.id);
    const mediaTypeFound = String(pick.type || type);
    const basic: VumetoMedia = {
      id: id,
      title: String(pick.title || pick.originalTitle || query),
      year: String(pick.year || '').slice(0, 4) || null,
      overview: pick.overview ? String(pick.overview) : '',
      poster: pick.poster ? String(pick.poster) : '',
      backdrop: pick.backdrop ? String(pick.backdrop) : '',
      rating: pick.rating != null ? Number(pick.rating) : null,
      genres: Array.isArray(pick.genres) ? pick.genres : [],
      imdbId: null,
      runtime: pick.runtime ? Number(pick.runtime) : null,
      cast: [],
      mediaType: mediaTypeFound,
      kind: String(pick.kind || '')
    };
    return details(id, mediaTypeFound, userConfig).then(function (info: Media | null) {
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

// Vumeto-specific metadata hook. /_player/resolve exposes provider display
// names, audio option keys, subtitles, a signed expire timestamp and resolve
// timing. Everything present is folded into the stream and rendered by the
// shared formatName(): quality, 🧩 server, 🔊 audio, 💬 subtitles, ⏳ TTL,
// ✅ resolve latency (no pre-flight probe is performed on ticket URLs).
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  const server = source.server || source.providerName || source.provider;
  if (server) updated.server = String(server);

  if (Array.isArray(source.audioLanguages) && source.audioLanguages.length) {
    updated.audioLanguages = source.audioLanguages;
    updated.audio = source.audioLanguages[0];
  } else if (source.audio) {
    const audio = Array.isArray(source.audio) ? source.audio : [String(source.audio)];
    updated.audioLanguages = audio;
    updated.audio = audio[0];
  }

  let subtitles: string[] = [];
  if (Array.isArray(source.subtitleLanguages) && source.subtitleLanguages.length) {
    subtitles = source.subtitleLanguages;
  } else if (Array.isArray(source.subtitles)) {
    for (let i = 0; i < source.subtitles.length; i++) {
      const sub = source.subtitles[i];
      const label = typeof sub === 'string' ? sub :
        (sub && (sub.label || sub.lang || sub.language)) || '';
      if (label && subtitles.indexOf(String(label)) === -1) subtitles.push(String(label));
    }
  }
  if (subtitles.length) updated.subtitleLanguages = subtitles;

  const quality = source.quality || source.label || source.resolution;
  if (quality) updated.quality = normalizeQuality(String(quality));
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.hdr || source.dolby) updated.hdr = String(source.hdr || source.dolby);
  if (source.encrypted) updated.encrypted = true;
  if (source.expiresIn) updated.expiresIn = String(source.expiresIn);
  if (source.latency) updated.latency = String(source.latency);

  updated.name = formatName(config, updated);
  return updated;
}

function absoluteUrl(value: string): string {
  const text = String(value || '');
  if (/^\/\//.test(text)) return 'https:' + text;
  if (/^\//.test(text)) return PLAYER + text;
  return text;
}

// source.directUrl may carry ?expire=<epoch-ms> (Kumo CDN); it is a real TTL.
function ttlFromUrl(url: string): string {
  const match = /[?&]expire=(\d{10,})/.exec(String(url || ''));
  if (!match) return '';
  const left = parseInt(match[1], 10) - Date.now();
  if (!isFinite(left) || left <= 0) return '';
  if (left < 3600000) return Math.max(1, Math.ceil(left / 60000)) + 'm';
  return Math.ceil(left / 3600000) + 'h';
}

function formatFromSource(source: any, url: string): string {
  const type = String((source && source.type) || '');
  const text = String(url || '');
  if (type.indexOf('mpegurl') !== -1 || /\.m3u8/i.test(text)) return 'm3u8';
  if (type.indexOf('mp4') !== -1 || /\.mp4/i.test(text)) return 'mp4';
  return /\.m3u8/i.test(text) ? 'm3u8' : 'mp4';
}

function pickQuality(source: any): string {
  const values = [source.quality, source.label, source.resolution];
  for (let i = 0; i < values.length; i++) {
    if (/\d{3,4}/.test(String(values[i] || ''))) return String(values[i]);
  }
  return String(source.quality || source.label || 'auto');
}

function selectedAudio(source: any, info: any): string[] {
  const out: string[] = [];
  const options = info && Array.isArray(info.audioOptions) ? info.audioOptions : [];
  let selected: any = null;
  if (source.audioOptionKey) {
    for (let i = 0; i < options.length; i++) {
      if (options[i] && String(options[i].key) === String(source.audioOptionKey)) {
        selected = options[i];
        break;
      }
    }
  }
  if (!selected) {
    for (let i = 0; i < options.length; i++) {
      const option = options[i];
      if (option && (option.checked || option.default) && option.available !== false) {
        selected = option;
        break;
      }
    }
  }
  if (selected) {
    const label = String(selected.label || selected.language || 'Audio');
    const code = String(selected.language || '');
    out.push(code && code.toLowerCase() !== label.toLowerCase() ? label + ' (' + code + ')' : label);
  } else if (source.language) {
    out.push(String(source.language));
  }
  if (source.preferredAudioLang) {
    const code = String(source.preferredAudioLang);
    let known = false;
    for (let i = 0; i < out.length; i++) {
      if (out[i].toLowerCase().indexOf(code.toLowerCase()) !== -1) known = true;
    }
    if (!known) out.push(code);
  }
  return out;
}

function subtitleInfo(source: any): { labels: string[]; files: any[] } {
  const labels: string[] = [];
  const files: any[] = [];
  const rows = Array.isArray(source.subtitles) ? source.subtitles : [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const label = typeof row === 'string' ? row : (row && (row.label || row.lang || row.language)) || '';
    if (label && labels.indexOf(String(label)) === -1) labels.push(String(label));
    if (row && typeof row === 'object') {
      const file = String(row.url || row.file || row.src || '');
      // Only absolute caption files are usable; /media/... relays are
      // player-only (HTTP 403 outside the player) and are skipped.
      if (/^https?:\/\//.test(file)) {
        files.push({ file: file, label: String(label || 'Subtitle'), kind: 'captions' });
      }
    }
  }
  const extra = source.subtitleLanguages || source.captions;
  if (Array.isArray(extra)) {
    for (let i = 0; i < extra.length; i++) {
      const label = String(extra[i] || '');
      if (label && labels.indexOf(label) === -1) labels.push(label);
    }
  }
  return { labels: labels, files: files };
}

function buildSource(source: any, payload: any, provider: string, server: string, url: string): any {
  const data = source || {};
  const info: any = (function () {
    const rows = payload && Array.isArray(payload.providers) ? payload.providers : [];
    for (let i = 0; i < rows.length; i++) {
      if (rows[i] && String(rows[i].id) === String(provider)) return rows[i];
    }
    return {};
  })();
  const subs = subtitleInfo(data);
  return {
    url: url,
    provider: provider,
    providerName: server,
    server: server,
    quality: pickQuality(data),
    label: data.label || '',
    resolution: data.resolution || '',
    type: data.type || '',
    language: data.language || '',
    audioLanguages: selectedAudio(data, info),
    subtitleLanguages: subs.labels,
    subtitleFiles: subs.files,
    bitrate: data.bitrate || info.bitrate || '',
    size: data.size || data.filesize || '',
    codec: data.codec || '',
    hdr: data.hdr || data.dolby || '',
    encrypted: !!data.encrypted,
    expiresIn: ttlFromUrl(url),
    latency: payload && typeof payload.resolveMs === 'number' && payload.resolveMs > 0 ?
      payload.resolveMs + 'ms resolve' : ''
  };
}

function addSources(data: any, provider: string, server: string, media: Media, streams: Stream[]): void {
  if (!data || !Array.isArray(data.sources)) return;
  const rows = data.sources;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] || {};
    // Only absolute media URLs are playable outside the player. Relative
    // /media/... relays are player-only (403) and are never returned.
    const raw = String(row.directUrl || row.url || '');
    if (!/^https?:\/\//.test(raw)) continue;
    const url = absoluteUrl(raw);
    let exists = false;
    for (let j = 0; j < streams.length; j++) {
      if (streams[j].url === url) { exists = true; break; }
    }
    if (exists) continue;
    const source = buildSource(row, data, provider, server, url);
    const headers: { [key: string]: string } = {
      'User-Agent': USER_AGENT,
      'Referer': PLAYER + '/'
    };
    const stream = makeStream(config, url, source.quality, server, headers, media, source.subtitleFiles);
    stream.format = formatFromSource(row, url);
    stream.type = stream.format;
    streams.push(enrichMetadata(config, applySourceInfo(config, stream, source), source));
  }
}

interface Session {
  token: string;
  providers: string[];
  names: { [key: string]: string };
}

function parseSession(html: string): Session {
  const text = String(html || '');
  const match = /name="vumeto-session"\s+content="([^"]+)"/.exec(text) ||
    /content="([^"]+)"\s+name="vumeto-session"/.exec(text);
  const token = match && match[1] ? match[1] : '';
  const meta = /data-providers="([^"]+)"/.exec(text);
  const providers = meta && meta[1] ? meta[1].split(',').filter(function (id: string) {
    return !!id;
  }) : DEFAULT_PROVIDERS.slice();
  return { token: token, providers: providers, names: {} };
}

// /_player/health is a real endpoint used by the player to list configured
// servers. It supplies the authoritative display names and primary server.
function readHealth(token: string, session: Session): Promise<Session> {
  const headers: { [key: string]: string } = {};
  const names = Object.keys(RESOLVE_HEADERS);
  for (let i = 0; i < names.length; i++) headers[names[i]] = RESOLVE_HEADERS[names[i]];
  headers['X-Vumeto-Session'] = token;
  return requestJson(PLAYER + '/_player/health', {}, headers).then(function (data: any) {
    const rows = data && Array.isArray(data.providers) ? data.providers : [];
    const ids: string[] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i] || {};
      if (row.configured && row.id && ids.indexOf(String(row.id)) === -1) {
        ids.push(String(row.id));
        if (row.name) session.names[String(row.id)] = String(row.name);
      }
    }
    const primary = (function () {
      for (let i = 0; i < rows.length; i++) {
        if (rows[i] && rows[i].primary) return String(rows[i].id);
      }
      return '';
    })();
    if (primary && ids.indexOf(primary) !== -1) {
      ids.splice(ids.indexOf(primary), 1);
      ids.unshift(primary);
    }
    if (ids.length) session.providers = ids;
    return session;
  }).catch(function () { return session; });
}

function collect(
  providers: string[],
  index: number,
  token: string,
  session: Session,
  media: Media,
  type: string,
  season: number,
  episode: number,
  streams: Stream[]
): Promise<Stream[]> {
  if (index >= providers.length) return Promise.resolve(streams);
  const provider = providers[index];
  const id = String(media.id);
  const isMovie = type === 'movie';
  let url = PLAYER + '/_player/resolve?type=' + type + '&id=' + encodeURIComponent(id);
  if (!isMovie) {
    url += '&season=' + (parseInt(String(season), 10) || 1) +
      '&episode=' + (parseInt(String(episode), 10) || 1);
  }
  url += '&provider=' + encodeURIComponent(provider);
  const headers: { [key: string]: string } = {};
  const names = Object.keys(RESOLVE_HEADERS);
  for (let i = 0; i < names.length; i++) headers[names[i]] = RESOLVE_HEADERS[names[i]];
  // The session token is a target-bound ticket: it is sent to the documented
  // resolve endpoint only, never attached to a media stream or pre-fetched.
  headers['X-Vumeto-Session'] = token;
  return requestJson(url, {}, headers).then(function (data: any) {
    const server = session.names[provider] || PROVIDER_NAMES[provider] || provider;
    addSources(data, provider, server, media, streams);
    return collect(providers, index + 1, token, session, media, type, season, episode, streams);
  }).catch(function () {
    return collect(providers, index + 1, token, session, media, type, season, episode, streams);
  });
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  const vumeto = media as VumetoMedia;
  const type = vumeto.mediaType === 'movie' || vumeto.mediaType === 'tv' ?
    vumeto.mediaType : wantedType(mediaType);
  const id = encodeURIComponent(String(media.id));
  const s = parseInt(String(season), 10) || 1;
  const e = parseInt(String(episode), 10) || 1;
  const embed = type === 'movie' ? PLAYER + '/embed/movie/' + id :
    PLAYER + '/embed/tv/' + id + '/' + s + '/' + e;
  return request(embed, {}, EMBED_HEADERS).then(function (html: any) {
    const session = parseSession(typeof html === 'string' ? html : '');
    if (!session.token) return [] as Stream[];
    return readHealth(session.token, session).then(function (ready: Session) {
      return collect(ready.providers, 0, ready.token, ready, media, type, s, e, []);
    });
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
