import { CalendarDays, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import MediaTile, { isHdr } from '../components/MediaTile';
import { Segmented } from '../components/ui';
import { day, dayKey, plural } from '../lib/format';
import { useLib } from '../lib/hooks';
import type { GalleryIndex, Item, Kind } from '../types';

type KindFilter = 'all' | Kind;
type Where = 'all' | 'pc' | 'drive';

const monthFmt = new Intl.DateTimeFormat('es-ES', { month: 'long' });
const monthKey = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className={`flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-sm ${checked ? 'bg-brand/20 text-strong' : 'text-muted hover:text-normal'}`}>
      <input type="checkbox" className="accent-brand" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

/** Toda la biblioteca por fecha, de cualquier juego, con filtros y búsqueda en notas y marcadores. */
export default function TimelinePage({ index, onOpenItems }: { index: GalleryIndex; onOpenItems: (items: Item[], start: number) => void }) {
  const { fav, notes, marks } = useLib();
  const [kind, setKind] = useState<KindFilter>('all');
  const [onlyHdr, setOnlyHdr] = useState(false);
  const [onlyFav, setOnlyFav] = useState(false);
  const [onlyNotes, setOnlyNotes] = useState(false);
  const [where, setWhere] = useState<Where>('all');
  const [q, setQ] = useState('');

  const list = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return index.items.filter((it) => {
      if (kind !== 'all' && it.kind !== kind) return false;
      if (onlyHdr && !isHdr(it)) return false;
      if (onlyFav && !fav.has(it.id)) return false;
      const annotated = !!notes[it.id] || !!marks[it.id]?.length;
      if (onlyNotes && !annotated) return false;
      const moved = it.archive?.state === 'moved';
      if (where === 'pc' && moved) return false;
      if (where === 'drive' && !it.archive) return false;
      if (words.length) {
        const text = [
          index.games[it.appId]?.name,
          notes[it.id],
          ...(marks[it.id] || []).map((m) => m.label),
          it.kind !== 'shot' ? it.title : it.caption,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!words.every((w) => text.includes(w))) return false;
      }
      return true;
    });
  }, [index, kind, onlyHdr, onlyFav, onlyNotes, where, q, fav, notes, marks]);

  const groups = useMemo(() => {
    const out: { key: string; month: string; date: number; items: Item[]; offset: number }[] = [];
    list.forEach((it, i) => {
      const k = dayKey(it.date);
      const last = out[out.length - 1];
      if (last && last.key === k) last.items.push(it);
      else out.push({ key: k, month: monthKey(it.date), date: it.date, items: [it], offset: i });
    });
    return out;
  }, [list]);

  // Índice de meses para saltar: año → [{ mes, nº }]
  const months = useMemo(() => {
    const years = new Map<number, { key: string; label: string; count: number }[]>();
    for (const g of groups) {
      const y = new Date(g.date).getFullYear();
      const ms = years.get(y) || [];
      const m = ms.find((x) => x.key === g.month);
      if (m) m.count += g.items.length;
      else ms.push({ key: g.month, label: monthFmt.format(g.date), count: g.items.length });
      years.set(y, ms);
    }
    return [...years.entries()];
  }, [groups]);

  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  // Salta al día elegido o, si ese día no hay nada, al anterior más cercano.
  const jumpToDate = (value: string) => {
    if (!value) return;
    const end = new Date(`${value}T23:59:59`).getTime();
    const g = groups.find((x) => x.date <= end) || groups[groups.length - 1];
    if (g) jump(`d-${g.key}`);
  };

  const seenMonth = new Set<string>();
  const filtered = kind !== 'all' || onlyHdr || onlyFav || onlyNotes || where !== 'all' || q;

  return (
    <div className="mx-auto flex max-w-[1900px] gap-6 px-8 py-7">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 className="text-2xl font-bold text-strong">Línea temporal</h1>
          <span className="text-sm text-muted">{plural(list.length, 'elemento', 'elementos')}</span>
        </div>

        <div className="sticky top-0 z-10 -mx-2 mt-3 flex flex-wrap items-center gap-2 bg-main/95 px-2 py-2 backdrop-blur">
          <label className="flex w-72 items-center gap-2 rounded-md bg-input px-2 py-1.5 text-sm">
            <Search className="size-4 shrink-0 text-faint" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Buscar juego, notas, marcadores…"
              className="w-full bg-transparent text-normal outline-none placeholder:text-faint"
            />
            {q && (
              <button type="button" onClick={() => setQ('')} className="text-faint hover:text-normal" title="Borrar búsqueda">
                <X className="size-4" />
              </button>
            )}
          </label>
          <Segmented<KindFilter>
            value={kind}
            onChange={setKind}
            options={[
              { value: 'all', label: 'Todo' },
              { value: 'shot', label: 'Capturas' },
              { value: 'clip', label: 'Clips' },
              { value: 'rec', label: 'Grabaciones' },
            ]}
          />
          <Segmented<Where>
            value={where}
            onChange={setWhere}
            options={[
              { value: 'all', label: 'Todas' },
              { value: 'pc', label: 'En este PC' },
              { value: 'drive', label: 'En Drive' },
            ]}
          />
          <Check label="HDR" checked={onlyHdr} onChange={setOnlyHdr} />
          <Check label="Favoritos" checked={onlyFav} onChange={setOnlyFav} />
          <Check label="Con notas" checked={onlyNotes} onChange={setOnlyNotes} />
          <label className="ml-auto flex items-center gap-2 text-sm text-muted" title="Ir a un día">
            <CalendarDays className="size-4" />
            <input type="date" onChange={(e) => jumpToDate(e.target.value)} className="rounded-md bg-input px-2 py-1 text-normal [color-scheme:dark]" />
          </label>
        </div>

        {!list.length && <p className="py-16 text-center text-sm text-muted">{filtered ? 'Nada coincide con los filtros.' : 'Todavía no hay nada.'}</p>}

        {groups.map((g) => {
          const firstOfMonth = !seenMonth.has(g.month);
          seenMonth.add(g.month);
          return (
            <section key={g.key} id={`d-${g.key}`} className="day-group scroll-mt-16 pt-5">
              {firstOfMonth && <div id={`m-${g.month}`} className="scroll-mt-16" />}
              <h2 className="mb-2.5 flex items-baseline gap-2 text-sm font-semibold text-normal">
                {day(g.date)}
                <span className="text-xs font-normal text-faint">{plural(g.items.length, 'elemento', 'elementos')}</span>
              </h2>
              <div className="grid-media">
                {g.items.map((it, i) => (
                  <MediaTile key={it.id} item={it} game={index.games[it.appId]} showGame onOpen={() => onOpenItems(list, g.offset + i)} />
                ))}
              </div>
            </section>
          );
        })}
      </div>

      <aside className="sticky top-4 hidden max-h-[calc(100vh-6rem)] w-40 shrink-0 self-start overflow-y-auto scroll-thin xl:block">
        {months.map(([year, ms]) => (
          <div key={year} className="mb-3">
            <div className="px-2 pb-1 text-xs font-semibold text-faint">{year}</div>
            {ms.map((m) => (
              <button
                key={m.key}
                type="button"
                onClick={() => jump(`m-${m.key}`)}
                className="flex w-full items-center justify-between rounded px-2 py-1 text-left text-sm capitalize text-muted hover:bg-hover hover:text-normal"
              >
                {m.label}
                <span className="text-xs tabular-nums text-faint">{m.count}</span>
              </button>
            ))}
          </div>
        ))}
      </aside>
    </div>
  );
}
