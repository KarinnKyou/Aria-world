# Aria's World

A one-screen, line-drawn world where a local language model lives one day at a
time: a house, a yard, and one resident who wakes at 07:00, cooks, fishes, reads
the mail and goes to sleep at 23:00.

Two halves, deliberately separated:

- a **renderer** — pure SVG over an integer world grid, driven only by a data
  table, with no timers of its own;
- a **simulation** — plain TypeScript, no framework, writing JSONL as it goes,
  asking a local GGUF for the decisions and nothing else.

<p align="center">
  <img src="docs/images/world.png" width="86%" alt="The world page: telemetry header, floor plan, calendar, journal">
</p>

<p align="center"><em>One page, one day: telemetry across the top, the floor plan with its objects, and the journal underneath.</em></p>

<p align="center">
  <img src="docs/images/letters.png" width="70%" alt="The letter page: delivery rules, a writing area, and a button that puts it in the mailbox">
</p>

<p align="center"><em>The other page: letters arrive at 09:30, are collected at 16:30, and nothing moves on a Sunday.</em></p>

## What it is

- **A world you can read in plain text.** Every simulated day produces
  `journal.jsonl`, `timeline.jsonl`, `decisions.jsonl`, `calls.jsonl` and a
  `diary.md` — the whole day is auditable without opening a browser.
- **Rendering has no authority.** `src/world/world-data.ts` is the only source of
  objects; the renderer projects the grid and draws, it never decides anything.
- **The model decides, the code narrates.** The local model picks
  `{verb, target, why}`; durations, prerequisites, effects and the diary's
  sentences are code and templates. A hallucinated action is rejected before it
  moves anything.
- **Nothing but a line.** One circle exists in the whole world — the resident
  herself. There is no second circle anywhere in the type system.

## The rules the renderer follows

| Rule | Why |
|---|---|
| Every object has exactly one verb; an object without a verb is not drawn | Decoration is not interaction. Trees, porch shadows and distant hills were removed for this. |
| Only `src/styles/tokens.css` may contain a colour literal | The palette is copied verbatim from the Aria console, so both surfaces stay in one visual family. |
| The world is an integer grid (48 × 30) with an SVG `viewBox` of 1600 × 1000 | Window ratio changes leave margins instead of cropping. |
| `Prim` has no `circ`/`ell` | Only the resident is a circle, and the type system enforces it. |
| `[BRACKETS]` mark the two interfaces (TV, mailbox) | Interface objects stay readable without colour. |

## Quick start

Requirements: Node 20+ with `pnpm`. Rendering needs nothing else; the simulation
needs a local llama.cpp server (OpenAI-compatible) if you want model decisions.

```powershell
pnpm install
pnpm dev            # http://127.0.0.1:5173
pnpm build          # tsc --noEmit && vite build  -> dist/
pnpm preview        # serve dist on http://127.0.0.1:4173
```

Simulation:

```powershell
pnpm sim:build                                # compile sim/ into var/sim-build/
pnpm sim --hours 4 --speed 60 --seed 1        # a morning, written to var/sim/<run>/
pnpm live                                     # 6 hours at 60x, served live on http://127.0.0.1:4173/
pnpm sim --hours 18 --no-llm --serve          # a full day, no model needed
pnpm check:sim var/sim/<run>                  # mechanical checks over one run
pnpm test                                     # unit tests
```

`--no-llm` and `--replay <run>` make the simulation runnable without a model: the
decisions fall back to rules and recorded choices, which is how the checks and the
screenshots in this repository were produced.

## Layout

| Path | What lives there |
|---|---|
| `index.html`, `letters.html` | the two pages: world, and the letter view |
| `src/world/` | `world-data.ts` (the only object table), `geometry.ts` (grid → viewBox), `renderer.ts` (draws, decides nothing), `types.ts` |
| `src/main.ts` | telemetry, calendar, journal, theme key, `?terrain=off` |
| `src/styles/` | `tokens.css` (the only colours) and `world.css` |
| `sim/` | the day: clock, schedule, needs, decide, move, actions, mail, letters, tv, weather, diary, digest, archive, serve |
| `scripts/` | CLI wrappers, consistency checks, screenshot pipeline |
| `desktop/` | Electron shell: window, tray, starts the model and the simulation |
| `var/` | runtime data — runs, archives, caches. Not committed |

## The simulation, in one paragraph

`sim/` compiles to CommonJS under `var/sim-build/` and runs on plain node. A day
starts at 07:00; the clock advances by simulated minutes, needs drift, the
scheduler proposes what is due, the model picks a `{verb, target, why}` triple,
code validates it against reachability and prerequisites, the resident walks, the
action plays out over its stated duration, and every step appends to the JSONL
logs. At 23:00 the day closes: a diary entry is written, the day is archived, and
letters written during the day are queued for the next 09:30 delivery. The full
CLI, the parameter table, the log fields and the known assumptions are in
[`docs/sim.md`](docs/sim.md).

## Desktop shell

`desktop/` wraps the pages in an Electron window with a tray icon. It can start the
model server and the simulation itself. Paths are configured in
[`desktop/config.json`](desktop/config.json):

```json
{
  "modelPort": 8080,
  "simPort": 4174,
  "modelPath": "C:\\models\\your-model.gguf",
  "llamaServerPath": "C:\\llama.cpp\\llama-server.exe",
  "simArgs": ["--serve", "--port", "4174"]
}
```

Leave `modelPath` / `llamaServerPath` empty to attach to an already-running
llama.cpp instead of spawning one.

```powershell
pnpm desktop        # run the shell against the current checkout
pnpm desktop:pack   # electron-builder --win --dir
```

## Checks

```powershell
pnpm build          # typecheck + bundle
pnpm test           # unit tests (126)
pnpm check:sim var/sim/<run>   # one run: timestamps, durations, effects, diary shape
pnpm check:banned   # banned words across prompts and every output
pnpm check:console  # the page emits no console errors, and the five UI rules hold
```

## License

MIT — see [LICENSE](LICENSE). The JetBrains Mono font in `public/fonts/` is under
the SIL Open Font License; see `public/fonts/README.md`.
