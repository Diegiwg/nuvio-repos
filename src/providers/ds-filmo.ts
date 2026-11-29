import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { request, requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { fetchDetails, resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { formatName } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Filmo: TypeScript source, bundled to build/providers/ds-filmo.js.
// Real endpoints only (status/ds-filmo.json + legacy providers/ds-filmo.js):
//   - GET /search/suggest?q=<title> -> {"movies":[{"title","url"}]}
//   - GET /search?q=<title> and GET /movies/<slug> (page exposes data-p)
//   - POST /n with p=<data-p>, session cookie and X-CSRF-TOKEN -> {"x":"..."}
//   - GET /n/<x> redirects to an external VOE host.
// TODO: the final m3u8 on the external VOE host was never observed, and the
// POST /n session was not reproduced. getPlayableStreams() returns [] until a
// real response yields a direct manifest; a redirect/embed is never a stream.

export const config: ProviderConfig = {
  id: 'ds-filmo',
  name: 'Filmo',
  base: 'https://filmo.to',
  // Studied: the observed suggestion response lists a movie row for
  // 'interstellar' with /movies/<slug> URL; no TV result or TV route was
  // observed in the research or the legacy provider.
  supportedTypes: ['movie'],
  // Studied: the real suggestion response and the resulting /movies/interstellar
  // URL use the English title; no other catalogue locale was observed.
  contentLanguage: ['en'],
  // Studied: no direct m3u8/mp4 URL was seen; only a player redirect was found.
  formats: [],
  // No direct media URL is available to probe; no redirect or ticket is tested.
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

interface FilmoMedia extends Media {
  pageUrl?: string;
  pageToken?: string;
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

// TMDB details are optional metadata; the site suggestion row alone is enough
// to build a usable Media, so a failed/unavailable key never breaks discovery.
function details(id: string, userConfig: any): Promise<Media | null> {
  const list = keys(userConfig);
  let index = 0;
  function next(): Promise<Media | null> {
    if (index >= list.length) return Promise.resolve(null);
    return fetchDetails(id, 'movie', list[index++], HEADERS).then(function (info: Media | null) {
      return info || next();
    });
  }
  return next();
}

// The real search endpoint is GET /search/suggest?q=<title>.
export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const query = String(title || '').trim();
  if (!query) return Promise.resolve(null);
  const url = config.base + '/search/suggest?q=' + encodeURIComponent(query);
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    const rows = data && Array.isArray(data.movies) ? data.movies : [];
    const pick = pickByTitle(rows, query, function (row: any) {
      return row ? String(row.title || '') : '';
    });
    if (!pick || !pick.url) return null;
    const pageUrl = /^https?:\/\//.test(String(pick.url)) ? String(pick.url) :
      config.base + (String(pick.url).charAt(0) === '/' ? '' : '/') + String(pick.url);
    const media: FilmoMedia = {
      id: pageUrl,
      title: String(pick.title || query),
      year: null,
      overview: '',
      poster: '',
      backdrop: '',
      rating: null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: [],
      pageUrl: pageUrl
    };
    const tmdbMatch = /(?:^|\/)(\d{4,10})(?:[^\d]|$)/.exec(
      String(userConfig && userConfig.tmdbId ? userConfig.tmdbId : ''));
    if (!tmdbMatch) return media;
    return details(tmdbMatch[1], userConfig).then(function (info: Media | null) {
      if (!info) return media;
      if (info.title) media.title = info.title;
      if (info.year) media.year = info.year;
      if (info.imdbId) media.imdbId = info.imdbId;
      if (info.overview) media.overview = info.overview;
      if (info.poster) media.poster = info.poster;
      if (info.backdrop) media.backdrop = info.backdrop;
      if (info.rating) media.rating = info.rating;
      if (typeof info.runtime === 'number') media.runtime = info.runtime;
      if (info.genres && info.genres.length) media.genres = info.genres;
      if (info.cast && info.cast.length) media.cast = info.cast;
      return media;
    });
  }).catch(function () { return null; });
}

// Filmo-specific metadata hook. The movie page exposes data-p and the /n
// response exposes the x ticket; whatever else is present in the player page
// (server, fansub, audio, subtitles, size, resolution) is folded into the
// stream. Nothing is invented and no redirect is treated as playable media.
export function enrichMetadata(configArg: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  const label = source.fansub || source.server || source.host || source.provider;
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
  if (source.pageToken) notes.push('player token: ' + String(source.pageToken).slice(0, 16));
  if (source.redirectHost) notes.push('host: ' + String(source.redirectHost));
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
  // TODO: the observed chain is GET /movies/<slug> (data-p) -> POST /n
  // (session cookie + X-CSRF-TOKEN) -> {"x":"..."} -> GET /n/<x> -> external
  // VOE host. No #EXTM3U/mp4 URL was ever observed on that host and the
  // session was not reproduced. Return [] until real media is documented;
  // the embed/redirect must never be returned as a stream. The request below
  // only re-reads the observed detail page, it never guesses an endpoint.
  if (!media || !media.id) return Promise.resolve([]);
  void mediaType;
  void season;
  void episode;
  const pageUrl = (media as FilmoMedia).pageUrl || String(media.id);
  if (!/^https?:\/\//.test(pageUrl) || pageUrl.indexOf(config.base + '/') !== 0) {
    return Promise.resolve([]);
  }
  return request(pageUrl, {}, HEADERS).then(function () {
    return [] as Stream[];
  }).catch(function () { return [] as Stream[]; });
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
        const stream = streams[i];
        if (!stream || !stream.url || !/^https?:\/\//.test(stream.url)) continue;
        if (/\/n\/|voe\.sx/i.test(stream.url)) continue;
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
