// Where the name is during the opening (OpeningName.tsx).

interface Box {
  left: number;
  top: number;
  height: number;
}

const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/** `pen`: 0 at the window's top left corner, 1 at the bottom right (opening.ts). `going`: 0..1 on
 * its way from `from`, where it's written, to `to`, its place in the heading. */
export function nameAt(pen: number, going: number, from: Box, to: Box, window: { width: number; height: number }) {
  // The pen's line crosses the window where x / width + y / height = 2 * pen. What's behind it is
  // written.
  const x = (y: number) => (2 * pen - y / window.height) * window.width - from.left;
  const room = from.height * 0.2; // tails and the halo reach a little outside
  const top = x(from.top - room);
  const bottom = x(from.top + from.height + room);
  const clip = pen >= 1 ? "none" : `polygon(${-room}px ${-room}px, ${Math.max(-room, top)}px ${-room}px, ${Math.max(-room, bottom)}px ${from.height + room}px, ${-room}px ${from.height + room}px)`;
  const g = smooth(going);
  const scale = 1 + (to.height / from.height - 1) * g;
  return { clip, transform: `translate(${(to.left - from.left) * g}px, ${(to.top - from.top) * g}px) scale(${scale})` };
}
