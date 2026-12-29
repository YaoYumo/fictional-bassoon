// Orthographic rasterizer, z-buffer, key shadow map and studio light rig.
// Ported verbatim from the design viewer (Vesper_Viewer_03.html, CopperView):
// renders any Vesper plant (kit.js conventions, four material classes) to
// RGBA pixels with no GPU, for the node previews and the plant lab.
//   render(model, W, H, {yaw, pitch, zoom, fast, panX, panY}, [cuticle, bark])
// where cuticle / bark are 256 x 1024 RGBA arrays (design/vesper/source/*.png).
// (Vesper addition: a mesh may name a third, neutral layer with `tex: 2`.)
/* eslint-disable */
const {sin,cos,max,min,floor,pow,sqrt,abs}=Math;
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],norm=a=>a.map(i=>i/sqrt(dot(a,a)));
function axes(a,b){return [[cos(a),0,-sin(a)],[-sin(a)*sin(b),cos(b),-cos(a)*sin(b)],[sin(a)*cos(b),sin(b),cos(a)*cos(b)]]}
function map(mdl,W,H,yaw,pitch,zoom,shade,tex,fast,lightBG,panX=0,panY=0){
 let frame=axes(yaw,pitch),{bounds:B,M}=mdl,mid=[(B[0]+B[3])/2,(B[1]+B[4])/2,(B[2]+B[5])/2],size=max(B[4]-B[1],B[3]-B[0],B[5]-B[2]),S=zoom*min(W,H)*.835/size,ox=W*(.5+panX),oy=H*(.5+panY),pixels=new Uint8ClampedArray(W*H*4),zbuf=new Float32Array(W*H).fill(-999);
 const light=axes(yaw-.91,.94),dir=light[2],lightS=shade===null?0:sqrt(shade.length),K=lightS*.695/size;
 const key=norm(dir.map((q,i)=>q+frame[2][i])),back=norm([.89,.58,-.71]),edge=norm([.89,.58,.29]);
 const hx=dot(key,frame[0]),hy=dot(key,frame[1]),hz=dot(key,frame[2]),lx=dot(dir,frame[0]),ly=dot(dir,frame[1]),lz=dot(dir,frame[2]);
 const ss=light.map(A=>frame.map(B=>dot(A,B)));
 for(let m of M){
 let p=m.p,q=m.n,clr=m.rgb,uv=m.uv,idx=m.idx,mt=m.mat,nd=p.length,buf=new Float32Array(nd*2),a=frame[0],b=frame[1],c=frame[2];
 let layer=tex?tex[m.tex!=null&&tex[m.tex]?m.tex:min(1,mt)]:null;
 if(!tex&&mt===3)continue;
 for(let i=0;i<nd;i+=3){
  let x=p[i]-mid[0],y=p[i+1]-mid[1],z=p[i+2]-mid[2];
  buf[i]=ox+S*(x*a[0]+y*a[1]+z*a[2]);buf[i+1]=oy-S*(x*b[0]+y*b[1]+z*b[2]);buf[i+2]=S*(x*c[0]+y*c[1]+z*c[2]);
  if(tex){
   let X=q[i],Y=q[i+1],Z=q[i+2];
   buf[i+nd]=X*a[0]+Y*a[1]+Z*a[2];buf[i+1+nd]=X*b[0]+Y*b[1]+Z*b[2];buf[i+2+nd]=X*c[0]+Y*c[1]+Z*c[2];
  }
 }
 for(let t=0;t<idx.length;t+=3){
  let i=idx[t]*3,j=idx[t+1]*3,k=idx[t+2]*3;
  let ax=buf[i],ay=buf[i+1],bx=buf[j],by=buf[j+1],cx=buf[k],cy=buf[k+1],dx=bx-ax,dy=by-ay,ex=cx-ax,ey=cy-ay,det=dx*ey-dy*ex;
  if(abs(det)<.00001||det>0&&!(mt===0&&mdl.config.lod))continue;
  let flip=det<0?1:-1;
  let x0=max(0,Math.ceil(min(ax,bx,cx))),x1=min(W-1,floor(max(ax,bx,cx))),y0=max(0,Math.ceil(min(ay,by,cy))),y1=min(H-1,floor(max(ay,by,cy)));
  if(x1<x0||y1<y0)continue;
  const ux=ey/det,uy=-ex/det,vx=-dy/det,vy=dx/det;
  let it=idx[t]*2,jt=idx[t+1]*2,kt=idx[t+2]*2;
  for(let y=y0;y<=y1;y++){
   let u=ux*(x0-ax)+uy*(y-ay),v=vx*(x0-ax)+vy*(y-ay);
   for(let x=x0;x<=x1;x++,u+=ux,v+=vx){
    let w=1-u-v;if(u<-.00001||v<-.00001||w<-.00001)continue;
    let o=y*W+x,Z=w*buf[i+2]+u*buf[j+2]+v*buf[k+2];if(Z<zbuf[o])continue;zbuf[o]=Z;if(!tex)continue;
    let X=w*buf[i+nd]+u*buf[j+nd]+v*buf[k+nd],Y=w*buf[i+1+nd]+u*buf[j+1+nd]+v*buf[k+1+nd],nz=w*buf[i+2+nd]+u*buf[j+2+nd]+v*buf[k+2+nd];
    let inv=flip/sqrt(X*X+Y*Y+nz*nz+.0000001);X*=inv;Y*=inv;nz*=inv;
    let shadow=1;
    if(shade&&mt!==3){
     let f1=(x-ox)*K/S,f2=(oy-y)*K/S,f3=Z*K/S;
     let sx=lightS*.5+f1*ss[0][0]+f2*ss[0][1]+f3*ss[0][2],sy=lightS*.5-f1*ss[1][0]-f2*ss[1][1]-f3*ss[1][2],sz=f1*ss[2][0]+f2*ss[2][1]+f3*ss[2][2];
     let rr=(sy|0)*lightS+(sx|0);
     let z=sz+2.45;
     if(shade[rr]>z)shadow-=.16;if(shade[rr+1]>z)shadow-=.16;if(shade[rr+lightS]>z)shadow-=.16;if(shade[rr+lightS+1]>z)shadow-=.16;
    }
    let L=X*lx+Y*ly+nz*lz,R=X*back[0]+Y*back[1]+nz*back[2],A=max(0,X*hx+Y*hy+nz*hz),F=max(0,1-abs(nz)),rim=max(0,X*edge[0]+Y*edge[1]+nz*edge[2]);
    let r,g,b;
    if(mt===3){
     let glow=pow(A,47)+.74*pow(rim,35)+.44*pow(max(0,-Y),6);
     let gl=glow*250+F**3*175;
     r=112-65*Y+gl;g=68-44*Y+gl;b=28-20*Y+gl;
    }else{
     let U=w*uv[it]+u*uv[jt]+v*uv[kt],V=w*uv[it+1]+u*uv[jt+1]+v*uv[kt+1],px=4*((U*255|0)+256*(V*1023|0));
     let red=(clr[i]*w+clr[j]*u+clr[k]*v),gr=(clr[i+1]*w+clr[j+1]*u+clr[k+1]*v),bl=(clr[i+2]*w+clr[j+2]*u+clr[k+2]*v);
     let val=.195+.085*Y+shadow*(.95*max(0,L)+(mt===0?.28:0)*max(-L,0))+.44*max(0,R);
     let spec=(mt===0?1:.3)*(shadow*(pow(A,65)*134+pow(A,10)*34)+pow(rim,32)*152+F**4*38)*layer[px]/226;
     let heat=mt===0?max(0,-L)*shadow:0;
     r=layer[px]*sqrt(red*(val+heat*.21))*1.11+spec;
     g=layer[px+1]*sqrt(gr*val)*1.01+spec*.99;
     b=layer[px+2]*sqrt(bl*val)*(.98-.37*heat)+spec*.92;
    }
    let out=4*o;pixels[out]=r;pixels[out+1]=g;pixels[out+2]=b;pixels[out+3]=255
   }
  }
 }
}
 if(!tex)return zbuf;
 if(!fast){
 for(let i=0;i<W*H;i++)if(zbuf[i]>-900){
 let z=zbuf[i],n=0,sc=W/1200;
 for(let d of [3,9,21]){
 let offset=max(1,Math.round(sc*d)),v=offset*W,rad=d*sc*1.3;
 for(let du of [-v,v,offset,-offset]){let dz=zbuf[i+du]-z;if(dz>rad&&dz<62*sc)n+=(1-dz/(62*sc))}
 }
 let f=1-n*.046;pixels[4*i]*=f;pixels[4*i+1]*=f;pixels[4*i+2]*=f
 }}
 return pixels
}
function render(mdl,W,H,settings,tex){
 let {yaw,pitch,zoom,fast,panX,panY}=settings;
 let depth=fast?null:map(mdl,1024,1024,yaw-.91,.94,.695/.835,null,null,true);
 return map(mdl,W,H,yaw,pitch,zoom,depth,tex,fast,false,panX,panY)
}

export { render };
