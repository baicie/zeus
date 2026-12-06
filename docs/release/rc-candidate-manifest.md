# RC candidate manifest

`pnpm rc:candidate:generate` writes a `zeus.rc-candidate/v1` file; `pnpm
rc:candidate:verify` re-hashes what it names. The format is design §8.1 in
`docs/internal/design/zeus-rc-closeout-2026-12-06.md`.

## What it is for

One file binds the three repositories, the tarballs that were actually packed,
the protocol schema snapshot and the evidence index. A release or a rollback
selects that file; nothing downstream should have to re-derive which commit a
tarball came from.

The manifest never contains its own digest. `manifestDigest()` returns the value
the _evidence index_ records, and `verify` prints the same value after a
successful check.

## Inputs

```json
{
  "candidate": "rc-2026-12-06-<id>",
  "core": {
    "commit": "<full-sha>",
    "version": "0.2.0-rc.9",
    "artifacts": [
      {
        "name": "@zeus-js/zeus",
        "version": "0.2.0-rc.9",
        "tarball": "temp/..."
      }
    ]
  },
  "ui": {
    "commit": "<full-sha>",
    "version": "0.2.0-rc.8",
    "packages": [
      {
        "name": "@zeus-web/genui",
        "version": "0.2.0-rc.8",
        "tarball": "temp/..."
      }
    ]
  },
  "terminal": {
    "commit": "<full-sha>",
    "consumedUiCommit": "<full-sha, equal to ui.commit>",
    "lockfile": "pnpm-lock.yaml"
  },
  "protocol": {
    "a2uiUpstreamCommit": "07cedd297cea06a0c0a6ce29469e222b893884c9",
    "schemaRoot": "<absolute path, normally zeus-ui/packages/genui/src/schema>"
  },
  "evidence": { "scenarios": ["L01", "O01"], "index": "temp/..." }
}
```

Tarball and evidence paths are relative to `--root`. `schemaRoot` may be
absolute because the schema lives in the UI repository, not in Core.

## Commands

```bash
pnpm rc:candidate:generate --spec temp/candidate.json --out temp/candidate.manifest.json
pnpm rc:candidate:verify --manifest temp/candidate.manifest.json \
  --schema-root /path/to/zeus-ui/packages/genui/src/schema
```

`generate` refuses a missing tarball, a missing lockfile or a missing evidence
index instead of writing a manifest with empty digests. `verify` re-hashes every
tarball, rejects an artifact whose `sourceCommit` is not its repository's
commit, and rejects a Terminal whose `consumedUiCommit` differs from `ui.commit`.

## What is not covered

- The protocol digests are only compared when `--schema-root` is supplied.
  Without it the fields must still be well-formed sha256 values, but no claim is
  made that they match a snapshot.
- The clean-room install, package exports, browser CSP, Terminal build and
  native smoke remain steps 3–9 in §8.2. This tool produces their common input;
  it does not run them.
- SBOM, provenance and `release-canary --dry-run` are unchanged; they run
  against the candidate this manifest names.
