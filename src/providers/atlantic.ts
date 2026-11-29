import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { request, requestJson } from '../lib/http';
import { normalizeQuality, normalizeTitle, pickByTitle } from '../lib/matching';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Atlantic: TypeScript source, bundled to build/providers/atlantic.js.
// Real endpoints only (the same ones the legacy provider and status/atlantic.json use):
//   - https://db.hls.lol/3/search/multi and /3/<movie|tv>/<id>  (public TMDB proxy)
//   - https://pal.hls.lol/fs/embed?title=&year=&type=           (embed discovery)
//   - the embedsun.cc embed URLs returned by PAL: their HTML contains the direct
//     HLS master.m3u8 in player.setup({ sources: [{ file: ... }] }).
// The signed HLS URLs carry s=<issued at> and e=<lifetime seconds> (observed:
// 12h), so pre-flight probing is disabled and expired URLs are dropped. The
// embed/page URL itself is never returned as a playable stream.

export const config: ProviderConfig = {
  id: 'atlantic',
  name: 'Atlantic',
  base: 'https://atlantic.bz',
  supportedTypes: ['movie', 'tv'],
  contentLanguage: ['en'],
  formats: ['m3u8'],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const TMDB = 'https://db.hls.lol/3';
const PAL = 'https://pal.hls.lol/fs/embed';
const TMDB_KEY = '1865f43a0549ca50d341dd9ab8b29f49';
const IMG = 'https://image.tmdb.org/t/p/w500';
const HEADERS: { [key: string]: string } = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/html, */*',
  'Referer': config.base + '/'
};
const EMBED_HEADERS: { [key: string]: string } = {
  'User-Agent': HEADERS['User-Agent'],
  'Accept': 'text/html,application/xhtml+xml, */*',
  'Referer': config.base + '/'
};

interface AtlanticMedia extends Media {
  mediaType?: string;
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return [TMDB_KEY];
}

// The site's own TMDB proxy is the only title/details source used here; the
// shared TMDB helper hardcodes api.tmdb.org, which is not an Atlantic endpoint.
function resolveTitle(tmdbId: string, mediaType: string, userConfig: any): Promise<string> {
  const id = String(tmdbId || '');
  if (!/^\d+$/.test(id)) return Promise.resolve(/^tt\d+/.test(id) ? '' : id);
  const list = keys(userConfig);
  let index = 0;
  function next(): Promise<string> {
    if (index >= list.length) return Promise.resolve('');
    const url = TMDB + '/' + wantedType(mediaType) + '/' + id +
      '?api_key=' + list[index++] + '&language=en-US';
    return requestJson(url, {}, HEADERS).then(function (data: any) {
      if (!data || data.success === false) return next();
      return String(data.title || data.name || data.original_title || data.original_name || '');
    }).catch(function () { return next(); });
  }
  return next();
}

function siteDetails(id: string, type: string, userConfig: any): Promise<Media | null> {
  if (!id) return Promise.resolve(null);
  const url = TMDB + '/' + type + '/' + id + '?api_key=' + keys(userConfig)[0] +
    '&language=en-US&append_to_response=credits';
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    if (!data || data.success === false) return null;
    const genres: string[] = [];
    if (Array.isArray(data.genres)) {
      for (let i = 0; i < data.genres.length; i++) {
        if (data.genres[i] && data.genres[i].name) genres.push(String(data.genres[i].name));
      }
    }
    const cast: string[] = [];
    if (data.credits && Array.isArray(data.credits.cast)) {
      for (let i = 0; i < data.credits.cast.length && i < 6; i++) {
        if (data.credits.cast[i] && data.credits.cast[i].name) cast.push(String(data.credits.cast[i].name));
      }
    }
    const runtime = data.runtime || (Array.isArray(data.episode_run_time) ?
      data.episode_run_time[0] : data.episode_run_time);
    const number = parseInt(runtime, 10);
    return {
      id: id,
      title: String(data.title || data.name || data.original_title || ''),
      year: String(String(data.release_date || data.first_air_date || '').slice(0, 4)),
      imdbId: data.imdb_id ? String(data.imdb_id) : null,
      overview: data.overview ? String(data.overview) : '',
      poster: data.poster_path ? IMG + data.poster_path : '',
      backdrop: data.backdrop_path ? IMG + data.backdrop_path : '',
      rating: data.vote_average != null ? Number(data.vote_average) : null,
      genres: genres,
      runtime: isNaN(number) ? null : number,
      cast: cast
    };
  }).catch(function () { return null; });
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '');
  const url = TMDB + '/search/multi?query=' + encodeURIComponent(query) +
    '&page=1&api_key=' + keys(userConfig)[0];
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
    const basic: AtlanticMedia = {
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
      mediaType: type
    };
    return siteDetails(id, type, userConfig).then(function (info: Media | null) {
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

// Atlantic-specific metadata hook. The FileSuN embed exposes bitrate, quality
// label, poster and caption tracks in player.setup(); the HLS query exposes the
// signature lifetime. These are folded into the stream and rendered by
// formatName() as technical info only (quality, server, subtitles, bitrate, TTL).
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  const label = source.serverLabel || source.fansub || source.server || source.provider;
  if (label) updated.server = String(label);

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
      const caption = source.captions[i];
      const value = typeof caption === 'string' ? caption :
        ((caption && (caption.label || caption.language)) || '');
      if (value && subtitles.indexOf(String(value)) === -1) subtitles.push(String(value));
    }
  }
  if (subtitles.length) updated.subtitleLanguages = subtitles;

  if (source.height || source.resolution || source.quality) {
    updated.quality = normalizeQuality(String(source.height || source.resolution || source.quality));
  }
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.latencyMs) updated.latency = String(source.latencyMs) + 'ms';
  if (source.image && /^https?:\/\//.test(String(source.image))) {
    updated.poster = String(source.image);
  }

  // s = issue time (epoch seconds), e = lifetime (seconds). Drop nothing here:
  // expired URLs are filtered before makeStream; this only renders the TTL.
  const ttl = expiryData(String(source.url || updated.url || '')).ttl;
  const remaining = formatTtl(ttl);
  if (remaining) updated.expiresIn = remaining;

  updated.name = formatName(config, updated);
  return updated;
}

function normalizeUrl(value: string): string {
  return String(value || '')
    .replace(/\\\//g, '/')
    .replace(/\\u002F/gi, '/')
    .replace(/&amp;/g, '&')
    .replace(/^\\+/, '');
}

function isMediaUrl(url: string): boolean {
  const value = String(url || '');
  if (!/^https?:\/\//i.test(value)) return false;
  if (!/\.m3u8(?:[?#]|$)/i.test(value)) return false;
  // A stale embed/page URL must never be handed to Nuvio as a stream.
  if (/atlantic\.(?:bz|st)|fprime\.at/i.test(value)) return false;
  if (/\.html?(?:[?#]|$)/i.test(value)) return false;
  return true;
}

function expiryData(url: string): { expiresAt: number, ttl: number } {
  const issued = parseInt((String(url).match(/[?&]s=(\d+)/) || [])[1] || '0', 10);
  const lifetime = parseInt((String(url).match(/[?&]e=(\d+)/) || [])[1] || '0', 10);
  if (!issued || !lifetime) return { expiresAt: 0, ttl: 0 };
  const expiresAt = issued + lifetime;
  return { expiresAt: expiresAt, ttl: expiresAt - Math.floor(Date.now() / 1000) };
}

function isExpired(url: string): boolean {
  const data = expiryData(url);
  return data.expiresAt > 0 && data.ttl <= 60;
}

function formatTtl(seconds: number): string {
  if (!seconds || seconds <= 0) return '';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return Math.max(1, minutes) + 'm';
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours + 'h' + (rest ? rest + 'm' : '');
}

function formatBitrate(value: string): string {
  const bits = parseInt(String(value || ''), 10);
  if (!bits || bits <= 0) return '';
  return (bits / 1000000).toFixed(1) + 'Mbps';
}

function serverLabel(embedName: string, url: string): string {
  const parts: string[] = [];
  if (embedName) parts.push(String(embedName));
  const host = (/^https?:\/\/([^\/]+)/i.exec(String(url)) || [])[1] || '';
  let tag = '';
  if (/vmnow/i.test(host)) tag = 'VMNOW';
  else if (/vmpx/i.test(host)) tag = 'VMPX';
  else if (/embedsun/i.test(host)) tag = 'FileSuN';
  else if (host) tag = host;
  if (tag && parts.indexOf(tag) === -1) parts.push(tag);
  return parts.join('/') || config.name;
}

function collectM3u8(html: string): string[] {
  const text = normalizeUrl(typeof html === 'string' ? html : '');
  const re = /https?:\/\/[^"'<>\s]+?\.m3u8(?:\?[^"'<>\s]*)?/gi;
  const out: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const url = match[0].replace(/[),;]+$/, '');
    if (out.indexOf(url) !== -1) continue;
    out.push(url);
  }
  return out;
}

function field(text: string, name: string): string {
  const re = new RegExp('["\']?' + name + '["\']?\\s*:\\s*["\']([^"\']{1,300})["\']', 'i');
  const match = re.exec(String(text || ''));
  return match && match[1] ? match[1] : '';
}

function collectCaptions(html: string): any[] {
  const text = String(html || '');
  const re = /\{[^{}]{0,900}?kind\s*:\s*["']captions["'][^{}]{0,900}?\}/gi;
  const tracks: any[] = [];
  const seen: { [key: string]: boolean } = {};
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const file = field(match[0], 'file');
    const label = field(match[0], 'label');
    if (!/^https?:\/\//i.test(file) || /blob:/i.test(file)) continue;
    if (/upload subtitle/i.test(label)) continue;
    const key = file + '|' + label;
    if (seen[key]) continue;
    seen[key] = true;
    tracks.push({ file: file, label: label || 'Subtitle', kind: 'captions' });
  }
  return tracks;
}

function sourceFromHtml(html: string, embedName: string, url: string): any {
  const text = typeof html === 'string' ? html : '';
  const at = text.indexOf('player.setup(');
  const block = at === -1 ? text : text.slice(at, at + 6000);
  const tracks = collectCaptions(text);
  const languages: string[] = [];
  for (let i = 0; i < tracks.length; i++) {
    if (languages.indexOf(String(tracks[i].label)) === -1) languages.push(String(tracks[i].label));
  }
  return {
    url: url,
    server: serverLabel(embedName, url),
    quality: field(block, 'label'),
    bitrate: formatBitrate(field(block, 'bitrate')),
    image: field(block, 'image'),
    subtitles: tracks,
    subtitleLanguages: languages,
    expiresIn: formatTtl(expiryData(url).ttl)
  };
}

function addFromEmbed(html: string, embedName: string, media: Media, streams: Stream[]): void {
  const urls = collectM3u8(html);
  for (let i = 0; i < urls.length; i++) {
    const url = urls[i];
    if (!isMediaUrl(url) || isExpired(url)) continue;
    let exists = false;
    for (let j = 0; j < streams.length; j++) {
      if (streams[j].url === url) { exists = true; break; }
    }
    if (exists) continue;
    const source = sourceFromHtml(html, embedName, url);
    const stream = makeStream(config, url, normalizeQuality(String(source.quality || '')),
      String(source.server), {
        'User-Agent': EMBED_HEADERS['User-Agent'],
        'Referer': 'https://embedsun.cc/'
      }, media, source.subtitles);
    streams.push(enrichMetadata(config, applySourceInfo(config, stream, source), source));
  }
}

function followEmbeds(
  embeds: any[],
  media: Media,
  streams: Stream[],
  index: number
): Promise<Stream[]> {
  if (index >= embeds.length) return Promise.resolve(streams);
  const embed = embeds[index] || {};
  const url = String(embed.url || '');
  const name = String(embed.name || config.name);
  const next = function (): Promise<Stream[]> {
    return followEmbeds(embeds, media, streams, index + 1);
  };
  // PAL also returns VOE/Doodstream players; only the FileSuN (embedsun.cc)
  // embed is a documented endpoint and the only one containing the direct HLS.
  if (!/^https?:\/\/(?:www\.)?embedsun\.cc\//i.test(url)) return next();
  return request(url, {}, EMBED_HEADERS).then(function (html: any) {
    addFromEmbed(typeof html === 'string' ? html : '', name, media, streams);
    return next();
  }).catch(function () { return next(); });
}

function embedUrl(media: Media, mediaType: string, season: number, episode: number): string {
  const isMovie = wantedType(mediaType) === 'movie';
  let params = '?title=' + encodeURIComponent(String(media.title || '')) +
    '&type=' + (isMovie ? 'movie' : 'tv');
  if (media.year) params += '&year=' + encodeURIComponent(String(media.year));
  if (!isMovie) {
    params += '&seasonId=' + (parseInt(String(season), 10) || 1) +
      '&episodeId=' + (parseInt(String(episode), 10) || 1);
  }
  return PAL + params;
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.title) return Promise.resolve([]);
  return requestJson(embedUrl(media, mediaType, season, episode), {}, HEADERS)
    .then(function (data: any) {
      // PAL sometimes falls back to a different title when the year is absent;
      // never return another movie's streams as a match.
      const foundTitle = data && data.title ? normalizeTitle(String(data.title)) : '';
      const wanted = normalizeTitle(String(media.title || ''));
      if (foundTitle && wanted && foundTitle.indexOf(wanted) === -1 &&
          wanted.indexOf(foundTitle) === -1) return [];
      const foundYear = parseInt(String((data && data.year) || ''), 10);
      const mediaYear = parseInt(String(media.year || ''), 10);
      if (foundYear && mediaYear && Math.abs(foundYear - mediaYear) > 1) return [];
      const embeds = data && Array.isArray(data.embeds) ? data.embeds : [];
      return followEmbeds(embeds, media, [], 0);
    })
    .catch(function () { return []; });
}

export function getStreams(
  tmdbId: string,
  mediaType: string,
  season: number,
  episode: number,
  userConfig?: any
): Promise<Stream[]> {
  return resolveTitle(String(tmdbId || ''), mediaType, userConfig)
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
        if (stream && stream.url && isMediaUrl(stream.url) && !isExpired(stream.url)) {
          result.push(stream);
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
