import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// SubSL: TypeScript source, bundled to build/providers/ds-subsl.js.
// Real endpoints only (all from status/ds-subsl.json, the legacy
// providers/ds-subsl.js and the site's app/search/page-*.js chunk):
//   - GET /movies/search/?title=<title>&genre=all&skip=0&limit=10
//   - GET /tvshows/search/?title=<title>&genre=all&skip=0&limit=10
// Both are served by the API host found in that chunk. Movie rows carry
// movie_links[].url/.quality; TV rows carry seasons[].episodes[].video_link.
// Those URLs are direct Facebook CDN mp4 files (HTTP 206, video/mp4), never
// player/embed pages. No other route is used, nothing is invented, no eval and
// no embed is returned as a stream. The CDN URLs are signed with an `oe`
// expiry and are hundreds of MB, so they are never pre-fetched.

export const config: ProviderConfig = {
  id: 'ds-subsl',
  name: 'SubSL',
  base: 'https://subsl.top',
  // Studied: /movies/search/ and /tvshows/search/ both answered HTTP 200 with
  // real rows (Avatar / Breaking Bad), including movie_links and full season
  // episode lists with direct video_link values.
  supportedTypes: ['movie', 'tv'],
  // Studied: the site ships <html lang="en">, English navigation and English
  // TMDB-style descriptions/ratings in both search responses. Per-file .srt
  // names are downloadable subtitle tracks, not the catalogue's language.
  contentLanguage: ['en'],
  // Studied: every observed media URL is a .mp4 on scontent-*.fbcdn.net.
  // No m3u8 manifest was returned by either search endpoint.
  formats: ['mp4'],
  // Signed scontent URLs carry `oh` and `oe` (expiry) and point at very large
  // progressive files; a GET would download the whole movie. Never probe them.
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

// The production site is a Next.js SPA; its search chunk points to this API
// host. It is a temporary trycloudflare tunnel, so a DNS/HTTP failure simply
// yields no streams (documented in status/ds-subsl.json).
const SUBSL_API = 'https://arrangement-devel-holiday-significant.trycloudflare.com';

interface SubslMedia extends Media {
  mediaType?: string;
  raw?: any;
  subtitleUrl?: string;
  latencyMs?: number;
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

function yearOf(value: any): number | null {
  const year = parseInt(String(value || '').slice(0, 4), 10);
  return isNaN(year) ? null : year;
}

// The subtitle field is a real .srt URL on the movie row (TV episodes expose
// their own, often null). It is passed to makeStream as a caption file, not as
// a fabricated language or a stream.
function subtitleFiles(value: any): any[] {
  const url = String(value || '');
  if (!/^https?:\/\//.test(url) || !/\.srt(?:\?|$)/i.test(url)) return [];
  return [{ file: url, label: 'SRT', kind: 'captions' }];
}

// The search endpoints expose real metadata (title, year, rating, description,
// poster, backdrop, genres, imdb_code); TMDB details are only used by
// resolveTitle() to turn a numeric id into a searchable title.
export function findMedia(title: string, mediaType: string): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '').trim();
  if (!query) return Promise.resolve(null);
  const path = type === 'movie' ? '/movies/search/?title=' : '/tvshows/search/?title=';
  const url = SUBSL_API + path + encodeURIComponent(query) + '&genre=all&skip=0&limit=10';
  const started = Date.now();
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    const latencyMs = Date.now() - started;
    const rows = data && Array.isArray(type === 'movie' ? data.movies : data.tv_shows) ?
      (type === 'movie' ? data.movies : data.tv_shows) : [];
    const pick = pickByTitle(rows, query, function (row: any) {
      return row ? String(row.title || '') : '';
    });
    if (!pick) return null;
    const id = String(pick.id || pick.imdb_code || pick.title || '');
    if (!id) return null;
    const imdb = String(pick.imdb_code || '');
    const media: SubslMedia = {
      id: id,
      title: String(pick.title || query),
      year: yearOf(pick.year),
      overview: pick.description ? String(pick.description) : '',
      poster: pick.image_link ? String(pick.image_link) : '',
      backdrop: pick.backdrop_path ? String(pick.backdrop_path) : '',
      rating: pick.rating != null ? Number(pick.rating) : null,
      genres: Array.isArray(pick.genre) ? pick.genre : [],
      // Only movie codes are real IMDb ids; the TV rows use a "tv<id>" code.
      imdbId: type === 'movie' && /^tt\d+$/.test(imdb) ? imdb : null,
      runtime: null,
      cast: [],
      mediaType: type,
      raw: pick,
      subtitleUrl: type === 'movie' && pick.subtitles ? String(pick.subtitles) : '',
      latencyMs: latencyMs
    };
    return media;
  }).catch(function () { return null; });
}

// SubSL-specific metadata hook. Only fields actually returned by the search
// rows or encoded in the CDN URL are mapped: server host, quality, bitrate,
// signed-URL TTL, latency and the subtitle file. Nothing is fabricated.
export function enrichMetadata(configArg: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  const label = source.server || source.fansub || source.provider;
  if (label) updated.server = String(label);

  const quality = source.quality;
  if (quality === 'auto') {
    // makeStream() maps an unknown quality to 1080p; keep the honest label.
    updated.quality = 'auto';
    updated.title = String(updated.title || '').replace(/1080p/g, 'Auto');
    updated.description = String(updated.description || '').replace(/1080p/g, 'Auto');
  } else if (quality && /\d{3,4}/.test(String(quality))) {
    updated.quality = normalizeQuality(String(quality));
  }

  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.expiresIn) updated.expiresIn = String(source.expiresIn);
  if (source.codec) updated.codec = String(source.codec);
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (Number(source.latencyMs) > 0) {
    updated.latency = Math.round(Number(source.latencyMs)) + 'ms';
  }
  if (source.audioLanguages && source.audioLanguages.length) {
    updated.audioLanguages = source.audioLanguages;
  }
  if (source.subtitleLanguages && source.subtitleLanguages.length) {
    updated.subtitleLanguages = source.subtitleLanguages;
  }

  const notes: string[] = [];
  if (source.imdbId) notes.push('IMDb: ' + String(source.imdbId));
  if (source.subtitleUrl) notes.push('Subtitles: ' + String(source.subtitleUrl));
  if (notes.length) updated.description = (updated.description || '') + ' — ' + notes.join(' • ');

  updated.name = formatName(configArg, updated);
  return updated;
}

function hostOf(url: string): string {
  const match = /^https?:\/\/([^\/]+)/.exec(String(url));
  return match ? match[1] : config.name;
}

// `bitrate=<bps>` is a real query parameter of the FB CDN URL.
function bitrateOf(url: string): string {
  const match = /[?&]bitrate=(\d+)/.exec(String(url));
  if (!match) return '';
  const bits = parseInt(match[1], 10);
  if (!bits) return '';
  return bits >= 1000000 ? (bits / 1000000).toFixed(1) + 'Mbps' :
    Math.round(bits / 1000) + 'kbps';
}

// `oe` is the hex epoch expiry of the signed FB CDN URL; report what remains.
function expiresInOf(url: string): string {
  const match = /[?&]oe=([0-9a-fA-F]+)/.exec(String(url));
  if (!match) return '';
  const seconds = parseInt(match[1], 16) - Math.floor(Date.now() / 1000);
  if (!seconds || seconds <= 0) return '';
  if (seconds >= 86400) return Math.round(seconds / 86400) + 'd';
  if (seconds >= 3600) return Math.ceil(seconds / 3600) + 'h';
  return Math.ceil(seconds / 60) + 'min';
}

function addStream(
  url: string,
  quality: string,
  media: SubslMedia,
  streams: Stream[],
  latencyMs: number,
  episodeLabel: string
): void {
  for (let i = 0; i < streams.length; i++) {
    if (streams[i].url === url) return;
  }
  const host = hostOf(url);
  const subs = subtitleFiles(media.subtitleUrl);
  const stream = makeStream(config, url, quality, host, {
    'User-Agent': HEADERS['User-Agent'],
    'Referer': config.base + '/'
  }, media, subs);
  // Direct progressive files, never an m3u8 or an embed page.
  stream.format = 'mp4';
  stream.type = 'mp4';
  if (episodeLabel) {
    stream.title += ' • ' + episodeLabel;
    stream.description += ' • ' + episodeLabel;
  }
  const source = {
    server: host,
    quality: quality,
    bitrate: bitrateOf(url),
    expiresIn: expiresInOf(url),
    latencyMs: latencyMs,
    imdbId: media.imdbId || '',
    subtitleUrl: media.subtitleUrl || ''
  };
  streams.push(enrichMetadata(config, stream, source));
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  const subsl = media as SubslMedia;
  if (!subsl || !subsl.raw) return Promise.resolve([]);
  const raw = subsl.raw;
  const type = wantedType(String(subsl.mediaType || mediaType));
  const streams: Stream[] = [];
  const latencyMs = subsl.latencyMs || 0;

  if (type === 'movie' && Array.isArray(raw.movie_links)) {
    for (let i = 0; i < raw.movie_links.length; i++) {
      const link = raw.movie_links[i] || {};
      const url = String(link.url || '');
      if (!/^https?:\/\//.test(url)) continue;
      const quality = /\d{3,4}/.test(String(link.quality || '')) ?
        normalizeQuality(String(link.quality)) : 'auto';
      addStream(url, quality, subsl, streams, latencyMs, '');
    }
  } else if (type === 'tv' && Array.isArray(raw.seasons)) {
    for (let i = 0; i < raw.seasons.length; i++) {
      const sn = raw.seasons[i] || {};
      if (String(sn.season_number) !== String(season) || !Array.isArray(sn.episodes)) continue;
      for (let j = 0; j < sn.episodes.length; j++) {
        const ep = sn.episodes[j] || {};
        if (String(ep.episode_number) !== String(episode)) continue;
        const url = String(ep.video_link || '');
        if (!/^https?:\/\//.test(url)) continue;
        // The episode rows do not expose a resolution; keep it honest.
        const label = 'S' + season + 'E' + episode +
          (ep.title ? ' ' + String(ep.title) : '');
        addStream(url, 'auto', subsl, streams, latencyMs, label);
      }
    }
  }
  // TODO: the API host is a temporary trycloudflare tunnel. When it moves,
  // discover the new host from the site's search chunk instead of guessing.
  return Promise.resolve(streams);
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
        if (/\.srt(?:\?|$)/i.test(stream.url) || /\/embed\//i.test(stream.url)) continue;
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
