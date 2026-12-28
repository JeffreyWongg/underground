# Design rules (Underground)

Every agent follows this for anything visual: the city, panels, HUD, the share screenshot, the launch clip.

Status: direction picked by Jeffrey, 2026-12-28. **The bar is https://cpu.vuktacic.com/**; the `look` skill (`.claude/skills/look/SKILL.md`) says why it works and how to check ours against it. Values live in `src/world/theme.ts` and match this file.

## The feeling

A living chip that is also a city. Nearly black and finely detailed when idle; only real activity glows, in the colour of the district it belongs to. Crisp and technical, never hazy. Quiet until something happens, then you notice immediately.

## Colors

| Role | Color | Use |
|---|---|---|
| Void | #07080B | Sky, background |
| Die | #0B0E14 | The slab the city stands on |
| Slate | #1B2130 | Idle structure: rails, building bodies, unlit wires |
| Surface | #0C0D10 | Bars, the dock and panels; hairlines are #23262E |
| Text | #ECEEF2, muted #9AA1AD | Words and numbers |
| Heat | #FFB547 | A process under strain (a spike), heavy disk writes, a build site |
| Alarm | #FF4D42 | Only the thing that needs attention right now. Used once at a time |
| Beam | #9B7BFF | The cities on the horizon (companies the Mac talks to) |

**One hue per district.** Its buildings' lights, wires, outline, label, highways and table rows all use it, so colour always answers "whose is this?":

| System | Browsers | Developer | Creative | Communication | Media | Everything else |
|---|---|---|---|---|---|---|
| #45D9C8 | #58A6FF | #7EE08A | #FF9A4A | #FF7EB6 | #F2D45C | #A3ADBD |

Brightness is load: idle is a dark tint of the hue, busy is the full hue, and the busiest runs toward white.

## Type

- UI: Inter, Regular (400) and SemiBold (600).
- Numbers: JetBrains Mono with tabular figures, so values don't jump as they update.
- District labels are always up unless the user hides them: white, on a black plate, underlined in the district's hue. Building names appear only on hover, focus, or when a why chain or notice points at one.

## Shape and panels

- The city sits on one rectangular die, districts are rectangles, and everything runs at right angles.
- Fine beats big: detail comes from many thin lines, not from large shapes.
- The frame is flat: a bar on top and the dock below, split by 1 px hairlines. They sit beside the city, never over it.
- Panels that open over the view (inspect, watches, notices) are solid Surface with a hairline border and 4 px corners. They stay at the edges, never over the middle.
- No drop shadows.

## Motion

- Everything eases; nothing snaps. Heights and glows ease over about half a second.
- Births rise from the ground; deaths sink and fade. No explosions.
- Camera fly-to: one smooth curve, about 1.5 seconds, ending slightly above and to the side of the building.
- Respect "Reduce motion" in macOS settings: no camera drift, shorter transitions.

## Words

- Plain and calm: "Spotlight is re-indexing your files." Not "CRITICAL: mds_stores CPU spike detected."
- Numbers with units people know: "2.1 GB", "340% CPU (about 3.5 cores)".
- Notices and why chains never shame the user for what they run.

## Don't

- No blur of any kind over the city (no lens blur, no heavy bloom), and nothing that glows without real activity behind it.
- No colour outside the tables above, no rainbow scales for load, no gradients on panels, no glassmorphism blur stacks.
- No more than one Alarm-coloured thing at a time.
- No process names in the share screenshot unless labels are turned on.
- No emoji in the UI.
