/**
 * Chillflix (www.chillflix.lol) — provider dedicado para Nuvio TV.
 *
 * Endpoints reais observados:
 *   GET /search?q=<titulo>                    -> HTML com links /movie/<tmdbId> e /tv/<tmdbId>
 *   GET /embed/movie/<tmdbId>                 -> pagina do player
 *   GET /embed/tv/<tmdbId>/<season>/<episode> -> pagina do player
 *   GET /api/cinepro/sources?type=<movie|tv>&tmdbId=<id>&season=<s>&episode=<e>
 *       (endpoint usado pelo player-static; respondeu 502 a partir do IP de teste)
 *   GET /api/tmdb/search?q=, /api/custom-player/resolve? (vistos nos chunks do player)
 */
(function () {
  'use strict';

  var PROVIDER_ID = 'chillflix';
  var PROVIDER_NAME = 'Chillflix';
  var BASE = 'https://www.chillflix.lol';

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
  function findMedia(title, mediaType) {
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1;
    var kind = isMovie ? 'movie' : 'tv';
    var url = BASE + '/search?q=' + encodeURIComponent(title);
    return httpRequest(url).then(function (html) {
      if (typeof html !== 'string') return null;
      var rows = [];
      var re = /data-id="(\d+)"\s+data-type="(movie|tv)"[\s\S]{0,3000}?<h3[^>]*>([\s\S]{0,300}?)<\/h3>/g;
      var match = re.exec(html);
      while (match !== null) {
        var name = String(match[3] || '')
          .replace(/<[^>]*>/g, ' ')
          .replace(/&(?:amp|quot|#\d+);/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        rows.push({ id: match[1], type: match[2], title: name || match[1] });
        match = re.exec(html);
      }
      var candidates = [];
      for (var i = 0; i < rows.length; i++) {
        if (rows[i].type === kind) candidates.push(rows[i]);
      }
      if (!candidates.length) return null;
      var picked = pickByTitle(candidates, title, function (row) { return row.title; });
      if (!picked) picked = candidates[0];
      return { id: picked.id, title: picked.title, type: picked.type };
    }).catch(function () { return null; });
  }

  function getPlayableStreams(media, mediaType, season, episode) {
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1;
    var kind = media && media.type ? media.type : (isMovie ? 'movie' : 'tv');
    var id = media && media.id ? String(media.id) : '';
    if (!/^\d+$/.test(id)) return Promise.resolve([]);
    var params = 'type=' + encodeURIComponent(kind) + '&tmdbId=' + encodeURIComponent(id);
    if (kind === 'tv') {
      params += '&season=' + encodeURIComponent(String(season || 1)) +
        '&episode=' + encodeURIComponent(String(episode || 1));
    }
    return httpJson(BASE + '/api/cinepro/sources?' + params).then(function (data) {
      var rows = [];
      if (data && Array.isArray(data.sources)) rows = data.sources;
      else if (Array.isArray(data)) rows = data;
      var streams = [];
      for (var i = 0; i < rows.length; i++) {
        var source = rows[i];
        if (!source || !source.url) continue;
        streams.push(makeStream(source.url, source.quality || '1080p',
          source.label || ('Chillflix • ' + (source.provider || 'server'))));
      }
      if (!streams.length) return embedFallback(kind, id, season, episode);
      return streams;
    }).catch(function () { return embedFallback(kind, id, season, episode); });
  }

  function embedFallback(kind, id, season, episode) {
    var embed = BASE + '/embed/' + kind + '/' + id +
      (kind === 'tv' ? '/' + (season || 1) + '/' + (episode || 1) : '');
    var fallback = makeStream(embed, '1080p', 'Chillflix • player embed');
    fallback.format = 'embed';
    fallback.type = 'embed';
    return [fallback];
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
