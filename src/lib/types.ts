// Shared types for provider sources. Types disappear at build time.

export interface Stream {
  id: string;
  name: string;
  title: string;
  url: string;
  quality: string;
  format: string;
  type: string;
  headers: { [key: string]: string };
  provider: string;
  size?: string;
  server?: string;
  audio?: string;
  subtitles?: any[];
  latency?: string;
}

export interface ProviderConfig {
  id: string;
  name: string;
  base: string;
  supportedTypes: string[];
  contentLanguage: string[];
  allow_pre_fetch: boolean;
  formats: string[];
}

export interface Media {
  id: string | number;
  title: string;
  year?: number | null;
  imdbId?: string | null;
}

export interface ProviderModule {
  getStreams(
    tmdbId: string,
    mediaType: string,
    season?: number | null,
    episode?: number | null,
    userConfig?: any
  ): Promise<Stream[]>;
  config: ProviderConfig;
}
