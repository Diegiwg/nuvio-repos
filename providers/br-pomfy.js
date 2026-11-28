/**
 * Dedicated provider for Nuvio TV — Pomfy.
 *
 * Copy this file to providers/br-pomfy.js and implement the two
 * site-specific functions: findMedia and getPlayableStreams.
 *
 *   findMedia(title, mediaType) -> Promise<{ id, title } | null>
 *       id can be a URL, slug, session, etc. — whatever the site uses.
 *
 *   getPlayableStreams(media, mediaType, season, episode)
 *       -> Promise<Array<{ name, title, url, quality, headers?, format? }>>
 *
 * Rules: no async/await, no optional chaining, no spread. The provider
 * always resolves with an array (never rejects). Use the helpers below.
 */
(function () {
  'use strict';

  var PROVIDER_ID = 'br-pomfy';
  var PROVIDER_NAME = 'Pomfy';
  var BASE = 'https://pomfy.my';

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
  // SITE-SPECIFIC — Pomfy
  // ------------------------------------------------------------------
  function findMedia(title, mediaType) {
    var wantedType = String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
    var url = 'https://api.themoviedb.org/3/search/multi?api_key=' + TMDB_KEYS[0] +
      '&query=' + encodeURIComponent(String(title || '')) + '&include_adult=false&language=en-US';
    return httpJson(url).then(function (data) {
      var results = (data && data.results) || [];
      var rows = [];
      for (var i = 0; i < results.length; i++) {
        var row = results[i];
        var rowType = row && row.media_type ? String(row.media_type) : wantedType;
        if (rowType !== wantedType) continue;
        rows.push(row);
      }
      var best = pickByTitle(rows, title, function (row) {
        return (row && (row.title || row.name)) || '';
      });
      if (!best) return null;
      var listKey = wantedType === 'movie' ? 'filmes' : 'series';
      return httpJson('https://pomfy.my/api/catalogo-ids').then(function (cat) {
        var bucket = wantedType === 'movie' ? cat.filmes : cat.series;
        var ids = bucket || [];
        var known = false;
        for (var j = 0; j < ids.length; j++) {
          if (String(ids[j]) === String(best.id)) { known = true; break; }
        }
        if (!known) return null;
        return { id: best.id, title: best.title || best.name || title, type: wantedType };
      });
    }).catch(function () { return null; });
  }

  var ALLOW_PRE_FETCH = false;

  function prefetchStream(stream) {
    if (ALLOW_PRE_FETCH !== true || !stream || !stream.url) return Promise.resolve(null);
    if (typeof fetch !== 'function') return Promise.resolve(null);
    return fetch(stream.url, { method: 'GET', headers: stream.headers || HEADERS })
      .then(function (res) { return res.text(); })
      .then(function (body) {
        if (body && body.indexOf('#EXTM3U') !== -1) return stream;
        return null;
      })
      .catch(function () { return null; });
  }

  function prefetchStreams(streams) {
    if (ALLOW_PRE_FETCH !== true || !Array.isArray(streams) || !streams.length) {
      return Promise.resolve(streams || []);
    }
    var selected = streams.slice(0, 4);
    var tasks = [];
    for (var i = 0; i < selected.length; i++) {
      tasks.push(prefetchStream(selected[i]).then(function (ok) { return ok ? selected[i] : null; }));
    }
    return Promise.all(tasks).then(function (results) {
      var alive = [];
      for (var j = 0; j < results.length; j++) {
        if (results[j]) alive.push(results[j]);
      }
      return alive.length ? alive : streams;
    });
  }

  function getPlayableStreams(media, mediaType, season, episode) {
    // Playback stub: embed-only, not directly extractable.
    // Confirmed flow: GET https://pomfy.my/api/watch-sources?id=<tmdbId>&tipo=filme&...
    // answered with { mode: "direct", sources: [{ kind: "byse", label, description,
    //   embedUrl, token }] } but the Byse player (https://pomfy-cdn.shop/e/<code>) is a
    // JS SPA with no direct m3u8/mp4. Official API routes (api.pomfy.stream) answer 403
    // for direct clients. TODO: return [] until the Byse CDN direct media API is verified.
    // Never return the embed URL as a stream url.
    console.log('[' + PROVIDER_ID + '] getPlayableStreams stub: embed-only, no direct source verified');
    return Promise.resolve([]);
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
