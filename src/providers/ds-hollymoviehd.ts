import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { request, requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, describe, formatName, makeStream } from '../lib/stream';
import { parsePageMeta } from '../lib/page-meta';
import { preflightStreams } from '../lib/preflight';

// HollyMovieHD (YESHD / NovaMovies network): TypeScript source, bundled to
// build/providers/ds-hollymoviehd.js. Only endpoints observed in the legacy
// research/status are used:
//   - GET /wp-json/wp/v2/search?search=<title>&per_page=20
//       -> [{ id, title, url, subtype: "post" | "tvshows" }]
//       (movie rows are "post", series/season pages are "tvshows"; the reply
//        is English-language and lists both movies and TV seasons).
//   - GET /<slug> and /episode/<slug>-episode-<n> (real player pages, whose
//       #player2 exposes data-streamkey / data-wpnonce / data-tmdbid).
//   - POST /wp-admin/admin-ajax.php action=ajax_getlinkstream
//       -> { servers_iframe: { streamsvr: "https://goodstream.cc/embed/<id>?e=<token>" },
//            subtitles: [], mq: [{ title: "...720p...", servers_iframe: {...} }] }
//   - GET  https://goodstream.cc/embed/<id>?e=<token> (csrf_token input)
//   - POST the same embed URL with sidx=&csrf_token=<token>
//       -> { success: true, sources: [{ file, label: "LS-25"|"GS-25", type: "hls" }] }
// The returned file URLs are short-lived signed HLS manifests (HTTP 200,
// #EXTM3U observed for both LS and GS), so allow_pre_fetch is false: no ticket
// is probed here and embeds are never returned as playable streams.
// hollymoviehd.cc itself answers 403 Cloudflare; yeshd.net is the verified
// mirror used for every request.

export const config: ProviderConfig = {
  id: 'ds-hollymoviehd',
  name: 'HollyMovieHD',
  base: 'https://yeshd.net',
  supportedTypes: ['movie', 'tv'],
  contentLanguage: ['en'],
  formats: ['m3u8'],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const EMBED_ORIGIN = 'https://goodstream.cc';
const HEADERS: { [key: string]: string } = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/html, */*',
  'Referer': config.base + '/'
};
const EMBED_HEADERS: { [key: string]: string } = {
  'User-Agent': HEADERS['User-Agent'],
  'Accept': 'text/html,application/json, */*',
  'Referer': config.base + '/'
};
const FORM_TYPE = 'application/x-www-form-urlencoded; charset=UTF-8';

interface HollyMedia extends Media {
  mediaType?: string;
  detailUrl?: string;
  subtype?: string;
  season?: number;
}

interface PlayerPage {
  url: string;
  html: string;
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
  text = text.replace(/&#(\d+);/g, function (_all: string, code: string) {
    return String.fromCharCode(parseInt(code, 10));
  });
  const named: { [key: string]: string } = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' '
  };
  return text.replace(/&(amp|lt|gt|quot|apos|nbsp);/gi, function (all: string, key: string) {
    return named[key.toLowerCase()] || all;
  });
}

function attr(html: string, name: string): string {
  const match = new RegExp(name + '="([^"]{1,300})"', 'i').exec(String(html || ''));
  return match && match[1] ? match[1] : '';
}

function pageTitle(html: string): string {
  const match = /<title>([^<]{1,200})<\/title>/i.exec(String(html || ''));
  return match && match[1] ? match[1] : '';
}

function csrfToken(html: string): string {
  const match = /id=["']csrf_token["']\s+value=["']([^"']+)["']/i.exec(String(html || ''));
  return match && match[1] ? match[1] : '';
}

function resolveUrl(value: string, base: string): string {
  const url = String(value || '');
  if (/^https?:\/\//i.test(url)) return url;
  const origin = /^(https?:\/\/[^/]+)/i.exec(String(base || ''));
  if (url.indexOf('/') === 0) return (origin ? origin[1] : '') + url;
  return String(base || '').replace(/\/[^/]*$/, '/') + url;
}

function form(params: { [key: string]: string }): string {
  const parts: string[] = [];
  const names = Object.keys(params || {});
  for (let i = 0; i < names.length; i++) {
    parts.push(encodeURIComponent(names[i]) + '=' + encodeURIComponent(String(params[names[i]] || '')));
  }
  return parts.join('&');
}

// The mq filename starts with the movie title and its year ("...2014.720p..."),
// so a generic /(\d{3,4})/ match would report a bogus 1080p from the year.
function qualityFromTitle(title: string): string {
  const match = /(?:^|[^0-9])(2160|1080|720|480|360)p\b/i.exec(String(title || ''));
  if (match) return normalizeQuality(match[1]);
  if (/\b4k\b/i.test(String(title || ''))) return '4k';
  return '';
}

function searchRows(query: string): Promise<any[]> {
  const url = config.base + '/wp-json/wp/v2/search?search=' +
    encodeURIComponent(query) + '&per_page=20';
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    return data && Array.isArray(data) ? data : [];
  }).catch(function () { return []; });
}

function chooseRow(rows: any[], query: string, type: string, season: number): any {
  let candidates = rows.filter(function (row: any) {
    const subtype = row ? String(row.subtype || '') : '';
    return !!(row && row.url && subtype === (type === 'movie' ? 'post' : 'tvshows'));
  });
  if (!candidates.length) {
    candidates = rows.filter(function (row: any) { return !!(row && row.url); });
  }
  if (type === 'tv' && season > 0) {
    const re = new RegExp('\\bseason\\s+0?' + season + '\\b', 'i');
    const seasonRows = candidates.filter(function (row: any) {
      return re.test(decodeEntities(String(row.title || '')));
    });
    if (seasonRows.length) candidates = seasonRows;
  }
  return pickByTitle(candidates, query, function (row: any) {
    return decodeEntities(String((row && (row.title || row.name)) || ''));
  });
}

export function findMedia(
  title: string,
  mediaType: string,
  userConfig?: any,
  season?: number
): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '');
  const wantedSeason = parseInt(String(season), 10) || 0;
  return searchRows(query).then(function (rows: any[]) {
    let pick = chooseRow(rows, query, type, wantedSeason);
    if (type === 'tv' && wantedSeason > 0 && !pick) {
      const seasonQuery = query + ' Season ' + wantedSeason;
      return searchRows(seasonQuery).then(function (more: any[]) {
        return chooseRow(more, seasonQuery, type, wantedSeason) || pick;
      });
    }
    return pick;
  }).then(function (pick: any) {
    if (!pick || !pick.id) return null;
    const rawTitle = decodeEntities(String(pick.title || ''));
    const yearMatch = /\(([12]\d{3})\)\s*$/.exec(rawTitle);
    const clean = rawTitle
      .replace(/\s*\([12]\d{3}\)\s*$/, '')
      .replace(/\s*\bSeason\s+\d+\b\s*$/i, '')
      .trim();
    // WP post ids are not TMDB ids, so no TMDB details are fetched here: the
    // real page metadata is read from the player page instead.
    const basic: HollyMedia = {
      id: String(pick.id),
      title: clean || query,
      year: yearMatch ? parseInt(yearMatch[1], 10) : null,
      overview: '',
      poster: '',
      backdrop: '',
      rating: null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: [],
      mediaType: type,
      detailUrl: String(pick.url || ''),
      subtype: String(pick.subtype || ''),
      season: wantedSeason
    };
    return basic;
  }).catch(function () { return null; });
}

// Page metadata (og:image, description, duration) is site-specific and real;
// it never enters the technical stream name.
function withPageMeta(media: Media, html: string): Media {
  const meta = parsePageMeta(String(html || ''));
  const updated: HollyMedia = Object.assign({}, media) as HollyMedia;
  if (meta.poster) updated.poster = meta.poster;
  if (meta.description) updated.overview = String(meta.description).slice(0, 300);
  if (meta.duration) {
    const number = parseInt(String(meta.duration), 10);
    if (!isNaN(number)) updated.runtime = number;
  }
  return updated;
}

function episodeUrlFromSeason(html: string, base: string, episode: number): string {
  const re = /href=["']([^"']*\/episode\/[^"']*-episode-(\d+))["']/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(String(html || ''))) !== null) {
    if ((parseInt(match[2], 10) || 0) === episode) return resolveUrl(match[1], base);
  }
  return '';
}

function playerPage(media: HollyMedia, type: string, episode: number): Promise<PlayerPage> {
  const detailUrl = String(media.detailUrl || '');
  return request(detailUrl, {}, HEADERS).then(function (html: any) {
    const text = typeof html === 'string' ? html : '';
    if (type === 'movie') return { url: detailUrl, html: text };
    const episodeUrl = episodeUrlFromSeason(text, detailUrl, episode);
    if (!episodeUrl) return { url: detailUrl, html: text };
    return request(episodeUrl, {}, HEADERS).then(function (epHtml: any) {
      return { url: episodeUrl, html: typeof epHtml === 'string' ? epHtml : '' };
    }).catch(function () { return { url: detailUrl, html: text }; });
  });
}

function iframeUrls(data: any): string[] {
  const out: string[] = [];
  function add(obj: any): void {
    if (!obj || typeof obj !== 'object') return;
    const names = Object.keys(obj);
    for (let i = 0; i < names.length; i++) {
      const value = String(obj[names[i]] || '');
      if (!/^https?:\/\//i.test(value)) continue;
      if (!/goodstream\.cc\/embed\//i.test(value)) continue;
      // Only the documented token route: a bare /embed/<id> hands out URLs
      // with an empty e= ticket, which are not usable streams.
      if (!/[?&]e=[^&#?]+/.test(value)) continue;
      if (out.indexOf(value) === -1) out.push(value);
    }
  }
  add(data && data.servers_iframe);
  const mq = data && Array.isArray(data.mq) ? data.mq : [];
  for (let i = 0; i < mq.length; i++) add(mq[i] && mq[i].servers_iframe);
  // The token-bearing embed from the top-level reply is the documented route.
  out.sort(function (a: string, b: string) {
    return (a.indexOf('?e=') !== -1 ? 0 : 1) - (b.indexOf('?e=') !== -1 ? 0 : 1);
  });
  return out.slice(0, 4);
}

function subtitleLabels(data: any, html: string): string[] {
  const out: string[] = [];
  function add(rows: any): void {
    if (!Array.isArray(rows)) return;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const value = typeof row === 'string' ? row :
        (row && (row.label || row.language || row.name)) || '';
      const label = String(value);
      if (label && out.indexOf(label) === -1) out.push(label);
    }
  }
  add(data && data.subtitles);
  const mq = data && Array.isArray(data.mq) ? data.mq : [];
  for (let i = 0; i < mq.length; i++) add(mq[i] && mq[i].subtitles);
  // The detail/description observed on the site says "...eng sub watch online".
  if (/eng\s?sub|english\s?sub/i.test(String(html || '')) && out.indexOf('English') === -1) {
    out.push('English');
  }
  return out;
}

function ajaxQuality(data: any): string {
  const mq = data && Array.isArray(data.mq) && data.mq[0] ? data.mq[0] : null;
  return qualityFromTitle(mq ? String(mq.title || '') : '');
}

// makeStream() would turn an unknown resolution into a fabricated 1080p in the
// title/description; keep those honest alongside the 'auto' quality field.
function relabel(stream: Stream, media: Media, server: string, quality: string): void {
  const label = describe(media, server || config.name, quality || 'auto');
  stream.title = label;
  stream.description = [label,
    media.overview ? String(media.overview).slice(0, 300) : '',
    media.poster ? 'Poster: ' + media.poster : ''
  ].filter(function (part: string) { return !!part; }).join(' — ');
}

// HollyMovieHD-specific metadata hook. Real fields: the servers_iframe key,
// the HLS source label (LS-25 / GS-25), the resolution from the mq filename or
// embed title, the site's English-subtitle hint, and the measured embed latency.
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  const server = source.server || source.serverKey;
  if (server) updated.server = String(server);

  const quality = String(source.quality || '');
  if (quality) {
    if (/\b4k\b|2160/i.test(quality)) updated.quality = '4k';
    else if (/\d{3,4}/.test(quality)) updated.quality = normalizeQuality(quality);
  }
  if (source.codec) updated.codec = String(source.codec);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.latencyMs) updated.latency = String(source.latencyMs) + 'ms';
  if (source.expiresIn) updated.expiresIn = String(source.expiresIn);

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

  const subs: string[] = [];
  if (Array.isArray(source.subtitleLanguages)) {
    for (let i = 0; i < source.subtitleLanguages.length; i++) {
      const value = String(source.subtitleLanguages[i] || '');
      if (value && subs.indexOf(value) === -1) subs.push(value);
    }
  }
  if (subs.length) updated.subtitleLanguages = subs;

  const details: string[] = [];
  if (source.serverKey) details.push('server: ' + String(source.serverKey));
  if (source.sourceName) details.push('CDN: ' + String(source.sourceName));
  if (source.streamFormat) details.push(String(source.streamFormat).toUpperCase());
  if (details.length) {
    updated.description = (updated.description || '') + ' — ' + details.join(' • ');
  }

  updated.name = formatName(config, updated);
  return updated;
}

function addSource(
  row: any,
  embed: string,
  media: Media,
  quality: string,
  subtitles: string[],
  latencyMs: number,
  streams: Stream[]
): void {
  const file = resolveUrl(String((row && row.file) || ''), embed);
  if (!/^https?:\/\//i.test(file)) return;
  const format = String((row && row.type) || '').toLowerCase();
  if (format !== 'hls' && !/m3u8/i.test(file)) return;
  for (let i = 0; i < streams.length; i++) {
    if (streams[i].url === file) return;
  }

  const label = String((row && row.label) || '');
  const server = label || 'goodstream';
  const info = {
    url: file,
    server: server,
    serverKey: 'streamsvr',
    quality: quality,
    subtitleLanguages: subtitles.slice(),
    latencyMs: latencyMs,
    streamFormat: format || 'hls',
    sourceName: 'goodstream.cc'
  };
  const headers: { [key: string]: string } = {
    'User-Agent': HEADERS['User-Agent'],
    'Accept': '*/*',
    'Referer': embed
  };
  const stream = makeStream(config, file, info.quality || 'auto', server, headers, media, []);
  if (!info.quality) stream.quality = 'auto';
  relabel(stream, media, server, info.quality || 'auto');
  // The signed /streamsvr/ and /pl/ URLs are HLS even without a .m3u8 suffix.
  stream.format = 'm3u8';
  stream.type = 'm3u8';
  streams.push(enrichMetadata(config, applySourceInfo(config, stream, info), info));
}

function resolveEmbeds(
  urls: string[],
  media: Media,
  qualityHint: string,
  subtitles: string[],
  streams: Stream[],
  index: number
): Promise<Stream[]> {
  if (index >= urls.length) return Promise.resolve(streams);
  const embed = urls[index];
  const start = Date.now();
  return request(embed, {}, EMBED_HEADERS).then(function (html: any) {
    const text = typeof html === 'string' ? html : '';
    const token = csrfToken(text);
    if (!token) return streams;
    const body = 'sidx=&csrf_token=' + encodeURIComponent(token);
    return requestJson(embed, {
      method: 'POST',
      headers: { 'Content-Type': FORM_TYPE, 'Referer': embed },
      body: body
    }, EMBED_HEADERS).then(function (data: any) {
      const sources = data && Array.isArray(data.sources) ? data.sources : [];
      const quality = qualityHint || qualityFromTitle(pageTitle(text));
      const latency = Date.now() - start;
      for (let i = 0; i < sources.length && i < 2; i++) {
        addSource(sources[i], embed, media, quality, subtitles, latency, streams);
      }
      return streams;
    });
  }).catch(function () { return streams; }).then(function (acc: Stream[]) {
    return resolveEmbeds(urls, media, qualityHint, subtitles, acc, index + 1);
  });
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !(media as HollyMedia).detailUrl) return Promise.resolve([]);
  const type = wantedType(mediaType);
  const holly = media as HollyMedia;
  return playerPage(holly, type, parseInt(String(episode), 10) || 1).then(function (page: PlayerPage) {
    const text = page.html;
    const enriched = withPageMeta(holly, text);
    const key = attr(text, 'data-streamkey');
    const nonce = attr(text, 'data-wpnonce') || attr(text, 'data-nonce');
    if (!key || !nonce) return [] as Stream[];
    const body = form({
      action: 'ajax_getlinkstream',
      streamkey: key,
      nonce: nonce,
      imdbid: attr(text, 'data-imdbid'),
      tmdbid: attr(text, 'data-tmdbid')
    });
    return requestJson(config.base + '/wp-admin/admin-ajax.php', {
      method: 'POST',
      headers: { 'Content-Type': FORM_TYPE, 'Referer': page.url },
      body: body
    }, HEADERS).then(function (data: any) {
      const embeds = iframeUrls(data);
      if (!embeds.length) return [] as Stream[];
      const quality = ajaxQuality(data);
      const subtitles = subtitleLabels(data, text);
      return resolveEmbeds(embeds, enriched, quality, subtitles, [], 0);
    });
  }).catch(function (err: any) {
    console.log('[' + config.id + '] player: ' + (err && err.message ? err.message : String(err)));
    return [] as Stream[];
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
      return findMedia(title, mediaType, userConfig, season).then(function (media: Media | null) {
        if (!media) throw new Error('media not found: ' + title);
        return getPlayableStreams(media, mediaType, season, episode);
      });
    })
    .then(function (streams: Stream[]) { return preflightStreams(streams, config); })
    .then(function (streams: Stream[]) {
      const result: Stream[] = [];
      for (let i = 0; i < streams.length; i++) {
        if (streams[i] && streams[i].url && /^https?:\/\//i.test(streams[i].url)) result.push(streams[i]);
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
