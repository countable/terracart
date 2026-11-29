/* Native facade sampling and validation shared by the closed building shells. */
(function(root){
 const roofSamples={dreamland_corner:[8,32,16,16],dreamland_wide:[8,32,16,16],dreamland_house:[8,36,16,16],com:[168,32,16,16],fdr:[128,25,16,16],market:[20,19,32,12],trader:[16,56,16,7],pp_brick:[8,16,16,24],pp_plaster:[8,16,16,16],pp_cabin:[12,40,16,16]};
 function sourceFacadeSlices(spec,length){
  const W=spec.right-spec.left,edge=Math.min(spec.posts[1]-spec.left+4,W/4,length/4);
  if(Math.abs(length-W)<1)return {parts:[[0,length,W,0]],center:length/2};
  const native=W-2*edge,body=length-2*edge,count=Math.floor((body+1e-6)/native),gap=(body-count*native)/2;
  const parts=[[0,edge,W,W-edge]];
  if(gap>.001)parts.push([edge,edge+gap,256+gap,256]);
  for(let i=0;i<count;i++){const a=edge+gap+i*native;parts.push([a,a+native,W-edge,edge]);}
  if(gap>.001)parts.push([length-edge-gap,length-edge,256+gap,256]);
  parts.push([length-edge,length,edge,0]);
  return {parts,center:count?edge+gap+(Math.floor((count-1)/2)+.5)*native:length/2};
 }
 function facadeDoorRect(spec,key){
  const frames={market:[14,61,22,29],trader:[43,74,27,24],fdr:[153,77,30,35],com:[191,76,18,20],pp_brick:[32,52,32,28],pp_plaster:[32,52,32,28],pp_cabin:[34,88,28,24]};
  return frames[key]||spec.door;
 }
 function prepareFootprintMaterial(ctx,image,spec,key){
  const r=roofSamples[key]||[spec.left+8,spec.peak+8,16,16];
  // Fill underneath alpha before tiling; roof surfaces must stay opaque.
  const scratch=document.createElement('canvas');scratch.width=r[2];scratch.height=r[3];const c=scratch.getContext('2d');c.imageSmoothingEnabled=false;
  // Undo the source plane's pixel shear before repeating it on a new roof.
  // This removes the baked 2D diagonal that otherwise zigzags at tile seams.
  const shear=({com:-.5,trader:-20/38,pp_cabin:-.5})[key]||0;
  c.setTransform(1,-shear,0,1,-r[0],-r[1]+shear*r[0]);c.drawImage(image,0,0);c.setTransform(1,0,0,1,0,0);const pixels=c.getImageData(0,0,r[2],r[3]).data;let color=[100,70,50];for(let i=0;i<pixels.length;i+=4)if(pixels[i+3]===255){color=[pixels[i],pixels[i+1],pixels[i+2]];break;}
  ctx.save();ctx.beginPath();ctx.rect(256,616,256,256);ctx.clip();ctx.fillStyle='rgb('+color.join(',')+')';ctx.fillRect(256,616,256,256);for(let y=616;y<872;y+=r[3])for(let x=256;x<512;x+=r[2])ctx.drawImage(scratch,x,y);ctx.restore();
  if(key==='pp_plaster'){
   // Restored cottages wear the cabin's broad roof boards, never the
   // source's small shingles. Courses keep the cabin's 16-texel rhythm and
   // take the cottage's own roof base, seam and highlight pixels.
   const px=(sx,sy)=>{c.setTransform(1,0,0,1,0,0);c.clearRect(0,0,1,1);c.drawImage(image,sx,sy,1,1,0,0,1,1);return 'rgb('+[...c.getImageData(0,0,1,1).data].slice(0,3).join(',')+')';};
   const base=px(20,20),seam=px(20,15),light=px(20,8);
   ctx.save();ctx.fillStyle=base;ctx.fillRect(256,616,256,256);
   for(let y=616;y<872;y+=16){ctx.fillStyle=seam;ctx.fillRect(256,y+2,256,1);ctx.fillStyle=light;ctx.fillRect(256,y+3,256,1);
    ctx.fillStyle=seam;ctx.fillRect(256,y+11,256,1);ctx.fillStyle=light;ctx.fillRect(256,y+12,256,1);}
   ctx.restore();
  }
  if(key==='fdr'){
   // Timber studs support the gables, as on the brick cottage. Sample the
   // blacksmith's own post and infill so the added supports share its palette.
   ctx.drawImage(image,132,60,1,1,0,628,256,1);
   for(let x=0;x<256;x+=16)ctx.drawImage(image,115,60,1,1,x,628,2,1);
   // Real-lot gables repeat native stone courses and vertical timber, not a
   // single grey texel. Keep the native model's one-row gable strip intact.
   for(let x=0;x<32;x+=24)ctx.drawImage(image,120,56,Math.min(24,32-x),16,x,640,Math.min(24,32-x),16);
   ctx.drawImage(image,113,56,6,16,0,640,6,16);
  }
  // Broad gable infill repeats native wood/brick courses instead of stretching
  // the complete triangular artwork across a much wider wall.
  if(!spec.sideRidge&&key!=='trader'){
   const rise=spec.eave-spec.peak,half=(spec.right-spec.left)/2;
   for(let row=0;row<=rise;row++){const width=Math.max(1,Math.min(8,Math.floor(row/rise*half-2)*2)),left=Math.round(spec.center-width/2);
    for(let x=0;x<256;x+=width)ctx.drawImage(image,left,spec.peak+row,width,1,x,976+row,Math.min(width,256-x),1);
   }
  }
  // A complete facade bay preserves the source's windows, beams, plaster and
  // foundation. Only the entrance is removed here and placed once as geometry.
  const W=spec.right-spec.left,H=spec.base-spec.eave;
  const facade=document.createElement('canvas');facade.width=W;facade.height=H;
  const f=facade.getContext('2d');f.imageSmoothingEnabled=false;
  f.drawImage(image,spec.wall[0],spec.eave,1,H,0,0,W,H);
  f.drawImage(image,spec.left,spec.eave,W,H,0,0,W,H);
  const samples={pp_brick:[12,16],pp_plaster:[12,16],pp_cabin:[12,16],market:[38,11],trader:[42,1],fdr:[120,24],com:[168,16]},[sx,sw]=samples[key]||[spec.wall[0],spec.wall[2]];
  if(spec.door){const [u,v,w,h]=facadeDoorRect(spec,key);for(let x=0;x<w;x+=sw){const width=Math.min(sw,w-x);f.drawImage(image,sx,v,width,h,u-spec.left+x,v-spec.eave,width,h);}}
  ctx.save();ctx.beginPath();ctx.rect(256,900,256,H);ctx.clip();for(let x=256;x<512;x+=sw)ctx.drawImage(image,sx,spec.eave,sw,H,x,900,sw,H);ctx.restore();
  ctx.save();ctx.beginPath();ctx.rect(0,900,256,H);ctx.clip();for(let x=0;x<256;x+=W)ctx.drawImage(facade,x,900);ctx.restore();
  if(key==='fdr'){
   // Tie the upper-storey posts together below the new gable infill. Use
   // the source's existing floor beam across both facade bays and fillers.
   for(let x=0;x<512;x+=24)ctx.drawImage(image,120,76,Math.min(24,512-x),4,x,900,Math.min(24,512-x),4);
  }
  if(key==='trader'){
   // Taller hidden walls continue the front's plaster, timber and windows.
   // Keep native pixel density; the door and its surround were erased above.
   ctx.save();ctx.beginPath();ctx.rect(0,616,256,128);ctx.clip();
   for(let y=744-H;y>616-H;y-=H)for(let x=0;x<256;x+=W)ctx.drawImage(facade,x,y);
   ctx.restore();
  }
 }
 function validateFootprint(polygon){
  if(!Array.isArray(polygon)||polygon.length<4)throw Error('A footprint needs at least four corners');
  const p=polygon.map(q=>Array.isArray(q)?{x:+q[0],y:+q[1]}:{x:+q.x,y:+q.y});
  if(p.length>1&&p[0].x===p.at(-1).x&&p[0].y===p.at(-1).y)p.pop();
  if(p.some(q=>!Number.isFinite(q.x)||!Number.isFinite(q.y)))throw Error('Footprint coordinates must be finite numbers');
  const edges=p.map((a,i)=>({a,b:p[(i+1)%p.length]}));
  for(const {a,b} of edges)if((a.x===b.x)===(a.y===b.y))throw Error('Footprint edges must be horizontal or vertical and nonzero');
  for(let i=0;i<edges.length;i++)for(let j=i+1;j<edges.length;j++){
   if(j===i+1||(i===0&&j===edges.length-1))continue;
   const {a,b}=edges[i],{a:c,b:d}=edges[j];
   if(Math.max(Math.min(a.x,b.x),Math.min(c.x,d.x))<=Math.min(Math.max(a.x,b.x),Math.max(c.x,d.x))&&Math.max(Math.min(a.y,b.y),Math.min(c.y,d.y))<=Math.min(Math.max(a.y,b.y),Math.max(c.y,d.y)))throw Error('Footprint edges cannot cross or touch themselves');
  }
  return true;
 }
 // prepareFootprintMaterial's tiled roof (256,616) repeats one source sample;
 // a whole number of samples is its seamless period.
 function roofTilePeriod(key){const r=roofSamples[key];return r?[Math.floor(256/r[2])*r[2],Math.floor(256/r[3])*r[3]]:null;}
 // Shared orthogonal footprint decomposition, opaque-edge BFS dilation, ring
 // normalization and face-record emission used by all authored building shells.
 function sections(ring,{merge=true}={}){
  const xs=[...new Set(ring.map(p=>p.x))].sort((a,b)=>a-b),ys=[...new Set(ring.map(p=>p.y))].sort((a,b)=>a-b),out=[];
  const inside=(x,y)=>{let hit=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){const a=ring[i],b=ring[j];if((a.y>y)!==(b.y>y)&&x<(b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x)hit=!hit;}return hit;};
  if(!merge){for(let i=1;i<xs.length;i++)for(let j=1;j<ys.length;j++)if(inside((xs[i-1]+xs[i])/2,(ys[j-1]+ys[j])/2))out.push({x0:xs[i-1],x1:xs[i],y0:ys[j-1],y1:ys[j]});return out;}
  for(let j=1;j<ys.length;j++){let start=null;for(let i=1;i<=xs.length;i++){const yes=i<xs.length&&inside((xs[i-1]+xs[i])/2,(ys[j-1]+ys[j])/2);if(yes&&start===null)start=xs[i-1];if(!yes&&start!==null){const prev=out.find(s=>s.x0===start&&s.x1===xs[i-1]&&s.y1===ys[j-1]);if(prev)prev.y1=ys[j];else out.push({x0:start,x1:xs[i-1],y0:ys[j-1],y1:ys[j]});start=null;}}}
  return out;
 }
 function normalizeRing(polygon,fallback,{validate=false}={}){
  const ring=(polygon||fallback).map(p=>Array.isArray(p)?{x:p[0],y:p[1]}:{...p});
  if(validate)validateFootprint(ring);
  if(ring.length>1&&ring[0].x===ring.at(-1).x&&ring[0].y===ring.at(-1).y)ring.pop();
  const signed=ring.reduce((s,p,i)=>{const q=ring[(i+1)%ring.length];return s+p.x*q.y-q.x*p.y;},0)/2;
  if(signed<0)ring.reverse();
  return {ring,area:Math.abs(signed)};
 }
 function extendSourceEdges(ctx,x,y,w,h,{minAlpha=1,copyAlpha=false}={}){
  const data=ctx.getImageData(x,y,w,h),p=data.data,n=w*h,queue=new Int32Array(n),seen=new Uint8Array(n);let head=0,tail=0;
  for(let i=0;i<n;i++)if(p[i*4+3]>=minAlpha){seen[i]=1;queue[tail++]=i;}
  while(head<tail){const i=queue[head++],ix=i%w;for(const j of [ix?i-1:-1,ix<w-1?i+1:-1,i-w,i+w]){if(j<0||j>=n||seen[j])continue;seen[j]=1;queue[tail++]=j;for(let k=0;k<3;k++)p[j*4+k]=p[i*4+k];p[j*4+3]=copyAlpha?p[i*4+3]:255;}}
  ctx.putImageData(data,x,y);return data;
 }
 function faceEmitter(faces,template,{fallbackUV,vOffset=0,base=null,autoWallDir=true}={}){
  const poly=(ps,uv,kind='wall',extra=null)=>{if(ps.length<3)return;for(let i=1;i<ps.length-1;i++){const points=[0,i,i+1].map(j=>({x:ps[j].x,y:ps[j].y,z:ps[j].z,tu:uv[j][0]/512,tv:(uv[j][1]+vOffset)/1024}));faces.push({...template,...base,points,projected:points.map(()=>({})),kind,feature:'body',sourceArt:true,layer:0,fallbackUV,wallDirection:autoWallDir&&kind==='wall'?{x:points[1].x-points[0].x,y:points[1].y-points[0].y}:undefined,...extra});}};
  poly.constant=(ps,u,v,kind='wall',extra=null)=>poly(ps,ps.map(()=>[u,v]),kind,extra);
  return poly;
 }
 root.AuthoredMesh={sections,normalizeRing,extendSourceEdges,faceEmitter};
 root.roofTilePeriod=roofTilePeriod;
 root.facadeDoorRect=facadeDoorRect;
 root.sourceFacadeSlices=sourceFacadeSlices;
 root.validateFootprint=validateFootprint;
 root.prepareFootprintMaterial=prepareFootprintMaterial;
})(typeof window==='undefined'?globalThis:window);
