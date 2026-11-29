import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { request } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { fetchDetails, resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Nxsha: TypeScript source, bundled to build/providers/nxsha.js.
// Endpoints documented in status/nxsha.json and in the legacy provider:
//   - GET /search?q=<title> -> SSR HTML with /movie/<id> and /tv/<id> cards
//   - GET /api/home-feed?tabKey=movies&country=US -> catalog JSON (id, mediaType, title)
//   - GET /watch/movie/<id> -> page with an /embed/movie/<id> iframe
//   - GET /embed/movie/<id> -> player page, no m3u8/mp4 in HTML or JS chunks
// /api/search?q= returned 404 and is not used. Playback lives inside the
// /embed/... iframe; no direct media URL was observed, so this provider is
// unverified and getPlayableStreams() returns [] with a TODO.

export const config: ProviderConfig = {
  id: 'nxsha',
  name: 'Nxsha',
  base: 'https://web.nxsha.app',
  // Search cards and the home feed expose both /movie/<id> and /tv/<id>.
  supportedTypes: ['movie', 'tv'],
  // The documented home feed was queried with country=US and the observed
  // result titles were English (e.g. Shawshank); no other language was seen.
  contentLanguage: ['en'],
  // The only playback URL seen is the HTML /embed/... player page, not media.
  formats: ['embed'],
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

interface NxshaMedia extends Media {
  kind?: string;
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [String(userConfig.tmdbApiKey)];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

function parseResults(html: string, wanted: string): NxshaMedia[] {
  const rows: NxshaMedia[] = [];
  const pattern = /href="\/(movie|tv)\/(\d+)"/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html)) !== null) {
    const kind = match[1];
    if (kind !== wanted) continue;
    const tail = html.slice(match.index, match.index + 1800);
    const alt = /alt="([^"]+)"/.exec(tail);
    rows.push({
      id: match[2],
      title: alt ? alt[1] : '',
      kind: kind
    });
  }
  return rows;
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '');
  const url = config.base + '/search?q=' + encodeURIComponent(query);
  return request(url, {}, HEADERS).then(function (html: any) {
    const rows = parseResults(typeof html === 'string' ? html : '', type);
    const pick = pickByTitle(rows, query, function (row: any) {
      return row ? String(row.title || '') : '';
    }) || rows[0];
    if (!pick || !pick.id) return null;
    const basic: NxshaMedia = {
      id: String(pick.id),
      title: String(pick.title || query),
      kind: type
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

// Nxsha-specific metadata hook: maps any technical field the player page may
// expose (server, fansub, quality, audio, subtitles, size, codec, latency,
// TTL) into the stream through formatName(). It is never called while
// playback is unverified and never invents an endpoint or a quality.
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = applySourceInfo(config, stream, source);
  const label = source.fansub || source.serverLabel || source.server || source.provider;
  if (label) updated.server = String(label);
  const quality = source.height || source.resolution || source.quality;
  if (quality) updated.quality = normalizeQuality(String(quality));
  if (source.audioLanguages || source.audio) {
    const raw = source.audioLanguages || source.audio;
    updated.audioLanguages = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (source.subtitleLanguages || source.captions) {
    const raw = source.subtitleLanguages || source.captions;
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
  // TODO(production): the documented /watch/movie/<id> page only links to
  // /embed/movie/<id> (tv equivalent), and the embed player page contains no
  // .m3u8/.mp4 URL in its HTML or in the JS chunks. An embed iframe is not a
  // playable stream and must not be returned as one. A playable provider needs
  // an observed HLS/mp4 URL or a real sources endpoint published by the site.
  // Until then, deliberately return no stream.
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
