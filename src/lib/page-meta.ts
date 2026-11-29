// Extracts page-level metadata for providers whose detail pages are reachable.
// Useful when the site exposes technical details only in HTML/JSON-LD.

export interface PageMeta {
  title: string;
  description: string;
  poster: string;
  duration: string;
  audio: string[];
  subtitles: string[];
  quality: string;
  size: string;
}

export function parsePageMeta(html: string): PageMeta {
  const result: PageMeta = {
    title: '', description: '', poster: '', duration: '',
    audio: [], subtitles: [], quality: '', size: ''
  };
  if (!html) return result;

  function tag(property: string): string {
    const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp('<meta[^>]+(?:property|name)=["\']' + escaped + '["\'][^>]+content=["\']([^"\']+)', 'i');
    const match = re.exec(html);
    return match ? match[1] : '';
  }

  result.title = tag('og:title') || tag('twitter:title');
  result.description = tag('og:description') || tag('description');
  result.poster = tag('og:image') || tag('twitter:image');

  const audioMatch = /(?:audio|dub(?:bed)?|linguagem)[^:]{0,20}:\s*([A-Za-zÀ-ÿ,/ -]{2,60})/i.exec(html);
  if (audioMatch) result.audio = audioMatch[1].split(/[,/]/).map(function (x: string) { return x.trim(); });

  const subMatch = /(?:subtitles?|legendas)[^:]{0,20}:\s*([A-Za-zÀ-ÿ,/ -]{2,80})/i.exec(html);
  if (subMatch) result.subtitles = subMatch[1].split(/[,/]/).map(function (x: string) { return x.trim(); });

  const durationMatch = /(?:duration|duração)[^:]{0,10}:\s*([0-9]{1,3}\s*(?:min|minutos|h))/i.exec(html);
  if (durationMatch) result.duration = durationMatch[1];

  const qualityMatch = /(2160p|1080p|720p|480p|4K)/i.exec(html);
  if (qualityMatch) result.quality = qualityMatch[1].toLowerCase();

  const sizeMatch = /([0-9]+(?:\.[0-9]+)?\s*(?:GB|MB))/i.exec(html);
  if (sizeMatch) result.size = sizeMatch[1];

  const jsonLd = /<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (jsonLd) {
    try {
      const data = JSON.parse(jsonLd[1]);
      if (data && data.name && !result.title) result.title = data.name;
      if (data && data.description && !result.description) result.description = data.description;
      if (data && data.image && !result.poster) {
        result.poster = typeof data.image === 'string' ? data.image : (data.image.url || '');
      }
      if (data && data.duration && !result.duration) result.duration = String(data.duration);
    } catch (err) {
      // Ignore malformed JSON-LD.
    }
  }

  return result;
}
