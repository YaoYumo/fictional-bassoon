// Probe: prints the Vesper body and the heights of the landmarks the atlas names.
// node tools/vesper/probe.js
import { Vector3 } from 'three';
import { vesperBody, vesperPlanet } from './fixture.js';
import { directionOf } from '../../src/vesper/chart.js';
const b=vesperBody(); console.log(b.system.name, b.spec.name, b.spec.type, b.spec.radius, b.spec.rotationPeriodHours, b.spec.axialTilt, b.spec.orbit?.periodHours);
const t=performance.now(); const p=await vesperPlanet(); console.log('planet ms',(performance.now()-t)|0, 'R',p.R,'g',(p.gravity/9.81).toFixed(3),'sea',p.seaLevel,'hasLiquid',p.hasLiquid,'landform',!!p.landform, 'snowLine', p.snowLineAt(0).toFixed(0), p.snowLineAt(0.8).toFixed(0));
const H=(lon,lat)=>{const d=directionOf(lon,lat);return p.height(new Vector3(d.x,d.y,d.z),p.fullMaxFreq)};
for(const [n,lon,lat] of [['crater centre',-0.4,15.9],['rim N',-0.4,32.8],['rim E',17.5,15.9],['rim S',-0.4,-1],['breach W',-18,15.9],['salt basin',70.9,16.8],['N pole',0,89],['S pole',0,-89],['south shore',-10,-30]]) console.log(n.padEnd(14), H(lon,lat).toFixed(0)+' m');
console.log('mem',process.memoryUsage().rss/1e6|0);
