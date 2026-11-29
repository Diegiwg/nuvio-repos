import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { request, requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { fetchDetails, resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// 7Movies: TypeScript source, bundled to build/providers/7movies.js.
// Real endpoints only:
//   - /api/search?v=5&q=            (site search, JSON with TMDB ids)
//   - /movie/<id>/watch and /tv/<id>/watch?season=&episode= (player pages)
//   - the vidly.pro embed pages linked from the watch pages; their HTML
//     contains the direct HLS URL (no ticket, stable URL).
// Nothing else is used; the HLS URL is never guessed.

export const config: ProviderConfig = {
  id: '7movies',
  name: '7Movies',
  base: 'https://7movies.ws',
  supportedTypes: ['movie', 'tv'],
  contentLanguage: ['en'],
  formats: ['m3u8'],
  allow_pre_fetch: true,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const EMBED = 'https://vidly.pro';
const HEADERS: { [key: string]: string } = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/html, */*',
  'Referer': config.base + '/'
};
const EMBED_HEADERS: { [key: string]: string } = {
  'User-Agent': HEADERS['User-Agent'],
  'Accept': 'text/html,application/xhtml+xml, */*',
  'Referer': config.base + '/'
};

interface MoviesMedia extends Media {
  mediaType?: string;
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

// TMDB details are optional metadata; the site search row is always enough
// to build a usable Media, so a failed key never breaks discovery.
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

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '');
  const url = config.base + '/api/search?v=5&q=' + encodeURIComponent(query);
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    const rows = data && Array.isArray(data.results) ? data.results : [];
    const sameType = rows.filter(function (row: any) {
      return row && String(row.mediaType || '') === type;
    });
    const pick = pickByTitle(sameType.length ? sameType : rows, query, function (row: any) {
      return row ? String(row.title || row.name || '') : '';
    });
    if (!pick || !pick.id) return null;
    const id = String(pick.id);
    const date = String(pick.releaseDate || pick.year || '');
    const basic: MoviesMedia = {
      id: id,
      title: String(pick.title || pick.name || query),
      year: date.slice(0, 4),
      overview: pick.description ? String(pick.description) : '',
      poster: pick.poster ? String(pick.poster) : '',
      backdrop: pick.backdrop ? String(pick.backdrop) : '',
      rating: pick.rating != null ? Number(pick.rating) : null,
      genres: pick.genre ? [String(pick.genre)] : [],
      imdbId: null,
      runtime: null,
      cast: [],
      mediaType: type
    };
    return details(id, type, userConfig).then(function (info: Media | null) {
      if (!info) return basic;
      if (info.title) basic.title = info.title;
      if (info.year) basic.year = info.year;
      if (info.imdbId) basic.imdbId = info.imdbId;
      if (info.overview) basic.overview = info.overview;
      if (info.poster) basic.poster = info.poster;
      if (info.backdrop) basic.backdrop = info.backdrop;
      if (info.rating) basic.rating = info.rating;
      // fetchDetails may expose an episode_run_time array for TV shows;
      // makeStream/describe expect a single duration in minutes.
      if (typeof info.runtime === 'number') basic.runtime = info.runtime;
      if (info.genres && info.genres.length) basic.genres = info.genres;
      if (info.cast && info.cast.length) basic.cast = info.cast;
      return basic;
    });
  }).catch(function () { return null; });
}

// 7Movies-specific metadata hook. The site search row exposes year, genre,
// rating, poster and description; the player page/embed can expose server,
// fansub, quality, audio, subtitle and size fields. Whatever is present is
// folded into the stream and rendered through formatName().
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  const fansub = typeof source.fansub === 'string' ? String(source.fansub) : '';
  const label = source.serverLabel || source.fansub || source.server || source.provider;
  if (label) updated.server = String(label);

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
  if (subtitles.length) updated.subtitleLanguages = subtitles;

  const quality = source.height || source.resolution || source.quality;
  if (quality) updated.quality = normalizeQuality(String(quality));
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.latencyMs) updated.latency = String(source.latencyMs) + 'ms';

  updated.name = formatName(config, updated);
  return updated;
}

function normalizeUrl(value: string): string {
  return String(value || '')
    .replace(/\\\//g, '/')
    .replace(/\\u002F/gi, '/')
    .replace(/&amp;/g, '&')
    .replace(/^\\+/, '');
}

// HLS URLs appear either as plain href/src values or inside Next.js flight
// data (escaped quotes / escaped slashes). Both forms are real page content.
function collectHls(html: string): string[] {
  const text = typeof html === 'string' ? html : '';
  const patterns = [
    /https?:\/\/[^"'<>\s\\]+\.m3u8[^"'<>\s\\]*/gi,
    /https?:\\\/\\\/[^"'<>\s]+\.m3u8[^"'<>\s]*/gi
  ];
  const out: string[] = [];
  for (let p = 0; p < patterns.length; p++) {
    const re = new RegExp(patterns[p].source, 'gi');
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      const url = normalizeUrl(match[0]).split('\\')[0];
      if (!/^https?:\/\//.test(url) || out.indexOf(url) !== -1) continue;
      out.push(url);
    }
  }
  return out;
}

function collectEmbeds(html: string): string[] {
  const text = normalizeUrl(typeof html === 'string' ? html : '');
  const re = /https?:\/\/[^"'<>\s]+/gi;
  const out: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const url = match[0];
    if (!/(?:^|\/)(?:www\.)?vidly\.pro\/|(?:^|\/)embed\.vidrift\.net\//.test(url)) continue;
    if (out.indexOf(url) !== -1) continue;
    out.push(url);
  }
  return out;
}

function serverName(url: string): string {
  if (/vidly\.pro/.test(url)) return 'Vidly';
  if (/vidrift\.net/.test(url)) return 'Vidrift';
  const match = /^https?:\/\/([^\/]+)/.exec(String(url));
  return match ? match[1] : config.name;
}

function qualityFromUrl(url: string): string {
  const match = /(\d{3,4})p/i.exec(String(url));
  return match ? normalizeQuality(match[1]) : '1080p';
}

function stringField(text: string, name: string): string {
  const re = new RegExp('"' + name + '"\\s*:\\s*"([^"]{1,120})"', 'i');
  const match = re.exec(text);
  return match && match[1] ? match[1] : '';
}

function listField(text: string, name: string): string[] {
  const re = new RegExp('"' + name + '"\\s*:\\s*(\\[[^\\]]{0,400}\\])', 'i');
  const match = re.exec(text);
  if (!match || !match[1]) return [];
  try {
    const rows = JSON.parse(match[1]);
    const out: string[] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const value = typeof row === 'string' ? row : (row && (row.label || row.language || row.name));
      if (value && out.indexOf(String(value)) === -1) out.push(String(value));
    }
    return out;
  } catch (err) {
    return [];
  }
}

function buildSource(html: string, embed: string, url: string): any {
  const text = String(html || '').replace(/\\"/g, '"');
  return {
    url: url,
    server: serverName(embed),
    fansub: stringField(text, 'fansub'),
    quality: qualityFromUrl(url),
    audio: listField(text, 'audioLanguages'),
    subtitles: listField(text, 'subtitleLanguages'),
    size: stringField(text, 'size') || stringField(text, 'filesize')
  };
}

function addStreams(html: string, embed: string, media: Media, streams: Stream[]): void {
  const urls = collectHls(html);
  for (let i = 0; i < urls.length; i++) {
    const url = urls[i];
    let exists = false;
    for (let j = 0; j < streams.length; j++) {
      if (streams[j].url === url) { exists = true; break; }
    }
    if (exists) continue;
    const source = buildSource(html, embed, url);
    const stream = makeStream(config, url, qualityFromUrl(url), serverName(embed), {
      'User-Agent': EMBED_HEADERS['User-Agent'],
      'Referer': EMBED + '/'
    }, media);
    streams.push(enrichMetadata(config, applySourceInfo(config, stream, source), source));
  }
}

function watchPageUrl(id: string, type: string, season: number, episode: number): string {
  if (type === 'movie') return config.base + '/movie/' + id + '/watch';
  return config.base + '/tv/' + id + '/watch?season=' +
    (parseInt(String(season), 10) || 1) + '&episode=' + (parseInt(String(episode), 10) || 1);
}

function embedUrl(id: string, type: string, season: number, episode: number): string {
  if (type === 'movie') return EMBED + '/movie/' + encodeURIComponent(id);
  return EMBED + '/tv/' + encodeURIComponent(id) + '/' +
    (parseInt(String(season), 10) || 1) + '/' + (parseInt(String(episode), 10) || 1);
}

function followEmbeds(
  urls: string[],
  media: Media,
  streams: Stream[],
  index: number
): Promise<Stream[]> {
  if (index >= urls.length) return Promise.resolve(streams);
  return request(urls[index], {}, EMBED_HEADERS).then(function (html: any) {
    addStreams(typeof html === 'string' ? html : '', urls[index], media, streams);
    return followEmbeds(urls, media, streams, index + 1);
  }).catch(function () {
    return followEmbeds(urls, media, streams, index + 1);
  });
}

// The player page is inspected first; its embeds (or the documented vidly.pro
// embed when the page is client-rendered) expose the HLS URLs.
function fromEmbeds(media: Media, type: string, season: number, episode: number): Promise<Stream[]> {
  const id = String(media.id);
  return request(watchPageUrl(id, type, season, episode), {}, HEADERS).then(function (html: any) {
    const text = typeof html === 'string' ? html : '';
    const streams: Stream[] = [];
    addStreams(text, config.base, media, streams);
    const embeds = collectEmbeds(text);
    embeds.push(embedUrl(id, type, season, episode));
    return followEmbeds(embeds, media, streams, 0);
  }).catch(function () {
    return followEmbeds([embedUrl(id, type, season, episode)], media, [], 0);
  });
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  return fromEmbeds(media, wantedType(mediaType), season, episode);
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
