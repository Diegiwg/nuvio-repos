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

  var PROVIDER_ID = 'ds-abibli';
  var PROVIDER_NAME = 'Abibli';
  var BASE = 'https://abibli.com';
  var AUTH = 'https://s5v.lazyrocket.space';

  function decodeEntities(value) {
    return String(value || '')
      .replace(/&quot;/g, '"')
      .replace(/&#0?39;/g, "'")
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>');
  }

  function inertiaPage(html) {
    var text = String(html || '');
    var marker = 'data-page="';
    var start = text.indexOf(marker);
    if (start < 0) return null;
    start += marker.length;
    var end = text.indexOf('"', start);
    if (end < 0) return null;
    try { return JSON.parse(decodeEntities(text.slice(start, end))); } catch (e) { return null; }
  }

  function addStream(streams, url, quality, label, headers, format) {
    if (!url || !/^https?:\/\//.test(String(url))) return;
    for (var i = 0; i < streams.length; i++) {
      if (streams[i].url === url) return;
    }
    var stream = makeStream(url, quality, label, headers);
    if (format) { stream.format = format; stream.type = format; }
    streams.push(stream);
  }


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
  function findMedia(title, mediaType) {
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1;
    var url = BASE + '/search/suggest?q=' + encodeURIComponent(String(title || ''));
    return httpJson(url, { headers: {
      'X-Requested-With': 'XMLHttpRequest',
      'Referer': BASE + '/'
    } }).then(function (data) {
      var rows = (data && data.items) || [];
      var wanted = isMovie ? '/movie/' : '/series/';
      var matches = rows.filter(function (row) {
        return row && row.href && String(row.href).indexOf(wanted) !== -1;
      });
      if (!matches.length) matches = rows;
      var best = pickByTitle(matches, title, function (row) { return row.title; });
      if (!best || !best.href) return null;
      return {
        id: String(best.href),
        title: best.title || String(title),
        year: String((best.subtitle || '').slice(0, 4)),
        type: isMovie ? 'movie' : 'tv'
      };
    }).catch(function () { return null; });
  }

  function getPlayableStreams(media, mediaType, season, episode) {
    var pageUrl = /^https?:\/\//.test(String(media.id)) ? String(media.id) :
      BASE + (String(media.id).charAt(0) === '/' ? '' : '/') + String(media.id);
    return httpRequest(pageUrl).then(function (html) {
      var match = String(html).match(/streamPlayer\.play\('([^']+)'/);
      if (!match || !match[1]) return [];
      var playerUrl = match[1].replace(/\\\//g, '/');
      var id = playerUrl.match(/#([A-Za-z0-9]{6})/);
      if (!id) return [];
      var client = 'abibli' + String(Date.now()) + String(Math.floor(Math.random() * 1000000));
      var options = {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'X-S5V-Client': client,
          'Origin': 'https://rov.funnyotter.xyz',
          'Referer': 'https://rov.funnyotter.xyz/'
        },
        body: JSON.stringify({ video: id[1], client: client })
      };
      return httpJson(AUTH + '/mQ7x2P', options).then(function (auth) {
        if (!auth || !auth.playlist) return [];
        var playlistUrl = /^https?:\/\//.test(auth.playlist) ? auth.playlist : AUTH + auth.playlist;
        var headers = {
          'User-Agent': USER_AGENT,
          'Origin': 'https://rov.funnyotter.xyz',
          'Referer': 'https://rov.funnyotter.xyz/',
          'X-S5V-Client': client
        };
        return httpRequest(playlistUrl, { headers: headers }).then(function (text) {
          var streams = [];
          var body = String(text || '');
          if (body.indexOf('#EXTM3U') === 0) {
            addStream(streams, playlistUrl, '1080p',
              media.title + ' • Abibli HLS', headers);
          }
          var lines = body.split(/\r?\n/);
          var quality = '1080p';
          for (var i = 0; i < lines.length; i++) {
            var resolution = lines[i].match(/RESOLUTION=(\d+)x(\d+)/);
            if (resolution) quality = resolution[2] + 'p';
            var next = lines[i + 1];
            if (next && /^https?:\/\//.test(next)) {
              addStream(streams, next, quality,
                media.title + ' • Abibli ' + quality, headers);
            }
          }
          return streams;
        }).catch(function () { return []; });
      });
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
