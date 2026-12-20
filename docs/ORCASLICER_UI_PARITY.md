# OrcaSlicer v2.5.0 desktop UI parity map

This is a source-based implementation map for the browser UI. The desktop GUI is wxWidgets-based; it is not compiled into the headless WebAssembly engine. The browser interface therefore needs a deliberate web implementation of the same workflows and visual hierarchy. It must not be represented as pixel-identical until compared against desktop screenshots at matching resolution and theme.

## Verified upstream structure (tag v2.5.0)

Source: `src/slic3r/GUI/MainFrame.cpp`.

- In the editor layout, the native notebook creates Home (when editor mode is enabled), Prepare, Preview, Device, optional Multi-device, Project, Calibration, and plugin pages.
- The Old layout inserts Prepare and Preview immediately after Home (or at the start if Home is absent).
- Design is conditional on the optional CAD feature and is not part of the default layout.
- Prepare and Preview share the Plater page; switching tabs changes the active 3D toolbar mode and preview behavior.
- The application has a distinct Device/Monitor page and optional web-device page.

Source: `src/slic3r/GUI/Tab.cpp`.

- Preset/settings UI is a native panel with preset selection, save/delete/search controls, category pages, option groups, and printer/filament/process configuration.
- The sidebar is not merely a generic static form; it is tied to preset/config state and the active Plater.

Source: `src/slic3r/GUI/Plater.cpp` and `GUI_ObjectList.cpp`.

- Plater combines the 3D canvas, object/volume/instance list, plate selection/management, plate toolbar, object context operations, and the settings sidebar.
- The viewport uses the native GLCanvas3D/Gizmo system. A web port must implement camera, picking, transform gizmos, selection, and render-state synchronization rather than only draw a decorative plate.

## Browser implementation status

The published Prepare page has a Three.js WebGL viewport with local STL, OBJ and 3MF loading, model selection/picking, a transform gizmo, XYZ/rotation/scale inputs, deletion, Fit, and **working 3D/Top/Front camera views** (Z-up; the Front view looks along +Y from the -Y side). The camera buttons adjust only the viewport; they do not modify model transforms or invoke a native project operation. The browser also supports **drop selected STL/OBJ to bed**: the minimum world-space geometry Z is moved to the viewer's logical build plate Z=0 while X/Y, rotations and scaling remain unchanged. The command is restricted to loose meshes (not 3MF) and remains browser-only, without native arrange/collision handling or project saving. Real Chrome tests exercise source and duplicated mesh placement independently. The browser also supports **duplicate selected STL/OBJ**, making a second independently selectable scene object offset by +20 mm in X and Y while sharing read-only geometry buffers and cloning materials for isolated highlighting. Source and duplicate transforms can be edited or deleted independently; the source file is unchanged. This is viewer-only (no native project instance/save), and duplication remains **disabled for 3MF** until native instance/volume semantics are validated. The real Chrome UI smoke exercises duplicate, independent edits, and deletion. These remain **browser-only edits**, not native OrcaSlicer project edits or a desktop-accurate viewport. Slice, profile selection and unsupported tabs remain disabled on the public page. A separate explicit isolated-localhost lab exercises the WASM candidate without publishing that engine.

Navigation now reflects the v2.5 desktop page families: Home, optional Design, Prepare, Preview, Device, Multi-device, Project and Calibration. Unsupported pages remain disabled rather than pretending to work.

## Required work for close visual/behavioral parity

1. Compare reference screenshots from the official v2.5.0 desktop app at fixed window size, scale factor, and dark/light theme. Record panel widths, toolbar height, spacing, typography, icons, and tab order.
2. Recreate the native top-level hierarchy: app/menu and toolbar, workspace notebook, Plater toolbars, plate strip, object tree, parameter sidebar and status area.
3. Extend the existing WebGL viewport and STL/OBJ/3MF import beyond basic camera, object picking and transform tools to match native scene hierarchy and view behavior.
4. Connect the engine session, project manifest, native transforms, arrange/auto-orient, profiles and slicing.
5. Implement Preview with layer/toolpath visualization and G-code controls.
6. Implement device, calibration, project and optional plugin workflows only where their browser permissions/backends exist.
7. Add screenshot-based visual regression at defined desktop viewport sizes and interaction tests for every enabled control.

## Important technical constraint

The native UI is implemented with wxWidgets, GLCanvas3D, native event loops and platform integrations. Those widgets cannot simply be displayed in a browser by compiling the current headless WASM engine. A browser-native UI can reproduce the layout and behavior, but pixel-perfect matching and full behavioral parity require a substantial, staged frontend port. Do not claim completion based on a similar-looking mockup.


## 2026-11-23: viewer-only transform Undo / Redo

The public Prepare workspace now provides bounded (50-step) Undo / Redo for
**browser transforms only**: numeric position/Z rotation/XYZ scale edits,
TransformControls drag gestures and Drop to bed. It restores position,
quaternion, scale and the viewer-modified flag. New edits invalidate redo.
Importing clears the transform stack. Deleting a native 3MF build item in the isolated viewport also clears earlier
history but now supports viewer-only Undo/Redo of that deletion. No native
project changes are performed. Loose STL/OBJ duplication **and deletion**
clear earlier transform history but create reversible structural actions:
Undo removes only the copy from the viewport and Redo restores the *same*
copy, including its independently cloned materials and transforms. Undo of a
loose-mesh deletion restores its original scene object, transform, identity and
list position; Redo removes it again, even when it was the final object.
New editing after an undone structural action discards that Redo. No deleted
mesh is reloaded from disk, and the source file remains unmodified.
3MF duplication remains
disabled; native 3MF instance or project history is **not** supported. Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y work
outside editable fields; input elements keep native text editing shortcuts.

These controls never rewrite source STL/OBJ/3MF files or native projects.
The pure history unit tests and real Chrome UI tests run in
`browser-e2e.yml`. This does not reproduce the native OrcaSlicer command
history, undo imports, native 3MF project edits or deletions, or certify native 3MF editing.
The public WASM slicing function remains disabled.

## 2026-11-23: reversible 3MF viewport deletion (not native editing)

The browser's 3MF *displayed scene* can now be removed and restored with
Undo/Redo without reparsing or overwriting its source file. In normal public
Prepare mode, the ThreeMFLoader scene is one viewport item. Under the explicit
localhost, COOP/COEP-isolated `?engineLab=1` diagnostic, individual Core build
items can be detached and restored to the same source root, including its
original relative child order and the special case of deleting the final
build item and temporarily removing the root from the Three.js world.

This operates only on the existing in-memory Three.js object references.
It does **not** change 3MF Core build transforms, the native/WASM one-slicer-api
manifest, project metadata, native save/export or slicer print geometry.
Imported 3MF source bytes remain untouched. Other viewer history is still
cleared on structural deletion, so this is **one reversible deletion action**,
not a complete project command stack. 3MF duplication remains unsupported.

The browser CI generates an independent synthetic Core 3MF with two build items,
tests deletion/Undo/Redo in regular Chrome and isolated Chrome, and checks that
a final-child deletion can be reversed without losing the scene root. The
public Pages deployment still does not enable unverified WASM features.


## 2026-11-25: frame all visible Prepare models

The v2.5.0 source-pinned [MainFrame.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/slic3r/GUI/MainFrame.cpp) describes selecting a camera direction and zooming to all objects. [GLCanvas3D.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/slic3r/GUI/GLCanvas3D.cpp) distinguishes volume and selection bounding boxes. In the browser, the 3D/Top/Front direction controls and the explicit Fit all button now frame the union of the current viewer entries' world-space bounding boxes, not merely the selected entry. Fit retains its selection-specific behavior; empty Fit all falls back to the plate view. This changes only the camera, never selection, history, geometry, source bytes, native state or WASM enablement. The existing real Chrome regression checks a displaced duplicate, selection/transform/history preservation and empty-scene behavior. This is an independent browser implementation, not pixel-level desktop camera parity or orthographic projection.


## 2026-11-25: perspective fit for deep models and narrow viewports

The source-pinned desktop [Camera.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/slic3r/GUI/Camera.cpp) projects box vertices into camera axes to calculate viewport zoom. The independent browser perspective fit now accounts for the near face of deep bounds in Top/Front and the narrower frustum angle in 3D (conservative enclosing sphere). The orbit distance limit expands when needed. Four analytic regressions cover deep, narrow, small and invalid bounds; existing Chrome interaction tests remain enabled. This is not desktop camera equivalence, and distant geometry fog and interactive resizing are outside this test. No engine activation or source-file edits.

## 2026-11-25: additional axial Prepare directions

The pinned [Camera.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/slic3r/GUI/Camera.cpp) selects left from -X, right from +X and rear from +Y, with +Z up. The browser now has these three additional direction buttons in the viewport, a selected-direction label and direction-specific perspective framing (side view uses Y width and X depth). The existing 3D/Top/Front controls remain. Unit tests cover the axis vectors and side/rear framing; the Chrome regression checks direction selection, single active button, label and unchanged model transforms. The native directional views may be orthographic; the browser is still perspective. Bottom and top-front remain unimplemented; the double-sided plate would obscure a bottom view. No native editing or WASM activation.


## 2026-11-25: underside Prepare camera

The pinned [Camera.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/slic3r/GUI/Camera.cpp) defines Bottom as -Z with -Y up; [GLCanvas3D.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/slic3r/GUI/GLCanvas3D.cpp) distinguishes above/below bed rendering. The browser adds Bottom with the same axis convention and perspective fit shared with Top. Its simple bed is front-facing only, grid visibility follows actual camera height, and the plate border remains visible from below. This independent rendering choice prevents the opaque browser plate from hiding the model underside. A unit regression checks axis and framing; the Chrome regression checks unchanged transforms, active button and actual rendered cube/bed contrast from below. This is not native orthographic projection, native bed rendering, 3MF editing, or public WASM activation.


## 2026-11-25: explicit orthographic Prepare projection

The pinned [Camera.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/slic3r/GUI/Camera.cpp) supports perspective and orthographic projections and automatically selects orthographic for axial directions unless the user has explicitly selected a projection. The browser implements an explicit Ortho toggle while preserving the existing perspective default and chosen view direction; toggling reframes all visible models. The active Three.js r180 camera is shared by rendering, picking and TransformControls, and OrbitControls is recreated when the camera or up axis changes (r180 caches the up-axis quaternion). Orthographic fit uses projected axial extents or an enclosing sphere for oblique views, and a narrower viewport preserves both fitted spans. Unit tests cover axial depth independence, portrait fit and invalid bounds; the Chrome regression checks rendering, wheel zoom, switching back and transform/history preservation. Native automatic projection selection, exact native zoom factors, pixel-level parity, native editing and public WASM activation remain out of scope.


## 2026-11-25: optional automatic camera projection

The pinned [Camera.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/slic3r/GUI/Camera.cpp) implements `auto_type`: axial direction selection always chooses orthographic and clears the manual hold, while an oblique direction chooses perspective only when that hold is clear. [AppConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/AppConfig.cpp) defaults `auto_perspective` to false. The browser Auto button implements this direction-selection policy for the existing seven directions; it is off at page load and changes only future direction choices, not model state. The explicit Ortho button sets the manual hold. Tests cover both projection policies, manual hold/release, and unchanged model transforms. This preference is session-local; native configuration persistence, top-front view, free-orbit automatic transitions and exact camera parity remain out of scope. No public WASM activation.


## 2026-11-25: center selected loose mesh on viewer plate

The pinned [Selection.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/slic3r/GUI/Selection.cpp) implements `Selection::center()` by translating selection bounds to the active plate center in XY only. The independent browser Center command moves one loose STL/OBJ using its transformed world geometry bounds to the fixed viewer plate center, preserves Z/rotation/scale and creates one reversible viewer transform. A no-op does not add history. The Chrome regression checks the displaced duplicate, unchanged source, Undo/Redo, no-op, and disabled state for empty/3MF scenes. This is not collision-aware arrangement, native model editing, multi-plate centering, printability validation or public WASM activation.


## 2026-11-25: numeric X/Y rotation and precise loose-mesh drop

The pinned [Selection.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/slic3r/GUI/Selection.cpp) uses instance minimum Z in `get_drop_min_z()` and translates by its negative in `drop()`. The browser previously used the transformed local bounding box, which can overestimate the actual extent of a tilted non-box mesh and leave it floating. Drop to bed now uses Three.js r180's precise transformed geometry bounds and refuses an active gizmo drag. New numeric X/Y Euler rotation inputs make tilted loose STL/OBJ edits reproducible and participate in existing quaternion-based Undo/Redo. A synthetic sloped tetrahedron tilted 45 degrees has actual minimum Z = 20/sqrt(2) mm but its cached-box minimum Z is zero; the Chrome regression verifies the actual correction, history, no-op and unchanged other axes. New numeric X/Y inputs are disabled for 3MF; no native 3MF editing, exact desktop Euler convention, print safety or public WASM activation is claimed.


## 2026-11-25: explicit loose-mesh placement check

The pinned desktop [GLCanvas3D.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/slic3r/GUI/GLCanvas3D.cpp) calls native build-volume outside checks. The independent browser Check placement command instead checks the selected loose STL/OBJ's precise world vertex bounds against the fixed 256 × 256 mm viewer plane, reports minimum Z relative to the logical bed, and counts positive-area XY AABB overlaps with other loose meshes. Edge touching is not overlap. It runs only on demand, clears the report on selection or transform updates, and changes no scene state or history. Mixed 3MF scenes, invalid bounds and more than 64 entries are unavailable. The Chrome regression covers centered duplicates, separated models, rotated contact, outside placement, history preservation and disabled 3MF operation. This is not native build volume, actual collision detection, printer clearance, height-limit or printability validation; no public WASM activation.


## 2026-11-25: selected loose-mesh free-space placement

The pinned [ArrangeJob.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/slic3r/GUI/Jobs/ArrangeJob.cpp) separates selected and unselected instances and uses native arrange polygons. As a limited, independently implemented first step, Find space translates only the selected loose STL/OBJ in XY to the nearest feasible axis-aligned bounding-box position with a fixed 5 mm viewer margin and separation from fixed obstacles. The bounded candidate search uses actual transformed geometry bounds, does not rotate or move other objects, and is one viewer Undo/Redo action. If there is no fit or invalid input, nothing moves. Empty/3MF/mixed scenes and more than 64 entries are excluded. Tests cover exact overlap, already-clear, outside, oversized, blocked and invalid geometry as well as actual Chrome interaction. This is not native polygon nesting, full plate arrangement, print-head clearance, printability or public WASM activation.

## 2026-11-25: greedy all-loose-mesh viewer arrangement

The pinned [ArrangeJob.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/slic3r/GUI/Jobs/ArrangeJob.cpp) supports arranging all instances when selection is empty, using native polygons and plate constraints. The independent browser Arrange all button instead plans XY AABB moves for 2–64 loose STL/OBJ entries, placing larger footprints first with deterministic input-order ties, 5 mm viewer edge/separation clearance, and no rotation. Already-clear layouts are unchanged; an unsuccessful greedy pass applies no partial moves and does not prove that no packing exists. All changed snapshots form one bounded undo/redo action, retaining selection and other transform axes. Tests exercise pure packing, batch history and actual Chrome interaction. Mixed/3MF scenes remain excluded. This is not native nesting, printer-specific bed/clearance, multibed arrangement, printability or WASM activation.


## 2026-11-26: bounded fallback orders for viewer arrangement

The independent viewer AABB planner preserves its previous area-first result on success, but retries a failed plan with distinct width-first and height-first orders (at most three attempts). Each attempt starts from empty temporary placement, and no partial result is applied. Zero-displacement feasibility now bypasses candidate-grid enumeration. Tests cover a three-rectangle fixture where the former order fails but a fallback fits, its transpose, deterministic results, 64 clear objects, and impossible/invalid plans. The source-pinned [ArrangeJob.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/slic3r/GUI/Jobs/ArrangeJob.cpp) uses actual polygons, plate and exclusion constraints; these independent fixed-viewer AABB heuristics are not native polygon nesting, a complete packing search, printer clearance, or printability validation. No native engine, 3MF project or Pages WASM enablement change.


## 2026-11-26: corner-seeded fallback for viewer arrangement

A centered first footprint can prevent any of the three previous greedy orders from packing two identical rectangles, even when the plate has sufficient space. After every original order fails, the viewer now retries each distinct order with the first footprint preferred at the lower-left usable plate corner. All moves remain XY-only, and no partial placement is applied. The maximum is six distinct plans, and already-clear and previously successful plans are unchanged. Unit regressions cover two equal tall footprints and their transpose on a translated bed, deterministic moves, exact clearance, and idempotence. The pinned [ArrangeJob.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/slic3r/GUI/Jobs/ArrangeJob.cpp) uses native polygons, exclusion volumes and plate constraints; this independent AABB fallback is not native nesting, exhaustive packing, multi-plate planning or printability validation. No engine, project source bytes or WASM enablement change.


## 2026-11-26: vertically bounded viewer object list

The corner-seeded arrangement browser regression exposed an independent UI defect: after importing a third loose mesh, the horizontal flex object list overflowed the sidebar and the 3D canvas intercepted its pointer events (run [45726868714](https://github.com/temesotejam/layer-workbench/actions/runs/45726868714)). The object tree now stacks full-width nonshrinking rows vertically, constrains names, and scrolls within the sidebar while keeping the empty state centered and the plate footer fixed. The Chrome regression explicitly checks row bounds, vertical order and real hit testing before selecting all three items and asserting atomic arrangement failure. This is an independent browser list layout, not a port of the pinned desktop [GUI_ObjectList.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/slic3r/GUI/GUI_ObjectList.cpp) hierarchy, volume editing, native placement or print safety. No WASM change.


## 2026-11-26: remaining three corner seeds for viewer arrangement

The fixed-viewer AABB planner retains the original unseeded and lower-left
attempts in the same order. Only if all fail, it tries lower-right, upper-left
and upper-right as first-footprint seeds with the same three sort orders.
At most fifteen distinct plans are considered, with no partial edits on
failure. Three deterministic four-footprint fixtures exercise the new
fallbacks, translated beds, clearance, input immutability and idempotence.
The pinned [ArrangeJob.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/slic3r/GUI/Jobs/ArrangeJob.cpp)
uses native arrangement polygons and enables rotations through native settings;
this limited browser fallback remains XY translations only, not native
nesting, exhaustive packing, printer clearance, printability or WASM activation.


## 2026-11-26: explicit selected-mesh quarter-turn placement fallback

The pinned [ArrangeJob.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/slic3r/GUI/Jobs/ArrangeJob.cpp) includes native rotation in arrangement results. The independent viewer adds a separate Find space + 90° command for one loose STL/OBJ. It prefers the existing XY-only solution, and only if none exists tries a positive 90-degree rotation around the object's world-Z pivot. The AABB is computed analytically by swapping the world extrema around that pivot. Fixed obstacles, Z and scale are unchanged; one viewer undo/redo restores both translation and quaternion. Failed plans do not edit the scene. Unit and actual Chrome regressions exercise a narrow strip that requires rotation, preservation of the original orientation when feasible, fixed obstacles, no-op and 3MF exclusion. This is not native polygon nesting, arbitrary rotation optimization, multi-object rotation, real printer clearance, printability or WASM activation.


## 2026-11-26: bounded all-mesh quarter-turn fallback

The source-pinned [ArrangeJob.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/slic3r/GUI/Jobs/ArrangeJob.cpp) sets native allow_rotations from enable_rotation. The independent viewer adds explicit Arrange all + 90° for 2–6 loose STL/OBJ meshes. It preserves an ordinary XY plan when feasible and otherwise tries up to 63 orientation subsets in increasing number of turns, using the existing bounded AABB planner for each. World-Z pivots are used; Z and scale stay fixed. A single batch history action restores both positions and quaternions. No result is applied on failure. Unit and Chrome fixtures use perpendicular rectangles that cannot fit without changing orientation. This is not native polygon nesting, continuous-angle or exhaustive packing, printer clearance, native project editing, printability or WASM activation.


## 2026-11-26: bounded projected convex-hull placement diagnostic

The pinned [ArrangeJob.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/slic3r/GUI/Jobs/ArrangeJob.cpp) uses native arrangement polygons and exclusion constraints. As a first independent shape-aware diagnostic, Check placement now refines positive-area XY AABB candidates using convex hulls of actual world-transformed loose-mesh vertices and a separating-axis test. A separated hull pair is excluded from the candidate count; contact or overlapping hulls remain candidates, and unsupported/over-budget geometry is reported as unavailable, never clear. Total extra vertex processing is capped at 50,000 and each hull at 256 vertices, with no subsampling. Unit regressions cover overlapping AABBs with separated triangular projections, containment, contact, translated coordinates and invalid/oversized inputs; existing real Chrome placement assertions verify the new status. This is not native polygon nesting, exact concave footprint intersection, clearance, 3D collision, printing or WASM activation. Arrangement decisions, source files and transforms remain unchanged.


## 2026-11-26: bounded selected convex-hull translation fallback

The source-pinned [ArrangeJob.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/slic3r/GUI/Jobs/ArrangeJob.cpp) uses native arrange polygons and exclusion constraints. The independent ordinary Find space button now preserves the existing AABB solution when available and otherwise tries up to 100 deterministic XY translations of the selected loose mesh, using its actual projected convex hull and those of at most eight fixed obstacles. Every accepted translation has the fixed 5 mm viewer-bed margin and a normalized separating-axis projection gap greater than 5 mm for every obstacle. The latter is a conservative sufficient condition for Euclidean clearance, not an exact distance optimizer. The existing shared 50,000-vertex budget applies and each participating hull is limited to 32 vertices. Unsupported, degenerate, oversized or blocked geometry refuses the fallback without any edits. Z, rotation, scale, source bytes and other objects are unchanged; the same single viewer history edit applies. Unit and Chrome fixtures exercise opposite triangular tetrahedral projections that cannot fit as AABBs. The fallback is a coarse grid, not exhaustive native nesting, concave-polygon packing, printer-specific clearance, 3MF editing, G-code validation or public WASM enablement. Explicit rotation and batch arrangements are unchanged.


## 2026-11-26: bounded batch convex-hull translation fallback

Ordinary Arrange all preserves a successful AABB plan. Only after failure, for 2–6 loose meshes directly parented to the viewer world, it tries the existing projected-hull clearance primitive in up to fifteen deterministic greedy orders/corner seeds. A zero-move hull layout is preserved. Each hull is limited to 32 vertices and the shared reader to 50,000 total vertices. All offsets are planned before one batch history operation; failed, unsupported or out-of-range plans leave every object unchanged. Unit and Chrome tests cover opposing triangular projections, translated beds, clearance, idempotence and atomic history. The pinned ArrangeJob.cpp uses native arrange polygons and printer exclusion constraints; this remains an independent fixed viewer-plane approximation, not native nesting, printer clearance, concave packing, rotation optimization, 3MF editing, printability or WASM activation.


## 2026-11-26: selected projected-hull quarter-turn fallback

The explicit Find space + 90° command preserves its previous AABB results. Only on failure it tries the existing bounded projected-hull translation and, if needed, a positive world-Z quarter turn about the selected loose mesh pivot followed by translation. The same conservative 5 mm separating-projection gap, 32 vertices per hull, eight fixed obstacles and shared 50,000-vertex budget apply. The command keeps Z, scale, fixed obstacles and source bytes unchanged; no edit is made when search fails. Unit and Chrome regressions exercise upper-corner triangles, translated pivots, clearance and reversible transforms. Source-pinned ArrangeJob.cpp uses native polygons, rotations and exclusion constraints; this independent viewer fallback is not native nesting, batch hull rotation, concave packing, arbitrary angles, printability or WASM activation.


## 2026-11-26: bounded batch convex-hull quarter-turn fallback

Explicit Arrange all + 90° preserves existing AABB results. Only after failure, it tries the existing translation-only hull planner (2–6 meshes) and then, for 2–4 meshes, up to fifteen positive world-Z rotation subsets ordered by increasing number of turned meshes. Each subset uses the existing bounded greedy hull planner and conservative 5 mm separating projection and bed margin. Limits remain 32 vertices per hull and 50,000 shared input vertices. Rotation is about the actual loose mesh pivot; all offsets and quaternions are planned before one batch history edit. No edits on failure. New unit and Chrome fixtures exercise triangular projections, translated pivots, no-op and undo/redo. The source-pinned ArrangeJob.cpp uses native polygon placement and printer-specific exclusion constraints; this is independent viewer-only bounded search, not native nesting, arbitrary angles, concave packing, printability, 3MF editing or public WASM activation.


## 2026-12-20: source-command prefix for the isolated 2D Preview

The pinned v2.5.0 [GCodeViewer.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/slic3r/GUI/GCodeViewer.cpp#L2584) has a sequential-view range and move-slider update. As a small independent first step, the localhost diagnostic's 2D canvas can now display a prefix of represented G-code source commands assigned to the selected destination-Z layer. The parser's opt-in source-line metadata keeps all tessellated chords of one arc atomic and interleaves supported stationary retract/unretract events. The prefix is evaluated before feature filtering; the full project frame is retained. Changing layer resets to full; data without complete ordered source-line metadata disables the control.

This is deliberately 2D-only; the 3D canvas retains its existing layer and feature selection. It is not a complete execution timeline, time estimate, native sequential marker, or replay of omitted firmware commands. No public WASM activation, engine changes or G-code safety approval.

## 2026-12-20: shared source-command prefix in isolated 3D Preview (candidate)

Follow-up to the 2D prefix: the selected destination-Z layer uses the same source-line cutoff in 3D, including nonplanar moves and stationary points. Earlier visible layers remain complete. Each existing line, indexed-envelope, instanced-envelope and point batch retains its sorted source-line index; changing the prefix changes only draw ranges/instance counts, not geometry allocation or camera framing. A singleton moved into expanded geometry keeps its source order through index-block insertion. Filter/palette/geometry-mode changes preserve the current prefix; layer changes restore full range. Legacy data with missing source-line metadata remains full. The pinned native GCodeViewer sets a libvgcode visible vertex range; this independent command-granularity implementation is not native move-by-move parity, elapsed time or production WASM activation.


## 2026-12-20: represented command endpoint readout (isolated Preview)

The pinned [GCodeViewer.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/slic3r/GUI/GCodeViewer.cpp#L2584) uses a current vertex and G-code IDs for sequential viewing. The independent browser lab now reports the selected represented source-line endpoint XYZ (mm), including the final tessellated chord of an arc or a stationary retraction event. The readout is independent of the path filter, unavailable at a zero prefix or without validated source ordering, and cleared on reset. Layer changes select that layer's full prefix. Unit and isolated Chrome regressions exercise the endpoint, arc, event, nonplanar travel, filter, layer changes and legacy/clear cases. This is a textual readout only, not a rendered 3D nozzle model, real machine position, firmware simulation or time estimate. No public WASM activation, engine or G-code modification.


## 2026-12-20: optional 2D represented endpoint marker (isolated Preview)

The existing represented source-command endpoint readout now has an opt-in cyan ring in the 2D canvas. It uses the fixed project XY mapping and remains independent of feature filters and path counts, including a represented nonplanar command's destination when it lies inside the existing frame. Missing metadata, zero prefix and nonfinite or off-canvas points draw no ring; no clipping-to-edge or frame expansion is performed. It defaults off and resets on new data or clear. The isolated Chrome regression samples actual cyan pixels for the first travel endpoint, arc endpoint, stationary event and filtered view, and checks absence on zero prefix, legacy data and clear. This is a separate independent visualization of the pinned GCodeViewer sequential vertex concept, not native 3D nozzle geometry, time simulation or real machine position. No public WASM activation or engine changes.


## 2026-12-20: shared 2D/3D represented endpoint markers (candidate)

The localhost-only optional 2D marker now shares its checkbox and validated command endpoint with one independent screen-sized cyan WebGL point at the represented XYZ. The 3D point is intentionally drawn over other geometry, respects camera projection, and is not a nozzle model or a physical clearance indicator. It is outside all path batches, changes no counts, and does not rebuild geometry, reset the camera, or affect G-code. Zero prefix, legacy data, new data and clear hide it; filter/palette changes preserve the selected endpoint. The isolated Chrome gate samples actual framebuffer pixels at independently projected fixture coordinates and tests off/on, arc, stationary event, filter and 3D layer changes. The pinned [GCodeViewer.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/slic3r/GUI/GCodeViewer.cpp#L2584) uses the native current vertex and G-code ID; this is an independently written diagnostic, not native marker geometry, actual position, real time or public WASM activation.

## 2026-12-20: optional represented-command playback (isolated Preview)

The localhost-only shared prefix now has an explicit Play/Pause button. It advances one represented source command per 200 ms timer tick at the selected destination-Z layer, using the same 2D/3D cutoff and endpoint path as manual scrubbing. Starting from full restarts at zero; completion stops at full. Manual scrubbing, layer or feature changes, new data and clear stop playback; no source-line metadata disables it. The browser timer is a visualization convenience, not native move timing, full firmware execution or automatic cross-layer playback. The pinned [GCodeViewer.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/slic3r/GUI/GCodeViewer.cpp#L2584) provides a native visible range reference, not evidence of identical playback behavior. No engine, G-code, or public WASM activation changes.


## 2026-12-20: bounded command playback rate (isolated Preview)

The existing opt-in shared 2D/3D prefix playback offers nominal rates of 1, 5 (default) or 10 represented commands per second, one command per timer tick. Changing rate pauses without changing the prefix and cancels the pending timer; explicit Play resumes from that prefix unless already complete. The rate persists across layer/filter changes but resets on new data or clear, and is disabled without ordered source metadata. The isolated Chrome gate checks the actual timer delay, stale-timer cancellation, synchronized completion, invalid-rate fallback and reset. These are visualization rates, not commanded feedrate, actual print duration, native timing or cross-layer replay. The pinned GCodeViewer visible-range reference above is unchanged. No upstream source copied, no engine or public WASM activation changes.

## 2026-12-20: opt-in cross-Z playback for ordered represented groups (candidate)

The isolated Preview can continue from the selected Z to the next Z at the chosen nominal rate, showing a zero prefix for one boundary tick. This is enabled only for two or more nonempty destination-Z groups whose represented source-line ranges are strictly increasing and disjoint, with no unmatched point events. Z hops or interleaved groups, legacy metadata and single-layer input disable the option. It defaults off and resets on new data or clear; changing the option pauses playback. Both sliders, 2D/3D ranges and endpoint remain synchronized. Earlier visible groups remain full in through mode. The pinned GCodeViewer.cpp uses native visible vertex ranges; this independent restricted visualization is not general source-order replay, native move parity, actual elapsed time, firmware simulation or print safety. No engine or public WASM activation changes.
