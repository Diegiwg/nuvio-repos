import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { request } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { formatName } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Levidia: TypeScript source, bundled to build/providers/ds-levidia.js.
// The original domains failed/returned Cloudflare 403; the documented
// alternative host ww1.goojara.to is the only one used here. Real endpoints
// (status/ds-levidia.json + legacy providers/ds-levidia.js):
//   - GET / -> HTML with id="res" data-ins/data-rand="z" and a rotating
//     &x=<hex>&q= token in the homepage JS; Set-Cookie provides aGooz.
//   - POST /xmre.php with z, x, q and the aGooz cookie -> HTML result links
//     <a href="/<id>"><div><strong>Title</strong></div></a>.
//   - GET /<id> exposes a player handshake (?p=2&sig=&exp= then ?p=&h= with
//     vs[].src), which was not reproduced.
// TODO: no direct mp4 URL from vs[] was observed; getPlayableStreams() stays
// [] and the player/handshake page is never returned as a stream.

export const config: ProviderConfig = {
  id: 'ds-levidia',
  name: 'Levidia',
  base: 'https://ww1.goojara.to',
  // Studied: status/ds-levidia.json documents movie and tv for the service,
  // while the reproduced POST /xmre.php search only returned a movie row for
  // 'interstellar'; TV support is therefore recorded but still unverified.
  supportedTypes: ['movie', 'tv'],
  // Studied: the real search response link carries the English title
  // 'Interstellar'; no other search locale was observed on the reachable host.
  contentLanguage: ['en'],
  // Studied: the player handshake mentions vs[].src but no src value was ever
  // observed, so no playable format can be advertised.
  formats: [],
  // No direct media URL exists to probe; no handshake ticket is consumed.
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

interface LevMedia extends Media {
  slug?: string;
}

interface SearchGrant {
  z: string;
  x: string;
  cookie: string;
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

// The shared http helpers do not expose Set-Cookie, and the homepage values z,
// x and aGooz are rotated per session. A minimal fetch reads them once; the
// cookie is then sent explicitly to the documented /xmre.php endpoint.
function fetchGrant(): Promise<SearchGrant> {
  if (typeof fetch !== 'function') return Promise.reject(new Error('fetch unavailable'));
  return fetch(config.base + '/', {
    method: 'GET',
    headers: { 'User-Agent': HEADERS['User-Agent'], 'Accept': 'text/html', 'Referer': config.base + '/' }
  }).then(function (res: any) {
    if (res.ok === false || (res.status && res.status >= 400)) {
      throw new Error('homepage HTTP ' + res.status);
    }
    const raw = res.headers && typeof res.headers.get === 'function' ?
      (res.headers.get('set-cookie') || '') : '';
    const goo = /aGooz=([^;]+)/.exec(raw);
    return res.text().then(function (html: string) {
      const text = String(html || '');
      const z = ( /id="res"[^>]*data-(?:ins|rand)="([^"]+)"/.exec(text) ||
        /data-(?:ins|rand)="([^"]+)"[^>]*id="res"/.exec(text) || [])[1] || '';
      const x = (/&x=([0-9a-f]+)&q=/.exec(text) || [])[1] || '';
      if (!z || !x || !goo) throw new Error('search token unavailable');
      return { z: z, x: x, cookie: 'aGooz=' + goo[1] };
    });
  });
}

// Real search endpoint: POST /xmre.php with the homepage token and cookie.
export function findMedia(title: string, mediaType: string): Promise<Media | null> {
  const query = String(title || '').trim();
  if (!query) return Promise.resolve(null);
  void mediaType;
  return fetchGrant().then(function (grant: SearchGrant) {
    const body = 'z=' + encodeURIComponent(grant.z) + '&x=' + grant.x +
      '&q=' + encodeURIComponent(query);
    const headers: { [key: string]: string } = {};
    const names = Object.keys(HEADERS);
    for (let i = 0; i < names.length; i++) headers[names[i]] = HEADERS[names[i]];
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    headers['X-Requested-With'] = 'XMLHttpRequest';
    headers['Cookie'] = grant.cookie;
    return request(config.base + '/xmre.php', {
      method: 'POST', headers: headers, body: body
    }, HEADERS).then(function (html: any) {
      const text = String(html || '');
      const rows: any[] = [];
      const re = /<a\s+href="(\/[^"]+)"[^>]*>\s*<div[^>]*>\s*<strong>([^<]+)<\/strong>/g;
      let match: RegExpExecArray | null;
      while ((match = re.exec(text)) !== null) {
        rows.push({ href: match[1], title: match[2] });
      }
      const pick = pickByTitle(rows, query, function (row: any) {
        return row ? String(row.title || '') : '';
      });
      if (!pick || !pick.href) return null;
      const media: LevMedia = {
        id: String(pick.href).replace(/^\//, ''),
        title: String(pick.title || query),
        year: null,
        overview: '',
        poster: '',
        backdrop: '',
        rating: null,
        genres: [],
        imdbId: null,
        runtime: null,
        cast: [],
        slug: String(pick.href).replace(/^\//, '')
      };
      return media;
    });
  }).catch(function () { return null; });
}

// Levidia-specific metadata hook. The search row supplies the title and slug;
// the player handshake would supply vs[] sources (quality/label/audio/subs/size
// if present). Only fields actually present in a response are folded in.
export function enrichMetadata(configArg: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  const label = source.server || source.fansub || source.provider || source.host;
  if (label) updated.server = String(label);

  let audio: string[] = [];
  const rawAudio = source.audioLanguages || source.audio || source.lang;
  if (Array.isArray(rawAudio)) {
    for (let i = 0; i < rawAudio.length; i++) {
      const track = rawAudio[i];
      const value = typeof track === 'string' ? track :
        (track && (track.label || track.language || track.name)) || '';
      if (value && audio.indexOf(String(value)) === -1) audio.push(String(value));
    }
  } else if (rawAudio) {
    audio = [String(rawAudio)];
  }
  if (audio.length) updated.audioLanguages = audio;

  let subtitles: string[] = [];
  const rawSubs = source.subtitleLanguages || source.subtitles || source.captions;
  if (Array.isArray(rawSubs)) {
    for (let i = 0; i < rawSubs.length; i++) {
      const sub = rawSubs[i];
      const value = typeof sub === 'string' ? sub :
        (sub && (sub.label || sub.language || sub.name)) || '';
      if (value && subtitles.indexOf(String(value)) === -1) subtitles.push(String(value));
    }
  } else if (rawSubs) {
    subtitles = [String(rawSubs)];
  }
  if (subtitles.length) updated.subtitleLanguages = subtitles;

  const quality = source.height || source.resolution || source.quality;
  if (quality !== undefined && quality !== null && /\d{3,4}/.test(String(quality))) {
    updated.quality = normalizeQuality(String(quality));
  }
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.expiresIn) updated.expiresIn = String(source.expiresIn);
  if (Number(source.latencyMs) > 0) updated.latency = Math.round(Number(source.latencyMs)) + 'ms';

  const notes: string[] = [];
  if (source.slug) notes.push('page: ' + String(source.slug));
  if (notes.length) updated.description = (updated.description || '') + ' — ' + notes.join(' • ');

  updated.name = formatName(configArg, updated);
  return updated;
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  // TODO: /<id> contains #vdo data-page and a POST handshake
  // (?p=2&sig=&exp= with hash/ub) followed by GET ?p=<n>&h=<n>, whose result
  // carries vs[].src. The handshake was not reproduced and no src value was
  // observed, so return [] instead of inventing a URL or quality. The player
  // page is never emitted as a stream.
  void media;
  void mediaType;
  void season;
  void episode;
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
      return findMedia(title, mediaType).then(function (media: Media | null) {
        if (!media) throw new Error('media not found: ' + title);
        return getPlayableStreams(media, mediaType, season, episode);
      });
    })
    .then(function (streams: Stream[]) { return preflightStreams(streams, config); })
    .then(function (streams: Stream[]) {
      const result: Stream[] = [];
      for (let i = 0; i < streams.length; i++) {
        const stream = streams[i];
        if (!stream || !stream.url || !/^https?:\/\//.test(stream.url)) continue;
        if (/\/(?:xmre\.php|w\/|embed\/)/i.test(stream.url)) continue;
        result.push(stream);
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
