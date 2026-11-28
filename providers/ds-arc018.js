/**
 * MODELO de provider dedicado para o Nuvio TV.
 *
 * Copie este arquivo para providers/<id>.js e implemente APENAS as duas
 * funcoes marcadas com "ESPECIFICO DO SITE":
 *
 *   findMedia(title, mediaType) -> Promise<{ id, title } | null>
 *       id pode ser URL, slug, session etc. — o que o site usar.
 *
 *   getPlayableStreams(media, mediaType, season, episode)
 *       -> Promise<Array<{ name, title, url, quality, headers?, format? }>>
 *
 * Regras: sem async/await, sem optional chaining, sem spread. O provider
 * sempre resolve com um array (nunca rejeita). Use as helpers abaixo.
 */
(function () {
  'use strict';

  var PROVIDER_ID = 'ds-arc018';
  var PROVIDER_NAME = 'arc018';
  var BASE = 'https://arc018.stream';

  var USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
  var HEADERS = {
    'User-Agent': USER_AGENT,
    'Accept': 'application/json, text/html, */*',
    'Referer': BASE + '/'
  };

  var TMDB_KEYS = [
    '1865f43a0549ae50d7878097d6244770',
    '439c478a771f35c05022f9feabcca01c'
  ];

  function httpRequest(url, options) {
    var opts = options || {};
    if (typeof fetch !== 'function') return Promise.reject(new Error('fetch indisponivel'));
    return fetch(url, {
      method: opts.method || 'GET',
      headers: Object.assign({}, HEADERS, opts.headers || {}),
      body: opts.body
    }).then(function (res) {
      if (res.ok === false || (res.status && res.status >= 400)) {
        throw new Error('HTTP ' + res.status);
      }
      var contentType = res.headers && typeof res.headers.get === 'function' ?
        (res.headers.get('content-type') || '') : '';
      if (contentType.indexOf('json') !== -1 && typeof res.json === 'function') return res.json();
      return typeof res.text === 'function' ? res.text() : Promise.resolve('');
    });
  }

  function httpJson(url, options) {
    return httpRequest(url, options).then(function (data) {
      if (typeof data === 'string') return JSON.parse(data);
      return data;
    });
  }

  function normalizeTitle(value) {
    return String(value || '').toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\b(the|season|movie|part)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normalizeQuality(value) {
    var match = String(value || '').match(/(\d{3,4})/);
    var pixels = match ? parseInt(match[1], 10) : 0;
    if (pixels >= 2160) return '4k';
    if (pixels >= 1080) return '1080p';
    if (pixels >= 720) return '720p';
    if (pixels >= 480) return '480p';
    if (pixels >= 360) return '360p';
    return '1080p';
  }

  function pickByTitle(rows, wanted, getName) {
    var target = normalizeTitle(wanted);
    var best = null;
    var bestScore = 0;
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var name = normalizeTitle(getName ? getName(row) : (row && (row.title || row.name)));
      if (!name) continue;
      var score = name === target ? 100 :
        (name.indexOf(target) === 0 || target.indexOf(name) === 0) ? 75 :
          (name.indexOf(target) !== -1 || target.indexOf(name) !== -1) ? 55 : 0;
      if (score > bestScore) {
        bestScore = score;
        best = row;
      }
    }
    return bestScore >= 50 ? best : null;
  }

  function makeStream(url, quality, label, headers) {
    return {
      id: PROVIDER_ID + ':' + encodeURIComponent(String(url).slice(0, 180)),
      name: PROVIDER_NAME + ' ' + normalizeQuality(quality),
      title: label || (PROVIDER_NAME + ' • ' + normalizeQuality(quality)),
      url: url,
      quality: normalizeQuality(quality),
      format: /\.m3u8/i.test(String(url)) ? 'm3u8' : 'mp4',
      type: /\.m3u8/i.test(String(url)) ? 'm3u8' : 'mp4',
      headers: headers || { 'User-Agent': USER_AGENT, 'Referer': BASE + '/' },
      provider: PROVIDER_ID
    };
  }

  function getMediaTitle(tmdbId, mediaType, userConfig) {
    var id = String(tmdbId || '');
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1;
    if (id.indexOf('tt') === 0) {
      return httpJson('https://v3-cinemeta.strem.io/meta/' +
        (isMovie ? 'movie' : 'series') + '/' + id + '.json')
        .then(function (data) { return (data && data.meta && data.meta.name) || ''; })
        .catch(function () { return ''; });
    }
    if (!/^\d+$/.test(id)) return Promise.resolve(id);
    var keys = userConfig && userConfig.tmdbApiKey ? [userConfig.tmdbApiKey] : TMDB_KEYS;
    var index = 0;
    function next() {
      if (index >= keys.length) return Promise.resolve('');
      var endpoint = isMovie ? 'movie' : 'tv';
      var url = 'https://api.tmdb.org/3/' + endpoint + '/' + id +
        '?api_key=' + keys[index++] + '&language=en-US';
      return httpJson(url)
        .then(function (data) {
          if (!data || data.success === false) return next();
          return (isMovie ? (data.title || data.original_title) :
            (data.name || data.original_name)) || '';
        })
        .catch(function () { return next(); });
    }
    return next();
  }

  // ------------------------------------------------------------------
  // ESPECIFICO DO SITE — implementar no provider copiado deste modelo.
  // ------------------------------------------------------------------
  function decodeEntities(value) {
    return String(value || '')
      .replace(/&quot;/g, '"')
      .replace(/&#0*39;/g, "'")
      .replace(/&amp;/g, '&');
  }

  function originOf(url) {
    var match = String(url || '').match(/^(https?:\/\/[^/]+)/i);
    return match ? match[1] + '/' : BASE + '/';
  }

  function extractM3u8(html) {
    var match = String(html || '').match(
      /file\s*:\s*['"](https?:\/\/[^'"]+\.m3u8[^'"]*)['"]/i);
    return match ? match[1] : '';
  }

  function qualityFromManifest(manifest) {
    var re = /RESOLUTION=(\d+)x(\d+)/g;
    var match;
    var best = 0;
    var text = String(manifest || '');
    while ((match = re.exec(text)) !== null) {
      var height = parseInt(match[2], 10);
      if (height > best) best = height;
    }
    return best ? (best + 'p') : '1080p';
  }

  // Endpoint real: GET /livesearch?q=<titulo> devolve um fragmento HTML com
  // <a href="https://arc018.stream/watch-movie/<slug>/"> e film-name.
  function findMedia(title, mediaType) {
    var wanted = String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
    return httpRequest(BASE + '/livesearch?q=' + encodeURIComponent(title))
      .then(function (html) {
        var text = String(html || '');
        var re = /href="(https?:\/\/[^"]*\/watch-(movie|series)\/[^"]+)"/g;
        var rows = [];
        var seen = {};
        var match;
        while ((match = re.exec(text)) !== null) {
          var url = match[1];
          var kind = match[2] === 'movie' ? 'movie' : 'tv';
          if (kind !== wanted || seen[url]) continue;
          seen[url] = 1;
          var tail = text.slice(match.index, match.index + 1500);
          var nameMatch = tail.match(/class="film-name[^"]*">\s*([^<]+)/);
          var name = nameMatch ? decodeEntities(nameMatch[1]).trim() : '';
          if (name) rows.push({ id: url, title: name, type: kind });
        }
        var found = pickByTitle(rows, title, function (row) { return row.title; });
        return found ? { id: found.id, title: found.title, type: found.type } : null;
      }).catch(function () { return null; });
  }

  function getPlayableStreams(media, mediaType, season, episode) {
    // Cadeia real observada: pagina /watch-movie/<slug>/ tem
    // <section class="player" data-token="...">; POST /ajax/ajax.php com
    // players=<token> (urlencoded) responde [{"name","link"}]; a pagina do
    // embed (ex.: kaembed.net) traz sources:[{file:'...master.m3u8?...'}],
    // cujo manifesto respondeu #EXTM3U com variantes de 720p/480p.
    // TODO: paginas /watch-series/<slug>/ nao expuseram data-token, portanto
    // episodios de TV ainda nao tem player extraido.
    var pageUrl = typeof media === 'string' ? media : (media && media.id);
    if (!pageUrl || !/^https?:\/\//.test(pageUrl)) return Promise.resolve([]);
    return httpRequest(pageUrl).then(function (html) {
      var tokenMatch = String(html || '').match(/data-token="([^"]+)"/);
      if (!tokenMatch || !tokenMatch[1]) return [];
      var options = {
        method: 'POST',
        body: 'players=' + encodeURIComponent(tokenMatch[1]),
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Requested-With': 'XMLHttpRequest',
          'Accept': 'application/json'
        }
      };
      return httpJson(BASE + '/ajax/ajax.php', options).then(function (data) {
        var servers = Array.isArray(data) ? data : [data];
        var chain = Promise.resolve([]);
        for (var i = 0; i < servers.length; i++) {
          (function (server) {
            chain = chain.then(function (acc) {
              if (!server || !server.link) return acc;
              return httpRequest(server.link).then(function (embedHtml) {
                var m3u8 = extractM3u8(embedHtml);
                if (!m3u8) return acc;
                var headers = {
                  'User-Agent': USER_AGENT,
                  'Referer': originOf(server.link)
                };
                var label = (server.name || PROVIDER_NAME) + ' • ' + PROVIDER_NAME;
                return httpRequest(m3u8).then(function (manifest) {
                  acc.push(makeStream(m3u8, qualityFromManifest(manifest), label, headers));
                  return acc;
                }).catch(function () {
                  acc.push(makeStream(m3u8, '1080p', label, headers));
                  return acc;
                });
              }).catch(function () { return acc; });
            });
          })(servers[i]);
        }
        return chain;
      }).catch(function () { return []; });
    }).catch(function () { return []; });
  }

  // ------------------------------------------------------------------
  // Entrada chamada pelo Nuvio — nao alterar.
  // ------------------------------------------------------------------
  function getStreams(tmdbId, mediaType, season, episode, userConfig) {
    return getMediaTitle(tmdbId, mediaType, userConfig).then(function (title) {
      if (!title) throw new Error('titulo indisponivel');
      return findMedia(title, mediaType).then(function (media) {
        if (!media) throw new Error('midia nao encontrada: ' + title);
        return getPlayableStreams(media, mediaType, season, episode);
      });
    }).then(function (streams) {
      var result = Array.isArray(streams) ? streams.filter(function (stream) {
        return stream && stream.url && /^https?:\/\//.test(stream.url);
      }) : [];
      result.forEach(function (stream) {
        stream.provider = PROVIDER_ID;
      });
      console.log('[' + PROVIDER_ID + '] ' + result.length + ' stream(s)');
      return result;
    }).catch(function (err) {
      console.log('[' + PROVIDER_ID + '] ' + (err && err.message ? err.message : String(err)));
      return [];
    });
  }

  var api = {
    getStreams: getStreams,
    _internals: {
      normalizeTitle: normalizeTitle,
      normalizeQuality: normalizeQuality,
      pickByTitle: pickByTitle,
      makeStream: makeStream,
      findMedia: findMedia,
      getPlayableStreams: getPlayableStreams
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof globalThis !== 'undefined') globalThis.getStreams = getStreams;
  if (typeof global !== 'undefined') global.getStreams = getStreams;
})();
