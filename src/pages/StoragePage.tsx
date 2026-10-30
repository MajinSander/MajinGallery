import { CloudUpload, HardDrive, Trash2, TriangleAlert, Video } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ArchiveBadge } from '../components/MediaTile';
import { bytes, dateTime, duration, plural } from '../lib/format';
import type { Game, GalleryIndex, Kind, StorageInfo, VideoItem } from '../types';

const KIND_COLOR: Record<Kind, string> = { shot: 'bg-brand', clip: 'bg-hdr', rec: 'bg-danger' };
const KIND_LABEL: Record<Kind, string> = { shot: 'Capturas', clip: 'Clips', rec: 'Grabaciones' };

export type ArchiveRequest = { title: string; appId?: string; counts: Record<Kind, number> };

export default function StoragePage({
  index,
  onGame,
  onArchive,
}: {
  index: GalleryIndex;
  onGame: (appId: string) => void;
  onArchive: (req: ArchiveRequest) => void;
}) {
  const [info, setInfo] = useState<StorageInfo | null>(null);
  const [cacheCleared, setCacheCleared] = useState(false);
  useEffect(() => {
    window.gallery.storage.get().then(setInfo).catch(() => {});
  }, [index.scannedAt, cacheCleared]);

  const local = index.items.filter((i) => !(i.archive && i.archive.state === 'moved'));
  const totals = useMemo(() => {
    const t = { local: 0, drive: 0, byKind: { shot: 0, clip: 0, rec: 0 } as Record<Kind, number>, counts: { shot: 0, clip: 0, rec: 0 } as Record<Kind, number> };
    for (const i of index.items) {
      if (i.archive) t.drive += i.archive.bytes || 0;
      if (i.archive && i.archive.state === 'moved') continue;
      t.local += i.size;
      t.byKind[i.kind] += i.size;
      t.counts[i.kind]++;
    }
    return t;
  }, [index.items]);

  const perGame = useMemo(() => {
    const rows = new Map<string, { game: Game; byKind: Record<Kind, number>; total: number }>();
    for (const i of local) {
      const g = index.games[i.appId];
      if (!g) continue;
      const r = rows.get(i.appId) || { game: g, byKind: { shot: 0, clip: 0, rec: 0 }, total: 0 };
      r.byKind[i.kind] += i.size;
      r.total += i.size;
      rows.set(i.appId, r);
    }
    return [...rows.values()].sort((a, b) => b.total - a.total);
  }, [local, index.games]);
  const maxGame = perGame[0]?.total || 1;

  // Grabaciones en segundo plano: Steam borra las más antiguas cuando pasa de su límite.
  const recs = useMemo(
    () => local.filter((i): i is VideoItem => i.kind === 'rec').sort((a, b) => a.date - b.date),
    [local],
  );
  const recMinutes = recs.reduce((a, r) => a + r.duration / 60, 0);
  const keepMin = info?.recording[0]?.keepMin || null;

  return (
    <div className="mx-auto max-w-[1400px] space-y-6 px-8 py-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-strong">Almacenamiento</h1>
          <p className="mt-1 text-sm text-muted">
            {bytes(totals.local)} en este PC · {bytes(totals.drive)} en Google Drive
          </p>
        </div>
        <button
          type="button"
          onClick={() => onArchive({ title: 'Toda la biblioteca', counts: totals.counts })}
          className="flex items-center gap-2 rounded-md bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-hover"
        >
          <CloudUpload className="size-4" />
          Llevar a Drive…
        </button>
      </div>

      <section>
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">Discos</h2>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {(info?.drives || []).map((d) => {
            const used = d.total - d.free;
            const pct = d.total ? used / d.total : 0;
            const low = d.total > 0 && d.free / d.total < 0.12;
            return (
              <div key={d.root} className="rounded-lg bg-side p-4">
                <div className="flex items-center gap-2">
                  <HardDrive className={`size-5 ${low ? 'text-warn' : 'text-muted'}`} />
                  <span className="font-semibold text-strong">{d.root.replace(/\\$/, '')}</span>
                  <span className="truncate text-xs text-muted">{d.purposes.join(' · ')}</span>
                </div>
                {d.offline ? (
                  <div className="mt-3 text-sm text-warn">No disponible</div>
                ) : (
                  <>
                    <div className="mt-3 h-2 overflow-hidden rounded-full bg-input">
                      <div className={`h-full rounded-full ${low ? 'bg-warn' : 'bg-brand'}`} style={{ width: `${pct * 100}%` }} />
                    </div>
                    <div className={`mt-1.5 text-xs ${low ? 'text-warn' : 'text-muted'}`}>
                      {bytes(d.free)} libres de {bytes(d.total)}
                      {low && ' · casi lleno'}
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <section className="rounded-lg bg-side p-4">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <h2 className="flex items-center gap-2 font-semibold text-strong">
            <Video className="size-5 text-danger" />
            Grabación en segundo plano
          </h2>
          <span className="text-sm text-muted">
            {plural(recs.length, 'grabación', 'grabaciones')} · {duration(recMinutes * 60)} · {bytes(totals.byKind.rec)}
            {keepMin && ` · Steam guarda como máximo ${duration(keepMin * 60)}`}
          </span>
        </div>
        {keepMin && (
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-input" title="Cuando se llena, Steam borra lo más antiguo">
            <div className="h-full rounded-full bg-danger" style={{ width: `${Math.min(100, (recMinutes / keepMin) * 100)}%` }} />
          </div>
        )}
        <p className="mt-2 text-xs text-muted">
          Steam va borrando lo más antiguo para hacer sitio. Si una partida te importa, guárdala antes: expórtala, o cópiala a Drive.
        </p>
        <div className="mt-3 divide-y divide-line">
          {recs.map((r, i) => (
            <div key={r.id} className="flex items-center gap-3 py-2 text-sm">
              <span className="w-56 shrink-0 text-normal">{dateTime(r.date)}</span>
              <span className="w-20 shrink-0 tabular-nums text-muted">{duration(r.duration)}</span>
              <span className="w-20 shrink-0 tabular-nums text-muted">{bytes(r.size)}</span>
              <span className="min-w-0 flex-1 truncate text-muted">{index.games[r.appId]?.name}</span>
              {i === 0 && recs.length > 1 && <span className="shrink-0 rounded bg-danger/15 px-2 py-0.5 text-xs text-danger-text">Steam borrará esta primero</span>}
              {r.archive && <ArchiveBadge state={r.archive.state} />}
            </div>
          ))}
          {!recs.length && <div className="py-2 text-sm text-faint">No hay grabaciones en segundo plano.</div>}
        </div>
      </section>

      <section>
        <div className="mb-3 flex items-center gap-4">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">Por juego (en este PC)</h2>
          <div className="flex gap-3 text-xs text-muted">
            {(['shot', 'clip', 'rec'] as Kind[]).map((k) => (
              <span key={k} className="flex items-center gap-1.5">
                <span className={`size-2.5 rounded-sm ${KIND_COLOR[k]}`} />
                {KIND_LABEL[k]} {bytes(totals.byKind[k])}
              </span>
            ))}
          </div>
        </div>
        <div className="divide-y divide-line rounded-lg bg-side">
          {perGame.map(({ game, byKind, total }) => (
            <div key={game.appId} className="flex items-center gap-3 px-4 py-2.5">
              <button type="button" onClick={() => onGame(game.appId)} className="flex w-72 shrink-0 items-center gap-2.5 text-left hover:underline">
                <div className="h-9 w-6 shrink-0 overflow-hidden rounded-sm bg-input">{game.cover && <img src={game.cover} alt="" className="h-full w-full object-cover" loading="lazy" />}</div>
                <span className="truncate text-sm font-medium text-normal">{game.name}</span>
              </button>
              <div className="flex h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-input">
                {(['shot', 'clip', 'rec'] as Kind[]).map((k) =>
                  byKind[k] ? <div key={k} className={KIND_COLOR[k]} style={{ width: `${(byKind[k] / maxGame) * 100}%` }} title={`${KIND_LABEL[k]}: ${bytes(byKind[k])}`} /> : null,
                )}
              </div>
              <span className="w-20 shrink-0 text-right text-sm tabular-nums text-normal">{bytes(total)}</span>
              <span className="w-24 shrink-0 text-right text-xs tabular-nums text-muted" title="En Google Drive">
                {game.drive ? `☁ ${bytes(game.drive)}` : ''}
              </span>
              <button
                type="button"
                onClick={() => onArchive({ title: game.name, appId: game.appId, counts: game.counts })}
                className="grid size-8 shrink-0 place-items-center rounded-md text-muted hover:bg-hover hover:text-normal"
                title="Llevar a Drive"
              >
                <CloudUpload className="size-4" />
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="flex flex-wrap items-center gap-3 rounded-lg bg-side p-4 text-sm">
        <span className="text-normal">Caché de vistas previas de vídeo</span>
        <span className="text-muted">{bytes(info?.cache || 0)}</span>
        <button
          type="button"
          onClick={() => window.gallery.storage.clearCache().then(() => setCacheCleared((v) => !v))}
          className="ml-auto flex items-center gap-1.5 rounded-md bg-btn px-3 py-1.5 text-sm text-strong hover:bg-btn-hover"
        >
          <Trash2 className="size-4" />
          Vaciar
        </button>
      </section>

      {info?.drives.some((d) => d.total && d.free / d.total < 0.12) && (
        <p className="flex items-center gap-2 text-xs text-warn">
          <TriangleAlert className="size-4" />
          Algún disco está casi lleno. Mover a Drive las grabaciones o clips antiguos libera espacio sin perder nada.
        </p>
      )}
    </div>
  );
}
