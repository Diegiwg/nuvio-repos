import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// VidPlay: TypeScript source, bundled to build/providers/vidplay.js.
// Endpoints documented in status/vidplay.json and in the legacy provider:
//   - GET https://api.themoviedb.org/3/search/movie?query=<title>&api_key=<key>
//   - GET https://api.themoviedb.org/3/search/tv?query=<title>&api_key=<key>
//     (the key 3dad22d2c1a95c5a3ae50e086423de85 was read from the Expo bundle)
//   - https://stream.torrentio.to/movie/<TMDBID> and
//     /tv/<TMDBID>/<SEASON>/<EPISODE> -> HTTP 200 Video.js player pages (HTML)
// The player templates are iframes opened by the app, not media files. No
// direct m3u8/mp4 endpoint was observed, so this provider is unverified and
// getPlayableStreams() returns [] with a TODO (no embed is returned as a stream).

export const config: ProviderConfig = {
  id: 'vidplay',
  name: 'VidPlay',
  base: 'https://vidplay.to',
  // Both documented search paths exist: /search/movie and /search/tv, and
  // both player templates (movie/tv) were observed in the bundle.
  supportedTypes: ['movie', 'tv'],
  // The observed TMDB search and the English app/help text are the only
  // language evidence; no localized catalog was documented for this site.
  contentLanguage: ['en'],
  // The player URLs answer with an HTML Video.js page, never with a media file.
  formats: ['embed'],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const TMDB_BASE = 'https://api.themoviedb.org/3';
const BUNDLE_KEY = '3dad22d2c1a95c5a3ae50e086423de85';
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
  return [BUNDLE_KEY].concat(TMDB_KEYS);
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
    const url = TMDB_BASE + '/search/' + type + '?query=' + encodeURIComponent(query) +
      '&api_key=' + encodeURIComponent(list[index++]);
    return requestJson(url, {}, HEADERS).then(function (data: any) {
      const rows = (data && Array.isArray(data.results)) ? data.results : [];
      const pick = pickByTitle(rows, query, function (row: any) {
        return row ? String(row.title || row.name || '') : '';
      });
      if (!pick || !pick.id) return next();
      const media: Media = {
        id: String(pick.id),
        title: String(pick.title || pick.name || query),
        year: rowYear(pick),
        overview: pick.overview ? String(pick.overview) : '',
        poster: pick.poster_path ? 'https://image.tmdb.org/t/p/w500' + pick.poster_path : '',
        rating: pick.vote_average != null ? Number(pick.vote_average) : null,
        genres: [],
        cast: []
      };
      return media;
    }).catch(function () { return next(); });
  }
  return next();
}

// VidPlay-specific metadata hook. The app's player templates expose only the
// TMDB id in their URL; any technical field the player later reports (server,
// quality, audio, subtitles, size, codec, latency, TTL) is mapped here into
// the stream through formatName(). It never invents a media URL.
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = applySourceInfo(config, stream, source);
  const label = source.fansub || source.server || source.provider || source.template;
  if (label) updated.server = String(label);
  const quality = source.height || source.resolution || source.quality;
  if (quality) updated.quality = normalizeQuality(String(quality));
  if (source.audioLanguages || source.audio) {
    const raw = source.audioLanguages || source.audio;
    updated.audioLanguages = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (source.subtitleLanguages || source.captions || source.subtitles) {
    const raw = source.subtitleLanguages || source.captions || source.subtitles;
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

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  // TODO(production): the only playback URLs in the Expo bundle are the
  // stream.torrentio.to player templates (movie/<TMDBID> and
  // tv/<TMDBID>/<SEASON>/<EPISODE>). They answer HTTP 200 with a Video.js HTML
  // page, not with an HLS/mp4 media file; player.videasy.net is only mentioned
  // in help text. An embed page must never be returned as a stream. A playable
  // provider needs an observed direct media URL from a real resolution
  // endpoint. Until then, deliberately return no stream.
  return Promise.resolve([]);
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
