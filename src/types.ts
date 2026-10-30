export type Kind = 'shot' | 'clip' | 'rec';

export interface Original {
  file: string;
  ext: string;
  size: number;
  format?: string;
  hdr: boolean;
  primaries?: string;
  transfer?: string;
}

/** Carpeta DASH de Steam: fragmentos chunk-streamN-XXXXX.m4s de `segDur` segundos. */
export interface StreamInfo {
  first: number;
  last: number;
  pad: number;
  segDur: number;
  /** Instante (s) del primer fragmento dentro de la grabación. */
  start: number;
  end: number;
  vcodec: string;
  acodec: string | null;
  width?: number;
  height?: number;
  /** Bits por componente del HEVC real (8 = SDR, 10 = HDR). */
  bitDepth?: number | null;
}

export interface Marker {
  t: number;
  type: string;
}

interface BaseItem {
  id: string;
  kind: Kind;
  appId: string;
  account: string;
  date: number;
  size: number;
}

export interface Shot extends BaseItem {
  kind: 'shot';
  file: string | null;
  width?: number;
  height?: number;
  caption?: string;
  original?: Original;
}

export interface VideoItem extends BaseItem {
  kind: 'clip' | 'rec';
  title?: string;
  dir: string;
  videoDir: string;
  thumb?: string;
  duration: number;
  hdr: boolean;
  live: boolean;
  recordedAt?: number;
  stream: StreamInfo;
  markers: Marker[];
}

export type Item = Shot | VideoItem;

export interface Game {
  appId: string;
  name: string;
  installed: boolean;
  counts: Record<Kind, number>;
  hdr: number;
  size: number;
  last: number;
  cover?: string | null;
  hero?: string | null;
  logo?: string | null;
  header?: string | null;
}

export interface GalleryIndex {
  scannedAt: number;
  games: Record<string, Game>;
  items: Item[];
}

export interface ExportJob {
  id: string;
  itemId: string;
  name: string;
  file: string;
  state: 'running' | 'done' | 'error' | 'canceled';
  progress: number;
  size: number;
  duration: number;
  missing: number;
  error: string | null;
}

export interface UpdateStatus {
  state: 'off' | 'idle' | 'checking' | 'downloading' | 'ready' | 'available';
  current: string;
  portable: boolean;
  version?: string;
  progress?: number;
  url?: string;
}

export interface Status {
  steamRunning: boolean | null;
  steamRoot: string | null;
  accounts: { id: string; name: string }[];
  recordingDirs: string[];
  uncompressedDirs: string[];
  scanning: boolean;
  scannedAt: number | null;
  error: string | null;
}

declare global {
  interface Window {
    gallery: {
      index: {
        get(): Promise<{ index: GalleryIndex | null; status: Status }>;
        rescan(): Promise<void>;
      };
      status(): Promise<Status>;
      item: {
        reveal(id: string, which?: 'orig'): Promise<void>;
        copyImage(id: string): Promise<void>;
        copyPath(id: string, which?: 'orig'): Promise<void>;
        startDrag(id: string, which?: 'orig'): void;
      };
      exports: {
        start(id: string, from: number, to: number): Promise<ExportJob>;
        list(): Promise<ExportJob[]>;
        cancel(id: string): Promise<void>;
        dismiss(id: string): Promise<void>;
        reveal(id: string): Promise<void>;
        openFolder(): Promise<void>;
        startDrag(id: string): void;
      };
      updates: {
        get(): Promise<UpdateStatus>;
        check(): Promise<void>;
        install(): Promise<void>;
        open(): Promise<void>;
      };
      app: {
        openLogs(): Promise<void>;
        openDataFolder(): Promise<void>;
      };
      on(channel: 'index:updated', cb: (index: GalleryIndex) => void): () => void;
      on(channel: 'status:changed', cb: (status: Status) => void): () => void;
      on(channel: 'export:update', cb: (job: ExportJob) => void): () => void;
      on(channel: 'update:status', cb: (st: UpdateStatus) => void): () => void;
    };
  }
}
