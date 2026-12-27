# Triage: what opening a font found, kept and mended

Status: spec.
Purpose: List what opening a font found, also after a save, keep the text a save would replace, and give a model the steps that mend it.

Asked for by Kim on 22 December 2026 (#872): a general set of command line triage functions, and a function that lets a model fix a problem without destroying the source file.

## In short

- **Keep.** Before a save writes over a file and loses something that was in it, it keeps the original in the project's `originals/` folder, with a record of the problems. Git ignores that folder.
- **List.** `triage` lists the problems of this open and of the kept records. It changes nothing.
- **Mend.** `triage <id>` offers ordinary `edit` steps, which the caller runs. Undo, proposals and the caller policy work as they do now. There is no new operation, and no second way to write a font.

## What happens today

Tried on 22 December 2026. The rows marked B were run with the `stemma` binary on a folder; the others through the store and the session, on fonts in memory.

| Case | The open says | After one save with no edit |
|---|---|---|
| A number that cannot be read (B) | 1 problem | The old text is in no file. The next open says nothing. |
| The same, with a checkpoint made first | 1 problem | The same: a checkpoint saves first, and holds the font as read. |
| A listed `.glif` is missing (B) | 1 problem | The glyph leaves `contents.plist`. |
| That file put back after the save (B) | nothing | The next save deletes it. |
| `proof/samples.json` is not JSON | 1 problem | It is written over. |
| An MCP client proposes an edit, then saves | not told | The edit waits for review, but the old number is written over at once. |
| Settings that are not JSON (B) | the open is refused, and the message does not name the file | Nothing is written. |

A save also drops things that no open reports (found by Fable's review of this plan, 22 December 2026, with the binary): comments in a `.glif`, in the plists and in the designspace, and attributes that Stemma does not know. The [UFO guidelines](https://unifiedfontobject.org/guidelines/) (read 22 December 2026) say that a tool in the native format "must not remove data from a UFO or any of a UFO's files without informing the user".

Two faults are mended first, apart from this plan: the deleted file, and number readers that take `1OO` in a plist for 1 and a code point `00G1` for U+0000.

## What triage lists

Three sources, joined by problem id and by glyph, master and `at`:

- **This open's report:** exact, but gone in the next session.
- **The kept records:** what earlier opens found.
- **A read of the files without a session,** `stemma triage PATH`, for a font that will not open. It names every file that cannot be read, not only the first.

`triage` is a command of its own. `check` judges the drawing as it is now, and CI fails on its warnings under `--strict`; old reading problems there would fail builds for another reason. `help` and `man` print documentation, and `find` returns parts of glyphs. From `landmarks` it takes the way of offering a `repair` step.

The list has what is open first, then what is not known, kept, mended and settled, and is cut at 20 lines with a count of the rest and the line that shows them. Each place has a state:

- **Open:** it has a value to mend, and still holds the one the open used.
- **Mended:** it now holds another value, and what it is on is otherwise as it was read. Worked out on each run.
- **Not known:** what it was on was changed since, so it may be mended. It is listed, and has no step (decision of 26 December 2026).
- **Settled:** the designer said that the value is right after all, with `triage settle <id>`; `triage reopen <id>` takes that back. Only the designer may settle, never the agent, an MCP client or CI, or a model could wave its own problems away. Where a settle is written, which problems can have one and when it goes stale are in `docs/design/originals.md`, "The folder".
- **Listed only:** no save loses it, such as masters whose nodes differ or a refused proposal. One line for each kind, after the rest; it is never open.
- **Kept:** nothing in Stemma can mend it, such as a dropped comment. It is listed with the path of the original and is never open.

`triage --strict` fails on open places, and when the list is known not to be complete. Records are not in git, so in CI and in a fresh checkout it sees only what that open finds: a bad value that was already saved over is not seen there.

## How a problem is named

A line of the opening report stays as it is, and the save's notice still counts lines (decision of 22 December 2026 in `docs/design/stemma-project-folder.md`). A line now carries **places,** and each place has an id: a glyph with five bad numbers is one line with five places. `triage` lists places.

- **Fields:** `kind`, `file` (from the project's root), `at`, the text that was there and the value used. The record holds the stable ids of the glyph, the master, and the point, anchor or component, never their names, so that a rename does not break it. Names are looked up when the list is shown.
- **`at`** says where in the file as it was read: the attribute or key, and the element it is on, by its id when the file gives one and otherwise by its place in that file. So two components of one base differ.

| Problem | `file` | `at` |
|---|---|---|
| A bad number, code point or lib entry in a glyph | the `.glif` | the element and its attribute or key |
| A bad number in font info, kerning, the groups or the UFO's lib | that plist | the key; for kerning, both sides |
| A plist of another type than the format has, such as a list for a dictionary, or an entry of one | that plist | none for all of it; the key, for kerning both sides, or a layer's row by its number |
| A bad number in the designspace: an axis's limit, map or values, the place of a master, a layer or an instance, a rule's limit; the default master a save named, where the places do not have it at the default | the designspace | the way to the element, by names and by its number where there are more of that name, then the attribute |
| A listed file is missing | the `.glif` | the glyph that lists it |
| A file is not listed | the `.glif` | none |
| Two glyphs share an id | the `.glif` of the glyph that got a new one | the glyph id key |
| A glyph had no id | its `.glif` | the glyph id key |
| One file is listed for two glyphs | the `contents.plist`, one place for each that lists it so | the glyph that gets a copy |
| Masters differ in units per em, or one has none a font can use | the `fontinfo.plist` of each master whose value changes | the key |
| A UFO of another format | its `metainfo.plist` | the key |
| Point ids or counts that differ between masters, or smart layers that do not match | the `.glif` in each master that differs from the first one, one place for each, so mending one leaves the others' ids | the kind of difference and the glyph |
| Export names that clash, or that no disk can hold | the designspace | the targets that clash, or the instance |
| Settings, samples, a skill, a proposal, a reference or the manifest | that file | the key, and for a skill the tag, tool or operation; none when it is not JSON or the app gives only a sentence |
| What a Glyphs file or a compiled font leaves out or changes | the name of the file that was brought in | what was left out or changed |
| A designspace's source whose layer is not read | the designspace | the way to the source, then `layer` |
| Content that a save drops and no reader reports | the file | none: one for each file |

- **The id** is a SHA-256 of kind, file, `at` and the old text. It is made when a problem is listed or recorded, never while a font opens, since the digest is asynchronous and an open must stay fast. It is stored whole, and a saved script holds it whole. It is shown as `x` and the shortest beginning that is unique in the list, eight digits or more; a command takes any beginning that is unique. Its maker and its parser are in `src/core/`, as for every other id.

## Keeping the original

A save compares each file the first time it replaces or removes it after an open. A file that loses something is kept in `originals/`, with a record of what was lost. What counts as a loss, where in the save this happens, what the record holds and how the folder is emptied are in `docs/design/originals.md`. An import writes a record too (for UFOs only when something was lost or changed), but no copy, since the person's own file is untouched.

## What a repair is

Existing operations through `edit`. A new operation would change the `edit` tool's list of operations, and so what the model sees. The text of a source file is edited only for a font that will not open; Stemma's part there is to name the file.

| Problem | Step | Who decides |
|---|---|---|
| Coordinate, width, scale, anchor, code point, kerning | `moveNodes` by the difference from the font as it is now, `setWidth`, `setComponentTransform` (refused for a bound component), `setAnchor`, `setUnicodes`, `setKerningPair` | The model when the old text or a checkpoint shows the value (`1OO` is 100), otherwise the designer |
| Font info, a lib entry, an advance height | An operation where there is one, otherwise the file | The designer |
| A glyph's file is missing | Before a save, put it back and open again. After one, `restoreGlyphs` from a checkpoint or from the file the person found. `triage` builds the step when it is asked, since it holds every master's layer and goes stale | The model when there is a source, otherwise it is drawn again |
| An axis limit or a master's place in the designspace | `setAxis` for the limit, the file for the place | The designer |
| A repeated glyph id | Mended on reading; a link may mean the wrong glyph | The designer |
| Point ids that differ between masters | `renamePoints`, which always proposes | The designer |
| Other counts of points or paths | Drawn again | The designer |
| Settings that are not JSON | The file. Defaults could loosen the review threshold | The designer |
| Parts of a Glyphs or compiled font that are not read | None. Keep the source | Nobody |

**When nothing shows the right value, the model asks the designer.** This works wherever Stemma runs, the app included. `triage <id>` then gives a question in place of a step: the place, the old text, the value used, and the values of the other masters to compare with. In the app the chat puts it with its `ask` tool, and the answer becomes the edit. An MCP client and the shell get the same question as text. CI only lists the problem.

The agent edits or proposes as settled decision SD3 says, and an MCP client always proposes. Undo gives back the font as read, never the bad text, which stays in the record; `triage <id>` prints the path of the kept file. Tried in memory: `moveNodes` set the point in one master and left the other alone, `restoreGlyphs` put a glyph back from its original `.glif`, and undo took each back.

## Doors

| Door | List | Mend | What the chat's model sees |
|---|---|---|---|
| Shell and the app's command box | the `triage` command | `edit` | unchanged |
| CI | `triage --strict` | refused, as now | unchanged |
| MCP | with step 6: through `command` once #875 brings it, or a read-only extra tool, as `picture` is | `edit`, as a proposal | unchanged |
| The chat's model | the `triage` command, through its `command` tool | `edit` | unchanged (decision of 26 December 2026) |

## Example

Run on 26 December 2026 on the sample font, with the x of a point written as `8O`.

```
$ stemma Test.stemma -e triage
{ "problems": 1, "open": 1, "places": [{ "id": "x5d5be6aa", "state": "open", "what": "the x of n/Light/n2", "was": "8O", "used": 0, "saved": false }], … }

$ stemma Test.stemma -e 'triage x5d5be6aa'
{ …, "suggests": 80, "because": "reading the letter O as zero",
  "run": "edit [{\"op\":\"moveNodes\",\"glyph\":\"n\",\"master\":\"Light\",\"args\":{\"ids\":[\"n2\"],\"dx\":80,\"dy\":0,\"keepHandles\":false}}] -- Set the x of n/Light/n2 to 80" }
```

## Build order

1. **Problems get places and ids** (Deep: `src/core/` and every reader). Nothing changes for a person: the report's lines and the save's count stay. If the shared-path warning fires, the id's code in `src/core/` goes first in a PR of its own. Tests: every maker of a problem in the table gives its places, two components of one base differ, ids are equal across two opens, 131,070 places have as many ids, and an open is no slower.
2. **Keep what a save would lose** (Deep: a format). Its plan, with its own PRs and tests, is `docs/design/originals.md`.
3. **`triage`, `triage <id>`, `triage settle`, `triage reopen` and `triage empty`** (Standard, and `empty` Deep, since it deletes a person's files), in three pull requests: the two that read, then `settle` and `reopen`, then `empty`. The decision of 26 December 2026 settles what happens to a point id that a later edit gave to another point, in an older record. `ask` takes two to six choices, so `triage <id>` gives the values to choose from. Tests: the list before and after a save, after a rename and after a mend; the agent and an MCP client may not settle; the model view's hashes are unchanged. Evals: open a broken font, run the offered step, then check the point's position, the other master and undo; `evals/run.mjs` needs a way to start from a broken font. The new words go in the glossary.
4. **`stemma triage PATH`** for a font that will not open (Standard). Built (`bin/triage.mjs`); the decision of 23 December 2026 says what it does. Tests: every bad file is named, and the folder is unchanged byte for byte.
5. **The chat** (#875). The chat's model runs `triage` like every other command, from the first pull request of step 3 on: a new command changes nothing of what the model is shown, so there is no paid run (decision of 26 December 2026). Evals: a clear value is mended, an unclear one is asked about and not guessed.
6. **MCP** (Standard). It may need no tool of its own once #875's reaches it. Tests: list, propose, save, open again, and an eval case as the MCP caller; the model view's hashes are unchanged.

## Decisions

- **2026-12-27. `triage empty` (step 3, third pull request, #872; Lane: deep).** How the files go is in `docs/design/originals.md`.
  - *Two lines.* `triage empty` changes nothing and tells how many records and files would go; how many places that are open or not known would be on no list any more; how many settles are forgotten; how many records cannot be read, whose files then stay; and how many kept files no record names, which stay as well. `triage empty --permanently` empties only what was told last in this open. When anything of it is another by then, it tells again and empties nothing. With nothing told to go, it writes nothing.
  - *A linked folder is looked at for the telling too.* A record that a list names and that only the folder still has is counted, and said to go from there for good. One that only the folder has and no list names was never told of, so it stays, with its files. When the folder cannot be looked at, the telling says so.
  - *A place that this open found* is counted only once a save has landed. Before that the next save makes a record of it.
  - *Whose step.* The person's, as `storage free` is. The agent and an MCP client are told what to ask for, and CI is refused. It never runs again from a saved script. `triage settle`, `reopen` and `empty` are no stage of a pipeline, since a pipeline would run them on a replay; `triage` that lists still is one, and so its effect in the command table stays `read`.
  - *In the binary* each run is a new open, so the two lines go into one run, and the telling gives it.
  - *When it cannot finish,* it says what went, what is still there and why, and the two lines try again. `triage` says it as well when emptied records are still in the project's own copy; of ones that only a linked folder has, `triage empty` tells. A linked folder that cannot be reached holds back the browser's files too, until the next sync.
  - *A place whose record was emptied* while its person settled it is refused with that reason. One whose record is only gone gets a new record, as before.
  - *Two rare cases of "mended" that stay.* A place that is mended, drawn on, and mended back by hand can read mended with no word on it. A memory whose record was emptied goes with it, and its place is on no list. *`save --as`* begins a project with no originals, so its list is what this open found.
- **2026-12-27. `triage --strict` fails too when the list is known not to be complete, and says why (Kim, #872).** This changes "`--strict` exits as `check --strict` does, with places that are open" in the entry below. A list that is short could have an open place that nobody sees, and a check that passes there says more than it knows. It is short in two cases, which `triage` now gives as `incomplete` and no longer among its notes: a record counts places past the 5,000 it lists, and a record in `originals/` cannot be read. The error names each, after the open ones when there are any, and the files that cannot be read. The way out is the version of Stemma that wrote the record, where that is the reason; otherwise a person's `triage empty`, once what is listed has been seen to. That one takes every record and kept file, so the error says that it tells first and removes nothing yet. A place that is not known still does not fail it, nor does an emptied record that is still in the folder. A record that only a linked folder has is not looked at, as the entry of 26 December says. The open that wrote a record of more than 5,000 places fails too, though its own list is whole: it is rare, and it fails the safe way. In CI, where records are not in git, nothing changes: that open's own list is whole.
- **2026-12-27. `triage settle`, `triage reopen` and `triage --strict`, and a save remembers what was mended (step 3, second pull request, #872; Lane: deep).**
  - *Settle and reopen* take one id, or any beginning of it that is unique, and are the person's step, as `storage free` is. The agent, an MCP client and a page tool are refused and told what to ask the person to run; CI is refused by its own list of what it may not do. The shell counts as the person, so a coding agent that runs the binary can settle, as it can run `storage free`. Neither line goes into a saved script. A place can be settled when it is open or not known, and reopened when it is settled or remembered as mended. What is never open, such as a dropped comment, is refused, and so is a place this open found with no old text, such as a missing file: save first (`docs/design/originals.md`).
  - *Remembered as mended (Kim, 26 December 2026).* When a save lands, each number on a drawing that is mended in the font it wrote is remembered, with the value it has. So is one that a `triage` in this open saw mended and that holds that value still, though its contour was drawn on since. Only a point, an anchor and a component need it: nothing else becomes not known by drawing. One in an intermediate layer, or in a smart layer without an id, never reads mended from a record (the entry below), so of those only what this open found is remembered, and from then on it reads mended while it holds its value.
  - *One rule for how long a word counts.* A place settled while it was open is settled as `originals.md` says: until its text or the value used is another. A word on a place that was **not** open, a memory or a settle of one that was not known, is about the value it had then. It counts only while the place holds that value and does not read open, and, for a place this open found, only if it was said in this open. Then an undo, a restore, a file put back by git or a contour moved after either brings the place back to the list. Some places have no one number to hold. Their value is a SHA-256 of the smallest part of the font that the place is about, as it was when the word was said: a master's own place on every axis with those of its intermediate layers, since a record does not say which of them it means; the axes for an axis; the zones and the blues for the blue values, since a save writes those from the zones; the whole value of that font info key; the settings of that glyph and layer; and where no smaller part can be named, all that the place is compared on. So Bold put at 700 by hand and settled is off the list, and on it again when Bold is anywhere else, whatever else in the designspace changed before or since; and a kerning pair does not bring back a settled `postscriptBlueValues`. What is gone, a point, a glyph, a layer or a master, has the value null, and its word counts only while it is gone.
  - *What that costs:* when the mended point is itself moved later, its place is not known again, and the person settles it. Drawing elsewhere on the contour does not bring it back. To tell such a move from an undo and a move would take a watch over every step, which is not worth it before somebody asks. A place that is not known only because of other drawing, and still holds the value used, is settled with that value; undo that drawing and it reads open, so it is listed again.
  - *How it is written.* In a record's `settled`. A settle of an open place and a reopen are as the format has them, `{ id, t, settled }`. A word on a place that was not open is `{ id, t, settled: false, as, value }`, with `as` either `settled` or `mended`, and `value` always there, null only for what is gone. So the two kinds of settle cannot be taken for each other, and an older version, which knows no `as`, reads both words as not settled and does not carry them into the next record. That is the safe way round: it lists too much.
  - *Where.* In the newest record that lists the place with the same value used; for a settle with no such record, in a new one that lists that place alone and names no file. This is narrower than "the newest record" in `originals.md`: what a record says apart from its settles is what two copies compare, so no place can be added to one. A place that no record lists, past its 5,000, is not remembered.
  - *Which word counts.* For a place with an old text, the last one in any record that lists it with the same value used, since one copy can save while another settles. For a place with none, only the newest record that lists it, as now: an older settle would hide a new fault. A person's word goes before a memory, whichever is later, in the list and in a join, so a reopen holds, and a save remembers nothing about a place whose last word is a reopen. A person's settle that no longer counts, since the value is another, says nothing, and a memory that does count is heard; a reopen always stands. Times are compared as times, and a new word is always later than the one it replaces. A record keeps one word for each id: a memory is written only where no word of a person's still stands, and a join keeps the person's. The words of an emptied record go with it. A record of another shape is passed over and counted, as in the list; but when the newest one is of another shape no word is written, since that version may have said another: `triage settle` and `triage reopen` are refused and say so, and a save remembers nothing.
  - *How it is stored.* One method of the store, under the project's lock, reads the record again, changes that id alone and writes it under another name first. The font, the undo steps and the save state stay as they are. A linked folder, the binary's among them, gets the word at once by the join of `originals/`; if that fails, the answer says so. A save writes its memories before its own join. It judges the font it sent, for the project it saved, and drops them if another project was opened meanwhile.
  - *What it leaves:* mend, `triage`, undo, and then move the whole contour by exactly what the mend changed: the place holds the value it was seen with, so a save remembers it. A place mended and drawn on before any save or `triage` is not known, and so is one of a record that is mended and saved in an open that ran no `triage`, once its contour is drawn on. A stop between the save and its memories loses those alone. An older version that joins two copies keeps the later word for one id, so there a memory can take the place of a person's word; the place is then listed again, or reads mended while it holds the value it was seen with.
  - *`--strict`* (changed later that day, the entry above) exits as `check --strict` does, with places that are open. One that is not known does not fail it: nobody can mend it in CI, and it needs a person's look. The answer gives both counts.
  - *Also here:* a record's kerning pair no longer names `setKerningPair`, since it has no step. A kerning row that held something else than pairs is open while the glyph has no pairs, and otherwise not known, never mended.
  - *Cost.* A save asks only when this open found something on a drawing or a `triage` of this open read a record that lists some. It judges at most the 5,000 places a record can list, after the save has landed. At 5,000 places in 3,000 glyphs, the most there can be, it takes about 110 ms on the Mac it was built on, nearly all of it for the ids; the plan said under 100. A test holds the time to grow with the places and not with their square.
  - *With the build:* the settling rules and the record's format in `originals.md` and "nothing is changed by it" in the glossary are changed to say this.
  - *Check:* a test file of its own, on the real store:
    - each door, `--ci` by name, and a saved script;
    - settle and reopen of an open, a not known and a missing place, each through a save, an open again, undo, a restore, and the bad file put back, also in one session;
    - mend, `triage`, undo, move the contour, save: not remembered; mend, save, draw elsewhere, open again: mended; reopen, then save: still open to the list;
    - a master's place, font info of several values, a glyph's settings and a gone point, each settled while not known: listed again when the mend is undone, also with an earlier change still standing (an axis to 800, Bold to 700, settle, one undo), in the same open and in a record's after a save; and still settled after a change elsewhere;
    - a point in an intermediate layer remembered, then opened again: mended;
    - a missing file settled, missing again and saved: open;
    - two copies joined in both orders with a settle, a reopen and a memory; two tabs; an edit and another open while a save runs; an emptied record, and one of another shape;
    - a record as the version before this wrote it, and this one's read, carried and joined by the rules of that version;
    - the binary: settle, exit, open again.
- **2026-12-26. A place says it is mended, and offers a step, only while the contour it is on is otherwise as it was read (step 3, #872).** An id does not show that a point is the same one. A deleted point's id can go to a new one after the next open, `renamePoints` can swap two, a restore can bring back others, and another tool can write the glyph again without any. Each was tried in the plan's review, which also found that an id with the point's type and other coordinate is not enough.
  - *One rule for every place on a drawing.* What was read is compared with what is there now: for a place this open found, the glyph as the open read it, which the file service holds; for a record's, the kept original, read again from `originals/`. The contour with that point must have the same points in the same order, by id, type and both coordinates. An anchor must have the same name and other coordinate, a component the same base and other values. A value that has a place of its own is left out of the comparison, so mending one does not hide the next.
  - *It matches, and the value is the one the open used:* **open,** with a step where the old text or a checkpoint shows the value. *It matches, with another value:* **mended.** *It does not match,* or there is nothing to compare with: **not known.** It is listed after the open ones, as "may be mended, or another point now", with the old text, the value used and the path of the original, and has no step.
  - *The cost of this is accepted:* once the contour was drawn on, its places are not known until the designer settles them. A loss that is listed too long is better than one that leaves the list unseen, or a step for a sound point.
  - *Which glyph and master:* each by its id, so a renamed one is found.
  - *Which layer:* named exactly, never found by likeness, since `addSmartLayer` copies the master's and two layers can be alike. The folder of the place's file says whether it is the master's own layer. If it is not: for a place this open found, the layer that was read from that folder, followed by its own id in the session; for a record's place in a smart layer, the `smartId` in the kept original, since those folders are renumbered at a save. A record's place in an intermediate layer, or in a smart one whose file held no `smartId`, has no such name, and a new layer can take an old one's folder. So it is open while the layer in that folder matches with the value the open used, and otherwise not known, never mended. A layer that is gone is not known. A step names the layer it is for, such as `Light~s1`.
  - *A place on no drawing,* such as a width, a kerning pair or font info, goes by its glyph, master, layer and key, with the layer named as above. It is open while it holds the value the open used, and mended when it holds another, except where the line above says never.
  - *A glyph or a master that is gone* is not known too, since another tool can drop the ids that name them.
  - *One place in both lists* is this open's. The two are joined by glyph, master and `at` as well as by id, since a renamed glyph has another file and so another id.
  - *A record with no kept file,* such as an import's, gives nothing to compare with after the session that brought the font in, so its places on drawings, and any in a layer that is not a master's own, are not known from then on: the person has the file. This is meant.
  - *The other masters' values* are given only where their contour has the same ids and types in the same order.
  - *With `settle`:* a place that is not known can be settled like an open one, and one that a run has seen mended could be recorded as such, so that it does not come back when its contour is drawn on. Both are decided there. So is whether one that is not known fails `--strict`.
- **2026-12-26. `triage` is a call on the project's file service, beside `checkpoints`, and the chat gets it without a paid run.** The service holds what the open found and can read `originals/` in the store. Which places are open is worked out from the font when the command runs, and nothing is kept. Tried with the command's word and summary alone: the hashes of `evals/modelView.mjs` stay as they are, since the chat's `command` tool names no command. `describe("commands")` lists it for whoever asks. Without a project's files, as in a session made in a test, the command says so.
  - *Not in the first pull request:* `settle`, `reopen`, `empty` and `--strict`, which would fail for a value that is right as long as nobody can settle it. The list already reads a record's settles, since a copy made by a later version can hold some.
  - *What it does not read:* a record that `emptied.json` names or that has another shape is passed over, and it says how many could not be read. Places past a record's 5,000 are given as a count. A record that only the linked folder has is seen after the next sync.
  - *Another project opened meanwhile:* an answer for the project before is refused, not given.
  - *Cost.* The state of every place is worked out before the list is cut, since what is open comes first, so each original that a record's drawing needs is read, once. Measured in Node on 26 December 2026, on 3,000 glyphs with 120,000 bad numbers: 1.1 to 1.3 s in the session that opened them, most of it the ids, and 0.08 s from the record, which holds 5,000.
  - *What the reader now says:* which layer of the font a smart or intermediate layer's place is on. Only the session that opened the font holds that, and a record leaves it out, so its format is as it was.
  - *Two cases the rule leaves:* a layer deleted and another added in one session can have the same id, so a place can follow it to the new one and read mended; the old one was deleted on purpose. And a smart layer whose file was missing has no name, so it is open while the glyph has the smart layers it was read with, and otherwise not known.
  - *Names that are not ids* (found by the review of the first pull request). The kerning file names its glyphs, so this open's kerning follows them by id to the names they have now. A name that no glyph had is not that of a glyph read under another one. A record does not say which glyphs those were: its pair is open while it holds nothing, has no step, and is never called mended. A treatment that was left out is open while the layer's treatments are as read, and otherwise not known, since the next one attached gets its id. A missing glyph that no master draws is mended only by a glyph that was not there at the open.
  - *A step comes from the old text only,* when letters that look like digits, a dash for a minus or a decimal comma are all that keep it from being a number. A comma before three digits can mean two numbers, so it is asked. A value from a checkpoint comes with a later pull request; until then the question gives the other masters' values.
  - *MCP* has no `command` tool yet, so it gets `triage` with step 6.
  - *The free eval cases* show that a clear value gets its step and an unclear one gets a question. Whether the model then asks is not tested without a paid run.
- **2026-12-23. `stemma triage PATH` names every file that keeps a font from opening, in one run, and writes nothing (step 4, #872, #966).** It takes whatever the binary's folder or `--from` can be.
  - **The open itself is asked first,** in memory. When it works, the font opens, and what it reports is listed. When it does not, the same readers go over the files again and past each fault (`src/store/fileFaults.js`). Only triage asks for that, so an open refuses what it refused: on 24 December 2026, 1,114 fonts, damaged and whole, were opened with the base and with this, with the same refusals and the same reports. One thing opens now that was refused: a UFO given by itself whose name holds `"` or text such as `&amp;`.
  - **A UFO that is there and not read is not called missing.** The open reads the UFOs in the designspace's folder only, and by the exact letters of a name. Triage says which of the two it is, and what to do. A UFO is there when its `metainfo.plist` is, whatever the folder is called. The same goes for a UFO behind a link or in a folder called `cache`. It looks at nothing outside the folder it was given.
  - **Where `stemma.json` or the designspace is at fault,** one made from the files that are there stands in, so that the UFOs are still read. Then a UFO that the designspace does not list can be named too, and the answer says so; a master is called by its UFO's own style name or folder, since its name in the designspace is not known. A `contents.plist` at fault counts as listing every `.glif` beside it.
  - **One fault a file.** A parser stops at a file's first fault, so a second one shows after that is mended. A `.glyphs` file, a compiled font and a zip that cannot be unpacked are one file each, so there it is one fault at a time. The answer says both.
  - **Problems the open would only report** come apart, after what stops it. When a file could not be read, only those that one file shows by itself are listed, since a comparison of files can then be wrong. Skills, proposals, samples and references are looked at only when the font opens.
  - **Two things no open says** are listed as well, since a font can look sound without them: links, and folders where a file belongs, which are not read; and text that is not UTF-8, whose letters are misread.
  - **Exit status:** 0 when the font opens, with problems or without; 1 when a file stops it; 2 for a path that is no font, or a flag that does not belong. `--ci` is taken and changes nothing, since triage never writes. `--json` prints one object.
  - **An open that stops at a file names it (#966).** Before, only a `.glif` was named. The glyph is named too where a Glyphs file has a node that cannot be read.
  - Reading a file can change the time it was last read, where the disk keeps that. No other time changes.
- **2026-12-22. Stemma gets triage commands, and a way for a model to fix a problem without destroying the source file (Kim, #872).**
- **2026-12-22. Originals live in a folder of the project that git ignores (Kim's choice, #872).** Kim sees them as files of the project and not of the app. The other choice was the project's history, which git commits. The cost is that a fresh checkout has none.
- **2026-12-22. A save keeps the original whenever opening changed or left something out (Kim's choice, #872).** The other choices were only when a repair runs, which is often too late, and every file a save rewrites. Fable's review then showed that comments and unknown data are left out without a word, so they count. Changed layout does not: keeping every file a save rewrites is what Kim turned down.
- **2026-12-22. When nothing shows the right value, the model asks, also in the running app (Kim's choice, #872).** The other choices were to propose every repair, or to guess and say so.
- **2026-12-22. The chat gets this now and not after the other doors, by being able to run every command (Kim's choice, #872, #875).** Kim wants the chat on a par with any other harness.
- **2026-12-22. A problem has places, and a place has an id (step 1, #872).** Every maker of a problem gives them, from the open on, with the ids of the glyph, the master and the point, anchor or component. The id's maker and parser are in `src/core/problemIds.js`; an open makes none.
  - What an open answers does not show places. They are on each problem, where JSON, a copy and a comparison do not see them, so no line, count or command output changed. This was compared with the base on every kind of problem, from the app, the binary, its JSON, MCP and a folder read again, and for folders, Glyphs files and a compiled font.
  - A difference between masters is one place for each master that differs from the first. The first differing master alone, as this doc had it, would have given a new id when that one was mended.
  - An element without an id in its file goes by its place in the file. A save gives it an id, so a place found again after a save can have another id.
  - Two complaints about one key of a skill, such as its name, have one id between them. Two about its tags or tools each name the tag or tool. A bad number, or a missing glyph id, in a file that one master lists for two glyphs is one fault with one id too. A skill that is taken with a tag dropped is `left-out` or `changed`, not `refused`.
  - The old text is the file's own, also when it is empty or only spaces, though the line says "empty". A Glyphs file's widths and coordinates are the exception: they are read from the `.glif` it was converted to. So is a list or a dictionary where the units per em belong: it is kept as XML in Stemma's own layout.
  - The ids of a difference between masters change when the designspace's sources are reordered, since the first one is what the others are compared with.
  - A renamed glyph gets another file at the next save, and so another id. Step 3 therefore matches a recorded place on its glyph and master, not on its id alone.
  - The copy of the report that crosses to the page costs about 50 ms and 27 MB at 48,000 places (measured in Fable's review).
  - On 3,000 glyphs in two masters, an open with nothing wrong took as long as before and held as much. With 48,000 bad numbers it took about a tenth longer, and each place took about 250 bytes.
- **2026-12-22. A folder of originals that is deleted on disk is written again at the next sync, and only `triage empty` removes it.** An emptying leaves a list of what went, so another copy does not bring it back. This doc had asked that a folder emptied in a linked copy stays empty. But `git clean -dX` and a fresh clone leave it out without anybody meaning it (`docs/design/originals.md`).
