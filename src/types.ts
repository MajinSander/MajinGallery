export type Kind = 'shot' | 'clip' | 'rec';

export interface Original {
  file: string;
  ext: string;
  size: number;
  format?: string;
  hdr: boolean;
  primaries?: string;
  transfer?: string;
  /** Bits por canal (10/12 en AVIF HDR, 16 en PNG). */
  bitDepth?: number;
  /** Brillo máximo del contenido (nits), si la captura lo trae. */
  maxCll?: number;
  /** Brillo medio del fotograma más brillante (nits). */
  maxFall?: number;
  /** Pico del monitor de masterización (nits). */
  masteringMax?: number;
  /** false si ni Chromium ni ffmpeg lo pueden leer (JPEG XR). */
  viewable?: boolean;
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

/** En la copia de Drive: "copied" = también en Steam; "moved" = solo en Drive. */
export interface ArchiveInfo {
  state: 'copied' | 'moved';
  at: number;
  bytes: number;
  offline?: boolean;
}

interface BaseItem {
  id: string;
  kind: Kind;
  appId: string;
  account: string;
  date: number;
  size: number;
  archive?: ArchiveInfo;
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
  videoDir: string | null;
  /** Solo si se movió a Drive: el MP4 que sustituye a los fragmentos de Steam. */
  mp4?: string | null;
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
  /** Bytes en este PC. */
  size: number;
  /** Bytes en la copia de Drive. */
  drive: number;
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
  exact?: boolean;
}

export type ArchiveMode = 'copy' | 'move';

export interface ArchiveSelection {
  appId?: string;
  ids?: string[];
  kinds?: Kind[];
}

export interface ArchiveJob {
  id: string;
  mode: ArchiveMode;
  label: string;
  state: 'running' | 'done' | 'error' | 'canceled';
  total: number;
  done: number;
  bytesTotal: number;
  bytesDone: number;
  freed: number;
  current: string | null;
  errors: { name: string; error: string }[];
}

export interface Settings {
  archiveDir: string | null;
  archiveKinds: Record<Kind, boolean>;
  closeToTray: boolean;
  startWithWindows: boolean;
  notifyNew: boolean;
  phoneEnabled: boolean;
  driveRoots: string[];
  packaged: boolean;
  portable: boolean;
  version: string;
  exportsDir: string;
  stillsDir: string;
}

export interface Album {
  id: string;
  name: string;
  items: string[];
  created: number;
  updated: number;
}

/** Marcador propio (los de Steam están en VideoItem.markers). */
export interface UserMark {
  id: string;
  t: number;
  label: string;
}

export interface LibraryData {
  favorites: string[];
  albums: Album[];
  notes: Record<string, string>;
  marks: Record<string, UserMark[]>;
}

export interface Burst {
  appId: string;
  date: number;
  ids: string[];
  /** La sugerida para conservar. */
  best: string;
}

/** Servidor para la app de Android. */
export interface PhoneStatus {
  enabled: boolean;
  port: number;
  error: string | null;
  addresses: { name: string; address: string }[];
  host: string;
  devices: { id: string; name: string; created: number; lastSeen: number | null }[];
  pairing: { code: string; device: string; expires: number } | null;
}

export interface StorageInfo {
  drives: { root: string; purposes: string[]; total: number; free: number; offline?: boolean }[];
  recording: { account: string; dirs: string[]; keepMin: number }[];
  archiveDir: string | null;
  cache: number;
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
        saveFrame(id: string, t: number, bytes: ArrayBuffer): Promise<{ file: string }>;
        revealFile(file: string): Promise<void>;
        exportSdr(id: string): Promise<{ file: string; peak: number }>;
        exportHdr(id: string): Promise<{ file: string }>;
        trash(ids: string[]): Promise<number>;
        bursts(): Promise<Burst[]>;
      };
      exports: {
        start(id: string, from: number, to: number, opts?: { exact?: boolean }): Promise<ExportJob>;
        list(): Promise<ExportJob[]>;
        cancel(id: string): Promise<void>;
        dismiss(id: string): Promise<void>;
        reveal(id: string): Promise<void>;
        openFolder(): Promise<void>;
        startDrag(id: string): void;
      };
      archive: {
        plan(sel: ArchiveSelection, mode: ArchiveMode): Promise<{ count: number; bytes: number; done: number }>;
        start(sel: ArchiveSelection, mode: ArchiveMode): Promise<ArchiveJob>;
        list(): Promise<ArchiveJob[]>;
        cancel(id: string): Promise<void>;
        dismiss(id: string): Promise<void>;
        openFolder(): Promise<void>;
      };
      settings: {
        get(): Promise<Settings>;
        set(patch: Partial<Settings>): Promise<Settings>;
        chooseArchiveDir(): Promise<Settings>;
      };
      library: {
        get(): Promise<LibraryData>;
        toggleFavorite(id: string): Promise<boolean>;
        createAlbum(name: string, ids?: string[]): Promise<Album>;
        renameAlbum(id: string, name: string): Promise<void>;
        deleteAlbum(id: string): Promise<void>;
        addToAlbum(id: string, ids: string[]): Promise<void>;
        removeFromAlbum(id: string, ids: string[]): Promise<void>;
        setNote(id: string, text: string): Promise<void>;
        addMark(id: string, t: number, label: string): Promise<UserMark>;
        removeMark(id: string, markId: string): Promise<void>;
      };
      phone: {
        get(): Promise<PhoneStatus>;
        forget(id: string): Promise<void>;
      };
      storage: {
        get(): Promise<StorageInfo>;
        clearCache(): Promise<void>;
      };
      win: {
        setFullScreen(on: boolean): Promise<void>;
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
      on(channel: 'archive:update', cb: (job: ArchiveJob) => void): () => void;
      on(channel: 'update:status', cb: (st: UpdateStatus) => void): () => void;
      on(channel: 'settings:updated', cb: (s: Settings) => void): () => void;
      on(channel: 'library:updated', cb: (l: LibraryData) => void): () => void;
      on(channel: 'nav:game', cb: (appId: string) => void): () => void;
      on(channel: 'tv:toggle', cb: (on: boolean) => void): () => void;
      on(channel: 'win:fullscreen', cb: (on: boolean) => void): () => void;
      on(channel: 'phone:status', cb: (st: PhoneStatus) => void): () => void;
    };
  }
}
