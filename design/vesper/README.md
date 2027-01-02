# Vesper / 潮痕

One hand-built planet in a fixed system. It follows the design atlas: the land and sea of
the concept map, the drowned crater ring (环海) with its west breach, the east-lee salt
basins (白脊盐原), and five plants. This round builds the world only. Gameplay comes later.
Everything here runs on the CPU and is checked in node. The game renderer is not involved yet.

| | |
|---|---|
| Host | `MW-0919` 欧拉 伽马-8576星系, `planet-4`, retyped `lush` (`src/world-config.js` → `VESPER_TUNING`) |
| Body | R 1,062 km · 0.17 g · 31 h day · tilt 19° · water ≈ 51% (2.3% of it under shelf ice) |
| Crater | centre 15.94°N −0.40°E, radius 313 km, breach west, rim 4–6 km, floor −300 m |
| Salt | 1.4% of the globe, centroid 16.8°N 70.9°E |

## How it is built

- **Chart:** `tools/vesper/bake-chart.py` reads `source/land-mask.png` and
  `source/surface-albedo.jpg`. From them it writes `src/vesper/chart-data.js`: crust height,
  rock, ice, salt, shelf and albedo, plus the basin frame. Run it with `--check` to measure
  without writing. Near the poles the mask's rows smear into ramps that are no class at all, and
  the ice cap came out full of holes. So beyond 60° the concept's white counts as ice whatever
  the mask says. Pits of a few cells wholly ringed by ice are filled.
- **Landform:** `src/landform/world.js` hands Vesper's tuning to `vesperLandformSpec`.
  `buildLandform` then uses `createChartCrust` in place of the procedural plates. The game's
  own carving, flooding and climate solve run on top of the chart. That gives rivers, rain
  shadow and snow, and it keeps collision, scatter and LOD on the same pure functions as
  every other world.
- **Ground colour:**
  - `VESPER_PALETTE` supplies the land ramp and the seabed stops.
  - `pal.cover` supplies the ten linear ground reflectances.
  - `planet.chartGround` (`src/vesper/attach.js`) paints the salt crust and ice caps. The
    WGSL land cover should take the same terms when the renderer is ported.
  - `planet.chartSea` freezes what lies below sea level under the chart's ice: the shelf, the
    capped land, and the polar water the concept paints white. The landform levels a low
    front down to the water like any coast, which leaves pools in about 6% of the shelf. The
    in-game water surface still needs the same rule when the renderer is ported.
- **Habitat:** `src/vesper/habitat.js` → `habitatAt(planet, dir, out, scale)` returns a
  density for each species. The rules come from the atlas:

  | Species | Where it grows |
  |---|---|
  | 铜卷叶 | tide-pool rims and fog drip |
  | 风梳木 | windward fog belt, 25–1,050 m |
  | 潮扇 | intertidal basalt |
  | 霜绒毯 | snow line and melt runnels |
  | 盐窗囊 | cracks in the salt crust |
  | 叠甲兽 (fauna) | sunny stony shores beside warm water, away from river mouths |

  Over these rules sits the climate (`src/vesper/climate.js`):
  - **Sun:** the year's mean sunlight for tilt 0.33, on the ground's own face. A slope
    facing the equator gets more, one facing the pole less (1.00 at the equator, 0.54 at
    60°, 0.33 at the pole). 盐窗囊 and 叠甲兽 want full sun. 铜卷叶 burns in it and keeps
    to shaded faces. 霜绒毯 holds on longest on faces turned from the sun.
  - **Currents** (`currents.png`): water running poleward is warm and water running toward
    the equator is cold. Cold water also wells up on the eastern shores of the oceans in the
    trades (the Canary, Benguela and Humboldt pattern). Where a cold current meets an onshore
    wind, sea fog rolls in, which feeds 风梳木. A warm current brings moist air and rain to the
    windward coast. 潮扇 is fed by strong, cold, nutrient-rich water, and 叠甲兽 keeps to warm.
  - **Humidity:** the landform's moisture, plus the warm current's rain and the fog.

  The game has no currents map, so it runs without sea fog and its humidity is the ground's own.

  `scale` is the sample footprint in metres. Use 0 for scatter. For a map, pass the cell size:
  the tide bands are only metres wide, so they count as present when the ground in the cell
  spans them.
- **Wind:** the belts match `landform/climate.js`. At the crater's latitude the air moves
  east, so fog comes in through the breach and the salt basin sits in the lee.

## Plants (`src/vesper/flora/`)

Every species module exports `{ id, zh, en, defaults, seeds, params, make, mats }`. A plant
is authored in centimetres and comes out of `make(opts)` in metres, as meshes
`{ name, mat, p, n, uv, rgb, idx }` (see `kit.js`). There are four material classes:
lamina, heart/bark/crust, roots and water. `lod: 1` gives a light version of each plant.

| id | | Size | Reading the plant |
|---|---|---|---|
| `copperCoil` | 铜卷叶 | 15–30 cm | humidity uncurls the leaves. A verbatim port of `Vesper_Viewer_03`: seed 2718 is identical (13 leaves, 123,720 tris). |
| `windHarp` | 风梳木 | 3–5 m | the crown leans downwind (+x) and the claw roots reach upwind. `wind`, `humidity`. |
| `tidalVane` | 潮扇 | 12–22 cm | `open`: under water the fan opens; exposed by the tide it closes into a spindle. |
| `frostWeave` | 霜绒毯 | 2–3 cm | `melt`: wet leaves are wine-red, dry ones grey and curled. The stolons run downhill (+x). |
| `saltWindow` | 盐窗囊 | 5–12 cm | `plump`: pods are full where there is seep and shrivelled on old channels. `salt` is the crust. |

`raster.js` is the viewer's software renderer. `glb.js` exports binary glTF.

### Hand-made assets (`design/vesper/flora/`)

The hand-modelled plants replace the generators in the viewer one by one. A plant comes as two
GLBs, the **trunk** (branches and roots) and one **leaf**, so the leaves can still be placed by code.
The first one is 风梳木 (`windHarp`).

- **Sources** go in `design/vesper/flora-src/<id>/trunk.glb` and `leaf.glb`, exactly as modelled.
  (风梳木: a 24.5k-triangle trunk and a 12.9k-triangle blade, each with 4K textures, ~1 m tall.)
- `python3 tools/vesper/bake-flora-asset.py <id>` (numpy, scipy, Pillow) writes
  `design/vesper/flora/<id>/`:
  - `leaf.glb`: the blade retopologised to a **low-poly card** that follows its S-curve, twist
    and camber. LOD0 has 160 triangles, LOD1 32. The high-poly blade is baked onto it into
    256×2048 maps:
    - base colour, whose alpha is the serrated, knobbed outline (alpha-tested);
    - a tangent-space normal map: the relief of the high-poly plus its own normal map;
    - roughness and metalness.
  - `trunk.glb`: the mesh as modelled plus a clustered LOD1, with textures down to 2K and
    metalness off.
  - `attach.json`: the branch tips. The bake walks the surface from the foot of the trunk and
    keeps the ends the walk cannot go past, ignoring bumps on the rope. Each tip carries the path
    back toward the trunk.
  - `shape.json` and `bark_*`: the trunk **measured for the generator** (scikit-image as well):
    - the spine: a voxel skeleton of the thick part plus mesh slices at the foot, fitted with a
      cubic Bezier;
    - the girth along it, smoothed so roots and limbs do not count;
    - each crown branch as a route off the spine: 36 for 风梳木;
    - the claw roots: direction, reach and thickness;
    - the bark: the trunk unwrapped round its spine (0.3–0.8 of the height), sheared along the
      rope's twist (1.73 turns per unit of height) and cross-faded to tile. It is written as
      base colour, normal, roughness and a height map of the strands.
    - `--only shape` redoes just this part.
- `src/vesper/flora/wind-harp-trunk.js` (`makeTrunk`, pure maths) builds the trunk from
  `shape.json`:
  - the trunk and one tube per branch, in the bark. Each branch grows out from the spine inside
    the trunk, so none floats off it;
  - below a third of the height (`FOOT`, where the flare has closed into one rope), the viewer
    keeps the **modelled claw roots and flare** unchanged. The generated trunk starts inside them,
    as thick as their outer strands, and bends only above the join. Without the model (tests) it
    grows tube roots from the measurements instead;
  - the height map displaces the tube into the twisted strands;
  - **seed 4410 rebuilds the model as measured**, with the same crown branches and the same bend;
  - other seeds move the spine and reuse the branch routes, turned and stretched;
  - 主干弯曲 scales the lean (0 straight, 1 as modelled, 2 double);
  - 冠状分支数量 sets the number of branches (0 = the model's);
  - LOD1 has about a sixth of the triangles.
  The viewer uses it by default. 「用原模型树干」 shows the modelled trunk to compare.
- `src/vesper/flora/wind-harp-asset.js` (`placeLeaves`, pure maths) hangs the leaves from those
  paths, at the tips and back along the upper limbs, as a curtain off the arch (50–72 by seed, more in fog).
  - Each strip is 34–58 % of the tree long, as in the atlas, and stops short of the ground.
  - They are stretched to hang: longer down than across, and narrower than the modelled blade.
  - They swing downwind (+x), more tightly and further out the stronger the prevailing wind.
  - 当下风向 turns the hanging tips on their own: when they point away from where the trunk
    bends, the wind has changed (the atlas's reading of the tree).
  - 雾量 makes the leaves more numerous, longer and glossier.
- `src/vesper/viewer/asset-plant.js` loads the set once. It draws the trunk and the leaves as
  one instanced mesh. The leaves have a cheap back-light term, so the membrane glows with the sun
  behind it. The GLB button does not export this version: the files are the ones above.
- **Parts** (`species.parts = { dir, files }`): a hand-made piece the generator places itself, while
  the rest of the plant stays generated. The viewer loads the part GLBs and passes their extras
  (measurements) to the generator as `opts.parts`. Meshes tagged `part` are drawn in the part's
  material, and the generator's `inst` list places copies of the part's own mesh.
  - **铜卷叶** (`copperCoil/leaf.glb`): the frond is baked flat along the skeleton of its side view
    (a principal curve cuts across the coil). The texture comes from the back face, which carries the
    grooves over more of the blade, and the extras hold the outline's width along the blade. Each
    frond is then a textured card bent along the generator's own coiling curve, so 湿度 still
    uncurls it and 叶片宽度 still widens it. Its texture runs by arc length, at the baked width
    profile. The heart, fibrous roots, sheaths and dew stay generated. The triangles drop from 124k
    to 56k.
  - **盐窗囊** (`saltWindow/pod.glb`): the pod is retopologised to a displaced sphere grid (LOD0
    about 3k triangles, LOD1 about 400). The map is spherical about its centre with the poles on its
    sides, the outermost surface wins, and colour, normal and roughness are baked onto the grid. The
    extras give its length, girth and which way the amber window faces. One copy stands on each
    generated pod: foot on the foot, axis along the axis, window on the window side, and girth set
    by 渗水 / 饱满. The taproot stays generated. There are no crust plates any more and, with the
    modelled pods, no shed sheets: the ground under it is plain. A few dusty grains lie at each pod's
    foot (盐壳). The amber window is found by colour at runtime. It is glossy and lets the sun through
    from behind, with a faint inner glow (`amberWindow` in asset-plant.js).
  - **霜绒毯** (`frostWeave/leaf.glb`, `stem.glb`): the spoon leaf is baked to a 120/24-triangle card
    (`curve: 'plane'`: the PCA plane and a straight axis; the strap fit shreds a broad leaf), with its
    axes in the extras. A copy is placed in every rosette position the generator makes, sized to it.
    On a dry slope the old leaves curl and grey (a per-instance `aOld`). The stolon segment becomes a
    tiling texture (`vesper-stem`) for the generated runners, with its node ring on every node. The
    hair blades are dropped, since the card has its own silver hairs. Rootlets stay generated.
  - **潮扇** (`tidalVane/fan.glb`): the fan is baked in polar coordinates about the stipe top (u the
    angle across it, v out along a rib) onto a cut-out card. The extras describe the open shape:
    its plane, the angle range, each rib's length, a grid of the curl, and the modelled ribs traced
    across the blade. The 浸没 / 展开 slider folds it:
    - 1 is the fan as modelled;
    - 0 is the atlas's closed spindle. The blade gathers round the stipe's axis and is pleated along
      the traced ribs deeply enough to take up its width;
    - in between, the two blend and the pleats deepen.

    The size is the open form's, so closed it stands lower. The dew stays generated.
    **The plant drawn is the uploaded model, whole** (`tidalVane/whole.glb`, `bake_whole`): fan, stipe
    and holdfast in one mesh, nothing cut, so there is no joint to break. meshoptimizer takes it from
    22,901 triangles to 7,326 (LOD0) / 2,288 (LOD1), 1.2 MB, in the fan's frame (x along e1, y along e2,
    z along n, origin at the fan's origin). Each vertex also carries its place in the shut spindle
    (`_CLOSED`, `_CLOSEDN`; `tv_closed` is the same fold as the generator's card at open = 0). The fold
    fades out near the fan's origin, and the stipe and holdfast below it do not move. The viewer's
    material (`fold` in asset-plant.js, on its shadow pass too) blends the two by a per-instance
    `aOpen`, so at 1 the fan is exactly the model. One copy goes on each fan's place with that fan's
    transform (never mirrored: a reflection would turn it inside out), the pad a little sunk. The
    generated fan shape still decides the extra fans' places, the height and the dew, which sits on
    the blade as drawn (shut and open blended the same way) and keeps off its edges. Without
    whole.glb, the card (`fan.glb`) on the generated holdfast and stipe comes back.
  - **风梳木 leaf forms** (风梳木叶片.png): a tree carries one form. 叶片形态 (`form`): 0 picks it
    from the seed (`formOf`; the preset seeds show each twice, 4410 keeps the straps), 1 single
    straps, 2 pinnate, 3 weeping. A pinnate frond is a generated arched midrib with narrow strap
    leaflets in pairs: small copies of the strap's LOD1, scaled along the card's own axes (`axes` in
    leaf.glb). A weeping frond's midrib hooks over and its leaflets hang.
  - **No leaf through another.** Leaf bakes also write a coarse proxy of the card (`proxy` in the
    extras: 3×7 points from the base, column 1 the midrib). As leaves are placed, each proxy is
    tested against those already placed (`Crowd` in kit.js: a hash grid of triangles and a
    triangle–triangle test). One that would cut through another is turned, tilted, shrunk or lifted
    a few times, and dropped if it never fits. 霜绒毯 rosettes are shingled (each ring a little higher
    and more upright than the last) so that nearly all leaves fit. 潮扇's extra fans and 盐窗囊's
    pods are tested the same way; a fan is tested both open and as it is, so the tide never changes
    how many there are.
  - **霜绒毯 rosettes** lie flat: each ring is a little more upright than the last, overlapping the
    one inside it, not lifted off it (the lifted, re-tilted rings read as an exploded rosette). A leaf
    that cannot fit is turned or shrunk, and never stood up. The leaf bake also writes the card's
    edge (`rim` in the extras: 48 points up the left edge to the tip and down the right).
  - **Dew glints** (霜绒毯): no dew beads on the midrib any more (they read as floating). Instead tiny
    droplets sit on the edge hairs: `glints` from the generator, points on each placed leaf's rim,
    each within 0.3 mm of it. They are drawn as small points that flash as the sun, the camera and
    each drop's own phase line up (`glintMat` in flora-view.js), so the fringe twinkles in sunlight.
  - **盐窗囊 roots**: besides the taproot down the crack, every pod has 3–6 fibres of its own from
    its foot, creeping out half buried and then down. The viewer's ground sits at the pods' feet
    (`ground` in the species).
  - `flora.show(id, { procedural: true })` shows the plain generator, to compare.
  - `bake-flora-asset.py` knows what each plant is made of (`PLANTS`): `copperCoil` → leaf,
    `saltWindow` → pod, `frostWeave` → leaf and stem, `tidalVane` → fan, `windHarp` → trunk and
    leaf.
- When the files are missing, as in a public checkout, the viewer falls back to the generator.

### Ground and creatures (`design/vesper/ground/`, `design/vesper/fauna/`)

Not plants, so not generated: the uploads are baked once and shown as they are. The tab is now
**生物与地表资产**, its list grouped 植物 / 生物 / 地表. The entries live in
`src/vesper/viewer/ground-assets.js` (`EXTRAS`); they take the same panel as a plant (seed, sliders,
toggles) and `flora.show(id)` hands them to their own `build`.

- **石块** (`ground/rocks/rocks.glb`): the 21 stones of the scan, each its own mesh
  (`rockNN_LOD0` / `_LOD1` / `_LOD2`, about 86k / 26k / 10k triangles in all), foot on y = 0 and centred, one
  shared 2K basecolor + normal. By default a seeded scatter of 28 (12 of the shapes, the bigger ones
  rarer, half sunk, nestled, none through another); 陈列全部 21 块 lays them all out in rows.
  **Each stone is a closed skin rebuilt from the scan** (`skin` in bake-ground-asset.py). Patching
  the tripo scan's holes always left slits, and many of its openings are 8–12 voxels wide, so the
  3-voxel lids never sealed them. Instead:
  1. `clean_scan` turns inward faces round and drops inner sheets;
  2. the scan is voxelised (200 across the stone), closed by as few voxels as seal it (3 to 36, found
     per stone), filled and opened back. Marching cubes gives a closed, outward surface, and each
     vertex is pulled along its normal onto the nearest point of the scan (over a hole there is none
     near, and the skin bridges it);
  3. meshoptimizer brings it to about the scan's triangle count (at least 2,500), and collapsed fins
     are removed;
  4. one xatlas atlas for all 21 stones (2K). Every texel finds the nearest point of the scan and
     takes its colour, and its normal map as three.js draws it (derivative tangents: T, B the
     surface gradients of u and v, green flipped), re-expressed in the skin's own frame. Where the
     skin bridges a hole (0–1.6% of a stone's texels) it keeps its own normal;
  5. LOD1 is about 30% and LOD2 about 12% (meshoptimizer, seams kept; 85,570 / 25,650 / 9,894
     triangles for all 21).

  Every edge of LOD0 and LOD1 has a face on both sides (the test checks), so the material is
  single-sided again.

  Colour: the scan is a neutral grey (mean linear 0.10 / 0.08 / 0.07); Vesper's ground is an iron
  regolith. Each placed stone is tinted per instance, following the same rule as the terrain's drawn
  stones (ground-detail.js): three in four are the ground's own iron-stained rock (green ×0.81–0.87,
  blue ×0.64–0.74), and one in four is a grey-blue rim rock or dark basalt (×0.84 / 0.88 / 0.98,
  darker). `scanSkin` also settles a thin red dust (linear 0.20 / 0.095 / 0.05) on the faces that
  look up in world space, up to 32%. The viewer's ground under the stones is a regolith tone
  (`#54392c`).
- **叠甲兽** (`fauna/shellback/shellback.glb`): the skinned eight-legged walker (36 joints), 0.98 m,
  with its clips (Eight-leg Crawl, idle). The bake keeps the original rig and animations and only
  shrinks the textures to 2K JPEG. 绕圈行走 walks it on a circle at the speed the feet set (measured
  from the foot bones, 1.4 cm/s, so they do not slide). One walker is framed on its body and the
  camera follows it round (`follow`); several are framed on their whole circle.
- `python3 tools/vesper/bake-ground-asset.py rocks|shellback [--src file.glb] [--out dir]` rebakes
  either from the upload.
- Uploading big GLBs as text: `tools/vesper/glb2txt.ps1` (Windows) splits a GLB into Base64 volumes
  under 25 MB, and `tools/vesper/txt2glb.py` joins and checks them.

## Viewer (`/vesper.html`)

The viewer shows the planet and its plants on their own, in WebGL2, with no WebGPU and no game.
`npm run vesper` serves it on its own at `http://<host>:8001/` (the root is the viewer; maps and
`vendor/` are cached for 10 minutes); the game's `npm run dev:preview` also serves it at `/vesper.html`.
`#flora=windHarp` opens one plant directly. It needs a real server: opened as a file, the browser
refuses the module scripts and texture fetches. If it cannot start (no WebGL2, a missing map), the
loading screen says why.

- **星球:** the globe is drawn from maps that `tools/vesper/bake-viewer.js` bakes out of the game's
  `Planet`: `albedo.png`, a 16-bit `height.png`, two habitat maps and `maps.json`, all in
  `design/vesper/viewer/`. It has air, sun glint on open water (see below), and sliders for cloud
  cover, relief shading and the sun. Terrain exaggeration is gone from the panel: the ground is
  drawn at its true heights (×1; `?exag=` still sets another, for a look, but the dense ecologies
  are then hidden).
- **云与雾:** the swirl pattern is `source/clouds.png`. As drawn its east and west edges do not meet,
  which gave a straight seam wherever the drifting map wrapped round. The last 1/24 of it is now
  cross-faded into the start at load, so the map closes on itself. Where clouds may gather is worked out at load
  time from the heights (`src/vesper/viewer/clouds.js`). Air rides the zonal winds: westerlies from
  ~12° to ~60°, a narrow band of easterly trades at the equator, and weak polar easterlies. It takes
  up water over the sea, rains out on windward slopes and sinks dry in the lee. So the west breach
  feeds the ring sea, and the 白脊盐原 lies under clear sky. Low sea fog lies on sheltered water and
  windward coasts below ~1,050 m, as thin, lobed translucent sheets under the cloud deck. The swirls drift
  with a two-phase flow, so they never smear. Fine noise erodes the cloud edges up close. The cloud
  tops are lit from the density's slope and shade each other toward the sun. They go warm at the
  terminator. The deck (tops ~5.5 km) rises with the terrain exaggeration and casts shadows down-sun.
- **流畅度** (one preset for everything that costs frames; `?perf=ultra|high|standard|smooth|saver`):

  | preset | pixel ratio ≤ | px a ground vertex | near-ground detail (× visibility) | volume clouds | asset triangles | asset reach | dense ecologies seen to |
  |---|---|---|---|---|---|---|---|
  | 极致 ultra | 2 | 3 | 1.5 | ¾ res | 4 M | ×1.25 | 6 km |
  | 高 high (default) | 2 | 3 | 1.0 | ½ res | 2.5 M | ×1 | 4 km |
  | 标准 standard | 1.5 | 4 | 0.75 | ½ res | 1.8 M | ×0.85 | 3 km |
  | 流畅 smooth | 1.25 | 5 | 0.5 | ½ res | 1.2 M | ×0.7 | 2 km |
  | 最省 saver | 1 | 8 | 0.35 | off (flat deck) | 0.6 M | ×0.55 | 1.2 km |

  The near-ground detail is clamped to 10–160 km. The asset reach scales each kind's reach and
  where its light LOD begins. The dense ecologies get half the asset budget. `?tilepx=` and
  `?range=` still override their parts.
- **体积云** (`src/vesper/viewer/volume-clouds.js`): when the camera comes within about 3 radii
  of the centre, the flat deck fades into ray-marched clouds (not on 最省).
  - The clouds sit in a shell 1.5–9 km up, raised with the exaggeration.
  - Coverage is the same field as the flat deck, so the hand-over keeps the shapes.
  - Inside a column the shape comes from a tiling Perlin-Worley volume (`noise3d.js`, 64³, made
    in ~1 s at load), eroded by finer Worley noise. Fuller columns tower higher.
  - Each sample is lit by a short march toward the sun, with a two-lobe Henyey-Greenstein phase,
    a multiple-scattering term, sky light and the planet's shadow (sunset colour at the
    terminator). A small depth pass lets the peaks cut into the clouds.
  - Cost: the march runs at ½ (中) or ¾ (高) resolution with per-frame jitter. A temporal pass
    reprojects and blends earlier frames, clamping history to the current neighbourhood.
  - It needs `EXT_color_buffer_float`. Without it the flat deck stays.
  - `?vdebug=alpha` or `?vdebug=depth` shows the cloud opacity or the terrain-distance pass.
- **近地地形** (`src/vesper/viewer/terrain-tiles.js`, `terrain-field.js`, `terrain-worker.js`): the
  maps are ~3.3 km a pixel, so close up the ground is computed live instead.
  - `design/vesper/viewer/terrain.json` + `terrain.bin` (~2.4 MB) are the game's own grid snapshot
    of the height field (the one it hands its terrain workers) plus the palette. Workers rebuild
    the `TerrainHeightField` from it in ~1 ms and give exactly `Planet.height` and
    `Planet.colorAt` (the test checks both).
  - The ground near the camera is a quadtree of 64×64 tiles on a cube sphere, levels 3–16
    (3.3 km down to 0.4 m between vertices). A tile splits once a vertex spacing covers more
    than 3 screen pixels (set by the 流畅度 preset, or `?tilepx=`: 4 draws ~1/3 fewer tiles, 5 about
    half, 8 ~70% fewer). Coarse levels load first. A level is only
    replaced once all its visible children are ready. Skirts hide the cracks.
  - The near-ground range (a share of the visibility by the preset, or `?range=` in km, 0 for no limit): beyond it the tiles coarsen fast
    (the needed pixel size grows as distance^1.5). It saves little, since nearly all tiles lie
    near the camera: at 2 m up, 40 km draws ~1% fewer tiles than no limit and 10 km ~6% fewer.
    The mesh setting above is what saves the GPU.
  - The globe is drawn only where no tile is (a stencil bit), so the two never fight.
  - Only relief as coarse as the maps is exaggerated. Finer relief stays true, so a river bank
    stays a bank, not a ×3 cliff (with `?exag=3`). At the default ×1 every height is true.
  - The globe is a cube sphere now, and its relief shading samples along the sphere itself, so
    nothing pinches at the poles.
  - The camera comes down to 25 m above the ground. Zoom works on height, the view tips toward
    the horizon below ~40 km, and the near plane follows the height. Below ~50 km a sky replaces
    the air shell's glow, and the sea-fog sheets fade out near the camera.
  - Down by the ground (below ~40 km) the camera looks around (`orbit.js`): dragging turns the
    heading and how far up the view looks. The right button or Shift+drag moves over the ground
    along the heading, and so do W/A/S/D or the arrow keys (Shift for faster). Q/E turn. Higher up,
    north comes back to the top of the screen.
- **海浪、洋流与河流** (`src/vesper/viewer/water.js`, baked by `tools/vesper/bake-flow.js`):
  - `currents.png` (512×256) holds the sea's surface currents: a Stommel wind-driven gyre model on
    the sphere, driven by the clouds' zonal winds, with the return flow piled against the western
    shores and the coasts holding it, plus a little direct wind drift. The ring sea turns its own
    gyre. Typical speed is 0.2–0.4 m/s, and the boundary currents reach ~1.4 m/s.
  - Waves are built like a real sea: several systems at once, crossing one another (24 trains).
    - The wind sea: six bands ~80–4 m long (peak ~55 m, significant height ~1.4 m, stronger under
      strong winds), three directions to a band. The spread about the wind is narrow at the peak
      and wide (up to ±45°) in the short waves, and each band is turned at random within it, so the
      crests are short and broken. The wind follows the planet's belts: the trades blow toward the
      equator and west, the westerlies poleward and east.
    - Two swells come from other quarters: a long one (~210 m, ~0.9 m, weaker in the north) from
      the storm belt of the hemisphere's westerlies, heading toward the equator and east, and a
      lower one (~140 m) from the trades, heading west and poleward.
    - At the shore (tiles), the swell turns to come in square to the depth contours. It shortens
      as the water shoals (~40 m long over 1 m of water, whatever the shore's slope: the phase
      is taken across the shelf as it shelves there) and steepens by Green's law, up to ~1 m
      high. It breaks at 0.78 of the depth, in sets along the coast, so a gentle shore has rows
      of breakers one behind another. The contours come from the relief smoothed over ~2 km
      (the field at four times COARSE, which finds the shoreline to centimetres of depth): the
      fine relief's bumps tangled the crests; farther out it goes over to the relief twice as
      fine as COARSE, and where the contours still bend tightly about a hollow or a shoal the
      crests fade, so they do not ring it. The tiles' vertices rise and fall with them. Surf
      is drawn where they break: a white curl on the face of each crest, a foam bore behind it,
      old foam in streaks and patches over the surf zone, and the wash at the edge.
    At 0.17 g the waves are slow: a 55 m wave has a 14 s period. They are laid out around an anchor under the camera, which follows it and
    carries the phases over, so the sea never jumps. Each train is drawn only as fine as a pixel
    can hold. What it cannot hold becomes the roughness of the sun's glint (a Beckmann lobe).
  - From orbit, the currents show in the glint: a pattern carried along by the current (sped up
    5,000×) makes the water rougher or smoother, and fast currents rougher. Close by, ripples
    drift with the current and the wind.
  - Rivers: only the 7 largest rivers that reach the sea carry water (`rivers.json`; `--rivers N`
    changes the count). They are found in the landform's own drainage map: the mouths with the most
    land above them, each traced upstream through its largest tributary until it drains less than
    ~1,700 km². Each is 300–600 km long and up to ~640 m wide. Every other valley stays a dry bed.
    From orbit a river is a line at least a pixel wide, fainter when narrower. On coarse tiles it is a band
    about the course. Once tiles are finer than the river is wide, it is the landform's own water
    (its signed distance to the bank), with ripples carried downstream at the river's speed.
  - River flow field (水流矢量 checkbox or `?flow=1` shows it as arrows: direction is the flow,
    length and colour the speed, blue slow and red fast). The tiles compute a current at each
    vertex inside the channel (`channelField` in terrain-field.js):
    - It runs the way the landform's channel runs, smoothed over a few vertices so it turns
      through the bends instead of kinking where the straight reaches meet.
    - It is fastest in mid-channel and slows toward the banks: speed goes as the 0.3rd power of
      the depth share, so a bank runs at roughly 0.6 of mid-channel speed.
    - In a bend, the fastest water is thrown to the outer bank and the inner bank goes slack.
      Behind the point of a tight bend an eddy runs back upstream.
    - Off each mouth (where the course first meets the sea), the outflow spreads into the sea as
      a turbulent jet. It widens by an eighth of the way out and slows as one over the square root
      of that distance. It carries silt colour and drives the sea's ripples there.
    The river's surface is drawn from that field (planet-view.js `RIVER_FLOW_GLSL`):
    - Ripples: five layers of noise (6, 3.7, 2.3, 0.8 and 0.4 m), each sliding its own way about
      the current and the wind, carried in two phases that cross-fade so they never stretch.
      Still water (under ~0.1 m/s) carries only the wind's ripples. Only rapids (over ~1.4 m/s)
      get foam.
    - No patches of another colour: the muddy water is one colour, paler only where the bed
      shows through at the banks.
    - Through the water: the bed shows through, displaced along the surface's tilt in
      proportion to the depth (refraction), crossed by caustics (a net of light that crawls over
      it, 40% as bright at 4 m) and darkened by silt the deeper it is.
    - Glints: the sun's glint off the ripples, as on the sea.
    The sea shallows use the same bed, refraction and caustics, over sand, with the shore's
    cobbles and boulders carrying on under the first couple of metres of water. The wash runs
    up and back a few metres at the water's edge, broken into a lace. The sand it reaches is
    darker and wet, glossy with a thin film that reflects the sky and the sun while the wash
    runs up and drains; its reach varies along the shore, so the edge of the water is ragged,
    not a smooth line, and the foam at it is a thin broken lace, not a white band. Under the
    water the bed is the beach's own sand, as dark as the wet sand: each tile keeps, for its
    vertices under the first 12 m of water, the colour the ground would be there just above the
    sea (`tbed`), so beach and bed meet in one colour at the waterline.
    - The mouth: off it the river's water runs on into the sea as its plume, as muddy as the
      river (the same colour and the same murk) where it leaves and thinning as the jet slows
      and spreads, its edge soft and a little ragged, so the river fades into the sea.
    - The estuary follows the game's own ocean (`ocean-wgsl.js`). There is one freshness field
      for river and sea (terrain-field.js `freshAt`, the tile attribute `tfresh`), so the two waters
      never meet at a seam:
      - the silt and murk rise with it;
      - the shore's swash and the wind's chop die away with it (`calmed`);
      - the red beach sand gives way to the river's mud.
      The landform's channel maze at a mouth (mud islands and levees a few decimetres high, each
      drawing its own shore) is drowned. Within about 1.4 half-widths of the course, low ground in
      the estuary is lowered to 1.2 m under water, so the mouth is one open body of water. So are
      the river's own water there and a 15 m fringe of its banks, so the river surface never stands
      among the sea's, with a sliver of bank between them (terrain-field.js `drownAt`).
      Ground the drowning only half lowers, left a few centimetres above the water, is pushed
      under it too: such slivers drew as rows of dots across the open water. The coarser parent
      heights a tile blends towards at its edges are drowned the same way, so no tile's border
      raises a levee back out of the mouth.
      - Where the tiles still draw one part as sea and the next as river, both are shaded as the
        same estuary water (planet-view.js `estK`, from the freshness): one muddy colour, a murk
        that hides the bed, the same small chop drifting on the outflow and the same roughness. The
        river's bank foam and the sea's swash stop there, so no seam shows where the two meet.
  - River markers (the 河流标记 checkbox): each river has a name label, which sits halfway along
    the river from orbit and on the nearest stretch below ~265 km. Within ~1,270 km there are also
    labels for its source and its mouth. Clicking one shows its length and both ends. The course
    glows cyan, two or three pixels wide, by day and night; it fades out below ~60 km, where the
    river's own water shows. The names are not in the Atlas (`src/vesper/rivers.js`, `canon: false`)
    and can be changed. They are tied to the rivers by their mouths, so a re-bake keeps them.
    Labels sit on the drawn ground and hide behind the horizon.
- **Art pass** (planet-view.js, volume-clouds.js, clouds.js, terrain-field.js):
  - Specks: the bake samples colorAt once per texel, and about one land texel in fifteen came out
    as a lone speck of another colour, which read as dandruff from orbit. `polish-albedo.py` gives
    such a texel its neighbours' median; lines like the drainage keep two like neighbours and stay.
    Tiles coarser than 12 m a vertex do the same, except at their edges, so that two tiles still meet.
  - Ground close up (tiles, below ~40 m a pixel): mottling at ~60 m and ~9 m, layered greyer rock
    on steep slopes, and a fine bump of a few metres that a low sun picks out. Each scale fades out
    before it can alias.
  - Seabed: dimmer and less green under the water, so the shelves read muted, as on the atlas.
  - Haze from inside the air: the far ground takes the colour of the sky at the horizon behind it
    (the sky shader's own colour, warmer toward the sun), not a blue added on top, which had
    turned red mountains violet. From orbit nothing changes.
  - Clouds from the side: from low down or at the limb, the columns come from a blurrier mip of
    the swirl map. Before this, each texel stood up as a thin tower, a streak top to bottom. The
    noise height is squeezed by sqrt(exag) instead of exag, so towers are not stretched tall.
    The swirl and climate maps are read with smoothed bilinear filtering (Quilez).
- **Sky, ground underfoot and moving water** (atmosphere.js, ground-detail.js, water.js):
  - Sky: one small physical model of the air (single scattering, marched with steps closer near
    the eye; the sunlight's transmittance from Chapman's function) drives the sky from low down,
    the haze over the far ground and clouds, the sunlight's own colour, and the sky mirrored in
    the water. Rayleigh with a 40 km scale height and ~2.5× the Earth's column (0.46 bar at
    0.17 g), so the low sun goes orange and red sooner and deeper than on Earth. A dusty haze makes
    the glow about the sun. A high absorbing band (60–150 km, ozone-like, taking out greens and
    yellows) turns the twilight sky violet and indigo over the orange horizon, not Earth-grey.
    The sunlight on the ground, the clouds (both decks) and the water reddens with it (softened,
    so the last degrees of the day are not brown). The sky's ambient light goes violet at
    twilight and is stronger from inside the air. `node tools/vesper/sky-preview.mjs` draws
    skies for several sun heights from the same model in JS. The test `the sky: …` holds the
    colours.
  - Ground underfoot (tiles, below ~1.2 m a pixel), chosen from the place's colour and slope:
    - gravel (砂砾): stones at four scales (grit ~0.16 m, pebbles ~0.45 m, cobbles ~1.3 m,
      boulders ~3.2 m apart). Each stone has its own size (more small than large), outline (an
      ellipse up to 1.9:1 with lobes, turned its own way), dome (flat slab to round cobble) and
      tone (one in four grey or dark basalt). They lie in clusters and bare patches tens of
      metres across, each with its shadow on the ground and a dark seam where it meets it.
      Thicker on river banks;
    - the sea's shore (the last ~4 m above it): cobbles ~0.9 m and boulders ~2.6 m apart strewn
      along it in clusters;
    - rubble (碎石) on steep slopes: blocks ~2.2 m and ~0.7 m apart, drawn as the gravel's
      stones (the old polygon cells, and the salt crust's polygons and glittering crystals, drew
      a net of cells over the mountains and are gone);
    - sand (风沙) in hollows: ripples ~0.6 m and low megaripples ~4.5 m across the zonal wind,
      gentle upwind and steep downwind. They are not rows: the crests wind and fork, die out
      here and there and leave bare patches. Where the wind is strong, gusts ~60 m across sweep
      through at ~6 m/s carrying ragged sheets of drifting sand, pushed about as they go.
    Each fades out before a pixel can alias it. The coordinates are metres in the tangent plane
    of an origin near the camera, from the view matrix: positions about the planet's centre in
    single precision hold only ~6–12 cm. The pixel footprint on the tiles comes from the same
    coordinates. Before this, a few hundred metres up, the longitude and latitude moved less than
    their last bit per pixel, and the water showed a dotted grid.
  - Sea: the wave trains now lift the near sea's vertices too (only trains long enough for the
    vertices there, calmed over the last 4 m of depth). Each train comes in groups, and the long
    trains spread wider about the wind, so the crests are less like corduroy. Whitecaps sit on
    the highest crests of a group where the wind is strong, in patches drifting downwind and
    broken into foam. They show only once the waves that carry the energy are resolved, below
    ~2.5 m a pixel. Drawn from the longest trains alone (seen from a few km up), their crests had
    made regular diagonal stripes of foam all over the sea. Farther off they are only a share, a
    faint whitening of the windy belts. On the tiles, surf lines come in along the depth's
    contours over the last 6 m, with a wash at the edge, below ~5 m a pixel (from higher up they
    had left a brown band along every coast).
  - Rivers close by: deep and dark in the channel, the bed showing toward the banks. Foam streaks
    are drawn out down the current at its pace, white water where it runs fast, and a lace of
    foam along the banks.
- **Clouds against the ground:** the volume's depth pass now draws the near ground's tiles (the
  globe only where there are none, through the same stencil as on screen). Before this, low down
  the clouds were cut by the coarse globe: they showed through near ridges and were sliced flat
  along the horizon. No cloud forms inside the ground (the globe's exaggerated heights), and a
  cloud thins out over the last ~1.3 km (×exag) above it and where a ray meets the fine ground,
  so it wraps a slope instead of ending in a hard line. Far clouds take the same haze as the far
  ground, toward the pale horizon sky. The stars are added (never darken) and are off in the air.
- **Ground haze** (atmosphere.js `atmHaze`; the 地面能见度 menu: 自动 (default) or 100 / 80 / 60 / 40 / 20 / 10 /
  6 / 3 / 1.5 km / 600 m, `?vis=` in km; the 雾层高度 menu: 自动 (default) or 100 / 300 / 600 m,
  1.2 / 2.5 km, `?fogh=` in m): a grey haze lying on the ground and thinning
  upward from it with that scale height, measured from the lower of the ground under the eye and
  the ground looked at, so it fills plains and valleys and leaves the heights above it. Close by
  there is next to none: along a way it begins about an eighth of the visibility off (150 m to
  4 km) and comes up to full density over twice that, its extinction such that at the
  visibility, all told, 2% of the contrast is left (`hazeFor`). Only the ways to the ground and the
  sea take it: the sky, the sun's disc, the clouds and the sky mirrored in the water stay as
  clear as the air makes them. Its colour is the sunlight through it (reddened at a low sun) and
  the sky's light. The sunlight on the ground loses part of what the haze over it takes and gets
  it back as softer light from the whole sky. From orbit nothing changes.
- **自动能见度** (`src/vesper/viewer/weather.js`): the visibility and the haze's height follow the
  region and the weather under the camera, easing over a few seconds (in log space). They come from
  the same climate the cloud deck is drawn from (how wet the air is, where the sea fog lies) and
  from the cloud over the place right now (the drifting swirl map times the 云量 slider, averaged
  over ~25 km):
  - dry air (the lee of the crater rims, the horse latitudes): up to 100 km, the haze ~1.4 km high;
  - wet air (windward coasts, the ring sea): down to ~22 km, the haze ~450 m;
  - overcast: up to half less;
  - the sea fog corridors: a few km, down to ~1 km in the thick of it, the haze ~160 m;
  - polar air: up to 30% clearer under a clear sky;
  - 白脊盐原 (within ~300–700 km): dust, at most 38 km, the haze ~2 km.
  The panel says what it found (e.g. 「此地 海雾 · 多云：能见度约 3.2 km…」).
- **Tiles and the haze** (terrain-tiles.js, with the morph in `TILE_VS` mirroring it): the
  near-ground range follows the visibility (times the preset's share, 10–160 km).
  Past that the tiles coarsen as before, and everywhere the pixels a vertex may cover grow as
  1/sqrt of the contrast the haze leaves along the way to them (e^(τ/2), nothing past τ ≈ 8), while within the first
  ~1 km they are 20% finer. At 10 km visibility that is 9% fewer tiles from the ground, 20%
  fewer from 300 m and about half from 2 km up than before, with the finer ground close by; at
  100 km about as many as before.
- **Dark bands on the sea from orbit:** the windy belts' far whitecap share (2%, switched on by
  the belts' wind) had laid a pale veil over them, and the calm belts between showed as two dark
  bands across the ocean. It is now 0.4% at most, rising gently with the wind. The low sea fog
  comes as more or fewer lobed sheets where the climate favours it, never as a veil over a belt.
- **Tile seams and crests** (terrain-field.js, planet-view.js `TILE_VS`):
  - Each quad of a tile is cut along whichever diagonal follows the surface (the one whose
    middle lies nearer a Catmull-Rom estimate of the surface's middle there). Always cut the same
    way, a crest or gully running across the cut came out a sawtooth along every ridge.
  - Geomorphing: each vertex carries its parent tile's surface there (`thp`, on the parent's own
    triangles) and slides toward it as the tile nears the size at which the parent would be drawn
    instead. So a tile meets its coarser neighbour without a step, the skirts (the short walls
    hung from each edge to hide cracks) stay out of sight, and the ground does not pop when the
    level changes. Under the sea the depth morphs too.
  - The ground's fine detail fades on steep faces and on the skirts, so it is never drawn
    stretched down a cliff.
  - Shore waves are kept off hollows and shoals whose depth contours curve tightly (a share
    computed per vertex on the tile), so their crests do not ring them.
- **Near-ground tiles:** the walk down the tile tree marks every tile it passes as in use, the
  parents of drawn tiles included. Only tiles unused for a frame are evicted, over a soft cap of
  1,200. Before this, a full cache dropped parents and rebuilt them every frame, so the ground kept
  refreshing. Further than ~4 km (or twice the camera height), tiles grow coarser with the square
  root of distance; the haze hides that detail anyway. The test `near-ground tiles settle` holds
  a still camera to zero new builds.
- **Discharge** (`world.js` `atmosphere.discharge`): this is not in the Atlas. It was added on request
  and stays regional. The thin air breaks down at a lower voltage, and wind-blown salt and dust charge
  by friction, while the humid fog coasts bleed the charge away. The viewer shows two of its three places:
  - at night over the 白脊盐原 (盐闪, `discharge-arcs.js`): rarely (about one every ten seconds
    or so about the camera, within ~3 km of the ground), the crust lets go between two to five
    points 3–40 m apart, and an arc leaps from one to the next through the air: a jagged 3D
    channel arching 12–40% of its length high, with branches that fade to their tips, re-struck
    several times over 0.5–1.3 s on slightly different paths (the large bends kept, the small ones
    new each stroke). Drawn as camera-facing ribbons, a thin blue-white core and a faint halo,
    never thinner than a pixel. It lights only the ground within some metres (each hop a segment
    light in the tile shader). `?arcs=demo` fires one after another, `?arcs=hold` holds one
    still, `?arcs=0` turns them off;
  - lightning in the southern storm belt's thick cloud (−30° to −62°), seen on the night side, in
    the flat deck only.
  - The third place, point discharge in the dry eastern wind gaps, is lore only.
  - Labels fly the camera to each place. Clicking the ground reads out height and the plant and
  creature densities there. The habitat overlay can show each species (and 叠甲兽) on its own.
- **地表与生物资产** (the checkbox of that name, `src/vesper/viewer/surface-scatter.js`): below
  1.5 km the ground carries its plants, stones and creatures: 风梳木, 铜卷叶, 潮扇, 霜绒毯, 盐窗囊,
  石块 and 叠甲兽.
  - **Where they go:** each kind has a grid of cells about the camera (from 4 m for the small
    plants to 22 m for the boulders, reaching 30–260 m out). A cell is kept by a fixed chance,
    a patchy noise for thick and thin stands, and the kind's own height and slope band.
    - The chance is weighted by the habitat maps, so by the sun, currents and humidity above. It
      uses each map's largest value within two cells (~13 km). A tide band or fog corridor metres
      wide is only a speckle in the maps, so the maps say which country a species lives in and
      the ground close by says where in it.
    - 潮扇 keeps to the intertidal. Nothing but the bank stones goes into a river's water.
  - **Stones:** the 21 hand-made stones (3–35 cm as modelled) are drawn ×6–14 as boulders, the
    largest some 2–5 m:
    - alone or a few together on the land, more on steep ground;
    - heaped along the coasts into rocky beaches and reefs, from 1.8 m under the sea to ~4 m up,
      broken by stretches of open shore, but not in an estuary. Those under water are sunk by its
      depth, so only their tops break the surface;
    - in rows along both banks of the great rivers, at the water's edge and a little into it.
    Past 20 m they use the light LOD, and a third LOD (~12% of the triangles) past 50 m.
    They are drawn about twice as light as the specimen (the assets' sun is dimmer than the
    ground's own shading, and the scanned map is a dark grey), so they read as the ground's rock.
  - **Ground:** the ground height and slope come from the terrain field in a worker of its own
    (the `ground` message of terrain-worker.js, terrain-field.js `groundAt`), on the drawn
    surface, with the estuaries drowned as the tiles draw them. Near a great river
    it also gives the distance to the water's edge and the river's half width.
  - **Colonies:** plants come in colonies, and 盐窗囊 grows in lines along the cracks.
  - **Drawing:** copies are instanced: one InstancedMesh for each part of each specimen. Past
    30 m (12 m for 铜卷须 and 潮扇, 45 m for 风梳木, 20 m for the stones) the light LOD is used. Past a
    budget of 2.5 million triangles the copies that look smallest for what they cost go first
    (distance over size, times the square root of their triangles: a 27 cm plant 30 m off before
    a boulder, a 风梳木 of ~35k triangles before a heap of stones at the same distance). A forested coast with a reef
    could otherwise draw 5–11 million. The small plants reach 30–40 m out (both reach and the light LOD's distance scale with the
    流畅度 preset). Nothing new is built while terrain tiles
    are still loading, for up to 1.5 s. Changing the exaggeration (`?exag=`) takes everything off the old ground at once
    and rebuilds it on the new. 叠甲兽 are skinned copies, each breathing in place.
  - **Light:** the sun's colour through the air, plus the sky's light and the red ground's bounce
    (strong enough that a stone or a trunk against the sun keeps its form instead of going black).
  - **Options:** `?assets=0` turns them off. `?at=lat,lon,alt,look` starts at a spot (degrees;
    alt in metres over the sea; look the heading in
    radians east of north), with the sun up there, e.g. `?at=-7.7776,-13.5419,230,0.3` (红滩河's east bank). The camera may now come down to 4 m above the drawn
    ground.
- **密集生态** (`src/vesper/viewer/eco-patches.js`, baked by `tools/vesper/bake-eco-patches.js`
  from `design/vesper/viewer/eco-patches.def.json` into `eco-patches.json`, ~0.8 MB): five small
  patches where a species grows thick. Unlike the scatter about the camera, every copy is placed
  once and for all on the ×1 drawn ground (each kind's own ground rules still apply), so the
  patch stands where it is and is seen from kilometres off, however the camera comes:

  | patch | where | radius | what |
  |---|---|---|---|
  | 风梳木雾林 fogGrove | 48.30°N 127.46°W | 160 m | 312 风梳木, 2,276 铜卷叶, 16 stone heaps |
  | 潮扇礁坪 tideFlat | 23.74°N 13.89°W | 140 m | 3,469 潮扇, 368 reef heaps, 73 叠甲兽, 118 铜卷叶 |
  | 叠甲兽石滩 shellBeach | 27.28°N 12.12°W | 120 m | 86 叠甲兽, 89 reef heaps, 476 潮扇 |
  | 霜绒毯雪线 frostMeadow | 59.57°N 6.09°E | 110 m | 6,753 霜绒毯, 40 stone heaps |
  | 盐窗囊裂纹 saltCracks | 10.01°N 66.58°E | 100 m | 4,670 盐窗囊 along the crust's cracks |

  - Each has a green label (from ~130 km down); a click flies down to where it is best seen.
  - Each copy is drawn by its distance: the full model close by, the light LOD past the kind's
    `near`, then an **impostor** (the light LOD rendered once from the side into a 256-pixel
    texture at load, on four crossed quads, 8 triangles; it takes the ground haze), and not at all
    once smaller than about a pixel (size × 1,100 m). The stones go to their third LOD instead.
    Past half the asset budget the copies that look smallest for what they cost become impostors.
  - The 12 叠甲兽 nearest the camera breathe (skinned); the rest are impostors.
  - Drawn out to the preset's distance (1.2–6 km), and no further than 1.6 × the visibility.
  - The scatter leaves the patches' ground to them.

- **LOD of the surface assets:**
  - 风梳木, 铜卷叶, 潮扇, 霜绒毯, 盐窗囊: LOD0 and LOD1 (the hand-made parts' `_LOD1` meshes; the
    generated stems with fewer segments). In the dense ecologies, also the impostor.
  - 石块 (and the reef and bank heaps): LOD0, LOD1 (~30%) and LOD2 (~12%).
  - 叠甲兽: one skinned mesh (no LOD); far off in the dense ecologies, the impostor.

- **植物:** the five generators run live in a worker. Every parameter has a slider, there are
  seed presets plus a random seed, and switches for roots, dew and the light LOD. The GLB button
  downloads the current plant.

Rebake the maps after changing the chart, palette or habitat rules. The maps take about 15 minutes on
2 threads, and the terrain snapshot takes a few seconds:

```
node tools/vesper/bake-viewer.js --w 2048 --hw 1024 --threads 2
python3 tools/vesper/polish-albedo.py # takes the lone specks out of albedo.png, ~5 s
node tools/vesper/bake-terrain.js
node tools/vesper/bake-flow.js        # currents.png + rivers.json, ~2 s (after the two above)
node tools/vesper/bake-viewer.js --threads 2 --only habitat   # habitat maps only (needs currents.png), ~9 min
```

## Tools

```
npm run test:vesper                          # chart, body, landmarks, habitats, all five plants
node tools/vesper/probe.js                   # body + landmark heights
node tools/vesper/preview-planet.js --w 1024 # surface / relief / habitat / globe PNGs -> preview/
node tools/vesper/preview-flora.js           # flora-<id>.png, -seeds.png, <id>.glb -> preview/
node tools/vesper/sky-preview.mjs sky.ppm    # skies for several sun heights (the viewer's air model)
```

The GLBs are not committed (see `.gitignore`). Regenerate them with `preview-flora.js`.
