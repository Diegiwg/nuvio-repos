import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { formatName } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Ghostflix: TypeScript source, bundled to build/providers/ghostflix.js.
// Only endpoints documented in status/ghostflix.json and providers/ghostflix.js:
//   - GET /api/tmdb/search/multi?query=<title>
//       -> {results[]} with id, media_type, title/name, overview, ...
//   - GET /api/tmdb/trending/all/day?page=1 (catalogue, not used for playback)
//   - GET /api/tmdb/{type}/{id}/images?include_image_language=en,null
//   - GET /api/trailer?type={type}&id={id}
// The Next.js player builds a client-side list of external embed servers
// (vidbolt.st, vidcore.net, vidly.pro, embed.vidrift.in, player.videasy.to,
// ...); no endpoint returning a direct m3u8/mp4 was observed.
// TODO: getPlayableStreams() returns [] until a real direct URL is observed.

export const config: ProviderConfig = {
  id: 'ghostflix',
  name: 'Ghostflix',
  base: 'https://ghostflix.st',
  // Studied: /api/tmdb/search/multi returns movie and tv rows and the /images
  // route accepts an explicit {type} parameter for both kinds.
  supportedTypes: ['movie', 'tv'],
  // Studied: the English query 'Inception' returned an English title/overview
  // with English original_language; the site UI is English.
  contentLanguage: ['en'],
  // Studied: search/images/trailer responses expose no m3u8 or mp4 URL.
  formats: [],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const HEADERS: { [key: string]: string } = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/html, */*',
  'Referer': config.base + '/'
};

interface GhostMedia extends Media {
  kind?: string;
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

export function findMedia(title: string, mediaType: string): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '').trim();
  if (!query) return Promise.resolve(null);
  const url = config.base + '/api/tmdb/search/multi?query=' + encodeURIComponent(query) +
    '&include_adult=false';
  return requestJson(url, {}, HEADERS).then(function (payload: any) {
    const rows = payload && Array.isArray(payload.results) ? payload.results : [];
    const sameType: any[] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i] || {};
      if (String(row.media_type || '') === type && row.id) sameType.push(row);
    }
    const pick = pickByTitle(sameType.length ? sameType : rows, query, function (row: any) {
      return row ? String(row.title || row.name || '') : '';
    });
    if (!pick || !pick.id) return null;
    return {
      id: String(pick.id),
      title: String(pick.title || pick.name || query),
      year: String(pick.release_date || pick.first_air_date || '').slice(0, 4) || null,
      overview: pick.overview ? String(pick.overview) : '',
      rating: pick.vote_average != null ? Number(pick.vote_average) : null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: [],
      kind: String(pick.media_type || type)
    } as GhostMedia;
  }).catch(function () { return null; });
}

// Ghostflix-specific metadata hook. The player chunk labels each external
// server with provider/quality/audio/subtitle/size fields; if a future real
// response carries a direct URL, these become technical stream metadata.
// Names stay technical and an embed page is never accepted as a stream.
export function enrichMetadata(configArg: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;
  const label = source.server || source.provider || source.name || source.label;
  if (label) updated.server = String(label);
  if (source.quality || source.height || source.resolution) {
    updated.quality = normalizeQuality(String(source.quality || source.height || source.resolution));
  }
  if (source.audioLanguages || source.audio || source.lang) {
    const raw = source.audioLanguages || source.audio || source.lang;
    updated.audioLanguages = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (source.subtitleLanguages || source.subtitles || source.captions) {
    const raw = source.subtitleLanguages || source.subtitles || source.captions;
    if (Array.isArray(raw) && raw.length && typeof raw[0] === 'string') updated.subtitleLanguages = raw;
  }
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (Number(source.latencyMs) > 0) updated.latency = Math.round(Number(source.latencyMs)) + 'ms';
  if (source.expiresIn) updated.expiresIn = String(source.expiresIn);
  updated.name = formatName(configArg, updated);
  return updated;
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  // TODO: /api/tmdb/search/multi and /api/tmdb/trending/all/day return only
  // catalogue rows; /api/tmdb/{type}/{id}/images returns images and
  // /api/trailer?type=&id= returns trailers. The Next.js chunks build a
  // client-side list of iframes (vidbolt.st, vidcore.net, vidly.pro,
  // embed.vidrift.in, player.videasy.to, ...); no server endpoint resolving
  // one of them to a direct m3u8/mp4 was observed. Do not invent a server URL
  // or return an embed/player page as a stream.
  void media;
  void mediaType;
  void season;
  void episode;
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
      return findMedia(title, mediaType).then(function (media: Media | null) {
        if (!media) throw new Error('media not found: ' + title);
        return getPlayableStreams(media, mediaType, season, episode);
      });
    })
    .then(function (streams: Stream[]) { return preflightStreams(streams, config); })
    .then(function (streams: Stream[]) {
      const result: Stream[] = [];
      for (let i = 0; i < streams.length; i++) {
        const stream = streams[i];
        if (!stream || !stream.url || !/^https?:\/\//.test(stream.url)) continue;
        result.push(stream);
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
