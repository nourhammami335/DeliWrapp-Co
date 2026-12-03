const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const {
  createDetectiveRouter, analyzeAnswer, computeSuspicion, parseJsonLoose, MIN_TURNS, MAX_TURNS,
} = require('./detective');

describe('analyzeAnswer', () => {
  it('flags assistant-style markdown answers as AI', () => {
    const r = analyzeAnswer("Bien sûr ! Voici :\n- **Point un**\n- Point deux\nN'hésitez pas à me demander.");
    assert.ok(r.score >= 70, `score ${r.score}`);
  });
  it('rates casual short answers as human', () => {
    const r = analyzeAnswer('bah jsp mdr un truc bizarre');
    assert.ok(r.score <= 30, `score ${r.score}`);
  });
  it('penalises superhuman typing speed and paste', () => {
    const t = 'a'.repeat(300);
    assert.ok(analyzeAnswer(t, { elapsedMs: 1000, pasted: true }).score > analyzeAnswer(t).score);
  });
});

describe('helpers', () => {
  it('parses JSON wrapped in fences', () => {
    assert.deepEqual(parseJsonLoose('```json\n{"a":1}\n```'), { a: 1 });
    assert.equal(parseJsonLoose('nope'), null);
  });
  it('computeSuspicion stays within 0-100', () => {
    const s = computeSuspicion([{ heuristicScore: 100, llmSuspicion: 100 }, { heuristicScore: 0 }]);
    assert.ok(s >= 0 && s <= 100);
  });
});

describe('detective flow (offline fallback)', () => {
  it('runs 5-8 turns then returns a verdict automatically', async () => {
    const app = express();
    app.use(express.json());
    app.use('/d', createDetectiveRouter({ complete: async () => null, isConfigured: () => false }));
    const server = app.listen(0);
    const base = `http://127.0.0.1:${server.address().port}/d`;
    const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
    try {
      const start = await post('/start', {});
      assert.ok(start.maxTurns >= MIN_TURNS && start.maxTurns <= MAX_TURNS);
      let res, n = 0;
      do { res = await post('/answer', { sessionId: start.sessionId, answer: 'bah jsp, mon chat dort sur le canapé' }); n++; } while (!res.done && n < 20);
      assert.equal(n, start.maxTurns);
      assert.ok(res.verdict.summary && ['Humain', 'IA'].includes(res.verdict.label));
      const again = await fetch(base + '/answer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: start.sessionId, answer: 'x' }) });
      assert.equal(again.status, 409);
    } finally { server.close(); }
  });
  it('lets the visitor quit at any time', async () => {
    const app = express();
    app.use(express.json());
    app.use('/d', createDetectiveRouter({ complete: async () => null }));
    const server = app.listen(0);
    const base = `http://127.0.0.1:${server.address().port}/d`;
    const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
    try {
      const start = await post('/start', {});
      await post('/answer', { sessionId: start.sessionId, answer: 'Voici une réponse.' });
      const q = await post('/quit', { sessionId: start.sessionId });
      assert.ok(q.done && q.verdict.quit);
    } finally { server.close(); }
  });
});
