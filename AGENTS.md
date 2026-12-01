# AGENTS.md — Shirobanakan (ADOP0002)

## AMKT pilot
This repository adopts Artifact-Mediated Knowledge Transfer (AMKT) v1.0 as a documentation-layer pilot. Read [the protocol](docs/amkt/PROTOCOL.md) and [FRP template](docs/amkt/FRP_TEMPLATE.md) when preparing or consuming feature references.
FRPs are specification, code example and test contract packages, not full handoffs or source synchronization.

## Agent workflow
- Inspect existing contracts, changed files and direct dependencies first. Reuse existing components and valid evidence; avoid duplicate analysis, full-repo scans and unnecessary repeated QA.
- On completed transferable feature work, include one compact FRP under docs/amkt/features/ using a stable feature ID and incrementing revision. For small fixes, update the affected FRP delta rather than creating redundant documents. No FRP required for purely internal or non-transferable changes.
- Keep normative requirements and informative examples separate. Pin references to exact implementation commits; distinguish reported source evidence from independent target conformance. Preserve limitations.
- Use only authorized public references and synthetic or approved fixtures. No secret or private environment data, no automatic cross-boundary sync. Follow applicable policy and license; no FRP overrides local governance.
- Preserve security, authentication, data integrity, and core interface tests. Major architecture changes, main merges, releases, production deployment, irreversible actions and new costs require explicit applicable approval. Do not run live calls solely to create reference evidence.
- Report Progress, Completed, Test Result, Blocker, Next Action. For pilot measurements, report actual token telemetry or NOT MEASURED; no estimated savings presented as measured.

## Project invariants
- Preserve project isolation, schema and dataset revision integrity, model registry and snapshot restore/delete guards.
- Compare regression candidates on identical evaluation partitions. Distinguish operational champion, current-round best candidate and evaluation scope; do not fabricate metrics or replace real inference with chart placeholders.
- Preserve local browser workflows, existing seven regression algorithms, model evaluation and retraining contracts; use synthetic fixtures for examples and test contracts.
- Refer to README.md, docs/CRUD_AUDIT_MATRIX.md and docs/WORKSPACE_UX_REFACTOR.md. Existing release approvals remain authoritative.

## Pilot reference
[FRP-ADOP0002-001](docs/amkt/features/FRP-ADOP0002-001.md).
