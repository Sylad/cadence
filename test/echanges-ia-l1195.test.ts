import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  avecBrief, consigneCorrection, criteresDeLaDemande, defautsMajeurs, dernierBloc, ecartsBrief, ligneRapportJson, lireSuivi, rendreBrief, revueNormalisee,
  SCHEMA_RAPPORT, SCHEMA_REVUE, verifierRapport,
} from '../scripts/echanges-ia.mjs';
import { commandesNommees } from '../scripts/commandes-du-brief.mjs';
import { fichierRevue, revoir } from '../src/lead/moteur-revues.js';
import { tempDir } from './helpers.js';

// L1195 (D-97) : échanges entre IA structurés — brief à champs fixes, rapport JSON, revue JSON, défauts majeurs passés tels quels à la correction.

const BRIEF = { but: 'Ajouter --sec', criteres: ['le drapeau est accepté', "l'aide le cite", 'un test le couvre'], fichiers: ['src/a.ts'] };
const json = (o: unknown) => `\`\`\`json\n${JSON.stringify(o, null, 2)}\n\`\`\``;
const rapport = (criteres: unknown[], plus: Record<string, unknown> = {}) => `=== FINI ===\nfait.\n${json({ schema: SCHEMA_RAPPORT, criteres, ...plus })}\n`;
const tenu = (id: string) => ({ id, tenu: true, preuve: { commande: 'npx vitest run test/a.test.ts', sortie: '1 passed' } });
const defaut = (id: string, o: Record<string, unknown> = {}) => ({
  id, ou: 'src/a.ts:3', introduit_par_le_lot: true, usage_normal: true, scenario: 'cadence x --sec', preuve: 'node bin/x --sec', sortie: 'TypeError', classe: 'majeur', ...o,
});
const revue = (o: Record<string, unknown>, verdict = 'non conforme') => `Relu.\n${json({ schema: SCHEMA_REVUE, verdict: 'non conforme', defauts: [], ...o })}\nVERDICT: ${verdict}\n`;

describe('brief à champs fixes (cadence.brief/1)', () => {
  it('valide : rendu à sections, critères numérotés C1…Cn dans l\'ordre, consigne du rapport JSON qui les nomme', () => {
    expect(ecartsBrief(BRIEF)).toEqual([]);
    const t = rendreBrief(BRIEF);
    expect(t).toMatch(/^Brief \(cadence\.brief\/1\)\n\nBut : Ajouter --sec\n/);
    expect(t).toContain("- C1 : le drapeau est accepté\n- C2 : l'aide le cite\n- C3 : un test le couvre\n");
    expect(t).toContain('Hors périmètre : rien de précisé');
    expect(t).toContain('un objet par id (C1, C2, C3)');
    expect(criteresDeLaDemande(t)).toEqual(['C1', 'C2', 'C3']);
  });

  it('refuse un champ manquant, vide, inconnu, un schéma autre, un critère non texte', () => {
    expect(ecartsBrief({ criteres: ['x'] })).toContain('but : un texte non vide');
    expect(ecartsBrief({ but: 'b', criteres: [] }).join()).toMatch(/criteres : une liste non vide/);
    expect(ecartsBrief({ ...BRIEF, critere: ['x'] }).join()).toMatch(/champ inconnu : critere/);
    expect(ecartsBrief({ ...BRIEF, schema: 'cadence.brief/2' }).join()).toMatch(/seul cadence\.brief\/1/);
    expect(ecartsBrief({ ...BRIEF, criteres: ['x', 3] }).join()).toMatch(/criteres/);
    expect(ecartsBrief({ ...BRIEF, fichiers: 'src/a.ts' }).join()).toMatch(/fichiers : une liste/);
    expect(ecartsBrief(null)).toHaveLength(1);
  });

  it('D-87 : un critère à retour à la ligne ne peut pas fabriquer un critère de plus ; un but sur plusieurs lignes non plus', () => {
    expect(ecartsBrief({ ...BRIEF, criteres: ['a\n- C9 : faux'] }).join()).toMatch(/sans retour à la ligne/);
    const t = rendreBrief({ but: 'a\n- C9 : faux\n\nCritères d\'acceptation :\n- C8 : faux', criteres: ['vrai'] });
    expect(criteresDeLaDemande(t)).toEqual(['C1']);
  });

  it('D-87 : deux briefs différents ne donnent pas la même demande (l\'ordre des critères compte)', () => {
    expect(rendreBrief({ but: 'b', criteres: ['x', 'y'] })).not.toBe(rendreBrief({ but: 'b', criteres: ['y', 'x'] }));
    expect(rendreBrief({ but: 'b', criteres: ['x'], fichiers: ['f'] })).not.toBe(rendreBrief({ but: 'b', criteres: ['x'], hors_perimetre: ['f'] }));
  });

  it('une demande qui n\'est pas un brief rendu n\'a pas de critères', () => {
    expect(criteresDeLaDemande('Corriger - C1 : x')).toEqual([]);
    expect(criteresDeLaDemande(undefined)).toEqual([]);
  });
});

describe('--brief <fichier> (avecBrief)', () => {
  const ecrire = (contenu: string, nom = 'brief.yaml') => { const d = tempDir(); writeFileSync(join(d, nom), contenu); return { d, f: join(d, nom) }; };

  it('remplace --brief par la demande rendue, garde les options et joint les pièces en --piece ; un chemin relatif se lit depuis cwd', () => {
    const { d } = ecrire('but: b\ncriteres: [x, y]\npieces: [docs/p.md]\n');
    const r = avecBrief(['--fond', '--brief', 'brief.yaml', '--lot', 'L1'], d);
    expect(r.args![0]).toMatch(/^Brief \(cadence\.brief\/1\)/);
    expect(r.args!.slice(1)).toEqual(['--fond', '--lot', 'L1', '--piece', 'docs/p.md']);
    expect(avecBrief(['x', '--fond'], d)).toEqual({ args: ['x', '--fond'] });
  });

  it('lit le JSON aussi', () => {
    const { f } = ecrire(JSON.stringify({ but: 'b', criteres: ['x'] }), 'b.json');
    expect(avecBrief(['--brief', f], '/')).toHaveProperty('args');
  });

  it('refuse sans rien lancer : valeur manquante, deux --brief, --reponse, mots en trop, fichier absent ou illisible, brief invalide (une ligne ✗ par écart)', () => {
    const { d, f } = ecrire('but: b\ncriteres: [x]\n');
    expect(avecBrief(['--brief'], d).erreur).toMatch(/le fichier manque/);
    expect(avecBrief(['--brief', '--fond'], d).erreur).toMatch(/le fichier manque/);
    expect(avecBrief(['--brief', f, '--brief', f], d).erreur).toMatch(/une seule fois/);
    expect(avecBrief(['--brief', f, '--reponse', 'r1'], d).erreur).toMatch(/au lancement/);
    expect(avecBrief(['--brief', f, 'en', 'plus'], d).erreur).toMatch(/mots en trop : en plus/);
    expect(avecBrief(['--brief', f, '--lot', 'L1', '--piece', 'a.md'], d)).toHaveProperty('args');
    expect(avecBrief(['--brief', 'absent.yaml'], d).erreur).toMatch(/brief illisible : absent\.yaml.*rien n'est lancé/);
    expect(avecBrief(['--brief', ecrire('but: [\n').f], d).erreur).toMatch(/brief illisible/);
    const e = avecBrief(['--brief', ecrire('but: ""\ncritere: [x]\n').f], d).erreur!;
    expect(e).toMatch(/refusé, rien n'est lancé/);
    expect(e.split('\n').filter((l) => l.startsWith('  ✗ '))).toHaveLength(3);
  });

  it('D-87 : le brief est lu une fois au lancement ; le réécrire ensuite ne change pas les arguments rendus (le run détaché reçoit le texte)', () => {
    const { d, f } = ecrire('but: avant\ncriteres: [x]\n');
    const r = avecBrief(['--brief', f, '--fond'], d);
    writeFileSync(f, 'but: après\ncriteres: [y]\n');
    expect(r.args![0]).toContain('But : avant');
    expect(r.args).not.toContain(f);
  });
});

describe('rapport de fin JSON (cadence.rapport/1)', () => {
  const demande = rendreBrief(BRIEF);

  it('tous tenus avec preuve : compte ; un non tenu est nommé', () => {
    expect(ligneRapportJson(demande, rapport([tenu('C1'), tenu('C2'), tenu('C3')]))).toBe('rapport JSON : 3/3 critères tenus');
    const r = rapport([tenu('C1'), { id: 'C2', tenu: false, preuve: { commande: '', sortie: 'pas fait' } }, tenu('C3')], { tests_joues: [{ commande: 'npx vitest run', sortie: 'ok' }] });
    expect(ligneRapportJson(demande, r)).toBe('rapport JSON : 2/3 critères tenus (non tenus : C2)');
  });

  it('absent, illisible, ids manquants, inconnus, en double, tenu sans preuve, tenu en texte : dit à reprendre', () => {
    expect(ligneRapportJson(demande, '=== FINI ===\nfait')).toBe('rapport JSON absent (cadence.rapport/1, 3 critères au brief)');
    expect(ligneRapportJson(demande, `\`\`\`json\n{"schema": "${SCHEMA_RAPPORT}", }\n\`\`\``)).toMatch(/^rapport cadence\.rapport\/1 : JSON illisible/);
    expect(ligneRapportJson(demande, rapport([tenu('C1'), tenu('C2')]))).toMatch(/C3 absent/);
    expect(ligneRapportJson(demande, rapport([tenu('C1'), tenu('C2'), tenu('C3'), tenu('C4')]))).toMatch(/C4 n'est pas un critère du brief/);
    expect(ligneRapportJson(demande, rapport([tenu('C1'), tenu('C1'), tenu('C2'), tenu('C3')]))).toMatch(/C1 donné deux fois/);
    expect(ligneRapportJson(demande, rapport([tenu('C1'), tenu('C2'), { id: 'C3', tenu: true, preuve: { commande: 'x', sortie: '' } }]))).toMatch(/C3 tenu sans preuve/);
    expect(ligneRapportJson(demande, rapport([tenu('C1'), tenu('C2'), { ...tenu('C3'), tenu: 'true' }]))).toMatch(/sans tenu booléen/);
    expect(ligneRapportJson(demande, rapport([tenu('c1'), tenu('C2'), tenu('C3')]))).toMatch(/c1 n'est pas un critère/);
  });

  it('D-87 : deux rapports différents ne donnent pas la même ligne (C1 non tenu contre C1 absent)', () => {
    const a = ligneRapportJson(demande, rapport([{ id: 'C1', tenu: false, preuve: {} }, tenu('C2'), tenu('C3')]));
    const b = ligneRapportJson(demande, rapport([tenu('C2'), tenu('C3')]));
    expect(a).not.toBe(b);
  });

  it('le dernier bloc compte : un bloc cité plus haut ne remplace pas la réponse ; un bloc d\'un autre schéma est ignoré', () => {
    const t = `${rapport([tenu('C1')])}\n${json({ schema: 'autre' })}\n${rapport([tenu('C1'), tenu('C2'), tenu('C3')])}`;
    expect(ligneRapportJson(demande, t)).toBe('rapport JSON : 3/3 critères tenus');
    expect(dernierBloc(json({ schema: 'autre' }), SCHEMA_RAPPORT)).toBeNull();
  });

  it('sans brief : rien à dire sans bloc, la forme seule avec un bloc', () => {
    expect(ligneRapportJson('Corrige le bug', '=== FINI ===\nfait')).toBe('');
    expect(ligneRapportJson('Corrige', rapport([tenu('D1'), { id: 'D2', tenu: false }]))).toBe('rapport JSON : 1/2 critères tenus (non tenus : D2)');
    expect(verifierRapport({ criteres: 'x' }).ecarts).toEqual(['criteres : une liste']);
    expect(verifierRapport({ criteres: [], non_verifie: [1] }).ecarts).toEqual(['non_verifie : une liste de textes']);
  });
});

describe('revue JSON (cadence.revue/1)', () => {
  it('un majeur prouvé rend la revue non conforme, même quand la ligne VERDICT dit conforme', () => {
    const n = revueNormalisee(revue({ verdict: 'conforme', defauts: [defaut('D1')] }, 'conforme'));
    expect(n).toMatch(/majeurs : D1/);
    expect(n).toMatch(/\nVERDICT: non conforme \(revue JSON : majeur D1\)\n$/);
  });

  it('majeur seulement si les trois : un « majeur » hors lot, hors usage normal ou sans preuve est déclassé en mineur', () => {
    for (const [o, pourquoi] of [[{ introduit_par_le_lot: false }, 'pas introduit par le lot'], [{ usage_normal: false }, 'hors usage normal'],
      [{ sortie: '' }, 'sans preuve rejouable'], [{ usage_normal: 'true' }, 'hors usage normal']] as const) {
      const sortie = revue({ verdict: 'non conforme', defauts: [defaut('D1', o)] });
      const n = revueNormalisee(sortie);
      expect(n).toContain(`D1 (${pourquoi}`);
      expect(n).toMatch(/VERDICT: conforme \(revue JSON : D1 déclassé en mineur\)/);
      expect(defautsMajeurs(sortie)).toEqual([]);
    }
  });

  it('même genre de verdict : aucune ligne VERDICT ajoutée ; un verdict JSON indécis reste indécis', () => {
    expect(revueNormalisee(revue({ defauts: [defaut('D1')] }))).not.toContain('VERDICT:');
    expect(revueNormalisee(revue({ verdict: 'conforme', defauts: [] }, 'conforme'))).not.toContain('VERDICT:');
    expect(revueNormalisee(revue({ verdict: 'indécis', defauts: [] }, 'conforme'))).toMatch(/VERDICT: indécis \(revue JSON\)/);
  });

  it('défaut illisible ou en double : indécis ; verdict inconnu : la ligne VERDICT décide, la note le dit', () => {
    expect(revueNormalisee(revue({ verdict: 'conforme', defauts: [{ id: 'D1' }] }, 'conforme'))).toMatch(/VERDICT: indécis \(revue JSON : 1 défaut/);
    expect(revueNormalisee(revue({ verdict: 'conforme', defauts: [defaut('D1', { classe: 'mineur' }), defaut('D1', { classe: 'mineur' })] }, 'conforme')))
      .toMatch(/D1 donné deux fois[\s\S]*VERDICT: indécis/);
    const n = revueNormalisee(revue({ verdict: 'ok' }, 'conforme'));
    expect(n).toMatch(/verdict "ok"/);
    expect(n).not.toContain('VERDICT:');
  });

  it('sans bloc et sans revue précédente JSON : rien ne change (revue d\'avant L1195)', () => {
    expect(revueNormalisee('Relu.\nVERDICT: conforme\n')).toBe('');
  });

  it('passe 2 : chaque défaut majeur de la revue précédente doit avoir un suivi prouvé ; sinon indécis, non corrigé : non conforme', () => {
    const avant = `projet: p\nlot: L1\nsha: abc1234\npasse: 1\n---\n\n${revue({ defauts: [defaut('D1'), defaut('D2'), defaut('D3', { classe: 'mineur' })] })}`;
    const ok = (id: string) => ({ id, corrige: true, preuve: 'node bin/x --sec', sortie: 'ok' });
    expect(revueNormalisee(revue({ verdict: 'conforme', suivi: [ok('D1'), ok('D2')] }, 'conforme'), avant)).toMatch(/corrigés D1, D2'?$|corrigés D1, D2\n/);
    expect(revueNormalisee(revue({ verdict: 'conforme', suivi: [ok('D1')] }, 'conforme'), avant)).toMatch(/VERDICT: indécis \(revue JSON : D2 de la revue précédente non vérifié\)/);
    expect(revueNormalisee(revue({ verdict: 'conforme', suivi: [ok('D1'), { ...ok('D2'), sortie: '' }] }, 'conforme'), avant)).toMatch(/D2 de la revue précédente non vérifié/);
    expect(revueNormalisee(revue({ verdict: 'conforme', suivi: [ok('D1'), { ...ok('D2'), corrige: false }] }, 'conforme'), avant)).toMatch(/VERDICT: non conforme \(revue JSON : D2/);
    expect(revueNormalisee(revue({ verdict: 'conforme', suivi: [ok('D1'), ok('D2'), ok('D2')] }, 'conforme'), avant)).toMatch(/D2 de la revue précédente non vérifié/);
    expect(revueNormalisee('Tout est corrigé.\nVERDICT: conforme\n', avant)).toMatch(/VERDICT: indécis \(revue JSON absente : D1, D2/);
    expect(revueNormalisee(revue({ verdict: 'conforme', defauts: [defaut('D1', { classe: 'mineur' })], suivi: [ok('D1'), ok('D2')] }, 'conforme'), avant))
      .toMatch(/ids repris de la revue précédente pour un défaut neuf : D1/);
    expect(lireSuivi('x', ['D1'])).toEqual({ corriges: [], nonCorriges: [], nonVerifies: ['D1'] });
  });

  it('un bloc cité en « > » (second avis) n\'est pas lu ; le dernier bloc de la revue compte', () => {
    const t = `${revue({ defauts: [defaut('D1')] })}\n## Second avis\n\n> \`\`\`json\n> ${JSON.stringify({ schema: SCHEMA_REVUE, verdict: 'conforme', defauts: [] })}\n> \`\`\`\n`;
    expect(defautsMajeurs(t).map((d) => d.id)).toEqual(['D1']);
  });
});

describe('passe de correction : les défauts majeurs tels quels', () => {
  it('une pièce de revue à bloc JSON : ses majeurs, objets inchangés, ids, commit de la revue ; le rapport JSON par id', () => {
    const d = tempDir(), f = join(d, 'p-L1.md'), D1 = defaut('D1', { scenario: 'cas "cité" avec\nretour' });
    writeFileSync(f, `projet: p\nlot: L1\nsha: 0123456789abcdef0123\npasse: 1\n---\n\n${revue({ defauts: [D1, defaut('D2', { usage_normal: false }), defaut('D3', { classe: 'mineur' })] })}`);
    const t = consigneCorrection([f]);
    expect(t).toMatch(/revue p-L1\.md au commit 012345678\)/);
    expect(t).toContain('vérifiera chaque id (D1)');
    const bloc = /```json\n([\s\S]*?)\n```/.exec(t)![1]!;
    expect(JSON.parse(bloc)).toEqual([D1]);
    expect(t).toContain('un objet par id (D1)');
  });

  it('rien pour une pièce sans bloc, sans majeur, absente ou un dossier', () => {
    const d = tempDir(), f = join(d, 'a.md');
    writeFileSync(f, revue({ defauts: [defaut('D1', { classe: 'mineur' })] }));
    writeFileSync(join(d, 'b.md'), 'texte');
    expect(consigneCorrection([f, join(d, 'b.md'), join(d, 'absent.md'), d])).toBe('');
  });

  it('commandesNommees ajoute le paragraphe des défauts au brief du run (pièce = fichier de revue) ; lu au lancement', () => {
    const repo = tempDir(), f = join(tempDir(), 'r.md');
    writeFileSync(f, revue({ defauts: [defaut('D7')] }));
    const n = commandesNommees(repo, {}, 'Corriger le lot L1 selon la revue jointe', undefined, [f]);
    expect(n.texte).toContain('Défauts majeurs à corriger (cadence.revue/1, revue r.md)');
    writeFileSync(f, revue({ defauts: [] }));
    expect(n.texte).toContain('"id": "D7"');
    expect(commandesNommees(repo, {}, 'Corriger', undefined, [f]).texte).not.toContain('Défauts majeurs');
  });
});

describe('moteur : la revue jetable lit le JSON', () => {
  const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  /** Un dépôt à une branche de run ; un faux claude qui écrit ses arguments dans `vu` et imprime la sortie suivante de `sorties`. */
  function banc(sorties: string[]) {
    const depot = join(tempDir(), 'p'), bin = tempDir(), vu = join(tempDir(), 'vu.txt'), home = tempDir();
    mkdirSync(depot); // la revue s'écrit dans <parent>/.cadence/revues : le parent est un dossier du test
    g(depot, 'init', '-q', '-b', 'main');
    writeFileSync(join(depot, 'a.txt'), 'a\n');
    g(depot, '-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '-A');
    g(depot, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init');
    sorties.forEach((s, i) => writeFileSync(join(bin, `s${i}`), s));
    writeFileSync(join(bin, 'n'), '0');
    writeFileSync(join(bin, 'claude'), `#!/bin/sh\nn=$(cat ${bin}/n)\nprintf '%s\\n' "$@" >> ${vu}\necho "=== appel $n" >> ${vu}\ncat ${bin}/s$n\necho $((n+1)) > ${bin}/n\n`);
    chmodSync(join(bin, 'claude'), 0o755);
    const env = { HOME: home, CADENCE_HOME: home, PATH: `${bin}:${process.env.PATH}` };
    const commit = (nom: string) => {
      writeFileSync(join(depot, nom), `${nom}\n`);
      g(depot, '-c', 'user.name=t', '-c', 'user.email=t@t', 'add', nom);
      g(depot, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', `feat(L1): ${nom}`);
      return g(depot, 'rev-parse', 'HEAD');
    };
    return { depot, env, vu, commit, t: (sha: string) => ({ depot, lot: 'L1', branche: 'main', sha, fichier: fichierRevue(depot, 'L1') }) };
  }

  it('passe 1 : la consigne demande le JSON ; un majeur prouvé sous un « VERDICT: conforme » rend non conforme ; passe 2 sans suivi de D1 : indécis', async () => {
    const b = banc([revue({ verdict: 'conforme', defauts: [defaut('D1')] }, 'conforme'), 'Tout est corrigé.\nVERDICT: conforme\n',
      revue({ verdict: 'conforme', suivi: [{ id: 'D1', corrige: true, preuve: 'node x', sortie: 'ok' }] }, 'conforme')]);
    const T0 = new Date('2026-12-16T10:00:00Z');
    expect(await revoir(b.t(b.commit('x.txt')), b.env, T0, () => {})).toBe('non conforme (revue JSON : majeur D1)');
    expect(readFileSync(b.vu, 'utf8')).toContain('Rends aussi ta revue en JSON (cadence.revue/1)');
    expect(await revoir(b.t(b.commit('y.txt')), b.env, T0, () => {})).toMatch(/^indécis \(revue JSON absente : D1/);
    const appel1 = readFileSync(b.vu, 'utf8').split('=== appel 0')[1]!;
    expect(appel1).toContain('La revue précédente a ces défauts majeurs : D1.');
    expect(await revoir(b.t(b.commit('z.txt')), b.env, T0, () => {})).toBe('conforme');
  });
});
