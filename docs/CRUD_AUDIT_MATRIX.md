# ADOP0002 — CRUD Audit Matrix (WO-01)

Scope: the eleven managed entities of 白花館. Each is audited across four layers:

| Layer | Where |
| --- | --- |
| Engine | pure logic in `src/engine/ml/*` |
| Provider | `MlProvider` actions that validate, sequence and notify |
| Storage | `mlStore` documents (IndexedDB → localStorage → memory) |
| UI | the screen in `src/tools/ml/*` that exposes it |

Legend: **C** create · **R** read/list · **U** update · **D** delete · **—** intentionally not applicable · **(+)** added by this refactor.

## 1. Project

| Layer | C | R | U | D | Notes |
| --- | --- | --- | --- | --- | --- |
| Engine | C | R | U | — | `validateProject`, `projectSummary` |
| Provider | C | R | U | D | `createProject`, `selectProject`, `updateProject (+), renameProject`, `duplicateProject (+), importProject (+), exportProject (+), deleteProject` |
| Storage | C | R | U | D | `projects` store; `meta` documents keyed by project id |
| UI | C | R | U | D | Project page: new (drawer), sample, Import (drawer), rename/description, duplicate, Export, delete (confirm) |

**Gap found** — a project could be created and deleted, but there was no rename of the
description, no duplicate, no import, and export existed only as part of the whole run
JSON in the AI screen. **Fixed** — all of the above live on the Project page, and every
switch loads that project's own dataset, runs, registry, revisions, snapshots and
retraining policy (no cross-project bleed).

## 2. Input Variable X

| Layer | C | R | U | D | Notes |
| --- | --- | --- | --- | --- | --- |
| Engine | C | R | U | D | `FeatureSpec`, `coerceFeatureValue`, `schemaImpact` |
| Provider | C | R | U | D | `previewSchemaChange (+), updateSchema, revertSchemaRevision (+)` |
| Storage | C | R | U | D | inside the project document + `schema-revisions:*` |
| UI | C | R | U | D | Variables X / Y page: add (drawer), edit, remove (confirm), reorder ↑↓ |

**Gap found** — the schema was authored once at creation; there was no screen to add,
rename, retype, reorder or remove a variable afterwards, and no warning about data loss.
**Fixed** — a draft editor with live impact analysis (rows that cannot survive the new
type/range), an explicit apply confirmation, and a numbered schema revision log with
revert.

## 3. Output Variable Y

| Layer | C | R | U | D | Notes |
| --- | --- | --- | --- | --- | --- |
| Engine | C | R | U | — | one numeric target per project |
| Provider | C | R | U | — | `updateSchema` |
| Storage | C | R | U | — | inside the project document |
| UI | C | R | U | — | Y name/unit fields on the Variables page |

**Gap found** — Y was fixed at creation. **Fixed** — name and unit are editable; a
project always has exactly one target, so create/delete are not applicable (the audit
records this as intended, not missing).

## 4. Dataset Record

| Layer | C | R | U | D | Notes |
| --- | --- | --- | --- | --- | --- |
| Engine | C | R | U | D | `DataRow`, `validateRowValues (+), parseRow` |
| Provider | C | R | U | D | `addManualRow, appendRows, generateRows, updateRow (+), deleteRows (+), importCsv, clearRows` |
| Storage | C | R | U | D | rows inside the project document |
| UI | C | R | U | D | Dataset page: add/edit (drawer), delete (confirm), multi-select bulk delete, CSV import/export, search, source filter, sort, paging |

**Gap found** — the table showed the last 20 rows read-only: no edit, no delete, no
bulk action, no search/sort/filter, no export. **Fixed** — the full CRUD surface above;
edited values are validated against the declared schema before the write, and the row
detail shows source, batch and recorded time.

## 5. Dataset Revision

| Layer | C | R | U | D | Notes |
| --- | --- | --- | --- | --- | --- |
| Engine | C | R | — | — | `makeDatasetRevision`, `nextRevisionNumber`, `capRevisions` |
| Provider | C | R | — | — | every row/schema/restore write records one |
| Storage | C | R | — | — | `dataset-revisions:*`, capped at 60, newest first |
| UI | — | R | — | — | Dataset page revision list |

**Gap found** — no record of what changed or when. **Fixed** — generate, manual entry,
import, update, delete, clear, schema change and restore each append a revision
(+added / ~updated / −removed / rows after). Revisions are an audit log: editing or
deleting a past revision is intentionally not offered.

## 6. Training Configuration

| Layer | C | R | U | D | Notes |
| --- | --- | --- | --- | --- | --- |
| Engine | C | R | U | — | algorithm list, folds, holdout are plain values |
| Provider | C | R | U | — | `trainingConfig (+), setTrainingConfig (+)`, saved on every run |
| Storage | C | R | U | D | `training-config:*` per project (removed with the project) |
| UI | C | R | U | — | Training page: algorithm cards, CV folds, holdout |

**Gap found** — the chosen algorithms/folds/holdout reset on every visit. **Fixed** —
each project remembers its last-used configuration, and the run records the settings
it actually used.

## 7. Training Run

| Layer | C | R | U | D | Notes |
| --- | --- | --- | --- | --- | --- |
| Engine | C | R | — | — | `retrainProject`, `finalizeRun`, `finalizeRetraining` |
| Provider | C | R | — | D | `train`, `deleteTrainingRecord (+), appendRows` |
| Storage | C | R | — | D | `meta.run:*` (summary), `evolution:*`, `history:*`, `runs:*` (records) |
| UI | C | R | — | D | Training page (run + leaderboard), Training History page (per-round detail) |

**Gap found** — only the last run summary survived and there was no list of runs.
**Fixed** — every round is a `TrainingRecord` with settings, per-algorithm metrics,
champion decision and the versions it produced. Results are read-only; a record the
current summary or the operating champion depends on cannot be deleted.

## 8. Model Artifact / Version

| Layer | C | R | U | D | Notes |
| --- | --- | --- | --- | --- | --- |
| Engine | C | R | U | D | `buildVersions`, `promoteVersion`, `rollbackChampion`, `renameVersion`, `deleteVersion`, `versionIntegrity` |
| Provider | C | R | U | D | created by `train`; `promoteModel (+), rollbackChampion (+), renameModel (+), deleteModel (+)` |
| Storage | C | R | U | D | `registry:*` (metadata only; fitted models are never serialized) |
| UI | — | R | U | D | Model Registry page: list, detail, integrity, rename/describe, promote, rollback, delete |

**Gap found** — no model registry at all: the champion was a single field on the run.
**Fixed** — every successful algorithm becomes a numbered version with its metrics,
params and integrity check. Promotion needs a fitted model in the session and swaps the
operational predictions; rollback restores the previous champion; the operating model is
protected from deletion.

## 9. Prediction Scenario

| Layer | C | R | U | D | Notes |
| --- | --- | --- | --- | --- | --- |
| Engine | C | R | — | — | `predict`, `predictOne` |
| Provider | C | R | — | — | `predict`, `predictAll` |
| Storage | — | — | — | — | session only: no measured row or specification is persisted |
| UI | C | R | — | D (+) | Prediction page history list, removable per item; What-if baselines |

**Gap found** — prediction history could not be cleared. **Fixed** — each session entry
can be removed. A prediction is an immutable record (its inputs produced its result), so
updating one is intentionally not applicable; changing a specification creates a new one.

## 10. Snapshot

| Layer | C | R | U | D | Notes |
| --- | --- | --- | --- | --- | --- |
| Engine | C | R | U | — | `snapshotIntegrity (+)` |
| Provider | C | R | U | D | `saveSnapshot, renameSnapshot (+), restoreSnapshot, deleteSnapshot` |
| Storage | C | R | U | D | `snapshots` store, newest 8 kept |
| UI | C | R | U | D | Snapshots page: save, detail, rename (drawer), restore (confirm), delete (confirm), integrity |

**Gap found** — snapshots could only be saved, restored and deleted from the AI screen;
no rename and no consistency check. **Fixed** — a dedicated page with rename and a
data/model integrity report shown before a restore.

## 11. Research Report

| Layer | C | R | U | D | Notes |
| --- | --- | --- | --- | --- | --- |
| Engine | C | R | — | — | `analyzeMlRun`, insight rules |
| Provider | C | R | — | — | `analysis` runs against the current summary |
| Storage | — | — | — | — | not persisted (derived from the run) |
| UI | C | R | — | — | AI Research page, export to JSON / CSV / XLSX |

**Gap found** — none that breaks the workflow: a report is derived from the stored run,
so it cannot drift from the data. The audit records persistence as intentionally absent;
export gives it a durable form. Editing a generated report is therefore not offered
(regenerate from data instead).

## Summary of gaps closed

| # | Gap | Status |
| --- | --- | --- |
| 1 | Project rename of description, duplicate, import/export | closed |
| 2 | Schema editing, reordering, impact warning, schema revisions | closed |
| 3 | Dataset row edit/delete, bulk delete, search/sort/filter, CSV export | closed |
| 4 | Dataset revision log | closed |
| 5 | Training configuration persistence | closed |
| 6 | Model registry: versions, promotion, rollback, delete guard | closed |
| 7 | Training history: list, detail, protected deletion | closed |
| 8 | Snapshot rename and integrity | closed |
| 9 | Prediction history removal | closed |

## Gate mapping

| UAT Gate | Covers |
| --- | --- |
| 1 | Project CRUD, independent per-project state |
| 2 | Schema CRUD, impact analysis, schema revisions |
| 3 | Dataset row CRUD, bulk delete, CSV, revisions |
| 4 | Model Registry versions, promotion, rollback, delete protection |
| 5 | Training History detail, read-only results, deletion guard |
| 6 | Snapshot save/rename/restore/delete, integrity |
| 7 | Application shell, six toolbar controls, drawer sections/overlay |
| 8 | Master–detail, detail drawer, destructive confirmation |
| 9 | Overview = five summaries; research charts preserved under Research |
| 10 | `tsc --noEmit`, `vite build`, full test suite, desktop/mobile previews |
