# Fork maintenance

Personal fork: https://github.com/cjsxuexi/mind-map

| Remote | Repository | Purpose |
| --- | --- | --- |
| `origin` | `git@github.com:cjsxuexi/mind-map.git` | Personal development and pushes |
| `upstream` | `git@github.com:wanglin2/mind-map.git` | Original project updates |
| `mochi` | `https://github.com/mochi0x0/mind-map.git` | Additional fork updates |

On 2026-12-22, all six commits unique to `mochi0x0/main`, through
`1f6e780d`, were merged with their history. This includes the Obsidian plugin,
engine changes and multi-sheet import/export. Original licenses and third-party
notices remain in their source directories; see `plugin/THIRD_PARTY_NOTICES.md`.

The merge preserves the local legacy XMind image and detached-topic fixes.
Every legacy sheet waits for its image attachments. Other sheets become
`data.freeNodeTrees`. Root images export under `rootTopic.image`.
See `web/scripts/XMIND_IMPORT_FIX.md` for verification commands.

For subsequent updates, follow [AGENTS.md](AGENTS.md). Fetch the desired
remote branch and merge it into the local feature branch in its worktree.
Resolve conflicts, run the relevant tests and builds, and start the app
locally for review. After human approval, merge into `main` and push only
`main` to `origin`. Do not force-push over shared history.
