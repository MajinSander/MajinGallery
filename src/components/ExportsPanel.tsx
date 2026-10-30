import { Check, FolderOpen, GripVertical, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { bytes, duration } from '../lib/format';
import type { ExportJob } from '../types';

/** Exportaciones en curso y terminadas. Un MP4 terminado se puede arrastrar directamente a Discord. */
export default function ExportsPanel() {
  const [jobs, setJobs] = useState<ExportJob[]>([]);

  useEffect(() => {
    window.gallery.exports.list().then(setJobs).catch(() => {});
    return window.gallery.on('export:update', (job) =>
      setJobs((list) => {
        const i = list.findIndex((j) => j.id === job.id);
        if (i < 0) return [...list, job];
        const next = list.slice();
        next[i] = job;
        return next;
      }),
    );
  }, []);

  if (!jobs.length) return null;

  const dismiss = (id: string) => {
    setJobs((list) => list.filter((j) => j.id !== id));
    window.gallery.exports.dismiss(id).catch(() => {});
  };

  return (
    <div className="animate-fade-in fixed bottom-20 right-3 z-[60] w-96 space-y-2">
      {jobs.map((j) => (
        <div
          key={j.id}
          draggable={j.state === 'done'}
          onDragStart={(e) => {
            e.preventDefault();
            window.gallery.exports.startDrag(j.id);
          }}
          className={`rounded-lg bg-float p-3 text-sm shadow-xl ring-1 ring-black/40 ${j.state === 'done' ? 'cursor-grab active:cursor-grabbing' : ''}`}
          title={j.state === 'done' ? 'Arrástralo a Discord, a una carpeta o a cualquier programa' : undefined}
        >
          <div className="flex items-start gap-2">
            {j.state === 'running' && <LoaderCircle className="mt-0.5 size-4 shrink-0 animate-spin text-brand" />}
            {j.state === 'done' && <GripVertical className="mt-0.5 size-4 shrink-0 text-faint" />}
            {(j.state === 'error' || j.state === 'canceled') && <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" />}
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium text-strong">{j.name}</div>
              <div className="mt-0.5 text-xs text-muted">
                {j.state === 'running' && `Exportando · ${duration(j.duration)} · ~${bytes(j.size)}`}
                {j.state === 'done' && (
                  <span className="flex items-center gap-1">
                    <Check className="size-3.5 text-ok" />
                    {duration(j.duration)} · {bytes(j.size)} · arrástralo donde quieras
                  </span>
                )}
                {j.state === 'canceled' && 'Cancelada'}
                {j.state === 'error' && <span className="text-warn">{j.error}</span>}
              </div>
              {j.state === 'done' && j.missing > 0 && (
                <div className="mt-1 text-xs text-warn">Steam ya había borrado {j.missing} trozos de 3 s de ese tramo.</div>
              )}
            </div>
            {j.state === 'done' && (
              <button
                type="button"
                onClick={() => window.gallery.exports.reveal(j.id).catch(() => {})}
                className="grid size-7 shrink-0 place-items-center rounded-md text-muted hover:bg-hover hover:text-normal"
                title="Mostrar en el Explorador"
              >
                <FolderOpen className="size-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => (j.state === 'running' ? window.gallery.exports.cancel(j.id).catch(() => {}) : dismiss(j.id))}
              className="grid size-7 shrink-0 place-items-center rounded-md text-muted hover:bg-hover hover:text-normal"
              title={j.state === 'running' ? 'Cancelar' : 'Quitar de la lista'}
            >
              <X className="size-4" />
            </button>
          </div>
          {j.state === 'running' && (
            <div className="mt-2 h-1 overflow-hidden rounded-full bg-input">
              <div className="h-full rounded-full bg-brand transition-[width]" style={{ width: `${Math.round(j.progress * 100)}%` }} />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
