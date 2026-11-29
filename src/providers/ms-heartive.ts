import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { normalizeQuality } from '../lib/matching';
import { formatName } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Heartive (Multi-Server): TypeScript source, bundled to
// build/providers/ms-heartive.js.
// The only registered domain, heartiveplaystv.pages.dev, answers HTTP 451
// (Cloudflare error code 1026, legal restriction) with a normal browser
// User-Agent. No HTML, script bundle, search route or playback endpoint is
// reachable, so no endpoint can be documented honestly. This is a safe stub:
// no invented URL, no embed/iframe returned as a stream.

export const config: ProviderConfig = {
  id: 'ms-heartive',
  name: 'Heartive',
  base: 'https://heartiveplaystv.pages.dev',
  supportedTypes: ['movie', 'tv'],
  contentLanguage: ['en'],
  formats: ['m3u8'],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

// Site-specific metadata hook, ready for a future unblocked response.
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
  // TODO: the registered domain returns HTTP 451; no search route observable.
  return Promise.resolve(null);
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  // TODO: no reachable player page or media endpoint (HTTP 451, code 1026).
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
