/**
 * Extrai os servicos das secoes "Stream Aggregators" e "Dedicated Server" do FMHY
 * para data/sites.json.
 * Uso: node scripts/parse-fmhy.js [/caminho/para/video.html]
 */
'use strict';

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const input = process.argv[2] || path.join(root, 'data', 'fmhy-video.html');

const sections = [
  { id: 'stream-aggregators', name: 'Stream Aggregators', prefix: '' },
  { id: 'dedicated-server', name: 'Dedicated Server', prefix: 'ds-' }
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
  if (start === -1) throw new Error('Secao ' + sectionId + ' nao encontrada');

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

  // A FMHY repete alguns servicos em linhas diferentes: unir dominios.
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
const sites = sections.flatMap((section) =>
  parse(html, section.id, section.prefix, section.name));
const output = path.join(root, 'data', 'sites.json');
fs.writeFileSync(output, JSON.stringify({
  source: 'https://fmhy.net/video#stream-aggregators',
  section: 'Stream Aggregators',
  sections: sections.map((section) => section.name),
  total: sites.length,
  sites
}, null, 2) + '\n');

console.log('Servicos extraidos:', sites.length);
console.log('Dominios:', sites.reduce((sum, site) => sum + site.domains.length, 0));
sections.forEach((section) => {
  const found = sites.filter((site) => site.section === section.name);
  console.log('  ' + section.name + ': ' + found.length + ' servicos, ' +
    found.reduce((sum, site) => sum + site.domains.length, 0) + ' dominios');
});
console.log('Arquivo:', output);
