#!/usr/bin/env python3
"""Bake the Vesper (潮痕) concept maps into the chart the game reads.

    python3 tools/vesper/bake-chart.py            # writes src/vesper/chart-data.js
    python3 tools/vesper/bake-chart.py --check    # only prints what it measured

Sources (design/vesper/source/, equirectangular, north up, longitude 0 at the
centre column, 3072 x 1536):
    land-mask.png      ~209 land, ~160 ice-capped land, ~55 open sea, ~7 sea ice
    surface-albedo.jpg the prototype surface colours
Requires: pillow, numpy, scipy.

What is baked (all equirectangular, row 0 = north):
    crust   int8  1024x512  signed great-circle distance to the coast, shaped
                            like createCrustMap's `crust` (land > 0 > sea)
    rock    uint8  512x256  where the concept shows bare grey-blue ridge rock
    ice     uint8  512x256  land ice / snow caps (sea ice is coded as 255-ice
                            in the sea, see ICE_SEA)
    salt    uint8  512x256  the enclosed lee basin (白脊盐原)
    shelf   uint8  512x256  ice shelf over the polar sea (was sea ice)
    albedo  rgb    512x256  the concept colours, for the orbit palette
And the impact basin that the maps are built around, found by a circle fit on
the ring of grey rock: its centre, angular radius and the bearing of its
seaward breach.
"""
import base64, json, math, os, sys
import numpy as np
from PIL import Image
from scipy import ndimage
from scipy.spatial import cKDTree

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = os.path.join(ROOT, 'design', 'vesper', 'source')
OUT = os.path.join(ROOT, 'src', 'vesper', 'chart-data.js')
CW, CH = 1024, 512          # crust chart
FW, FH = 512, 256           # the softer fields

def lonlat(w, h):
    lon = ((np.arange(w) + 0.5) / w - 0.5) * 2 * math.pi
    lat = (0.5 - (np.arange(h) + 0.5) / h) * math.pi
    return np.meshgrid(lon, lat)

def to_dir(lon, lat):
    # the game's convention: y up, longitude 0 facing +z, east toward +x
    c = np.cos(lat)
    return np.stack([c * np.sin(lon), np.sin(lat), c * np.cos(lon)], -1)

def resize(a, w, h, mode=Image.BILINEAR):
    return np.asarray(Image.fromarray(a).resize((w, h), mode))

def main(check=False):
    mask = np.asarray(Image.open(os.path.join(SRC, 'land-mask.png')).convert('L')).astype(np.float32)
    albedo = np.asarray(Image.open(os.path.join(SRC, 'surface-albedo.jpg')).convert('RGB'))
    H, W = mask.shape
    land_full = mask > 130
    lon, lat = lonlat(W, H)
    area = np.cos(lat)

    # ---- enclosed seas: the biggest is the ocean, the big eastern one the salt basin
    sea = ~land_full
    lab, count = ndimage.label(sea)
    # weld the seam
    for y in range(H):
        a, b = lab[y, 0], lab[y, W - 1]
        if a and b and a != b: lab[lab == b] = a
    ids, sizes = np.unique(lab[lab > 0], return_counts=True)
    weighted = np.array([area[lab == i].sum() for i in ids])
    ocean = ids[np.argmax(weighted)]
    lakes = [(int(i), float(s)) for i, s in zip(ids, weighted) if i != ocean]
    lakes.sort(key=lambda t: -t[1])
    salt_full = np.zeros_like(land_full)
    basin = None
    if lakes:
        basin = lakes[0][0]
        salt_full = lab == basin
    # every other pond is low ground in the chart (the solver would drop it anyway)
    land = land_full | (sea & (lab != ocean))
    # Sea ice (the near-black of the mask) becomes a low, flat ice shelf: the
    # ocean has no sea ice to draw, and the atlas counts the water under it.
    shelf_full = (mask < 22) & ~land
    under_ice = float(area[shelf_full].sum() / area.sum())
    land = land | shelf_full
    total = area.sum()
    print('land share (incl. salt basin): %.3f' % (area[land].sum() / total))
    print('open sea share:                %.3f   + under-ice %.3f = %.3f water' % (area[~land].sum() / total, under_ice, area[~land].sum() / total + under_ice))
    print('salt basin share:              %.4f   (%d enclosed seas)' % (area[salt_full].sum() / total, len(lakes)))
    if basin is not None:
        by, bx = np.nonzero(salt_full); print('salt basin centroid: %.1f°N %.1f°E' % (math.degrees(lat[by, bx].mean()), math.degrees(lon[by, bx].mean())))

    # ---- impact basin: circle fit to the grey ridge rock round the drowned crater
    r, g, b = [albedo[..., i].astype(np.float32) / 255 for i in range(3)]
    mx, mn = np.maximum(np.maximum(r, g), b), np.minimum(np.minimum(r, g), b)
    sat = (mx - mn) / np.maximum(mx, 1e-3)
    grey = land_full & (sat < 0.30) & (mx > 0.30) & (np.abs(lat) < math.radians(62))
    # the drowned crater: open water inside a box round the ring; its centre
    # is the centroid of that water, its radius where the grey rim is densest
    u0, u1, v0, v1 = int(0.455 * W), int(0.545 * W), int(0.33 * H), int(0.50 * H)
    ys, xs = np.nonzero(~land_full[v0:v1, u0:u1])
    ys += v0; xs += u0
    c = (to_dir(lon[ys, xs], lat[ys, xs]) * area[ys, xs][:, None]).sum(0); c /= np.linalg.norm(c)
    gy, gx = np.nonzero(grey)
    G = to_dir(lon[gy, gx], lat[gy, gx])
    ang = np.arccos(np.clip(G @ c, -1, 1))
    bins = np.linspace(0.12, 0.5, 39)
    hist, _ = np.histogram(ang, bins=bins, weights=1 / np.sin(np.maximum(ang, 1e-3)))
    rad = float(0.5 * (bins[np.argmax(hist)] + bins[np.argmax(hist) + 1]))
    # the breach: around the rim, which bearing is sea
    east = np.cross([0, 1, 0], c); east /= np.linalg.norm(east); north = np.cross(c, east)
    best, bearing = -1, 0.0
    tree_dirs = to_dir(lon, lat).reshape(-1, 3)
    for k in range(72):
        t = k / 72 * 2 * math.pi
        hits = 0
        for s in np.linspace(0.85, 1.25, 9):
            a = rad * s
            d = math.cos(a) * c + math.sin(a) * (math.cos(t) * east + math.sin(t) * north)
            la, lo = math.asin(d[1]), math.atan2(d[0], d[2])
            x = int((lo / (2 * math.pi) + 0.5) * W) % W; y = min(H - 1, int((0.5 - la / math.pi) * H))
            hits += 0 if land_full[y, x] else 1
        if hits > best: best, bearing = hits, t
    clat, clon = math.degrees(math.asin(c[1])), math.degrees(math.atan2(c[0], c[2]))
    print('impact basin: centre %.2f°N %.2f°E, radius %.4f rad (%.0f km on R=1062 km), breach bearing %.0f° (0 = east, 90 = north)'
          % (clat, clon, rad, rad * 1062, math.degrees(bearing)))

    # ---- signed distance to the coast, on the sphere
    small = resize((land * 255).astype(np.uint8), CW, CH, Image.BOX) > 127
    clon_, clat_ = lonlat(CW, CH)
    D = to_dir(clon_, clat_)
    edge = small ^ ndimage.binary_erosion(small, structure=np.ones((3, 3)), border_value=0)
    edge |= small & ~np.roll(small, 1, 1) | small & ~np.roll(small, -1, 1)
    tree = cKDTree(D[edge])
    dist, _ = tree.query(D.reshape(-1, 3), workers=2)
    dist = (2 * np.arcsin(np.clip(dist / 2, 0, 1))).reshape(CH, CW)   # chord -> angle
    # land climbs from the shore and levels inland; the sea shelves and falls away
    crust = np.where(small, 0.004 + 0.55 * (1 - np.exp(-dist / 0.11)), -(1.15 * dist + 0.015))
    shelf_small = resize((shelf_full * 255).astype(np.uint8), CW, CH, Image.BOX) > 127
    crust = np.where(shelf_small, np.minimum(crust, 0.004 + 0.03 * (1 - np.exp(-dist / 0.05))), crust)
    crust_q = np.clip(np.round(crust / 0.6 * 127), -127, 127).astype(np.int8)

    # ---- the softer fields
    rock = resize((grey * 255).astype(np.uint8), FW, FH, Image.BOX).astype(np.float32)
    rock = ndimage.gaussian_filter(rock, 0.8, mode=('nearest', 'wrap'))
    rock = np.clip(rock * 1.6, 0, 255).astype(np.uint8)
    white = land_full & (mx > 0.78) & (sat < 0.12)
    capland = (np.abs(mask - 160) < 25) | (white & (np.abs(lat) > math.radians(50)))
    snowpeak = white & (np.abs(lat) <= math.radians(50))
    seaice = mask < 22
    # Near the poles the mask's rows smear into ramps that are no class at all
    # (each row is one point stretched round a small circle), and the cap
    # came out pocked with holes the concept does not have. There the
    # concept's own white is ice whatever the mask says.
    polar = np.abs(lat) > math.radians(60)
    capland |= polar & (mx > 0.70) & (sat < 0.16)
    ice = np.zeros((H, W), np.float32)
    ice[capland] = 1.0; ice[snowpeak] = 0.7; ice[seaice] = 1.0
    ice = resize((ice * 255).astype(np.uint8), FW, FH, Image.BOX)
    # and fill what pits are left inside the polar ice: holes of a few cells
    # wholly ringed by ice (a closing would also square off every bay)
    flon, flat = lonlat(FW, FH)
    cap = np.pad(ice > 200, ((0, 0), (FW // 2, FW // 2)), mode='wrap')
    holes = ndimage.binary_fill_holes(cap) & ~cap
    lab, count = ndimage.label(holes)
    sizes = ndimage.sum(holes, lab, range(1, count + 1))
    small = np.isin(lab, 1 + np.nonzero(sizes <= 24)[0])[:, FW // 2:FW // 2 + FW]
    ice = np.where(small & (np.abs(flat) > math.radians(60)), 255, ice).astype(np.uint8)
    print('polar ice: %d cells of pits filled' % int((small & (np.abs(flat) > math.radians(60))).sum()))
    salt = resize((salt_full * 255).astype(np.uint8), FW, FH, Image.BOX).astype(np.float32)
    salt = np.clip(ndimage.gaussian_filter(salt, 0.7, mode=('nearest', 'wrap')), 0, 255).astype(np.uint8)
    alb = resize(albedo, FW, FH, Image.BOX)
    shelf = resize((shelf_full * 255).astype(np.uint8), FW, FH, Image.BOX)

    meta = {
        'source': 'design/vesper/source (land-mask.png, surface-albedo.jpg)',
        'crust': {'w': CW, 'h': CH, 'scale': 0.6 / 127},
        'fields': {'w': FW, 'h': FH},
        'basin': {'centre': [float(x) for x in c], 'radius': rad, 'breach': bearing,
                  'east': [float(x) for x in east], 'north': [float(x) for x in north]},
        'shares': {'land': float(area[land].sum() / total), 'salt': float(area[salt_full].sum() / total), 'underIce': under_ice},
    }
    if check: return
    b64 = lambda a: base64.b64encode(np.ascontiguousarray(a).tobytes()).decode()
    with open(OUT, 'w') as f:
        f.write('// Generated by python3 tools/vesper/bake-chart.py. Do not edit.\n')
        f.write('// Equirectangular, row 0 north, longitude 0 at the centre column (+z), east toward +x.\n')
        f.write('export const meta = %s;\n' % json.dumps(meta))
        for name, arr in (('crust', crust_q), ('rock', rock), ('ice', ice), ('salt', salt), ('shelf', shelf), ('albedo', alb)):
            f.write("export const %s =\n  '%s';\n" % (name, b64(arr)))
    print('wrote', os.path.relpath(OUT, ROOT), '%.0f KB' % (os.path.getsize(OUT) / 1024))

if __name__ == '__main__':
    main('--check' in sys.argv)
