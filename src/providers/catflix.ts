import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { fetchDetails, resolveTitle, searchMulti, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Catflix: TypeScript source, bundled to build/providers/catflix.js.
// Real endpoints only (verified against the app and its config.js):
//   - TMDB /search/multi and /movie|tv/<id> with the public key from the bundle
//   - https://zcdn{1,2,3}.chandlerjaramillojxcs.workers.dev/cdn?tmdb=&type=
//     (optionally &season=&episode=), answering { ready, url, rb }
//   - the /play/<token> URL from that JSON, which serves an #EXTM3U master
//     playlist (2160p/1080p/720p/480p variants observed for Avatar).
// The /play URL is a freshly minted signed ticket: each /cdn call returns a
// different opaque token, so allow_pre_fetch stays false and the ticket is
// never probed before the user presses play.

export const config: ProviderConfig = {
  id: 'catflix',
  name: 'Catflix',
  base: 'https://catflix.mov',
  supportedTypes: ['movie', 'tv'],
  contentLanguage: ['en'],
  formats: ['m3u8'],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

// All three hosts are listed by the live site's config.js (VITE_ZCDN_URL)
// and were observed answering /cdn with ready:true and an HLS /play URL.
const CDN_HOSTS = [
  'https://zcdn1.chandlerjaramillojxcs.workers.dev',
  'https://zcdn2.chandlerjaramillojxcs.workers.dev',
  'https://zcdn3.chandlerjaramillojxcs.workers.dev'
];

// Public read-only key found in the Catflix bundle (MF2rT9FS.js) and in the
// legacy provider; userConfig.tmdbApiKey takes precedence.
const TMDB_KEY = '1865f43a0549ca50d341dd9ab8b29f49';

const HEADERS: { [key: string]: string } = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/html, */*',
  'Referer': config.base + '/'
};
const PLAY_HEADERS: { [key: string]: string } = {
  'User-Agent': HEADERS['User-Agent'],
  'Accept': 'application/vnd.apple.mpegurl,application/json,*/*',
  'Referer': config.base + '/'
};

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  const out: string[] = [];
  if (userConfig && userConfig.tmdbApiKey) out.push(String(userConfig.tmdbApiKey));
  out.push(TMDB_KEY);
  for (let i = 0; i < TMDB_KEYS.length; i++) {
    if (out.indexOf(TMDB_KEYS[i]) === -1) out.push(TMDB_KEYS[i]);
  }
  return out;
}

function search(title: string, list: string[], index: number): Promise<any[]> {
  if (index >= list.length) return Promise.resolve([]);
  return searchMulti(title, list[index], HEADERS).then(function (rows: any[]) {
    return rows && rows.length ? rows : search(title, list, index + 1);
  }).catch(function () {
    return search(title, list, index + 1);
  });
}

function details(id: string, type: string, list: string[], index: number): Promise<Media | null> {
  if (index >= list.length) return Promise.resolve(null);
  return fetchDetails(id, type, list[index], HEADERS).then(function (info: Media | null) {
    return info || details(id, type, list, index + 1);
  }).catch(function () {
    return details(id, type, list, index + 1);
  });
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '');
  const list = keys(userConfig);
  return search(query, list, 0).then(function (rows: any[]) {
    const sameType = rows.filter(function (row: any) {
      return row && String(row.media_type || '') === type;
    });
    const pick = pickByTitle(sameType.length ? sameType : rows, query);
    if (!pick || !pick.id) return null;
    const id = String(pick.id);
    const date = String(pick.release_date || pick.first_air_date || '');
    const basic: Media = {
      id: id,
      title: String(pick.title || pick.name || query),
      year: date.slice(0, 4),
      overview: pick.overview ? String(pick.overview) : '',
      poster: pick.poster_path ? 'https://image.tmdb.org/t/p/w500' + pick.poster_path : '',
      backdrop: pick.backdrop_path ? 'https://image.tmdb.org/t/p/w500' + pick.backdrop_path : '',
      rating: pick.vote_average != null ? Number(pick.vote_average) : null,
      genres: [],
      cast: []
    };
    return details(id, type, list, 0).then(function (info: Media | null) {
      if (!info) return basic;
      if (info.title) basic.title = info.title;
      if (info.year) basic.year = info.year;
      if (info.overview) basic.overview = info.overview;
      if (info.poster) basic.poster = info.poster;
      if (info.backdrop) basic.backdrop = info.backdrop;
      if (info.rating) basic.rating = info.rating;
      if (info.imdbId) basic.imdbId = info.imdbId;
      if (typeof info.runtime === 'number') basic.runtime = info.runtime;
      if (info.genres && info.genres.length) basic.genres = info.genres;
      if (info.cast && info.cast.length) basic.cast = info.cast;
      return basic;
    });
  }).catch(function () { return null; });
}

// Catflix-specific metadata hook. The ZCDN /cdn JSON exposes ready, url and
// rb; the /play URL is a signed ticket (no stable bitrate/audio/subtitle data
// until it is probed, which we deliberately do not do). Any extra real field
// returned by the CDN is passed through the shared applySourceInfo() mapper,
// then rendered by formatName() as technical info only.
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = applySourceInfo(config, stream, source);

  if (source.server || source.cdnHost) {
    const match = /zcdn(\d+)/.exec(String(source.cdnHost || source.server));
    updated.server = match ? 'ZCDN' + match[1] : String(source.server || source.cdnHost);
  }
  // rb is the real nonce ZCDN returns alongside the ticket; keep it in the
  // description (not the short name) for debugging player failures.
  if (source.rb) {
    updated.description = (updated.description || '') +
      ' — ZCDN ready:' + (source.ready === true ? 'true' : 'false') +
      ' • rb ' + String(source.rb).slice(0, 24);
  }
  if (source.ticket === true || /\/play\//.test(String(stream.url))) {
    updated.expiresIn = source.expiresIn ? String(source.expiresIn) : 'signed ticket';
  }
  if (source.height || source.resolution || source.quality) {
    updated.quality = normalizeQuality(
      String(source.height || source.resolution || source.quality)
    );
  }
  updated.name = formatName(config, updated);
  return updated;
}

function serverFromHost(host: string): string {
  const match = /zcdn(\d+)/.exec(String(host || ''));
  return match ? 'ZCDN' + match[1] : 'ZCDN';
}

function fromHost(
  hosts: string[],
  index: number,
  path: string,
  media: Media
): Promise<Stream[]> {
  if (index >= hosts.length) return Promise.resolve([]);
  const host = hosts[index];
  return requestJson(host + path, {}, HEADERS).then(function (data: any) {
    if (!data || data.ready !== true || !data.url || !/^https?:\/\//.test(String(data.url))) {
      return fromHost(hosts, index + 1, path, media);
    }
    const server = serverFromHost(host);
    // 2160p is the observed top variant of the real ZCDN master playlist;
    // it is only a label — exact per-title quality needs a ticket probe,
    // which is disabled because the /play URL is a signed ticket.
    const source: any = Object.assign({}, data, {
      server: server,
      cdnHost: host,
      quality: data.quality || data.resolution || '2160p',
      ticket: /\/play\//.test(String(data.url)),
      expiresIn: data.expiresIn || data.ttl || 'signed ticket'
    });
    const stream = makeStream(
      config,
      String(data.url),
      String(source.quality),
      server,
      PLAY_HEADERS,
      media
    );
    // The /play/<token> URL has no .m3u8 suffix, but GET returns an HLS master.
    stream.format = 'm3u8';
    stream.type = 'm3u8';
    return [enrichMetadata(config, stream, source)];
  }).catch(function () {
    return fromHost(hosts, index + 1, path, media);
  });
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  const type = wantedType(mediaType);
  let path = '/cdn?tmdb=' + encodeURIComponent(String(media.id)) + '&type=' + type;
  if (type === 'tv') {
    path += '&season=' + (parseInt(String(season), 10) || 1) +
      '&episode=' + (parseInt(String(episode), 10) || 1);
  }
  return fromHost(CDN_HOSTS, 0, path, media);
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
    .then(function (streams: Stream[]) {
      // With allow_pre_fetch:false this is a no-op: the ticket is not consumed.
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
