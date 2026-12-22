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

For subsequent updates, fetch the desired remote and merge its branch into
your development branch, resolve conflicts, run the relevant tests/builds,
then push to `origin`. Do not force-push over shared history.

Multica tasks use their assigned `agent/...` branch. Publish that branch to
another name with `git push origin HEAD:<target>` without switching branches.
