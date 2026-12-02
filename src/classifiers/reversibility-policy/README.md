# reversibility-policy

**Kind:** eligibility. **Results:** `eligible` or `abstain`.

Qualifies low-risk agent PRs by the reversibility class they declare, their size and the paths they touch. It ports the rules of Clotho's R0 auto-merge veto policy (`evaluate()` in `automerge_policy.py`, lavanda-uk/clotho) so hall-pass can give the same PRs a hall pass. The rules come from this config; nothing is read from the target repo at runtime.

## Rules

A PR is `eligible`, in `category`, only when none of these hold. Otherwise it is `abstain`, and the note lists **every** reason, separated by `; `:

| Reason | When |
|---|---|
| `empty-diff` | the PR changes no files |
| `branch:<headRef>` | the head branch starts with none of `branchPrefixes` |
| `author:<login>` | `authors` is non-empty and the PR author isn't in it (case-insensitive, a `[bot]` suffix is ignored) |
| `declared-class:<cls>` | the class declared in the PR body isn't `requiredClass`; `<cls>` is `undeclared` when there is none |
| `size:<n>` | the sum of additions and deletions over all files exceeds `maxChangedLines` |
| `behavioural:<path>` | the path is on the built-in behavioural list |
| `protected:<path>` | the path matches `protectedPaths` |
| `live-path:<path>` | the path matches no `allowedPaths` glob, and isn't a newly added file (`status: added`) matching `newFileGlobs` |
| `shadows-stdlib:<path>` | `denyStdlibShadowing` is on and the PR adds a root-level `<name>.py` whose `<name>` is a Python 3.12 standard-library module, e.g. `json.py` |

Each path gets at most one of `behavioural`, `protected` and `live-path`, checked in that order. Renames are judged on both the old and the new path. At most 10 path reasons are listed; the rest are counted.

The declared class is read from the PR body with `/Class\s*[:*\s]*\**\s*(R[0-3])\b/i`, the same pattern as `_CLASS_RE` in clotho's `auto_revert.py`. The first match counts, upper-cased, so `- **Class:** R0` declares `R0`.

On `eligible`, `evidence` gives the declared class, the changed-line count and the file count.

## Config

```yaml
reversibility-policy:
  mode: shadow
  category: r0                  # optional, default r0; kebab-case
  requiredClass: R0             # optional, default R0; R0 | R1 | R2 | R3
  branchPrefixes: ["agent/"]    # required, at least one
  authors: []                   # optional, default [] (any author)
  maxChangedLines: 200          # required, positive integer
  allowedPaths: [glob, ...]     # required, at least one (clotho's r0_paths)
  newFileGlobs: [glob, ...]     # optional, default [] (clotho's r0_new_file_globs)
  protectedPaths: [glob, ...]   # optional, default []
  denyStdlibShadowing: false    # optional, default false
```

Unknown keys are rejected. Globs use [picomatch](https://github.com/micromatch/picomatch) with `dot: true`. `allowedPaths` and `newFileGlobs` are case-sensitive. `protectedPaths` and the built-in list are case-insensitive.

## Built-in rules

- `BEHAVIOURAL_DENY` in [`src/shared.ts`](../../shared.ts) applies on top of `protectedPaths` and wins over `allowedPaths`: a `CLAUDE.md` or `prompts/x.md` is never eligible, even when allowed. See [Markdown that is behaviour, not docs](../../../README.md#markdown-that-is-behaviour-not-docs).
- The standard-library module list is fixed in [`python-stdlib.ts`](python-stdlib.ts) (Python 3.12's `sys.stdlib_module_names`).

## Tests

[`reversibility-policy.test.ts`](reversibility-policy.test.ts) covers eligible R0 PRs, the declared-class parse, the size cap, protected, behavioural and live paths, new files, renames, branch and author filters, stdlib shadowing, several reasons at once and the config schema.
