# Design rules (Underground)

Every agent follows this for anything visual: the city, panels, HUD, the share screenshot, the launch clip.

Status: direction picked by Jeffrey, 2026-12-28: a hand-drawn motherboard that's also a city (docs/specs/2026-12-28-drawn-board.md, drawings in docs/mockups/). It must look like nothing else. Values live in `src/world/draw/theme.ts` and `src/app/global.css` and match this file.

## The feeling

An engineer's notebook that came alive. Your Mac's parts drawn as places, apps as neighbourhoods, and parcels moving along the cables between them, so you can see how it all works together. Friendly and clear at a glance, rich when you look closer. Never a dashboard, never neon.

## Colors

Everything has two values: day (ink on paper) and night (chalk on blueprint). It's always one or the other: night falls at 20% battery off the charger, and the change passes in about two seconds, because halfway between the two is a muddy grey.

| Role | Day | Night | Use |
|---|---|---|---|
| Paper | #F6F1E4 | #16243A | The desk behind everything; panels a touch lighter |
| Board | #FDFAF1 | #1B2C49 | The board the city stands on |
| Ink | #2B2A33 | #DFE8F2 | Every outline, pointers, text |
| Lamp | #F5B82E | #FFD76A | Lit windows |
| Heat | #E0701F | #FFB067 | A process under strain, a build site |
| Alarm | #D62F2F | #FF7A70 | Only the thing that needs attention right now. Used once at a time |

One pencil per neighbourhood, used for its buildings, cables, stacks in memory, label and table rows:

| macOS | Browsers | Developer | Creative | Chat | Media | Everything else |
|---|---|---|---|---|---|---|
| #6B7486 | #2F6FC2 | #D9980F | #E07B2A | #C9508A | #7A55C0 | #8A7A5C |

One per part: processor #D8503F, memory #55586A, storage #1F8F88, graphics #7F8A1E, battery #3C8F55, network #3B4A8C. Night values are in `theme.ts`.

**Busy means more pencil:** idle is a pale wash; busier gets a stronger colour, denser hatching and lit windows. Nothing glows.

## Type

- One typeface everywhere, on the drawing and in every panel: Avenir Next, which comes with macOS, so nothing is shipped. Regular for text, SemiBold and Bold for names. Numbers use its tabular figures so columns line up. No second font, no monospace, no handwriting or doodle fonts (Jeffrey, 2026-12-28).
- Each neighbourhood and part has a label beside the board with a hand-drawn pointer to it. Zoomed in, labels sit on their place instead. Building names appear only on hover, focus, or when a why chain or notice points at one.

## Shape and panels

- Ink outlines on everything, about a pixel and a half, slightly wobbly, drawn twice. Shade is hatching, always from the same side.
- The board is rectangular, the parts are in the middle, and cables run at right angles.
- Nothing on the drawing is there only to decorate. Say so when something isn't known; never draw it.
- The drawing fills the window. No bars, no docks, no tables around it (Jeffrey, 2026-12-28: that was the reference's layout, not ours). Notes sit in the corners: the name and one sentence top left, switches top right, the busiest processes bottom left, what just happened bottom right.
- A number about one place goes on that place's label. The busiest buildings carry numbered markers that match the list.
- When the city is behind the corner notes, they turn into cards.
- Panels that open over the view (inspect, watches, notices) are index cards with an ink border at the edges, never over the middle. No drop shadows.

## Motion

- Everything eases; nothing snaps. Heights and glows ease over about half a second.
- The opening inks the drawing in from corner to corner, then colours it. New buildings rise with a pen ring; ones that go sink. No explosions.
- Camera fly-to: one smooth curve, about 1.5 seconds, ending slightly above and to the side of the building.
- Respect "Reduce motion" in macOS settings: no camera drift, shorter transitions.

## Words

- Plain and calm: "Spotlight is re-indexing your files." Not "CRITICAL: mds_stores CPU spike detected."
- Numbers with units people know: "2.1 GB", "340% CPU (about 3.5 cores)".
- Notices and why chains never shame the user for what they run.

## Don't

- No blur, bloom or glow.
- No colour outside the tables above, no rainbow scales for load, no gradients on panels, no glassmorphism blur stacks.
- No more than one Alarm-coloured thing at a time.
- No process names in the share screenshot unless labels are turned on.
- No emoji in the UI.
