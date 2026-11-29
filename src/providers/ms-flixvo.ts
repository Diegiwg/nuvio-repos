import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { normalizeQuality } from '../lib/matching';
import { formatName } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Flixvo: TypeScript source, bundled to build/providers/ms-flixvo.js.
// The primary registered domain flixvo.pro answers HTTP 403 with a
// Cloudflare "Just a moment..." challenge; the secondary flixvo.fun serves a
// static React shell whose only bundle contains no TMDB, search, player or
// media code. No real search/playback endpoint could be observed on either
// domain, so this is a safe stub: no invented URL and no embed/iframe
// returned as a playable stream.

export const config: ProviderConfig = {
  id: 'ms-flixvo',
  name: 'Flixvo',
  base: 'https://flixvo.pro',
  supportedTypes: ['movie', 'tv'],
  contentLanguage: ['en'],
  formats: ['m3u8'],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;
  if (source.server || source.label || source.provider) {
    updated.server = String(source.server || source.label || source.provider);
  }
  const quality = source.quality || source.height || source.resolution;
  if (quality) updated.quality = normalizeQuality(String(quality));
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  updated.name = formatName(config, updated);
  return updated;
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  // TODO: flixvo.pro is behind a Cloudflare challenge; no search endpoint
  // observable on the reachable flixvo.fun mirror.
  return Promise.resolve(null);
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  // TODO: no player page, source API or direct HLS/mp4 URL was found. The
  // flixvo.fun bundle is only a React shell without playback code.
  return Promise.resolve([]);
}

export function getStreams(
  tmdbId: string,
  mediaType: string,
  season: number,
  episode: number,
  userConfig?: any
): Promise<Stream[]> {
  return findMedia(String(tmdbId || ''), mediaType)
    .then(function (media: Media | null) {
      if (!media) return [] as Stream[];
      return getPlayableStreams(media, mediaType, season, episode);
    })
    .then(function (streams: Stream[]) { return preflightStreams(streams, config); })
    .then(function (streams: Stream[]) {
      console.log('[' + config.id + '] ' + streams.length + ' stream(s)');
      return streams;
    })
    .catch(function () { return []; });
}

const api: ProviderModule = {
  getStreams: getStreams,
  config: config,
  enrichMetadata: enrichMetadata
};

if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') (globalThis as any).getStreams = getStreams;
if (typeof global !== 'undefined') (global as any).getStreams = getStreams;
