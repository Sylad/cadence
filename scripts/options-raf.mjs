// Les options de la ligne de commande de raf et de cadence, toutes commandes confondues (sorties de src/cli/context.ts) : une option n'a
// de sens que pour certaines, chaque commande lit les siennes. v2/src/run/escalade.ts relit avec la même table l'argv d'un `raf review` mis en attente
// (.cadence/plan-en-attente.yaml) : une option à valeur (--file, --config…) ne s'y prend plus pour le lot ni pour le verdict. JavaScript sans dépendance,
// comme scripts/arbre-non-commite.mjs : src et v2 l'importent hors de leur rootDir ; sa déclaration, options-raf.d.mts, garde les types littéraux que lit parseArgs.
export const OPTIONS_RAF = Object.freeze({
    file: { type: 'string' },
    project: { type: 'string' },
    prefix: { type: 'string' },
    'no-hook': { type: 'boolean' },
    estimate: { type: 'string' },
    quickwin: { type: 'boolean' },
    visible: { type: 'boolean' },
    screen: { type: 'string' },
    spec: { type: 'boolean' },
    local: { type: 'boolean' },
    maquette: { type: 'boolean' },
    public: { type: 'string' },
    every: { type: 'string' },
    dir: { type: 'string' },
    title: { type: 'string' },
    after: { type: 'string' },
    uses: { type: 'string' },
    planned: { type: 'string' },
    // raf add --note "texte" (L1133) : la première note du lot, écrite avec lui ; refusée ailleurs (attente-commands.ts).
    note: { type: 'string' },
    propose: { type: 'boolean' },
    apply: { type: 'boolean' },
    'per-day': { type: 'string' },
    from: { type: 'string' },
    set: { type: 'string', multiple: true },
    parent: { type: 'string' },
    id: { type: 'string' },
    under: { type: 'string' },
    force: { type: 'boolean' },
    back: { type: 'boolean' },
    reason: { type: 'string' },
    porteur: { type: 'string' },
    tranche: { type: 'string' },
    status: { type: 'string' },
    since: { type: 'string' },
    before: { type: 'string' },
    idle: { type: 'string' },
    ttl: { type: 'string' },
    // cadence lead hold <étiquette> --projet <dossier> (L1204) : le dépôt de la session, seul dont un lot vivant bloque l'étiquette.
    projet: { type: 'string' },
    session: { type: 'string' },
    all: { type: 'boolean' },
    depth: { type: 'string' },
    output: { type: 'string', short: 'o' },
    config: { type: 'string' },
    'dry-run': { type: 'boolean' },
    // cadence release --suite (L924) : la commande joue les étapes de la publication au lieu de les imprimer.
    suite: { type: 'boolean' },
    // cadence release --force-niveau <raison> (L1041) : publier sous le niveau que dicte le CHANGELOG, la raison dite dans la section de la version.
    'force-niveau': { type: 'string' },
    // cadence migrate --strict refuse tant qu'un test du projet lit la clé orchestrate (ancien nom de porte).
    strict: { type: 'boolean' },
    sha: { type: 'string' },
    block: { type: 'string' },
    constat: { type: 'boolean' },
    retry: { type: 'string' },
    gate: { type: 'boolean' },
    // cadence verify --gate --sha <sha> --tests a,b (L1030) : les tests ciblés d'une revue, joués là où joue la porte.
    tests: { type: 'string' },
    // cadence verify --gate --garder (L1209, issue #84) : au rouge, la copie jetable est gardée et son chemin dit.
    garder: { type: 'boolean' },
    clear: { type: 'boolean' },
    off: { type: 'boolean' },
    'from-config': { type: 'boolean' },
    'to-config': { type: 'boolean' },
    verify: { type: 'boolean' },
    rename: { type: 'string', multiple: true },
    ignored: { type: 'boolean' },
    notes: { type: 'boolean' },
    // raf commits <lot> --revue, le conseil de revue des commits non revus du lot (lu par la fin de cadence run).
    revue: { type: 'boolean' },
    // cadence relecture <lot> (L1059) : le brief de la revue, le fichier du rapport du second relecteur, le rang de la passe de revue.
    brief: { type: 'string' },
    rapport: { type: 'string' },
    passe: { type: 'string' },
    json: { type: 'boolean' },
    // cadence suivant --tous (L1107) : tous les lots tirables dans l'ordre du tirage, pour un script hors du paquet.
    tous: { type: 'boolean' },
    // cadence lead tour --court (L1167) : le tour du salon, 30 lignes au plus, avec lead.salon: on.
    court: { type: 'boolean' },
    // cadence lead tour --json --panneau (L1164) : les seuls champs que lit le panneau des lots de cadence-hud, sans la dérive (24 s sur 28 mesurées).
    panneau: { type: 'boolean' },
    // cadence lead tour --court --lu <rang> (L1167) : les lignes du moteur lues jusqu'à ce rang du journal ; seule cette option avance la position.
    lu: { type: 'string' },
    verbose: { type: 'boolean' },
    classify: { type: 'boolean' },
    wave: { type: 'string' },
    model: { type: 'string' },
    cache: { type: 'string' },
    'cache-sous-causes': { type: 'string' },
    sample: { type: 'string' },
    sections: { type: 'string' },
    slug: { type: 'string' },
    quoi: { type: 'string' },
    'sans-rendu': { type: 'boolean' },
    out: { type: 'string' },
    seuil: { type: 'string' },
    // L922 : cadence session close --tasser (index MEMORY.md), cadence init --verifier et --regles carte|ecran.
    tasser: { type: 'boolean' },
    verifier: { type: 'boolean' },
    regles: { type: 'string', multiple: true },
    'model-b': { type: 'string' },
    double: { type: 'boolean' },
    largeur: { type: 'string' },
    until: { type: 'string' },
    // Internes : ce qu'une revue mise en attente a relu, écrit par la mise en attente, refusé ailleurs (attente-commands.ts).
    vu: { type: 'string' },
    'vu-depot': { type: 'string', multiple: true },
    // Interne : le jour d'une demande mise en attente par raf demande new, écrit par la mise en attente avec --id (le D-n réservé).
    jour: { type: 'string' },
    // Les lots rattachés et les précisions datées d'une demande créée par raf demande new (refusées ailleurs, attente-commands.ts).
    lot: { type: 'string', multiple: true },
    precision: { type: 'string', multiple: true },
    // Interne : les lots livrés dont `delivered:` attend que la porte rende le dépôt, rejoué par raf attente appliquer (avec --sha et --jour).
    marquer: { type: 'string' },
    // Interne : les lots livrés dont l'article à rafraîchir attend de même, rejoué par raf attente appliquer (avec --sha et --jour).
    articles: { type: 'string' },
    // Interne : les sous-tâches qu'un run de correction intégré a traitées, closes par raf attente appliquer avant l'attente (cadence run seul l'écrit).
    'sous-taches': { type: 'string' },
    help: { type: 'boolean', short: 'h' },
});
