import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { preflightStreams } from '../lib/preflight';

// Copy this file to src/providers/<id>.ts. Only findMedia and
// getPlayableStreams are site-specific; everything else is shared.

export const config: ProviderConfig = {
  id: 'template',
  name: 'Template',
  base: 'https://example.com',
  supportedTypes: ['movie', 'tv'],
  contentLanguage: ['en'],
  formats: ['m3u8'],
  allow_pre_fetch: true
};

export function findMedia(title: string, mediaType: string): Promise<Media | null> {
  // TODO: call the real site search endpoint discovered by the investigator.
  return Promise.resolve(null);
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  // TODO: call the real playback endpoint and build Stream objects.
  return Promise.resolve([]);
}

export function getStreams(
  tmdbId: string,
  mediaType: string,
  season: number,
  episode: number,
  userConfig?: any
): Promise<Stream[]> {
  return findMedia(String(tmdbId || ''), mediaType).then(function (media: Media | null) {
    if (!media) return [];
    return getPlayableStreams(media, mediaType, season, episode);
  }).then(function (streams: Stream[]) {
    return preflightStreams(streams, config);
  }).catch(function () {
    return [];
  });
}

const api: ProviderModule = { getStreams: getStreams, config: config };

if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') (globalThis as any).getStreams = getStreams;
if (typeof global !== 'undefined') (global as any).getStreams = getStreams;
