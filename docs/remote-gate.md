# Remote gate: build and tests played on another machine (L403)

A project whose build and tests are heavy can play its gate on a second machine through ssh, at the sha
it pushes there, with a cache of dependencies. It is one optional key of `cadence.yaml`; absent, nothing changes
(no ssh call, the same output lines as before).

```yaml
# cadence.yaml
porte:
  build: npm run build
  test: npx vitest run
  gate:
    host: build-box            # an ssh destination: `machine`, `user@machine`
    install: npm ci            # optional: installs the dependencies, on the host to fill a cache, here in the copy the gate plays in (L1377)
    refs: [main, origin/main]  # optional: git references pushed with the sha (L617)
    maxParallel: 2             # read, no effect since 3.0.0: no gate waits for a slot (L768)
```

`host` is a non-empty string without space, not starting with `-` (ssh would read it as an option);
anything else refuses `cadence.yaml` with `porte.gate.host : destination ssh attendue …`. `install` is a non-empty command.
`refs` is a non-empty list of git reference names (no space, not starting with `-`); anything else refuses `cadence.yaml` with `porte.gate.refs : liste de références git attendue …`.
`refs` without `host` does nothing while the gate stays local; `install` is then played in the local copy ([below](#gateinstall-on-this-machine-l1377)). Both serve when the `lancement:` key names the machine ([below](#on-the-machine-the-lancement-key-keeps-l1030)). `maxParallel` is a positive integer (`1.5`, `0`, `"2"` are refused with `porte.gate.maxParallel : entier positif attendu …`). Any other key of `gate` is refused as unknown (`readsPlan`, `host`, `install`, `refs`, `maxParallel` are the five). Declaring `host` alone is **not** `readsPlan`:
the plan-only commits are still crossed (L444) and the `readsPlan` message does not appear.
Nothing in cadence names a machine: the host comes from this key, and the work folder on it is derived.

## What runs where

Played on the host, at the sha, in a throwaway worktree: `porte.build` then `porte.test` of `cadence verify --gate`
(`docs/deliver.md`, [porte](porte.md)) and the replay alone of the red tests (`porte.testReplay`, or the `replay` of each part of a gate declared as a list, L512: each part and its replay run in their `dir` of the host's worktree). The commands are those of `cadence.yaml`, unchanged; the verdict is read as a local one
(0 green, 1 red with the tests named), and the verdict of a sha is noted in the local shared state as before.
The gate of `cadence run` stays local (the run itself goes to the machine `lancement:` keeps). Without `gate.host`, the machine kept by the `lancement:` key plays it (L1030, [below](#on-the-machine-the-lancement-key-keeps-l1030)). Until 3.0.0 a wave played the gate of each lot on the host too; that part left with the waves (L850-L856).

The first line of the gate says where it ran:
`verify --gate 6b0d9aa : porte jouée sur l'hôte build-box (sha 6b0d9aa, cache utilisé (empreinte 1a2b3c4d))`.

`verify.inPlace: true` wins over the host: the gate runs in the main tree and the output says `l'hôte … est ignoré`.
`inPlace: false` or absent lets the host come before the throwaway copy.

## On the machine the lancement key keeps (L1030)

On 02-12 the lead's machine stayed above 95 °C most of the day while the runs were delegated: the full gates (`verify --gate`, the whole
vitest), the builds and the tests of the reviewers ran on it. Without `gate.host`, the gate can go to the machine that the
[`lancement:` key](lead.md#where-to-launch-the-lancement-key) keeps, as a launched run does. Each machine that may play gates says where:

```yaml
# cadence.yaml of the lead's folder (or of a parent)
lancement:
  sondes: curl -s -m 8 http://fleet.local/api/overview
  machines:
    - { id: big, porte: local }        # this machine: the gate plays here, in a throwaway copy
    - { id: dark, porte: dark-wsl }    # an ssh destination, as gate.host
    - mini                             # no porte: never chosen for a gate
```

`porte` is `local` or an ssh destination (no space, not starting with `-`); anything else makes the key unreadable, said, never guessed.
`cadence verify --gate --sha` then runs the probes, judges only the machines that declare `porte` with their thresholds (temperature,
processor, free memory, load over 1 and 5 min; not the live runs cap of L1049: a gate is not a run), and plays the gate on the one kept: on its destination as a remote gate (everything above applies: `gate.install`,
`gate.refs`, the cache, the fallback to the local gate), or here for `local`. The verdict of the sha is noted locally, the pre-push hook reads it
as before. The first line says the choice, then one line per machine:

```
verify --gate 6b0d9aa : lancement: (/home/me/projects/cadence.yaml) retient dark : porte jouée sur dark-wsl
  machine big : processeur 77 % · 98 Go libres · 90 °C · charge ? — écartée : CPU 90 °C ≥ 85, processeur 77 % ≥ 75
  machine dark : processeur 12 % · 30 Go libres · 61 °C · charge 3 / 4 sur 16 cœurs — retenue
```

No machine under its thresholds, or probes that fail: the gate plays here, and the line says why (`… — aucune machine sous les seuils pour
la porte : porte jouée sur cette machine`). `gate.host` wins: the probes are not run. `verify.inPlace: true` too. Without a machine that
declares `porte`, nothing changes and the probes are not run.

**The targeted tests of a review.** `cadence verify --gate --sha <sha> --tests a.test.ts,b.test.ts` plays the files named, at the sha, where the
gate would play (`gate.host`, the machine kept, otherwise a throwaway copy here), through `porte.testReplay` with `{files}` replaced by them. No
build, no replay of the reds, and no verdict is noted: it is not the gate of the sha. 0 green, 1 red, 2 nothing played (no `testReplay`, no
file, a path that is absolute or contains `..`). A reviewer runs it instead of `npx vitest run <files>` on the lead's machine.

Measure: minutes per day of the lead's machine above the temperature threshold, duration of the gate, lots delivered per day.

## No gate waits for a gate slot (L768)

Since 3.0.0 no gate of cadence waits for a « créneau de porte »: the gate of `cadence run` plays at once in its own
worktree, and `cadence verify --gate` plays at once, locally or on `gate.host`. The slot code left with the waves
(`gate-host-slots.ts`, `gate-place.ts`, L850); the line `en attente d'un créneau de porte sur H …` is no longer written,
and `test/porte-sans-attente-creneau-l768.test.ts` refuses its return. Measure: 0 wait for a gate slot per lot.

Two keys are still read, checked as before, and do **nothing**, so a `cadence.yaml` that declares them stays valid:

- `gate.maxParallel` (L624): it bounded the gates at once on the host, the next one waiting for a slot (10 to 19 min of
  wait on wave 1805, [measure](mesures/porte-deportee-creneau-2026-11-05.md)). No gate is bounded any more.
- `porte.gate.overflow` (L639, L674): it played a wave's gate on the free machine, local first and the host as overflow.
  `verify --gate` reads only `host`, `install` and `refs`: with `overflow` the gate plays locally. `gate.host` keeps its
  meaning (the gate is played on the host), and `host` with `overflow` is still refused when `cadence.yaml` is read.

**cadence's own `cadence.yaml` still declares it (L661).** `gate: { overflow: mini-blue-wsl, install: npm ci, refs: [main, origin/main] }`:
the overflow plays nothing on mini-blue since 3.0.0, the gate of a run and of `verify --gate` stay local.

## References the gate reads (L617)

Only the sha is pushed to the host. A build or a test that reads another reference of the repository (`git merge-base HEAD main`, `qualite --contre origin/main`) then finds
nothing there and goes red with « référence introuvable » — a red of the setup, not of the sha. `gate.refs` lists the references pushed with the sha: each is resolved locally
(`git rev-parse`) and pushed under its full name (`refs/heads/main`, `refs/remotes/origin/main`, forced: `main` moves), so the host's worktree resolves the same short names.
A reference missing locally is a fallback to the local gate, said (`porte déportée indisponible sur <host> (référence « x » introuvable en local) — repli sur la porte locale`), never a red.

## The work folder on the host

Relative to the ssh login directory: `.cadence-gate/<folder name of the local project>/` with `repo.git` (bare repository where the sha is pushed,
`git push --no-verify`, created at first use), `deps/<fingerprint>` (the dependency caches) and `wt/<unique id>` (the throwaway worktrees).
The host needs `ssh` access without password (`BatchMode`), `git`, `tar` and the tools of the project. Installing the machine is the lead's job.

## A host behind WSL (L617)

ssh to a Windows machine lands in the Windows shell, not in WSL, so the commands of the gate (`sh`, `git`, `tar`) would not run. The host declared is the ssh server of the WSL itself:
`openssh-server` in the distribution, `Port 2222` and `PasswordAuthentication no` in `/etc/ssh/sshd_config.d/`, the key of the machine that runs cadence in `~/.ssh/authorized_keys`,
`networkingMode=mirrored` in `%USERPROFILE%\.wslconfig` (the WSL answers on the LAN address of Windows) and an inbound firewall rule for the port. On the machine that runs cadence, one alias in `~/.ssh/config`
(`Host build-box-wsl`, `HostName`, `User`, `Port 2222`, `StrictHostKeyChecking accept-new`) is the `host` of `cadence.yaml`: cadence never names a machine.

**WSL stops when no process runs in it**: between two ssh sessions the VM is stopped and port 2222 times out. cadence then falls back to the local gate and says so, so a host left to idle costs
a warning, not a wave. To keep it up, hold one process in it with a scheduled task of the Windows host, started at boot and running whether a user is logged on or not (`S4U` logon, no stored password). In an elevated PowerShell of the host:

```powershell
$a = New-ScheduledTaskAction -Execute 'wsl.exe' -Argument '-d <distribution> -e sleep infinity'
$t = New-ScheduledTaskTrigger -AtStartup
$p = New-ScheduledTaskPrincipal -UserId '<windows-user>' -LogonType S4U
$s = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName Keep-WSL-alive -Action $a -Trigger $t -Principal $p -Settings $s
Start-ScheduledTask -TaskName Keep-WSL-alive
```

`-ExecutionTimeLimit 0` matters: the default limit of a task (three days) would stop the process, and WSL with it. A persistent change of the host, so the lead's call; the sshd of the distribution must start with it (`systemctl enable ssh`).

## The dependency cache

The key is the sha256 of the lockfiles and of the Python dependency files of the sha, at any level of the repository, and of the `gate.install` command (L1351).
Lockfiles: `package-lock.json`, `npm-shrinkwrap.json`, `pnpm-lock.yaml`,
`yarn.lock`, `poetry.lock`, `uv.lock`, `Pipfile.lock`, `Cargo.lock`, `go.sum`. Python files: `pyproject.toml`, `setup.py`, `setup.cfg`, `Pipfile`, `pdm.lock`, `pylock.toml`, `environment.yml`, `.python-version`,
`requirements*` and `constraints*` in `.txt`, `.in` or `.lock` under their usual names (`dev-requirements.txt`, `requirements/base.txt`, `constraints/base.txt`).
The files they cite count too, whatever their name, followed from file to file: `-r` / `-c` (`--requirement` / `--constraint`) of a list, of `environment.yml` or of the `gate.install` command, and the `.txt`, `.in` or `.lock` files of a setuptools `file:` in `setup.cfg` or
`pyproject.toml`. A cited path is relative to the file that cites it, to the repository root for the command. Not followed: what a script launched by `gate.install` reads, a path written with a variable (`${DIR}/x.txt`), a file outside the repository.
A change to one of these files, or to `gate.install`, fills a new cache. None of these files at the sha: no cache, the gate
plays without prepared dependencies, and says that a declared `gate.install` was not played; the same when there are only Python files and no `gate.install`.
A known fingerprint is reused without installing; the worktree receives a **copy** of the cache, never a link. An absent cache is filled once:

- with `gate.install`: played **on the host**, in a worktree at the sha; the cache folder carries the platform of the host in its key (`<fingerprint>-linux-x64`);
- without `gate.install`: by copying the local dependencies (`node_modules`, `.venv`, or `porte.worktreeDeps`; never the ignored files of `porte.worktreeFiles`, which stay local and are named on a `⚠` line), but only if the same files of the local tree
  have the fingerprint of the sha **and** the local system and architecture equal the host's (read by the probe). Otherwise the gate falls back to local, with the cause.

A cache filled by copy is never reused once `gate.install` is declared, nor an installed one once the key is removed.

**A `.venv` whose interpreter is not on the host (L1351).** `.venv/bin/python` is a link to the Python of the machine that created it (the one of uv, pyenv or the system). When it
leads to a path absent from the host (or closed to the ssh account, said as such), the cache is dropped and filled again; still dead, the gate falls back to local and says which link and which path:
`cache de dépendances impossible sur <host> (.venv inutilisable sur <host> : .venv/bin/python vise /home/me/.local/share/uv/python/…/python3.12, absent de cet hôte ; déclarer porte.gate.install …)`.
Two gates at the same time are safe: each cache carries its identity (`.id`), and only the one read as dead is dropped.
Only the interpreter is checked. The scripts of a `.venv` (`.venv/bin/pytest`) carry on their first line the folder where they were installed, which is not the gate's: write
`.venv/bin/python -m pytest` in `porte.test`.

A cache is written in a unique temporary folder, then published by a rename to `deps/<fingerprint>`; if it already exists (another `verify --gate` in parallel), the temporary is
thrown and the existing cache is used. A failed install publishes nothing. cadence **never purges** the caches (except one whose `.venv` is dead, above) or the bare repository: freeing the host's disk is up to the lead
(deleting `.cadence-gate/<project>` only forces a push and a reinstall). Temporary folders and worktrees left more than 6 hours ago are removed at the next call.

## gate.install on this machine (L1377)

Since L1377 a declared `gate.install` is also played by the local gates, in the copy where the gate plays (on 01-01 a run had three suites out with code 127, tool not
found, and a correction session was opened for a red that had nothing to do with the lot):

- **`cadence run`**: in its worktree, once, after the session and before the first gate. The gates that follow (after a correction, after a rebase) keep the prepared worktree.
  It is played again only when it failed, when a gate lacked a tool, or when what it installs changed: the command, the files of the host's fingerprint (lockfiles, Python
  dependency files) or a file of the repository the command names (`sh install.sh`). A command that also builds from the sources is played again at every change of them
  (a correction, a rebase), so that no gate reads the `dist/` of the earlier code: a tracked `package.json` with an install script (`prepare`, `postinstall`…; not
  under `--ignore-scripts`), a file written in a folder of the worktree that is neither tracked nor a dependency, or a `pip install .` (a copy of the sources in a
  virtual environment). What it only builds at the root of the worktree is not seen;
- **`cadence verify --gate`** (and `--tests`): in the throwaway copy, before the steps. Never in the main tree (`verify.inPlace: true`).

The command never writes in the main tree through the dependencies taken from it (`node_modules`, `.venv`, `porte.worktreeDeps`, and a `run.links` link of these
names): what was taken is noted in the git folder of the copy, so a dependency removed from `porte.worktreeDeps` afterwards (by the session, the target branch or
`--config`) is still covered. They are set aside while it plays, in `.cadence-avant-install/`, which git ignores by itself. What it starts from:

- **the copy and the main tree declare the same dependencies** (the same files of the host's fingerprint and files named by the command): a copy of its own of them (hard
  links broken, the scripts of a virtual environment moved to the copy), so a command that leaves what is there (`[ -d node_modules ] || …`) installs nothing again.
  A virtual environment with an editable install pointing at the main tree is not taken, nor is a `run.links` link. What is stale in the main tree stays stale:
  reinstall there;
- **otherwise, no installation at all**, as on the host: a lot that adds a dependency, a bare `npm ci` (it would delete the copy), no dependency file and no file named,
  and, in a run, any replay (after a failure, a change or a missing tool).

In both cases a declared folder or file that is not an installation (not `node_modules`, not `.venv`, no `pyvenv.cfg` at its root: `vendor/`, a `file:` package) is
given to the command as a copy of its own, without the installations it holds when nothing is taken over: the command may read it without installing it. A
`run.links` link is never given: writing through it would write in the main tree.

Those it did not make again come back, and so does what a declared folder that holds dependencies (`services`, with a `.venv` inside) had and the command did not make
again; if it fails, or if the run is killed meanwhile, all come back and what it had begun is removed. A tracked file it rewrites (`npm install`, `uv sync`) is put back
to the commit the gate judges, and one line names it. After a cut (Ctrl-C, the run killed), only what the command had written when it stopped is put back: a file
changed since (a fix made by hand in the worktree), or one nothing says it wrote (every process killed at once), is kept and named.
The command must therefore work from nothing as well as over what is there.
The copy is part of the duration below: with 4.9 GB of dependencies all present, the whole step took 19.9 s, 12.1 s of them copying (measured on 01-01; `verify --gate`
has already copied them once into its throwaway copy).
It is bounded (30 minutes, the time limit of a gate command); Ctrl-C, or the run killed, stops it. And one line says how long it took:
`porte du run : porte.gate.install (« npm ci ») jouée dans la copie : environnement préparé en 10,1 s`.

When it fails, one line says why, `environnement non préparé : porte.gate.install (« npm ci ») en échec (code 1, 2,3 s) : …`, and the gate still plays with the earlier dependencies.
A red made only of commands out with code 127 (tool not found) then judges nothing, whether the install failed or did not bring the tool. A single command that
gathers several suites and exits 1 counts as such when its last summary says every red suite was out with 127: the line `<name> : N suite(s) en code 127 …`
followed by `<name> : ÉCHEC — N suite(s) rouge(s) …`, same name and same N (the form of maritime's `porte-tests.sh`). On such a red:

- `cadence run` ends `porte-rouge` **without a correction session** and without a verdict. The commands after it still play: a real red among
  them opens its correction as usual. When the install failed, once the environment is repaired,
  `cadence run --reponse <id> "environnement préparé"` plays `gate.install` again, then the gate. When it succeeded, the environment is not accused: the line quotes
  what the shell did not find (`outil introuvable (code 127) : « sh: 1: gerp: not found » …`, a misnamed gate command or a tool the install does not bring) and the
  suggested answer names it, `cadence run --reponse <id> "outil introuvable : gerp"`;
- `cadence verify --gate` exits with code 2, no verdict recorded.

Any other red keeps its correction and its verdict. Without the key nothing changes: a code 127 is a red like any other.

## When the host does not answer

The gate first probes the host (`ssh -o BatchMode=yes`, short connection delay: never a password prompt). It falls back to the **local gate**, never to a red, and says so:

- `verify --gate : porte déportée indisponible sur <host> (<cause>) — repli sur la porte locale`: the probe, the work folder or the push failed;
- `verify --gate : cache de dépendances impossible sur <host> (<cause>) — repli sur la porte locale`: the cache could not be filled or read;

**A connection lost during a command (ssh exit code 255).** The command did not give a verdict, so it is never counted red:
`verify --gate : connexion perdue avec <host> pendant la porte — rejouée en local` (the whole gate is replayed locally), with no finding. Any other remote exit code
is the verdict of the command: 1 is a red, as locally.

## Timeout, Ctrl-C, signals

Remote commands run with a terminal (`ssh -tt`) and their process group id is kept on the host, one file per command (a command that times out and is followed by another one keeps its own). At the timeout (30 minutes per command), on Ctrl-C or on a signal (including during the host probe and `gate.install`, L507), cadence kills the local
ssh — even if the host cleanup then fails — and then sends the host a separate command that kills the group and removes the worktree. If that command fails the output says
`nettoyage de l'hôte <host> en échec (<cause>) — le worktree orphelin y sera retiré au prochain appel`.

## The clock of the host (L1127)

The tests of a remote gate read the host's clock, so that is the one watched ([porte](porte.md#before-and-around-the-gate)): one more ssh, open while the commands
run, compares `date` with `/proc/uptime` every half second, and once more each time cadence asks: before each command and after a red, cadence asks the host
for a measure and waits for it (2 s at most), so a jump just before a red is seen. A jump of 200 ms or more is said before the next command and next to a red:
`verify --gate 6b0d9aa, hôte build-box : horloge de la machine instable : …`. The line said before a command is printed at once, before the command starts on the
host (the next part of a gate in parts included: a jump seen during one part is said before the next one starts); the lines of the steps come with the verdict, as before. The verdict does not change. The commands wait for its first measure (10 s at most).
The loop ends with the gate, or with its connection when cadence is killed.

A host without `/proc/uptime` or whose `date` has no milliseconds (macOS), a watch whose connection is lost or that ends early, or a host that does not give
the measure asked in 2 s, is not watched, and a red says so: `horloge de la machine non surveillée (<cause>)`. The gate itself goes on.

## Quoting and the sha

The sha, the host and the paths put in an ssh command are single-quoted with escaped quotes. A sha that is not hexadecimal (4 to 64 characters) is refused before any ssh command:
`verify --gate : sha invalide pour la porte déportée (hexadécimal attendu)`, exit 2.

## `CADENCE_TEST_WORKERS`

The commands receive `CADENCE_TEST_WORKERS` computed with the **host's** cores (`nproc`) divided by the session cap (`CADENCE_MAX_SESSIONS`, 2 by default), unless the caller's environment already
holds a positive integer (same rule as the local gate, L350).
