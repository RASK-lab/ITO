/*
 * desk_ambient.js — 机の絵に、ごく控えめな動きを付ける（依存なし、WebGL）。
 *
 *   const amb = createDeskAmbient(canvas, { imageUrl, assetsBase, intensity });
 *   amb.start();              // ゆっくり動き出す
 *   amb.stop();               // ゆっくり静まって、確定した絵そのものに戻って止まる
 *   amb.setIntensity(0.6);    // 0 = 確定した絵そのもの、1 = 既定、上限 2
 *   amb.destroy();
 *
 * 動かす物: 葉の影のそよぎ / 光のゆらぎ / 光の筋のゆらめき / 塵 / 窓の外の葉。
 * 強さ 0、または止めた状態では、絵の画素をそのまま出す（1 倍で描くときは画素単位で同じ）。
 *
 * 触る DOM は、渡された canvas 1 枚だけ。canvas の大きさは CSS で決めておくこと（縦横比は絵と同じ 3:2）。
 * 素材（assets/ の shade.png, mask_a.png, mask_b.png）は assets/build_assets.py が作る。
 */

// 中央の幅を縮める: 左右の端にある物（便箋・封筒・インク瓶・万年筆・押し花）は元の幅のまま、
// そのあいだ（x=300〜1100）だけを横に s 倍にする。境目の 100 画素ほどは、なめらかにつなぐ。
// 窓の開く部分（x=309〜849）は「一定」の範囲に入るので、一様に s 倍になる。
export const SQUEEZE_ZONE = [200, 300, 1100, 1190];
const segInt = (x, a, b) => { const L = b - a, t = Math.min(1, Math.max(0, (x - a) / L)); return L * (t * t * t - 0.5 * t * t * t * t) + Math.max(x - b, 0); };
/** 元の絵の x（幅 1536 の画素）を、縮めたあとの x にする。squeezeX(1536, s) が縮めたあとの幅 */
export function squeezeX(x, s, zone = SQUEEZE_ZONE) {
  return x + (s - 1) * (segInt(x, zone[0], zone[1]) - segInt(x, zone[2], zone[3]));
}
/** 縦横比（幅 ÷ 高さ）に絵の幅を合わせるための s。絵は 3:2。minS より縮めない（それより細い画面では左右が切れる） */
export function squeezeForAspect(aspect, minS = 0.72, zone = SQUEEZE_ZONE) {
  const cut = (zone[2] - zone[1]) + 0.5 * (zone[1] - zone[0]) + 0.5 * (zone[3] - zone[2]);   // s を 1 下げると減る幅
  return Math.min(1, Math.max(minS, 1 - (1536 - 1024 * aspect) / cut));
}

const GLSL_SQUEEZE = `
uniform vec4 u_zone;         // 縮める範囲（絵の画素）
uniform float u_sq;          // 中央の縮め方（1 = そのまま）
float segInt(float x, float a, float b) {
  float L = b - a, t = clamp((x - a) / L, 0.0, 1.0);
  return L * (t * t * t - 0.5 * t * t * t * t) + max(x - b, 0.0);
}
float squeezeX(float x) { return x + (u_sq - 1.0) * (segInt(x, u_zone.x, u_zone.y) - segInt(x, u_zone.z, u_zone.w)); }`;

const DEFAULTS = {
  imageUrl: null,            // 机の絵。省くと assetsBase + 'desk.png'
  assetsBase: './assets/',   // shade.png, mask_a.png, mask_b.png の置き場所
  assetUrls: null,           // { shade, maskA, maskB } を個別に指定するとき（data URL でもよい）
  intensity: 1,              // 全体の強さ
  layers: null,              // { leaf, light, shaft, dust, window } の入切。省くと全部入
  strength: null,            // 層ごとの強さの倍率。省くと全部 1
  fadeSeconds: 1.2,          // 動き出し・止まるときに掛ける時間
  maxScale: 1,               // canvas の画素数の上限（絵の画素数に対する倍率）。絵より細かく描いても得る物が無い
  maxDpr: 2,
  minFilter: 'linear',       // 縮めて描くときの補間。'linear' は Chrome の <img> の縮小と同じ結果になる。'mipmap' は WebGL2 のときだけ効く
  dustCount: 100,
  respectReducedMotion: true,
  autoPause: true,           // タブが隠れたとき・canvas が画面の外のときは止める
  startTime: 0,
  squeeze: 1,                // 中央の幅の縮め方（1 = そのまま）。左右の端の物は縮めず、中央だけを横に詰める
  squeezeZone: SQUEEZE_ZONE, // 縮める範囲（幅 1536 の絵の x）: [縮め始め, ここから一定, ここまで一定, 縮め終わり]
};

const LAYERS = ['leaf', 'light', 'shaft', 'dust', 'window'];

// 光の筋（clarity.py と同じ: 中心, 幅, 濃さ）と、筋ごとのゆらめきの速さ・ずれ
const BANDS = [
  [-40, 34, 0.9, 0.41, 0.0],
  [120, 12, 0.6, 0.57, 1.9],
  [250, 60, 1.0, 0.36, 3.1],
  [430, 18, 0.7, 0.66, 4.4],
  [520, 90, 0.8, 0.47, 5.6],
  [700, 10, 0.5, 0.74, 0.8],
];

const QUAD_COLS = 192;
const VS_QUAD = `
attribute vec2 a_pos;        // 絵の中の位置（0..1、左上が (0,0)）
varying vec2 v_uv;
uniform vec2 u_size;
${GLSL_SQUEEZE}
void main() {
  v_uv = a_pos;
  float x = squeezeX(a_pos.x * u_size.x) / squeezeX(u_size.x);
  gl_Position = vec4(x * 2.0 - 1.0, 1.0 - a_pos.y * 2.0, 0.0, 1.0);
}`;

const GLSL_WIND = `
// 風の強さ。ふだんは弱く、ときどき強くなって、また静まる（0..1）
float gust(float t) {
  float n = 0.5 + 0.22 * sin(t * 0.31) + 0.17 * sin(t * 0.47 + 1.7) + 0.11 * sin(t * 0.83 + 4.2);
  return smoothstep(0.40, 0.80, n);
}`;

const FS_MAIN = `
precision highp float;
varying vec2 v_uv;
uniform sampler2D u_img;     // 確定した絵
uniform sampler2D u_shade;   // 影の層（木目を消した絵）
uniform sampler2D u_maskA;   // R=葉の影 G=日なた B=光の筋の濃さ
uniform sampler2D u_maskB;   // R=窓の外の葉 G=塵 B=木漏れ日
uniform vec2 u_size;         // 絵の大きさ（画素）
uniform float u_time;
uniform float u_leaf, u_light, u_shaft, u_win;   // 層ごとの強さ（0 で切）
const vec3 LEMON = vec3(1.0, 0.97, 0.80);
${GLSL_WIND}
// 光の筋 1 本。x = 絵に焼き込まれた濃さ、y = ゆらめかせた濃さ
vec2 band(float v, float uu, float br, float c, float w, float s, float om, float ph) {
  float q0 = (v - c) / w;
  float dl = u_shaft * (0.26 * br + 0.20 * sin(u_time * om * 0.55 + ph));
  float dv = u_shaft * min(w * 0.10, 3.0) * sin(u_time * om * 0.35 + ph * 2.3 + uu * 0.0015);
  float q1 = (v - c - dv) / w;
  return vec2(s * exp(-q0 * q0), s * (1.0 + dl) * exp(-q1 * q1));
}
void main() {
  vec2 p = v_uv * u_size;                       // 絵の画素の座標（y は下向き）
  float breath = 0.60 * sin(u_time * 0.26) + 0.30 * sin(u_time * 0.41 + 2.0) + 0.10 * sin(u_time * 0.67 + 0.7);
  vec3 mA = texture2D(u_maskA, v_uv).rgb;
  vec3 mB = texture2D(u_maskB, v_uv).rgb;
  float tl = u_time - p.x * 0.0012;             // 風は左から右へ、少し遅れて届く
  float g = 0.60 + 0.40 * gust(tl);            // 凪でも 6 割は揺れる（止まって見えないように）

  // 5) 窓の外の葉: 絵そのものを少しずらす（机の絵では上端の帯だけ。上端の行では重みが 0。窓の絵では葉の全体）
  vec2 uv = v_uv;
  float ww = mB.r * u_win;
  if (ww > 0.0) {
    vec2 dw = vec2(1.25 * sin(tl * 0.57 + p.x * 0.010 + p.y * 0.006) + 0.4 * sin(tl * 1.05 + p.x * 0.026 - p.y * 0.013 + 1.0),
                   0.6 * sin(tl * 0.78 + p.x * 0.014 + p.y * 0.009 + 2.0)) * g;
    uv += dw * ww / u_size;
  }
  vec3 col = texture2D(u_img, uv).rgb;

  // 1) 葉の影のそよぎ: 木目は動かさず、影だけをずらす（影の層の「ずらした所 ÷ もとの所」を掛ける）
  float wl = mA.r * u_leaf;
  if (wl > 0.0) {
    float a1 = sin(tl * 0.62 + p.x * 0.006 + p.y * 0.004);
    float a2 = sin(tl * 0.97 - p.x * 0.011 + p.y * 0.013 + 1.3);
    float a3 = sin(tl * 1.90 + p.x * 0.030 - p.y * 0.020 + 2.1);
    vec2 d = g * (vec2(1.0, 0.30) * a1 * 3.4 + vec2(-0.35, 1.0) * a2 * 1.4) + g * g * vec2(0.7, -0.6) * a3 * 0.4;
    vec3 s0 = texture2D(u_shade, v_uv).rgb;
    vec3 s1 = texture2D(u_shade, v_uv + d * wl / u_size).rgb;
    col *= clamp((s1 + 0.03) / (s0 + 0.03), 0.5, 2.0);
  }

  // 2) 光のゆらぎ: 日なた全体のゆっくりした呼吸と、葉の近くの木漏れ日のむら
  float ml = mA.g * u_light;
  if (ml > 0.0) {
    float d1 = sin(p.x * 0.012 + tl * 0.27) * sin(p.y * 0.015 - tl * 0.20 + 1.0);
    float d2 = sin(dot(p, vec2(0.023, -0.011)) + tl * 0.44 + 2.0) * sin(dot(p, vec2(0.008, 0.027)) - tl * 0.31);
    float dap = (0.6 * d1 + 0.4 * d2) * mB.b * (0.45 + 0.55 * g);
    col *= 1.0 + ml * (0.05 * breath * vec3(1.0, 0.95, 0.80) + 0.05 * dap);
  }

  // 3) 光の筋のゆらめき: 焼き込まれた筋をいったん外して、濃さと位置を少し変えた筋を重ね直す（スクリーン合成）
  if (u_shaft > 0.0 && mA.b > 0.004) {
    float v = p.x * 0.87 - p.y * 0.50;
    float uu = p.x * 0.50 + p.y * 0.87;
    vec2 s = ${BANDS.map((b) => `band(v, uu, breath, ${b.map((x) => x.toFixed(2)).join(', ')})`).join('\n           + ')};
    vec3 c0 = LEMON * (0.289 * mA.b * s.x);
    vec3 c1 = LEMON * min(0.289 * mA.b * s.y, 0.9);
    col = 1.0 - (1.0 - col) * (1.0 - c1) / (1.0 - c0);
  }
  gl_FragColor = vec4(col, 1.0);
}`;

// 4) 塵: 光の筋の中を漂う小さな点。点ごとに「現れる → 漂う → 消える」を繰り返す
const VS_DUST = `
attribute vec4 a_seed;
attribute vec2 a_band;       // 属する光の筋の (中心, 幅)
uniform float u_time;
uniform vec2 u_size;
uniform float u_px;          // canvas の画素 ÷ 絵の画素
uniform float u_gain;
varying float v_alpha;
varying vec2 v_uv;
${GLSL_SQUEEZE}
float h1(float x) { return fract(sin(x * 127.1 + 311.7) * 43758.5453); }
void main() {
  float T = mix(14.0, 30.0, a_seed.z);
  float k = u_time / T + a_seed.w * 7.0;
  float cyc = floor(k), ph = k - cyc;
  float uu = mix(150.0, 1250.0, h1(a_seed.x * 91.7 + cyc * 1.37));
  float vv = a_band.x + a_band.y * (h1(a_seed.y * 57.3 + cyc * 2.11) - 0.5) * 2.2;
  vec2 pos = uu * vec2(0.50, 0.87) + vv * vec2(0.87, -0.50);
  vec2 vel = (vec2(h1(a_seed.x * 13.1 + cyc), h1(a_seed.y * 17.9 + cyc)) - 0.5) * vec2(8.0, 5.0) + vec2(1.2, -0.8);
  float tt = ph * T;
  pos += vel * (tt - 0.5 * T) + 3.0 * vec2(sin(tt * 0.70 + a_seed.x * 40.0), cos(tt * 0.53 + a_seed.y * 40.0));
  float big = step(0.86, a_seed.w);
  float rad = mix(mix(0.9, 1.9, a_seed.x), mix(4.0, 7.0, a_seed.y), big);
  float tw = 0.62 + 0.38 * sin(u_time * mix(0.6, 1.8, a_seed.y) + a_seed.x * 50.0);
  v_alpha = u_gain * smoothstep(0.0, 0.18, ph) * smoothstep(1.0, 0.80, ph) * tw * mix(mix(0.30, 0.70, a_seed.z), 0.15, big);
  v_uv = pos / u_size;
  gl_Position = vec4(squeezeX(pos.x) / squeezeX(u_size.x) * 2.0 - 1.0, 1.0 - v_uv.y * 2.0, 0.0, 1.0);
  gl_PointSize = max(rad * 4.4 * u_px, 2.0);
}`;

const FS_DUST = `
precision mediump float;
varying float v_alpha;
varying vec2 v_uv;
uniform sampler2D u_maskB;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float a = exp(-dot(q, q) * 4.84) - 0.008;
  if (a <= 0.0) discard;
  float vis = texture2D(u_maskB, v_uv).g;      // 光の筋の中でだけ見える
  gl_FragColor = vec4(vec3(1.0, 0.97, 0.80) * (a * v_alpha * vis), 1.0);
}`;

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    try {
      if (/^https?:/i.test(url) && new URL(url, location.href).origin !== location.origin) img.crossOrigin = 'anonymous';
    } catch (e) { /* 相対 URL などはそのまま */ }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('desk_ambient: 画像を読めない: ' + String(url).slice(0, 120)));
    img.src = url;
  });
}

export function createDeskAmbient(canvas, options = {}) {
  const opt = Object.assign({}, DEFAULTS, options);
  const base = opt.assetsBase.replace(/\/?$/, '/');
  const urls = Object.assign({ shade: base + 'shade.png', maskA: base + 'mask_a.png', maskB: base + 'mask_b.png' }, opt.assetUrls || {});
  const imageUrl = opt.imageUrl || base + 'desk.png';
  const layers = Object.assign({ leaf: true, light: true, shaft: true, dust: true, window: true }, opt.layers || {});
  const strength = Object.assign({ leaf: 1, light: 1, shaft: 1, dust: 1, window: 1 }, opt.strength || {});

  let intensity = clamp(opt.intensity, 0, 2);
  let squeeze = clamp(opt.squeeze, 0.4, 1);
  let time = opt.startTime, speed = 1, frozen = false;
  let wantRun = false, gain = 0;            // gain: 0 = 確定した絵そのもの、1 = 動いている
  let rafId = 0, lastNow = 0, destroyed = false;
  let pageVisible = typeof document === 'undefined' || !document.hidden, onScreen = true;
  let gl = null, glVersion = 0, res = null, images = null, contextLost = false;
  let fps = 0, fpsFrames = 0, fpsSince = 0;
  let lastError = null, renderer = '';
  // release() / restore() 用: 最後に渡された絵（作り直したあと、もう一度載せる）、手放す仕組み、手放している間に見せる止まった写し
  let lastSrc = null, loseExt = null, still = null;

  const mq = (opt.respectReducedMotion && typeof matchMedia === 'function') ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  let reduced = !!(mq && mq.matches);
  const onMq = () => { reduced = !!mq.matches; kick(); };
  if (mq) (mq.addEventListener ? mq.addEventListener('change', onMq) : mq.addListener(onMq));

  function clamp(x, a, b) { x = Number(x); return Number.isFinite(x) ? Math.min(b, Math.max(a, x)) : a; }
  const ease = (x) => x * x * (3 - 2 * x);

  // ---------------------------------------------------------------- WebGL の用意
  function compile(type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src); gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error('desk_ambient: shader: ' + gl.getShaderInfoLog(sh));
    return sh;
  }
  function program(vs, fs, attribs) {
    const pr = gl.createProgram();
    gl.attachShader(pr, compile(gl.VERTEX_SHADER, vs)); gl.attachShader(pr, compile(gl.FRAGMENT_SHADER, fs));
    attribs.forEach((name, i) => gl.bindAttribLocation(pr, i, name));
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error('desk_ambient: link: ' + gl.getProgramInfoLog(pr));
    const u = {};
    const n = gl.getProgramParameter(pr, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(pr, i); u[info.name] = gl.getUniformLocation(pr, info.name); }
    return { pr, u };
  }
  function texture(img) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    // 色を変えない: 色空間の変換なし、アルファの前乗算なし
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);   // 絵の外の画素は引き込まない
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (glVersion === 2 && opt.minFilter !== 'linear') { gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); }
    else gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    return t;
  }
  function initGL() {
    const attrs = { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, powerPreference: 'low-power' };
    if (!gl) {
      gl = canvas.getContext('webgl2', attrs); glVersion = gl ? 2 : 0;
      if (!gl) { gl = canvas.getContext('webgl', attrs) || canvas.getContext('experimental-webgl', attrs); glVersion = gl ? 1 : 0; }
    }
    if (!gl) return false;
    gl.disable(gl.DITHER); gl.disable(gl.DEPTH_TEST);
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    renderer = String(gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    const main = program(VS_QUAD, FS_MAIN, ['a_pos']);
    const dust = program(VS_DUST, FS_DUST, ['a_seed', 'a_band']);
    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    const strip = new Float32Array((QUAD_COLS + 1) * 4);
    for (let i = 0; i <= QUAD_COLS; i++) strip.set([i / QUAD_COLS, 0, i / QUAD_COLS, 1], i * 4);
    gl.bufferData(gl.ARRAY_BUFFER, strip, gl.STATIC_DRAW);
    // 塵の種（毎回同じ並び）。太い光の筋ほど、多く割り当てる
    const n = Math.max(0, opt.dustCount | 0), data = new Float32Array(n * 6);
    let seed = 20261129;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const total = BANDS.reduce((s, b) => s + b[1] * b[2], 0);
    for (let i = 0; i < n; i++) {
      let r = rnd() * total, bi = 0;
      while (bi < BANDS.length - 1 && r > BANDS[bi][1] * BANDS[bi][2]) { r -= BANDS[bi][1] * BANDS[bi][2]; bi++; }
      data.set([rnd(), rnd(), rnd(), rnd(), BANDS[bi][0], BANDS[bi][1]], i * 6);
    }
    const dustBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, dustBuf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    res = { main, dust, quad, dustBuf, dustCount: n,
            tex: { img: texture(images.img), shade: texture(images.shade), maskA: texture(images.maskA), maskB: texture(images.maskB) } };
    return true;
  }

  // ---------------------------------------------------------------- 大きさ
  function resize() {
    if (!images) return;
    const iw = images.img.naturalWidth, ih = images.img.naturalHeight;
    const dpr = Math.min((typeof devicePixelRatio === 'number' && devicePixelRatio) || 1, opt.maxDpr);
    let w = Math.round((canvas.clientWidth || iw) * dpr), h = Math.round((canvas.clientHeight || ih) * dpr);
    const s = Math.min(1, (iw * opt.maxScale) / w, (ih * opt.maxScale) / h);
    w = Math.max(1, Math.round(w * s)); h = Math.max(1, Math.round(h * s));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; return true; }
    return false;
  }

  // ---------------------------------------------------------------- 1 コマ描く
  function draw() {
    if (!images) return;
    if (!gl) {                       // WebGL が無いときは、動かない絵だけを出す
      const c2 = canvas.getContext('2d');
      if (c2) {
        const iw0 = images.img.naturalWidth, ih0 = images.img.naturalHeight, k0 = 1536 / iw0;
        const full = squeezeX(1536, squeeze, opt.squeezeZone), n = squeeze < 1 ? 256 : 1;
        for (let i = 0; i < n; i++) {
          const x0 = (i / n) * iw0, x1 = ((i + 1) / n) * iw0;
          const d0 = squeezeX(x0 * k0, squeeze, opt.squeezeZone) / full * canvas.width, d1 = squeezeX(x1 * k0, squeeze, opt.squeezeZone) / full * canvas.width;
          c2.drawImage(images.img, x0, 0, x1 - x0, ih0, d0, 0, d1 - d0 + 0.5, canvas.height);
        }
      }
      return;
    }
    if (contextLost || !res) return;
    const k = intensity * ease(gain);
    const on = (name) => (layers[name] ? k * strength[name] : 0);
    const iw = images.img.naturalWidth, ih = images.img.naturalHeight;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.disable(gl.BLEND);
    gl.useProgram(res.main.pr);
    const T = res.tex, U = res.main.u;
    [T.img, T.shade, T.maskA, T.maskB].forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); });
    gl.uniform1i(U.u_img, 0); gl.uniform1i(U.u_shade, 1); gl.uniform1i(U.u_maskA, 2); gl.uniform1i(U.u_maskB, 3);
    const zk = iw / 1536, Z = opt.squeezeZone;
    gl.uniform2f(U.u_size, iw, ih);
    gl.uniform4f(U.u_zone, Z[0] * zk, Z[1] * zk, Z[2] * zk, Z[3] * zk); gl.uniform1f(U.u_sq, squeeze);
    gl.uniform1f(U.u_time, time);
    gl.uniform1f(U.u_leaf, on('leaf')); gl.uniform1f(U.u_light, on('light'));
    gl.uniform1f(U.u_shaft, on('shaft')); gl.uniform1f(U.u_win, on('window'));
    gl.bindBuffer(gl.ARRAY_BUFFER, res.quad);
    gl.enableVertexAttribArray(0); gl.disableVertexAttribArray(1);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, (QUAD_COLS + 1) * 2);

    const dg = on('dust');
    if (dg > 0 && res.dustCount > 0) {
      const D = res.dust.u;
      gl.useProgram(res.dust.pr);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);     // スクリーン合成
      gl.uniform1i(D.u_maskB, 3);
      gl.uniform2f(D.u_size, iw, ih);
      gl.uniform4f(D.u_zone, Z[0] * zk, Z[1] * zk, Z[2] * zk, Z[3] * zk); gl.uniform1f(D.u_sq, squeeze);
      gl.uniform1f(D.u_time, time);
      gl.uniform1f(D.u_px, canvas.height / ih);
      gl.uniform1f(D.u_gain, Math.min(dg, 1.6));
      gl.bindBuffer(gl.ARRAY_BUFFER, res.dustBuf);
      gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 24, 0);
      gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 24, 16);
      gl.drawArrays(gl.POINTS, 0, res.dustCount);
      gl.disable(gl.BLEND);
    }
  }

  // ---------------------------------------------------------------- 時間を進める
  const moving = () => wantRun && !reduced;
  const canLoop = () => !destroyed && images && (!opt.autoPause || (pageVisible && onScreen)) && !contextLost && (moving() || gain > 0);
  function frame(now) {
    rafId = 0;
    if (destroyed) return;
    const dt = lastNow ? Math.min((now - lastNow) / 1000, 0.1) : 0;
    lastNow = now;
    if (!frozen) time += dt * speed;
    const target = moving() ? 1 : 0;
    if (gain !== target) {
      const step = opt.fadeSeconds > 0 ? dt / opt.fadeSeconds : 1;
      gain = target > gain ? Math.min(target, gain + step) : Math.max(target, gain - step);
    }
    draw();
    fpsFrames++;
    if (now - fpsSince >= 1000) { fps = (fpsFrames * 1000) / (now - fpsSince); fpsFrames = 0; fpsSince = now; }
    if (canLoop()) rafId = requestAnimationFrame(frame); else { lastNow = 0; fps = 0; }
  }
  function kick() {                 // 状態が変わったら呼ぶ。必要なら回し始め、不要なら 1 コマだけ描く
    if (destroyed || !images) return;
    if (canLoop()) { if (!rafId) { lastNow = 0; fpsFrames = 0; fpsSince = performance.now(); rafId = requestAnimationFrame(frame); } }
    else if (!rafId) draw();
  }

  // ---------------------------------------------------------------- 画面の状態
  const onVis = () => { pageVisible = !document.hidden; kick(); };
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVis);
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    // 大きさを変えると canvas は真っ黒に消えるので、次のコマを待たずに、ここで（画面に出る前に）描き直す。
    // 待つと、スマホでアドレスバーが動いて大きさが変わり続ける間、黒いコマが挟まって「ばちばち」する
    if (resize() || !rafId) draw();
  }) : null;
  if (ro) ro.observe(canvas);
  const io = (opt.autoPause && typeof IntersectionObserver === 'function')
    ? new IntersectionObserver((es) => { onScreen = es[es.length - 1].isIntersecting; kick(); }) : null;
  if (io) io.observe(canvas);
  const onLost = (e) => { e.preventDefault(); contextLost = true; res = null; if (rafId) { cancelAnimationFrame(rafId); rafId = 0; } };
  const onRestored = () => {
    contextLost = false;
    try { initGL(); } catch (e) { lastError = e; }
    // setImageSource で渡されていた絵を、もう一度載せる（作り直した直後は、最初に読んだ絵に戻っているため）。
    // 手放した canvas（大きさ 0）は載せない
    if (gl && res && lastSrc && !(lastSrc.width === 0 || lastSrc.height === 0)) {
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, res.tex.img);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, lastSrc);
    }
    kick();
  };
  function removeStill() { if (still) { still.width = 0; still.height = 0; still.remove(); still = null; } }
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);

  const ready = Promise.all([loadImage(imageUrl), loadImage(urls.shade), loadImage(urls.maskA), loadImage(urls.maskB)])
    .then(([img, shade, maskA, maskB]) => {
      if (destroyed) return;
      images = { img, shade, maskA, maskB };
      resize();
      try { initGL(); } catch (e) { lastError = e; gl = null; res = null; throw e; }
      draw();
      kick();
    });
  ready.catch((e) => { lastError = e; });

  return {
    ready,
    /** ゆっくり動き出す。immediate: true ですぐに既定の強さにする */
    start(o) { wantRun = true; if (o && o.immediate && !reduced) gain = 1; kick(); },
    /** ゆっくり静まって、確定した絵そのものに戻って止まる */
    stop(o) { wantRun = false; if (o && o.immediate) gain = 0; kick(); },
    setIntensity(x) { intensity = clamp(x, 0, 2); if (!rafId) draw(); },
    /** 中央の幅の縮め方（1 = そのまま）。canvas の CSS の幅も、同じ比で狭めておくこと */
    setSqueeze(x) { squeeze = clamp(x, 0.4, 1); if (!rafId) draw(); },
    /** 絵を、canvas や読み込み済みの画像から、その場で差し替える（毎コマ呼んでよい。時刻と動きはそのまま続く）。
     *  例: 昼から夜へ少しずつ変わる絵を 2D の canvas で作って渡す。大きさは元の絵と同じであること。
     *  file:// では、data URL で読んだ絵だけで作った canvas でないと渡せない */
    setImageSource(src) {
      if (src) lastSrc = src;
      if (!gl || !res || contextLost || !src) return false;
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, res.tex.img);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, src);
      if (!rafId) draw();
      return true;
    },
    /** 絵や素材を入れ替える（時刻と動きはそのまま続く）。例: 束が 1 通減った絵へ、夜の絵へ。
     *  setAssets({ imageUrl, assetUrls: { shade, maskA, maskB } })。渡した物だけ替える。絵の大きさは同じであること。
     *  読み込みが済んでから 1 コマで切り替わる。戻り値は、切り替わったときに解決する Promise */
    setAssets(o) {
      const u = (o && o.assetUrls) || {};
      const want = { img: o && o.imageUrl, shade: u.shade, maskA: u.maskA, maskB: u.maskB };
      const keys = Object.keys(want).filter((k) => want[k]);
      return Promise.all(keys.map((k) => loadImage(want[k]))).then((loaded) => {
        if (destroyed || !images) return;
        keys.forEach((k, i) => {
          images[k] = loaded[i];
          if (gl && res && !contextLost) { gl.deleteTexture(res.tex[k]); res.tex[k] = texture(loaded[i]); }
        });
        resize();
        if (!rafId) draw();
      });
    },
    /** 層の入切。例: setLayers({ dust: false }) */
    setLayers(o) { LAYERS.forEach((n) => { if (o && n in o) layers[n] = !!o[n]; }); if (!rafId) draw(); },
    /** 層ごとの強さの倍率。例: setStrength({ leaf: 1.5 }) */
    setStrength(o) { LAYERS.forEach((n) => { if (o && n in o) strength[n] = clamp(o[n], 0, 4); }); if (!rafId) draw(); },
    /** 確かめるための物: 時刻を決める・時刻を止める（動きは付いたまま）・速さを変える */
    setTime(t) { time = Number(t) || 0; if (!rafId) draw(); },
    setFrozen(b) { frozen = !!b; },
    setSpeed(x) { speed = clamp(x, 0, 16); },
    getTime() { return time; },
    getStats() { return { fps, running: !!rafId, moving: moving(), reducedMotion: reduced, gain, intensity, webgl: glVersion, renderer, width: canvas.width, height: canvas.height, error: lastError ? String(lastError.message || lastError) : null }; },
    /** 1 コマを描くのに掛かる時間（ミリ秒）を測る。描画が終わるまで待つので、確かめるとき専用 */
    measure(frames) {
      if (!gl || !res) return null;
      const n = frames || 60, px = new Uint8Array(4), keep = [time, gain];
      gain = 1;
      draw(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const t0 = performance.now();
      for (let i = 0; i < n; i++) { time += 1 / 60; draw(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
      const ms = (performance.now() - t0) / n;
      time = keep[0]; gain = keep[1]; draw();
      return ms;
    },
    /** GPU に載せた絵と描く場所を手放す（スマホで、重い演出の間だけメモリを空けるため）。
     *  手放す直前の 1 コマを、止まった写し（2D の canvas）にして、同じ位置に重ねておくので、見た目は変わらない。
     *  手放している間は動かない。restore() で作り直す。手放せたら true。
     *  画面に映っていない canvas なら release({ still: false }) で、写しを作らない */
    release(o) {
      if (destroyed || !gl || !res || contextLost || loseExt) return false;
      const ext = gl.getExtension('WEBGL_lose_context');
      if (!ext) return false;
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      if (o && o.still === false) { loseExt = ext; ext.loseContext(); return true; }
      // 描いた直後（同じ処理の中）なら、WebGL の canvas の中身を写せる
      draw();
      const copy = document.createElement('canvas');
      copy.width = canvas.width; copy.height = canvas.height;
      copy.className = canvas.className;
      copy.style.cssText = canvas.style.cssText;
      copy.setAttribute('aria-hidden', 'true');
      const c2 = copy.getContext('2d');
      if (!c2) return false;
      c2.drawImage(canvas, 0, 0);
      canvas.after(copy);
      still = copy;
      loseExt = ext;
      ext.loseContext();
      return true;
    },
    /** release() で手放した物を作り直し、1 コマ描いてから、止まった写しを外す。作り直したら解決する */
    restore() {
      if (destroyed || !loseExt) { removeStill(); return Promise.resolve(); }
      const ext = loseExt;
      loseExt = null;
      return new Promise((resolve) => {
        const done = () => {
          canvas.removeEventListener('webglcontextrestored', done);
          draw();
          removeStill();
          resolve();
        };
        const go = () => {
          // 部品の側の onRestored（作り直す）が先に呼ばれ、そのあとに done が呼ばれる
          canvas.addEventListener('webglcontextrestored', done);
          ext.restoreContext();
        };
        // 手放した知らせ（webglcontextlost）は少し遅れて届く。届く前に呼ばれたら、届いてから作り直す
        if (contextLost) go();
        else canvas.addEventListener('webglcontextlost', () => setTimeout(go, 0), { once: true });
      });
    },
    destroy() {
      destroyed = true;
      removeStill();
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVis);
      if (ro) ro.disconnect();
      if (io) io.disconnect();
      if (mq) (mq.removeEventListener ? mq.removeEventListener('change', onMq) : mq.removeListener(onMq));
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      if (gl && res) {
        Object.values(res.tex).forEach((t) => gl.deleteTexture(t));
        gl.deleteBuffer(res.quad); gl.deleteBuffer(res.dustBuf);
        gl.deleteProgram(res.main.pr); gl.deleteProgram(res.dust.pr);
      }
      res = null; images = null;
    },
  };
}

createDeskAmbient.squeezeX = squeezeX;
createDeskAmbient.squeezeForAspect = squeezeForAspect;
createDeskAmbient.SQUEEZE_ZONE = SQUEEZE_ZONE;

export default createDeskAmbient;
