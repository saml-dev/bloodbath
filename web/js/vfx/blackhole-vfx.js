import { beginPlasma, endPlasma, plasmaProgram, seed } from './plasma-batch.js?v=73';

// Camera-local ray/sphere intersection, tilted disk and two lensed images of
// its far side. The small projected bounding quad avoids a full-screen pass.
const vertex = `#version 300 es
precision highp float;
uniform mat4 vp;
uniform vec3 eye, center, right;
uniform float radius, clock;
out vec2 plane;
flat out float distanceToEye, tilt;
void main() {
  vec3 toEye = eye-center;
  float dEye = length(toEye);
  vec3 n = dEye > .0001 ? toEye/dEye : vec3(0.,0.,1.);
  vec3 cr = cross(n,right);
  vec3 y = dot(cr,cr) > .000001 ? normalize(cr) : vec3(0.,1.,0.);
  vec3 x = cross(y,n);
  // Project a precessing world-space disk normal into the local ray frame.
  // Keep some rim visible even at the most extreme orbital camera pitch.
  vec3 axis = normalize(vec3(-.55+.09*cos(clock),1.,-.29+.06*sin(clock)));
  float roll = atan(-dot(axis,x),dot(axis,y)+.0001);
  tilt = .13 + .50*abs(dot(axis,n));
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID / 2)*2.-1.;
  plane = corner*vec2(4.45,3.1);
  vec2 p = mat2(cos(roll),sin(roll),-sin(roll),cos(roll))*plane;
  distanceToEye = dEye/max(.0001,radius);
  gl_Position = vp*vec4(center+radius*(x*p.x+y*p.y),1.);
}`;

const fragment = `#version 300 es
precision highp float;
in vec2 plane;
flat in float distanceToEye, tilt;
uniform float clock, heat, pinch, overdrive;
out vec4 frag;

float gauss(float v) { return exp2(-v*v); }
float hash(vec2 p) {
  vec3 h = fract(p.xyx * vec3(.1031,.103,.0973));
  h += dot(h,h.yzx+33.33);
  return fract((h.x+h.y)*h.z);
}
float noise(vec2 p) {
  vec2 f = fract(p);
  f = f*f*(3.-2.*f);
  vec2 i = floor(p);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
             mix(hash(i+vec2(0,1)),hash(i+1.),f.x), f.y);
}
vec4 disk(float r, float phi, float doppler, float visibility, vec3 cool, vec3 hot) {
  if (r > 4.15 || visibility < .001) return vec4(0.);
  float spin = phi + clock*(1.6+3.9/(r+.55)) + 1.8*r;
  // Sample on circles to make the azimuth continuous across atan's seam.
  vec2 d = vec2(cos(spin),sin(spin));
  float warp = .08*noise(d*3.+r*2.) + .033*sin(3.*spin+r);
  float s = r + warp;
  float cloud = noise(d*3.2+s*6.)*.64 + noise(d*7.3+s*24.)*.36;
  float thread = .5+.5*sin(36.*s+2.*sin(spin*4.)+cloud*3.);
  float hotLine = gauss((s-1.315)*12.)+.53*gauss((s-1.53)*26.);
  float density = smoothstep(1.08,1.32,s)*(1.-smoothstep(1.62,3.98,s));
  float k = (.33+cloud*.8+.27*thread*thread+hotLine*.6)*(1.01+.30*doppler);
  vec3 col = mix(cool*.44, hot, smoothstep(.53,1.42,k));
  col += hotLine*vec3(1.,.85,.61) + pow(max(0.,k-.77),2.)*.83;
  float alpha = visibility*density*min(1.,.43+k*.77);
  return vec4(col*alpha,alpha);
}

void main() {
  float dist = max(1.001,distanceToEye);
  float r = length(plane);
  float b = r*dist*inversesqrt(dist*dist+r*r);
  float aa = clamp(fwidth(b),.005,.08);
  float horizon = 1.-smoothstep(1.-aa,1.+aa,b);
  // Cosine of incidence at the first hit of the ray on the sphere.
  float mu = sqrt(max(0.,1.-b*b));
  float fresnel = pow(1.-mu,3.);
  vec3 cool = mix(vec3(.38,.045,.98),vec3(1.,.045,.012),heat);
  vec3 hot = mix(vec3(1.,.14,.49),vec3(1.,.56,.035),heat);
  hot = mix(hot, vec3(1.,.89,.28),overdrive);
  float phi = atan(plane.y,plane.x+.00001);
  float boost = cos(phi);
  vec2 diskUV = vec2(plane.x, plane.y/tilt);
  float diskRadius = length(diskUV) / max(.05,1.-diskUV.y*sqrt(1.-tilt*tilt)/dist);
  float rim = gauss((b-1.025)/(aa+.024));
  float glow = gauss((b-1.04)*3.);
  vec3 tint = mix(cool,hot,.48+.42*boost);
  vec3 dark = vec3(.007,.002,.021) + cool*fresnel*.47;
  float shade = (1.-smoothstep(1.,2.48,r))*.78;
  vec4 base = vec4(mix(cool*.10*shade,dark,horizon),mix(shade,1.,horizon));
  // The crescent above the shadow and a compressed counter-image below it.
  float behind = smoothstep(-.1,.26,sin(phi));
  float bend = mix(10.,3.55,behind);
  float arcR = 1.17+(b-1.)*bend;
  vec4 arc = disk(arcR,phi,boost, (1.-horizon)*(.52+.48*behind),cool,hot);
  base = base*(1.-arc.a)+arc;
  base.rgb += tint*glow*(1.-horizon)*.66;
  base.rgb += (tint+.72)*rim + tint*.59*gauss((b-1.14)/(.014+aa));
  base.a = max(base.a,rim);
  // Foreground plasma crosses the shadow, background plasma vanishes behind it.
  float front = 1.-smoothstep(-.13,.08,plane.y);
  vec4 band = disk(diskRadius,atan(diskUV.y,diskUV.x+.00001),boost,
                   mix(1.-horizon,1.,front),cool,hot);
  base = base*(1.-band.a)+band;
  float haze = gauss(plane.y*2.7)*(1.-smoothstep(1.3,4.42,abs(plane.x)));
  base.rgb += haze*tint*(.48+.32*boost)*(1.-horizon);
  base.rgb += (tint+.38)*gauss((abs(plane.x)-1.25)*1.55)*gauss(plane.y*28.)*(1.-horizon);
  base.rgb += pinch*pinch*(tint+1.)*gauss(r*.65);
  frag = base * (1.-smoothstep(4.,4.45,abs(plane.x))) * (1.-smoothstep(2.65,3.1,abs(plane.y)));
}`;

const VIOLET = [.55,.14,1], PINK = [1,.09,.37], ICE = [.64,.62,1];
const SUN = [1,.49,.045], GOLD = [1,.84,.18], FIRE = [1,.085,.018];
const DARK = [.046,.006,.13];
const clamp = x => Math.min(1, Math.max(0,x));

export function createBlackHoleVfx(gl, fx) {
  const { program, u } = plasmaProgram(gl, vertex, fragment);
  let active = null, collapse = null, shake = 0, flash = 0;

  function open({ wx, wy, wz }, plasma) {
    active = { x: wx, y: wy + 4.2, targetY: wy + 4.2, z: wz, age: 0, phase: 0, plasma, heat: +plasma, surge: 0 };
    shake = .63;
  }

  function feed() {
    if (!active) return;
    active.plasma = true;
    active.surge = 1;
    shake = .77;
  }

  function implode(lens) {
    if (!active) return;
    collapse = { ...active, lens, elapsed: 0, delay: lens ? .128 : .088 };
    active = null;
  }

  function update(dt) {
    shake *= Math.exp(-dt*10);
    flash *= Math.exp(-dt*15);
    if (active) {
      active.age += dt;
      active.y += (active.targetY-active.y)*(1-Math.exp(-dt*10));
      active.phase += dt*(1 + active.heat*.56 + active.surge);
      active.surge = Math.max(0,active.surge - dt*1.9);
      if (active.plasma) active.heat = Math.min(1,active.heat + dt*6.8);
    }
    if (collapse) {
      const c = collapse;
      c.phase += dt*3.7;
      if (c.elapsed < c.delay && c.elapsed+dt >= c.delay) {
        shake = c.lens ? 1.48 : c.plasma ? 1.25 : 1.02;
        flash = c.lens ? .54 : .23;
      }
      c.elapsed += dt;
      if (c.elapsed > 1.46) collapse = null;
    }
  }

  function horizon(matrices, h, radius, pinch) {
    beginPlasma(gl, program);
    gl.uniformMatrix4fv(u.vp,false,matrices.viewProj);
    gl.uniform3fv(u.eye,matrices.eye);
    gl.uniform3fv(u.right,matrices.right);
    gl.uniform3f(u.center,h.x,h.y,h.z);
    gl.uniform1f(u.radius,radius);
    gl.uniform1f(u.clock,h.phase);
    gl.uniform1f(u.heat,h.lens ? 1 : h.heat);
    gl.uniform1f(u.pinch,pinch);
    gl.uniform1f(u.overdrive,h.lens ? 1 : 0);
    gl.bindVertexArray(null);
    gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
    endPlasma(gl);
  }

  function renderIntake(h, scale) {
    const { x,y,z,phase,plasma,surge } = h;
    const tint = plasma ? SUN : VIOLET;
    fx.mist(x,y-1.3,z,16,12,DARK,1.35*scale);
    fx.mist(x,y-2,z,12,8,tint,.39*scale);
    if (surge > 0) fx.ring(x,y,z,2.8+14*surge,1.38,GOLD,1-surge*.55);
    for (let i=0; i<165; i++) {
      const f = (phase*(.54+seed(i+360)*.45) + seed(i+1100))%1;
      const a = i*2.39996 - phase*.84;
      const radius = 11+5*seed(i);
      const width = .078+.14*seed(i+111);
      const color = plasma ? (i%3 ? SUN : FIRE) : (i%3 ? VIOLET : PINK);
      const lift = seed(i+65)*4.8;
      const height = seed(i+34)*2.3;
      if (i < 38) {
        fx.trail(fx.kinds.INTAKE,x,y,z,width, radius,height,lift,0,color,.8*scale,a,f,.19);
      } else if (i%4 === 0) {
        fx.quad(fx.kinds.SHARD,x,y,z,width*1.25, radius,height,lift,0,color,scale,a,f,.013);
      } else {
        fx.quad(fx.kinds.INTAKE,x,y,z,width, radius,height,lift,0,i%5 ? color : ICE,1.45*scale,a,f,.028);
      }
    }
  }

  function renderCollapse(c) {
    const { x,y,z,elapsed,lens,plasma,delay } = c;
    const t = elapsed - delay;
    const tint = lens ? GOLD : plasma ? SUN : ICE;
    const edge = lens || plasma ? FIRE : VIOLET;
    if (lens && t < .55) {
      const r = t < 0 ? 4.4 - t*26 : 4.4 + t*20;
      fx.lens(x,y,z,r,1.26,1.8,.98,GOLD,1.55-t*2.8,elapsed*4);
      fx.lens(x,y,z,r*1.16,.84,2.6,-.6,FIRE,1.25-t*2.3,-elapsed*5);
    }
    if (t < 0) {
      fx.flare(x,y,z,12,6,tint,1+t/delay);
      return;
    }
    const pulse = Math.exp(-t*5.8);
    const size = lens ? 1.46 : plasma ? 1.19 : 1;
    const r = (1 - Math.exp(-t*3.4))*21*size;
    fx.ring(x,y-.6,z,r,1.35+2.15*pulse,edge,1.4*clamp(1-t));
    fx.ring(x,y-.5,z,r*.93,.57,tint,1.6*clamp(1-t*1.35));
    fx.ring(x,y,z,r*.74,2.2,edge,clamp(1-t*1.28),true);
    fx.mist(x,y,z,17*size,12*size,edge,pulse*2.4);
    fx.flare(x,y,z,30*size,11*size,tint,pulse*3.65);
    if (lens) fx.flare(x,y,z,14,26,FIRE,pulse*2.1);
    for (let i=0; i<(lens ? 234 : 154); i++) {
      const u = t/(.39+.88*seed(i+431));
      if (u >= 1) continue;
      const a = i*2.39996;
      const d = (4+19*seed(i))*size;
      const vx = Math.cos(a)*d, vz = Math.sin(a)*d;
      const vy = (seed(i+241)*19-3)*size;
      const s = u*(2-u), tail = .083*(1-u)+.009;
      fx.spark(x+vx*s,y+vy*u-11*u*u,z+vz*s, vx*tail,(vy-22*u)*tail*.5,vz*tail,
        .11+.19*seed(i+621), i%3 ? tint : edge, 1.65*(1-u));
    }
  }

  function render(matrices, heightTex, time) {
    if (!active && !collapse) return;
    if (active) {
      const h = active;
      const s = clamp(h.age/.23);
      const scale = .18+.82*(1-(1-s)**3)+.13*Math.sin(s*Math.PI);
      renderIntake(h,scale);
      fx.draw(matrices,heightTex,time);
      horizon(matrices,h,scale*(2.98+.31*h.heat+.38*h.surge+.07*Math.sin(11*h.phase)),0);
    }
    if (collapse) {
      const pinch = collapse.elapsed / collapse.delay;
      if (pinch < 1) horizon(matrices,collapse,3.2*(1-pinch*pinch)+.06,pinch);
      renderCollapse(collapse);
      fx.draw(matrices,heightTex,time);
    }
  }

  function warm(matrices,heightTex) {
    // Exercise actual draw paths (including ANGLE pipeline creation) before
    // the first sky clear. No dummy cast, state transition, or audio event.
    horizon(matrices,{x:0,y:12,z:0,phase:0,heat:0},.1,0);
    fx.ring(0,12,0,.1,.04,GOLD,1);
    fx.flare(0,12,0,.1,.1,GOLD,1);
    fx.draw(matrices,heightTex,0);
  }

  return {
    open, feed, implode, render, update, warm,
    setGround(wy) { if (active) active.targetY = wy + 4.2; },
    getShake: () => shake, getFlash: () => flash,
    reset() { active = collapse = null; shake = flash = 0; },
  };
}
