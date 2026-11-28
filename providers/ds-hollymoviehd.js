/**
 * Provider dedicado para o Nuvio TV — HollyMovieHD (redes YESHD/NovaMovies).
 *
 * Contrato: getStreams(tmdbId, mediaType, season, episode, userConfig).
 * Sem async/await, optional chaining ou spread (Hermes-compatible).
 */
// Validacao final 2026-11-28: node --check e teste funcional concluidos.
(function () {
  'use strict';

  var PROVIDER_ID = 'ds-hollymoviehd';
  var PROVIDER_NAME = 'HollyMovieHD';
  // hollymoviehd.cc responde 403 Cloudflare; os espelhos abaixo foram validados.
  var BASE = 'https://yeshd.net';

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
  // ESPECIFICO DO SITE
  // ------------------------------------------------------------------

  function extractAttr(html, attr) {
    var m = String(html || '').match(new RegExp(attr + '="([^"]+)"', 'i'));
    return m ? m[1] : '';
  }

  function extractInputValue(html, id) {
    var m = String(html || '').match(new RegExp('id="' + id + '"\\s+value="([^"]+)"', 'i'));
    if (!m) m = String(html || '').match(new RegExp('value="([^"]+)"[^>]*id="' + id + '"', 'i'));
    return m ? m[1] : '';
  }

  function resolveUrl(url, base) {
    var value = String(url || '');
    if (/^https?:\/\//i.test(value)) return value;
    var origin = String(base || '').match(/^(https?:\/\/[^/]+)/i);
    if (value.indexOf('/') === 0) return (origin ? origin[1] : '') + value;
    return String(base || '').replace(/\/[^/]*$/, '/') + value;
  }

  function postForm(url, params, headers) {
    var body = '';
    for (var key in params) {
      if (Object.prototype.hasOwnProperty.call(params, key)) {
        body += (body ? '&' : '') + encodeURIComponent(key) + '=' +
          encodeURIComponent(params[key] == null ? '' : params[key]);
      }
    }
    var opts = {
      method: 'POST',
      body: body,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }
    };
    if (headers) {
      for (var name in headers) {
        if (Object.prototype.hasOwnProperty.call(headers, name)) opts.headers[name] = headers[name];
      }
    }
    return httpRequest(url, opts).then(function (data) {
      if (typeof data === 'string' && /^\s*[\[{]/.test(data)) {
        try { return JSON.parse(data); } catch (err) { return data; }
      }
      return data;
    });
  }

  function series(items, fn, initial) {
    var index = 0;
    function next(acc) {
      if (index >= items.length) return Promise.resolve(acc);
      var item = items[index++];
      return Promise.resolve().then(function () { return fn(item, acc); }).then(next);
    }
    return next(initial);
  }

  // Busca real observada: GET /wp-json/wp/v2/search?search=Inception&per_page=5
  // -> [{"id":6482,"title":"Inception (2010)","url":"https://yeshd.net/inception-2010",...}]
  function findMedia(title, mediaType) {
    var url = BASE + '/wp-json/wp/v2/search?search=' + encodeURIComponent(title) + '&per_page=10';
    return httpJson(url).then(function (rows) {
      if (!Array.isArray(rows)) return null;
      var picked = pickByTitle(rows, title, function (row) { return row && row.title; });
      if (!picked || !picked.url) return null;
      var clean = String(picked.title || '').replace(/\s*\([12]\d{3}\)\s*$/, '').trim();
      return {
        id: picked.id,
        title: clean || title,
        url: picked.url,
        type: picked.subtype
      };
    }).catch(function (err) {
      console.log('[' + PROVIDER_ID + '] busca falhou: ' + (err && err.message ? err.message : String(err)));
      return null;
    });
  }

  // Player real observado em /wp-content/themes/Hollymoviehd/assets/js/theme.script.min.js:
  // POST /wp-admin/admin-ajax.php action=ajax_getlinkstream com streamkey/nonce
  // do div#player2 da pagina do titulo -> {"servers_iframe":{"streamsvr":"https://goodstream.cc/embed/..."},"mq":[...]}
  // Cada embed goodstream.cc expoe POST /embed/<id>?e=<token> com csrf_token ->
  // {"sources":[{"file":"/streamsvr/<id>/0-26?e=...","type":"hls"},...]}
  function getPlayableStreams(media, mediaType, season, episode) {
    if (!media || !media.url) return Promise.resolve([]);
    var detailUrl = media.url;
    return httpRequest(detailUrl).then(function (html) {
      var streamkey = extractAttr(html, 'data-streamkey');
      var nonce = extractAttr(html, 'data-wpnonce');
      if (!streamkey || !nonce) return [];
      var params = {
        action: 'ajax_getlinkstream',
        streamkey: streamkey,
        nonce: nonce,
        imdbid: extractAttr(html, 'data-imdbid'),
        tmdbid: extractAttr(html, 'data-tmdbid')
      };
      return postForm(BASE + '/wp-admin/admin-ajax.php', params, {
        'Referer': detailUrl
      }).then(function (res) {
        if (!res || typeof res !== 'object' || !res.servers_iframe) return [];
        var embeds = [];
        var name;
        for (name in res.servers_iframe) {
          if (Object.prototype.hasOwnProperty.call(res.servers_iframe, name)) {
            embeds.push(res.servers_iframe[name]);
          }
        }
        if (res.mq && res.mq.length) {
          var qualityHint = String(res.mq[0].title || '');
          for (var i = 0; i < res.mq.length && embeds.length < 4; i++) {
            var extra = res.mq[i].servers_iframe || {};
            for (name in extra) {
              if (Object.prototype.hasOwnProperty.call(extra, name) && embeds.length < 4) {
                embeds.push(extra[name]);
              }
            }
          }
          if (!embeds.length) return [];
          return resolveEmbeds(embeds, [], qualityHint);
        }
        return resolveEmbeds(embeds, [], '');
      });
    }).catch(function (err) {
      console.log('[' + PROVIDER_ID + '] player falhou: ' + (err && err.message ? err.message : String(err)));
      return [];
    });
  }

  function resolveEmbeds(embeds, acc, qualityHint) {
    return series(embeds.slice(0, 4), function (embedUrl, found) {
      var url = resolveUrl(embedUrl, BASE);
      if (!/^https?:\/\//.test(url)) return found;
      return httpRequest(url, { headers: { 'Referer': BASE + '/' } }).then(function (html) {
        var token = extractInputValue(html, 'csrf_token');
        if (!token) return found;
        return postForm(url, { csrf_token: token }, { 'Referer': url }).then(function (data) {
          var sources = (data && data.sources) || [];
          for (var i = 0; i < sources.length && i < 2; i++) {
            var file = resolveUrl(sources[i].file, url);
            if (!/^https?:\/\//.test(file)) continue;
            var label = sources[i].label || qualityHint || 'HLS';
            var stream = makeStream(file, qualityHint || label,
              (PROVIDER_NAME + ' • ' + label), {
                'User-Agent': USER_AGENT,
                'Referer': url
              });
            if (sources[i].type === 'hls' || /m3u8/.test(file)) {
              stream.format = 'm3u8';
              stream.type = 'm3u8';
            }
            found.push(stream);
          }
          return found;
        });
      }).catch(function () { return found; });
    }, acc);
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
