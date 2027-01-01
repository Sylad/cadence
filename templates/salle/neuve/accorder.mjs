// L1349 : met un élément à l'image d'un nouveau HTML sans recréer ce qui n'a pas changé : le focus, le survol, le défilement et le mouvement des cartes
// restent. Un enfant est reconnu par son `data-cle` ou son `id`, sinon par son rang parmi les autres ; ce que la page pose elle-même est laissé.
const cleDe = (n) => n.dataset?.cle || n.id || null;

function attributs(a, b) {
  for (const { name } of [...a.attributes]) if (!b.hasAttribute(name) && name !== 'aria-describedby') a.removeAttribute(name);
  for (const { name, value } of b.attributes) if (a.getAttribute(name) !== value) a.setAttribute(name, value);
}
function noeud(a, b) {
  if (a.dataset?.mesure !== undefined) return; // ce que la page mesure et écrit elle-même
  if (a.nodeType !== 1) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return; }
  attributs(a, b);
  if (a.id !== 'eau') enfants(a, b);
}
function enfants(a, b) {
  const nommes = new Map(), autres = [];
  for (const n of a.childNodes) { const cle = cleDe(n); if (cle && !nommes.has(cle)) nommes.set(cle, n); else autres.push(n); }
  const voulus = [...b.childNodes].map((n) => {
    const cle = cleDe(n), i = cle ? -1 : autres.findIndex((x) => x.nodeName === n.nodeName), vieux = cle ? nommes.get(cle) : autres[i];
    if (vieux?.nodeName !== n.nodeName) return n;
    if (cle) nommes.delete(cle); else autres.splice(i, 1);
    noeud(vieux, n);
    return vieux;
  });
  for (const n of [...nommes.values(), ...autres]) n.remove();
  voulus.forEach((n, i) => { if (a.childNodes[i] !== n) a.insertBefore(n, a.childNodes[i] ?? null); });
}

/** `element` prend le contenu de `html` ; le focus reste à son élément, ou à la carte de même clé si elle a changé de colonne. */
export function accorder(element, html) {
  const neuf = document.createElement('template'), avant = document.activeElement;
  neuf.innerHTML = html;
  enfants(element, neuf.content);
  if (avant === document.activeElement || avant === document.body) return;
  const cle = avant?.dataset.cle;
  (avant?.isConnected ? avant : cle && element.querySelector(`[data-cle="${CSS.escape(cle)}"]`))?.focus({ preventScroll: true });
}
