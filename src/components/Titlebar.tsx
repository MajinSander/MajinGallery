import { ArrowDownToLine, LoaderCircle, Lock, RefreshCw, RotateCw, Sun, SunDim, Tv } from 'lucide-react';
import logo from '../assets/logo.png';
import type { Status, UpdateStatus } from '../types';

function SteamChip({ running }: { running: boolean | null | undefined }) {
  if (running == null) {
    return <span className="flex items-center gap-1.5 text-faint">Comprobando Steam…</span>;
  }
  return running ? (
    <span
      className="flex items-center gap-1.5 rounded bg-warn/15 px-2 py-0.5 text-warn"
      title="Mientras Steam esté abierto, MajinGallery solo lee: nunca bloquea, mueve ni borra sus archivos. Las operaciones que muevan contenido esperarán a que lo cierres."
    >
      <Lock className="size-3" />
      Steam abierto · solo lectura
    </span>
  ) : (
    <span className="flex items-center gap-1.5 text-muted" title="Steam está cerrado.">
      <span className="size-2 rounded-full bg-ok" />
      Steam cerrado
    </span>
  );
}

/** Aviso de versión nueva: se descarga sola y se instala al reiniciar (o al cerrar la app). */
function UpdateChip({ st }: { st: UpdateStatus | null }) {
  if (!st) return null;
  if (st.state === 'downloading') {
    return (
      <span className="flex items-center gap-1.5 text-muted" title="Se instalará al reiniciar MajinGallery">
        <ArrowDownToLine className="size-3.5" />
        Descargando v{st.version}… {Math.round((st.progress || 0) * 100)}%
      </span>
    );
  }
  if (st.state === 'ready' || st.state === 'available') {
    return (
      <button
        type="button"
        onClick={() => (st.state === 'ready' ? window.gallery.updates.install() : window.gallery.updates.open()).catch(() => {})}
        className="flex items-center gap-1.5 rounded bg-ok/20 px-2 py-0.5 font-medium text-ok hover:bg-ok/30"
        title={st.state === 'ready' ? 'Reinicia MajinGallery con la versión nueva' : 'Abre la página de descarga (la versión portable no se actualiza sola)'}
      >
        {st.state === 'ready' ? <RotateCw className="size-3.5" /> : <ArrowDownToLine className="size-3.5" />}
        {st.state === 'ready' ? `Reiniciar para actualizar a v${st.version}` : `v${st.version} disponible`}
      </button>
    );
  }
  return null;
}

export default function Titlebar({
  status,
  hdrDisplay,
  update,
  onRescan,
  onTv,
}: {
  status: Status | null;
  hdrDisplay: boolean;
  update: UpdateStatus | null;
  onRescan: () => void;
  onTv: () => void;
}) {
  return (
    <header className="drag flex h-8 shrink-0 items-center gap-4 bg-rail pl-3 pr-[150px] text-xs">
      <div className="flex items-center gap-2 font-semibold text-strong">
        <img src={logo} alt="" className="size-[18px] rounded" />
        MajinGallery
      </div>
      <div className="ml-auto flex items-center gap-4">
        <UpdateChip st={update} />
        <SteamChip running={status?.steamRunning} />
        <button
          type="button"
          onClick={onTv}
          className="flex items-center gap-1.5 rounded px-1.5 py-0.5 text-muted hover:bg-white/10 hover:text-strong"
          title="Modo TV: pantalla completa para manejar con el mando (Start en el mando)"
        >
          <Tv className="size-3.5" />
          Modo TV
        </button>
        <span
          className={`flex items-center gap-1.5 ${hdrDisplay ? 'text-hdr' : 'text-muted'}`}
          title={
            hdrDisplay
              ? 'La pantalla está en HDR: las capturas AVIF y los clips se ven con su brillo y color reales.'
              : 'La pantalla está en SDR: el contenido HDR se muestra adaptado. Activa HDR en Configuración de Windows > Pantalla para verlo tal cual.'
          }
        >
          {hdrDisplay ? <Sun className="size-3.5" /> : <SunDim className="size-3.5" />}
          {hdrDisplay ? 'Pantalla HDR' : 'Pantalla SDR'}
        </span>
        <button
          type="button"
          onClick={onRescan}
          disabled={status?.scanning}
          className="flex items-center gap-1.5 rounded px-1.5 py-0.5 text-muted hover:bg-white/10 hover:text-strong disabled:opacity-70"
          title="Volver a leer las carpetas de Steam"
        >
          {status?.scanning ? <LoaderCircle className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
          {status?.scanning ? 'Actualizando…' : 'Actualizar'}
        </button>
      </div>
    </header>
  );
}
