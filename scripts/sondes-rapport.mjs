// Sondes d'interaction : le compte rendu, pur (sans navigateur). Les constats d'un clic, les clics non mesurés, le code de sortie et le texte lu
// par le relecteur. Sorti de scripts/sondes-interaction.mjs (L1006), qui le réexporte ; méthode, seuils et format : docs/sondes-interaction.md.
import { lectureSeule } from './sondes-garde.mjs';
import { libelleBarres, libelleSession } from './sondes-options.mjs';
import { constatsGeometrie, lignesGeometrie } from './sondes-geometrie.mjs';
const arrondi = (v) => Math.round(Math.abs(v));

const decrireRegion = (quoi, p) => ` ; ${quoi} : ${p.cote}, à ${p.distance} px (${p.region}${p.texte ? ` « ${p.texte} »` : ''})`;
const decrireDefilement = (d) => `${d.cible} ${d.dy ? `dy ${d.dy}` : `dx ${d.dx}`} px`;

/** Le constat de saut, ou rien sous le seuil : il nomme la région changée la plus proche et, si elle diffère, la plus proche au-dessus. */
function constatSaut(m, seuil) {
  const saut = Math.max(Math.abs(m.sautMax ?? 0), Math.abs(m.sautFinal ?? 0));
  if (saut <= seuil) return [];
  const { proche, dessus } = m.regions ?? {};
  let ou = proche ? decrireRegion('région changée la plus proche', proche) : '';
  if (dessus && dessus !== proche) ou += decrireRegion('région changée au-dessus (un ajout au-dessus pousse l\'élément)', dessus);
  return [{ type: 'saut', valeur: arrondi(saut), texte: `saut de ${arrondi(saut)} px de l'élément cliqué (seuil ${seuil} px)${ou}` }];
}

/** Les constats du dialogue ouvert par le clic : focus porté dedans, Échap qui le ferme, focus rendu. */
function constatsDialogue(m) {
  if (!m.dialogue) return [];
  const nom = m.dialogue.nom;
  const out = [];
  if (!m.dialogue.focusDedans) out.push({ type: 'focus', valeur: 0, texte: `dialogue « ${nom} » ouvert sans y porter le focus (WCAG 2.4.3, motif Dialog de l'ARIA APG)` });
  if (m.echap && !m.echap.ferme) out.push({ type: 'echap', valeur: 0, texte: `dialogue « ${nom} » : Échap ne le ferme pas (motif Dialog de l'ARIA APG, WCAG 2.1.2)` });
  else if (m.echap && !m.echap.focusRendu) out.push({ type: 'focus-rendu', valeur: 0, texte: `dialogue « ${nom} » fermé par Échap sans rendre le focus à ce qui l'a ouvert (WCAG 2.4.3)` });
  return out;
}

/** Les constats d'une mesure de clic : chacun nomme la mesure et la règle. Pur, testé sans navigateur. */
export function constatsClic(m, seuil) {
  if (!m) return [];
  const out = constatSaut(m, seuil);
  for (const d of m.defilement ?? []) out.push({ type: 'defilement', valeur: Math.abs(d.dy) + Math.abs(d.dx), texte: `défilement subi sans geste : ${decrireDefilement(d)}` });
  if (m.regions?.horsVue) out.push({ type: 'hors-vue', valeur: m.regions.nombre, texte: `l'effet du clic est hors de la vue : ${m.regions.nombre} région(s) changée(s), aucune visible` });
  return [...out, ...constatsDialogue(m)];
}


const nomDuPas = (p, s) => `parcours « ${p.nom} », ${s.etape}${s.nom ? ` « ${s.nom} »` : ''}`;

/** Tous les constats d'un rapport, à plat : où, quoi. */
export function tousLesConstats(r) {
  const out = r.repos.map((d) => ({ ou: 'au repos', type: 'defilement', texte: `défilement subi sans geste, au repos : ${decrireDefilement(d)}` }));
  out.push(...constatsGeometrie(r.geometrie)); // L1252 : chevauchements et contours, au repos
  for (const c of r.controles) for (const k of c.constats ?? []) out.push({ ou: `« ${c.nom} » (${c.role}${c.liste ? ' de liste' : ''})`, ...k });
  for (const p of r.parcours) for (const s of p.pas) for (const k of s.constats) out.push({ ou: nomDuPas(p, s), ...k });
  return out;
}

const echapFerme = (e) => (e?.ferme ? 'ferme' : 'ne ferme pas');

/** La ligne d'un clic sans saut mesuré : non mesuré, navigation, touche ; null quand le saut a été mesuré. */
function ligneSansSaut(m) {
  if (m.nonMesure) return `non mesuré (${m.nonMesure})`;
  if (m.sautMax !== undefined) return null;
  if (m.navigation) return `navigue vers ${m.vers} (page rouverte)`;
  return m.echap ? `Échap ${echapFerme(m.echap)} le dialogue` : 'fait';
}

/** La ligne de mesure d'un clic, constat ou non. */
function ligneMesure(m = {}) {
  const sans = ligneSansSaut(m);
  if (sans) return sans;
  const p = m.regions?.proche;
  const dialogue = m.dialogue ? `, dialogue (focus ${m.dialogue.focusDedans ? 'dedans' : 'dehors'}, Échap ${echapFerme(m.echap)})` : '';
  const remplace = m.remplace ? ', élément remplacé par le clic, suivi par son équivalent' : '';
  const cache = m.cache ? ', caché par son clic (menu refermé) : saut suivi tant qu\'il était visible' : '';
  return `saut ${m.sautMax ?? '—'} px, défilement ${m.defilement?.length ?? 0}, région la plus proche ${p ? `${p.cote} à ${p.distance} px` : 'aucune'}${remplace}${cache}${dialogue}`;
}

const decrireEcriture = (e) => `${e.voie}${e.cible && !e.detail.includes(e.cible) ? ` ${e.cible}` : ''}${e.detail ? ` « ${e.detail} »` : ''}`;
const ecritesPar = (m) => (m?.ecritures?.length ? `le clic a tenté d'écrire, bloqué (${m.ecritures.map(decrireEcriture).join(' ; ')}) : son effet réel n'est pas vérifié` : '');

/**
 * Les clics qui n'ont pas pu être mesurés, ou pas pour de vrai : élément disparu ou remplacé sans équivalent, clic refusé, contrôle couvert, éléments
 * de parcours manquants, clic qui a tenté d'écrire (bloqué, donc l'app n'a pas reçu sa réponse) : « où — pourquoi ».
 */
export function nonMesures(r) {
  const raisons = (ou, liste) => liste.filter(Boolean).map((pourquoi) => `${ou} — ${pourquoi}`);
  const out = r.controles.flatMap((c) => raisons(`« ${c.nom} »`, [c.mesure?.nonMesure, ecritesPar(c.mesure), ecritesPar(c.retour)]));
  if (r.geometrie?.nonMesure) out.push(`géométrie au repos (chevauchements, contours) — ${r.geometrie.nonMesure}`);
  for (const c of r.couverts ?? []) out.push(`« ${c.nom} » — couvert par un autre élément à cette taille de vue : non mesurable`);
  for (const n of r.nonBalayes ?? []) out.push(`« ${n.nom} » — ${n.nombre} contrôle(s) apparu(s) à son clic (menu ouvert) non balayé(s) : limite --max atteinte`);
  for (const p of r.parcours) for (const s of p.pas) out.push(...raisons(nomDuPas(p, s), [s.nonMesure ?? s.mesure?.nonMesure, ecritesPar(s.mesure)]));
  // Issue #85 : avec --storage-state, une page de connexion ouverte à la place de la page demandée ne la vérifie pas : passe partielle.
  if (r.session) for (const d of r.redirections ?? []) if (d.connexion) out.push(`${ouvertAilleurs(r, d)}, une page de connexion — session de --storage-state refusée ou expirée ? ce qui y a été mesuré n'est pas la page demandée`);
  return out;
}

const ouvertAilleurs = (r, d) => `page ouverte sur ${d.vers} et non sur ${r.url} (${d.fois} ouverture(s) sur ${r.ouvertures ?? d.fois})`;

/**
 * Les lignes des pages ouvertes ailleurs qui ne rendent pas la passe partielle (le code ne change pas) : sans --storage-state, une page de connexion
 * (c'est elle qui a été sondée) ; avec ou sans, une autre adresse sans signe de connexion (`/` réécrit en `/tableau` par le routeur).
 */
function notesRedirections(r) {
  const out = [];
  for (const d of r.redirections ?? []) {
    if (!d.connexion) out.push(`note : ${ouvertAilleurs(r, d)}, sans signe de page de connexion (adresse changée par le serveur ou par la page) : c'est elle qui a été sondée`);
    else if (!r.session) out.push(`⚠ ${ouvertAilleurs(r, d)}, une page de connexion : c'est elle qui a été sondée, pas la page demandée (--storage-state, docs/sondes-interaction.md#behind-a-login)`);
  }
  return out;
}

/** Un chemin sans ses barres obliques finales (`/app/` et `/app` sont la même page), `/` pour la racine. */
function sansBarres(p) {
  while (p.endsWith('/')) p = p.slice(0, -1);
  return p || '/';
}

/**
 * L1217 : la route d'une app à routage par fragment (`#/dashboard`, `#!/dashboard`), sans sa requête (`#/login?redirect=…`) ; '' pour une ancre
 * simple (`#carte`) ou pas d'ancre, et `#/` vaut l'absence de route. La requête du fragment est rendue à part.
 */
function fragment(u) {
  const h = u.hash.replace(/^#!?/, '');
  if (!h.startsWith('/')) return { route: '', requete: '' };
  const i = h.indexOf('?');
  const route = sansBarres(i < 0 ? h : h.slice(0, i));
  return { route: route === '/' ? '' : route, requete: i < 0 ? '' : h.slice(i) };
}

const MOTS_CONNEXION = /(^|[/._=&?-])(login|log-in|logon|signin|sign-in|sign_in|connexion|se-connecter|auth|oauth2?|sso|openid-connect|authorize)([/._=&?-]|$)/i;

/**
 * L1220 : une clé de requête qui route (`action`, `do`, `mode`, `view`, `task`, `module`, `page`… ; `_task` comme `task`). Sa valeur dit la vue
 * montrée (`?action=login`, `?option=com_users&view=login`, `?_task=login`) ; celle d'une autre clé ne fait que la nommer (`?from=login`,
 * `?next=/login`, `?state=login`).
 */
const CLES_ROUTE = new Set(['action', 'act', 'a', 'do', 'op', 'cmd', 'mode', 'view', 'vue', 'task', 'module', 'mod', 'controller', 'ctrl', 'c',
  'page', 'p', 'screen', 'step', 'route', 'r', 'form', 'func']);
const cleDeRoute = (k) => CLES_ROUTE.has(k.replace(/^_+/, ''));

/** Les paires `clé=valeur` d'une requête (`?…`), clé et valeur décodées, en minuscules : `?Action=LOGIN` et `?action=login` sont la même. */
function paires(requete) {
  return [...new URLSearchParams(requete)].map(([k, v]) => [k.toLowerCase(), v.toLowerCase()]);
}

/**
 * L1229 : une valeur qui est une route de connexion, et non un mot qui la contient (`login-history`, `login_logs`, `last-login`). On prend le
 * chemin de la valeur sans sa requête, son ancre ni ses paramètres `;` (`/login?lang=fr`, `/login;jsessionid=…`), chaque segment sans son
 * extension de page web (`login.php`, `login.xhtml`, `login.jsf`), le dernier segment en sautant les segments de vue finaux (`login/index`,
 * `login/index.php`), puis sa dernière partie pointée en sautant de même les parties de vue (`user.login`, `user.login.form`) : elle est le
 * mot, précédé d'autant de préfixes de portail ou d'autres mots de connexion qu'on veut (`user_login`, `dologin`, `sso_login`,
 * `site-admin-user-login`, `staff-login`) et suivi d'autant de suffixes de vue ou de demande (`login-form`, `signin-step1`, `login-required`).
 * Revue de dd1081d : `.xhtml`, `?lang=fr`, `user_login`, `login/index` donnaient « même page » ; revue de ef42cad : `login/index.php` aussi
 * (le segment de vue se lisait avec son extension), et `login-required` sans retour.
 * Reste du 31-12 (note du lot au plan) : `staff-login`, `login-2fa` et `connexion-client` donnaient « même page ». Trois ajouts : des
 * préfixes de personnel (`staff`, `employee`, `partner`, `team`, `vendor`…) ; une seconde étape (`2fa`, `mfa`, `otp`, `totp`, `two-factor`,
 * `verify`) collée devant ou derrière un mot de saisie (`login-2fa`, `otp-login`, `login-2fa-verify`), pas derrière `auth`, `sso` ou `oauth2`
 * (`auth-2fa`, `sso-mfa` : un réglage, la même page) ; l'ordre français, où le public suit le mot, seulement après `connexion` ou
 * `se-connecter` et au singulier (`connexion-client`, `connexion-espace-client`, `connexion-partenaire`) : `login-user`, `oauth2-clients`,
 * `connexion-clients` et `connexion-admin` (comme `sso-admin`) restent la même page.
 */
const MOT_SAISIE = 'login|log-in|logon|signin|sign-in|sign_in|connexion|se-connecter';
const MOT = `${MOT_SAISIE}|auth|oauth2?|sso|openid-connect|authorize`;
const SUFFIXES_VUE = 'form|page|index|default|view|screen|main|box|step\\d*';
const SUFFIXES_DEMANDE = 'required|needed|prompt';
const ETAPES = '2fa|mfa|otp|totp|two[-_]?factor(?:[-_]?auth)?|verif(?:y|ication)';
const PREFIXES = 'users?|accounts?|members?|customers?|clients?|staff|employees?|partners?|agents?|students?|guests?|team|vendors?|suppliers?'
  + '|admin|portal|site|my|do|show|process|submit';
const PUBLICS_FR = 'client|membre|utilisateur|adh[eé]rent|abonn[eé]|personnel|agent|professionnel|pro|partenaire|[eé]tudiant|staff';
const MOT_FR_ET_PUBLIC = `(?:connexion|se-connecter)[-_]?(?:espace[-_]?)?(?:${PUBLICS_FR})`;
const MOT_ET_ETAPES = `(?:(?:${ETAPES})[-_]?)*(?:${MOT_SAISIE})(?:[-_]?(?:${ETAPES}))*`;
const ROUTE_CONNEXION = new RegExp(`^(?:(?:${PREFIXES}|${MOT})[-_]?)*(?:${MOT_FR_ET_PUBLIC}|${MOT_ET_ETAPES}|${MOT})`
  + `(?:[-_]?(?:${SUFFIXES_VUE}|${SUFFIXES_DEMANDE}))*$`, 'i');
const SEGMENT_DE_VUE = new RegExp(`^(?:${SUFFIXES_VUE})$`, 'i');
const EXTENSIONS_WEB = ['php', 'php3', 'php4', 'php5', 'php7', 'php8', 'phtml', 'htm', 'html', 'shtml', 'xhtml', 'xht', 'asp', 'aspx', 'ashx',
  'asmx', 'axd', 'jsp', 'jspx', 'jsf', 'faces', 'do', 'action', 'cgi', 'fcgi', 'pl', 'py', 'rb', 'cfm', 'cfml', 'nsf'];
const EXTENSION_WEB = new RegExp(`\\.(?:${EXTENSIONS_WEB.join('|')})$`, 'i');
/** La liste sans ses éléments de vue finaux (`index`, `form`…), le premier toujours gardé : `['login', 'index']` → `['login']`. */
function sansVueFinale(parts) {
  let n = parts.length;
  while (n > 1 && SEGMENT_DE_VUE.test(parts[n - 1])) n--;
  return parts.slice(0, n);
}
function routeConnexion(v) {
  // l'extension est ôtée de chaque segment avant de chercher les segments de vue : `login/index.php` est `login/index`
  const segments = sansVueFinale(sansBarres(v.split(/[?#;]/)[0]).split('/').map((s) => s.replace(EXTENSION_WEB, '')));
  return ROUTE_CONNEXION.test(sansVueFinale(segments.at(-1).split('.')).at(-1));
}

/**
 * L1229 : une clé qui dit où revenir après la connexion, `_` et `-` ignorés : une famille (`redirect`, `return`, `back`, `next`, `continue`,
 * `goto`, `destination`, `forward`, `came_from`, `callback`, `service`), seule ou suivie de `to`, `url`, `uri`, `path`, `page`, `link`
 * (`returnUri`, `return_uri`, `backUrl`) ; `success`, `from`, `target`, `after` seulement avec ce suffixe (`success_url`, `from_url`), et
 * `after_login`. Revue de dd1081d : `returnUri`, `return_uri`, `backUrl` n'en étaient pas.
 */
const SUFFIXES_RETOUR = 'to|url|uri|path|page|link';
const CLE_RETOUR = new RegExp(`^(?:(?:redirect|redir|return|back|next|continue|goto|destination|dest|forward|camefrom|callback|service)`
  + `(?:${SUFFIXES_RETOUR})?|(?:success|from|target|after)(?:${SUFFIXES_RETOUR})|afterlogin)$`);
/**
 * Revue de ef42cad : une clé de retour qui ne se lit que comme un retour — la famille `redirect`, `return`, `goto`, `destination`,
 * `came_from`, `after_login`, ou toute clé de retour finie par `to`, `url`, `uri`, `path` (`returnTo`, `nextUrl`, `back_to`). Les autres
 * (`next`, `back`, `continue`, `forward`, `nextPage`, `callback`, `service`…) servent aussi à paginer ou à autre chose.
 */
const CLE_RETOUR_SURE = /^(?:redirect|redir|return|goto|destination|dest|camefrom|afterlogin)|(?:to|url|uri|path)$/;
const sansTirets = (k) => k.replace(/[-_]/g, '');
const cleDeRetour = (k) => CLE_RETOUR.test(sansTirets(k));

/**
 * L1229 (revue de dd1081d) : une valeur de retour est une adresse — un chemin (`/app`, `./app`, `app/liste`), une URL (`https://…`), une page
 * (`index.php?a=1`) ou une requête relative (`?page=orders`, revue de ef42cad) — et non une pagination (`?next=2`, `?next=abc`), qui ne dit
 * pas où revenir.
 */
const adresse = (v) => /^[a-z][a-z0-9+.-]*:\/\//.test(v) || v.includes('/') || /^\?./.test(v) || EXTENSION_WEB.test(v.split(/[?#;]/)[0]);

/** Une valeur qui ne nomme rien : vide, un nombre (`2`, `-1`, `2.5`) ou un drapeau (`true`, `no`). */
const SANS_NOM = /^(?:[-+]?[\d.,]*|true|false|yes|no|on|off|oui|non|null|undefined)$/;

/**
 * L1229 : la paire dit où revenir après la connexion. Sous une clé qui ne se lit que comme un retour, toute valeur qui nomme une page compte,
 * un nom de vue compris (`redirect=dashboard`, `returnTo=home`, revue de ef42cad : ces deux-là ne comptaient pas), pas un nombre ni un
 * drapeau (`redirect=1`, `return=true`) ; sous une clé qui pagine aussi (`next`, `back`, `continue`…), seulement une adresse (`next=%2Fapp`,
 * pas `next=2` ni `next=abc`).
 */
function retourExplicite(k, v) {
  if (!cleDeRetour(k)) return false;
  const valeur = v.trim();
  return adresse(valeur) || (CLE_RETOUR_SURE.test(sansTirets(k)) && !SANS_NOM.test(valeur));
}

/**
 * L1220, L1229 : les paires de la requête de `u` (et de celle de sa route de fragment) que la demandée ne portait pas, rangées en deux : `route`
 * vrai quand elles routent vers la connexion — une clé de routage dont la valeur est une route de connexion (`?action=login`, `?task=user.login`,
 * `?page=login.xhtml`, `?route=%2Flogin%3Flang%3Dfr`, `?task=user_login`) ou la clé seule, sans valeur, qui l'est (`?login`, `?signin=`) ; un
 * mot qui ne fait que la contenir (`?view=login-history`, `?login-success`) ne route que si une paire nouvelle dit où revenir (`retourExplicite` :
 * `?action=login-history&return_uri=%2Fapp`, `&returnUrl=%3Fpage%3Dorders`, `&redirect=dashboard`, pas `&next=2`) — ; `nom` vrai quand une clé ou une valeur la nomme (`?login=success`,
 * `?from=login`, `?view=login-history` compris) ou que la requête route. `route` implique `nom`.
 */
function requeteConnexion(a, fa, b, fb) {
  // JSON et non `k=v` : une clé ou une valeur décodée peut contenir `=` (`?a%3Db=c` et `?a=b%3Dc` ne sont pas la même paire)
  const avant = new Set([...paires(a.search), ...paires(fa.requete)].map((p) => JSON.stringify(p)));
  const nouvelles = [...paires(b.search), ...paires(fb.requete)].filter((p) => !avant.has(JSON.stringify(p)));
  const nom = nouvelles.some(([k, v]) => MOTS_CONNEXION.test(k) || MOTS_CONNEXION.test(v));
  // sur toutes les paires nouvelles : `?action=dologin` route sans que MOTS_CONNEXION, borné par des séparateurs, y lise le mot
  const vraie = nouvelles.some(([k, v]) => (v === '' && routeConnexion(k)) || (cleDeRoute(k) && routeConnexion(v)));
  const composee = nouvelles.some(([k, v]) => (v === '' && MOTS_CONNEXION.test(k)) || (cleDeRoute(k) && MOTS_CONNEXION.test(v)));
  const retour = nouvelles.some(([k, v]) => retourExplicite(k, v));
  const route = vraie || (composee && retour);
  return { route, nom: route || nom };
}

/**
 * Issue #85 (L1212, L1217, L1220) : où une ouverture de `demandee` a abouti. La page est l'origine, le chemin (barre oblique finale ignorée) et,
 * pour une app à routage par fragment, la route de l'ancre (`#/dashboard`) ; la requête et une ancre simple sont ignorées (un routeur ou une vue
 * écrite dans l'adresse, `/map?vue=1#zoom`), sauf une paire nouvelle (absente de la demandée) qui parle de la connexion.
 * 'meme' : la même page, sauf une paire nouvelle qui route vers la connexion (`?action=login`, `?do=login`, `?login` : un portail à un seul
 * fichier, qui peut demander l'adresse avant le mot de passe : L1220), ou qui la nomme seulement (`?login=success`, `?from=login`) sur une page
 * qui montre un champ de mot de passe (`motDePasse`) : sans lui, elle ne dit rien (une page connectée). 'connexion' : une autre page dont l'hôte,
 * le chemin ou la route nomme la connexion (`/login`, `login.exemple.fr`, `/oauth2/authorize`, `#/login`), ou qui montre un champ de mot de
 * passe ; ou la même page à ces requêtes. 'ailleurs' : une autre page sans ce signe (`/` → `/tableau`, `#/dashboard` → `#/accueil`). Le mot de
 * passe ne rend jamais 'meme' : une adresse 'meme' avec lui l'est sans.
 */
export function classerOuverture(demandee, vers, motDePasse = false) {
  let a, b;
  try { a = new URL(demandee); b = new URL(vers); } catch { return demandee === vers ? 'meme' : 'ailleurs'; }
  const fa = fragment(a);
  const fb = fragment(b);
  if (a.origin === b.origin && sansBarres(a.pathname) === sansBarres(b.pathname) && fa.route === fb.route) {
    const q = requeteConnexion(a, fa, b, fb);
    return q.route || (motDePasse && q.nom) ? 'connexion' : 'meme';
  }
  const signe = MOTS_CONNEXION.test(b.hostname) || MOTS_CONNEXION.test(b.pathname) || MOTS_CONNEXION.test(fb.route);
  return signe || motDePasse ? 'connexion' : 'ailleurs';
}

const mesure = (m) => !!m && !m.nonMesure && m.sautMax !== undefined && m.sautMax !== null;

/** Les clics dont le saut a vraiment été mesuré (balayage et parcours) ; un contrôle qui navigue n'en est pas un. */
export function clicsMesures(r) {
  return r.controles.filter((c) => mesure(c.mesure)).length + r.parcours.reduce((n, p) => n + p.pas.filter((s) => !s.nonMesure && mesure(s.mesure)).length, 0);
}

/**
 * Le code de sortie : 2 quand une fenêtre (page, popup, iframe) n'a pas prouvé le script d'initialisation (revue r4) ou qu'une cible n'a pas pu être gardée (worker, SharedWorker ou service worker démarré, fonction non retirée : lecture seule non garantie : non vérifié), 1 avec constats, 4 non mesurable (aucun clic mesuré : rien n'est vérifié), 3 passe partielle (des clics non mesurés,
 * couverts ou qui ont tenté d'écrire, ou une erreur de la page sur une fonction coupée : revue r3), 0 tout mesuré sans constat. Les autres codes 2 (usage, navigateur, erreur de la passe) sont rendus par main.
 */
export function codeSortie(r) {
  if (r.nonGardes?.length || r.fenetres?.length) return 2;
  if (tousLesConstats(r).length) return 1;
  if (!clicsMesures(r)) return 4;
  return nonMesures(r).length || r.erreursCoupees?.length ? 3 : 0;
}

/** La ligne de bilan : les constats, sinon « aucun constat » (passe partielle dite), sinon « non mesurable » quand aucun clic n'a été mesuré. */
function bilan(constats, manques, mesures, erreurs = 0, geometrie = false) {
  if (constats) return `${constats} constat(s) :`;
  // L1252 : la géométrie au repos mesurée sans constat ne vérifie aucun clic : le code reste 4, la ligne le dit sans taire la géométrie
  if (!mesures) return `aucun clic mesuré : non mesurable, ${geometrie ? 'seule la géométrie au repos est vérifiée (sans constat)' : 'rien n\'est vérifié'}`;
  if (manques) return 'aucun constat sur ce qui a été mesuré (passe partielle, voir les non-mesurés)';
  return `aucun constat${erreurs ? ' sur ce qui a été mesuré (passe partielle : la page a levé une erreur sur une fonction coupée, voir « lecture seule »)' : ''}`;
}

/** Revue r4 : une fenêtre ou une cible non gardée se lit en tête de la ligne de bilan, jamais « aucun constat » seul. */
function nonVerifiee(r) {
  const n = (r.nonGardes ?? []).length + (r.fenetres ?? []).length;
  return n ? `passe non vérifiée : ${n} fenêtre(s) ou cible(s) non gardée(s), voir « lecture seule » — ` : '';
}

/** Les lignes d'en-tête : page, taille, seuil, date (et rendu logiciel), la session de --storage-state s'il y en a une, puis les comptes. */
function entete(r, manques, mesures) {
  const rendu = r.rendu === 'logiciel' ? ' — rendu logiciel (le GPU de la machine ne rendait aucune image) : WebGL coupé, ce qu\'il dessine n\'est pas sondé' : '';
  return [`sondes d'interaction — ${r.url} — ${r.largeur}×${r.hauteur} — ${libelleBarres(r.barres)} — seuil de saut ${r.seuil} px — ${r.date}${rendu}`,
    ...(r.session ? [libelleSession(r.session)] : []),
    `${r.controles.length} contrôle(s) balayé(s), ${(r.couverts ?? []).length} couvert(s), ${r.parcours.length} parcours, ${mesures} clic(s) mesuré(s), `
      + `${manques} clic(s) non mesuré(s), ${r.ecrituresBloquees} écriture(s) tentée(s), bloquée(s)`];
}

/** Le compte rendu lisible : en-tête, constats, non-mesurés, écritures bloquées, puis une ligne par contrôle et par pas de parcours. */
export function formater(r) {
  const constats = tousLesConstats(r);
  const manques = nonMesures(r);
  const ecritures = r.ecritures ?? [];
  const mesures = clicsMesures(r);
  const lignes = [...entete(r, manques.length, mesures), nonVerifiee(r) + bilan(constats.length, manques.length, mesures, r.erreursCoupees?.length ?? 0,
    !!r.geometrie && !r.geometrie.nonMesure)];
  lignes.push(...notesRedirections(r));
  for (const k of constats) lignes.push(`  ✗ ${k.ou} : ${k.texte}`);
  if (manques.length) lignes.push(`non mesuré(s) : ${manques.length}`, ...manques.map((m) => `  ? ${m}`));
  lignes.push(...lectureSeule(r));
  if (ecritures.length) lignes.push(`écriture(s) tentée(s), coupée(s) dans le navigateur avant d'en sortir : ${ecritures.length}`, ...ecritures.map((e) => `  ! ${e.ou} : ${decrireEcriture(e)}`));
  lignes.push('mesures :', ...lignesGeometrie(r.geometrie));
  for (const c of r.controles) lignes.push(`  ${c.id}. « ${c.nom} » (${c.role}${c.revelePar ? `, apparu au clic sur « ${c.revelePar} »` : ''}) : ${ligneMesure(c.mesure)}`);
  for (const p of r.parcours) for (const s of p.pas) lignes.push(`  ${nomDuPas(p, s)} : ${s.nonMesure ? `non mesuré (${s.nonMesure})` : ligneMesure(s.mesure)}`);
  return lignes.join('\n');
}
