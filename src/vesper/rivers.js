// 潮痕 · Vesper — the great rivers' names.
//
// Not in Field Atlas 01: the atlas draws no rivers. The seven courses are
// found by tools/vesper/bake-flow.js (design/vesper/viewer/rivers.json, source
// to mouth, unnamed); these names were given for the viewer's markers and may
// be changed freely. Each is tied to its river by the mouth, not by the order
// in rivers.json, so that a new bake keeps the names on the right water.
// Plain data, no imports: the browser viewer loads it as is.

export const VESPER_RIVERS = Object.freeze({
  canon: false,
  list: Object.freeze([
    Object.freeze({ id: 'eastSlope', zh: '东坡河', mouth: [105.0, 36.1], note: '发源于白脊盐原以东的高地，向东北入海' }),
    Object.freeze({ id: 'redStrand', zh: '红滩河', mouth: [-3.3, -25.4], note: '七条大河里最长的一条，从环海以南的高地向东南流，在南岸红滩以东入海' }),
    Object.freeze({ id: 'southRidge', zh: '南岭河', mouth: [54.1, -37.0], note: '从南方的高地向西南流入海' }),
    Object.freeze({ id: 'fogRiver', zh: '雾川', mouth: [-30.6, 41.8], note: '环海西北的河，向西北流进西风海雾里' }),
    Object.freeze({ id: 'dawnRiver', zh: '晓川', mouth: [139.4, 12.7], note: '东半球赤道一带的河，从赤道高地向西北入海' }),
    Object.freeze({ id: 'gale', zh: '风暴河', mouth: [98.8, -37.1], note: '南方的一条短河，向东偏南流入海' }),
    Object.freeze({ id: 'lone', zh: '孤川', mouth: [-134.8, -13.1], note: '远在西半球的一条，从南面的高地向北入海' }),
  ]),
});

const RAD = Math.PI / 180;
/** Great-circle angle (rad) between two [lon, lat] points in degrees. */
function angle([lo0, la0], [lo1, la1]) {
  const s = Math.sin((la1 - la0) * RAD / 2) ** 2 + Math.cos(la0 * RAD) * Math.cos(la1 * RAD) * Math.sin((lo1 - lo0) * RAD / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(s)));
}

/**
 * The baked rivers (rivers.json `rivers`) with their names and measures:
 * `{ ...name, points, lengthKm, source: [lon, lat], mouth: [lon, lat] }`.
 * A river whose mouth is more than 4° from every named one is called
 * "无名河 n" rather than given a wrong name.
 */
export function nameRivers(rivers, radiusM = 1062000) {
  const free = new Set(VESPER_RIVERS.list);
  return rivers.map((r, i) => {
    const P = r.points, mouth = P[P.length - 1].slice(0, 2);
    let best = null, ba = 4 * RAD;
    for (const n of free) { const a = angle(n.mouth, mouth); if (a < ba) { ba = a; best = n; } }
    if (best) free.delete(best);
    let len = 0;
    for (let k = 1; k < P.length; k++) len += angle(P[k - 1], P[k]);
    return {
      ...(best || { id: `river${i}`, zh: `无名河 ${i + 1}`, note: '' }),
      points: P, lengthKm: len * radiusM / 1000, source: P[0].slice(0, 2), mouth, mouthHalfWidthM: P[P.length - 1][2],
    };
  });
}
