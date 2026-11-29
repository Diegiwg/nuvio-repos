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

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, max - 1) + '…';
}

export function formatName(config: ProviderConfig, stream: Stream): string {
  const parts: string[] = [config.name + ' ' + stream.quality];
  if (stream.server) parts.push('🧩 ' + stream.server);
  if (stream.audioLanguages && stream.audioLanguages.length) {
    parts.push('🔊 ' + stream.audioLanguages.slice(0, 3).join('/'));
  }
  if (stream.subtitleLanguages && stream.subtitleLanguages.length) {
    parts.push('💬 ' + stream.subtitleLanguages.slice(0, 4).join('/'));
  } else if (stream.subtitles && stream.subtitles.length) {
    parts.push('💬 ' + stream.subtitles.length);
  }
  if (stream.bitrate) parts.push('📶 ' + stream.bitrate);
  if (stream.codec) parts.push('🎞 ' + stream.codec);
  if (stream.hdr) parts.push('✨ ' + stream.hdr);
  if (stream.expiresIn) parts.push('⏳ ' + stream.expiresIn);
  if (stream.encrypted) parts.push('🔒 AES');
  if (stream.latency) parts.push('✅ ' + stream.latency);

  if (config.nameStyle === 'rich') return truncate(parts.join(' • '), 170);
  return truncate(parts.slice(0, 5).join(' • '), 130);
}

export function applySourceInfo(
  config: ProviderConfig,
  stream: Stream,
  source: any
): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;

  const audio = source.audioLanguages || source.audio || source.lang || source.language;
  if (audio) {
    updated.audioLanguages = Array.isArray(audio) ? audio : [String(audio)];
  }

  const captions = source.subtitleLanguages || source.subtitles || source.captions || source.subs;
  if (captions) {
    if (Array.isArray(captions) && captions.length && typeof captions[0] === 'string') {
      updated.subtitleLanguages = captions;
    } else if (Array.isArray(captions) && !updated.subtitleLanguages) {
      updated.subtitleLanguages = captions.map(function (item: any) {
        return item && (item.label || item.lang || item.language) || 'sub';
      });
    }
  }

  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.hdr || source.dolby) updated.hdr = String(source.hdr || source.dolby);
  if (source.encrypted) updated.encrypted = true;
  if (source.fansub || source.server || source.provider) {
    updated.server = String(source.fansub || source.server || source.provider);
  }
  if (source.quality || source.resolution) {
    updated.quality = normalizeQuality(String(source.quality || source.resolution));
  }

  updated.name = formatName(config, updated);
  return updated;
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

  const finalSubs = subtitles || [];
  const stream: Stream = {
    id: config.id + ':' + encodeURIComponent(String(url).slice(0, 180)),
    name: config.name + ' ' + q,
    server: source || '',
    title: label,
    description: description,
    url: url,
    quality: q,
    format: /\.m3u8/i.test(String(url)) ? 'm3u8' : 'mp4',
    type: /\.m3u8/i.test(String(url)) ? 'm3u8' : 'mp4',
    headers: headers || {},
    provider: config.id,
    subtitles: finalSubs,
    poster: media.poster || '',
    year: media.year || '',
    overview: overview,
    genres: media.genres || [],
    rating: media.rating || null,
    runtime: media.runtime || null,
    cast: media.cast || []
  };
  stream.name = formatName(config, stream);
  return stream;
}
