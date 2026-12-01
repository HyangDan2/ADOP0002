# ADOP0002 — Workspace UX Refactor (WO-03 · WO-04 · WO-05 · WO-06)

## 1. Shell (WO-03)

The old header carried five studio chips plus a kebab menu that repeated the same
destinations. Both are gone. The toolbar now has exactly six things:

| Control | Test id | What it does |
| --- | --- | --- |
| Workspace drawer toggle | `drawer-toggle` | opens/closes the overlay drawer (hamburger, top left) |
| Product identity | `.brand` | emblem + HD2Lab 白花館 + Auto-ML Studio, links to the overview |
| Active project | `active-project` | project name, row count and variable count; opens the Project page |
| Theme toggle | `theme-toggle` | 白磁 (light) / 墨影 (dark) |
| AI connection | `connection-button` | provider/key settings and session status |
| Global settings | `global-settings-button` | theme, storage, retraining policy, AI, reset, HD2Lab links |

Navigation exists in one place only: the drawer. Every destination is a hash route, so
links are shareable and the back button works.

## 2. Workspace drawer (WO-04)

Four sections, with counts where a population exists:

- **PROJECT** — Projects (count), Variables X / Y (`n 変数`), Dataset (`n 行`)
- **MACHINE LEARNING** — Training, Model Registry (count), Training History (runs)
- **RESEARCH** — Overview, Model Arena, Model Evolution, Cost Landscape, Sensitivity,
  Diagnostics, What-if, Prediction, AI Research
- **STORAGE** — Snapshots (count)

Behaviour: an overlay at every width. The drawer never takes a column — the workspace keeps
the whole window — and the hamburger button in the top bar slides it in (330 px, or 88vw on
a narrow window). A backdrop click, the close button, Escape, or choosing a destination
closes it, and focus moves into the drawer on open and back to the hamburger on close.
Project creation, the sample project and Import are consolidated on the Project page, with
a drawer shortcut that opens it.

## 3. Master–detail (WO-05)

Every CRUD surface uses the same four shapes:

| Shape | Component | Behaviour |
| --- | --- | --- |
| Master | `.md-master` list | search / filter / sort; selecting opens the record |
| Detail | `.md-detail` | values, metrics, integrity, actions |
| Detail drawer | `DetailDrawer` | right-side form on desktop, full-height on mobile |
| Destructive action | `ConfirmDialog` / `InlineConfirm` | second press deletes; explains consequences |

On a phone the master is replaced by the selected record with a back control
(`md-back`); there is no duplicated list under the detail. All pages re-read from the
provider after a write, so a CRUD action is visible immediately everywhere (drawer
counts, status bar, other pages).

## 4. Overview (WO-06)

The overview is exactly five summaries — Dataset, Global Champion, Model Performance,
Learning Evolution, Training Status — each linking to the screen that owns the detail.
The phase badge, the duplicated studio chips/menu, the duplicated header badges and the
nested card stacks are removed.

Everything that used to crowd the dashboard is preserved under Research:

| Old dashboard block | New location |
| --- | --- |
| Champion strip + leaderboard + actual-vs-predicted + residual | Research > Overview (`#/research/overview`) |
| Model evolution chart + retraining table | Research > Model Evolution (`#/research/evolution`) |
| Arena bars, sensitivity/PDP, landscape, diagnostics, what-if | their existing Research routes |
| Prediction form, AI analysis/exports | Research > Prediction / AI Research |

## 5. Routes

| Section | Route |
| --- | --- |
| Overview | `#/overview` (`#/dashboard` aliases here) |
| Projects | `#/project` |
| Variables X / Y | `#/schema` |
| Dataset | `#/dataset` (`#/data` aliases here) |
| Training | `#/training` (`#/arena` aliases here) |
| Model Registry | `#/registry` |
| Training History | `#/history` |
| Research | `#/research/{overview,arena,evolution,landscape,sensitivity,diagnostics,whatif}` |
| Prediction | `#/predict` |
| AI Research | `#/insights` |
| Snapshots | `#/snapshots` |

Legacy hashes are rewritten with `history.replaceState`, so an old bookmark opens the
right page and the address bar becomes canonical.

## 6. Preserved

- Phase 2 research views (VIS-01 … VIS-06) render unchanged from real engine output.
- The ML engine, the 7 algorithms, retraining/promotion logic and the Snow & Sakura
  palette are untouched. This is Phase 2 UAT Correction, not a new phase.
- The legacy cost-sheet studios (`sheet`, `builder`, `analyzer`, `docs`, `catalog`)
  remain in the repository, unrouted as before.
