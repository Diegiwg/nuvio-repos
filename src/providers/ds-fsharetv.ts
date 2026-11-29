import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { formatName } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// FshareTV: TypeScript source, bundled to build/providers/ds-fsharetv.js.
// Real endpoints only (status/ds-fsharetv.json + legacy providers/ds-fsharetv.js):
//   - GET /api/movie/autocomplete-search?query=<title> (found in js/disk.js)
//     -> {"data":{"movies":[{"title","imdb_id","uri"}]}}
//   - GET /movie/<slug> -> trailer page, whose "Watch Full Movie" link points
//     to /w/<slug>; that route answered HTTP 403 with a Cloudflare challenge.
// TODO: no playable media was observed. The /w/ player must not be fetched
// repeatedly nor returned as a stream; getPlayableStreams() stays [] until a
// real response exposes a direct m3u8/mp4 URL. No eval and no invented URL.

export const config: ProviderConfig = {
  id: 'ds-fsharetv',
  name: 'FshareTV',
  base: 'https://fsharetv.co',
  // Studied: the observed autocomplete response contains a movies[] entry for
  // 'interstellar' with an /movie/<slug> URI; no TV route/result was observed.
  supportedTypes: ['movie'],
  // Studied: the real autocomplete row is an English title ('Interstellar
  // (2014)') with an English slug. The player page is Cloudflare-blocked, so
  // no additional catalogue locale could be confirmed.
  contentLanguage: ['en'],
  // Studied: only a trailer page and a blocked /w/ embed were observed; no
  // .m3u8/.mp4 URL exists in the documented responses.
  formats: [],
  // No direct media exists to probe; the /w/ player is Cloudflare-protected.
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

interface FshareMedia extends Media {
  slug?: string;
  imdbId?: string | null;
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

// GET /api/movie/autocomplete-search?query=<title> is the real search endpoint
// discovered in js/disk.js and confirmed with a live JSON response.
export function findMedia(title: string, mediaType: string): Promise<Media | null> {
  const query = String(title || '').trim();
  if (!query) return Promise.resolve(null);
  const url = config.base + '/api/movie/autocomplete-search?query=' + encodeURIComponent(query);
  return requestJson(url, {}, HEADERS).then(function (payload: any) {
    const rows = payload && payload.data && Array.isArray(payload.data.movies) ?
      payload.data.movies : [];
    const pick = pickByTitle(rows, query, function (row: any) {
      return row ? String(row.title || '') : '';
    });
    if (!pick || !pick.uri) return null;
    const slug = String(pick.uri).replace(/^\//, '');
    const label = String(pick.title || query);
    const yearMatch = /(19|20)\d{2}/.exec(label);
    const media: FshareMedia = {
      id: slug,
      title: label.replace(/\s*\((?:19|20)\d{2}\)\s*$/, ''),
      year: yearMatch ? parseInt(yearMatch[0], 10) : null,
      overview: '',
      poster: '',
      backdrop: '',
      rating: null,
      genres: [],
      imdbId: pick.imdb_id ? String(pick.imdb_id) : null,
      runtime: null,
      cast: [],
      slug: slug
    };
    return media;
  }).catch(function () { return null; });
}

// FshareTV-specific metadata hook. The autocomplete row carries imdb_id, year
// and uri; a future direct player response can add server, audio, subtitles,
// quality, size, codec and measured latency. Only observed fields are mapped.
export function enrichMetadata(configArg: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  const label = source.server || source.fansub || source.provider || source.host;
  if (label) updated.server = String(label);

  let audio: string[] = [];
  const rawAudio = source.audioLanguages || source.audio || source.lang;
  if (Array.isArray(rawAudio)) {
    for (let i = 0; i < rawAudio.length; i++) {
      const track = rawAudio[i];
      const value = typeof track === 'string' ? track :
        (track && (track.label || track.language || track.name)) || '';
      if (value && audio.indexOf(String(value)) === -1) audio.push(String(value));
    }
  } else if (rawAudio) {
    audio = [String(rawAudio)];
  }
  if (audio.length) updated.audioLanguages = audio;

  let subtitles: string[] = [];
  const rawSubs = source.subtitleLanguages || source.subtitles || source.captions;
  if (Array.isArray(rawSubs)) {
    for (let i = 0; i < rawSubs.length; i++) {
      const sub = rawSubs[i];
      const value = typeof sub === 'string' ? sub :
        (sub && (sub.label || sub.language || sub.name)) || '';
      if (value && subtitles.indexOf(String(value)) === -1) subtitles.push(String(value));
    }
  } else if (rawSubs) {
    subtitles = [String(rawSubs)];
  }
  if (subtitles.length) updated.subtitleLanguages = subtitles;

  const quality = source.height || source.resolution || source.quality;
  if (quality !== undefined && quality !== null && /\d{3,4}/.test(String(quality))) {
    updated.quality = normalizeQuality(String(quality));
  }
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.expiresIn) updated.expiresIn = String(source.expiresIn);
  if (Number(source.latencyMs) > 0) updated.latency = Math.round(Number(source.latencyMs)) + 'ms';

  const notes: string[] = [];
  if (source.imdbId) notes.push('IMDb: ' + String(source.imdbId));
  if (source.slug) notes.push('page: ' + String(source.slug));
  if (notes.length) updated.description = (updated.description || '') + ' — ' + notes.join(' • ');

  updated.name = formatName(configArg, updated);
  return updated;
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  // TODO: GET /movie/<slug> only renders the trailer; its "Watch Full Movie"
  // link goes to /w/<slug>, which answered HTTP 403 with a Cloudflare challenge
  // on 2026-11-28. No <video>/<source>, HLS manifest or player API response was
  // observed. Return [] until a real response documents a direct media URL;
  // the blocked embed/trailer must never be returned as a stream.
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
        if (/\/w\/|\/embed\//i.test(stream.url)) continue;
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
