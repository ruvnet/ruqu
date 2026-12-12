// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { basisAmplitude, planAmplitude } from '../frontier.js';

const cases = [];
const pairs = Array.from({ length: 16 }, (_, i) => ['h', 2 * i]);
for (let i = 0; i < 32; i += 2) pairs.push(['cnot', i, i + 1]);
cases.push(['interleaved pairs', 32, pairs, 2 ** -8]);
const chain = Array.from({ length: 16 }, (_, i) => ['h', i]);
for (let i = 0; i < 15; i++) chain.push(['cz', i, i + 1]);
cases.push(['connected chain', 16, chain, 2 ** -8]);
const serial = [['h', 0]];
for (let i = 0; i < 15; i++) serial.push(['cnot', i, i + 1]);
cases.push(['serial GHZ', 16, serial, Math.SQRT1_2]);
const rows = [];
const batch = 8;
const now = performance.now.bind(performance);
for (const [name, n, gates, expected] of cases) {
  const bits = new Uint8Array(n);
  const { peak, inputPeak } = planAmplitude(n, gates);
  const results = [];
  for (let rep = -5; rep < 21; rep++) {
    for (const strategy of rep % 2 ? ['input','auto'] : ['auto','input']) {
      const start = now();
      let sum = 0;
      for (let i = 0; i < batch; i++) sum += basisAmplitude(n, gates, bits, { strategy });
      const elapsed = (now() - start) * 1000 / batch;
      assert.ok(Math.abs(sum / batch - expected) < 1e-12);
      if (rep >= 0) results.push({ rep, strategy, us: elapsed });
    }
  }
  const medianUs = strategy => results.filter(r => r.strategy === strategy).map(r => r.us).sort((a, b) => a - b)[10];
  rows.push({ name, n, gates: gates.length, inputPeak, peak,
    inputUs: medianUs('input'), autoUs: medianUs('auto'), results });
}
console.log(JSON.stringify({ node: process.version, os: process.platform, arch: process.arch, batch, rows }, null, 2));
