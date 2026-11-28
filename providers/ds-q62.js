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
// Validacao final 2026-11-28: node --check e teste funcional concluidos.
(function () {
  'use strict';

  var PROVIDER_ID = 'ds-q62';
  var PROVIDER_NAME = 'Q62';
  var BASE = 'https://q62flix.ws';
  var API_BASE = 'https://api.q62flix.ws';
  var PROXY_BASE = 'https://proxy.7movie.ws';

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
  // API real lida do chunk 1863-93d08f10e2cf0825.js; a pagina injeta
  // window.__Q62_ENV__ = {apiBaseUrl, streamProxyBaseUrl, freeMaxResolution...}
  // A paginacao da API e 0-based (page=0).
  function rowTitle(row) {
    if (!row) return '';
    if (row.title || row.name) return String(row.title || row.name);
    var trans = row.translations || {};
    var pack = trans['en-US'] || trans.en || trans['en-GB'] || {};
    if (!pack.title && !pack.name) {
      for (var key in trans) {
        if (Object.prototype.hasOwnProperty.call(trans, key) && /^en/i.test(key)) {
          pack = trans[key];
          break;
        }
      }
    }
    return String(pack.title || pack.name || '');
  }

  function findMedia(title, mediaType) {
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1;
    var kind = isMovie ? 'movie' : 'tvshow';
    var url = API_BASE + '/' + kind + '?q=' + encodeURIComponent(String(title || '').trim()) +
      '&page=0&size=20';
    if (!isMovie) url += '&isAnime=false';
    return httpJson(url).then(function (data) {
      var rows = (data && data.content) || [];
      if (!Array.isArray(rows)) return null;
      var match = pickByTitle(rows, title, rowTitle);
      if (!match || !match.id) return null;
      return {
        id: String(match.id),
        title: rowTitle(match) || String(title),
        year: String((match.releaseDate || match.firstAirDate || '').slice(0, 4)),
        type: kind,
        tmdbId: match.tmdbId
      };
    }).catch(function () { return null; });
  }

  // Endpoints de player observados no bundle / legal na pagina /watch/<id>:
  //   GET /movie/<id>/releases -> [{id,resolution,...}]
  //   GET /movie/<id>/release?releaseId=<id> -> {m3u8Url, streamToken,...}
  //   GET /tvshow/<id>/season -> [{id,seasonNumber,...}]
  //   GET /season/<sid>/episode -> [{id,episodeNumber,...}]
  //   GET /season/<sid>/episode/<eid>/releases e /release?releaseId=<id>
  // m3u8Url e relativo; com streamToken o site usa streamProxyBaseUrl.
  function getPlayableStreams(media, mediaType, season, episode) {
    if (!media || !media.id) return Promise.resolve([]);
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1;
    if (isMovie) {
      return httpJson(API_BASE + '/movie/' + encodeURIComponent(media.id) + '/releases')
        .then(function (releases) {
          if (!Array.isArray(releases) || !releases.length) return [];
          var releaseId = releases[0].id;
          return httpJson(API_BASE + '/movie/' + encodeURIComponent(media.id) +
            '/release?releaseId=' + encodeURIComponent(releaseId))
            .then(function (release) {
              return [makeReleaseStream(release, releases[0])];
            });
        }).catch(function () { return []; });
    }
    return httpJson(API_BASE + '/tvshow/' + encodeURIComponent(media.id) + '/season')
      .then(function (seasons) {
        if (!Array.isArray(seasons) || !seasons.length) return [];
        var wantedSeason = parseInt(season, 10);
        var chosenSeason = null;
        for (var i = 0; i < seasons.length; i++) {
          if (parseInt(seasons[i].seasonNumber, 10) === wantedSeason) {
            chosenSeason = seasons[i];
            break;
          }
        }
        if (!chosenSeason) chosenSeason = seasons[0];
        return httpJson(API_BASE + '/season/' + encodeURIComponent(chosenSeason.id) + '/episode')
          .then(function (episodes) {
            if (!Array.isArray(episodes) || !episodes.length) return [];
            var wantedEp = parseInt(episode, 10);
            var chosenEp = null;
            for (var j = 0; j < episodes.length; j++) {
              if (parseInt(episodes[j].episodeNumber, 10) === wantedEp) {
                chosenEp = episodes[j];
                break;
              }
            }
            if (!chosenEp) chosenEp = episodes[0];
            var base = API_BASE + '/season/' + encodeURIComponent(chosenSeason.id) +
              '/episode/' + encodeURIComponent(chosenEp.id);
            return httpJson(base + '/releases').then(function (releases) {
              if (!Array.isArray(releases) || !releases.length) return [];
              return httpJson(base + '/release?releaseId=' +
                encodeURIComponent(releases[0].id)).then(function (release) {
                  return [makeReleaseStream(release, releases[0])];
                });
            });
          });
      }).catch(function () { return []; });
  }

  function makeReleaseStream(release, meta) {
    var path = (release && release.m3u8Url) || '';
    if (!path) return null;
    var url = /^https?:\/\//.test(path) ? path :
      (release && release.streamToken ? PROXY_BASE + path : API_BASE + path);
    var quality = (meta && meta.resolution) || '1080p';
    if (/UHD_4K/.test(quality)) quality = '4k';
    else if (/FHD/.test(quality)) quality = '1080p';
    else if (/HD_720/.test(quality)) quality = '720p';
    else if (/SD/.test(quality)) quality = '480p';
    return makeStream(url, quality, PROVIDER_NAME + ' ' + quality,
      { 'User-Agent': USER_AGENT, 'Referer': BASE + '/' });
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
