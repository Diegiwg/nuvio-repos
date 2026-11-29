import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { fetchDetails, resolveTitle, searchMulti, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// MeowTV: TypeScript source, bundled to build/providers/meowtv.js.
// Endpoints documented in status/meowtv.json and in the legacy provider:
//   - GET  /3/search/multi (TMDB, the search used by the site bundle)
//   - POST https://api.meowtv.ru/streams/ticket -> { ticket } (single use)
//   - GET  https://api.meowtv.ru/streams/movie/<id>?s=acme&list=1
//   - GET  https://api.meowtv.ru/streams/tv/<id>/<season>/<episode>?s=acme&list=1
//         (x-stream-ticket header required)
// The streams response is an encrypted {n,d} payload opened by an obfuscated
// WASM module (/assets/s-k0..s-k3 + s-p). No direct URL was observed. The
// single-use ticket is never probed (allow_pre_fetch: false) and no embed is
// returned as a stream; getPlayableStreams() exposes the TODO.

export const config: ProviderConfig = {
  id: 'meowtv',
  name: 'MeowTV',
  base: 'https://meowtv.ru',
  // Both documented stream routes exist: /streams/movie/<id> and
  // /streams/tv/<id>/<season>/<episode>.
  supportedTypes: ['movie', 'tv'],
  // The site bundle's TMDB search used language=en-US; no localized titles
  // were observed in the documented responses (the .ru domain alone is not
  // evidence of the language of the media).
  contentLanguage: ['en'],
  // The player is expected to yield m3u8/mp4, but the observed {n,d} payload
  // contained no URL. These are expected formats, not observed playable media.
  formats: ['m3u8', 'mp4'],
  // x-stream-ticket is a single-use ticket: it must never be pre-fetched.
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const API = 'https://api.meowtv.ru';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const HEADERS: { [key: string]: string } = {
  'User-Agent': USER_AGENT,
  'Accept': 'application/json, text/html, */*',
  'Referer': config.base + '/'
};
const API_HEADERS: { [key: string]: string } = {
  'User-Agent': USER_AGENT,
  'Accept': 'application/json',
  'Origin': config.base,
  'Referer': config.base + '/'
};

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [String(userConfig.tmdbApiKey)];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

function rowYear(row: any): string {
  if (!row) return '';
  return String(row.release_date || row.first_air_date || '').slice(0, 4);
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '');
  const list = keys(userConfig);
  let index = 0;
  function next(): Promise<Media | null> {
    if (index >= list.length) return Promise.resolve(null);
    return searchMulti(query, list[index++], HEADERS).then(function (rows: any[]) {
      const usable = rows.filter(function (row: any) {
        return row && (row.media_type === type ||
          (!row.media_type && String(mediaType).toLowerCase().indexOf('movie') !== -1));
      });
      const pick = pickByTitle(usable.length ? usable : rows, query, function (row: any) {
        return row ? String(row.title || row.name || '') : '';
      });
      if (!pick || !pick.id) return null;
      const basic: Media = {
        id: String(pick.id),
        title: String(pick.title || pick.name || query),
        year: rowYear(pick),
        overview: pick.overview ? String(pick.overview) : '',
        poster: pick.poster_path ? 'https://image.tmdb.org/t/p/w500' + pick.poster_path : '',
        rating: pick.vote_average != null ? Number(pick.vote_average) : null,
        genres: [],
        cast: []
      };
      const detailKeys = keys(userConfig);
      let detailIndex = 0;
      function details(): Promise<Media | null> {
        if (detailIndex >= detailKeys.length) return Promise.resolve(null);
        return fetchDetails(basic.id, type, detailKeys[detailIndex++], HEADERS)
          .then(function (info: Media | null) { return info || details(); });
      }
      return details().then(function (info: Media | null) {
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
    }).catch(function () { return next(); });
  }
  return next();
}

// MeowTV-specific metadata hook: maps the fields a decrypted {n,d} row can
// carry (language/audio, subtitles, quality/label, size, codec, latency, TTL)
// into the stream, rendered with formatName(). It never fabricates a URL.
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = applySourceInfo(config, stream, source);
  const label = source.fansub || source.server || source.provider || source.label;
  if (label) updated.server = String(label);
  const quality = source.height || source.resolution || source.quality || source.label;
  if (quality && /\d{3,4}/.test(String(quality))) {
    updated.quality = normalizeQuality(String(quality));
  }
  const audio = source.audioLanguages || source.language || source.audio || source.lang;
  if (audio) updated.audioLanguages = Array.isArray(audio) ? audio : [String(audio)];
  const subs = source.subtitleLanguages || source.subtitles || source.captions;
  if (subs) {
    updated.subtitleLanguages = Array.isArray(subs) ? subs : [String(subs)];
  }
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.codec) updated.codec = String(source.codec);
  if (source.latencyMs) updated.latency = String(source.latencyMs) + 'ms';
  if (source.ttl || source.expiresIn) updated.expiresIn = String(source.ttl || source.expiresIn);
  updated.name = formatName(config, updated);
  return updated;
}

function streamPath(media: Media, mediaType: string, season: number, episode: number): string {
  if (wantedType(mediaType) === 'movie') {
    return '/streams/movie/' + encodeURIComponent(String(media.id)) + '?s=acme&list=1';
  }
  return '/streams/tv/' + encodeURIComponent(String(media.id)) + '/' +
    encodeURIComponent(String(parseInt(String(season), 10) || 1)) + '/' +
    encodeURIComponent(String(parseInt(String(episode), 10) || 1)) + '?s=acme&list=1';
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  // The ticket is single use: it is obtained for this one real request and
  // is never passed to pre-flight (allow_pre_fetch is false).
  return requestJson(API + '/streams/ticket', {
    method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' }
  }, API_HEADERS).then(function (ticketData: any) {
    const ticket = ticketData && ticketData.ticket;
    if (!ticket) throw new Error('no stream ticket');
    return requestJson(API + streamPath(media, mediaType, season, episode), {
      headers: { 'x-stream-ticket': String(ticket) }
    }, API_HEADERS);
  }).then(function (data: any) {
    const rows: any[] = [];
    if (data && Array.isArray(data.streams)) {
      for (let i = 0; i < data.streams.length; i++) rows.push(data.streams[i]);
    } else if (data && data.url) {
      rows.push(data);
    }
    const streams: Stream[] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!row || typeof row.url !== 'string' || !/^https?:\/\//i.test(row.url)) continue;
      const base = makeStream(config, String(row.url), row.quality || row.label || '',
        row.language || row.label || config.name, API_HEADERS, media);
      streams.push(enrichMetadata(config, applySourceInfo(config, base, row), row));
    }
    // TODO(production): the observed response is an encrypted {n,d} payload
    // decrypted by the site's obfuscated WASM module (/assets/s-k0..s-k3 + s-p).
    // Without that deobfuscator there is no direct URL to return, so the
    // result is [] even when the request succeeds. Only rows that already
    // expose a real http(s) media URL are accepted; no embed is fabricated.
    if (data && data.d && !streams.length) {
      console.log('[' + config.id + '] encrypted payload received; WASM deobfuscator pending');
    }
    return streams;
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
