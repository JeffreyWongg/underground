---
name: look
description: The visual bar for Underground and how to reach it, a hand-drawn motherboard that is also a city. Use before changing anything people see: the city, its colours, wires, labels, panels, screenshots or the launch clip.
---

# The look

**Don't copy. Underground must look like nothing else.** Jeffrey, 2026-12-28, on seeing a version that followed the reference closely: "make it unique and dont copy. we dont like copycats." The direction he described: a motherboard that's also a city, showing the computer's real parts and how everything flows between them, perhaps hand-drawn. He approved it the same day: docs/specs/2026-12-28-drawn-board.md. Colours, type and shapes are in docs/DESIGN-RULES.md.

Use the reference below for its standard of craft (real data, clarity, detail), never for its style: not its dark neon chip, its layout or its panels. If someone could mistake a screenshot of ours for theirs, it's wrong.

**The reference: https://cpu.vuktacic.com/** (vcpu by Vuk Tacic, code at github.com/vuktacic/vcpu). Jeffrey, 2026-12-28: "a prime example and very good example of what we are striving for." It's a real chip layout in 3D that lights up as a program runs, with live tables around it.

Our subject is a whole Mac drawn as a city, and we take no code, assets or screenshots from it.

## Why it works

1. **The structure is quiet, and only activity stands out.** When something changes colour, it means something.
2. **One colour per part.** Each region has a hue, and its wires, outline, label underline and table rows all use it. You learn the map in seconds.
3. **Density from fine detail.** Thousands of thin, straight, right-angled wires in stacked layers. Rich from afar, and still sharp up close.
4. **Everything drawn is real.** Nothing is there only to decorate.
5. **Crisp.** No lens blur, no haze over the subject, no heavy bloom.
6. **The numbers sit next to the picture.** Flat tables around the view, split by hairlines, with monospace numbers. No floating cards over the subject.
7. **Quiet words.** Short white labels on black plates. Plain sentences.

## How that maps to Underground

| Principle | Ours |
|---|---|
| Real parts, not decoration | Processor, memory, storage, graphics, battery and port as places (`partPlan.ts`, `Parts.tsx`) |
| One colour per part | `DISTRICT_HUE` and `PART_HUE` in `theme.ts`, each with a day and a night value |
| See it flow | Cables and parcels, only for what's measured (`flowsOf` in `partPlan.ts`, `Cables.tsx`) |
| Busy stands out | Stronger colour, denser hatching, lit windows (`ink.ts`), never a glow |
| Drawn by hand | Outlines from the depth buffer, wobbled and drawn twice (`InkEffect.tsx`); sample whole pixels only, or flat ground looks marbled |
| Words beside the picture | Labels with pointers, in the one typeface (Avenir Next) (`labelPlan.ts`, `Labels.tsx`); notes in the corners and numbered markers on the busiest buildings (`src/ui/Sheet.tsx`). Never a bar on top with tables below: that's the reference's layout |

Commit each visual change on its own as soon as it works (`small-commits` skill): one for the colours, one for a new part, one for a panel.

## Before you call a visual change done

1. Open the reference and our city at the same window size, and screenshot both (headless Chrome, `VITE_FIXTURE=calm npx vite --port 1420`). Side by side: is ours as clear and as detailed, and clearly its own thing?
2. Look at ours from three distances: the opening view, one district, one building.
3. Answer each question. A "no" is something to fix:
   - Squint: do the busy things stand out, and only those?
   - Can you tell which neighbourhood anything belongs to by colour alone?
   - Is it still detailed when you zoom in, and still readable when you zoom out?
   - Does every coloured-in or moving thing stand for a real process, part, event or connection?
   - Are lines sharp, with no blur or shimmer?
   - Does any panel cover the city?
4. Check `tab-storm`, `large`, `roads` and `weather` (night, flood, cracks) too: a look that only works on a calm city isn't finished.
5. Measure fps if you added geometry (perf-check skill). Never guess it.
