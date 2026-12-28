#!/usr/bin/env node
// Run chat requests headlessly through the real gateway and the real chat loop,
// against the sample font, and print what happened: the model's progress notes,
// every tool call with its CLI spelling, the reply, and the undo history.
//
//   node scripts/chat-run.mjs --model claude-sonnet-5-6 --max-cost 2 --spend-log FILE --start-log "Add a point in the middle of the shoulder"
//   node scripts/chat-run.mjs --model … --max-cost … --spend-log FILE --record gateway/recordings "request one" "request two"
//   node scripts/chat-run.mjs --replay gateway/replay "request one" "request two"
//   node scripts/chat-run.mjs --replay gateway/replay --glyph n --json run.json "request"
//
// Each request is one user turn in the same chat, so later requests see the
// earlier ones. Live mode needs a key (see docs/design/model-gateway.md); the
// key stays in the gateway and is never printed or written. It costs money, so
// it names its model and has a cap, as evals/agent-run.mjs does.

import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createAppServer } from './serve.mjs';
import { createSampleFont } from '../src/data/sampleFont.js';
import { createSession } from '../src/agent/session.js';
import { createChat } from '../src/agent/chat.js';
import { capOn, capProblem, spentLine, transportTo } from '../evals/agent-run.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { record: { type: 'string' }, replay: { type: 'string' }, glyph: { type: 'string', default: 'n' }, json: { type: 'string' },
    model: { type: 'string' }, 'max-cost': { type: 'string' }, 'spend-log': { type: 'string' }, 'start-log': { type: 'boolean' } },
});
if (!positionals.length) {
  console.error('Usage: node scripts/chat-run.mjs [--replay DIR | --model ID --max-cost USD --spend-log FILE [--start-log] [--record DIR]] [--glyph n] [--json FILE] "request" ...');
  process.exit(2);
}

const refused = capProblem(values, !values.replay);
if (refused) { console.error(refused); process.exit(1); }

const app = createAppServer({ port: 0, replay: values.replay ?? null, record: values.record ?? null });
await app.listen();
console.log(`gateway: ${app.gateway.mode}`);
if (app.gateway.mode === 'no-key') { app.server.close(); process.exit(1); }
const model = values.model ?? app.gateway.status().model;
/** @type {Awaited<ReturnType<typeof capOn>> | null} */
let spend = null;
if (values['max-cost']) {
  try { spend = await capOn(Number(values['max-cost']), resolve(/** @type {string} */ (values['spend-log'])), !!values['start-log'], model); } catch (err) { console.error(/** @type {Error} */ (err).message); app.server.close(); process.exit(1); }
}
const toGateway = transportTo(`http://127.0.0.1:${app.port}/api/messages`, values.model);

const session = createSession({ font: createSampleFont(), glyph: values.glyph });
const nodes = () => Object.fromEntries(Object.entries(session.font.glyphs[values.glyph].layers)
  .map(([m, l]) => [m, l.paths.map((p) => p.points.filter((q) => q.kind === 'node').length)]));
const run = { glyph: values.glyph, mode: app.gateway.mode, model, turns: [] };
let ok = true;

try {
  for (const text of positionals) {
    const turn = { request: text, nodesBefore: nodes(), events: [] };
    const undoBefore = session.tools.history().undo.length;
    console.log(`\n> ${text}`);
    const chat = run.chat ??= createChat({
      session,
      transport: spend ? spend.guard(toGateway, 'chat-run') : toGateway,
      onEvent: (e) => {
        if (e.type === 'delta') { process.stdout.write(e.text); return; }
        turn.events.push(e.type === 'tool' ? { type: 'tool', name: e.name, cli: e.cli, isError: e.isError } : e);
        if (e.type === 'step') console.log(`  · ${e.label.replace(/\s+/g, ' ').slice(0, 160)}`);
        else if (e.type === 'tool') console.log(`  ${e.isError ? '✗' : '→'} ${e.cli ?? `${e.name} ${JSON.stringify(e.input)}`}`);
        else if (e.type !== 'complete' && e.type !== 'usage') console.log(`  [${e.type}] ${e.message ?? ''}`);
      },
    });
    turn.ok = await chat.send(text);
    ok &&= turn.ok;
    const undo = session.tools.history().undo;
    turn.undoAdded = undo.slice(undoBefore);
    turn.nodesAfter = nodes();
    console.log(`\n  undo steps added: ${JSON.stringify(turn.undoAdded)}`);
    console.log(`  nodes per contour: ${JSON.stringify(turn.nodesBefore)} -> ${JSON.stringify(turn.nodesAfter)}`);
    run.turns.push(turn);
  }
  run.transcript = run.chat?.transcript.map(({ tool, cli, isError }) => ({ tool, cli, isError })) ?? [];
  run.undo = session.tools.history().undo;
  console.log(`\nCLI replay of every tool call:\n${run.transcript.map((t) => `  ${t.cli}`).join('\n')}`);
} finally {
  app.server.close();
  if (spend) { const said = spentLine(spend, values['max-cost']); console.log(said.line); ok &&= said.ok; }
}
delete run.chat;
if (values.json) writeFileSync(values.json, JSON.stringify(run, null, 2) + '\n');
process.exit(ok ? 0 : 1);
