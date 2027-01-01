// L1349 : la bulle, une seule pour la page : le texte entier de ce qui porte `data-bulle`, au survol, au focus du clavier et au toucher. Elle reste dans
// l'écran ; Échap la ferme avant tout le reste.
const bulle = document.getElementById('bulle');
let porteur = null;

export function fermerBulle() {
  if (!porteur) return false;
  porteur.removeAttribute('aria-describedby');
  porteur = null;
  bulle.hidden = true;
  return true;
}
function montrer(e) {
  if (e === porteur) return;
  fermerBulle();
  if (!e) return;
  porteur = e;
  (e.closest('dialog') ?? document.body).append(bulle); // un détail ouvert passe devant la page : la bulle y entre
  bulle.textContent = e.dataset.bulle;
  bulle.hidden = false;
  e.setAttribute('aria-describedby', 'bulle');
  placer(e);
}
function placer(e) {
  const r = e.getBoundingClientRect(), b = bulle.getBoundingClientRect(), large = document.documentElement.clientWidth, haut = document.documentElement.clientHeight;
  const dessous = r.bottom + 10 + b.height <= haut;
  bulle.style.left = `${Math.max(8, Math.min(r.left, large - b.width - 8))}px`;
  bulle.style.top = `${Math.max(8, Math.min(dessous ? r.bottom + 10 : r.top - b.height - 10, haut - b.height - 8))}px`;
}
/** Après une mise à jour : la bulle suit son porteur, ou se ferme s'il n'est plus là. */
export function suivreBulle() {
  if (porteur && !porteur.isConnected) fermerBulle();
  else if (porteur && bulle.textContent !== porteur.dataset.bulle) bulle.textContent = porteur.dataset.bulle ?? '';
}

const cible = (ev) => ev.target.closest?.('[data-bulle]') ?? null;
document.addEventListener('pointerover', (ev) => { if (ev.pointerType === 'mouse') montrer(cible(ev)); });
document.addEventListener('pointerup', (ev) => { if (ev.pointerType !== 'mouse') { const e = cible(ev); if (e === porteur) fermerBulle(); else montrer(e); } });
document.addEventListener('focusin', (ev) => { if (ev.target.matches(':focus-visible')) montrer(cible(ev)); });
document.addEventListener('focusout', fermerBulle);
/** Atteindre une carte au clavier fait défiler la page : la bulle la suit, tant que la carte est à l'écran. Hors du clavier, défiler la ferme. */
addEventListener('scroll', () => {
  const r = porteur?.matches(':focus-visible') ? porteur.getBoundingClientRect() : null;
  if (r && r.bottom > 0 && r.top < document.documentElement.clientHeight) placer(porteur); else fermerBulle();
}, { passive: true });
