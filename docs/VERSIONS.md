# Versions

This plugin ships **one build for a range of DeepSeek Harness builds**.

The harness refuses to load a plugin whose declared DSH requirement does not
match the running runtime, and it identifies a plugin by `name@version`. So a
release states the whole window of harness builds it was verified against —
in `engines.dsh` — and carries a plugin version of its own that no longer has
to equal a harness build.

Every row below is a published release. Pick the row whose **Supported DSH
range** covers the harness you run — check it with `dsh --version`, or read
`desktopVersion` from `resources/runtime/primary-runtime/runtime.json` in your
DeepSeek Harness installation.

| Plugin version | Supported DSH range | Git tag | Branch |
| --- | --- | --- | --- |
| `0.4.2` | `>=0.2.2-rc.3 <0.5.0-0` | `v0.4.2` | `main` |
| `0.4.1` | `>=0.2.2-rc.3 <0.5.0-0` | `v0.4.1` | `main` |
| `0.4.0` | `>=0.2.2-rc.3 <0.5.0-0` | `v0.4.0` | `main` |
| `0.3.4` | `>=0.2.2-rc.3 <0.4.0-0` | `v0.3.4` | `main` |
| `0.3.3` | `>=0.2.2-rc.3 <0.4.0-0` | `v0.3.3` | `main` |
| `0.3.2` | `>=0.2.2-rc.3 <0.4.0-0` | `v0.3.2` | `main` |
| `0.3.1` | `>=0.2.2-rc.3 <0.4.0-0` | `v0.3.1` | `main` |
| `0.3.0` | `>=0.2.2-rc.3 <0.4.0-0` | `v0.3.0` | `main` |
| `0.2.2-rc.3` | `0.2.2-rc.3` | `v0.2.2-rc.3` | `main` |
| `0.2.2-rc.1` | `0.2.2-rc.1` | `v0.2.2-rc.1` | `release/dsh-0.2.2-rc.1` |

The two oldest rows are releases that pinned a single harness build each; the
newer rows are range-based releases and cover every harness build from
`0.2.2-rc.3` up to (but excluding) `0.4.0` — including the prerelease
lines `0.2.2-rc.4/rc.5`, `0.2.3-alpha.*` and `0.3.0-alpha/rc.*`.

## Installing a specific release

Each release is a Git tag in this repository, so a specific release is
installed by pinning that tag:

```sh
dsh plugin --profile web add "https://github.com/ZSubscribe/dsh-llm-minimax-oauth.git#v0.3.0"
```

The harness resolves the tag to a commit and installs that exact tree. If the
profile already has the plugin installed from another source, remove it first
(`dsh plugin --profile web remove dsh-llm-minimax-oauth`) — the harness
refuses a second copy of the same package.

A Git install builds the plugin from source: the package has a `prepare`
script, so pnpm runs the build after cloning. pnpm ≥10 asks for permission
first; allow it in the profile's `pnpm-workspace.yaml`:

```yaml
allowBuilds:
  dsh-llm-minimax-oauth: true
```

## What each release declares

Every release's `package.json` states its harness window twice:

- `engines.dsh` — the range of harness builds this release supports. The
  harness checks this field first and ignores the peer ranges when it is
  present, and it evaluates the range with `includePrerelease: true`, so a
  prerelease build inside the range is accepted.
- the four `@deepseek-ai/dsh-*` peer dependencies — stating the same range, so
  a resolver cannot pull a mismatched harness package in.

The plugin version is its own line (`0.3.0`). The harness keys plugin
identity by `name@version` and never requires the plugin version to equal the
harness version, so one release can serve every harness build in its range.

## Keeping a release alive

The source tree is shared by all releases: the adapter is written against the
`0.2.x` harness vocabulary, the failure codes it raises are the harness' own
built-in codes, and the webserver routes declare an `auth` rule that newer
hosts read and older hosts ignore — so one source tree compiles against every
build in the range.

A new harness build therefore means a range bump of this plugin, not a fork:

```bash
npm run sync-dsh -- 0.3.0-rc.5
```

That command updates the version, the `engines.dsh` range, the peer ranges,
the README, this ledger, the source comments, and then reinstalls, rebuilds and
runs every test suite. The range's floor stays where it is unless `--min` says
otherwise, and its ceiling is the next minor line above the build passed on the
command line. See [Maintenance](../README.md#maintenance).
