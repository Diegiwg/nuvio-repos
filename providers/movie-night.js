/**
 * Movie Night — provider dedicado (Nuvio TV / Hermes).
 *
 * Rotas reais observadas: GET /api/servers (JSON) e
 * GET /api/stream/v1/movie/{id} | /api/stream/v1/tv/{id}/{s}/{e} (SSE, evento
 * "done" com { sources: [...] }). A busca (/api/discover/search) exige
 * verificacao de playback (403) e o SSE nao entregou dados no ambiente de
 * teste, portanto este provider e um STUB seguro: retorna [] sem inventar
 * endpoints. Ver status/movie-night.json.
 */
(function () {
  'use strict';

  var PROVIDER_ID = 'movie-night';
  var PROVIDER_NAME = 'Movie Night';
  var BASE = 'https://movienig.ht';

  function findMedia(title, mediaType) {
    // TODO: quando a verificacao de playback puder ser feita fora do navegador,
    // usar POST /api/discover/search (hoje 403 verification_required).
    console.log('[' + PROVIDER_ID + '] busca bloqueada por verificacao de playback');
    return Promise.resolve(null);
  }

  function getPlayableStreams(media, mediaType, season, episode) {
    // TODO: abrir /api/stream/v1/... com Accept: text/event-stream e ler o
    // evento "done" -> sources[].url (SSE nao respondeu no ambiente de teste).
    return Promise.resolve([]);
  }

  function getStreams(tmdbId, mediaType, season, episode) {
    return Promise.resolve()
      .then(function () {
        return findMedia(String(tmdbId || ''), mediaType);
      })
      .then(function (media) {
        if (!media) return [];
        return getPlayableStreams(media, mediaType, season, episode);
      })
      .then(function (streams) {
        var result = Array.isArray(streams) ? streams : [];
        console.log('[' + PROVIDER_ID + '] ' + result.length + ' stream(s)');
        return result;
      })
      .catch(function (err) {
        console.log('[' + PROVIDER_ID + '] ' + (err && err.message ? err.message : String(err)));
        return [];
      });
  }

  var api = { getStreams: getStreams, _internals: { findMedia: findMedia, getPlayableStreams: getPlayableStreams } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof globalThis !== 'undefined') globalThis.getStreams = getStreams;
  if (typeof global !== 'undefined') global.getStreams = getStreams;
})();
