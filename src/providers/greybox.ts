import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { request, requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { fetchDetails, resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// GreyBox: TypeScript source, bundled to build/providers/greybox.js.
// Endpoints documented in status/greybox.json and in the legacy provider:
//   - GET /search?q=<title> -> SSR HTML; cards link to /movie/<id> or /tv/<id>
//     and carry the title in <span class="gxsp-title-line">.
//   - GET /movie/watch/<id> or /tv/watch/<id>/<season>/<episode> -> SSR HTML
//     containing an embedUrl field that points to
//     vidoraplayer.duckdns.org/embed/(movie|tv)/...
// No HTTP(S) .m3u8/.mp4 URL was observed: the external player never answered
// the direct test, so the only URL kind seen is an embed page. Returning that
// page as a stream would be false, so this provider is unverified and
// getPlayableStreams() returns [] with a TODO.

export const config: ProviderConfig = {
  id: 'greybox',
  name: 'GreyBox',
  base: 'https://greyboxtv.duckdns.org',
  // Search cards are parsed into /movie/<id> and /tv/<id>; both kinds were
  // observed in the SSR response, so both are supported.
  supportedTypes: ['movie', 'tv'],
  // The legacy search/title resolution used TMDB with language=en-US; no
  // localized interface or non-English title was observed in the HTML.
  contentLanguage: ['en'],
  // Only an embedUrl (an HTML player page) was observed, never a media file.
  formats: ['embed'],
  // No ticket is involved, but there is no confirmed media URL to probe and
  // the external player was unresponsive in the documented test.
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

interface GreyMedia extends Media {
  kind?: string;
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [String(userConfig.tmdbApiKey)];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '');
  const url = config.base + '/search?q=' + encodeURIComponent(query);
  return request(url, {}, HEADERS).then(function (html: any) {
    const text = typeof html === 'string' ? html : '';
    const rows: GreyMedia[] = [];
    const card = /<a\s+class="gxsp-card"[^>]*?href="\/(movie|tv)\/(\d+)"[^>]*?>([\s\S]*?)<\/a>/g;
    let match: RegExpExecArray | null;
    while ((match = card.exec(text)) !== null) {
      const kind = match[1];
      if (kind !== type) continue;
      const label = /gxsp-title-line"[^>]*>([^<]+)</.exec(match[3]);
      rows.push({
        id: match[2],
        title: label ? label[1].replace(/&amp;/g, '&').trim() : '',
        kind: kind
      });
    }
    const pick = pickByTitle(rows, query, function (row: any) {
      return row ? String(row.title || '') : '';
    });
    if (!pick || !pick.id) return null;
    const basic: GreyMedia = {
      id: String(pick.id),
      title: String(pick.title || query),
      kind: type
    };
    const list = keys(userConfig);
    let index = 0;
    function next(): Promise<Media | null> {
      if (index >= list.length) return Promise.resolve(null);
      return fetchDetails(String(basic.id), type, list[index++], HEADERS).then(function (info: Media | null) {
        return info || next();
      });
    }
    return next().then(function (info: Media | null) {
      if (!info) return basic;
      if (info.title) basic.title = info.title;
      if (info.year) basic.year = info.year;
      if (info.imdbId) basic.imdbId = info.imdbId;
      if (info.overview) basic.overview = info.overview;
      if (info.poster) basic.poster = info.poster;
      if (info.backdrop) basic.backdrop = info.backdrop;
      if (info.rating) basic.rating = info.rating;
      if (typeof info.runtime === 'number') basic.runtime = info.runtime;
      if (info.genres && info.genres.length) basic.genres = info.genres;
      if (info.cast && info.cast.length) basic.cast = info.cast;
      return basic;
    });
  }).catch(function () { return null; });
}

// GreyBox-specific metadata hook. The SSR card exposes the title; the watch
// page exposes embedUrl. No server/fansub/audio/subtitle/size/quality field was
// observed, but any field the site may add is folded into the stream and
// rendered by formatName(). It is never called while playback is unverified.
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = applySourceInfo(config, stream, source);
  const label = source.fansub || source.serverLabel || source.server || source.provider;
  if (label) updated.server = String(label);
  const quality = source.height || source.resolution || source.quality;
  if (quality) updated.quality = normalizeQuality(String(quality));
  if (source.audioTracks && source.audioTracks.length) {
    const tracks: string[] = [];
    for (let i = 0; i < source.audioTracks.length; i++) {
      const track = source.audioTracks[i] || {};
      const value = track.label || track.language || track.name || '';
      if (value && tracks.indexOf(String(value)) === -1) tracks.push(String(value));
    }
    if (tracks.length) updated.audioLanguages = tracks;
  }
  if (!updated.audioLanguages && (source.audioLanguages || source.audio)) {
    const raw = source.audioLanguages || source.audio;
    updated.audioLanguages = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (source.subtitleLanguages || source.captions) {
    const raw = source.subtitleLanguages || source.captions;
    updated.subtitleLanguages = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.codec) updated.codec = String(source.codec);
  if (source.latencyMs) updated.latency = String(source.latencyMs) + 'ms';
  if (source.ttl || source.expiresIn) updated.expiresIn = String(source.ttl || source.expiresIn);
  updated.name = formatName(config, updated);
  return updated;
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  // TODO(production): the only playback URL observed on
  // /movie/watch/<id> and /tv/watch/<id>/<s>/<e> is embedUrl pointing to
  // vidoraplayer.duckdns.org/embed/... . That site did not answer the direct
  // test and no .m3u8/.mp4 URL was ever seen in the watch page HTML. An
  // embed page is not a playable stream and must not be returned as one.
  // A playable provider needs either an observed HLS/mp4 URL from the
  // external player or a real media-resolution endpoint. Until then,
  // deliberately return no stream.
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
