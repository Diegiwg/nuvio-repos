/**
 * Provider dedicado Rive (rivestream.* / watch.corsflix.*), derivado do template.
 * Endpoints observados no bundle pages/_app-9638c754781958f5.js:
 *   - https://api.themoviedb.org/3/search/multi com query e api_key (busca)
 *   - https://scrapper.rivestream.app/api/providers (lista de provedores)
 *   - https://scrapper.rivestream.app/api/provider?provider=<p>&id=<tmdbId> (TV: season/episode)
 *     -> { data: { sources: [{ quality, url, source, format }], captions: [] } }
 */
(function () {
  'use strict';

  var PROVIDER_ID = 'rive';
  var PROVIDER_NAME = 'Rive';
  var BASE = 'https://www.rivestream.app';
  var SCRAPPER = 'https://scrapper.rivestream.app';
  var TMDB_BASE = 'https://api.themoviedb.org/3';
  var TMDB_KEY = 'd64117f26031a428449f102ced3aba73';
  var DEFAULT_PROVIDERS = ['riven', 'primevids', 'apollo', 'hera', 'astron', 'vegaso'];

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

  function findMedia(title, mediaType) {
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1;
    var query = encodeURIComponent(String(title || '').trim());
    if (!query) return Promise.resolve(null);
    var url = TMDB_BASE + '/search/multi?query=' + query + '&api_key=' + TMDB_KEY;
    return httpJson(url).then(function (data) {
      var rows = (data && data.results) || [];
      if (!Array.isArray(rows)) return null;
      var wantedType = isMovie ? 'movie' : 'tv';
      var candidates = rows.filter(function (row) {
        return row && String(row.media_type || '') === wantedType;
      });
      if (candidates.length === 0) candidates = rows;
      var match = pickByTitle(candidates, title);
      if (!match || !match.id) return null;
      return {
        id: String(match.id),
        title: match.title || match.name || String(title),
        year: String((match.release_date || match.first_air_date || '').slice(0, 4))
      };
    }).catch(function () {
      return null;
    });
  }

  function addSources(data, streams, providerName) {
    if (!data || !data.data || !Array.isArray(data.data.sources)) return;
    var sources = data.data.sources;
    for (var i = 0; i < sources.length; i++) {
      var source = sources[i] || {};
      if (!source.url || !/^https?:\/\//.test(String(source.url))) continue;
      var exists = false;
      for (var j = 0; j < streams.length; j++) {
        if (streams[j].url === source.url) { exists = true; break; }
      }
      if (exists) continue;
      var label = PROVIDER_NAME + ' • ' + (source.source || providerName) +
        ' ' + String(source.quality || '1080p');
      streams.push(makeStream(source.url, source.quality, label,
        { 'User-Agent': USER_AGENT, 'Referer': BASE + '/' }));
    }
  }

  function providerUrl(name, media, isMovie, season, episode) {
    var params = 'provider=' + encodeURIComponent(name) +
      '&id=' + encodeURIComponent(media.id);
    if (!isMovie) {
      params += '&season=' + encodeURIComponent(season || 1) +
        '&episode=' + encodeURIComponent(episode || 1);
    }
    return SCRAPPER + '/api/provider?' + params;
  }

  function collectProviders(names, media, isMovie, season, episode, streams, index) {
    if (index >= names.length) return Promise.resolve(streams);
    return httpJson(providerUrl(names[index], media, isMovie, season, episode))
      .then(function (data) {
        addSources(data, streams, names[index]);
        return collectProviders(names, media, isMovie, season, episode, streams, index + 1);
      })
      .catch(function () {
        return collectProviders(names, media, isMovie, season, episode, streams, index + 1);
      });
  }

  function getPlayableStreams(media, mediaType, season, episode) {
    if (!media || !media.id) return Promise.resolve([]);
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1;
    return httpJson(SCRAPPER + '/api/providers').then(function (data) {
      var names = (data && Array.isArray(data.data)) ? data.data.slice(0, 8) : [];
      if (names.indexOf('primevids') === -1) names.push('primevids');
      if (names.indexOf('riven') === -1) names.unshift('riven');
      if (names.length === 0) names = DEFAULT_PROVIDERS;
      return collectProviders(names, media, isMovie, season, episode, [], 0);
    }).catch(function () {
      return collectProviders(DEFAULT_PROVIDERS, media, isMovie, season, episode, [], 0);
    });
  }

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
