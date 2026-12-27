// The sky is painted once into a panorama. It is the backdrop, the reflections and the colour distance fades to.
import * as THREE from 'three';
import { GLSL } from './noise.js';

export function buildSky(renderer, place, rain) {
  const [az, el] = place.sun.map((d) => (d * Math.PI) / 180);
  const sun = new THREE.Vector3(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
  const over = (place.sand ? [0, 0.42, 0.85] : [0, 0.75, 1])[rain]; const grey = new THREE.Color([0, 0xa9b2bb, 0x7f8890][rain]); const storm = place.sand && rain;
  const top = new THREE.Color(place.top).lerp(grey, over * 0.92); const low = new THREE.Color(place.low).lerp(grey, over * 0.9); if (storm) { top.set([0, 0x35425f, 0x3d4553][rain]); low.set([0, 0xd9a684, 0x948378][rain]); }
  const mat = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: { uSun: { value: sun }, uTop: { value: top }, uLow: { value: low }, uCloud: { value: Math.min(1, place.cloud + over * 0.55) }, uOver: { value: over }, uGold: { value: place.sand ? rain + 1 : 0 }, uKeep: { value: 1 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `varying vec2 vUv; uniform vec3 uSun, uTop, uLow; uniform float uCloud, uOver, uKeep, uGold; ${GLSL}
      float cover(vec2 p){ float n = fb(p*.55+vec2(3.1,7.7)); float d = fb(p*1.7+n*1.3); return smoothstep(1.-uCloud*.86, 1.12-uCloud*.5, n*.72+d*.42); }
      void main(){
        float ph = (vUv.x-.5)*6.2831853, th = (vUv.y-.5)*3.14159265; vec3 d = vec3(cos(ph)*cos(th), sin(th), sin(ph)*cos(th));
        float up = max(d.y, 0.); vec3 c = mix(uLow, uTop, pow(smoothstep(0., .85, up), .55));
        float s = max(dot(d, uSun), 0.); float clear = 1.-uOver;
        c += clear*(vec3(1.,.62,.30)*pow(s, 3.)*.30*exp(-up*4.)*smoothstep(.55,.2,uSun.y) + vec3(1.,.86,.62)*pow(s, 7.)*.16*(1.-up*.5) + vec3(1.,.93,.8)*pow(s, 90.)*.5);
        if(d.y > .012){ vec2 p = d.xz/(d.y+.11)*1.15; float k = cover(p); 
          float lit = clamp(k - cover(p + uSun.xz*.16/(uSun.y+.3)), -.6, .6); 
          vec3 white = mix(vec3(1.02,1.,.97), vec3(.62,.66,.70), uOver*.75); vec3 shade = mix(vec3(.62,.68,.77), vec3(.36,.39,.43), uOver);
          vec3 cl = mix(shade, white, clamp(.62+lit*1.5 - k*.22, 0., 1.)) + clear*pow(s,12.)*.35; 
          if(uGold>.5){ float toward=smoothstep(-.35,.95,dot(d,uSun)); vec3 warm2=vec3(1.24,.82,.56), cold=uGold>2.5?vec3(.62,.59,.60):uGold>1.5?vec3(.40,.45,.60):vec3(.86,.78,.90); if(uGold>2.5) warm2=vec3(1.05,.90,.76); cl*=mix(cold,warm2,toward*(1.-.45*smoothstep(.1,.7,d.y))); } c = mix(c, cl, k*smoothstep(.012,.13,d.y)*.94); }
        c += clear*vec3(70.,64.,54.)*smoothstep(.99985,.99996,s);
        if(d.y < 0.) c = mix(uLow, uLow*.52, smoothstep(0., -.12, d.y));
        if(uKeep<1.){ c = min(c, vec3(4.)); c = mix(vec3(dot(c,vec3(.3,.6,.1)))*vec3(1.03,1.,.96), c, uKeep); } gl_FragColor = vec4(c, 1.); }`,
  });
  const target = new THREE.WebGLRenderTarget(2048, 1024, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  target.texture.mapping = THREE.EquirectangularReflectionMapping; target.texture.wrapS = THREE.RepeatWrapping;
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat); quad.frustumCulled = false; const s = new THREE.Scene(); s.add(quad);
  renderer.setRenderTarget(target); renderer.render(s, new THREE.Camera()); renderer.setRenderTarget(null);
  mat.uniforms.uKeep.value = 0.38; const soft = new THREE.WebGLRenderTarget(512, 256, { type: THREE.HalfFloatType, depthBuffer: false }); soft.texture.mapping = THREE.EquirectangularReflectionMapping; renderer.setRenderTarget(soft); renderer.render(s, new THREE.Camera()); renderer.setRenderTarget(null); const pm = new THREE.PMREMGenerator(renderer); const env = pm.fromEquirectangular(soft.texture); pm.dispose(); soft.dispose(); mat.dispose();
  return { sun, texture: target.texture, env: env.texture, horizon: low, dispose() { target.dispose(); env.dispose(); } };
}
