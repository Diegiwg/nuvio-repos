/**
 * Dedicated Kairou provider (Nuvio TV).
 * Search: same-origin TMDB proxy (https://www.kairou.space/api/tmdb/<type>).
 * Playback: /api/extract returns signed CDN sources exposed via /api/proxy.
 */
(function () {
  'use strict';

  var PROVIDER_ID = 'br-kairou';
  var PROVIDER_NAME = 'Kairou';
  var BASE = 'https://www.kairou.space';
  var TMDB_PROXY = 'https://www.kairou.space/api/tmdb';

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
  // SITE-SPECIFIC — Kairou
  // ------------------------------------------------------------------

  // Kairou stream URLs embed short-lived md5/expires signatures, so every
  // playback session must resolve a fresh source. Prefetch stays disabled.
  var ALLOW_PRE_FETCH = false;

  function preflightStream(stream) {
    if (!ALLOW_PRE_FETCH) return Promise.resolve(null);
    if (typeof fetch !== 'function') return Promise.resolve(null);
    var start = Date.now();
    return fetch(stream.url, { headers: stream.headers || HEADERS }).then(function (res) {
      if (res.ok === false || (res.status && res.status >= 400)) return Promise.resolve(null);
      return res.text().then(function (body) {
        if (!body || body.indexOf('#EXTM3U') === -1) return Promise.resolve(null);
        return { stream: stream, latencyMs: Date.now() - start };
      });
    }).catch(function () { return Promise.resolve(null); });
  }

  function preflightAll(streams) {
    var selected = Array.isArray(streams) ? streams.slice(0, 4) : [];
    var tasks = [];
    for (var i = 0; i < selected.length; i++) {
      tasks.push(preflightStream(selected[i]).then(function (result) {
        if (!result) return null;
        return enrichStream(result.stream, result.latencyMs);
      }));
    }
    return Promise.all(tasks).then(function (results) {
      var alive = [];
      for (var j = 0; j < results.length; j++) {
        if (results[j]) alive.push(results[j]);
      }
      return alive;
    });
  }

  function enrichStream(stream, latencyMs) {
    stream.title = stream.title + ' • pre-checked (' + latencyMs + 'ms)';
    stream.name = stream.name + ' • pre-checked';
    stream.latency = String(latencyMs) + 'ms';
    return stream;
  }

  function getMeta(tmdbId, isMovie) {
    if (!tmdbId) return Promise.resolve(null);
    var endpoint = isMovie ? 'movie' : 'tv';
    var url = 'https://www.kairou.space/api/tmdb/' + endpoint + '/' + tmdbId;
    return httpJson(url, { headers: { 'Referer': BASE + '/' } }).then(function (data) {
      var meta = { year: '', overview: '', genres: '', rating: '', runtime: '' };
      if (data) {
        var date = isMovie ? (data.release_date || '') : (data.first_air_date || '');
        meta.year = String(date || '').slice(0, 4);
        meta.overview = data.overview || '';
        var genreList = Array.isArray(data.genres) ? data.genres : [];
        var names = [];
        for (var g = 0; g < genreList.length; g++) {
          if (genreList[g] && genreList[g].name) names.push(String(genreList[g].name));
        }
        meta.genres = names.join(', ');
        meta.rating = data.vote_average != null ? String(data.vote_average) : '';
        meta.runtime = data.runtime ? String(data.runtime) + ' min' : '';
      }
      return meta;
    }).catch(function () { return null; });
  }

  function audioLabel(source) {
    var tracks = source && source.audioTracks;
    if (Array.isArray(tracks) && tracks.length) {
      var first = tracks[0];
      if (first) {
        if (first.label) return String(first.label);
        if (first.language) return String(first.language);
      }
    }
    return '';
  }

  function subtitlesOf(source) {
    var result = [];
    var subs = source ? source.subtitles : null;
    if (Array.isArray(subs)) {
      for (var i = 0; i < subs.length; i++) {
        var sub = subs[i];
        var label = '';
        if (typeof sub === 'string') label = sub;
        else if (sub) label = String((sub && sub.label) || (sub && sub.language) || ('Subtitle ' + (i + 1)));
        result.push(label);
      }
    }
    return result;
  }

  function sourceTitle(source, media, quality) {
    var parts = [];
    if (media && media.title) parts.push(String(media.title));
    if (media && media.year) parts.push(String(media.year));
    if (source.serverLabel) parts.push(String(source.serverLabel));
    if (source.title) parts.push(String(source.title));
    parts.push(String(quality || ''));
    return PROVIDER_NAME + ' • ' + parts.join(' • ');
  }

  function descriptionOf(meta, source) {
    var parts = [];
    if (meta) {
      if (meta.year) parts.push('Year ' + meta.year);
      if (meta.overview) parts.push(String(meta.overview));
      if (meta.genres) parts.push('Genres ' + meta.genres);
      if (meta.rating) parts.push('Rating ' + meta.rating);
      if (meta.runtime) parts.push('Duration ' + meta.runtime);
    }
    var text = parts.join(' • ');
    if (source && source.serverLabel) {
      text = text ? text + ' • ' + String(source.serverLabel) : String(source.serverLabel);
    }
    if (source && source.audioTracks && source.audioTracks.length) {
      var first = source.audioTracks[0];
      if (first && first.label) text = text ? text + ' • ' + String(first.label) : String(first.label);
    }
    return text;
  }

  function findMedia(title, mediaType) {
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1;
    var wanted = isMovie ? 'movie' : 'tv';
    var url = TMDB_PROXY + '/search/' + wanted +
      '?query=' + encodeURIComponent(String(title || '')) + '&page=1';
    return httpJson(url, { headers: { 'Referer': BASE + '/' } }).then(function (data) {
      var rows = data && Array.isArray(data.results) ? data.results : [];
      var pick = pickByTitle(rows, title, function (row) {
        return row ? (row.title || row.name) : '';
      });
      if (!pick) return null;
      var date = pick.release_date || pick.first_air_date || '';
      return {
        id: String(pick.id),
        tmdbId: pick.id,
        title: pick.title || pick.name,
        year: String(date || '').slice(0, 4),
        mediaType: wanted
      };
    }).catch(function () { return null; });
  }

  function getPlayableStreams(media, mediaType, season, episode) {
    if (!media) return Promise.resolve([]);
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1;
    var tmdbId = media.tmdbId ? String(media.tmdbId) : (media.id ? String(media.id) : '');
    var params = '?type=' + (isMovie ? 'movie' : 'tv') +
      '&tmdbId=' + encodeURIComponent(tmdbId) +
      '&title=' + encodeURIComponent(media.title || '') +
      '&year=' + encodeURIComponent(media.year || '');
    if (!isMovie) {
      params += '&season=' + (parseInt(season, 10) || 1) + '&episode=' + (parseInt(episode, 10) || 1);
    }
    return getMeta(tmdbId, isMovie).then(function (meta) {
      return httpJson(BASE + '/api/extract' + params, { headers: { 'Referer': BASE + '/' } })
        .then(function (data) {
          var sources = data && data.sources ? data.sources : [];
          var streams = [];
          var seen = {};
          for (var i = 0; i < sources.length; i++) {
            var source = sources[i];
            if (!source) continue;
            var key = source.id ? String(source.id) : String(source.url) + String(source.height);
            if (seen[key]) continue;
            seen[key] = true;
            var kind = String(source.kind || '').toLowerCase();
            if (kind !== 'hls' && kind !== 'mp4') continue;
            var quality = source.height ? normalizeQuality(source.height) : normalizeQuality(source.resolution);
            var streamUrl = String(source.url || '');
            if (streamUrl.indexOf('http') !== 0) {
              streamUrl = BASE + '/' + streamUrl.replace(/^\//, '');
            }
            var stream = makeStream(streamUrl, quality, sourceTitle(source, media, quality), {
              'User-Agent': USER_AGENT,
              'Referer': BASE + '/'
            });
            stream.provider = PROVIDER_ID;
            stream.server = source.serverLabel || source.provider || '';
            stream.audio = audioLabel(source);
            stream.subtitles = subtitlesOf(source);
            stream.size = source.size || '';
            stream.latency = source.latencyMs ? String(source.latencyMs) + 'ms' : '';
            stream.description = descriptionOf(meta, source);
            streams.push(stream);
          }
          if (ALLOW_PRE_FETCH) {
            return preflightAll(streams).then(function (alive) { return alive; });
          }
          return Promise.resolve(streams);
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
