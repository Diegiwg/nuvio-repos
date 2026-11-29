/**
 * Extracts services from the FMHY "Stream Aggregators", "Dedicated Server",
 * "Anime Streaming", "TV Streaming" and "Multi-Server" sections into data/sites.json.
 * Usage: bun scripts/parse-fmhy.ts [/path/to/video.html]
 */
'use strict';

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const input = process.argv[2] || path.join(root, 'data', 'fmhy-video.html');

const sections = [
  { id: 'stream-aggregators', name: 'Stream Aggregators', prefix: '' },
  { id: 'dedicated-server', name: 'Dedicated Server', prefix: 'ds-' },
  {
    id: 'anime-streaming',
    name: 'Anime Streaming',
    prefix: 'anime-',
    contentLanguage: ['ja', 'en']
  },
  {
    id: 'tv-streaming',
    name: 'TV Streaming',
    prefix: 'tv-',
    contentLanguage: ['en']
  },
  {
    id: 'multi-server',
    name: 'Multi-Server',
    prefix: 'ms-',
    contentLanguage: ['en']
  }
];

function decode(value) {
  return String(value || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function slug(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'site';
}

function parse(html, sectionId, prefix, sectionName) {
  const start = html.indexOf('id="' + sectionId + '"');
  if (start === -1) throw new Error('Section ' + sectionId + ' not found');

  const after = html.slice(start);
  const nextHeading = after.slice(1).match(/id="[a-z0-9-]+"/);
  const end = nextHeading ? 1 + nextHeading.index : after.length;
  const section = after.slice(0, end);
  const listStart = section.indexOf('<ul>');
  const listEnd = section.indexOf('</ul>', listStart);
  const list = section.slice(listStart, listEnd);

  const items = list.split(/<li[^>]*>/).slice(1);
  const excluded = /^(discord\.gg|discord\.com|t\.me|telegram\.me|reddit\.com|github\.com|rentry\.co|fmhy-grading\.pages\.dev|youtube\.com)$/;
  const sites = [];

  items.forEach((item) => {
    const body = item.split('</li>')[0];
    const allLinks = [...body.matchAll(/<a[^>]+href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
    const strongMatch = body.match(/<strong>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    const mainMatch = strongMatch || allLinks[0];
    if (!mainMatch) return;

    const name = decode(mainMatch[2]);
    const links = [...body.matchAll(/<a[^>]+href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
    const domains = [];

    links.forEach((link) => {
      let url;
      try {
        url = new URL(decode(link[1]).replace(/&amp;/g, '&'));
      } catch (err) {
        return;
      }
      const host = url.hostname.replace(/^www\./, '');
      const label = decode(link[2]);
      if (excluded.test(host)) return;
      if (/\b(status|mirror|mirrors)\b/i.test(label)) return;
      if (!domains.some((entry) => entry.host === host)) {
        domains.push({ host, url: url.origin + '/', label: label || 'main' });
      }
    });

    if (!domains.length) return;
    sites.push({
      id: prefix + slug(name),
      section: sectionName,
      name,
      domains,
      features: decode(body).replace(/^[^>]*>/, '').slice(0, 200)
    });
  });

  // FMHY repeats some services on different lines: merge their domains.
  const merged = [];
  sites.forEach((site) => {
    const existing = merged.find((entry) => entry.id === site.id);
    if (!existing) {
      merged.push(site);
      return;
    }
    site.domains.forEach((domain) => {
      if (!existing.domains.some((entry) => entry.host === domain.host)) {
        existing.domains.push(domain);
      }
    });
  });

  return merged;
}

const html = fs.readFileSync(input, 'utf8');
const parsed = sections.flatMap((section) => {
  const found = parse(html, section.id, section.prefix, section.name);
  return section.contentLanguage
    ? found.map((site) => ({ ...site, contentLanguage: section.contentLanguage }))
    : found;
});

// Existing records are authoritative: never rename or drop an id that a
// provider, a status file, or the manifest may already depend on. Sections
// outside FMHY (e.g. Pirataria.link BR) are kept as-is. Only Anime Streaming
// accepts newly discovered ids; Stream Aggregators and Dedicated Server are
// frozen at the ids already registered.
const output = path.join(root, 'data', 'sites.json');
const registry = JSON.parse(fs.readFileSync(output, 'utf8'));
const existingIds = new Set(registry.sites.map((site) => site.id));
const expandable = ['Anime Streaming', 'TV Streaming', 'Multi-Server'];
const added = parsed.filter((site) =>
  expandable.indexOf(site.section) !== -1 && !existingIds.has(site.id));
const sites = registry.sites.concat(added);
const sectionNames = sections.map((section) => section.name)
  .concat(registry.sections.filter((name) => !sections.some((section) => section.name === name)));

fs.writeFileSync(output, JSON.stringify({
  source: registry.source,
  section: registry.section,
  sections: sectionNames,
  total: sites.length,
  sites
}, null, 2) + '\n');

console.log('Services extracted:', parsed.length);
console.log('Domains:', parsed.reduce((sum, site) => sum + site.domains.length, 0));
sections.forEach((section) => {
  const found = parsed.filter((site) => site.section === section.name);
  console.log('  ' + section.name + ': ' + found.length + ' services, ' +
    found.reduce((sum, site) => sum + site.domains.length, 0) + ' domains');
});
console.log('New services registered:', added.length);
console.log('File:', output);
