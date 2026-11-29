import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { fetchDetails, resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// ArrowTV: TypeScript source, bundled to build/providers/arrowtv.js.
// Real endpoints only (observed during research):
//   - https://arrowtv.net/api/search?q=<title>&type=movie|tv
//       JSON array of TMDB-style rows with id, media_type, title/name,
//       release_date/first_air_date, overview, vote_average, poster_path.
//   - https://arrowtv.net/api/media-info?id=<id>&type=movie|tv
//       JSON {id, title, poster_path, backdrop_path}.
//   - https://arrowtv.net/api/tv-episodes?id=<id>&season=<n>
//       JSON {episodes: [{episode_number, name, runtime, overview, still_path}]}.
//   - https://punkflix.net/movie/<id>.json and
//     https://punkflix.net/tv/<id>/<season>/<episode>.json
//       JSON with quality, audio, subtitles, expires_in_sec and stream.hls.
// The Cinezo embed page is NOT a stream. Only the direct signed HLS URL from
// punkflix.net is returned. stream.remux points at video/x-matroska, so it is
// deliberately excluded (the provider declares m3u8 only).
// The HLS signature lives for expires_in_sec=14400 (4h) and repeated GETs of
// the same URL returned HTTP 200 with an #EXTM3U playlist, so pre-fetch is safe.

export const config: ProviderConfig = {
  id: 'arrowtv',
  name: 'ArrowTV',
  base: 'https://arrowtv.net',
  // /api/search returns rows with media_type "movie" and "tv"; media-info and
  // tv-episodes cover both, and punkflix.net exposes Movie and Episode types.
  supportedTypes: ['movie', 'tv'],
  // The site UI is <html lang="en"> and search metadata is English; the
  // punkflix.net tracks observed in real responses are English and Hindi
  // (audio and VTT/HLS subtitles). TV tracks are often untagged ("und").
  contentLanguage: ['en', 'hi'],
  // Only stream.hls/stream.original are playable here; both are .m3u8.
  // stream.remux is video/x-matroska and is not advertised by this provider.
  formats: ['m3u8'],
  allow_pre_fetch: true,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const PUNKFLIX = 'https://punkflix.net';
const PLAYER_REFERER = 'https://player.cinezo.live/';
const TMDB_IMG = 'https://image.tmdb.org/t/p/w500';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const HEADERS: { [key: string]: string } = {
  'User-Agent': USER_AGENT,
  'Accept': 'application/json, text/html, */*',
  'Referer': config.base + '/'
};
const SOURCE_HEADERS: { [key: string]: string } = {
  'User-Agent': USER_AGENT,
  'Accept': 'application/json, application/vnd.apple.mpegurl, */*',
  'Referer': PLAYER_REFERER
};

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

function timedJson(url: string, headers: { [key: string]: string }): Promise<TimedResult> {
  const start = Date.now();
  return requestJson(url, {}, headers).then(function (data: any) {
    return { data: data, latencyMs: Date.now() - start };
  });
}

// TMDB details are optional metadata; the site search row is always enough.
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
  const url = config.base + '/api/search?q=' + encodeURIComponent(query) + '&type=' + type;
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    const rows = Array.isArray(data) ? data : [];
    const sameType = rows.filter(function (row: any) {
      return row && String(row.media_type || '') === type;
    });
    const candidates = sameType.length ? sameType : rows;
    const pick = pickByTitle(candidates, query, function (row: any) {
      return row ? String(row.title || row.name || row.original_title || row.original_name || '') : '';
    });
    if (!pick || !pick.id) return null;
    const id = String(pick.id);
    const date = String(pick.release_date || pick.first_air_date || '');
    const basic: Media = {
      id: id,
      title: String(pick.title || pick.name || query),
      year: date.slice(0, 4),
      overview: pick.overview ? String(pick.overview) : '',
      poster: pick.poster_path ? TMDB_IMG + String(pick.poster_path) : '',
      backdrop: pick.backdrop_path ? TMDB_IMG + String(pick.backdrop_path) : '',
      rating: pick.vote_average != null ? Number(pick.vote_average) : null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: []
    };
    // /api/media-info is a real site route; it confirms the TMDB id and can
    // replace the search row's artwork with the site's own paths.
    const infoUrl = config.base + '/api/media-info?id=' + encodeURIComponent(id) +
      '&type=' + type;
    return timedJson(infoUrl, HEADERS).then(function (result: TimedResult) {
      const info = result.data || {};
      if (info.title) basic.title = String(info.title);
      if (info.poster_path) basic.poster = TMDB_IMG + String(info.poster_path);
      if (info.backdrop_path) basic.backdrop = TMDB_IMG + String(info.backdrop_path);
      return details(id, type, userConfig).then(function (extra: Media | null) {
        if (!extra) return basic;
        if (extra.title) basic.title = extra.title;
        if (extra.year) basic.year = extra.year;
        if (extra.imdbId) basic.imdbId = extra.imdbId;
        if (extra.overview) basic.overview = extra.overview;
        if (extra.poster) basic.poster = extra.poster;
        if (extra.backdrop) basic.backdrop = extra.backdrop;
        if (extra.rating) basic.rating = extra.rating;
        if (typeof extra.runtime === 'number') basic.runtime = extra.runtime;
        if (extra.genres && extra.genres.length) basic.genres = extra.genres;
        if (extra.cast && extra.cast.length) basic.cast = extra.cast;
        return basic;
      });
    }).catch(function () { return basic; });
  }).catch(function () { return null; });
}

function languageName(code: string): string {
  const value = String(code || '').toLowerCase();
  const names: { [key: string]: string } = {
    'en': 'English', 'eng': 'English',
    'hi': 'Hindi', 'hin': 'Hindi',
    'und': 'Original'
  };
  return names[value] || (value ? value.toUpperCase() : 'Original');
}

function languageList(rows: any): string[] {
  const out: string[] = [];
  if (!Array.isArray(rows)) return out;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] || {};
    const name = languageName(typeof row === 'string' ? row :
      (row.language || row.lang || row.name || ''));
    if (out.indexOf(name) === -1) out.push(name);
  }
  return out.slice(0, 4);
}

function qualityFromResolution(value: string): string {
  const match = /(\d+)x(\d+)/.exec(String(value || ''));
  if (!match) return normalizeQuality(String(value || ''));
  return normalizeQuality(match[2]);
}

function ttl(seconds: number): string {
  const value = Number(seconds) || 0;
  if (value >= 3600 && value % 3600 === 0) return (value / 3600) + 'h';
  if (value >= 60 && value % 60 === 0) return (value / 60) + 'min';
  return value + 's';
}

function pad(value: number): string {
  return value < 10 ? '0' + value : String(value);
}

// ArrowTV-specific metadata hook. punkflix.net reports resolution, codec,
// bitrate, HDR flag, language-tagged audio/subtitle tracks, a 4h TTL and the
// JSON request latency; all of it is folded into the stream name via the
// shared formatName() helper.
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  if (source.server) updated.server = String(source.server);
  if (source.resolution) {
    updated.quality = qualityFromResolution(String(source.resolution));
  } else if (source.quality) {
    updated.quality = normalizeQuality(String(source.quality));
  }

  if (Array.isArray(source.audio) && source.audio.length) {
    updated.audioLanguages = source.audio.slice(0, 4);
    updated.audio = source.audio[0];
  } else if (source.audioLanguages && source.audioLanguages.length) {
    updated.audioLanguages = source.audioLanguages;
    updated.audio = source.audioLanguages[0];
  }
  if (Array.isArray(source.subtitles) && source.subtitles.length) {
    updated.subtitleLanguages = source.subtitles.slice(0, 4);
  } else if (source.subtitleLanguages && source.subtitleLanguages.length) {
    updated.subtitleLanguages = source.subtitleLanguages;
  }

  const kbps = Number(source.bitrateKbps || 0);
  if (kbps > 0) updated.bitrate = (kbps / 1000).toFixed(1) + 'Mbps';
  if (source.codec) updated.codec = String(source.codec);
  if (source.hdr && !/^sdr$/i.test(String(source.hdr))) updated.hdr = String(source.hdr);
  if (Number(source.expiresInSec) > 0) updated.expiresIn = 'TTL ' + ttl(Number(source.expiresInSec));
  if (Number(source.latencyMs) > 0) updated.latency = Math.round(Number(source.latencyMs)) + 'ms';
  if (source.size) updated.size = String(source.size);

  const details: string[] = [];
  if (source.episodeLabel) details.push(String(source.episodeLabel));
  if (source.container) details.push(String(source.container).toUpperCase());
  if (Number(source.durationMs) > 0) {
    details.push(Math.round(Number(source.durationMs) / 60000) + 'min');
  }
  if (details.length) {
    updated.description = (updated.description || '') + ' — ' + details.join(' • ');
  }

  updated.name = formatName(config, updated);
  return updated;
}

function collectHls(data: any): string[] {
  const out: string[] = [];
  const stream = data && data.stream ? data.stream : {};
  const candidates: any[] = [stream.hls, stream.original, data && data.url];
  for (let i = 0; i < candidates.length; i++) {
    const url = String(candidates[i] || '');
    if (!/^https?:\/\//.test(url) || !/\.m3u8(?:\?|$)/i.test(url)) continue;
    if (out.indexOf(url) === -1) out.push(url);
  }
  return out;
}

function subtitleFiles(data: any): any[] {
  const out: any[] = [];
  const rows = data && Array.isArray(data.subtitles) ? data.subtitles : [];
  for (let i = 0; i < rows.length && out.length < 8; i++) {
    const row = rows[i] || {};
    if (!row.url) continue;
    const label = languageName(row.language || row.lang || '') +
      (row.title ? ' ' + String(row.title) : '');
    out.push({ file: String(row.url), label: label, kind: 'captions' });
  }
  return out;
}

function serverFromUrl(url: string): string {
  const match = /^https?:\/\/([^\/]+)/.exec(String(url));
  const host = match ? match[1] : '';
  return /punkflix/.test(host) ? 'Punkflix' : (host || config.name);
}

function buildSource(data: any, url: string, latencyMs: number, episode: any): any {
  const q = data && data.quality ? data.quality : {};
  return {
    url: url,
    server: serverFromUrl(url),
    resolution: String(q.resolution || ''),
    audio: languageList(data && data.audio),
    subtitles: languageList(data && data.subtitles),
    bitrateKbps: Number(q.total_bitrate_kbps || 0),
    codec: String(q.video_codec || ''),
    hdr: String(q.hdr || ''),
    expiresInSec: Number(data && data.expires_in_sec || 0),
    latencyMs: Number(latencyMs) || 0,
    container: String(data && data.container || ''),
    durationMs: Number(data && data.duration_ms || 0),
    episodeLabel: episode && episode.name ?
      'S' + pad(episode.seasonNumber || 1) + 'E' + pad(episode.episodeNumber || 1) +
      ' ' + String(episode.name) : ''
  };
}

function episodeInfo(id: string, season: number, episode: number): Promise<any> {
  const url = config.base + '/api/tv-episodes?id=' + encodeURIComponent(id) +
    '&season=' + encodeURIComponent(String(season));
  return timedJson(url, HEADERS).then(function (result: TimedResult) {
    const rows = result.data && Array.isArray(result.data.episodes) ? result.data.episodes : [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i] || {};
      if (Number(row.episode_number) === episode) {
        return {
          name: row.name || '',
          runtime: Number(row.runtime || 0),
          overview: row.overview || '',
          still: row.still_path || '',
          seasonNumber: season,
          episodeNumber: episode
        };
      }
    }
    return null;
  }).catch(function () { return null; });
}

function punkflixUrl(id: string, isMovie: boolean, season: number, episode: number): string {
  if (isMovie) return PUNKFLIX + '/movie/' + encodeURIComponent(id) + '.json';
  return PUNKFLIX + '/tv/' + encodeURIComponent(id) + '/' +
    encodeURIComponent(String(season)) + '/' + encodeURIComponent(String(episode)) + '.json';
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  const isMovie = wantedType(mediaType) === 'movie';
  const s = parseInt(String(season), 10) || 1;
  const e = parseInt(String(episode), 10) || 1;
  const streams: Stream[] = [];
  const url = punkflixUrl(String(media.id), isMovie, s, e);
  return timedJson(url, SOURCE_HEADERS).then(function (result: TimedResult) {
    const data = result.data || {};
    const urls = collectHls(data);
    if (!urls.length) return Promise.resolve(streams);
    const extra = isMovie ? Promise.resolve(null) : episodeInfo(String(media.id), s, e);
    return extra.then(function (ep: any) {
      const display: Media = ep && ep.name ? Object.assign({}, media, {
        title: String(media.title) + ' • S' + pad(s) + 'E' + pad(e) + ' ' + String(ep.name),
        runtime: ep.runtime || media.runtime,
        overview: ep.overview || media.overview
      }) : media;
      for (let i = 0; i < urls.length; i++) {
        const stream = makeStream(
          config,
          urls[i],
          qualityFromResolution(data && data.quality ? String(data.quality.resolution || '') : ''),
          serverFromUrl(urls[i]),
          SOURCE_HEADERS,
          display,
          subtitleFiles(data)
        );
        streams.push(enrichMetadata(config, stream, buildSource(data, urls[i], result.latencyMs, ep)));
      }
      return streams;
    });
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
