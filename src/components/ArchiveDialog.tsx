import { Camera, Clapperboard, CloudUpload, Lock, TriangleAlert, Video, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { bytes, plural } from '../lib/format';
import type { ArchiveMode, ArchiveSelection, Kind, Settings, Status } from '../types';

const KINDS: { kind: Kind; label: string; icon: React.ReactNode }[] = [
  { kind: 'shot', label: 'Capturas', icon: <Camera className="size-4" /> },
  { kind: 'clip', label: 'Clips', icon: <Clapperboard className="size-4" /> },
  { kind: 'rec', label: 'Grabaciones', icon: <Video className="size-4" /> },
];

/** Copiar o mover a Google Drive un juego entero o toda la biblioteca. */
export default function ArchiveDialog({
  title,
  selection,
  counts,
  settings,
  status,
  onClose,
  onOpenSettings,
}: {
  title: string;
  selection: Omit<ArchiveSelection, 'kinds'>;
  counts: Record<Kind, number>;
  settings: Settings | null;
  status: Status | null;
  onClose: () => void;
  onOpenSettings: () => void;
}) {
  const [kinds, setKinds] = useState<Record<Kind, boolean>>(() => {
    const k = settings?.archiveKinds || { shot: true, clip: true, rec: false };
    return { shot: k.shot && counts.shot > 0, clip: k.clip && counts.clip > 0, rec: k.rec && counts.rec > 0 };
  });
  const [mode, setMode] = useState<ArchiveMode>('copy');
  const [plan, setPlan] = useState<{ count: number; bytes: number; done: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const chosen = KINDS.filter((k) => kinds[k.kind]).map((k) => k.kind);
  const steamOpen = status?.steamRunning !== false;

  useEffect(() => {
    let alive = true;
    setPlan(null);
    if (!chosen.length) return;
    window.gallery.archive
      .plan({ ...selection, kinds: chosen }, mode)
      .then((p) => alive && setPlan(p))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [chosen.join(), mode, selection.appId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      await window.gallery.archive.start({ ...selection, kinds: chosen }, mode);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="animate-fade-in fixed inset-0 z-[70] grid place-items-center bg-black/60 p-6" onMouseDown={onClose}>
      <div className="w-full max-w-lg rounded-lg bg-main p-5 shadow-2xl ring-1 ring-black/40" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-strong">
              <CloudUpload className="size-5 text-brand" />
              Llevar a Google Drive
            </h2>
            <p className="mt-0.5 text-sm text-muted">{title}</p>
          </div>
          <button type="button" onClick={onClose} className="grid size-8 place-items-center rounded-md text-muted hover:bg-hover hover:text-normal" title="Cerrar">
            <X className="size-5" />
          </button>
        </div>

        {!settings?.archiveDir ? (
          <div className="mt-5 rounded-md bg-input p-4 text-sm text-normal">
            Primero elige en qué carpeta de Google Drive se guarda la copia.
            <button type="button" onClick={onOpenSettings} className="mt-3 block rounded-md bg-brand px-3 py-1.5 font-medium text-white hover:bg-brand-hover">
              Ir a Ajustes
            </button>
          </div>
        ) : (
          <>
            <div className="mt-5 text-xs font-semibold uppercase tracking-wide text-muted">Qué</div>
            <div className="mt-2 flex flex-wrap gap-2">
              {KINDS.map((k) => (
                <label
                  key={k.kind}
                  className={`flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-sm ring-1 ${
                    kinds[k.kind] ? 'bg-brand/15 text-strong ring-brand' : 'bg-input text-muted ring-transparent'
                  } ${counts[k.kind] ? '' : 'pointer-events-none opacity-40'}`}
                >
                  <input
                    type="checkbox"
                    className="accent-brand"
                    checked={kinds[k.kind]}
                    disabled={!counts[k.kind]}
                    onChange={(e) => setKinds({ ...kinds, [k.kind]: e.target.checked })}
                  />
                  {k.icon}
                  {k.label} ({counts[k.kind]})
                </label>
              ))}
            </div>

            <div className="mt-5 text-xs font-semibold uppercase tracking-wide text-muted">Cómo</div>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <ModeCard
                active={mode === 'copy'}
                onClick={() => setMode('copy')}
                title="Copiar"
                text="Copia de seguridad. Todo sigue también en Steam."
              />
              <ModeCard
                active={mode === 'move'}
                onClick={() => setMode('move')}
                title="Mover"
                text="Libera espacio: se borra de Steam solo después de comprobar que la copia es idéntica."
              />
            </div>
            {mode === 'move' && steamOpen && (
              <div className="mt-3 flex items-start gap-2 rounded-md bg-warn/10 p-3 text-sm text-warn">
                <Lock className="mt-0.5 size-4 shrink-0" />
                Cierra Steam para mover: así nunca se borra algo que esté usando. Copiar sí se puede con Steam abierto.
              </div>
            )}
            {mode === 'move' && kinds.rec && (
              <p className="mt-3 text-xs text-muted">
                Las grabaciones se guardan como MP4 (mismo vídeo, sin recodificar). En Steam dejarán de verse, pero aquí seguirán apareciendo y se podrán reproducir desde Drive.
              </p>
            )}

            <div className="mt-5 rounded-md bg-input px-4 py-3 text-sm">
              {!chosen.length ? (
                <span className="text-muted">Elige al menos un tipo.</span>
              ) : !plan ? (
                <span className="text-muted">Calculando…</span>
              ) : plan.count ? (
                <span className="text-normal">
                  {plural(plan.count, 'elemento', 'elementos')} · {bytes(plan.bytes)}
                  {plan.done > 0 && <span className="text-muted"> · {plan.done} ya estaban en Drive</span>}
                </span>
              ) : (
                <span className="text-ok">Todo esto ya está en Drive.</span>
              )}
              <div className="mt-1 truncate text-xs text-faint" title={settings.archiveDir}>
                Destino: {settings.archiveDir}
              </div>
            </div>

            {error && (
              <div className="mt-3 flex items-start gap-2 text-sm text-danger-text">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                {error}
              </div>
            )}

            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={onClose} className="rounded-md px-4 py-2 text-sm text-normal hover:underline">
                Cancelar
              </button>
              <button
                type="button"
                onClick={start}
                disabled={busy || !plan || !plan.count || (mode === 'move' && steamOpen)}
                className={`rounded-md px-4 py-2 text-sm font-medium text-white disabled:opacity-40 ${mode === 'move' ? 'bg-danger hover:bg-danger/85' : 'bg-brand hover:bg-brand-hover'}`}
              >
                {mode === 'move' ? 'Mover a Drive' : 'Copiar a Drive'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function ModeCard({ active, onClick, title, text }: { active: boolean; onClick: () => void; title: string; text: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-md p-3 text-left ring-1 ${active ? 'bg-brand/15 ring-brand' : 'bg-input ring-transparent hover:ring-line-strong'}`}
    >
      <div className="text-sm font-semibold text-strong">{title}</div>
      <div className="mt-0.5 text-xs text-muted">{text}</div>
    </button>
  );
}
