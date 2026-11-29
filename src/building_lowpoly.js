// Retained, textured architecture. Only camera projection changes on rotation.
// Roofs use authored planes clipped to the exact footprint, not a sampled grid.
(function (global) {
  // One storey is 24 facade texels; FLOOR_HEIGHT/DETAIL_SCALE must stay 24 so
  // the sheet's beams, sills and door land on the geometry's floors. Both were
  // halved together (31.2/1.3 -> 15.6/.65) when buildings read twice too tall:
  // doors and windows shrink with the storey, so the facade keeps its scale.
  const FLOOR_HEIGHT=15.6, DETAIL_SCALE=.65, EAVE_RISE=2.5, ROOF_OVERHANG=5;
  // Legacy facade bays are 39 texels wide: alternate windows, door in bay 6.
  // Corner cuts sample a plain neighbour. Restored kits retain those splits
  // but fit complete opening bays to side walls in add(), keeping vertices
  // and roof UVs identical while replacing the blank corner samples.
  const BAY=39,DOOR_CENTRE=253.5,PLAIN_CENTRE=60.5;
  const wallStart=(span,entrance)=>entrance?DOOR_CENTRE-span/2:PLAIN_CENTRE+2*BAY*Math.ceil((span/2-PLAIN_CENTRE)/(2*BAY))-span/2;
  const bayAt=t=>Math.floor((t-2)/BAY),windowBay=k=>((k%2)+2)%2===0;
  function cornerBays(polys,[lo,hi],cut){
    const k0=bayAt(lo+1e-6),k1=bayAt(hi-1e-6),shift=(poly,d)=>poly.map(p=>({...p,tu:p.tu+d}));
    const cutLeft=lo>2+BAY*k0+1,cutRight=hi<2+BAY*k1+BAY-1;
    if(k0===k1)return windowBay(k0)&&(cutLeft||cutRight)?polys.map(p=>shift(p,BAY)):polys;
    const split=(polys,bound,side)=>polys.flatMap(poly=>{const l=cut(poly,'tu',bound,-1),r=cut(poly,'tu',bound,1);
      return [l.length>=3?(side<0?shift(l,BAY):l):null,r.length>=3?(side>0?shift(r,-BAY):r):null].filter(Boolean);});
    if(windowBay(k0)&&cutLeft)polys=split(polys,2+BAY*(k0+1),-1);
    if(windowBay(k1)&&cutRight)polys=split(polys,2+BAY*k1,1);
    return polys;
  }
  // The billboard look (docs/art/lowpoly-building-styles.md): every number
  // the ink pass, projection and dressing share, so sprites and meshes keep
  // agreeing. Authored exterior selection lives in authored_buildings.js.
  // restoredRoles lists the RESTORED_ROLES whose look is live; null makes all of them live.
  const LOOK={heightScale:1,inkPx:1,wallThickness:2.8,ink:0x2a2229,textured:true,facade:'cel',facadeVariant:'A',restoredRoles:['relic'],eaveBand:4.5,eaveShade:.5,flatRim:1.75,flatShade:4.5,sheet:768,
    chimney:{radius:4.4,cap:5.8,mouth:3.4,above:6.5,rise:3.5,capHeight:1.1,sides:0xd9c9b8,capColor:0x9c8f84,mouthColor:0x2a2229},
    wreck:{tint:0xb3a89e,roofTint:0xc5c2bc,debris:0x8f857a,beam:0x7d8b95,top:0xaa9b88,highlight:0xc2b29a,shadow:0x8c7d6b,mortar:0xaa9b88,cap:0xd6d6d6,ink:0x000000}};
  // wreck.cap tints the pale speckled caps of walls and fallen blocks a touch
  // below the lit wall faces; study-sheet wrecks keep their native caps.
  // The light of a wreck's inner wall faces and rubble floor: the middle cel step.
  const WRECK_INSIDE_LIGHT=.7;
  const WRECK_BORDER={color:0x413b32,alpha:.72,width:5,period:64,maskX:400,maskY:136};
  const mix=(a,b,t)=>{const c=i=>Math.round(((a>>i)&255)*(1-t)+((b>>i)&255)*t);return (c(16)<<16)|(c(8)<<8)|c(0);};
  const hash=(x,y)=>{let h=(x*374761393+y*668265263)|0;h=(h^(h>>>13))*1274126177;return ((h^(h>>>16))>>>0)/4294967296;};
  // Cell order of assets/Objects/BuildingMaterials/reference-materials-v3.png.
  // Roof kinds the cel sheet paints itself, with no approved-sheet crop.
  const PAINTED_ROOFS=['flat','boards'];
  const MATERIAL_TILE=96,MATERIAL_CELLS=['clay','slate','thatch','shingle','glazed','plaster','boards','rubble','brick','clapboard','flagstone','moss'];
  const ROLES={
    plain:{window:'casement',material:'plaster',finish:'cottage',roofMaterial:'clay',stories:1,style:'multistorey'},
    // Home — the player's house (building_overlay.js drawHome): one storey of
    // plaster under a broad-board ridge (the authored cabin's roof, which the
    // two-storey procedural Home keeps), and the one role with an `interior` recipe.
    home:{window:'casement',material:'plaster',finish:'cottage',roofMaterial:'boards',stories:1,style:'multistorey',variant:'ridge'},
    workshop:{window:'woodShutters',material:'timber',finish:'siding',roofMaterial:'slate',stories:1,style:'whitewash',variant:'ridge'},
    blacksmith:{window:'woodShutters',material:'stone',finish:'workshop',roofMaterial:'slate',stories:1,style:'brick',smoke:true,chimneyFlare:1.12},
    trader:{window:'slateShutters',material:'plaster',finish:'plaster',roofMaterial:'flat',stories:2,style:'multistorey',terraced:true},
    shop:{window:'shop',material:'plaster',finish:'plaster',roofMaterial:'flat',stories:2,style:'multistorey',terraced:true},
    seed:{window:'shop',material:'plaster',finish:'plaster',roofMaterial:'thatch',stories:1,style:'adobe'},
    supply:{window:'shop',material:'timber',finish:'siding',roofMaterial:'flat',stories:2,style:'whitewash',variant:'flat'},
    potion:{window:'shop',material:'plaster',finish:'plaster',roofMaterial:'clay',stories:2,style:'pyramid',variant:'inset'},
    relic:{window:'shop',material:'timber',finish:'masonry',roofMaterial:'redtile',stories:1,style:'pyramid',variant:'inset'},
    pet:{window:'shop',material:'timber',finish:'siding',roofMaterial:'thatch',stories:1,style:'japanese'},
    book:{window:'shop',material:'brick',finish:'masonry',roofMaterial:'clay',stories:2,style:'japanese'},
    wizard:{window:'arched',material:'stone',finish:'tower',roofMaterial:'copper',stories:4,style:'pyramid',shape:'wizard'},
    turret:{window:'casement',material:'stone',finish:'tower',roofMaterial:'slate',stories:1,style:'fort',shape:'turret'},
    wreck:{window:'casement',material:'timber',finish:'cottage',roofMaterial:'slate',stories:1,style:'ruin',shape:'wreck'},
  };
  // Player restoration is an opt-in from the overlay's existing claim predicate.
  // Keep ROLES intact for unowned buildings, special silhouettes and old viewers.
  // Shared commerce joinery repeats the roof colour in the wall canopy. The
  // smithy takes the generated grey stone: the pack's straight masonry is lilac.
  const RESTORED_HOUSE={material:'plaster',wallCell:'whitePlaster',finish:'cottage',
    facadeKit:'house',braces:true,chimneyFinish:'wall',
    window:'porthole',framing:'darkTimber',facadeTrim:'brass',body:0xeeeee4,
    roof:0xb97542,trim:0xb98546,roofMaterial:'copper',variant:'ridge',terraced:false};
  const RESTORED_SHOP={...RESTORED_HOUSE,wallCell:'orangeBrick',upperWallCell:'whitePlaster',shopWalls:'brickWhite',body:0xd8c5a0,
    facadeKit:'shop',braces:false,window:'brassShop',shopfront:true,awning:true};
  const RESTORED_ROLES={
    plain:{...RESTORED_HOUSE},home:{...RESTORED_HOUSE},
    blacksmith:{...RESTORED_HOUSE,material:'stone',wallCell:'smithStone',finish:'workshop',
      facadeKit:'smith',facadeVariant:'B',braces:false,emblem:'cog',chimneyFinish:'wall',
      body:0x85888a,roof:0x526b7b,roofMaterial:'blueSlate'},
    shop:{...RESTORED_SHOP,emblem:'shop',roof:0x526b7b,roofMaterial:'blueSlate'},
    trader:{...RESTORED_SHOP,emblem:'trader',roof:0x668f80,roofMaterial:'verdigris'},
    supply:{...RESTORED_SHOP,emblem:'supply',roof:0x668f80,roofMaterial:'verdigris'},
    seed:{...RESTORED_SHOP,emblem:'seed',roof:0x93966b,roofMaterial:'strawGreen'},
    pet:{...RESTORED_SHOP,emblem:'pet',roof:0x93966b,roofMaterial:'strawGreen'},
    potion:{...RESTORED_SHOP,emblem:'potion',roof:0x806288,roofMaterial:'violet'},
    relic:{...RESTORED_SHOP,emblem:'relic',roof:0xa04f3f,roofMaterial:'red'},
    book:{...RESTORED_SHOP,emblem:'book',roof:0x754958,roofMaterial:'plum'},
  };
  // Dreamland's collapsed architecture shares its intact house materials.
  // Explicit recipe selection keeps baseline and Rogue wrecks independent.
  const DREAMLAND_WRECK={tint:0xffffff,roofTint:0xffffff,debris:0xb58b5d,
    beam:0x9b6b3f,top:0xf6d6af,highlight:0xffebcf,shadow:0xc39a73,mortar:0xf6d6af,ink:0x000000};
  const ROGUE_WRECK={tint:0xffffff,roofTint:0xffffff,debris:0x898675,
    beam:0x797d70,top:0xa19c83,highlight:0xb0aa92,shadow:0x85816d,mortar:0xa19c83,ink:0x000000};
  const wreckLook=recipe=>recipe.artProfile==='dreamland'?DREAMLAND_WRECK:recipe.artProfile==='rogue'?ROGUE_WRECK:LOOK.wreck;
  function recipeFor(role,palette={},stories,restored=false){
    const spec=ROLES[role]||ROLES.plain,base=BuildingStyles.STYLES[spec.style];
    const recipe={...spec,role,body:palette.wall??base.wall,roof:palette.roof??base.roof,
      trim:palette.trim??0x614534,stories:stories||spec.stories};
    if(role==='wreck'){const char=(c,k)=>((Math.round((c>>16)*k)<<16)|(Math.round(((c>>8)&255)*k)<<8)|Math.round((c&255)*k));recipe.body=char(recipe.body,.65);recipe.roof=char(recipe.roof,.82);}
    if(restored&&RESTORED_ROLES[role]&&(!LOOK.restoredRoles||LOOK.restoredRoles.includes(role)))Object.assign(recipe,RESTORED_ROLES[role]);
    return recipe;
  }
  const cross = PolygonGeometry.cross;
  function triangulate(input) {
    const ring=input.map(p=>({...p}));
    PolygonGeometry.ensureCCW(ring);
    PolygonGeometry.removeCollinear(ring);
    return {ring,triangles:PolygonGeometry.triangulate(ring)};
  }

  const value=(plane,p)=>plane.x*p.x+plane.y*p.y+plane.c;
  function clip(poly,plane){const out=[];for(let i=0;i<poly.length;i++){
    const a=poly[i],b=poly[(i+1)%poly.length],da=value(plane,a),db=value(plane,b);
    if(da>=-1e-8)out.push(a);
    if((da< -1e-8&&db>1e-8)||(da>1e-8&&db< -1e-8)){
      const t=da/(da-db);out.push({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
    }
  }return out;}
  // Rim and shade bands of a flat deck, as trim faces flagged for add() to
  // colour from the recipe. Both inset rings must keep the deck's vertex count.
  // Boundary loops of coplanar triangles (edges used exactly once), wound for inset().
  function boundaryLoops(tris){
    const key=p=>p.x.toFixed(3)+','+p.y.toFixed(3),edges=new Map();
    for(const t of tris)for(let i=0;i<3;i++){const a=t[i],b=t[(i+1)%3],k=key(a)+'|'+key(b),rk=key(b)+'|'+key(a);
      if(edges.has(rk))edges.delete(rk);else edges.set(k,[a,b]);}
    const next=new Map();for(const [a,b] of edges.values())next.set(key(a),{a,b});
    const loops=[],used=new Set();
    for(const start of next.keys()){if(used.has(start))continue;const loop=[];let k=start;
      while(k&&!used.has(k)){used.add(k);const e=next.get(k);if(!e)break;loop.push({x:e.a.x,y:e.a.y});k=key(e.b);}
      if(loop.length>=3)loops.push(loop);}
    return loops;
  }
  function flatBands(ring,z,add,faces){
    if(typeof BuildingStyles==='undefined')return;
    // Terrace rings may run either way; copy because the caller owns this ring.
    ring=PolygonGeometry.ensureCCW(ring.slice());
    const band=(outer,inner,flag,layer)=>outer.forEach((a,i)=>{const b=outer[(i+1)%outer.length],c=inner[(i+1)%inner.length],d=inner[i];
      for(const tri of [[a,b,c],[a,c,d]]){add(tri.map(p=>({x:p.x,y:p.y,z:z+.01,u:0,v:0})),'trim',1);Object.assign(faces.at(-1),{[flag]:true,layer,inkGroup:1});}});
    const rim=BuildingStyles.inset(ring,LOOK.flatRim,2),shade=rim&&BuildingStyles.inset(ring,LOOK.flatShade,2);
    if(rim&&rim.length===ring.length)band(ring,rim,'rim',z-.004);
    if(shade&&shade.length===ring.length)band(rim,shade,'rimShade',z-.005);
  }
  // `entrance`: the ring edge (triangulate's ring, the one streetDoor
  // indexes) whose facade centres the door bay — the street door's wall
  // (owner, Oct 2026: doors face the nearest street). Without one, the
  // longest wall lowest on screen takes the door, as before.
  function buildGeometry(input,variant='ridge',height=29,overhang=0,chimneys=null,entrance=null,roofRise=14){
    const {ring,triangles}=triangulate(input);
    if(!triangles.length)return {ring,faces:[],roofTriangles:0,wallTriangles:0};
    // The longest facade defines a stable roof direction; camera heading never does.
    let edge=0,length=0;ring.forEach((p,i)=>{const q=ring[(i+1)%ring.length],d=Math.hypot(q.x-p.x,q.y-p.y);if(d>length){length=d;edge=i;}});
    const a=ring[edge],b=ring[(edge+1)%ring.length],ux=(b.x-a.x)/length,uy=(b.y-a.y)/length;
    // Reduce the offset around tiny returns rather than bridging a notch.
    let roofRing=ring,actualOverhang=0;
    if(overhang&&variant!=='flat'&&typeof BuildingStyles!=='undefined'){
      const pointSegment=(p,a,b)=>{const dx=b.x-a.x,dy=b.y-a.y,t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy)));
        return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);};
      const clearance=(loop,i,j)=>{const a=loop[i],b=loop[(i+1)%loop.length],c=loop[j],e=loop[(j+1)%loop.length];
        return Math.min(pointSegment(a,c,e),pointSegment(b,c,e),pointSegment(c,a,b),pointSegment(e,a,b));};
      // inset() limits a vertex's miter displacement to five offsets. Two
      // edges cannot halve a gap wider than twenty offsets; skip those pairs.
      const reach=overhang*20,boxes=ring.map((a,i)=>{const b=ring[(i+1)%ring.length];
        return {left:Math.min(a.x,b.x),right:Math.max(a.x,b.x),top:Math.min(a.y,b.y),bottom:Math.max(a.y,b.y)};});
      const gaps=[];
      for(let i=0;i<ring.length;i++)for(let j=i+2;j<ring.length;j++)if(i!==0||j!==ring.length-1){
        const a=boxes[i],b=boxes[j];
        if(Math.hypot(Math.max(0,a.left-b.right,b.left-a.right),Math.max(0,a.top-b.bottom,b.top-a.bottom))>reach)continue;
        const width=clearance(ring,i,j);if(width>1e-6&&width<=reach)gaps.push([i,j,width]);
      }
      for(let d=overhang;d>=.25;d/=2){const expanded=BuildingStyles.inset(ring,-d);
        // A valid offset can still almost seal a narrow concave return,
        // leaving a hairline roof slit through which the gable shows. Keep
        // at least half of each original edge so these notches stay readable.
        const keepsReturns=expanded&&expanded.every((p,i)=>{
          const q=expanded[(i+1)%expanded.length],a=ring[i],b=ring[(i+1)%ring.length];
          return Math.hypot(q.x-p.x,q.y-p.y)>=Math.hypot(b.x-a.x,b.y-a.y)*.5;
        })&&gaps.every(([i,j,width])=>clearance(expanded,i,j)>=width*.5-1e-7);
        if(keepsReturns){roofRing=expanded;actualOverhang=d;break;}
      }
    }
    const roofTris=triangulate(roofRing).triangles;
    const axes=[{x:ux,y:uy},{x:-uy,y:ux}],bounds=axes.map(v=>{
      const values=roofRing.map(p=>p.x*v.x+p.y*v.y);return [Math.min(...values),Math.max(...values)];
    });
    const planes=[],pitch=variant==='shallow'?.18:.42;
    const addAxis=i=>{const v=axes[i],[lo,hi]=bounds[i];planes.push({x:v.x*pitch,y:v.y*pitch,c:-lo*pitch},{x:-v.x*pitch,y:-v.y*pitch,c:hi*pitch});};
    if(variant!=='flat'){addAxis(1);if(variant==='inset')addAxis(0);}
    planes.push({x:0,y:0,c:variant==='flat'?0:variant==='inset'?4:variant==='shallow'?2.5:roofRise});
    const roofZ=p=>height+Math.max(0,Math.min(...planes.map(v=>value(v,p))));
    // Continuous distance across ridge slopes and their flat cap: per-plane
    // scaling used to jump the tile rows at the slope/cap seam.
    const roofV=p=>{
      const t=-p.x*uy+p.y*ux-bounds[1][0];
      if(variant!=='ridge'&&variant!=='shallow')return t;
      const width=bounds[1][1]-bounds[1][0],run=Math.min(width/2,planes.at(-1).c/pitch),flat=width-2*run;
      return Math.min(t,run)*Math.hypot(1,pitch)+Math.max(0,Math.min(t-run,flat))+Math.max(0,t-run-flat)*Math.hypot(1,pitch);
    };
    const faces=[];
    const add=(points,kind,light=1)=>{if(Math.abs(cross(...points))<1e-8&&kind==='roof')return;faces.push({points,kind,light,layer:kind==='roof'?2:kind==='trim'?1:0});};
    const planePolys=[];
    for(const tri of roofTris)for(let i=0;i<planes.length;i++){
      let poly=tri;for(let j=0;j<planes.length&&poly.length;j++)if(i!==j){const p=planes[i],q=planes[j];poly=clip(poly,{x:q.x-p.x,y:q.y-p.y,c:q.c-p.c});}
      if(poly.length<3)continue;
      planePolys.push({i,poly});
      const light=Math.max(.48,Math.min(1,.80-planes[i].x*.65-planes[i].y*.80));
      // An inset roof's flat top is a plain cap over its tiled skirt (the shop
      // awning look): solid colour, its own ink group, rim bands below.
      const flatCap=variant==='inset'&&i===planes.length-1;
      // Every slope is tiled from its own eave: u runs along the eave and v
      // grows downhill, so the sheet's course bottoms face the ground on all
      // faces at every heading (ridge and hip beams cover the seams). A
      // ridge's flat cap continues its first slope's mapping without a seam.
      let uv=p=>({u:p.x*ux+p.y*uy-bounds[0][0],v:roofV(p)});
      const slope=i<planes.length-1?i:flatCap?-1:0;
      if(slope>=0){const n={x:planes[slope].x/pitch,y:planes[slope].y/pitch},t={x:-n.y,y:n.x},rise=Math.hypot(1,pitch);
        const hi=Math.max(...roofRing.map(p=>p.x*n.x+p.y*n.y)),ulo=Math.min(...roofRing.map(p=>p.x*t.x+p.y*t.y));
        uv=p=>({u:p.x*t.x+p.y*t.y-ulo,v:(hi-p.x*n.x-p.y*n.y)*rise});}
      for(let j=1;j<poly.length-1;j++){add([poly[0],poly[j],poly[j+1]].map(p=>({...p,z:roofZ(p),...uv(p)})),'roof',flatCap?1:light);
        if(flatCap)Object.assign(faces.at(-1),{solid:true,tileCap:true,inkGroup:1,layer:2.2});}
    }
    if(variant==='inset'){const cap=faces.filter(f=>f.solid);
      for(const loop of boundaryLoops(cap.map(f=>f.points)))flatBands(loop,height+planes.at(-1).c,add,faces);}
    const roofTriangles=faces.length;
    let entranceEdge=entrance!=null&&entrance>=0&&entrance<ring.length?entrance:edge;
    if(entrance==null)ring.forEach((p,i)=>{const q=ring[(i+1)%ring.length],a=ring[entranceEdge],b=ring[(entranceEdge+1)%ring.length];
      if(Math.hypot(q.x-p.x,q.y-p.y)>=length-.001&&p.y+q.y>a.y+b.y)entranceEdge=i;
    });
    // Keep only cuts where the active roof slope actually changes. Pairwise
    // plane intersections hidden above the roof need no wall/fascia vertices.
    function roofCuts(a,b){
      const cuts=[0,1];
      for(let j=0;j<planes.length;j++)for(let k=j+1;k<planes.length;k++){
        const da=value(planes[j],a)-value(planes[k],a),db=value(planes[j],b)-value(planes[k],b),t=da/(da-db);
        if(t>1e-7&&t<1-1e-7)cuts.push(t);
      }
      cuts.sort((a,b)=>a-b);
      const unique=cuts.filter((t,i)=>!i||t-cuts[i-1]>1e-7);
      const z=t=>roofZ({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
      return unique.filter((t,i)=>!i||i===unique.length-1||
        Math.abs((z(t)-z(unique[i-1]))/(t-unique[i-1])-(z(unique[i+1])-z(t))/(unique[i+1]-t))>1e-5);
    }
    ring.forEach((a,i)=>{const b=ring[(i+1)%ring.length],cuts=roofCuts(a,b),length=Math.hypot(b.x-a.x,b.y-a.y);
      // Fixed density, centered entrance. Triangulate the entire wall silhouette
      // so a gable needs three triangles rather than two separate quads.
      const span=length/DETAIL_SCALE,start=wallStart(span,i===entranceEdge);
      const outline=[{x:0,y:0},{x:length,y:0},...cuts.slice().reverse().map(t=>({x:t*length,y:roofZ({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t})}))];
      for(const tri of triangulate(outline).triangles){add(tri.map(p=>({
        x:a.x+(b.x-a.x)*p.x/length,y:a.y+(b.y-a.y)*p.x/length,z:p.y,
        u:start+p.x/DETAIL_SCALE,v:height+28-p.y
      })),'wall');Object.assign(faces.at(-1),{wallDirection:{x:b.x-a.x,y:b.y-a.y},wallSpan:[start,start+span]});}
    });
    // A flat roof is one colour with a lighter rim and a darker band inside
    // it (the parapet's shadow); the ink outline marks the wall top. No lip.
    if(variant==='flat'){
      for(const f of faces)if(f.kind==='roof'){f.solid=true;f.light=1;f.inkGroup=1;}
      flatBands(ring,height,add,faces);
    }
    const wallTriangles=faces.length-roofTriangles;
    // A shallow vertical fascia gives the overhang a readable dark silhouette.
    // Only real slope changes split it, and it samples the existing solid texel.
    if(actualOverhang)roofRing.forEach((a,i)=>{
      const b=roofRing[(i+1)%roofRing.length],cuts=roofCuts(a,b);
      for(let j=1;j<cuts.length;j++){
        const p=t=>{const x=a.x+(b.x-a.x)*t,y=a.y+(b.y-a.y)*t;return {x,y,z:roofZ({x,y}),u:0,v:0};};
        const up=p(cuts[j-1]),uq=p(cuts[j]),lo={...up,z:up.z-2.8},hi={...uq,z:uq.z-2.8};
        add([lo,hi,uq],'trim',.6);add([lo,uq,up],'trim',.6);
      }
    });
    // Timber caps where two roof planes meet: ridges, hips and valleys.
    // Pieces from separate roof triangles merge into one beam per line.
    const lines=new Map();
    for(const {i,poly} of planePolys)poly.forEach((a,k)=>{const b=poly[(k+1)%poly.length];
      if(Math.hypot(b.x-a.x,b.y-a.y)<1)return;
      for(let j=0;j<planes.length;j++)if(j!==i&&[a,b].every(p=>Math.abs(value(planes[i],p)-value(planes[j],p))<1e-6)
        &&roofZ({x:(a.x+b.x)/2,y:(a.y+b.y)/2})-height>.5){
        const key=Math.min(i,j)+':'+Math.max(i,j);if(!lines.has(key))lines.set(key,{o:a,d:{x:b.x-a.x,y:b.y-a.y},spans:[]});
        const line=lines.get(key),len=Math.hypot(line.d.x,line.d.y),t=p=>((p.x-line.o.x)*line.d.x+(p.y-line.o.y)*line.d.y)/len;
        line.spans.push([Math.min(t(a),t(b)),Math.max(t(a),t(b))]);
      }
    });
    const beam=(quad,light)=>{for(const tri of [[quad[0],quad[1],quad[2]],[quad[0],quad[2],quad[3]],[quad[2],quad[1],quad[0]],[quad[3],quad[2],quad[0]]]){
      add(tri.map(p=>({...p,u:0,v:0})),'trim',light);Object.assign(faces.at(-1),{layer:2.5,beam:true});}};
    let chimneyAt=null,chimneyLength=0,chimneyLine=null;const chimneyMouths=[];
    for(const line of lines.values()){
      const len=Math.hypot(line.d.x,line.d.y),dx=line.d.x/len,dy=line.d.y/len,merged=[];
      for(const span of line.spans.sort((a,b)=>a[0]-b[0]))if(merged.length&&span[0]<=merged.at(-1)[1]+1e-6)merged.at(-1)[1]=Math.max(merged.at(-1)[1],span[1]);else merged.push([...span]);
      for(const [t0,t1] of merged){
        const at=(t,side)=>{const x=line.o.x+dx*t-dy*side*1.6,y=line.o.y+dy*t+dx*side*1.6;return {x,y,z:roofZ({x,y})+(side?0:1)};};
        beam([at(t0,-1),at(t1,-1),at(t1,0),at(t0,0)],1);beam([at(t0,0),at(t1,0),at(t1,1),at(t0,1)],.6);
        // The chimney rises through the longest level ridge.
        const level=Math.abs(at(t0,0).z-at(t1,0).z)<1e-3;
        if(level&&t1-t0>chimneyLength&&(variant==='ridge'||variant==='shallow')){chimneyLength=t1-t0;chimneyAt=at(t0+(t1-t0)*.28,0);chimneyLine={at,t0,t1};}
      }
    }
    if(chimneyAt&&chimneyLength>24){
      // A cobbled stack with a wider cap and a dark mouth. Sides are walls
      // with raw UVs into the sheet's stone plinth rows (tv 105..128).
      // The stack shares the building's upper outer silhouette.
      const count=chimneys?.count||1,scale=chimneys?.scale||1,C=LOOK.chimney;
      const stack=(c,column)=>{
        const corners=rr=>[[-1,-1],[1,-1],[1,1],[-1,1]].map(([sx,sy])=>({x:c.x+(ux*sx-uy*sy)*rr,y:c.y+(uy*sx+ux*sy)*rr}));
        const top=c.z+C.above+C.rise*scale,capZ=top-C.capHeight*scale,body=corners((chimneys?.flare?C.cap*chimneys.flare:C.radius)*scale),lo=Math.min(...body.map(roofZ))-1;
        const box=(ring,z0,z1,kind,color,layer,textured,upper=ring)=>ring.forEach((a,k)=>{const b=ring[(k+1)%4];
          const uv=p=>textured?{u:4+column*40+k*10+Math.hypot(p.x-a.x,p.y-a.y)/DETAIL_SCALE,v:105+(z1-p.z)/DETAIL_SCALE}:{u:0,v:0};
          for(const tri of [[{...a,z:z0},{...b,z:z0},{...upper[(k+1)%4],z:z1}],[{...a,z:z0},{...upper[(k+1)%4],z:z1},{...upper[k],z:z1}]]){
            add(tri.map(p=>({...p,...uv(p)})),kind,1);Object.assign(faces.at(-1),{color,wallDirection:{x:b.x-a.x,y:b.y-a.y},layer,chimney:true,inkGroup:2,rawUV:textured||undefined});}});
        box(body,lo,capZ,'wall',C.sides,2.6,true,chimneys?.flare?corners(C.cap*scale):body);
        const cap=corners(C.cap*scale);box(cap,capZ,top,'trim',C.capColor,2.62,false);
        for(const tri of [[0,1,2],[0,2,3]]){add(tri.map(k=>({...cap[k],z:top,u:0,v:0})),'trim',1);Object.assign(faces.at(-1),{color:C.capColor,layer:2.7,chimney:true,inkGroup:2});}
        const mouth=corners(C.mouth*scale);
        for(const tri of [[0,1,2],[0,2,3]]){add(tri.map(k=>({...mouth[k],z:top+.01,u:0,v:0})),'trim',1);Object.assign(faces.at(-1),{color:C.mouthColor,layer:2.71,chimney:true,inkGroup:2});}
        chimneyMouths.push({x:c.x,y:c.y,z:top});
      };
      (count>1?[.26,.74]:[.28]).forEach((t,i)=>stack(chimneyLine.at(chimneyLine.t0+(chimneyLine.t1-chimneyLine.t0)*t,0),i));
    }
    return {ring,roofRing,actualOverhang,faces,roofTriangles,wallTriangles,trimTriangles:faces.length-roofTriangles-wallTriangles,height,roofZ,ridge:{x:ux,y:uy},chimneyMouths,entranceEdge};
  }
  const meshCache=new Map();
  function cachePut(cache,key,value,limit=96){
    if(cache.size>=limit)cache.delete(cache.keys().next().value);
    cache.set(key,value);return value;
  }
  function geometry(input,variant='ridge',height=29,overhang=0,chimneys=null,entrance=null,roofRise=14){
    const key=variant+':'+roofRise+':'+height+':'+overhang+':'+(chimneys?chimneys.count+'x'+chimneys.scale+'x'+(chimneys.flare||0):'')+':'+(entrance??'')+':'+input.map(p=>p.x.toFixed(4)+','+p.y.toFixed(4)).join(';');
    if(meshCache.has(key))return meshCache.get(key);
    const mesh=buildGeometry(input,variant,height,overhang,chimneys,entrance,roofRise);
    return cachePut(meshCache,key,mesh);
  }
  // THE ROOM. A building's geometry with its roof off, for the player's house
  // while they stand inside it (recipe.interior): every wall cut level at the
  // eaves (z ≤ height) — a gable end stops where its neighbours do — the inner
  // face of every wall, wound to face into the room so the far walls show
  // where the outer faces are culled, and a band across the wall tops between
  // the two, which is the walls' thickness seen from above. No trim, no
  // chimney, no beams: nothing stands above the eaves. The inner faces wear
  // a shared interior sheet with the exterior opening UVs. A SKINNED house
  // (authoredOutline, base.authored) keeps its own skin: the outer faces are
  // the facade the player saw from outside, cut at its eaves, the inner faces
  // the same art turned inward, and the tops its plain wall texel. The room's
  // `height` is that cut, not the skin's roof peak: the indoor mask
  // (lighting.js indoorLift) sweeps the house by it, and a one-storey roof
  // peak reads as a second storey of lit wall.
  function interiorGeometry(base,thickness){
    const key='interior:'+thickness+':'+JSON.stringify(base.faces,(k,v)=>k==='texture'||k==='projected'||k==='support'?undefined:v);
    if(meshCache.has(key))return meshCache.get(key);
    const H=base.authored?base.eaveHeight??base.height:base.height,ring=base.ring,faces=[];
    // THE WALL EACH FACE STANDS ON (`edge`: the ring edge's index). Inside
    // Home the player walks among the walls, so `add` raises each wall as a
    // render object of its own and the shared world sort (render.js
    // sortWorldDepth, via worldPieces) seats the player between the wall
    // behind and the wall in front. One mesh per house would put the whole
    // room before or behind the player at once.
    // Use the whole triangle: its only ground vertex may be a corner shared
    // by two walls, which can assign half of a styled wall to its neighbour.
    const edgeOf=(pts)=>{
      const m={x:pts.reduce((t,p)=>t+p.x,0)/pts.length,y:pts.reduce((t,p)=>t+p.y,0)/pts.length};
      let best=0,bestD=Infinity;ring.forEach((a,i)=>{const b=ring[(i+1)%ring.length],dx=b.x-a.x,dy=b.y-a.y,l2=dx*dx+dy*dy||1;
        const t=Math.max(0,Math.min(1,((m.x-a.x)*dx+(m.y-a.y)*dy)/l2)),d=Math.hypot(m.x-(a.x+dx*t),m.y-(a.y+dy*t));
        if(d<bestD){bestD=d;best=i;}});return best;};
    const cutZ=(poly,bound)=>{const out=[];poly.forEach((a,i)=>{const b=poly[(i+1)%poly.length],da=bound-a.z,db=bound-b.z;
      if(da>=-1e-8)out.push(a);
      if((da<0&&db>0)||(da>0&&db<0)){const t=da/(da-db),p={};for(const k of ['x','y','z','u','v','tu','tv'])if(a[k]!==undefined)p[k]=a[k]+(b[k]-a[k])*t;out.push(p);}});return out;};
    // Put the entire thickness outside the playable footprint. Preserve the
    // original edge parameter and UVs on both sides, including entrance bays.
    const outer=typeof BuildingStyles!=='undefined'?BuildingStyles.inset(ring,-thickness):null;
    const shell=outer||ring;
    // Outward is the ring's right-hand side when its signed area is positive
    // (clockwise on screen, y down), else its left.
    const winding=Math.sign(ring.reduce((s,p,i)=>{const q=ring[(i+1)%ring.length];return s+p.x*q.y-q.x*p.y;},0))||1;
    for(const f of base.faces){
      if(f.kind!=='wall'||f.chimney)continue;
      const poly=cutZ(f.points,H),edge=edgeOf(f.points),a=ring[edge],b=ring[(edge+1)%ring.length];
      const dx=b.x-a.x,dy=b.y-a.y,len2=dx*dx+dy*dy||1,len=Math.sqrt(len2);
      // A face standing clear of its wall — the skin's door overlay, 0.2 out
      // so it never z-fights the facade (authoredOutline) — keeps that
      // clearance on both copies: the outer stands as far beyond the thick
      // wall's outer line, the inner as far into the room. Flattened onto
      // the wall line, the door flickered in place whenever the player saw
      // it from inside (owner, Oct 2026).
      const nx=dy/len*winding,ny=-dx/len*winding;
      const clear=p=>(p.x-a.x)*nx+(p.y-a.y)*ny;
      const move=p=>{const t=((p.x-a.x)*dx+(p.y-a.y)*dy)/len2,c=clear(p);
        return {...p,x:shell[edge].x+(shell[(edge+1)%ring.length].x-shell[edge].x)*t+nx*c,
          y:shell[edge].y+(shell[(edge+1)%ring.length].y-shell[edge].y)*t+ny*c};};
      const mirror=p=>{const c=clear(p);return c?{...p,x:p.x-2*nx*c,y:p.y-2*ny*c}:p;};
      for(let i=1;i<poly.length-1;i++){
        const tri=[poly[0],poly[i],poly[i+1]];
        const along=p=>((p.x-a.x)*dx+(p.y-a.y)*dy)/len;
        if(Math.abs((along(tri[1])-along(tri[0]))*(tri[2].z-tri[0].z)-(along(tri[2])-along(tri[0]))*(tri[1].z-tri[0].z))<1e-8)continue;
        faces.push({...f,points:tri.map(move),edge});
        faces.push({...f,points:[...tri].reverse().map(mirror),interior:true,edge,wallDirection:{x:-dx,y:-dy}});
      }
    }
    const skinWall=base.authored?base.faces.find(f=>f.kind==='wall'&&f.fallbackUV):null;
    if(outer)ring.forEach((d,i)=>{const c=ring[(i+1)%ring.length],a=outer[i],b=outer[(i+1)%ring.length];
      if(skinWall){const [tu,tv]=skinWall.fallbackUV;
        for(const tri of [[a,b,c],[a,c,d]])faces.push({...skinWall,points:tri.map(p=>({x:p.x,y:p.y,z:H,tu,tv})),
          projected:tri.map(()=>({})),kind:'trim',layer:1,wallTop:true,edge:i,wallDirection:undefined,feature:'wall-top'});
        return;}
      const length=Math.hypot(c.x-d.x,c.y-d.y);
      // A timber strip in the shared interior atlas wraps over the cut edge.
      const top=[{...a,u:0,v:112},{...b,u:Math.min(507,length/DETAIL_SCALE),v:112},
        {...c,u:Math.min(507,length/DETAIL_SCALE),v:116},{...d,u:0,v:116}];
      for(const tri of [[top[0],top[1],top[2]],[top[0],top[2],top[3]]])
        faces.push({points:tri.map(p=>({...p,z:H})),kind:'trim',rawUV:true,light:1,layer:1,wallTop:true,edge:i});
    });
    const mesh={...base,faces,height:H,wallOutset:outer?thickness:0,roofTriangles:0,wallTriangles:faces.filter(f=>f.kind==='wall').length,trimTriangles:faces.filter(f=>f.kind==='trim').length,interior:true,
      edges:ring.map((a,i)=>({a,b:ring[(i+1)%ring.length],index:i}))};
    return cachePut(meshCache,key,mesh);
  }
  // Use the imported style silhouettes, but omit their geometric surface marks.
  // Adjacent parapet segments share interior walls; cancel those before submission.
  function styleGeometry(points,styleId,recipe){
    // A tiny notch must not collapse every roof band into a broad trim cap.
    if((styleId==='pyramid'||styleId==='japanese')&&!BuildingStyles.inset(points,3))
      return geometry(points,styleId==='pyramid'?'inset':'ridge',recipe.stories*FLOOR_HEIGHT+EAVE_RISE);
    const base=BuildingStyles.STYLES[styleId]||BuildingStyles.STYLES.adobe;
    const scale=styleId==='ruin'?.75:(recipe.stories*FLOOR_HEIGHT+EAVE_RISE)/(base.height*recipe.stories);
    const cacheKey='style:'+styleId+':'+scale+':'+JSON.stringify(recipe)+':'+points.map(p=>p.x.toFixed(4)+','+p.y.toFixed(4)).join(';');
    if(meshCache.has(cacheKey))return meshCache.get(cacheKey);
    const model=BuildingStyles.build(points,styleId,{geometryOnly:true,scale,stories:recipe.stories,upperSetback:recipe.terraced?24:undefined,palette:{wall:recipe.body,roof:recipe.roof,trim:recipe.trim}});
    const faces=[],quads=new Map();
    const add=(p,kind,color,layer,extra)=>{
      const [a,b,c]=p,ux=b.x-a.x,uy=b.y-a.y,uz=b.z-a.z,vx=c.x-a.x,vy=c.y-a.y,vz=c.z-a.z;
      const nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx,len=Math.hypot(nx,ny,nz);
      if(len<1e-8)return;
      const light=kind==='wall'?1:Math.max(.63,Math.min(1,.90+(nx*.25+ny*.35)/len));
      if(kind==='roof'){
        // Project onto the actual slope, not its foreshortened ground footprint.
        const horizontal=Math.hypot(nx,ny);
        p=p.map(v=>({...v,u:horizontal>1e-8?(-ny*v.x+nx*v.y)/horizontal:v.x,
          v:horizontal>1e-8?(nx*nz*v.x+ny*nz*v.y-horizontal*horizontal*v.z)/(horizontal*len):v.y}));
      }
      faces.push({points:p,kind,light,color,layer:layer+(kind==='wall'?0.001:0),...extra});
    };
    // A flat deck keeps no parapet: its wall prisms go, and so does the cap that
    // sat on the parapet when a real deck lies just below it. The lower storey's
    // deck IS its parapet top (the storey walls are not capped), so caps stay
    // unless another cap level lies within 3.5 units beneath them.
    const flat=recipe.roofMaterial==='flat',capLevels=[...new Set(model.prisms.filter(p=>p.capped).map(p=>+p.top.toFixed(3)))].sort((a,b)=>a-b);
    const dropCaps=new Set(capLevels.filter((l,i)=>i&&l-capLevels[i-1]<3.5));
    for(const prism of model.prisms){
      const ring=prism.points,upper=prism.topPoints||ring;
      const trim=prism.colors.top===recipe.trim;
      if(flat&&trim&&prism.top-prism.bottom>1e-6)continue;
      if(flat&&prism.capped&&dropCaps.has(+prism.top.toFixed(3)))continue;
      for(let i=0;i<ring.length;i++){
        const j=(i+1)%ring.length,a=ring[i],b=ring[j],c=upper[j],d=upper[i],length=Math.hypot(b.x-a.x,b.y-a.y);
        const slope=!!prism.topPoints,kind=trim?'trim':slope?'roof':'wall';
        const span=length/DETAIL_SCALE,start=wallStart(span,false);
        const p=[{...a,z:prism.bottom,u:start},{...b,z:prism.bottom,u:start+span},{...c,z:prism.top,u:start+span},{...d,z:prism.top,u:start}];
        p.forEach(v=>{v.v=105-v.z;if(slope){v.u=v.x;v.v=v.y;}});
        const key=p.map(v=>[v.x,v.y,v.z].map(n=>n.toFixed(5)).join(',')).sort().join(';');
        if(quads.has(key))quads.set(key,null);else quads.set(key,{p,kind,color:trim?recipe.trim:null,layer:prism.bottom,extra:kind==='wall'?{wallSpan:[start,start+span]}:undefined});
      }
      if(prism.capped){for(const tri of triangulate(upper).triangles){
        const kind=trim&&!recipe.terraced?'trim':'roof';
        // A terrace cap sorts below walls rising from the same height.
        add(tri.map(p=>({...p,z:prism.top,u:p.x,v:p.y})),kind,kind==='trim'?recipe.trim:null,prism.top-.01);
        if(kind==='roof'&&recipe.roofMaterial==='flat')Object.assign(faces.at(-1),{solid:true,light:1,inkGroup:1});
      }
      }
    }
    for(const quad of quads.values())if(quad){const {p,kind,color,layer,extra}=quad;add([p[0],p[1],p[2]],kind,color,layer,extra);add([p[0],p[2],p[3]],kind,color,layer,extra);}
    // Slabs and material caps can emit the same top triangle twice. Keep one
    // surface; upper walls sit just after their supporting deck in painter order.
    const seenFaces=new Set();
    for(let i=faces.length-1;i>=0;i--){
      const f=faces[i],key=f.kind+':'+f.points.map(p=>[p.x,p.y,p.z].map(n=>n.toFixed(6)).join(',')).sort().join(';');
      if(seenFaces.has(key))faces.splice(i,1);else seenFaces.add(key);
    }
    // Flat decks dress like flat roofs. Prisms are convex pieces, so the rim
    // follows each deck's boundary loop; bands sort after the cap and before
    // the upper storey's walls, which start at prism.top+.001.
    if(recipe.roofMaterial==='flat'){
      const decks=new Map();
      for(const f of faces)if(f.kind==='roof'&&f.solid){const z=f.points[0].z.toFixed(3);(decks.get(z)||decks.set(z,[]).get(z)).push(f);}
      for(const deck of decks.values())for(const loop of boundaryLoops(deck.map(f=>f.points)))
        flatBands(loop,deck[0].points[0].z,(pts,kind)=>faces.push({points:pts,kind,light:1,layer:0}),faces);
    }
    const roofPoints=faces.filter(f=>f.kind==='roof').flatMap(f=>f.points);
    const minU=Math.min(...roofPoints.map(p=>p.u)),minV=Math.min(...roofPoints.map(p=>p.v));
    for(const p of roofPoints){p.u-=minU;p.v-=minV;}
    const mesh={faces,ring:points,height:model.height,uvBaseline:true,roofTriangles:faces.filter(f=>f.kind!=='wall').length,wallTriangles:faces.filter(f=>f.kind==='wall').length};
    return cachePut(meshCache,cacheKey,mesh);
  }
  // Compact special silhouettes are independent of the source footprint outline.
  // Player-restored wizard: fixed octagon, footprint plinth, street-facing door.
  function wizardGeometry(points,recipe,streets=[]){
    const {ring:foot,triangles}=triangulate(points);
    let area=0,cx=0,cy=0;
    foot.forEach((a,i)=>{const b=foot[(i+1)%foot.length],v=a.x*b.y-b.x*a.y;area+=v;cx+=(a.x+b.x)*v;cy+=(a.y+b.y)*v;});
    if(Math.abs(area)<1e-8)return {ring:foot,faces:[],height:0};
    cx/=3*area;cy/=3*area;
    const radius=21,base=3,stories=recipe.stories||4,h=base+stories*FLOOR_HEIGHT;
    const ring=Array.from({length:8},(_,i)=>({x:cx+radius*Math.cos(i*Math.PI/4+Math.PI/8),y:cy+radius*Math.sin(i*Math.PI/4+Math.PI/8)}));
    const door=streetDoor(ring,streets),entrance=door?door.edge:1;
    const key='wizard-v2:'+stories+':'+entrance+':'+foot.map(p=>p.x+','+p.y).join(';');
    if(meshCache.has(key))return meshCache.get(key);
    const faces=[],v=(p,z,u=0,v=0)=>({...p,z,u,v});
    const tri=(points,kind,layer,extra={})=>faces.push({points,kind,layer,light:1,...extra});
    const quad=(q,kind,layer,extra)=>{tri([q[0],q[1],q[2]],kind,layer,extra);tri([q[0],q[2],q[3]],kind,layer,extra);};
    // The low stone plinth keeps the source outline, including concave returns.
    for(const t of triangles)tri(t.map(p=>v(p,base)),'trim',-2,{color:0x887d69});
    foot.forEach((a,i)=>{const b=foot[(i+1)%foot.length];quad([v(a,0),v(b,0),v(b,base),v(a,base)],'trim',-3,{color:0x665e55,wallDirection:{x:b.x-a.x,y:b.y-a.y}});});
    ring.forEach((a,i)=>{const b=ring[(i+1)%8],dir={x:b.x-a.x,y:b.y-a.y};
      for(let f=0;f<stories;f++){
        const bay=f===0&&i===entrance?2:f===stories-1&&i===entrance?3:i%2===1?1:0,x=bay*32;
        const lo=base+f*FLOOR_HEIGHT,hi=lo+FLOOR_HEIGHT;
        quad([v(a,lo,x,24),v(b,lo,x+31,24),v(b,hi,x+31,0),v(a,hi,x,0)],'wall',f,{rawUV:true,wallDirection:dir});
      }
      // Broad copper collars, no miniature gears or geometry for masonry.
      for(let f=0;f<=stories;f++){
        const z=base+f*FLOOR_HEIGHT,aa={x:cx+(a.x-cx)*1.025,y:cy+(a.y-cy)*1.025},bb={x:cx+(b.x-cx)*1.025,y:cy+(b.y-cy)*1.025};
        quad([v(aa,z),v(bb,z),v(bb,z+2),v(aa,z+2)],'trim',stories+1,{color:0x9c5a35,wallDirection:dir});
      }
    });
    const outer=ring.map(p=>({x:cx+(p.x-cx)*1.06,y:cy+(p.y-cy)*1.06})),apex=h+26;
    outer.forEach((a,i)=>{const b=outer[(i+1)%8];tri([v(a,h+2,0,175),v(b,h+2,31,175),v({x:cx,y:cy},apex,15.5,128)],'roof',h+2,{rawUV:true,light:.82-.16*Math.cos((i+.5)*Math.PI/4)});});
    const tip=ring.map(p=>({x:cx+(p.x-cx)*.05,y:cy+(p.y-cy)*.05}));
    tip.forEach((a,i)=>{const b=tip[(i+1)%8],dir={x:b.x-a.x,y:b.y-a.y};quad([v(a,apex-1),v(b,apex-1),v(b,apex+2),v(a,apex+2)],'trim',apex,{color:0xc7a76c,wallDirection:dir});tri([v(a,apex+2),v(b,apex+2),v({x:cx,y:cy},apex+4)],'trim',apex+1,{color:0xc7a76c});});
    const mesh={ring,faces,height:apex+4,eaveHeight:h,uvBaseline:true,entrance,center:{x:cx,y:cy},
      roofTriangles:faces.filter(f=>f.kind==='roof').length,wallTriangles:faces.filter(f=>f.kind==='wall').length,trimTriangles:faces.filter(f=>f.kind==='trim').length};
    return cachePut(meshCache,key,mesh);
  }
  // One shared pixel atlas: 32x24 face bays and a triangular standing-seam panel.
  function wizardSheet(scene,recipe){
    const key='lowpoly:wizard-v2:'+recipe.roof;
    if(scene.textures.exists(key))return scene.textures.get(key);
    const tex=scene.textures.createCanvas(key,512,512),c=tex.getContext();
    const px=(x,y,w,h,color)=>{c.fillStyle='#'+color.toString(16).padStart(6,'0');c.fillRect(x,y,w,h);};
    px(0,0,512,512,0xd2c09a);
    for(let bay=0;bay<4;bay++){
      const x=bay*32;px(x,0,32,24,0xd2c09a);
      for(let y=5;y<24;y+=6){px(x,y,32,1,0xb3a185);for(let j=(y%12===5?8:0);j<32;j+=16)px(x+j,y-5,1,5,0xb3a185);}
      px(x,0,32,2,0x9c5a35);px(x,2,32,1,0x6b3d2a);px(x,22,32,2,0x9c5a35);
      if(bay===1||bay===2){const bottom=bay===2?23:20;px(x+7,8,18,bottom-8,0x6b3d2a);px(x+10,4,12,4,0x6b3d2a);px(x+8,8,16,bottom-9,0xc7a76c);px(x+11,5,10,3,0xc7a76c);px(x+10,9,12,bottom-10,bay===2?0x594535:0x5f8a88);px(x+12,6,8,3,bay===2?0x594535:0x5f8a88);if(bay===1){px(x+15,6,2,bottom-6,0xc7a76c);px(x+10,13,12,1,0xc7a76c);px(x+11,7,2,5,0xb9d4c6);}else{px(x+16,9,1,bottom-9,0x392f32);px(x+19,16,2,2,0xe1c184);}}
      if(bay===3){px(x+12,7,8,12,0x79604a);px(x+10,9,12,8,0x79604a);px(x+12,8,8,10,0xc7a76c);px(x+11,10,10,6,0xc7a76c);px(x+13,10,6,6,0x526f70);px(x+13,10,2,3,0xc9c18f);}
    }
    px(0,128,32,48,recipe.roof);
    for(let y=128;y<176;y++){const d=(y-128)*15.5/47;px(Math.round(15.5-d),y,1,1,0x9b9769);px(Math.round(15.5+d),y,1,1,0x344e4b);}
    px(510,126,1,1,0xffffff);tex.refresh();tex.setFilter(Phaser.Textures.FilterMode.NEAREST);return tex;
  }
  function specialGeometry(points,recipe,streets=[],identity=''){
    if(recipe.shape==='wizard')return wizardGeometry(points,recipe,streets);
    const xs=points.map(p=>p.x),ys=points.map(p=>p.y),cx=(Math.min(...xs)+Math.max(...xs))/2,cy=(Math.min(...ys)+Math.max(...ys))/2;
    // Projection subtracts a new camera origin at each retained-overlay
    // rebuild. Ignore its floating-point noise, just as geometry() does,
    // otherwise an unchanged wreck retriangulates on every walking crossing.
    const pointKey=p=>p.x.toFixed(4)+','+p.y.toFixed(4);
    const key='special:'+recipe.shape+':'+(recipe.artProfile||'')+':'+points.map(pointKey).join(';')
      +(recipe.shape==='wreck'?':'+identity+':'+streets.map(line=>line.map(pointKey).join(';')).join('|'):'');
    if(meshCache.has(key))return meshCache.get(key);
    if(recipe.shape==='wreck'){
      // Approved Crumbling foundation study: chunky broken masonry around open ground.
      // Stable identity seeds the broad breaches and scattered masonry.
      const seed=Array.from(String(identity||points.map(p=>p.x+','+p.y).join(';'))).reduce((n,c)=>Math.imul(n^c.charCodeAt(0),16777619),2166136261)>>>0;
      const random=(n,salt)=>hash(seed+n,salt);
      const H=14,SECTION=11,base=geometry(points,'ridge',H,0),faces=[],W=wreckLook(recipe);
      const xs2=points.map(p=>p.x),ys=points.map(p=>p.y),[xlo,xhi,ylo,yhi]=[Math.min(...xs2),Math.max(...xs2),Math.min(...ys),Math.max(...ys)];
      // Thickness is per edge: the free depth straight inward from its bays.
      // A whole-ring inset fails on any short jog or chamfer, which once
      // thinned every wall of an otherwise broad wreck; only a narrow annex's
      // own walls thin, so facing blocks keep floor between them.
      const ring=base.ring,inward=PolygonGeometry.polyArea(ring)<0?-1:1;
      const depth=(o,n,skip)=>ring.reduce((best,c,j)=>{if(j===skip)return best;
        const d=ring[(j+1)%ring.length],ex=d.x-c.x,ey=d.y-c.y,den=n.x*ey-n.y*ex;
        if(Math.abs(den)<1e-9)return best;
        const t=((c.x-o.x)*ey-(c.y-o.y)*ex)/den,s=((c.x-o.x)*n.y-(c.y-o.y)*n.x)/den;
        return t>1e-6&&s>=0&&s<=1?Math.min(best,t):best;},Infinity);
      const clipFootprint=PolygonGeometry.createFootprintClipper(ring);
      let piece=null;const pieces=[];
      const tri=(pts,kind,extra)=>{faces.push({points:pts,kind,light:1,layer:0,piece,...extra});return faces.at(-1);};
      const quad=(a,b,c,d,kind,extra)=>{tri([a,b,c],kind,extra);tri([a,c,d],kind,extra);};
      const clippedRing=core=>core.flatMap((q,i)=>[core[(i+core.length-1)%core.length],core[(i+1)%core.length]].map(r=>{
        const length=Math.hypot(r.x-q.x,r.y-q.y)||1,chip=Math.min(1,length*.2);
        return {x:q.x+(r.x-q.x)*chip/length,y:q.y+(r.y-q.y)*chip/length};
      }));
      const streetEntrance=streetDoor(ring,streets);
      let gap=null,doorway=null;
      if(ring.length>=3){
        // Wall sections around the ring, each with its own broken height.
        let parts=[];
        ring.forEach((a,i)=>{const b=ring[(i+1)%ring.length],len=Math.hypot(b.x-a.x,b.y-a.y);
          const count=Math.max(1,Math.floor(len/SECTION)),dir={x:b.x-a.x,y:b.y-a.y};
          // Keep the outside face on the source wall line. Independent
          // inward bays are clipped at acute corners and concave returns.
          const normal={x:-dir.y/len*inward,y:dir.x/len*inward};
          let free=Infinity;
          for(let k=0;k<count;k++)free=Math.min(free,depth({x:a.x+dir.x*(k+.5)/count,y:a.y+dir.y*(k+.5)/count},normal,i));
          const width=Math.max(.5,Math.min(8,free*.4));
          const band=(t,side)=>({x:a.x+dir.x*t+normal.x*width*(side+1)/2,
            y:a.y+dir.y*t+normal.y*width*(side+1)/2});
          for(let k=0;k<count;k++){const t0=k/count,t1=(k+1)/count;
            // Study B: five stepped bays out of nine, with open centres on long sides.
            parts.push({edge:i,len,dir,t0,t1,h:len>75&&Math.abs(k-(count-1)/2)<1.25?0:([5,10,14,11,5,0,0,0,0][k%9]*(.94+.06*random(i*97+k,19))),o0:band(t0,-1),o1:band(t1,-1),i0:band(t0,1),i1:band(t1,1)});}});
        const longest=parts.reduce((a,b)=>b.len>a.len?b:a).edge,span=parts.filter(p=>p.edge===longest);
        const start=Math.max(0,Math.floor(span.length/2)-1),gone=span[start],last=span[Math.min(start+1,span.length-1)];
        gone.h=0;last.h=0;gap={o0:gone.o0,o1:last.o1,i0:gone.i0,i1:last.i1};
        // Keep a broad entrance clear on the nearest street-facing wall.
        if(streetEntrance){
          const bays=parts.filter(p=>p.edge===streetEntrance.edge&&p.t0<.5+DOOR.width/(2*p.len)&&p.t1>.5-DOOR.width/(2*p.len));
          if(bays.length){for(const p of bays)p.h=0;
            doorway={...streetEntrance,o0:bays[0].o0,o1:bays.at(-1).o1,i0:bays[0].i0,i1:bays.at(-1).i1};}
        }
        const standing=parts.filter(p=>p.h>0);
        if(standing.length)standing.reduce((a,b)=>a.h>b.h?a:b).h=H;
        // Each surviving bay is its own chipped block, as in the volume study.
        // A half-pixel joint separates neighbours; one-pixel corner chips keep
        // broad caps from reading as a continuous extruded strip.
        parts.forEach(p=>{const {dir,len,t0,t1,h}=p;if(h<.5)return;
          const joint=Math.min(.25,len*(t1-t0)/8),dx=dir.x/len,dy=dir.y/len;
          const shift=(q,k)=>({x:q.x+dx*k,y:q.y+dy*k});
          const core=[shift(p.o0,joint),shift(p.o1,-joint),shift(p.i1,-joint),shift(p.i0,joint)];
          for(const contained of clipFootprint(core)){
          const rim=clippedRing(contained);
          piece=pieces.length;pieces.push({a:p.o0,b:p.o1});
          rim.forEach((q,i)=>{const r=rim[(i+1)%rim.length],span=Math.hypot(r.x-q.x,r.y-q.y);
            const u=8+(len*t0)%192;
            const uv=(pt,z,offset)=>({...pt,z,u:u+offset,v:8+H-z});
            quad(uv(q,0,0),uv(r,0,span),uv(r,h,span),uv(q,h,0),'wall',{
              rawUV:true,wreckMasonry:true,wallDirection:{x:r.x-q.x,y:r.y-q.y},
              interior:i===5,light:i===5?WRECK_INSIDE_LIGHT:1,
              wallEnd:i===3||i===7,wallBevel:i%2===0});
          });
          const cap=rim.map(q=>({...q,z:h,u:272+q.x-p.o0.x,v:24+q.y-p.o0.y}));
          for(let i=1;i<cap.length-1;i++)tri([cap[0],cap[i],cap[i+1]],'trim',{
            color:0xffffff,layer:2.4,wallTop:true,rawUV:true,chippedCap:true});
          }
        });
      }else for(const f of base.faces.filter(f=>f.kind==='wall')){faces.push(f);faces.push({...f,interior:true,light:WRECK_INSIDE_LIGHT,points:[...f.points].reverse()});}
      // This wreck scatter retains its boundary-exclusive ray rule; rubble on
      // the wall edge must stay outside rather than use pointInPolygon's epsilon.
      const inside=p=>{let hit=false;
        points.forEach((a,i)=>{const b=points[(i+1)%points.length];if((a.y>p.y)!==(b.y>p.y)&&p.x<a.x+(b.x-a.x)*(p.y-a.y)/(b.y-a.y))hit=!hit;});return hit;};
      // Flat ground follows the exact triangulated footprint, including concave returns.
      for(const t of triangulate(points).triangles)faces.push({kind:'roof',debris:true,layer:-1,color:0xffffff,light:1,rawUV:true,points:(cross(...t)<0?[...t].reverse():t).map(p=>({...p,z:0,u:1+(p.x-xlo)/Math.max(1,xhi-xlo)*382,v:129+(p.y-ylo)/Math.max(1,yhi-ylo)*382}))});
      // One masked strip per texture repeat replaces the separate dash quads.
      // The shared atlas supplies the gaps; no per-building texture bake or
      // custom shader is needed, and the seeded phase keeps edges varied.
      const border=(poly)=>{
        if(cross(poly[0],poly[1],poly[2])<0)poly=[...poly].reverse();
        for(let i=1;i<poly.length-1;i++)faces.push({kind:'trim',debris:true,footprintBorder:true,
          layer:-.8,color:WRECK_BORDER.color,opacity:WRECK_BORDER.alpha,light:1,rawUV:true,
          points:[poly[0],poly[i],poly[i+1]].map(p=>({...p,z:.01}))});
      };
      ring.forEach((a,i)=>{const b=ring[(i+1)%ring.length],len=Math.hypot(b.x-a.x,b.y-a.y)||1;
        const dx=(b.x-a.x)/len,dy=(b.y-a.y)/len,nx=-dy*WRECK_BORDER.width,ny=dx*WRECK_BORDER.width;
        const phase=Math.floor(random(i,83)*WRECK_BORDER.period);
        for(let at=1;at<len-1;){
          const start=(phase+at)%WRECK_BORDER.period,end=Math.min(len-1,at+WRECK_BORDER.period-start);
          const p={x:a.x+dx*at,y:a.y+dy*at},q={x:a.x+dx*end,y:a.y+dy*end};
          const u0=WRECK_BORDER.maskX+start,u1=u0+end-at,v0=WRECK_BORDER.maskY+1,v1=v0+6;
          for(const part of clipFootprint([{x:p.x+nx,y:p.y+ny},{x:q.x+nx,y:q.y+ny},q,p]))
            border(part.map(r=>({...r,u:u0+(r.x-p.x)*dx+(r.y-p.y)*dy,
              v:v1-((r.x-p.x)*-dy+(r.y-p.y)*dx)/WRECK_BORDER.width*(v1-v0)})));
          at=end;
        }
      });
      // Chunks of fallen wall: low turned blocks with wall-top lids and end-face
      // sides. Fallen stones remain completely inside the source footprint,
      // including those beside the breach. The same building seed keeps rubble consistent with its damage.
      const chunk=(k,x,y)=>{const n=hash(seed+k,29),m=hash(seed+k,31),a=n*Math.PI,dx=Math.cos(a),dy=Math.sin(a);
        const L=(4+4*m)/2,w=(4+1*n)/2,h=2+2*hash(seed+k,37);
        const base=[{x:x-dx*L+dy*w,y:y-dy*L-dx*w},{x:x+dx*L+dy*w,y:y+dy*L-dx*w},{x:x+dx*L-dy*w,y:y+dy*L+dx*w},{x:x-dx*L-dy*w,y:y-dy*L+dx*w}];
        if(!clipFootprint.contains(base))return false;
        piece=pieces.length;pieces.push({a:{x:x-2,y},b:{x:x+2,y}});
        const ccw=cross(base[0],base[1],base[2])>0,ring=clippedRing(ccw?base:[...base].reverse());
        ring.forEach((p,i)=>{const q=ring[(i+1)%ring.length],e=[{...p,z:0},{...q,z:0},{...q,z:h},{...p,z:h}].map((v,j)=>({...v,u:8+(j===1||j===2?Math.hypot(q.x-p.x,q.y-p.y):0),v:16-v.z}));
          quad(e[0],e[1],e[2],e[3],'trim',{color:W.top,layer:-.4,rubble:true,rubbleHeight:h,wreckMasonry:true,rawUV:true,wallDirection:{x:q.x-p.x,y:q.y-p.y}});});
        const lid=ring.map(p=>({...p,z:h,u:272+p.x-x,v:16+p.y-y}));
        for(let i=1;i<lid.length-1;i++)tri([lid[0],lid[i],lid[i+1]],'trim',{
          layer:-.3,rubble:true,rubbleTop:true,wallTop:true,chippedCap:true,rawUV:true,color:0xffffff});return true;};
      let chunks=0;
      if(gap){const mx=(gap.o0.x+gap.o1.x)/2,my=(gap.o0.y+gap.o1.y)/2,ox=mx-(gap.i0.x+gap.i1.x)/2,oy=my-(gap.i0.y+gap.i1.y)/2,ol=Math.hypot(ox,oy)||1;
        const tx=gap.o1.x-gap.o0.x,ty=gap.o1.y-gap.o0.y;
        for(const [along,out] of [[-.3,4],[.25,6]]){if(chunk(chunks,mx+tx*along-ox/ol*out,my+ty*along-oy/ol*out))chunks++;}}
      const rubbleCount=Math.max(10,Math.min(24,Math.round(Math.abs(PolygonGeometry.polyArea(points))/900)));
      for(let k=0;k<rubbleCount*8&&chunks<rubbleCount;k++){const n=hash(seed+k,41),m=hash(seed+k,43);
        const x=xlo+6+(xhi-xlo-12)*n,y=ylo+6+(yhi-ylo-12)*m;
        if(inside({x,y})&&chunk(chunks,x,y))chunks++;}
      const mesh={...base,faces,pieces,gap,doorway,roofTriangles:faces.filter(f=>f.kind==='roof').length,wallTriangles:faces.filter(f=>f.kind==='wall').length,trimTriangles:faces.filter(f=>f.kind==='trim').length,damaged:true};
      return cachePut(meshCache,key,mesh);
    }
    const faces=[],radius=26,h=17;
    const push=(p,kind,layer=0,light=.8)=>faces.push({points:p,kind,layer,light});
    const ring=Array.from({length:4},(_,i)=>{const a=i*Math.PI/2+Math.PI/4;return {x:cx+Math.cos(a)*radius,y:cy+Math.sin(a)*radius};});
    function prism(ring,lo,hi,kind='wall',capped=true){
      ring.forEach((a,i)=>{const b=ring[(i+1)%ring.length],len=Math.hypot(b.x-a.x,b.y-a.y)/DETAIL_SCALE;
        const p=[{...a,z:lo,u:14-len/2,v:105-lo},{...b,z:lo,u:14+len/2,v:105-lo},{...b,z:hi,u:14+len/2,v:105-hi},{...a,z:hi,u:14-len/2,v:105-hi}];
        push([p[0],p[1],p[2]],kind,lo);push([p[0],p[2],p[3]],kind,lo);
      });
      if(capped)for(const tri of triangulate(ring).triangles)push(tri.map(p=>({...p,z:hi,u:p.x-cx+radius,v:p.y-cy+radius})),'roof',hi);
    }
    prism(ring,0,h,'wall');
    // Eight crenels, including the four corners, on a compact castle shell.
    const lo=cx-radius/Math.sqrt(2),top=cy-radius/Math.sqrt(2),side=radius*Math.sqrt(2),w=8;
    for(const [u,v] of [[0,0],[.5,0],[1,0],[1,.5],[1,1],[.5,1],[0,1],[0,.5]]){
      const x=lo+u*(side-w),y=top+v*(side-w);
      prism([{x,y},{x:x+w,y},{x:x+w,y:y+w},{x,y:y+w}],h,h+4,'trim');
    }
    const mesh={ring,faces,height:h+4,eaveHeight:h,uvBaseline:true,
      roofTriangles:faces.filter(f=>f.kind==='roof').length,wallTriangles:faces.filter(f=>f.kind==='wall').length,trimTriangles:faces.filter(f=>f.kind==='trim').length};
    return cachePut(meshCache,key,mesh);
  }
  // Material sheets cut from the approved sheet, assets/Objects/BuildingMaterials/
  // approved-materials-v1.png (tools/build_approved_materials.py packs it from
  // the pixel tileset, the painterly sheet and the generated atlas), in the
  // exact layout atlasFaces expects: 512-basis ground line 105, 24-texel
  // floors, 39-texel bays, the door bay centred at 255.5, roof region from 128
  // with a 360 period. The sheet is LOOK.sheet pixels square; UVs are
  // normalised, so that number is texel density alone (768 puts one texel near
  // one art pixel). Rectangles are [x0,y0,x1,y1] in the approved sheet, as the
  // packer prints them; approved_materials.test.js keeps them inside it.
  const SHEET_SRC={
    walls:{plaster:{window:[2,2,107,82],plain:[109,2,239,77],door:[241,2,346,79]},
      timber:{window:[2,84,132,159],plain:[2,84,132,159],door:[134,84,239,161]},
      brick:{window:[2,163,102,240],plain:[104,163,234,238],door:[236,163,346,240],zoom:1.7},
      stone:{window:[2,242,92,322],plain:[94,242,204,317],door:[206,242,286,319]}},
    // Roofs: the approved set. Clay and thatch (atlas cells) take the role
    // colour by luminance like the generated sheets; slate is the pixel
    // tileset's, red tile the painterly sheet's; all nearest-sampled. Tile
    // sizes are 512-basis texels and divide 360.
    roofs:{clay:{rect:[2,324,98,420],tile:[120,120],tint:.7},thatch:{rect:[100,324,196,420],tile:[90,90],tint:.7},
      slate:{rect:[198,324,494,393],tile:[180,40]},redtile:{rect:[496,324,681,469],tile:[90,72]},
      copper:{rect:[2,471,98,567],tile:[90,90]},verdigris:{rect:[100,471,196,567],tile:[90,90]},
      blueSlate:{rect:[198,471,294,567],tile:[90,90]},violet:{rect:[296,471,392,567],tile:[90,90]},
      red:{rect:[394,471,490,567],tile:[90,90]},plum:{rect:[492,471,588,567],tile:[90,90]},
      strawGreen:{rect:[2,569,98,665],tile:[90,90]}},
    // Cel surface cells tile 1:1; the roof uses 96px cells and a 288px wrap.
    surfaces:{cream:[100,569,196,665],boards:[198,569,294,665],smithStone:[296,569,392,665],whitePlaster:[2,667,98,763],
      AwhitePlaster:[2, 801, 98, 897],
      AorangeBrick:[100, 801, 196, 897],
      Aboards:[198, 801, 294, 897],
      AsmithStone:[296, 801, 392, 897],
      BwhitePlaster:[2, 925, 98, 1021],
      BorangeBrick:[100, 925, 196, 1021],
      Bboards:[198, 925, 294, 1021],
      BsmithStone:[296, 925, 392, 1021]},
    parts:{houseDoor:[2,765,21,789],porthole:[23,765,37,779],shopDoor:[39,765,59,789],
      shopWindow:[61,765,135,780],smithDoor:[137,765,160,789],cog:[162,765,180,783],
      shop:[182,765,202,783],trader:[204,765,224,783],supply:[226,765,246,783],
      seed:[248,765,268,783],pet:[270,765,290,783],potion:[292,765,312,783],
      relic:[314,765,334,783],book:[336,765,356,783],timberWindow:[358,765,372,779],
      brassWindow:[374,765,390,781],awningblueSlate:[2,791,78,799],awningverdigris:[80,791,156,799],
      awningstrawGreen:[158,791,234,799],awningviolet:[236,791,312,799],
      awningred:[314,791,390,799],awningplum:[392,791,468,799],
      AhouseDoor:[2, 899, 21, 923],
      AshopDoor:[23, 899, 43, 923],
      AsmithDoor:[45, 899, 68, 923],
      AtimberWindow:[70, 899, 84, 913],
      AbrassWindow:[86, 899, 102, 915],
      AshopWindow:[104, 899, 178, 914],
      BhouseDoor:[2, 1023, 21, 1047],
      BshopDoor:[23, 1023, 43, 1047],
      BsmithDoor:[45, 1023, 68, 1047],
      BtimberWindow:[70, 1023, 84, 1037],
      BbrassWindow:[86, 1023, 102, 1039],
      BshopWindow:[104, 1023, 178, 1038]}};
  const SHEET_IMAGE='approved_materials_v1';
  // The pixel tileset leaves openings white (meant for transparency). Flood-fill
  // each white region: the ground-floor entrance bay becomes a plank door, the
  // rest lit glass with a lighter top-left pane; a wreck boards them over.
  function paintOpenings(ctx,w,h,wreck){
    const img=ctx.getImageData(0,0,w,h),d=img.data,seen=new Uint8Array(w*h);
    const white=i=>d[i*4]>225&&d[i*4+1]>225&&d[i*4+2]>225;
    const fill=(i,rgb)=>{d[i*4]=rgb>>16;d[i*4+1]=(rgb>>8)&255;d[i*4+2]=rgb&255;};
    for(let start=0;start<w*h;start++){
      if(seen[start]||!white(start))continue;
      const stack=[start],cells=[];seen[start]=1;
      while(stack.length){const i=stack.pop();cells.push(i);const x=i%w,y=(i-x)/w;
        for(const [nx,ny] of [[x-1,y],[x+1,y],[x,y-1],[x,y+1]]){if(nx<0||ny<0||nx>=w||ny>=h)continue;const j=ny*w+nx;if(!seen[j]&&white(j)){seen[j]=1;stack.push(j);}}}
      let x0=w,x1=0,y0=h,y1=0;for(const i of cells){const x=i%w,y=(i-x)/w;x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);}
      const bw=x1-x0+1,bh=y1-y0+1,K=w/512,cxm=(x0+x1)/2/K,cym=(y0+y1)/2/K,door=cxm>236&&cxm<275&&cym>81&&cym<105;
      for(const i of cells){const x=i%w,y=(i-x)/w,ry=(y-y0)/bh;
        if(door)fill(i,(x-x0)%Math.max(2,Math.round(bw/3))===0?0x4a3222:0x7a5236);
        else if(wreck){const plank=(ry>=.2&&ry<.42)||(ry>=.55&&ry<.77),edge=plank&&(ry<.24||ry>=.38&&ry<.42||ry<.59||ry>=.73);fill(i,plank?(edge?0x3b2a1f:0x6b4a33):0x1e1c1c);}
        else fill(i,x-x0<bw*.45&&y-y0<bh*.45?0xb5cde8:0x6f93c4);}
    }
    ctx.putImageData(img,0,0);
  }
  function tilesetSheet(scene,recipe){
    const wallId=SHEET_SRC.walls[recipe.material]?recipe.material:'plaster',roofId=SHEET_SRC.roofs[recipe.roofMaterial]?recipe.roofMaterial:'slate';
    // `blank` recipes (ramparts) take plain bays: no windows, no door.
    const roof=SHEET_SRC.roofs[roofId],wreck=recipe.shape==='wreck',S=LOOK.sheet,key='lowpoly:tileset-v2:'+wallId+':'+roofId+(roof.tint?':'+recipe.roof.toString(16):'')+':'+S+(wreck?':wreck':'')+(recipe.blank?':blank':'');
    if(scene.textures.exists(key))return scene.textures.get(key);
    const img=scene.textures.get(SHEET_IMAGE).getSourceImage();
    const K=S/512,tex=scene.textures.createCanvas(key,S,S),ctx=tex.getContext();
    tex.roofPeriod=360;
    const T=(x,y,w,h)=>[Math.round(x*K),Math.round(y*K),Math.round(w*K),Math.round(h*K)];
    // One bay: the crop's centre, zoomed in by `zoom` so its courses repeat larger.
    const bay=(spec,kind,bx,by)=>{
      const [dx,dy,dw,dh]=T(bx,by,39,24),r=spec[kind],z=spec.zoom||1,cw=(r[2]-r[0])/z,ch=(r[3]-r[1])/z;
      ctx.drawImage(img,(r[0]+r[2])/2-cw/2,(r[1]+r[3])/2-ch/2,cw,ch,dx,dy,dw,dh);
    };
    const wall=SHEET_SRC.walls[wallId];
    ctx.save();ctx.beginPath();ctx.rect(0,0,S,128*K);ctx.clip();ctx.imageSmoothingEnabled=false;
    for(let k=-1;k<=12;k++)bay(SHEET_SRC.walls.stone,'plain',2+39*k,105); // plinth; chimney sides sample it
    // Windows take every other bay, so the door (bay 6) sits between two plain
    // bays and facades keep some bare wall between openings.
    for(let floor=0;floor<3;floor++)for(let k=-1;k<=12;k++)bay(wall,recipe.blank||k%2?'plain':floor===0&&k===6?'door':'window',2+39*k,105-24*(floor+1));
    ctx.restore();
    paintOpenings(ctx,S,Math.round(128*K),wreck);
    const [tw,th]=roof.tile,[rx,ry,rw,rh]=[roof.rect[0],roof.rect[1],roof.rect[2]-roof.rect[0],roof.rect[3]-roof.rect[1]];
    ctx.save();ctx.beginPath();ctx.rect(0,128*K,S,S-128*K);ctx.clip();ctx.imageSmoothingEnabled=false;
    for(let y=128;y<512;y+=th)for(let x=0;x<512;x+=tw)ctx.drawImage(img,rx,ry,rw,rh,Math.round(x*K),Math.round(y*K),Math.ceil(tw*K),Math.ceil(th*K));
    ctx.restore();
    if(roof.tint){ // the role colour by luminance ratio, keeping the cell's own ramps
      const y0=Math.round(128*K),img=ctx.getImageData(0,y0,S,S-y0),d=img.data,base=recipe.roof,t=roof.tint;
      let average=0;for(let i=0;i<d.length;i+=4)average+=d[i]*.299+d[i+1]*.587+d[i+2]*.114;average/=d.length/4;
      for(let i=0;i<d.length;i+=4){const f=Math.max(.25,Math.min(1.8,(d[i]*.299+d[i+1]*.587+d[i+2]*.114)/Math.max(1,average)));
        for(let c=0;c<3;c++){const b=(base>>(16-c*8))&255,tinted=f<=1?b*f:b+(255-b)*(f-1)*.7;d[i+c]=Math.min(255,Math.round(d[i+c]*(1-t)+tinted*t));}}
      ctx.putImageData(img,0,y0);
    }
    if(wreck){ // soot under every floor beam, moss at the footing, missing tiles
      for(let floor=0;floor<3;floor++){const y=105-24*(floor+1);
        for(let x=-37;x<512;x+=7){const n=hash(x,floor);if(n<.35)continue;ctx.fillStyle=`rgba(20,16,14,${.35+n*.3})`;ctx.fillRect(...T(x,y,7,3+n*4));}}
      for(let x=-37;x<512;x+=5){const n=hash(x,9);if(n<.4)continue;ctx.fillStyle='rgba(74,96,52,.75)';ctx.fillRect(...T(x,103-n*2,5,2+n*2));}
      for(let y=130;y<512;y+=31)for(let x=3;x<512;x+=47){const n=hash(x,y);if(n<.55)continue;ctx.fillStyle='#262120';ctx.fillRect(...T(x+n*20,y+n*9,6+n*4,4+n*3));}
    }
    ctx.fillStyle='#ffffff';ctx.fillRect(Math.floor(508*K),Math.floor(124*K),Math.ceil(4*K),Math.ceil(4*K)); // shared solid texel
    // The roof's mean tone: an untextured cap over a tiled skirt takes it.
    {const d=ctx.getImageData(0,Math.round(200*K),S,Math.round(100*K)).data;let r=0,g=0,b=0,n=0;
      for(let i=0;i<d.length;i+=16){r+=d[i];g+=d[i+1];b+=d[i+2];n++;}tex.roofTone=(Math.round(r/n)<<16)|(Math.round(g/n)<<8)|Math.round(b/n);}
    tex.refresh();tex.setFilter(Phaser.Textures.FilterMode.NEAREST);return tex;
  }
  // The cel sheet: pixel joinery over procedural or packed restoration cells.
  // LOOK.facade='cel' selects it. Legacy materials use a three-tone ramp
  // (shade, base, light) around the role colour plus one shared ink colour,
  // the restraint of the supply crate (the archived Approved box sprite) in
  // the colours of the approved house sprites (assets/Objects/Approved/
  // house*.png): plum-brown ink and shadows, red-brown door and frame wood,
  // cream highlights, teal glass. One-texel outlines, a single highlight
  // pixel per feature; openings keep the tileset's scale and bay placement,
  // with only a lintel, sill, step and lantern as decoration.
  // Layout is the shared 512-basis facade
  // (ground line 105, 24-texel floors, 39-texel bays, door bay centred at
  // 253.5, roof rows from 128 with a 288 fallback period). Restored side-wall
  // UVs fit whole opening bays; the entrance and roof retain their alignment.
  const CEL={ink:0x32131e,shadow:0x4a2123,plum:0x4a2123,mauve:0x7a4d54,cream:0xf8dfcb,
    wood:{dark:0x4a2123,mid:0x7e210d,base:0x954a39,light:0xb45c3a,bright:0xc87139},
    glass:{dark:0x185969,base:0x1fc6af,light:0x9ff0e0},flame:0xf2c76a};
  // Only restored kits choose PP variants. The recipe override also lets proof
  // fixtures compare A/B without changing global state or duplicating geometry.
  function facadeMaterials(recipe){
    const variant=recipe.facadeKit?((recipe.facadeVariant??LOOK.facadeVariant)==='B'?'B':'A'):'';
    const plank=recipe.facadeKit==='shop'&&recipe.shopWalls==='plank';
    return {variant,wall:plank?'boards':recipe.wallCell,upper:plank?'boards':recipe.upperWallCell};
  }
  function celSheet(scene,recipe){
    const facade=facadeMaterials(recipe);
    const wreck=recipe.shape==='wreck',packed=!!recipe.wallCell&&tilesetReady(scene),key='lowpoly:cel-v8:'+JSON.stringify([recipe.material,recipe.body,recipe.trim,recipe.roof,recipe.roofMaterial,recipe.finish,recipe.window,recipe.role==='blacksmith',wreck,!!recipe.blank,recipe.facadeTrim,recipe.framing,!!recipe.shopfront,recipe.wallCell,packed,recipe.facadeKit,!!recipe.braces,recipe.emblem,recipe.chimneyFinish,!!recipe.awning,facade.variant,facade.wall,facade.upper]);
    if(scene.textures.exists(key))return scene.textures.get(key);
    const tex=scene.textures.createCanvas(key,512,512),ctx=tex.getContext();
    const css=c=>'#'+c.toString(16).padStart(6,'0');
    const px=(x,y,w,h,c)=>{ctx.fillStyle=css(c);ctx.fillRect(Math.round(x),Math.round(y),Math.max(1,Math.round(w)),Math.max(1,Math.round(h)));};
    // Three-tone cel ramp: shade leans to the crate's blue-violet, light to warm cream.
    const ramp=c=>({shade:mix(c,CEL.shadow,.26),base:c,light:mix(c,CEL.cream,.16)});
    const wall=ramp(recipe.body),roof=ramp(recipe.roof),ink=CEL.ink;
    const brass=recipe.facadeTrim==='brass';
    const trim=brass?ramp(recipe.trim):{shade:CEL.wood.dark,base:CEL.wood.base,light:CEL.wood.light}; // the sprites' frame wood
    // Raised timbers cover the plank seams: a broad wood face with a light
    // upper/left edge and a dark lower/right edge, all in the wall's palette.
    const beam=recipe.framing==='darkTimber'?{base:0x493529,light:0x735039,shade:0x302731}:
      {base:mix(wall.base,CEL.shadow,.12),light:mix(wall.base,CEL.cream,.32),shade:mix(wall.base,CEL.shadow,.45)};
    // Source cells are painted offline; upload once per shared recipe, never read back.
    const tileCell=(rect,y0,y1,size=96)=>{
      if(!packed||!rect)return;
      const img=scene.textures.get(SHEET_IMAGE).getSourceImage();
      ctx.save();ctx.beginPath();ctx.rect(0,y0,512,y1-y0);ctx.clip();ctx.imageSmoothingEnabled=false;
      for(let y=y0;y<y1;y+=size)for(let x=0;x<512;x+=size)
        ctx.drawImage(img,rect[0],rect[1],rect[2]-rect[0],rect[3]-rect[1],x,y,size,size);
      ctx.restore();
    };
    const BOT=105,FLOORS=4,bays=[];for(let k=-1;k<=12;k++)bays.push(2+39*k);
    // --- wall surface -------------------------------------------------------
    px(0,0,512,128,wall.base);
    if(recipe.material==='timber'){ // crate planks: 8 wide, dark seam, bright edge
      for(let x=-3;x<512;x+=8){px(x,0,1,128,wall.shade);px(x+1,0,1,128,wall.light);}
      for(let y=0;y<128;y+=24)for(let x=1;x<512;x+=8){if(hash(x,y)>.7)px(x+4,y+6+hash(y,x)*12,1,1,wall.shade);}
    }else if(recipe.material==='brick'){ // broad running bond, one highlight pixel per brick
      const bw=16,bh=6;for(let y=0,row=0;y<128;y+=bh,row++)for(let x=-(row%2)*bw/2;x<512;x+=bw){
        px(x,y+bh-1,bw,1,wall.shade);px(x+bw-1,y,1,bh,wall.shade);px(x+1,y,bw-3,1,wall.light);}
    }else if(recipe.material==='stone'){ // big ashlar blocks
      const bw=24,bh=12;for(let y=0,row=0;y<128;y+=bh,row++)for(let x=-(row%2)*bw/2;x<512;x+=bw){
        px(x,y+bh-1,bw,1,wall.shade);px(x+bw-1,y,1,bh,wall.shade);px(x+1,y,bw-3,1,wall.light);
        if(hash(x,y)>.8)px(x+3+hash(y,x)*12,y+3+hash(x,y)*5,2,1,wall.shade);}
    }else{ // plaster: the sprite house's cream siding, faint seams every six texels
      for(let y=5;y<128;y+=6)px(0,y,512,1,mix(wall.base,wall.shade,.5));
      for(let y=3;y<128;y+=11)for(let x=5;x<512;x+=17){if(hash(x,y)>.9)px(x,y,2,1,wall.light);}
    }
    const wallRect=SHEET_SRC.surfaces?.[facade.variant+facade.wall];
    tileCell(wallRect,0,128);
    if(facade.upper)tileCell(SHEET_SRC.surfaces?.[facade.variant+facade.upper],0,BOT-24);
    // Full-panel cottage braces return on white restored residences. Shops
    // retain posts only, leaving room for the shared display and role sign.
    if(recipe.finish==='cottage'){
      for(let f=0;f<FLOORS;f++){const y=BOT-24*(f+1);for(const bx of bays){
        // Full panel diagonals join opposite corners beneath the openings.
        if(recipe.framing!=='darkTimber'||recipe.braces)for(let i=0;i<39;i++)for(const x of [bx+i,bx+38-i]){
          const by=y-2+Math.round(i*24/39);
          px(x,by,1,6,beam.base);px(x,by,1,1,beam.light);px(x,by+5,1,1,beam.shade);
        }
        const half=recipe.framing==='darkTimber'?1:2;
        px(bx-half,y,half*2+1,24,beam.base);px(bx-half,y,1,24,beam.light);px(bx+half,y,1,24,beam.shade);
      }}
    }
    // Horizontal timbers cap the joints after the posts and braces.
    for(let f=0;f<FLOORS;f++){const y=BOT-24*(f+1);
      const half=recipe.framing==='darkTimber'?1:2;
      px(0,y-half,512,half*2+1,beam.base);px(0,y-half,512,1,beam.light);px(0,y+half,512,1,beam.shade);
    }
    // Plinth: stone courses below the ground line, as the tileset keeps them;
    // walls never sample it (chimney sides and the door step do).
    const matchWall=recipe.role==='blacksmith',plinth=matchWall?wall:ramp(mix(recipe.body,CEL.mauve,.6));
    const bw=matchWall?24:18,bh=matchWall?12:6;
    px(0,BOT,512,23,plinth.base);
    for(let y=BOT+1,row=0;y<128;y+=bh,row++)for(let x=-(row%2)*bw/2;x<512;x+=bw){px(x,y+bh-1,bw,1,plinth.shade);px(x+bw-1,y,1,bh,plinth.shade);px(x+1,y,bw-3,1,plinth.light);}
    // Existing stack UVs sample the building's ground-wall material, without
    // framing or openings. Soot sits immediately under the retained cap.
    if(recipe.chimneyFinish){
      if(packed)tileCell(wallRect,BOT,128);
      else px(0,BOT,508,23,wall.base);
      px(0,BOT,508,2,ink);
      for(let x=3;x<508;x+=10)px(x,BOT+2,3,2,ink);
    }
    // --- openings -------------------------------------------------------------
    // Window shapes follow the approved house, smithy, trader and market
    // sprites. Specialty shops share the market sprite's broad four panes.
    const casement=(x,y)=>{
      const style=recipe.window||'casement',shop=style==='shop'||style==='brassShop',twin=style==='slateShutters',w=style==='brassShop'?19:shop?17:11,h=10;
      if(style==='porthole'){
        // Stepped circular brass frame: no antialiased arcs or extra triangles.
        px(x+2,y-1,7,1,ink);px(x,y+1,11,7,ink);px(x+2,y+9,7,1,ink);
        px(x+2,y,7,9,trim.base);px(x+1,y+2,9,5,trim.base);
        px(x+3,y+2,5,5,0x4c7378);px(x+2,y+3,7,3,0x4c7378);
        px(x+3,y+2,4,2,0xb5c8b2);px(x+5,y+2,1,5,trim.shade);
        px(x+2,y,6,1,trim.light);px(x+1,y+3,1,1,trim.light);
        px(x+3,y+8,5,1,trim.shade);return;
      }
      x-=Math.floor((w-11)/2);
      px(x-1,y-1,w+2,h+2,ink);px(x,y,w,h,trim.base);
      if(wreck){px(x+1,y+1,w-2,h-2,CEL.plum);px(x,y+2,w,2,CEL.wood.mid);px(x,y+6,w,2,CEL.wood.dark);px(x+1,y+2,1,1,ink);px(x+w-2,y+7,1,1,ink);return;}
      px(x+1,y+1,w-2,h-2,brass?0x648b8b:CEL.glass.base);
      px(x+1,y+1,Math.floor(w/2)-1,twin?h-2:3,brass?0xc7d4ba:CEL.glass.light);
      px(x+Math.ceil(w/2),y+(twin?1:5),Math.floor(w/2)-1,twin?h-2:4,brass?0x375b67:CEL.glass.dark);
      px(x+Math.floor(w/2),y+1,1,h-2,trim.shade);
      if(!twin)px(x+1,y+4,w-2,1,trim.shade);
      if(style==='brassShop'){
        px(x-1,y-3,w+2,2,trim.base);px(x,y-3,w,1,trim.light);
        px(x-1,y+h,w+2,3,beam.base);px(x,y+h,w,1,trim.light);
        px(x-1,y-1,1,1,trim.light);px(x+w,y-1,1,1,trim.light);
      }
      if(style==='arched'){
        px(x,y,w,1,trim.shade);px(x,y+1,2,2,trim.base);px(x+w-2,y+1,2,2,trim.base);
        px(x+2,y+1,w-4,1,trim.light);
      }
      if(style==='woodShutters'||twin){
        const shutter=twin?{base:0x626c80,light:0x8792a3,shade:0x3d4256}:trim;
        for(const sx of [x-5,x+w+1]){
          px(sx-1,y-1,6,h+2,ink);px(sx,y,4,h,shutter.base);px(sx,y,1,h,shutter.light);
          for(let j=2;j<h;j+=3)px(sx+1,y+j,3,1,shutter.shade);
        }
      }
      px(x-2,y+h,w+4,2,trim.light);px(x-2,y+h+2,w+4,1,ink);
      px(x-2,y-3,w+4,2,trim.shade);px(x-2,y-3,w+4,1,trim.light);
    };
    const door=(x,y)=>{ // 15x21 plank door, arched ink outline, crate-style brace, step and lantern
      px(x-1,y-1,17,23,ink);px(x,y+2,15,20,CEL.wood.base);px(x+1,y,13,2,CEL.wood.base);px(x+2,y-1,11,1,ink);
      for(let i=3;i<15;i+=4)px(x+i,y+1,1,21,CEL.wood.dark);
      px(x+1,y+1,13,1,CEL.wood.bright);px(x,y+8,15,2,CEL.wood.mid);px(x,y+10,15,1,CEL.wood.dark);
      px(x+11,y+12,2,2,CEL.flame);px(x+12,y+13,1,1,ink);
      if(brass){
        px(x-1,y+1,2,20,trim.base);px(x+14,y+1,2,20,trim.base);px(x,y,15,2,trim.light);
        px(x+4,y+3,7,7,trim.shade);px(x+5,y+4,5,5,recipe.shopfront?0xc7d4ba:0xf2c76a);
        px(x+7,y+4,1,5,trim.base);
        if(recipe.shopfront){px(x-2,y-2,19,2,trim.base);px(x-2,y-2,19,1,trim.light);}
        // Small real footprints can lose both neighbouring window bays to
        // corner suppression. Keep two narrow lights inside the entrance bay
        // so restoration still reads without squeezing openings at corners.
        for(const sx of [x-10,x+18]){
          if(recipe.shopfront){
            px(sx,y+4,8,10,trim.base);px(sx,y+4,8,1,trim.light);
            px(sx+1,y+5,6,7,0x648b8b);px(sx+1,y+5,5,2,0xc7d4ba);
            px(sx+4,y+5,1,7,trim.shade);
          }else{
            px(sx+2,y+4,4,10,trim.base);px(sx,y+6,8,6,trim.base);
            px(sx+2,y+6,4,6,0x648b8b);px(sx+1,y+7,6,4,0x648b8b);
            px(sx+2,y+6,4,2,0xc7d4ba);px(sx+2,y+4,4,1,trim.light);
          }
          px(sx,y+14,8,1,trim.light);
        }
      }
      if(wreck){px(x-2,y+6,19,3,CEL.plum);px(x-2,y+6,19,1,CEL.mauve);px(x-1,y+14,18,3,CEL.plum);px(x-1,y+14,18,1,CEL.mauve);}
      px(x-3,y+22,21,3,plinth.light);px(x-3,y+24,21,1,ink); // step
      px(x-7,y+3,1,8,trim.shade);px(x-9,y+1,5,6,ink);px(x-8,y+2,3,4,CEL.flame);px(x-7,y+3,1,1,0xfff1c2); // lantern
    };
    // Processed Pixel Plains parts and matching procedural hardware are sampled directly, once per recipe. Keep
    // doors aligned to the entrance; displays span two bays and the sign sits
    // above the doorway. Restored UV fitting preserves these through corners.
    const part=(name,x,y,w,h)=>{
      const rect=SHEET_SRC.parts?.[facade.variant+name]||SHEET_SRC.parts?.[name];if(!packed||!rect)return false;
      ctx.imageSmoothingEnabled=false;
      ctx.drawImage(scene.textures.get(SHEET_IMAGE).getSourceImage(),...rect.slice(0,2),
        rect[2]-rect[0],rect[3]-rect[1],Math.round(x),Math.round(y),w??rect[2]-rect[0],h??rect[3]-rect[1]);
      return true;
    };
    const display=(x,w)=>{
      part('shopWindow',x,BOT-16,w,15);
      if(recipe.awning)part('awning'+recipe.roofMaterial,x-1,BOT-24,w+2,8);
    };
    const kitDoor=()=>{
      const smith=recipe.facadeKit==='smith',house=recipe.facadeKit==='house',w=smith?23:house?19:20;
      const x=Math.round(DOOR_CENTRE-w/2),y=BOT-24;
      if(!part(smith?'smithDoor':house?'houseDoor':'shopDoor',x,y))return false;
      if(smith)part('cog',x+w+2,y+3,18,18);
      else if(house){
        part('timberWindow',x-13,y+6,12,12);part('timberWindow',x+w+1,y+6,12,12);
      }else{
        // Two adjacent glass bays form a display under one continuous canopy.
        display(2+4*BAY+2,74);
        // The sign occupies the upper entrance bay, above the full-height door.
        part(recipe.emblem,DOOR_CENTRE-10,y-20,20,18);
      }
      px(x-1,BOT,w+2,2,plinth.light);px(x-1,BOT+2,w+2,1,ink);
      return true;
    };
    if(!recipe.blank)for(let f=0;f<FLOORS;f++)for(let k=-1;k<=12;k++){
      const bx=2+39*k,y=BOT-24*(f+1)+5;
      if(recipe.facadeKit&&packed){
        if(f===0&&k===6)continue;
        const shop=recipe.facadeKit==='shop';
        if(shop&&f===1&&k===6)continue; // entrance sign replaces this window
        if(shop&&f===0)display(bx+2,35);
        else {
          const name=shop?'brassWindow':'timberWindow',w=shop?16:14;
          part(name,bx+(BAY-w)/2,y-1,w,w);
        }
      }else if(f===0&&k===6)door(bx+12,BOT-22);
      else if(k%2===0)casement(bx+14,y,f);
    }
    if(!recipe.blank&&recipe.facadeKit&&packed)kitDoor();
    // --- roof ---------------------------------------------------------------
    px(0,128,512,384,roof.base);
    const kind=recipe.roofMaterial;
    if(kind==='flat'){ // walkable flagstones, 24-texel, bright top-left corner
      for(let y=128,row=0;y<512;y+=24,row++)for(let x=-(row%2)*12;x<512;x+=24){px(x,y+23,24,1,roof.shade);px(x+23,y,1,24,roof.shade);px(x+1,y,21,1,roof.light);px(x+1,y+1,1,2,roof.light);}
    }else if(kind==='thatch'){ // tidy bands with sparse bright straws
      for(let y=128,row=0;y<512;y+=12,row++){px(0,y+11,512,1,roof.shade);px(0,y+10,512,1,roof.shade);px(0,y,512,1,roof.light);
        for(let x=(row%2)*8;x<512;x+=16){if(hash(x,y)>.45)px(x+3,y+2,1,6,roof.light);if(hash(y,x)>.75)px(x+9,y+4,1,5,roof.shade);}}
    }else if(kind==='boards'){ // long overlapping roof boards, 18-texel courses with no butt joints
      for(let y=128;y<512;y+=18){px(0,y,512,1,mix(roof.shade,ink,.35));px(0,y+1,512,1,roof.light);px(0,y+16,512,1,roof.shade);}
    }else if(kind==='slate'){ // broad rectangular slates 18x9
      for(let y=128,row=0;y<512;y+=9,row++)for(let x=-(row%2)*9;x<512;x+=18){px(x,y+8,18,1,roof.shade);px(x+17,y,1,9,roof.shade);px(x+1,y,15,1,roof.light);}
    }else{ // clay / red tile / shingle: scalloped 12x8 courses, one highlight per tile
      const tw=12,th=8;for(let y=128,row=0;y<512;y+=th,row++)for(let x=-(row%2)*tw/2;x<512;x+=tw){
        px(x,y+th-1,tw,1,roof.shade);px(x+tw-1,y,1,th-1,roof.shade);px(x+2,y+1,tw-5,1,roof.light);
        px(x,y+th-2,2,1,roof.shade);px(x+tw-3,y+th-2,2,1,roof.shade);} // stepped scallop corners
    }
    tileCell(SHEET_SRC.roofs[kind]?.rect,128,512);
    if(wreck){for(let y=136;y<512;y+=31)for(let x=5;x<512;x+=47){const n=hash(x,y);if(n<.55)continue;px(x+n*20,y+n*9,8+n*5,5+n*3,CEL.plum);px(x+n*20,y+n*9,8+n*5,1,ink);}}
    px(508,124,4,4,0xffffff); // shared solid texel for the ink pass
    tex.roofTone=mix(recipe.roof,CEL.shadow,.1);
    tex.refresh();tex.setFilter(Phaser.Textures.FilterMode.NEAREST);return tex;
  }
  const tilesetReady=scene=>scene.textures.exists(SHEET_IMAGE);
  // Stories and footprint are UV choices, not new texture allocations. All
  // buildings with a material/palette share this three-storey facade sheet.
  // With the tilesets loaded the sheet is cut from them; the generated
  // marks below remain the fallback (forts, headless review, missing art).
  // Broad, stepped stains retain the cel pattern rather than adding grain.
  // Bake once during Rogue startup. These are separate atlases: adjusting the
  // trial cannot mutate the baseline or Dreamland material caches. Geometry,
  // Keep the approved study masonry and the ground alpha unchanged.
  function prepareRogueWreck(scene){
    const recipe=recipeFor('wreck');
    for(const [key,source] of [['rogue_wreck_material',()=>material(scene,recipe)],
        ['rogue_wreck_interior',()=>wreckInteriorSheet(scene,recipe)]]){
      if(scene.textures.exists(key))continue;
      const src=source(),image=src.getSourceImage(),size=image.width;
      const tex=scene.textures.createCanvas(key,size,image.height),ctx=tex.getContext();
      ctx.imageSmoothingEnabled=false;
      ctx.filter='none';
      ctx.drawImage(image,0,0);ctx.filter='none';
      // Untextured rubble and silhouette faces sample this reserved white texel.
      ctx.fillStyle='#ffffff';ctx.fillRect(508/512*size,124/512*image.height,4/512*size,4/512*image.height);
      if(src.roofTone!==undefined)tex.roofTone=0x85816d;
      if(src.roofPeriod!==undefined)tex.roofPeriod=src.roofPeriod;
      tex.refresh();tex.setFilter(Phaser.Textures.FilterMode.NEAREST);
    }
  }
  function material(scene,recipe){
    if(recipe.shape==='wreck'&&recipe.artProfile==='rogue'&&scene.textures.exists('rogue_wreck_material'))
      return scene.textures.get('rogue_wreck_material');
    if(recipe.shape==='wreck'&&recipe.artProfile==='dreamland'&&scene.textures.exists('dreamland_wreck_material'))
      return scene.textures.get('dreamland_wreck_material');
    return recipe.shape==='wreck'?wreckInteriorSheet(scene,recipe):baseMaterial(scene,recipe);
  }
  function wreckInteriorSheet(scene,recipe){
    if(recipe?.artProfile==='rogue'&&scene.textures.exists('rogue_wreck_interior'))
      return scene.textures.get('rogue_wreck_interior');
    if(recipe?.artProfile==='dreamland'&&scene.textures.exists('dreamland_wreck_interior'))
      return scene.textures.get('dreamland_wreck_interior');
    if(scene.textures.exists('wreck_plinth'))return scene.textures.get('wreck_plinth');
    const key='lowpoly:wreck-plinth-fallback';
    if(scene.textures.exists(key))return scene.textures.get(key);
    const tex=scene.textures.createCanvas(key,512,512),ctx=tex.getContext();
    ctx.imageSmoothingEnabled=false;
    ctx.fillStyle='#968a76';ctx.fillRect(0,0,512,128);
    ctx.fillStyle='#b6aa93';ctx.fillRect(256,0,256,128);
    ctx.fillStyle='rgba(76,70,59,0.72)';ctx.fillRect(0,128,512,384);
    ctx.clearRect(399,136,66,8);ctx.fillStyle='#ffffff';
    for(const [x,w] of [[0,7],[13,5],[26,8],[39,6],[52,4],[64,1]])ctx.fillRect(400+x,136,w,8);
    ctx.fillStyle='#ffffff';ctx.fillRect(508,124,4,4);
    tex.refresh();tex.setFilter(Phaser.Textures.FilterMode.NEAREST);return tex;
  }
  function baseMaterial(scene,recipe){
    if(recipe.shape==='wizard')return wizardSheet(scene,recipe);
    if(recipe.role!=='fort'&&LOOK.facade==='cel')return celSheet(scene,recipe);
    if(recipe.role!=='fort'&&tilesetReady(scene))return tilesetSheet(scene,recipe);
    const source=recipe.role!=='fort'&&scene.textures.exists('building_material_reference')?scene.textures.get('building_material_reference').getSourceImage():null;
    const key=(source?'generated:':'fallback:')+'lowpoly:materials-v14:'+JSON.stringify([recipe.material,recipe.body,recipe.trim,recipe.roof,recipe.finish,recipe.roofMaterial,recipe.role==='fort',recipe.shape,recipe.terraced]);
    if(scene.textures.exists(key))return scene.textures.get(key);
    const tex=scene.textures.createCanvas(key,512,512),ctx=tex.getContext();
    const css=c=>'#'+c.toString(16).padStart(6,'0');
    const blend=(a,b,t)=>{let c=0;for(const shift of [16,8,0])c|=Math.round(((a>>shift)&255)*(1-t)+((b>>shift)&255)*t)<<shift;return css(c);};
    const noise=(x,y)=>hash2U01(x,y,17,31,0,true);
    const rect=(x,y,w,h,color)=>{ctx.fillStyle=color;ctx.fillRect(Math.round(x),Math.round(y),Math.max(1,Math.round(w)),Math.max(1,Math.round(h)));};
    rect(0,0,512,128,css(recipe.body));rect(0,128,512,384,css(recipe.roof));
    // Atlas tiles are seamless and drawn 1:1; texel density is decided by
    // tools/build_building_materials.py. The role colour is blended in by
    // `tint`, keeping each material's own outlines, highlights and hue spread.
    function paintCell(name,y,height,base,tint){
      if(!source)return;
      const cell=Math.max(0,MATERIAL_CELLS.indexOf({redtile:'clay',darkstone:'rubble',cobble:'rubble'}[name]||name)),T=MATERIAL_TILE;
      const tile=document.createElement('canvas');tile.width=tile.height=T;
      const tc=tile.getContext('2d');tc.imageSmoothingEnabled=false;
      tc.drawImage(source,(cell%4)*T,Math.floor(cell/4)*T,T,T,0,0,T,T);
      const pixels=tc.getImageData(0,0,T,T),d=pixels.data;
      let average=0;for(let i=0;i<d.length;i+=4)average+=(d[i]*.299+d[i+1]*.587+d[i+2]*.114);average/=T*T;
      for(let i=0;i<d.length;i+=4){const f=Math.max(.25,Math.min(1.8,(d[i]*.299+d[i+1]*.587+d[i+2]*.114)/Math.max(1,average)));
        for(let c=0;c<3;c++){const b=(base>>(16-c*8))&255,tinted=f<=1?b*f:b+(255-b)*(f-1)*.7;
          d[i+c]=Math.min(255,Math.round(d[i+c]*(1-tint)+tinted*tint));}
      }tc.putImageData(pixels,0,0);
      ctx.save();ctx.beginPath();ctx.rect(0,y,512,height);ctx.clip();ctx.imageSmoothingEnabled=false;
      for(let py=y;py<y+height;py+=T)for(let x=0;x<512;x+=T)ctx.drawImage(tile,x,py);
      ctx.restore();
    }
    // Sparse pixel clusters, not smooth pigment clouds or single-pixel noise.
    if(!source)for(let y=4;y<512;y+=13)for(let x=3;x<512;x+=17){
      if(noise(x,y)<.83)continue;
      const base=y<128?recipe.body:recipe.roof;
      rect(x,y,3,2,blend(base,0xf3dfb8,.18));
    }
    const mortar=blend(recipe.body,0xe0d2b8,.22),dark=blend(recipe.body,0x403b34,.22);
    if(source){}
    else if(recipe.material==='timber'){
      for(let x=0;x<512;x+=10){ctx.globalAlpha=1;rect(x,0,1,128,dark);ctx.globalAlpha=.3;rect(x+1,0,1,128,mortar);}
    } else if(recipe.material!=='plaster'){
      const bw=recipe.material==='brick'?13:recipe.material==='sandstone'?25:20,bh=recipe.material==='brick'?6:10;
      for(let y=0,row=0;y<128;y+=bh,row++)for(let x=-(row%2)*bw/2;x<512;x+=bw){
        const n=noise(x,y);ctx.globalAlpha=1;
        rect(x,y,bw-1,1,mortar);rect(x,y,1,bh-1,mortar);
        ctx.globalAlpha=.04+n*.035;rect(x+1,y+1,bw-2,bh-2,n>.5?'#fff1d3':'#342a25');
      }
    }else{
      // Small islands of exposed substrate, leaving most plaster quiet.
      for(let y=8;y<105;y+=19)for(let x=4;x<512;x+=23){if(noise(x,y)<.86)continue;
        ctx.globalAlpha=.22;rect(x,y,5,2,dark);rect(x+2,y+3,6,2,dark);
        ctx.globalAlpha=.25;rect(x,y,5,.7,mortar);
      }
    }ctx.globalAlpha=1;
    const wallCell={plaster:'plaster',timber:'boards',clapboard:'clapboard',brick:'brick'}[recipe.material]||'rubble';
    paintCell(wallCell,0,128,recipe.body,wallCell==='plaster'||wallCell==='clapboard'?.55:.4);
    const bottom=105,frame=blend(recipe.body,recipe.trim,.42),sill=blend(recipe.body,0xf3dfb8,.30);
    const stone=blend(recipe.body,0x7d7a74,.7),stoneDark=blend(parseInt(stone.slice(1),16),0x292c29,.35);
    // A knee-high rubble plinth grounds plaster and timber walls.
    if(['plaster','timber','clapboard'].includes(recipe.material)){
      paintCell(recipe.shape==='wreck'?'moss':'rubble',bottom-12,12,parseInt(stone.slice(1),16),.3);rect(0,bottom-13,512,1.5,stoneDark);
    }
    for(let floor=0;floor<3;floor++){
      const y=bottom-24*(floor+1);
      // Crisp recessed bands under the eaves and each projecting floor beam.
      rect(0,y-4,512,4,dark);rect(0,y+2,512,3,dark);
      rect(0,y,512,1,sill);
      for(let x=14;x<512;x+=39){
        if(floor===0&&x===248)continue; // Entrance owns this entire bay.
        ctx.globalAlpha=.14;rect(x+1,y+7,9,10,'#292b2b');ctx.globalAlpha=1;
        // Four-pane casement: lit glass, one bright pane, timber cross.
        rect(x-2,y+5,10,10,frame);rect(x-1,y+6,8,7,'#55719f');rect(x-1,y+6,3,4,'#93b0d6');
        rect(x+2,y+6,1.2,7,css(recipe.trim));rect(x-1,y+10,8,1.2,css(recipe.trim));
        rect(x-2,y+14,10,1.2,sill);ctx.globalAlpha=.2;rect(x-1,y+15,9,1,'#282c2c');ctx.globalAlpha=1;
      }
    }
    if(recipe.finish==='cottage'){
      const beam=blend(recipe.trim,0x211f1c,.32),edge=blend(recipe.trim,recipe.body,.20);
      // Timbers are baked into the common facade, including diagonal braces.
      for(let floor=0;floor<3;floor++){
        const y=bottom-24*(floor+1);
        rect(0,y,512,2.3,beam);rect(0,y,512,.7,edge);
        for(let x=0;x<512;x+=39){
          rect(x,y,2.3,24,beam);rect(x,y,.7,24,edge);
          ctx.strokeStyle=beam;ctx.lineWidth=1.4;
          if(!source){ctx.beginPath();ctx.moveTo(x+3,y+3);ctx.lineTo(x+11,y+10);ctx.moveTo(x+36,y+3);ctx.lineTo(x+29,y+10);ctx.stroke();}
        }
      }
    }
    if(!source){
      const thatch=recipe.roofMaterial==='thatch',course=recipe.role==='fort'?8:thatch?16:13,bw=recipe.role==='fort'?12:thatch?9:19;
      ctx.save();ctx.beginPath();ctx.rect(0,128,512,384);ctx.clip();
      for(let y=128,row=0;y<512;y+=course,row++)for(let x=-bw;x<512;x+=bw){
        const px=x+(row%2)*Math.floor(bw/2),n=noise(x,y);
        if(recipe.role==='fort'){
          ctx.globalAlpha=.38+n*.16;rect(px,y+course-1,bw-1,1,blend(recipe.roof,0x24282c,.6));
          ctx.globalAlpha=.18+n*.12;rect(px,y,1,course-1,blend(recipe.roof,0x24282c,.6));
          ctx.globalAlpha=.19;rect(px+1,y+1,bw-3,1,'#f5dfb5');ctx.globalAlpha=1;continue;
        }
        // Broken highlight clusters suggest tiles without a dark grid.
        if(n>.25)rect(px+3,y+2,thatch?2:bw-6,1,blend(recipe.roof,0xf3dfb8,.24));
        if(n>.65)rect(px+bw-3,y+course-3,2,2,blend(recipe.roof,0x24282c,.18));
        if(thatch&&n>.45)rect(px+4,y+5,1,5,blend(recipe.roof,0xf3dfb8,.18));
      }ctx.restore();ctx.globalAlpha=1;
    }
    // Flat roofs are walkable flagstones.
    paintCell(recipe.roofMaterial==='flat'?'flagstone':recipe.roofMaterial,128,384,recipe.roof,.7);
    // One entrance, painted after the frame so braces cannot cut through it.
    // The sheet is shared; facade UV placement selects this bay only once.
    const doorX=247;
    rect(doorX-2,bottom-22,17,22,frame);
    rect(doorX,bottom-20,13,20,'#292c29');
    rect(doorX+1,bottom-19,10,18,blend(recipe.trim,recipe.body,.16));
    for(let j=3;j<11;j+=3)rect(doorX+j,bottom-18,.7,16,blend(recipe.trim,0x161c1b,.45));
    rect(doorX+9,bottom-10,1.5,1.5,'#c8ad73');
    rect(doorX-2,bottom-2,17,2,sill);
    // Sparse authored accents in separate bays, never a repeating prop row.
    rect(294,90,12,3,css(recipe.trim));rect(295,89,10,1,sill);
    for(const [x,y] of [[296,87],[300,86],[304,88]]){rect(x,y,2,3,'#65734b');rect(x,y,1,1,'#b7a46d');}
    rect(216,85,3,2,css(recipe.trim));rect(218,86,1,5,css(recipe.trim));
    rect(216,90,5,6,'#343832');rect(217,91,3,3,'#c7ad72');
    rect(0,bottom-3,508,3,dark);
    if(recipe.shape==='wreck'){
      const grime='#292c29',board=blend(recipe.body,0xc8ad73,.42),boardEdge=blend(recipe.trim,0x211f1c,.32);
      // Long damp streaks and irregular mossy footing, all in the shared sheet.
      for(let x=4;x<508;x+=17){const n=noise(x,11);if(n<.35)continue;
        rect(x,78,2,8+n*14,grime);rect(x+2,80,1,5+n*8,grime);
        rect(x-3,101-n*4,8,4+n*4,'#65734b');
      }
      for(let floor=0;floor<3;floor++)for(let x=14;x<508;x+=39){
        const y=105-24*(floor+1)+7;
        rect(x-1,y,9,9,grime);
        // Two crooked boards leave a dark slit, with visible nail heads.
        for(let k=0;k<2;k++){
          const by=y+1+k*5;rect(x-3,by,13,3,boardEdge);rect(x-3,by,12,2,board);
          rect(x-2,by,1,1,grime);rect(x+7,by+1,1,1,grime);
        }
      }
      rect(245,87,18,3,boardEdge);rect(245,87,17,2,board);
      // Missing tile clusters expose dark timber underneath the intact roof.
      for(let y=138;y<505;y+=29)for(let x=7;x<505;x+=41){if(noise(x,y)<.72)continue;
        rect(x,y,8,6,blend(recipe.roof,0x24282c,.65));rect(x+3,y-3,5,4,blend(recipe.roof,0x24282c,.65));
      }
    }
    // Quantize once at material creation. All marks, including antialiased
    // braces, resolve to this twelve-color palette shared by the buildings.
    const palette=[css(recipe.body),blend(recipe.body,0x403b34,.22),blend(recipe.body,0xf3dfb8,.30),
      css(recipe.roof),blend(recipe.roof,0x24282c,source?.24:.35),blend(recipe.roof,0xf3dfb8,source?.18:.24),
      css(recipe.trim),blend(recipe.trim,0x211f1c,.32),'#292c29','#c8ad73','#65734b','#ffffff','#55719f','#93b0d6',stone,stoneDark]
      .map(c=>[parseInt(c.slice(1,3),16),parseInt(c.slice(3,5),16),parseInt(c.slice(5,7),16)]);
    // Generated tiles are already posterised; only the fallback is quantised.
    const pixels=source?null:ctx.getImageData(0,0,512,512),data=pixels?.data||[];
    const wallPalette=palette.filter((_,i)=>i<3||i>5),roofPalette=palette.slice(3,6);
    for(let i=0;i<data.length;i+=4){
      let best=palette[0],distance=Infinity;
      for(const color of (source?(i<512*128*4?wallPalette:roofPalette):palette)){const d=(data[i]-color[0])**2+(data[i+1]-color[1])**2+(data[i+2]-color[2])**2;
        if(d<distance){distance=d;best=color;}}
      for(let c=0;c<3;c++){
        const base=(recipe.body>>(16-c*8))&255;
        // Glass stays clear of the muted wall wash so windows read as lit.
        data[i+c]=i<512*128*4&&recipe.role!=='fort'?best===palette[12]||best===palette[13]?Math.round(best[c]*.9):Math.round((best[c]*.66+base*.34)*.76):best[c];
      }data[i+3]=255;
    }
    if(pixels)ctx.putImageData(pixels,0,0);
    rect(508,124,4,4,'#ffffff'); // Shared solid texel for silhouette trim.
    tex.refresh();tex.setFilter(Phaser.Textures.FilterMode.NEAREST);return tex;
  }
  // One interior atlas per exterior material, shared by every room. Copying
  // opening rectangles keeps shutters, panes and entrance dressing identical.
  function interiorSheet(scene,exterior,recipe){
    if(!scene.textures.createCanvas)return exterior;
    const key='interior-v2:'+exterior.key;
    if(scene.textures.exists(key))return scene.textures.get(key);
    const tex=scene.textures.createCanvas(key,512,512),ctx=tex.getContext();
    ctx.imageSmoothingEnabled=false;
    ctx.drawImage(exterior.getSourceImage(),0,0,512,512);
    if(scene.textures.exists('interior_walls')){
      const wall=scene.textures.get('interior_walls').getSourceImage();
      for(let y=9;y<105;y+=24)for(let x=0;x<512;x+=30)
        ctx.drawImage(wall,113,576,30,32,x,y,30,24);
      for(let x=0;x<512;x+=30)for(let y=9;y<105;y+=24)
        ctx.drawImage(wall,113,560,30,16,x,y,30,3);
      // Copy the same dressed opening, including its sill and lintel. The
      // exterior atlas owns their placement; both faces retain the same UVs.
      const source=exterior.getSourceImage(),scale=source.width/512;
      const copy=(x,y,w,h)=>ctx.drawImage(source,x*scale,y*scale,w*scale,h*scale,x,y,w,h);
      if(!recipe.blank)for(let f=0;f<4;f++){
        const y=105-24*(f+1);
        if(exterior.key.startsWith('lowpoly:cel')){
          for(let k=0;k<=12;k+=2){const bx=2+39*k;
            if(f===0&&k===6)copy(bx+2,y,32,24);
            else {const shutters=['woodShutters','slateShutters'].includes(recipe.window),shop=recipe.window==='shop';
              copy(bx+(shutters?8:shop?9:12),y+2,shutters?24:shop?21:15,17);}
          }
        }else if(exterior.key.startsWith('lowpoly:tileset')){
          for(let k=0;k<=12;k+=2)copy(2+39*k,y,39,24);
        }else{
          for(let x=14;x<508;x+=39)copy(x-2,y+5,12,12);
          if(f===0)copy(245,83,17,22);
        }
      }
      // The same wood continues from the upper wall rail over the cut top.
      for(let x=0;x<512;x+=30){
        ctx.drawImage(wall,113,560,30,16,x,110,30,8);
      }
    }else{
      ctx.fillStyle='#954a39';ctx.fillRect(0,110,508,10);
      ctx.fillStyle='#b45c3a';ctx.fillRect(0,112,508,1);
      ctx.fillStyle='#4a2123';ctx.fillRect(0,116,508,2);
      for(let x=3;x<508;x+=13){ctx.fillStyle='#7e210d';ctx.fillRect(x,114,8,1);}
    }
    tex.refresh();tex.setFilter(Phaser.Textures.FilterMode.NEAREST);return tex;
  }
  // The retained geometry projects north-up at angle zero as well as rotated
  // maps. Renderer capability, not compass mode, selects this path.
  function active(scene){return scene.game?.renderer?.type===2;}
  // A dedicated pipeline leaves shared texture caches intact. It recolours
  // sampled materials, including open Home walls, without canvas readbacks:
  // the Rogue palette, the shiny gilding and band (Render.SHINY_BUILDING), or
  // both. Plain meshes keep the shared MultiPipeline.
  function materialPipeline(scene,renderer,rogue,shiny){
    if(!rogue&&!shiny)return renderer.pipelines.get('MultiPipeline');
    const key=(rogue?'RogueBuildingMaterial':'BuildingMaterial')+(shiny?'Shiny':'');
    if(!renderer.pipelines.has(key)){
      // The bundled Phaser build does not export its shader source table.
      // Its live program wrapper retains the compiled, sampler-expanded source.
      const source=renderer.pipelines.get('MultiPipeline').shaders[0].program.fragmentSource;
      const recolour=(rogue?`
          float value=dot(paint,vec3(0.299,0.587,0.114));
          paint=mix(vec3(value),paint,0.62);
          paint=(paint-0.5)*0.88+0.5;
          paint=mix(paint,vec3(0.49,0.50,0.38),0.14);`:'')
        +(shiny?`
          paint=shinyBuildingPaint(paint,gl_FragCoord.xy,uShineTime);`:'');
      let fragment=source.replace('vec4 color = texture * texel;',`
        if(texture.a>0.0){
          vec3 paint=texture.rgb/texture.a;${recolour}
          texture.rgb=paint*texture.a;
        }
        vec4 color = texture * texel;`);
      if(shiny)fragment=fragment.replace('void main',`uniform float uShineTime;\n${Render.shinyBuildingGlsl}\nvoid main`);
      renderer.pipelines.add(key,new Phaser.Renderer.WebGL.Pipelines.MultiPipeline({game:scene.game,fragShader:fragment}));
    }
    return renderer.pipelines.get(key);
  }
  // The overlay retains every building of the loaded window, several times
  // the turned map's visible square. `update` keeps each mesh's projected box
  // (`_cull`, its own px space); a mesh whose box lands wholly outside the
  // camera's viewport submits nothing. A camera without a viewport (the
  // standalone viewers' stubs) culls nothing.
  const CULL_PAD_PX=4; // the ink pass's upward offset, plus rounding
  function offCamera(src,camera,matrix){
    const b=src._cull;
    if(!b||!(camera.width>0)||!(camera.height>0))return false;
    let l=Infinity,t=Infinity,r=-Infinity,d=-Infinity;
    for(let i=0;i<4;i++){
      const px=i&1?b.right:b.left,py=i&2?b.bottom:b.top,x=matrix.getX(px,py),y=matrix.getY(px,py);
      if(x<l)l=x;if(x>r)r=x;if(y<t)t=y;if(y>d)d=y;
    }
    const pad=CULL_PAD_PX*Math.max(1,camera.zoom||1),cx=camera.x||0,cy=camera.y||0;
    return r<cx-pad||d<cy-pad||l>cx+camera.width+pad||t>cy+camera.height+pad;
  }
  function renderObject(scene){
      const obj=scene.add.graphics();
      (scene.worldContainer||scene.buildingWallContainer).add(obj);
      obj._worldGeometry=true;
      obj._huAnchor={x:0,y:0};
      obj.renderWebGL=function(renderer,src,camera,parentMatrix){
        camera.addToRenderList(src);
        const matrix=Phaser.GameObjects.GetCalcMatrix(src,camera,parentMatrix).calc;
        if(offCamera(src,camera,matrix))return;
        if(src._lowpolyFaces[0]?.sourceArt&&typeof AuthoredBuildingRenderer!=='undefined'){
          AuthoredBuildingRenderer.draw(scene,renderer,src,camera,matrix);return;
        }
        const pipeline=renderer.pipelines.set(materialPipeline(scene,renderer,src._roguePalette,src._shiny),src);
        if(src._shiny)pipeline.set1f('uShineTime',Render.shinyBuildingTime());
        renderer.pipelines.preBatch(src);
        const tu=510/512,tv=126/512,px=camera.zoom*LOOK.inkPx; // solid texel; one art pixel
        // One upward-offset silhouette behind the whole building leaves ink
        // only on its upper outer edge. All faces cover it together, including
        // decks, chimneys and wreck floors, so their joins never receive ink.
        // Both passes run for every building on every frame: no per-face
        // closures or arrays here. A face's three vertex tints depend only on
        // its light (re-derived when the heading turns) and the mesh's alpha,
        // so they are kept on the face until either changes.
        const toTint=Phaser.Renderer.WebGL.Utils.getTintAppendFloatAlpha,faces=src._lowpolyFaces;
        const baseAlpha=camera.alpha*src.alpha,wreck=src._wreck;
        // A filled ink pass would show through translucent faces; translucent
        // meshes and indoor wall parts omit it.
        if(LOOK.inkPx>0&&src.alpha===1&&!src._noInk){
          const tint=toTint(wreck?LOOK.wreck.ink:LOOK.ink,baseAlpha);
          for(const f of faces){
            if(!f.visible)continue;
            if(pipeline.shouldFlush(3))pipeline.flush();
            const unit=pipeline.setTexture2D(f.texture.source[0].glTexture);
            for(let i=0;i<3;i++){const p=f.projected[i];pipeline.batchVert(matrix.getX(p.x,p.y),matrix.getY(p.x,p.y)-px,tu,tv,unit,0,tint);}
          }
        }
        for(const f of faces){
          if(!f.visible)continue;
          if(pipeline.shouldFlush(3))pipeline.flush();
          const unit=pipeline.setTexture2D(f.texture.source[0].glTexture);
          const alpha=baseAlpha*(f.opacity??1);
          let tints=f._tints;
          if(!tints||f._tintAlpha!==alpha||f._tintLight!==f.light||f._tintTextured!==LOOK.textured){
            // Restrained three-step lighting keeps the wreck in the same cel palette.
            let shade=f.sourceArt?255:wreck?(f.light<.65?196:f.light<.88?225:255):f.light<.65?140:f.light<.88?199:255;
            if(f.eaveShadow)shade=Math.round(shade*LOOK.eaveShade);
            const color=LOOK.textured?(f.color??0xffffff):f.flat??f.color??0xffffff;
            const lit=k=>(Math.round((color>>16)*k)<<16)|(Math.round(((color>>8)&255)*k)<<8)|Math.round((color&255)*k);
            const tint=toTint(lit(shade/255),alpha);
            // Keep cel brick bevels crisp beneath broad ground-to-top shading.
            const baseShade=wreck?.52:.72;
            tints=f._tints||(f._tints=[0,0,0]);
            for(let i=0;i<3;i++){
              const contact=f.rubbleHeight?.65+.35*Math.min(1,f.points[i].z/f.rubbleHeight):
                f.kind==='wall'&&!f.preserveWalls?baseShade+(1-baseShade)*Math.min(1,f.points[i].z/Math.max(1,f.eaveHeight)):1;
              tints[i]=contact===1?tint:toTint(lit(shade*contact/255),alpha);
            }
            f._tintAlpha=alpha;f._tintLight=f.light;f._tintTextured=LOOK.textured;
          }
          const textured=LOOK.textured||f.solid||f.kind==='trim';
          for(let i=0;i<3;i++){
            const p=f.projected[i];
            pipeline.batchVert(matrix.getX(p.x,p.y),matrix.getY(p.x,p.y),textured?p.u:tu,textured?p.v:tv,unit,0,tints[i]);
          }
        }
        renderer.pipelines.postBatch(src);
      };
      return obj;
  }
  function begin(scene){
    if(!scene._lowpoly){
      const state=scene._lowpoly={pool:[],buildings:[],faces:[],builds:0,angle:NaN,offsetX:0,offsetY:0};
      scene.events?.once('shutdown',()=>{for(const key of state.textures||[])scene.textures.remove(key);scene._lowpoly=null;});
    }
    const state=scene._lowpoly;
    for(const obj of state.pool){obj.visible=false;obj._lowpolyFaces=[];obj._cull=null;}
    // Last build's placed meshes, for `add` to take back (see retainSignature).
    state.kept=state.keeping||null;state.keeping=new Map();
    state.buildings=[];state.faces=[];state.keys=new Set();state.angle=NaN;state.builds++;
    state.enabled=true;return state;
  }
  // Atlas boundaries cannot use GL_REPEAT: that would repeat windows into
  // roofs. Split only overflowing faces at repeat boundaries, once on rebuild.
  // Normal-sized buildings keep exactly their original triangle counts.
  // Every wall triangle whose top meets a roof level is split LOOK.eaveBand
  // below it; the strip above is flagged and draws darker (the eave shadow).
  function eaveSplit(mesh){
    const levels=[...new Set(mesh.faces.filter(f=>f.kind==='roof'&&!f.debris).flatMap(f=>f.points.map(p=>+p.z.toFixed(2))))];
    const cutZ=(poly,bound,side)=>{const out=[];poly.forEach((a,i)=>{const b=poly[(i+1)%poly.length],da=(a.z-bound)*side,db=(b.z-bound)*side;
      if(da>=-1e-8)out.push(a);
      if((da<0&&db>0)||(da>0&&db<0)){const t=da/(da-db),p={};for(const k of ['x','y','z','u','v'])p[k]=a[k]+(b[k]-a[k])*t;out.push(p);}});return out;};
    return mesh.faces.flatMap(f=>{
      if(f.kind!=='wall'||f.interior||f.chimney||f.wreckMasonry)return [f];
      const zs=f.points.map(p=>p.z),top=Math.max(...zs),bottom=Math.min(...zs),L=levels.find(l=>Math.abs(l-top)<.6);
      if(L==null||bottom>L-LOOK.eaveBand)return [f];
      const upper=cutZ(f.points,L-LOOK.eaveBand,1),lower=cutZ(f.points,L-LOOK.eaveBand,-1),out=[];
      for(const [poly,shadow] of [[lower,false],[upper,true]])for(let i=1;i<poly.length-1;i++)out.push({...f,points:[poly[0],poly[i],poly[i+1]],eaveShadow:shadow||undefined});
      return out;
    });
  }
  function atlasFaces(mesh,roofPeriod=288){
    const result=[],vOffset=mesh.uvBaseline?0:77-mesh.height;
    const cut=(poly,axis,bound,side)=>{
      const out=[];
      poly.forEach((a,i)=>{const b=poly[(i+1)%poly.length],da=(a[axis]-bound)*side,db=(b[axis]-bound)*side;
        if(da>=-1e-8)out.push(a);
        if((da<0&&db>0)||(da>0&&db<0)){const t=da/(da-db),p={};for(const k of ['x','y','z','u','v','tu','tv'])p[k]=a[k]+(b[k]-a[k])*t;out.push(p);}
      });return out;
    };
    const wrap=(polys,axis,limit,period)=>polys.flatMap(poly=>{
      const lo=Math.min(...poly.map(p=>p[axis])),hi=Math.max(...poly.map(p=>p[axis]));
      if(lo>=0&&hi<=limit)return [poly];
      const pieces=[];
      for(let tile=Math.floor(lo/period);tile<=Math.floor((hi-1e-8)/period);tile++){
        const clipped=cut(cut(poly,axis,tile*period,1),axis,(tile+1)*period,-1);
        if(clipped.length>=3)pieces.push(clipped.map(p=>({...p,[axis]:p[axis]-tile*period})));
      }return pieces;
    });
    for(const face of eaveSplit(mesh)){
      const roof=face.kind==='roof',trim=(face.kind==='trim'&&!face.rawUV)||!!face.solid,raw=!!face.rawUV;
      const points=face.points.map(p=>({...p,
        tu:trim?510:raw?p.u:roof?p.u/DETAIL_SCALE:p.u,
        tv:trim?126:raw?p.v:roof?p.v/DETAIL_SCALE:105-(105-p.v-vOffset)/DETAIL_SCALE}));
      let polys=[points];
      if(face.kind==='wall'&&face.wallSpan&&!raw&&!trim)polys=cornerBays(polys,face.wallSpan,cut);
      if(!trim&&!raw){
        // The selected sheet owns its roof repeat (approved crops: 360;
        // generated tiles: 288). Facades repeat twelve complete 39px bays.
        polys=wrap(polys,'tu',roof?511:507,roof?roofPeriod:468);
        polys=wrap(polys,'tv',roof?383:123,roof?roofPeriod:72);
      }
      const direction=face.kind==='wall'?(face.wallDirection||{x:face.points[1].x-face.points[0].x,y:face.points[1].y-face.points[0].y}):face.wallDirection;
      for(const poly of polys)for(let i=1;i<poly.length-1;i++){
        const tri=[poly[0],poly[i],poly[i+1]];
        if(!trim&&Math.abs((tri[1].tu-tri[0].tu)*(tri[2].tv-tri[0].tv)-(tri[1].tv-tri[0].tv)*(tri[2].tu-tri[0].tu))<1e-9)continue;
        result.push({...face,wallDirection:direction,points:tri.map(p=>({...p,tu:p.tu/512,tv:(p.tv+(roof&&!trim&&!raw?128:0))/512}))});
      }
    }
    return result;
  }
  // Mesh geometry survives camera crossings; so can its eave/atlas splits.
  // Cache only local material-independent data. Placement below owns fresh
  // faces and points because tint, facade UVs and projection mutate them.
  // Weak keys let the bounded mesh cache release these derived parts too.
  const preparedMeshParts = new WeakMap();
  function preparedParts(mesh, roofPeriod = 288) {
    let periods = preparedMeshParts.get(mesh);
    if (!periods) preparedMeshParts.set(mesh, periods = new Map());
    if (periods.has(roofPeriod)) return periods.get(roofPeriod);
    const parts = mesh.pieces ? [
      ...mesh.pieces.map((edge, i) => ({ ...mesh, faces: mesh.faces.filter(f => f.piece === i), edge, noInk: true })).filter(p => p.faces.length),
      { ...mesh, faces: mesh.faces.filter(f => f.debris), ground: true, noInk: true },
    ] : mesh.edges ? mesh.edges.map(edge => ({ ...mesh,
      faces: mesh.faces.filter(f => f.edge === edge.index), edge, noInk: true })).filter(p => p.faces.length) : [mesh];
    const prepared = parts.map(part => ({ part,
      faces: part.authored ? part.faces : atlasFaces(part, roofPeriod) }));
    periods.set(roofPeriod, prepared);
    return prepared;
  }
  const DOOR={width:10,height:13,margin:4,reach:192};
  // Points and streets share the unrotated map projection. Winding determines
  // the outward wall normal; a street behind the wall cannot select it.
  function streetDoor(points,streets){
    const ring=triangulate(points).ring;
    let best=null;
    for(let i=0;i<ring.length;i++){
      const a=ring[i],b=ring[(i+1)%ring.length],length=Math.hypot(b.x-a.x,b.y-a.y);
      if(length<DOOR.width+2*DOOR.margin)continue;
      const along={x:(b.x-a.x)/length,y:(b.y-a.y)/length},normal={x:along.y,y:-along.x};
      const center={x:(a.x+b.x)/2,y:(a.y+b.y)/2};
      for(const [c,d] of streets){
        const dx=d.x-c.x,dy=d.y-c.y,len2=dx*dx+dy*dy;
        if(!len2)continue;
        const t=Math.max(0,Math.min(1,((center.x-c.x)*dx+(center.y-c.y)*dy)/len2));
        const vx=c.x+dx*t-center.x,vy=c.y+dy*t-center.y,distance=Math.hypot(vx,vy);
        if(distance>DOOR.reach||vx*normal.x+vy*normal.y<distance*.5)continue;
        if(!best||distance<best.distance)best={center,along,normal,distance,edge:i};
      }
    }
    return best;
  }
  // A door on a NAMED wall (`edge` of triangulate's ring, the index streetDoor
  // answers): Home's, whose doorway wall is the save's (save.starterTrailer
  // .door → the shape's door point → ringEdgeNearest) so the painted bay, the
  // plank panel, the prism doorway and homeInside all agree on one wall.
  function edgeDoor(points,edge){
    const ring=triangulate(points).ring;
    if(edge==null||edge<0||edge>=ring.length)return null;
    const a=ring[edge],b=ring[(edge+1)%ring.length],length=Math.hypot(b.x-a.x,b.y-a.y);
    if(length<DOOR.width+2*DOOR.margin)return null;
    const along={x:(b.x-a.x)/length,y:(b.y-a.y)/length},normal={x:along.y,y:-along.x};
    return {center:{x:(a.x+b.x)/2,y:(a.y+b.y)/2},along,normal,distance:0,edge};
  }
  // The ring edge (triangulate's ring) nearest a point — a doorway's.
  function ringEdgeNearest(points,at){
    const ring=triangulate(points).ring;
    let best=-1,bestD=Infinity;
    ring.forEach((a,i)=>{const b=ring[(i+1)%ring.length],dx=b.x-a.x,dy=b.y-a.y,l2=dx*dx+dy*dy||1;
      const t=Math.max(0,Math.min(1,((at.x-a.x)*dx+(at.y-a.y)*dy)/l2)),d=Math.hypot(at.x-(a.x+dx*t),at.y-(a.y+dy*t));
      if(d<bestD){bestD=d;best=i;}});
    return best;
  }
  function doorFaces(door){
    if(!door)return [];
    const faces=[],{center,along,normal}=door;
    const panel=(x0,x1,z0,z1,color,layer)=>{
      const point=(x,z)=>({x:center.x+along.x*x+normal.x*.1,y:center.y+along.y*x+normal.y*.1,z,u:0,v:0});
      const a=point(x0,z0),b=point(x1,z0),c=point(x1,z1),d=point(x0,z1);
      for(const points of [[a,b,c],[a,c,d]])faces.push({points,kind:'trim',color,layer,light:1,door:true,wallDirection:along});
    };
    panel(-5,5,0,13,0x30262a,.10);
    panel(-3.8,3.8,.7,11.8,0x79503b,.11);
    for(const x of [-1.3,1.3])panel(x-.2,x+.2,.7,11.8,0x4d342c,.12);
    panel(-3.8,3.8,2,2.7,0xa37b53,.13);
    panel(2.3,3.1,5.3,6.2,0xd4b775,.14);
    return faces;
  }
  // A reviewed model's skin (AuthoredBuildings.skin) on the lot's own walls:
  // the procedural shape (geometry) supplies the walls along every ring edge,
  // gables and the roof over the whole lot; every texel comes from the skin.
  // Facades lay out complete source bays (sourceFacadeSlices) with the door
  // once on the entrance wall; roofs repeat the skin's tiled roof in roof
  // space; gables use native infill where supplied, while fascia and beams take source texels. `shade` is
  // the depth renderer's only lighting, for slopes the art did not paint.
  // Facade slicing and roof tiling are local geometry, just like geometry().
  // Keep a bounded set per prepared skin; weak ownership releases its textures
  // with the scene. Placement still clones faces before tint/UV/projection work.
  const outlineCache = new WeakMap();
  function authoredOutline(skin,ring,entrance=null,facadeRows=null,emblem=null){
    let entries = outlineCache.get(skin);
    if (!entries) outlineCache.set(skin, entries = []);
    const key = [entrance, facadeRows, ring.map(p => p.x.toFixed(4)+','+p.y.toFixed(4)).join(';')].join('|');
    const retained = entries.find(entry => entry.key === key && entry.emblem === emblem);
    if (retained) return retained.mesh;
    // Shorter facades keep the ground-floor pixels and the original door scale.
    const rows=facadeRows??skin.facade.rows;
    const F={...skin.facade,v:skin.facade.v+skin.facade.rows-rows,rows};
    const d=skin.texel,H=F.rows*d,R=skin.roof,ppFlat=!!skin.spec.ppFlat,ppFlatRoof=[];
    const g=geometry(ring,skin.flat?'flat':'ridge',H,skin.flat?0:ROOF_OVERHANG,skin.chimneys,entrance,skin.roofRise),faces=[];
    const emit=(points,uv,kind,extra={})=>{if(points.length<3)return;
      for(let i=1;i<points.length-1;i++){const ids=[0,i,i+1],ps=ids.map(j=>({x:points[j].x,y:points[j].y,z:points[j].z,tu:uv[j][0]/512,tv:uv[j][1]/1024}));
        faces.push({...skin.template,points:ps,projected:ps.map(()=>({})),kind,layer:0,color:0xffffff,light:1,shade:1,sourceArt:true,rawUV:true,preserveWalls:true,feature:'body',
          fallbackUV:[skin.wall[0]/512,skin.wall[1]/1024],wallDirection:undefined,...extra});}};
    const constant=(points,[u,v],kind,extra)=>emit(points,points.map(()=>[u,v]),kind,extra);
    const clipZ=(poly,z,side)=>{const out=[];poly.forEach((a,i)=>{const b=poly[(i+1)%poly.length],da=(a.z-z)*side,db=(b.z-z)*side;
      if(da>=-1e-8)out.push(a);if((da<0&&db>0)||(da>0&&db<0)){const t=da/(da-db);out.push({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:a.z+(b.z-a.z)*t,u:a.u+(b.u-a.u)*t,v:a.v+(b.v-a.v)*t});}});return out;};
    // Split a polygon at every multiple of `period` along u or v, so each
    // piece maps into one copy of a repeating texture region.
    const tile=(poly,key,period)=>{const lo=Math.min(...poly.map(p=>p[key])),hi=Math.max(...poly.map(p=>p[key])),out=[];
      for(let n=Math.floor(lo/period);n*period<hi-1e-7;n++){let piece=poly;
        for(const [bound,side] of [[n*period,1],[(n+1)*period,-1]]){const next=[];piece.forEach((a,i)=>{const b=piece[(i+1)%piece.length],da=(a[key]-bound)*side,db=(b[key]-bound)*side;
          if(da>=-1e-8)next.push(a);if((da<0&&db>0)||(da>0&&db<0)){const t=da/(da-db),q={};for(const k of ['x','y','z','u','v'])q[k]=a[k]+(b[k]-a[k])*t;next.push(q);}});piece=next;}
        if(piece.length>=3)out.push(piece.map(p=>({...p,[key]:p[key]-n*period})));}
      return out;};
    const decorations=[];
    // A small solid plaque: rounded silhouette, textured face and a solid
    // side wall. The same geometry seats on a roof plane or an entrance wall.
    const plaque=(at,texture,feature,kind,bounds,sideUV,thickness)=>{
      const r=.14,outline=[];
      for(const [cx,cy,start] of [[1-r,r,-90],[1-r,1-r,0],[r,1-r,90],[r,r,180]])
        for(const step of [0,45,90]){const angle=(start+step)*Math.PI/180;outline.push({x:cx+r*Math.cos(angle),y:cy+r*Math.sin(angle)});}
      const uv=p=>{const u=kind==='wall'?1-p.x:p.x,v=kind==='wall'?1-p.y:p.y;
        return {tu:bounds[0]+u*(bounds[2]-bounds[0]),tv:bounds[1]+v*(bounds[3]-bounds[1])};};
      const face=(points,name,shade=1)=>decorations.push({...skin.template,points,texture,
        kind,layer:kind==='roof'?2.3:.2,color:0xffffff,light:1,shade,
        sourceArt:true,rawUV:true,preserveWalls:true,roofPalette:false,feature:name});
      const top=outline.map(p=>({...at(p.x,p.y,thickness),...uv(p)}));
      for(let i=1;i<top.length-1;i++)face([top[0],top[i],top[i+1]],feature);
      for(let i=0;i<outline.length;i++){
        const p=outline[i],q=outline[(i+1)%outline.length];
        const points=[at(p.x,p.y,0),at(q.x,q.y,0),at(q.x,q.y,thickness),at(p.x,p.y,thickness)]
          .map(v=>({...v,tu:sideUV[0],tv:sideUV[1]}));
        for(const ids of [[0,1,2],[0,2,3]])face(ids.map(j=>points[j]),feature+'-side',.8);
      }
    };
    let mountedSign=false;
    // Walls: complete facade bays up to the eaves, along the ring's winding.
    g.ring.forEach((a,i)=>{const b=g.ring[(i+1)%g.ring.length],L=Math.hypot(b.x-a.x,b.y-a.y);if(L<1e-6)return;
      const at=(t,z)=>({x:a.x+(b.x-a.x)*t/L,y:a.y+(b.y-a.y)*t/L,z}),dir={wallDirection:{x:b.x-a.x,y:b.y-a.y}},len=L/d;
      const parts=F.period?Array.from({length:Math.ceil(len/F.period-1e-6)},(_,k)=>{const l=k*F.period,r=Math.min(len,l+F.period);return [l,r,F.period,F.period-(r-l)];})
        :sourceFacadeSlices(skin.spec,len).parts;
      for(const [l,r,u0,u1] of parts)emit([at(l*d,0),at(r*d,0),at(r*d,H),at(l*d,H)],[[u0,F.v+F.rows],[u1,F.v+F.rows],[u1,F.v],[u0,F.v]],'wall',dir);
      if(i===g.entranceEdge){const D=skin.door,W=skin.spec.right-skin.spec.left;
        const center=F.period?len/2:sourceFacadeSlices(skin.spec,len).center,from=Math.max(0,Math.min(len-D.w,F.period?center-D.w/2:center+W/2-(D.u-skin.spec.left)-D.w));
        // The door stands 0.2 clear of its wall, as the flat shops' overlays
        // do: at 0.1 it z-fought the facade on a phone, flickering in place.
        if(len>=D.w+2){const nx=(b.y-a.y)/L*.1,ny=-(b.x-a.x)/L*.1,lift=p=>({...p,x:p.x+2*nx,y:p.y+2*ny}),z0=D.bottom*d,z1=z0+D.h*d;
          emit([at(from*d,z0),at((from+D.w)*d,z0),at((from+D.w)*d,z1),at(from*d,z1)].map(lift),[[D.u+D.w,D.v+D.h],[D.u,D.v+D.h],[D.u,D.v],[D.u+D.w,D.v]],'wall',{...dir,layer:.1});
          if(emblem?.sign){
            const width=6,gap=1.5,doorLeft=from*d,doorRight=(from+D.w)*d;
            const start=doorRight+gap+width<=L-1?doorRight+gap:doorLeft-gap-width;
            if(start>=1){
              const bottom=z0+6,top=Math.min(H-1,bottom+7);
              const seat=(x,y,depth)=>{const p=at(start+x*width,bottom+y*(top-bottom));
                return {...p,x:p.x+nx*(2+depth*10),y:p.y+ny*(2+depth*10)};};
              plaque(seat,emblem.sign,'shop-sign','wall',emblem.signUV,emblem.signSideUV,1.2);
              mountedSign=true;
            }
          }
        }
      }
    });
    if(ppFlat){
      // Keep real-lot walls in place. Grow only the roof, using the validated
      // arbitrary-polygon offset; shorten the lip around narrow returns.
      const deckZ=H+(skin.spec.slabHeight||0)*d;
      let outer=g.ring;
      if(typeof BuildingStyles!=='undefined')for(let lip=3*d;lip>=.01;lip/=2){
        const expanded=BuildingStyles.inset(g.ring,-lip);
        if(expanded){outer=expanded;break;}
      }
      for(const tri of triangulate(g.ring).triangles){
        const pts=tri.map(p=>({...p,z:deckZ,u:p.x/d,v:p.y/d}));
        ppFlatRoof.push({kind:'roof',points:pts});
        for(const across of tile(pts,'u',R.w))for(const piece of tile(across,'v',R.h))
          emit(piece,piece.map(p=>[R.u+Math.max(.5,Math.min(R.w-.5,p.u)),R.v+Math.max(.5,Math.min(R.h-.5,p.v))]),'roof',{roofPalette:true,layer:2,feature:'flat-deck'});
      }
      outer.forEach((a,i)=>{const j=(i+1)%outer.length,b=outer[j],c=g.ring[j],e=g.ring[i],L=Math.hypot(b.x-a.x,b.y-a.y);
        const at=(t,z)=>({x:a.x+(b.x-a.x)*t/L,y:a.y+(b.y-a.y)*t/L,z});
        for(let t=0;t<L;t+=16*d){const end=Math.min(L,t+16*d);
          emit([at(t,H),at(end,H),at(end,deckZ),at(t,deckZ)],[[8,16+skin.spec.eave],[8+(end-t)/d,16+skin.spec.eave],[8+(end-t)/d,16+skin.spec.eave-skin.spec.slabHeight],[8,16+skin.spec.eave-skin.spec.slabHeight]],'roof',{roofPalette:true,feature:'flat-fascia'});
        }
        if(outer!==g.ring){
          constant([a,b,c,e].map(p=>({...p,z:deckZ})),[500.5,616.5],'roof',{roofPalette:true,feature:'flat-coping'});
          constant([e,c,b,a].map(p=>({...p,z:H})),[508.5,616.5],'roof',{roofPalette:true,feature:'flat-soffit'});
        }
      });
    }
    for(const f of ppFlat?[]:g.faces){
      // Smithy stacks borrow stone from the source gable, with a dark open mouth.
      if(f.chimney){
        if(!skin.chimneys)continue;
        const extra={chimney:true,feature:'smithy-chimney',wallDirection:f.wallDirection,layer:f.layer};
        if(f.kind==='wall'){
          const G=skin.gable||{u:skin.wall[0]-4,v:skin.wall[1]-4,w:8,h:8};
          emit(f.points,f.points.map(p=>[G.u+.5+(p.u%G.w),G.v+.5+(p.v%G.h)]),'wall',extra);
        }else constant(f.points,skin.wall,'trim',{...extra,color:f.color});
        continue;
      }
      if(f.kind==='wall'){
        const upper=clipZ(f.points,H,1),G=skin.gable;
        if(upper.length>=3&&G){
          // Native stone and timber continue above the eave at the facade's
          // pixel scale, without stretching a solid swatch into another floor.
          const dir=f.wallDirection,L=Math.hypot(dir.x,dir.y);
          const pts=upper.map(p=>({...p,u:(p.x*dir.x+p.y*dir.y)/L/d,v:(H-p.z)/d}));
          for(const across of tile(pts,'u',G.w))for(const piece of tile(across,'v',G.h))
            emit(piece,piece.map(p=>[G.u+Math.max(.5,Math.min(G.w-.5,p.u)),G.v+Math.max(.5,Math.min(G.h-.5,p.v))]),'wall',{wallDirection:dir,feature:'gable'});
        }else if(upper.length>=3)constant(upper,skin.wall,'wall',{wallDirection:f.wallDirection});
        if(upper.length>=3){
          const W=skin.gableWindow;
          // One source-native attic window on each supported gable. Clip its
          // physical panel to the actual roof, never stretch a window over it.
          if(W){const edge=g.ring.findIndex((a,i)=>{const b=g.ring[(i+1)%g.ring.length];return upper.every(p=>Math.abs((b.x-a.x)*(p.y-a.y)-(b.y-a.y)*(p.x-a.x))<1e-4);});
            if(edge>=0){const a=g.ring[edge],b=g.ring[(edge+1)%g.ring.length],L=Math.hypot(b.x-a.x,b.y-a.y),lo=(L-W.w*d)/2,z0=H+W.bottom*d,z1=z0+W.h*d;
              if(lo>2*d&&Math.max(...upper.map(p=>p.z))>=z1){
                let panel=clipZ(clipZ(upper,z0,1),z1,-1).map(p=>({...p,u:((p.x-a.x)*(b.x-a.x)+(p.y-a.y)*(b.y-a.y))/L}));
                for(const [bound,side] of [[lo,1],[lo+W.w*d,-1]]){const next=[];panel.forEach((p,i)=>{const q=panel[(i+1)%panel.length],dp=(p.u-bound)*side,dq=(q.u-bound)*side;if(dp>=-1e-8)next.push(p);if((dp<0&&dq>0)||(dp>0&&dq<0)){const t=dp/(dp-dq);next.push({x:p.x+(q.x-p.x)*t,y:p.y+(q.y-p.y)*t,z:p.z+(q.z-p.z)*t,u:bound});}});panel=next;}
                emit(panel.map(p=>({...p,x:p.x+(b.y-a.y)/L*.03,y:p.y-(b.x-a.x)/L*.03})),panel.map(p=>[W.u+(p.u-lo)/d,W.v+W.h-(p.z-z0)/d]),'wall',{wallDirection:f.wallDirection,layer:.01});
              }
            }
          }
        }
        continue;
      }
      if(f.kind==='roof'){
        // Flat decks run in plan; slopes run along the eave and downhill.
        const pts=f.points.map(p=>({...p,u:(skin.flat?p.x:p.u)/d,v:(skin.flat?p.y:p.v)/d}));
        const shade=skin.flat?1:f.light<.65?.78:f.light<.88?.9:1;
        for(const across of tile(pts,'u',R.w))for(const piece of tile(across,'v',R.h))
          emit(piece,piece.map(p=>[R.u+Math.max(.5,Math.min(R.w-.5,p.u)),R.v+Math.max(.5,Math.min(R.h-.5,p.v))]),'roof',{roofPalette:true,shade,layer:2,fallbackUV:[(R.u+.5)/512,(R.v+.5)/1024]});
        continue;
      }
      // Fascia, ridge beams and flat rims: single roof-colour texels.
      const texel=skin.trim|| (f.rim?[500.5,620.5]:f.rimShade?[508.5,620.5]:[R.u+2.5,R.v+2.5]);
      constant(f.points,texel,'roof',{roofPalette:true,shade:f.rimShade?.8:f.beam?(f.light<.8?.82:1.06):.72,layer:f.layer||2});
    }
    skin.recolor(faces);
    if(emblem?.roof&&emblem.roofUV){
      // One modest roof-coloured plaque follows a real roof plane. Its
      // baked relief and rounded solid edge read as a mounted sign.
      const roof=(ppFlat?ppFlatRoof:g.faces).filter(f=>f.kind==='roof'&&!f.rim&&!f.beam)
        .sort((a,b)=>Math.abs(cross(...b.points))-Math.abs(cross(...a.points)))[0];
      if(roof){
        const [a,b,c]=roof.points,center={x:(a.x+b.x+c.x)/3,y:(a.y+b.y+c.y)/3,z:(a.z+b.z+c.z)/3};
        const sub=(p,q)=>({x:p.x-q.x,y:p.y-q.y,z:p.z-q.z});
        const unit=p=>{const n=Math.hypot(p.x,p.y,p.z);return {x:p.x/n,y:p.y/n,z:p.z/n};};
        const cross3=(u,v)=>({x:u.y*v.z-u.z*v.y,y:u.z*v.x-u.x*v.z,z:u.x*v.y-u.y*v.x});
        let normal=unit(cross3(sub(b,a),sub(c,a)));
        if(normal.z<0)normal={x:-normal.x,y:-normal.y,z:-normal.z};
        // Read the mark from the entrance, independent of roof triangulation.
        const front=g.ring[g.entranceEdge],end=g.ring[(g.entranceEdge+1)%g.ring.length];
        const along={x:front.x-end.x,y:front.y-end.y,z:0};
        const dot=along.x*normal.x+along.y*normal.y;
        const projected={x:along.x-dot*normal.x,y:along.y-dot*normal.y,z:-dot*normal.z};
        const u=unit(Math.hypot(projected.x,projected.y,projected.z)>1e-8?projected:sub(b,a)),v=unit(cross3(normal,u));
        const clearance=Math.min(...[[a,b],[b,c],[c,a]].map(([p,q])=>{
          const area=cross3(sub(center,p),sub(q,p));return Math.hypot(area.x,area.y,area.z)/Math.hypot(q.x-p.x,q.y-p.y,q.z-p.z);
        }));
        const half=Math.min(8,clearance*.65);
        // Keep the roof plate square in the default view. The sloped roof
        // stretches its projected height; shrink that axis within the safe
        // footprint, then retain this geometry as the camera turns.
        const xScale=Math.max(1e-6,Math.hypot(u.x,u.y-u.z*LOOK.heightScale));
        const yScale=Math.max(1e-6,Math.hypot(v.x,v.y-v.z*LOOK.heightScale));
        const halfWidth=half*Math.min(1,yScale/xScale),halfHeight=half*Math.min(1,xScale/yScale);
        if(half>1){const seat=(x,y,depth)=>{
          const sx=(x*2-1)*halfWidth,sy=(y*2-1)*halfHeight,lift=.12+depth;
          return {x:center.x+sx*u.x+sy*v.x+normal.x*lift,
            y:center.y+sx*u.y+sy*v.y+normal.y*lift,z:center.z+sx*u.z+sy*v.z+normal.z*lift};
        };
          plaque(seat,emblem.roof,'shop-emblem','roof',emblem.roofUV,emblem.roofSideUV,1.5);
        }
      }
    }
    faces.push(...decorations);
    const mesh = {mountedSign,ring:g.ring,faces,chimneyMouths:skin.chimneys?g.chimneyMouths:[],height:Math.max(...faces.flatMap(f=>f.points.map(p=>p.z))),eaveHeight:H,noInk:true,authored:true,authoredKey:skin.key,entranceEdge:g.entranceEdge};
    if (entries.length >= 96) entries.shift();
    entries.push({ key, emblem, mesh });
    return mesh;
  }
  // THE FORT HALL'S SIZE (owner, Oct 2026): the copper hall stands at a fixed
  // size whatever the fort's lot — three cells across (21 m) and `depthRatio`
  // of that deep (14 m), its native storefront being only 5 m deep — when it
  // fits with `clearCells` of plank deck all round, else two cells across at
  // the same aspect, else the whole footprint (authoredGeometry's fixed-size
  // fit). Height scales with the width.
  const FORT_HALL=Object.freeze({widthsCells:Object.freeze([3,2]),depthRatio:2/3,clearCells:.5});
  // `inset` scales the largest fit (a number) or names a fixed-size fit
  // ({widthsCells, depthRatio, clearCells}: FORT_HALL).
  function authoredGeometry(model,ring,inset=1,door=null,emblem=null){
    // A depthRatio stretches the shell front-to-back before any fit, so
    // every fit (the whole-footprint one included) keeps that aspect.
    let depthAt=y=>y;
    if(inset?.depthRatio){const ys=model.faces.flatMap(f=>f.points.map(p=>p.y)),xs=model.faces.flatMap(f=>f.points.map(p=>p.x));
      const y0=Math.min(...ys),k=inset.depthRatio*(Math.max(...xs)-Math.min(...xs))/((Math.max(...ys)-y0)*.5);
      depthAt=y=>y0+(y-y0)*k;
      model={...model,faces:model.faces.map(f=>({...f,points:f.points.map(p=>({...p,y:depthAt(p.y)}))}))};
    }
    if(emblem?.sign&&model.authoredKey==='city_storefront'){
      // Fit the fort's service sign with the hall, above the entrance and centered
      // on its native front facade. Source coordinates retain the city's scale.
      const spec=AuthoredBuildings.SPECS[model.authoredKey],C=Math.cos(Math.PI/6),unit=16/spec.door[3];
      const x=(spec.right-spec.left)/2*unit,y=depthAt((spec.depth*2+.4)*unit),z=((spec.base-spec.eave)/C-34)*unit;
      const W=34*unit,H=32*unit,T=3*unit,faces=[],template=model.faces[0];
      const emit=(ps,front=false,shade=1)=>{
        const [u0,v0,u1,v1]=emblem.signUV,uv=front?[[u0,v1],[u1,v1],[u1,v0],[u0,v0]]:Array(4).fill(emblem.signSideUV);
        for(const ids of [[0,1,2],[0,2,3]])faces.push({...template,kind:'wall',feature:front?'fort-sign':'fort-sign-side',layer:.2,
          texture:emblem.sign,roofPalette:false,sourceArt:true,rawUV:true,preserveWalls:true,color:0xffffff,light:1,shade,
          points:ids.map(i=>({...ps[i],tu:uv[i][0],tv:uv[i][1]}))});
      };
      const p=(xx,yy,zz)=>({x:xx,y:yy,z:zz}),l=x-W/2,r=x+W/2;
      emit([p(r,y+T,z),p(l,y+T,z),p(l,y+T,z+H),p(r,y+T,z+H)],true);
      emit([p(l,y,z),p(r,y,z),p(r,y,z+H),p(l,y,z+H)],false,.75);
      emit([p(l,y+T,z),p(l,y,z),p(l,y,z+H),p(l,y+T,z+H)],false,.8);
      emit([p(r,y,z),p(r,y+T,z),p(r,y+T,z+H),p(r,y,z+H)],false,.8);
      emit([p(l,y,z+H),p(r,y,z+H),p(r,y+T,z+H),p(l,y+T,z+H)]);
      emit([p(l,y+T,z),p(r,y+T,z),p(r,y,z),p(l,y,z)],false,.7);
      model={...model,mountedSign:true,faces:[...model.faces,...faces]};
    }
    if(door){const {x:nx,y:ny}=door.normal;
      model={...model,faces:model.faces.map(f=>({...f,points:f.points.map(p=>({...p,x:ny*p.x+nx*p.y*.5,y:(-nx*p.x+ny*p.y*.5)*2}))}))};
    }
    const C=Math.cos(Math.PI/6),points=model.faces.flatMap(f=>f.points);
    const loX=Math.min(...points.map(p=>p.x)),hiX=Math.max(...points.map(p=>p.x));
    const loY=Math.min(...points.map(p=>p.y))*.5,hiY=Math.max(...points.map(p=>p.y))*.5;
    const W=hiX-loX,D=hiY-loY;
    let fitRing=ring;
    const inside=p=>PolygonGeometry.pointInPolygon(fitRing,p,1e-7);
    const fits=(cx,cy,scale,pad=0)=>{
      const hw=W*scale/2+pad,hd=D*scale/2+pad;
      const rect=[{x:cx-hw,y:cy-hd},{x:cx+hw,y:cy-hd},{x:cx+hw,y:cy+hd},{x:cx-hw,y:cy+hd}];
      if(!rect.every(inside))return false;
      for(let i=0;i<fitRing.length;i++)for(let j=0;j<4;j++){
        const a=fitRing[i],b=fitRing[(i+1)%fitRing.length],c=rect[j],d=rect[(j+1)%4];
        if(cross(a,b,c)*cross(a,b,d)<-1e-8&&cross(c,d,a)*cross(c,d,b)<-1e-8)return false;
      }
      return true;
    };
    // Sample interior triangle centres as well as the coarse grid: narrow
    // diagonal wings can contain none of the old 25 grid positions. Limit
    // orientation trials to dominant lot edges and their perpendiculars.
    const triangles=triangulate(ring).triangles.slice().sort((a,b)=>Math.abs(cross(...b))-Math.abs(cross(...a))).slice(0,24);
    const seeds=triangles.map(t=>({x:(t[0].x+t[1].x+t[2].x)/3,y:(t[0].y+t[1].y+t[2].y)/3}));
    const angles=[0];
    if(!door){
      angles.push(Math.PI/2);
      const edges=ring.map((a,i)=>{const b=ring[(i+1)%ring.length];return {length:Math.hypot(b.x-a.x,b.y-a.y),angle:Math.atan2(b.y-a.y,b.x-a.x)};}).sort((a,b)=>b.length-a.length);
      for(const edge of edges){if(angles.length>=8)break;for(const offset of [0,Math.PI/2]){
        const angle=((edge.angle+offset)%Math.PI+Math.PI)%Math.PI;
        if(!angles.some(a=>Math.abs(Math.sin(a-angle))<.02))angles.push(angle);
      }}
    }
    // Seats to try at each orientation, in the rotated frame (fitRing), the
    // bounding box's centre first.
    const seatsAt=(angle)=>{const c=Math.cos(angle),sn=Math.sin(angle),local=p=>({x:c*p.x+sn*p.y,y:-sn*p.x+c*p.y});
      fitRing=ring.map(local);
      const x0=Math.min(...fitRing.map(p=>p.x)),x1=Math.max(...fitRing.map(p=>p.x)),y0=Math.min(...fitRing.map(p=>p.y)),y1=Math.max(...fitRing.map(p=>p.y));
      const candidates=[{x:(x0+x1)/2,y:(y0+y1)/2},...seeds.map(local)];
      for(let y=1;y<6;y++)for(let x=1;x<6;x++)candidates.push({x:x0+(x1-x0)*x/6,y:y0+(y1-y0)*y/6});
      return {max:Math.min((x1-x0)/W,(y1-y0)/D),candidates,local,world:p=>({x:c*p.x-sn*p.y,y:sn*p.x+c*p.y})};
    };
    let best={scale:0,x:ring[0].x,y:ring[0].y,angle:0};
    for(const angle of angles){const {max,candidates,world}=seatsAt(angle);
      for(const p of candidates){if(!inside(p)||!fits(p.x,p.y,best.scale+1e-6))continue;let lo=best.scale,hi=max;
        for(let i=0;i<14;i++){const mid=(lo+hi)/2;if(fits(p.x,p.y,mid))lo=mid;else hi=mid;}
        if(lo>best.scale+1e-6)best={...world(p),scale:lo,angle};
      }
    }
    // A fixed-size fit (FORT_HALL) is CENTRED on the lot's centre of mass in
    // whatever orientation it takes (the roomiest first): the first width
    // whose shell and its clearance fit there. Only a lot whose centre of
    // mass lies outside it (a deep concave notch) seats a width elsewhere,
    // at the first seat that holds one. A lot too small for even the
    // narrowest width with its clearance gives the hall its entire
    // footprint: the largest fit, uncapped and centred where it can be
    // (owner, Oct 2026).
    let scale=best.scale*inset;
    if(typeof inset==='object'){
      const pad=inset.clearCells*CELL_PX,order=[best.angle,...angles.filter(a=>a!==best.angle)];
      const centre=WorldGen.ringCentroid(ring);
      let seat=null;
      for(const w of inset.widthsCells.map(n=>n*CELL_PX)){
        for(const angle of order){const {local,world}=seatsAt(angle),p=local(centre);
          if(inside(p)&&fits(p.x,p.y,w/W,pad)){seat={...world(p),scale:w/W,angle};break;}
        }
        if(seat)break;
      }
      if(!seat)for(const w of inset.widthsCells.map(n=>n*CELL_PX)){
        for(const angle of order){const {candidates,world}=seatsAt(angle);
          const p=candidates.find(q=>inside(q)&&fits(q.x,q.y,w/W,pad));
          if(p){seat={...world(p),scale:w/W,angle};break;}
        }
        if(seat)break;
      }
      // The whole footprint: the largest fit, on the centre of mass when a
      // seat there is as large (a rectangle's always is).
      if(!seat)for(const angle of order){const {max,local,world}=seatsAt(angle),p=local(centre);
        if(!inside(p))continue;
        let lo=0,hi=max;
        if(fits(p.x,p.y,hi))lo=hi;else for(let i=0;i<20;i++){const mid=(lo+hi)/2;if(fits(p.x,p.y,mid))lo=mid;else hi=mid;}
        if(lo>=best.scale*.99&&lo>(seat?.scale||0))seat={...world(p),scale:lo,angle};
      }
      if(seat)best={...seat};
      scale=best.scale;
    }
    fitRing=ring;
    if(door){const {x:nx,y:ny}=door.normal,run=(Math.abs(nx)*W+Math.abs(ny)*D)*scale/2;
      const target={x:door.center.x-nx*run,y:door.center.y-ny*run};
      if(fits(target.x,target.y,scale)){best.x=target.x;best.y=target.y;}
    }
    const c=Math.cos(best.angle),sn=Math.sin(best.angle);
    const move=p=>{const x=(p.x-(loX+hiX)/2)*scale,y=(p.y*.5-(loY+hiY)/2)*scale;
      return {...p,x:best.x+c*x-sn*y,y:best.y+sn*x+c*y,z:p.z*C*scale};};
    const faces=model.faces.map(f=>({...f,sourceArt:true,rawUV:true,preserveWalls:true,points:f.points.map(move)}));
    return {...model,faces,ring,center:{x:best.x,y:best.y},height:Math.max(...faces.flatMap(f=>f.points.map(p=>p.z))),noInk:true,authored:true};
  }
  // What a placed building depends on besides where the frame put it: the
  // lot's own shape, its recipe, roof variant, named doorway wall and the
  // street segments near enough to choose a door (already cut to DOOR.reach).
  // Coordinates are taken relative to the lot and rounded, so the same lot a
  // few cells over signs the same. Recipes are plain data (colours, names,
  // counts); one that is not simply never matches.
  function retainSignature(local,recipe,variant,streets,left,top,entrance){
    const r=v=>Math.round(v*64);
    let sig;
    try{sig=JSON.stringify(recipe);}catch(error){return null;}
    sig+='|'+variant+'|'+entrance+'|'+(typeof RogueObjects!=='undefined'&&!!RogueObjects.enabled)+'|';
    for(const p of local)sig+=r(p.x)+','+r(p.y)+';';
    sig+='|';
    for(const line of streets){for(const p of line)sig+=r(p.x-left)+','+r(p.y-top)+';';sig+='/';}
    return sig;
  }
  function add(scene,pts,recipe,variant,key,streets=[],entrance=null){
    const state=scene._lowpoly,left=Math.min(...pts.map(p=>p.x)),top=Math.min(...pts.map(p=>p.y));
    const local=pts.map(p=>({x:p.x-left,y:p.y-top}));
    // Door selection rejects anything farther than DOOR.reach from a wall.
    // Discard segments outside that expanded footprint before allocating and
    // keying local coordinates; a loaded tile ring can contain thousands of
    // unrelated segments for each visible house.
    const right=Math.max(...pts.map(p=>p.x)),bottom=Math.max(...pts.map(p=>p.y));
    streets=streets.filter(([a,b])=>Math.max(a.x,b.x)>=left-DOOR.reach
      &&Math.min(a.x,b.x)<=right+DOOR.reach&&Math.max(a.y,b.y)>=top-DOOR.reach
      &&Math.min(a.y,b.y)<=bottom+DOOR.reach);
    // THE DOOR FACES THE NEAREST STREET (streetDoor), or stands on the wall
    // the caller names (`entrance`: Home's saved doorway wall, edgeDoor): its
    // wall is the facade's entrance (the painted door bay, geometry's
    // `entrance`) AND carries the plank door panel (doorFaces). Inside, the
    // bay stays on that wall and the panel is left off with the rest of the
    // outside.
    // THE SAME BUILDING, ONE REBUILD LATER. A cell crossing rebuilds the whole
    // window, and nearly every building in it is the one the last build
    // placed, moved by whole cells. Its placed meshes are taken back as they
    // are and only re-seated (reseat); `update` then slides their projection.
    const sig=key!=null?retainSignature(local,recipe,variant,streets,left,top,entrance):null;
    const kept=sig!=null?state.kept?.get(key):null;
    if(kept&&kept.sig===sig){state.kept.delete(key);return reseat(kept);}
    const useAuthored=recipe.authored&&typeof AuthoredBuildings!=='undefined';
    // A reviewed skin goes on the lot's own walls; only the exempt landmarks
    // (AuthoredBuildings.skin) keep a whole shell fit inside their lot. A room
    // (recipe.interior) keeps the skin, so Home's walls inside are the walls
    // seen from outside; a whole shell has no room and falls back to the
    // procedural walls.
    const skin=useAuthored&&!recipe.authored.sourceShell?AuthoredBuildings.skin(scene,recipe.authored.key,recipe.authored.palette):null;
    const authored=useAuthored&&!skin&&!recipe.interior?AuthoredBuildings.build(scene,recipe.authored.key,recipe.authored.palette):null;
    const authoredDoor=authored&&recipe.role==='home'?(entrance!=null?edgeDoor(local,entrance):streetDoor(local,streets.map(line=>line.map(p=>({x:p.x-left,y:p.y-top}))))):null;
    const skinDoor=skin?(entrance!=null?edgeDoor(local,entrance):streets.length?streetDoor(local,streets.map(line=>line.map(p=>({x:p.x-left,y:p.y-top})))):null):null;
    const door=skin||authored||recipe.shape?null:entrance!=null?edgeDoor(local,entrance):streets.length?streetDoor(local,streets.map(line=>line.map(p=>({x:p.x-left,y:p.y-top})))):null;
    let cached=skin?authoredOutline(skin,local,skinDoor?skinDoor.edge:null,recipe.authored.facadeRows,recipe.authored.emblem?AuthoredRoofPalette.getEmblem(scene,recipe.authored.emblem,recipe.authored.palette):null):authored?authoredGeometry(authored,local,recipe.role==='fort' ? FORT_HALL : 1,authoredDoor,recipe.authored.emblem?AuthoredRoofPalette.getEmblem(scene,recipe.authored.emblem,recipe.authored.palette):null):recipe.shape?specialGeometry(local,recipe,streets.map(line=>line.map(p=>({x:p.x-left,y:p.y-top}))),key):recipe.terraced?styleGeometry(local,recipe.style,recipe):recipe.style&&typeof BuildingStyles!=='undefined'&&!variant
      ?styleGeometry(local,recipe.style,recipe):geometry(local,variant||'ridge',recipe.stories*FLOOR_HEIGHT+EAVE_RISE,ROOF_OVERHANG,(recipe.chimneys||recipe.chimneyFlare)?{count:recipe.chimneys||1,scale:recipe.chimneyScale||1,flare:recipe.chimneyFlare||0}:null,door?door.edge:null);
    if(recipe.interior)cached=interiorGeometry(cached,LOOK.wallThickness);
    if(door&&!recipe.interior)cached={...cached,faces:[...cached.faces,...doorFaces(door)]};
    const texture=skin?skin.texture:authored?(authored.texture||authored.faces[0].texture):material(scene,recipe),insideTexture=recipe.shape==='wreck'?wreckInteriorSheet(scene,recipe):recipe.interior&&!skin?interiorSheet(scene,texture,recipe):texture;
    const borderTexture=recipe.shape==='wreck'?wreckInteriorSheet(scene):null;
    if(!authored&&!skin){(state.textures||=new Set()).add(texture.key);state.textures.add(insideTexture.key);if(borderTexture)state.textures.add(borderTexture.key);}
    // A standing building is ONE render object sorted at its footprint
    // near edge in the player's screen column. An INTERIOR (Home
    // while the player is inside) is one object PER WALL (interiorGeometry's
    // `edge`), each sorted at its own wall — see place(). Wreck plinths
    // likewise split raised sections from their ground decal.
    const parts=preparedParts(cached,texture.roofPeriod);
    const placed=[];
    for(const part of parts)placed.push(place(part));
    // NO INK INSIDE (owner, Oct 2026): the walls, drawn as parts of their
    // own, each inked their own outline over the neighbour's fill (black
    // seams between the walls); inside, no part inks at all (`noInk`) — the
    // dark mask outside the room (lighting.js paintIndoorMask) is the room's
    // edge.
    const first=placed[0]||null;let whole=null;
    if(cached.pieces){const faces=placed.flatMap(p=>p.faces);
      whole={faces,roofTriangles:faces.filter(f=>f.kind==='roof').length,wallTriangles:faces.filter(f=>f.kind==='wall').length,trimTriangles:faces.filter(f=>f.kind==='trim').length};}
    // Two buildings never share a key within one build; a repeated key simply
    // keeps the later one.
    if(sig!=null)state.keeping?.set(key,{sig,left,top,placed,whole});
    return whole?{...first,...whole}:first;
    // Everything `place` derives from the frame position, redone for a kept
    // entry: the mesh origin, wall baseline, sort point, pool slot and each
    // face's origin. Face tints, UVs and local points are position-free.
    function reseat(entry){
      const dx=left-entry.left,dy=top-entry.top;
      for(const mesh of entry.placed){
        mesh.x=left;mesh.y=top;mesh.footprint=pts;
        if(mesh.edge){mesh.edge.a.x+=dx;mesh.edge.a.y+=dy;mesh.edge.b.x+=dx;mesh.edge.b.y+=dy;}
        state.buildings.push(mesh);if(mesh.faces.length)state.keys.add(key);
        mesh.support.x+=dx;mesh.support.y+=dy;mesh.support.order=state.buildings.length;
        const index=state.buildings.length-1,obj=state.pool[index]||(state.pool[index]=renderObject(scene)),flags=mesh.objFlags;
        mesh.obj=obj;obj._lowpolyFaces=mesh.faces;obj._cull=null;
        obj._noInk=flags.noInk;obj._wreck=flags.wreck;obj._roguePalette=flags.roguePalette;obj._shiny=flags.shiny;
        for(const face of mesh.faces){face.x=left;face.y=top;state.faces.push(face);}
      }
      entry.left=left;entry.top=top;state.keeping.set(key,entry);
      const first=entry.placed[0]||null;
      return entry.whole?{...first,...entry.whole}:first;
    }
    function place(prepared){
    const cached=prepared.part;
    const mesh={...cached,faces:prepared.faces.map(face=>({...face,points:face.points.map(p=>({...p}))}))};
    mesh.roofTriangles=mesh.faces.filter(f=>f.kind==='roof').length;mesh.wallTriangles=mesh.faces.filter(f=>f.kind==='wall').length;mesh.trimTriangles=mesh.faces.filter(f=>f.kind==='trim').length;
    mesh.key=key;mesh.footprint=pts;mesh.role=recipe.role;mesh.x=left;mesh.y=top;mesh.smoke=recipe.smoke?cached.chimneyMouths||[]:[];state.buildings.push(mesh);if(key&&mesh.faces.length)state.keys.add(key);
    // A wall's sort point is its baseline's point in the player's screen
    // column (`wallSupport` → WallPerspective.wallSortPoint; re-asked every
    // frame in update as the player and the heading move), so a wall orders
    // against the player exactly where the two overlap on screen: the wall
    // behind the player stays behind along its whole length, the wall in
    // front in front, at every heading. Placed here at its low end; update
    // moves it at once.
    if(mesh.edge)mesh.edge={a:{x:left+mesh.edge.a.x,y:top+mesh.edge.a.y},b:{x:left+mesh.edge.b.x,y:top+mesh.edge.b.y}};
    const support=mesh.edge?{...wallSupport(mesh.edge,0),order:state.buildings.length}
      :{x:left+(cached.center?.x??local.reduce((s,p)=>s+p.x,0)/local.length),y:top+(cached.center?.y??local.reduce((s,p)=>s+p.y,0)/local.length),order:state.buildings.length};
    const index=state.buildings.length-1;
    const obj=state.pool[index]||(state.pool[index]=renderObject(scene));
    mesh.obj=obj;mesh.support=support;obj._lowpolyFaces=mesh.faces;obj._cull=null;
    obj._noInk=!!cached.noInk;obj._wreck=recipe.shape==='wreck';
    // Reused render objects must reset this in baseline/Dreamland. Wrecks already use their separately prepared RA atlas.
    obj._roguePalette=recipe.shape!=='wreck'
      &&typeof RogueObjects!=='undefined'&&RogueObjects.enabled;
    // Render.buildingShines, stamped on the recipe by the overlay.
    obj._shiny=!!recipe.shiny;
    mesh.objFlags={noInk:obj._noInk,wreck:obj._wreck,roguePalette:obj._roguePalette,shiny:obj._shiny};
    for(const face of mesh.faces){
      if(cached.authored){
        face.flat=face.color??0xffffff;face.support=support;face.texture=face.texture||texture;
        face.x=left;face.y=top;face.projected=face.points.map(()=>({}));state.faces.push(face);continue;
      }
      const roofTone=face.tileCap&&texture.roofTone!=null?mix(texture.roofTone,0x2a2229,.12):recipe.roof;
      if(face.footprintBorder)face.color=WRECK_BORDER.color;else if(face.castShadow)face.color=0x9b9eaa;else if(face.debris||(face.interior||face.wreckMasonry)&&recipe.shape==='wreck')face.color=0xffffff;else if(face.rim)face.color=mix(roofTone,0xf3e6c8,.5);else if(face.rimShade)face.color=mix(roofTone,0x2a2229,.22);else if(face.solid)face.color=roofTone;
      else if(face.wallTop)face.color=recipe.shape!=='wreck'?0xffffff:face.rawUV?wreckLook(recipe).cap??0xffffff:wreckLook(recipe).mortar;
      else if(face.rubbleTop)face.color=recipe.shape==='wreck'?wreckLook(recipe).top:mix(recipe.body,0xf3e6c8,.35);
      else if(face.kind==='trim'&&face.color==null)face.color=recipe.trim;
      else if(recipe.shape==='wreck'&&(face.kind==='wall'||face.kind==='roof')&&!face.debris&&!face.chimney)face.color=face.kind==='roof'?wreckLook(recipe).roofTint:wreckLook(recipe).tint;
      // Fit complete opening bays onto each restored side wall, using the
      // existing split vertices. p.u retains the original pre-corner UV, so
      // this removes blank corner substitutions without changing any geometry.
      // Entrance walls keep their authored door alignment and broad display.
      if(recipe.facadeKit&&face.kind==='wall'&&face.wallSpan&&!face.rawUV&&!face.solid){
        const [lo,hi]=face.wallSpan,span=hi-lo,entrance=Math.abs((lo+hi)/2-DOOR_CENTRE)<1e-6;
        if(!entrance){
          const bays=Math.max(1,Math.min(5,Math.round(span/BAY)));
          for(const p of face.points)p.tu=(2+(p.u-lo)/span*bays*BAY)/512;
        }else{
          // Undo only the corner-bay shift (±39), retaining any atlas wrap
          // (468). Otherwise a cut end bay can repeat the entrance emblem.
          for(const p of face.points){
            const delta=p.u-p.tu*512;
            p.tu+=(delta-Math.round(delta/468)*468)/512;
          }
        }
      }
      // The retained street-door panels used to hide the baked doorway.
      // Reuse their vertices and layers, sampling the matching facade position.
      if(face.door&&recipe.facadeKit){
        face.facadeDoor=true;face.color=0xffffff;
        for(const p of face.points){
          p.tu=(DOOR_CENTRE+((p.x-door.center.x)*door.along.x+(p.y-door.center.y)*door.along.y)/DETAIL_SCALE)/512;
          p.tv=(105-p.z/DETAIL_SCALE)/512;
        }
      }
      if(face.chimney&&recipe.chimneyFinish){
        face.color=face.kind==='wall'?0xffffff:face.color===LOOK.chimney.mouthColor?CEL.ink:
          face.layer===2.7?recipe.trim:mix(recipe.trim,CEL.shadow,.26);
      }
      else if(face.chimney && recipe.role==='blacksmith' && face.color!==LOOK.chimney.mouthColor)
        face.color=face.kind==='wall'?0xffffff:recipe.body;
      // The untextured look (LOOK.textured=false) draws each face in its base colour.
      face.flat=face.tileCap?mix(recipe.roof,0x2a2229,.12):face.kind==='roof'&&!face.solid?recipe.roof:face.kind==='wall'?(face.chimney&&recipe.role!=='blacksmith'?LOOK.chimney.sides:recipe.body):face.color??recipe.trim;
      face.preserveWalls=recipe.role==='fort'||!!face.chimney;face.eaveHeight=mesh.eaveHeight??mesh.height;face.support=support;face.texture=face.footprintBorder?borderTexture:face.interior||face.wreckMasonry||face.wallTop||face.debris||face.steel?insideTexture:texture;face.x=left;face.y=top;face.projected=face.points.map(()=>({}));state.faces.push(face);}
    return mesh;
    }
  }
  // A wall's sort point against the player: WallPerspective.wallSortPoint
  // (the ONE rule both building paths share) — the baseline's point in the
  // player's screen column at the heading `angle`, else its end lowest on
  // screen. `at` is the player's feet in the overlay's px space.
  function wallSupport(edge,angle,at){
    const WP=typeof WallPerspective!=='undefined'?WallPerspective:global.WallPerspective;
    if(WP&&WP.wallSortPoint)return WP.wallSortPoint(edge.a,edge.b,angle,at);
    const s=Math.sin(angle),c=Math.cos(angle),a=edge.a,b=edge.b;
    const p=s*a.x+c*a.y>=s*b.x+c*b.y?a:b;return {x:p.x,y:p.y};
  }
  // Exterior shells must cover a player behind their near wall, including
  // the front half of the lot. The centroid incorrectly put that player over
  // the roof. Sample the actual footprint in their screen column so concave
  // lots and rotated corners do not use an unrelated farthest vertex.
  function shellSupport(mesh,angle,at){
    const ring=mesh.footprint;
    if(!at||!ring?.length)return mesh.support;
    const s=Math.sin(angle),c=Math.cos(angle),column=c*at.x-s*at.y;
    let best=null,depth=-Infinity;
    for(let i=0;i<ring.length;i++){
      const a=ring[i],b=ring[(i+1)%ring.length],ax=c*a.x-s*a.y,bx=c*b.x-s*b.y;
      if(column<Math.min(ax,bx)-1e-8||column>Math.max(ax,bx)+1e-8)continue;
      const point=wallSupport({a,b},angle,at),d=s*point.x+c*point.y;
      if(d>depth){best=point;depth=d;}
    }
    return best||{x:ring.reduce((v,p)=>v+p.x,0)/ring.length,y:ring.reduce((v,p)=>v+p.y,0)/ring.length};
  }
  function offset(scene,x,y){
    const state=scene._lowpoly;if(!state)return;
    state.offsetX=x;state.offsetY=y;update(scene);
  }
  function update(scene){const state=scene._lowpoly;if(!state)return;
    const visible=state.enabled&&active(scene)&&(scene.depth??0)===0;
    const angle=scene.mapRot||0;
    // The player's feet in the overlay's px space: what every interior wall
    // sorts against (wallSupport).
    const feet=scene.playerScreen?scene.playerScreen():null;
    const at=feet?{x:feet.x-state.offsetX,y:feet.y-state.offsetY}:null;
    // The retained geometry's pan changes even when its projected faces do not.
    for(const mesh of state.buildings){
      const obj=mesh.obj;obj.visible=visible;
      const w=mesh.edge?wallSupport(mesh.edge,angle,at):shellSupport(mesh,angle,at);
      mesh.support.x=w.x;mesh.support.y=w.y;
      mesh.support.depth=Math.sin(angle)*w.x+Math.cos(angle)*w.y;
      obj.setPosition(state.offsetX,state.offsetY);
      obj._huAnchor.x=mesh.support.x+state.offsetX;
      obj._huAnchor.y=mesh.support.y+state.offsetY;
    }
    const changed=state.angle!==angle;state.angle=angle;
    if(changed){
    const c=Math.cos(angle),s=Math.sin(angle);
    const k=LOOK.heightScale;
    for(const face of state.faces){
      const pts=face.points,proj=face.projected;
      // A kept face at this heading (BuildingLowPoly.add's reseat) only moved
      // with its frame: slide what is already projected.
      if(face.projAngle===angle){
        const dx=face.x-face.projX,dy=face.y-face.projY;
        if(dx||dy){
          for(let i=0;i<proj.length;i++){proj[i].x+=dx;proj[i].y+=dy;}
          face.depth+=s*dx+c*dy;face.projX=face.x;face.projY=face.y;
        }
        face.support.depth=s*face.support.x+c*face.support.y;
        continue;
      }
      let depth=0,lift=0;
      // Height projects screen-up, foreshortened like the billboard sprites.
      for(let i=0;i<pts.length;i++){const p=pts[i],v=proj[i];v.x=face.x+p.x-s*p.z*k;v.y=face.y+p.y-c*p.z*k;v.u=p.tu;v.v=p.tv;depth+=s*(face.x+p.x)+c*(face.y+p.y);lift+=p.z;}
      if(!face.sourceArt&&((face.kind==='trim'&&!face.facadeDoor&&!face.rawUV)||face.solid))for(let i=0;i<proj.length;i++){proj[i].u=510/512;proj[i].v=126/512;}
      face.support.depth=s*face.support.x+c*face.support.y;
      face.depth=depth/3+(face.sourceArt?lift/9:0);
      if(!face.sourceArt&&((face.kind==='wall'&&(!face.interior||face.edge!=null))||(face.kind==='trim'&&face.wallDirection))){const a=pts[0],b=pts[1],dx=face.wallDirection?.x??b.x-a.x,dy=face.wallDirection?.y??b.y-a.y,len=Math.hypot(dx,dy)||1;face.light=.76+.23*(c*dx-s*dy)/-len;}
      face.visible=cross(proj[0],proj[1],proj[2])>1e-8;
      face.projAngle=angle;face.projX=face.x;face.projY=face.y;
    }
    for(const mesh of state.buildings){
      // A kept mesh keeps its order and its visible set: every face moved together.
      if(mesh.sortedAngle!==angle){
        mesh.faces.sort((a,b)=>(a.layer??0)-(b.layer??0)||a.depth-b.depth);
        mesh.visibleTriangles=mesh.faces.filter(f=>f.visible).map(f=>f.projected);
        mesh.sortedAngle=angle;
      }
      // What the render pass culls against (offCamera): every projected
      // vertex, hidden faces included, so the box never under-covers.
      let l=Infinity,t=Infinity,r=-Infinity,d=-Infinity;
      for(const f of mesh.faces){const proj=f.projected;for(let i=0;i<proj.length;i++){const p=proj[i];if(p.x<l)l=p.x;if(p.x>r)r=p.x;if(p.y<t)t=p.y;if(p.y>d)d=p.y;}}
      const box=mesh.obj._cull||(mesh.obj._cull={left:0,top:0,right:0,bottom:0});
      box.left=l;box.top=t;box.right=r;box.bottom=d;
      // Standalone art viewers have no shared world sorter.
      if(!scene.worldContainer)mesh.obj.setDepth(mesh.ground?-Infinity:mesh.support.depth);
    }
    if(!scene.worldContainer)scene.buildingWallContainer.sort('depth');
    }
    // Standing buildings that hide the player show its ghost (Render.syncPlayerGhost);
    // the mesh itself stays opaque. Flat wrecks never hide anyone.
    state.coversPlayer=visible&&typeof Render!=='undefined'&&!!Render.buildingCoversPlayer&&state.buildings.some(mesh=>
      mesh.role!=='wreck'&&Render.buildingCoversPlayer(scene,mesh.key,mesh.footprint,
        mesh.visibleTriangles||[],mesh.support,{x:state.offsetX,y:state.offsetY}));
  }
  // Screen points of every smoking chimney mouth (ROLES[role].smoke), in the
  // wall container's space, projected like the faces. render.js puffs there.
  function smokeMouths(scene){
    const state=scene._lowpoly;if(!state||!state.enabled||!active(scene)||(scene.depth??0)!==0)return [];
    const angle=scene.mapRot||0,c=Math.cos(angle),s=Math.sin(angle),k=LOOK.heightScale,out=[];
    for(const mesh of state.buildings)for(const m of mesh.smoke)out.push({x:mesh.x+m.x-s*m.z*k+(state.offsetX||0),y:mesh.y+m.y-c*m.z*k+(state.offsetY||0),alpha:mesh.obj?.alpha??1});
    return out;
  }
  function worldPieces(scene){
    const state=scene._lowpoly;if(!state||!state.enabled||!active(scene)||(scene.depth??0)!==0)return [];
    update(scene);
    const anchor=viewAnchorWorldM(scene);
    return state.buildings.map(mesh=>({sprite:mesh.obj,rank:1,layer:typeof WorldLayers==='undefined'?undefined:(mesh.ground?WorldLayers.GROUND_DECAL:WorldLayers.STANDING_PROP),
      groundY:anchor.y+(mesh.obj._huAnchor.y-scene.viewCenterY)*scene.cellM/CELL_PX}));
  }
  function clear(scene){
    const state=scene._lowpoly;if(!state)return;
    state.enabled=false;state.coversPlayer=false;state.faces=[];state.buildings=[];state.keys.clear();state.kept=state.keeping=null;
    for(const obj of state.pool){obj.visible=false;obj._lowpolyFaces=[];}
  }
  const covers=(scene,o)=>active(scene)&&(scene.depth??0)===0&&scene._lowpoly?.enabled&&!!scene._lowpoly?.keys.has(o.id);
  global.BuildingLowPoly={prepareRogueWreck,authoredGeometry,FORT_HALL,authoredOutline,LOOK,DOOR,streetDoor,edgeDoor,ringEdgeNearest,doorFaces,atlasFaces,ROLES,RESTORED_ROLES,PAINTED_ROOFS,recipeFor,specialGeometry,styleGeometry,interiorGeometry,geometry,triangulate,active,begin,add,update,offset,worldPieces,smokeMouths,clear,covers};
})(window);
