// Lettering in a 1200 × 648 design space. Static paint, splatter, cuts and
// stone are baked once per reveal. Only fluid surfaces and light move each frame.
const TAU = Math.PI * 2;
const clamp = v => Math.max(0, Math.min(1, v));
const ease = v => 1 - (1 - clamp(v)) ** 3;
const AURAS = ['#39020b', '#321320', '#390008', '#5d0308', '#4d0014'];

// Hand-cut condensed capitals, independent of installed fonts or network state.
const GLYPHS = {
  A: [100, 'M0 180L24 0H76L100 180H65L61 145H39L35 180Z M42 113H58L50 37Z'],
  N: [92, 'M0 180V0H34L61 96V0H92V180H59L31 86V180Z'],
  I: [36, 'M0 0H36V180H0Z'],
  H: [92, 'M0 0H35V71H57V0H92V180H57V105H35V180H0Z'],
  L: [76, 'M0 0H36V147H76V180H0Z'],
  T: [86, 'M0 0H86V33H61V180H25V33H0Z'],
  E: [78, 'M0 0H78V33H35V72H71V104H35V147H78V180H0Z'],
  D: [92, 'M0 0H48Q92 0 92 44V136Q92 180 48 180H0Z M35 32V148H44Q57 148 57 134V46Q57 32 44 32Z'],
};

function lettering() {
  const letters = [...'ANNIHILATED'].map(char => GLYPHS[char]);
  const path = new Path2D();
  let x = -(letters.reduce((sum, [w]) => sum + w, 0) + 140) / 2;
  for (const [w, d] of letters) {
    path.addPath(new Path2D(d), new DOMMatrix().translate(x, -90));
    x += w + 14;
  }
  return path;
}

function gradient(c, x, y, x2, y2, colors) {
  const g = c.createLinearGradient(x, y, x2, y2);
  colors.forEach((col, i) => g.addColorStop(i / (colors.length - 1), col));
  return g;
}

function stroke(c, path, color, width) {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.stroke(path);
}

function dot(c, x, y, r, color, ry = r, angle = 0) {
  c.fillStyle = color;
  c.beginPath();
  c.ellipse(x, y, r, ry, angle, 0, TAU);
  c.fill();
}

function glow(c, x, y, radius, color) {
  const g = c.createRadialGradient(x, y, 0, x, y, radius);
  g.addColorStop(0, color);
  g.addColorStop(1, 'transparent');
  c.fillStyle = g;
  c.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

// A fixed seed keeps the brush fibres and cracks in place on rotation.
function sequence() {
  let seed = 379;
  return () => ((seed = Math.imul(seed, 1664525) + 1013904223 | 0) >>> 0) / 4294967296;
}

function splatter(c, rand, count, size) {
  for (let i = 0; i < count; i++) {
    const x = (rand() - .5) * 1200;
    const y = (rand() - .5) * 620;
    const r = (.55 + rand() ** 6 * size) * (1 - Math.abs(y) / 320);
    const a = Math.atan2(y, x);
    c.globalAlpha = clamp((600 - Math.abs(x)) / 80) * (.18 + rand() * .78);
    dot(c, x, y, r * (1 + rand() * 2), i % 3 ? '#b00016' : '#f9102c', r, a);
    if (r > 3) dot(c, x - r * .3, y - r * .54, r * .5, '#ff6267', r * .12, a);
  }
  c.globalAlpha = 1;
}

function drip(c, x, y, length, w, chrome) {
  c.save();
  c.translate(x, y);
  const l = length;
  const r = w * (.55 + .45 * clamp(l / 28));
  const path = new Path2D();
  path.moveTo(-w * 1.6, -5);
  path.bezierCurveTo(-w * .1, 0, -r * .37, l * .51, -r, l);
  path.bezierCurveTo(-r * 1.3, l + r * 2, r * 1.3, l + r * 2, r, l);
  path.bezierCurveTo(r * .3, l * .55, w * .1, 0, w * 1.6, -5);
  c.fillStyle = gradient(c, -w, 0, w, 0, chrome
    ? ['#5c000c', '#ff152e', '#97000c', '#40000c', '#ff0033']
    : ['#76000b', '#e20b1b', '#9e0009']);
  c.fill(path);
  dot(c, -r * .48, l + r * .22, r * .18, '#ffb4ae', r * .45, .18);
  dot(c, r * .19, l + r, r * .46, '#ff3d4f', r * .19, -.27);
  c.restore();
}

function paint(c, rand) {
  splatter(c, rand, 1750, 7);
  // Variable-pressure brush skeletons. Each stroke deposits a fan of tapered
  // bristles beyond its solid core, with darker edges where paint collects.
  const strokes = {
    A: [[0,181,39,0],[39,0,71,175],[-5,117,87,104]],
    N: [[4,180,6,2],[6,2,62,181],[62,181,64,-5]],
    I: [[3,0,0,184]],
    H: [[7,2,0,182],[68,0,63,176],[-5,96,84,85]],
    L: [[7,-4,0,178],[0,178,70,167]],
    T: [[-3,9,90,0],[38,3,31,185]],
    E: [[8,1,0,179],[7,10,77,-1],[1,95,65,84],[0,179,73,164]],
    D: [[8,0,0,180],[-2,1,50,10],[50,10,78,52],[78,52,74,114],[74,114,50,161],[50,161,0,181]],
  };
  const drips = [];
  let x = -502;
  c.save();
  c.transform(1, -.055, -.115, 1, 0, 0);
  for (const char of 'ANNIHILATED') {
    const y = -90 + rand() * 13 - 6;
    for (const [ax, ay, bx, by] of strokes[char]) {
      const dx = bx - ax, dy = by - ay;
      const length = Math.hypot(dx, dy);
      const width = (Math.abs(dy) < 30 ? 11 : 14) + rand() * 1.6;
      c.save();
      c.translate(x + ax, y + ay);
      c.rotate(Math.atan2(dy, dx));
      c.fillStyle = gradient(c, 0, -width, 0, width, ['#93000c','#ff2638','#ea021b','#d80015','#68000a']);
      c.beginPath();
      c.moveTo(-5, -width);
      c.quadraticCurveTo(length * .57, -width * .7, length + 6, -width * .92);
      c.lineTo(length + 6, width * .74);
      c.quadraticCurveTo(length * .57, width, -5, width);
      c.fill();
      for (let j = 0; j < 46; j++) {
        const lean = (rand() - .5) * width * 2.22;
        const fibre = new Path2D();
        fibre.moveTo(-(rand() ** 2) * 15, lean);
        fibre.quadraticCurveTo(length * .47, lean + rand() * 7 - 3, length + rand() ** 3 * 21, lean * .88);
        stroke(c, fibre, ['#ff152a77','#6f000a52','#ff051f99','#ff918324'][j % 4], rand() * 1.8 + .35);
      }
      for (let i = 0; i < 16; i++) {
        dot(c, rand() * length, (rand() - .5) * width * 1.7, rand() * 6, '#ffb99788', rand() * 1.1);
      }
      c.restore();
      if (Math.max(ay, by) > 160) {
        const px = x + (ay > by ? ax : bx);
        const py = y + Math.max(ay, by);
        drips.push([px - .115 * py, py - .055 * px, rand() * 74 + 16, 2 + rand() * 3.4]);
      }
    }
    x += char === 'I' ? 44 : 104;
  }
  c.restore();
  return (ctx, t) => {
    drips.forEach(([x, y, len, w], i) => drip(ctx, x, y, len * clamp((t - i % 4 * .11) / 1.48) ** .74, w, false));
  };
}

function glass(c, rand, path) {
  splatter(c, rand, 380, 3);
  c.lineJoin = 'round';
  stroke(c, path, '#190c17', 13);
  stroke(c, path, gradient(c, 0, -96, 0, 96, ['#fff','#685461','#ffc4c6','#5d3441','#ff778a']), 9);
  stroke(c, path, '#341820', 6);
  c.fillStyle = gradient(c, 0, -90, 0, 90, ['#99858d','#362632','#120e1a','#6b2234']);
  c.fill(path);
  const bubbles = Array.from({ length: 280 }, () => [rand() * 1020 - 510, rand() * 185, rand() * 2.6 + .6]);
  return (ctx, t) => {
    ctx.save();
    ctx.clip(path);
    const level = 88 - 145 * ease(t / 1.38);
    for (let layer = 0; layer < 2; layer++) {
      const wave = new Path2D();
      const offset = layer * 10;
      for (let x = -530; x <= 530; x += 4) {
        const y = level + offset + Math.sin(x * .035 - t * 6 + layer * 2) * 8 + Math.sin(x * .083 + t * 9) * 3;
        wave.lineTo(x, y);
      }
      wave.lineTo(530, 100);
      wave.lineTo(-530, 100);
      ctx.fillStyle = layer ? gradient(ctx, 0, level, 0, 94, ['#ff3445','#e00023','#a40017','#5b000e','#ed001d']) : '#940022';
      ctx.fill(wave);
      stroke(ctx, wave, layer ? '#ff8b8b' : '#ff153d', 2.6);
    }
    for (const [x, y, r] of bubbles) {
      const h = 94 - (y + t * (22 + r * 12)) % 185;
      if (h < level + 16) continue;
      dot(ctx, x, h, r, '#69000ba8');
      dot(ctx, x - r * .25, h - r * .48, r * .61, '#ffd0c5c0', r * .34, -.3);
    }
    ctx.lineJoin = 'round';
    stroke(ctx, path, '#3001137a', 14);
    ctx.translate(3, 2);
    stroke(ctx, path, '#fff2ed80', 3);
    ctx.translate(-6, -5);
    stroke(ctx, path, '#ffbec860', 3);
    ctx.translate(3, 3);
    const ref = gradient(ctx, 0, -90, 18, 60, ['#ffffff88','#fff0','#ffffff35','#fff0']);
    ctx.fillStyle = ref;
    ctx.fillRect(-530, -92, 1060, 190);
    shine(ctx, t, .34);
    ctx.restore();
  };
}

function slash(c, rand, path) {
  c.save();
  c.transform(1, -.065, -.16, 1, 0, 0);
  splatter(c, rand, 1800, 10);
  for (let i = 0; i < 160; i++) {
    const x = (rand() - .5) * 980;
    const y = (rand() - .5) * 208;
    const a = rand() * TAU;
    const l = 15 + rand() ** 4 * 135;
    const r = rand() ** 3 * 15 + .8;
    const ink = i % 3 ? '#b90015' : '#eb001b';
    c.save();
    c.translate(x, y);
    c.rotate(a);
    c.fillStyle = ink;
    c.beginPath();
    c.moveTo(0, -r * 1.8);
    for (let j = 1; j <= 16; j++) {
      c.lineTo(l * j / 16, (j / 16 - 1) * (1 + rand()) * r);
    }
    c.lineTo(0, r * 1.8);
    c.fill();
    c.restore();
    for (let j = 0; j < 4; j++) {
      const d = l + rand() * 66;
      dot(c, x + d * Math.cos(a), y + d * Math.sin(a), rand() * 6, ink, rand() * 3, a);
    }
  }
  for (let i = 0; i < 64; i++) {
    dot(c, (rand() - .5) * 885, (rand() - .5) * 154, 95, i % 3 ? '#d80019' : '#ff1026', 39, -.08);
  }
  splatter(c, rand, 750, 4);
  c.fillStyle = '#10060b';
  stroke(c, path, '#10060b', 9);
  c.fill(path);
  // Offset opposing sides of the blade cut, leaving a sliver of blood between.
  for (const side of [1, -1]) {
    c.save();
    c.clip(new Path2D(`M-560 72L560 -67V${side * 200}H-560Z`));
    c.translate(-side * 5, side * 3);
    c.fillStyle = '#fff5df';
    c.fill(path);
    c.clip(path);
    for (let i = 0; i < 650; i++) {
      dot(c, rand() * 1040 - 520, rand() * 182 - 91, .4 + rand() ** 4 * 4.8, '#3f0009', rand() * 1.8, -.27);
    }
    c.restore();
  }
  c.fillStyle = '#cc0013';
  c.fill(new Path2D('M-580 81L548 -71L340 -38Z'));
  c.restore();
  return (ctx, t) => {
    if (t >= .55) return;
    const u = ease(t / .55);
    ctx.save();
    ctx.translate(1130 * u - 565, 108 - 216 * u);
    ctx.rotate(-.19);
    ctx.scale(5, .24);
    glow(ctx, 0, 0, 70, '#fff2ed');
    ctx.restore();
  };
}

function obsidian(c, rand, path) {
  splatter(c, rand, 660, 4);
  c.lineJoin = 'bevel';
  // Crisp outer crimson separation glow so N-N-I-H-I pops cleanly off dark backgrounds
  c.shadowColor = '#ff1c24';
  c.shadowBlur = 32;
  stroke(c, path, '#ff2d1f88', 11);
  c.shadowColor = '#ff3824';
  c.shadowBlur = 12;
  stroke(c, path, '#ff4d2e', 7);
  c.shadowBlur = 0;
  stroke(c, path, gradient(c, 0, -94, 0, 95, ['#fff5eb','#ff7a59','#b80f1a','#ffe0c8']), 6);
  c.fillStyle = gradient(c, 0, -90, 0, 92, ['#68545e','#2c1b24','#100b13','#3b0b14']);
  c.fill(path);
  c.save();
  c.clip(path);
  for (let i = 0; i < 840; i++) {
    const x = rand() * 1060 - 530, y = rand() * 200 - 100;
    const facet = new Path2D();
    facet.moveTo(x, y);
    facet.lineTo(x + rand() * 45, y - rand() * 62);
    facet.lineTo(x - rand() * 46, y + rand() * 54);
    c.fillStyle = i % 3 ? '#06030848' : '#cbafaf18';
    c.fill(facet);
  }
  stroke(c, path, '#0009', 12);
  c.translate(2.5, 3);
  stroke(c, path, '#ffe7d4cc', 4.5);
  c.translate(-5, -6);
  stroke(c, path, '#ff452e99', 3);
  c.restore();

  const veins = new Path2D(), hairs = new Path2D();
  for (let i = 0; i < 21; i++) {
    let x = i * 50 - 518, y = -100;
    veins.moveTo(x, y);
    while (y < 95) {
      x += (rand() - .5) * 55;
      y += rand() * 23 + 4;
      veins.lineTo(x, y);
      hairs.moveTo(x, y);
      const dir = rand() > .5 ? 1 : -1;
      hairs.lineTo(x + dir * 16, y - 8);
      hairs.lineTo(x + dir * 24, y - 4);
      hairs.lineTo(x + dir * 39, y - 23);
    }
  }
  c.save();
  c.clip(path);
  stroke(c, hairs, '#aa0814', 1.4);
  stroke(c, veins, '#63010a', 10);
  c.shadowColor = '#ff1600';
  c.shadowBlur = 10;
  stroke(c, veins, '#ff1010', 5);
  c.restore();
  return (ctx, t) => {
    const pulse = .5 + .5 * Math.sin(t * 6);
    ctx.save();
    ctx.clip(path);
    ctx.globalAlpha = pulse;
    stroke(ctx, hairs, '#ff3919', 1.5);
    ctx.globalAlpha = .6 + .4 * pulse;
    stroke(ctx, veins, '#ffb56f', 1 + pulse * 1.8);
    ctx.restore();
    for (let i = 0; i < 68; i++) {
      const h = (i * 133 + t * (38 + i % 3 * 24)) % 220;
      const x = (i * 791) % 1010 - 505 + Math.sin(h * .07) * 11;
      ctx.globalAlpha = 1 - h / 220;
      dot(ctx, x, -77 - h, 1 + i % 2, '#ff552b', 1 + i % 5, .25);
    }
    ctx.globalAlpha = 1;
  };
}

function shine(c, t, strength) {
  const x = -740 + (t * 960 % 1800);
  c.globalAlpha = strength;
  c.fillStyle = gradient(c, x - 94, -20, x + 94, 32, ['#fff0','#fff4','#fff','#fff2','#fff0']);
  c.fillRect(x - 160, -100, 320, 200);
  c.globalAlpha = 1;
}

function chrome(c, rand) {
  splatter(c, rand, 320, 6);
  const tube = new Path2D(`
    M-495 74L-460 -74L-426 74M-482 31H-438
    M-373 74V-74L-322 74V-74 M-270 74V-74L-219 74V-74
    M-166 -74V74 M-113 -74V74 M-61 -74V74 M-113 0H-61
    M-8 -74V74 M45 -74V74H89 M137 74L169 -74L201 74M150 31H189
    M230 -74H298 M264 -74V74 M391 -74H346V74H391 M346 0H385
    M443 74V-74H460Q501 -74 501 -29V29Q501 74 460 74Z`);
  c.lineJoin = c.lineCap = 'round';
  // Narrow the reflections as they wrap around the liquid cylinders.
  const bands = [
    [44,'#ff3052'],[42,'#570010'],[39,'#260003'],[36,'#8b0018'],[34,'#e8051a'],
    [29,'#f92232'],[27,'#c4000d'],[24,'#970010'],[21,'#600006'],[18,'#490006'],
  ];
  for (const [w, color] of bands) stroke(c, tube, color, w);
  c.save();
  c.translate(-3, -6);
  stroke(c, tube, gradient(c, 0, -90, 0, 90, [
    '#ffd7c9','#fb2d40','#ac0019','#56000b','#270008','#0c0005',
    '#d20021','#ff5463','#97000c','#4a0008','#b00017','#ff0928','#41000d',
  ]), 23);
  c.translate(-4, -5);
  stroke(c, tube, gradient(c, 0, -90, 0, 90,
    ['#fff','#ffa29c11','#fff5','#ffc5c49c','#ff535544']), 3.4);
  c.restore();
  const drops = [-495,-426,-373,-322,-270,-166,-113,-61,-8,56,137,201,264,346,443,474];
  return (ctx, t) => {
    for (let i = 0; i < drops.length; i++) {
      const l = (18 + (i * 37) % 63) * (.32 + .68 * ease(t * .52 - (i % 4) * .07));
      drip(ctx, drops[i], 94, l + 3 * Math.sin(t * 4 + i), 5 + i % 5, true);
    }
    ctx.save();
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.globalCompositeOperation = 'lighter';
    const x = -695 + (t * 910 % 1740);
    // Narrow gleaming additive sweep masked to the chrome tube core (no milky grey-pink wash)
    ctx.translate(-3, -5);
    stroke(ctx, tube, gradient(ctx, x - 48, -22, x + 48, 22,
      ['#fff0', '#ff6b7220', '#ffcbd066', '#ff6b7220', '#fff0']), 19);
    ctx.translate(-3, -4);
    stroke(ctx, tube, gradient(ctx, x - 34, -18, x + 34, 18,
      ['#fff0', '#ffffff33', '#ffffffdd', '#ffffff33', '#fff0']), 7);
    ctx.restore();
  };
}

const STYLES = [paint, glass, slash, obsidian, chrome];

export function createAnnihilatedFx(root) {
  const canvas = root.querySelector('canvas');
  const time = root.querySelector('#finish-banner-time');
  const ctx = canvas.getContext('2d');
  const base = document.createElement('canvas');
  const art = base.getContext('2d');
  const path = lettering();
  const STYLE_STORAGE_KEY = 'bloodbath_annihilated_style_v1';
  let previous = -1;
  try {
    const saved = Number(sessionStorage.getItem(STYLE_STORAGE_KEY));
    if (Number.isInteger(saved) && saved >= 0 && saved < STYLES.length) previous = saved;
  } catch {}
  let frame, timer, resizeTimer, draw, style, start;

  function resize() {
    if (!draw && style == null) return;
    const cw = Math.max(1, canvas.clientWidth);
    const ch = Math.max(1, canvas.clientHeight);
    const scale = Math.min(devicePixelRatio || 1, 3, 2600 / cw);
    canvas.width = base.width = Math.max(1, Math.round(cw * scale));
    canvas.height = base.height = Math.max(1, Math.round(ch * scale));
    for (const c of [ctx, art]) {
      c.setTransform(canvas.width / 1200, 0, 0, canvas.height / 648, canvas.width / 2, canvas.height / 2);
    }
    draw = STYLES[style](art, sequence(), path);
  }

  function onResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resize, 90);
  }

  function render(now) {
    const t = Math.max(0, (now - start) * .001);
    ctx.clearRect(-600, -324, 1200, 648);
    ctx.drawImage(base, -600, -324, 1200, 648);
    draw(ctx, t);
    frame = requestAnimationFrame(render);
  }

  function hide() {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    clearTimeout(resizeTimer);
    window.removeEventListener('resize', onResize);
    root.classList.remove('is-active', 'is-exiting');
    root.setAttribute('aria-hidden', 'true');
    // Release the two high-DPI backing stores between runs on mobile.
    canvas.width = base.width = 1;
    draw = null;
  }

  function fadeOut() {
    root.classList.add('is-exiting');
    clearTimeout(timer);
    timer = setTimeout(hide, 180);
  }

  function setTime(value) { time.textContent = value; }

  function show(value, index) {
    hide();
    if (!Number.isInteger(index) || !STYLES[index]) {
      const count = STYLES.length;
      previous = (previous + 1) % count;
      try { sessionStorage.setItem(STYLE_STORAGE_KEY, String(previous)); } catch {}
      index = previous;
    }
    style = index;
    root.style.setProperty('--aura', AURAS[style]);
    setTime(value);
    resize();
    window.addEventListener('resize', onResize);
    start = performance.now();
    render(start);
    root.setAttribute('aria-hidden', 'false');
    root.classList.add('is-active');
  }

  function preview(index, value) {
    show(value, index);
    timer = setTimeout(fadeOut, 3200);
  }

  return { show, preview, hide, fadeOut, setTime };
}
