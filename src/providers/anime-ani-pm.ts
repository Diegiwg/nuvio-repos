import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { normalizeQuality } from '../lib/matching';
import { formatName } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// ani.pm: TypeScript source, bundled to build/providers/anime-ani-pm.js.
// Research performed 2026-11-29 with a desktop User-Agent:
//   - GET /api/anime/search?q=frieren -> 200 with real item JSON.
//   - GET /api/anime/ani/21 -> 200 with episodes and settlarId.
//   - GET /api/anime/settlar/session?... -> 200 JSON error settlar-selection-unavailable;
//     episode pages carry a Cloudflare Turnstile key (meta name="nv-k").
//
// obtain a Turnstile-cleared settlar session and read the real HLS URL
// No embed, obfuscated token or unverified URL is returned as a stream.

export const config: ProviderConfig = {
  id: 'anime-ani-pm',
  name: 'ani.pm',
  base: 'https://anipm.pk',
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
  // TODO: obtain a Turnstile-cleared settlar session and read the real HLS URL
  void title; void mediaType; void HEADERS;
  return Promise.resolve(null);
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  // TODO: obtain a Turnstile-cleared settlar session and read the real HLS URL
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
