import { Stream, ProviderConfig } from './types';

// Short, non-blocking pre-check of a stream before it is returned to Nuvio.
// Providers with single-use tickets must set allow_pre_fetch to false.

const TIMEOUT_MS = 4500;
const MAX_STREAMS = 4;

interface ProbeResult {
  status: number;
  body: string;
  latency: number;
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

function qualityFromManifest(body: string): string {
  const match = body.match(/RESOLUTION=(\d+)x(\d+)/);
  if (match && match[2]) {
    const height = parseInt(match[2], 10);
    if (height >= 2160) return '4k';
    if (height >= 1080) return '1080p';
    if (height >= 720) return '720p';
    if (height >= 480) return '480p';
  }
  return '';
}

function enrich(stream: Stream, result: ProbeResult): Stream {
  const isHls = result.body.indexOf('#EXTM3U') !== -1;
  const detail = qualityFromManifest(result.body) || stream.quality;
  const server = result.status + ' • ' + result.latency + 'ms';
  return {
    id: stream.id,
    name: stream.name + ' • ' + server,
    title: stream.title + ' • pre-checked (' + result.latency + 'ms)',
    url: stream.url,
    quality: detail,
    format: isHls ? 'm3u8' : stream.format,
    type: isHls ? 'm3u8' : stream.type,
    headers: stream.headers,
    provider: stream.provider,
    latency: result.latency + 'ms'
  };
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
        return enrich(stream, result);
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
