# Handoff

## Stemma design system

Start with the [design system index](design-system/INDEX.md). [Pass 13](https://github.com/kimgranlund/stemma-project/pull/1142) added the handle comparison. The [design system handoff](design-system/HANDOFF.md) explains how to reproduce its measurements.

The [companion drawing review](#companion-drawing-review-for-22-december-2026) follows.

## Companion drawing review for 22 December 2026

**First task — [#890](https://github.com/kimgranlund/stemma-project/issues/890).** Start from current `origin/main` in a fresh clone.
Get the local 6 and G review package and Kim’s completed blind export. If the export is missing, give Kim `Review.html` first.
Keep the key and `Results.html` closed until voting is complete. The study owner has the local `Sonnet construction/handoff.md`.
A clone contains the product and its tests. The study, votes, private references and credentials stay outside Git.

Use Node 24.22 for the recorded PNG checks. See [environment notes](CONTEXT.md#facts) for the macOS temporary directory.

```sh
npm ci
node --test test/companion.test.js
npm run check
```

Expect five passing companion tests at base `ed833167` and a green offline suite. No live model is required.
With the study folder in `STUDY`, run `node "$STUDY/score-packets.mjs"`, `node "$STUDY/score-audit.mjs"`
and `node "$STUDY/morphology.mjs" --controls` from the recorded product revision [#869](https://github.com/kimgranlund/stemma-project/pull/869)
at `dc8c9064`. Keep the sibling study folders together. Expect 96 reconstructed initial requests, 72 attempts
and identical replay masks. The offline audit and five companion tests passed on 22 December.
Avoid rerunning the paid collector. If the package is missing, request it from Kim.

### What to evaluate

1. Check the study ID against the local key, all 24 distinct set IDs, character, available slots and pre-reveal flags.
   Reject a wrong study or a vote for a missing drawing. Use the local report to cross-check the tally.
2. Report choices, ties and rejections for all 24 sets and the 18 complete trios separately.
   Count usability per available, rated candidate. An unanswered rating differs from an explicit choice of none.
3. Compare decisive picks with the fixed contour scores. Inspect the companion sheet, specification and outline
   for each discrepancy. Distinguish a flawed plan from a plan the drawing did not follow.
4. Record aggregate findings in #890. Keep any product change separate. If testing again, control for the extra model call.

Sonnet 5.6 Medium saw 0, 8 and 3 for 6, and C, O and H for G across 12 public families.
The three workflows were image only, current integrated and integrated with a separate construction specification.
Five submissions used excluded anchor labels, one of those also had a single handle, and one more exceeded the width.
Failures scored zero. The extra pass missed the preset improvement threshold. The previous 4 and S review agreed
with contour F1 on just two of seven decisive pairs. The metric alone cannot justify changing the default.

### Product and tracking

- [#862](https://github.com/kimgranlund/stemma-project/pull/862) delivered typed lookup. [#865](https://github.com/kimgranlund/stemma-project/pull/865)
  added English numeral interpretation across chat and CLI. See [the grammar](docs/design/numeral-grammar.md).
  All seven implementation issues closed. Review the [integrated verification on #814](https://github.com/kimgranlund/stemma-project/issues/814#issuecomment-7968433459)
  before closing the tracker. All 48 phrases matched across eight entry points, including the CLI and chat.
- [#869](https://github.com/kimgranlund/stemma-project/pull/869) added **Draw companion** in the Chat attachment row.
  Open a blank glyph, attach other characters, send the draft and inspect the proposal before applying.
  The live browser test covered Apply and Undo on both masters. See [the skill](src/skills/builtin/draw-companion.md)
  and [curve checks](src/agent/companion.js). Construction-first remains a local experiment.
- [#785](https://github.com/kimgranlund/stemma-project/issues/785) tracks the numeral workflow.
  [#793](https://github.com/kimgranlund/stemma-project/issues/793) still needs real measurement accuracy.
  [#797](https://github.com/kimgranlund/stemma-project/issues/797) requires its own frozen 2/3/5 comparison.
  [#836](https://github.com/kimgranlund/stemma-project/issues/836) extends lookup beyond the character inventory.

### Checkout record

The original session verified ownership from its creation records and GitHub heads. Re-establish exclusive responsibility
for both branch and checkout before acting. Skip shared or uncertain checkouts, branches, issues and PRs.
Leave shared main to its maintainer. Paths below are relative to the parent of the primary clone.

| Retained path | Branch | Tip | Local state | Remote record and release condition |
|---|---|---|---|---|
| `stemma-project.wt/companion-drawing` | `codex/companion-drawing` | `36463671` | Clean | #869 merged. Keep for the study audits and editor demo until relocated. |
| `stemma-project.wt/phrase-lookup` | `codex/phrase-lookup` | `d5bbe719` | Clean | #865 merged. Keep until the local English lookup walkthrough is relocated. |
| `stemma-project.wt/numeral-vocabulary` | `codex/numeral-vocabulary` | `d0dfd554` | Two ignored logs | #800 merged. Preserve both logs before reconsidering cleanup. |
| `stemma-project.wt/companion-handoff` | `codex/companion-handoff` | `git rev-parse origin/codex/companion-handoff` | This document only | Based on `ed833167`. Keep until the maintainer lands the PR and the checkout is inactive. |

The three merged topic branches remain local. Their squash commits on main are `dc8c9064`, `feffe68b` and `4c3f76ce`.
No branch was deleted. The primary and all unrelated checkouts were skipped. The local study note holds the detailed record.

Removed 22 inactive linked checkouts with `git worktree remove`. Each recorded tip merged into the actual base parent
reproduced the landed Git tree exactly. There were no local changes or unique ignored files. Each suffix below
identifies both `stemma-project.wt/<suffix>` and `codex/<suffix>`. Numbers identify merged PRs.

- `ornamental-numerals` #786, `numeral-review` #801, `numeral-observations` #806.
- `numeral-collections` #809, `numeral-fonts` #811, `numeral-images` #812.
- `numeral-grammar` #817, `numeral-registry` #825, `numeral-benchmark` #827.
- `numeral-cli` #832, `character-sets` #835, `reference-search` #838.
- `character-requests` #839, `reference-hosts` #840, `reference-benefit` #841.
- `predicate-search` #843, `phrase-suite` #844, `evidence-pages` #845.
- `english-mapper` #847, `sealed-verification` #850, `reference-lookup` #862.
- `style-transfer` at main ancestor `01ef8ba2`.
