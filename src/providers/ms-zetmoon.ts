import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { request } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { fetchDetails, resolveTitle, searchMulti, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// ZetMoon (Multi-Server). Endpoints observed in the pages-router bundles:
//   - TMDB /search/multi?query=<title>&with_original_language=en&page=1
//     (the site uses api.themoviedb.org/3 with its fallback base)
//   - /watch?id=<tmdbId>&s=<season>&e=<episode> (real player route)
//   - https://api.insertunit.ws/embed/imdb/<imdbId> -> HTML containing a real
//     `hls: "<url>"` field; a GET of that URL returned #EXTM3U with Russian
//     audio tracks. The URL carries a signed `t=` token, so pre-fetch is off.
// Only the direct HLS URL is returned; no embed/iframe is treated as a stream.

export const config: ProviderConfig = {
  id: 'ms-zetmoon',
  name: 'ZetMoon',
  base: 'https://zetmoon.live',
  supportedTypes: ['movie', 'tv', 'anime'],
  contentLanguage: ['en', 'ru'],
  formats: ['m3u8'],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const HEADERS: { [key: string]: string } = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/html, */*',
  'Referer': config.base + '/'
};
const EMBED = 'https://api.insertunit.ws';
const IMG = 'https://image.tmdb.org/t/p/w500';

interface ZetMedia extends Media {
  imdbId?: string | null;
}

function wantedType(mediaType: string): string {
  const value = String(mediaType).toLowerCase();
  if (value.indexOf('anime') !== -1) return 'tv';
  return value.indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '');
  const list = keys(userConfig);
  return searchMulti(query, list[0], HEADERS).then(function (rows: any[]) {
    const sameType = rows.filter(function (row: any) {
      return row && String(row.media_type || '') === type;
    });
    const picked = pickByTitle(sameType.length ? sameType : rows, query, function (row: any) {
      return row ? String(row.title || row.name || '') : '';
    });
    if (!picked || !picked.id) return null;
    const id = String(picked.id);
    const basic: ZetMedia = {
      id: id,
      title: String(picked.title || picked.name || query),
      year: String(((picked.release_date || picked.first_air_date) || '').slice(0, 4)),
      overview: picked.overview ? String(picked.overview) : '',
      poster: picked.poster_path ? IMG + picked.poster_path : '',
      backdrop: picked.backdrop_path ? IMG + picked.backdrop_path : '',
      rating: picked.vote_average ? Number(picked.vote_average) : null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: []
    };
    let index = 0;
    function next(): Promise<Media | null> {
      if (index >= list.length) return Promise.resolve(basic);
      return fetchDetails(id, type, list[index++], HEADERS).then(function (info: Media | null) {
        if (!info) return next();
        if (info.imdbId) basic.imdbId = info.imdbId;
        if (info.runtime && typeof info.runtime === 'number') basic.runtime = info.runtime;
        if (info.genres && info.genres.length) basic.genres = info.genres;
        if (info.cast && info.cast.length) basic.cast = info.cast;
        return basic;
      });
    }
    return next();
  }).catch(function () { return null; });
}

// The insertunit player page declares hls, audio tracks and captions as plain
// script fields; technical fields are folded into the stream name.
export function enrichMetadata(providerConfig: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;
  const label = source.serverLabel || source.server || source.provider;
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
  if (source.expiresIn) updated.expiresIn = String(source.expiresIn);
  if (source.latencyMs) updated.latency = String(source.latencyMs) + 'ms';
  updated.name = formatName(providerConfig, updated);
  return updated;
}

function hlsFromHtml(html: string): string {
  const text = typeof html === 'string' ? html : '';
  const match = /hls\s*:\s*["'](https?:\/\/[^"'\s]+)["']/i.exec(text);
  if (match && match[1]) return match[1].replace(/&amp;/g, '&').replace(/\\\//g, '/');
  const alt = /https?:\/\/[^"'\s]+\.m3u8[^"'\s]*/i.exec(text);
  return alt ? alt[0].replace(/&amp;/g, '&') : '';
}

function audioFromHtml(html: string): string[] {
  const text = typeof html === 'string' ? html : '';
  const match = /\bcc\s*:\s*\[([^\]]{0,600})\]/i.exec(text);
  if (!match || !match[1]) return [];
  const labels = /["']label["']\s*:\s*["']([^"']{1,60})["']/gi;
  const out: string[] = [];
  let item: RegExpExecArray | null;
  while ((item = labels.exec(match[1])) !== null) {
    if (out.indexOf(item[1]) === -1) out.push(item[1]);
  }
  return out;
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  const imdb = media && media.imdbId ? String(media.imdbId) : '';
  if (!imdb) return Promise.resolve([]);
  const url = EMBED + '/embed/imdb/' + encodeURIComponent(imdb);
  const headers: { [key: string]: string } = {
    'User-Agent': HEADERS['User-Agent'],
    'Accept': 'text/html,application/xhtml+xml, */*',
    'Referer': config.base + '/'
  };
  return request(url, {}, headers).then(function (html: any) {
    const text = typeof html === 'string' ? html : '';
    const hls = hlsFromHtml(text);
    if (!/^https?:\/\//.test(hls) || !/\.m3u8/i.test(hls)) return [] as Stream[];
    const source = {
      server: 'InsertUnit',
      quality: '1080p',
      subtitleLanguages: audioFromHtml(text)
    };
    const stream = makeStream(config, hls, '1080p', 'InsertUnit', {
      'User-Agent': HEADERS['User-Agent'],
      'Referer': EMBED + '/'
    }, media);
    return [enrichMetadata(config, applySourceInfo(config, stream, source), source)];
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
      console.log('[' + config.id + '] ' + streams.length + ' stream(s)');
      return streams;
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
