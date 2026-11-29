import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { fetchDetails, resolveTitle, searchMulti, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// ShuttleTV: TypeScript source, bundled to build/providers/shuttletv.js.
// Real endpoints studied from the site and its bundles (no invented routes):
//   - TMDB /search/multi?query=...&api_key=<public key>&language=en
//     (site chunk 10fbf00f1ca686b7.js, fetchTMDB/searchMedia; tested with HTTP 200:
//     real movie/tv/person hits, so supportedTypes is movie+tv and not anime-only)
//   - TMDB /movie/<id> and /tv/<id> (same `language=en` setting)
//   - https://shuttletv.pk/watch/<id>?s=<season>&e=<episode> (player page)
//   - https://cinesrc.st/embed/movie/<id> and /embed/tv/<id>?s=&e=
//     (iframe URLs observed with HTTP 200; they are player pages, NOT streams)
//   - POST https://cinesrc.st/api/q0sbvslkjwk6 with {id,type,season,episode,
//     challenge,provider}; without a challenge it answers `e1:invalid_challenge`.
//   - POST /api/c/bootstrap, /api/c/issue, /api/c/stage2/issue: WASM challenge
//     generated in the browser by /donut.js plus an external crypto script;
//     /api/c/bootstrap answers HTTP 428 without the x-cs-q header. The stream
//     JSON is then decrypted client-side (response crypto) — not reproducible
//     with a plain fetch, so the provider returns [] with a TODO below.
// Febbox variants need an account token (player_settings.febboxToken), also
// unavailable without a browser session. No HLS/mp4 URL was ever observed, so
// this provider is deliberately unverified and returns no playable stream.

export const config: ProviderConfig = {
  id: 'shuttletv',
  name: 'ShuttleTV',
  base: 'https://shuttletv.pk',
  // Site routes are /movies and /series; fetchTMDB calls /trending/movie/week
  // and /trending/tv/week separately. There is no anime-only catalogue.
  supportedTypes: ['movie', 'tv'],
  // Every site TMDB call hardcodes `language=en`; player_settings default is
  // preferredSubtitleLanguage "English" and <html lang="en">. International
  // titles exist but their metadata is still requested in English.
  contentLanguage: ['en'],
  // Only player/embed URLs were observed. No m3u8/mp4 manifest was reachable,
  // so this lists the observed URL kind rather than claiming a playable format.
  formats: ['embed'],
  // Any future CineSrc URL would be a freshly minted, challenge-bound ticket.
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

// Public read-only key from the live bundle chunk 10fbf00f1ca686b7.js;
// the same key is used by the legacy provider and answered /search/multi.
const SITE_TMDB_KEY = 'ea021b3b0775c8531592713ab727f254';

const HEADERS: { [key: string]: string } = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/html, */*',
  'Referer': config.base + '/'
};

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  const out: string[] = [];
  if (userConfig && userConfig.tmdbApiKey) out.push(String(userConfig.tmdbApiKey));
  out.push(SITE_TMDB_KEY);
  for (let i = 0; i < TMDB_KEYS.length; i++) {
    if (out.indexOf(TMDB_KEYS[i]) === -1) out.push(TMDB_KEYS[i]);
  }
  return out;
}

// searchMedia() in the site bundle only keeps results that have a poster and a
// vote count. Keep the same preference, but fall back to the raw rows so a
// search still works when TMDB omits one of those fields.
function search(title: string, list: string[], index: number): Promise<any[]> {
  if (index >= list.length) return Promise.resolve([]);
  return searchMulti(title, list[index], HEADERS).then(function (rows: any[]) {
    const visible = rows.filter(function (row: any) {
      return row && row.poster_path && row.vote_count;
    });
    return visible.length ? visible : rows;
  }).then(function (rows: any[]) {
    return rows.length ? rows : search(title, list, index + 1);
  }).catch(function () {
    return search(title, list, index + 1);
  });
}

function details(id: string, type: string, list: string[], index: number): Promise<Media | null> {
  if (index >= list.length) return Promise.resolve(null);
  return fetchDetails(id, type, list[index], HEADERS).then(function (info: Media | null) {
    return info || details(id, type, list, index + 1);
  }).catch(function () {
    return details(id, type, list, index + 1);
  });
}

function toMedia(pick: any, query: string): Media {
  const date = String(pick.release_date || pick.first_air_date || '');
  return {
    id: String(pick.id),
    title: String(pick.title || pick.name || query),
    year: date.slice(0, 4),
    overview: pick.overview ? String(pick.overview) : '',
    poster: pick.poster_path ? 'https://image.tmdb.org/t/p/w500' + pick.poster_path : '',
    backdrop: pick.backdrop_path ? 'https://image.tmdb.org/t/p/w500' + pick.backdrop_path : '',
    rating: pick.vote_average != null ? Number(pick.vote_average) : null,
    genres: [],
    cast: []
  };
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '');
  const list = keys(userConfig);
  return search(query, list, 0).then(function (rows: any[]) {
    const sameType = rows.filter(function (row: any) {
      return row && String(row.media_type || '') === type;
    });
    const pick = pickByTitle(sameType.length ? sameType : rows, query, function (row: any) {
      return row ? String(row.title || row.name || '') : '';
    });
    if (!pick || !pick.id) return null;
    const basic = toMedia(pick, query);
    return details(String(pick.id), type, list, 0).then(function (info: Media | null) {
      if (!info) return basic;
      if (info.title) basic.title = info.title;
      if (info.year) basic.year = info.year;
      if (info.imdbId) basic.imdbId = info.imdbId;
      if (info.overview) basic.overview = info.overview;
      if (info.poster) basic.poster = info.poster;
      if (info.backdrop) basic.backdrop = info.backdrop;
      if (info.rating) basic.rating = info.rating;
      if (typeof info.runtime === 'number') basic.runtime = info.runtime;
      if (info.genres && info.genres.length) basic.genres = info.genres;
      if (info.cast && info.cast.length) basic.cast = info.cast;
      return basic;
    });
  }).catch(function () { return null; });
}

// ShuttleTV/CineSrc-specific metadata hook. The CineSrc player reads real
// provider fields: `source` (server id from getProviderList, e.g. febbox-hls /
// febbox-mp4), `url` entries labelled with quality/size, `captions`,
// `thumbnails`, plus height/quality/bitrate/codec when the stream is resolved.
// Nothing is invented here: only fields actually present in `source` are
// folded in, then rendered as technical info by the shared formatName().
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = applySourceInfo(config, stream, source);

  const server = source.server || source.provider || source.providerName || source.sourceId;
  if (server) updated.server = serverLabel(String(server));

  const audio = source.audioLanguages || source.audio || source.audioTracks;
  if (audio) {
    const list: string[] = Array.isArray(audio) ? audio : [String(audio)];
    const tracks: string[] = [];
    for (let i = 0; i < list.length; i++) {
      const track = list[i];
      const value = typeof track === 'string' ? track :
        (track && (track.label || track.language || track.name)) || '';
      if (value && tracks.indexOf(String(value)) === -1) tracks.push(String(value));
    }
    if (tracks.length) {
      updated.audioLanguages = tracks;
      updated.audio = tracks[0];
    }
  }

  const captions = source.subtitleLanguages || source.captions || source.subtitles || source.subs;
  if (captions && Array.isArray(captions) && captions.length) {
    const languages: string[] = [];
    for (let i = 0; i < captions.length; i++) {
      const item = captions[i];
      const value = typeof item === 'string' ? item :
        (item && (item.language || item.label || item.name)) || '';
      if (value && languages.indexOf(String(value)) === -1) languages.push(String(value));
    }
    if (languages.length) updated.subtitleLanguages = languages;
  }

  const quality = source.height || source.resolution || source.quality;
  if (quality) updated.quality = normalizeQuality(String(quality));
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.codec) updated.codec = String(source.codec);
  if (source.hdr || source.dolby) updated.hdr = String(source.hdr || source.dolby);
  if (source.encrypted) updated.encrypted = true;
  if (typeof source.latencyMs === 'number') updated.latency = source.latencyMs + 'ms';

  // CineSrc stream URLs are decrypted from a challenge response and short-lived.
  if (source.ticket === true || source.challenge === true) {
    updated.expiresIn = source.expiresIn ? String(source.expiresIn) : 'signed ticket';
  }
  if (source.captions || source.thumbnails) {
    updated.description = (updated.description || '') +
      ' — CineSrc captions:' + (Array.isArray(source.captions) ? source.captions.length : 0) +
      ' • thumbnails:' + (source.thumbnails ? 'yes' : 'no');
  }

  updated.name = formatName(config, updated);
  return updated;
}

function serverLabel(value: string): string {
  if (value === 'febbox-hls') return 'Feb HLS';
  if (value === 'febbox-mp4') return 'Feb MP4';
  return value;
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  // TODO(production): CineSrc does not expose a direct media URL without a
  // browser-only WASM challenge. The player page /watch/<id> only embeds
  // cinesrc.st/embed/(movie|tv)/<id>, which is an HTML player and must NOT be
  // returned as a playable stream. Resolving media requires:
  //   1. POST /api/c/bootstrap with the base64url x-cs-q derived from the
  //      (type, id, season, episode) tuple (observed HTTP 428 without it);
  //   2. running /donut.js + the external crypto script in a browser to
  //      generate the two challenge tokens via /api/c/issue and
  //      /api/c/stage2/issue;
  //   3. POST /api/q0sbvslkjwk6 with that challenge (without it the endpoint
  //      answers `e1:invalid_challenge`) and decrypting the response with the
  //      page's client-side `dr()` function.
  // Febbox sources additionally need a logged-in febboxToken. Until those
  // browser-only steps are available, return no stream rather than an embed.
  return Promise.resolve([]);
}

export function getStreams(
  tmdbId: string,
  mediaType: string,
  season: number,
  episode: number,
  userConfig?: any
): Promise<Stream[]> {
  const list = keys(userConfig);
  return resolveTitle(String(tmdbId || ''), mediaType, list, HEADERS)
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
        if (streams[i] && streams[i].url && /^https?:\/\//.test(streams[i].url)) result.push(streams[i]);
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
