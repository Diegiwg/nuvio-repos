import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { request } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// Miruro: TypeScript source, bundled to build/providers/anime-miruro.js.
// Real endpoints observed 2026-11-29 with a desktop User-Agent:
//   - GET /search?q=<title> -> SSR HTML with /info/<id>/<slug> links and alt titles.
//   - GET /watch/<id>/<slug>?ep=<n> -> SSR HTML (SvelteKit hydration) whose
//     sourcesData contains direct HLS URLs with per-server headers.
//   - The hls.krussdomi.com/master.m3u8 URL from that page returned HTTP 200
//     with an #EXTM3U playlist when requested with Referer https://krussdomi.com/.
// Search rows and player data are read from the site's own HTML; embeds and
// obfuscated links are never returned as streams. Ephemeral CDN URLs mean
// allow_pre_fetch stays false.

export const config: ProviderConfig = {
  id: 'anime-miruro',
  name: 'Miruro',
  base: 'https://miruro.cx',
  supportedTypes: ['anime'],
  contentLanguage: ['ja', 'en'],
  formats: ['m3u8'],
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const HEADERS: { [key: string]: string } = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml, */*',
  'Referer': config.base + '/'
};

interface MiruroMedia extends Media {
  slug?: string;
}

interface SearchRow {
  id: string;
  slug: string;
  title: string;
  poster: string;
}

function lastField(text: string, pattern: RegExp, from: number): string {
  const before = text.slice(0, from);
  const global = new RegExp(pattern.source, 'g');
  let match: RegExpExecArray | null;
  let value = '';
  while ((match = global.exec(before)) !== null) {
    if (match[1]) value = String(match[1]);
  }
  return value;
}

function headerObject(text: string, from: number): { [key: string]: string } {
  const before = text.slice(Math.max(0, from - 1400), from);
  const start = before.lastIndexOf('headers:{');
  const out: { [key: string]: string } = {};
  if (start !== -1) {
    const end = before.indexOf('}', start);
    if (end !== -1) {
      const body = before.slice(start + 9, end);
      const re = /([A-Za-z-]+):"([^"]*)"/g;
      let match: RegExpExecArray | null;
      while ((match = re.exec(body)) !== null) out[match[1]] = match[2];
    }
  }
  out['User-Agent'] = HEADERS['User-Agent'];
  if (!out['Referer']) out['Referer'] = config.base + '/';
  return out;
}

function qualityOf(url: string, text: string, from: number): string {
  const resolution = lastField(text.slice(0, from + 200), /resolution:"([^"]+)"/, from + 200);
  const quality = lastField(text.slice(0, from + 200), /quality:"([^"]+)"/, from + 200);
  const explicit = resolution || quality;
  if (explicit) return normalizeQuality(explicit);
  return normalizeQuality(url);
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  void mediaType; void userConfig;
  const query = String(title || '');
  const url = config.base + '/search?q=' + encodeURIComponent(query);
  return request(url, {}, HEADERS).then(function (html: any) {
    const text = typeof html === 'string' ? html : '';
    const re = /href="\/info\/([A-Za-z0-9_-]+)\/([^"]+)"[\s\S]{0,600}?alt="([^"]+)"/g;
    const rows: SearchRow[] = [];
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      const block = text.slice(match.index, match.index + 700);
      const poster = /src="(https:\/\/[^"]+\.(?:jpg|jpeg|png|webp))"/i.exec(block);
      rows.push({
        id: match[1],
        slug: match[2],
        title: match[3],
        poster: poster ? poster[1] : ''
      });
    }
    const pick = pickByTitle(rows, query, function (row: SearchRow) { return row.title; });
    if (!pick || !pick.id) return null;
    const media: MiruroMedia = {
      id: pick.id,
      slug: pick.slug,
      title: pick.title,
      year: null,
      overview: '',
      poster: pick.poster,
      backdrop: '',
      rating: null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: [],
      source: pick.slug
    };
    return media;
  }).catch(function () { return null; });
}

// Miruro-specific metadata hook. The hydration payload exposes provider
// (sun/bee/hop/...), server, track (sub/dub/ssub) and per-server headers for
// each source; all of that is folded into the name via formatName().
export function enrichMetadata(config: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;
  const label = source.server || source.fansub || source.provider;
  if (label) updated.server = String(label);
  let audio: string[] = [];
  if (source.audioLanguages || source.audio) {
    const raw = source.audioLanguages || source.audio;
    audio = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (audio.length) {
    updated.audioLanguages = audio;
    updated.audio = audio[0];
  }
  let subtitles: string[] = [];
  if (Array.isArray(source.subtitleLanguages) && source.subtitleLanguages.length) {
    subtitles = source.subtitleLanguages;
  }
  if (subtitles.length) updated.subtitleLanguages = subtitles;
  if (source.quality || source.resolution) {
    updated.quality = normalizeQuality(String(source.quality || source.resolution));
  }
  if (source.codec) updated.codec = String(source.codec);
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  updated.name = formatName(config, updated);
  return updated;
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  void mediaType; void season;
  if (!media || !media.id) return Promise.resolve([]);
  const slug = (media as MiruroMedia).slug || String(media.source || '');
  const ep = parseInt(String(episode), 10) || 1;
  const url = config.base + '/watch/' + encodeURIComponent(String(media.id)) + '/' +
    encodeURIComponent(slug) + '?ep=' + ep;
  return request(url, {}, HEADERS).then(function (html: any) {
    const text = typeof html === 'string' ? html : '';
    const re = /url:"(https?:[^"\\ ]+\.m3u8[^"\\ ]*)"/g;
    const streams: Stream[] = [];
    const seen: string[] = [];
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      const streamUrl = match[1].replace(/\\\//g, '/').replace(/&amp;/g, '&');
      if (seen.indexOf(streamUrl) !== -1) continue;
      seen.push(streamUrl);
      const headers = headerObject(text, match.index);
      const provider = lastField(text, /provider:"([^"]+)"/, match.index);
      const server = lastField(text, /server:"([^"]+)"/, match.index);
      const track = lastField(text, /track:"([^"]+)"/, match.index);
      const source = {
        provider: provider || 'Miruro',
        server: server || provider || 'Miruro',
        quality: qualityOf(streamUrl, text, match.index),
        audio: track ? [track === 'dub' ? 'English dub' : track === 'ssub' ? 'English soft-sub' : track] : []
      };
      const stream = makeStream(config, streamUrl, source.quality, source.server, headers, media);
      streams.push(enrichMetadata(config, applySourceInfo(config, stream, source), source));
      if (streams.length >= 12) break;
    }
    return streams;
  }).catch(function () { return [] as Stream[]; });
}

export function getStreams(
  tmdbId: string,
  mediaType: string,
  season: number,
  episode: number,
  userConfig?: any
): Promise<Stream[]> {
  return findMedia(String(tmdbId || ''), mediaType, userConfig).then(function (media: Media | null) {
    if (!media) return [] as Stream[];
    return getPlayableStreams(media, mediaType, season, episode);
  }).then(function (streams: Stream[]) { return preflightStreams(streams, config); })
    .then(function (streams: Stream[]) {
      const result: Stream[] = [];
      for (let i = 0; i < streams.length; i++) {
        if (streams[i] && /^https?:\/\//.test(streams[i].url)) result.push(streams[i]);
      }
      console.log('[' + config.id + '] ' + result.length + ' stream(s)');
      return result;
    })
    .catch(function (err: any) {
      console.log('[' + config.id + '] ' + (err && err.message ? err.message : String(err)));
      return [] as Stream[];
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
