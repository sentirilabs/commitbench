# Changelog

All notable changes to **Sentiri CommitBench** are documented in this file.

## [0.1.1] - 2026-11-28

### Changed
- Read CLI `--version` and `--help` version string dynamically from `package.json`.
- Published via GitHub Actions OIDC Trusted Publishing with npm provenance.

## [0.1.0] - 2026-11-28

### Added
- Initial public release by **Sentiri Labs**.
- `init`, `validate`, `run`, and `diff` CLI commands (`sentiri-commitbench` / `commitbench`).
- Isolated git parent-commit replay with optional blind `clear` path removal.
- Post-run verbatim `hidden_tests` overwrite and `touchedHiddenTests` anti-cheating reporting.
- Deterministic Markdown scoreboard and JSON report diffing with zero runtime dependencies.
- User Guide, Manifest & Schema Reference, and ready-to-copy examples.
