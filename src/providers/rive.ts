import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { fetchDetails, resolveTitle, searchMulti, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Rive pilot provider: TypeScript source, bundled to build/providers/rive.js.
// Endpoints: scrapper.rivestream.app/api/providers and /api/provider.

export const config: ProviderConfig = {
  id: 'rive',
  name: 'Rive',
  base: 'https://www.rivestream.app',
  supportedTypes: ['movie', 'tv'],
  contentLanguage: ['en'],
  formats: ['m3u8'],
  allow_pre_fetch: true,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const SCRAPPER = 'https://scrapper.rivestream.app';
const TMDB_KEY = 'd64117f26031a428449f102ced3aba73';
const DEFAULT_PROVIDERS = ['riven', 'primevids', 'apollo', 'hera', 'astron', 'vegaso'];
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
  return TMDB_KEYS;
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const key = (userConfig && userConfig.tmdbApiKey) ? userConfig.tmdbApiKey : TMDB_KEY;
  return searchMulti(title, key, HEADERS).then(function (rows: any[]) {
    let candidates = rows.filter(function (row: any) {
      return row && String(row.media_type || '') === type;
    });
    if (!candidates.length) candidates = rows;
    const match = pickByTitle(candidates, title);
    if (!match || !match.id) return null;
    return fetchDetails(String(match.id), type, key, HEADERS).then(function (info: Media | null) {
      if (info) {
        info.id = String(match.id);
        if (!info.title) info.title = match.title || match.name || title;
        return info;
      }
      const basic: Media = {
        id: String(match.id),
        title: match.title || match.name || String(title),
        year: String((match.release_date || match.first_air_date || '').slice(0, 4)),
        overview: match.overview || '',
        poster: match.poster_path ? 'https://image.tmdb.org/t/p/w500' + match.poster_path : '',
        rating: match.vote_average || null
      };
      return basic;
    });
  }).catch(function () { return null; });
}

// Rive-specific metadata hook: the scrapper API exposes fields the generic
// helper does not know about (provider name, caption labels, size, codec).
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;
  const server = source.provider || source.source;
  if (server) updated.server = String(server);
  if (source.audioLanguages || source.audio) {
    const audio = source.audioLanguages || source.audio;
    updated.audioLanguages = Array.isArray(audio) ? audio : [String(audio)];
  }
  if (source.subtitleLanguages || source.captions) {
    const captions = source.subtitleLanguages || source.captions;
    if (Array.isArray(captions) && captions.length && typeof captions[0] === 'string') {
      updated.subtitleLanguages = captions;
    }
  }
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.quality || source.resolution) {
    updated.quality = normalizeQuality(String(source.quality || source.resolution));
  }
  updated.name = formatName(config, updated);
  return updated;
}

function captionsToSubtitles(captions: any[]): any[] {
  const out: any[] = [];
  if (!Array.isArray(captions)) return out;
  for (let i = 0; i < captions.length; i++) {
    const caption = captions[i] || {};
    const file = caption.url || caption.file || caption.src || '';
    if (!file) continue;
    out.push({
      file: file,
      label: caption.label || caption.lang || caption.language || 'Subtitle',
      kind: 'captions'
    });
  }
  return out;
}

function addSources(
  data: any,
  media: Media,
  streams: Stream[],
  providerName: string
): void {
  const payload = data && data.data ? data.data : null;
  if (!payload || !Array.isArray(payload.sources)) return;
  const subtitles = captionsToSubtitles(payload.captions);
  const sources = payload.sources;
  for (let i = 0; i < sources.length; i++) {
    const source = sources[i] || {};
    if (!source.url || !/^https?:\/\//.test(String(source.url))) continue;
    let exists = false;
    for (let j = 0; j < streams.length; j++) {
      if (streams[j].url === source.url) { exists = true; break; }
    }
    if (exists) continue;
    const label = providerName || String(source.source || config.name);
    const stream = makeStream(
      config,
      String(source.url),
      String(source.quality || source.resolution || '1080p'),
      label,
      { 'User-Agent': HEADERS['User-Agent'], 'Referer': config.base + '/' },
      media,
      subtitles
    );
    streams.push(enrichMetadata(config, applySourceInfo(config, stream, source), source));
  }
}

function providerUrl(name: string, media: Media, isMovie: boolean, season: number, episode: number): string {
  let params = 'provider=' + encodeURIComponent(name) + '&id=' + encodeURIComponent(String(media.id));
  if (!isMovie) {
    params += '&season=' + encodeURIComponent(season || 1) +
      '&episode=' + encodeURIComponent(episode || 1);
  }
  return SCRAPPER + '/api/provider?' + params;
}

function collect(
  names: string[],
  media: Media,
  isMovie: boolean,
  season: number,
  episode: number,
  streams: Stream[],
  index: number
): Promise<Stream[]> {
  if (index >= names.length) return Promise.resolve(streams);
  return requestJson(providerUrl(names[index], media, isMovie, season, episode), {}, HEADERS)
    .then(function (data: any) {
      addSources(data, media, streams, names[index]);
      return collect(names, media, isMovie, season, episode, streams, index + 1);
    })
    .catch(function () {
      return collect(names, media, isMovie, season, episode, streams, index + 1);
    });
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  const isMovie = wantedType(mediaType) === 'movie';
  return requestJson(SCRAPPER + '/api/providers', {}, HEADERS).then(function (data: any) {
    let names: string[] = (data && Array.isArray(data.data)) ? data.data.slice(0, 8) : [];
    if (names.indexOf('primevids') === -1) names.push('primevids');
    if (names.indexOf('riven') === -1) names.unshift('riven');
    if (!names.length) names = DEFAULT_PROVIDERS;
    return collect(names, media, isMovie, season, episode, [], 0);
  }).catch(function () {
    return collect(DEFAULT_PROVIDERS, media, isMovie, season, episode, [], 0);
  });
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
