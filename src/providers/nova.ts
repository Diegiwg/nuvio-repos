import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { fetchDetails, resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// NOVA (novahd.cc): TypeScript source, bundled to build/providers/nova.js.
// Real endpoints only (confirmed live and in the SPA bundle /api/sources code):
//   - https://novahd.cc/api/search?search=<title>&page=1&lang=<locale>
//       JSON {results:[{tmdbId, type:"movie"|"show", title, overview,
//       posterPath, backdropPath, voteAverage, releaseDate, firstAirDate,
//       genres:"Action, Drama, ..."}]}. The site sends x-nova-visitor and
//       appends lang=<UI locale> (defaultLanguage from /api/config is pt-BR).
//   - https://novahd.cc/api/sources?type=movie&tmdbId=<id>
//   - https://novahd.cc/api/sources?type=show&tmdbId=<id>&season=<s>&episode=<e>
//       JSON {sources:[{url, quality, type:"hls", provider, language, name,
//       headers}], subtitles:[]}. type=tv is rejected with HTTP 400, so Nuvio
//       mediaType "tv" is mapped to the site's "show" vocabulary.
// The returned https://novahd.cc/api/hls/index.m3u8?e=<opaque> URL is the
// playable HLS manifest (HTTP 200, #EXTM3U, video/mp2t segments). The site
// mints a fresh opaque e= ticket for every /api/sources call and marks the
// response cache-control: private, no-store, while the site itself rate-limits
// source lookups (429 resolve_timeout / stream_cap). Therefore no ticket is
// pre-fetched. No embed, player page or invented URL is ever returned as a
// stream, and no eval/WASM challenge is used.

export const config: ProviderConfig = {
  id: 'nova',
  name: 'NOVA',
  base: 'https://novahd.cc',
  // The site's own search rows and sources endpoint only accept "movie" and
  // "show" (type=tv -> 400); Nuvio calls the latter "tv".
  supportedTypes: ['movie', 'tv'],
  // /api/config reports defaultLanguage "pt-BR"; live /api/search?lang=pt-BR
  // returned localized titles/overviews ("A Origem") while the no-lang call
  // returned English ("Inception"). The bundle lists 14 UI/audio locales, but
  // only pt-BR (site default) and en (fallback used by this provider when no
  // user preference is given) were observed in actual responses.
  contentLanguage: ['pt-BR', 'en'],
  // Every observed source is type=hls with an .m3u8 URL; no mp4 source was
  // ever returned by /api/sources. The site's "Torrent" rankOrder entry is
  // configuration, not an observed playable source.
  formats: ['m3u8'],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const VISITOR = 'nuvio-tv';
const TMDB_IMG = 'https://image.tmdb.org/t/p/w500';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
// Plain headers for the shared TMDB title/details helpers.
const HEADERS: { [key: string]: string } = {
  'User-Agent': USER_AGENT,
  'Accept': 'application/json, */*',
  'Referer': config.base + '/'
};
// NOVA's own API expects the visitor header used by its SPA bundle.
const API_HEADERS: { [key: string]: string } = {
  'User-Agent': USER_AGENT,
  'Accept': 'application/json',
  'Referer': config.base + '/',
  'X-Nova-Visitor': VISITOR
};

interface NovaMedia extends Media {
  tmdbId?: string | number;
  siteType?: string;
}

function siteType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'show';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

// The site's default locale comes from /api/config; a caller can override it
// via userConfig.language (or the NOVA-specific novaLang).
function searchLang(userConfig: any): string {
  const value = userConfig ? (userConfig.novaLang || userConfig.language || userConfig.lang) : '';
  return typeof value === 'string' && value ? value : 'pt-BR';
}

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

function splitGenres(value: any): string[] {
  if (typeof value !== 'string' || !value) return [];
  const parts = value.split(',');
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const name = parts[i].trim();
    if (name && out.indexOf(name) === -1) out.push(name);
  }
  return out;
}

export function findMedia(
  title: string,
  mediaType: string,
  userConfig?: any,
  tmdbId?: string
): Promise<Media | null> {
  const type = siteType(mediaType);
  const query = String(title || '');
  const siteLang = searchLang(userConfig);
  const hint = tmdbId && /^\d+$/.test(String(tmdbId)) ? String(tmdbId) : '';
  // A numeric TMDB id prefers the site's default locale (pt-BR) and matches
  // the row by id. A bare title comes from TMDB in English and would be
  // misleading against localized rows ("Inception" -> "A Origem"), so en-US
  // is tried first and the site locale is used as a fallback.
  const candidates = hint ? [siteLang, 'en-US'] : ['en-US', siteLang];
  const langs: string[] = [];
  for (let i = 0; i < candidates.length; i++) {
    if (langs.indexOf(candidates[i]) === -1) langs.push(candidates[i]);
  }
  function searchRows(index: number): Promise<any> {
    if (index >= langs.length) return Promise.resolve(null);
    const lang = langs[index];
    const url = config.base + '/api/search?search=' + encodeURIComponent(query) +
      '&page=1&lang=' + encodeURIComponent(lang);
    return requestJson(url, {}, API_HEADERS).then(function (data: any) {
      const rows = data && Array.isArray(data.results) ? data.results : [];
      let pick: any = null;
      if (hint) {
        // With a numeric TMDB id in hand, only the exact row is trustworthy.
        for (let j = 0; j < rows.length; j++) {
          if (rows[j] && String(rows[j].tmdbId) === hint) { pick = rows[j]; break; }
        }
      } else {
        const sameType = rows.filter(function (row: any) {
          return row && String(row.type || '') === type;
        });
        pick = pickByTitle(sameType.length ? sameType : rows, query, function (row: any) {
          return row ? String(row.title || row.name || '') : '';
        });
      }
      if (pick && pick.tmdbId) return { row: pick, lang: lang };
      return searchRows(index + 1);
    }).catch(function () { return searchRows(index + 1); });
  }

  return searchRows(0).then(function (found: any) {
    if (!found) return null;
    const pick = found.row;
    const lang = found.lang;
    const id = String(pick.tmdbId);
    const date = String(pick.releaseDate || pick.firstAirDate || '');
    const basic: NovaMedia = {
      id: id,
      tmdbId: id,
      siteType: type,
      title: String(pick.title || pick.name || query),
      year: date.slice(0, 4) || null,
      overview: pick.overview ? String(pick.overview) : '',
      poster: pick.posterPath ? TMDB_IMG + String(pick.posterPath) : '',
      rating: pick.voteAverage != null ? Number(pick.voteAverage) : null,
      genres: splitGenres(pick.genres),
      imdbId: null,
      runtime: null,
      cast: [],
      source: lang
    };
    // TMDB details are optional: they only fill fields the NOVA row lacks,
    // so localized NOVA titles/overviews are never overwritten by en-US data.
    return details(id, type, userConfig).then(function (info: Media | null) {
      if (!info) return basic;
      if (!basic.title) basic.title = info.title;
      if (!basic.year && info.year) basic.year = info.year;
      if (!basic.overview) basic.overview = info.overview;
      if (!basic.poster && info.poster) basic.poster = info.poster;
      if (info.imdbId) basic.imdbId = info.imdbId;
      if (typeof info.runtime === 'number') basic.runtime = info.runtime;
      if (!basic.genres.length && info.genres && info.genres.length) basic.genres = info.genres;
      if (info.cast && info.cast.length) basic.cast = info.cast;
      return basic;
    });
  }).catch(function () { return null; });
}

// NOVA-specific metadata hook. Real /api/sources fields are provider, name,
// quality, language, type, headers and the top-level subtitles array; the
// measured sources-lookup latency is added as a real timing (not a fake
// pre-flight probe). Absent fields stay absent.
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  if (source.server) updated.server = String(source.server);
  if (source.quality) updated.quality = normalizeQuality(String(source.quality));

  if (Array.isArray(source.audioLanguages) && source.audioLanguages.length) {
    const audio: string[] = [];
    for (let i = 0; i < source.audioLanguages.length; i++) {
      const value = String(source.audioLanguages[i] || '');
      if (value && audio.indexOf(value) === -1) audio.push(value);
    }
    if (audio.length) {
      updated.audioLanguages = audio;
      updated.audio = audio[0];
    }
  }

  if (Array.isArray(source.subtitleLanguages) && source.subtitleLanguages.length) {
    updated.subtitleLanguages = source.subtitleLanguages;
  }

  const latency = Number(source.latencyMs || 0);
  if (latency > 0) updated.latency = Math.round(latency) + 'ms';

  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.codec) updated.codec = String(source.codec);
  if (source.size) updated.size = String(source.size);
  if (source.expiresIn) updated.expiresIn = String(source.expiresIn);

  const details: string[] = [];
  if (source.sourceType) details.push('source type: ' + String(source.sourceType));
  if (source.rawName) details.push('NOVA label: ' + String(source.rawName));
  if (details.length) {
    updated.description = (updated.description || '') + ' — ' + details.join(' • ');
  }
  updated.name = formatName(config, updated);
  return updated;
}

function captionLabels(captions: any): string[] {
  const out: string[] = [];
  if (!Array.isArray(captions)) return out;
  for (let i = 0; i < captions.length; i++) {
    const item = captions[i];
    const value = typeof item === 'string' ? item :
      (item && (item.label || item.language || item.name)) || '';
    if (value && out.indexOf(String(value)) === -1) out.push(String(value));
  }
  return out;
}

function buildSource(raw: any, captions: any, latencyMs: number): any {
  const provider = raw.provider ? String(raw.provider) : '';
  const label = raw.name ? String(raw.name) : '';
  const server = provider || label.split('·')[0].trim() || config.name;
  return {
    server: server,
    rawName: label,
    sourceType: raw.type ? String(raw.type) : '',
    quality: String(raw.quality || label),
    audioLanguages: raw.language ? [String(raw.language)] : [],
    subtitleLanguages: captionLabels(captions),
    latencyMs: latencyMs
  };
}

function whole(value: any, fallback: number): number {
  const number = parseInt(String(value), 10);
  return isNaN(number) || number < 1 ? fallback : number;
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  const type = siteType(mediaType);
  const id = String((media as NovaMedia).tmdbId || media.id);
  let params = 'type=' + type + '&tmdbId=' + encodeURIComponent(id);
  if (type === 'show') {
    params += '&season=' + whole(season, 1) + '&episode=' + whole(episode, 1);
  }
  const start = Date.now();
  return requestJson(config.base + '/api/sources?' + params, {}, API_HEADERS)
    .then(function (data: any) {
      const latency = Date.now() - start;
      const sources = data && Array.isArray(data.sources) ? data.sources : [];
      const captions = data && Array.isArray(data.subtitles) ? data.subtitles : [];
      const streams: Stream[] = [];
      for (let i = 0; i < sources.length; i++) {
        const raw = sources[i];
        if (!raw || !raw.url || !/^https?:\/\//.test(String(raw.url))) continue;
        // Only real HLS sources; the provider advertises m3u8 only.
        if (String(raw.type || '').toLowerCase() !== 'hls' && !/\.m3u8(?:[?#]|$)/i.test(String(raw.url))) continue;
        const headers: { [key: string]: string } = Object.assign({}, HEADERS);
        if (raw.headers && typeof raw.headers === 'object') {
          const names = Object.keys(raw.headers);
          for (let j = 0; j < names.length; j++) headers[names[j]] = String(raw.headers[names[j]]);
        }
        const source = buildSource(raw, captions, latency);
        const stream = makeStream(
          config,
          String(raw.url),
          String(raw.quality || raw.name || ''),
          source.server,
          headers,
          media,
          captions
        );
        streams.push(enrichMetadata(config, applySourceInfo(config, stream, source), source));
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
  return resolveTitle(String(tmdbId || ''), mediaType, keys(userConfig), HEADERS)
    .then(function (title: string) {
      if (!title) throw new Error('title unavailable');
      return findMedia(title, mediaType, userConfig, String(tmdbId || ''))
        .then(function (media: Media | null) {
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
