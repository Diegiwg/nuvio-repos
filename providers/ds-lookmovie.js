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

  var PROVIDER_ID = 'ds-lookmovie';
  var PROVIDER_NAME = 'LookMovie';
  var BASE = 'https://www.lookmovie2.to';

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
  // Busca real no bundle /assets/all-*.js:
  //   GET /api/v1/movies/do-search/?q=<titulo>  -> {"total":N,"result":[...]}
  //   GET /api/v1/shows/do-search/?q=<titulo>
  function findMedia(title, mediaType) {
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1;
    var kind = isMovie ? 'movies' : 'shows';
    var url = BASE + '/api/v1/' + kind + '/do-search/?q=' +
      encodeURIComponent(String(title || '').trim());
    return httpJson(url).then(function (data) {
      var rows = (data && data.result) || [];
      if (!Array.isArray(rows)) return null;
      var match = pickByTitle(rows, title);
      if (!match || !match.slug) return null;
      return {
        id: String(match.id_movie || match.id_show || ''),
        slug: String(match.slug),
        title: match.title || String(title),
        year: String(match.year || ''),
        type: kind,
        url: BASE + '/' + kind + '/view/' + match.slug
      };
    }).catch(function () { return null; });
  }

  // Player real: /movies/play/<id>-<slug> injeta window.movie_storage com
  // hash e expires; /shows/play/<id>-<slug> injeta window.show_storage com
  // seasons[].episode[] (id_episode). O bundle /assets/player-*.js chama:
  //   GET /api/v1/security/movie-access?id_movie=<id>&hash=<hash>&expires=<n>
  //   GET /api/v1/security/episode-access?id_episode=<id>&hash=<hash>&expires=<n>
  // Resposta: {"success":true,"streams":{"480p":"https://.../index.m3u8",...}}.
  function getPlayableStreams(media, mediaType, season, episode) {
    if (!media || !media.slug) return Promise.resolve([]);
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1;
    var kind = isMovie ? 'movies' : 'shows';
    var viewUrl = BASE + '/' + kind + '/view/' + media.slug;
    return httpRequest(viewUrl).then(function (html) {
      html = String(html || '');
      var linkMatch = html.match(new RegExp('href="(/' + kind + '/play/[^"]+)"'));
      if (!linkMatch) throw new Error('link de play ausente');
      return httpRequest(BASE + linkMatch[1]);
    }).then(function (html) {
      html = String(html || '');
      var hashMatch = html.match(/(?:hash|'hash'|"hash"):\s*["']([^"']+)["']/);
      var expMatch = html.match(/expires:\s*(\d+)/);
      if (!hashMatch || !expMatch) throw new Error('hash de playback ausente');
      var hash = hashMatch[1];
      var expires = expMatch[1];
      if (isMovie) {
        var idMatch = html.match(/id_movie:\s*(\d+)/);
        var id = idMatch ? idMatch[1] : media.id;
        return httpJson(BASE + '/api/v1/security/movie-access?id_movie=' +
          encodeURIComponent(id) + '&hash=' + encodeURIComponent(hash) +
          '&expires=' + encodeURIComponent(expires));
      }
      var epId = findEpisodeId(html, season, episode);
      if (!epId) throw new Error('episodio nao encontrado');
      return httpJson(BASE + '/api/v1/security/episode-access?id_episode=' +
        encodeURIComponent(epId) + '&hash=' + encodeURIComponent(hash) +
        '&expires=' + encodeURIComponent(expires));
    }).then(function (data) {
      var streams = (data && data.streams) || {};
      var result = [];
      for (var quality in streams) {
        if (!Object.prototype.hasOwnProperty.call(streams, quality)) continue;
        var url = streams[quality];
        if (!url || !/^https?:\/\//.test(String(url))) continue;
        result.push(makeStream(String(url), quality,
          PROVIDER_NAME + ' ' + normalizeQuality(quality),
          { 'User-Agent': USER_AGENT, 'Referer': BASE + '/' }));
      }
      return result;
    }).catch(function () { return []; });
  }

  // show_storage.seasons: [{index:'0', episode:'1', id_episode:228549}, ...]
  function findEpisodeId(html, season, episode) {
    var wantedSeason = parseInt(season, 10);
    if (isNaN(wantedSeason)) wantedSeason = 1;
    var wantedEp = parseInt(episode, 10);
    if (isNaN(wantedEp)) wantedEp = 1;
    var re = /index:\s*['"](\d+)['"]\s*,\s*episode:\s*['"](\d+)['"]\s*,\s*id_episode:\s*(\d+)/g;
    var match;
    var first = null;
    var exact = null;
    while ((match = re.exec(html)) !== null) {
      if (!first) first = match[3];
      if (parseInt(match[1], 10) === wantedSeason && parseInt(match[2], 10) === wantedEp) {
        exact = match[3];
        break;
      }
    }
    return exact || first;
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
