# Releases

What each version of Stemma brought, in a designer's words, the newest first. When a release is made and what its notes hold is in [delivery.md](design/delivery.md); the version itself is in `src/core/version.js` and `package.json`.

## 0.5.1, 30 December 2026

One fault is mended, and it is a reason to use this version: a `.stemma.zip` or a `.stemma` folder made by hand could reach another project in the same browser when you opened it or saved after. No such file is known, and Stemma never writes one. The public page already has the mend.

### Mended

- **What the files of a project say reaches no other project** (#1322). A file made by hand could move or remove another project's files, take its folder at the next save, or run a script in the page. Every version up to 0.5.0 has this fault, so with an earlier one, open a `.stemma.zip` or a `.stemma` folder only from somebody you trust. Now:
  - A note of a save that was cut short that names a file outside its own project is refused. The project does not open, nothing is changed, and Stemma says why.
  - A save goes to the folder the project was opened from, or to a new one.
  - A saved proposal with text for a glyph's width, height, coordinate, component's transform, code point or color label does not open. It is named, and its file stays.

  As before, a `.stemma.zip` of a project that is here takes its place, and the one here goes to the trash.

### What else is different

- A project whose id is not in Stemma's own form gets a new id. In a folder on disk, the new id is written in its `stemma.json` with the next save.
- A project that an earlier version kept in the browser under such an id stays where it is, and can be deleted now, if the id has only the letters a to z, digits, `_`, spaces, `.` and `-` and begins with a letter, a digit or `_`. With any other id it opens, but its next save makes a second project, and the old one stays in the list and cannot be deleted there.
- A `restoreGlyphs` step in a script, or from an MCP client, is refused where it has text for one of the glyph's numbers named above.

### Known to be wrong

What 0.5.0 lists still holds. Also:

- A `restoreProject` step made by hand, alone or in a saved proposal, can still put a word in the place of a kerning value or a zone, or change what a master keeps of its UFO without a check (#1324).
- The page does not yet tell the browser to run its own scripts alone, which would be a second guard (#1323).

### Not tried

As before. Zips made by hand were opened in the editor, built as for the public page, in Chromium and in the engine of Safari, but not in Firefox or in a released Safari, and no such folder was opened in a browser.

## 0.5.0, 30 December 2026

Ask the chat for a whole alphabet and it gets there in steps. And Stemma now speaks with one voice, in the app, in the chat and on its pages.

### New

- **A long request in the chat goes in steps.** "Make the full typeface" was cut off in the middle, and nothing was kept. Now an answer that gets too long is asked for again in smaller parts, and what is drawn stays in the font. After 20 calls the chat waits, and **Continue** goes on from a summary of what is done (#1290).
- **The agent speaks plainly, at your level.** It explains a term to someone new to type design and uses the trade's words with someone who knows them. It says what happened and what to do next, and offers a bug report where Stemma is at fault. A large job comes in finished parts (#1313).
- **A request that ends early says so in a line:** what is in the font, what waits for your answer, and what to do (#1307).
- **The public page's chat has 1,000 calls a day,** for all visitors together. Once they are used up it says when it is back, and so it does when the month's limit is reached (#1301, #1309). In 0.4.1 it said only "The model could not answer."
- **A shorter README,** and the reference in pages of its own (#1305).
- **What the agent suggests is called a proposal** everywhere, and the tab that lists them is **Proposals** (#1315).
- **The editor's numbers and commands are set in Paper Mono,** which comes with Stemma. Until now only a computer with the face installed showed it (#1317).

### Mended

- **A replayed script keeps to the proposals it was saved with.** After an export, a skill or a restore that waited for you, a replay could accept another proposal than the one you did, and said nothing (#1296).
- **A command that was refused stays refused in a replay.** An MCP client's accept that Stemma had refused could go through when the script was replayed (#1281).
- **A kerning row, a group, an axis or a master with a name such as `constructor` or `__proto__` is kept** when a font is opened, edited and saved. It was lost, or written in the wrong place (#1277). What an earlier version lost does not come back by itself: if you opened the font from a file of your own, open that file again. A glyph called `__proto__` cannot be in a font here: it is left out and named, and its file stays.
- **Enter that confirms a word in Japanese, Chinese or Korean no longer sends the message.** Tried with an imitated key in Chromium, not yet with a real input method (#1311).
- **An argument is given whole or in parts, not both.** A line such as `ids=n2,h5 ids.length=1` ran and did something else than it said. It is refused now (#1277).

### What else is different

- What people read is in American spelling: color, center, license. The design guide too.
- Where the drawing area is narrower than about 300 px, in a small window or a split, a master's name of six letters such as Medium ends in an ellipsis in the tool bar. The tooltip has it whole (#1317).
- **An earlier version does not read** a saved script that worked on a font with a name such as `constructor` in it, or that holds an export, a skill or a restore that waited.
- **An older saved script can stop where it went on before:** at a proposal whose number is in doubt, at an argument given twice, and in a font with such a name. It says why, and in most cases which line to change.
- A proposal that an earlier version saved in a font that has a master with a name such as `constructor` is not opened again. It stays on disk, and Stemma asks you to make the change again.

### Known to be wrong

What 0.4.1 lists still holds, but for the lines on #1281 and #1277. Also:

- An export leaves out ligature, caret and cursive anchors and does not say so (#1304).
- With names such as `constructor` and `__proto__`, a few rare cases are left (#1277):
  - In a UFO that holds a glyph called `__proto__`: where the order names it twice, a save keeps the first place alone, and where another glyph is listed with the same file, an edit or deletion of that glyph changes the file. In both cases `originals/` keeps the file as it was. Where a smart layer's folder ends in `_` because of another program's layer that was since removed, a save can drop that layer's list with the row.
  - Where files copied by hand hold masters with the ids `constructor` and `constructor**`, an older setting, a drawn letter's record, an instance's link or a restored checkpoint's layers can go to the other master, with nothing said.
- Three kinds of older script can still accept another proposal in a replay with nothing said (#1296).
- The line after a request that ends early can say that the agent made no edit though it did (#1306).
- On the public page, the message about the day's limit can stand where the month's is used up (#1308).
- The agent's answers can still hold a British spelling, and so does one of its built-in skills (#1312).
- A screen reader may read an answer of the chat in pieces, a reload loses the conversation, and nothing leads back to its newest line (#1319).

### Not tried

As before: VoiceOver, Voice Control, a real pen, Windows and Safari itself, and in Firefox all but saving, exporting, the exported web fonts and opening the public page's chat. The agent's new instructions were tried on Claude Sonnet 5.6 alone, with 26 requests. One request for a whole alphabet, A to Z and a to z in two weights, was tried on the public page: the chat filled up, one press of **Continue** finished it, and 29 letters came as proposals. An answer cut off partway, and a request that uses up its 20 calls, were tried in tests alone.

## 0.4.1, 29 December 2026

Take this one if the chat's agent or another client works on your fonts. A command one of them writes could pass itself off as yours. Its edits then landed without your accept, it could throw away changes you had not saved, and it could export a file without asking. That is closed.

**Open again,** if you first opened the project from a `.glyphs` file: a few marks with two suffixes, and some Khmer, Telugu and Kannada signs, got a wrong width (#1241). Only the original brings it in.

**Export again:**

- a font with below-base forms such as `ta-kannada.below` or `ka-khmer.below.alt`. 0.4.0 did not attach some of them to their base (#1233);
- a family you renamed after opening it from a `.glyphs` file. Rename it back to the old name and then to the new one first: the old name still stands in the place that links its styles, and only a rename made in this version reaches it (#1230). A style you renamed is not mended this way; open the original again.

### New

- **The chat on the public page answers.** At https://kimgranlund.github.io/stemma/ you can ask Claude without a key of your own. The chat is open to everyone and has one limit for the month, for all visitors together; once that is used up it says "The model could not answer." until the next one. What you write, and the parts of the font the agent looks at, go to Anthropic by way of Cloudflare. Pictures cannot be sent there.

### Mended

- **A command cannot say who gives it.** An agent's line could name you as the one who ran it. From then on edits that should wait for you landed at once, a project could be opened over unsaved changes, copied or exported, and nothing asked you (#1278). Every earlier version has this fault. We know of no case where it was used.
- **A glyph or a kerning row with a name such as `constructor` or `__proto__` no longer reaches the whole app.** Measuring one beside other glyphs could stop the page, and blending a master over such kerning could make the next save fail, or move the number of glyphs past which an agent has to ask you. A blend, a copy of the kerning and Compress now stop where they cannot keep such a row, and name it (#1276).
- **A rename reaches the names that link styles** in fonts opened from a `.glyphs` file. Many Windows apps group a family by them; we have tried none. A name that says something else is kept (#1230).
- **A misspelled axis name in a designspace** is left out and told as the file is opened. It gave the font an axis nobody drew, which the next save wrote (#1266).
- **An axis with no tag or no name** gets one as the file is opened, and the report says which. A save wrote such an axis as three, or its masters lost their places. With two axes that have no name, a place with no name is left out and told (#1269).
- **A new master or intermediate layer starts from the shape the font shows there,** also where a master lacks the glyph or an axis runs past its last drawing (#1218).
- **A smart part that loses its places on the axis is told** at the step that does it, by `check` and when the font is opened. A `.glyphs` export refuses a layer with no place, by name (#1222, #1251).
- **A restored smart part whose axes had each other's names** is not accepted without the glyph that places it (#1177).
- **Moving an anchor in a font of 3,000 glyphs** takes less than half the time (#991). Accepting a proposal there still compares every glyph.

### What else is different

- The zip of static fonts, and its folder, have the family's name and no longer the project's, from `stemma export --ci --out` too.
- `check --strict` fails on a font with a smart part that cannot be used.
- An earlier version does not read a saved script that renames or adds a master, that adds some intermediate layers or draws over a letter that has one, or that worked on a name such as `constructor`. An older script that worked on such a name stops there and says why. Where a line in the script lets it go on, it names that line.

### Known to be wrong

What 0.4.0 lists still holds, 0.3.0's faults among it, but for the lines on #1241, #1230, #1233, #1218, #1222, #1177 and #991. Also:

- When a client's accept was refused, a replay of the saved script accepts that proposal, says so and stops (#1281).
- In a few places a glyph, a kerning row or a master with a name such as `constructor` is left out or told wrongly (#1277).
- A designspace whose axis had no tag, once saved by an earlier version, keeps the two extra axes it got; delete them in the Masters pane. A checkpoint made of it brings them back too (#1280).
- The first save of a designspace whose places go by the axis's tag can say that it left out parts, though nothing is lost, and an axis with an empty tag cannot be renamed (#1282).
- `apply serif` finds no stroke ending that is written with its glyph and master (#1272).
- Where a designspace's numbers do not tell which master is the default, Stemma can take the first one listed without saying so, and a save moves the axis's default there (#1271).

### Not tried

As before: VoiceOver, Voice Control, a real pen, Windows and Safari itself, and in Firefox all but saving, exporting, the exported web fonts and opening the public page's chat.

## 0.4.0, 28 December 2026

Fonts can go further: onto a website, into a variable font with the curves you drew, and out as an italic beside its upright. Opening a `.glyphs` file and exporting from one lose much less.

**Open again,** if you first opened the project from a `.glyphs` file. What an earlier version left out is not in the project, so only the original brings it in:

- an italic's slant angle and its link to the upright (#1228);
- the names of stylistic sets (#1229);
- marks below the base, which should have no width, and forms that stand alone, which should keep theirs (#1231, #1235).

**Export again,** from any earlier version:

- a font with an italic, or with marks or letters that carry an incoming anchor (#1227, #1228);
- a variable font where a glyph is not drawn at the end of an axis, or a letter with an intermediate layer was drawn again (#1215, #1206). Such a letter must be drawn again first;
- a static font of an instance that sits past the last master (#1215). It got the default master's drawing, with nothing said.

### New

- **Export for a website.** Export… has a check box that packs OpenType, TrueType and variable fonts as `.woff2`, and the command line has `--woff2`. Figtree's variable font goes from 79,936 bytes to 29,380. The two variable fonts have one name once packed, so export them to folders of their own.
- **A variable font with cubic curves.** `export variable-otf` keeps the curves you drew, beside the TrueType one. Not every app and browser draws such a font yet; ship the TrueType one where one does not.
- **An italic is exported as an italic.** A family drawn as an italic has files of its own names, `Family-Italic-VF.ttf` and `Family-Italic-ttf.zip`, beside its upright's, and its weights are named as the upright's are.
- **An italic's stems are read along its slant,** so `anatomy` and `reference score` call them vertical. They came out as diagonals, or were not judged.
- **Another agent's redraw waits for you.** `system redraw` from an MCP client is a card that shows each letter as it would land, and what becomes of your hand corrections. It lands only if it still comes out as it was shown.
- **Open… and Export… each have a window,** and the File menu is short.

### Mended

- **Letters keep their width in exported fonts.** A letter with an incoming anchor was written as a combining mark, which text apps give no width.
- **An intermediate layer survives a redraw.** `system redraw --fresh` and `draw --replace` gave it its master's strokes in the wrong place, and a variable font was wrong between its masters.
- **Past its last drawing a glyph goes back little by little,** in the app, in both variable fonts and in a static font of an instance out there. It jumped to the default master's shape.
- **A glyph that one master lacks can be shown and exported** where the other masters draw it. The export names it. `export --ci` still refuses it.
- **A redraw says which letters it spaced again.** It still replaces sidebearings you set by hand.
- **Choosing a variant that can no longer land leaves the others open,** and says why. The others were rejected.
- **A saved proposal opens again when rounding is off** (#987). It could be refused though nothing had changed, or land over a width set since.
- **A smart part with no axis is refused by name** in a `.glyphs` export.
- **In Firefox a save or an export no longer waits** until you answer the browser's question about keeping data (#1242).

### Known to be wrong

What 0.3.0 lists still holds, but for the redraw that did not say what it spaced again. Also:

- In a `.glyphs` file a few marks get a wrong width: names with two suffixes, and some Khmer, Telugu and Kannada signs (#1241).
- When you rename a family opened from a `.glyphs` file, its static fonts, and an italic's variable font, keep the old name in the place many Windows apps read (#1230).
- Some below-base forms, among them about 18 Kannada ones, are no longer attached to their base in exported fonts; the export names the first five and counts the rest (#1233).
- Past a glyph's last drawing, a new intermediate layer can start from another shape than the one shown (#1218).
- A smart part whose layers lost their places on the axis goes into a `.glyphs` file as plain layers, with nothing said (#1222).
- An OpenType font (`.otf`) with a distance or advance width beyond 32,767 units is refused.
- An earlier version does not read a saved script or chat that draws over a letter with an intermediate or smart layer, holds another agent's redraw, or holds a choice between variants that was refused.

### Not tried

As before: VoiceOver, Voice Control, a real pen, Windows and Safari itself. In Firefox only saving, exporting and the exported web fonts were tried.

## 0.3.0, 27 December 2026

Mostly about trust: there are far fewer ways for your work to be lost or changed behind your back when you accept, restore, save or export. What is left is listed below. The chat and other agents can also do more, and the editor has a new look.

**Export again,** from 0.2.0:

- a variable font with intermediate layers, or with a composite that one of three or more masters does not draw. It could be wrong between its masters, or at that master, in glyphs with rules, composites or a derived italic (#1063, #1066);
- a TrueType font whose font info asks for smoothing ranges (#1196);
- a `.glyphs` file made from a font that came from a UFO (#1176).

**Look at your ink traps.** One with no size of its own is now the same size in every weight, so in a font you already have it is drawn smaller in the heavier masters. Give it a depth of `0.6stem` and an aperture of `0.35stem` to keep the old size.

### New

- **Redrawing a letter by name keeps your hand corrections.** `system redraw n` puts them on the new drawing, and `--fresh` draws over them. Where a correction to the outline cannot be kept, the redraw is refused and says why. Sidebearings are the exception, as told below.
- **Other agents can use almost every command.** `stemma mcp` offers Stemma's command line to Claude Code and other clients, except for a redraw from the system, a picture of the app and the steps that are yours alone. Each edit and export waits for you to accept it. They can propose the font's system too, and the card lists each value that would change; only you can accept that.
- **Save a picture of any part of the app.** `export image chat` gives the whole chat as one image. You can also ask the chat for it, and your click takes the picture.
- **Find numerals by describing them.** "Find a 2 with a ball terminal curling inward" searches 33 examples of 2, 3 and 5, and you can compare them with your glyph on the canvas.
- **`triage` follows damage until it is mended.** It lists every number an open could not read, gives the line that mends one, and remembers what you settled. `triage --strict` fails a run while a place is open, or when the list itself is known to be short.
- **`measure handleBalance`** shows one curve's handles side by side in every master.
- **The chat knows more about drawing.** It has new guides on letter systems and line fills, names for more letter parts, and what warm, crisp, elegant, friendly and newspaper ask for.
- **The chat reads better.** Tables stay whole, headings have their own sizes, your own messages are blue bubbles, and a line says that the agent is working.
- **A new look for the panes,** with position fields that Selection and the pinned Info share.

### Mended

- **Accepting a proposal keeps what you did since,** also to glyphs it does not show, to kerning and to the font's system. After a save and an open it keeps what you did to the glyphs it shows, to kerning and to the system. Where both cannot stand, it is refused and says why.
- **A checkpoint holds a glyph's intermediate and smart layers,** and a restore puts them back. One copy that cannot be read no longer stops the rest of the restore.
- **In Safari each glyph is saved in its own file again.** A project already damaged by that fault does not open. It names the file and can be downloaded as it is.
- **Kerning that you undo after a save stays undone,** and renaming a glyph keeps its own kerning where the new name already has some.
- **A UFO keeps its master** when two of its layers share a name.
- **`export glyphs` writes whole numbers as numbers.** From a UFO, 0.2.0 could write kerning and font info in a form that some programs do not read, and lose Use Typo Metrics, with nothing said.
- **A glyph made by a name past Latin-1,** such as `quoteright`, gets its code point. One made with 0.2.0 still has none.
- **A command-line save that is cut off by somebody else's edit** puts back what it had written.
- **Copy and Paste** give each intermediate layer its own shape and take the selected anchors along.
- **An open says what it leaves out:** a designspace source it could not read, and which folder a kept original came from.
- **Font info that no font can hold** stops an export and is named.
- **TrueType exports carry the smoothing ranges a font asks for,** static and variable, which Windows goes by. They were left out with nothing said. A TrueType export whose ranges no font can hold is now refused, and says which.
- **⌘Z in a dialog's text field stays in that field,** and no key reaches the canvas behind a dialog.
- **Large fonts:** a nudge of a base with 100 accents in a font of 3,000 glyphs went from 98 ms to about 4.

### Known to be wrong

- After a save and an open, an accept can still take back what you did before that save to a glyph the proposal did not show, such as an intermediate layer. The opened proposal lists that glyph, and one undo brings it back.
- A redraw from the system sets the sidebearings again, also those you set by hand, and does not say so.
- In a font with two axes and several intermediate layers inside their corner, a variable italic can differ from the slanted upright, with nothing said.
- In a few cases an accept under a waiting sidebearing is refused though nothing would be lost.
- A letter whose drawing took in a part added by hand, before this version, loses that part on a plain `system redraw`.
- A line fill can leave out a side of a heavy letter without a word, as in Impact's Q.
- Restoring a smart part whose axes had each other's names, and accepting only the glyph that places it, changes that glyph's shape (#1177). Rare.
- The keyboard focus is hard to see on the selected cell of the Glyphs pane (#1171).
- An inline can shrink to a dot half way between two masters whose paths run in opposite directions, with nothing said (#737).
- A smart part whose axis was renamed before this version can hold settings under the old name. This version stops that happening and does not mend it.
- A `metainfo.plist` of the wrong type still passes `export --ci`. The open names it.
- An inline is refused where it cannot follow an arm shorter than its stem is wide, as in Impact's 4, and can kink at the foot of a letter such as Comic Sans's b.
- When a command-line save meets somebody else's edit, that session's edits are dropped, and named. A rename can be left half done if the disk fails in the same moment.
- When a disk fills up during a save to a folder, the folder can hold part of that save. The next save of the same session finishes it.
- In a font of thousands of glyphs, each edit still walks the whole font several times (#991).

### Not tried

VoiceOver, Voice Control, a real pen, Windows, and Firefox and Safari themselves. The browser checks run in Chromium, and some also in WebKit, the engine Safari uses.

## 0.2.0, 24 December 2026

The first release. It holds everything built since 11 December; what follows is mostly the work of the last week. The [README](../README.md) describes the whole editor.

### New

- **The chat can run almost every Stemma command.** A few steps stay yours: deleting a project or a saved sample, emptying the trash, dropping unsaved changes, writing an export, saving a skill, confirming tags and answering a question. The chat is told what you changed since it last looked, and stops once before it writes over a change it has not been told of. When a request is vague, such as "improve the v", it proposes and does not apply. It uses Claude Opus 5.6 unless you choose another model.
- **You can see and undo what the chat did.** Glyph cells are ringed where its last answer changed a glyph, each undo step says who made it, and one answer's edits can be undone together.
- **Inlines, hatching and flow lines are live.** An inline is a channel down each stroke, through its joins and, if you like, its ends. Hatching and flow lines fill a letter with lines. All three follow the outline as you edit, and Stemma can read an inline or hatching from an image.
- **The panes are redesigned.** The rail has seven panes in three groups. Selection shows the position of the selected node, handle or component in fields you can type in. The Glyphs pane has a filter, categories, color labels and a list view, and Find lists its matches. The File menu has a light, a dark and a system theme.
- **`stemma triage` names every file that keeps a font from opening,** in one run and without changing anything.
- **Originals are kept.** When a save would lose part of a file that another program made, Stemma first puts the file in the project's `originals/` folder and says so. A zip of the project holds them too.
- **Select all, Copy and Paste work on outlines** with any tool in hand.

### Mended

- **Accepting a proposal no longer undoes your later work** on a glyph it shows, nor your later kerning. Stemma says what changed, and the proposal stays open.
- **In the browser, a save that is cut short is finished or undone by the next one.** The command line still has a fault here (below). A save also no longer writes one drawing over another's, and the browser asks before you leave a page with unsaved changes.
- **UFOs from other programs open as they are.** The drawing is found whatever its layer is called, and an open says which numbers it could not read.
- **A font saved with an empty name for an intermediate layer,** or with one that Stemma uses for smart layers, keeps that layer's drawing. The open gives the layer a new name and says so.
- **A drag edits only the glyph and master it started in,** also when the view or the scene changes on the way.
- **A number you type goes to the point you typed it for,** and an empty field changes nothing.
- **Accents move with their anchor** while you drag it, not only after an edit.

### Known to be wrong

- An accept can still replace what you did since to a glyph that the proposal does not show (#1014). A proposal that was saved and opened again does not count what you changed before that save (#975).
- When a save from the command line is stopped part way, because a file changed under it, the next save is refused and that session's edits are dropped. A rename can be left half done (#994).
- In a few cases an accept under a waiting sidebearing is refused though nothing would be lost (#1017).
- Copy leaves out a selected anchor without saying so, and copies the master's outline when an intermediate layer is in view (#992).
- Two copies of one project folder share their originals without saying so (#993).
- A designspace source whose layer is missing from its UFO is left out without a word (#989).
- A smart layer that you add can write over another program's layer, if that layer's folder has the name Stemma gives a smart layer's (#1013).
- Two kinds of damaged designspace open with a new id for every glyph and without the glyphs' own axes. The open says that the ids are new (#946).
- A value of the wrong type in a UFO can stop an export with a message that names neither the file nor the setting (#966).
- `export --ci` still passes some damaged files (#1006).
- An inline can miss an arm that is shorter than its stem is wide, as in Impact's 4 (#683).
- In a font of thousands of glyphs, an edit gets slower the more glyphs use the one in view (#991).

### Not tried

VoiceOver, Voice Control, a real pen, Windows, and Firefox and Safari themselves. The browser checks run in Chromium; a few things were also tried in WebKit, the engine Safari uses.
