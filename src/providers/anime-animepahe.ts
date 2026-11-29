import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { normalizeQuality } from '../lib/matching';
import { formatName } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// animepahe: TypeScript source, bundled to build/providers/anime-animepahe.js.
// Research performed 2026-11-29 with a desktop User-Agent:
//   - GET / -> HTTP 403 with a Cloudflare "Just a moment" challenge.
//   - GET /api?m=search&q=frieren -> same Cloudflare challenge, no JSON.
//   - animepahe.ru -> animepahe.su serves a parked "domain for sale" page.
//
// solve the Cloudflare challenge and verify /api?m=search, then implement search, release/episode lists and real player URLs
// No embed, obfuscated token or unverified URL is returned as a stream.

export const config: ProviderConfig = {
  id: 'anime-animepahe',
  name: 'animepahe',
  base: 'https://animepahe.pw',
  supportedTypes: ['anime'],
  contentLanguage: ["ja", "en"],
  formats: ["m3u8"],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const HEADERS: { [key: string]: string } = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
  'Referer': config.base + '/'
};

// Site-specific metadata hook kept ready for the real payload; currently no
// playable source is available, so it only normalizes fields that would be
// supplied by a verified response.
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;
  const label = source.server || source.fansub || source.provider;
  if (label) updated.server = String(label);
  let audio: string[] = [];
  if (source.audioLanguages || source.audio) {
    const raw = source.audioLanguages || source.audio;
    audio = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (audio.length) {
    updated.audioLanguages = audio;
    updated.audio = audio[0];
  }
  let subtitles: string[] = [];
  if (source.subtitleLanguages || source.subtitles || source.captions) {
    const raw = source.subtitleLanguages || source.subtitles || source.captions;
    subtitles = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (subtitles.length) updated.subtitleLanguages = subtitles;
  if (source.quality || source.resolution) {
    updated.quality = normalizeQuality(String(source.quality || source.resolution));
  }
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.latencyMs) updated.latency = String(source.latencyMs) + 'ms';
  updated.name = formatName(config, updated);
  return updated;
}

export function findMedia(title: string, mediaType: string): Promise<Media | null> {
  // TODO: solve the Cloudflare challenge and verify /api?m=search, then implement search, release/episode lists and real player URLs
  void title; void mediaType; void HEADERS;
  return Promise.resolve(null);
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  // TODO: solve the Cloudflare challenge and verify /api?m=search, then implement search, release/episode lists and real player URLs
  void media; void mediaType; void season; void episode;
  return Promise.resolve([]);
}

export function getStreams(
  tmdbId: string,
  mediaType: string,
  season: number,
  episode: number,
  userConfig?: any
): Promise<Stream[]> {
  void userConfig;
  return findMedia(String(tmdbId || ''), mediaType)
    .then(function (media: Media | null) {
      if (!media) return [] as Stream[];
      return getPlayableStreams(media, mediaType, season, episode);
    })
    .then(function (streams: Stream[]) { return preflightStreams(streams, config); })
    .catch(function () { return [] as Stream[]; });
}

const api: ProviderModule = {
  getStreams: getStreams,
  config: config,
  enrichMetadata: enrichMetadata
};

if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') (globalThis as any).getStreams = getStreams;
if (typeof global !== 'undefined') (global as any).getStreams = getStreams;
