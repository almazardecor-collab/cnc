/* Simulation 3D d'usinage — Visionneuse CNC ALMAZAR
   Repère machine : X largeur, Y longueur, Z haut (Z0 = dessus de la pièce)
   Repère three.js : x = X, y = Z, z = -Y */
window.Sim3D=(function(){
  const M={ok:false};
  let R,scene,cam,ctl,canvas,raf=0,visible=false;
  let G=null;            // groupe de la scène courante
  let H=null;            // carte de profondeur
  let mach=null;         // pièces de la machine
  let path=null;         // lignes de trajet
  let key='',view='iso',follow=false,showMachine=true,showPath=false;
  let carve={i:0,f:0,t:0};let touched=false;
  let lastTool=null;

  function init(cv){
    try{
      canvas=cv;
      R=new THREE.WebGLRenderer({canvas,antialias:true});
      R.setPixelRatio(Math.min(window.devicePixelRatio||1,2));
      scene=new THREE.Scene();
      cam=new THREE.PerspectiveCamera(38,1,1,60000);
      ctl=new THREE.OrbitControls(cam,canvas);
      ctl.enableDamping=false;ctl.screenSpacePanning=true;ctl.rotateSpeed=0.8;ctl.zoomSpeed=1.1;
      ctl.maxPolarAngle=Math.PI*0.495;
      ctl.addEventListener('start',()=>{follow=false;touched=true;mark()});
      ctl.addEventListener('change',req);
      scene.add(new THREE.HemisphereLight(0xffffff,0x80868a,0.95));
      const dl=new THREE.DirectionalLight(0xffffff,0.65);dl.position.set(-0.5,1,0.7);scene.add(dl);
      new ResizeObserver(()=>{size();if(M.box&&!follow&&!touched)setView(view,true);req()}).observe(cv);
      M.ok=true;
    }catch(e){M.ok=false}
  }
  function size(){if(!R)return;const r=canvas.getBoundingClientRect();if(!r.width)return;R.setSize(r.width,r.height,false);cam.aspect=r.width/r.height;cam.updateProjectionMatrix()}
  function req(){if(!visible||raf)return;raf=requestAnimationFrame(()=>{raf=0;render()})}
  function render(){if(!R)return;
    const dark=document.documentElement.dataset.theme==='dark'||(document.documentElement.dataset.theme!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches);
    scene.background=new THREE.Color(dark?0x1a2024:0xdfe4e1);
    R.render(scene,cam)}
  function mark(){const b=document.querySelectorAll('#views button');b.forEach(x=>x.classList.toggle('on',x.dataset.v===(follow?'suivre':view)||(x.dataset.v==='machine'&&showMachine)))}

  /* ---------- construction de la scène ---------- */
  function build(S,cfg,showPan){
    if(G){scene.remove(G);G.traverse(o=>{o.geometry&&o.geometry.dispose();if(o.material){[].concat(o.material).forEach(m=>{m.uniforms&&m.uniforms.hm&&m.uniforms.hm.value.dispose();m.dispose()})}})}
    G=new THREE.Group();scene.add(G);
    const ep=Math.max(1,+cfg.ep||15),tool=Math.max(0.5,+cfg.tool||4);
    // brut : plaque entière ou zone du programme
    let x0,y0,x1,y1;const [pw,ph]=cfg.pan==='0'?[0,0]:cfg.pan.split('x').map(Number);
    if(showPan&&pw){x0=-pw/2;x1=pw/2;y0=-ph/2;y1=ph/2}
    else{x0=y0=1e9;x1=y1=-1e9;
      for(const s of S.segs){if(s.r||Math.min(s.a[2],s.b[2])>=0)continue;for(const p of[s.a,s.b]){x0=Math.min(x0,p[0]);y0=Math.min(y0,p[1]);x1=Math.max(x1,p[0]);y1=Math.max(y1,p[1])}}
      if(x0>x1){x0=-100;y0=-100;x1=100;y1=100}
      const m=Math.max(15,tool*3,0.06*Math.max(x1-x0,y1-y0));x0-=m;y0-=m;x1+=m;y1+=m}
    const sw=x1-x0,sh=y1-y0;
    // carte de profondeur
    const res=Math.max(0.35,Math.max(sw,sh)/2048,Math.sqrt(sw*sh/1.6e6));
    const nx=Math.max(2,Math.ceil(sw/res)),ny=Math.max(2,Math.ceil(sh/res));
    const D=ep+2;
    const data=new Uint8Array(nx*ny);
    const fmt=R.capabilities.isWebGL2?THREE.RedFormat:THREE.LuminanceFormat;
    const tex=new THREE.DataTexture(data,nx,ny,fmt,THREE.UnsignedByteType);
    tex.minFilter=tex.magFilter=THREE.LinearFilter;tex.generateMipmaps=false;tex.unpackAlignment=1;tex.needsUpdate=true;
    const r=tool/2,disc=[];const rc=Math.ceil(r/res);
    for(let j=-rc;j<=rc;j++)for(let i=-rc;i<=rc;i++)if(Math.hypot(i*res,j*res)<=r+res*0.35)disc.push([i,j]);
    if(!disc.length)disc.push([0,0]);
    H={data,tex,nx,ny,res,x0,y0,D,ep,disc,dirty:false};
    // dessus usiné (déplacement + ombrage par la carte)
    const k=Math.min(1,Math.sqrt(260000/(nx*ny)));
    const geo=new THREE.PlaneGeometry(sw,sh,Math.max(1,Math.round(nx*k)),Math.max(1,Math.round(ny*k)));
    const mat=new THREE.ShaderMaterial({
      uniforms:{hm:{value:tex},D:{value:D},ep:{value:ep},res:{value:res},px:{value:new THREE.Vector2(1/nx,1/ny)}},
      vertexShader:`uniform sampler2D hm;uniform float D;uniform float ep;varying vec2 vUv;varying float vD;
        void main(){vUv=uv;float d=texture2D(hm,uv).r*D;vD=d;vec3 p=position;p.z-=min(d,ep+0.5);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);}`,
      fragmentShader:`precision highp float;uniform sampler2D hm;uniform float D;uniform float ep;uniform float res;uniform vec2 px;varying vec2 vUv;
        void main(){float d=texture2D(hm,vUv).r*D;if(d>=ep-0.08)discard;
        float dx=(texture2D(hm,vUv+vec2(px.x,0.)).r-texture2D(hm,vUv-vec2(px.x,0.)).r)*D/(2.*res);
        float dy=(texture2D(hm,vUv+vec2(0.,px.y)).r-texture2D(hm,vUv-vec2(0.,px.y)).r)*D/(2.*res);
        vec3 n=normalize(vec3(dx,dy,1.));vec3 nw=vec3(n.x,n.z,-n.y);
        float diff=max(dot(nw,normalize(vec3(-0.45,1.0,0.6))),0.);
        float g=0.035*sin(vUv.y*900.+sin(vUv.x*37.)*3.)+0.02*sin(vUv.y*2300.);
        vec3 top=vec3(.86,.74,.56)+g, cut=vec3(.64,.47,.30);
        float t=smoothstep(0.03,0.6,d);vec3 base=mix(top,cut,t)*(1.-0.28*clamp(d/ep,0.,1.));
        gl_FragColor=vec4(base*(0.40+0.66*diff),1.);}`
    });
    const top=new THREE.Mesh(geo,mat);top.rotation.x=-Math.PI/2;top.position.set(x0+sw/2,0,-(y0+sh/2));G.add(top);
    // chants
    const side=new THREE.MeshLambertMaterial({color:0xc9a77a}),none=new THREE.MeshBasicMaterial({visible:false});
    const box=new THREE.Mesh(new THREE.BoxGeometry(sw,ep,sh),[side,side,none,none,side,side]);
    box.position.set(x0+sw/2,-ep/2-0.02,-(y0+sh/2));G.add(box);
    // table de la machine (lattes)
    const bw=sw+Math.max(200,sw*0.25),bh=sh+Math.max(200,sh*0.2),cx=x0+sw/2,cz=-(y0+sh/2);
    const base=new THREE.Mesh(new THREE.BoxGeometry(bw,30,bh),new THREE.MeshLambertMaterial({color:0x6f777c}));
    base.position.set(cx,-ep-45,cz);G.add(base);
    const slatW=Math.max(20,bw/40),nS=Math.floor(bw/(slatW*2.2));
    const slatM=new THREE.MeshLambertMaterial({color:0x9aa2a6});
    for(let i=0;i<nS;i++){const s=new THREE.Mesh(new THREE.BoxGeometry(slatW,30,bh),slatM);s.position.set(cx-bw/2+slatW*1.1+i*(bw-slatW*2.2)/Math.max(1,nS-1),-ep-15,cz);G.add(s)}
    // machine
    const L=Math.max(sw,sh);const sc=Math.max(0.35,Math.min(3,L/900));
    mach=new THREE.Group();G.add(mach);
    const blue=new THREE.MeshLambertMaterial({color:0x1f5f8b}),alu=new THREE.MeshLambertMaterial({color:0xd5dadd}),dk=new THREE.MeshLambertMaterial({color:0x33393d});
    const gH=180*sc;
    const beam=new THREE.Mesh(new THREE.BoxGeometry(bw+60*sc,70*sc,90*sc),blue);beam.position.y=gH;
    const up1=new THREE.Mesh(new THREE.BoxGeometry(40*sc,gH+ep+40,90*sc),blue);up1.position.set(-(bw/2+30*sc),(gH-ep-40)/2,0);
    const up2=up1.clone();up2.position.x=bw/2+30*sc;
    const gantry=new THREE.Group();gantry.add(beam,up1,up2);gantry.position.x=cx;
    const carriage=new THREE.Group();
    const plate=new THREE.Mesh(new THREE.BoxGeometry(110*sc,150*sc,25*sc),alu);plate.position.set(0,gH,58*sc);
    carriage.add(plate);
    const spindle=new THREE.Group();
    const body=new THREE.Mesh(new THREE.CylinderGeometry(34*sc,34*sc,170*sc,28),alu);body.position.y=40*sc+85*sc;
    const cap=new THREE.Mesh(new THREE.CylinderGeometry(30*sc,34*sc,18*sc,28),dk);cap.position.y=40*sc+170*sc+9*sc;
    const nut=new THREE.Mesh(new THREE.CylinderGeometry(14*sc,20*sc,22*sc,20),dk);nut.position.y=40*sc-11*sc+22*sc*0.5-11*sc+22*sc;
    const bitL=Math.max(25,40*sc);
    const bit=new THREE.Mesh(new THREE.CylinderGeometry(tool/2,tool/2,bitL,16),new THREE.MeshLambertMaterial({color:0xb8bfc4}));bit.position.y=bitL/2;
    nut.position.y=bitL+11*sc;body.position.y=bitL+22*sc+85*sc;cap.position.y=bitL+22*sc+170*sc+9*sc;
    spindle.add(body,cap,nut,bit);spindle.position.z=58*sc+25*sc+34*sc;
    carriage.add(spindle);
    const yG=new THREE.Group();yG.add(gantry,carriage);
    mach.add(yG);
    mach.userData={yG,carriage,spindle,gantry,sc,cx,plateZ:58*sc};
    mach.visible=showMachine;
    // marqueur rouge au bout de l'outil (toujours visible)
    const tip=new THREE.Mesh(new THREE.SphereGeometry(Math.max(tool*0.6,L/400),14,10),new THREE.MeshBasicMaterial({color:0xc0392b,depthTest:false,transparent:true,opacity:0.85}));
    tip.renderOrder=10;G.add(tip);mach.userData.tip=tip;
    // trajets
    const pos=[],col=[];
    for(const s of S.segs){if(s.r&&!showPath)continue;pos.push(s.a[0],s.a[2]+0.3,-s.a[1],s.b[0],s.b[2]+0.3,-s.b[1]);const c=s.r?[0.85,0.51,0.17]:Math.min(s.a[2],s.b[2])<0?[0.12,0.37,0.55]:[0.55,0.6,0.62];col.push(...c,...c)}
    const pg=new THREE.BufferGeometry();pg.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));pg.setAttribute('color',new THREE.Float32BufferAttribute(col,3));
    path=new THREE.LineSegments(pg,new THREE.LineBasicMaterial({vertexColors:true,transparent:true,opacity:0.6,depthTest:false}));path.renderOrder=5;path.visible=showPath;G.add(path);
    M.box={cx,cz,sw,sh,ep,L};
    carve={i:0,f:0,t:-1};
    setView(view,true);
  }

  /* ---------- enlèvement de matière ---------- */
  function stamp(a,b){
    const {res,x0,y0,nx,ny,data,D,disc}=H;
    const dx=b[0]-a[0],dy=b[1]-a[1],L=Math.hypot(dx,dy);
    const n=Math.max(1,Math.ceil(L/(res*0.5)));
    let any=false;
    for(let s=0;s<=n;s++){const t=s/n;const z=a[2]+(b[2]-a[2])*t;if(z>=0)continue;
      const gx=Math.round((a[0]+dx*t-x0)/res),gy=Math.round((a[1]+dy*t-y0)/res);
      const c=Math.min(255,Math.round(-z/D*255));
      for(const o of disc){const ix=gx+o[0],iy=gy+o[1];if(ix<0||iy<0||ix>=nx||iy>=ny)continue;const q=iy*nx+ix;if(data[q]<c){data[q]=c;any=true}}}
    if(any)H.dirty=true;
  }
  const lerp=(a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t];
  function carveTo(S,k){
    if(S.t<carve.t){H.data.fill(0);H.dirty=true;carve={i:0,f:0,t:0}}
    const segs=S.segs;let i=carve.i,f=carve.f;
    while(i<k.i&&i<segs.length){const s=segs[i];stamp(f>0?lerp(s.a,s.b,f):s.a,s.b);i++;f=0}
    if(k.i<segs.length&&k.f>f){const s=segs[k.i];stamp(lerp(s.a,s.b,f),lerp(s.a,s.b,k.f));f=k.f;i=k.i}
    carve={i,f,t:S.t};
    if(H.dirty){H.tex.needsUpdate=true;H.dirty=false}
  }

  /* ---------- vues ---------- */
  function setView(v,quiet){
    if(!M.box)return;const {cx,cz,ep,L}=M.box;
    if(v==='suivre'){follow=true;mark();req();return}
    follow=false;view=v;if(!quiet)touched=false;const c=new THREE.Vector3(cx,-ep/2,cz);
    const {sw,sh}=M.box;const tf=Math.tan(cam.fov*Math.PI/360),asp=Math.max(0.3,cam.aspect||1);
    const fitD=(w,h)=>1.12*Math.max(h/(2*tf),w/(2*tf*asp));
    let dir;
    if(v==='iso'){dir=new THREE.Vector3(0.5,0.75,0.9).normalize();cam.position.copy(c).addScaledVector(dir,1.05*fitD(Math.max(sw,sh)*0.95,Math.max(sw,sh)*0.85))}
    else if(v==='face'){dir=new THREE.Vector3(0,0.35,1).normalize();cam.position.copy(c).addScaledVector(dir,fitD(sw,sh*0.6+ep))}
    else if(v==='dessus'){cam.position.set(cx,fitD(sw,sh),cz+0.001)}
    ctl.target.copy(c);ctl.update();mark();if(!quiet)req();
  }
  function zoom(f){const d=cam.position.clone().sub(ctl.target);d.multiplyScalar(1/f);cam.position.copy(ctl.target).add(d);follow=false;mark();ctl.update();req()}

  /* ---------- mise à jour à chaque image ---------- */
  M.update=function(S,cfg,k,pos,opt){
    if(!M.ok||!S.segs.length)return;
    const nk=S.name+'|'+S.segs.length+'|'+cfg.ep+'|'+cfg.tool+'|'+cfg.pan+'|'+opt.showPan+'|'+showPath;
    if(nk!==key){key=nk;build(S,cfg,opt.showPan)}
    carveTo(S,k);
    const u=mach.userData,tx=pos[0],ty=pos[1],tz=pos[2];
    u.yG.position.z=-ty-u.spindle.position.z;u.carriage.position.x=tx;u.spindle.position.y=tz;
    // le portique bouge en Y, le chariot en X, la broche en Z
    u.gantry.position.x=u.cx;u.gantry.position.z=0;
    u.tip.position.set(tx,tz,-ty);
    if(follow){const L=M.box.L;const d=Math.max(60,L*0.12);const t=new THREE.Vector3(tx,tz,-ty);
      cam.position.set(tx+d*0.6,tz+d*0.9,-ty+d*1.1);ctl.target.copy(t);ctl.update()}
    req();
  };
  M.init=init;M._H=()=>H;M._carve=()=>carve;M.setView=setView;M.zoom=zoom;
  M.show=v=>{visible=v;if(v){size();req()}};
  M.toggleMachine=()=>{showMachine=!showMachine;if(mach)mach.visible=showMachine;mark();req();return showMachine};
  M.togglePath=()=>{showPath=!showPath;key='';return showPath};
  M.reset=()=>{key=''};
  return M;
})();
