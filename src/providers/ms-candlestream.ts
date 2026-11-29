import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { request, requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// CandleStream: TypeScript source, bundled to build/providers/ms-candlestream.js.
// Real endpoints only (discovered in /assets/site.bundle.min.js and
// /assets/watch.bundle.min.js, then confirmed with live requests):
//   - /api/tmdb?endpoint=/search/multi&query=... (site TMDB proxy, JSON)
//   - /api/tmdb?endpoint=/movie/<id> or /tv/<id> (details)
//   - /api/candle-servers (list of real upstream source APIs)
//   - /api/candle-source?type=&id=&server=candle&noAutoFallback=1&api=<api>
//     (returns sources with a signed /api/candle-proxy?v=2&token=... HLS URL)
// The signed proxy URL returned a real #EXTM3U playlist on GET. It is a
// short-lived ticket, so the URL is never probed here (allow_pre_fetch=false)
// and no iframe/embed is ever returned as a stream.

export const config: ProviderConfig = {
  id: 'ms-candlestream',
  name: 'CandleStream',
  base: 'https://candlestream.xyz',
  supportedTypes: ['movie', 'tv'],
  contentLanguage: ['en'],
  formats: ['m3u8'],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const HEADERS: { [key: string]: string } = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/html, */*',
  'x-candlestream-client': 'web',
  'Referer': config.base + '/'
};

// Upstream API names are the real entries returned by /api/candle-servers.
const API_NAMES = ['ophim', 'hollymoviehd', 'allmovies', 'yflix', 'hdhub', 'vidzee'];

interface CandleMedia extends Media {
  mediaType?: string;
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

function tmdbProxy(endpoint: string, extra: string): Promise<any> {
  const url = config.base + '/api/tmdb?endpoint=' + encodeURIComponent(endpoint) +
    (extra || '');
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    return data && data.ok ? data.data : null;
  }).catch(function () { return null; });
}

function searchUrl(query: string): string {
  return config.base + '/api/tmdb?endpoint=' + encodeURIComponent('/search/multi') +
    '&query=' + encodeURIComponent(query) + '&page=1&include_adult=false';
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  return requestJson(searchUrl(String(title || '')), {}, HEADERS).then(function (data: any) {
    const payload = data && data.ok ? data.data : null;
    const rows = payload && Array.isArray(payload.results) ? payload.results : [];
    const sameType = rows.filter(function (row: any) {
      return row && (String(row.media_type || '') === type || (type === 'tv' && row.name));
    });
    const pick = pickByTitle(sameType.length ? sameType : rows, String(title || ''), function (row: any) {
      return row ? String(row.title || row.name || '') : '';
    });
    if (!pick || !pick.id) return null;
    const id = String(pick.id);
    const date = String(pick.release_date || pick.first_air_date || '');
    const basic: CandleMedia = {
      id: id,
      title: String(pick.title || pick.name || title),
      year: date.slice(0, 4),
      overview: pick.overview ? String(pick.overview) : '',
      poster: pick.poster_path ? 'https://image.tmdb.org/t/p/w500' + pick.poster_path : '',
      backdrop: pick.backdrop_path ? 'https://image.tmdb.org/t/p/w1280' + pick.backdrop_path : '',
      rating: pick.vote_average != null ? Number(pick.vote_average) : null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: [],
      mediaType: type
    };
    // Details from the same site proxy; failure is non-fatal for discovery.
    return tmdbProxy('/' + type + '/' + id, '&append_to_response=credits').then(function (info: any) {
      if (info) {
        if (info.title || info.name) basic.title = String(info.title || info.name);
        if (info.imdb_id) basic.imdbId = String(info.imdb_id);
        if (info.overview) basic.overview = String(info.overview);
        if (info.runtime) basic.runtime = Number(info.runtime);
        if (Array.isArray(info.genres)) {
          for (let i = 0; i < info.genres.length; i++) {
            if (info.genres[i] && info.genres[i].name) basic.genres!.push(String(info.genres[i].name));
          }
        }
        if (info.credits && Array.isArray(info.credits.cast)) {
          for (let i = 0; i < info.credits.cast.length && i < 6; i++) {
            if (info.credits.cast[i] && info.credits.cast[i].name) {
              basic.cast!.push(String(info.credits.cast[i].name));
            }
          }
        }
      }
      if (!basic.cast!.length || !basic.runtime) {
        // Public TMDB details are optional; the site payload already suffices.
        return fetchDetailsIfPossible(id, type, userConfig, basic);
      }
      return basic;
    });
  }).catch(function () { return null; });
}

function fetchDetailsIfPossible(
  id: string,
  type: string,
  userConfig: any,
  basic: CandleMedia
): Promise<Media> {
  const list = keys(userConfig);
  const url = 'https://api.tmdb.org/3/' + type + '/' + id + '?api_key=' + list[0] +
    '&language=en-US&append_to_response=credits';
  return requestJson(url, {}, HEADERS).then(function (info: any) {
    if (info && info.success !== false) {
      if (!basic.runtime && info.runtime) basic.runtime = Number(info.runtime);
      if (!basic.cast!.length && info.credits && Array.isArray(info.credits.cast)) {
        for (let i = 0; i < info.credits.cast.length && i < 6; i++) {
          if (info.credits.cast[i] && info.credits.cast[i].name) {
            basic.cast!.push(String(info.credits.cast[i].name));
          }
        }
      }
    }
    return basic;
  }).catch(function () { return basic; });
}

// Site-specific metadata hook: the candle-source response exposes source
// label, quality, audio/subtitle tracks and upstream server name.
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;
  if (source.server || source.label) updated.server = String(source.server || source.label);
  const quality = source.quality || source.height || source.resolution;
  if (quality) updated.quality = normalizeQuality(String(quality));
  if (source.audio && Array.isArray(source.audio) && source.audio.length) {
    updated.audioLanguages = source.audio;
  }
  if (source.subtitles && Array.isArray(source.subtitles) && source.subtitles.length) {
    updated.subtitleLanguages = source.subtitles;
  }
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  updated.name = formatName(config, updated);
  return updated;
}

function sourceUrl(type: string, id: string, season: number, episode: number, api: string): string {
  const params = 'type=' + encodeURIComponent(type) + '&id=' + encodeURIComponent(id) +
    '&server=candle&noAutoFallback=1&api=' + encodeURIComponent(api);
  if (type === 'tv') {
    return config.base + '/api/candle-source?' + params +
      '&season=' + (parseInt(String(season), 10) || 1) +
      '&episode=' + (parseInt(String(episode), 10) || 1);
  }
  return config.base + '/api/candle-source?' + params;
}

function requestSource(
  type: string,
  id: string,
  season: number,
  episode: number,
  api: string
): Promise<any> {
  return requestJson(sourceUrl(type, id, season, episode, api), {}, HEADERS)
    .catch(function () { return null; });
}

function collectSources(payload: any, api: string): any[] {
  if (!payload || payload.ok === false || !Array.isArray(payload.sources)) return [];
  const out: any[] = [];
  const server = payload.server || payload.resolvedServer || {};
  for (let i = 0; i < payload.sources.length; i++) {
    const row = payload.sources[i];
    if (!row) continue;
    const url = String(row.proxiedUrl || row.url || '');
    if (!/^https?:\/\//.test(url)) continue;
    out.push({
      url: url,
      label: row.label || '',
      server: server.name || api,
      quality: row.quality || row.height || row.resolution || '',
      audio: row.audio || row.audioLanguages || [],
      subtitles: row.subtitles || row.subtitleLanguages || [],
      size: row.size || row.filesize || '',
      codec: row.codec || '',
      bitrate: row.bitrate || ''
    });
  }
  return out;
}

function tryApis(
  type: string,
  id: string,
  season: number,
  episode: number,
  index: number,
  collected: any[]
): Promise<any[]> {
  if (index >= API_NAMES.length) return Promise.resolve(collected);
  return requestSource(type, id, season, episode, API_NAMES[index]).then(function (payload: any) {
    const found = collectSources(payload, API_NAMES[index]);
    for (let i = 0; i < found.length; i++) collected.push(found[i]);
    if (collected.length) return collected;
    return tryApis(type, id, season, episode, index + 1, collected);
  });
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  const type = wantedType(mediaType || (media as CandleMedia).mediaType || 'movie');
  return tryApis(type, String(media.id), season, episode, 0, []).then(function (sources: any[]) {
    const streams: Stream[] = [];
    for (let i = 0; i < sources.length; i++) {
      const source = sources[i];
      const stream = makeStream(config, source.url, source.quality || '1080p', source.server, {
        'User-Agent': HEADERS['User-Agent'],
        'Referer': config.base + '/',
        'x-candlestream-client': 'web'
      }, media);
      streams.push(enrichMetadata(config, applySourceInfo(config, stream, source), source));
    }
    return streams;
  });
}

export function getStreams(
  tmdbId: string,
  mediaType: string,
  season: number,
  episode: number,
  userConfig?: any
): Promise<Stream[]> {
  const id = String(tmdbId || '');
  const type = wantedType(mediaType);
  return resolveTitle(id, mediaType, keys(userConfig), HEADERS).then(function (title: string) {
    if (!title) {
      // The candle-source endpoint accepts the TMDB id directly.
      const fallback: CandleMedia = { id: id, title: id, mediaType: type };
      return getPlayableStreams(fallback, type, season, episode);
    }
    return findMedia(title, type, userConfig).then(function (media: Media | null) {
      if (!media) return getPlayableStreams({ id: id, title: title }, type, season, episode);
      return getPlayableStreams(media, type, season, episode);
    });
  }).then(function (streams: Stream[]) { return preflightStreams(streams, config); })
    .then(function (streams: Stream[]) {
      const result: Stream[] = [];
      for (let i = 0; i < streams.length; i++) {
        if (streams[i] && /^https?:\/\//.test(streams[i].url)) result.push(streams[i]);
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
