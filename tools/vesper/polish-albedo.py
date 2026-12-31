#!/usr/bin/env python3
"""Take the salt-and-pepper out of the globe's albedo map.

bake-viewer.js samples Planet.colorAt once per texel, and the ground's colour
has detail far finer than a texel (pits, gravel, the dry beds of brooks), so
about one land texel in fifteen comes out as a lone speck of some other
colour. From orbit that reads as dandruff all over the land. A texel unlike
its neighbours' median that has fewer than two neighbours like itself is a
speck: it takes the median. Lines (the drainage, a texel wide) have two like
neighbours along them and stay. The sea is left alone.

Run after bake-viewer.js (it is idempotent):
    python3 tools/vesper/polish-albedo.py [design/vesper/viewer/albedo.png]
"""
import sys
import numpy as np
from PIL import Image


def despeckle(im, thr=0.1, like=0.06):
    H, W, _ = im.shape
    pad = np.pad(im, ((1, 1), (0, 0), (0, 0)), mode='edge')
    pad = np.concatenate([pad[:, -1:], pad, pad[:, :1]], axis=1)   # east and west meet
    nb = np.stack([pad[1 + dy:1 + dy + H, 1 + dx:1 + dx + W] for dy in (-1, 0, 1) for dx in (-1, 0, 1) if dy or dx])
    med = np.median(nb, axis=0)
    off = np.abs(im - med).sum(-1)
    same = (np.abs(nb - im[None]).sum(-1) < like).sum(0)
    sea = (im[..., 2] > im[..., 0] + 0.02) & (med[..., 2] > med[..., 0] + 0.02)
    speck = (off > thr) & (same < 2) & ~sea
    return np.where(speck[..., None], med, im), speck.mean()


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else 'design/vesper/viewer/albedo.png'
    im = np.asarray(Image.open(path).convert('RGB')).astype(np.float32) / 255
    for k in range(2):
        im, share = despeckle(im)
        print(f'pass {k + 1}: {share * 100:.1f}% of texels were specks')
    Image.fromarray((im * 255 + 0.5).astype(np.uint8)).save(path, optimize=True)


if __name__ == '__main__':
    main()
