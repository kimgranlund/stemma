# Adding an eval case

1. Add the case to `geometric.json` next to its category: `id`, `category`, `request` in the designer's words, the reference `calls` in CLI spelling, and `expect` assertions on the result and the font.
2. Assert geometry (node counts, positions, compatibility, metrics), not the text of calls, so any correct translation passes.
3. Write the file with `json.dumps(indent=1, ensure_ascii=True)` (or keep its formatting) so the diff shows only your case.
4. `npm run eval`.

A call is a CLI line (the person's), a model tool call `{ "tool", "input", "by" }`, or a CLI line run as a door's caller, `{ "line": "edit …", "by": "ci" }`, as the `stemma` binary runs each of its lines (`runCall` in `run.mjs`).

A case whose calls must be refused asserts `error`, and can check what the refusal left behind by adding `"afterError": true` to a font assertion (`unchanged`, `point`, `undoDepth`); without it, every other assertion fails once a call has failed.

A recorded live run (`node evals/agent-run.mjs --model claude-sonnet-5-6 --json evals/runs/<date>-<topic>-<effort>.json`) is graded again in CI by `grade-runs.mjs`, which replays its scripts against the base branch's cases. Run `node evals/grade-runs.mjs evals/runs/<file>.json` before you push to see the same verdict. Record the run on a clean tree, after committing the change, so its `system`, `config`, `tools` and `skills` hashes (`node evals/modelView.mjs` prints them) match what the model was given. A change that alters any of the four fails CI without such a run.

A live run costs money, and since 28 December 2026 each one needs Kim's yes, with its cap. Give it `--model claude-sonnet-5-6`, never a Fable model, and say what it cost and on which model it ran. A live run refuses to start without `--model` and a cap; so does `scripts/chat-run.mjs`, and `evals/references/render-run.mjs --live`, which has its model fixed to Sonnet 5.6, without a cap. A call is held at the most it can cost, all its output included: about $0.80 on Sonnet 5.6 and $2 on Opus 5.6. More with a long history: about $1 at 100 KB. So a cap of $2 stops a Sonnet run once $1 to $1.20 is spent, and a cap below what one call is held at starts none. Give it `--max-cost USD --spend-log FILE`, and the first run `--start-log` too: no model call starts that could take the total in the file over the amount, and every run given the same file shares it (`evals/spend.mjs`). Keep the log and the run files outside the repository until the last run ends, or the later ones are recorded as `dirty`.
