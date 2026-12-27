# Design system handoff

For a change to the editor or guide, choose a task in the [index](INDEX.md). Check [open issues](https://github.com/kimgranlund/stemma-project/issues) and [pull requests](https://github.com/kimgranlund/stemma-project/pulls) for current work and ownership.

## Review a handle drag

[Pass 13](https://github.com/kimgranlund/stemma-project/pull/1142) shipped the [comparison proposed in #891](https://github.com/kimgranlund/stemma-project/issues/891). With Node 24, run `npm ci` and `npm start` from the repository root. Open [Where did the top go?](http://localhost:5173/design-system/#handle-drag). The sample is disposable.

Compare Drag and Ctrl + Option. Both produce the same selected handle length, yet the opposite handle differs by 40 units. Switch to Whole glyph to see how the left curve changes. Compare Shift before and after release to see the effect of rounding.

[Pass 12](https://github.com/kimgranlund/stemma-project/pull/888) covers node drags. Open [One point, three curves](http://localhost:5173/design-system/#drag). It compares three ways of moving the same **node**. [Pass 11](http://localhost:5173/design-system/#continuity) shows why a stored constraint and a measured join can disagree.

## Pass 13 · Where did the top go?

In Select, start from the original sample Bold **o**. Keep node `o/Bold/p1/n8` at (300, 512). Press on its selected right handle `h7` at (460, 512), hold the modifier, then move 64 units left and 72 up. Release and undo before the next trial. In every trial the node stays tangent (G1, 0°). Only Option leaves the highest point at the node.

| Gesture | Selected length | Opposite length (h9) | Highest point after release |
| --- | ---: | ---: | --- |
| Drag | 120 | 160 | (348.37, 528.11) |
| Ctrl + Option | 120 | 120 | (348.37, 528.11) |
| Option | 96 | 160 | (300, 512) |
| Shift | 114.55 | 159.81 | (346.29, 531.14) |

## Reproduce and verify

In a second terminal, run this mirrored drag from the repository root. The unsaved changes notice is expected for this temporary sample. Omit `mirror=true` for an ordinary drag or replace it with `keepAngle=true` for Option. For Shift, use `x=391.88 y=580.12 snap=true` because [Select](../src/canvas/selectTool.js) first constrains the pointer displacement, then [moveHandle](../src/ops/handle.js) constrains the handle angle.

```sh
sample=$(node design-system/tension-sample.mjs) &&
node bin/stemma.mjs "$sample" \
  -e 'edit moveHandle id=h7 x=396 y=584 mirror=true --glyph o --master Bold' \
  -e 'measure length o/Bold/p1/h9' \
  -e 'measure isExtremum o/Bold/p1/n8' \
  -e 'undo'
```

In Bold, the mirrored drag gives h9 a length of 120. The extremum check returns false for n8. The [comparison](handles.js) measures the peak across both adjoining curves. See the [guide checks](drag-check.mjs) for the example and the [editor checks](drag-host-check.mjs) for the same gestures in Select. Follow the [README](README.md#checks) to run them.

## Guide history

- [Live guide](https://github.com/kimgranlund/stemma-project/pull/761), [type tools](https://github.com/kimgranlund/stemma-project/pull/780), [Two peaks with closely spaced Inter SemiBold](https://github.com/kimgranlund/stemma-project/pull/833), [materials](https://github.com/kimgranlund/stemma-project/pull/837) and [component library](https://github.com/kimgranlund/stemma-project/pull/846) are on main. The [guide index](README.md#find-a-decision) maps examples to source and checks. Earlier identity and material explorations are local studies. The accepted assets and live examples are in the repository.
- The library covers focus, key routing, spacing, kerning, alternates, accents, [curve tension](https://github.com/kimgranlund/stemma-project/pull/874), [continuity](https://github.com/kimgranlund/stemma-project/pull/877) and node drags. Keep operations shared across the editor, CLI and session. See [UI decisions](../docs/design/ui-components.md#decisions).
- The original Pass 13 mockup and recordings are local studies. The [interactive example](README.md#handle-drag) and the reproduction steps above are available from a fresh checkout.
