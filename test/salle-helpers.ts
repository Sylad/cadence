// L1126 : les dossiers-fixtures de la salle des machines, trois architectures : une machine sans moteur ni config (le cas du compte pro),
// trois machines déclarées (locale, fichier d'état, commande) avec une source de journal, et une machine sans aucun run.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { processStart } from '../src/proc.js';
import type { RunSalle, VueSalle } from '../src/salle/salle-types.js';

/**
 * La première vue que la salle de `url` envoie sur son flux, lue comme la page la lit : jusqu'à la ligne vide qui la finit. Revue de L1329 : une seule
 * lecture du flux n'est pas une vue. Quand la page se connecte à l'instant où le compteur du jour arrive, la vue de connexion et la vue poussée sont
 * lues d'un coup (« Unexpected non-whitespace character after JSON at position 1369 », 3 essais sur 5 à 200 connexions espacées de 4 ms, 31-12) ;
 * une vue plus longue qu'un paquet arrive en plusieurs lectures.
 */
export async function premiereVue(url: string): Promise<VueSalle> {
  const lecteur = (await fetch(`${url}flux`)).body!.getReader(), dec = new TextDecoder();
  let texte = '';
  try {
    do {
      const { done, value } = await lecteur.read();
      if (done) throw new Error(`flux fermé avant la fin de sa première vue : ${texte.slice(0, 200)}`);
      texte += dec.decode(value, { stream: true });
    } while (!texte.includes('\n\n'));
  } finally { await lecteur.cancel(); }
  return JSON.parse(texte.slice(0, texte.indexOf('\n\n')).replace(/^data: /, '')) as VueSalle;
}

const iso = (maintenant: Date, minutesAvant: number) => new Date(maintenant.getTime() - minutesAvant * 60_000).toISOString();

/** Un projet : un dépôt git avec un plan, et un commit. */
export function projet(parent: string, nom: string): string {
  const d = join(parent, nom);
  mkdirSync(join(d, '.cadence'), { recursive: true });
  writeFileSync(join(d, '.cadence', 'raf.yaml'), 'lots: []\n');
  execFileSync('git', ['init', '-q', '-b', 'main', d]);
  execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'début']);
  return d;
}

/** Un état de cadence run dans <parent>/.cadence-run ; `vivant` : un verrou tenu par ce processus (le run tourne). */
export function etatRun(parent: string, e: Record<string, unknown> & { id: string; repo: string }, o: { vivant?: boolean } = {}): string {
  const dir = join(parent, '.cadence-run');
  mkdirSync(dir, { recursive: true });
  const f = join(dir, `${e.repo.split('/').at(-1)}-${e.id}.json`);
  writeFileSync(f, JSON.stringify({ demande: `Lot ${String(e.lot ?? '')}`, cout_usd: 1.2, modele: 'opus', ...e, fichier: f }));
  if (o.vivant) writeFileSync(f.replace(/\.json$/, '.verrou'), JSON.stringify({ pid: process.pid, start: processStart(process.pid) ?? undefined, role: 'session' }));
  return f;
}

/** Architecture 1 : zéro config, une machine ; un run en session, un bloqué en porte rouge, un intégré aujourd'hui. */
export function sansMoteur(parent: string, maintenant: Date) {
  const a = projet(parent, 'api-clients'), b = projet(parent, 'site-vitrine');
  etatRun(parent, { id: '1', repo: a, lot: 'T-12', etat: 'en-cours', debut: iso(maintenant, 9), etapes: [{ nom: 'session', depuis: iso(maintenant, 9) }] }, { vivant: true });
  etatRun(parent, { id: '2', repo: b, lot: 'T-3', etat: 'porte-rouge', debut: iso(maintenant, 70),
    etapes: [{ nom: 'session', depuis: iso(maintenant, 70) }, { nom: 'porte', depuis: iso(maintenant, 45) }, { nom: 'fin', depuis: iso(maintenant, 38) }] });
  etatRun(parent, { id: '3', repo: a, lot: 'T-9', etat: 'integre', integre: 'a41c9e0', debut: iso(maintenant, 120),
    etapes: [{ nom: 'session', depuis: iso(maintenant, 120) }, { nom: 'porte', depuis: iso(maintenant, 95) }, { nom: 'integration', depuis: iso(maintenant, 90) },
      { nom: 'fin', depuis: iso(maintenant, 5) }] });
  return { racine: a, projets: [a, b] };
}

/** Un run vu par une autre machine (la sortie de cadence salle --etat). */
export function runDistant(id: string, projet: string, lot: string, etape: string, statut: RunSalle['statut'], maintenant: Date, plus: Partial<RunSalle> = {}): RunSalle {
  const noms = ['Lancé', 'Session', 'Porte', 'Revue', 'Intégré'], ici = noms.indexOf(etape);
  return {
    id, projet, lot, demande: `Lot ${lot}`, machine: 'x', statut, raison: statut === 'bloque' ? 'porte rouge, corrections épuisées' : '', etape,
    etapes: noms.map((nom, i) => ({ nom, etat: i < ici ? 'fait' : i === ici ? (statut === 'bloque' ? 'rouge' : 'actif') : 'avenir', ...(i <= ici ? { debut: iso(maintenant, 60 - i * 10) } : {}) })),
    debut: iso(maintenant, 60), dernier: iso(maintenant, statut === 'bloque' ? 38 : 1), ...plus,
  };
}

/** Architecture 2 : trois machines déclarées (locale, fichier, commande), une source qui déclare une pré-lecture, deux runs sur une même balise. */
export function troisMachines(parent: string, maintenant: Date) {
  const { racine, projets } = sansMoteur(parent, maintenant);
  const etatTour = { lu: maintenant.toISOString(), runs: [
    runDistant('t1', 'atlas-web', 'L212', 'Porte', 'bloque', maintenant),
    runDistant('t2', 'blue-fleet-et-son-long-nom', 'L14', 'Porte', 'vol', maintenant),
    runDistant('t3', 'codex', 'L118', 'Revue', 'vol', maintenant),
  ] };
  const etatCi = { lu: maintenant.toISOString(), runs: [runDistant('c1', 'ol-companion', 'L281', 'Session', 'attend', maintenant, { raison: 'question posée' })] };
  writeFileSync(join(parent, 'tour.json'), JSON.stringify(etatTour));
  writeFileSync(join(parent, 'ci.json'), JSON.stringify(etatCi));
  const hh = (m: number) => new Date(maintenant.getTime() - m * 60_000).toISOString();
  writeFileSync(join(parent, 'moteur.log'), `# heure\ttype\tmachine\tlot\ttexte\n${hh(65)}\tetape\ttour\tatlas-web:L212\tPré-lecture\n${hh(64)}\tlance\ttour\tatlas-web:L212\tlancé par le moteur\n`);
  writeFileSync(join(parent, 'cadence.yaml'), [
    'priority: [site-vitrine, api-clients]', 'salle:', '  machines:',
    '    - { nom: portable, libelle: poste de travail, lire: local, creneaux: 3 }',
    `    - { nom: tour, libelle: grosse machine, lire: fichier, fichier: ${join(parent, 'tour.json')}, creneaux: 3 }`,
    `    - { nom: ci-runner, libelle: runner partagé, lire: commande, commande: "cat ${join(parent, 'ci.json')}" }`,
    '  sources:', `    - { fichier: ${join(parent, 'moteur.log')}, machine: tour }`, '',
  ].join('\n'));
  return { racine, projets };
}

/** Architecture 3 : une machine, un projet, aucun run. */
export function sansRun(parent: string) {
  return { racine: projet(parent, 'mon-projet') };
}
