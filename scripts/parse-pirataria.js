/**
 * Adiciona os sites de streaming da pagina BR (pirataria.link/filmes-tv) ao
 * registro. Apenas as secoes Dublados, Legendados e TV entram; torrent,
 * legendas, Telegram e apps ficam de fora. Dominios ja presentes no registro
 * sao ignorados para nao duplicar providers.
 *
 * Uso: node scripts/parse-pirataria.js [/caminho/para/filmes-tv.html]
 */
'use strict';

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const input = process.argv[2] || path.join(root, 'data', 'filmes-tv.html');
const registryFile = path.join(root, 'data', 'sites.json');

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

const SECTIONS = ['🗣-dublados', '🆎-legendados', '📺️-tv'];
const EXCLUDED_HOSTS = /^(urlvoid\.com|www\.urlvoid\.com|reddit\.com|redlib\.[^/]+|lemmy\.[^/]+|t\.me|telegram\.me|github\.com|pirataria\.link)$/i;
const EXCLUDED_LABELS = /^(api|resultados de segurança da url|aqui|subreddit|post importante)$/i;

function parse(html) {
  const sites = [];

  SECTIONS.forEach((id) => {
    const start = html.indexOf('id="' + id + '"');
    if (start === -1) return;
    const nextHeading = html.indexOf('<h2 ', start + 1);
    const section = html.slice(start, nextHeading === -1 ? html.length : nextHeading);
    const blocks = section.split(/<h3\s/).slice(1);

    blocks.forEach((block) => {
      const title = block.split('</h3>')[0];
      const links = [...block.matchAll(/<a[^>]+href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
      if (!links.length) return;

      let name = '';
      for (let i = 0; i < links.length; i++) {
        const label = decode(links[i][2]);
        if (label && !EXCLUDED_LABELS.test(label) && !/^\d+$/.test(label)) {
          name = label;
          break;
        }
      }
      if (!name) return;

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
        if (EXCLUDED_HOSTS.test(host) || EXCLUDED_LABELS.test(label)) return;
        if (!domains.some((item) => item.host === host)) {
          domains.push({ host, url: url.origin + '/', label: label || 'main' });
        }
      });
      if (!domains.length) return;
      sites.push({ id: 'br-' + slug(name), name, domains, section: 'Pirataria.link BR', contentLanguage: ['pt-BR'] });
    });
  });

  const merged = [];
  sites.forEach((site) => {
    const existing = merged.find((entry) => entry.id === site.id);
    if (!existing) {
      merged.push(site);
      return;
    }
    site.domains.forEach((domain) => {
      if (!existing.domains.some((item) => item.host === domain.host)) existing.domains.push(domain);
    });
  });
  return merged;
}

const html = fs.readFileSync(input, 'utf8');
const registry = JSON.parse(fs.readFileSync(registryFile, 'utf8'));
const knownHosts = new Set(registry.sites.flatMap((site) => site.domains.map((domain) => domain.host)));
const found = parse(html);
const added = [];
const duplicates = [];

found.forEach((site) => {
  const fresh = site.domains.filter((domain) => !knownHosts.has(domain.host));
  if (!fresh.length) {
    duplicates.push(site.name);
    return;
  }
  site.domains.forEach((domain) => knownHosts.add(domain.host));
  registry.sites.push(site);
  added.push(site);
});

registry.sections = [...new Set(registry.sites.map((site) => site.section).filter(Boolean))];
registry.total = registry.sites.length;
fs.writeFileSync(registryFile, JSON.stringify(registry, null, 2) + '\n');

console.log('BR sites adicionados: ' + added.length);
console.log('Dominios duplicados (ignorados): ' + duplicates.length);
console.log('Ids: ' + added.map((site) => site.id).join(', '));
console.log('Total de sites no registro: ' + registry.total);
