import { FolderHeart, Pencil, Star, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import MediaTile from '../components/MediaTile';
import { day, dayKey, plural } from '../lib/format';
import type { Album, GalleryIndex, Item } from '../types';

/** Favoritos (album = null) o un álbum: elementos de cualquier juego, agrupados por día. */
export default function AlbumPage({
  index,
  album,
  ids,
  onOpenItems,
  onDeleted,
}: {
  index: GalleryIndex;
  album: Album | null;
  ids: string[];
  onOpenItems: (items: Item[], start: number) => void;
  onDeleted: () => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(album?.name || '');
  const byId = useMemo(() => new Map(index.items.map((i) => [i.id, i])), [index.items]);
  const items = useMemo(
    () =>
      ids
        .map((id) => byId.get(id))
        .filter((i): i is Item => !!i)
        .sort((a, b) => b.date - a.date),
    [ids, byId],
  );
  const missing = ids.length - items.length;
  const groups = useMemo(() => {
    const out: { key: string; date: number; items: Item[]; offset: number }[] = [];
    items.forEach((it, i) => {
      const k = dayKey(it.date);
      const last = out[out.length - 1];
      if (last && last.key === k) last.items.push(it);
      else out.push({ key: k, date: it.date, items: [it], offset: i });
    });
    return out;
  }, [items]);

  const rename = () => {
    if (!album) return;
    window.gallery.library
      .renameAlbum(album.id, name)
      .then(() => setRenaming(false))
      .catch(() => {});
  };

  return (
    <div className="mx-auto max-w-[1800px] px-8 py-7">
      <div className="flex flex-wrap items-center gap-3">
        {album ? <FolderHeart className="size-7 text-brand" /> : <Star className="size-7 text-hdr" fill="currentColor" />}
        {renaming && album ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              rename();
            }}
          >
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={rename}
              onKeyDown={(e) => e.key === 'Escape' && setRenaming(false)}
              className="rounded bg-input px-2 py-1 text-2xl font-bold text-strong outline-none"
            />
          </form>
        ) : (
          <h1 className="text-2xl font-bold text-strong">{album ? album.name : 'Favoritos'}</h1>
        )}
        <span className="text-sm text-muted">{plural(items.length, 'elemento', 'elementos')}</span>
        {album && (
          <div className="ml-auto flex gap-1">
            <button
              type="button"
              onClick={() => {
                setName(album.name);
                setRenaming(true);
              }}
              className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm text-muted hover:bg-hover hover:text-normal"
            >
              <Pencil className="size-4" />
              Renombrar
            </button>
            <button
              type="button"
              onClick={() => {
                if (confirm(`¿Borrar el álbum «${album.name}»? Las capturas y vídeos no se tocan.`)) {
                  window.gallery.library.deleteAlbum(album.id).then(onDeleted).catch(() => {});
                }
              }}
              className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm text-muted hover:bg-danger/15 hover:text-danger-text"
            >
              <Trash2 className="size-4" />
              Borrar álbum
            </button>
          </div>
        )}
      </div>
      {missing > 0 && <p className="mt-2 text-xs text-faint">{plural(missing, 'elemento ya no existe', 'elementos ya no existen')} (Steam los borró).</p>}

      {!items.length && (
        <p className="py-16 text-center text-sm text-muted">
          {album ? 'Este álbum está vacío. Añade capturas o vídeos desde el visor con el botón de álbum.' : 'Marca capturas o vídeos con la estrella (tecla S) en el visor.'}
        </p>
      )}

      {groups.map((g) => (
        <section key={g.key} className="day-group pt-5">
          <h2 className="mb-2.5 text-sm font-semibold text-normal">{day(g.date)}</h2>
          <div className="grid-media">
            {g.items.map((it, i) => (
              <MediaTile key={it.id} item={it} game={index.games[it.appId]} showGame onOpen={() => onOpenItems(items, g.offset + i)} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
