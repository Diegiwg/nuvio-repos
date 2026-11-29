import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { request } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { resolveTitle, TMDB_KEYS } from '../lib/tmdb';
import { formatName } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// PressPlay: TypeScript source, bundled to build/providers/ds-pressplay.js.
// Real endpoints only (status/ds-pressplay.json + legacy providers/ds-pressplay.js):
//   - GET /explore?q=<title>: Astro server-rendered island whose props attribute
//     contains searchData with real TMDB rows (id, title/name, media_type, ...).
//   - GET /api/player-servers: JSON player templates (vidnest.pro, vidsrc.sh,
//     vidfast.pro); GET /watch/<slug>: page with the player iframe.
// No direct m3u8/mp4 was observed in any of those responses.
// TODO: getPlayableStreams() returns [] until a real response yields direct
// media; an embed/player page is never returned as a stream. No eval, no
// invented endpoint, no guessed quality.

export const config: ProviderConfig = {
  id: 'ds-pressplay',
  name: 'PressPlay',
  base: 'https://pressplayz.top',
  // Studied: the live GET /explore?q=interstellar searchData contained 18
  // media_type 'movie' and 2 'tv' rows, and the player templates cover both
  // movie and tv/<id>/<season>/<episode> routes.
  supportedTypes: ['movie', 'tv'],
  // Studied: the site is rendered with <html lang="en"> and 15 of the 20 live
  // search rows are original_language 'en'; nl/zh/fr/de appear as per-title
  // TMDB languages, not as separate catalogue locales.
  contentLanguage: ['en'],
  // Studied: player-servers only exposes embedding hosts; no .m3u8/.mp4 URL
  // was observed, so no playable format can be advertised.
  formats: [],
  // No direct media URL exists to probe; no player iframe/ticket is tested.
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
const TMDB_IMAGE = 'https://image.tmdb.org/t/p/w500';

interface PressMedia extends Media {
  kind?: string;
  siteQuality?: string;
  playable?: boolean;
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
    .replace(/&#0*39;/g, "'")
    .replace(/&#x0*27;/gi, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

// The Astro island stores props as an HTML-escaped JSON attribute. The search
// results live in searchData[1] as [[0, {field:[0,value]}], ...] tuples.
function parseExploreResults(html: string): any[] {
  const text = String(html || '');
  const marker = text.indexOf('component-url="/_astro/Explore');
  if (marker < 0) return [];
  const start = text.indexOf('props="', marker);
  if (start < 0) return [];
  const end = text.indexOf('"', start + 7);
  if (end < 0) return [];
  let props: any = null;
  try {
    props = JSON.parse(decodeEntities(text.slice(start + 7, end)));
  } catch (err) {
    return [];
  }
  const rows = props && props.searchData && props.searchData[1];
  if (!Array.isArray(rows)) return [];
  const out: any[] = [];
  for (let i = 0; i < rows.length; i++) {
    const entry = rows[i];
    if (!Array.isArray(entry) || !entry[1]) continue;
    const row = entry[1];
    const outRow: any = {};
    const fields = Object.keys(row);
    for (let j = 0; j < fields.length; j++) {
      const value = row[fields[j]];
      outRow[fields[j]] = Array.isArray(value) && value.length === 2 ? value[1] : value;
    }
    if (outRow.id && (outRow.title || outRow.name)) out.push(outRow);
  }
  return out;
}

export function findMedia(title: string, mediaType: string): Promise<Media | null> {
  const query = String(title || '').trim();
  if (!query) return Promise.resolve(null);
  const type = wantedType(mediaType);
  const url = config.base + '/explore?q=' + encodeURIComponent(query);
  return request(url, {}, HEADERS).then(function (html: any) {
    const rows = parseExploreResults(typeof html === 'string' ? html : '');
    const sameType: any[] = [];
    for (let i = 0; i < rows.length; i++) {
      if (String(rows[i].media_type || '') === type) sameType.push(rows[i]);
    }
    const pick = pickByTitle(sameType.length ? sameType : rows, query, function (row: any) {
      return row ? String(row.title || row.name || '') : '';
    });
    if (!pick || !pick.id) return null;
    const date = String(pick.release_date || pick.first_air_date || '');
    const media: PressMedia = {
      id: String(pick.id),
      title: String(pick.title || pick.name || query),
      year: parseInt(date.slice(0, 4), 10) || null,
      overview: pick.overview ? String(pick.overview) : '',
      poster: pick.poster_path ? TMDB_IMAGE + String(pick.poster_path) : '',
      backdrop: pick.backdrop_path ? TMDB_IMAGE + String(pick.backdrop_path) : '',
      rating: pick.vote_average != null ? Number(pick.vote_average) : null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: [],
      kind: String(pick.media_type || type),
      siteQuality: pick.quality ? String(pick.quality) : '',
      playable: pick.playable === true
    };
    return media;
  }).catch(function () { return null; });
}

// PressPlay-specific metadata hook. The Astro search row carries TMDB fields
// (id, vote_average, original_language, quality, playable) and the player
// templates carry host/label fields. Only observed values are mapped; the
// catalogue 'quality' flag is descriptive metadata, never a stream resolution.
export function enrichMetadata(configArg: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  const label = source.server || source.provider || source.label || source.host;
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

  const resolution = source.height || source.resolution;
  if (resolution !== undefined && resolution !== null && /\d{3,4}/.test(String(resolution))) {
    updated.quality = normalizeQuality(String(resolution));
  }
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (source.expiresIn) updated.expiresIn = String(source.expiresIn);
  if (Number(source.latencyMs) > 0) updated.latency = Math.round(Number(source.latencyMs)) + 'ms';

  const notes: string[] = [];
  if (source.tmdbId) notes.push('TMDB: ' + String(source.tmdbId));
  if (source.kind) notes.push('type: ' + String(source.kind));
  if (source.siteQuality) notes.push('catalogue: ' + String(source.siteQuality));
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
  // TODO: GET /api/player-servers returns only embedding templates
  // (vidnest.pro/movie/<id>, vidsrc.sh/embed/movie/<id>, vidfast.pro/movie/<id>
  // and their tv/<id>/<s>/<e> variants) and /watch/<slug> contains the iframe.
  // None of those hosts returned a direct .m3u8/.mp4 via curl on 2026-11-28;
  // they very likely need a browser. Return [] until real media is observed;
  // never emit an embed URL as a playable stream.
  void media;
  void mediaType;
  void season;
  void episode;
  return Promise.resolve([]);
}

// The /api/player-servers endpoint is documented but deliberately not called:
// its only payload is embeds, which must not be converted into streams.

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
        if (/\/embed\/|\/watch\/|\/movie\/|\/tv\//i.test(stream.url)) continue;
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
