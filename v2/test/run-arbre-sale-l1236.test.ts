// L1236 (issue #93 du compte pro) : vécu L300 — la session rend un rapport « non fini » et laisse son travail non commité ; le run lançait le rebase sur cet
// arbre sale, git le refusait sans aucun fichier en conflit, la session était relancée pour un conflit « sur : » vide, commitait un patch partiel et la porte
// le jugeait rouge (14 min). Désormais : rendu « sans-commit » avec le dernier mot de la session, ni rebase, ni porte, ni session relancée.
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Executeur } from '../src/session/claude.js';
import { executerRun, repondreRun, type Etat } from '../src/run/run.js';
import { depot, git, io } from './run-outils.js';

const ID = ['-c', 'user.email=t@t', '-c', 'user.name=t'];
interface Pas { faire?: (cwd: string) => void; mot?: string; quota?: string }
/** Faux claude dont chaque session dit `mot` (rien si absent) après avoir joué `faire` dans le worktree ; `quota` : une fin de quota. */
const claude = (pas: Pas[], appels: string[][] = []): Executeur => (args, o) => {
  appels.push(args);
  const p = pas.shift() ?? {}; p.faire?.(o.cwd);
  const result = p.quota ?? p.mot ?? '';
  return { stdout: JSON.stringify({ session_id: `s${appels.length}`, total_cost_usd: 0.1, result, subtype: 'success', ...(p.quota ? { is_error: true } : {}) }), code: p.quota ? 1 : 0 };
};
const relire = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
const ecrit = (f: string, t = 'x') => (cwd: string) => writeFileSync(join(cwd, f), t);
const commit = (cwd: string, ...fichiers: string[]) => { git(cwd, 'add', ...fichiers); git(cwd, ...ID, 'commit', '-qm', `ajoute ${fichiers.join(' ')}`); };
/** Écrit `f` et commite CE fichier seul (commite de run-outils fait git add -A : il prendrait aussi ce que la porte ou la session laisse). */
const fait = (f: string) => (cwd: string) => { writeFileSync(join(cwd, f), 'ok'); commit(cwd, f); };

describe('L1236 : un passage qui laisse son travail non commité rend le run « sans-commit », ni rebase ni porte', () => {
  it('le vécu L300 : rapport « non fini », travail non commité, la cible a avancé — une seule session, sans-commit avec le mot, la cible intacte', () => {
    const repo = depot(), appels: string[][] = [], { l, out } = io();
    const e = executerRun({ repo, demande: 'Fais-le', lot: 'L9', out, exec: claude([{ faire: (cwd) => {
      writeFileSync(join(repo, 'autre.txt'), 'y'); commit(repo, 'autre.txt'); // la cible avance pendant la session
      writeFileSync(join(cwd, 'cadence.yaml'), 'porte:\n  test: "true"\n'); writeFileSync(join(cwd, 'moitie.txt'), 'en cours');
    }, mot: 'non fini : il reste la moitié' }], appels) });
    const journal = l.join('\n');
    expect(e.etat, journal).toBe('sans-commit');
    expect(appels, journal).toHaveLength(1); // aucune session de conflit
    expect(e.conflits).toBeUndefined();
    expect(e.detail).toBe('la session n\'a rien commité et laisse 2 fichier(s) non commité(s) : cadence.yaml, moitie.txt — ni rebase ni porte sur un arbre qui '
      + 'n\'est pas son commit (ils restent dans le worktree, à commiter ou retirer) ; son dernier mot : « non fini : il reste la moitié »');
    expect(journal).not.toContain('porte du run');
    expect(git(repo, 'log', '--format=%s', 'main')).toBe('ajoute autre.txt\nbase');
    expect(readFileSync(join(e.worktree, 'moitie.txt'), 'utf8')).toBe('en cours'); // le travail reste dans le worktree
    expect(relire(e).laisses).toEqual(['cadence.yaml', 'moitie.txt']);
  });

  it('des commits ET un fichier laissé : « laisse », pas « n\'a rien commité » ; rien d\'intégré', () => {
    const repo = depot(), cible = git(repo, 'rev-parse', 'main');
    const e = executerRun({ repo, demande: 'Fais-le', out: () => {}, exec: claude([{ faire: (cwd) => { fait('fait.txt')(cwd); ecrit('reste.txt')(cwd); }, mot: 'presque' }]) });
    expect(e.etat).toBe('sans-commit');
    expect(e.detail).toMatch(/^la session laisse 1 fichier\(s\) non commité\(s\) : reste\.txt — .* ; son dernier mot : « presque »$/);
    expect(git(repo, 'rev-parse', 'main')).toBe(cible);
  });

  it('aucun commit, arbre propre, session muette : sans-commit qui dit qu\'elle n\'a rien dit (jamais le mot d\'un autre run)', () => {
    const repo = depot();
    const e = executerRun({ repo, demande: 'Fais-le', out: () => {}, exec: claude([{}]) });
    expect(e).toMatchObject({ etat: 'sans-commit', detail: 'la session n\'a rien commité ; elle n\'a rien dit' });
    expect(relire(e).laisses).toBeUndefined();
  });

  it('un fichier vidé et un fichier supprimé sont deux laissés distincts ; un fichier indexé aussi', () => {
    const repo = depot();
    writeFileSync(join(repo, 'a.txt'), 'a'); writeFileSync(join(repo, 'b.txt'), 'b'); commit(repo, 'a.txt', 'b.txt');
    const e = executerRun({ repo, demande: 'Fais-le', out: () => {}, exec: claude([{ faire: (cwd) => {
      fait('fait.txt')(cwd); writeFileSync(join(cwd, 'a.txt'), ''); rmSync(join(cwd, 'b.txt')); writeFileSync(join(cwd, 'c.txt'), 'c'); git(cwd, 'add', 'c.txt');
    } }]) });
    expect(e.etat).toBe('sans-commit');
    expect(relire(e).laisses).toEqual(['a.txt', 'b.txt', 'c.txt']);
  });

  it('git refuse le rebase sans fichier en conflit (sortie de porte non suivie que la cible commite) : conflit dit avec git, aucune session relancée', () => {
    const repo = depot('test -f fait.txt && echo porte > sortie.txt && test -f corrige.txt'), appels: string[][] = [], { l, out } = io();
    const corrige = (cwd: string) => { fait('corrige.txt')(cwd); writeFileSync(join(repo, 'sortie.txt'), 'cible'); commit(repo, 'sortie.txt'); };
    const e = executerRun({ repo, demande: 'Fais-le', out, exec: claude([{ faire: fait('fait.txt') }, { faire: corrige, mot: 'corrigé' }, { mot: 'conflit ?' }], appels) });
    const journal = l.join('\n');
    expect(e.etat, journal).toBe('conflit');
    expect(appels, journal).toHaveLength(2); // travail et correction : pas de 3e session pour un conflit « sur : » vide
    expect(e.conflits).toBeUndefined();
    expect(e.detail).toContain('rebase sur main refusé par git sans aucun fichier en conflit');
    expect(e.detail).toContain('would be overwritten');
    expect(e.detail).toContain('sortie.txt');
    expect(git(e.worktree, 'status', '--porcelain')).toBe('?? sortie.txt'); // rebase annulé, rien en cours
    expect(git(repo, 'log', '--format=%s', 'main')).toBe('ajoute sortie.txt\nbase');
  });
});

describe('L1236 : la correction de la porte rouge, même règle', () => {
  it('la correction laisse son correctif non commité : sans-commit nommant le fichier et son mot ; la porte n\'est pas rejouée', () => {
    const repo = depot('test -f fait.txt && echo porte >> ordre.log && test -f corrige.txt'), appels: string[][] = [];
    const e = executerRun({ repo, demande: 'Fais-le', out: () => {}, exec: claude([{ faire: fait('fait.txt') }, { faire: ecrit('corrige.txt'), mot: 'corrigé, pas commité' }], appels) });
    expect(e.etat).toBe('sans-commit');
    expect(appels).toHaveLength(2);
    expect(e.detail).toMatch(/^la correction laisse 1 fichier\(s\) non commité\(s\) : corrige\.txt — .* ; son dernier mot : « corrigé, pas commité »$/);
    expect(readFileSync(join(e.worktree, 'ordre.log'), 'utf8')).toBe('porte\n'); // une seule porte jouée
  });

  it('la sortie non suivie que la porte a écrite avant la correction n\'est pas mise sur la correction, qui commite : intégré', () => {
    const repo = depot('test -f fait.txt && echo porte >> ordre.log && test -f corrige.txt');
    const e = executerRun({ repo, demande: 'Fais-le', out: () => {}, exec: claude([{ faire: fait('fait.txt') }, { faire: fait('corrige.txt') }]) });
    expect(e.etat).toBe('integre');
  });

  it('mais la correction qui INDEXE cette sortie de porte (git add -A sans commit) la change : elle compte', () => {
    const repo = depot('test -f fait.txt && echo porte >> ordre.log && test -f corrige.txt');
    const e = executerRun({ repo, demande: 'Fais-le', out: () => {}, exec: claude([{ faire: fait('fait.txt') }, { faire: (cwd) => { fait('corrige.txt')(cwd); git(cwd, 'add', 'ordre.log'); } }]) });
    expect(e.etat).toBe('sans-commit');
    expect(e.detail).toContain(': ordre.log —');
  });

  it('la correction réécrit la sortie de porte avec un autre contenu sans changer son statut : elle compte', () => {
    const repo = depot('test -f fait.txt && echo porte >> ordre.log && test -f corrige.txt');
    const e = executerRun({ repo, demande: 'Fais-le', out: () => {}, exec: claude([{ faire: fait('fait.txt') }, { faire: (cwd) => { fait('corrige.txt')(cwd); ecrit('ordre.log', 'autre\n')(cwd); } }]) });
    expect(e.etat).toBe('sans-commit');
    expect(e.detail).toContain(': ordre.log —');
  });
});

describe('L1236 : la reprise (--reponse) et la bascule', () => {
  it('une réponse dont la session ne touche à rien : toujours sans-commit, les mêmes fichiers nommés, le mot de CETTE session', () => {
    const repo = depot();
    const e1 = executerRun({ repo, demande: 'Fais-le', out: () => {}, exec: claude([{ faire: ecrit('moitie.txt'), mot: 'non fini' }]) });
    expect(e1.etat).toBe('sans-commit');
    const e2 = repondreRun(e1.id, repo, 'commite ton travail', { out: () => {}, exec: claude([{}]) });
    expect(e2.etat).toBe('sans-commit');
    expect(e2.detail).toBe('la session n\'a rien commité et laisse 1 fichier(s) non commité(s) : moitie.txt — ni rebase ni porte sur un arbre qui n\'est pas son '
      + 'commit (ils restent dans le worktree, à commiter ou retirer) ; elle n\'a rien dit');
  });

  it('une réponse dont la session commite le travail laissé : la suite reprend, porte jouée, intégré, `laisses` retiré', () => {
    const repo = depot('test -f moitie.txt');
    const e1 = executerRun({ repo, demande: 'Fais-le', out: () => {}, exec: claude([{ faire: ecrit('moitie.txt'), mot: 'non fini' }]) });
    const e2 = repondreRun(e1.id, repo, 'commite', { out: () => {}, exec: claude([{ faire: (cwd) => commit(cwd, 'moitie.txt'), mot: 'fini' }]) });
    expect(e2.etat).toBe('integre');
    expect(relire(e2).laisses).toBeUndefined();
  });

  it('bascule sur fable à la limite Opus : le passage continue, ce que la session opus a laissé compte encore', () => {
    const repo = depot(), appels: string[][] = [];
    const e = executerRun({ repo, demande: 'Fais-le', out: () => {}, attendre: null, exec: claude([
      { faire: ecrit('moitie.txt'), quota: 'You\'ve hit your Opus limit · resets Fri 10am (Europe/Paris)' }, { faire: fait('fait.txt'), mot: 'fini en fable' }], appels) });
    expect(appels).toHaveLength(2);
    expect(e.etat).toBe('sans-commit');
    expect(e.detail).toContain(': moitie.txt —');
    expect(e.detail).toContain('« fini en fable »');
  });
});

// Revue de L1236 (18-12) : l'arbre de référence (ce qui n'est pas mis sur la session) est pris au départ du run puis après chaque porte, et gardé dans l'état :
// ni une question, ni un quota, ni une reprise ne le reprennent ; un fichier laissé avant eux compte encore après.
describe('revue L1236 : la référence de l\'arbre survit aux questions, aux quotas et aux reprises', () => {
  const HEBDO = "You've hit your weekly limit · resets Thu 9am (Europe/Paris)";
  const horlogeTest = () => { let t = Date.parse('2026-11-11T16:00:00Z'); return { maintenant: () => new Date(t), attendre: (ms: number) => { t += ms; } }; };

  it('défaut 2 (reprise de quota seule) : moitie.txt écrit avant la limite hebdo, la reprise commite fait.txt seul — sans-commit qui nomme moitie.txt, rien d\'intégré', () => {
    const repo = depot('test -f fait.txt'), cible = git(repo, 'rev-parse', 'main'), appels: string[][] = [];
    const e = executerRun({ repo, demande: 'Fais-le', out: () => {}, ...horlogeTest(), exec: claude([{ faire: ecrit('moitie.txt'), quota: HEBDO }, { faire: fait('fait.txt'), mot: 'fini' }], appels) });
    expect(appels).toHaveLength(2);
    expect(e.etat).toBe('sans-commit');
    expect(e.detail).toMatch(/^la session laisse 1 fichier\(s\) non commité\(s\) : moitie\.txt — .* ; son dernier mot : « fini »$/);
    expect(git(repo, 'rev-parse', 'main')).toBe(cible);
  });

  it('défaut 2 (reprise de quota par --reponse) : même règle, l\'état relu du disque garde la référence', () => {
    const repo = depot('test -f fait.txt');
    const e1 = executerRun({ repo, demande: 'Fais-le', out: () => {}, attendre: null, exec: claude([{ faire: ecrit('moitie.txt'), quota: HEBDO }]) });
    expect(e1.etat).toBe('quota');
    const e2 = repondreRun(e1.id, repo, 'reprends', { out: () => {}, exec: claude([{ faire: fait('fait.txt') }]) });
    expect(e2.etat).toBe('sans-commit');
    expect(e2.detail).toContain(': moitie.txt —');
  });

  it('second avis, défaut 1 : le fichier laissé est renommé puis une question posée ; après la réponse, le renommé compte — sans-commit, il reste dans le worktree', () => {
    const repo = depot('test -f module.js');
    const e1 = executerRun({ repo, demande: 'Fais-le', out: () => {}, exec: claude([{ faire: (cwd) => { fait('fait.txt')(cwd); ecrit('draft', 'ok')(cwd); } }]) });
    expect(e1.etat).toBe('sans-commit');
    const e2 = repondreRun(e1.id, repo, 'Renomme le brouillon', { out: () => {}, exec: claude([{ faire: (cwd) => {
      writeFileSync(join(cwd, 'module.js'), readFileSync(join(cwd, 'draft'))); rmSync(join(cwd, 'draft')); writeFileSync(`${cwd}.question.md`, 'Valider ?');
    } }]) });
    expect(e2.etat).toBe('attente');
    const e3 = repondreRun(e2.id, repo, 'Oui', { out: () => {}, exec: claude([{}]) });
    expect(e3.etat).toBe('sans-commit');
    expect(e3.detail).toContain('la session laisse 1 fichier(s) non commité(s) : module.js —');
    expect(existsSync(join(repo, 'module.js'))).toBe(false);
    expect(existsSync(join(e3.worktree, 'module.js'))).toBe(true);
  });

  it('une question sans fichier laissé, puis une réponse qui commite : intégré (la référence gardée n\'invente rien)', () => {
    const repo = depot('test -f fait.txt');
    const e1 = executerRun({ repo, demande: 'Fais-le', out: () => {}, exec: claude([{ faire: (cwd) => writeFileSync(`${cwd}.question.md`, 'Lequel ?') }]) });
    expect(e1.etat).toBe('attente');
    const e2 = repondreRun(e1.id, repo, 'Celui-là', { out: () => {}, exec: claude([{ faire: fait('fait.txt') }]) });
    expect(e2.etat).toBe('integre');
  });

  it('second avis, défaut 2 : la correction rend exécutable un script suivi réécrit par la porte, sans le commiter — sans-commit, le mode compte', () => {
    const repo = depot('test -x check.sh\n  build: echo run > check.sh'), cible = git(repo, 'rev-parse', 'main');
    const e = executerRun({ repo, demande: 'Fais-le', out: () => {}, exec: claude([{ faire: fait('check.sh') }, { faire: (cwd) => chmodSync(join(cwd, 'check.sh'), 0o755) }]) });
    expect(e.etat).toBe('sans-commit');
    expect(e.detail).toContain('la correction laisse 1 fichier(s) non commité(s) : check.sh —');
    expect(git(repo, 'rev-parse', 'main')).toBe(cible);
  });

  it('la même correction qui commite le mode : intégré, exécutable sur la cible', () => {
    const repo = depot('test -x check.sh\n  build: echo run > check.sh');
    const e = executerRun({ repo, demande: 'Fais-le', out: () => {}, exec: claude([{ faire: fait('check.sh') }, { faire: (cwd) => {
      chmodSync(join(cwd, 'check.sh'), 0o755); git(cwd, 'update-index', '--chmod=+x', 'check.sh'); git(cwd, ...ID, 'commit', '-qm', 'exécutable');
    } }]) });
    expect(e.etat).toBe('integre');
    expect(git(repo, 'ls-files', '-s', 'check.sh')).toMatch(/^100755 /);
  });

  it('la porte réécrit sa sortie, la correction pose une question ; la réponse commite : la sortie de la porte n\'est pas mise sur elle, intégré', () => {
    const repo = depot('test -f fait.txt && echo porte >> ordre.log && test -f corrige.txt'), appels: string[][] = [];
    const e1 = executerRun({ repo, demande: 'Fais-le', out: () => {}, exec: claude([{ faire: fait('fait.txt') }, { faire: (cwd) => writeFileSync(`${cwd}.question.md`, 'Comment ?') }], appels) });
    expect(e1.etat).toBe('attente');
    expect(e1.detail).toBe('Comment ?');
    const e2 = repondreRun(e1.id, repo, 'Ainsi', { out: () => {}, exec: claude([{ faire: fait('corrige.txt') }]) });
    expect(e2.etat).toBe('integre');
  });

  it('la correction pose une question ET laisse un fichier : attente (la question d\'abord) ; la réponse sans commit le nomme', () => {
    const repo = depot('test -f fait.txt && test -f corrige.txt');
    const e1 = executerRun({ repo, demande: 'Fais-le', out: () => {}, exec: claude([{ faire: fait('fait.txt') }, { faire: (cwd) => { ecrit('corrige.txt')(cwd); writeFileSync(`${cwd}.question.md`, 'Je commite ?'); } }]) });
    expect(e1.etat).toBe('attente');
    const e2 = repondreRun(e1.id, repo, 'Non', { out: () => {}, exec: claude([{}]) });
    expect(e2.etat).toBe('sans-commit');
    expect(e2.detail).toContain(': corrige.txt —');
  });
});

// Seconde revue de L1236 (second avis, 19-12) : un même chemin sous deux entrées de statut compte ; un fichier remis dans son état de référence ne compte plus.
describe('seconde revue L1236 : sortie de porte commitée puis désindexée, et rapport désindexé à la reprise', () => {
  const PORTE = 'test -f fait.txt && echo porte >> ordre.log && test -f corrige.txt';

  it('défaut 1 : la correction commite la sortie de porte par erreur, puis git rm --cached sans commit — sans-commit qui la nomme, la porte pas rejouée, rien d\'intégré', () => {
    const repo = depot(PORTE), cible = git(repo, 'rev-parse', 'main'), appels: string[][] = [];
    const e = executerRun({ repo, demande: 'Fais-le', out: () => {}, exec: claude([{ faire: fait('fait.txt') }, { faire: (cwd) => {
      writeFileSync(join(cwd, 'corrige.txt'), 'ok'); commit(cwd, 'corrige.txt', 'ordre.log'); git(cwd, 'rm', '-q', '--cached', 'ordre.log');
    }, mot: 'corrigé' }], appels) });
    expect(git(e.worktree, 'status', '--porcelain')).toBe('D  ordre.log\n?? ordre.log');
    expect(e.etat).toBe('sans-commit');
    expect(e.detail).toMatch(/^la correction laisse 1 fichier\(s\) non commité\(s\) : ordre\.log — .* ; son dernier mot : « corrigé »$/);
    expect(readFileSync(join(e.worktree, 'ordre.log'), 'utf8')).toBe('porte\n'); // une seule porte jouée
    expect(git(repo, 'rev-parse', 'main')).toBe(cible);
  });

  it('défaut 1, l\'autre sens : la même correction qui commite aussi le retrait — intégré, la sortie de porte hors de la cible', () => {
    const repo = depot(PORTE);
    const e = executerRun({ repo, demande: 'Fais-le', out: () => {}, exec: claude([{ faire: fait('fait.txt') }, { faire: (cwd) => {
      writeFileSync(join(cwd, 'corrige.txt'), 'ok'); commit(cwd, 'corrige.txt', 'ordre.log'); git(cwd, 'rm', '-q', '--cached', 'ordre.log'); git(cwd, ...ID, 'commit', '-qm', 'retire ordre.log');
    } }]) });
    expect(e.etat).toBe('integre');
    expect(git(repo, 'ls-files')).not.toContain('ordre.log');
  });

  it('défaut 2 : git add -A sans commit (sans-commit) ; la réponse désindexe le rapport de la porte et commite le correctif — intégré, le rapport hors de la cible', () => {
    const repo = depot(PORTE);
    const e1 = executerRun({ repo, demande: 'Fais-le', out: () => {}, exec: claude([{ faire: fait('fait.txt') }, { faire: (cwd) => { ecrit('corrige.txt')(cwd); git(cwd, 'add', '-A'); } }]) });
    expect(e1.etat).toBe('sans-commit');
    expect(relire(e1).laisses).toEqual(['corrige.txt', 'ordre.log']);
    const e2 = repondreRun(e1.id, repo, 'Désindexe le rapport, commite le correctif', { out: () => {}, exec: claude([{ faire: (cwd) => {
      git(cwd, 'restore', '--staged', 'ordre.log'); git(cwd, ...ID, 'commit', '-qm', 'correctif');
    } }]) });
    expect(e2.etat, e2.detail).toBe('integre');
    expect(relire(e2).laisses).toBeUndefined();
    expect(git(repo, 'ls-files')).toContain('corrige.txt');
    expect(git(repo, 'ls-files')).not.toContain('ordre.log');
  });

  it('défaut 2, l\'autre sens : la réponse commite le correctif mais laisse le rapport indexé — sans-commit, le rapport seul nommé', () => {
    const repo = depot(PORTE), cible = git(repo, 'rev-parse', 'main');
    const e1 = executerRun({ repo, demande: 'Fais-le', out: () => {}, exec: claude([{ faire: fait('fait.txt') }, { faire: (cwd) => { ecrit('corrige.txt')(cwd); git(cwd, 'add', '-A'); } }]) });
    const e2 = repondreRun(e1.id, repo, 'Commite le correctif', { out: () => {}, exec: claude([{ faire: (cwd) => {
      git(cwd, 'restore', '--staged', 'ordre.log'); git(cwd, ...ID, 'commit', '-qm', 'correctif'); git(cwd, 'add', 'ordre.log');
    } }]) });
    expect(e2.etat).toBe('sans-commit');
    expect(relire(e2).laisses).toEqual(['ordre.log']);
    expect(git(repo, 'rev-parse', 'main')).toBe(cible);
  });
});
