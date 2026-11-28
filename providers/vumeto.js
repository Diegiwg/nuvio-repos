/**
 * Provider dedicado para o Nuvio TV — Vumeto (vumeto.live).
 *
 * Endpoints reais observados respondendo dados:
 *   GET https://vumeto.live/api/search?q=<titulo>            -> {items:[...]}
 *   GET https://player.vumeto.live/embed/movie/<id>          -> HTML com
 *       <meta name="vumeto-session" content="..."> e providers
 *   GET https://player.vumeto.live/_player/resolve?type=movie&id=<id>&provider=stream-library
 *       (header X-Vumeto-Session) -> {sources:[{url,label,quality,...}]}
 * Tambem suporta type=tv com season/episode.
 */
(function () {
  'use strict';

  var PROVIDER_ID = 'vumeto';
  var PROVIDER_NAME = 'Vumeto';
  var BASE = 'https://vumeto.live';
  var PLAYER = 'https://player.vumeto.live';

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

  var PROVIDERS = ['stream-library', 'cinelite-vault', 'play4u'];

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
  function findMedia(title, mediaType) {
    var wantMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1;
    return httpJson(BASE + '/api/search?q=' + encodeURIComponent(title)).then(function (data) {
      var rows = (data && data.items) || [];
      var filtered = [];
      for (var i = 0; i < rows.length; i++) {
        var row = rows[i];
        var isMovie = row && (row.type === 'movie' || row.kind === 'movies');
        if (wantMovie ? isMovie : !isMovie) filtered.push(row);
      }
      var best = pickByTitle(filtered, title, function (row) {
        return (row && (row.title || row.originalTitle)) || '';
      });
      if (!best) return null;
      return {
        id: best.id,
        title: best.title || best.originalTitle || title,
        type: best.type || (wantMovie ? 'movie' : 'tv')
      };
    }).catch(function () { return null; });
  }

  function getPlayableStreams(media, mediaType, season, episode) {
    var id = media && media.id ? media.id : '';
    if (!id) return Promise.resolve([]);
    var wantMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1 ||
      (media && media.type === 'movie');
    var s = encodeURIComponent(season || 1);
    var e = encodeURIComponent(episode || 1);
    var embedPath = wantMovie ? '/embed/movie/' + encodeURIComponent(id) :
      '/embed/tv/' + encodeURIComponent(id) + '/' + s + '/' + e;

    function collect(index, token, acc) {
      if (index >= PROVIDERS.length) return Promise.resolve(acc);
      var qs = 'type=' + (wantMovie ? 'movie' : 'tv') + '&id=' + encodeURIComponent(id) +
        (wantMovie ? '' : '&season=' + s + '&episode=' + e) +
        '&provider=' + encodeURIComponent(PROVIDERS[index]);
      var headers = {
        'User-Agent': USER_AGENT,
        'Referer': PLAYER + '/',
        'X-Vumeto-Session': token
      };
      return httpJson(PLAYER + '/_player/resolve?' + qs, { headers: headers })
        .then(function (data) {
          var rows = (data && data.sources) || [];
          for (var i = 0; i < rows.length; i++) {
            var row = rows[i];
            if (!row || !row.url) continue;
            var exists = false;
            for (var j = 0; j < acc.length; j++) {
              if (acc[j].url === row.url) exists = true;
            }
            if (exists) continue;
            acc.push(makeStream(row.url, row.quality || row.label || row.l || '',
              (row.provider || PROVIDERS[index]) + ' • ' + (row.language || 'Original'),
              headers));
          }
          return collect(index + 1, token, acc);
        })
        .catch(function () { return collect(index + 1, token, acc); });
    }

    return httpRequest(PLAYER + embedPath).then(function (html) {
      var text = String(html);
      var match = text.match(/name="vumeto-session"\s+content="([^"]+)"/);
      if (!match) match = text.match(/content="([^"]+)"\s+name="vumeto-session"/);
      var token = match ? match[1] : '';
      if (!token) throw new Error('sem sessao do player');
      return collect(0, token, []);
    }).catch(function (err) {
      console.log('[vumeto] ' + (err && err.message ? err.message : String(err)));
      return [];
    });
  }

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
