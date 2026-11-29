import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { fetchDetails, resolveTitle, searchMulti, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// MovieNerds: TypeScript source, bundled to build/providers/movienerds.js.
// Only endpoints observed in the legacy provider / status file are used:
//   - GET https://api.themoviedb.org/3/search/multi (public key from the site
//     bundle, also accepted via userConfig.tmdbApiKey) — search rows carry ids;
//   - GET https://api.movienerds.online/api/stream?tmdbId=...&type=movie|tv&
//     title=...&season=...&episode=...&language=en with x-client-app and
//     x-app-key headers (both are mandatory: 403 without them);
//   - GET https://api.movienerds.online/api/stream/subtitles?tmdbId=...&type=...
//     as a fallback when the stream response has no subtitle rows.
// Live checks: Inception (movie 27205) returned 11 HLS sources + 25 subtitles;
// Breaking Bad (tv 1396) S01E01 returned 8 HLS sources. Every source has
// type 'hls' and an .m3u8 URL (direct or /api/stream/proxy.m3u8?b64=...), and
// a proxied playlist GET returned HTTP 200 with #EXTM3U. The API labels its
// defaultLanguage 'en' and metadata.originalLanguage 'en'; subtitle tracks
// (including pt-BR) are tracks, not site content languages.
// /api/stream is cached only 15s (CDN 30s) and rawUrl carries an Expires=
// signature, so shared preflight must not re-probe those signed URLs.

export const config: ProviderConfig = {
  id: 'movienerds',
  name: 'MovieNerds',
  base: 'https://movienerds.site',
  // Confirmed with real API calls: type=movie (Inception) and type=tv with
  // season/episode (Breaking Bad S01E01) both return playable HLS sources.
  supportedTypes: ['movie', 'tv'],
  // The API reports defaultLanguage 'en' and metadata.originalLanguage 'en';
  // TMDB rows and details are read in en-US. Other languages appear only as
  // subtitle tracks (por/pob/spa/...) or dubbed source variants.
  contentLanguage: ['en'],
  // All observed sources are type 'hls' with .m3u8 URLs; no mp4 was returned.
  formats: ['m3u8'],
  // Signed/expiring b64 URLs, short API cache (max-age=15, s-maxage=30),
  // CDN no-store on the proxy playlist: never probe them in preflight.
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const API = 'https://api.movienerds.online';
const TMDB_SEARCH_KEY = '43dcff37851866de14d8acdce668a509';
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
  'Referer': config.base + '/',
  'x-client-app': 'movienerds',
  'x-app-key': 'mn_sec_2026_stream_auth'
};

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return [TMDB_SEARCH_KEY].concat(TMDB_KEYS);
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '');
  const key = keys(userConfig)[0];
  return searchMulti(query, key, HEADERS).then(function (rows: any[]) {
    const list = Array.isArray(rows) ? rows : [];
    let candidates = list.filter(function (row: any) {
      return row && String(row.media_type || '') === type;
    });
    if (!candidates.length) candidates = list;
    const pick = pickByTitle(candidates, query);
    if (!pick || !pick.id) return null;
    const id = String(pick.id);
    const basic: Media = {
      id: id,
      title: String(pick.title || pick.name || query),
      year: parseInt(String((pick.release_date || pick.first_air_date || '').slice(0, 4)), 10) || null,
      overview: pick.overview ? String(pick.overview) : '',
      poster: pick.poster_path ? 'https://image.tmdb.org/t/p/w500' + pick.poster_path : '',
      rating: pick.vote_average || null,
      imdbId: null,
      runtime: null,
      genres: [],
      cast: []
    };
    return fetchDetails(id, type, key, HEADERS).then(function (info: Media | null) {
      return info || basic;
    });
  }).catch(function () { return null; });
}

// TTL comes from the Expires= signature the API publishes in rawUrl.
function ttlFrom(rawUrl: string): string {
  const match = /Expires=(\d{9,})/.exec(String(rawUrl || ''));
  if (!match) return '';
  const left = parseInt(match[1], 10) - Math.floor(Date.now() / 1000);
  if (!(left > 0)) return '';
  if (left >= 86400) return Math.floor(left / 86400) + 'd TTL';
  if (left >= 3600) return Math.floor(left / 3600) + 'h TTL';
  return Math.ceil(left / 60) + 'm TTL';
}

// MovieNerds-specific metadata hook: all fields come from /api/stream source
// rows (providerName, quality, language, latencyMs, rawUrl) plus the real
// subtitle rows. Nothing is guessed; formatName renders only technical info.
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  const server = source.providerName || source.provider || source.displayName || source.name;
  if (server) updated.server = String(server);
  const quality = source.quality || source.resolution;
  if (quality) updated.quality = normalizeQuality(String(quality));

  const audio = source.audioLanguages || source.audio || source.language;
  if (audio) {
    const values: string[] = [];
    const list = Array.isArray(audio) ? audio : [String(audio)];
    for (let i = 0; i < list.length; i++) {
      const value = String(list[i] || '');
      if (value && values.indexOf(value) === -1) values.push(value);
    }
    if (values.length) {
      updated.audioLanguages = values;
      updated.audio = values[0];
    }
  }

  const captions = source.subtitleLanguages || source.subtitles;
  if (Array.isArray(captions) && captions.length && typeof captions[0] === 'string') {
    updated.subtitleLanguages = captions;
  }

  if (source.latencyMs !== undefined && source.latencyMs !== null) {
    const latency = Number(source.latencyMs);
    if (!isNaN(latency)) updated.latency = Math.round(latency) + 'ms';
  }
  const ttl = ttlFrom(source.rawUrl || source.url);
  if (ttl) updated.expiresIn = ttl;
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.bitrate) updated.bitrate = String(source.bitrate);

  updated.name = formatName(config, updated);
  return updated;
}

function subtitleTracks(rows: any[]): any[] {
  const out: any[] = [];
  if (!Array.isArray(rows)) return out;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] || {};
    const raw = String(row.url || '');
    if (!raw) continue;
    const file = /^https?:\/\//.test(raw) ? raw :
      API + (raw.charAt(0) === '/' ? '' : '/') + raw;
    out.push({
      file: file,
      label: String(row.label || row.language || 'Subtitle'),
      kind: 'captions'
    });
  }
  return out;
}

function subtitleLabels(rows: any[]): string[] {
  const out: string[] = [];
  if (!Array.isArray(rows)) return out;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] || {};
    const value = String(row.label || row.language || '');
    if (value && out.indexOf(value) === -1) out.push(value);
  }
  return out;
}

function playbackHeaders(url: string): { [key: string]: string } {
  // The stream rows carry the upstream site's Origin (vidrock.net), but the
  // MovieNerds proxy rejects it with 403 "Unauthorized origin". Direct HLS
  // hosts answered 200 without it, so only app-origin headers are sent.
  const headers: { [key: string]: string } = {
    'User-Agent': USER_AGENT,
    'Referer': config.base + '/'
  };
  if (/\/api\/stream\/proxy\./.test(url)) {
    headers['x-client-app'] = API_HEADERS['x-client-app'];
    headers['x-app-key'] = API_HEADERS['x-app-key'];
  }
  return headers;
}

function buildStreams(data: any, media: Media, subtitleRows: any[]): Stream[] {
  const rows = data && Array.isArray(data.sources) ? data.sources : [];
  const tracks = subtitleTracks(subtitleRows);
  const labels = subtitleLabels(subtitleRows);
  const streams: Stream[] = [];
  for (let i = 0; i < rows.length; i++) {
    const source = rows[i] || {};
    const url = String(source.url || '');
    if (!/^https?:\/\//.test(url)) continue;
    if (source.type && String(source.type) !== 'hls') continue;
    if (!/\.m3u8(?:[?#]|$)/i.test(url)) continue;
    let duplicate = false;
    for (let j = 0; j < streams.length; j++) {
      if (streams[j].url === url) { duplicate = true; break; }
    }
    if (duplicate) continue;

    const info: any = Object.assign({}, source);
    info.subtitleLanguages = labels;
    const stream = makeStream(
      config,
      url,
      String(source.quality || source.name || ''),
      String(source.providerName || source.name || config.name),
      playbackHeaders(url),
      media,
      tracks
    );
    streams.push(enrichMetadata(config, applySourceInfo(config, stream, info), info));
  }
  return streams;
}

function streamUrl(media: Media, type: string, season: number, episode: number): string {
  let url = API + '/api/stream?tmdbId=' + encodeURIComponent(String(media.id)) +
    '&type=' + type + '&title=' + encodeURIComponent(String(media.title || '')) +
    '&language=en';
  if (type === 'tv') {
    url += '&season=' + encodeURIComponent(String(parseInt(String(season), 10) || 1)) +
      '&episode=' + encodeURIComponent(String(parseInt(String(episode), 10) || 1));
  }
  return url;
}

function subtitlesUrl(media: Media, type: string): string {
  return API + '/api/stream/subtitles?tmdbId=' + encodeURIComponent(String(media.id)) +
    '&type=' + type;
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  const type = wantedType(mediaType);
  return requestJson(streamUrl(media, type, season, episode), {}, API_HEADERS)
    .then(function (data: any) {
      if (!data || !Array.isArray(data.sources)) return [] as Stream[];
      if (Array.isArray(data.subtitles) && data.subtitles.length) {
        return buildStreams(data, media, data.subtitles);
      }
      return requestJson(subtitlesUrl(media, type), {}, API_HEADERS)
        .then(function (res: any) {
          return buildStreams(data, media, (res && res.subtitles) || []);
        })
        .catch(function () { return buildStreams(data, media, []); });
    })
    .catch(function (err: any) {
      console.log('[' + config.id + '] stream API: ' +
        (err && err.message ? err.message : String(err)));
      return [] as Stream[];
    });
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
