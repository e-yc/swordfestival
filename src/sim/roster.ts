import type { SwordDef } from './match';
import { SWORDS } from './swords';

/**
 * Prototype roster: one blade per growth trait. Stats are first guesses,
 * to be replaced by the 16-sword balanced roster in milestone 3.
 */
export const ROSTER: SwordDef[] = [
  { id: 'emberline', name: 'Emberline', color: 0xe2533a, reach: 160, weight: 1.0, spin: 5.6, edge: 10.5, growth: 'edge' },
  { id: 'quickwater', name: 'Quickwater', color: 0x2fb6a3, reach: 135, weight: 0.7, spin: 6.4, edge: 9.2, growth: 'spin' },
  { id: 'longmercy', name: 'Longmercy', color: 0x8f6ad8, reach: 170, weight: 0.9, spin: 5.0, edge: 12, growth: 'reach' },
  { id: 'kindly-wren', name: 'Kindly Wren', color: 0x6fbf4a, reach: 155, weight: 0.9, spin: 5.6, edge: 12, growth: 'heal' },
  { id: 'bellhammer', name: 'Bellhammer', color: 0x4a8fe0, reach: 150, weight: 1.5, spin: 4.6, edge: 13.5, growth: 'stun' },
  { id: 'old-patience', name: 'Old Patience', color: 0xe06a9c, reach: 160, weight: 1.2, spin: 5.2, edge: 12.5, growth: 'tempered' },
  { id: 'barracuda', name: 'Barracuda', color: 0x9fb8d8, reach: 150, weight: 0.85, spin: 6.0, edge: 9.2, growth: 'spin' },
  { id: 'lumba', name: 'Lumba', color: 0xa8743a, reach: 165, weight: 1.5, spin: 4.6, edge: 14, growth: 'edge' },
  // The rest of the armoury, from the sword table.
  ...SWORDS.map(({ id, name, color, reach, weight, spin, edge, growth }) => ({ id, name, color, reach, weight, spin, edge, growth })),
];

export function findSword(id: string): SwordDef {
  const s = ROSTER.find((r) => r.id === id);
  if (!s) throw new Error(`Unknown sword "${id}". Known: ${ROSTER.map((r) => r.id).join(', ')}`);
  return s;
}
