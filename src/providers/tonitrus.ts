import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { fetchDetails, resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, describe, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Tonitrus: TypeScript source, bundled to build/providers/tonitrus.js.
// Only endpoints observed in the legacy provider / status / real responses:
//   - GET /api/movies?q=<title>&page=1&limit=5  -> { movies: [{ id, title,
//       tmdbId, description, genre, thumbnailUrl, backdropUrl, rating,
//       releaseYear, ... }] }
//   - GET /api/tv?q=<title>&page=1&limit=5      -> { shows: [...] }
//   - GET /api/movies/<id>/playback             -> { sourceUnavailable,
//       sources: [{ label, url, type, providers, providerLabels }] }
//   - GET /api/tv/<id>/seasons/<s>/episodes     -> { season: { episodes:
//       [{ id, episodeNumber, title, ... }] } }
//   - GET /api/tv/episodes/<episodeId>          -> { episode: { mirrors:
//       [...], subtitles: [{ language, label, url }] } }
// A 'direct' source URL returned by playback/mirrors points at the site's own
// /direct JSON with { url, type, provider }; that URL is resolved once to get
// the real HLS proxy URL. 'embed'/'iframe' entries (primesrc, vidrock) are
// never returned as streams. The /hls-proxy URLs carry an e= expiry epoch
// (~6h observed) and a signature s=, so allow_pre_fetch is false: the TTL is
// displayed from the token but the short-lived ticket is never probed.

export const config: ProviderConfig = {
  id: 'tonitrus',
  name: 'Tonitrus',
  base: 'https://tonitrus.online',
  // Both movie and TV search/playback were confirmed on real responses.
  // English catalog metadata and English HLS audio were observed; en/es/fr/ar
  // VTT tracks appear on TV episodes and are attached as subtitle metadata.
  supportedTypes: ['movie', 'tv'],
  contentLanguage: ['en'],
  formats: ['m3u8'],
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

interface TonitrusMedia extends Media {
  mediaType?: string;
  tmdbId?: string;
  backdropUrl?: string;
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

// TMDB details are optional: the site search row already has title/year/
// poster/rating/genre. A dead public key must not break discovery.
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

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '');
  const path = type === 'movie' ? 'movies' : 'tv';
  const url = config.base + '/api/' + path + '?q=' + encodeURIComponent(query) +
    '&page=1&limit=5';
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    const rows = type === 'movie' ?
      ((data && data.movies) || []) : ((data && data.shows) || []);
    const pick = pickByTitle(rows, query, function (row: any) {
      return row ? String(row.title || row.name || '') : '';
    });
    if (!pick || !pick.id) return null;
    const tmdbId = pick.tmdbId != null ? String(pick.tmdbId) : '';
    const year = parseInt(String(pick.releaseYear || '').slice(0, 4), 10);
    const runtime = parseInt(String(pick.durationSeconds || 0), 10);
    const basic: TonitrusMedia = {
      id: String(pick.id),
      title: String(pick.title || pick.name || query),
      year: isNaN(year) ? null : year,
      overview: String(pick.description || ''),
      poster: String(pick.thumbnailUrl || ''),
      backdropUrl: String(pick.backdropUrl || ''),
      rating: pick.rating != null ? Number(pick.rating) : null,
      genres: pick.genre ? [String(pick.genre)] : [],
      runtime: runtime > 0 ? Math.round(runtime / 60) : null,
      cast: [],
      imdbId: null,
      mediaType: type,
      tmdbId: tmdbId
    };
    if (!tmdbId || !/^\d+$/.test(tmdbId)) return basic;
    return details(tmdbId, type, userConfig).then(function (info: Media | null) {
      if (!info) return basic;
      if (info.title) basic.title = info.title;
      if (info.year) basic.year = info.year;
      if (info.imdbId) basic.imdbId = info.imdbId;
      if (info.overview) basic.overview = info.overview;
      if (info.poster) basic.poster = info.poster;
      if (info.rating) basic.rating = info.rating;
      if (info.runtime) basic.runtime = info.runtime;
      if (info.genres && info.genres.length) basic.genres = info.genres;
      if (info.cast && info.cast.length) basic.cast = info.cast;
      return basic;
    });
  }).catch(function () { return null; });
}

// Tonitrus-specific hook. The playback JSON exposes source type ('direct' or
// 'hls'), label, providers[] / providerLabels{} server names and signed e=
// expiry; episode detail exposes subtitle language/label/url rows. All are
// folded into the stream and rendered via formatName().
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  const server = source.serverLabel || source.server || source.provider;
  if (server) updated.server = String(server);

  let audio: string[] = [];
  if (Array.isArray(source.audioLanguages) && source.audioLanguages.length) {
    audio = source.audioLanguages;
  } else if (source.language || source.audio) {
    audio = [String(source.language || source.audio)];
  }
  if (audio.length) {
    const clean: string[] = [];
    for (let i = 0; i < audio.length; i++) {
      const value = String(audio[i] || '').trim();
      if (value && clean.indexOf(value) === -1) clean.push(value);
    }
    if (clean.length) {
      updated.audioLanguages = clean;
      updated.audio = clean[0];
    }
  }

  if (Array.isArray(source.subtitleLanguages) && source.subtitleLanguages.length) {
    updated.subtitleLanguages = source.subtitleLanguages;
  }

  const quality = String(source.quality || source.resolution || '');
  if (/\d{3,4}/.test(quality)) updated.quality = normalizeQuality(quality);
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.hdr) updated.hdr = String(source.hdr);
  if (source.expiresIn) updated.expiresIn = String(source.expiresIn);

  updated.name = formatName(config, updated);
  return updated;
}

function decoded(value: string): string {
  try {
    return decodeURIComponent(String(value || ''));
  } catch (err) {
    return String(value || '');
  }
}

function absoluteUrl(value: string): string {
  const url = String(value || '');
  if (/^https?:\/\//i.test(url)) return url;
  if (url.charAt(0) === '/') return config.base + url;
  return '';
}

// e= on /hls-proxy is an expiry epoch (observed ~6h ahead, i= instance id and
// s= signature). report the remaining TTL instead of probing the ticket.
function ttlFromUrl(url: string): string {
  const signed = /[?&]e=(\d{10})(?:[&#]|$)/.exec(decoded(url));
  if (!signed) return '';
  const left = parseInt(signed[1], 10) - Math.floor(Date.now() / 1000);
  if (!isFinite(left) || left <= 0) return '';
  if (left < 3600) return Math.ceil(left / 60) + 'm';
  return Math.ceil(left / 3600) + 'h';
}

function kindOf(source: any, url: string): string {
  const type = String(source && source.type || '').toLowerCase();
  if (type === 'embed' || type === 'iframe') return type;
  if (type === 'hls' || /hls-proxy|\.m3u8/i.test(decoded(url))) return 'hls';
  if (/\.mp4(?:[?#]|$)/i.test(decoded(url))) return 'direct';
  return type || 'hls';
}

// No resolution field exists in the site JSON; only a real source field or a
// real quality in the server label is used. Otherwise the stream stays 'auto'
// (the master playlist is adaptive) instead of claiming an invented 1080p.
function qualityOf(source: any): string {
  const raw = String(source && (source.quality || source.resolution || source.height) || '');
  if (/\d{3,4}/.test(raw)) return normalizeQuality(raw);
  const label = String(source && (source.label || source.server || '') || '');
  const match = /\b(2160p|1080p|720p|480p|360p|4k)\b/i.exec(label);
  return match ? normalizeQuality(match[1]) : '';
}

function serverOf(source: any, provider: string): string {
  const labels = source && source.providerLabels ? source.providerLabels : {};
  const key = provider || String(source && (source.provider || '') || '');
  const human = labels[key];
  const name = String(human || (source && source.serverLabel) ||
    (source && source.label) || key || config.name);
  const kind = kindOf(source, String(source && source.url || ''));
  const suffix = kind === 'hls' || kind === 'direct' ? ' (' + kind + ')' : '';
  return name + suffix;
}

function subtitleInfo(rows: any[]): { files: any[]; languages: string[] } {
  const files: any[] = [];
  const languages: string[] = [];
  if (!Array.isArray(rows)) return { files: files, languages: languages };
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] || {};
    const language = String(row.language || row.lang || '');
    const label = String(row.label || language || 'Subtitle');
    const file = absoluteUrl(String(row.url || row.file || row.src || ''));
    if (file) files.push({ file: file, label: label, kind: 'captions' });
    if (language && languages.indexOf(language) === -1) languages.push(language);
  }
  return { files: files, languages: languages };
}

function sourceInfo(source: any, url: string, provider: string, subs: string[]): any {
  return {
    url: url,
    provider: provider || String(source && source.provider || '') || config.name,
    serverLabel: serverOf(source, provider),
    language: String(source && (source.language || source.lang) || ''),
    audioLanguages: source && source.audioLanguages || [],
    quality: qualityOf(source),
    resolution: String(source && source.resolution || ''),
    subtitleLanguages: subs,
    size: String(source && (source.size || source.filesize) || ''),
    codec: String(source && source.codec || ''),
    bitrate: String(source && source.bitrate || ''),
    expiresIn: ttlFromUrl(url)
  };
}

function relabel(stream: Stream, media: Media, server: string, quality: string): void {
  const label = describe(media, server, quality);
  stream.title = label;
  stream.description = [label,
    media.overview ? String(media.overview).slice(0, 300) : '',
    media.poster ? 'Poster: ' + media.poster : ''
  ].filter(function (part: string) { return !!part; }).join(' — ');
}

function pushStream(
  source: any,
  media: Media,
  streams: Stream[],
  subs: { files: any[]; languages: string[] },
  provider: string
): void {
  const url = absoluteUrl(String(source && source.url || ''));
  if (!/^https?:\/\//.test(url)) return;
  const kind = kindOf(source, url);
  if (kind === 'embed' || kind === 'iframe') return;
  if (/primesrc|vidrock|\/embed(?:\/|\?)/i.test(url)) return;
  for (let i = 0; i < streams.length; i++) {
    if (streams[i].url === url) return;
  }

  const info = sourceInfo(source, url, provider, subs.languages);
  const quality = qualityOf(source);
  const headers: { [key: string]: string } = {
    'User-Agent': HEADERS['User-Agent'],
    'Referer': config.base + '/'
  };
  const stream = makeStream(config, url, quality || 'auto', info.serverLabel,
    headers, media, subs.files);
  if (!quality) {
    // makeStream would turn an unknown quality into a fabricated 1080p.
    stream.quality = 'auto';
  }
  const asM3u8 = kind === 'hls' || /hls-proxy|\.m3u8/i.test(decoded(url));
  if (asM3u8) {
    stream.format = 'm3u8';
    stream.type = 'm3u8';
  } else if (/\.mp4(?:[?#]|$)/i.test(decoded(url))) {
    stream.format = 'mp4';
    stream.type = 'mp4';
  }
  relabel(stream, media, info.serverLabel, quality || 'auto');
  streams.push(enrichMetadata(config, applySourceInfo(config, stream, info), info));
}

// 'direct' entries are site API URLs returning the signed HLS proxy URL;
// resolving them is required to avoid returning a JSON document as a stream.
function collectSources(
  sources: any[],
  media: Media,
  streams: Stream[],
  subs: { files: any[]; languages: string[] },
  index: number
): Promise<Stream[]> {
  if (!Array.isArray(sources) || index >= sources.length) return Promise.resolve(streams);
  const source = sources[index] || {};
  const url = absoluteUrl(String(source.url || ''));
  const type = String(source.type || '').toLowerCase();
  if (type === 'embed' || type === 'iframe' || !url) {
    return collectSources(sources, media, streams, subs, index + 1);
  }
  if (type === 'direct' && /\/direct(?:[?#]|$)/.test(url)) {
    return requestJson(url, {}, HEADERS).then(function (detail: any) {
      const nested = String(detail && detail.url || '');
      const nestedUrl = absoluteUrl(nested);
      if (nestedUrl) {
        pushStream({
          url: nestedUrl,
          type: String(detail && detail.type || 'hls'),
          label: source.label,
          providers: source.providers,
          providerLabels: source.providerLabels
        }, media, streams, subs, String(detail && detail.provider || ''));
      }
      return collectSources(sources, media, streams, subs, index + 1);
    }).catch(function () {
      return collectSources(sources, media, streams, subs, index + 1);
    });
  }
  pushStream(source, media, streams, subs, '');
  return collectSources(sources, media, streams, subs, index + 1);
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  const streams: Stream[] = [];
  if (wantedType(mediaType) === 'movie') {
    const url = config.base + '/api/movies/' + encodeURIComponent(String(media.id)) + '/playback';
    return requestJson(url, {}, HEADERS).then(function (data: any) {
      return collectSources((data && data.sources) || [], media, streams,
        { files: [], languages: [] }, 0);
    }).catch(function () { return streams; });
  }

  const s = parseInt(String(season), 10) || 1;
  const e = parseInt(String(episode), 10) || 1;
  const listUrl = config.base + '/api/tv/' + encodeURIComponent(String(media.id)) +
    '/seasons/' + s + '/episodes';
  return requestJson(listUrl, {}, HEADERS).then(function (data: any) {
    const episodes = (data && data.season && data.season.episodes) || [];
    let found: any = null;
    for (let i = 0; i < episodes.length; i++) {
      if (parseInt(String(episodes[i] && episodes[i].episodeNumber), 10) === e) {
        found = episodes[i];
        break;
      }
    }
    if (!found || !found.id) return streams;
    const epMedia: Media = Object.assign({}, media, {
      title: String(media.title || '') + ' • S' + s + 'E' + e +
        (found.title ? ' • ' + String(found.title) : '')
    });
    const detailUrl = config.base + '/api/tv/episodes/' + encodeURIComponent(String(found.id));
    return requestJson(detailUrl, {}, HEADERS).then(function (detail: any) {
      const episodeData = (detail && detail.episode) || {};
      const subs = subtitleInfo(episodeData.subtitles);
      return collectSources(episodeData.mirrors || [], epMedia, streams, subs, 0);
    }).catch(function () { return streams; });
  }).catch(function () { return streams; });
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
        if (streams[i] && streams[i].url && /^https?:\/\//.test(streams[i].url)) {
          result.push(streams[i]);
        }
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
