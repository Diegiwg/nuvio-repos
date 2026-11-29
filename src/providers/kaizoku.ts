import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Kaizoku: TypeScript source, bundled to build/providers/kaizoku.js.
// Endpoints documented in status/kaizoku.json and exercised on the live site:
//   - GET https://api.kaizoku.site/api/catalog/search?q=<title>
//     -> { data: { results: [...] } } with catalog=tmdb (kind movie/tv) and
//        catalog=itasha (kind anime) rows; the anime rows have native ja titles.
//   - GET /api/catalog/movie/<tmdbId> or /api/catalog/tv/<tmdbId> -> details.
//   - GET /api/catalog/torrents?kind=<movie|tv>&id=<tmdbId> -> 266 rows whose
//     only playable-looking field is a magnet:?xt=urn:btih:... link.
//   - GET https://movies.kaizoku.site/watch/(movie|show)/<id> -> an HTML SPA
//     (HTTP 200) with metadata but no .m3u8/.mp4 URL. Its bundle hands the
//     magnet to a desktop-library IPC action ("Download via stream"); there
//     is no HTTP stream endpoint.
// No direct HTTP media was observed, so this provider is deliberately
// unverified: getPlayableStreams() returns [] with a TODO instead of an embed.

export const config: ProviderConfig = {
  id: 'kaizoku',
  name: 'Kaizoku',
  base: 'https://kaizoku.site',
  // The torrents endpoint rejects kind=anime and non-numeric ids (ZodError:
  // expected "movie"|"tv"); the documented player/watch chain is TMDB-only.
  // The anime catalogue exists in search, but no direct-media route was found.
  supportedTypes: ['movie', 'tv'],
  // <html lang="en"> in the SPA and the TMDB rows use English primary titles;
  // the itasha anime rows expose native Japanese titles (e.g. NARUTO -ナルト-)
  // and AniList/MAL ids. Both languages were observed in real responses.
  contentLanguage: ['en', 'ja'],
  // Only magnet links and the HTML watch page were observed. Neither is a
  // playable m3u8/mp4, so no playable format is claimed.
  formats: ['magnet', 'embed'],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const API = 'https://api.kaizoku.site';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const HEADERS: { [key: string]: string } = {
  'User-Agent': USER_AGENT,
  'Accept': 'application/json, text/html, */*',
  'Referer': config.base + '/'
};

interface KaizokuMedia extends Media {
  kind?: string;
  catalog?: string;
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [String(userConfig.tmdbApiKey)];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

function rowTitle(row: any): string {
  if (!row || !row.title) return '';
  if (typeof row.title === 'string') return row.title;
  return String(row.title.primary || row.title.english || row.title.romaji || '');
}

function castNames(row: any): string[] {
  const out: string[] = [];
  const list = row && row.cast;
  if (!Array.isArray(list)) return out;
  for (let i = 0; i < list.length && out.length < 6; i++) {
    const entry = list[i];
    const name = entry && entry.person ? entry.person.name : (entry && entry.name);
    if (name && out.indexOf(String(name)) === -1) out.push(String(name));
  }
  return out;
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '');
  const url = API + '/api/catalog/search?q=' + encodeURIComponent(query);
  return requestJson(url, {}, HEADERS).then(function (payload: any) {
    const rows = payload && payload.data && Array.isArray(payload.data.results) ?
      payload.data.results : [];
    const usable = rows.filter(function (row: any) {
      return row && String(row.catalog || '') === 'tmdb' && String(row.kind || '') === type;
    });
    const pick = pickByTitle(usable.length ? usable : rows, query, rowTitle);
    if (!pick || !pick.id) return null;
    const id = String(pick.id);
    const basic: KaizokuMedia = {
      id: id,
      title: rowTitle(pick) || query,
      year: pick.year != null ? Number(pick.year) : null,
      overview: pick.overview ? String(pick.overview) : '',
      poster: pick.posterUrl ? String(pick.posterUrl) : '',
      backdrop: pick.backdropUrl ? String(pick.backdropUrl) : '',
      rating: pick.score != null ? Number(pick.score) : null,
      genres: Array.isArray(pick.genres) ? pick.genres : [],
      runtime: null,
      cast: [],
      kind: type,
      catalog: 'tmdb'
    };
    // The documented detail endpoint carries first-party runtime, tagline,
    // score and cast. It is optional metadata; a failure keeps the search row.
    const detail = API + '/api/catalog/' + type + '/' + encodeURIComponent(id);
    return requestJson(detail, {}, HEADERS).then(function (data: any) {
      const row = data && data.data ? data.data : null;
      if (!row) return basic;
      if (rowTitle(row)) basic.title = rowTitle(row);
      if (row.year != null) basic.year = Number(row.year);
      if (row.overview) basic.overview = String(row.overview);
      if (row.posterUrl) basic.poster = String(row.posterUrl);
      if (row.backdropUrl) basic.backdrop = String(row.backdropUrl);
      if (row.score != null) basic.rating = Number(row.score);
      if (Array.isArray(row.genres) && row.genres.length) basic.genres = row.genres;
      if (row.runtimeMinutes != null) {
        const minutes = parseInt(row.runtimeMinutes, 10);
        if (!isNaN(minutes)) basic.runtime = minutes;
      }
      if (row.tagline) {
        basic.overview = String(row.tagline) +
          (basic.overview ? ' — ' + basic.overview : '');
      }
      const names = castNames(row);
      if (names.length) basic.cast = names;
      return basic;
    }).catch(function () { return basic; });
  }).catch(function () { return null; });
}

// Maps only torrent fields actually returned by /api/catalog/torrents
// (provider, quality, size, seeders, infoHash, fileIdx). Kept for the day a
// direct media endpoint appears; it never fabricates a stream or a resolution
// for a magnet link.
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = applySourceInfo(config, stream, source);
  if (source.provider || source.server) {
    updated.server = String(source.provider || source.server);
  }
  const quality = source.quality;
  if (quality && /\d{3,4}/.test(String(quality))) {
    updated.quality = normalizeQuality(String(quality));
  }
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.seeders != null) {
    updated.description = (updated.description || '') +
      ' — torrent: ' + source.seeders + ' seeders' +
      (source.infoHash ? ', infoHash ' + String(source.infoHash).slice(0, 12) : '') +
      (source.fileIdx != null ? ', fileIdx ' + source.fileIdx : '');
  }
  updated.name = formatName(config, updated);
  return updated;
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  // TODO(production): Kaizoku exposes only magnet links from
  // /api/catalog/torrents (observed: 266 rows for movie/603, all
  // magnet:?xt=urn:btih:...) and the movies.kaizoku.site/watch/... HTML page.
  // No HTTP(S) .m3u8/.mp4 URL was observed on those pages or in their bundles;
  // the player's "Download via stream" action sends the magnet to a desktop
  // library over IPC. Nuvio cannot play magnets or an embed page, so returning
  // that page as a stream would be false. A playable provider needs either:
  //   1. a real debrid resolution endpoint returning a short-lived HTTP media
  //      URL (would require allow_pre_fetch: false), or
  //   2. an observed HLS/mp4 URL from the site's own player.
  // Until then, deliberately return no stream.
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
