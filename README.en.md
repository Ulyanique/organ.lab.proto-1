# ORGANUM ∞ — organ.lab.proto-1

[Русский](README.md)

ORGANUM ∞ is a browser-based generative organ. Build a patch from nodes and
cables: scales feed chords, melody and pedal generators; organ voices and
effects produce audio through Web Audio. The application interface is
currently in Russian.

## Getting started

Node.js 22 or newer is required.

```bash
npm ci
npm run dev        # http://localhost:5173
```

Press **ПУСК** (start) / **СТОП** (stop), or use Space outside form controls,
to play. Drag a node's output to a compatible input to connect it; click a
cable to remove it. Drag node headers to reposition them, drag empty canvas to
pan, and use the mouse wheel or a two-finger pinch to zoom. Press **?** for
in-app help. A right click, long press or keyboard context-menu key opens
contextual actions; some toolbar actions are folded into **⋯** on narrow
screens. Choose **Параметры нод** in that menu to edit a node in an unscaled,
larger control panel, or open **Параметры** from a node's context menu.

The patch is saved in browser local storage. Export important patches to JSON:
browser storage can be cleared. Unreadable or incompatible saved data is
protected from automatic overwrite and can be downloaded for recovery; see
[patch format and recovery](docs/patch-format.md) (Russian). The toolbar also offers factory presets,
import and a share link. MIDI preferences are stored separately and are not
part of the patch.

## MIDI

Web MIDI requires a browser that implements it, a secure context (HTTPS or
localhost), and permission from the browser. While playing, an external MIDI
keyboard sends notes to the graph. For MIDI learn, click the dot beside a
parameter and move a controller; right-click the dot to remove the mapping,
or press Escape to cancel learning.

For output, open **MIDI ВЫХ**, press **ПОДКЛЮЧИТЬ MIDI**, and select an output
and channel. The original melody, chords and pedal generators send scheduled
note-on and note-off messages. External keyboard input and the doubler are
not mirrored. Standard MIDI note numbers do not convey the organ's selected
temperament. The app clears queued messages and sends all-notes-off on stop or
when switching outputs or channels; whether that silences notes depends on
the synthesizer. Avoid routing the external device back to the app. Physical
MIDI hardware has not been verified in this project; automated tests use a
simulated output.

## Builds and checks

| Command                                  | Purpose                                                                   |
| ---------------------------------------- | ------------------------------------------------------------------------- |
| `npm run build`                          | Production build and PWA service worker in `dist/`                        |
| `npm run preview`                        | Serve the production build locally                                        |
| `npm run build:single`                   | Build a portable single HTML file, without a service worker               |
| `npm run check`                          | Typecheck, lint, format check, release tests, coverage tests and build    |
| `npm run test:release`                   | Release tag, version and commit validation tests                          |
| `npm run test:browser`                   | Chromium smoke tests across six viewports, PWA/offline and simulated MIDI |
| `npm run test:cross-browser -- chromium` | Live Web Audio smoke; also accepts `firefox` or `webkit` when installed   |
| `npm run check:bundle`                   | Build and enforce the 100 KiB compressed JavaScript budget                |
| `npm run stress`                         | Engine stress test                                                        |
| `npm run lighthouse`                     | Production build and Lighthouse budget checks                             |

The production PWA can work offline after a successful first online visit and
service-worker installation. Installation and offline behavior depend on the
browser; see [PWA notes](docs/pwa.md). Browser smoke tests currently cover
Chromium, not the full range of browsers or physical devices; see
[browser testing](docs/browser-testing.md).

CI and release workflows are staged in `.github/workflows-updates/`. The user
manually transfers them to `.github/workflows/` before GitHub Actions can run
them; agents must not write directly to that directory. See the
[release procedure](docs/releasing.md) (Russian). The release workflow has
not yet been exercised end-to-end on GitHub.

Melody and pedal follow the chord planned for their note's audio time on
shared scales. Melody uses scheduled individual note starts and overlaps,
and remaps held MIDI pitches into the current scale. Chromatic notes are
excluded; later drift, effect tails, transposition and audible routing are not
analysed.

## Architecture and project documents

- `src/core/graph/` — graph model, operations, persistence and patch codec.
- `src/core/music/` — music theory, harmony and melody.
- `src/audio/` — Web Audio engine and runtime nodes.
- `src/hooks/` and `src/components/` — application behavior and interface.
- [AGENTS.md](AGENTS.md) — project conventions and contribution rules.
- [ROADMAP.md](ROADMAP.md) and [CHANGELOG.md](CHANGELOG.md) — plans and history.
- [docs/labs.md](docs/labs.md) — LABS ecosystem and shared conventions.

Patch schema version 3 is separate from the application version; a v2-to-v3
migration is implemented. See [LICENSE](LICENSE) for the MIT license.
