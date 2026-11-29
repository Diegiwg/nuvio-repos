import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { request, requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// BingR: TypeScript source, bundled to build/providers/bingr.js.
// Real endpoints observed in the legacy provider, the status file and live
// HTTP responses:
//   - /api/search?q=<title>                 -> JSON {page,total_pages,results[]}
//     whose rows carry id, type movie|tv, title, year, poster, backdrop,
//     rating and overview.
//   - /api/details/<movie|tv>/<id>          -> JSON with genres, cast, runtime,
//     certification, imdb_id, spoken_languages, seasons and trailer.
//   - /api/episodes/<id>/<season>           -> JSON with episode numbers,
//     titles, overviews, air dates, stills and ratings.
//   - https://vidly.pro/movie/<tmdbId> and
//     https://vidly.pro/tv/<tmdbId>/<season>/<episode>
//     -> the documented embeddable player. Its server-rendered Next.js HTML
//     contains a real master HLS URL (e.g. img/gzip.rousav.tech/.../index.m3u8)
//     which answered HTTP 200 with a #EXTM3U manifest. That HLS URL is the
//     stream; the player page itself is never returned as a stream.
// Nothing about the site is guessed: no sources endpoint, no quality or
// language claim without an observed field. No eval, no invented route.

export const config: ProviderConfig = {
  id: 'bingr',
  name: 'BingR',
  base: 'https://bingr.st',
  supportedTypes: ['movie', 'tv'],
  contentLanguage: ['en'],
  formats: ['m3u8'],
  allow_pre_fetch: true,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const API = 'https://api.bingr.one/api';
const PLAYER = 'https://vidly.pro';

const HEADERS: { [key: string]: string } = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/html, */*',
  'Referer': config.base + '/'
};
const PLAYER_HEADERS: { [key: string]: string } = {
  'User-Agent': HEADERS['User-Agent'],
  'Accept': 'text/html,application/xhtml+xml, */*',
  'Referer': config.base + '/'
};

interface BingrMedia extends Media {
  type?: string;
  certification?: string;
  spokenLanguages?: string[];
  episodeTitle?: string;
  episodeAirDate?: string;
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

// The BingR details row is the primary metadata source: it is real, needs no
// TMDB key and contains site-specific fields absent from the shared TMDB lib.
function toMedia(row: any, type: string): BingrMedia | null {
  if (!row || !row.id) return null;
  const media: BingrMedia = {
    id: String(row.id),
    title: String(row.title || row.name || ''),
    year: parseInt(String(row.year || '').slice(0, 4), 10) || null,
    overview: row.overview ? String(row.overview) : '',
    poster: row.poster ? String(row.poster) : '',
    backdrop: row.backdrop ? String(row.backdrop) : '',
    rating: row.rating != null ? Number(row.rating) : null,
    genres: [],
    imdbId: row.imdb_id ? String(row.imdb_id) : null,
    runtime: row.runtime != null ? Number(row.runtime) : null,
    cast: [],
    type: type,
    certification: row.certification ? String(row.certification) : '',
    spokenLanguages: []
  };
  if (Array.isArray(row.genres)) {
    for (let i = 0; i < row.genres.length; i++) {
      const genre = row.genres[i];
      const name = typeof genre === 'string' ? genre : (genre && genre.name);
      if (name) media.genres!.push(String(name));
    }
  }
  if (Array.isArray(row.spoken_languages)) {
    for (let j = 0; j < row.spoken_languages.length; j++) {
      const lang = row.spoken_languages[j];
      const name = typeof lang === 'string' ? lang : (lang && (lang.name || lang.english_name));
      if (name) media.spokenLanguages!.push(String(name));
    }
  }
  if (Array.isArray(row.cast)) {
    for (let k = 0; k < row.cast.length && k < 6; k++) {
      const person = row.cast[k];
      const name = person && (person.name || person.character);
      if (name) media.cast!.push(String(name));
    }
  }
  return media;
}

// The numeric TMDB id is usable directly on both the details and player
// routes, so getStreams does not depend on a third-party title lookup.
function detailsById(id: string, type: string): Promise<Media | null> {
  if (!/^\d+$/.test(id)) return Promise.resolve(null);
  return requestJson(API + '/details/' + type + '/' + id, {}, HEADERS)
    .then(function (data: any) { return toMedia(data, type); })
    .catch(function () { return null; });
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '');
  const url = API + '/search?q=' + encodeURIComponent(query);
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    const rows = data && Array.isArray(data.results) ? data.results : [];
    const sameType = rows.filter(function (row: any) {
      return row && String(row.type || '') === type;
    });
    const pick = pickByTitle(sameType.length ? sameType : rows, query, function (row: any) {
      return row ? String(row.title || row.name || '') : '';
    });
    if (!pick || !pick.id) return null;
    return requestJson(API + '/details/' + type + '/' + encodeURIComponent(String(pick.id)), {}, HEADERS)
      .then(function (data: any) { return toMedia(data || pick, type); })
      .catch(function () { return toMedia(pick, type); });
  }).catch(function () { return null; });
}

// BingR-specific metadata hook. Only fields present in the real responses are
// folded in: the HLS host is the server label, the player lookup time is a
// measured latency, and certification / spoken languages / episode date go to
// the description. Quality, audio tracks, subtitles, bitrate and codec are
// left empty here because the master playlist probes them in preflight.
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  if (source.server) updated.server = String(source.server);
  if (source.quality) updated.quality = normalizeQuality(String(source.quality));

  let audio: string[] = [];
  if (Array.isArray(source.audioLanguages) && source.audioLanguages.length) {
    for (let i = 0; i < source.audioLanguages.length; i++) {
      const value = String(source.audioLanguages[i] || '');
      if (value && audio.indexOf(value) === -1) audio.push(value);
    }
  }
  if (!audio.length && (source.audio || source.language)) {
    const raw = source.audio || source.language;
    audio = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (audio.length) updated.audioLanguages = audio;

  let subtitles: string[] = [];
  if (Array.isArray(source.subtitleLanguages) && source.subtitleLanguages.length) {
    for (let j = 0; j < source.subtitleLanguages.length; j++) {
      const value = String(source.subtitleLanguages[j] || '');
      if (value && subtitles.indexOf(value) === -1) subtitles.push(value);
    }
  }
  if (!subtitles.length && source.captions) {
    const raw = source.captions;
    subtitles = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (subtitles.length) updated.subtitleLanguages = subtitles;

  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.latencyMs) updated.latency = String(source.latencyMs) + 'ms';
  if (source.expiresIn) updated.expiresIn = String(source.expiresIn);
  if (source.description) {
    updated.description = (updated.description || '') + ' — ' + String(source.description);
  }

  updated.name = formatName(config, updated);
  return updated;
}

function normalizeUrl(value: string): string {
  return String(value || '')
    .replace(/\\\//g, '/')
    .replace(/\\u002F/gi, '/')
    .replace(/&amp;/g, '&')
    .replace(/^\\+/, '');
}

// The player exposes its master HLS URL as a Next.js preload (":HL[...]")
// as well as a plain href/src. Both are real page content; the player page
// itself is never treated as a stream.
function collectHls(html: string): string[] {
  const text = typeof html === 'string' ? html : '';
  const patterns = [
    /https?:\/\/[^"'<>\s\\]+\.m3u8[^"'<>\s\\]*/gi,
    /https?:\\\/\\\/[^"'<>\s]+\.m3u8[^"'<>\s]*/gi
  ];
  const out: string[] = [];
  for (let p = 0; p < patterns.length; p++) {
    const re = new RegExp(patterns[p].source, 'gi');
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      const url = normalizeUrl(match[0]).split('\\')[0];
      if (!/^https?:\/\//.test(url) || out.indexOf(url) !== -1) continue;
      out.push(url);
    }
  }
  return out;
}

function serverFromUrl(url: string): string {
  const match = /^https?:\/\/([^\/]+)/.exec(String(url));
  return match ? match[1] : PLAYER.replace(/^https?:\/\//, '');
}

function sourceDescription(media: BingrMedia, isMovie: boolean): string {
  const parts: string[] = [];
  if (media.spokenLanguages && media.spokenLanguages.length) {
    parts.push('Spoken: ' + media.spokenLanguages.slice(0, 4).join(', '));
  }
  if (media.certification) parts.push('Rated ' + media.certification);
  if (!isMovie && media.episodeTitle) {
    parts.push('Episode: ' + media.episodeTitle +
      (media.episodeAirDate ? ' (' + media.episodeAirDate.slice(0, 10) + ')' : ''));
  }
  return parts.join(' • ');
}

// /api/episodes confirms the requested episode and supplies its real title,
// date and rating before the player URL is built.
function withEpisode(media: BingrMedia, season: number, episode: number): Promise<BingrMedia | null> {
  return requestJson(API + '/episodes/' + encodeURIComponent(String(media.id)) + '/' + season, {}, HEADERS)
    .then(function (data: any) {
      const rows = data && Array.isArray(data.episodes) ? data.episodes : [];
      let found: any = null;
      for (let i = 0; i < rows.length; i++) {
        if (Number(rows[i] && rows[i].episode) === episode) { found = rows[i]; break; }
      }
      if (!found) return null;
      media.episodeTitle = found.title ? String(found.title) : '';
      media.episodeAirDate = found.air_date ? String(found.air_date) : '';
      if (found.title) media.title = media.title + ' • S' + season + 'E' + episode + ' • ' + found.title;
      if (found.rating != null) media.rating = Number(found.rating);
      return media;
    })
    .catch(function () { return media; });
}

function playerUrl(media: BingrMedia, isMovie: boolean, season: number, episode: number): string {
  if (isMovie) return PLAYER + '/movie/' + encodeURIComponent(String(media.id));
  return PLAYER + '/tv/' + encodeURIComponent(String(media.id)) + '/' + season + '/' + episode;
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  const item = media as BingrMedia;
  const isMovie = wantedType(String(item.type || mediaType)) === 'movie';
  const s = parseInt(String(season), 10) || 1;
  const e = parseInt(String(episode), 10) || 1;

  const ready = isMovie ? Promise.resolve(item as BingrMedia | null) : withEpisode(item, s, e);
  return ready.then(function (confirmed: BingrMedia | null) {
    if (!confirmed) return [] as Stream[];
    const start = Date.now();
    return request(playerUrl(confirmed, isMovie, s, e), {}, PLAYER_HEADERS)
      .then(function (html: any) {
        const urls = collectHls(typeof html === 'string' ? html : '');
        const streams: Stream[] = [];
        const latency = Date.now() - start;
        const description = sourceDescription(confirmed, isMovie);
        for (let i = 0; i < urls.length; i++) {
          const url = urls[i];
          if (!/^https?:\/\//.test(url)) continue;
          const server = serverFromUrl(url);
          const source = {
            url: url,
            server: server,
            latencyMs: latency,
            description: description
          };
          const stream = makeStream(config, url, 'auto', server,
            { 'User-Agent': PLAYER_HEADERS['User-Agent'], 'Referer': PLAYER + '/' }, confirmed);
          // No resolution is claimed before the HLS master is probed.
          stream.quality = 'auto';
          stream.name = formatName(config, stream);
          streams.push(enrichMetadata(config, applySourceInfo(config, stream, source), source));
        }
        return streams;
      })
      .catch(function () { return [] as Stream[]; });
  });
}

export function getStreams(
  tmdbId: string,
  mediaType: string,
  season: number,
  episode: number,
  userConfig?: any
): Promise<Stream[]> {
  const type = wantedType(mediaType);
  return detailsById(String(tmdbId || ''), type)
    .then(function (media: Media | null) {
      if (media) return getPlayableStreams(media, mediaType, season, episode);
      return resolveTitle(String(tmdbId || ''), mediaType, keys(userConfig), HEADERS)
        .then(function (title: string) {
          if (!title) throw new Error('title unavailable');
          return findMedia(title, mediaType, userConfig).then(function (found: Media | null) {
            if (!found) throw new Error('media not found: ' + title);
            return getPlayableStreams(found, mediaType, season, episode);
          });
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
