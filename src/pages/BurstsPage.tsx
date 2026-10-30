import { Check, Layers, LoaderCircle, Lock, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { HdrBadge } from '../components/ui';
import { isHdr } from '../components/MediaTile';
import { bytes, dateTime, plural } from '../lib/format';
import type { Burst, GalleryIndex, Item, Status } from '../types';

/**
 * Ráfagas: capturas casi iguales del mismo juego hechas en pocos segundos. Se marca la
 * que conservar (por defecto la de más detalle) y el resto va a la papelera de Windows.
 */
export default function BurstsPage({
  index,
  status,
  onOpenItems,
}: {
  index: GalleryIndex;
  status: Status | null;
  onOpenItems: (items: Item[], start: number) => void;
}) {
  const [bursts, setBursts] = useState<Burst[] | null>(null);
  const [keep, setKeep] = useState<Record<string, Set<string>>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const steamOpen = status?.steamRunning !== false;
  const byId = useMemo(() => new Map(index.items.map((i) => [i.id, i])), [index.items]);

  useEffect(() => {
    let alive = true;
    window.gallery.item
      .bursts()
      .then((b) => {
        if (!alive) return;
        setBursts(b);
        setKeep((prev) => {
          const next: Record<string, Set<string>> = {};
          for (const g of b) next[g.ids[0]] = prev[g.ids[0]] || new Set([g.best]);
          return next;
        });
      })
      .catch((e: Error) => setMsg(e.message));
    return () => {
      alive = false;
    };
  }, [index.scannedAt]);

  const live = (bursts || []).map((g) => ({ ...g, items: g.ids.map((id) => byId.get(id)).filter((i): i is Item => !!i) })).filter((g) => g.items.length > 1);
  const discard = (g: (typeof live)[number]) => g.items.filter((i) => !keep[g.ids[0]]?.has(i.id));
  const total = live.reduce((a, g) => a + discard(g).length, 0);
  const totalBytes = live.reduce((a, g) => a + discard(g).reduce((b, i) => b + i.size, 0), 0);

  const toggle = (gk: string, id: string) =>
    setKeep((k) => {
      const s = new Set(k[gk]);
      if (s.has(id)) s.delete(id);
      else s.add(id);
      return { ...k, [gk]: s };
    });

  const trash = async (groups: typeof live) => {
    const ids = groups.flatMap((g) => discard(g).map((i) => i.id));
    if (!ids.length) return;
    setBusy(true);
    setMsg(null);
    try {
      const n = await window.gallery.item.trash(ids);
      setMsg(`${plural(n, 'captura enviada', 'capturas enviadas')} a la papelera de Windows.`);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1600px] px-8 py-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-strong">
            <Layers className="size-6 text-brand" />
            Ráfagas
          </h1>
          <p className="mt-1 max-w-3xl text-sm text-muted">
            Capturas casi iguales del mismo juego hechas con menos de 30 s de diferencia. Marca las que quieres conservar (por defecto la de más detalle); las demás
            van a la papelera de Windows, de donde se pueden recuperar.
          </p>
        </div>
        {live.length > 0 && (
          <button
            type="button"
            disabled={busy || steamOpen || !total}
            onClick={() => trash(live)}
            className="flex items-center gap-2 rounded-md bg-danger px-4 py-2 text-sm font-medium text-white hover:bg-danger/85 disabled:opacity-40"
          >
            <Trash2 className="size-4" />
            Descartar {total} ({bytes(totalBytes)}) de todas
          </button>
        )}
      </div>

      {steamOpen && live.length > 0 && (
        <div className="mt-4 flex items-center gap-2 rounded-md bg-warn/10 px-3 py-2 text-sm text-warn">
          <Lock className="size-4" />
          Cierra Steam para descartar capturas: así nunca se toca algo que esté usando.
        </div>
      )}
      {msg && <div className="mt-4 rounded-md bg-input px-3 py-2 text-sm text-normal">{msg}</div>}

      {!bursts && (
        <div className="flex items-center gap-2 py-16 text-sm text-muted">
          <LoaderCircle className="size-4 animate-spin" />
          Comparando capturas…
        </div>
      )}
      {bursts && !live.length && <p className="py-16 text-center text-sm text-muted">No hay ráfagas: ninguna captura se parece demasiado a la anterior.</p>}

      {live.map((g) => {
        const gk = g.ids[0];
        const drop = discard(g);
        return (
          <section key={gk} className="mt-6 rounded-lg bg-side p-4">
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <span className="font-semibold text-strong">{index.games[g.appId]?.name}</span>
              <span className="text-sm text-muted">
                {dateTime(g.date)} · {plural(g.items.length, 'captura', 'capturas')}
              </span>
              <button
                type="button"
                disabled={busy || steamOpen || !drop.length}
                onClick={() => trash([g])}
                className="ml-auto flex items-center gap-1.5 rounded-md bg-btn px-3 py-1.5 text-sm text-strong hover:bg-danger disabled:opacity-40"
              >
                <Trash2 className="size-4" />
                Descartar {drop.length}
              </button>
            </div>
            <div className="grid-media">
              {g.items.map((it, i) => {
                const kept = keep[gk]?.has(it.id);
                return (
                  <div key={it.id} className={`group relative aspect-video overflow-hidden rounded-md ring-2 ${kept ? 'ring-ok' : 'opacity-60 ring-transparent'}`}>
                    <button type="button" className="h-full w-full" onClick={() => onOpenItems(g.items, i)} title="Ver en grande">
                      <img src={`mg://thumb/${it.id}`} alt="" loading="lazy" className="h-full w-full object-cover" />
                    </button>
                    <div className="absolute left-1.5 top-1.5">{isHdr(it) && <HdrBadge />}</div>
                    <button
                      type="button"
                      onClick={() => toggle(gk, it.id)}
                      className={`absolute right-1.5 top-1.5 flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium ${kept ? 'bg-ok text-white' : 'bg-black/70 text-white/80'}`}
                      title={kept ? 'Se conserva' : 'Se descartará'}
                    >
                      {kept && <Check className="size-3" />}
                      {kept ? 'Conservar' : 'Descartar'}
                    </button>
                    <span className="absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 text-xs text-white">{bytes(it.size)}</span>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
