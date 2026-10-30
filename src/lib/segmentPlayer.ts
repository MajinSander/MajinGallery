import type { StreamInfo } from '../types';

// Reproductor de las carpetas DASH de Steam con Media Source Extensions.
//
// No usamos dash.js porque el session.mpd de Steam no cuadra con el estándar: los
// fragmentos llevan tiempos absolutos de la grabación (p. ej. 4416 s) y el mpd no
// declara presentationTimeOffset, así que un reproductor DASH los colocaría mal.
// Aquí sabemos cómo son: fragmentos de `segDur` segundos, uno de vídeo (stream0)
// y otro de audio (stream1) por número, y desplazamos todo con timestampOffset
// para que el vídeo empiece en 0. El HEVC de 10 bits pasa tal cual al
// decodificador de la GPU, que es lo que permite verlo en HDR.

const AHEAD = 15; // segundos a precargar por delante
const BEHIND = 20; // segundos que conservamos por detrás antes de liberar memoria

export class PlaybackError extends Error {
  constructor(message: string, readonly code: 'codec' | 'network' | 'decode') {
    super(message);
  }
}

function waitIdle(sb: SourceBuffer): Promise<void> {
  if (!sb.updating) return Promise.resolve();
  return new Promise((r) => sb.addEventListener('updateend', () => r(), { once: true }));
}

function run(sb: SourceBuffer, op: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = () => {
      sb.removeEventListener('error', fail);
      resolve();
    };
    const fail = () => {
      sb.removeEventListener('updateend', done);
      reject(new PlaybackError('El navegador no ha podido decodificar el fragmento.', 'decode'));
    };
    sb.addEventListener('updateend', done, { once: true });
    sb.addEventListener('error', fail, { once: true });
    try {
      op();
    } catch (e) {
      sb.removeEventListener('updateend', done);
      sb.removeEventListener('error', fail);
      reject(e);
    }
  });
}

export function canPlay(s: StreamInfo): boolean {
  return MediaSource.isTypeSupported(`video/mp4; codecs="${s.vcodec}"`);
}

export class SegmentPlayer {
  private ms = new MediaSource();
  private url = '';
  private vb: SourceBuffer | null = null;
  private ab: SourceBuffer | null = null;
  private next = 0; // índice (desde 0) del siguiente fragmento a cargar
  private gen = 0; // cambia en cada salto: invalida las descargas en curso
  private pumping = false;
  private destroyed = false;
  private ended = false;
  missing = 0; // fragmentos que Steam ya había borrado

  constructor(
    private video: HTMLVideoElement,
    private base: string,
    private s: StreamInfo,
    private onError: (e: PlaybackError) => void,
  ) {}

  get duration() {
    return this.s.end - this.s.start;
  }

  private get count() {
    return this.s.last - this.s.first + 1;
  }

  private segUrl(stream: number, idx: number) {
    const n = String(this.s.first + idx).padStart(this.s.pad, '0');
    return `${this.base}/chunk-stream${stream}-${n}.m4s`;
  }

  private async fetchBuf(url: string): Promise<ArrayBuffer | null> {
    const res = await fetch(url);
    if (res.status === 404) return null;
    if (!res.ok) throw new PlaybackError(`No se pudo leer ${url}`, 'network');
    return res.arrayBuffer();
  }

  async open() {
    const vtype = `video/mp4; codecs="${this.s.vcodec}"`;
    if (!MediaSource.isTypeSupported(vtype)) {
      throw new PlaybackError('Este equipo no puede decodificar HEVC por hardware.', 'codec');
    }
    this.url = URL.createObjectURL(this.ms);
    this.video.src = this.url;
    await new Promise<void>((r) => this.ms.addEventListener('sourceopen', () => r(), { once: true }));
    if (this.destroyed) return;
    this.ms.duration = this.duration;

    this.vb = this.ms.addSourceBuffer(vtype);
    this.vb.timestampOffset = -this.s.start;
    const atype = this.s.acodec ? `audio/mp4; codecs="${this.s.acodec}"` : null;
    if (atype && MediaSource.isTypeSupported(atype)) {
      this.ab = this.ms.addSourceBuffer(atype);
      this.ab.timestampOffset = -this.s.start;
    }

    const [vi, ai] = await Promise.all([
      this.fetchBuf(`${this.base}/init-stream0.m4s`),
      this.ab ? this.fetchBuf(`${this.base}/init-stream1.m4s`) : null,
    ]);
    if (!vi) throw new PlaybackError('Falta el segmento de inicio del vídeo.', 'network');
    await run(this.vb, () => this.vb!.appendBuffer(vi));
    if (this.ab && ai) await run(this.ab, () => this.ab!.appendBuffer(ai));

    this.video.addEventListener('timeupdate', this.pump);
    this.video.addEventListener('seeking', this.onSeeking);
    this.video.addEventListener('waiting', this.onWaiting);
    this.pump();
  }

  destroy() {
    this.destroyed = true;
    this.gen++;
    this.video.removeEventListener('timeupdate', this.pump);
    this.video.removeEventListener('seeking', this.onSeeking);
    this.video.removeEventListener('waiting', this.onWaiting);
    this.video.removeAttribute('src');
    this.video.load();
    if (this.url) URL.revokeObjectURL(this.url);
  }

  /** Final del tramo cargado que contiene `t` (o `t` si no está cargado). */
  private bufferedEnd(t: number): number {
    const b = this.vb?.buffered;
    if (!b) return t;
    for (let i = 0; i < b.length; i++) {
      if (t >= b.start(i) - 0.1 && t <= b.end(i)) return b.end(i);
    }
    return t;
  }

  private onSeeking = () => {
    const t = this.video.currentTime;
    const end = this.bufferedEnd(t);
    this.gen++;
    // Si el salto cae en algo ya cargado seguimos desde el final de ese tramo.
    this.next = Math.min(this.count, Math.floor((end > t ? end : t) / this.s.segDur + (end > t ? 0.5 : 0)));
    this.pump();
  };

  // Si Steam borró un fragmento, el vídeo se queda esperando en el hueco: lo saltamos.
  private onWaiting = () => {
    const b = this.vb?.buffered;
    if (!b) return;
    const t = this.video.currentTime;
    for (let i = 0; i < b.length; i++) {
      if (b.start(i) > t && b.start(i) - t < this.s.segDur * 2) {
        this.video.currentTime = b.start(i) + 0.05;
        return;
      }
    }
  };

  private async evict(t: number) {
    for (const sb of [this.vb, this.ab]) {
      if (!sb || !sb.buffered.length) continue;
      const from = sb.buffered.start(0);
      if (from < t - BEHIND) {
        await waitIdle(sb);
        await run(sb, () => sb.remove(from, t - BEHIND));
      }
    }
  }

  private async append(sb: SourceBuffer, buf: ArrayBuffer) {
    await waitIdle(sb);
    try {
      await run(sb, () => sb.appendBuffer(buf));
    } catch (e) {
      // Memoria del búfer llena: soltamos lo de atrás y reintentamos una vez.
      if (!(e instanceof DOMException && e.name === 'QuotaExceededError')) throw e;
      const t = this.video.currentTime;
      if (sb.buffered.length && sb.buffered.start(0) < t - 2) await run(sb, () => sb.remove(0, t - 2));
      await run(sb, () => sb.appendBuffer(buf));
    }
  }

  private pump = async () => {
    if (this.pumping || this.destroyed || !this.vb) return;
    this.pumping = true;
    try {
      while (!this.destroyed) {
        const t = this.video.currentTime;
        if (this.next >= this.count) {
          if (!this.ended && this.ms.readyState === 'open' && !this.vb.updating && !this.ab?.updating) {
            this.ms.endOfStream();
            this.ended = true;
          }
          break;
        }
        if (this.bufferedEnd(t) - t > AHEAD) break;
        const gen = this.gen;
        const idx = this.next;
        const [v, a] = await Promise.all([this.fetchBuf(this.segUrl(0, idx)), this.ab ? this.fetchBuf(this.segUrl(1, idx)) : null]);
        if (gen !== this.gen || this.destroyed) continue;
        this.next = idx + 1;
        if (!v) {
          this.missing++;
          continue;
        }
        this.ended = false;
        await this.evict(t);
        await this.append(this.vb, v);
        if (this.ab && a) await this.append(this.ab, a);
      }
    } catch (e) {
      if (!this.destroyed) this.onError(e instanceof PlaybackError ? e : new PlaybackError(String((e as Error).message || e), 'decode'));
    } finally {
      this.pumping = false;
    }
  };
}
