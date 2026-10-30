import { LoaderCircle, TriangleAlert } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import ExportsPanel from './components/ExportsPanel';
import Sidebar from './components/Sidebar';
import Titlebar from './components/Titlebar';
import Viewer from './components/Viewer';
import { useGallery, useHdrDisplay } from './lib/hooks';
import GamePage from './pages/GamePage';
import Home from './pages/Home';
import type { Item, Kind } from './types';

type Route = { view: 'home' } | { view: 'game'; appId: string; tab: Kind };

export default function App() {
  const { index, status, loaded } = useGallery();
  const hdrDisplay = useHdrDisplay();
  const [route, setRoute] = useState<Route>({ view: 'home' });
  const [viewer, setViewer] = useState<{ items: Item[]; start: number } | null>(null);

  const games = useMemo(() => (index ? Object.values(index.games).sort((a, b) => b.last - a.last) : []), [index]);
  const gameItems = useMemo(
    () => (index && route.view === 'game' ? index.items.filter((i) => i.appId === route.appId) : []),
    [index, route],
  );

  const openGame = useCallback(
    (appId: string) => {
      const g = index?.games[appId];
      const tab: Kind = g && !g.counts.shot ? (g.counts.clip ? 'clip' : 'rec') : 'shot';
      setRoute({ view: 'game', appId, tab });
      document.getElementById('main')?.scrollTo({ top: 0 });
    },
    [index],
  );

  const openItems = useCallback((items: Item[], start: number) => setViewer({ items, start }), []);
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
      />
    );
  } else {
    content = <Home index={index} games={games} onGame={openGame} onOpenItems={openItems} />;
  }

  return (
    <div className="flex h-full flex-col">
      <Titlebar status={status} hdrDisplay={hdrDisplay} onRescan={() => window.gallery.index.rescan()} />
      <div className="flex min-h-0 flex-1">
        <Sidebar
          games={games}
          current={route.view === 'game' ? route.appId : null}
          onHome={() => setRoute({ view: 'home' })}
          onGame={openGame}
        />
        <main id="main" className="min-w-0 flex-1 overflow-y-auto rounded-tl-lg bg-main">
          {content}
        </main>
      </div>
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
      <ExportsPanel />
    </div>
  );
}
