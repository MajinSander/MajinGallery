import { Cloud, FolderOpen, Monitor, RefreshCw, Smartphone, Tv, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { shortDate, time } from '../lib/format';
import type { PhoneStatus, Settings, UpdateStatus } from '../types';

function Section({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <section className="rounded-lg bg-side p-5">
      <h2 className="mb-4 flex items-center gap-2 text-base font-semibold text-strong">
        {icon}
        {title}
      </h2>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

function Toggle({ label, hint, checked, disabled, onChange }: { label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className={`flex items-start justify-between gap-6 ${disabled ? 'opacity-50' : 'cursor-pointer'}`}>
      <span>
        <span className="block text-sm text-normal">{label}</span>
        {hint && <span className="mt-0.5 block text-xs text-muted">{hint}</span>}
      </span>
      <span className="relative mt-0.5 shrink-0">
        <input type="checkbox" className="peer sr-only" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
        <span className="block h-6 w-10 rounded-full bg-btn transition-colors peer-checked:bg-ok" />
        <span className="absolute left-0.5 top-0.5 size-5 rounded-full bg-white transition-transform peer-checked:translate-x-4" />
      </span>
    </label>
  );
}

const btn = 'flex items-center gap-1.5 rounded-md bg-btn px-3 py-1.5 text-sm font-medium text-strong hover:bg-btn-hover disabled:opacity-40';

export default function SettingsPage({ settings, update, onTv }: { settings: Settings | null; update: UpdateStatus | null; onTv: () => void }) {
  if (!settings) return null;
  const set = (patch: Partial<Settings>) => window.gallery.settings.set(patch).catch(() => {});
  const drive = settings.driveRoots;
  return (
    <div className="mx-auto max-w-3xl space-y-5 px-8 py-7">
      <h1 className="text-2xl font-bold text-strong">Ajustes</h1>

      <Section icon={<Cloud className="size-5 text-brand" />} title="Copia en Google Drive">
        <p className="text-sm text-muted">
          MajinGallery guarda la copia en una carpeta de Google Drive para escritorio, que la sube sola a tu nube. Desde cada juego (o desde Almacenamiento) eliges si
          copiar o mover.
        </p>
        <div className="rounded-md bg-input px-4 py-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-faint">Carpeta</div>
          <div className="selectable mt-1 break-all text-sm text-normal">{settings.archiveDir || 'Sin elegir'}</div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btn} onClick={() => window.gallery.settings.chooseArchiveDir().catch(() => {})}>
            <FolderOpen className="size-4" />
            {settings.archiveDir ? 'Cambiar carpeta' : 'Elegir carpeta'}
          </button>
          {drive.map((d) => (
            <button key={d} type="button" className={btn} onClick={() => set({ archiveDir: `${d}\\MajinGallery` })} title={`${d}\\MajinGallery`}>
              Usar {d}\MajinGallery
            </button>
          ))}
          {settings.archiveDir && (
            <button type="button" className={btn} onClick={() => window.gallery.archive.openFolder().catch(() => {})}>
              Abrir
            </button>
          )}
        </div>
        {!drive.length && (
          <p className="text-xs text-warn">
            No veo Google Drive para escritorio abierto (busco una unidad con «Mi unidad»). Ábrelo y vuelve aquí, o elige la carpeta a mano.
          </p>
        )}
        <div>
          <div className="text-sm text-normal">Qué se marca por defecto al copiar</div>
          <div className="mt-2 flex gap-4 text-sm text-muted">
            {(['shot', 'clip', 'rec'] as const).map((k) => (
              <label key={k} className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  className="accent-brand"
                  checked={settings.archiveKinds[k]}
                  onChange={(e) => set({ archiveKinds: { ...settings.archiveKinds, [k]: e.target.checked } })}
                />
                {k === 'shot' ? 'Capturas' : k === 'clip' ? 'Clips' : 'Grabaciones'}
              </label>
            ))}
          </div>
        </div>
      </Section>

      <Section icon={<Monitor className="size-5 text-brand" />} title="Ventana y avisos">
        <Toggle
          label="Al cerrar, seguir en la bandeja del sistema"
          hint="Así te avisa de capturas nuevas y se abre al instante. Para cerrarla del todo: clic derecho en el icono > Salir."
          checked={settings.closeToTray}
          onChange={(v) => set({ closeToTray: v })}
        />
        <Toggle
          label="Iniciar con Windows"
          hint={settings.packaged ? 'Arranca escondida en la bandeja.' : 'Solo en la versión instalada o portable.'}
          checked={settings.startWithWindows}
          disabled={!settings.packaged}
          onChange={(v) => set({ startWithWindows: v })}
        />
        <Toggle
          label="Avisar de capturas y clips nuevos"
          hint="Cuando la app está en segundo plano. Al pulsar el aviso se abre ese juego."
          checked={settings.notifyNew}
          onChange={(v) => set({ notifyNew: v })}
        />
      </Section>

      <PhoneSection enabled={settings.phoneEnabled} onToggle={(v) => set({ phoneEnabled: v })} />

      <Section icon={<Tv className="size-5 text-brand" />} title="Modo TV">
        <p className="text-sm text-muted">
          Pantalla completa con letra grande para la tele, manejable con el mando: cruceta o stick para moverte, A para abrir, B para volver, LB y RB para cambiar de
          pestaña, X para pausar, Y para favorito y Start para entrar o salir.
        </p>
        <button type="button" className={btn} onClick={onTv}>
          <Tv className="size-4" />
          Entrar en modo TV
        </button>
      </Section>

      <Section icon={<RefreshCw className="size-5 text-brand" />} title="Acerca de">
        <div className="text-sm text-normal">
          MajinGallery {settings.version}
          {settings.portable ? ' · portable' : ''}
          {!settings.packaged && ' · desarrollo'}
        </div>
        <div className="text-xs text-muted">
          {update?.state === 'ready'
            ? `La versión ${update.version} está descargada y se instalará al reiniciar.`
            : update?.state === 'available'
              ? `Hay una versión nueva (${update.version}).`
              : update?.state === 'downloading'
                ? `Descargando la versión ${update.version}…`
                : update?.state === 'off'
                  ? 'Las actualizaciones automáticas solo funcionan en la versión instalada o portable.'
                  : 'Busca actualizaciones al abrirse y cada 6 horas.'}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btn} disabled={update?.state === 'off'} onClick={() => window.gallery.updates.check().catch(() => {})}>
            Buscar actualizaciones
          </button>
          <button type="button" className={btn} onClick={() => window.gallery.exports.openFolder().catch(() => {})}>
            Carpeta de exportaciones
          </button>
          <button type="button" className={btn} onClick={() => window.gallery.app.openLogs().catch(() => {})}>
            Ver registro
          </button>
        </div>
      </Section>
    </div>
  );
}

function PhoneSection({ enabled, onToggle }: { enabled: boolean; onToggle: (v: boolean) => void }) {
  const [st, setSt] = useState<PhoneStatus | null>(null);
  const [, tick] = useState(0);
  useEffect(() => {
    window.gallery.phone.get().then(setSt).catch(() => {});
    const off = window.gallery.on('phone:status', setSt);
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => {
      off();
      clearInterval(t);
    };
  }, []);
  const pairing = st?.pairing && st.pairing.expires > Date.now() ? st.pairing : null;
  return (
    <Section icon={<Smartphone className="size-5 text-brand" />} title="App del móvil">
      <p className="text-sm text-muted">
        La app de Android ve tus capturas con las portadas de Steam, las guarda para verlas sin conexión y las exporta o comparte. Solo funciona dentro de tu red de casa
        y solo con los móviles que vincules aquí.
      </p>
      <Toggle
        label="Permitir que el móvil se conecte"
        hint="La primera vez, Windows pregunta si deja a MajinGallery usar la red: marca «Redes privadas»."
        checked={enabled}
        onChange={onToggle}
      />
      {enabled && st && (
        <>
          {st.error && <p className="text-xs text-warn">{st.error}</p>}
          {pairing && (
            <div className="rounded-md bg-brand/15 px-4 py-3">
              <div className="text-sm text-normal">
                <b className="text-strong">{pairing.device}</b> quiere vincularse. Escribe este código en el móvil:
              </div>
              <div className="selectable mt-2 font-mono text-4xl font-bold tracking-[0.3em] text-strong">{pairing.code}</div>
              <div className="mt-1 text-xs text-muted">Caduca en {Math.max(0, Math.ceil((pairing.expires - Date.now()) / 1000))} s</div>
            </div>
          )}
          <div className="rounded-md bg-input px-4 py-3">
            <div className="text-xs font-semibold uppercase tracking-wide text-faint">Dirección de este PC</div>
            <div className="selectable mt-1 text-sm text-normal">
              {st.addresses.length ? st.addresses.map((a) => `${a.address}:${st.port}`).join(' · ') : 'Sin red local'}
            </div>
            <div className="mt-1 text-xs text-muted">La app la encuentra sola; si no, escríbela a mano en la app.</div>
          </div>
          <div>
            <div className="text-sm text-normal">Móviles vinculados</div>
            {st.devices.length ? (
              <ul className="mt-2 divide-y divide-white/5 rounded-md bg-input">
                {st.devices.map((d) => (
                  <li key={d.id} className="flex items-center justify-between gap-3 px-4 py-2">
                    <span>
                      <span className="block text-sm text-normal">{d.name}</span>
                      <span className="block text-xs text-muted">
                        {d.lastSeen ? `Última conexión: ${shortDate(d.lastSeen)}, ${time(d.lastSeen)}` : `Vinculado el ${shortDate(d.created)}`}
                      </span>
                    </span>
                    <button type="button" className={btn} title="Deja de tener acceso" onClick={() => window.gallery.phone.forget(d.id).catch(() => {})}>
                      <X className="size-4" />
                      Olvidar
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-xs text-muted">Ninguno todavía. Abre la app en el móvil, conectado al mismo Wi-Fi, y pulsa «Vincular».</p>
            )}
          </div>
        </>
      )}
    </Section>
  );
}
