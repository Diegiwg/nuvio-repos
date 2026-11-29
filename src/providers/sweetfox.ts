import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// SweetFox: TypeScript source, bundled to build/providers/sweetfox.js.
// Real endpoints only:
//   - the site's own TMDB proxy /tmdb/search/multi, /tmdb/<movie|tv>/<id>
//     (kino.js liveApi uses language=en-US by default; both were observed 200
//     with real TMDB JSON) and /feed/uhd (96 movies + 96 tv entries);
//   - the player API URLs extracted from the HTML of player.vidqueen.st and
//     player.vidgold.net (the "direct" players selected by kino.js):
//     https://q.vidgold.vip/<movie|tv>?...&mode=json&sources=s1..s4 and
//     https://g.vidgold.vip/<movie|tv>?...&mode=json&sources=s4.
// Every tested call answered {"meta":null,"source":null,"subtitles":[]}, and
// the legacy api.vidqueen.st endpoint is 410 Gone. No #EXTM3U or mp4 URL was
// observed, so no embed page is ever returned as a playable stream. TODO:
// publish streams only when a player API actually returns a direct media URL.
// Because those URLs are freshly minted and short-lived, probing them before
// the user presses play is disabled (allow_pre_fetch: false).

export const config: ProviderConfig = {
  id: 'sweetfox',
  name: 'SweetFox',
  base: 'https://sweetfox.st',
  // Studied, not copied: the page title says "movies and TV shows", the live
  // /feed/uhd response has 96 movies and 96 tv entries and the site's own
  // /tmdb/search/multi returned both media_type=movie and media_type=tv rows.
  supportedTypes: ['movie', 'tv'],
  // Studied, not copied: HTML lang="en", kino.js liveApi defaults to
  // language=en-US and the proxy returned English titles/overviews. No
  // pt-BR locale exists in the client bundle; spoken languages of individual
  // TMDB titles (e.g. English/Spanish for Avatar) are audio metadata, not the
  // language of the catalogue/interface.
  contentLanguage: ['en'],
  // No playable format was observed: player pages are iframe shells and their
  // source APIs returned null. Kept empty until real HLS/MP4 media is seen.
  formats: [],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const IMG = 'https://image.tmdb.org/t/p/w500';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const HEADERS: { [key: string]: string } = {
  'User-Agent': UA,
  'Accept': 'application/json, text/html, */*',
  'Referer': config.base + '/'
};
const PLAYER_HEADERS: { [key: string]: string } = {
  'User-Agent': UA,
  'Accept': 'application/json',
  'Origin': 'https://player.vidqueen.st',
  'Referer': 'https://player.vidqueen.st/'
};

// API bases and source ids taken verbatim from the live player HTML
// (var API = 'https://q.vidgold.vip' / 'https://g.vidgold.vip'; preFor('s1'..'s4')).
const PLAYER_APIS = [
  { host: 'https://q.vidgold.vip', server: 'VidQueen' },
  { host: 'https://g.vidgold.vip', server: 'VidGold' }
];
const SOURCES = ['s1', 's2', 's3', 's4'];

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function normalizeUrl(value: string): string {
  return String(value || '').replace(/\\\//g, '/').replace(/&amp;/g, '&');
}

function imageUrl(path: string): string {
  return path ? IMG + String(path) : '';
}

function siteDetails(id: string, type: string): Promise<any> {
  const url = config.base + '/tmdb/' + type + '/' + encodeURIComponent(id) +
    '?language=en-US';
  return requestJson(url, {}, HEADERS).catch(function () { return null; });
}

function siteTitle(tmdbId: string, mediaType: string): Promise<string> {
  const id = String(tmdbId || '');
  const type = wantedType(mediaType);
  if (id.indexOf('tt') === 0) {
    return requestJson('https://v3-cinemeta.strem.io/meta/' +
      (type === 'movie' ? 'movie' : 'series') + '/' + id + '.json', {}, HEADERS)
      .then(function (data: any) {
        return (data && data.meta && data.meta.name) || '';
      }).catch(function () { return ''; });
  }
  if (!/^\d+$/.test(id)) return Promise.resolve(id);
  return siteDetails(id, type).then(function (data: any) {
    if (!data || data.success === false) return '';
    return String(data.title || data.name || data.original_title || data.original_name || '');
  });
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '');
  const url = config.base + '/tmdb/search/multi?query=' + encodeURIComponent(query) +
    '&language=en-US';
  return requestJson(url, {}, HEADERS).then(function (data: any) {
    const rows = data && Array.isArray(data.results) ? data.results : [];
    const sameType = rows.filter(function (row: any) {
      return row && String(row.media_type || '') === type;
    });
    const pick = pickByTitle(sameType.length ? sameType : rows, query, function (row: any) {
      return row ? String(row.title || row.name || '') : '';
    });
    if (!pick || !pick.id) return null;
    const id = String(pick.id);
    const date = String(pick.release_date || pick.first_air_date || '');
    const basic: Media = {
      id: id,
      title: String(pick.title || pick.name || query),
      year: date.slice(0, 4),
      overview: pick.overview ? String(pick.overview) : '',
      poster: imageUrl(pick.poster_path),
      backdrop: imageUrl(pick.backdrop_path),
      rating: pick.vote_average != null ? Number(pick.vote_average) : null,
      genres: [],
      cast: []
    };
    return siteDetails(id, type).then(function (data: any) {
      if (!data || data.success === false) return basic;
      if (data.title || data.name) basic.title = String(data.title || data.name);
      const release = String(data.release_date || data.first_air_date || '').slice(0, 4);
      if (release) basic.year = release;
      if (data.overview) basic.overview = String(data.overview);
      if (data.poster_path) basic.poster = imageUrl(data.poster_path);
      if (data.backdrop_path) basic.backdrop = imageUrl(data.backdrop_path);
      if (data.imdb_id) basic.imdbId = String(data.imdb_id);
      if (data.vote_average) basic.rating = Number(data.vote_average);
      if (Array.isArray(data.genres)) {
        const names: string[] = [];
        for (let i = 0; i < data.genres.length; i++) {
          if (data.genres[i] && data.genres[i].name) names.push(String(data.genres[i].name));
        }
        if (names.length) basic.genres = names;
      }
      const minutes = data.runtime != null ? data.runtime :
        (Array.isArray(data.episode_run_time) ? data.episode_run_time[0] : data.episode_run_time);
      const parsed = parseInt(String(minutes), 10);
      if (!isNaN(parsed)) basic.runtime = parsed;
      if (data.credits && Array.isArray(data.credits.cast)) {
        const cast: string[] = [];
        for (let i = 0; i < data.credits.cast.length && i < 6; i++) {
          const person = data.credits.cast[i];
          if (person && person.name) cast.push(String(person.name));
        }
        if (cast.length) basic.cast = cast;
      }
      return basic;
    });
  }).catch(function () { return null; });
}

// SweetFox-specific metadata hook. All fields come from the real player API
// JSON (`source`, `meta`, `subtitles`) and from the parameters kino.js sends
// (server pick, UHD flag). Nothing is guessed: if the API has no quality,
// audio, subtitle, bitrate or TTL data, those fields stay unset.
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = applySourceInfo(config, stream, source);

  const label = source.serverLabel || source.label || source.server || source.host || source.provider;
  if (label) updated.server = String(label);

  let audio: string[] = [];
  if (Array.isArray(source.audioTracks) && source.audioTracks.length) {
    for (let i = 0; i < source.audioTracks.length; i++) {
      const track = source.audioTracks[i] || {};
      const value = track.label || track.language || track.name || '';
      if (value && audio.indexOf(String(value)) === -1) audio.push(String(value));
    }
  }
  if (!audio.length) {
    const raw = source.audioLanguages || source.audio || source.lang || source.language;
    if (raw) audio = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (audio.length) {
    updated.audioLanguages = audio;
    updated.audio = audio[0];
  }

  let subs: string[] = [];
  if (Array.isArray(source.subtitles) && source.subtitles.length) {
    for (let i = 0; i < source.subtitles.length; i++) {
      const item = source.subtitles[i];
      const value = typeof item === 'string' ? item :
        (item && (item.label || item.language || item.name)) || 'Subtitle ' + (i + 1);
      if (value && subs.indexOf(String(value)) === -1) subs.push(String(value));
    }
  }
  if (!subs.length) {
    const raw = source.subtitleLanguages || source.captions || source.subs;
    if (raw) subs = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (subs.length) updated.subtitleLanguages = subs;

  const quality = source.height || source.resolution || source.quality;
  if (quality) updated.quality = normalizeQuality(String(quality));
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.hdr || source.dolby) updated.hdr = String(source.hdr || source.dolby);
  if (source.encrypted === true) updated.encrypted = true;
  if (source.expiresIn || source.ttl) updated.expiresIn = String(source.expiresIn || source.ttl);
  // A latency value only exists if a real probe was performed by the player;
  // this provider never pre-fetches the short-lived media URL itself.
  if (source.latencyMs) updated.latency = String(source.latencyMs) + 'ms';
  else if (source.latency) updated.latency = String(source.latency);

  updated.name = formatName(config, updated);
  return updated;
}

function qualityOf(source: any, url: string, meta: any): string {
  const raw = source.quality || source.resolution || source.height ||
    (meta && (meta.quality || meta.resolution || meta.height));
  if (raw) return normalizeQuality(String(raw));
  const match = /(\d{3,4})p/i.exec(String(url));
  if (match) return normalizeQuality(match[1]);
  if (source.uhd === true || (meta && meta.uhd === true)) return '4k';
  return '';
}

function dedupe(url: string, streams: Stream[]): boolean {
  for (let i = 0; i < streams.length; i++) {
    if (streams[i].url === url) return true;
  }
  return false;
}

function collectSource(data: any, api: any, media: Media, streams: Stream[]): void {
  if (!data || !data.source) return;
  const src = data.source;
  const url = normalizeUrl(typeof src.url === 'string' ? src.url : '');
  // Only a direct media URL is playable. Embed/iframe pages are deliberately
  // discarded here (the SweetFox players themselves are not streams).
  if (!/^https?:\/\//.test(url) || !/\.(m3u8|mp4)(\?|$)/i.test(url)) return;
  if (dedupe(url, streams)) return;
  const quality = qualityOf(src, url, data.meta);
  if (!quality) return;

  const info: any = Object.assign({}, src, {
    server: api.server,
    host: api.host,
    quality: quality,
    audio: src.audio || src.audioLanguages || (data.meta && data.meta.audio) || '',
    subtitles: data.subtitles || src.subtitles || src.captions || [],
    bitrate: src.bitrate || '',
    codec: src.codec || '',
    expiresIn: src.expiresIn || src.ttl || '',
    ready: data.ready === true
  });
  const headers: { [key: string]: string } = {
    'User-Agent': UA,
    'Referer': api.host + '/'
  };
  const stream = makeStream(config, url, quality, api.server, headers, media);
  streams.push(enrichMetadata(config, applySourceInfo(config, stream, info), info));
}

function apiPath(type: string, id: string, season: number, episode: number, source: string): string {
  let path = '/' + type + '?id=' + encodeURIComponent(id) +
    '&mode=json&sources=' + source;
  if (type === 'tv') {
    path += '&season=' + (parseInt(String(season), 10) || 1) +
      '&episode=' + (parseInt(String(episode), 10) || 1);
  } else if (source === 's4') {
    path += '&sw=1';
  }
  return path;
}

function fromApis(
  apis: any[],
  apiIndex: number,
  sourceIndex: number,
  media: Media,
  type: string,
  season: number,
  episode: number,
  streams: Stream[]
): Promise<Stream[]> {
  if (apiIndex >= apis.length) return Promise.resolve(streams);
  if (sourceIndex >= SOURCES.length) {
    return fromApis(apis, apiIndex + 1, 0, media, type, season, episode, streams);
  }
  const api = apis[apiIndex];
  const url = api.host + apiPath(type, String(media.id), season, episode, SOURCES[sourceIndex]);
  return requestJson(url, {}, PLAYER_HEADERS).then(function (data: any) {
    collectSource(data, api, media, streams);
    return fromApis(apis, apiIndex, sourceIndex + 1, media, type, season, episode, streams);
  }).catch(function () {
    return fromApis(apis, apiIndex, sourceIndex + 1, media, type, season, episode, streams);
  });
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  // TODO: SweetFox's own player source APIs currently return source:null for
  // every observed movie/tv id (and api.vidqueen.st is 410). Until a direct
  // HLS/MP4 URL is observed, return no stream instead of exposing an embed.
  return fromApis(PLAYER_APIS, 0, 0, media, wantedType(mediaType), season, episode, []);
}

export function getStreams(
  tmdbId: string,
  mediaType: string,
  season: number,
  episode: number,
  userConfig?: any
): Promise<Stream[]> {
  return siteTitle(String(tmdbId || ''), mediaType)
    .then(function (title: string) {
      if (!title) throw new Error('title unavailable');
      return findMedia(title, mediaType, userConfig).then(function (media: Media | null) {
        if (!media) throw new Error('media not found: ' + title);
        return getPlayableStreams(media, mediaType, season, episode);
      });
    })
    .then(function (streams: Stream[]) {
      // No-op while allow_pre_fetch is false: short-lived player URLs are not probed.
      return preflightStreams(streams, config);
    })
    .then(function (streams: Stream[]) {
      const result: Stream[] = [];
      for (let i = 0; i < streams.length; i++) {
        if (streams[i] && streams[i].url && /^https?:\/\//.test(streams[i].url)) {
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
