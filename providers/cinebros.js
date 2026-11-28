/**
 * Provider dedicado CineBros (Nuvio TV).
 *
 * O bundle SvelteKit (chunks/wMzKNn1D.js) usa api.themoviedb.org/3/search/multi
 * com a chave publica embutida no site. Os streams vem de /api/streams?
 * (NDJSON) no proprio site, com fallback para o worker /vod configurado em
 * window.__CB_CFG.library. Ambos os endpoints de stream exigem verificacao
 * (HTTP 401 cap_required) quando consultados fora do navegador.
 */
(function () {
  'use strict';

  var PROVIDER_ID = 'cinebros';
  var PROVIDER_NAME = 'CineBros';
  var BASE = 'https://cinebros.net';
  var LIBRARY = 'https://medialink.chandlerjaramillojxcs.workers.dev';
  var TMDB = 'https://api.themoviedb.org/3';
  var TMDB_KEY = 'd64117f26031a428449f102ced3aba73';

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
    var wantedType = String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
    var url = TMDB + '/search/multi?api_key=' + TMDB_KEY +
      '&query=' + encodeURIComponent(String(title || '').trim()) +
      '&include_adult=false&language=en-US';
    return httpJson(url).then(function (data) {
      var all = (data && data.results) || [];
      var rows = [];
      for (var i = 0; i < all.length; i++) {
        var row = all[i];
        if (!row || row.media_type !== wantedType) continue;
        rows.push({
          id: row.id,
          title: row.title || row.name,
          type: wantedType,
          year: parseInt((row.release_date || row.first_air_date || '').slice(0, 4), 10) || 0,
          runtime: 0
        });
      }
      return pickByTitle(rows, title, function (item) { return item.title; });
    }).catch(function () { return null; });
  }

  function parseNdjson(text) {
    var lines = String(text || '').split('\n');
    var rows = [];
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line || line.charAt(0) !== '{') continue;
      try {
        var row = JSON.parse(line);
        if (row && !row.end && row.url) rows.push(row);
      } catch (err) { /* linha invalida */ }
    }
    return rows;
  }

  function fromLibrary(media, isMovie, season, episode) {
    var query = 'tmdb=' + encodeURIComponent(String((media && media.id) || '')) +
      '&type=' + (isMovie ? 'movie' : 'tv');
    if (!isMovie) {
      query += '&season=' + encodeURIComponent(String(season || 1)) +
        '&episode=' + encodeURIComponent(String(episode || 1));
    }
    return httpJson(LIBRARY + '/vod?' + query).then(function (data) {
      if (!data || data.ready !== true || !data.url) return [];
      var url = String(data.url);
      if (url.charAt(0) === '/') url = LIBRARY + url;
      if (!/^https?:\/\//.test(url)) return [];
      return [makeStream(url, '1080p', PROVIDER_NAME + ' Library')];
    }).catch(function () { return []; });
  }

  function getPlayableStreams(media, mediaType, season, episode) {
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1 ||
      (media && media.type === 'movie');
    var params = 'tmdbId=' + encodeURIComponent(String((media && media.id) || '')) +
      '&type=' + (isMovie ? 'movie' : 'tv');
    if (!isMovie) {
      params += '&seasonId=' + encodeURIComponent(String(season || 1)) +
        '&episodeId=' + encodeURIComponent(String(episode || 1));
    }
    if (media && media.title) {
      params += '&title=' + encodeURIComponent(String(media.title));
    }
    if (media && media.year) {
      params += '&year=' + encodeURIComponent(String(media.year));
    }
    return httpRequest(BASE + '/api/streams?' + params).then(function (data) {
      var rows = typeof data === 'string' ? parseNdjson(data) : [];
      var streams = [];
      for (var i = 0; i < rows.length; i++) {
        var row = rows[i];
        if (!/^https?:\/\//.test(String(row.url))) continue;
        streams.push(makeStream(row.url,
          row.quality || row.name || '1080p',
          row.name || (PROVIDER_NAME + ' ' + (row.kind || 'HLS'))));
      }
      return streams;
    }).catch(function () {
      return fromLibrary(media, isMovie, season, episode);
    });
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
