# Intent

Purpose: Stemma's purpose and its architecture principles, one id each, that every pull request review checks against.

Stemma is an agentic type design editor that runs in the browser. The designer brings intent; the agent and the canvas carry it out through the same operations, so every edit can be explained, undone and replayed.

Each principle is a title and the links to where its text and checks live; read it there. Reviewers check a pull request against these and the settled decisions in [INDEX.md](INDEX.md). A principle changes only with Kim's approval, recorded as a dated entry under Decisions below.

## Principles

- **P-001. One operation kernel.** `src/kernel/`, `src/core/registry.js`; `.claude/rules/asymmetry.md`.
- **P-002. Only operations change geometry.** `.claude/rules/layering.md`; the tiers in [glossary.md](glossary.md).
- **P-003. Every tool has a command line spelling.** `docs/design/app-as-cli.md`; `src/tools/`.
- **P-004. Stable ids, never point indexes.** `.claude/rules/ids.md`; `src/select/`.
- **P-005. The main thread keeps the frame budget; workers do font-wide work.** `.claude/rules/workers.md`; `test/budget.test.js`.
- **P-006. SVG is the live rendering surface.** `src/canvas/`.
- **P-007. Fonts are kept in the browser's private file system.** `docs/design/stemma-project-folder.md`; `src/store/`.
- **P-008. Vocabulary is runtime data.** `docs/design/lexicon-taxonomy-ontology.md`; `src/vocab/`; `.claude/rules/naming.md`.
- **P-009. Kim's settled decisions hold.** The table in [INDEX.md](INDEX.md).
- **P-010. No build step and no unapproved dependency.** `.claude/rules/craft.md`; the `deps` lint check.
- **P-011. Agent behavior is proven by geometry.** `.claude/rules/entry-files.md`; `evals/geometric.json`.
- **P-012. Claims cite dated sources.** `.claude/rules/entry-files.md`.

## Decisions

- **2026-12-30. P-011 is spelled "behavior".** Kim agreed on 30 December to this one word, so that the principles follow the American spelling chosen for what readers see ([the voice guide](voice.md)). The principle is the same, and the check on spelling reads this file from now on.
- **2026-12-28. Stemma is a browser app, and promises no installing and no offline use (Kim).** Kim's words: "Stemma is a browser-app. No installable app is planned or coming.", with the choice to drop the offline promise. The first sentence and P-007 said both, and so did the decision of 11 December 2026 in [bezier-editor-spec.md](design/bezier-editor-spec.md), which this one replaces. The same words are withdrawn from two more decisions of that day, in [glyphs-study.md](design/glyphs-study.md) and [model-gateway.md](design/model-gateway.md), which otherwise stand. The first sentence no longer compares Stemma with another program; it and P-007 come from `src/ui/product.json` ([delivery.md](design/delivery.md)).
- **2026-12-17. Stemma's intent gets one home with ids (Kim's choice of option A in the project chat, 17 December 2026).** The principles were spread over the project description, `AGENTS.md` and the design docs, so a reviewer had no single list to check a pull request against. This file names them with ids and links to where each is written and held, without restating rule text.
