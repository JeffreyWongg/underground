# The drawn board (approved by Jeffrey and built, 2026-12-28)

Jeffrey, 2026-12-28: don't copy vcpu's style, make it unique; maybe hand-drawn like Excalidraw; show the real parts of the computer; combine a city with a detailed diagram so you can see how everything flows and works together.

**Idea:** your Mac's motherboard as a city, drawn by hand in ink, and it's alive. Pictures: docs/concepts/drawn-board-day.png and -night.png (made-up numbers).

## The parts, and the data behind each

| Part | Drawn as | Real data |
|---|---|---|
| Processor | One tower per core on a plinth | each core's load |
| Memory | Storage racks filled with stacks, one colour per kind of app | each app's memory, memory pressure |
| Storage | Warehouses | free space, each process's reads and writes |
| Graphics | Rows of small identical halls | power in watts only (we have no load figure) |
| Battery | Cells that empty | percent, charger |
| Network | A port at the board's edge, with cables to a cloud per company | connections, bytes per second |
| Apps | Neighbourhoods of buildings, one per process | as now |

## Flows

Cables with moving parcels between an app's neighbourhood and the part it's using: processor (CPU), storage (disk), memory (footprint), port (network). Thickness and speed follow the measured amount; nothing is drawn when nothing moves. Click one to see which process it is.

macOS doesn't tell us which core a process runs on, or its memory traffic, so we never draw either. The board is a diagram, not Apple's real layout.

## Style

- Paper and ink: slightly wobbly outlines, hatching for shade, denser hatching for busier. Flat colour, no glow.
- Things draw themselves in when they appear and are rubbed out when they go.
- Handwritten labels on the drawing; plain type for tables. (Needs a font we may ship: the mock uses a macOS one.)
- Daylight stays battery: paper by day, blueprint by night.

## Kept

Still real 3D you can orbit and fly through. Collector, Why?, notices, watches, the dock and camera tours stay. Events are redrawn in ink: cranes, collapse, flood, cracks.

## Steps (each committed on its own)

1. Ink and hatching for buildings and ground; paper and blueprint.
2. Board layout with the parts as places.
3. Flows with parcels.
4. Labels and pointers, dock restyled, draw-in and rub-out.
5. Events in ink; measure fps in the app.

Built differently from the plan: memory has no cable (its stacks show who holds it), cables stay visible but thin and still when nothing moves, buildings rise and sink rather than being drawn and rubbed out, and labels use Noteworthy, which comes with macOS. fps in the app window is still to be measured.
