// Mando (Xbox, PlayStation…) → teclas. Así todo lo que ya se maneja con teclado
// (visor, reproductor, modo TV) funciona también con el mando, sin código aparte.
//
//   Cruceta / stick izq.  → flechas            A / ✕  → Enter       B / ○ → Escape
//   X / □ → espacio (play/pausa)               Y / △  → S (favorito)
//   LB / RB → RePág / AvPág (anterior / siguiente, cambiar de pestaña)
//   LT / RT → Mayús+← / Mayús+→ (saltar 10 s)  View / Share → I (información)
//   Start / Options → abrir o cerrar el modo TV
import { useEffect } from 'react';

type KeyDef = { key: string; shift?: boolean };

const BUTTONS: Record<number, KeyDef | 'tv'> = {
  0: { key: 'Enter' },
  1: { key: 'Escape' },
  2: { key: ' ' },
  3: { key: 's' },
  4: { key: 'PageUp' },
  5: { key: 'PageDown' },
  6: { key: 'ArrowLeft', shift: true },
  7: { key: 'ArrowRight', shift: true },
  8: { key: 'i' },
  9: 'tv',
  12: { key: 'ArrowUp' },
  13: { key: 'ArrowDown' },
  14: { key: 'ArrowLeft' },
  15: { key: 'ArrowRight' },
};
// Botones que se repiten al mantenerlos (navegar por cuadrículas y buscar en vídeos).
const REPEATS = new Set([6, 7, 12, 13, 14, 15]);
const FIRST_REPEAT = 380;
const NEXT_REPEAT = 110;
const DEAD = 0.55;

export function pressKey({ key, shift }: KeyDef) {
  const target = (document.activeElement as HTMLElement | null) || document.body;
  target.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey: !!shift, bubbles: true, cancelable: true }));
}

/** Escucha los mandos conectados. onTv se llama con Start. */
export function useGamepadKeys(onTv: () => void) {
  useEffect(() => {
    let raf = 0;
    const held = new Map<number, number>(); // botón -> instante de la próxima repetición
    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (!document.hasFocus()) return;
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      const pressed = new Set<number>();
      for (const gp of pads) {
        if (!gp) continue;
        gp.buttons.forEach((b, i) => {
          if (b.pressed || b.value > 0.5) pressed.add(i);
        });
        // El stick izquierdo hace de cruceta.
        const [x = 0, y = 0] = gp.axes;
        if (y < -DEAD) pressed.add(12);
        if (y > DEAD) pressed.add(13);
        if (x < -DEAD) pressed.add(14);
        if (x > DEAD) pressed.add(15);
      }
      const now = performance.now();
      for (const i of pressed) {
        const def = BUTTONS[i];
        if (!def) continue;
        const next = held.get(i);
        if (next === undefined) {
          held.set(i, now + FIRST_REPEAT);
          if (def === 'tv') onTv();
          else pressKey(def);
        } else if (REPEATS.has(i) && def !== 'tv' && now >= next) {
          held.set(i, now + NEXT_REPEAT);
          pressKey(def);
        }
      }
      for (const i of [...held.keys()]) if (!pressed.has(i)) held.delete(i);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [onTv]);
}
