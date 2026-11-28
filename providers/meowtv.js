/**
 * Dedicated provider for Nuvio TV — MeowTV (meowtv.ru).
 *
 * Real endpoints observed no bundle /assets/index-fr7_11sT.js:
 *   POST https://api.meowtv.ru/streams/ticket   -> { ticket }
 *   GET  https://api.meowtv.ru/streams/movie/{tmdbId}?s=acme&list=1
 *   GET  https://api.meowtv.ru/streams/tv/{tmdbId}/{season}/{episode}?s=acme&list=1
 *        (x-stream-ticket header; single-use ticket)
 *
 * The streams endpoint responds with {n,d}: an encrypted payload that the site opens with
 * an obfuscated WASM module loaded from /assets/s-*.js. When the site starts delivering
 * direct URLs again (url/streams fields), they are normalized below.
 */
(function () {
  'use strict';

  var PROVIDER_ID = 'meowtv';
  var PROVIDER_NAME = 'MeowTV';
  var BASE = 'https://meowtv.ru';
  var API = 'https://api.meowtv.ru';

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
    if (typeof fetch !== 'function') return Promise.reject(new Error('fetch unavailable'));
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
  // SITE-SPECIFIC
  // ------------------------------------------------------------------
  function findMedia(title, mediaType) {
    var wantedType = String(mediaType).toLowerCase().indexOf('tv') !== -1 ? 'tv' : 'movie';
    var keys = TMDB_KEYS.slice(0);

    function next() {
      if (!keys.length) return Promise.resolve(null);
      var key = keys.shift();
      var url = 'https://api.themoviedb.org/3/search/multi?api_key=' + key +
        '&query=' + encodeURIComponent(title) + '&include_adult=false&language=en-US';
      return httpJson(url).then(function (data) {
        var rows = (data && data.results) || [];
        var filtered = [];
        for (var i = 0; i < rows.length; i++) {
          var row = rows[i];
          var rowType = row && row.media_type === 'tv' ? 'tv' :
            (row && row.media_type === 'movie' ? 'movie' : wantedType);
          if (rowType === wantedType) filtered.push(row);
        }
        var best = pickByTitle(filtered, title, function (row) {
          return (row && (row.title || row.name)) || '';
        });
        if (!best) return null;
        return {
          id: best.id,
          title: best.title || best.name || title,
          type: wantedType
        };
      }).catch(function () { return next(); });
    }

    return next();
  }

  function getPlayableStreams(media, mediaType, season, episode) {
    var id = media && media.id ? media.id : '';
    if (!id) return Promise.resolve([]);
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1 ||
      (media && media.type === 'movie');
    var path = isMovie ?
      '/streams/movie/' + encodeURIComponent(id) + '?s=acme&list=1' :
      '/streams/tv/' + encodeURIComponent(id) + '/' + encodeURIComponent(season || 1) +
        '/' + encodeURIComponent(episode || 1) + '?s=acme&list=1';

    return httpJson(API + '/streams/ticket', {
      method: 'POST',
      body: '{}',
      headers: { 'Content-Type': 'application/json', 'Origin': BASE }
    }).then(function (ticketData) {
      var ticket = ticketData && ticketData.ticket;
      if (!ticket) throw new Error('no stream ticket');
      return httpJson(API + path, {
        headers: { 'x-stream-ticket': ticket, 'Origin': BASE }
      });
    }).then(function (data) {
      var rows = [];
      if (data && Array.isArray(data.streams)) rows = data.streams;
      else if (data && data.url) rows = [data];
      var streams = [];
      var headers = {
        'User-Agent': USER_AGENT,
        'Referer': BASE + '/',
        'Origin': BASE
      };
      for (var i = 0; i < rows.length; i++) {
        var row = rows[i];
        if (!row || !row.url) continue;
        streams.push(makeStream(row.url, row.quality || row.label || '',
          row.language || row.label || PROVIDER_NAME, headers));
      }
      // TODO: the {n,d} response is encrypted by the site's obfuscated WASM module
      // (/assets/s-k0..s-k3 + s-p). Without this deobfuscator there is no direct URL.
      if (data && data.d && !streams.length) {
        console.log('[meowtv] encrypted payload received; WASM deobfuscator pending');
      }
      return streams;
    }).catch(function (err) {
      console.log('[meowtv] ' + (err && err.message ? err.message : String(err)));
      return [];
    });
  }

  // ------------------------------------------------------------------
  function getStreams(tmdbId, mediaType, season, episode, userConfig) {
    return getMediaTitle(tmdbId, mediaType, userConfig).then(function (title) {
      if (!title) throw new Error('title unavailable');
      return findMedia(title, mediaType).then(function (media) {
        if (!media) throw new Error('media not found: ' + title);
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
