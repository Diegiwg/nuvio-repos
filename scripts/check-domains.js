/**
 * Checa quais dominios da lista FMHY ainda respondem.
 * Uso: node scripts/check-domains.js
 * Resultado: data/reachability.json
 */
'use strict';

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const sites = require(path.join(root, 'data', 'sites.json')).sites;
const hosts = [...new Set(sites.flatMap((site) => site.domains.map((domain) => domain.host)))];

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9'
};

async function check(host) {
  const result = { host, checkedAt: new Date().toISOString() };
  try {
    const response = await fetch('https://' + host + '/', {
      headers: HEADERS,
      signal: AbortSignal.timeout(12000),
      redirect: 'follow'
    });
    result.status = response.status;
    result.finalUrl = response.url;
    result.contentType = response.headers.get('content-type') || '';
    const body = (await response.text()).slice(0, 4000);
    result.cloudflare = /just a moment|cf-browser-verification|checking your browser|ddos-guard|attention required/i.test(body);
    result.alive = response.status < 400 && !result.cloudflare;
  } catch (err) {
    result.alive = false;
    result.error = String(err && err.message ? err.message : err).slice(0, 160);
  }
  return result;
}

async function main() {
  const results = {};
  const queue = hosts.slice();
  const workers = Array.from({ length: 10 }, async () => {
    while (queue.length) {
      const host = queue.shift();
      const result = await check(host);
      results[host] = result;
      console.log((result.alive ? 'UP  ' : 'DOWN') + ' ' + host + ' ' +
        (result.status || '') + (result.cloudflare ? ' [cloudflare]' : '') +
        (result.error ? ' ' + result.error : ''));
    }
  });
  await Promise.all(workers);

  const output = path.join(root, 'data', 'reachability.json');
  fs.writeFileSync(output, JSON.stringify({
    checkedAt: new Date().toISOString(),
    total: hosts.length,
    alive: Object.values(results).filter((result) => result.alive).length,
    hosts: results
  }, null, 2) + '\n');
  console.log('\nResultado salvo em ' + output);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
