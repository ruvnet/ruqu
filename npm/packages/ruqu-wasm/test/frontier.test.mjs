// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { basisAmplitude, planAmplitude } from '../frontier.js';
import { initSync, WasmQuantumCircuit, simulate } from '../ruqu_wasm.js';
initSync({ module: readFileSync(new URL('../ruqu_wasm_bg.wasm', import.meta.url)) });

// Independent full vector implementation with separate input and output buffers.
function dense(n, gates) {
  let v = new Float64Array(1 << n);
  v[0] = 1;
  for (const [op, q, r] of gates) {
    const w = new Float64Array(v.length);
    for (let j = 0; j < v.length; j++) {
      const a = j >> q & 1, b = j >> r & 1;
      if (op === 'h') {
        w[j ^ (1 << q)] += v[j] / Math.SQRT2;
        w[j] += (a ? -1 : 1) * v[j] / Math.SQRT2;
      } else if (op === 'x') w[j ^ (1 << q)] = v[j];
      else if (op === 'z') w[j] = a ? -v[j] : v[j];
      else if (op === 'cz') w[j] = a && b ? -v[j] : v[j];
      else if (op === 'cnot') w[j ^ (a << r)] = v[j];
      else w[a === b ? j : j ^ (1 << q) ^ (1 << r)] = v[j];
    }
    v = w;
  }
  return v;
}

test('both schedules agree with signed dense amplitudes and WASM probabilities', () => {
  let seed = 62401;
  const random = n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n;
  for (let t = 0; t < 120; t++) {
    const n = 2 + t % 5;
    const gates = Array.from({ length: t % 29 }, () => {
      const op = ['h', 'x', 'z', 'cz', 'swap', 'cnot'][random(6)];
      const q = random(n);
      return op.length === 1 ? [op, q] : [op, q, (q + 1 + random(n - 1)) % n];
    });
    const qc = new WasmQuantumCircuit(n);
    try {
      for (const [op, ...args] of gates) qc[op](...args);
      const { probabilities } = simulate(qc);
      const expected = dense(n, gates);
      const { order, peak, inputPeak } = planAmplitude(n, gates);
      assert.ok(peak <= inputPeak);
      assert.deepEqual([...order].sort((a, b) => a - b), gates.map((_, i) => i));
      for (let q = 0; q < n; q++) {
        const seq = [...order].filter(i => gates[i].includes(q));
        assert.deepEqual(seq, seq.slice().sort((a, b) => a - b));
      }
      for (let j = 0; j < expected.length; j++) {
        const bits = Uint8Array.from({ length: n }, (_, i) => j >> i & 1);
        for (const strategy of ['input', 'auto']) {
          const a = basisAmplitude(n, gates, bits, { strategy });
          assert.ok(Math.abs(a - expected[j]) < 1e-12);
          assert.ok(Math.abs(a * a - probabilities[j]) < 1e-12);
        }
      }
    } finally { qc.free(); }
  }
});

test('interleaved Bell pairs use two live wires and respect the cap', () => {
  const n = 64, bits = new Uint8Array(n);
  const gates = Array.from({ length: 32 }, (_, i) => ['h', 2 * i]);
  for (let i = 0; i < n; i += 2) gates.push(['cnot', i, i + 1]);
  const { peak, inputPeak } = planAmplitude(n, gates);
  assert.equal(inputPeak, 33);
  assert.equal(peak, 2);
  assert.throws(() => basisAmplitude(n, gates, bits, { strategy: 'input' }), /maxLive/);
  assert.ok(Math.abs(basisAmplitude(n, gates, bits, { maxLive: 2 }) - 2 ** -16) < 1e-16);
  bits[0] = 1;
  assert.equal(basisAmplitude(n, gates, bits), 0);
});

test('unsupported input is rejected before contraction', () => {
  for (const g of [['measure', 0], ['reset', 1], ['barrier'], ['cz', 1, 1], ['h', 2], ['z', -1], ['x', 0, 1]]) {
    assert.throws(() => planAmplitude(2, [g]));
  }
  assert.throws(() => basisAmplitude(1, [], Uint8Array.of(2)));
  assert.throws(() => basisAmplitude(1, [], Uint8Array.of(0), { maxLive: 25 }));
  assert.throws(() => planAmplitude(1, [], 'other'));
  assert.equal(basisAmplitude(1, [], Uint8Array.of(1)), 0);
  assert.equal(basisAmplitude(1, [], Uint8Array.of(0)), 1);
});
