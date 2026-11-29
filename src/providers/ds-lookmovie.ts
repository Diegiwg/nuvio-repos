import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { request, requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// LookMovie: TypeScript source, bundled to build/providers/ds-lookmovie.js.
// Endpoints observed on the live site (www.lookmovie2.to) in Nov 2026:
//   - GET /api/v1/movies/do-search/?q=   -> {"total":N,"result":[{id_movie,slug,title,year,
//       imdb_rating,description,poster,backdrop,quality_badge}]}
//   - GET /api/v1/shows/do-search/?q=    -> same shape with id_show
//   - /movies/view/<slug> and /shows/view/<slug> contain href="/(movies|shows)/play/<id>-<slug>"
//   - /movies/play/... injects window['movie_storage'] with id_movie, hash, expires, text_tracks
//   - /shows/play/... injects window['show_storage'] with id_show, hash, expires and
//     seasons[] = {title, index, episode, id_episode, season}. `index` is a global 0-based
//     counter (S2E1 has index 7); the real season/episode fields are used here.
//   - GET /api/v1/security/movie-access?id_movie=&hash=&expires=
//     GET /api/v1/security/episode-access?id_episode=&hash=&expires=
//     -> {"success":true,"streams":{"480p":"https://.../index.m3u8",...},"subtitles":[...],"config":...}
// The security response is the only source of playable URLs. No embed is returned as a
// stream and no URL is guessed. Movie keys are "480p"/"720p"/"1080p" (often null);
// episode keys are "480"/"720"/"1080" (also often null) - only non-null URLs are used.
// The CDN URLs are signed (token in the path) and expire in ~12h (episodes) / ~24h
// (movies), while the page ticket expires in ~6h. Signed URLs are never pre-fetched.

export const config: ProviderConfig = {
  id: 'ds-lookmovie',
  name: 'LookMovie',
  base: 'https://www.lookmovie2.to',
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

interface LookMovieMedia extends Media {
  slug?: string;
  kind?: string;
  qualityBadge?: string;
  siteUrl?: string;
}

interface EpisodeEntry {
  id: string;
  season: number;
  episode: number;
  index: number;
  title: string;
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

// The site id (id_movie/id_show) is an internal LookMovie id, NOT a TMDB id,
// so TMDB /movie/<id> must not be used to enrich it (e.g. LookMovie 13041 is
// Interstellar while TMDB 13041 is El Topo). The site search row is the only
// metadata source here; TMDB is used solely to resolve the incoming tmdbId to
// a title before searching.
function imageUrl(row: any, kind: string, sizes: string[]): string {
  if (!row || !row[kind]) return '';
  for (let i = 0; i < sizes.length; i++) {
    const value = row[kind][sizes[i]];
    if (value) return config.base + String(value);
  }
  return '';
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const kind = type === 'movie' ? 'movies' : 'shows';
  const query = String(title || '');
  const url = config.base + '/api/v1/' + kind + '/do-search/?q=' +
    encodeURIComponent(query.trim());
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    const rows = data && Array.isArray(data.result) ? data.result : [];
    const pick = pickByTitle(rows, query, function (row: any) {
      return row ? String(row.title || row.name || '') : '';
    });
    if (!pick) return null;
    const slug = String(pick.slug || '');
    if (!slug) return null;
    const id = String(pick.id_movie || pick.id_show || '');
    const rating = Number(pick.imdb_rating);
    const media: LookMovieMedia = {
      id: id,
      title: String(pick.title || pick.name || query),
      year: pick.year ? String(pick.year).slice(0, 4) : '',
      overview: pick.description ? String(pick.description) : '',
      poster: imageUrl(pick, 'poster', ['w500', 'w300', 'w200']),
      backdrop: imageUrl(pick, 'backdrop', ['w780', 'w342']),
      rating: isNaN(rating) ? null : rating,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: [],
      slug: slug,
      kind: kind,
      qualityBadge: pick.quality_badge && pick.quality_badge.label ?
        String(pick.quality_badge.label) : '',
      siteUrl: config.base + '/' + kind + '/view/' + slug
    };
    return media;
  }).catch(function () { return null; });
}

// LookMovie-specific enrichment. The search row exposes year, imdb_rating,
// description, poster, backdrop and a quality_badge (FHD/HD). The security
// response exposes real stream quality keys, OpenSubtitles caption languages
// and sources, guest/premium config, plus the page ticket and signed stream
// expiry. All of that is mapped into the stream; nothing is invented.
export function enrichMetadata(pConfig: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  const quality = source.quality || source.qualityBadge;
  if (quality) updated.quality = normalizeQuality(String(quality));
  if (source.server) updated.server = String(source.server);

  let languages: string[] = [];
  if (Array.isArray(source.subtitleLanguages)) languages = source.subtitleLanguages;
  else if (Array.isArray(source.subtitles)) {
    for (let i = 0; i < source.subtitles.length; i++) {
      const row = source.subtitles[i] || {};
      const lang = row.language || row.label || row.lang || '';
      if (lang && languages.indexOf(String(lang)) === -1) languages.push(String(lang));
    }
  }
  if (languages.length) updated.subtitleLanguages = languages;

  const notes: string[] = [];
  if (source.hash) notes.push('ticket ' + String(source.hash));
  if (source.expires) notes.push('ticket exp ' + new Date(Number(source.expires) * 1000).toISOString());
  if (source.streamExpires) {
    notes.push('signed URL exp ' + new Date(Number(source.streamExpires) * 1000).toISOString());
  }
  if (Array.isArray(source.subtitleSources) && source.subtitleSources.length) {
    notes.push('subs via ' + source.subtitleSources.join('/'));
  }
  if (source.qualityBadge) notes.push('listing ' + String(source.qualityBadge));
  if (source.premium === true) notes.push('premium');
  else if (source.guest === true) notes.push('guest');
  if (notes.length) {
    updated.description = (updated.description || '') + ' — ' + notes.join(', ');
  }

  const expiry = source.streamExpires || source.expires;
  if (expiry) updated.expiresIn = ttlLabel(Number(expiry));

  updated.name = formatName(pConfig, updated);
  return updated;
}

function ttlLabel(expires: number): string {
  if (!expires) return '';
  const remaining = expires - Math.floor(Date.now() / 1000);
  if (remaining <= 0) return 'expired';
  if (remaining < 3600) return Math.max(1, Math.ceil(remaining / 60)) + 'min';
  const hours = Math.round(remaining / 3600);
  return hours >= 48 ? Math.round(hours / 24) + 'd' : hours + 'h';
}

// The signed token is a 10-digit epoch followed by '/' in the CDN path.
function streamToken(url: string): number {
  const re = /\/(\d{10})\//g;
  const text = String(url || '');
  let match: RegExpExecArray | null;
  let found = 0;
  while ((match = re.exec(text)) !== null) found = parseInt(match[1], 10);
  const now = Math.floor(Date.now() / 1000);
  return found > now - 86400 && found < now + 7 * 86400 ? found : 0;
}

function serverFromUrl(url: string): string {
  const match = /^https?:\/\/([^\/]+)/i.exec(String(url || ''));
  return match ? match[1] : config.name;
}

function extractPlayPath(html: string, kind: string): string {
  const text = String(html || '');
  const re = new RegExp('/' + kind + '/play/[A-Za-z0-9._%-]+', 'i');
  const match = re.exec(text);
  return match ? match[0] : '';
}

// Only the injected storage object is parsed - no eval, no dynamic code.
function storageRegion(html: string, name: string): string {
  const text = String(html || '');
  const markers = ["['" + name + "']", '["' + name + '"]', '.' + name];
  for (let i = 0; i < markers.length; i++) {
    const at = text.indexOf(markers[i]);
    if (at === -1) continue;
    const end = text.indexOf('};', at);
    return end === -1 ? text.slice(at, at + 30000) : text.slice(at, end + 2);
  }
  return '';
}

function storageField(text: string, name: string): string {
  const re = new RegExp("['\"]?" + name + "['\"]?\\s*:\\s*(?:['\"]([^'\"]+)['\"]|([0-9]+))", 'i');
  const match = re.exec(String(text || ''));
  if (!match) return '';
  return match[1] || match[2] || '';
}

// Real shape: {title:'Pilot', index:'0', episode:'1', id_episode:35691, season:'1'}.
// `index` is a global 0-based counter, NOT the season number.
function parseEpisodes(html: string): EpisodeEntry[] {
  const text = String(html || '');
  const blockRe = /\{[^{}]{0,700}id_episode\s*:\s*\d+[^{}]{0,700}\}/g;
  const out: EpisodeEntry[] = [];
  let match: RegExpExecArray | null;
  while ((match = blockRe.exec(text)) !== null) {
    const block = match[0];
    const id = storageField(block, 'id_episode');
    if (!id) continue;
    const titleRe = /title\s*:\s*(?:'((?:\\.|[^'])*)'|"((?:\\.|[^"])*)")/i;
    const titleMatch = titleRe.exec(block);
    const rawTitle = titleMatch ? (titleMatch[1] || titleMatch[2] || '') : '';
    out.push({
      id: id,
      season: parseInt(storageField(block, 'season'), 10) || 0,
      episode: parseInt(storageField(block, 'episode'), 10) || 0,
      index: parseInt(storageField(block, 'index'), 10) || 0,
      title: rawTitle.replace(/\\'/g, "'").replace(/\\"/g, '"')
    });
  }
  return out;
}

function findEpisode(entries: EpisodeEntry[], season: number, episode: number): EpisodeEntry | null {
  for (let i = 0; i < entries.length; i++) {
    if (entries[i].season === season && entries[i].episode === episode) return entries[i];
  }
  // Last resort only: some listings omit one of the two numbers.
  for (let i = 0; i < entries.length; i++) {
    if (entries[i].episode === episode) return entries[i];
  }
  return entries.length ? entries[0] : null;
}

function buildStreams(
  data: any,
  media: Media,
  hash: string,
  expires: string,
  episodeTitle: string
): Stream[] {
  const result: Stream[] = [];
  if (!data || data.success !== true || !data.streams) return result;
  const subs = Array.isArray(data.subtitles) ? data.subtitles : [];
  const languages: string[] = [];
  const subtitleSources: string[] = [];
  for (let i = 0; i < subs.length; i++) {
    const row = subs[i] || {};
    if (row.language && languages.indexOf(String(row.language)) === -1) {
      languages.push(String(row.language));
    }
    if (row.source && subtitleSources.indexOf(String(row.source)) === -1) {
      subtitleSources.push(String(row.source));
    }
  }
  const keysList = Object.keys(data.streams);
  for (let i = 0; i < keysList.length; i++) {
    const key = keysList[i];
    const url = data.streams[key];
    if (!url || !/^https?:\/\//i.test(String(url))) continue;
    const source = {
      url: String(url),
      server: serverFromUrl(String(url)),
      quality: key,
      qualityBadge: (media as LookMovieMedia).qualityBadge || '',
      hash: hash,
      expires: expires,
      streamExpires: streamToken(String(url)),
      subtitles: subs,
      subtitleLanguages: languages,
      subtitleSources: subtitleSources,
      guest: !!(data.config && data.config.isGuest),
      premium: !!(data.config && data.config.isPremium),
      episodeTitle: episodeTitle
    };
    const stream = makeStream(config, String(url), key, source.server, {
      'User-Agent': HEADERS['User-Agent'],
      'Referer': config.base + '/'
    }, media, subs);
    if (episodeTitle) stream.title = stream.title + ' • ' + episodeTitle;
    result.push(enrichMetadata(config, applySourceInfo(config, stream, source), source));
  }
  return result;
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !(media as LookMovieMedia).slug) return Promise.resolve([]);
  const type = wantedType(mediaType);
  const kind = type === 'movie' ? 'movies' : 'shows';
  const slug = String((media as LookMovieMedia).slug);
  const viewUrl = config.base + '/' + kind + '/view/' + slug;

  return request(viewUrl, {}, HEADERS).then(function (html: any) {
    const playPath = extractPlayPath(typeof html === 'string' ? html : '', kind);
    if (!playPath) throw new Error('play link unavailable');
    const playUrl = /^https?:\/\//.test(playPath) ? playPath : config.base + playPath;
    const playHeaders: { [key: string]: string } = {
      'User-Agent': HEADERS['User-Agent'],
      'Accept': 'text/html,application/xhtml+xml, */*',
      'Referer': viewUrl
    };
    return request(playUrl, {}, playHeaders).then(function (playHtml: any) {
      return {
        html: typeof playHtml === 'string' ? playHtml : '',
        playUrl: playUrl
      };
    });
  }).then(function (page: any) {
    const storageName = type === 'movie' ? 'movie_storage' : 'show_storage';
    const region = storageRegion(page.html, storageName);
    if (!region) throw new Error('storage unavailable');
    const hash = storageField(region, 'hash');
    const expires = storageField(region, 'expires');
    if (!hash || !expires) throw new Error('hash/expires unavailable');

    let accessUrl: string;
    let episodeTitle = '';
    if (type === 'movie') {
      const id = storageField(region, 'id_movie') || String(media.id);
      accessUrl = config.base + '/api/v1/security/movie-access?id_movie=' +
        encodeURIComponent(id) + '&hash=' + encodeURIComponent(hash) +
        '&expires=' + encodeURIComponent(expires);
    } else {
      const entries = parseEpisodes(region);
      const chosen = findEpisode(entries, parseInt(String(season), 10) || 1,
        parseInt(String(episode), 10) || 1);
      if (!chosen) throw new Error('episode unavailable');
      episodeTitle = chosen.title;
      accessUrl = config.base + '/api/v1/security/episode-access?id_episode=' +
        encodeURIComponent(chosen.id) + '&hash=' + encodeURIComponent(hash) +
        '&expires=' + encodeURIComponent(expires);
    }

    const securityHeaders: { [key: string]: string } = {};
    const names = Object.keys(HEADERS);
    for (let i = 0; i < names.length; i++) securityHeaders[names[i]] = HEADERS[names[i]];
    securityHeaders['Referer'] = page.playUrl;
    securityHeaders['X-Requested-With'] = 'XMLHttpRequest';
    return requestJson(accessUrl, {}, securityHeaders).then(function (data: any) {
      return buildStreams(data, media, hash, expires, episodeTitle);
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
        if (streams[i] && streams[i].url && /^https?:\/\//i.test(streams[i].url)) {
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
