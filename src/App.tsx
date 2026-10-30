import { LoaderCircle, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import ArchiveDialog from './components/ArchiveDialog';
import ExportsPanel from './components/ExportsPanel';
import Sidebar, { type NavTarget } from './components/Sidebar';
import Titlebar from './components/Titlebar';
import TvMode from './components/TvMode';
import Viewer from './components/Viewer';
import { useGamepadKeys } from './lib/gamepad';
import { LibraryContext, useGallery, useHdrDisplay, useLibrary, useSettings, useUpdateStatus } from './lib/hooks';
import AlbumPage from './pages/AlbumPage';
import BurstsPage from './pages/BurstsPage';
import GamePage from './pages/GamePage';
import Home from './pages/Home';
import SettingsPage from './pages/SettingsPage';
import StoragePage, { type ArchiveRequest } from './pages/StoragePage';
import TimelinePage from './pages/TimelinePage';
import type { Item, Kind } from './types';

type Route = NavTarget | { view: 'game'; appId: string; tab: Kind };

export default function App() {
  const { index, status, loaded } = useGallery();
  const hdrDisplay = useHdrDisplay();
  const settings = useSettings();
  const lib = useLibrary();
  const update = useUpdateStatus();
  const [route, setRoute] = useState<Route>({ view: 'home' });
  const [viewer, setViewer] = useState<{ items: Item[]; start: number } | null>(null);
  const [archiveReq, setArchiveReq] = useState<ArchiveRequest | null>(null);
  const [tv, setTv] = useState(false);

  const libCtx = useMemo(() => ({ ...lib, fav: new Set(lib.favorites) }), [lib]);
  const games = useMemo(() => (index ? Object.values(index.games).sort((a, b) => b.last - a.last) : []), [index]);
  const gameItems = useMemo(
    () => (index && route.view === 'game' ? index.items.filter((i) => i.appId === route.appId) : []),
    [index, route],
  );

  const scrollTop = () => document.getElementById('main')?.scrollTo({ top: 0 });
  const nav = useCallback((t: NavTarget) => {
    setRoute(t);
    scrollTop();
  }, []);
  const openGame = useCallback(
    (appId: string) => {
      const g = index?.games[appId];
      const tab: Kind = g && !g.counts.shot ? (g.counts.clip ? 'clip' : 'rec') : 'shot';
      setRoute({ view: 'game', appId, tab });
      scrollTop();
    },
    [index],
  );
  const openItems = useCallback((items: Item[], start: number) => setViewer({ items, start }), []);

  // Modo TV: pantalla completa de verdad (la ventana entera, no solo un elemento).
  const toggleTv = useCallback(() => {
    setTv((on) => {
      window.gallery.win.setFullScreen(!on).catch(() => {});
      return !on;
    });
  }, []);
  useGamepadKeys(toggleTv);

  useEffect(() => {
    const offNav = window.gallery.on('nav:game', (appId) => {
      setViewer(null);
      openGame(appId);
    });
    const offTv = window.gallery.on('tv:toggle', (on) => {
      setTv(on);
      window.gallery.win.setFullScreen(on).catch(() => {});
    });
    return () => {
      offNav();
      offTv();
    };
  }, [openGame]);

  const current = route.view === 'game' ? route.appId : route.view === 'album' ? `album:${route.id}` : route.view;
  const game = route.view === 'game' ? index?.games[route.appId] : undefined;

  let content: React.ReactNode;
  if (!loaded || (!index && status?.scanning)) {
    content = (
      <div className="grid h-full place-items-center text-muted">
        <div className="flex items-center gap-3">
          <LoaderCircle className="size-5 animate-spin" />
          Leyendo tu galería de Steam…
        </div>
      </div>
    );
  } else if (route.view === 'settings') {
    content = <SettingsPage settings={settings} update={update} onTv={toggleTv} />;
  } else if (!index) {
    content = (
      <div className="grid h-full place-items-center p-8">
        <div className="max-w-md text-center text-sm text-muted">
          <TriangleAlert className="mx-auto mb-3 size-8 text-warn" />
          {status?.error || 'No se ha podido leer la galería.'}
        </div>
      </div>
    );
  } else if (route.view === 'game' && game) {
    content = (
      <GamePage
        game={game}
        items={gameItems}
        tab={route.tab}
        onTab={(tab) => setRoute({ ...route, tab })}
        onOpenItems={openItems}
        onArchive={() => setArchiveReq({ title: game.name, appId: game.appId, counts: game.counts })}
      />
    );
  } else if (route.view === 'timeline') {
    content = <TimelinePage index={index} onOpenItems={openItems} />;
  } else if (route.view === 'bursts') {
    content = <BurstsPage index={index} status={status} onOpenItems={openItems} />;
  } else if (route.view === 'storage') {
    content = <StoragePage index={index} onGame={openGame} onArchive={setArchiveReq} />;
  } else if (route.view === 'fav') {
    content = <AlbumPage key="fav" index={index} album={null} ids={lib.favorites} onOpenItems={openItems} onDeleted={() => nav({ view: 'home' })} />;
  } else if (route.view === 'album' && lib.albums.some((a) => a.id === route.id)) {
    const album = lib.albums.find((a) => a.id === route.id)!;
    content = <AlbumPage key={album.id} index={index} album={album} ids={album.items} onOpenItems={openItems} onDeleted={() => nav({ view: 'home' })} />;
  } else {
    content = <Home index={index} games={games} onGame={openGame} onOpenItems={openItems} />;
  }

  return (
    <LibraryContext.Provider value={libCtx}>
      <div className="flex h-full flex-col">
        <Titlebar status={status} hdrDisplay={hdrDisplay} update={update} onRescan={() => window.gallery.index.rescan()} onTv={toggleTv} />
        <div className="flex min-h-0 flex-1">
          <Sidebar games={games} current={current} onNav={nav} onGame={openGame} />
          <main id="main" className="min-w-0 flex-1 overflow-y-auto rounded-tl-lg bg-main">
            {content}
          </main>
        </div>
        {tv && index && <TvMode index={index} games={games} paused={!!viewer} onOpenItems={openItems} onExit={toggleTv} />}
        {viewer && index && (
          <Viewer
            items={viewer.items}
            start={viewer.start}
            games={index.games}
            accounts={status?.accounts || []}
            hdrDisplay={hdrDisplay}
            onClose={() => setViewer(null)}
          />
        )}
        {archiveReq && (
          <ArchiveDialog
            title={archiveReq.title}
            selection={{ appId: archiveReq.appId }}
            counts={archiveReq.counts}
            settings={settings}
            status={status}
            onClose={() => setArchiveReq(null)}
            onOpenSettings={() => {
              setArchiveReq(null);
              nav({ view: 'settings' });
            }}
          />
        )}
        <ExportsPanel />
      </div>
    </LibraryContext.Provider>
  );
}
