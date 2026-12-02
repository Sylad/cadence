# Captures Playwright qui expirent à 30 s sur mini-blue (L1021)

L'étude du temps du mode complet ([temps-mode-complet-2026-12-02.md](../etudes/temps-mode-complet-2026-12-02.md), § 5) comptait
**62 s perdus sur 495** à l'étape 1 du banc court du 01-12 : deux `page.screenshot` d'une page `file://` tombés chacun au
bout de 30 s, sur les deux bras. Cette page établit la cause, sur mini-blue, le 02-12, et mesure le remède. On mesure le temps
perdu par l'outil de capture, pas la vitesse d'une interface.

## Verdict

**La cause, c'est l'affichage de WSLg, pas les polices, le réseau ou la page.** Pour choisir un GPU, la couche Vulkan implicite
de Mesa `VK_LAYER_MESA_device_select` (`/usr/share/vulkan/implicit_layer.d`) ouvre `DISPLAY` (`:0`) et `WAYLAND_DISPLAY`
(`wayland-0`). Quand le serveur d'affichage de WSLg ne répond pas, le processus GPU de Chromium reste bloqué dans son
initialisation et la page ne produit aucune image ; `Page.captureScreenshot` attend jusqu'au délai de Playwright (30 s).
Playwright passe toujours `--enable-unsafe-swiftshader` à Chromium : c'est ce drapeau qui fait charger Vulkan, et avec lui cette
couche. `chrome-headless-shell --screenshot` ne passe pas ce drapeau, d'où les 0,5 s du transcript.

**Remède : `NODEVICE_SELECT=1`** dans l'environnement des sessions que cadence lance. La variable coupe cette seule couche.
Sans Mesa, elle est ignorée. Sur 20 paires de lancements alternés, **0 capture expirée avec, 9 sans**.

## Ce qui a été mesuré

Le même script Playwright 1.65.2 (`chromium.launch()`, `chrome-headless-shell` 159) ouvre une page HTML de deux lignes en
`file://`, puis prend une capture. Chaque essai lance un navigateur neuf.

1. **Ce n'est pas l'attente des polices.** `DEBUG=pw:api` affiche « waiting for fonts to load… » puis « fonts loaded » en 2 ms.
   La capture bloque après.
2. **La page ne dessine pas.** Avec `DEBUG=pw:protocol`, l'événement `load` arrive tout de suite et `Page.captureScreenshot`
   part. La réponse ne vient qu'avec `firstPaint`, **74 s plus tard**. Toutes les captures suivantes du même navigateur
   répondent en 17 ms.
3. **Le GPU de Chromium s'initialise en 100 s.** Avec `--enable-logging=stderr --v=1`, l'histogramme
   `GPU.EstablishGpuChannel.Browser.InitAsyncLatency` vaut 100 451 ms. Pendant l'attente, le processus `--type=gpu-process`
   dort dans `poll` (`/proc/<pid>/wchan`). Il n'a que 2 threads et 4 changements de contexte, et des octets attendent non lus
   sur un de ses sockets.
4. **Le blocage vient par fenêtres, pour toute la machine.** Les variantes `--disable-gpu`, `--in-process-gpu`,
   `--no-zygote`, le nouveau headless (`channel: 'chromium'`) et un bus D-Bus coupé expirent toutes dans les mêmes
   fenêtres, et réussissent toutes ensemble entre deux. Changer ces options ne corrige rien. Les navigateurs du vitest d'un
   autre run, lancés au même moment, bloquaient aussi.
5. **La ligne de commande ne bloque pas, les options de Playwright si.** Lancés en alternance, `chrome-headless-shell
   --screenshot` répond 8 fois sur 8 en 0,2 s, et Playwright expire 7 fois sur 8. Les options de lancement de Playwright,
   passées à la ligne de commande, la font bloquer. Coupées en deux, puis une par une :

   | Options (avec `--no-sandbox`) | Durées en s (délai 12 s) |
   |---|---|
   | toutes celles de Playwright sauf `--enable-unsafe-swiftshader` | 0,62 · 0,52 · 0,37 · 0,30 · 0,37 |
   | `--enable-unsafe-swiftshader` seule | **12,0 · 13,6 · 6,26** · 0,48 · **12,0** |
   | aucune | 0,59 · 0,38 · 0,35 · 0,33 · 0,36 |

6. **C'est la couche `device_select`, par l'affichage.** Avec `--enable-unsafe-swiftshader` seule, essais alternés :

   | Environnement | Durées en s (délai 12 s) |
   |---|---|
   | tel quel | **12,0 · 12,0 · 13,6 · 12,0 · 12,0** |
   | `NODEVICE_SELECT=1` | 0,19 · 0,20 · 0,16 · 0,18 · 0,24 |
   | `VK_LOADER_LAYERS_DISABLE=~implicit~` | 0,20 · 0,18 · 0,18 · 0,22 · 0,20 |
   | `DISPLAY=` `WAYLAND_DISPLAY=` | 0,22 · 0,22 · 0,18 · 0,15 · 1,98 |

7. **Le serveur X de WSLg ne répond pas.** Une poignée de main X11 minimale sur `/tmp/.X11-unix/X0` obtient une
   réinitialisation au bout de 12,5 s, puis deux délais de 15 s, puis `EAGAIN` : la file d'attente du socket est pleine. Le socket
   Wayland de WSLg a **27 connexions en attente** jamais acceptées (`ss -xl`, `Recv-Q 27`).

## Le remède, par Playwright

`chromium.launch()`, puis `page.screenshot()` avec le délai de Playwright, lancements alternés :

| Série | Charge (1 min) | Sans | Avec `NODEVICE_SELECT=1` |
|---|---|---|---|
| 8 paires, délai 10 s | non relevée | 5 expirées, 1 à 3,5 s, 2 en < 0,1 s | 8 en ≤ 83 ms |
| 12 paires, délai 30 s | 5,0 → 0,5 | 4 expirées, 1 à 27,9 s, 1 à 11,5 s, 6 en < 0,2 s | 12 en ≤ 44 ms |

À une charge de 0,5, le défaut expire encore. La charge des machines (L1022) n'y est pour rien.

## Le changement

`NODEVICE_SELECT=1` est posé dans l'environnement de chaque session que cadence lance. Les outils de la session en héritent :
Bash, scripts Playwright et serveur MCP du greffon playwright.

- au banc : `environnementNeutre` (`v2/src/bench/bras.ts`), pour tous les bras (le témoin vanilla compris) et pour les juges :
  la comparaison reste à environnement égal ;
- dans `cadence run` : l'environnement de la session (`v2/src/run/run.ts`) ;
- dans `cadence orchestrate` : l'environnement des sessions d'étape (`src/session-claude/launch.ts`).

Tests : `v2/test/bras.test.ts`, `v2/test/bras-vanilla-l1014.test.ts`, `v2/test/run.test.ts` et `test/orchestrate-launch.test.ts`.
Sans la variable, chacun tombe.

## Ce qui n'est pas fait

- **WSLg lui-même** ne répond toujours pas sur mini-blue. Un outil qui ouvre l'affichage pour autre chose (un navigateur avec
  fenêtre, une application graphique) bloquera encore. Le redémarrage de WSL (`wsl --shutdown` sous Windows) appartient à
  Sylvain et n'a pas été fait.
- **Les sessions que cadence ne lance pas** (le lead, une session Claude Code ouverte à la main) et **la suite de cadence**
  (les tests qui rendent des pages avec Playwright, `CADENCE_PLAYWRIGHT`) ne reçoivent pas la variable. Sur une machine
  WSLg, `export NODEVICE_SELECT=1` dans le profil du shell les couvre aussi.
- **La mesure du lot** (0 capture expirée sur un banc court) se lira au prochain banc. Ce changement ne touche ni le brief ni
  `empreinte_bras`, il faut donc comparer les passages par date.
