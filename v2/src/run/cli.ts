import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import type { Io } from '../io.js'; import { dossierCadence, occupantVivant, prendreVerrou, rendreVerrou } from '../verrou.js';
import { creerExecuteur, lire, type Executeur } from '../session/claude.js';
import { aiguiller, MODELES, modeleRun, piecesDuRun } from './aiguillage.js';
import { executerRun, LIEN_HOTE, nouvelIdRun, fichierRun, occupantRun, repondreRun, DEPART, type Etat } from './run.js'; import { lancerAuFond } from '../../../scripts/depart-run.mjs';
import { heureLocale, nomLimite, type Quota } from './quota.js';
import { archives, clore, etatListe } from './clore.js';
import { purger, PURGE_JOURS_DEFAUT } from './purger.js';
import { origineRapport } from '../rapport.js'; import { notesArret } from '../../../scripts/cause-du-run.mjs'; // L1137
import { causeListe, identite, veiller } from '../trace.js'; import { noteTueuse } from '../../../scripts/commandes-hote.mjs'; // L897
import { noteBloquee, SEUIL_INACTIF_MIN } from '../inactif.js';
import { ligneCreneau, type Suivant } from './creneau.js';
import { garderLancement } from './ordre.js'; import { garderSpec } from '../../../scripts/garde-spec.mjs'; import { commiterStart } from './derives.js'; // L1327
import { noteAttente } from '../../../scripts/attente-fin-run.mjs'; import { battre, noteSilence } from '../../../scripts/battement-run.mjs'; // L1224 : battement du veilleur, ⚠ de --liste
import { lireReponse, reprendreAuFond, sousVerrou, type Reponse } from '../../../scripts/reponse-fond.mjs';
import { etatFrais, lignesListePerime, repriseListe } from '../../../scripts/environnement-run.mjs';
import { lireClore, quotaAttendu, USAGE_CLORE } from '../../../scripts/abandon-run.mjs';
import { relireBrief } from '../../../scripts/relecture-brief.mjs'; // L1009
import { AIDE_BRIEF, AIDE_SANS_INTEGRATION, AIDE_SANS_SPEC, optionsLancement, refusAvec, refusLancement, refusSansIntegration, refusSansSpec, titreDemande } from '../../../scripts/options-run.mjs';
import { AIDE_AVEC, fourneeDite, garderFournee, lireAvec, lotsDuRun } from '../../../scripts/fournee-run.mjs'; import { reprenable } from '../../../scripts/reponse-revue.mjs'; // L1346

/** Ce que --liste dit d'un run en quota (une lecture rejetée dit sa raison) ; reprise seule si un processus vivant attend, sinon attente arrêtée. */
const quotaListe = (e: Etat, q: Quota, l = nomLimite(q.limite), p = q.reprise ? occupantRun(e.fichier) : null) => (!q.reprise ? (q.raison ? `${l}, ${q.raison} : reprendre : cadence run --reponse ${e.id} "reprends"` : `${l}, heure de reprise illisible : cadence run --reponse`)
  : p ? `${l}, reprise seule après ${heureLocale(q.reprise)} (processus ${p.pid} en attente)` : `${l}, attente arrêtée (aucun processus n'attend ; reprise prévue ${heureLocale(q.reprise)}) : reprendre : cadence run --reponse ${e.id} "reprends"`);

export const AIDE_RUN = `  cadence run "<demande>" [--piece chemin]… [--lot L12 [--avec L13,L14]] [--demande-humaine | --registre D-n] [--taille retouche|fonction] [--complet] [--modele ${MODELES.join('|')}] [--sans-porte] [--sans-maquette] [--hors-ordre] [--sans-integration] [--sans-spec "<raison>"] [--fond]   une demande, une session (mode complet si références), porte, intégration
  cadence run --relire "<demande>" [--piece chemin]… [--lot L12] [--modele ${MODELES.join('|')}]   avant de lancer (L1009) : un relecteur sans contexte (ni CLAUDE.md, ni code)
                                         paraphrase la demande et liste les décisions qu'elle laisse à celui qui code ; ni worktree, ni état
  cadence run --reponse <id> "<texte>" [--piece chemin]… [--fond]   reprend un run en attente, en quota ou rendu, dans la même session ; un run
                                         fini-sans-integration refusé à la relecture (L1307) : la session corrige d'après la revue (--piece revue.md, copiée à côté
                                         du worktree), la porte est rejouée ; session ou worktree disparu : code 3, rien de modifié, la commande d'un run neuf
  cadence run --liste [--inactif <min>]  les runs du dépôt et leur état ; « interrompu » : en-cours, processus mort (L709) : --reponse reprend la même session ;
                                         « session bloquée ? » (L763, issue #63) : session vivante sans commande en cours ni écriture depuis <min> minutes
                                         (${SEUIL_INACTIF_MIN} par défaut), avec la commande de reprise ;
                                         « integre a la main » : run fini sans intégration dont la tête de branche est un ancêtre de la cible (L745) ; sinon son état
                                         et une ligne « commits absents de la cible : N » ; L767 : un run interrompu, en attente ou en quota sans processus
                                         dont la tête est sur la cible le dit, avec la commande --clore
                                         « Nouveautés manquante » (L794) : le lot du run est visible dans le plan et aucune entrée Nouveautés ne le cite
  cadence run --clore <id>               clôt un run fini, intégré ou non : archive la tête de sa branche et le HEAD de son worktree (refs/cadence/archive/), puis
                                         retire la branche, et le dossier du worktree seulement s'il est propre (sinon il reste, et la commande le dit)
                                         L767 : un run interrompu, en attente ou en quota sans processus, dont la tête est sur la cible, se clôt aussi
  cadence run --clore <id> --abandon "<raison>"   clôt aussi un run interrompu, en attente ou en quota, sans processus, qui n'a plus d'objet (L1188) ;
                                         la raison est gardée, --liste la dit ; en attente, lot clos au plan : --clore <id> suffit (L1242)
  cadence run --archives                 les archives posées par --clore, et la commande git qui en refait une branche
  cadence run --purger [--dry-run]       retire les fichiers (état, verrou, captures, question, réglages, journal --fond) des runs intégrés ou clos depuis
                                         plus de run.purgeAfterDays jours (cadence.yaml, ${PURGE_JOURS_DEFAUT} par défaut), worktree absent ; --dry-run liste sans retirer (L767)
  cadence run --help | -h                cette aide, sans rien créer
  registre (L701) : sans --demande-humaine ni --registre D-n, la demande est une consigne du lead : rien n'est inscrit au registre (.cadence/demandes/)
           --demande-humaine l'inscrit (texte mot pour mot, D-<n> suivant) ; --registre D-n rattache le run à cette entrée existante ; la session n'en change jamais l'état, remis s'il l'est (L787)
  --modele : le modèle de la session, opus par défaut ; sans l'option, la variable CADENCE_RUN_MODELE ; un run repris par --reponse garde le sien
           L726 : fable d'office à la 3e passe de correction du lot (--lot : runs du lot relancés après intégration, corrections de porte rouge) ou après
           deux revues non conformes (revues de code et UX du plan au lancement, L874) ; la ligne de lancement et la fin du run disent le modèle de chaque passe et pourquoi
           L971 : pas au-delà de run.escalationCostCap (cadence.yaml, 40 $ par défaut) de coût cumulé du lot : état plafond-cout, rendu au lead
  quota (D-15) : une session qui finit sur « You've hit your weekly limit · resets … » (L864 : ou « 5-hour limit » ; L1275 : ou « monthly spend limit », ou le rapport « The usage limit was reached… »), ou que son flux dit arrêtée par la limite (L1275 : rate_limit_event rejeté ; sous ce rapport, un avertissement donne l'heure), met le run en état quota ; il reprend seul la même session après l'heure dite ;
           tant que son processus attend, --reponse est refusé (kill <pid> d'abord) ; processus mort, --liste dit « attente arrêtée » : --reponse le reprend ;
           L1250 : pendant l'attente le run reste inscrit (le moteur de lots compte sa place) et, l'heure venue, demande son tour (cadence moteur reprise) avant de reprendre
           « You've hit your Opus limit » bascule sur fable dans la même session (jamais sur la limite hebdo, qui bloque tous les modèles)
  L875 : un lot qui ajoute un écran (--lot, screen: page au plan) fait d'abord une maquette 1440/390 hors du dépôt et s'arrête en question ;
           rien n'est jugé ni intégré avant qu'elle soit soumise ; la réponse reprend la session, qui code d'après elle ; --sans-maquette retire l'étape
  L930 : quand le cadence.yaml du dossier parent déclare priority: et qu'un projet placé plus haut a le prochain lot tirable dans un dépôt libre
           (cadence suivant), le lancement est refusé avec ⚠ et ce lot ; --hors-ordre lance quand même, la sortie le dit (le moteur de lots pose CADENCE_RUN_ORDRE)
${AIDE_SANS_INTEGRATION}\n${AIDE_AVEC}\n${AIDE_SANS_SPEC}\n${AIDE_BRIEF}
  --fond : le run se détache (il survit à la session qui l'a lancé), son journal est dans ../.cadence-run/ ; L711 : pid, pgid, sid, ppid, cgroup du run et chaque signal reçu ; L1224 : un battement toutes les 10 min (dernier commit du run, commande en cours et sa durée ; L1274 : sans commande, le sous-agent en cours ou le dernier geste de la session, et les étapes passées) ; --liste marque ⚠ un run --fond sans battement ni commit depuis 30 min
  L709 : ses sessions claude ne gardent aucun lien avec la session Claude Code lanceuse (pid, socket, auth par l'hôte) ; l'id de session est dans l'état dès le lancement`;

/** Un run intégré dit le créneau qu'il libère et le prochain lot à y lancer (creneau.ts) ; tout autre état rend 1. */
function finRun(e: Etat, out: (l: string) => void, suivant?: Suivant): number {
  if (e.etat === 'fini-sans-integration') return 0; // L1123 : fini comme demandé, rien n'est libéré sur la cible
  if (e.etat !== 'integre') return 1;
  try { const l = ligneCreneau(e.repo, { suivant }); if (l) out(l); } catch (x) { out(`créneau libre (L927) : prochain tirable non calculé (${(x as Error).message})`); }
  return 0;
}

/** `cadence run --reponse <id> "<texte>" [--piece chemin]… [--fond]` ; une reprise --fond rend la main aussitôt et reprend dans le journal du run. */
function cmdReponse(rep: Reponse, io: Io, exec?: Executeur, suivant?: Suivant): number {
  if (!rep.id || !rep.texte || rep.pieces.includes('')) { io.err('usage : cadence run --reponse <id> "<texte>" [--piece chemin]… [--fond]'); return 2; }
  const contredit = refusSansIntegration(rep.args) ?? refusAvec(rep.args) ?? refusSansSpec(rep.args); // L1123, L1346, L1327 : l'option partirait comme un mot de la réponse
  if (contredit) { io.err(contredit); return 2; }
  const pieces = rep.pieces.length ? piecesDuRun(execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: io.cwd, encoding: 'utf8' }).trim(), rep.pieces) : []; // L1307 : refusée ici, avant l'état et avant --fond
  if (rep.fond) return reprendreAuFond(io, { ...rep, pieces }, fichierRun(io.cwd, rep.id), { occupantVivant, prendreVerrou, rendreVerrou }); // verrou du run tenu jusqu'au run détaché (L1061)
  if (io.env.CADENCE_RUN_JOURNAL) io.out(identite()); // comme au lancement d'un run --fond
  return finRun(repondreRun(rep.id, io.cwd, rep.texte, { exec, pieces, out: io.out }), io.out, suivant);
}

/** Le code de sortie d'une erreur : 1, ou celui qu'elle porte (L1307 : 3, session ou worktree disparu). */
const codeErreur = (e: unknown) => (e as { codeSortie?: number }).codeSortie ?? 1;
/** `exec` : l'exécuteur de la session, pour les tests (claude par défaut) ; `suivant` : la lecture du prochain lot (`cadence suivant` par défaut). */
export async function cmdRun(a: string[], io: Io, exec?: Executeur, suivant?: Suivant): Promise<number> {
  const out = io.out;
  try {
    if (a.includes('--help') || a.includes('-h')) { out(`usage :\n${AIDE_RUN}`); return 0; } // issue #54 : « --help » lancé comme une demande, worktree et branche laissés
    if (a[0] === '--liste') {
      const seuilMin = a.length === 1 ? SEUIL_INACTIF_MIN : a[1] === '--inactif' && a.length === 3 ? Number(a[2]) : NaN;
      if (!(seuilMin > 0)) { io.err('usage : cadence run --liste [--inactif <minutes>]'); return 2; }
      const racine = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: io.cwd, encoding: 'utf8' }).trim(), d = join(dirname(racine), '.cadence-run');
      const etats = existsSync(d) ? readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(d, f), 'utf8')) as Etat).filter((e) => e.repo === racine) : [];
      for (const charge of etats) { // chaque état est relu juste avant sa ligne (L1061) : celui du chargement a pu vieillir pendant les lignes d'avant
        const relu = (f: string) => { try { return JSON.parse(readFileSync(f, 'utf8')) as Etat; } catch { return charge; } }; // retiré entre-temps (--purger)
        const { e, vu } = etatFrais(charge.fichier, relu, occupantRun), r = repriseListe(e, vu), interrompu = r.interrompu, l = etatListe(e, vu);
        const q = quotaAttendu(e);
        const notes = [fourneeDite(e), q ? quotaListe(e, q) : '', ...notesArret(e, vu, origineRapport), // L1137 : la cause à la place de « rapport sans marqueur : à vérifier dans le journal »
          vu === 'en-cours' ? noteBloquee(e, occupantRun(e.fichier)?.pid, { seuilMin, env: io.env }) : '',
          noteTueuse(e, vu), noteSilence(e, vu, occupantRun(e.fichier)), // L897 : une session tuée par sa propre commande (pkill -f…) ; L1224 : run --fond muet
          e.nouveautes?.manquante ? `Nouveautés manquante (lot visible ${e.lot})` : '',
          noteAttente(e), r.note].filter(Boolean);
        out(`${e.id}  ${l.etat}${interrompu ? ` (reprendre : cadence run --reponse ${e.id} "reprends")` : ''}  ${titreDemande(e.demande).slice(0, 80)}`
          + `${notes.map((n) => `  · ${n}`).join('')}${interrompu ? causeListe(e.journal) : ''}`);
        lignesListePerime(e).forEach((x) => out(x)); // la cause et la commande d'un refus pour l'environnement
        if (l.absents) out(`    commits absents de la cible : ${l.absents} — ${e.cible} ; clore en archivant son travail : cadence run --clore ${e.id}`);
      }
      if (!etats.length) out('aucun run'); return 0;
    }
    if (a[0] === '--clore') { // issue #62 : pas de --force, --clore archive le travail avant de retirer le run
      const c = lireClore(a); // L1188 : --abandon "<raison>"
      if (!c) { io.err(USAGE_CLORE); return 2; }
      const f = fichierRun(io.cwd, c.id);
      if (!existsSync(f)) { io.err(`cadence run : run inconnu : ${c.id} (${f})`); return 1; }
      const close = (p: ReturnType<typeof occupantRun>) => clore(JSON.parse(readFileSync(f, 'utf8')) as Etat, out, p, c.abandon);
      return sousVerrou(f, 'cloture', { prendreVerrou, rendreVerrou }, close); // verrou pris, état lu sous lui (L1061)
    }
    if (a[0] === '--purger') {
      if (a.length > 2 || (a[1] && a[1] !== '--dry-run')) { io.err('usage : cadence run --purger [--dry-run]'); return 2; }
      const racine = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: io.cwd, encoding: 'utf8' }).trim();
      return purger(racine, join(dirname(racine), '.cadence-run'), { dryRun: a[1] === '--dry-run', out });
    }
    if (a[0] === '--archives') { for (const l of archives(io.cwd)) out(l); return 0; }
    if (a[0] === '--veilleur') return (battre(io.cwd, io.env, out), veiller(['run', ...a.slice(1)], io.env, io.cwd, out)); // le parent d'un run --fond (L1224 : il bat toutes les 10 min), lancé par --fond seul
    const rep = lireReponse(a); // --fond, avant ou après --reponse, détache la reprise ; il ne va jamais dans le texte de la réponse
    if (rep) return cmdReponse(rep, io, exec, suivant);
    const { pieces, mots, registres, taille, lot, avec, choix, sansPorte, complet, relire, sansIntegration, sansSpec } = optionsLancement(a);
    const refus = refusLancement(a, mots, AIDE_RUN); // une option mal tapée, une demande qui commence par « - », --sans-integration contredit (L1123)
    if (refus) { io.err(refus); return 2; }
    if (!mots.length || pieces.some((p) => !p) || (lot !== undefined && !lot) || registres.length > 1 || registres.includes('') || (taille && !['retouche', 'fonction'].includes(taille))) { io.err(`usage :\n${AIDE_RUN}`); return 2; }
    let modele: string; // l'option l'emporte sur la variable ; une valeur inconnue est refusée ici, avant le worktree et avant --fond
    try { modele = modeleRun(choix, io.env.CADENCE_RUN_MODELE); } catch (e) { io.err((e as Error).message); return 2; }
    const racine = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: io.cwd, encoding: 'utf8' }).trim();
    const aRelire = () => ({ repo: racine, demande: mots.join(' '), lot, pieces: piecesDuRun(racine, pieces, true), modele, env: io.env, out, err: io.err });
    if (relire) return relireBrief(aRelire(), { exec: exec ?? creerExecuteur('claude', 600_000), lire, lienHote: LIEN_HOTE }); // L1009 : ni worktree ni état
    const lots = lireAvec(lot, avec); // L1346 : la fournée, porteur en premier ; son refus lève (code 2)
    garderFournee(lots, racine, { registre: join(dossierCadence(), 'runs'), occupant: occupantVivant, sauf: io.env.CADENCE_RUN_ID, reprenable: (e) => reprenable(e, exec ? null : io.env) });
    const { notes } = aiguiller(mots.join(' '), racine, piecesDuRun(racine, pieces), false, { lot }); // pièce ou référence refusée avant --fond (code 1), sinon un run --fond ne le dirait que dans son journal
    garderLancement(racine, a, io, suivant); // L930 : un lancement hors de l'ordre priority: lève son refus (code 1) ; un run --fond est gardé avant de se détacher
    const idRun = sansSpec === undefined ? undefined : nouvelIdRun(process.pid, io.now()); // celui que dit le commit d'un raf start laissé là, avant la note de --sans-spec
    garderSpec(racine, { lot, lots, raison: sansSpec, env: io.env, dossier: join(dirname(racine), '.cadence-run'), out, sansIntegration, avantNote: () => commiterStart(racine, lotsDuRun({ lot, lots }), idRun!, out, sansIntegration) }); // L1327
    const modeleRaison = choix !== undefined ? '--modele' : io.env.CADENCE_RUN_MODELE ? 'CADENCE_RUN_MODELE' : undefined;
    const depart = { repo: io.cwd, demande: mots.join(' '), lot, lots, modele: modeleRaison ? modele : undefined, modeleRaison, out };
    // L1234 : --fond au plafond de coût du lot, refus au terminal (code 1), rien de détaché
    if (a.includes('--fond')) return lancerAuFond({ ...depart, notes, args: a, idFond: idRun ?? nouvelIdRun(process.pid, io.now()) }, DEPART, finRun, suivant);
    if (io.env.CADENCE_RUN_JOURNAL) out(identite()); // au lancement d'un run --fond, de quoi savoir au prochain arrêt inexpliqué où il vivait
    return finRun(executerRun({ ...depart, id: io.env.CADENCE_RUN_JOURNAL ? io.env.CADENCE_RUN_ID || undefined : idRun, pieces, taille, complet,
      registre: registres[0], exec, sansPorte, sansMaquette: a.includes('--sans-maquette'), sansIntegration,
      journal: io.env.CADENCE_RUN_JOURNAL || undefined }), out, suivant);
  } catch (e) { io.err(String((e as Error).message ?? e)); return codeErreur(e); }
}
