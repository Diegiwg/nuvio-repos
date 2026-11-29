import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { request, requestJson } from '../lib/http';
import { normalizeQuality, normalizeTitle, pickByTitle } from '../lib/matching';
import { searchMulti, resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Fusion Movies: TypeScript source, bundled to build/providers/ds-fusion-movies.js.
// Only routes confirmed in the legacy provider / status file and on the live
// site (www4.fusionmovies.to, HTML lang="en-US") are used:
//   - GET /get_search/<query> -> HTML with /film/<slug>/<id> and
//       /tv-series/<slug>-season-N/<id> links (movies and whole seasons).
//   - GET /user/serverlist/<id>?ep=<epId> -> HTML listing the player server keys
//       (data-value="server_N") and their labels.
//   - GET /<...>-watch.html?server=<key> with X-Requested-With: XMLHttpRequest
//       -> JSON [{ src, file, label, type, size }], i.e. real direct mp4 URLs.
// The episode page exposes the per-episode -watch.html links together with
// "Episode NN" titles, so the requested season/episode can be selected instead
// of guessing a URL. No embed is returned as a stream and no eval is used.
// The CDN URLs are IP-bound and signed for ~60 seconds (ip/st/exp/hmac in the
// token), so allow_pre_fetch is false: the ticket is never probed here.

export const config: ProviderConfig = {
  id: 'ds-fusion-movies',
  name: 'Fusion Movies',
  base: 'https://www4.fusionmovies.to',
  supportedTypes: ['movie', 'tv'],
  contentLanguage: ['en'],
  formats: ['mp4'],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const HEADERS: { [key: string]: string } = {
  'User-Agent': USER_AGENT,
  'Accept': 'application/json, text/html, */*',
  'Referer': config.base + '/'
};
const SOURCE_HEADERS: { [key: string]: string } = {
  'User-Agent': USER_AGENT,
  'Accept': 'application/json, text/plain, */*',
  'X-Requested-With': 'XMLHttpRequest',
  'Referer': config.base + '/'
};
const STREAM_HEADERS: { [key: string]: string } = {
  'User-Agent': USER_AGENT,
  'Referer': config.base + '/'
};

interface SeasonEntry {
  season: number;
  path: string;
  id: string;
  slug: string;
}

interface EpisodeEntry {
  number: number;
  id: string;
  path: string;
}

interface FusionMedia extends Media {
  sitePath?: string;
  slug?: string;
  kind?: string;
  seasons?: SeasonEntry[];
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

function decodeEntities(value: string): string {
  let text = String(value || '');
  text = text.replace(/&#(\d+);/g, function (all: string, code: string) {
    return String.fromCharCode(parseInt(code, 10));
  });
  const named: { [key: string]: string } = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' '
  };
  return text.replace(/&(amp|lt|gt|quot|apos|nbsp);/gi, function (all: string, key: string) {
    return named[key.toLowerCase()] || all;
  });
}

function tag(html: string, property: string): string {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('<meta[^>]+(?:property|name)=["\']' + escaped +
    '["\'][^>]+content=["\']([^"\']+)', 'i');
  const match = re.exec(String(html || ''));
  return match ? decodeEntities(match[1]) : '';
}

// TMDB adds a plot/poster/rating that the site itself does not expose reliably
// (its #movie_information block can be stale). It is optional metadata only.
function tmdbMeta(title: string, type: string, userConfig: any): Promise<Media | null> {
  const list = keys(userConfig);
  let index = 0;
  function next(): Promise<Media | null> {
    if (index >= list.length) return Promise.resolve(null);
    return searchMulti(title, list[index++], HEADERS).then(function (rows: any[]) {
      const pick = pickByTitle(rows || [], title, function (row: any) {
        return row ? String(row.title || row.name || '') : '';
      });
      if (!pick) return next();
      const date = String(pick.release_date || pick.first_air_date || '');
      return {
        id: String(pick.id),
        title: String(pick.title || pick.name || title),
        year: date.slice(0, 4),
        overview: pick.overview ? String(pick.overview) : '',
        poster: pick.poster_path ? 'https://image.tmdb.org/t/p/w500' + pick.poster_path : '',
        rating: pick.vote_average != null ? Number(pick.vote_average) : null,
        genres: [],
        cast: [],
        runtime: null
      };
    }).catch(function () { return next(); });
  }
  return next();
}

function showSlug(slug: string): string {
  return String(slug || '').replace(/-season-\d+.*$/i, '');
}

function collectRows(html: string, type: string): SeasonEntry[] {
  const text = String(html || '');
  const pattern = type === 'movie' ?
    /href="(\/film\/([^/"?]+)\/([A-Za-z0-9]+))"/g :
    /href="(\/tv-series\/([^/"?]+)\/([A-Za-z0-9]+))"/g;
  const out: SeasonEntry[] = [];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    let exists = false;
    for (let i = 0; i < out.length; i++) {
      if (out[i].path === match[1]) { exists = true; break; }
    }
    if (exists) continue;
    const seasonMatch = /-season-(\d+)/i.exec(match[2]);
    out.push({
      season: seasonMatch ? parseInt(seasonMatch[1], 10) : 1,
      path: match[1],
      id: match[3],
      slug: match[2]
    });
  }
  return out;
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '');
  const wanted = normalizeTitle(query).replace(/ season \d+.*$/, '');
  const url = config.base + '/get_search/' + encodeURIComponent(query.trim());
  return request(url, {}, HEADERS).then(function (html: any) {
    const rows = collectRows(typeof html === 'string' ? html : '', type);
    if (!rows.length) return null;
    const picked = pickByTitle(rows, wanted, function (row: SeasonEntry) {
      return row.slug.replace(/-/g, ' ');
    });
    // A season page is still a good match when only the show title was given.
    const row = picked || rows[0];
    // Search results mix unrelated shows in the same result page (e.g. a
    // "bad guys" season next to Breaking Bad). Keep only seasons of the show
    // that was actually picked, otherwise a later season lookup can drift to
    // another series with the same season number.
    const show = normalizeTitle(showSlug(row.slug).replace(/-/g, ' '));
    const ownRows = rows.filter(function (entry: SeasonEntry) {
      return normalizeTitle(showSlug(entry.slug).replace(/-/g, ' ')) === show;
    });
    const detailUrl = config.base + row.path;
    return request(detailUrl, {}, HEADERS).then(function (detail: any) {
      const page = typeof detail === 'string' ? detail : '';
      const media: FusionMedia = {
        id: row.id,
        title: query,
        year: '',
        overview: '',
        poster: tag(page, 'og:image'),
        rating: null,
        genres: [],
        cast: [],
        runtime: null,
        sitePath: row.path,
        slug: row.slug,
        kind: type,
        seasons: type === 'tv' ? ownRows : []
      };
      return tmdbMeta(query, type, userConfig).then(function (info: Media | null) {
        if (!info) return media;
        if (info.title) media.title = info.title;
        if (info.year) media.year = info.year;
        if (info.overview) media.overview = info.overview;
        if (info.poster) media.poster = info.poster;
        if (info.rating) media.rating = info.rating;
        if (info.genres && info.genres.length) media.genres = info.genres;
        if (info.cast && info.cast.length) media.cast = info.cast;
        return media;
      });
    }).catch(function () {
      const fallback: FusionMedia = {
        id: row.id, title: query, sitePath: row.path, slug: row.slug,
        kind: type, seasons: type === 'tv' ? ownRows : []
      };
      return fallback;
    });
  }).catch(function () { return null; });
}

// Fusion-specific hook: every displayed field comes from the real source row
// or server list (quality label, size in bytes, signed-token lifetime, server).
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  if (source.server) updated.server = String(source.server);
  if (source.quality) updated.quality = normalizeQuality(String(source.quality));
  if (source.size) updated.size = String(source.size);
  if (source.expiresIn) updated.expiresIn = String(source.expiresIn);
  if (Array.isArray(source.audio) && source.audio.length) updated.audioLanguages = source.audio;
  if (Array.isArray(source.subtitles) && source.subtitles.length) updated.subtitleLanguages = source.subtitles;

  updated.name = formatName(config, updated);
  return updated;
}

function humanSize(value: any): string {
  const bytes = parseInt(String(value || ''), 10);
  if (!bytes || bytes <= 0) return '';
  if (bytes >= 1000000000) return (bytes / 1000000000).toFixed(2) + 'GB';
  if (bytes >= 1000000) return (bytes / 1000000).toFixed(0) + 'MB';
  return bytes + 'B';
}

// The token carries st/exp epochs; use the remaining lifetime instead of a
// hardcoded value so the name never claims a TTL the URL does not have.
function tokenTtl(url: string): string {
  const match = /[?&]token=([^&]+)/.exec(String(url || ''));
  if (!match || !match[1]) return '';
  const expiryMatch = /exp=(\d+)/.exec(match[1]);
  if (!expiryMatch) return '';
  const seconds = parseInt(expiryMatch[1], 10) - Math.floor(Date.now() / 1000);
  if (seconds <= 0) return '';
  return seconds + 's';
}

function serverLabels(html: string): { [key: string]: string } {
  const labels: { [key: string]: string } = {};
  const re = /<li[^>]*data-value="(server_\d+)"[^>]*>[\s\S]{0,200}?<span>([^<]+)<\/span>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(String(html || ''))) !== null) {
    labels[match[1]] = decodeEntities(match[2]).trim();
  }
  return labels;
}

function serverKeys(labels: { [key: string]: string }): string[] {
  // server_1 is the documented player route; the server list may add others.
  const keys: string[] = ['server_1'];
  const names = Object.keys(labels || {});
  for (let i = 0; i < names.length; i++) {
    if (keys.indexOf(names[i]) === -1 && keys.length < 3) keys.push(names[i]);
  }
  return keys;
}

// makeStream needs the Media for title/description, so it is passed through
// the server recursion rather than read back from an already built stream.
function collectSources(
  watchPath: string,
  labels: { [key: string]: string },
  media: Media
): Promise<Stream[]> {
  const streams: Stream[] = [];
  const keys = serverKeys(labels);
  function step(index: number): Promise<Stream[]> {
    if (index >= keys.length) return Promise.resolve(streams);
    const key = keys[index];
    const watchUrl = config.base + watchPath;
    const headers: { [key: string]: string } = {};
    const names = Object.keys(SOURCE_HEADERS);
    for (let i = 0; i < names.length; i++) headers[names[i]] = SOURCE_HEADERS[names[i]];
    headers['Referer'] = watchUrl;
    return requestJson(watchUrl + '?server=' + key, { headers: headers }, HEADERS)
      .then(function (data: any) {
        if (data && Array.isArray(data)) {
          for (let i = 0; i < data.length; i++) {
            const row = data[i] || {};
            const url = String(row.src || row.file || '');
            if (!/^https?:\/\//i.test(url)) continue;
            const source = {
              url: url,
              server: labels[key] || key,
              quality: row.label || row.quality || row.type || '',
              size: humanSize(row.size),
              expiresIn: tokenTtl(url)
            };
            const stream = makeStream(config, url, String(source.quality),
              String(source.server), STREAM_HEADERS, media);
            streams.push(enrichMetadata(config, applySourceInfo(config, stream, source), source));
          }
        }
        return step(index + 1);
      })
      .catch(function () { return step(index + 1); });
  }
  return step(0);
}

function episodeLinks(html: string, wantedEpisode: number): EpisodeEntry[] {
  const re = /<a\s+data-ep-id="([^"]+)"\s+href="([^"]+-watch\.html)"[\s\S]{0,500}?<\/a>/gi;
  const episodes: EpisodeEntry[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(String(html || ''))) !== null) {
    const numberMatch = /Episode\s+0*(\d+)/i.exec(match[0]);
    episodes.push({
      id: match[1],
      path: match[2],
      number: numberMatch ? parseInt(numberMatch[1], 10) : episodes.length + 1
    });
  }
  for (let i = 0; i < episodes.length; i++) {
    if (episodes[i].number === wantedEpisode) return [episodes[i]];
  }
  return episodes.length ? [episodes[0]] : [];
}

function playablePath(media: FusionMedia, season: number, episode: number): Promise<string> {
  if (media.kind === 'movie') {
    return Promise.resolve('/film/' + media.slug + '/' + media.id + '-watch.html');
  }
  const seasons = media.seasons || [];
  let chosen: SeasonEntry | null = null;
  for (let i = 0; i < seasons.length; i++) {
    if (seasons[i].season === parseInt(String(season), 10)) { chosen = seasons[i]; break; }
  }
  if (!chosen) chosen = seasons.length ? seasons[0] : null;
  if (!chosen) return Promise.resolve('');
  return request(config.base + chosen.path, {}, HEADERS).then(function (html: any) {
    const episodes = episodeLinks(typeof html === 'string' ? html : '', parseInt(String(episode), 10) || 1);
    return episodes.length ? episodes[0].path : '';
  }).catch(function () { return ''; });
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  const fusion = media as FusionMedia;
  if (!fusion || !fusion.id || !fusion.slug) return Promise.resolve([]);
  return playablePath(fusion, season, episode).then(function (watchPath: string) {
    if (!watchPath) return [];
    const epMatch = /\/([A-Za-z0-9]+)-watch\.html/.exec(watchPath);
    const epId = epMatch ? epMatch[1] : '0';
    const listUrl = config.base + '/user/serverlist/' + fusion.id + '?ep=' + epId;
    return request(listUrl, {}, HEADERS).then(function (html: any) {
      return collectSources(watchPath, serverLabels(typeof html === 'string' ? html : ''), media);
    }).catch(function () {
      return collectSources(watchPath, {}, media);
    });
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
