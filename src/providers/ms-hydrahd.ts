import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { normalizeQuality } from '../lib/matching';
import { formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// HydraHD (Multi-Server). Observed routes on hydrahd.com:
//   - /movie/<internalId>-watch-<slug>-<year>-online
//   - /watchseries/<internalId>-watch-<slug>-<year>-online
//   - /search.html?query=<title> (responds 200 but ignores the query and
//     returns the same homepage rows)
// The primary domain hydrahd.gd answers HTTP 403 and detail pages on .com are
// behind a Cloudflare interactive challenge. No search result mapping, server
// list or direct HLS/mp4 URL was observable, so both functions are TODO stubs.

export const config: ProviderConfig = {
  id: 'ms-hydrahd',
  name: 'HydraHD',
  base: 'https://hydrahd.com',
  supportedTypes: ['movie', 'tv'],
  contentLanguage: ['en'],
  formats: [],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const HEADERS: { [key: string]: string } = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml, */*',
  'Referer': config.base + '/'
};

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  // TODO: /search.html?query=avatar answers 200 but returns the same unfiltered
  // homepage list for every query, and the internal id used in /movie/<id>-...
  // is not a TMDB id. A real title-to-id mapping is needed before search works.
  return Promise.resolve(null);
}

export function enrichMetadata(providerConfig: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;
  if (source.server || source.provider) updated.server = String(source.server || source.provider);
  if (source.quality || source.resolution) {
    updated.quality = normalizeQuality(String(source.quality || source.resolution));
  }
  if (source.audioLanguages) {
    updated.audioLanguages = Array.isArray(source.audioLanguages) ?
      source.audioLanguages : [String(source.audioLanguages)];
  }
  if (source.subtitleLanguages) {
    updated.subtitleLanguages = Array.isArray(source.subtitleLanguages) ?
      source.subtitleLanguages : [String(source.subtitleLanguages)];
  }
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.latencyMs) updated.latency = String(source.latencyMs) + 'ms';
  updated.name = formatName(providerConfig, updated);
  return updated;
}

// TODO: detail pages return a Cloudflare "Just a moment..." challenge for a
// plain HTTP client, so no server list or media URL could be observed. Once a
// real player response is available, extract only its direct HLS/mp4 URL with
// makeStream(); never return an iframe/embed as a stream.
export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  return Promise.resolve([]);
}

export function getStreams(
  tmdbId: string,
  mediaType: string,
  season: number,
  episode: number,
  userConfig?: any
): Promise<Stream[]> {
  return findMedia(String(tmdbId || ''), mediaType, userConfig)
    .then(function (media: Media | null) {
      if (!media) return [] as Stream[];
      return getPlayableStreams(media, mediaType, season, episode);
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
