import { Camera, Clapperboard, CloudUpload, Video } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import MediaTile, { isHdr } from '../components/MediaTile';
import { Segmented } from '../components/ui';
import { bytes, day, dayKey, plural } from '../lib/format';
import type { Game, Item, Kind } from '../types';

const TAB_INFO: Record<Kind, { label: string; empty: string }> = {
  shot: { label: 'Capturas', empty: 'No hay capturas de este juego.' },
  clip: { label: 'Clips', empty: 'No has guardado clips de este juego.' },
  rec: {
    label: 'Grabaciones',
    empty: 'No hay grabaciones en segundo plano de este juego. Steam las va borrando según el límite de espacio que tengas configurado.',
  },
};

export default function GamePage({
  game,
  items,
  tab,
  onTab,
  onOpenItems,
  onArchive,
}: {
  game: Game;
  items: Item[];
  tab: Kind;
  onTab: (k: Kind) => void;
  onOpenItems: (items: Item[], start: number) => void;
  onArchive: () => void;
}) {
  const [onlyHdr, setOnlyHdr] = useState(false);
  const [heroBroken, setHeroBroken] = useState(false);
  const [logoBroken, setLogoBroken] = useState(false);
  useEffect(() => {
    setHeroBroken(false);
    setLogoBroken(false);
  }, [game.appId]);

  const list = useMemo(() => items.filter((i) => i.kind === tab && (!onlyHdr || isHdr(i))), [items, tab, onlyHdr]);
  const groups = useMemo(() => {
    const out: { key: string; date: number; items: Item[]; offset: number }[] = [];
    list.forEach((it, i) => {
      const k = dayKey(it.date);
      const last = out[out.length - 1];
      if (last && last.key === k) last.items.push(it);
      else out.push({ key: k, date: it.date, items: [it], offset: i });
    });
    return out;
  }, [list]);

  const hdrInTab = items.filter((i) => i.kind === tab && isHdr(i)).length;
  const hero = !heroBroken && (game.hero || game.header);
  const logo = !logoBroken && game.logo;

  return (
    <div>
      <div className="relative h-[clamp(11rem,26vh,20rem)] overflow-hidden bg-input">
        {hero && <img src={hero} alt="" className="absolute inset-0 h-full w-full object-cover" onError={() => setHeroBroken(true)} />}
        <div className="absolute inset-0 bg-gradient-to-t from-main via-main/30 to-transparent" />
        <div className="absolute inset-x-8 bottom-5 flex items-end">
          {logo ? (
            <img
              src={logo}
              alt={game.name}
              className="max-h-[clamp(4rem,11vh,8rem)] max-w-[min(26rem,45%)] object-contain drop-shadow-[0_4px_16px_rgba(0,0,0,0.6)]"
              onError={() => setLogoBroken(true)}
            />
          ) : (
            <h1 className="text-4xl font-bold text-strong drop-shadow-lg">{game.name}</h1>
          )}
        </div>
      </div>

      <div className="mx-auto max-w-[1800px] px-8 pb-10">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 py-4">
          <div className="min-w-0">
            {logo && <h1 className="truncate text-xl font-bold text-strong">{game.name}</h1>}
            <div className="text-sm text-muted">
              {bytes(game.size)} en este PC{game.drive ? ` · ${bytes(game.drive)} en Drive` : ''} · {game.installed ? 'instalado' : 'no instalado'} · appid {game.appId}
            </div>
          </div>
          <div className="ml-auto flex items-center gap-3">
            <button
              type="button"
              onClick={onArchive}
              className="flex items-center gap-1.5 rounded-md bg-btn px-3 py-1.5 text-sm font-medium text-strong hover:bg-btn-hover"
              title="Copiar o mover este juego a Google Drive"
            >
              <CloudUpload className="size-4" />
              Drive
            </button>
            {hdrInTab > 0 && (
              <label className="flex cursor-pointer items-center gap-2 text-sm text-muted">
                <input type="checkbox" checked={onlyHdr} onChange={(e) => setOnlyHdr(e.target.checked)} className="accent-brand" />
                Solo HDR ({hdrInTab})
              </label>
            )}
            <Segmented<Kind>
              value={tab}
              onChange={onTab}
              options={[
                { value: 'shot', label: <><Camera className="size-4" />Capturas {game.counts.shot}</>, disabled: !game.counts.shot },
                { value: 'clip', label: <><Clapperboard className="size-4" />Clips {game.counts.clip}</>, disabled: !game.counts.clip },
                { value: 'rec', label: <><Video className="size-4" />Grabaciones {game.counts.rec}</>, disabled: !game.counts.rec },
              ]}
            />
          </div>
        </div>

        {!list.length && <p className="py-16 text-center text-sm text-muted">{TAB_INFO[tab].empty}</p>}

        {groups.map((g) => (
          <section key={g.key} className="day-group pt-4">
            <h2 className="mb-2.5 flex items-baseline gap-2 text-sm font-semibold text-normal">
              {day(g.date)}
              <span className="text-xs font-normal text-faint">{plural(g.items.length, 'elemento', 'elementos')}</span>
            </h2>
            <div className="grid-media">
              {g.items.map((it, i) => (
                <MediaTile key={it.id} item={it} game={game} onOpen={() => onOpenItems(list, g.offset + i)} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
