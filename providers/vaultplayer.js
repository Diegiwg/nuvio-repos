/**
 * VaultPlayer — dedicated provider for Nuvio TV.
 *
 * Real endpoints observed in the HTML/JS of https://vaultplayer.co.uk/:
 *   GET  /tmdb_proxy.php?path=/search/movie?query=...   (search via the site's TMDB)
 *   GET  /tmdb_proxy.php?path=/movie/<id>/external_ids  (TMDB id -> IMDb id)
 *   POST /playback_grant.php                            (cookie vp_playback_grant)
 *   GET  /resolve_stream.php?imdb=tt...&type=movie|tv&season=&episode=
 *   GET  /vod_hls_proxy.php?token=<token>               (HLS playlist / segment proxy)
 *
 * The resolve endpoint returns "hls" streams (token) and several "iframe" ones (third-party sites).
 * Only the HLS streams are used here, because they are the only ones with a direct media URL.
 */
(function () {
  'use strict';

  var PROVIDER_ID = 'vaultplayer';
  var PROVIDER_NAME = 'VaultPlayer';
  var BASE = 'https://vaultplayer.co.uk';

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
      body: opts.body,
      credentials: opts.credentials || 'omit'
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
  function tmdbProxy(path) {
    return httpJson(BASE + '/tmdb_proxy.php?path=' + encodeURIComponent(path));
  }

  // Out-of-band search: stores the grant cookie even in runtimes that do not keep
  // a cookie jar automatically across fetch calls (e.g. Node).
  function fetchJsonWithCookie(url, method, cookie) {
    if (typeof fetch !== 'function') return Promise.reject(new Error('fetch unavailable'));
    var headers = Object.assign({}, HEADERS, { 'Accept': 'application/json' });
    if (cookie) headers.Cookie = cookie;
    return fetch(url, {
      method: method || 'GET',
      headers: headers,
      credentials: 'include'
    }).then(function (res) {
      if (res.ok === false || (res.status && res.status >= 400)) {
        throw new Error('HTTP ' + res.status);
      }
      var setCookie = (res.headers && typeof res.headers.get === 'function') ?
        (res.headers.get('set-cookie') || '') : '';
      return res.json().then(function (data) {
        return { data: data, setCookie: setCookie };
      });
    });
  }

  function findMedia(title, mediaType) {
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1;
    var kind = isMovie ? 'movie' : 'tv';
    var path = '/search/' + kind + '?query=' + encodeURIComponent(title) +
      '&include_adult=false&language=en-GB&page=1';
    return tmdbProxy(path).then(function (data) {
      var rows = (data && data.results) || [];
      var chosen = pickByTitle(rows, title, function (row) {
        return row && (row.title || row.name);
      });
      if (!chosen || !chosen.id) return null;
      return tmdbProxy('/' + kind + '/' + encodeURIComponent(chosen.id) + '/external_ids')
        .then(function (ids) {
          var tt = String((ids && ids.imdb_id) || '').toLowerCase();
          if (!/^tt\d+$/.test(tt)) return null;
          return {
            id: tt,
            title: chosen.title || chosen.name || title,
            tmdbId: chosen.id
          };
        }).catch(function () { return null; });
    }).catch(function () { return null; });
  }

  function getPlayableStreams(media, mediaType, season, episode) {
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1;
    // The site requires a session cookie (vp_playback_grant) to allow resolve.
    var grantCookie = '';
    return fetchJsonWithCookie(BASE + '/playback_grant.php', 'POST').then(function (grant) {
      var match = String(grant.setCookie || '').match(/vp_playback_grant=[^;]+/);
      grantCookie = match ? match[0] : '';
      var url = BASE + '/resolve_stream.php?imdb=' + encodeURIComponent(media.id) +
        '&type=' + (isMovie ? 'movie' : 'tv');
      if (!isMovie) {
        url += '&season=' + encodeURIComponent(String(season || 1)) +
          '&episode=' + encodeURIComponent(String(episode || 1));
      }
      return fetchJsonWithCookie(url, 'GET', grantCookie);
    }).then(function (result) {
      var data = result && result.data;
      var rows = (data && data.streams) || [];
      var streams = [];
      for (var i = 0; i < rows.length; i++) {
        var row = rows[i];
        if (!row || row.format !== 'hls' || !row.token) continue;
        var url = BASE + '/vod_hls_proxy.php?token=' + encodeURIComponent(row.token);
        streams.push(makeStream(url, '1080p',
          PROVIDER_NAME + ' HLS' + (row.provider ? ' • ' + row.provider : '')));
      }
      return streams;
    }).catch(function () { return []; });
  }

  // ------------------------------------------------------------------
  // Entry point called by Nuvio — do not change.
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
