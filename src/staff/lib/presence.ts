// Only a person counts as activity. A page that refreshes itself must not keep an unattended screen signed in.

let last = Date.now();
let talking = false;
const seen = () => { last = Date.now(); };
for (const kind of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) window.addEventListener(kind, seen, { capture: true, passive: true });

/** During a call nobody touches the keyboard, and nobody has left. */
export function onCall(yes: boolean): void {
  if (talking && !yes) seen();
  talking = yes;
}
export const quietFor = () => (talking ? 0 : Date.now() - last);
export const isActive = () => quietFor() < 60_000;
