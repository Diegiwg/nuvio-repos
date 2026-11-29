import { Stream, ProviderConfig } from './types';
import { formatName } from './stream';

// Short pre-flight check + HLS metadata extraction.
// Only runs when the provider sets allow_pre_fetch to true.

const TIMEOUT_MS = 4500;
const MAX_STREAMS = 4;

interface ProbeResult {
  status: number;
  body: string;
  latency: number;
}

interface ManifestInfo {
  quality: string;
  audio: string[];
  subtitles: string[];
  bitrate: string;
  codec: string;
  hdr: boolean;
  encrypted: boolean;
}

function probe(url: string, headers: { [key: string]: string }): Promise<ProbeResult | null> {
  if (typeof fetch !== 'function') return Promise.resolve(null);
  const start = Date.now();
  return fetch(url, { headers: headers || {} }).then(function (res: any) {
    if (res.ok === false || (res.status && res.status >= 400)) {
      throw new Error('HTTP ' + res.status);
    }
    return res.text().then(function (body: string) {
      return { status: res.status, body: body, latency: Date.now() - start };
    });
  });
}

function attr(line: string, key: string): string {
  const quoted = new RegExp(key + '="([^"]*)"').exec(line);
  if (quoted && quoted[1]) return quoted[1];
  const plain = new RegExp(key + "=([^,^\\s]+)").exec(line);
  return plain && plain[1] ? plain[1] : '';
}

function qualityFromResolution(resolution: string): string {
  const match = String(resolution || '').match(/(\d+)x(\d+)/);
  if (!match) return '';
  const height = parseInt(match[2], 10);
  if (height >= 2160) return '4k';
  if (height >= 1080) return '1080p';
  if (height >= 720) return '720p';
  if (height >= 480) return '480p';
  return '';
}

function parseManifest(body: string): ManifestInfo {
  const audio: string[] = [];
  const subtitles: string[] = [];
  const mediaRegex = /#EXT-X-MEDIA:([^\n]+)/g;
  let match: RegExpExecArray | null;
  while ((match = mediaRegex.exec(body)) !== null) {
    const line = match[1];
    const type = attr(line, 'TYPE');
    const label = attr(line, 'NAME');
    const language = attr(line, 'LANGUAGE');
    const value = language && language !== 'und' ? language : (label || type);
    if (!value) continue;
    if (type === 'AUDIO' && audio.indexOf(value) === -1) audio.push(value);
    if (type === 'SUBTITLES' && subtitles.indexOf(value) === -1) subtitles.push(value);
  }

  let bandwidth = 0;
  let resolution = '';
  let codec = '';
  let bestHeight = 0;
  const variants = /#EXT-X-STREAM-INF:([^\n]+)/g;
  let streamMatch: RegExpExecArray | null;
  while ((streamMatch = variants.exec(body)) !== null) {
    const line = streamMatch[1];
    const currentResolution = attr(line, 'RESOLUTION');
    const heightMatch = /(\d+)x(\d+)/.exec(currentResolution);
    const height = heightMatch ? parseInt(heightMatch[2], 10) : 0;
    const currentBandwidth = parseInt(attr(line, 'BANDWIDTH') || '0', 10);
    if (height > bestHeight || (height === bestHeight && currentBandwidth > bandwidth)) {
      bestHeight = height;
      bandwidth = currentBandwidth;
      resolution = currentResolution;
      codec = attr(line, 'CODECS');
    }
  }

  return {
    quality: qualityFromResolution(resolution),
    audio: audio,
    subtitles: subtitles,
    bitrate: bandwidth > 0 ? (bandwidth / 1000000).toFixed(1) + 'Mbps' : '',
    codec: codec ? codec.split(',')[0] : '',
    hdr: /dvh1|dvhe|hvc1|hev1/.test(codec),
    encrypted: /#EXT-X-KEY:METHOD=AES-128/.test(body)
  };
}

function enrich(stream: Stream, result: ProbeResult, config: ProviderConfig): Stream {
  const info = parseManifest(result.body);
  const updated = Object.assign({}, stream) as Stream;
  updated.quality = info.quality || stream.quality;
  updated.latency = result.latency + 'ms';
  if (info.audio.length) updated.audioLanguages = info.audio;
  if (info.subtitles.length) updated.subtitleLanguages = info.subtitles;
  if (info.bitrate) updated.bitrate = info.bitrate;
  if (info.codec) updated.codec = info.codec;
  if (info.hdr) updated.hdr = 'HDR/DV';
  updated.encrypted = info.encrypted;
  updated.description = (stream.description || '') + ' — pre-flight OK (' + result.latency + 'ms)';
  updated.name = formatName(config, updated);
  return updated;
}

export function preflightStreams(streams: Stream[], config: ProviderConfig): Promise<Stream[]> {
  if (!config || config.allow_pre_fetch !== true || !Array.isArray(streams)) {
    return Promise.resolve(streams || []);
  }
  const selected = streams.slice(0, MAX_STREAMS);
  const tasks = selected.map(function (stream: Stream) {
    return probe(stream.url, stream.headers)
      .then(function (result: ProbeResult | null) {
        if (!result || result.body.indexOf('#EXTM3U') === -1) return null;
        if (/disable (?:it |your )?(?:cloudflare )?(?:warp )?vpn|please disable|vpn detected|proxy detected|use classroom\.best/i.test(result.body)) {
          return null;
        }
        return enrich(stream, result, config);
      })
      .catch(function () { return null; });
  });

  return Promise.all(tasks).then(function (results: Array<Stream | null>) {
    const checked: Stream[] = [];
    results.forEach(function (item: Stream | null) {
      if (item) checked.push(item);
    });
    return checked.length ? checked : streams;
  });
}
