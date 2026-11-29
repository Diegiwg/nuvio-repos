import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { request, requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// arc018: TypeScript source, bundled to build/providers/ds-arc018.js.
// Only endpoints observed on the live site are used:
//   - GET /livesearch?q=<title> -> HTML fragment with /watch-movie/<slug>/ and
//     /watch-series/<slug>/ cards (title, rating, year, runtime, poster).
//   - GET /watch-movie/<slug>/ -> JSON-LD + cast + <section class="player"
//     data-token="...">; the token is required by the players endpoint.
//   - POST /ajax/ajax.php (urlencoded players=<token>) ->
//     [{"name":"arc018"|"Vidmoly","link":"...","en_sub":0}].
//   - GET the kaembed.net link -> sources:[{file:'https://.../master.m3u8?...'}].
// The mfw09.org mirror returned by the same endpoint is a JS frontend shell
// with no media URL, so it is not followed. The signed HLS URL (e=43200, i.e.
// 12h) is read once to obtain the real RESOLUTION/BANDWIDTH/CODECS; the embed
// itself is never returned as a stream and no quality is invented.
// TODO: /watch-series/<slug>/ pages expose no data-token and episode pages are
// outside the documented endpoint chain, so TV episodes cannot be played here.
// The site catalogue does contain series rows (see findMedia), but only movies
// are advertised in config.supportedTypes.

export const config: ProviderConfig = {
  id: 'ds-arc018',
  name: 'arc018',
  base: 'https://arc018.stream',
  supportedTypes: ['movie'],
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

interface Arc018Media extends Media {
  kind?: string;
  siteUrl?: string;
  siteLanguage?: string;
  siteQuality?: string;
  pageHtml?: string;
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
  return String(value || '')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();
}

function first(text: string, pattern: RegExp): string {
  const match = pattern.exec(String(text || ''));
  return match && match[1] ? decodeEntities(match[1]) : '';
}

// A search card is a real <a class="film" href=".../watch-(movie|series)/...">
// with a film-name, a rating pill, star score, dot fields and a poster image.
function parseCards(html: string, wantedKind: string): Arc018Media[] {
  const text = String(html || '');
  const re = /<a\b[^>]*href="(https?:\/\/[^"]*\/watch-(movie|series)\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  const out: Arc018Media[] = [];
  const seen: { [key: string]: boolean } = {};
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const kind = match[2] === 'movie' ? 'movie' : 'tv';
    if (kind !== wantedKind || seen[match[1]]) continue;
    seen[match[1]] = true;
    const card = match[3];
    const name = first(card, /class="film-name[^"]*">\s*([^<]+)/i);
    if (!name) continue;
    const dots: string[] = [];
    const dotRe = /class="dot[^"]*">([^<]*)</gi;
    let dot: RegExpExecArray | null;
    while ((dot = dotRe.exec(card)) !== null) {
      const value = decodeEntities(dot[1]);
      if (value) dots.push(value);
    }
    let year = '';
    let runtime: number | null = null;
    for (let i = 0; i < dots.length; i++) {
      if (!year && /^\d{4}$/.test(dots[i])) year = dots[i];
      const minutes = /^(\d+)\s*min$/i.exec(dots[i]);
      if (minutes) runtime = parseInt(minutes[1], 10);
    }
    const score = Number(first(card, /<\/svg>\s*([\d.]+)/i));
    const poster = first(card, /<img[^>]*\bsrc="([^"]+)"/i);
    out.push({
      id: match[1],
      title: name,
      year: year || null,
      overview: '',
      poster: poster,
      rating: isNaN(score) ? null : score,
      genres: [],
      runtime: runtime,
      cast: [],
      kind: kind,
      siteUrl: match[1]
    });
  }
  return out;
}

// The watch page carries first-party metadata: JSON-LD (description, image,
// datePublished, duration, aggregateRating, inLanguage, genre, sameAs), actor
// links and the "Quality: HD" badge. All of those fields were observed in the
// real HTML and are preferred over guessing or copying TMDB defaults.
function applyPageMeta(media: Arc018Media, html: string): void {
  const text = String(html || '');
  const raw = first(text, /<script type="application\/ld\+json">([\s\S]*?)<\/script>/i);
  if (raw) {
    try {
      const data = JSON.parse(raw);
      if (data && typeof data === 'object') {
        if (data.name) media.title = String(data.name);
        if (data.description) media.overview = String(data.description);
        if (!media.year && data.datePublished) media.year = String(data.datePublished).slice(0, 4);
        if (!media.poster && data.image) media.poster = String(data.image);
        if (!media.runtime && data.duration) {
          const minutes = /PT(\d+)M/i.exec(String(data.duration));
          if (minutes) media.runtime = parseInt(minutes[1], 10);
        }
        if (data.aggregateRating && data.aggregateRating.ratingValue) {
          media.rating = Number(data.aggregateRating.ratingValue);
        }
        const genres = data.genre || data.genres;
        if (Array.isArray(genres)) {
          media.genres = genres.map(function (item: any) {
            return typeof item === 'string' ? item : (item && item.name) || '';
          }).filter(function (item: string) { return !!item; });
        }
        if (data.inLanguage) media.siteLanguage = String(data.inLanguage);
        if (data.sameAs) {
          const imdb = /imdb\.com\/title\/(tt\d+)/i.exec(String(data.sameAs));
          if (imdb) media.imdbId = imdb[1];
        }
      }
    } catch (err) {
      // Malformed JSON-LD: keep the search-card metadata.
    }
  }
  const actors: string[] = [];
  const actorRe = /href="https?:\/\/[^"]*\/actor\/[^"]*"[^>]*>([^<]+)/gi;
  let actor: RegExpExecArray | null;
  while ((actor = actorRe.exec(text)) !== null) {
    const name = decodeEntities(actor[1]);
    if (name && actors.indexOf(name) === -1 && actors.length < 6) actors.push(name);
  }
  if (actors.length) media.cast = actors;
  const badge = first(text, /Quality:\s*<\/?[^>]*>?\s*([A-Za-z0-9]+)/i) ||
    first(text, /Status\/Quality:\s*<b>([^<]+)<\/b>/i);
  if (badge) media.siteQuality = badge;
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const wantedKind = type === 'movie' ? 'movie' : 'tv';
  const query = String(title || '');
  const url = config.base + '/livesearch?q=' + encodeURIComponent(query.trim());
  return request(url, {}, HEADERS).then(function (html: any) {
    const cards = parseCards(typeof html === 'string' ? html : '', wantedKind);
    const pick = pickByTitle(cards, query, function (row: any) { return row.title; });
    if (!pick || !pick.siteUrl) return null;
    const media: Arc018Media = pick;
    return request(String(pick.siteUrl), {}, HEADERS).then(function (page: any) {
      const pageHtml = typeof page === 'string' ? page : '';
      applyPageMeta(media, pageHtml);
      media.pageHtml = pageHtml;
      return media;
    }).catch(function () {
      return media;
    });
  }).catch(function () { return null; });
}

// Maps only fields present in the real ajax/embed/manifest responses. Note that
// normalizeQuality() would turn a missing resolution into '1080p', so it is
// guarded here: an adaptive playlist with no RESOLUTION stays 'auto'.
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  const label = source.serverLabel || source.server || source.fansub || source.provider;
  if (label) updated.server = String(label);

  const quality = source.height || source.resolution || source.quality;
  if (quality && /\d{3,4}/.test(String(quality))) {
    updated.quality = normalizeQuality(String(quality));
  }
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec).split(',')[0];
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.expiresIn) updated.expiresIn = String(source.expiresIn);
  if (source.latencyMs !== undefined && source.latencyMs !== null) {
    updated.latency = String(source.latencyMs) + 'ms';
  }
  if (source.siteQuality) {
    updated.description = (updated.description || '') + ' — site quality: ' + String(source.siteQuality);
  }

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
  if (Array.isArray(source.subtitles) && source.subtitles.length) {
    for (let i = 0; i < source.subtitles.length; i++) {
      const sub = source.subtitles[i];
      const value = typeof sub === 'string' ? sub :
        (sub && (sub.label || sub.language || sub.name)) || 'Subtitle ' + (i + 1);
      if (value && subtitles.indexOf(String(value)) === -1) subtitles.push(String(value));
    }
  }
  if (!subtitles.length && (source.subtitleLanguages || source.captions)) {
    const raw = source.subtitleLanguages || source.captions;
    subtitles = Array.isArray(raw) ? raw : [String(raw)];
  }
  // en_sub is a real field of the ajax response; 0 means no bundled English
  // subtitle track (the optional caption URL is deliberately not requested).
  if (!subtitles.length && source.enSub === 1) subtitles = ['en'];
  if (subtitles.length) updated.subtitleLanguages = subtitles;

  updated.name = formatName(config, updated);
  return updated;
}

function originOf(url: string): string {
  const match = /^(https?:\/\/[^/]+)/i.exec(String(url || ''));
  return match ? match[1] + '/' : config.base + '/';
}

function normalizeUrl(value: string): string {
  return String(value || '')
    .replace(/\\\//g, '/')
    .replace(/\\u002F/gi, '/')
    .replace(/&amp;/g, '&')
    .replace(/^\\+/, '');
}

// The kaembed page exposes sources:[{ file: '...master.m3u8?...' }].
function collectM3u8(html: string): string[] {
  const text = normalizeUrl(String(html || ''));
  const patterns = [
    /['"]\s*(https?:\/\/[^'"\s\\]+\.m3u8[^'"\s\\]*)['"]/gi,
    /https?:\/\/[^'"<>\s\\]+\.m3u8[^'"<>\s\\]*/gi
  ];
  const out: string[] = [];
  for (let p = 0; p < patterns.length; p++) {
    const re = new RegExp(patterns[p].source, 'gi');
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      const url = match[1] || match[0];
      if (!/^https?:\/\//.test(url) || out.indexOf(url) !== -1) continue;
      out.push(url);
    }
  }
  return out;
}

interface ManifestInfo {
  quality: string;
  bitrate: string;
  codec: string;
}

function manifestInfo(manifest: string): ManifestInfo {
  const text = String(manifest || '');
  let height = 0;
  let bandwidth = 0;
  let codec = '';
  const re = /#EXT-X-STREAM-INF:([^\n]+)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const line = match[1];
    const res = /RESOLUTION=(\d+)x(\d+)/.exec(line);
    const currentHeight = res ? parseInt(res[2], 10) : 0;
    const bwMatch = /BANDWIDTH=(\d+)/.exec(line);
    const bw = bwMatch ? parseInt(bwMatch[1], 10) : 0;
    if (currentHeight > height || (currentHeight === height && bw > bandwidth)) {
      height = currentHeight;
      bandwidth = bw;
      const codecMatch = /CODECS="([^"]+)"/.exec(line);
      codec = codecMatch ? codecMatch[1] : '';
    }
  }
  return {
    quality: height ? normalizeQuality(height + 'p') : 'auto',
    bitrate: bandwidth ? (bandwidth / 1000000).toFixed(1) + 'Mbps' : '',
    codec: codec
  };
}

// s is the issue time and e is the lifetime in seconds on the signed URL;
// the remaining TTL is computed from those real query parameters.
function expiresIn(url: string): string {
  const e = /[?&]e=(\d+)/.exec(String(url));
  if (!e) return '';
  const seconds = parseInt(e[1], 10);
  const s = /[?&]s=(\d+)/.exec(String(url));
  if (!s || !seconds) return Math.round(seconds / 3600) + 'h';
  const remaining = parseInt(s[1], 10) + seconds - Math.floor(Date.now() / 1000);
  const hours = Math.ceil(remaining / 3600);
  return hours > 0 ? hours + 'h' : '';
}

function appendStream(
  server: any,
  embed: string,
  media: Arc018Media,
  streams: Stream[],
  started: number
): Promise<Stream[]> {
  const link = server && server.link ? String(server.link) : '';
  // Only the kaembed.net player yielded a real media URL; the other mirror is
  // a JavaScript frontend with no m3u8 and is never exposed as a stream.
  if (!/^https?:\/\/(?:www\.)?kaembed\.net\//i.test(link)) return Promise.resolve(streams);
  const embedOrigin = originOf(link);
  return request(link, {}, {
    'User-Agent': HEADERS['User-Agent'],
    'Accept': 'text/html,application/xhtml+xml, */*',
    'Referer': config.base + '/'
  }).then(function (html: any) {
    const urls = collectM3u8(typeof html === 'string' ? html : '');
    if (!urls.length) return streams;
    const url = urls[0];
    const direct = /^https?:\/\//.test(url) && /\.m3u8/i.test(url);
    if (!direct) return streams;
    return request(url, {}, {
      'User-Agent': HEADERS['User-Agent'],
      'Accept': 'application/vnd.apple.mpegurl, */*',
      'Referer': embedOrigin
    }).then(function (manifest: any) {
      const info = manifestInfo(typeof manifest === 'string' ? manifest : '');
      return add(url, info, server, embed, media, streams, started);
    }).catch(function () {
      // A failed probe must not fabricate a resolution: keep 'auto'.
      return add(url, { quality: 'auto', bitrate: '', codec: '' }, server, embed, media, streams, started);
    });
  }).catch(function () { return streams; });
}

function add(
  url: string,
  info: ManifestInfo,
  server: any,
  embed: string,
  media: Arc018Media,
  streams: Stream[],
  started: number
): Stream[] {
  for (let i = 0; i < streams.length; i++) {
    if (streams[i].url === url) return streams;
  }
  const label = String(server.name || 'arc018');
  const source = {
    server: label,
    quality: info.quality,
    bitrate: info.bitrate,
    codec: info.codec,
    expiresIn: expiresIn(url),
    latencyMs: Date.now() - started,
    siteQuality: media.siteQuality || '',
    enSub: server.en_sub
  };
  const stream = makeStream(config, url, info.quality, label, {
    'User-Agent': HEADERS['User-Agent'],
    'Referer': originOf(embed)
  }, media);
  // applySourceInfo must not see source.quality: its normalizeQuality() call
  // would turn the honest 'auto' of an adaptive playlist into '1080p'.
  const safeSource = {
    server: label,
    codec: info.codec,
    bitrate: info.bitrate,
    expiresIn: expiresIn(url)
  };
  streams.push(enrichMetadata(config, applySourceInfo(config, stream, safeSource), source));
  return streams;
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  const pageUrl = String(media.id);
  // TODO: series pages have no data-token, and episode pages are outside the
  // documented /watch-movie -> ajax.php -> kaembed.net chain. TV returns [].
  if (!/^https?:\/\//.test(pageUrl) || pageUrl.indexOf('/watch-movie/') === -1) {
    return Promise.resolve([]);
  }
  const started = Date.now();
  const arcMedia = media as Arc018Media;
  const page = arcMedia.pageHtml ? Promise.resolve(arcMedia.pageHtml) :
    request(pageUrl, {}, HEADERS);
  return page.then(function (html: any) {
    const text = typeof html === 'string' ? html : '';
    const token = /data-token="([^"]+)"/i.exec(text);
    if (!token || !token[1]) return [] as Stream[];
    return requestJson(config.base + '/ajax/ajax.php', {
      method: 'POST',
      body: 'players=' + encodeURIComponent(token[1]),
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Requested-With': 'XMLHttpRequest',
        'Accept': 'application/json'
      }
    }, {
      'User-Agent': HEADERS['User-Agent'],
      'Accept': 'application/json',
      'Referer': pageUrl
    }).then(function (data: any) {
      const servers = Array.isArray(data) ? data : [data];
      const streams: Stream[] = [];
      let chain: Promise<Stream[]> = Promise.resolve(streams);
      for (let i = 0; i < servers.length; i++) {
        chain = chain.then(function (acc: Stream[]) {
          return appendStream(servers[i], String(servers[i] && servers[i].link || ''), arcMedia, acc, started);
        });
      }
      return chain;
    }).catch(function () { return [] as Stream[]; });
  }).catch(function () { return [] as Stream[]; });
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
