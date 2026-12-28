# Where Stemma goes next

Status: spec.
Purpose: The order of work after the issues open on 27 December 2026, and when each part is done.

**The aim:** a designer can take a real typeface from the first drawing to finished font files in Stemma, with the agent doing the repetitive work and every step open to undo.

This page says what comes first among features. Which issue is built next is in [delivery.md](delivery.md), and a fault that loses work goes before anything here. What Stemma is and the principles it holds to are in [INTENT.md](../INTENT.md).

## The order

### 1. Finish a font

Close the gaps in export that send a designer to another tool: WOFF2, TrueType hinting, and variable fonts with PostScript outlines (CFF2). What is missing today is listed where exports are described, in [stemma-project-folder.md](stemma-project-folder.md). How each is built is for its own plan.

**Done when** one real family is exported from Stemma and needs no repair in another tool.

### 2. Draw a whole alphabet from a few letters

The designer draws some letters and sets the system; the agent proposes the rest. It builds on [glyph-creation.md](glyph-creation.md) and [lettering-seeds.md](lettering-seeds.md).

**Done when** Kim would keep most of its letters as a start, judged blind.

### 3. Close the Glyphs gaps met in real work

The study of 15 December 2026, [glyphs-parity.md](glyphs-parity.md), named 27 likely gaps from a text search. Check the list again, since much of it has been built, and build only what is missed in use. Smart layers on the canvas are a likely first ([smart-components.md](smart-components.md)); that is not one of the 27.

**Done when** each gap left on the list is built, or dropped with a line that says why; what "Not now" names is dropped for now.

### 4. Stay quick with large fonts

First an edit in a font of 3,000 glyphs (#991), then opening very large projects. A cache that reopens them in about half the time is built and set aside (#498; its last part is pull request #619, closed, on the branch `claude/reopen-cache-wired`).

**Done when** #991 is, and a very large project opens in a time Kim agrees to. The size and the time are not set yet.

## Not now

Editing quadratic curves (SD2 in [INDEX.md](../INDEX.md)), colour lettering beyond what is built ([color-fonts.md](color-fonts.md) is a plan), and a hosted service.

## Decisions

- **2026-12-27. Finishing a font comes first (Kim).** Kim was shown this order as a draft, with finishing a font first as the recommended choice and the alphabet first as the other, and answered "go with your recommendations". The same answer closed #619, as recommended there: its cache takes as much room again as the project's sources, and its branch is kept until Kim works on a font of that size. Added by the lead session and not shown to Kim: the "done when" of steps 3 and 4, and that a fault that loses work goes first.
