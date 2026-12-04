# ParkFoundry — Theme Park Layout Builder

A React + TypeScript + Vite starter for designing a top-down theme park layout.

## Run locally
```bash
npm install
npm run dev
```
Then open the local URL printed by Vite.

## Deploy to GitHub Pages
In the repository's **Settings → Pages**, choose **GitHub Actions** as the source.
Push to `main` or run the deploy workflow manually from the Actions tab. The site
is published at https://theodoredacunha.github.io/crowdsim/. If the repository
name changes, update the Vite `base` path to match. Browser-local saved parks do
not transfer between localhost and the published site; export and import them.

## Included
- Top-down park canvas with optional grid, unbounded panning, and zoom
- Select with left-click; Shift+click or left-drag an empty area to select multiple elements. Left-drag a selected element to move the selection and press Delete or use the inspector to remove it.
- Right-click a selected element to copy or delete it, or group and ungroup a multiple selection. Groups select and move together and are saved with the park.
- Selection measurements show the combined footprint area (overlap counted once), plus the width and height of its bounding box. Curves are approximated for the area measurement.
- Drag a selection box to measure its rectangular area, width, and height, even over empty space. Click elsewhere or press Escape to dismiss it.
- Select, move, and resize placed map elements
- Place entrance markers where visitors enter the park
- All areas outside trees, obstacles and building footprints are walkable, including entrances
- Paint bushes, trees, and tall trees by left-dragging with the corresponding tool.
- Draw rectangular or elliptical obstacles by left-dragging, or create a freeform polygon by left-clicking points and selecting Finish polygon. Existing saved obstacles are preserved.
- Rotate items by left-dragging the ↻ handle (15° snap, 16-unit movement snap; hold Alt to disable).
- Terrain & Elevation tab: polygon elevation areas (name, height, color, editable vertices), elevation brush, ramps (auto length/slope), staircases, green elevation shading with a toggle, and validation that flags unconnected level changes. Buildings inherit terrain elevation, with an optional override. Terrain data is stored separately (`terrain` in the JSON); older files load at 0 m. `src/terrain.ts` exposes `elevationAt`, `connectivity` and `validateTerrain` for a future simulation.
- Four preset buildings (ride, restaurant, gift shop, toilet) with distinctive multi-shape footprints, each with at least one entrance
- Separate Building Workshop for composing custom footprints from rectangles/squares, circles/ellipses, and freeform polygons; custom buildings need at least one entrance, placed with the workshop's Entrance tool
- Save custom building designs to a reusable library and add instances to the map
- Undo with Ctrl+Z and redo with Ctrl+Y (or Ctrl+Shift+Z) on the layout canvas (Cmd on macOS)
- Edit selected element name, position, and dimensions
- Autosave to browser localStorage
- Import/export park layout as versioned JSON (`metadata.version` 1.0.0, validated on import with readable error messages; older unversioned files still load)
- Simulation tab: agent-based crowd simulation running directly on the editor's park data. Visitors spawn at entrance markers, navigate a grid-based navigation graph with A* (trees, buildings and obstacles block movement; elevation levels only join through ramps and stairs), visit building doors, and wander when there is nothing to visit. Controls: start/pause/resume/stop, 1×–8× speed, spawn interval, max visitors, dwell time, walking speed, live statistics, click-to-inspect visitors, and debug overlays (walkable areas, graph, routes, destinations). Editing is locked while a simulation is active.
- Simulation code layout: `simNav.ts` (graph + A*), `simBehavior.ts` (swappable `AgentBehavior` interface; General Visitor only), `simMovement.ts` (steering/avoidance), `simSpawner.ts`, `simEngine.ts` (clock + agent ownership, no React), `SimulationView.tsx` (canvas rendering and controls).

## Agent designer, population and visit durations
- **Agent designer** tab: create/duplicate/delete archetypes with interests, behavioral tendencies, reactions, social settings and variation. Stored in `localStorage` and in the exported park file (`agents`).
- **Simulation → Population**: percentage or exact distribution, gradual/immediate spawning, group spawning, global objective and visit-duration bounds.
- **Building inspector → Visit duration**: per-building mode, typical/min/max minutes and distribution (category defaults otherwise). Sampled once per visit and adjusted by bounded visitor modifiers.
- Stored but not yet acting at runtime: group formation, join/leave-group tendencies, curiosity, destination commitment, social/event responsiveness, time-of-day and explicit queue-time modifiers.

## Current scope
This is a layout builder with a first-iteration crowd simulation (a single General Visitor archetype). The node-based behaviour editor, queues and agent needs are not implemented yet; the behaviour interface in `simBehavior.ts` is the extension point. The exported JSON is the hand-off format for the simulation.

## Notes / next steps
- On the layout canvas, right-drag to pan. Scroll to zoom around the pointer; use the zoom controls to zoom or reset the view. The building workshop remains a fixed canvas and uses left-drag to draw shapes.
- The footprint editor currently supports additive shapes. Freeform polygons are created by clicking points.
- Unsupported legacy elements (paths, statues, fountains) are removed when an older saved or imported layout is loaded; other elements and building designs are retained.
- This is a starter implementation, not a production CAD editor. Undo/redo, snapping, collision checks, and robust polygon editing are natural next additions.
- For a future crowd simulator, preserve map coordinates and element types in the exported schema; generate walkable space by excluding tree and building footprints and use entrance markers as entry points.
