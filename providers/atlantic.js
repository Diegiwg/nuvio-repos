/**
 * Provider dedicado Atlantic (Nuvio TV).
 * Busca: proxy TMDB proprio do site (db.hls.lol/3/search/multi).
 * Player: pal.hls.lol/fs/embed devolve os embeds; o embed FileSuN contem
 * o HLS master.m3u8 direto (observado em filmes e episodios).
 */
(function () {
  'use strict';

  var PROVIDER_ID = 'atlantic';
  var PROVIDER_NAME = 'Atlantic';
  var BASE = 'https://atlantic.bz';
  var TMDB = 'https://db.hls.lol/3';
  var PAL = 'https://pal.hls.lol/fs/embed';

  var USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
  var HEADERS = {
    'User-Agent': USER_AGENT,
    'Accept': 'application/json, text/html, */*',
    'Referer': BASE + '/'
  };

  // Chave publica encontrada no bundle do site.
  var TMDB_KEYS = ['1865f43a0549ca50d341dd9ab8b29f49'];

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
      var url = TMDB + '/' + endpoint + '/' + id +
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
    var wanted = isMovie ? 'movie' : 'tv';
    var url = TMDB + '/search/multi?query=' + encodeURIComponent(title) +
      '&page=1&api_key=' + TMDB_KEYS[0];
    return httpJson(url, { headers: { 'Referer': BASE + '/' } }).then(function (data) {
      var rows = data && Array.isArray(data.results) ? data.results : [];
      var sameType = rows.filter(function (row) {
        return row && row.media_type === wanted;
      });
      var pick = pickByTitle(sameType.length ? sameType : rows, title, function (row) {
        return row.title || row.name;
      });
      if (!pick) return null;
      var date = pick.release_date || pick.first_air_date || '';
      return {
        id: pick.id,
        title: pick.title || pick.name,
        mediaType: pick.media_type || wanted,
        year: date.slice(0, 4)
      };
    }).catch(function () { return null; });
  }

  function extractEmbed(embed, found) {
    if (!embed || !embed.url || !/embedsun\.cc/i.test(embed.url)) return Promise.resolve(found);
    if (found.length >= 2) return Promise.resolve(found);
    return httpRequest(embed.url, { headers: { 'Referer': BASE + '/' } }).then(function (html) {
      var text = typeof html === 'string' ? html : '';
      var match = text.match(/https:\/\/[^"'<>\s\\]+\.m3u8[^"'<>\s\\]*/);
      if (match) {
        found.push(makeStream(match[0], '1080p',
          PROVIDER_NAME + ' • ' + (embed.name || 'FileSuN'), {
            'User-Agent': USER_AGENT,
            'Referer': 'https://embedsun.cc/'
          }));
      }
      return found;
    }).catch(function () { return found; });
  }

  function getPlayableStreams(media, mediaType, season, episode) {
    if (!media || !media.title) return Promise.resolve([]);
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1;
    var params = '?title=' + encodeURIComponent(media.title) +
      '&type=' + (isMovie ? 'movie' : 'tv');
    if (media.year) params += '&year=' + encodeURIComponent(media.year);
    if (!isMovie) {
      params += '&seasonId=' + (parseInt(season, 10) || 1) +
        '&episodeId=' + (parseInt(episode, 10) || 1);
    }
    return httpJson(PAL + params, { headers: { 'Referer': BASE + '/' } }).then(function (data) {
      var embeds = data && Array.isArray(data.embeds) ? data.embeds : [];
      var found = [];
      return embeds.reduce(function (chain, embed) {
        return chain.then(function (acc) { return extractEmbed(embed, acc); });
      }, Promise.resolve(found));
    }).catch(function () { return []; });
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
