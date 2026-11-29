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
  description?: string;
  poster?: string;
  year?: string;
  overview?: string;
  genres?: string[];
  rating?: number | null;
  runtime?: number | null;
  cast?: string[];
  audioLanguages?: string[];
  subtitleLanguages?: string[];
  bitrate?: string;
  codec?: string;
  hdr?: string;
  encrypted?: boolean;
  expiresIn?: string;
}

export interface ProviderConfig {
  id: string;
  name: string;
  base: string;
  supportedTypes: string[];
  contentLanguage: string[];
  allow_pre_fetch: boolean;
  formats: string[];
  nameStyle?: string;
  hasCustomEnricher?: boolean;
}

export interface Media {
  id: string | number;
  title: string;
  year?: number | null;
  imdbId?: string | null;
  overview?: string;
  poster?: string;
  backdrop?: string;
  rating?: number | null;
  genres?: string[];
  runtime?: number | null;
  cast?: string[];
  source?: string;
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
  enrichMetadata?: (config: ProviderConfig, stream: Stream, source: any) => Stream;
}
