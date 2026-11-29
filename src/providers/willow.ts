import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { fetchDetails, resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Willow: TypeScript source, bundled to build/providers/willow.js.
// Endpoints documented in status/willow.json and in the legacy provider:
//   - GET /api/tmdb/search/multi?query=<title>&page=1&include_adult=false
//     -> { results: [{ id, media_type, title|name, ... }] } (HTTP 200 observed)
//   - GET /api/download?id=<tmdbId>&type=movie|tv[&s=<season>&e=<episode>]
//     -> { streams: [{ url, quality, type, size }], subtitles: [...] }
//     (404 {"error":"No download links found"} for every tested id)
//   - GET /stream/movie/<id> and /stream/tv/<id>?s=&e= -> player pages whose
//     external script (aarems.org) was unreachable; no m3u8 in the HTML.
// No direct media URL was observed, so this provider is unverified and
// getPlayableStreams() returns [] with a TODO (no embed as a stream).

export const config: ProviderConfig = {
  id: 'willow',
  name: 'Willow',
  base: 'https://willowmovies.com',
  // The documented search filters media_type movie|tv and the download route
  // accepts type=movie|tv with s/e for episodes, so both are supported.
  supportedTypes: ['movie', 'tv'],
  // The observed search results were English-language TMDB titles (e.g. The
  // Shawshank Redemption); no localized catalog was documented for this site.
  contentLanguage: ['en'],
  // The /api/download schema advertises m3u8/mp4 streams, but every real call
  // returned 404 with no links; these are expected, not observed formats.
  formats: ['m3u8', 'mp4'],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const HEADERS: { [key: string]: string } = {
  'User-Agent': USER_AGENT,
  'Accept': 'application/json, text/html, */*',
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

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '');
  const url = config.base + '/api/tmdb/search/multi?query=' + encodeURIComponent(query) +
    '&page=1&include_adult=false';
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    const rows = (data && Array.isArray(data.results)) ? data.results : [];
    const usable = rows.filter(function (row: any) {
      return row && row.media_type === type;
    });
    const pick = pickByTitle(usable.length ? usable : rows, query, function (row: any) {
      return row ? String(row.title || row.name || '') : '';
    });
    if (!pick || !pick.id) return null;
    const basic: Media = {
      id: String(pick.id),
      title: String(pick.title || pick.name || query),
      year: String(pick.release_date || pick.first_air_date || '').slice(0, 4),
      overview: pick.overview ? String(pick.overview) : '',
      poster: pick.poster_path ? 'https://image.tmdb.org/t/p/w500' + pick.poster_path : '',
      rating: pick.vote_average != null ? Number(pick.vote_average) : null,
      genres: [],
      cast: []
    };
    const list = keys(userConfig);
    let index = 0;
    function next(): Promise<Media | null> {
      if (index >= list.length) return Promise.resolve(null);
      return fetchDetails(basic.id, type, list[index++], HEADERS).then(function (info: Media | null) {
        return info || next();
      });
    }
    return next().then(function (info: Media | null) {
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

// Willow-specific metadata hook: maps the fields the documented /api/download
// rows can carry (quality, type, size, language/audio, subtitles, codec,
// latency, TTL) into the stream through formatName(). It never invents a
// URL or a resolution for a 404 response.
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = applySourceInfo(config, stream, source);
  const label = source.fansub || source.server || source.provider || source.type;
  if (label) updated.server = String(label);
  const quality = source.height || source.resolution || source.quality;
  if (quality) updated.quality = normalizeQuality(String(quality));
  if (source.audioLanguages || source.language || source.audio) {
    const raw = source.audioLanguages || source.language || source.audio;
    updated.audioLanguages = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (source.subtitleLanguages || source.subtitles || source.captions) {
    const raw = source.subtitleLanguages || source.subtitles || source.captions;
    updated.subtitleLanguages = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.codec) updated.codec = String(source.codec);
  if (source.latencyMs) updated.latency = String(source.latencyMs) + 'ms';
  if (source.ttl || source.expiresIn) updated.expiresIn = String(source.ttl || source.expiresIn);
  updated.name = formatName(config, updated);
  return updated;
}

function downloadUrl(media: Media, mediaType: string, season: number, episode: number): string {
  const type = wantedType(mediaType);
  let url = config.base + '/api/download?id=' + encodeURIComponent(String(media.id)) +
    '&type=' + type;
  if (type === 'tv') {
    url += '&s=' + encodeURIComponent(String(parseInt(String(season), 10) || 1)) +
      '&e=' + encodeURIComponent(String(parseInt(String(episode), 10) || 1));
  }
  return url;
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  return requestJson(downloadUrl(media, mediaType, season, episode), {}, HEADERS)
    .then(function (data: any) {
      const rows = (data && Array.isArray(data.streams)) ? data.streams : [];
      const streams: Stream[] = [];
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        if (!row || typeof row.url !== 'string' || !/^https?:\/\//i.test(row.url)) continue;
        const base = makeStream(config, String(row.url), row.quality || '1080p',
          config.name + ' • ' + (row.quality || 'stream'), HEADERS, media,
          Array.isArray(data.subtitles) ? data.subtitles : []);
        streams.push(enrichMetadata(config, applySourceInfo(config, base, row), row));
      }
      // TODO(production): every documented /api/download call answered 404
      // {"error":"No download links found"} for the tested ids (278, 70160,
      // 1396/1/1, 171802/1/1), including source= variants. The /stream/...
      // player page loads a script from aarems.org that was unreachable, and
      // no m3u8/mp4 appears in its HTML. Only a real http(s) URL returned by
      // /api/download is accepted; no embed or invented URL is returned.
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
