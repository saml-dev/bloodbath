import { seed } from './plasma-batch.js?v=73';
import { WORLD_SCALE } from '../engine/math3d.js?v=56';

const CRIMSON = [1,.015,.09], MAGENTA = [1,.012,.49], AMBER = [1,.38,.02];
const GOLD = [1,.8,.12], VAPOR = [1,.66,.42];
const PRISM = [[.02,.9,1], MAGENTA, GOLD, [.47,.1,1], CRIMSON];
const clamp = x => Math.min(1, Math.max(0,x));

export function createDeathRayVfx(fx, groundY) {
  const { COLUMN, HELIX, LINK, SCORCH, PRISM: BEAM } = fx.kinds;
  const impacts = [], prisms = [];
  let shaft = null, lens = null, shake = 0, flash = 0, time = 0;

  function fire({ wx, wy, wz }) {
    const continuing = shaft && shaft.age < .19;
    if (!continuing) {
      shaft = { x: wx, y: wy, z: wz, tx: wx, tz: wz, age: 0 };
      shake = Math.max(.75,shake);
      flash = Math.max(.14,flash);
    }
    shaft.tx = wx;
    shaft.tz = wz;
    shaft.age = 0;
    // Keep one continuous column and let individual ground hits cool behind it.
    if (impacts.length >= 10) impacts.shift();
    impacts.push({ x: wx, y: wy, z: wz, age: 0, small: continuing });
  }

  function track(wx,wz) {
    if (shaft && shaft.age < .19) {
      shaft.tx = wx;
      shaft.tz = wz;
    }
  }

  function refract({ wx, wy, wz }, baseAngle, slot) {
    // Keep the simulation's exact center and rotation at the instant of impact.
    // A held ray repeatedly relights a funnel without stacking opaque shafts.
    const idx = prisms.findIndex(p => p.slot === slot);
    const relighting = idx >= 0 && prisms[idx].age < .24;
    if (idx >= 0) prisms.splice(idx,1);
    if (prisms.length >= 9) prisms.shift();
    const cuts = [];
    for (let i=0; i<5; i++) {
      const a = baseAngle + i*1.256637;
      const dx = Math.cos(a)*22*WORLD_SCALE, dz = Math.sin(a)*22*WORLD_SCALE;
      const floor = new Float32Array(32);
      for (let j=0; j<floor.length; j++) {
        const f = (j+seed(j+81))/floor.length;
        floor[j] = groundY(wx+dx*f,wz+dz*f);
      }
      cuts.push({ dx, dz, endY: groundY(wx+dx,wz+dz), floor });
    }
    prisms.push({ x: wx, y: wy+5.6, z: wz, slot, age: relighting ? .09 : 0, cuts });
    if (!relighting) {
      flash = Math.max(.28,flash);
      shake = Math.max(.96,shake);
    }
  }

  function detonate({ wx, wy, wz }) {
    lens = { x: wx, y: wy+4.2, z: wz, age: 0 };
  }

  function update(dt) {
    time += dt;
    shake *= Math.exp(-dt*13);
    flash *= Math.exp(-dt*18);
    if (shaft) {
      shaft.age += dt;
      const f = 1-Math.exp(-dt*37);
      shaft.x += (shaft.tx-shaft.x)*f;
      shaft.z += (shaft.tz-shaft.z)*f;
      shaft.y = groundY(shaft.x,shaft.z);
      if (shaft.age > .56) shaft = null;
    }
    if (lens && (lens.age += dt) > .6) lens = null;
    for (let i=impacts.length-1; i>=0; i--) {
      if ((impacts[i].age += dt) > 1.03) impacts.splice(i,1);
    }
    for (let i=prisms.length-1; i>=0; i--) {
      if ((prisms[i].age += dt) > 1.32) prisms.splice(i,1);
    }
  }

  function column(h) {
    const { x,y,z,age } = h;
    const power = clamp((.56-age)/.32);
    const pulse = .95+.065*Math.sin(time*63);
    const width = (3.9+1.28*Math.exp(-age*17))*pulse*power;
    fx.band(COLUMN,x,y-.32,z,width, x,85,z,0, CRIMSON,power);
    for (let i=0; i<3; i++) {
      fx.band(HELIX,x,y,z,(i ? .44 : .65)*power, x,85,z,(2.45-i*.53)*power,
        i === 1 ? CRIMSON : MAGENTA, power*1.22, i*2.094);
    }
    fx.mist(x,y+2,z,9,12,CRIMSON,.75*power);
    fx.flare(x,y+1.25,z,13,8,MAGENTA,1.43*power);
    fx.flare(x,y+.64,z,7,11,AMBER,power);
    fx.ring(x,y,z,3.2+.22*Math.sin(time*24),1.7,AMBER,power,true);
    for (let i=0; i<27; i++) {
      const a = i*2.39996 + time*2.8;
      const r = 1.3+seed(i)*2.4;
      const f = (seed(676+i)+time*(.75+seed(17+i)))%1;
      fx.spark(x+Math.cos(a)*r,y+1+f*48,z+Math.sin(a)*r, 0,-2.5-seed(i)*3,0,
        .06+seed(i+30)*.13,i%2 ? AMBER : MAGENTA,power*(1-f)*1.6);
    }
  }

  function fountain(x,y,z,t,small) {
    const scale = small ? .64 : 1;
    const u = clamp(t/.52);
    fx.ring(x,y,z,1.1+6*u*(2-u),1.15,CRIMSON,(1-u)*scale,true);
    fx.mist(x,y+.7,z,7.7,4.4,AMBER,.73*scale*(1-t));
    for (let i=0; i<(small ? 24 : 72); i++) {
      const f = t/(.34+.64*seed(i+74));
      if (f >= 1) continue;
      const d = (2+7*seed(i))*scale;
      const vx = Math.cos(i*2.4)*d, vz = Math.sin(i*2.4)*d;
      const vy = (8+25*seed(i+195))*scale;
      const h = y+.36+vy*f-23*f*f;
      const sx = x+vx*f, sz = z+vz*f;
      if (i%6 === 0) {
        const r = 1.25+f*2;
        fx.mist(sx,h,sz,r,r*1.4,VAPOR,.48*(1-f));
      }
      fx.spark(sx,h,sz, vx*.067,(vy-46*f)*.067,vz*.067,
        .13+seed(i+53)*.16,i%3 ? AMBER : GOLD,1.65*(1-f));
    }
  }

  function feedBeam(h,color,power) {
    if (!shaft) return;
    const y = Math.max(shaft.y+18,h.y+11);
    fx.band(LINK,shaft.x,y,shaft.z,2.55,h.x,h.y,h.z,0,color,power,time*4);
  }

  function prism(p) {
    const { x,y,z,age } = p;
    const power = clamp((.79-age)/.43);
    const growth = 1-(1-clamp(age/.105))**3;
    const pulse = 1+.45*Math.exp(-age*9)+.06*Math.sin(time*49);
    const fading = clamp(1-age/1.32);
    if (power > 0) {
      feedBeam(p,PRISM[0],power);
      fx.lens(x,y,z,2.35+age*3,.66,time*2,.88,PRISM[0],power*1.44,age*5);
      fx.lens(x,y,z,3.1+age*3,.57,-time*2,-.72,MAGENTA,power*1.53,-age*7);
      fx.flare(x,y,z,16,10,PRISM[0],1.72*power);
      fx.flare(x,y+.12,z,11,17,MAGENTA,1.4*power);
      fx.ring(x,y,z,2+age*23,.83,PRISM[3],power*clamp(1-age*1.76));
    }
    for (let i=0; i<5; i++) {
      const { dx,dz,endY,floor } = p.cuts[i];
      const color = PRISM[i], bx = x+dx*growth, bz = z+dz*growth;
      const by = y+(endY+1.08-y)*growth;
      fx.band(SCORCH,x,y,z,1.52,bx,by,bz,0,color,.92*fading,i);
      if (power > 0) {
        fx.band(BEAM,x,y,z,2.46*pulse*power,bx,by,bz,0,color,power*1.19,i);
        fx.mist(bx,by+.48,bz,4,6,color,power);
        fx.flare(bx,by,bz,6,6.5,color,power*1.62);
        fx.ring(bx,by,bz,1.1+age*3,.62,color,power,true);
      }
      // Heat rises along the entire slice. The last sparks fan out of the tip.
      for (let j=0; j<44; j++) {
        const end = j >= floor.length;
        const q = end ? 1 : (j+seed(j+81))/floor.length;
        if (q > growth) continue;
        const id = i*44+j;
        const f = (age-.074*q)/(.52+.72*seed(id+333));
        if (f < 0 || f > 1) continue;
        const vx = (seed(id+713)-.5)*(end ? 9 : 4);
        const vz = (seed(id+541)-.5)*(end ? 9 : 4);
        const vy = 3+seed(id+654)*(end ? 17 : 10);
        const sy = (end ? endY : floor[j])+.37+f*(vy-9*f);
        fx.spark(x+dx*q+vx*f,sy,z+dz*q+vz*f, vx*.072,(vy-18*f)*.072,vz*.072,
          .11+seed(id+10)*.14, j%4 ? color : AMBER,1.65*(1-f));
      }
    }
  }

  function render(matrices, heightTex) {
    if (!shaft && !impacts.length && !prisms.length && !lens) return;
    for (const p of impacts) fountain(p.x,p.y,p.z,p.age,p.small);
    if (shaft) column(shaft);
    for (const p of prisms) prism(p);
    if (lens) {
      const { x,y,z,age } = lens;
      const strength = 1-age/.6;
      feedBeam(lens,GOLD,strength*1.4);
      fx.lens(x,y,z,3.4+age*10,.95,1.5+age*5,1.25,GOLD,strength*2.2,age*7);
    }
    fx.draw(matrices,heightTex,time);
  }

  return {
    fire, track, refract, detonate, update, render,
    getShake: () => shake, getFlash: () => flash,
    reset() {
      impacts.length = prisms.length = 0;
      shaft = lens = null;
      shake = flash = time = 0;
    },
  };
}
