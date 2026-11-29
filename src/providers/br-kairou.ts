import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Kairou pilot provider: TypeScript source, bundled to
// build/providers/br-kairou.js. Only the site's real endpoints are used:
// /api/tmdb/search/{movie,tv}, /api/tmdb/{movie,tv}/<id>, /api/extract and
// the same-origin /api/proxy URLs returned by /api/extract.
//
// Upstream URLs carry short-lived md5/expires signatures, so sources are
// always resolved fresh and pre-flight probing is disabled.

export const config: ProviderConfig = {
  id: 'br-kairou',
  name: 'Kairou',
  base: 'https://www.kairou.space',
  supportedTypes: ['movie', 'tv'],
  contentLanguage: ['pt-BR'],
  formats: ['m3u8', 'mp4'],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const TMDB_PROXY = config.base + '/api/tmdb';
const HEADERS: { [key: string]: string } = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/html, */*',
  'Referer': config.base + '/'
};

interface KairouMedia extends Media {
  tmdbId?: string;
  mediaType?: string;
}

interface SiteDetails {
  title: string;
  year: string;
  imdbId: string;
  overview: string;
  genres: string[];
  rating: number | null;
  runtime: number | null;
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function detailUrl(id: string, type: string): string {
  return TMDB_PROXY + '/' + type + '/' + encodeURIComponent(String(id || ''));
}

function siteDetails(id: string, type: string): Promise<SiteDetails | null> {
  if (!id) return Promise.resolve(null);
  return requestJson(detailUrl(id, type), {}, HEADERS).then(function (data: any) {
    if (!data || data.success === false) return null;
    const genres: string[] = [];
    if (Array.isArray(data.genres)) {
      for (let i = 0; i < data.genres.length; i++) {
        if (data.genres[i] && data.genres[i].name) genres.push(String(data.genres[i].name));
      }
    }
    const date = type === 'movie' ? data.release_date : data.first_air_date;
    return {
      title: String(data.title || data.name || data.original_title || data.original_name || ''),
      year: String(String(date || '').slice(0, 4)),
      imdbId: data.imdb_id ? String(data.imdb_id) : '',
      overview: data.overview ? String(data.overview) : '',
      genres: genres,
      rating: data.vote_average != null ? Number(data.vote_average) : null,
      runtime: data.runtime != null ? Number(data.runtime) : null
    };
  }).catch(function () { return null; });
}

function resolveTitle(tmdbId: string, mediaType: string): Promise<string> {
  const id = String(tmdbId || '');
  if (!/^\d+$/.test(id)) return Promise.resolve('');
  return siteDetails(id, wantedType(mediaType)).then(function (data: SiteDetails | null) {
    return data ? data.title : '';
  });
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '');
  const url = TMDB_PROXY + '/search/' + type + '?query=' + encodeURIComponent(query) + '&page=1';
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    const rows = data && Array.isArray(data.results) ? data.results : [];
    const pick = pickByTitle(rows, query, function (row: any) {
      return row ? String(row.title || row.name || '') : '';
    });
    if (!pick || !pick.id) return null;
    const id = String(pick.id);
    return siteDetails(id, type).then(function (data: SiteDetails | null) {
      const date = pick.release_date || pick.first_air_date || '';
      const media: KairouMedia = {
        id: id,
        tmdbId: id,
        title: (data && data.title) || pick.title || pick.name || query,
        year: (data && data.year) || String(String(date).slice(0, 4)),
        imdbId: (data && data.imdbId) || '',
        overview: (data && data.overview) || pick.overview || '',
        rating: (data && data.rating) || pick.vote_average || null,
        genres: (data && data.genres) || [],
        runtime: (data && data.runtime) || null,
        mediaType: type
      };
      return media;
    });
  }).catch(function () { return null; });
}

// Kairou-specific metadata hook: /api/extract exposes fields the generic
// helper does not know about (serverLabel, fansub, audioTracks, height,
// latencyMs, size). Feed them through formatName() for a rich stream name.
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  const fansub = typeof source.fansub === 'string' ? String(source.fansub) : '';
  const label = source.serverLabel || fansub || source.provider || source.server;
  if (label) updated.server = String(label);

  if (Array.isArray(source.audioTracks) && source.audioTracks.length) {
    const audio: string[] = [];
    for (let i = 0; i < source.audioTracks.length; i++) {
      const track = source.audioTracks[i] || {};
      const value = track.label || track.language || '';
      if (value && audio.indexOf(String(value)) === -1) audio.push(String(value));
    }
    if (audio.length) {
      updated.audioLanguages = audio;
      updated.audio = audio[0];
    }
  }

  if (Array.isArray(source.subtitles) && source.subtitles.length) {
    const subtitles: string[] = [];
    for (let i = 0; i < source.subtitles.length; i++) {
      const sub = source.subtitles[i];
      const value = typeof sub === 'string' ? sub :
        ((sub && (sub.label || sub.language)) || 'Subtitle ' + (i + 1));
      if (value && subtitles.indexOf(String(value)) === -1) subtitles.push(String(value));
    }
    if (subtitles.length) updated.subtitleLanguages = subtitles;
  }

  if (source.height || source.resolution) {
    updated.quality = normalizeQuality(String(source.height || source.resolution));
  }
  if (source.latencyMs) updated.latency = String(source.latencyMs) + 'ms';
  if (source.size) updated.size = String(source.size);
  if (source.codec) updated.codec = String(source.codec);

  const encodedUrl = String(source.url || '');
  const inner = decodeURIComponent((encodedUrl.split('url=')[1] || '').split('&')[0]);
  const expires = parseInt((inner.match(/expires=(\d+)/) || [])[1] || '0', 10);
  if (expires > 0) {
    const seconds = expires - Math.floor(Date.now() / 1000);
    if (seconds > 0) updated.expiresIn = Math.max(1, Math.round(seconds / 60)) + 'min';
  }

  const kind = String(source.kind || '').toLowerCase();
  if (kind === 'hls' || kind === 'mp4') {
    updated.format = kind === 'hls' ? 'm3u8' : 'mp4';
    updated.type = updated.format;
  }

  updated.name = formatName(config, updated);
  return updated;
}

function extractUrl(media: KairouMedia, type: string, season: number, episode: number): string {
  const id = String(media.tmdbId || media.id || '');
  let params = '?type=' + type +
    '&tmdbId=' + encodeURIComponent(id) +
    '&title=' + encodeURIComponent(media.title || '') +
    '&year=' + encodeURIComponent(String(media.year || ''));
  if (type === 'tv') {
    params += '&season=' + (parseInt(String(season), 10) || 1) +
      '&episode=' + (parseInt(String(episode), 10) || 1);
  }
  return config.base + '/api/extract' + params;
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  const current = media as KairouMedia;
  const type = wantedType(mediaType);
  return requestJson(extractUrl(current, type, season, episode), {}, HEADERS)
    .then(function (data: any) {
      const sources = data && Array.isArray(data.sources) ? data.sources : [];
      const streams: Stream[] = [];
      const seen: { [key: string]: boolean } = {};
      for (let i = 0; i < sources.length; i++) {
        const source = sources[i] || {};
        const key = source.id ? String(source.id) :
          (String(source.url || '') + '|' + String(source.height || source.resolution || ''));
        if (seen[key]) continue;
        seen[key] = true;

        // Nuvio only plays m3u8/mp4; Kairou also returns DASH sources.
        const kind = String(source.kind || '').toLowerCase();
        if (kind !== 'hls' && kind !== 'mp4') continue;

        let url = String(source.url || '');
        const encodedTarget = decodeURIComponent((url.split('url=')[1] || '').split('&')[0]);
        const expiresAt = parseInt((encodedTarget.match(/expires=(\d+)/) || [])[1] || '0', 10);
        if (expiresAt > 0 && expiresAt <= Math.floor(Date.now() / 1000) + 60) continue;

        if (!/^https?:\/\//.test(url)) {
          // The site's /api/proxy URLs are same-origin and embed both the
          // signed target URL and its Referer.
          url = config.base + '/' + url.replace(/^\//, '');
        }

        const quality = normalizeQuality(String(source.height || source.resolution || ''));
        const label = String(source.serverLabel || source.fansub || source.provider || config.name);
        const stream = makeStream(config, url, quality, label, {
          'User-Agent': HEADERS['User-Agent'],
          'Referer': config.base + '/'
        }, media);
        streams.push(enrichMetadata(config, stream, source));
      }
      return streams;
    })
    .catch(function () { return []; });
}

export function getStreams(
  tmdbId: string,
  mediaType: string,
  season: number,
  episode: number,
  userConfig?: any
): Promise<Stream[]> {
  return resolveTitle(String(tmdbId || ''), mediaType)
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
