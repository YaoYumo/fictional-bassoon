// Simplify one mesh with meshoptimizer (for tools/vesper/bake-ground-asset.py): reads
// { P: [x, y, z, ...], I: [...], ratio, error } as JSON on stdin, writes { I, error } to stdout.
// It only removes vertices (the rest keep their own uv and normal), and keeps UV seams whole: seam
// vertices (same position, different attributes) collapse only along the seam, together.
import { MeshoptSimplifier } from 'meshoptimizer';

let text = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { text += c; });
process.stdin.on('end', async () => {
  const { P, I, ratio, error = 0.02 } = JSON.parse(text);
  await MeshoptSimplifier.ready;
  const idx = Uint32Array.from(I), pos = Float32Array.from(P);
  const target = Math.max(3, Math.floor(idx.length * ratio / 3) * 3);
  const [out, err] = MeshoptSimplifier.simplify(idx, pos, 3, target, error, []);
  process.stdout.write(JSON.stringify({ I: Array.from(out), error: err * MeshoptSimplifier.getScale(pos, 3) }));
});
