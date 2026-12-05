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
    install: npm ci            # optional: installs the dependencies on the host to fill a cache
    refs: [main, origin/main]  # optional: git references pushed with the sha (L617)
    maxParallel: 2             # optional: gates at once on the host, 2 by default (L624)
```

`host` is a non-empty string without space, not starting with `-` (ssh would read it as an option);
anything else refuses `cadence.yaml` with `porte.gate.host : destination ssh attendue …`. `install` is a non-empty command.
`refs` is a non-empty list of git reference names (no space, not starting with `-`); anything else refuses `cadence.yaml` with `porte.gate.refs : liste de références git attendue …`.
`install` or `refs` without `host` does nothing (the gate stays local). `maxParallel` is a positive integer (`1.5`, `0`, `"2"` are refused with `porte.gate.maxParallel : entier positif attendu …`). Any other key of `gate` is refused as unknown (`readsPlan`, `host`, `install`, `refs`, `maxParallel` are the five). Declaring `host` alone is **not** `readsPlan`:
the plan-only commits are still crossed (L444) and the `readsPlan` message does not appear.
Nothing in cadence names a machine: the host comes from this key, and the work folder on it is derived.

## What runs where

Played on the host, at the sha, in a throwaway worktree: `porte.build` then `porte.test` of `cadence verify --gate`
(`docs/deliver.md`, [porte](porte.md)) and the replay alone of the red tests (`porte.testReplay`, or the `replay` of each part of a gate declared as a list, L512: each part and its replay run in their `dir` of the host's worktree). The commands are those of `cadence.yaml`, unchanged; the verdict is read as a local one
(0 green, 1 red with the tests named), and the verdict of a sha is noted in the local shared state as before.
The gate of `cadence run` stays local. Until 3.0.0 a wave played the gate of each lot on the host too; that part left with the waves (L850-L856).

The first line of the gate says where it ran:
`verify --gate 6b0d9aa : porte jouée sur l'hôte build-box (sha 6b0d9aa, cache utilisé (empreinte 1a2b3c4d))`.

`verify.inPlace: true` wins over the host: the gate runs in the main tree and the output says `l'hôte … est ignoré`.
`inPlace: false` or absent lets the host come before the main tree and the throwaway copy.

## At most `gate.maxParallel` gates on the host (L624)

The host has its own bound: `gate.maxParallel` gates at the same time (2 by default, per host name). The next gate waits for one to end
and says so. Until 3.0.0 a lot of a wave whose gate ran on the host also gave its session slot back (L624); that part left with the waves.
Measure: [docs/mesures/porte-deportee-creneau-2026-11-05.md](mesures/porte-deportee-creneau-2026-11-05.md).

## The free machine first: `gate.overflow` (L639)

On 05-11 the same gate took 7 min 24 on mini-blue alone, up to 42 min with several lots there, and about 4 min on Big-Blue alone; four lots wrote 50 « porte déportée indisponible » fallback lines. `porte.gate.overflow: mini-blue` (an ssh destination, same form as `host`) plays the gate on the free machine: **local first, the host as overflow**. `gate.host` keeps its meaning (the gate is played on the host, with its lines, its probe and its wait unchanged); `host` and `overflow` together are refused when `cadence.yaml` is read. `gate.install`, `gate.refs` and `gate.maxParallel` apply to the overflow host as to `host`; `overflow` alone does not declare `readsPlan`.

- The local machine carries one gate at a time (a constant, no key; sessions and the pool do not count). Free, the gate plays here with no ssh: `porte du lot L1 : jouée en local, machine locale libre`.
- Busy, the gate overflows to the host only if it answers and has a free slot **right now** with an empty queue (L674): a gate never waits for a host slot, because the host is slower (8.8 min a gate against 4.9 locally on wave 1805, 10 to 19 min of slot wait, 59 % of the gate minutes). A gate that finds both machines taken waits for the local turn, in the order of the requests; its lot is told it waits (no session and no process held), but no `en attente d'un créneau de porte sur H …` line is written (that line stays for `gate.host`). A lot that already holds a turn keeps its machine for its baseline.
- The state of the host is decided **once per lot**, at the first place of the lot that has to probe (local busy): an ssh with `ConnectTimeout=3`, 10 s in all (`gate.host` keeps its 5 s probe). The decision, kept in memory, is reachable or down (probe, push or cache failed): a down host gives one line per lot (`porte déportée indisponible sur H (cause) — jouée en local`, or `cache de dépendances impossible …`), no ssh for the other places of the lot, and the gate waits for the local turn. A connection lost during a command is replayed locally as before and marks the host down for the rest of the lot. The next lot, or the next wave, probes again.

**cadence's own `cadence.yaml` declares it (L661).** `gate: { overflow: mini-blue-wsl, install: npm ci, refs: [main, origin/main] }`: the local gates of wave 1805 held 216.9 of 369.7 active minutes and 44 % of the slots (33 gates for 8 lots, 5.1 min alone, 7 to 9 at three); the full suite is required before `main` and cannot be skipped at the source, only made slotless and free of contention. Measure to read on the next wave: minutes of slot held by a gate < 20 % of the slots. The alias is the one of `~/.ssh/config` (a clone without it plays locally, said once per lot).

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

The key is the sha256 of the lockfiles of the sha, at any level of the repository: `package-lock.json`, `npm-shrinkwrap.json`, `pnpm-lock.yaml`,
`yarn.lock`, `poetry.lock`, `uv.lock`, `Pipfile.lock`, `Cargo.lock`, `go.sum`. No lockfile at the sha: no cache, the gate plays without prepared dependencies.
A known fingerprint is reused without installing; the worktree receives a **copy** of the cache, never a link. An absent cache is filled once:

- with `gate.install`: played **on the host**, in a worktree at the sha; the cache folder carries the platform of the host in its key (`<fingerprint>-linux-x64`);
- without `gate.install`: by copying the local dependencies (`node_modules`, `.venv`, or `porte.worktreeDeps`; never the ignored files of `porte.worktreeFiles`, which stay local and are named on a `⚠` line), but only if the lockfiles of the local tree
  have the fingerprint of the sha **and** the local system and architecture equal the host's (read by the probe). Otherwise the gate falls back to local, with the cause.

A cache is written in a unique temporary folder, then published by a rename to `deps/<fingerprint>`; if it already exists (another `verify --gate` in parallel), the temporary is
thrown and the existing cache is used. A failed install publishes nothing. cadence **never purges** the caches or the bare repository: freeing the host's disk is up to the lead
(deleting `.cadence-gate/<project>` only forces a push and a reinstall). Temporary folders and worktrees left more than 6 hours ago are removed at the next call.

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

## Quoting and the sha

The sha, the host and the paths put in an ssh command are single-quoted with escaped quotes. A sha that is not hexadecimal (4 to 64 characters) is refused before any ssh command:
`verify --gate : sha invalide pour la porte déportée (hexadécimal attendu)`, exit 2.

## `CADENCE_TEST_WORKERS`

The commands receive `CADENCE_TEST_WORKERS` computed with the **host's** cores (`nproc`) divided by the session cap (`CADENCE_MAX_SESSIONS`, 2 by default), unless the caller's environment already
holds a positive integer (same rule as the local gate, L350).
