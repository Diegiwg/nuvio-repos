// src/providers/br-cliente-simples-de-iptv-para-o-kodi.ts
(function() {
  var PROVIDER_ID = "br-cliente-simples-de-iptv-para-o-kodi";
  var PROVIDER_NAME = "Cliente simples de IPTV para o Kodi";
  function findMedia(title, mediaType) {
    console.log("[" + PROVIDER_ID + "] search not researched yet");
    return Promise.resolve(null);
  }
  function getPlayableStreams(media, mediaType, season, episode) {
    return Promise.resolve([]);
  }
  function getStreams(tmdbId, mediaType, season, episode) {
    return findMedia(String(tmdbId || ""), mediaType).then(function(media) {
      if (!media)
        return [];
      return getPlayableStreams(media, mediaType, season, episode);
    }).then(function(streams) {
      return Array.isArray(streams) ? streams : [];
    }).catch(function() {
      return [];
    });
  }
  var api = {
    getStreams,
    config: {
      id: PROVIDER_ID,
      name: PROVIDER_NAME,
      base: "",
      supportedTypes: [],
      contentLanguage: [],
      formats: [],
      allow_pre_fetch: false,
      nameStyle: "rich",
      hasCustomEnricher: false
    }
  };
  if (typeof module !== "undefined" && module.exports)
    module.exports = api;
  if (typeof globalThis !== "undefined")
    globalThis.getStreams = getStreams;
  if (typeof global !== "undefined")
    global.getStreams = getStreams;
})();
