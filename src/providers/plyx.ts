import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { formatName } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Plyx: TypeScript source, bundled to build/providers/plyx.js.
// Only the endpoints documented in status/plyx.json and the legacy
// providers/plyx.js are used:
//   - GET /api/v1/catalog/search?q=<title>
//     -> {success, data:{results[]}} with tmdbId, type, title, year, rating,
//        poster/posterLarge, backdrop, overview, genres, language, releaseDate.
//   - GET /api/v1/catalog/play/movie/<tmdbId>?color=1f80e0 and
//     GET /api/v1/catalog/play/tv/<tmdbId>?s=<season>&e=<episode>&color=1f80e0
//     -> {success, data:{sources[]}}. Every observed source.url is a
//     third-party player/embed page (cinesrc.st/embed, vidy.st, vidlink.pro),
//     not a playable m3u8/mp4.
// TODO: no title-bound direct media URL has been observed for either movies or
// TV episodes. Until a real response yields one, getPlayableStreams() returns
// [] and an embed is never returned as a stream. No eval, no invented URL and
// no guessed quality.

export const config: ProviderConfig = {
  id: 'plyx',
  name: 'Plyx',
  base: 'https://plyx.cc',
  // Studied: search?q=matrix returned 14 movie and 3 tv rows with type
  // 'movie'/'tv'; play/movie/603 and play/tv/1396?s=1&e=1 both answered 200
  // with sources for their respective kind, so both types are real.
  supportedTypes: ['movie', 'tv'],
  // Studied: the site UI is English and 'matrix' rows are mostly language 'en',
  // while 'anime'/'naruto' rows are 'ja' (20/20 and 15/16 respectively).
  // Other per-title values (fr/de/zh/id) occur occasionally; en and ja are
  // the two languages actually dominant in the observed catalogue.
  contentLanguage: ['en', 'ja'],
  // Studied: the play endpoint exposes only embed/player URLs; no m3u8 or
  // mp4 media URL was observed, so no playable format can be advertised.
  formats: [],
  // No direct media URL exists here yet; no ticket or player is ever probed.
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

interface PlyxMedia extends Media {
  kind?: string;
  siteLanguage?: string;
  releaseDate?: string;
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

// GET /api/v1/catalog/search?q=<title> is the catalogue endpoint observed in
// the legacy provider and in the live response. Its rows are already rich, so
// no TMDB details call is needed to build a usable Media.
export function findMedia(title: string, mediaType: string): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '').trim();
  if (!query) return Promise.resolve(null);
  const url = config.base + '/api/v1/catalog/search?q=' + encodeURIComponent(query);
  return requestJson(url, {}, HEADERS).then(function (payload: any) {
    const results = payload && payload.data && Array.isArray(payload.data.results) ?
      payload.data.results : [];
    const sameType: any[] = [];
    for (let i = 0; i < results.length; i++) {
      const row = results[i] || {};
      if (String(row.type || '') === type && row.tmdbId) sameType.push(row);
    }
    const pick = pickByTitle(sameType.length ? sameType : results, query, function (row: any) {
      return row ? String(row.title || row.name || '') : '';
    });
    if (!pick || !pick.tmdbId) return null;
    const media: PlyxMedia = {
      id: String(pick.tmdbId),
      title: String(pick.title || pick.name || query),
      year: parseInt(String(pick.year || ''), 10) || null,
      overview: pick.overview ? String(pick.overview) : '',
      poster: String(pick.posterLarge || pick.poster || ''),
      backdrop: String(pick.backdropLarge || pick.backdrop || ''),
      rating: pick.rating != null ? Number(pick.rating) : null,
      genres: Array.isArray(pick.genres) ? pick.genres : [],
      imdbId: null,
      runtime: null,
      cast: [],
      kind: String(pick.type || type),
      siteLanguage: pick.language ? String(pick.language) : '',
      releaseDate: pick.releaseDate ? String(pick.releaseDate) : ''
    };
    return media;
  }).catch(function () { return null; });
}

// Plyx-specific metadata hook. The play response describes each player with
// real fields (id/provider/label/origin/tier/capabilities). If a future
// response ever contains a direct media URL, these fields can be rendered by
// formatName(); nothing is invented and no embed is treated as a stream.
export function enrichMetadata(configArg: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  const label = source.server || source.label || source.provider || source.id;
  if (label) updated.server = String(label);

  const quality = source.quality || source.resolution || source.height;
  if (quality !== undefined && quality !== null && quality !== 'auto' && /\d{3,4}/.test(String(quality))) {
    updated.quality = normalizeQuality(String(quality));
  }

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

  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.codec) updated.codec = String(source.codec);
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.expiresIn) updated.expiresIn = String(source.expiresIn);
  if (Number(source.latencyMs) > 0) updated.latency = Math.round(Number(source.latencyMs)) + 'ms';
  if (source.format === 'm3u8' || source.format === 'mp4') {
    updated.format = source.format;
    updated.type = source.format;
  }

  const notes: string[] = [];
  if (source.id) notes.push('player: ' + String(source.id));
  if (source.origin) notes.push('origin: ' + String(source.origin));
  if (source.tier) notes.push('tier: ' + String(source.tier));
  if (notes.length) updated.description = (updated.description || '') + ' — ' + notes.join(' • ');

  // Technical information only; cast/genres/rating stay in title/description.
  updated.name = formatName(configArg, updated);
  return updated;
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  // TODO: GET /api/v1/catalog/play/movie/<tmdbId>?color=1f80e0 and
  // GET /api/v1/catalog/play/tv/<tmdbId>?s=<season>&e=<episode>&color=1f80e0
  // were checked on 2026-11-29 and returned only player/embed pages:
  // cinesrc.st/embed/movie/<id>, www.vidy.st/movie/<id> and vidlink.pro/movie/<id>
  // (and their /tv/<id>/<s>/<e> variants). None is a direct m3u8/mp4 and the
  // endpoint exposes no manifest, quality or signed CDN URL. Return [] until a
  // real response documents direct media; an embed must not become a stream.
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
        if (/\/embed\//i.test(stream.url)) continue;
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
