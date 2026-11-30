const test = require('node:test');
const assert = require('node:assert/strict');
const { applyEnergy, DEFAULT_EFFECT, coverCrop, outputSize, paramsAtTime, DEFAULT_MOTION, canvasSize, paddingFor, keyframeStops } = require('../dist');

/** Image where every pixel encodes its own x in R and y in G. */
function gradient(w, h) {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      px[i] = x; px[i + 1] = y; px[i + 2] = 0; px[i + 3] = 255;
    }
  return px;
}
const at = (px, w, x, y) => Array.from(px.slice((y * w + x) * 4, (y * w + x) * 4 + 4));

test('straight/left copies the axis column across the left side only', () => {
  const w = 11, h = 5, src = gradient(w, h);
  const out = applyEnergy(src, w, h, { ...DEFAULT_EFFECT, area: 'left', axis: 0.5, blending: 0 });
  for (let y = 0; y < h; y++) {
    assert.deepEqual(at(out, w, 0, y), [5, y, 0, 255]);
    assert.deepEqual(at(out, w, 4, y), [5, y, 0, 255]);
    assert.deepEqual(at(out, w, 8, y), [8, y, 0, 255]); // untouched
  }
});

test('right and bottom affect the opposite side; top streaks vertically', () => {
  const w = 11, h = 11, src = gradient(w, h);
  const right = applyEnergy(src, w, h, { ...DEFAULT_EFFECT, area: 'right', axis: 0.5, blending: 0 });
  assert.deepEqual(at(right, w, 10, 3), [5, 3, 0, 255]);
  assert.deepEqual(at(right, w, 1, 3), [1, 3, 0, 255]);
  const top = applyEnergy(src, w, h, { ...DEFAULT_EFFECT, area: 'top', axis: 0.3, blending: 0 });
  assert.deepEqual(at(top, w, 7, 0), [7, 3, 0, 255]);
  assert.deepEqual(at(top, w, 7, 9), [7, 9, 0, 255]);
  const bottom = applyEnergy(src, w, h, { ...DEFAULT_EFFECT, area: 'bottom', axis: 0.3, blending: 0 });
  assert.deepEqual(at(bottom, w, 7, 10), [7, 3, 0, 255]);
});

test('full streaks both sides', () => {
  const w = 11, h = 3, src = gradient(w, h);
  const out = applyEnergy(src, w, h, { ...DEFAULT_EFFECT, area: 'full', axis: 0.2, blending: 0 });
  assert.equal(at(out, w, 0, 1)[0], 2);
  assert.equal(at(out, w, 10, 1)[0], 2);
});

test('blending fades from the original near the axis', () => {
  const w = 101, h = 2, src = gradient(w, h);
  const out = applyEnergy(src, w, h, { ...DEFAULT_EFFECT, area: 'right', axis: 0, blending: 0.5 });
  assert.equal(at(out, w, 100, 0)[0], 0); // fully streaked far away
  const mid = at(out, w, 25, 0)[0];
  assert.ok(mid > 0 && mid < 25, `expected partial blend, got ${mid}`);
});

test('angle mode tilts the sampled row with distance', () => {
  const w = 21, h = 21, src = gradient(w, h);
  const out = applyEnergy(src, w, h, { ...DEFAULT_EFFECT, mode: 'angle', angle: 45, area: 'left', axis: 0.5, blending: 0 });
  // 10px left of the axis with tan(45)=1 samples 10 rows above.
  assert.deepEqual(at(out, w, 0, 15), [10, 5, 0, 255]);
});

test('flare mode converges toward the centre far from the axis', () => {
  const w = 21, h = 21, src = gradient(w, h);
  const out = applyEnergy(src, w, h, { ...DEFAULT_EFFECT, mode: 'flare', flare: 1, area: 'left', axis: 0.5, blending: 0 });
  const g = at(out, w, 0, 0)[1];
  assert.ok(g > 0 && g < 10, `expected row sampled toward centre, got ${g}`);
});

test('accepts plain Uint8Array (sharp buffers)', () => {
  const src = new Uint8Array(gradient(4, 4));
  const out = applyEnergy(src, 4, 4, DEFAULT_EFFECT);
  assert.equal(out.length, 64);
});

test('aspect helpers', () => {
  assert.deepEqual(coverCrop({ width: 400, height: 400 }, 16 / 9), { sx: 0, sy: 88, sw: 400, sh: 225 });
  assert.deepEqual(outputSize({ preset: '1:1', customWidth: 0, customHeight: 0 }, { width: 4000, height: 3000 }, 1000), { width: 1000, height: 1000 });
  assert.deepEqual(outputSize({ preset: 'custom', customWidth: 1200, customHeight: 628 }, { width: 4000, height: 3000 }, 4096), { width: 1200, height: 628 });
});

test('motion sweep stays within bounds and returns to start each cycle', () => {
  const base = { ...DEFAULT_EFFECT, axis: 0.5 };
  const motion = { ...DEFAULT_MOTION, type: 'sweep', amount: 1, duration: 2 };
  for (let t = 0; t < 4; t += 0.1) {
    const a = paramsAtTime(base, motion, t).axis;
    assert.ok(a >= 0 && a <= 1);
  }
  assert.equal(paramsAtTime(base, motion, 0).axis, paramsAtTime(base, motion, 2).axis);
});

// ---- Features added with the creative controls ----
const { normalizeEffect, MAX_EXTRA_AXES, keyframeOf, cropFor } = require('../dist');
const solid = (w, h, rgb) => {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) px.set([...rgb, 255], i * 4);
  return px;
};

test('length stops the streaks partway; the photo shows past them', () => {
  const w = 101, h = 2, src = gradient(w, h);
  const out = applyEnergy(src, w, h, { ...DEFAULT_EFFECT, area: 'right', axis: 0, blending: 0, length: 0.5 });
  assert.equal(at(out, w, 40, 0)[0], 0); // streaked (axis column is x=0)
  assert.equal(at(out, w, 80, 0)[0], 80); // beyond the length: original
});

test('fade thins the streaks towards their end', () => {
  const w = 101, h = 2, src = gradient(w, h);
  const out = applyEnergy(src, w, h, { ...DEFAULT_EFFECT, area: 'right', axis: 0, blending: 0, fade: 1 });
  assert.equal(at(out, w, 2, 0)[0] < 3, true); // nearly pure streak near the axis
  assert.ok(at(out, w, 95, 0)[0] > 85, 'far end is almost the photo again');
});

test('a protect mask keeps the photo where it is set', () => {
  const w = 11, h = 2, src = gradient(w, h);
  const mask = new Uint8Array(w * h);
  mask[2] = 255;
  const out = applyEnergy(src, w, h, { ...DEFAULT_EFFECT, area: 'left', axis: 0.5, blending: 0 }, undefined, { mask });
  assert.equal(at(out, w, 2, 0)[0], 2); // protected
  assert.equal(at(out, w, 1, 0)[0], 5); // streaked
});

test('layer output is just the streaks, transparent elsewhere', () => {
  const w = 11, h = 2, src = gradient(w, h);
  const out = applyEnergy(src, w, h, { ...DEFAULT_EFFECT, area: 'left', axis: 0.5, blending: 0 }, undefined, { layer: true });
  assert.deepEqual(at(out, w, 1, 0), [5, 0, 0, 255]);
  assert.equal(at(out, w, 9, 0)[3], 0);
});

test('extra axes streak too, and are capped', () => {
  const w = 21, h = 2, src = gradient(w, h);
  const out = applyEnergy(src, w, h, {
    ...DEFAULT_EFFECT, area: 'left', axis: 0.25, blending: 0, extraAxes: [{ area: 'right', axis: 0.75 }],
  });
  assert.equal(at(out, w, 0, 0)[0], 5);
  assert.equal(at(out, w, 20, 0)[0], 15);
  assert.equal(at(out, w, 10, 0)[0], 10); // between the axes: untouched
  const many = Array.from({ length: 6 }, () => ({ area: 'left', axis: 0.5 }));
  assert.equal(normalizeEffect({ extraAxes: many }).extraAxes.length, MAX_EXTRA_AXES);
});

test('burst leaves the inside of the ring alone and streaks outside it', () => {
  const w = 41, h = 41, src = gradient(w, h);
  const out = applyEnergy(src, w, h, { ...DEFAULT_EFFECT, mode: 'burst', axis: 0.2, blending: 0 });
  assert.deepEqual(at(out, w, 20, 20), [20, 20, 0, 255]);
  // Straight right of the centre, far out: sampled from the ring at radius ≈ 0.2 × half diagonal ≈ 5.8 px.
  const r = at(out, w, 40, 20)[0];
  assert.ok(r >= 25 && r <= 27, `expected the ring color, got ${r}`);
});

test('mirror reflects the other side of the axis', () => {
  const w = 21, h = 2, src = gradient(w, h);
  const out = applyEnergy(src, w, h, { ...DEFAULT_EFFECT, mode: 'mirror', area: 'left', axis: 0.5, blending: 0 });
  assert.ok(at(out, w, 9, 0)[0] >= 10, 'just left of the axis shows what is just right of it');
});

test('wave and color settings change the streaks', () => {
  const w = 31, h = 31;
  const src = gradient(w, h);
  const plain = applyEnergy(src, w, h, { ...DEFAULT_EFFECT, area: 'left', axis: 0.9, blending: 0 });
  const wave = applyEnergy(src, w, h, { ...DEFAULT_EFFECT, mode: 'wave', wave: 1, area: 'left', axis: 0.9, blending: 0 });
  assert.notDeepEqual(Array.from(plain), Array.from(wave));
  const grey = solid(4, 2, [128, 128, 128]);
  const tinted = applyEnergy(grey, 4, 2, { ...DEFAULT_EFFECT, area: 'left', axis: 1, blending: 0, tintAmount: 1, tintStart: '#ff0000', tintEnd: '#ff0000' });
  assert.ok(at(tinted, 4, 0, 0)[0] > 200 && at(tinted, 4, 0, 0)[1] < 10, 'grey takes the tint');
  const desat = applyEnergy(solid(4, 2, [255, 0, 0]), 4, 2, { ...DEFAULT_EFFECT, area: 'left', axis: 1, blending: 0, saturation: 0 });
  const [r, g] = at(desat, 4, 0, 0);
  assert.ok(Math.abs(r - g) < 2, 'saturation 0 is grey');
  const glow = applyEnergy(grey, 4, 2, { ...DEFAULT_EFFECT, area: 'left', axis: 1, blending: 0, glow: 1 });
  assert.ok(at(glow, 4, 3, 0)[0] > 128, 'glow brightens near the axis');
});

test('older settings without the new fields render as before', () => {
  const w = 11, h = 5, src = gradient(w, h);
  const { mode, area, axis, blending, angle, flare, sampleOffset } = DEFAULT_EFFECT;
  const old = applyEnergy(src, w, h, { mode, area, axis, blending, angle, flare, sampleOffset });
  assert.deepEqual(Array.from(old), Array.from(applyEnergy(src, w, h, DEFAULT_EFFECT)));
});

test('keyframes move from the start look to the end look', () => {
  const motion = { ...DEFAULT_MOTION, type: 'keyframes', loop: 'loop', easing: false, duration: 2,
    keyframes: { from: { axis: 0.2, hue: 0 }, to: { axis: 0.8, hue: 90 } } };
  const mid = paramsAtTime(DEFAULT_EFFECT, motion, 1);
  assert.ok(Math.abs(mid.axis - 0.5) < 1e-9);
  assert.ok(Math.abs(mid.hue - 45) < 1e-9);
  assert.equal(paramsAtTime(DEFAULT_EFFECT, motion, 0).axis, 0.2);
  assert.equal(keyframeOf(DEFAULT_EFFECT).axis, DEFAULT_EFFECT.axis);
});

test('crops centre on the focus point as far as the image allows', () => {
  const src = { width: 2000, height: 1000 };
  assert.equal(coverCrop(src, 1).sx, 500);
  assert.equal(coverCrop(src, 1, 0.9, 0.5).sx, 1000); // clamped to the right edge
  assert.equal(coverCrop(src, 1, 0.3, 0.5).sx, 100);
  assert.equal(cropFor({ preset: '1:1', customWidth: 1, customHeight: 1, focusX: 0 }, src).sx, 0);
});

/** Flat image of one color. */
function flat(w, h, rgb) {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < px.length; i += 4) {
    px[i] = rgb[0]; px[i + 1] = rgb[1]; px[i + 2] = rgb[2]; px[i + 3] = 255;
  }
  return px;
}
/** Left half one color, right half another. */
function halves(w, h, left, right) {
  const px = flat(w, h, right);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w / 2; x++) {
      const i = (y * w + x) * 4;
      px[i] = left[0]; px[i + 1] = left[1]; px[i + 2] = left[2];
    }
  return px;
}

test('opacity 0 leaves the photo, 0.5 goes half way', () => {
  const w = 11, h = 3, src = gradient(w, h);
  const none = applyEnergy(src, w, h, { ...DEFAULT_EFFECT, axis: 0.5, blending: 0, opacity: 0 });
  assert.deepEqual(Array.from(none), Array.from(src));
  const half = applyEnergy(src, w, h, { ...DEFAULT_EFFECT, axis: 0.5, blending: 0, opacity: 0.5 });
  assert.equal(at(half, w, 1, 1)[0], 3); // 1 + (5 - 1) * 0.5
});

test('blend modes: screen only lightens, multiply only darkens', () => {
  // Top half grey 100, bottom half grey 200: streaks from the bottom row over the top.
  const w = 4, h = 4, src = flat(w, h, [100, 100, 100]);
  for (let i = 2 * w * 4; i < src.length; i += 4) src[i] = src[i + 1] = src[i + 2] = 200;
  const opts = { ...DEFAULT_EFFECT, area: 'top', axis: 1, blending: 0 };
  const normal = at(applyEnergy(src, w, h, opts), w, 1, 0)[0];
  const screen = at(applyEnergy(src, w, h, { ...opts, blend: 'screen' }), w, 1, 0)[0];
  const multiply = at(applyEnergy(src, w, h, { ...opts, blend: 'multiply' }), w, 1, 0)[0];
  assert.equal(normal, 200);
  assert.ok(screen > normal, `screen ${screen}`);
  assert.ok(multiply < 100, `multiply ${multiply}`);
});

test('grain changes streak pixels the same way every time, and never the photo', () => {
  const w = 20, h = 10, src = flat(w, h, [128, 128, 128]);
  const opts = { ...DEFAULT_EFFECT, area: 'left', axis: 0.5, blending: 0, grain: 1 };
  const a = applyEnergy(src, w, h, opts);
  const b = applyEnergy(src, w, h, opts);
  assert.deepEqual(Array.from(a), Array.from(b));
  const streak = new Set();
  for (let y = 0; y < h; y++) for (let x = 0; x < 9; x++) streak.add(at(a, w, x, y)[0]);
  assert.ok(streak.size > 5, 'grain varies');
  assert.deepEqual(at(a, w, 15, 4), [128, 128, 128, 255]);
});

test('softness smooths a hard stripe across the streaks', () => {
  // Rows alternate dark and light, so left streaks are hard stripes; softness blends neighboring rows.
  const w = 200, h = 200, src = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, v = y % 20 < 10 ? 0 : 255;
    src[i] = src[i + 1] = src[i + 2] = v; src[i + 3] = 255;
  }
  const opts = { ...DEFAULT_EFFECT, area: 'left', axis: 0.8, blending: 0 };
  const hard = applyEnergy(src, w, h, opts);
  const soft = applyEnergy(src, w, h, { ...opts, softness: 1 });
  assert.equal(at(hard, w, 50, 9)[0], 0);
  const v = at(soft, w, 50, 9)[0];
  assert.ok(v > 40 && v < 215, `softened edge ${v}`);
});

test('color split pulls red and blue apart across the streaks', () => {
  const w = 200, h = 200, src = flat(w, h, [0, 0, 0]);
  // One white row: horizontal streaks make a white line; red and blue land on rows either side.
  for (let x = 0; x < w; x++) { const i = (100 * w + x) * 4; src[i] = src[i + 1] = src[i + 2] = 255; }
  const out = applyEnergy(src, w, h, { ...DEFAULT_EFFECT, area: 'left', axis: 0.8, blending: 0, rgbSplit: 1 });
  const k = Math.round(0.012 * 200);
  assert.equal(at(out, w, 50, 100 - k)[0], 255); // red, from k rows below
  assert.equal(at(out, w, 50, 100 - k)[2], 0);
  assert.equal(at(out, w, 50, 100 + k)[2], 255); // blue, from k rows above
  assert.equal(at(out, w, 50, 100 + k)[0], 0);
});

test('curve bends the edge: the middle row moves, the ends stay', () => {
  const w = 101, h = 41, src = gradient(w, h);
  const out = applyEnergy(src, w, h, { ...DEFAULT_EFFECT, area: 'left', axis: 0.5, blending: 0, curve: 1, curveAt: 0.5 });
  // Ends of the axis: edge at x = 50, so x = 60 is untouched.
  assert.deepEqual(at(out, w, 60, 0), [60, 0, 0, 255]);
  // Middle: the edge has moved right by a quarter of the width (25 px), to x = 75, so x = 60 is now streaked.
  assert.equal(at(out, w, 60, 20)[0], 75);
  assert.deepEqual(at(out, w, 90, 20), [90, 20, 0, 255]);
  // At full length the streaks still reach the frame edge on the bent rows.
  assert.equal(at(out, w, 0, 20)[0], 75);
});

test('canvas extension: the crop works on the extended canvas', () => {
  const source = { width: 100, height: 100 };
  const aspect = { preset: 'original', customWidth: 1, customHeight: 1, extend: { top: 0, right: 0.5, bottom: 0, left: 0.5, fill: 'edge', color: '#000000' } };
  assert.deepEqual(paddingFor(aspect, source), { top: 0, right: 50, bottom: 0, left: 50 });
  assert.deepEqual(canvasSize(aspect, source), { width: 200, height: 100 });
  assert.deepEqual(cropFor(aspect, source), { sx: 0, sy: 0, sw: 200, sh: 100 });
  // 16:9 of a square photo needs no zoom once it's extended wide enough.
  assert.deepEqual(cropFor({ ...aspect, preset: '16:9' }, source), { sx: 11, sy: 0, sw: 178, sh: 100 });
  assert.deepEqual(outputSize({ ...aspect, preset: '16:9' }, source, 4096), { width: 178, height: 100 });
});

test('keyframe timeline: values pass through every stop with their easing', () => {
  const motion = {
    ...DEFAULT_MOTION, type: 'keyframes', loop: 'loop', easing: false, duration: 1,
    keyframes: { stops: [{ at: 1, values: { axis: 0 } }, { at: 0, values: { axis: 0 } }, { at: 0.5, values: { axis: 1 }, ease: 'ease-in' }] },
  };
  assert.deepEqual(keyframeStops(motion).map((s) => s.at), [0, 0.5, 1]);
  const axisAt = (t) => paramsAtTime({ ...DEFAULT_EFFECT }, motion, t).axis;
  assert.equal(axisAt(0.5), 1);
  assert.ok(Math.abs(axisAt(0.25) - 0.25) < 1e-9); // ease-in: half way in time is a quarter of the way
  assert.ok(Math.abs(axisAt(0.75) - 0.5) < 1e-9); // linear back down
  // The older from / to form still works.
  const old = { ...motion, keyframes: { from: { axis: 0 }, to: { axis: 1 } } };
  assert.ok(Math.abs(paramsAtTime({ ...DEFAULT_EFFECT }, old, 0.5).axis - 0.5) < 1e-9);
});
