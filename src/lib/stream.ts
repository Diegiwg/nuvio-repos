import { Media, ProviderConfig, Stream } from './types';
import { normalizeQuality } from './matching';

function join(list: string[], limit: number): string {
  if (!list || !list.length) return '';
  return list.slice(0, limit).join(', ');
}

export function describe(media: Media, source: string, quality: string): string {
  const parts: string[] = [];
  parts.push(media.title || 'Unknown');
  if (media.year) parts.push('(' + media.year + ')');
  parts.push('• ' + quality);
  if (source) parts.push('• ' + source);
  if (media.rating) parts.push('★ ' + media.rating);
  if (media.runtime) parts.push(media.runtime + 'min');
  if (media.genres && media.genres.length) parts.push('• ' + join(media.genres, 3));
  if (media.cast && media.cast.length) parts.push('• ' + join(media.cast, 3));
  return parts.join(' ');
}

export function makeStream(
  config: ProviderConfig,
  url: string,
  quality: string,
  source: string,
  headers: { [key: string]: string },
  media: Media,
  subtitles?: any[]
): Stream {
  const q = normalizeQuality(quality);
  const label = describe(media, source || config.name, q);
  const overview = media.overview ? String(media.overview).slice(0, 300) : '';
  const description = [label, overview, media.poster ? 'Poster: ' + media.poster : '']
    .filter(function (part: string) { return !!part; }).join(' — ');

  return {
    id: config.id + ':' + encodeURIComponent(String(url).slice(0, 180)),
    name: config.name + ' ' + q + (source ? ' • ' + source : ''),
    title: label,
    description: description,
    url: url,
    quality: q,
    format: /\.m3u8/i.test(String(url)) ? 'm3u8' : 'mp4',
    type: /\.m3u8/i.test(String(url)) ? 'm3u8' : 'mp4',
    headers: headers || {},
    provider: config.id,
    subtitles: subtitles || [],
    poster: media.poster || '',
    year: media.year || '',
    overview: overview,
    genres: media.genres || [],
    rating: media.rating || null,
    runtime: media.runtime || null,
    cast: media.cast || []
  };
}
