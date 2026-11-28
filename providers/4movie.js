/**
 * 4Movie — dedicated provider for Nuvio TV.
 *
 * Real API observed on 2026-11-28:
 *  - GET https://4movie.in/api/tmdb/search/multi?query=<termo>
 *        -> TMDB JSON with results (id, media_type, title/name)
 *  - GET https://4movie.in/api/extract?tmdb_id=<id>&type=movie|tv&first=1
 *        (tv: &season=<n>&episode=<n>) -> {success,results:{...hls_url...}}
 *        The current deployment responds with 501: "extract disabled on Cloudflare Pages
 *        (no Chromium)" — the front end only uses third-party iframes.
 *
 * With no confirmed public stream, getPlayableStreams safely resolves to [].
 * No async/await, optional chaining, or spread. Always resolves with an array.
 */
(function () {
  'use strict';

  var PROVIDER_ID = '4movie';
  var PROVIDER_NAME = '4Movie';
  var BASE = 'https://4movie.in';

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

  function wantedType(mediaType) {
    return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
  }

  function findMedia(title, mediaType) {
    var want = wantedType(mediaType);
    var url = BASE + '/api/tmdb/search/multi?query=' + encodeURIComponent(String(title || ''));
    return httpJson(url).then(function (data) {
      var rows = (data && data.results) || [];
      var sameType = rows.filter(function (row) {
        return row && String(row.media_type || '') === want;
      });
      var chosen = pickByTitle(sameType.length ? sameType : rows, title, function (row) {
        return row.title || row.name;
      });
      if (!chosen) return null;
      return {
        id: chosen.id,
        title: chosen.title || chosen.name || title,
        mediaType: chosen.media_type || want
      };
    }).catch(function () { return null; });
  }

  function getPlayableStreams(media, mediaType, season, episode) {
    var type = wantedType(media && media.mediaType ? media.mediaType : mediaType);
    var url = BASE + '/api/extract?tmdb_id=' + encodeURIComponent(String(media && media.id || '')) +
      '&type=' + type + '&first=1';
    if (type === 'tv') {
      url += '&season=' + (parseInt(season, 10) || 1) +
        '&episode=' + (parseInt(episode, 10) || 1);
    }
    return httpJson(url).then(function (data) {
      var result = [];
      if (!data || data.success === false) return result;
      var rows = data.results || {};
      for (var key in rows) {
        if (!Object.prototype.hasOwnProperty.call(rows, key)) continue;
        var row = rows[key];
        var link = row && (row.hls_url || row.url);
        if (link && /^https?:\/\//.test(link)) {
          result.push(makeStream(link, row.quality || '1080p',
            PROVIDER_NAME + ' ' + (row.name || key), {
              'User-Agent': USER_AGENT,
              'Referer': row.ref || row.referer || (BASE + '/')
            }));
        }
      }
      return result;
    }).catch(function () {
      // TODO: the Cloudflare Pages deployment disables /api/extract (HTTP 501) and
      // the front end uses only third-party iframes. Without a configured BACKEND_URL there is no
      // public HLS URL; once available, this endpoint will return streams.
      return [];
    });
  }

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
