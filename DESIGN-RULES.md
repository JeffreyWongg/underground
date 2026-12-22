# Design rules (Underground)

Every agent follows this for anything visual: the city, panels, HUD, the share screenshot, the launch clip.

Status: first draft. The design-rounds job (JOBS.md) may replace the palette; once Jeffrey picks a direction, its values go into `src/world/theme.ts` and this file is updated to match.

## The feeling

Calm, alive, slightly cinematic. A city at night seen from a helicopter, built on the circuit board of the machine it shows: quiet until something happens, then you notice immediately. Never a busy dashboard.

## Colors

| Role | Color | Use |
|---|---|---|
| Night | #0B0D12 | Sky, background. Never pure black |
| Concrete | #1A1E27 | Building bodies, panel surfaces |
| Fog | #8B93A3 | Secondary text, labels, grid lines, restricted buildings |
| Signal | #4FD1FF | Normal glow: a process doing ordinary work |
| Heat | #FFB547 | Rising load; glow shifts from Signal toward Heat as CPU climbs |
| Alarm | #FF5A4F | Only the thing that needs attention right now. Used once at a time |
| Beam | #9B7BFF | Network connections |
| Board | #0C1613 | The circuit-board ground (solder mask): Night with a trace of green |
| Copper | Heat (#FFB547) at 20–40% | Traces, the ring bus, vias, the processor's pins. Never full strength, so it stays calm under the buildings |

Process kinds are told apart by building shape and window pattern, not by extra colours, so the palette stays small.

## Type

- UI: Inter, Regular (400) and SemiBold (600).
- Numbers: JetBrains Mono with tabular figures, so values don't jump as they update.
- Labels in the 3D scene appear only on hover, focus, or when a why chain or notice points at a building.

## Shape and panels

- Small consistent corners: 6 px.
- Panels are translucent Concrete with a 1 px Fog border at low opacity. No drop shadows.
- Panels never cover the middle of the city. Inspect slides in from the right, chat sits bottom-left, HUD top-left.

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

- No rainbow colour scales, no gradients on panels, no glassmorphism blur stacks.
- No more than one Alarm-coloured thing at a time.
- No process names in the share screenshot unless labels are turned on.
- No emoji in the UI.
