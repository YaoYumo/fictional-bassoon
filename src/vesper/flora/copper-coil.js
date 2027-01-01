// 铜卷叶 · Copper Coil (Flora 01 — 潮池上缘 · 湿岩缝, 15–30 cm).
// Ported verbatim from the design viewer (Vesper_Viewer_03.html, "Vesper •
// Copper coil"): the same seed gives the same plant as the viewer and its GLB
// export. Only the module wrapper and the species descriptor are new.
// Geometry is authored in cm; glTF is right handed, Y up, metres.
/* eslint-disable */
const {cos:C,sin:S,sqrt,PI,abs,max,min,exp,pow}=Math,TAU=2*PI,Y=[0,1,0];
const clip=(t,a=0,b=1)=>min(b,max(t,a)), mix=(a,b,t)=>a+(b-a)*t;
function smooth(a,b,x){let t=clip((x-a)/(b-a));return t*t*(3-2*t)}
const mul=(a,s)=>[a[0]*s,a[1]*s,a[2]*s],add=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]],sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],at=(a,b,t)=>add(a,mul(b,t)),dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],unit=a=>mul(a,1/(sqrt(dot(a,a))||1)),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],rad=t=>[C(t),0,S(t)],side=t=>[S(t),0,-C(t)];
function rng(s){return (a=0,b=1)=>{s=(s+0x6D2B79F5)|0;let t=Math.imul(s^s>>>15,1|s);t^=t+Math.imul(t^t>>>7,61|t);return mix(a,b,((t^t>>>14)>>>0)/4294967296)}}
function mesh(name,mat){return {name,mat,p:[],n:[],uv:[],rgb:[],idx:[]}}
function vert(m,p,n,u,v,c){m.p.push(...p);m.n.push(...n);m.uv.push(u,v);m.rgb.push(...c)}
function quad(m,a,b,c,d){m.idx.push(a,b,d,d,b,c)}
const mats=[['Copper • lamina',.08,.315],['Heart • rhizome',0,.48],['Fibrous roots',0,.68],['Condensation',.22,.125]];
function sphere(m,o,axes,w,h,col,noise=0,phase=0,base=null){
 let start=m.p.length/3;
 const B=base||[[1,0,0],Y,[0,0,1]];
 function trans(v){return add(mul(B[0],v[0]),add(mul(B[1],v[1]),mul(B[2],v[2])))}
 for(let j=0;j<=h;j++){
 let b=(j/h-.5)*PI,y=S(b);
 for(let i=0;i<=w;i++){
 let a=TAU*i/w,x=C(b)*C(a),z=C(b)*S(a),q=1+noise*(.54*S(5*a+phase+2*y)*C(b)**2+.28*C(7*y+phase+2*x)+.17*S(11*x+7*z+phase));
 let n=unit(trans([x/axes[0],y/axes[1],z/axes[2]])),p=add(o,mul(trans([x*axes[0],y*axes[1],z*axes[2]]),q));
 let k=start+j*(w+1)+i;
 vert(m,p,n,i/w,j/h,mul(col,noise?clip((.77+.17*y)*(1+2.25*(q-1)),.35,1.3):1));
 if(j<h&&i<w){if(j>0)m.idx.push(k,k+w+1,k+1);if(j<h-1)m.idx.push(k+1,k+w+1,k+w+2)}
 }}
}
function twig(m,points,r0,n,col){
 let start=m.p.length/3,h=points.length-1,e=[0,1,0];
 for(let i=0;i<=h;i++){
 let t=i/h,L=unit(sub(points[min(i+1,h)],points[max(0,i-1)]));
 if(abs(dot(e,L))>.995)e=[1,0,0];
 let V=unit(cross(L,e));e=cross(V,L);
 for(let j=0;j<=n;j++){
 let ang=j*TAU/n,N=at(mul(e,C(ang)),V,S(ang)),r=r0*(.034+pow(1-t,1.12))*(1+.06*S(i*1.6));
 vert(m,at(points[i],N,r),N,j/n,t,mul(col,.58+.42*t));
 let k=start+i*(n+1)+j;if(i<h&&j<n)quad(m,k,k+1,k+n+2,k+n+1)
 }}
}
function make(opts={}){
 let config=Object.assign({seed:2718,humidity:62,width:100,count:0,roots:true,dew:true,lod:0},opts);
 let {seed,humidity,width,count,roots,dew,lod}=config;seed=seed>>>0;
 // the hand-made frond (design/vesper/flora/copperCoil/leaf.glb, baked flat): its width along the blade.
 // With it each frond is a textured card bent along the same coiling curve.
 const card=config.parts&&config.parts.leaf&&config.parts.leaf.width||null;
 const cardMax=card?Math.max(...card):1,cardW=f=>{let x=clip(f)*(card.length-1),i=Math.min(card.length-2,Math.floor(x));return mix(card[i],card[i+1],x-i)/cardMax};
 let r=rng(seed),wet=clip(humidity/100),N=count||Math.floor(r(9,14)),M=[],core=mesh('Rhizome',1),hairs=mesh('Rootlets',2),drops=mesh('Dew',3);
 let s=rng(seed^0x17f72),phase=s(0,TAU),target=s(18.5,28.6),habit=s(.86,1.13);
 let rand=rng(seed^0x9e373);
 sphere(core,[0,1.67,0],[3.26,1.88,3.03],lod?12:24,lod?7:16,[.184,.039,.017],.24,phase);
 for(let i=0;i<14;i++){
 let a=phase+2.4*i,rb=rand(2.2,3.07),sz=rand(.78,1.27),o=add(mul(rad(a),rb),[0,rand(.77,2.41),0]),v=rand(.64,1.14);
 sphere(core,o,[sz*1.22,sz*rand(1.31,1.93),sz],lod?9:15,lod?6:10,mul([.218,.043,.016],v),.16,a)
 }
 if(roots)for(let i=0;i<(lod?16:24);i++){
 let a=i*2.399+rand(-.1,.1),R=rad(a),T=side(a),rb=rand(1.42,2.5),h=rand(1,2.15),d=rand(3.0,5.8),z=rand(.58,3.25),p=[],k=lod?10:18,off=rand(-1,1),bend=rand(.76,2.35);
 for(let j=0;j<=k;j++){
 let t=j/k;
 p.push(at(at(mul(R,rb+d*(.54*t+.46*S(t*1.68))+.13*S(15*t+a)),Y,h+bend*S(t*PI*1.62)*(1-t)-(z+h)*t**1.23+.11*S(a+t*17)),T,off*t+.28*S(a+t*8.5)+rand(-.12,.12)))
 }
 let col=mul([.315,.127,.032],rand(.55,1.08));twig(hairs,p,rand(.146,.279),lod?4:7,col);
 if(!lod)for(let l=0;l<3;l++){
 let a0=p[Math.floor(rand(5,k-1))],v=unit([rand(-1,1),rand(-1.15,-.4),rand(-1,1)]),b=[a0];
 for(let j=1;j<=7;j++)b.push(add(at(b[j-1],v,.24),[rand(-.09,.09),rand(-.1,.1),rand(-.11,.11)]));
 twig(hairs,b,.059,4,mul(col,1.24))
 }}
 let low=Infinity,high=0;
 for(let i=0;i<N;i++){
 let L=mesh('Frond_'+String(i+1).padStart(2,'0'),0),g=rng(seed^Math.imul(i+1,16777619)),dd=rng(seed^Math.imul(i+69,53011));
 let f=i/(N-1),a=phase+2.399963*i+g(-.16,.16),R=rad(a),T=side(a),base=.5+2.39*sqrt(f),height=(1-.60*f)*g(.92,1.085)*22+1.35;
 let reach=(6.65+f*6.98)*g(.8,1.18)*habit,apex=height-2.3,sz=g(.88,1.15),tilt=g(-1.16,1.16),twist=g(-.82,.82),tint=g(.65,1.12);
 let coiled=i%4===1||i%5===3||g()<.16,roll=(coiled?g(7.8,10.3):g(1.16,2.85))*(1.42-.62*wet)+(.6-wet)*2.0;
 roll=max(.58,roll);
 let rad0=(coiled?g(2.85,3.72):g(1.81,2.52))*(1.06-.21*f)*(.85+.22*wet);
 let damp=coiled?.19:.24,sideways=g(-1.2,1.2),petiole=g(.035,.2),arch=g(.39,.73);
 let start=add(mul(R,base),[0,2.3,0]),halfwidth=g(1.42,2.32)*sz*(width/100)*(coiled?.79:1)*(.94+.09*wet);
 let n1=lod?13:34,n2=Math.ceil(roll*(lod?2.7:7))+4,steps=n1+n2;
 function point(t){
 let x,y,z;
 if(t<1){let k=1-t;
 x=reach*(3*k*k*t*petiole+3*k*t*t*(.35+.14*f)+t*t*t);
 y=apex*(3*k*k*t*arch+3*k*t*t+t*t*t);
 z=sideways*smooth(0,1,t)+.24*S(PI*t*2+a)*S(PI*t)**2;
 }else{
 let u=(t-1)*roll,c=C(u),s=S(u),e=exp(-damp*u),q=rad0/(1+damp*damp);
 x=reach+q*(damp+e*(s-damp*c));y=apex-q*(1-e*(c+damp*s));z=sideways+.13*(1-C(.71*u));
 }
 return at(at(at(start,R,x),Y,y),T,z)
 }
 // arc length along the frond (the card's texture runs base -> tip evenly)
 let arcS=[];
 if(card){let prev=point(0),acc=0;for(let j=0;j<=200;j++){let q=point(j/100);acc+=Math.hypot(q[0]-prev[0],q[1]-prev[1],q[2]-prev[2]);prev=q;arcS.push(acc)}for(let j=0;j<arcS.length;j++)arcS[j]/=acc}
 const frac=t=>{let x=clip(t/2)*200,i=Math.min(199,Math.floor(x));return mix(arcS[i],arcS[i+1],x-i)};
 const frame=t=>{
 let P=point(t),A=unit(sub(point(t+.00025),point(t-.00025))),B=unit(cross(A,T)),V=cross(B,A);
 let theta=tilt*(.13+.87*smooth(0,.95,t))+.25*S(a+4.4*t)+twist*smooth(.3,1.83,t);
 if(coiled)theta=theta*(1-.58*smooth(.72,1.33,t))+.12*S(6*t+a);
 let W=at(mul(V,C(theta)),B,S(theta)),U=cross(A,W);
 let scale=t<=1?.19+.81*smooth(.025,.74,t):(.055+.945*pow(max(0,2-t),coiled?.57:.68))*(coiled?exp(-.039*roll*(t-1)):1);
 return {P,A,W,U,w:card?halfwidth*1.1*cardW(frac(t)):halfwidth*scale*(1+.025*S(10*t+a)),t}
 };
 function surface(F,u,d=0){
 let {P,W,U,w,t}=F;
 let v=w*u*(1+.012*S(33*t+4*u+a)+.006*C(67*t+a));
 let flutes=lod||card?0:.021*C(6*PI*u);
 let cup=-(.235*u*u+.042*u+.065*S(2.2*t+a)*u*u+flutes+.038*exp(-90*u*u));
 return at(at(P,W,v),U,w*cup+d)
 }
 // Tapered sheaths wrap each emerging blade.
 let dir=unit(sub(point(.24),start)),latAxis=unit(cross(dir,T)),bb=cross(dir,latAxis);
 let sheath=rng(seed^Math.imul(12545,i+373)),w0=sheath(.48,.87),h0=sheath(1.22,2.56);
 sphere(core,at(start,dir,h0*.42),[w0*.79,h0,w0],lod?7:12,lod?5:10,mul([.237,.060,.014],sheath(.72,1.23)),.19,a,[latAxis,dir,mul(bb,-1)]);
 if(card){
 // one textured sheet: u across (0..1), v = arc length base -> tip; both faces (double-sided material)
 L.part='leaf';
 let cols=lod?2:6,shade=.82+.2*tint;
 for(let j=0;j<=steps;j++){
 let t=j<=n1?j/n1:1+(j-n1)/n2,F=frame(t),r0=L.p.length/3,v=frac(t);
 for(let k=0;k<=cols;k++){
 let u=k/cols*2-1,p=surface(F,u),D=unit(sub(surface(F,u+.012),surface(F,u-.012))),normal=unit(cross(F.A,D));
 vert(L,p,normal,(u+1)/2,v,[shade,shade*.98,shade*.95]);
 if(j>0&&k<cols)quad(L,r0-cols-1+k,r0+k,r0+k+1,r0-cols+k)
 }}
 M.push(L);
 }else{
 let top=lod?6:24,bot=lod?0:12,stride=top+bot+(lod?1:2),loops=[];
 for(let j=0;j<=steps;j++){
 let t=j<=n1?j/n1:1+(j-n1)/n2,F=frame(t),r0=L.p.length/3;
 loops.push(F);
 let thick=min(.084,F.w*.19)*(.65+.35*(1-smooth(.1,.6,t)));
 for(let k=0;k<stride;k++){
 let under=k>top,u=under?1-(k-top-1)*2/bot:k*2/top-1;
 let p=surface(F,u,under?-thick:0),D=unit(sub(surface(F,u+.012),surface(F,u-.012))),normal=unit(cross(F.A,D));
 if(under)normal=mul(normal,-1);
 if(abs(u)>.997)normal=unit(at(normal,F.W,u*.68));
 let rim=pow(abs(u),6),rib=lod?0:pow(.5+.5*C(6*PI*u),3),v=(1-.43*(1-smooth(.04,.55,t)))*tint*(.88+.21*rim+.14*rib)*(.96+.045*S(t*11+u*4+a));
 let col=mul([.70,.231+.072*rim+.061*rib+.036*S(a),.039+.029*rim],v*(under?.83:1));
 vert(L,p,normal,(u+1)/2,t*.5,col.map(x=>clip(x)));
 if(j>0&&(k<stride-1||!lod)){let m=r0+k,l=r0+(k+1)%stride;quad(L,m-stride,m,l,l-stride)}
 }}
 if(!lod){for(let k=1;k<stride-1;k++){L.idx.push(0,k,k+1);let z=steps*stride;L.idx.push(z,z+k+1,z+k)}}
 M.push(L);
 }
 if(dew&&wet>.05){
 let n=Math.floor((lod?10:51)*wet*g(.75,1.3));
 for(let j=0;j<n;j++){
 let t=dd(.31,coiled?1.18:1.48),F=frame(t),u=dd(-.97,.97),r=min(.043+.125*dd()**1.6,F.w*.23);
 let P=surface(F,u,.32*r);
 sphere(drops,P,[r,r*.76,r*1.14],lod?5:8,lod?3:5,[.88,.79,.54],0,0,[F.W,F.U,F.A])
 }}
 }
 M.push(core);if(hairs.idx.length)M.push(hairs);if(drops.idx.length)M.push(drops);
 for(let m of M)for(let k=1;k<m.p.length;k+=3){low=min(low,m.p[k]);high=max(high,m.p[k])}
 let fac=target/high,bounds=[1,1,1,-1,-1,-1],tri=0;
 for(let m of M){tri+=m.idx.length/3;
 for(let j=0;j<m.p.length;j++){let x=m.p[j]*=fac*.01,k=j%3;bounds[k]=min(bounds[k],x);bounds[k+3]=max(bounds[k+3],x)}
 for(let key of ['p','n','rgb','uv'])m[key]=Float32Array.from(m[key]);m.idx=(m.p.length/3>65535?Uint32Array:Uint16Array).from(m.idx)}
 return {M,bounds,tri,N,config,target}
}

export { make, mats };

export const species = {
  id: 'copperCoil', zh: '铜卷叶', en: 'Copper Coil',
  defaults: { seed: 2718, humidity: 62, width: 100, count: 0, roots: true, dew: true, lod: 0 },
  // the hand-made frond, baked flat (tools/vesper/bake-flora-asset.py copperCoil); the rest is generated
  parts: { dir: 'design/vesper/flora/copperCoil/', files: { leaf: 'leaf.glb' } },
  // the viewer's species strip
  seeds: [2718, 385, 1211, 102, 1654, 217],
  params: [
    { key: 'humidity', zh: '环境湿度', min: 0, max: 100, note: '干燥 · 收卷 / 海雾 · 舒展' },
    { key: 'width', zh: '叶片宽度', min: 65, max: 135 },
    { key: 'count', zh: '叶片数量', min: 0, max: 16, note: '0 = 随种子' },
  ],
  make, mats,
};
