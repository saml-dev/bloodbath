// Shared instanced strips for the orbital beam, accretion streams and shock waves.
// Each instance costs four vec4s. The GPU expands paths, including terrain contact,
// so fifteen simultaneous cuts don't need fifteen meshes, texture reads on the CPU
// or per-frame geometry allocations.
import { VOLCANO_GLSL } from '../models/volcano-model.js?v=64';
import { WORLD_SCALE, HEIGHT_SCALE, SEA_LEVEL } from '../engine/math3d.js?v=56';

export function plasmaProgram(gl, vertex, fragment) {
  const program = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program) + gl.getAttachedShaders(program)
      .map(shader => gl.getShaderInfoLog(shader)).join('\n'));
  }
  const u = {};
  for (let i = 0, n = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i < n; i++) {
    const { name } = gl.getActiveUniform(program, i);
    u[name] = gl.getUniformLocation(program, name);
  }
  return { program, u };
}

// Premultiplied emission and absorption in one pass. Bright cores can replace
// the scene while the translucent corona adds light to what's behind it.
export function beginPlasma(gl, program) {
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  gl.disable(gl.CULL_FACE);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.depthMask(false);
}

export function endPlasma(gl) {
  gl.depthMask(true);
  gl.disable(gl.BLEND);
  gl.enable(gl.CULL_FACE);
  gl.bindVertexArray(null);
  gl.useProgram(null);
}

const kinds = {
  COLUMN: 0, HELIX: 1, LINK: 2, PRISM: 3, SCORCH: 4, RING: 5, WAVE: 6,
  LENS: 7, INTAKE: 8, FLARE: 9, SPARK: 10, SHARD: 11, MIST: 12,
};
const types = Object.entries(kinds).map(([name, i]) => 'const int ' + name + '=' + i + ';').join('\n');
const vertex = `#version 300 es
precision highp float;
${types}
layout(location=0) in vec4 a;
layout(location=1) in vec4 b;
layout(location=2) in vec4 tint;
layout(location=3) in vec4 params;
uniform mat4 vp;
uniform vec3 eye, right, up;
uniform float segments, clock;
uniform sampler2D heightMap;
${VOLCANO_GLSL}
flat out int kind;
out vec2 uv;
out vec4 color;
out float phase;
const float TAU = 6.2831853;

float ground(vec2 xz) {
  vec2 g = xz / ${WORLD_SCALE} + 32.;
  float h = texture(heightMap, clamp(g, vec2(.5), vec2(63.5)) / 64.).r;
  return max(max(h, ${SEA_LEVEL}) * ${HEIGHT_SCALE}, volcanoHeight(xz));
}

vec3 side(vec3 dir, vec3 p) {
  vec3 v = cross(dir, eye - p);
  return dot(v,v) > .00001 ? normalize(v) : right;
}

void main() {
  kind = int(params.x);
  float t = float(gl_VertexID / 2) / segments;
  float edge = float(gl_VertexID & 1) * 2. - 1.;
  uv = vec2(edge, t);
  phase = params.y;
  color = tint;
  vec3 p = mix(a.xyz, b.xyz, t);
  float w = a.w;
  if (kind == FLARE || kind == MIST) {
    vec2 corner = vec2(edge, 2.*t - 1.);
    uv = corner;
    p = a.xyz + right * corner.x * w + up * corner.y * b.w;
    // The finale dollies inside the corona. Expose for the victim as the
    // light fills the frame, without speeding up the slow-motion particles.
    color.a *= mix(.09,1.,smoothstep(9.,23.,length(eye-a.xyz)));
  } else if (kind == RING || kind == WAVE || kind == LENS) {
    float angle = TAU * t + phase;
    vec2 radial = vec2(cos(angle), sin(angle));
    float r = b.w;
    if (kind == LENS) {
      // A warped, inclined orbit. Project the band normal into the view
      // plane to retain a sharp edge even when seen edge-on.
      vec3 u = vec3(cos(b.x), 0., sin(b.x));
      vec3 v = vec3(-u.z*cos(b.y), sin(b.y), u.x*cos(b.y));
      vec3 axis = u * radial.x + v * radial.y;
      p = a.xyz + axis * r + cross(u,v) * (.13*r*sin(3.*angle - clock*12.));
      p += side(v*radial.x - u*radial.y, p) * edge * w;
    } else {
      p = a.xyz;
      p.xz += radial * (r + edge*w);
      if (kind == RING) {
        p.y = ground(p.xz) + .25;
      } else {
        p.y += edge * w * .55 + sin(angle*6. - clock*13.) * w * .14;
        p.y = max(p.y, ground(p.xz) + .35);
      }
    }
  } else if (kind == INTAKE || kind == SHARD) {
    // Spiral in the direction of the crowd. Shrinking angular momentum
    // radius produces compressed, increasingly fast orbits at the throat.
    float f = clamp(params.z - (1.-t)*params.w, 0., 1.);
    float radius = (1.-f*f) * b.x + 1.6;
    float angle = phase - 1.4*f - 4.6*f*f*f;
    vec2 d = vec2(cos(angle),sin(angle));
    p.xz = a.xz + d*radius;
    p.y = mix(max(a.y - 3.6, ground(p.xz)) + b.y, a.y + .4*d.x, f);
    p.y += b.z * sin(3.14159*f);
    vec3 tangent = vec3(d.y, .2, -d.x) - vec3(d.x, 0., d.y)*.58;
    p += side(tangent, p) * edge*w * (kind == SHARD ? 1. : .16+.84*t);
    color.a *= smoothstep(0., .15, f) * (1.-smoothstep(.92, 1., f));
  } else if (kind == SCORCH) {
    vec2 delta = b.xz - a.xz;
    vec2 d = dot(delta, delta) > 1e-8 ? normalize(delta) : vec2(1., 0.);
    p.xz += vec2(-d.y, d.x)*edge*w;
    p.y = ground(p.xz) + .26;
  } else if (kind == LINK) {
    float f = t*t*(3.-2.*t);
    p.xz = mix(a.xz,b.xz,f);
    p.xz += vec2(sin(t*TAU+phase), cos(t*TAU+phase))*sin(t*3.14159)*1.5;
    p += side(b.xyz-a.xyz, p) * edge*w;
  } else {
    if (kind == PRISM) {
      // Keep the exact XZ simulation cut. The beam skims high terrain,
      // then descends to the endpoint, with a separate ground reflection.
      float surface = ground(p.xz)+1.05;
      // Bridge the caldera instead of tracing each individual basalt rib.
      float crest = 21.1-17.*smoothstep(4.1,16.5,length(p.xz));
      float arc = mix(surface,crest,smoothstep(0.,.14,min(t,1.-t)));
      p.y = max(p.y,max(surface,arc));
      w *= 1.06-.34*t;
    } else if (kind == HELIX) {
      float angle = phase + p.y*.62 + clock*16.;
      p.xz += vec2(cos(angle),sin(angle)) * b.w * (.78+.22*sin(13.*t+phase));
      w *= .62+.38*sin(angle*.5 + clock*3.);
    } else if (kind == SPARK) {
      w *= (.2+.8*t)*mix(.24,1.,smoothstep(8.,30.,length(eye-p)));
    }
    p += side(b.xyz-a.xyz,p) * edge*w;
  }
  if (kind != SPARK && kind != FLARE && kind != MIST) {
    color.a *= mix(.11,1.,smoothstep(7.,15.,length(eye-p)));
  }
  gl_Position = vp * vec4(p,1.);
}`;

const fragment = `#version 300 es
precision highp float;
precision highp int;
${types}
flat in int kind;
in vec2 uv;
in vec4 color;
in float phase;
uniform float clock;
out vec4 frag;

float gauss(float x) { return exp2(-x*x); }
void main() {
  float x = abs(uv.x);
  float t = uv.y;
  float strength = color.a;
  vec3 c = color.rgb;
  vec3 light;
  float opacity;
  if (kind == FLARE || kind == MIST) {
    float r = length(uv);
    float glow = max(0.,1.-r);
    if (kind == MIST) {
      light = c * glow*glow;
      opacity = .65*glow*glow;
    } else {
      vec2 q = mat2(.866,.5,-.5,.866)*uv;
      float star = gauss(uv.y*70.) + .43*gauss(uv.x*56.)
                 + .47*(gauss(q.x*45.)+gauss(q.y*45.));
      float corona = gauss(r*4.) + .65*glow*glow;
      float core = gauss(r*10.)*1.7 + star*glow*glow;
      light = c*corona + mix(c,vec3(1.),.82)*core;
      opacity = .37*corona + .3*core;
    }
  } else if (kind == SHARD) {
    vec2 st = vec2(uv.x, t*2.-1.);
    if (abs(st.y)+.5*x > 1.) discard;
    light = mix(vec3(.07,.035,.12), c, .08+.78*step(.45,st.x+st.y*.47));
    opacity = 1.;
  } else if (kind == SPARK || kind == INTAKE || kind == HELIX) {
    float hot = gauss(3.8*x);
    float glow = 1.-x;
    light = c*glow*1.35 + hot*.85;
    opacity = glow*.82;
    if (kind != HELIX) strength *= t;
    if (kind == SPARK) strength *= 1.-smoothstep(.7,1.,t);
  } else if (kind == SCORCH) {
    float ripple = .82 + .18*sin(110.*t - 13.*clock + phase);
    light = (1.-x)*(c * ripple + vec3(1.,.36,.05)*gauss(8.*x));
    opacity = .65 * (1.-x);
  } else if (kind == RING || kind == WAVE || kind == LENS) {
    float filament = .78+.22*cos(t*75.398-clock*13.);
    float core = gauss(x*11.) * filament;
    float glow = (1.-x)*(1.-x);
    float echo = gauss((uv.x+.49)*22.)*.43;
    light = c*(1.23*glow+echo) + core*.95;
    opacity = .72*glow+.54*core;
    if (kind == LENS) strength *= .64+.36*sin(t*12.566+clock*14.);
  } else {
    // A dense colored mantle that remains saturated even over white sand.
    float beat = sin(t*42.+clock*26.+phase);
    float filament = sin(uv.x*34.+t*65.+clock*32.+phase+beat);
    float d = x*(1.+.055*beat+.04*filament);
    float core = 1.-smoothstep(.093,.175,d);
    float sheath = gauss(d*3.55);
    float glow = (1.-x)*(1.-x);
    float filaments = gauss((d-.245-.042*beat)*31.)*(.42+.2*filament);
    float caustic = gauss((d-.37-.1*beat)*52.)*.38;
    light = c*(glow*.55 + sheath*.94 + filaments + caustic) + vec3(1.)*(core+sheath*.14);
    opacity = .58*glow + .98*sheath + filaments;
  }
  frag = vec4(light * strength, clamp(opacity*strength, 0., 1.));
}`;

export function createPlasmaBatch(gl, volcanoTexture) {
  const { program, u } = plasmaProgram(gl, vertex, fragment);
  function batch(segments, max) {
    const data = new Float32Array(max * 16);
    const buffer = gl.createBuffer(), vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 4; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 64, i * 16);
      gl.vertexAttribDivisor(i, 1);
    }
    gl.bindVertexArray(null);
    let count = 0;
    function add(type, x, y, z, width, bx, by, bz, radius, rgb, strength, phase = 0, f = 0, tail = 0) {
      if (strength < .002 || width <= 0 || count >= max) return;
      let i = count++ * 16;
      data[i++] = x; data[i++] = y; data[i++] = z; data[i++] = width;
      data[i++] = bx; data[i++] = by; data[i++] = bz; data[i++] = radius;
      data[i++] = rgb[0]; data[i++] = rgb[1]; data[i++] = rgb[2]; data[i++] = strength;
      data[i++] = type; data[i++] = phase; data[i++] = f; data[i] = tail;
    }
    function draw() {
      if (!count) return;
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, count * 16);
      gl.uniform1f(u.segments, segments);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 2 * (segments + 1), count);
      count = 0;
    }
    return { add, draw, get count() { return count; } };
  }
  const bands = batch(144, 240), trails = batch(12, 128), quads = batch(1, 2560);

  function draw(matrices, heightTex, time) {
    if (!bands.count && !quads.count && !trails.count) return;
    beginPlasma(gl, program);
    gl.uniformMatrix4fv(u.vp, false, matrices.viewProj);
    gl.uniform3fv(u.eye, matrices.eye);
    gl.uniform3fv(u.right, matrices.right);
    gl.uniform3fv(u.up, matrices.up);
    gl.uniform1f(u.clock, time);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, volcanoTexture);
    gl.uniform1i(u.uVolcano, 1);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, heightTex);
    gl.uniform1i(u.heightMap, 0);
    bands.draw();
    trails.draw();
    quads.draw();
    endPlasma(gl);
  }

  function flare(x,y,z, width,height, color, alpha) {
    quads.add(kinds.FLARE, x,y,z,width, 0,0,0,height, color,alpha);
  }
  function mist(x,y,z, width,height, color, alpha) {
    quads.add(kinds.MIST, x,y,z,width, 0,0,0,height, color,alpha);
  }
  function spark(x,y,z, vx,vy,vz, size, color, alpha) {
    quads.add(kinds.SPARK, x-vx,y-vy,z-vz,size, x,y,z,0, color,alpha);
  }
  function ring(x,y,z, radius,width, color, alpha, ground = false) {
    bands.add(ground ? kinds.RING : kinds.WAVE, x,y,z,Math.min(radius,width), 0,0,0,radius, color,alpha);
  }
  function lens(x,y,z, radius,width, yaw,tilt, color,alpha,phase) {
    bands.add(kinds.LENS, x,y,z,width, yaw,tilt,0,radius, color,alpha,phase);
  }

  return { draw, flare, mist, spark, ring, lens, kinds, band: bands.add, trail: trails.add, quad: quads.add };
}

// Stable pseudo-random values for debris paths. Replay and live casts share
// the same spray, and effects never touch the game's random number stream.
export function seed(i) {
  let n = Math.imul(i + 1, 0x9e3779b1);
  n = Math.imul(n ^ (n >>> 16), 0x21f0aaad);
  return ((n ^ (n >>> 15)) >>> 0) / 4294967296;
}
