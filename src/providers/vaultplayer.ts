import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { applySourceInfo, describe, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// VaultPlayer: TypeScript source, bundled to build/providers/vaultplayer.js.
// Only endpoints observed in the legacy provider / status / live site HTML are used:
//   - GET  /tmdb_proxy.php?path=/search/movie|tv?query=...   (site TMDB search)
//   - GET  /tmdb_proxy.php?path=/movie|tv/<id>...           (title / IMDb id)
//   - POST /playback_grant.php                              (grant cookie)
//   - GET  /resolve_stream.php?imdb=&type=&season=&episode= (stream tokens)
//   - GET  /vod_hls_proxy.php?token=<token>                 (#EXTM3U media)
// The resolve response also carries "iframe" rows; those are third-party player
// embeds and are NEVER returned as playable streams. The grant cookie and the
// 64-hex HLS token are short-lived, target-bound tickets, so allow_pre_fetch is
// false: preflightStreams never probes the media URL and no ticket is persisted.
//
// Studied from the live site (2026-11-29), not copied from a template:
//   supportedTypes  ['movie','tv'] — tmdb_proxy searches /search/movie and
//                   /search/tv; resolve_stream accepts type=movie|tv only.
//                   kids/teen are UI eligibility filters, not content types.
//   contentLanguage ['en'] — <html lang="en">, TMDB lookups use en-GB and the
//                   site shows UK certificates. The HLS exposes English/Hindi
//                   audio and English subtitles, but those are per-track
//                   metadata, not the catalog/site language.
//   formats         ['m3u8'] — the only direct media row observed was
//                   format:"hls" (token -> /vod_hls_proxy.php, #EXTM3U).
//                   No mp4 row was observed; embeds are not media formats.

export const config: ProviderConfig = {
  id: 'vaultplayer',
  name: 'VaultPlayer',
  base: 'https://vaultplayer.co.uk',
  supportedTypes: ['movie', 'tv'],
  contentLanguage: ['en'],
  formats: ['m3u8'],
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

interface VaultMedia extends Media {
  mediaType?: string;
}

interface Grant {
  cookie: string;
  ttl: string;
}

interface VaultStream extends Stream {
  imdbId?: string;
  grantTtl?: string;
  tokenMasked?: string;
  sourceFormat?: string;
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

// The site bundles its own TMDB key behind tmdb_proxy.php. Reusing that real
// endpoint keeps discovery inside the documented endpoint set (no direct
// api.tmdb.org calls) and still honours a caller-supplied id/TMDb title.
function tmdbProxy(path: string): Promise<any> {
  return requestJson(config.base + '/tmdb_proxy.php?path=' + encodeURIComponent(path), {}, HEADERS);
}

function titleFromId(id: string, mediaType: string): Promise<string> {
  if (!/^\d+$/.test(id) && id.indexOf('tt') !== 0) return Promise.resolve(id);
  const type = wantedType(mediaType);
  const path = id.indexOf('tt') === 0 ?
    '/find/' + encodeURIComponent(id) + '?external_source=imdb_id&language=en-GB' :
    '/' + type + '/' + encodeURIComponent(id) + '?language=en-GB';
  return tmdbProxy(path).then(function (data: any) {
    if (!data) return '';
    if (Array.isArray(data.movie_results) && data.movie_results.length) {
      const movie = data.movie_results[0] || {};
      return String(movie.title || movie.original_title || '');
    }
    if (Array.isArray(data.tv_results) && data.tv_results.length) {
      const show = data.tv_results[0] || {};
      return String(show.name || show.original_name || '');
    }
    return String(data.title || data.name || data.original_title || data.original_name || '');
  }).catch(function () { return ''; });
}

export function findMedia(title: string, mediaType: string): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '');
  const path = '/search/' + type + '?query=' + encodeURIComponent(query) +
    '&include_adult=false&language=en-GB&page=1';
  return tmdbProxy(path).then(function (data: any) {
    const rows = data && Array.isArray(data.results) ? data.results : [];
    const match = pickByTitle(rows, query, function (row: any) {
      return row ? String(row.title || row.name || '') : '';
    });
    if (!match || !match.id) return null;
    const id = String(match.id);
    // resolve_stream.php keys on IMDb id, so convert via the same proxy.
    return tmdbProxy('/' + type + '/' + encodeURIComponent(id) + '/external_ids')
      .then(function (ids: any) {
        const imdb = String((ids && ids.imdb_id) || '').toLowerCase();
        if (!/^tt\d+$/.test(imdb)) return null;
        const media: VaultMedia = {
          id: imdb,
          title: String(match.title || match.name || query),
          year: String((match.release_date || match.first_air_date || '').slice(0, 4)) || null,
          overview: String(match.overview || ''),
          poster: match.poster_path ? 'https://image.tmdb.org/t/p/w500' + match.poster_path : '',
          backdrop: match.backdrop_path ? 'https://image.tmdb.org/t/p/w500' + match.backdrop_path : '',
          rating: match.vote_average ? Number(match.vote_average) : null,
          genres: [],
          runtime: null,
          cast: [],
          imdbId: imdb,
          mediaType: type
        };
        return media;
      }).catch(function () { return null; });
  }).catch(function () { return null; });
}

// VaultPlayer-specific metadata hook. The resolve row exposes provider and
// format (hls) plus a 64-hex token; the grant response exposes a 30-day TTL.
// There is no per-stream resolution/codec/language in the resolve payload, so
// only those real fields are mapped. The token is masked in metadata: the full
// value stays in the stream URL, which is required for playback.
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as VaultStream;

  const server = String(source.serverLabel || source.server || source.provider || '').trim();
  if (server) updated.server = server;
  if (source.token) updated.tokenMasked = maskToken(String(source.token));
  if (source.imdbId) updated.imdbId = String(source.imdbId);
  if (source.format) updated.sourceFormat = String(source.format);
  if (source.grantTtl) updated.expiresIn = String(source.grantTtl);

  if (source.quality || source.resolution) {
    updated.quality = normalizeQuality(String(source.quality || source.resolution));
  }
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.hdr || source.dolby) updated.hdr = String(source.hdr || source.dolby);
  if (source.encrypted) updated.encrypted = true;
  if (source.latency) updated.latency = String(source.latency);

  const extra: string[] = [];
  if (updated.imdbId) extra.push('IMDb ' + updated.imdbId);
  if (updated.sourceFormat) extra.push('format ' + updated.sourceFormat);
  if (extra.length) {
    updated.description = (stream.description || '') + ' — ' + extra.join(' • ');
  }
  updated.name = formatName(config, updated);
  return updated;
}

function maskToken(token: string): string {
  const value = String(token || '');
  if (value.length < 12) return '';
  return value.slice(0, 6) + '…' + value.slice(-4);
}

// The grant cookie is vp_playback_grant=<value>.<expiry-epoch>.<signature> and
// carries Max-Age=2592000. Report the real remaining lifetime as a grant TTL,
// not as a stream expiry (the token lifetime is not published by the site).
function grantTtl(raw: string, cookie: string): string {
  const parts = cookie.split('=');
  const value = parts.length > 1 ? parts[1] : '';
  const segments = value.split('.');
  let seconds = segments.length > 1 ? parseInt(segments[1], 10) - Math.floor(Date.now() / 1000) : 0;
  if (!isFinite(seconds) || seconds <= 0) {
    const maxAge = /Max-Age=(\d+)/i.exec(raw);
    seconds = maxAge ? parseInt(maxAge[1], 10) : 0;
  }
  if (!isFinite(seconds) || seconds <= 0) return '';
  if (seconds < 3600) return Math.ceil(seconds / 60) + 'm grant';
  if (seconds < 86400) return Math.ceil(seconds / 3600) + 'h grant';
  return Math.ceil(seconds / 86400) + 'd grant';
}

// The shared http helpers do not expose Set-Cookie, and the grant is a one-shot
// ticket: a minimal local fetch is required to read the cookie once. The cookie
// is then sent explicitly to the documented resolve endpoint via requestJson.
function fetchGrant(): Promise<Grant> {
  if (typeof fetch !== 'function') return Promise.reject(new Error('fetch unavailable'));
  return fetch(config.base + '/playback_grant.php', {
    method: 'POST',
    headers: {
      'User-Agent': USER_AGENT,
      'Accept': 'application/json',
      'Referer': config.base + '/'
    }
  }).then(function (res: any) {
    if (res.ok === false || (res.status && res.status >= 400)) {
      throw new Error('grant HTTP ' + res.status);
    }
    const raw = res.headers && typeof res.headers.get === 'function' ?
      (res.headers.get('set-cookie') || '') : '';
    const match = /(vp_playback_grant=[^;]+)/.exec(raw);
    const cookie = match ? match[1] : '';
    return res.text().then(function (body: string) {
      let ok = false;
      try {
        const parsed = JSON.parse(body);
        ok = !!(parsed && parsed.ok);
      } catch (err) {
        ok = false;
      }
      if (!ok || !cookie) throw new Error('playback grant unavailable');
      return { cookie: cookie, ttl: grantTtl(raw, cookie) };
    });
  });
}

function fromResolve(data: any, media: Media, grant: Grant, latency: number): Stream[] {
  const rows = data && Array.isArray(data.streams) ? data.streams : [];
  const streams: Stream[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] || {};
    const format = String(row.format || 'hls').toLowerCase();
    // iframe rows are player embeds (vidsrc.sh, vsembed.ru, ...), never media.
    // mp4 rows were not observed; the token proxy only serves the HLS playlists.
    if (format !== 'hls' && format !== 'm3u8') continue;
    const token = String(row.token || '');
    if (!/^[a-f0-9]{64}$/i.test(token)) continue;
    const url = config.base + '/vod_hls_proxy.php?token=' + encodeURIComponent(token);
    let exists = false;
    for (let j = 0; j < streams.length; j++) {
      if (streams[j].url === url) { exists = true; break; }
    }
    if (exists) continue;

    const provider = String(row.provider || config.name);
    const source = {
      token: token,
      provider: provider,
      format: format,
      imdbId: String(media.imdbId || media.id || ''),
      grantTtl: grant.ttl,
      latency: latency > 0 ? latency + 'ms resolve' : ''
      // No resolution, codec, audio or subtitle field exists in the resolve
      // row. makeStream() would turn "" into 1080p, so quality is forced to
      // the honest "auto" below instead of claiming an unobserved resolution.
    };
    const stream = makeStream(config, url, 'auto', provider, {
      'User-Agent': USER_AGENT,
      'Referer': config.base + '/'
    }, media);
    // makeStream() infers format from the URL extension: the token proxy has
    // none, so correct both format fields from the resolve row's real "hls".
    stream.format = 'm3u8';
    stream.type = 'm3u8';
    // makeStream() also maps an unknown quality to 1080p; keep "auto" in the
    // quality AND in the title/description rather than claiming a resolution
    // that resolve_stream.php does not expose.
    stream.quality = 'auto';
    stream.title = describe(media, provider, 'auto');
    stream.description = stream.title +
      (media.overview ? ' — ' + String(media.overview).slice(0, 300) : '');
    stream.name = formatName(config, stream);
    streams.push(enrichMetadata(config, applySourceInfo(config, stream, source), source));
  }
  return streams;
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  return fetchGrant().then(function (grant: Grant) {
    const type = wantedType(mediaType);
    let url = config.base + '/resolve_stream.php?imdb=' + encodeURIComponent(String(media.id)) +
      '&type=' + type;
    if (type === 'tv') {
      url += '&season=' + (parseInt(String(season), 10) || 1) +
        '&episode=' + (parseInt(String(episode), 10) || 1);
    }
    const headers: { [key: string]: string } = {};
    const names = Object.keys(HEADERS);
    for (let i = 0; i < names.length; i++) headers[names[i]] = HEADERS[names[i]];
    headers['Accept'] = 'application/json';
    headers['Cookie'] = grant.cookie;
    const start = Date.now();
    return requestJson(url, { headers: headers }, HEADERS).then(function (data: any) {
      return fromResolve(data, media, grant, Date.now() - start);
    });
  }).catch(function () { return []; });
}

export function getStreams(
  tmdbId: string,
  mediaType: string,
  season: number,
  episode: number,
  userConfig?: any
): Promise<Stream[]> {
  return titleFromId(String(tmdbId || ''), mediaType).then(function (title: string) {
    if (!title) throw new Error('title unavailable');
    return findMedia(title, mediaType).then(function (media: Media | null) {
      if (!media) throw new Error('media not found: ' + title);
      return getPlayableStreams(media, mediaType, season, episode);
    });
  }).then(function (streams: Stream[]) { return preflightStreams(streams, config); })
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
