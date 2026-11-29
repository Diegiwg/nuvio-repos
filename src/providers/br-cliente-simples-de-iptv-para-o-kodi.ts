/**
 * Cliente simples de IPTV para o Kodi — placeholder provider for Nuvio TV.
 *
 * PENDING RESEARCH: no real search/playback endpoint was observed for this
 * site yet. This file is intentionally a safe stub: it never invents URLs and
 * never returns an embed/player page as a playable stream.
 * Section: Pirataria.link BR
 */
(function () {
  'use strict';

  var PROVIDER_ID = 'br-cliente-simples-de-iptv-para-o-kodi';
  var PROVIDER_NAME = "Cliente simples de IPTV para o Kodi";

  function findMedia(title, mediaType) {
    // TODO: research the real search endpoint and return { id, title, ... }.
    console.log('[' + PROVIDER_ID + '] search not researched yet');
    return Promise.resolve(null);
  }

  function getPlayableStreams(media, mediaType, season, episode) {
    // TODO: research the real playback endpoint. Only return direct HLS/mp4.
    return Promise.resolve([]);
  }

  function getStreams(tmdbId, mediaType, season, episode) {
    return findMedia(String(tmdbId || ''), mediaType).then(function (media) {
      if (!media) return [];
      return getPlayableStreams(media, mediaType, season, episode);
    }).then(function (streams) {
      return Array.isArray(streams) ? streams : [];
    }).catch(function () { return []; });
  }

  var api = {
    getStreams: getStreams,
    config: {
      id: PROVIDER_ID,
      name: PROVIDER_NAME,
      base: '',
      supportedTypes: [],
      contentLanguage: [],
      formats: [],
      allow_pre_fetch: false,
      nameStyle: 'rich',
      hasCustomEnricher: false
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof globalThis !== 'undefined') globalThis.getStreams = getStreams;
  if (typeof global !== 'undefined') global.getStreams = getStreams;
})();
