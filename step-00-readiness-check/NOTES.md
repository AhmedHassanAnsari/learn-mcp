# Step 00 Readiness Check Notes

## Tool versions

| Tool | Version | Notes |
| --- | --- | --- |
| Node.js | v24.19.0 | Meets Step 00 requirement (24+) |
| npm | 11.17.0 | OK |
| git | 2.43.0 | OK |
| Wrangler | 4.170.0 | `npx wrangler --version` |

## Readiness checks

| Check | Passed? | What I read / notes |
| --- | --- | --- |
| 1. Git and GitHub | Passed | Can read diffs in GitHub Desktop (green = added, red = removed), commit, create tag, and push. |
| 2. The terminal | Passed | `export STOCKROOM_ENV=dev` then `echo $STOCKROOM_ENV` prints `dev`; a new terminal shows nothing because environment variables are scoped to that shell session. |
| 3. Reading TypeScript | Passed | `checkStock({sku:"A-1",quantity:2.5}, url)` returns `{ ok: false, message: "sku and a positive whole quantity are required" }` because `.int()` rejects 2.5; `await fetch` pauses async execution until the response resolves; on 404 returns `{ ok: false, message: "Stock service answered 404" }`. The function returns a JS/TS object (serializable as JSON over HTTP). |
| 4. HTTP, JSON and APIs | Passed | `curl -i https://api.github.com/repos/panaversity/learn-mcp` returned `200 OK`, `content-type: application/json; charset=utf-8`, `"default_branch": "main"`; missing repo would return `404`. |
| 5. SQL basics | Passed | Query returns `Karachi Foods | 500`. `WHERE o.total > 100` filters before `GROUP BY`, so Lahore Traders has no qualifying rows. |
| 6. Keeping secrets safe | Passed | Local: `.dev.vars` (gitignored; commit `.dev.vars.example` placeholders only). Production: set secrets with `wrangler secret put` (e.g. `NEON_URL`). If a real key was pushed, rotate/revoke it first; deleting the commit is not enough. |
| 7. Working with Claude in a Claude project | Passed (user-confirmed) | User confirmed fork/local folder is in a Claude project with a never-commit/push instruction; also to be followed by opencode/other AI workers. Verify skill availability and that GitHub Desktop shows no AI-made commits during normal work. |

## Next actions

- In GitHub Desktop, stage **only** `step-00-readiness-check/NOTES.md` (repo currently has other pre-existing modified bootcamp files). Commit `step-00: readiness check`, tag `step-00-done`, push origin.
