// SPDX-License-Identifier: MIT
// Opt-in closed amplitude contraction. The packaged WASM simulator remains unchanged.
const single = new Set(['h', 'x', 'z']);
const pair = new Set(['cz', 'swap', 'cnot']);

function analyze(n, gates) {
  if (!Number.isSafeInteger(n) || n < 1 || n > 1_000_000) {
    throw new RangeError('Expected 1 to 1000000 qubits');
  }
  if (!Array.isArray(gates) || gates.length > 1_000_000) throw new RangeError('Invalid gate list');
  const m = gates.length;
  const last = new Int32Array(n).fill(-1);
  const next = new Int32Array(2 * m).fill(-1);
  const pending = new Uint8Array(m);
  const open = new Uint8Array(m);
  const close = new Uint8Array(m);
  for (let i = 0; i < m; i++) {
    const gate = gates[i];
    if (!Array.isArray(gate) ||
        !(single.has(gate[0]) && gate.length === 2 ||
          pair.has(gate[0]) && gate.length === 3 && gate[1] !== gate[2])) {
      throw new TypeError('Invalid or unsupported gate at ' + i);
    }
    close[i] = gate.length - 1;
    for (let j = 1; j < gate.length; j++) {
      const q = gate[j];
      if (!Number.isInteger(q) || q < 0 || q >= n) throw new RangeError('Invalid wire at ' + i);
      const prev = last[q];
      if (prev < 0) open[i]++;
      else {
        // Keep both dependencies if two consecutive gates share both wires.
        next[2 * prev + (gates[prev][1] === q ? 0 : 1)] = i;
        pending[i]++;
        close[prev]--;
      }
      last[q] = i;
    }
  }
  return { last, next, pending, open, close };
}

function schedule({ pending, next, open, close }, greedy) {
  const m = pending.length;
  const order = new Int32Array(m);
  if (!greedy) {
    for (let i = 0; i < m; i++) order[i] = i;
    return order;
  }
  // Each gate opens and closes zero to two wires. Use constant-size buckets,
  // prefer smaller net growth then fewer openings, newest ready gate first.
  const ready = Array.from({ length: 15 }, () => []);
  let mask = 0;
  function push(i) {
    const k = 3 * (2 + open[i] - close[i]) + open[i];
    ready[k].push(i);
    mask |= 1 << k;
  }
  for (let i = m - 1; i >= 0; i--) if (!pending[i]) push(i);
  for (let t = 0; t < m; t++) {
    const k = 31 - Math.clz32(mask & -mask);
    const i = ready[k].pop();
    order[t] = i;
    if (!ready[k].length) mask ^= 1 << k;
    for (let j = 2 * i; j < 2 * i + 2; j++) {
      const child = next[j];
      if (child >= 0 && --pending[child] === 0) push(child);
    }
  }
  return order;
}

function score(order, { open, close }) {
  let live = 0, peak = 0, cells = 0;
  for (const i of order) {
    live += open[i];
    peak = Math.max(peak, live);
    cells += 2 ** live;
    live -= close[i];
  }
  return { order, peak, cells };
}

function choose(info, strategy) {
  if (strategy !== 'input' && strategy !== 'auto') throw new RangeError('Unknown strategy');
  const base = score(schedule(info, false), info);
  let best = base;
  if (strategy === 'auto' && base.peak > 1) {
    const cand = score(schedule(info, true), info);
    if (cand.peak < base.peak || (cand.peak === base.peak && cand.cells < base.cells)) best = cand;
  }
  return { order: best.order, peak: best.peak, inputPeak: base.peak };
}

export function planAmplitude(n, gates, strategy = 'auto') {
  return choose(analyze(n, gates), strategy);
}

// Apply a real gate in place, using the first operand as control for CNOT.
function apply(v, size, op, a, b) {
  if (op === 'h' || op === 'x' || op === 'z') {
    for (let start = 0; start < size; start += a + a) {
      for (let i = start; i < start + a; i++) {
        const x = v[i], y = v[i + a];
        if (op === 'z') v[i + a] = -y;
        else if (op === 'x') { v[i] = y; v[i + a] = x; }
        else { v[i] = (x + y) * Math.SQRT1_2; v[i + a] = (x - y) * Math.SQRT1_2; }
      }
    }
    return;
  }
  for (let i = 0; i < size; i++) {
    if (!(i & a)) continue;
    if (op === 'cz') {
      if (i & b) v[i] = -v[i];
    } else if (!(i & b)) {
      const j = op === 'cnot' ? i ^ b : i ^ a ^ b;
      const tmp = v[i]; v[i] = v[j]; v[j] = tmp;
    }
  }
}

export function basisAmplitude(n, gates, bits, { strategy = 'auto', maxLive = 20 } = {}) {
  const info = analyze(n, gates);
  if (!(bits instanceof Uint8Array) || bits.length !== n) throw new TypeError('One output bit per wire required');
  if (!Number.isInteger(maxLive) || maxLive < 1 || maxLive > 24) throw new RangeError('maxLive must be 1 to 24');
  let zero = false;
  for (let q = 0; q < n; q++) {
    if (bits[q] > 1) throw new RangeError('Nonbinary output bit');
    if (bits[q] && info.last[q] < 0) zero = true;
  }
  const { order, peak } = choose(info, strategy);
  if (zero) return 0;
  if (peak > maxLive) throw new RangeError('Contraction exceeds maxLive');
  const slot = new Int32Array(n).fill(-1);
  const wire = new Int32Array(peak);
  const v = new Float64Array(1 << peak);
  v[0] = 1;
  let live = 0;
  for (const i of order) {
    const gate = gates[i];
    const oldSize = 1 << live;
    for (let j = 1; j < gate.length; j++) {
      const q = gate[j];
      if (slot[q] < 0) { slot[q] = live; wire[live++] = q; }
    }
    if (oldSize < 1 << live) v.fill(0, oldSize, 1 << live);
    apply(v, 1 << live, gate[0], 1 << slot[gate[1]], gate.length === 3 ? 1 << slot[gate[2]] : 0);
    for (let j = 1; j < gate.length; j++) {
      const q = gate[j];
      if (info.last[q] !== i) continue;
      // Project this output and move the high wire into its slot. Every
      // source index is >= its destination, so forward compaction is safe.
      const s = slot[q], low = 1 << s, high = 1 << --live, bit = bits[q] << s;
      if (low === high) {
        if (bit) v.copyWithin(0, high, high * 2);
      } else {
        for (let k = 0; k < high; k++) v[k] = v[(k & ~low) | (k & low ? high : 0) | bit];
        wire[s] = wire[live];
        slot[wire[s]] = s;
      }
      slot[q] = -1;
    }
  }
  return v[0];
}
