import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { request, requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { formatName } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// M4uHD: TypeScript source, bundled to build/providers/ds-m4uhd.js.
// Real endpoints only (status/ds-m4uhd.json + legacy providers/ds-m4uhd.js):
//   - GET /searchJS?term=<title> -> JSON array of suggestion strings.
//   - GET /search/<slug> -> HTML with movie-card-link anchors and titles.
//   - GET /movies/<slug> -> page with a span.diplayer data value and CSRF
//     _token; POST /ajax with m4uhd=<data>, _token=<token>, session cookie and
//     X-Requested-With -> HTML with a third-party player iframe.
// The iframe host is a player, not a playable stream: no m3u8/mp4 was observed.
// TODO: getPlayableStreams() returns [] until a real response yields a direct
// media URL; no eval, no guessed URL and no embed-as-stream.

export const config: ProviderConfig = {
  id: 'ds-m4uhd',
  name: 'M4uHD',
  base: 'https://m4uhd.vip',
  // Studied: status/ds-m4uhd.json documents movie and tv for the service;
  // the reproduced search page exposes movie-card-link rows only, so TV is
  // recorded from the documented scope but remains unverified here.
  supportedTypes: ['movie', 'tv'],
  // Studied: the live GET /searchJS?term=interstellar answer is an array of
  // English suggestion strings and /search/<slug> is served with <html lang="en">.
  contentLanguage: ['en'],
  // Studied: the /ajax response contains a player iframe only; no .m3u8 or
  // .mp4 URL was observed in it or in the player page.
  formats: [],
  // No direct media URL exists to probe; no player ticket is consumed.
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

interface M4uMedia extends Media {
  movieUrl?: string;
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

// The site's own slug normalizer, ported from the documented js/js-m4u.js
// behaviour and from the legacy provider. Used only on the real search route.
function m4uSlug(value: string): string {
  let text = String(value || '').toLowerCase();
  text = text.replace(/%20/g, '-').replace(/:/g, '-').replace(/--/g, '');
  text = text.replace(/\(/g, '').replace(/\)/g, '').replace(/\[/g, '').replace(/\]/g, '');
  text = text.replace(/ -/g, '').replace(/\|/g, '').replace(/,/g, '').replace(/-\//g, '/');
  return text.replace(/ /g, '-').replace(/[^a-zA-Z0-9 -]/g, '')
    .replace(/[ -]+/g, '-').replace(/^-|-$/g, '');
}

// The documented suggestions endpoint is useful for confirming that the site
// indexes the title; discovery itself uses the real /search/<slug> page.
function hasSuggestion(title: string): Promise<boolean> {
  const url = config.base + '/searchJS?term=' + encodeURIComponent(String(title || ''));
  return requestJson(url, {}, HEADERS).then(function (rows: any) {
    return Array.isArray(rows) && rows.length > 0;
  }).catch(function () { return false; });
}

export function findMedia(title: string, mediaType: string): Promise<Media | null> {
  const query = String(title || '').trim();
  if (!query) return Promise.resolve(null);
  void mediaType;
  return hasSuggestion(query).then(function () {
    const url = config.base + '/search/' + encodeURIComponent(m4uSlug(query));
    return request(url, {}, HEADERS);
  }).then(function (html: any) {
    const rows: any[] = [];
    const re = /<a\s+href="(movies\/[^"]+)"\s+title="([^"]+)"[^>]*class="movie-card-link"/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(String(html || ''))) !== null) {
      rows.push({ href: match[1], title: match[2] });
    }
    const pick = pickByTitle(rows, query, function (row: any) {
      return row ? String(row.title || '').replace(/\s*\((?:19|20)\d{2}\)\s*$/, '') : '';
    });
    if (!pick || !pick.href) return null;
    const label = String(pick.title || query);
    const yearMatch = /(19|20)\d{2}/.exec(label);
    const movieUrl = config.base + '/' + String(pick.href).replace(/^\//, '');
    const media: M4uMedia = {
      id: movieUrl,
      title: label.replace(/\s*\((?:19|20)\d{2}\)\s*$/, ''),
      year: yearMatch ? parseInt(yearMatch[0], 10) : null,
      overview: '',
      poster: '',
      backdrop: '',
      rating: null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: [],
      movieUrl: movieUrl
    };
    return media;
  }).catch(function () { return null; });
}

// M4uHD-specific metadata hook. The real search card exposes a title with a
// year and the movie URL; the player response would expose a label/server plus
// any audio, subtitle, quality, size or codec fields. Only observed values are
// mapped into the technical stream name.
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
  if (source.year) notes.push('year: ' + String(source.year));
  if (source.movieUrl) notes.push('page: ' + String(source.movieUrl));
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
  // TODO: the documented POST /ajax chain was rechecked on 2026-11-29: with
  // the real .diplayer data, CSRF _token and session cookie it answered a
  // third-party player iframe, but that page contains no .m3u8/.mp4 URL.
  // There is no direct media to emit; a player iframe must never be returned
  // as a stream. No ticket is probed and no URL is invented.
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
        if (/\/ajax|\/embed\/|\/play\//i.test(stream.url)) continue;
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
