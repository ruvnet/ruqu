export type RealGate = readonly ['h' | 'x' | 'z', number] |
  readonly ['cnot' | 'cz' | 'swap', number, number];
export type Strategy = 'auto' | 'input';
/** Original gate indices in evaluation order and peak active wires during any gate. */
export function planAmplitude(n: number, gates: readonly RealGate[], strategy?: Strategy):
  { order: Int32Array; peak: number; inputPeak: number };
/** Signed real amplitude from zero input. Output bits are indexed by wire. */
export function basisAmplitude(n: number, gates: readonly RealGate[], bits: Uint8Array,
  options?: { strategy?: Strategy; maxLive?: number }): number;
