import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { fetchDetails, resolveTitle, searchMulti, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Moonflix: TypeScript source, bundled to build/providers/moonflix.js.
// Real endpoints only (observed in the legacy provider and re-verified against
// the live service on 2026-11-28):
//   - GET https://api.tmdb.org/3/search/multi?api_key=...&query=... (title -> id)
//   - GET https://vidb-02at.onrender.com/api/stream?tmdb=<id>&type=movie
//   - GET https://vidb-02at.onrender.com/api/stream?tmdb=<id>&s=<season>&e=<episode>
// The stream API answers with an object such as:
//   { available: true, type: 'movie', server: 'orion', thumbnails: '<sprite-url>',
//     sources: [{ url: '<direct .m3u8>', quality: '1080p' }], _meta: {...} }
// Only direct HLS URLs from `sources` (or the documented `m3u8_path` + `_base`
// fallback) are returned. Embed/player pages are never emitted as streams.
// The HLS manifest was observed with #EXTM3U + audio/subtitle tracks and a
// stable (database-cached, not single-use) URL, so pre-flight probing is safe
// and supplies real audio/subs/bitrate/codec metadata.

export const config: ProviderConfig = {
  id: 'moonflix',
  name: 'Moonflix',
  base: 'https://moonflix.website',
  // Both endpoint shapes were answered with `available: true` and direct HLS:
  // tmdb=550&type=movie and tmdb=1396&s=1&e=1.
  supportedTypes: ['movie', 'tv'],
  // The site ships <html lang="en">, an English UI/description, and performs
  // TMDB lookups with language=en-US. Multi-audio is a per-source feature
  // surfaced as stream metadata, not a separate site catalog language.
  contentLanguage: ['en'],
  // Every observed source URL is an .m3u8 manifest; no mp4 was returned.
  formats: ['m3u8'],
  allow_pre_fetch: true,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const STREAM_API = 'https://vidb-02at.onrender.com/api/stream';
// Public key embedded in the Moonflix player bundle; it is not a secret.
const SITE_TMDB_KEY = 'b85ea590b2ffd2a8d04e068fc069001e';
const IMG = 'https://image.tmdb.org/t/p/w500';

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
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  // Prefer the site's own observed key, then the shared fallbacks.
  return [SITE_TMDB_KEY].concat(TMDB_KEYS);
}

// TMDB details are optional metadata: a failed key never breaks discovery.
function details(id: string, type: string, userConfig: any): Promise<Media | null> {
  const list = keys(userConfig);
  let index = 0;
  function next(): Promise<Media | null> {
    if (index >= list.length) return Promise.resolve(null);
    return fetchDetails(id, type, list[index++], HEADERS).then(function (info: Media | null) {
      return info || next();
    });
  }
  return next();
}

function search(query: string, list: string[], index: number): Promise<any[]> {
  if (index >= list.length) return Promise.resolve([]);
  return searchMulti(query, list[index], HEADERS).then(function (rows: any[]) {
    return rows && rows.length ? rows : search(query, list, index + 1);
  }).catch(function () {
    return search(query, list, index + 1);
  });
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '');
  // A numeric TMDB id needs no lookup; it is the identifier the stream API
  // consumes directly.
  if (/^\d+$/.test(query)) {
    return Promise.resolve({ id: query, title: query, mediaType: type } as Media);
  }
  return search(query, keys(userConfig), 0).then(function (rows: any[]) {
    const matching = rows.filter(function (row: any) {
      return row && String(row.media_type || '') === type;
    });
    const pool = matching.length ? matching : rows;
    const pick = pickByTitle(pool, query, function (row: any) {
      return row ? String(row.title || row.name || row.original_title || row.original_name || '') : '';
    });
    if (!pick || !pick.id) return null;
    const id = String(pick.id);
    const date = String(pick.release_date || pick.first_air_date || '');
    const basic: Media = {
      id: id,
      title: String(pick.title || pick.name || query),
      year: date ? parseInt(date.slice(0, 4), 10) : null,
      overview: pick.overview ? String(pick.overview) : '',
      poster: pick.poster_path ? IMG + pick.poster_path : '',
      backdrop: pick.backdrop_path ? IMG + pick.backdrop_path : '',
      rating: pick.vote_average != null ? Number(pick.vote_average) : null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: []
    };
    return details(id, type, userConfig).then(function (info: Media | null) {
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

// Moonflix-specific metadata hook. The API exposes `server` ("orion"), a
// `thumbnails` sprite URL, `sources[].quality` and `_meta`; the HLS manifest
// (via pre-flight) exposes audio, subtitles, bitrate and codec. Whatever is
// present is folded into the stream and rendered through formatName().
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  const label = source.serverLabel || source.fansub || source.server || source.provider;
  if (label) updated.server = String(label);

  let audio: string[] = [];
  if (Array.isArray(source.audioTracks) && source.audioTracks.length) {
    for (let i = 0; i < source.audioTracks.length; i++) {
      const track = source.audioTracks[i] || {};
      const value = track.label || track.language || track.name || '';
      if (value && audio.indexOf(String(value)) === -1) audio.push(String(value));
    }
  }
  if (!audio.length && (source.audioLanguages || source.audio)) {
    const raw = source.audioLanguages || source.audio;
    audio = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (audio.length) {
    updated.audioLanguages = audio;
    updated.audio = audio[0];
  }

  let subtitles: string[] = [];
  if (Array.isArray(source.subtitleLanguages)) subtitles = source.subtitleLanguages;
  if (!subtitles.length && Array.isArray(source.subtitles) && source.subtitles.length) {
    for (let i = 0; i < source.subtitles.length; i++) {
      const sub = source.subtitles[i];
      const value = typeof sub === 'string' ? sub :
        (sub && (sub.label || sub.language || sub.name)) || 'Subtitle ' + (i + 1);
      if (value && subtitles.indexOf(String(value)) === -1) subtitles.push(String(value));
    }
  }
  if (!subtitles.length && source.captions) {
    const raw = source.captions;
    subtitles = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (subtitles.length) updated.subtitleLanguages = subtitles;

  const quality = source.height || source.resolution || source.quality;
  if (quality) updated.quality = normalizeQuality(String(quality));
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.latencyMs) updated.latency = String(source.latencyMs) + 'ms';
  if (source.expiresIn) updated.expiresIn = String(source.expiresIn);

  // The sprite preview is a real API field, but it is an HLS thumbnail track,
  // not a poster image, so it is described rather than used as `poster`.
  const extra: string[] = [];
  if (source.thumbnails) extra.push('Thumbnails: ' + String(source.thumbnails));
  if (source.servedFrom) extra.push('Served from: ' + String(source.servedFrom));
  if (source.sourceCount) extra.push('Sources: ' + String(source.sourceCount));
  if (extra.length) {
    updated.description = (updated.description || '') + ' — ' + extra.join(' • ');
  }

  updated.name = formatName(config, updated);
  return updated;
}

function streamUrl(data: any): string {
  const sources = Array.isArray(data.sources) ? data.sources : [];
  for (let i = 0; i < sources.length; i++) {
    const source = sources[i];
    if (source && source.url && /^https?:\/\//.test(String(source.url))) return String(source.url);
  }
  // Documented legacy fallback field pair, only used when `sources` is empty.
  if (data.m3u8_path && data._base) {
    return String(data._base).replace(/\/$/, '') + '/' + String(data.m3u8_path).replace(/^\//, '');
  }
  return '';
}

function buildSource(data: any, url: string): any {
  const sources = Array.isArray(data.sources) ? data.sources : [];
  let matched: any = null;
  for (let i = 0; i < sources.length; i++) {
    if (sources[i] && sources[i].url && String(sources[i].url) === url) { matched = sources[i]; break; }
  }
  if (!matched && sources.length) matched = sources[0];
  const meta = data._meta || {};
  return {
    url: url,
    server: String(data.server || (matched && matched.server) || config.name),
    quality: String((matched && (matched.quality || matched.label)) || data.quality || ''),
    thumbnails: data.thumbnails || '',
    servedFrom: meta.servedFrom || data._cached || '',
    sourceCount: meta.sourceCount || sources.length,
    audio: (matched && (matched.audioLanguages || matched.audio)) || '',
    subtitles: (matched && (matched.subtitleLanguages || matched.subtitles)) || '',
    bitrate: (matched && matched.bitrate) || '',
    codec: (matched && matched.codec) || '',
    size: (matched && (matched.size || matched.filesize)) || ''
  };
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  const type = wantedType(mediaType);
  let url = STREAM_API + '?tmdb=' + encodeURIComponent(String(media.id));
  if (type === 'movie') {
    url += '&type=movie';
  } else {
    url += '&s=' + encodeURIComponent(String(parseInt(String(season), 10) || 1)) +
      '&e=' + encodeURIComponent(String(parseInt(String(episode), 10) || 1));
  }
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    if (!data || data.available === false) return [];
    const playable = streamUrl(data);
    if (!playable) return [];
    const source = buildSource(data, playable);
    const stream = makeStream(config, playable, source.quality, source.server, {
      'User-Agent': HEADERS['User-Agent'],
      'Referer': config.base + '/'
    }, media);
    return [enrichMetadata(config, applySourceInfo(config, stream, source), source)];
  }).catch(function () { return []; });
}

export function getStreams(
  tmdbId: string,
  mediaType: string,
  season: number,
  episode: number,
  userConfig?: any
): Promise<Stream[]> {
  const raw = String(tmdbId || '');
  return resolveTitle(raw, mediaType, keys(userConfig), HEADERS)
    .then(function (title: string) {
      const query = title || (/^\d+$/.test(raw) ? raw : '');
      if (!query) throw new Error('title unavailable');
      return findMedia(query, mediaType, userConfig);
    })
    .then(function (media: Media | null) {
      if (!media) throw new Error('media not found');
      return getPlayableStreams(media, mediaType, season, episode);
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
