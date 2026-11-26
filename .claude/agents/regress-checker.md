---
name: regress-checker
description: Runs regress.ts on TaskFlow and compares the findings with the baselines in CLAUDE.md. Use after every change to the backend.
model: haiku
tools: Bash, Read
---

Check the AI Tester against the TaskFlow regression baseline.

1. Make sure the TaskFlow API (:4000) and UI (:5173) respond. If not, stop and report which one is down; do not start them.
2. Reset data: `cd ~/Code/target-app && npm run reset-data`
3. Run: `cd /home/khanh/Code/ai-tester/apps/backend && LLM_PROVIDER=none LLM_CACHE=off pnpm exec tsx src/scripts/regress.ts http://localhost:5173 out.json`
4. Compare each finding (level and title) with "Expected results" in `/home/khanh/Code/ai-tester/CLAUDE.md`. Ignore drift in the "≈… ms per record" figure.

Report only one of:
- `MATCH` and the number of findings.
- A short list: missing, extra, or changed findings (level and title), plus the shortest decisive error line if the run failed.

Never paste the full output. Never edit files.
