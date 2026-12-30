# Stemma

A co-pilot for type designers. You draw, and it helps: ask it to measure, to find what is uneven or to try a change on the outline. A type design editor in the browser.

[Try it in the browser](https://kimgranlund.github.io/stemma/). There is nothing to install. Fonts are kept in the browser's private file system. When you use the chat, your messages and what the agent reads of the font go to Anthropic, whose model Claude answers; on the page above they go by way of Cloudflare.

![Stemma: the glyphs on the left, the letter n on the canvas, the chat with a suggested change on the right](docs/screen.png)

## What you can do

- **Draw.** Edit nodes and handles, in one master or in all of them. Masters, axes and instances are in one project, and a glyph can be seen at any place between them.
- **Ask.** Say what you want in the chat. A small, clear change is made at once, and one press takes it back. A large or open-ended one waits as a proposal, drawn over the letter, until you say yes.
- **Shape with treatments.** Ink traps, serifs, round corners and line fills stay live: change the drawing, and they follow. Bake them in when you are done.
- **Space and kern.** Set sidebearings, link them between glyphs, and kern in pairs or in groups.
- **Open and export.** Open a UFO, a designspace, a .glyphs file or a built .otf font. Export static and variable fonts, web fonts and the sources.

| | |
|---|---|
| ![The letter n on the canvas, with a rounder shoulder suggested as a dashed purple outline over it](docs/editor.png) | ![The letter v in Bold with an ink trap cut where its strokes meet](docs/ink-traps.png) |

## Run it

You need Node 22 or later. There is no build step, and the app needs no `npm install`: that adds what the checks use.

```sh
npm start                              # http://localhost:5173
npm start -- --replay gateway/replay   # the chat plays a recording: no key, no network
```

For a live chat, put your own Anthropic API key in the environment or in `.env` as `ANTHROPIC_API_KEY`. The key stays in the local server and never reaches the page.

## Replay and record

![A conversation in the chat: the designer asks for a point on the shoulder of the n, and the agent adds it](docs/chat.png)

The recording answers in order, whatever you type. To see it as it was, type its four requests:

1. add a point in the middle of the n's shoulder
2. which half
3. add an ink trap where the shoulder joins the stem
4. which corner

The same recording answers in a pull request's preview.

## Read more

| Page | What it covers |
|---|---|
| [The screen](docs/reference/screen.md) | Panes, scenes and keys, and how to report a problem |
| [Creating glyphs](docs/reference/glyphs.md) | New glyphs, letters drawn from a skeleton, components and anchors |
| [Ink traps, line fills and corners](docs/reference/treatments.md) | The treatments that stay live, and the ink outline |
| [Saving and opening](docs/reference/files.md) | Projects, checkpoints, imports and exports |
| [Talk to the agent](docs/reference/agent.md) | The chat, its tools and its skills |
| [Drive it from outside](docs/reference/outside.md) | The shell, checks in a font's repository, the MCP server |
| [How the code fits together](docs/reference/code.md) | The parts of the code and its checks |
| [Release notes](docs/releases.md) | What each version brought |

With `npm start` running, [about.html](http://localhost:5173/about.html) explains the architecture in drawings made by Stemma's own code, and the [design system](http://localhost:5173/design-system/) shows the controls, colors and drawing marks.

To change something, start with [AGENTS.md](AGENTS.md). The design documents and their dated decisions are listed in [docs/INDEX.md](docs/INDEX.md). What is open is in the [issues](https://github.com/kimgranlund/stemma/issues).

## License

Stemma has no license yet: you may read the code, but not copy or reuse it. The parts it includes from others keep their own licenses.
