// The last stage: panning blur, glow, then one exposure, tone curve and grade.
import * as THREE from 'three';
import { GLSL } from './noise.js';

// The neutral grade. Each circuit bends it a little (see place.js); the garage keeps it.
const GRADE = { sat: 1.12, con: 1.1, lift: [-0.001, 0, 0.002], gain: [1.03, 1, 0.965] };
export function buildFilm(renderer, { samples = 4, taps = 20 } = {}) {
  const size = new THREE.Vector2(); const opts = { type: THREE.HalfFloatType, generateMipmaps: false };
  const main = new THREE.WebGLRenderTarget(4, 4, { ...opts, samples }); main.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
  const blurred = new THREE.WebGLRenderTarget(4, 4, { ...opts, depthBuffer: false });
  const glow = Array.from({ length: 5 }, () => new THREE.WebGLRenderTarget(4, 4, { ...opts, depthBuffer: false }));
  const vs = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';
  const pass = (uniforms, fragmentShader, extra = {}) => new THREE.ShaderMaterial({ uniforms, vertexShader: vs, fragmentShader, depthTest: false, depthWrite: false, ...extra });
  const T = (v = null) => ({ value: v });
  // Air and contact, read from the depth picture: soft shade where surfaces meet, cloud shadows drifting over the land, sunlit haze.
  const lit = new THREE.WebGLRenderTarget(4, 4, { ...opts, depthBuffer: false });
  const air = pass({ tC: T(main.texture), tD: T(main.depthTexture), uInv: T(new THREE.Matrix4()), uEye: T(new THREE.Vector3()), uSun: T(new THREE.Vector3(0, 1, 0)), uWarm: T(new THREE.Color(1, 0.9, 0.75)), uClear: T(0), uPx: T(new THREE.Vector2()), uZoom: T(1), uTime: T(0), uShade: T(1), uSunAt: T(new THREE.Vector3()) }, `
    varying vec2 vUv; uniform sampler2D tC,tD; uniform mat4 uInv; uniform vec3 uEye,uSun,uWarm,uSunAt; uniform vec2 uPx; uniform float uClear,uZoom,uTime,uShade; ${GLSL}
    vec3 at(vec2 uv){ vec4 w=uInv*vec4(vec3(uv,texture2D(tD,uv).r)*2.-1.,1.); return w.xyz/w.w; }
    float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
    void main(){ vec4 c=texture2D(tC,vUv); float z=texture2D(tD,vUv).r; if(z>=.9999999){ gl_FragColor=c; return; } vec3 P=at(vUv); vec3 V=P-uEye; float d=length(V); V/=d;
      vec3 px=at(vUv+vec2(uPx.x,0.))-P, qx=P-at(vUv-vec2(uPx.x,0.)), py=at(vUv+vec2(0.,uPx.y))-P, qy=P-at(vUv-vec2(0.,uPx.y)); vec3 n=normalize(cross(dot(px,px)<dot(qx,qx)?px:qx, dot(py,py)<dot(qy,qy)?py:qy));
      float R=.85; float rad=R*uZoom/d*.5/uPx.y; float ao=0.; float turn=ign(gl_FragCoord.xy)*6.2831853; if(rad>2.5){ float rp=min(rad,70.); for(int i=0;i<${taps > 10 ? 14 : 7};i++){ float u=(float(i)+.5)/${taps > 10 ? '14.' : '7.'}; float a=turn+float(i)*2.3999632; vec3 q=at(vUv+vec2(cos(a),sin(a))*sqrt(u)*rp*uPx)-P; float l2=dot(q,q); ao+=max(0.,dot(q,n)-.012-.0006*d)/(l2+.06)*smoothstep(R*R*1.6,R*R*.3,l2); } ao*=${taps > 10 ? '.105' : '.21'}*smoothstep(2.5,7.,rad); }
      ao+=(fract(gl_FragCoord.x*.5)>.5?-.5:.5)*dFdx(ao); ao+=(fract(gl_FragCoord.y*.5)>.5?-.5:.5)*dFdy(ao); // sunlight reaches into corners that sky light cannot, so bright pixels take less of this shade
       float sunny=smoothstep(.22,.9,dot(c.rgb,vec3(.21,.72,.07)))*uClear; float shade=1.-clamp(ao*mix(.35,1.,c.a)*mix(1.,.55,sunny),0.,.62)*uShade; c.rgb*=shade;
      if(uClear>0.){ float n2=fb(P.xz*.0021+vec2(uTime*.006,uTime*.002)); float cloud=smoothstep(.57,.70,n2)*uClear; c.rgb*=mix(vec3(1.),vec3(.62,.68,.78),cloud); float toSun=max(dot(V,uSun),0.); float haze=1.-exp(-d*.00042); c.rgb+=uWarm*(pow(toSun,5.)*.42+.03)*haze*uClear;
        // shafts: walk towards the sun and count open sky; trees and stands on the way cut the lit air into beams
        if(uSunAt.z>0.&&toSun>.35){ float open=0.; float j=ign(gl_FragCoord.xy+17.); vec2 way=(uSunAt.xy-vUv); way*=min(1.,.55/max(length(way),1e-3)); for(int i=0;i<${taps > 10 ? 14 : 6};i++){ vec2 q=vUv+way*(float(i)+j)/${taps > 10 ? '14.' : '6.'}; open+=q.x<0.||q.y<0.||q.x>1.||q.y>1.?.5:step(.9999999,texture2D(tD,q).r); } open/=${taps > 10 ? '14.' : '6.'};
          c.rgb+=uWarm*pow(toSun,7.)*open*open*(1.-exp(-d*.011))*.5*uClear*uSunAt.z*mix(.25,1.,c.a); } }
      gl_FragColor=c; }`);
  // Steady picture: each frame is drawn a fraction of a pixel aside and blended into the last one, followed back to where it was.
  const kept = [0, 1].map(() => new THREE.WebGLRenderTarget(4, 4, { ...opts, depthBuffer: false })); let turn = 0; let count = 0; const now = new THREE.Matrix4(); const HAL = [[.5, .333], [.25, .667], [.75, .111], [.125, .444], [.625, .778], [.375, .222], [.875, .556], [.0625, .889]];
  const steady = pass({ tC: T(lit.texture), tH: T(), tD: T(main.depthTexture), uInv: T(new THREE.Matrix4()), uNow: T(now), uPrev: T(new THREE.Matrix4()), uCar: T(new THREE.Matrix4()), uPx: T(new THREE.Vector2()), uFresh: T(1) }, `
    varying vec2 vUv; uniform sampler2D tC,tH,tD; uniform mat4 uInv,uNow,uPrev,uCar; uniform vec2 uPx; uniform float uFresh;
    vec3 t(vec3 c){ return c/(1.+max(c.r,max(c.g,c.b))); } vec3 un(vec3 c){ return c/max(1e-3,1.-max(c.r,max(c.g,c.b))); }
    vec3 old(vec2 uv){ vec2 p=uv/uPx-.5; vec2 i=floor(p)+.5; vec2 f=p-i+.5; vec2 w0=f*(-.5+f*(1.-.5*f)), w1=1.+f*f*(-2.5+1.5*f), w2=f*(.5+f*(2.-1.5*f)), w3=f*f*(-.5+.5*f); vec2 w12=w1+w2; vec2 a=(i-1.)*uPx, b=(i+w2/w12)*uPx, c=(i+2.)*uPx;
      vec4 s=vec4(texture2D(tH,b).rgb,1.)*w12.x*w12.y+vec4(texture2D(tH,vec2(a.x,b.y)).rgb,1.)*w0.x*w12.y+vec4(texture2D(tH,vec2(c.x,b.y)).rgb,1.)*w3.x*w12.y+vec4(texture2D(tH,vec2(b.x,a.y)).rgb,1.)*w12.x*w0.y+vec4(texture2D(tH,vec2(b.x,c.y)).rgb,1.)*w12.x*w3.y; return max(s.rgb/s.a,0.); }
    void main(){ vec4 c=texture2D(tC,vUv); if(uFresh>.5){ gl_FragColor=c; return; } vec2 q=vUv; float z=texture2D(tD,vUv).r; vec3 m=vec3(0.),mm=vec3(0.),lo=vec3(9.),hi=vec3(0.); float near=1.;
      for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++){ vec2 u=vUv+vec2(i,j)*uPx; vec4 g=texture2D(tC,u); near=min(near,g.a); vec3 s=t(g.rgb); m+=s; mm+=s*s; lo=min(lo,s); hi=max(hi,s); if(i*j==0){ float e=texture2D(tD,u).r; if(e<z){ z=e; q=u; } } }
      vec4 w=uInv*vec4(vec3(q,z)*2.-1.,1.); w/=w.w; vec4 a=uNow*w; vec4 b=uPrev*(texture2D(tC,q).a<.5?uCar*w:w); vec2 h=vUv-(a.xy/a.w-b.xy/b.w)*.5; if(h.x<0.||h.y<0.||h.x>1.||h.y>1.){ gl_FragColor=c; return; }
      m/=9.; vec3 sd=sqrt(max(mm/9.-m*m,0.)); vec3 o=clamp(t(old(h)),max(lo,m-2.1*sd),min(hi,m+2.1*sd)); float r=1.-c.a; float k=near<.02?.14:mix(.055,.9,smoothstep(.02,.2,r)); gl_FragColor=vec4(un(mix(o,t(c.rgb),k)),c.a); }`);
  // How far each pixel moved since the last frame: the world by the camera's move, the car by its own.
  const blur = pass({ tC: T(lit.texture), tD: T(main.depthTexture), uInv: T(new THREE.Matrix4()), uPrev: T(new THREE.Matrix4()), uCar: T(new THREE.Matrix4()), uAmount: T(0), uPx: T(new THREE.Vector2()), uFocus: T(1), uOpen: T(0) }, `
    varying vec2 vUv; uniform sampler2D tC,tD; uniform mat4 uInv,uPrev,uCar; uniform float uAmount,uFocus,uOpen; uniform vec2 uPx;
    vec3 move(vec2 uv, float car){ float z=texture2D(tD,uv).r; vec4 w=uInv*vec4(vec3(uv,z)*2.-1.,1.); w/=w.w; if(car>.5) w=uCar*w; vec4 p=uPrev*w; return vec3((uv-(p.xy/p.w*.5+.5))*uAmount,p.w); }
    float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
    void main(){ vec4 c=texture2D(tC,vUv); float car=1.-c.a; vec3 mv=move(vUv,car); vec2 v=mv.xy; float len=length(v/uPx); float soft=car>.5?0.:uOpen/uPx.y*min(1.,mv.z>uFocus?(1.-uFocus/mv.z)*1.25:(uFocus/max(mv.z,.1)-1.)*.3); v*=min(1.,uPx.y*0.+90./max(len,1e-3)); if(len<.6&&soft<.7){ gl_FragColor=vec4(c.rgb,1.); return; } if(len<.6) v=vec2(0.);
      vec3 s=vec3(0.); float n=0.; float j=ign(gl_FragCoord.xy)-.5; vec2 dirp=len<.6?vec2(1.,0.):v/uPx/len; vec2 across=vec2(-dirp.y,dirp.x)*uPx*min(len*.16,uPx.y>0.?.0085/uPx.y:0.)*(car>.5?0.:1.); for(int i=0;i<${taps};i++){ float t=(float(i)+.5+j)/float(${taps})-.5; float an=(float(i)+j)*2.3999632; vec4 q=texture2D(tC,vUv+v*t+across*(fract(float(i)*.618034+j)-.5)+vec2(cos(an),sin(an))*uPx*soft*sqrt((float(i)+.5)/float(${taps}))); float same=car>.5?1.:q.a*q.a*q.a*q.a; s+=min(q.rgb,vec3(12.))*same; n+=same; }
      vec3 b=n>0.?s/n:c.rgb; gl_FragColor=vec4(mix(b,c.rgb,car>.5?smoothstep(6.,0.,len):0.),1.); }`);
  const down = pass({ tC: T(), uPx: T(new THREE.Vector2()), uFirst: T(0) }, `varying vec2 vUv; uniform sampler2D tC; uniform vec2 uPx; uniform float uFirst; vec3 g(vec2 o){ vec3 c=min(texture2D(tC,vUv+o*uPx).rgb,vec3(14.)); if(uFirst>.5){ float l=max(c.r,max(c.g,c.b)); c*=smoothstep(1.05,2.2,l); } return c; } void main(){ gl_FragColor=vec4((g(vec2(-1.,-1.))+g(vec2(1.,-1.))+g(vec2(-1.,1.))+g(vec2(1.,1.)))*.18+g(vec2(0.))*.28,1.); }`);
  const up = pass({ tC: T(), uPx: T(new THREE.Vector2()) }, `varying vec2 vUv; uniform sampler2D tC; uniform vec2 uPx; void main(){ vec3 s=vec3(0.); for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++) s+=texture2D(tC,vUv+vec2(i,j)*uPx).rgb*(i==0?2.:1.)*(j==0?2.:1.); gl_FragColor=vec4(s/16.*.85,1.); }`, { blending: THREE.AdditiveBlending, transparent: true });
  const last = pass({ tC: T(blurred.texture), tG: T(glow[0].texture), uExp: T(1), uSat: T(1.12), uCon: T(1.1), uLift: T(new THREE.Vector3(-0.001, 0, 0.002)), uGain: T(new THREE.Vector3(1.03, 1, 0.965)), uTime: T(0), uGrain: T(0.022), uVig: T(0.24), uFade: T(1), tD: T(main.depthTexture), uSunAt: T(new THREE.Vector3()), uWide: T(1.78) }, `
    varying vec2 vUv; uniform sampler2D tC,tG,tD; uniform vec3 uSunAt; uniform float uWide,uExp,uSat,uCon,uTime,uGrain,uVig,uFade; uniform vec3 uLift,uGain;
    vec3 curve(vec3 x){ x=max(x,0.); return clamp((x*(2.43*x+.03))/(x*(2.43*x+.59)+.14),0.,1.); }
    float h(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
    void main(){ vec3 c=texture2D(tC,vUv).rgb+texture2D(tG,vUv).rgb*.22; vec2 q=vUv-.5;
      if(uSunAt.z>0.){ float see=0.; for(int i=0;i<8;i++){ float a=float(i)*.785; see+=step(.9999999,texture2D(tD,uSunAt.xy+vec2(cos(a),sin(a)*uWide)*.008).r); } see*=uSunAt.z/8.; if(see>0.){ vec2 k=vec2(uWide,1.); float r=length((vUv-uSunAt.xy)*k); c+=vec3(1.,.72,.42)*see*(.55*exp(-r*5.)+.16*exp(-r*1.6)); c+=vec3(1.,.6,.3)*see*.10*exp(-abs(vUv.y-uSunAt.y)*90.)*exp(-abs(vUv.x-uSunAt.x)*3.);
        vec2 ax=.5-uSunAt.xy; for(int i=0;i<4;i++){ float f=float(i); float g=length((vUv-(uSunAt.xy+ax*(1.15+f*.38)))*k); float R=.028+.022*mod(f*2.,3.); c+=(i==1?vec3(.3,.7,.5):i==2?vec3(.9,.5,.25):vec3(.6,.5,.8))*see*.035*smoothstep(R,R*.86,g); } } } c*=uExp*(1.-dot(q,q)*uVig*1.6); 
      float m=max(c.r,max(c.g,c.b)); c=mix(c,vec3(m),smoothstep(1.6,9.,m)*.75); c=curve(c); 
      c=pow(c,vec3(1./2.2)); float l=dot(c,vec3(.2126,.7152,.0722)); c=mix(vec3(l),c,uSat); c=(c-.46)*uCon+.46; c=c*uGain+uLift*(1.-l); c+=(h(gl_FragCoord.xy+fract(uTime)*91.)-.5)*uGrain*(1.-l*.6); gl_FragColor=vec4(c*uFade,1.); }`);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), blur); quad.frustumCulled = false; const scene = new THREE.Scene(); scene.add(quad); const cam = new THREE.Camera();
  const run = (m, to, keep) => { quad.material = m; renderer.setRenderTarget(to); const a = renderer.autoClear; renderer.autoClear = !keep; renderer.render(scene, cam); renderer.autoClear = a; };
  const vp = new THREE.Matrix4(); const prev = new THREE.Matrix4(); const sunAt = new THREE.Vector4(); let fresh = true;
  return {
    settings: last.uniforms, target: main,
    resize() { renderer.getDrawingBufferSize(size); main.setSize(size.x, size.y); blurred.setSize(size.x, size.y); lit.setSize(size.x, size.y); for (const t of kept) t.setSize(size.x, size.y); glow.forEach((g, i) => g.setSize(Math.max(2, size.x >> (i + 1)), Math.max(2, size.y >> (i + 1)))); fresh = true; },
    grade({ sat, con, lift, gain } = {}) { const u = last.uniforms; u.uSat.value = sat ?? GRADE.sat; u.uCon.value = con ?? GRADE.con; u.uLift.value.fromArray(lift ?? GRADE.lift); u.uGain.value.fromArray(gain ?? GRADE.gain); },
    cut() { fresh = true; }, // a new shot must not smear from the old one
    // carMove takes a point on the car now to where it was; shutter is the share of the frame time the film is exposed
    render(world, camera, { carMove = null, shutter = 0.5, weather = null, time = 0, focus = 1, open = 0 } = {}) {
      now.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); if (fresh) { prev.copy(now); count = 0; } const pe = camera.projectionMatrix.elements; const [e8, e9] = [pe[8], pe[9]]; const [jx, jy] = HAL[count++ % 8]; if (!fresh) { pe[8] += (jx * 2 - 1) / size.x; pe[9] += (jy * 2 - 1) / size.y; }
      renderer.setRenderTarget(main); renderer.clear(); renderer.render(world, camera);
      vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); pe[8] = e8; pe[9] = e9;
      // where the sun is in the picture; z falls to 0 as it leaves the frame, so beams fade out and never switch off
      const at = last.uniforms.uSunAt.value; const shaft = air.uniforms.uSunAt.value; at.z = shaft.z = 0; if (weather?.clear) { sunAt.set(weather.sun.x, weather.sun.y, weather.sun.z, 0).applyMatrix4(now); if (sunAt.w > 0) { const [sx, sy] = [sunAt.x / sunAt.w, sunAt.y / sunAt.w]; const out = Math.max(Math.abs(sx), Math.abs(sy)); at.set(sx * 0.5 + 0.5, sy * 0.5 + 0.5, out < 1.02 ? 1 : 0); shaft.set(at.x, at.y, Math.max(0, Math.min(1, (1.5 - out) / 0.5))); } }
      const w = air.uniforms; w.uInv.value.copy(vp).invert(); w.uEye.value.copy(camera.position); w.uPx.value.set(1 / size.x, 1 / size.y); w.uZoom.value = camera.projectionMatrix.elements[5]; w.uTime.value = time; w.uClear.value = weather?.clear ?? 0; if (weather) { w.uSun.value.copy(weather.sun); w.uWarm.value.copy(weather.warm); } run(air, lit); const d = steady.uniforms; d.uInv.value.copy(vp).invert(); d.uPrev.value.copy(prev); if (carMove) d.uCar.value.copy(carMove); else d.uCar.value.identity(); d.uPx.value.set(1 / size.x, 1 / size.y); d.uFresh.value = fresh ? 1 : 0; d.tH.value = kept[turn].texture; turn ^= 1; run(steady, kept[turn]); const u = blur.uniforms; u.tC.value = kept[turn].texture; u.uFocus.value = focus; u.uOpen.value = open;
      last.uniforms.uWide.value = size.x / size.y; u.uInv.value.copy(vp).invert(); u.uPrev.value.copy(prev); if (carMove) u.uCar.value.copy(carMove); else u.uCar.value.identity(); u.uAmount.value = fresh ? 0 : shutter; u.uPx.value.set(1 / size.x, 1 / size.y); run(blur, blurred); prev.copy(now); fresh = false;
      let src = blurred; glow.forEach((g, i) => { down.uniforms.tC.value = src.texture; down.uniforms.uPx.value.set(1 / src.width, 1 / src.height); down.uniforms.uFirst.value = i ? 0 : 1; run(down, g); src = g; });
      for (let i = glow.length - 1; i > 0; i--) { up.uniforms.tC.value = glow[i].texture; up.uniforms.uPx.value.set(1 / glow[i].width, 1 / glow[i].height); run(up, glow[i - 1], true); }
      run(last, null);
    },
    dispose() { main.depthTexture.dispose(); for (const t of [main, lit, blurred, ...kept, ...glow]) t.dispose(); for (const m of [air, steady, blur, down, up, last]) m.dispose(); },
  };
}
// marks car pixels (alpha 0) so the blur can treat them apart from the world
export function markCar(root) { root.traverse((o) => { if (!o.isMesh) return; const m = o.material; if (m.userData.marked) return; m.userData.marked = true; const before = m.onBeforeCompile; const key = m.customProgramCacheKey?.() ?? ''; m.onBeforeCompile = (s, r) => { before?.call(m, s, r); s.fragmentShader = s.fragmentShader.replace(/}\s*$/, 'gl_FragColor.a = 0.;\n}'); }; m.customProgramCacheKey = () => `${key}car${m.type}${before ? before.toString().length : 0}`; m.blending = THREE.NoBlending; }); }
