import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { fetchDetails, resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// driftly: TypeScript source, bundled to build/providers/driftly.js.
// Only the two endpoints confirmed in status/driftly.json and on the live
// Vite/React app are used (both require the site's X-Driftly header):
//   - GET /api/tmdb/search/multi?query=<title> -> TMDB rows with media_type,
//     id, original_language, release_date/first_air_date, vote_average...
//   - GET /api/stream/resolve?type=<movie|tv>&id=<tmdbId>&season=&episode=&title=
//     -> array of { sourceId, type: 'hls'|'mp4', url, quality: {width,height,
//     bandwidth,codecs,videoRange}, language, captions:[{lang,label,url}] }.
// Every resolved URL is signed/short-lived (sign=&t=, token, Expires=&Signature=),
// so allow_pre_fetch is false: probing would burn a single-use, IP-bound ticket.
// The metadata below comes only from those responses; no resolution is guessed.

export const config: ProviderConfig = {
  id: 'driftly',
  name: 'driftly',
  base: 'https://driftly.live',
  // /api/tmdb/search/multi filters rows to media_type movie/tv and the
  // resolver accepts only type=movie|tv. The site has a separate Anime tab,
  // but anime is still indexed as movie/tv rows (e.g. Naruto tv/46260), not
  // as a third kind the resolver understands.
  supportedTypes: ['movie', 'tv'],
  // <html lang="en"> and the site's TMDB helper request/logo defaults are en,
  // while the Anime tab forces with_original_language=ja and anime searches
  // really return original_language=ja rows. Both are observed, neither copied.
  contentLanguage: ['en', 'ja'],
  // The resolver literally returns type 'hls' (.m3u8) and 'mp4' entries.
  formats: ['m3u8', 'mp4'],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const IMG = 'https://image.tmdb.org/t/p/w500';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const HEADERS: { [key: string]: string } = {
  'User-Agent': USER_AGENT,
  'Accept': 'application/json, text/html, */*',
  'Referer': config.base + '/',
  'X-Driftly': '1'
};
const MEDIA_HEADERS: { [key: string]: string } = {
  'User-Agent': USER_AGENT,
  'Referer': config.base + '/'
};

interface DriftlyMedia extends Media {
  kind?: string;
  siteLanguage?: string;
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [String(userConfig.tmdbApiKey)];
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
    }).catch(function () { return next(); });
  }
  return next();
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '');
  const url = config.base + '/api/tmdb/search/multi?query=' + encodeURIComponent(query);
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
    const basic: DriftlyMedia = {
      id: id,
      title: String(pick.title || pick.name || query),
      year: date.slice(0, 4),
      overview: pick.overview ? String(pick.overview) : '',
      poster: pick.poster_path ? IMG + pick.poster_path : '',
      backdrop: pick.backdrop_path ? IMG + pick.backdrop_path : '',
      rating: pick.vote_average != null ? Number(pick.vote_average) : null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: [],
      kind: type,
      siteLanguage: pick.original_language ? String(pick.original_language) : ''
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

// Resolver-specific hook. Values are copied only when the resolver actually
// returned them: height/width/codecs/bandwidth/videoRange, source language,
// caption language codes and the signed URL's own expiry.
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  const server = source.server || source.serverLabel || source.provider;
  if (server) updated.server = String(server);

  let audio: string[] = [];
  if (Array.isArray(source.audioTracks) && source.audioTracks.length) {
    for (let i = 0; i < source.audioTracks.length; i++) {
      const track = source.audioTracks[i] || {};
      const value = track.label || track.language || track.name || '';
      if (value && audio.indexOf(String(value)) === -1) audio.push(String(value));
    }
  }
  if (!audio.length && (source.audioLanguages || source.audio)) {
    const raw = source.audioLanguages || source.audio;
    audio = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (audio.length) {
    updated.audioLanguages = audio;
    updated.audio = audio[0];
  }

  let subtitles: string[] = [];
  if (Array.isArray(source.subtitleLanguages) && source.subtitleLanguages.length) {
    subtitles = source.subtitleLanguages;
  } else if (Array.isArray(source.captions) && source.captions.length) {
    for (let i = 0; i < source.captions.length; i++) {
      const caption = source.captions[i] || {};
      const value = caption.lang || caption.label || '';
      if (value && String(value) !== 'und' && subtitles.indexOf(String(value)) === -1) {
        subtitles.push(String(value));
      }
      if (subtitles.length >= 8) break;
    }
  }
  if (subtitles.length) updated.subtitleLanguages = subtitles;

  const quality = source.quality;
  if (quality) {
    const label = String(quality);
    // 'auto' and '4k' must not go through normalizeQuality(): it has no digits
    // for them and would silently report the invented default '1080p'.
    updated.quality = /^(?:4k|auto|\d{3,4}p)$/i.test(label) ?
      label.toLowerCase() : normalizeQuality(label);
  }
  if (source.codec) updated.codec = String(source.codec).split(',')[0];
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.hdr) updated.hdr = String(source.hdr);
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.expiresIn) updated.expiresIn = String(source.expiresIn);
  if (typeof source.latencyMs === 'number') updated.latency = String(source.latencyMs) + 'ms';

  updated.name = formatName(config, updated);
  return updated;
}

function host(url: string): string {
  const match = /^https?:\/\/([^/]+)/i.exec(String(url || ''));
  return match ? match[1] : config.name;
}

// Prefer the resolver's own quality label (quality=4K/1080p in the signed
// URL, or an explicit /1080p/ and /480/ path). Never run normalizeQuality()
// on a whole URL: its numeric file ids would be mistaken for resolutions.
function qualityOf(source: any, url: string): string {
  const text = String(url || '');
  const query = /[?&]quality=(4k|2160p|1080p|720p|480p|360p)/i.exec(text);
  if (query) return /4k|2160/i.test(query[1]) ? '4k' : normalizeQuality(query[1]);
  const path = text.replace(/\?.*$/, '');
  const segments = /\/(\d{3,4}p?)(?:\/|\.m3u8|\.mp4|$)/gi;
  let segment: RegExpExecArray | null;
  while ((segment = segments.exec(path)) !== null) {
    const value = /^\d{3,4}p$/i.test(segment[1]) ? segment[1] : segment[1] + 'p';
    // Numeric ids (e.g. /show/1396/) are not resolutions: keep scanning.
    if (/^(?:360|480|720|1080|2160)p$/i.test(value)) {
      return /2160p/i.test(value) ? '4k' : normalizeQuality(value);
    }
  }
  const q = source && source.quality ? source.quality : {};
  const height = parseInt(q.height, 10) || 0;
  const width = parseInt(q.width, 10) || 0;
  if (height >= 2160 || (width >= 3840 && height >= 1500)) return '4k';
  if (height >= 360) return normalizeQuality(height + 'p');
  return 'auto';
}

function expiresIn(url: string): string {
  const text = String(url || '');
  const signed = /[?&]t=(\d{9,})/.exec(text);
  const expires = /[?&](?:Expires|expires)=(\d{9,})/.exec(text);
  const match = signed || expires;
  if (!match) return '';
  const remaining = parseInt(match[1], 10) - Math.floor(Date.now() / 1000);
  if (remaining <= 0) return '';
  return Math.ceil(remaining / 3600) + 'h';
}

interface SourceInfo {
  quality: string;
  server: string;
  codec: string;
  bitrate: string;
  hdr: string;
  audio: string;
  captions: any[];
  expiresIn: string;
}

function sourceInfo(source: any, url: string, quality: string): SourceInfo {
  const q = source && source.quality ? source.quality : {};
  const codecs = q.codecs ? String(q.codecs) : '';
  const hdr = q.videoRange === 'PQ' || /^(?:hvc1|hev1)/i.test(codecs) ? 'HDR (PQ)' : '';
  return {
    quality: quality,
    server: host(url),
    codec: codecs,
    bitrate: q.bandwidth ? (Number(q.bandwidth) / 1000000).toFixed(1) + 'Mbps' : '',
    hdr: hdr,
    audio: source && source.language ? String(source.language) : '',
    captions: source && Array.isArray(source.captions) ? source.captions : [],
    expiresIn: expiresIn(url)
  };
}

function addStreams(list: any[], media: Media, streams: Stream[]): void {
  for (let i = 0; i < list.length; i++) {
    const source = list[i];
    if (!source || !source.url) continue;
    const url = String(source.url);
    if (!/^https?:\/\//i.test(url)) continue;
    const kind = String(source.type || '').toLowerCase();
    if (kind !== 'hls' && kind !== 'mp4' && !/\.(?:m3u8|mp4)(?:[?#]|$)/i.test(url)) continue;
    let duplicate = false;
    for (let j = 0; j < streams.length; j++) {
      if (streams[j].url === url) { duplicate = true; break; }
    }
    if (duplicate) continue;
    const info = sourceInfo(source, url, qualityOf(source, url));
    const stream = makeStream(config, url, info.quality, info.server, MEDIA_HEADERS, media);
    // applySourceInfo must not see info.quality: its normalizeQuality() would
    // erase the honest 'auto'/'4k' label. The custom enricher sets it instead.
    const safe = {
      server: info.server,
      audioLanguages: info.audio ? [info.audio] : [],
      captions: info.captions,
      codec: info.codec,
      bitrate: info.bitrate,
      hdr: info.hdr,
      expiresIn: info.expiresIn
    };
    streams.push(enrichMetadata(config, applySourceInfo(config, stream, safe), info));
  }
}

function resolveUrl(media: DriftlyMedia, mediaType: string, season: number, episode: number): string {
  const movie = media.kind === 'movie' || wantedType(mediaType) === 'movie';
  let query = 'type=' + (movie ? 'movie' : 'tv') + '&id=' + encodeURIComponent(String(media.id));
  if (!movie) {
    query += '&season=' + (parseInt(String(season), 10) || 1) +
      '&episode=' + (parseInt(String(episode), 10) || 1);
  }
  if (media.title) query += '&title=' + encodeURIComponent(media.title);
  return config.base + '/api/stream/resolve?' + query;
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  return requestJson(resolveUrl(media as DriftlyMedia, mediaType, season, episode), {}, HEADERS)
    .then(function (data: any) {
      const list = Array.isArray(data) ? data : [];
      const streams: Stream[] = [];
      addStreams(list, media, streams);
      return streams;
    })
    .catch(function () { return [] as Stream[]; });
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
