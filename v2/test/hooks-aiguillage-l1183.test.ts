// L1183 : au banc complet du 13-12, la fiche disait « hook lecture-obligatoire chargé dans 1 session sur 3 du bras cadence-run ». Ce n'était pas un hook
// perdu : cadence-run est aiguillé banc par banc (v2/src/run/aiguillage.ts). Le banc qui a des pièces ou une référence part en mode complet, avec
// settings-sequence-v2.json (lecture-obligatoire.mjs) ; les autres en mode léger, avec settings-banc.json (lecture-obligatoire.mjs --recherche). Deux hooks,
// deux noms, chacun dans les seules sessions qui l'ont reçu. La fiche le dit maintenant sans ⚠ ; un greffon absent d'une session reste ⚠.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Banc } from '../src/bench/banc.js';
import { lancerBras } from '../src/bench/bras.js';
import type { Executeur } from '../src/session/claude.js';
import { ajouterHooks, compterHooks, ligneHooks, releveVide, type Hook, type ReleveHooks } from '../../scripts/environnement-banc.mjs';
import { dossierTemp } from './temp.js';

const BRIEFS = join(import.meta.dirname, '..', 'briefs');
beforeEach(() => {
  vi.stubEnv('HOME', dossierTemp('l1183-home-')); vi.stubEnv('CLAUDE_CONFIG_DIR', undefined);
  vi.stubEnv('CADENCE_BANC_REGLAGES_ADMINISTRES', dossierTemp('l1183-admin-'));
});
afterEach(() => { vi.unstubAllEnvs(); });

const init = (plugins: object[] = []) => JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1', claude_code_version: '2.1.337', plugins });
const result = JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: 's1', total_cost_usd: 0.1, modelUsage: {}, result: '=== FINI ===\nfait.' });
let n = 0;
/** Un Read du fil principal, ses `k` hooks PreToolUse partis (un hook_started par commande que le déclenchement lance), son résultat. */
const lu = (k = 1) => {
  const id = `toolu_${++n}`;
  return [JSON.stringify({ type: 'assistant', message: { id: `m${n}`, content: [{ type: 'tool_use', id, name: 'Read' }] } }),
    ...Array.from({ length: k }, () => JSON.stringify({ type: 'system', subtype: 'hook_started', hook_name: 'PreToolUse:Read', hook_event: 'PreToolUse' })),
    JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id }] } })].join('\n');
};
const session = () => [init(), lu(), result].join('\n');

/** Un banc dont le clone a une référence (docs/normes/centres.md) : la demande qui nomme « centres de pression » part en mode complet. */
function banc(id: string, demande: string): { b: Banc; clone: string } {
  const r = dossierTemp('l1183-');
  const dir = join(r, 'bancs', id); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'demande.md'), demande);
  const clone = join(r, 'runs', 'x', id, 'c1'); mkdirSync(join(clone, 'docs', 'normes'), { recursive: true });
  writeFileSync(join(clone, 'docs', 'normes', 'centres.md'), '# norme');
  writeFileSync(join(clone, 'cadence.yaml'), 'references:\n  run:\n    - mots: [centres de pression]\n      docs: [docs/normes/centres.md]\n');
  return { b: { id, dir, secrets: join(r, 'secrets', id), projet: 't', source: '/s', base: 'abc1234', install: 'true', tests: 'true', visible: false,
    taille: 'fonction', frais: false, reponses: false }, clone };
}
const CADENCE_RUN = { nom: 'cadence-run', modele: 'opus', brief: join(BRIEFS, 'bras-A.md'), aiguillage: true };

describe('L1183 — un hook des réglages du bras que l\'aiguillage ne donne qu\'à une partie des sessions n\'est pas un hook perdu', () => {
  it('banc court rejoué : 1 banc en mode complet, 2 en mode léger ; chaque hook appelé là où il est donné, sans ⚠', () => {
    const exec: Executeur = () => ({ stdout: session(), code: 0 });
    const demandes = ['Ajoute les centres de pression à la carte.', 'Ajoute un séparateur.', 'Renomme le bouton.'];
    const releve = demandes.map((d, i) => { const x = banc(`${i + 1}-t`, d); return lancerBras(x.b, CADENCE_RUN, x.clone, exec).claude!.hooks!; })
      .reduce<ReleveHooks | undefined>((s, x) => ajouterHooks(s, x), undefined)!;
    expect(releve.sessions).toBe(3);
    expect(releve.aiguillees).toBe(3); // revue L1183 : chaque session d'un bras aiguillé, qui a reçu ses réglages, est comptée
    const M = 'PreToolUse[Edit|Write|MultiEdit|NotebookEdit|Bash|Read|Glob|Grep]';
    const complet = `${M} lecture-obligatoire.mjs (réglages du bras)`, leger = `${M} lecture-obligatoire.mjs --recherche (réglages du bras)`;
    expect(Object.keys(releve.hooks).sort()).toEqual([complet, leger].sort());
    expect(releve.hooks[complet]).toMatchObject({ chargees: 1, sessions: 1, sessions_appel: 1, incomplets: 0 });
    expect(releve.hooks[leger]).toMatchObject({ chargees: 2, sessions: 2, sessions_appel: 2, incomplets: 0 });
    const ligne = ligneHooks('cadence-run', releve);
    expect(ligne).not.toContain('⚠');
    expect(ligne).toContain(`${complet} : donné à 1 session(s) sur 3 (aiguillage), 1 appel(s), 1 session(s) sur 1`);
    expect(ligne).toContain(`${leger} : donné à 2 session(s) sur 3 (aiguillage), 2 appel(s), 2 session(s) sur 2`);
  });

  const hookBras = (commande: string): Hook => ({ source: 'réglages du bras', evenement: 'PreToolUse', matcher: 'Read', commande });
  const sessions = (declares: Hook[][], stdouts: string[], aiguillee = true) => stdouts.reduce((c, s, i) => compterHooks(c, declares[i], s), releveVide(aiguillee));
  const complet = hookBras('node "/v2/hooks/lecture-obligatoire.mjs" || exit 2'), leger = hookBras('node "/v2/hooks/lecture-obligatoire.mjs" --recherche || exit 2');

  it('donné mais jamais appelé là où il l\'était : le ⚠ d\'appel reste (l\'aiguillage n\'excuse que les sessions qui ne l\'ont pas reçu)', () => {
    const sansHook = [init(), JSON.stringify({ type: 'assistant', message: { id: 'mx', content: [{ type: 'tool_use', id: 'tx', name: 'Read' }] } }),
      JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tx' }] } })].join('\n');
    const r = sessions([[complet], [leger], [leger]], [sansHook, session(), session()]);
    expect(ligneHooks('cadence-run', r)).toMatch(/lecture-obligatoire\.mjs \(réglages du bras\) : donné à 1 session\(s\) sur 3 \(aiguillage\), ⚠ jamais appelé \(⚠ 1 déclenchement\(s\) incomplet\(s\)\)/);
    expect(ligneHooks('cadence-run', r)).toMatch(/^⚠ /);
  });

  it('deux commandes homonymes des réglages du bras (empreinte #xxxxxx au nom) : lues comme réglages du bras, pas comme un greffon', () => {
    const a = hookBras('node "/c1/hooks/lecture-obligatoire.mjs" || exit 2'), b = hookBras('node "/c2/hooks/lecture-obligatoire.mjs" || exit 2');
    const r = sessions([[a, b], [leger], [leger]], [session(), session(), session()]);
    const noms = Object.keys(r.hooks);
    expect(noms).toHaveLength(3);
    expect(noms.filter((x) => /\(réglages du bras\) #[0-9a-f]{6}$/.test(x))).toHaveLength(2);
    expect(ligneHooks('cadence-run', r)).not.toContain('chargé dans');
    expect(ligneHooks('cadence-run', r)).toMatch(/#[0-9a-f]{6} : donné à 1 session\(s\) sur 3 \(aiguillage\)/);
  });

  it('bras non aiguillé (aiguillees absent), greffon cadence absent d\'une session : « ⚠ chargé dans » ; le cas aiguillees = sessions est plus bas (majeur 1)', () => {
    const g = dossierTemp('l1183-greffon-'); mkdirSync(join(g, 'hooks'));
    writeFileSync(join(g, 'hooks', 'hooks.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Read', hooks: [{ type: 'command', command: 'echo "(réglages du bras)"' }] }] } }));
    const avec = [init([{ name: 'cadence', path: g }]), lu(), result].join('\n');
    const r = sessions([[], []], [avec, session()]);
    const ligne = ligneHooks('A', r);
    expect(ligne).toMatch(/\(greffon cadence\) : ⚠ chargé dans 1 session\(s\) sur 2, /);
    expect(ligne).not.toContain('aiguillage');
  });

  // Revue L1183 (mineur) : le suffixe « (réglages du bras) » ne suffit pas, il faut que le bras soit aiguillé, dans chaque session, et que chaque session
  // ait reçu ses réglages. Sinon l'absence partielle d'un hook de réglages est une anomalie (--settings illisible) et garde son ⚠.
  it('bras A non aiguillé, --settings illisible dans une session sur 3 : « ⚠ chargé dans 2 session(s) sur 3 », pas « donné … (aiguillage) »', () => {
    const r = sessions([[leger], [leger], []], [session(), session(), session()], false);
    expect(r.aiguillees ?? 0).toBe(0);
    const ligne = ligneHooks('A', r);
    expect(ligne).toMatch(/^⚠ Hooks de cadence \(A\) : .*--recherche \(réglages du bras\) : ⚠ chargé dans 2 session\(s\) sur 3, 2 appel\(s\), 2 session\(s\) sur 2$/);
    expect(ligne).not.toContain('aiguillage');
  });

  it('bras aiguillé dont une session n\'a reçu aucun hook de ses réglages (--settings illisible) : ⚠ chargé dans, pas excusé par l\'aiguillage', () => {
    const r = sessions([[complet], [leger], []], [session(), session(), session()]);
    expect(r.aiguillees).toBe(2);
    const ligne = ligneHooks('cadence-run', r);
    expect(ligne).toContain('lecture-obligatoire.mjs (réglages du bras) : ⚠ chargé dans 1 session(s) sur 3, ');
    expect(ligne).toContain('--recherche (réglages du bras) : ⚠ chargé dans 1 session(s) sur 3, ');
    expect(ligne).not.toContain('aiguillage');
  });

  it('relevé d\'avant le correctif (sans `aiguillees`) additionné à un relevé aiguillé : la partie inconnue garde le ⚠', () => {
    const ancien = sessions([[complet]], [session()], false), neuf = sessions([[leger], [leger]], [session(), session()]);
    const r = ajouterHooks(ancien, neuf)!;
    expect(r).toMatchObject({ sessions: 3, aiguillees: 2 });
    expect(ligneHooks('cadence-run', r)).toContain('lecture-obligatoire.mjs (réglages du bras) : ⚠ chargé dans 1 session(s) sur 3, ');
    // et dans l'autre sens, la somme reste la même
    expect(ajouterHooks(neuf, ancien)).toMatchObject({ sessions: 3, aiguillees: 2 });
    // tout aiguillé : la somme garde le compte, plus de ⚠
    const tout = ajouterHooks(sessions([[complet]], [session()]), neuf)!;
    expect(tout).toMatchObject({ sessions: 3, aiguillees: 3 });
    expect(ligneHooks('cadence-run', tout)).not.toContain('⚠');
  });

  // ——— Revue du 16-12 (cb545693c) ———
  const greffon = (commande: string) => {
    const g = dossierTemp('l1183-greffon-'); mkdirSync(join(g, 'hooks'));
    writeFileSync(join(g, 'hooks', 'hooks.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Read', hooks: [{ type: 'command', command: commande }] }] } }));
    return [init([{ name: 'cadence', path: g }]), lu(2), result].join('\n'); // 2 commandes sur Read : celle du greffon et celle des réglages du bras
  };

  it('majeur 1 — bras aiguillé, aiguillees = sessions, greffon cadence absent d\'une session : « ⚠ chargé dans », jamais « donné … (aiguillage) »', () => {
    // la commande du greffon cite « (réglages du bras) » : seul le nom (sa source, en fin de nom) décide, pas le texte de la commande
    const r = sessions([[leger], [leger]], [greffon('echo "(réglages du bras)"'), session()]);
    expect(r).toMatchObject({ sessions: 2, aiguillees: 2 });
    const ligne = ligneHooks('cadence-run', r);
    expect(ligne).toContain('(greffon cadence) : ⚠ chargé dans 1 session(s) sur 2, 1 appel(s), 1 session(s) sur 1');
    expect(ligne).not.toContain('aiguillage');
    expect(ligne).not.toContain('donné');
    expect(ligne).toMatch(/^⚠ /);
    expect(ligne.match(/⚠/g)).toHaveLength(2); // celui de la ligne et celui du greffon : rien d'autre n'est signalé
    // l'autre côté de la règle, dans le même relevé : le hook des réglages, donné aux 2 sessions, n'a ni ⚠ ni « donné »
    expect(ligne).toContain('--recherche (réglages du bras) : 2 appel(s), 2 session(s) sur 2');
  });

  it('majeur 1 — même relevé, un hook de réglages partiel et un greffon partiel : chacun sa formule', () => {
    const r = sessions([[complet], [leger]], [greffon('node "/g/hooks/garde.mjs"'), session()]);
    expect(r).toMatchObject({ sessions: 2, aiguillees: 2 });
    const ligne = ligneHooks('cadence-run', r);
    expect(ligne).toContain('garde.mjs (greffon cadence) : ⚠ chargé dans 1 session(s) sur 2, ');
    expect(ligne).toContain('lecture-obligatoire.mjs (réglages du bras) : donné à 1 session(s) sur 2 (aiguillage), ');
    expect(ligne).toContain('--recherche (réglages du bras) : donné à 1 session(s) sur 2 (aiguillage), ');
  });

  describe('second avis — deux commandes homonymes de deux dossiers, chacune dans une session distincte, ne fusionnent pas', () => {
    const a = hookBras('node "/c1/hooks/lecture-obligatoire.mjs" || exit 2'), b = hookBras('node "/c2/hooks/lecture-obligatoire.mjs" || exit 2');
    const NOM = /^PreToolUse\[Read\] lecture-obligatoire\.mjs \(réglages du bras\) #[0-9a-f]{6}$/;

    it('bras non aiguillé : deux noms à empreinte, chacun « ⚠ chargé dans 1 session(s) sur 2 » (avant : un seul nom, 2 sur 2, sans ⚠)', () => {
      const r = sessions([[a], [b]], [session(), session()], false);
      const noms = Object.keys(r.hooks);
      expect(noms).toHaveLength(2);
      expect(noms.every((x) => NOM.test(x))).toBe(true);
      expect(new Set(noms).size).toBe(2);
      for (const x of Object.values(r.hooks)) expect(x).toMatchObject({ chargees: 1, sessions: 1, sessions_appel: 1 });
      expect(ligneHooks('A', r).match(/#[0-9a-f]{6} : ⚠ chargé dans 1 session\(s\) sur 2, /g)).toHaveLength(2);
    });

    it('bras aiguillé : deux noms à empreinte, chacun « donné à 1 session(s) sur 2 (aiguillage) »', () => {
      const r = sessions([[a], [b]], [session(), session()]);
      expect(Object.keys(r.hooks)).toHaveLength(2);
      expect(ligneHooks('cadence-run', r).match(/#[0-9a-f]{6} : donné à 1 session\(s\) sur 2 \(aiguillage\), /g)).toHaveLength(2);
    });

    it('la même commande dans chaque session garde un seul nom, sans empreinte (l\'autre côté de la règle)', () => {
      const r = sessions([[a], [a], [a]], [session(), session(), session()]);
      expect(Object.keys(r.hooks)).toEqual(['PreToolUse[Read] lecture-obligatoire.mjs (réglages du bras)']);
      expect(Object.values(r.hooks)[0]).toMatchObject({ chargees: 3, sessions_appel: 3 });
      expect(ligneHooks('cadence-run', r)).not.toContain('⚠');
    });

    it('une commande seule dans une session, avec son homonyme dans une autre : un seul compte par commande, quel que soit l\'ordre des sessions', () => {
      for (const ordre of [[[a], [a, b], [a]], [[a, b], [a], [a]], [[a], [a], [a, b]]]) {
        const r = sessions(ordre, [session(), session(), session()], false);
        const comptes = Object.entries(r.hooks).map(([nom, x]) => { expect(nom).toMatch(NOM); return x.chargees; }).sort();
        expect(comptes).toEqual([1, 3]); // a dans 3 sessions, b dans 1 : jamais « a » compté sous deux noms
      }
    });

    it('ajouterHooks (un relevé par banc) : la somme sépare aussi les homonymes, dans les deux sens, et rassemble la même commande', () => {
      const ra = () => sessions([[a]], [session()]), rb = () => sessions([[b]], [session()]);
      for (const s of [ajouterHooks(ra(), rb())!, ajouterHooks(rb(), ra())!]) {
        expect(Object.keys(s.hooks).sort()).toHaveLength(2);
        expect(Object.keys(s.hooks).every((x) => NOM.test(x))).toBe(true);
        for (const x of Object.values(s.hooks)) expect(x.chargees).toBe(1);
        expect(ligneHooks('cadence-run', s).match(/donné à 1 session\(s\) sur 2 \(aiguillage\)/g)).toHaveLength(2);
      }
      // trois bancs : a, b, a — la troisième somme retrouve le compte de a, déjà renommé avec son empreinte
      const trois = ajouterHooks(ajouterHooks(ra(), rb()), ra())!;
      expect(Object.values(trois.hooks).map((x) => x.chargees).sort()).toEqual([1, 2]);
      expect(Object.keys(trois.hooks)).toHaveLength(2);
      // même commande des deux côtés : un seul nom, sans empreinte, et les relevés d'entrée ne sont pas modifiés
      const x = ra(), y = ra(), avant = JSON.stringify([x, y]);
      const meme = ajouterHooks(x, y)!;
      expect(Object.keys(meme.hooks)).toEqual(['PreToolUse[Read] lecture-obligatoire.mjs (réglages du bras)']);
      expect(Object.values(meme.hooks)[0]).toMatchObject({ chargees: 2, appels: 2 });
      expect(JSON.stringify([x, y])).toBe(avant);
      const p = ra(), q = rb(), avant2 = JSON.stringify([p, q]); ajouterHooks(p, q);
      expect(JSON.stringify([p, q])).toBe(avant2);
    });

    it('relevé d\'avant (sans empreinte de commande) : additionné tel quel sous son nom, rien n\'est perdu', () => {
      const ancien = () => JSON.parse(JSON.stringify(sessions([[a]], [session()]), (k, v) => (k === 'commandes' ? undefined : v))) as ReleveHooks;
      expect(ancien().commandes).toBeUndefined();
      for (const s of [ajouterHooks(ancien(), sessions([[b]], [session()]))!, ajouterHooks(sessions([[b]], [session()]), ancien())!]) {
        expect(Object.values(s.hooks).reduce((t, x) => t + x.chargees, 0)).toBe(2);
        expect(s.sessions).toBe(2);
      }
      // un relevé relu d'un resultat.json (JSON) garde ses empreintes : la somme sépare encore
      const relu = (h: Hook) => JSON.parse(JSON.stringify(sessions([[h]], [session()]))) as ReleveHooks;
      expect(Object.keys(ajouterHooks(relu(a), relu(b))!.hooks).every((x) => NOM.test(x))).toBe(true);
      expect(Object.keys(ajouterHooks(ajouterHooks(relu(a), relu(b)), relu(b))!.hooks)).toHaveLength(2);
    });
  });

  describe('second avis — bras aiguillé dont des sessions n\'ont reçu aucun hook de leurs réglages : dit avec ⚠, même quand il ne reste aucun hook', () => {
    it('toutes les sessions (--settings illisible partout) : « aucun chargé » porte un ⚠ et le compte des sessions', () => {
      const r = sessions([[]], [session()]);
      expect(r).toMatchObject({ sessions: 1, aiguillees: 0, hooks: {} });
      const ligne = ligneHooks('cadence-run', r);
      expect(ligne).toMatch(/^⚠ Hooks de cadence \(cadence-run\) : aucun chargé ; ⚠ aucun hook des réglages du bras dans 1 session\(s\) sur 1 /);
    });

    it('la somme de relevés aiguillés tous à 0 garde le compte (il n\'est plus omis à 0) : le ⚠ survit à ajouterHooks', () => {
      const s = ajouterHooks(ajouterHooks(undefined, sessions([[]], [session()])), sessions([[]], [session()]))!;
      expect(s).toMatchObject({ sessions: 2, aiguillees: 0 });
      expect(ligneHooks('cadence-run', s)).toMatch(/^⚠ .*aucun chargé ; ⚠ aucun hook des réglages du bras dans 2 session\(s\) sur 2 /);
    });

    it('une session sur 3 : le compte est dit en plus du « ⚠ chargé dans » de chaque hook', () => {
      const r = sessions([[complet], [leger], []], [session(), session(), session()]);
      expect(ligneHooks('cadence-run', r)).toContain(' ; ⚠ aucun hook des réglages du bras dans 1 session(s) sur 3 ');
    });

    it('bras non aiguillé sans aucun hook (A sans --settings) : « aucun chargé », sans ⚠ ; bras aiguillé complet : pas de mention', () => {
      const a = sessions([[]], [session()], false);
      expect(a.aiguillees).toBeUndefined();
      expect(ligneHooks('A', a)).toBe('Hooks de cadence (A) : aucun chargé');
      expect(ajouterHooks(a, sessions([[]], [session()], false))!.aiguillees).toBeUndefined();
      expect(ligneHooks('cadence-run', sessions([[complet], [leger]], [session(), session()]))).not.toContain('aucun hook des réglages');
    });
  });

  it('lancerBras : un bras sans aiguillage ne compte aucune session aiguillée, même avec les mêmes réglages et les mêmes bancs', () => {
    const exec: Executeur = () => ({ stdout: session(), code: 0 });
    const a = { nom: 'A', modele: 'opus', brief: join(BRIEFS, 'bras-A.md'), settings: join(BRIEFS, 'settings-sequence-v2.json') };
    const x = banc('1-t', 'Ajoute les centres de pression à la carte.');
    const r = lancerBras(x.b, a, x.clone, exec).claude!.hooks!;
    expect(r.sessions).toBe(1);
    expect(r.aiguillees ?? 0).toBe(0);
  });
});
