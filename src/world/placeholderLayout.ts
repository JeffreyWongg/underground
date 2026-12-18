// Temporary grid for the scaffold scene. The real deterministic layout replaces it.
export type Lot = { x: number; z: number; height: number; load: number };

export function placeholderLayout(count: number, spacing = 1.6): Lot[] {
  const side = Math.ceil(Math.sqrt(count));
  const offset = ((side - 1) * spacing) / 2;
  const lots: Lot[] = [];
  for (let i = 0; i < count; i++) {
    const col = i % side;
    const row = Math.floor(i / side);
    // Deterministic pseudo-random values so the scene is the same on every run.
    const h = Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1;
    const l = Math.abs(Math.sin(i * 78.233) * 12345.6789) % 1;
    lots.push({ x: col * spacing - offset, z: row * spacing - offset, height: 0.4 + h * 3.6, load: l });
  }
  return lots;
}
