/**
 * TEMPLATE for a dedicated provider for Nuvio TV.
 *
 * Copy this file to providers/<id>.js and implement ONLY the two
 * functions marked with "SITE-SPECIFIC":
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

  var PROVIDER_ID = 'zoryva-x';
  var PROVIDER_NAME = 'Zoryva X';
  var BASE = 'https://zoryva.me';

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
  // SITE-SPECIFIC — implement in the provider copied from this template.
  // ------------------------------------------------------------------
  // REAL API observed: GET https://zoryva.me/api/search?q=<title>&type=movie|tv
  // Response: { items: [{ id: 'tmdb-603', mediaType, externalId, title, ... }] }
  function findMedia(title, mediaType) {
    var type = String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
    var url = BASE + '/api/search?q=' + encodeURIComponent(title) + '&type=' + type;
    return httpJson(url).then(function (data) {
      var rows = data && Array.isArray(data.items) ? data.items : [];
      var row = pickByTitle(rows, title, function (item) { return item && item.title; });
      if (!row) return null;
      return { id: row.id, title: row.title || title, mediaType: row.mediaType, externalId: row.externalId };
    }).catch(function () { return null; });
  }

  // REAL player endpoints (discovered in the /embed chunk):
  //   GET /api/stream/ticket?mediaType=<movie|tv>&id=<externalId>[&season=&episode=]
  //   GET /api/extract?mediaType=<...>&externalId=<id>&ticket=<ticket>[&season=&episode=]
  // In this environment /api/stream/ticket responds with 403
  // {"error":"THIS IS NOT AVAILABLE OR BLOCKED"} e /api/extract responds 403
  // {"error":"Playback ticket required","ticketRequired":true}. The provider
  // tries the real flow and returns [] when the ticket is not granted.
  function getPlayableStreams(media, mediaType, season, episode) {
    if (!media) return Promise.resolve([]);
    var type = media.mediaType || (String(mediaType).toLowerCase().indexOf('movie') !== -1 ?
      'movie' : 'tv');
    var isMovie = type === 'movie';
    var id = media.externalId || media.id;
    if (!id) return Promise.resolve([]);
    var suffix = isMovie ? '' : ('&season=' + encodeURIComponent(season || 1) +
      '&episode=' + encodeURIComponent(episode || 1));
    var ticketUrl = BASE + '/api/stream/ticket?mediaType=' + encodeURIComponent(type) +
      '&id=' + encodeURIComponent(id) + suffix;
    return httpJson(ticketUrl).then(function (data) {
      var ticket = data && (data.ticket || data.token || data.id ||
        (data.data && (data.data.ticket || data.data.token)));
      if (!ticket) return [];
      var extractUrl = BASE + '/api/extract?mediaType=' + encodeURIComponent(type) +
        '&externalId=' + encodeURIComponent(id) + '&ticket=' + encodeURIComponent(ticket) + suffix;
      return httpJson(extractUrl).then(function (result) {
        var rows = [];
        if (Array.isArray(result)) rows = result;
        else if (result && Array.isArray(result.sources)) rows = result.sources;
        else if (result && Array.isArray(result.streams)) rows = result.streams;
        var streams = [];
        for (var i = 0; i < rows.length; i++) {
          var row = rows[i];
          if (!row) continue;
          var url = row.url || row.original_url || row.download_url || row.link;
          if (!url) continue;
          streams.push(makeStream(url, row.quality || row.label || '1080p',
            PROVIDER_NAME + ' • ' + (row.server || row.provider || 'HLS')));
        }
        return streams;
      });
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
