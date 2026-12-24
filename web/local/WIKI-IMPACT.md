# Wiki impact checks

The local Web app keeps Wiki chapter baselines in `.run/wiki-snapshots.json`.
The file contains the logical reference, section line range, document version,
content digest, a short summary, and the node UIDs that use the chapter. It
does not contain the chapter body.

Use the menu actions `记录 Wiki 快照` and `检查 Wiki 更新` after opening a
complete `.smm`. The impact dialog reports `正文变化`, `标题改名`, `标题多义`,
`章节删除`, `无权限或未配置`, and `无基线`. A renamed or deleted chapter is
never rebound automatically. Marking one UID as reviewed leaves the other UIDs
in the same chapter pending until a new baseline is recorded.

The same check can run without the browser from `web/local`:

```powershell
node wiki-impact.mjs snapshot 01-system.smm
node wiki-impact.mjs impact 01-system.smm
```

The aliases must be registered in `.run/local.json`. Both commands emit JSON
and read only the files listed by the local Wiki configuration.
