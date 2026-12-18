import { shade } from '../shared/colors';

export const INK = '#1a1026';

export interface BlobLook {
  x: number;
  y: number;
  r: number;
  color: string;
  /** Stretch along `stretchAngle` (>1 = longer, <1 = squashed). Volume is kept. */
  stretch?: number;
  stretchAngle?: number;
  /** Where the googly pupils look (any length, gets clamped). */
  lookX?: number;
  lookY?: number;
  /** Animation clock in seconds, drives the wobble. */
  time?: number;
  /** Extra wobble amount (bigger after hits). */
  wobble?: number;
  /** 0..1: charging a dash (squish + red cheeks). */
  charge?: number;
  /** 0..1: just got hit (white flash + dizzy face). */
  hit?: number;
  /** 0..1: eyes bug out wide after a big hit. */
  bug?: number;
  /** Falling off the platform (screaming face). */
  falling?: boolean;
  alpha?: number;
  ghost?: boolean;
  /** Draw the soft ground shadow. */
  shadow?: boolean;
}

/** Wobbly closed outline around (0,0) of radius r. */
function bodyPath(ctx: CanvasRenderingContext2D, r: number, t: number, wobble: number) {
  const N = 28;
  ctx.beginPath();
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * Math.PI * 2;
    const k =
      1 +
      wobble * (0.045 * Math.sin(3 * a + t * 5.3) + 0.03 * Math.sin(5 * a - t * 7.1) + 0.02 * Math.sin(2 * a + t * 3.1));
    const px = Math.cos(a) * r * k;
    const py = Math.sin(a) * r * k;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

export function drawBlob(ctx: CanvasRenderingContext2D, b: BlobLook) {
  const {
    x, y, r, color,
    stretch = 1, stretchAngle = 0,
    lookX = 0, lookY = 0,
    time = 0, wobble = 1,
    charge = 0, hit = 0, falling = false, bug = 0,
    alpha = 1, ghost = false, shadow = true,
  } = b;
  ctx.save();
  ctx.globalAlpha = alpha;

  if (shadow && !ghost) {
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath();
    ctx.ellipse(x + r * 0.08, y + r * 0.55, r * 1.0, r * 0.45, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.translate(x, y);
  // Squash & stretch: scale along the stretch axis, inverse on the other one.
  const sx = stretch * (1 + charge * 0.18);
  const sy = (1 / stretch) * (1 - charge * 0.22);
  ctx.rotate(stretchAngle);
  ctx.scale(sx, sy);
  ctx.rotate(-stretchAngle);
  // While charging, sink a little (the blob squishes down).
  ctx.translate(0, charge * r * 0.12);

  const lw = Math.max(2, r * 0.13);
  bodyPath(ctx, r, time, wobble);
  if (ghost) {
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fill();
    ctx.setLineDash([r * 0.25, r * 0.18]);
    ctx.strokeStyle = color;
    ctx.lineWidth = lw * 0.7;
    ctx.stroke();
    ctx.setLineDash([]);
  } else {
    const g = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.1, 0, 0, r * 1.1);
    g.addColorStop(0, shade(color, 1.35));
    g.addColorStop(0.55, color);
    g.addColorStop(1, shade(color, 0.72));
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = INK;
    ctx.lineWidth = lw;
    ctx.stroke();
  }

  // ---- face: googly eyes + a mouth that reacts (falling > bumped > charging > happy)
  const mood = falling ? 'fall' : hit > 0.3 ? 'hit' : charge > 0.05 ? 'charge' : 'happy';
  ctx.strokeStyle = INK;
  ctx.fillStyle = INK;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = lw * 0.7;
  if (mood === 'fall') {
    // screaming "AAAH": tall open mouth with a tongue
    ctx.beginPath();
    ctx.ellipse(0, r * 0.38, r * 0.2, r * 0.3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ff6f8a';
    ctx.beginPath();
    ctx.ellipse(0, r * 0.55, r * 0.12, r * 0.09, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (mood === 'hit') {
    // dizzy "o" mouth, a bit lopsided
    ctx.beginPath();
    ctx.ellipse(r * 0.05, r * 0.4, r * 0.14, r * 0.12, 0.3, 0, Math.PI * 2);
    ctx.fill();
  } else if (mood === 'charge') {
    // gritted teeth
    const mw = r * 0.56;
    const mh = r * 0.2;
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.roundRect(-mw / 2, r * 0.26, mw, mh, mh * 0.4);
    ctx.fill();
    ctx.stroke();
    ctx.lineWidth = lw * 0.35;
    ctx.beginPath();
    ctx.moveTo(-mw / 2, r * 0.26 + mh / 2);
    ctx.lineTo(mw / 2, r * 0.26 + mh / 2);
    for (const tx of [-mw / 4, 0, mw / 4]) {
      ctx.moveTo(tx, r * 0.26);
      ctx.lineTo(tx, r * 0.26 + mh);
    }
    ctx.stroke();
  } else if (!ghost) {
    // big goofy smile
    ctx.beginPath();
    ctx.arc(0, r * 0.18, r * 0.32, Math.PI * 0.15, Math.PI * 0.85);
    ctx.stroke();
  } else {
    // ghosts: wobbly "oooo" mouth
    ctx.beginPath();
    ctx.ellipse(0, r * 0.35, r * 0.12, r * 0.16 + Math.sin(time * 6) * r * 0.03, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  if (!ghost) {
    // cheeks (redder while charging)
    ctx.fillStyle = `rgba(255,80,120,${0.35 + charge * 0.5})`;
    ctx.beginPath();
    ctx.ellipse(-r * 0.52, r * 0.22, r * 0.14, r * 0.09, 0, 0, Math.PI * 2);
    ctx.ellipse(r * 0.52, r * 0.22, r * 0.14, r * 0.09, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // googly eyes
  const ll = Math.hypot(lookX, lookY);
  const lx = ll > 1 ? lookX / ll : lookX;
  const ly = ll > 1 ? lookY / ll : lookY;
  const eyeY = -r * 0.22;
  const eyeR = r * (mood === 'fall' ? 0.36 : 0.3) * (1 + 0.5 * bug);
  for (const side of [-1, 1]) {
    const ex = side * r * 0.36 * (1 + 0.12 * bug);
    ctx.beginPath();
    ctx.arc(ex, eyeY, eyeR, 0, Math.PI * 2);
    ctx.fillStyle = ghost ? 'rgba(255,255,255,0.7)' : '#fff';
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = lw * 0.55;
    ctx.stroke();
    let px = lx;
    let py = ly;
    let pr = eyeR * 0.48;
    if (bug > 0.05) {
      // bugged-out: tiny pupils dead center in huge eyes
      px = 0;
      py = 0;
      pr = eyeR * (0.48 - 0.26 * bug);
    } else if (mood === 'hit') {
      // dizzy: pupils spin in opposite directions
      const a = time * 14 * side;
      px = Math.cos(a) * 0.7;
      py = Math.sin(a) * 0.7;
    } else if (mood === 'fall') {
      // shocked: tiny pupils staring up
      px = side * 0.1;
      py = -0.75;
      pr = eyeR * 0.28;
    }
    ctx.beginPath();
    ctx.arc(ex + px * (eyeR - pr) * 0.9, eyeY + py * (eyeR - pr) * 0.9, pr, 0, Math.PI * 2);
    ctx.fillStyle = INK;
    ctx.fill();
    if (mood === 'charge') {
      // angry eyebrows
      ctx.beginPath();
      ctx.moveTo(ex + side * eyeR * 0.9, eyeY - eyeR * 1.4); // outer end high
      ctx.lineTo(ex - side * eyeR * 0.7, eyeY - eyeR * 0.9); // inner end low: angry V
      ctx.strokeStyle = INK;
      ctx.lineWidth = lw * 0.8;
      ctx.stroke();
    } else if (mood === 'fall') {
      // raised worried eyebrows
      ctx.beginPath();
      ctx.moveTo(ex + side * eyeR * 0.8, eyeY - eyeR * 1.25); // outer end low
      ctx.lineTo(ex - side * eyeR * 0.6, eyeY - eyeR * 1.6); // inner end high: worried
      ctx.strokeStyle = INK;
      ctx.lineWidth = lw * 0.6;
      ctx.stroke();
    }
  }

  if (hit > 0 && !ghost) {
    bodyPath(ctx, r, time, wobble);
    ctx.fillStyle = `rgba(255,255,255,${hit * 0.55})`;
    ctx.fill();
  }
  ctx.restore();
}

/** Render a standalone avatar into a small canvas (lobby list, phone preview). */
export function renderAvatar(canvas: HTMLCanvasElement, color: string, time = 0) {
  const ctx = canvas.getContext('2d')!;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = canvas.clientWidth || canvas.width;
  const h = canvas.clientHeight || canvas.height;
  if (canvas.width !== Math.round(w * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const r = Math.min(w, h) * 0.36;
  drawBlob(ctx, { x: w / 2, y: h / 2 - r * 0.05, r, color, time, lookX: Math.sin(time * 0.9) * 0.6, lookY: 0.2, shadow: true });
}
