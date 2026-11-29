import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { fetchDetails, resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Q62: TypeScript source, bundled to build/providers/ds-q62.js.
// Real endpoints only (observed in the site HTML/JS bundle and confirmed live):
//   - /movie?q=<title>&page=0&size=20  and  /tvshow?q=<title>&page=0&size=20&isAnime=false
//     (0-based pagination; response.content[].translations['en-US'].title, tags,
//      originalLanguage, maxReleaseResolution, maxReleaseRipType, tmdbId)
//   - /movie/<id>/releases and /movie/<id>/release?releaseId=<rid>
//   - /tvshow/<id>/season, /season/<sid>/episode,
//     /season/<sid>/episode/<eid>/releases and .../release?releaseId=<rid>
//   - m3u8Url from the release response is relative; the site prefixes it with
//     streamProxyBaseUrl (https://proxy.7movie.ws). The query already carries
//     token=<hex>&expires=<ts>&prefix=... — a real signed proxy URL. It is
//     reusable for its 24h lifetime, but it is still signed, so pre-fetch
//     probing is disabled (allow_pre_fetch: false) and no ticket is probed.
// No embed/player URL is ever returned as a stream.

export const config: ProviderConfig = {
  id: 'ds-q62',
  name: 'Q62',
  base: 'https://q62flix.ws',
  supportedTypes: ['movie', 'tv'],
  contentLanguage: ['en'],
  formats: ['m3u8'],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const API_BASE = 'https://api.q62flix.ws';
const PROXY_BASE = 'https://proxy.7movie.ws';

const HEADERS: { [key: string]: string } = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/html, */*',
  'Referer': config.base + '/'
};

interface Q62Media extends Media {
  kind?: string;
  tmdbId?: number | null;
  maxReleaseResolution?: string;
  maxReleaseRipType?: string;
  originalLanguage?: string;
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

// Site ids are Q62 hashes, not TMDB ids; TMDB details are optional and use
// the tmdbId carried by the real search row. A failed key never breaks search.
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

function englishTranslation(row: any): any {
  const trans = (row && row.translations) || {};
  const direct = trans['en-US'] || trans.en || trans['en-GB'] || trans['en-AU'] || trans['en-CA'];
  if (direct) return direct;
  const names = Object.keys(trans);
  for (let i = 0; i < names.length; i++) {
    if (/^en/i.test(names[i]) && trans[names[i]]) return trans[names[i]];
  }
  return {};
}

function rowTitle(row: any): string {
  if (!row) return '';
  if (row.title || row.name) return String(row.title || row.name);
  const translation = englishTranslation(row);
  return String(translation.title || translation.name || '');
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const kind = type === 'movie' ? 'movie' : 'tvshow';
  let url = API_BASE + '/' + kind + '?q=' + encodeURIComponent(String(title || '').trim()) +
    '&page=0&size=20';
  if (kind === 'tvshow') url += '&isAnime=false';
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    const rows = data && Array.isArray(data.content) ? data.content : [];
    const pick = pickByTitle(rows, title, rowTitle);
    if (!pick || !pick.id) return null;
    const id = String(pick.id);
    const translation = englishTranslation(pick);
    const date = String(pick.releaseDate || pick.firstAirDate || '');
    const basic: Q62Media = {
      id: id,
      title: rowTitle(pick) || String(title),
      year: date.slice(0, 4),
      overview: translation.overview ? String(translation.overview) : '',
      poster: '',
      backdrop: '',
      rating: pick.voteAverage != null ? Number(pick.voteAverage) : null,
      genres: [],
      imdbId: pick.imdbId ? String(pick.imdbId) : null,
      runtime: pick.runtime != null ? Number(pick.runtime) : null,
      cast: [],
      kind: kind,
      tmdbId: pick.tmdbId || null,
      maxReleaseResolution: pick.maxReleaseResolution ? String(pick.maxReleaseResolution) : '',
      maxReleaseRipType: pick.maxReleaseRipType ? String(pick.maxReleaseRipType) : '',
      originalLanguage: String(pick.originalLanguage || '')
    };
    // tags[].name is a real, English-language field on every search row.
    if (Array.isArray(pick.tags)) {
      const genres: string[] = [];
      for (let i = 0; i < pick.tags.length && genres.length < 3; i++) {
        const name = pick.tags[i] && pick.tags[i].name;
        if (name && genres.indexOf(String(name)) === -1) genres.push(String(name));
      }
      basic.genres = genres;
    }
    if (!pick.tmdbId) return basic;
    return details(String(pick.tmdbId), type, userConfig).then(function (info: Media | null) {
      if (!info) return basic;
      if (!basic.title && info.title) basic.title = info.title;
      if (!basic.year && info.year) basic.year = info.year;
      if (!basic.imdbId && info.imdbId) basic.imdbId = info.imdbId;
      if (!basic.overview && info.overview) basic.overview = info.overview;
      if (info.poster) basic.poster = info.poster;
      if (info.backdrop) basic.backdrop = info.backdrop;
      if (!basic.rating && info.rating) basic.rating = info.rating;
      if (!basic.genres.length && info.genres && info.genres.length) basic.genres = info.genres;
      if (info.cast && info.cast.length) basic.cast = info.cast;
      if (!basic.runtime && typeof info.runtime === 'number') basic.runtime = info.runtime;
      return basic;
    });
  }).catch(function () { return null; });
}

// Q62-specific metadata hook. A release response exposes id, resolution,
// ripType, audioLocales/subtitleLocales plus audios[].language/channels and
// subtitles[].language/type; it also carries the signed proxy token expiry.
// The token itself is never rendered or stored; only its TTL is surfaced.
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  if (source.server) updated.server = String(source.server);
  if (source.quality) updated.quality = normalizeQuality(String(source.quality));

  if (source.audioLanguages && source.audioLanguages.length) {
    const audio: string[] = source.audioLanguages;
    updated.audioLanguages = audio;
    updated.audio = audio[0];
  }
  if (source.subtitleLanguages && source.subtitleLanguages.length) {
    updated.subtitleLanguages = source.subtitleLanguages;
  }
  if (source.expiresIn) updated.expiresIn = String(source.expiresIn);

  // Provider-only fields belong in the description, never in the short name.
  const info: string[] = [];
  if (source.releaseId) info.push('release ' + String(source.releaseId));
  if (source.ripType) info.push('rip ' + String(source.ripType));
  if (source.resolution) info.push('source ' + String(source.resolution));
  if (source.originalLanguage) info.push('original ' + String(source.originalLanguage));
  if (info.length) {
    updated.description = (updated.description || '') + ' — Q62: ' + info.join(', ');
  }

  updated.name = formatName(config, updated);
  return updated;
}

function releaseQuality(resolution: any, video: any): string {
  const text = String(resolution || '');
  if (/UHD|4K/i.test(text)) return '4k';
  if (/\d{3,4}/.test(text)) return normalizeQuality(text);
  let max = 0;
  if (Array.isArray(video)) {
    for (let i = 0; i < video.length; i++) {
      const value = parseInt(String((video[i] && video[i].resolution) || ''), 10);
      if (!isNaN(value) && value > max) max = value;
    }
  }
  // Every observed release has a resolution; this is only a safe fallback.
  return max ? normalizeQuality(String(max)) : '1080p';
}

function audioLabels(rows: any, fallback: any): string[] {
  let source = rows;
  if (!Array.isArray(source) || !source.length) source = fallback;
  const out: string[] = [];
  if (!Array.isArray(source)) return out;
  for (let i = 0; i < source.length; i++) {
    const row = source[i];
    if (!row) continue;
    const lang = typeof row === 'string' ? row : (row.language || row.lang || row.label);
    if (!lang) continue;
    const channels = typeof row === 'string' ? 0 : parseInt(String(row.channels || ''), 10);
    const value = !isNaN(channels) && channels > 0 ?
      String(lang) + ' ' + channels + 'ch' : String(lang);
    if (out.indexOf(value) === -1) out.push(value);
  }
  return out;
}

function subtitleLabels(rows: any, fallback: any): string[] {
  let source = rows;
  if (!Array.isArray(source) || !source.length) source = fallback;
  const out: string[] = [];
  if (!Array.isArray(source)) return out;
  for (let i = 0; i < source.length; i++) {
    const row = source[i];
    if (!row) continue;
    const value = typeof row === 'string' ? row : (row.language || row.lang || row.label);
    if (value && out.indexOf(String(value)) === -1) out.push(String(value));
  }
  return out;
}

function ttlLabel(expires: any): string {
  const timestamp = parseInt(String(expires || ''), 10);
  if (!timestamp || isNaN(timestamp)) return '';
  const seconds = timestamp - Math.floor(Date.now() / 1000);
  if (seconds <= 0) return '';
  const hours = Math.floor(seconds / 3600);
  if (hours >= 1) return hours + 'h';
  const minutes = Math.floor(seconds / 60);
  if (minutes >= 1) return minutes + 'm';
  return seconds + 's';
}

function proxyUrl(release: any): string {
  if (!release) return '';
  const path = String(release.m3u8Url || '');
  if (!path) return '';
  if (/^https?:\/\//.test(path)) return path;
  // The relative path is only usable through the observed signed proxy;
  // without a token there is no real playable URL to return.
  if (!release.streamToken) return '';
  return PROXY_BASE + path;
}

function buildSource(release: any, meta: any, media: Q62Media): any {
  const ripType = String((meta && meta.ripType) || media.maxReleaseRipType || '');
  const resolution = String((meta && meta.resolution) || media.maxReleaseResolution || '');
  return {
    quality: releaseQuality(resolution, release && release.video),
    resolution: resolution,
    ripType: ripType,
    releaseId: String((release && release.id) || (meta && meta.id) || ''),
    server: 'Q62 proxy' + (ripType ? ' ' + ripType : ''),
    audioLanguages: audioLabels(release && release.audios, meta && meta.audioLocales),
    subtitleLanguages: subtitleLabels(release && release.subtitles, meta && meta.subtitleLocales),
    expiresIn: ttlLabel(release && release.streamTokenExpires),
    originalLanguage: String((release && release.originalLanguage) || media.originalLanguage || '')
  };
}

function makeReleaseStream(release: any, meta: any, media: Media): Stream | null {
  const url = proxyUrl(release);
  if (!url) return null;
  const source = buildSource(release, meta, media as Q62Media);
  const stream = makeStream(config, url, source.quality, source.server, {
    'User-Agent': HEADERS['User-Agent'],
    'Referer': config.base + '/'
  }, media);
  return enrichMetadata(config, applySourceInfo(config, stream, source), source);
}

function hasUrl(streams: Stream[], url: string): boolean {
  for (let i = 0; i < streams.length; i++) {
    if (streams[i].url === url) return true;
  }
  return false;
}

function addRelease(media: Media, base: string, releases: any[], index: number, streams: Stream[]): Promise<Stream[]> {
  if (index >= releases.length) return Promise.resolve(streams);
  const meta = releases[index] || {};
  if (!meta.id) return addRelease(media, base, releases, index + 1, streams);
  const url = base + '/release?releaseId=' + encodeURIComponent(String(meta.id));
  return requestJson(url, {}, HEADERS).then(function (release: any) {
    const stream = makeReleaseStream(release, meta, media);
    if (stream && !hasUrl(streams, stream.url)) streams.push(stream);
    return addRelease(media, base, releases, index + 1, streams);
  }).catch(function () {
    return addRelease(media, base, releases, index + 1, streams);
  });
}

function movieStreams(media: Media, streams: Stream[]): Promise<Stream[]> {
  const url = API_BASE + '/movie/' + encodeURIComponent(String(media.id)) + '/releases';
  return requestJson(url, {}, HEADERS).then(function (releases: any) {
    if (!Array.isArray(releases) || !releases.length) return streams;
    const base = API_BASE + '/movie/' + encodeURIComponent(String(media.id));
    return addRelease(media, base, releases, 0, streams);
  }).catch(function () { return streams; });
}

function episodeStreams(media: Media, seasonId: string, episodeNumber: number, streams: Stream[]): Promise<Stream[]> {
  const url = API_BASE + '/season/' + encodeURIComponent(seasonId) + '/episode';
  return requestJson(url, {}, HEADERS).then(function (episodes: any) {
    const rows = Array.isArray(episodes) ? episodes : [];
    if (!rows.length) return streams;
    let chosen = rows[0];
    for (let i = 0; i < rows.length; i++) {
      if (parseInt(String(rows[i] && rows[i].episodeNumber), 10) === episodeNumber) {
        chosen = rows[i];
        break;
      }
    }
    if (!chosen || !chosen.id) return streams;
    const base = API_BASE + '/season/' + encodeURIComponent(seasonId) +
      '/episode/' + encodeURIComponent(String(chosen.id));
    return requestJson(base + '/releases', {}, HEADERS).then(function (releases: any) {
      if (!Array.isArray(releases) || !releases.length) return streams;
      return addRelease(media, base, releases, 0, streams);
    }).catch(function () { return streams; });
  }).catch(function () { return streams; });
}

function seasonStreams(media: Media, seasonNumber: number, episodeNumber: number, streams: Stream[]): Promise<Stream[]> {
  const url = API_BASE + '/tvshow/' + encodeURIComponent(String(media.id)) + '/season';
  return requestJson(url, {}, HEADERS).then(function (seasons: any) {
    const rows = Array.isArray(seasons) ? seasons : [];
    if (!rows.length) return streams;
    let chosen = rows[0];
    for (let i = 0; i < rows.length; i++) {
      if (parseInt(String(rows[i] && rows[i].seasonNumber), 10) === seasonNumber) {
        chosen = rows[i];
        break;
      }
    }
    if (!chosen || !chosen.id) return streams;
    return episodeStreams(media, String(chosen.id), episodeNumber, streams);
  }).catch(function () { return streams; });
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  if (wantedType(mediaType) === 'movie') return movieStreams(media, []);
  return seasonStreams(media, parseInt(String(season), 10) || 1,
    parseInt(String(episode), 10) || 1, []);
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
