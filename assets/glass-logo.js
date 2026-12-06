/**
 * CENA glass logo over the homepage banner (sections/banners-link.liquid).
 *
 * The "cena" wordmark is a block of clear glass (extruded, with chamfered edges) ray-marched in WebGL2 on top of the
 * banner photo: light goes in, crosses the glass, comes out and shows the photo bent and shifted. No reflections or
 * shine: only the photo seen through it.
 * - At rest it faces the camera, centred: the photo behind it barely moves, so you hardly notice it.
 * - Mouse: it leans towards the cursor. Drag (mouse, or a sideways finger) to turn it all the way round (360°):
 *   a flick keeps it spinning, then it finishes the turn and stops facing front. Vertical swipes still scroll.
 * - Now and then it turns on its own (a full turn or a swing) to hint that something is hiding there
 *   (not with reduced motion).
 * - Only draws while something moves, and not while the banner is off screen.
 * If WebGL2 (or an image) is not available the canvas is simply never shown: the banner stays as it was.
 */
(() => {
  const root = document.querySelector('[data-glass-logo]');
  if (!root || root.dataset.glassReady) return;
  root.dataset.glassReady = '1';

  const canvas = root.querySelector('.banner-glass');
  if (!canvas) return;
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, premultipliedAlpha: false });
  if (!gl) return;

  const mobileQuery = window.matchMedia('(max-width: 768px)');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const num = (v, d) => (isFinite(parseFloat(v)) ? parseFloat(v) : d);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  // ---------------------------------------------------------------- shaders
  const VERT = `#version 300 es
  in vec2 aPos;
  void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

  const FRAG = `#version 300 es
  precision highp float;
  precision highp sampler2D;
  uniform sampler2D uBg;
  uniform sampler2D uSdf;
  uniform vec2 uBgSize;
  uniform vec2 uBgPos;
  uniform vec2 uRes;
  uniform vec2 uCenter;
  uniform float uScale;
  uniform float uAspect;
  uniform mat3 uRot;
  uniform vec3 uPos;
  uniform float uPower;
  uniform vec4 uBox;
  out vec4 fragColor;

  const float THICK = 0.05;    // half thickness of the glass (logo width = 1)
  const float CHAMFER = 0.011; // width of the bevelled edge (letters are ~0.07 wide: keep a flat front face)
  const float CAM = 6.0;       // camera distance (far: almost flat at rest, so the side walls hide)
  const float BACK = 0.6;      // the photo sits this far behind the glass
  const float AMP = 2.0;       // how far the photo is pushed around by the glass while it moves
  const float IOR = 1.45;      // glass

  vec2 coverUV(vec2 px) {
    float s = max(uRes.x / uBgSize.x, uRes.y / uBgSize.y);
    vec2 size = uBgSize * s;
    return (px - (uRes - size) * uBgPos) / size;
  }
  vec3 bgAt(vec2 px) {
    return texture(uBg, clamp(coverUV(px), vec2(0.0005), vec2(0.9995))).rgb;
  }
  float sdf2(vec2 p) {
    vec2 uv = vec2(p.x + 0.5, 0.5 - p.y / uAspect);
    float d = texture(uSdf, clamp(uv, 0.0, 1.0)).r;
    vec2 q = abs(p) - vec2(0.5, 0.5 * uAspect);
    return d + length(max(q, 0.0));
  }
  float map(vec3 p) {
    float d2 = sdf2(p.xy);
    float slab = max(d2, abs(p.z) - THICK);
    float bevel = (d2 + abs(p.z) - THICK + CHAMFER) * 0.70710678;
    return max(slab, bevel);
  }
  vec3 normalAt(vec3 p) {
    const vec2 e = vec2(0.0012, 0.0);
    return normalize(vec3(
      map(p + e.xyy) - map(p - e.xyy),
      map(p + e.yxy) - map(p - e.yxy),
      map(p + e.yyx) - map(p - e.yyx)));
  }
  // follow the light through the glass (in, across, out) and return where it meets the photo, as a pixel shift
  vec2 shiftThrough(vec3 rd, vec3 n, vec3 pO, mat3 RT, vec3 q0) {
    vec3 rt = refract(rd, n, 1.0 / IOR);
    if (dot(rt, rt) < 0.01) return vec2(0.0);
    vec3 rtO = RT * rt;
    // march inside the glass to the far surface
    float t = 0.003;
    vec3 e = pO + rtO * t;
    for (int i = 0; i < 40; i++) {
      e = pO + rtO * t;
      float d = -map(e);
      if (d < 0.0005) break;
      t += max(d * 0.9, 0.0008);
      if (t > 0.7) break;
    }
    vec3 nE = uRot * normalAt(e);
    vec3 eW = uRot * e + uPos;
    vec3 ro2 = refract(rt, -nE, IOR);
    if (dot(ro2, ro2) < 0.01) ro2 = reflect(rt, -nE); // total internal reflection: it bounces back inside
    float tb = (eW.z + BACK) / max(-ro2.z, 0.08);
    vec3 q = eW + ro2 * tb;
    return vec2(q.x - q0.x, q0.y - q.y) * uScale * uPower * AMP;
  }

  void main() {
    vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
    vec3 base = bgAt(px);
    if (px.x < uBox.x || px.y < uBox.y || px.x > uBox.z || px.y > uBox.w) {
      fragColor = vec4(base, 1.0);
      return;
    }

    vec3 ro = vec3(0.0, 0.0, CAM);
    vec2 w = vec2(px.x - uCenter.x, uCenter.y - px.y) / uScale;
    vec3 rd = normalize(vec3(w, 0.0) - ro);
    mat3 RT = transpose(uRot);
    vec3 roO = RT * (ro - uPos);
    vec3 rdO = RT * rd;

    // only march inside the logo's box
    vec3 bmax = vec3(0.52, 0.5 * uAspect + 0.02, THICK + 0.005);
    vec3 inv = 1.0 / rdO;
    vec3 t0 = (-bmax - roO) * inv;
    vec3 t1 = (bmax - roO) * inv;
    vec3 tsm = min(t0, t1);
    vec3 tbg = max(t0, t1);
    float tmin = max(max(tsm.x, tsm.y), tsm.z);
    float tmax = min(min(tbg.x, tbg.y), tbg.z);
    if (tmax < max(tmin, 0.0)) {
      fragColor = vec4(base, 1.0);
      return;
    }

    float pix = 1.0 / uScale;
    float t = max(tmin, 0.0);
    float minD = 1e9;
    vec3 p = roO + rdO * t;
    vec3 pc = p;
    bool hit = false;
    for (int i = 0; i < 80; i++) {
      p = roO + rdO * t;
      float d = map(p);
      if (d < minD) { minD = d; pc = p; }
      if (d < 0.25 * pix) { hit = true; break; }
      t += max(d * 0.85, 0.0003);
      if (t > tmax) break;
    }
    float cover = hit ? 1.0 : clamp(1.0 - minD / pix, 0.0, 1.0);
    if (cover <= 0.0) {
      fragColor = vec4(base, 1.0);
      return;
    }

    vec3 pO = hit ? p : pc;
    vec3 n = uRot * normalAt(pO);
    float tb0 = (ro.z + BACK) / -rd.z;
    vec3 q0 = ro + rd * tb0;

    // clear glass: only the photo seen through it (no reflections, no shine, no colour fringes)
    vec3 col = bgAt(px + shiftThrough(rd, n, pO, RT, q0));

    // at rest the glass is only a whisper; it comes through fully while it moves
    float vis = clamp(0.2 + 1.4 * uPower, 0.0, 1.0);
    fragColor = vec4(mix(base, col, cover * vis), 1.0);
  }`;

  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
    return s;
  };
  let prog;
  try {
    prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link');
  } catch (e) {
    console.warn('[glass-logo]', e);
    return;
  }
  gl.useProgram(prog);
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, 'aPos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
  const U = {};
  ['uBg', 'uSdf', 'uBgSize', 'uBgPos', 'uRes', 'uCenter', 'uScale', 'uAspect', 'uRot', 'uPos', 'uPower', 'uBox'].forEach(
    (n) => (U[n] = gl.getUniformLocation(prog, n))
  );
  gl.uniform1i(U.uBg, 0);
  gl.uniform1i(U.uSdf, 1);

  const makeTexture = (unit) => {
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  };
  const bgTex = makeTexture(0);
  const sdfTex = makeTexture(1);

  const loadImage = (src) =>
    new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });

  // ---------------------------------------------------------------- logo distance field (from the mask PNG)
  const INF = 1e20;
  const edt1d = (f, n, d, v, z) => {
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < n; q++) {
      let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) {
        k--;
        s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < n; q++) {
      while (z[k + 1] < q) k++;
      d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
    }
  };
  const edt2d = (grid, w, h) => {
    const n = Math.max(w, h);
    const f = new Float64Array(n);
    const d = new Float64Array(n);
    const v = new Int32Array(n);
    const z = new Float64Array(n + 1);
    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h; y++) f[y] = grid[y * w + x];
      edt1d(f, h, d, v, z);
      for (let y = 0; y < h; y++) grid[y * w + x] = d[y];
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) f[x] = grid[y * w + x];
      edt1d(f, w, d, v, z);
      for (let x = 0; x < w; x++) grid[y * w + x] = d[x];
    }
  };
  let logoAspect = 0.28;
  const buildSdf = (img) => {
    const w = 1024;
    const h = Math.max(8, Math.round((w * img.naturalHeight) / img.naturalWidth));
    logoAspect = h / w;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    const a = ctx.getImageData(0, 0, w, h).data;
    const outside = new Float64Array(w * h);
    const inside = new Float64Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const isIn = a[i * 4 + 3] >= 128;
      outside[i] = isIn ? 0 : INF;
      inside[i] = isIn ? INF : 0;
    }
    edt2d(outside, w, h);
    edt2d(inside, w, h);
    const sd = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      sd[i] = outside[i] > 0 ? Math.sqrt(outside[i]) - 0.5 : 0.5 - Math.sqrt(inside[i]);
    }
    // soften the pixel steps (a blur keeps a distance field linear) and convert to logo units (width = 1)
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0;
        let cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            s += sd[yy * w + xx];
            cnt++;
          }
        }
        out[y * w + x] = s / cnt / w;
      }
    }
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, sdfTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, w, h, 0, gl.RED, gl.FLOAT, out);
  };

  // ---------------------------------------------------------------- background photo (desktop / mobile)
  let bgSize = [1, 1];
  let bgPos = [0.5, 0.5];
  let bgKey = '';
  let bgReady = false;
  const parsePos = (s) => {
    const parts = String(s || '50% 50%').split(/\s+/);
    return [num(parts[0], 50) / 100, num(parts[1], 50) / 100];
  };
  const setBackground = () => {
    const mobile = mobileQuery.matches;
    const src = mobile ? root.dataset.bgMobile : root.dataset.bgDesktop;
    if (!src || src === bgKey) return Promise.resolve();
    bgKey = src;
    bgPos = parsePos(mobile ? root.dataset.bgPosMobile : root.dataset.bgPosDesktop);
    return loadImage(src).then((img) => {
      if (bgKey !== src) return;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, bgTex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      bgSize = [img.naturalWidth, img.naturalHeight];
      bgReady = true;
      wake();
    });
  };

  // ---------------------------------------------------------------- size
  let W = 0;
  let H = 0;
  let dpr = 1;
  let logoPx = 300;
  const resize = () => {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = root.clientWidth;
    H = root.clientHeight;
    canvas.width = Math.max(1, Math.round(W * dpr));
    canvas.height = Math.max(1, Math.round(H * dpr));
    const mobile = mobileQuery.matches;
    const pct = mobile ? num(root.dataset.sizeMobile, 56) : num(root.dataset.sizeDesktop, 24);
    logoPx = Math.min((W * pct) / 100, mobile ? 520 : 560);
    wake();
  };

  // ---------------------------------------------------------------- motion
  // angles are free (full 360° turns); the logo always comes to rest facing front, on the nearest full turn
  const TURN = Math.PI * 2;
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a)); // -pi..pi
  const S = { rx: 0, ry: 0, vx: 0, vy: 0, ox: 0, oy: 0, vox: 0, voy: 0, power: 0.06 };
  const base = { rx: 0, ry: 0 }; // the full turn it rests on
  const tilt = { rx: 0, ry: 0, ox: 0, oy: 0 }; // small lean towards the mouse
  let dragging = false;
  let coasting = false;
  let hovering = false;
  let spin = null; // a scripted full turn (idle hint)
  let last = { x: 0, y: 0, t: 0 };
  let lastInteraction = performance.now();

  // 3x3 matrices, row-major while multiplying
  const mul = (A, B) => {
    const C = new Array(9);
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) C[r * 3 + c] = A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c];
    }
    return C;
  };
  // R = Ry * Rx * Rz, returned column-major for WebGL
  const rotation = (rx, ry, rz) => {
    const cx = Math.cos(rx), sx = Math.sin(rx);
    const cy = Math.cos(ry), sy = Math.sin(ry);
    const cz = Math.cos(rz), sz = Math.sin(rz);
    const Rx = [1, 0, 0, 0, cx, -sx, 0, sx, cx];
    const Ry = [cy, 0, sy, 0, 1, 0, -sy, 0, cy];
    const Rz = [cz, -sz, 0, sz, cz, 0, 0, 0, 1];
    const R = mul(mul(Ry, Rx), Rz);
    return [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]];
  };
  const apply = (m, v) => [
    m[0] * v[0] + m[3] * v[1] + m[6] * v[2],
    m[1] * v[0] + m[4] * v[1] + m[7] * v[2],
    m[2] * v[0] + m[5] * v[1] + m[8] * v[2],
  ];

  const pointerInfo = (e) => {
    const r = root.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height };
  };
  // where a free spin stops: the next full turn in the direction it is going
  const restAhead = (a, v) => {
    if (Math.abs(v) < 0.6) return Math.round(a / TURN) * TURN;
    return v > 0 ? Math.ceil(a / TURN - 0.02) * TURN : Math.floor(a / TURN + 0.02) * TURN;
  };

  root.addEventListener('pointermove', (e) => {
    const p = pointerInfo(e);
    lastInteraction = performance.now();
    if (dragging) {
      const now = performance.now();
      const dt = Math.max(8, now - last.t) / 1000;
      const k = 6.2 / Math.max(320, p.w); // a drag across the whole banner is about one full turn
      const dx = (p.x - last.x) * k;
      const dy = (p.y - last.y) * k;
      S.ry += dx;
      S.rx += dy;
      S.vy = S.vy * 0.5 + (dx / dt) * 0.5;
      S.vx = S.vx * 0.5 + (dy / dt) * 0.5;
      last = { x: p.x, y: p.y, t: now };
    } else if (e.pointerType === 'mouse') {
      hovering = true;
      const nx = clamp((p.x - p.w / 2) / (p.w / 2), -1, 1);
      const ny = clamp((p.y - p.h / 2) / (p.h / 2), -1, 1);
      tilt.ry = nx * 0.5;
      tilt.rx = ny * 0.4;
      tilt.ox = nx * 0.05;
      tilt.oy = -ny * 0.035;
    }
    wake();
  });
  root.addEventListener('pointerleave', () => {
    hovering = false;
    tilt.rx = tilt.ry = tilt.ox = tilt.oy = 0;
    wake();
  });
  root.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const p = pointerInfo(e);
    dragging = true;
    coasting = false;
    spin = null;
    S.vx = S.vy = 0;
    try {
      root.setPointerCapture(e.pointerId); // keep the drag even when the pointer leaves the banner
    } catch (err) {}
    last = { x: p.x, y: p.y, t: performance.now() };
    lastInteraction = last.t;
    wake();
  });
  const release = () => {
    if (!dragging) return;
    dragging = false;
    if (performance.now() - last.t > 90) S.vx = S.vy = 0; // held still before letting go
    S.vx = clamp(S.vx, -25, 25);
    S.vy = clamp(S.vy, -25, 25);
    coasting = true;
    lastInteraction = performance.now();
    wake();
  };
  root.addEventListener('pointerup', release);
  root.addEventListener('pointercancel', release);

  // the "it's alive" hint every few seconds while nobody plays with it: mostly a full turn, sometimes a swing
  let nextHint = performance.now() + 2500 + Math.random() * 2000;
  const hint = () => {
    const dir = Math.random() < 0.5 ? -1 : 1;
    if (Math.random() < 0.65) {
      spin = {
        t0: performance.now(),
        dur: 1900,
        from: S.ry,
        to: base.ry + dir * TURN,
        x0: S.rx,
        bump: (Math.random() - 0.5) * 0.5,
      };
    } else {
      S.vy += dir * (2.6 + Math.random() * 1.6);
      S.vx += (Math.random() - 0.5) * 1.8;
    }
    S.vox += dir * 0.05;
    wake();
  };

  // ---------------------------------------------------------------- loop
  let running = false;
  let visible = true;
  let lastT = 0;
  let shown = false;
  const ease = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
  const step = (dt, now) => {
    if (spin) {
      const u = clamp((now - spin.t0) / spin.dur, 0, 1);
      const prev = S.ry;
      S.ry = spin.from + (spin.to - spin.from) * ease(u);
      S.rx = spin.x0 + spin.bump * Math.sin(Math.PI * u);
      S.vy = (S.ry - prev) / dt;
      if (u >= 1) {
        base.ry = spin.to;
        S.vy = 0;
        spin = null;
      }
    } else if (!dragging) {
      if (coasting) {
        // a flick keeps it spinning for a while...
        const f = Math.exp(-1.6 * dt);
        S.vx *= f;
        S.vy *= f;
        S.rx += S.vx * dt;
        S.ry += S.vy * dt;
        // ...then it settles on the next full turn, facing front
        if (Math.abs(S.vx) < 3 && Math.abs(S.vy) < 3) {
          coasting = false;
          base.ry = restAhead(S.ry, S.vy);
          base.rx = restAhead(S.rx, S.vx);
        }
      } else {
        const k = 12;
        const c = 5;
        S.vx += (k * (base.rx + tilt.rx - S.rx) - c * S.vx) * dt;
        S.vy += (k * (base.ry + tilt.ry - S.ry) - c * S.vy) * dt;
        S.rx += S.vx * dt;
        S.ry += S.vy * dt;
      }
    }
    S.vox += (18 * (tilt.ox - S.ox) - 6 * S.vox) * dt;
    S.voy += (18 * (tilt.oy - S.oy) - 6 * S.voy) * dt;
    S.ox += S.vox * dt;
    S.oy += S.voy * dt;
    const target = clamp(
      0.06 +
        1.5 * (Math.abs(wrap(S.rx)) + Math.abs(wrap(S.ry))) +
        0.06 * (Math.abs(S.vx) + Math.abs(S.vy)) +
        3 * (Math.abs(S.ox) + Math.abs(S.oy)),
      0.06,
      1
    );
    S.power += (target - S.power) * Math.min(1, dt * 8);
    const settled =
      !dragging &&
      !coasting &&
      !spin &&
      Math.abs(S.vx) + Math.abs(S.vy) < 0.003 &&
      Math.abs(S.rx - base.rx - tilt.rx) + Math.abs(S.ry - base.ry - tilt.ry) < 0.0015 &&
      Math.abs(S.vox) + Math.abs(S.voy) < 0.002 &&
      Math.abs(target - S.power) < 0.003;
    if (settled) {
      // forget the full turns so the numbers stay small
      S.rx -= base.rx;
      S.ry -= base.ry;
      base.rx = 0;
      base.ry = 0;
    }
    return settled;
  };

  const draw = () => {
    if (!bgReady) return;
    gl.viewport(0, 0, canvas.width, canvas.height);
    const rz = Math.sin(S.ry) * 0.05;
    const m = rotation(S.rx, S.ry, rz);
    const scale = logoPx * dpr;
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    // screen box of the glass (corners of its bounding box, in perspective)
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const hx = 0.52, hy = logoAspect * 0.5 + 0.02, hz = 0.055;
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
      const p = apply(m, [sx * hx, sy * hy, sz * hz]);
      p[0] += S.ox;
      p[1] += S.oy;
      const k = 6.0 / Math.max(0.5, 6.0 - p[2]);
      const X = cx + p[0] * k * scale;
      const Y = cy - p[1] * k * scale;
      minX = Math.min(minX, X); maxX = Math.max(maxX, X);
      minY = Math.min(minY, Y); maxY = Math.max(maxY, Y);
    }
    gl.uniform2f(U.uBgSize, bgSize[0], bgSize[1]);
    gl.uniform2f(U.uBgPos, bgPos[0], bgPos[1]);
    gl.uniform2f(U.uRes, canvas.width, canvas.height);
    gl.uniform2f(U.uCenter, cx, cy);
    gl.uniform1f(U.uScale, scale);
    gl.uniform1f(U.uAspect, logoAspect);
    gl.uniformMatrix3fv(U.uRot, false, new Float32Array(m));
    gl.uniform3f(U.uPos, S.ox, S.oy, 0);
    gl.uniform1f(U.uPower, S.power);
    gl.uniform4f(U.uBox, minX - 6, minY - 6, maxX + 6, maxY + 6);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (!shown) {
      shown = true;
      canvas.classList.add('is-ready');
    }
  };

  const frame = (now) => {
    if (!running) return;
    const dt = Math.min(1 / 30, Math.max(0.001, (now - lastT) / 1000 || 0.016));
    lastT = now;
    const settled = step(dt, now);
    draw();
    if (settled || !visible || document.hidden) {
      running = false;
      return;
    }
    requestAnimationFrame(frame);
  };
  function wake() {
    if (running || !visible || document.hidden) return;
    running = true;
    lastT = performance.now();
    requestAnimationFrame(frame);
  }

  // idle hints are scheduled on a slow timer, so nothing runs between them
  setInterval(() => {
    if (reduced || !visible || document.hidden || dragging || hovering || !bgReady) return;
    const now = performance.now();
    if (now < nextHint || now - lastInteraction < 3500) return;
    nextHint = now + 4500 + Math.random() * 3500;
    hint();
  }, 500);

  if ('IntersectionObserver' in window) {
    new IntersectionObserver((entries) => {
      visible = entries[0].isIntersecting;
      if (visible) wake();
    }).observe(root);
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) wake();
  });
  canvas.addEventListener('webglcontextlost', () => {
    running = false;
    canvas.remove();
  });

  // ---------------------------------------------------------------- start
  resize();
  if ('ResizeObserver' in window) new ResizeObserver(resize).observe(root);
  else window.addEventListener('resize', resize);
  const onBreakpoint = () => {
    resize();
    setBackground();
  };
  if (mobileQuery.addEventListener) mobileQuery.addEventListener('change', onBreakpoint);
  else if (mobileQuery.addListener) mobileQuery.addListener(onBreakpoint);

  const start = () =>
    loadImage(root.dataset.mask)
      .then((img) => {
        buildSdf(img);
        return setBackground();
      })
      .then(() => {
        draw();
        wake();
      })
      .catch((e) => console.warn('[glass-logo]', e));
  if ('requestIdleCallback' in window) requestIdleCallback(start, { timeout: 1200 });
  else setTimeout(start, 200);
})();
