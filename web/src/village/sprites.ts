import type { ModelTier } from '../api.ts';

export type Dir = 'up' | 'down' | 'left' | 'right';

export const UNIFORM: Record<ModelTier, { main: string; dark: string; light: string }> = {
  opus: { main: '#d24b4b', dark: '#9e3030', light: '#ec7a72' },
  sonnet: { main: '#3f7fd8', dark: '#2a5aa6', light: '#76a9ee' },
  haiku: { main: '#e2b43e', dark: '#b08423', light: '#f3d57e' },
};

interface Look {
  skin: string;
  hair: string;
  style: 'short' | 'long' | 'bald' | 'bun' | 'spiky';
  glasses?: boolean;
  eyes: string;
}

const LOOKS: Record<string, Look> = {
  pm: { skin: '#d8a27c', hair: '#3a2618', style: 'short', eyes: '#3b2a1e' },
  qa: { skin: '#f6d3b3', hair: '#b4572d', style: 'long', eyes: '#3d6b3a' },
  security: { skin: '#9a6544', hair: '#1c1c1c', style: 'bald', eyes: '#2a1d16' },
  designer: { skin: '#f1c19c', hair: '#7a3cc0', style: 'bun', glasses: true, eyes: '#3a2a5e' },
  releaser: { skin: '#e3ad86', hair: '#e2c766', style: 'spiky', eyes: '#2f4f7a' },
  translator: { skin: '#c48a64', hair: '#2f7f7a', style: 'long', eyes: '#2c3e3a' },
  integrator: { skin: '#e0a982', hair: '#2b2b2b', style: 'spiky', glasses: true, eyes: '#24425e' },
  finance: { skin: '#f7dcc2', hair: '#9a9aa2', style: 'short', glasses: true, eyes: '#3b3b46' },
};

const LINE = '#2b1f1c';

type Ctx = CanvasRenderingContext2D;

function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (c: number) => Math.max(0, Math.min(255, Math.round(c + (amt > 0 ? (255 - c) * amt : c * amt))));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}

function rr(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function fillStroke(ctx: Ctx, fill: string, lw = 0.6) {
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = LINE;
  ctx.lineWidth = lw;
  ctx.stroke();
}

function ellipse(ctx: Ctx, x: number, y: number, rx: number, ry: number) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
}

export interface DrawOptions {
  agentId: string;
  model: ModelTier;
  dir: Dir;
  frame: number;
  sitting: boolean;
  typing: boolean;
  time: number;
}

/** Chibi crew member with feet at (x, y). About 14 x 27 world units. */
export function drawCrew(ctx: Ctx, x: number, y: number, o: DrawOptions) {
  const look = LOOKS[o.agentId] ?? LOOKS.pm;
  const u = UNIFORM[o.model];
  const sit = o.sitting ? 2.5 : 0;
  const walkBob = o.frame ? -0.6 : 0;
  const tick = Math.floor(o.time / 200) % 2;
  const base = y + sit + walkBob;
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // soft shadow
  ctx.fillStyle = 'rgba(20,16,28,0.28)';
  ellipse(ctx, x, y + 0.3, 6.2, 2.1);
  ctx.fill();

  // legs and shoes
  if (!o.sitting) {
    const l = o.frame ? 1 : 0;
    const side = o.dir === 'left' || o.dir === 'right';
    const legs: Array<[number, number]> = side
      ? [
          [x - 2.6 + l * 1.4, 0],
          [x - 0.4 - l * 1.4, 0],
        ]
      : [
          [x - 3.6, -l],
          [x + 0.4, -(1 - l)],
        ];
    for (const [lx, ly] of legs) {
      rr(ctx, lx, base - 6 + ly, 3.2, 5.2, 1.2);
      fillStroke(ctx, '#2e3346', 0.5);
      rr(ctx, lx - 0.2, base - 1.6 + ly, 3.6, 1.9, 0.9);
      fillStroke(ctx, '#1b1d26', 0.5);
    }
  } else {
    rr(ctx, x - 4.2, base - 4.5, 8.4, 3.4, 1.4);
    fillStroke(ctx, '#2e3346', 0.5);
  }

  // torso
  const bodyTop = base - 13.5;
  rr(ctx, x - 5.4, bodyTop, 10.8, 8.6, 2.8);
  fillStroke(ctx, u.main);
  ctx.save();
  rr(ctx, x - 5.4, bodyTop, 10.8, 8.6, 2.8);
  ctx.clip();
  ctx.fillStyle = u.dark;
  ctx.fillRect(x + 2.6, bodyTop, 3, 8.6);
  ctx.fillStyle = u.light;
  ctx.fillRect(x - 4.6, bodyTop + 3.4, 1.2, 4.2);
  // shoulder yoke
  ctx.fillStyle = '#1f2029';
  ctx.fillRect(x - 6, bodyTop - 0.5, 12, 3.4);
  ctx.restore();
  if (o.dir === 'down') {
    ctx.fillStyle = '#f6d87c';
    ellipse(ctx, x + 2.2, bodyTop + 4.6, 0.9, 1.1);
    ctx.fill();
    ctx.strokeStyle = '#9a7a2a';
    ctx.lineWidth = 0.3;
    ctx.stroke();
  }

  // arms
  const raise = (side: number) => (o.typing ? (tick === side ? 1.2 : 0) : 0);
  const arm = (ax: number, lift: number, color: string) => {
    rr(ctx, ax, bodyTop + 1.2 - lift, 2.6, 6.2, 1.2);
    fillStroke(ctx, color, 0.5);
    ellipse(ctx, ax + 1.3, bodyTop + 7.6 - lift, 1.35, 1.25);
    fillStroke(ctx, look.skin, 0.5);
  };
  if (o.dir === 'left') arm(x - 1.6, raise(0), u.dark);
  else if (o.dir === 'right') arm(x - 1, raise(0), u.dark);
  else {
    arm(x - 7.4, raise(0), u.main);
    arm(x + 4.8, raise(1), u.dark);
  }

  // head
  const hx = x;
  const hy = base - 19.8;
  ellipse(ctx, hx, hy, 6.9, 6.4);
  fillStroke(ctx, look.skin, 0.7);
  if (o.dir !== 'up') {
    // ears
    if (o.dir !== 'right') {
      ellipse(ctx, hx - 6.6, hy + 0.8, 1.2, 1.5);
      fillStroke(ctx, look.skin, 0.5);
    }
    if (o.dir !== 'left') {
      ellipse(ctx, hx + 6.6, hy + 0.8, 1.2, 1.5);
      fillStroke(ctx, look.skin, 0.5);
    }
    ellipse(ctx, hx, hy, 6.9, 6.4);
    ctx.fillStyle = look.skin;
    ctx.fill();
  }

  drawHair(ctx, hx, hy, look, o.dir);
  drawFace(ctx, hx, hy, look, o.dir, o.time);

  ctx.restore();
}

function drawHair(ctx: Ctx, hx: number, hy: number, look: Look, dir: Dir) {
  const h = look.hair;
  const hl = shade(h, 0.35);
  if (look.style === 'bald') {
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ellipse(ctx, hx - 2.4, hy - 3.6, 1.8, 1);
    ctx.fill();
    return;
  }
  ctx.save();
  ctx.lineWidth = 0.7;
  ctx.strokeStyle = LINE;
  if (look.style === 'long' && dir !== 'up') {
    // locks falling beside the face
    for (const s of dir === 'left' ? [1] : dir === 'right' ? [-1] : [-1, 1]) {
      rr(ctx, hx + s * 5.2 - 2, hy - 1, 4, 9.5, 2);
      fillStroke(ctx, h, 0.6);
    }
  }
  if (look.style === 'bun') {
    ellipse(ctx, hx, hy - 7.2, 3.2, 2.6);
    fillStroke(ctx, h, 0.6);
  }
  ctx.beginPath();
  if (dir === 'up') {
    ctx.ellipse(hx, hy - 0.4, 7.2, 6.9, 0, 0, Math.PI * 2);
  } else {
    // crown with bangs
    ctx.moveTo(hx - 7.1, hy + 1);
    ctx.bezierCurveTo(hx - 7.6, hy - 9, hx + 7.6, hy - 9, hx + 7.1, hy + 1);
    if (dir === 'left') {
      ctx.quadraticCurveTo(hx + 4, hy - 2, hx + 1, hy - 1.2);
      ctx.quadraticCurveTo(hx - 3, hy - 4.2, hx - 7.1, hy + 1);
    } else if (dir === 'right') {
      ctx.quadraticCurveTo(hx + 3, hy - 4.2, hx - 1, hy - 1.2);
      ctx.quadraticCurveTo(hx - 4, hy - 2, hx - 7.1, hy + 1);
    } else {
      ctx.quadraticCurveTo(hx + 5, hy - 3.6, hx + 3, hy - 2.2);
      ctx.quadraticCurveTo(hx + 1.6, hy - 3.8, hx, hy - 2.4);
      ctx.quadraticCurveTo(hx - 1.6, hy - 3.8, hx - 3, hy - 2.2);
      ctx.quadraticCurveTo(hx - 5, hy - 3.6, hx - 7.1, hy + 1);
    }
  }
  ctx.closePath();
  fillStroke(ctx, h, 0.7);
  if (look.style === 'spiky') {
    ctx.beginPath();
    for (const [sx, sy] of [
      [-5, -5],
      [-1.5, -7],
      [2.5, -6.6],
      [5.5, -4.6],
    ]) {
      ctx.moveTo(hx + sx - 2, hy + sy + 1.5);
      ctx.lineTo(hx + sx, hy + sy - 2.6);
      ctx.lineTo(hx + sx + 2, hy + sy + 1.5);
    }
    fillStroke(ctx, h, 0.6);
  }
  // shine
  ctx.strokeStyle = hl;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(hx - 1.2, hy - 2, 4.6, Math.PI * 1.15, Math.PI * 1.45);
  ctx.stroke();
  ctx.restore();
}

function drawFace(ctx: Ctx, hx: number, hy: number, look: Look, dir: Dir, time: number) {
  if (dir === 'up') return;
  const blink = time % 4200 < 140;
  const eyes = dir === 'down' ? [hx - 2.7, hx + 2.7] : dir === 'left' ? [hx - 3] : [hx + 3];
  const ey = hy + 1.2;
  for (const ex of eyes) {
    if (blink) {
      ctx.strokeStyle = LINE;
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      ctx.moveTo(ex - 1.3, ey + 0.4);
      ctx.lineTo(ex + 1.3, ey + 0.4);
      ctx.stroke();
      continue;
    }
    ellipse(ctx, ex, ey, 1.45, 1.95);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ellipse(ctx, ex + (dir === 'left' ? -0.3 : dir === 'right' ? 0.3 : 0), ey + 0.35, 1.05, 1.5);
    ctx.fillStyle = look.eyes;
    ctx.fill();
    ellipse(ctx, ex - 0.35, ey - 0.35, 0.45, 0.5);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  }
  // blush and mouth
  ctx.fillStyle = 'rgba(238,120,120,0.32)';
  for (const bx of dir === 'down' ? [hx - 4.3, hx + 4.3] : dir === 'left' ? [hx - 4.2] : [hx + 4.2]) {
    ellipse(ctx, bx, hy + 3.4, 1.3, 0.7);
    ctx.fill();
  }
  ctx.strokeStyle = '#8a4a3c';
  ctx.lineWidth = 0.55;
  ctx.beginPath();
  const mx = dir === 'down' ? hx : dir === 'left' ? hx - 2 : hx + 2;
  ctx.arc(mx, hy + 3.4, 1, Math.PI * 0.15, Math.PI * 0.85);
  ctx.stroke();
  if (look.glasses) {
    ctx.strokeStyle = '#2a2a33';
    ctx.lineWidth = 0.5;
    for (const ex of eyes) {
      ellipse(ctx, ex, ey, 2.1, 2.1);
      ctx.stroke();
    }
    if (eyes.length === 2) {
      ctx.beginPath();
      ctx.moveTo(hx - 0.6, ey);
      ctx.lineTo(hx + 0.6, ey);
      ctx.stroke();
    }
  }
}

/** Rounded speech bubble above a point, text in world units (font is scaled by the camera). */
export function bubble(ctx: Ctx, x: number, y: number, text: string, tone: 'normal' | 'bad' | 'ok' | 'wait' = 'normal') {
  ctx.font = '600 6px ui-sans-serif, system-ui, sans-serif';
  const w = Math.min(120, ctx.measureText(text).width) + 9;
  const h = 10.5;
  const bx = x - w / 2;
  const by = y - h - 4;
  const bg = tone === 'bad' ? '#fbe3e3' : tone === 'ok' ? '#e2f7ea' : tone === 'wait' ? '#e4edfb' : '#fffdf7';
  const fg = tone === 'bad' ? '#9e2b2b' : tone === 'ok' ? '#1f7a46' : tone === 'wait' ? '#2a5aa6' : '#2b2433';
  ctx.save();
  ctx.fillStyle = 'rgba(20,16,28,0.25)';
  roundRect(ctx, bx + 0.8, by + 1.2, w, h, 4);
  ctx.beginPath();
  ctx.roundRect(bx, by, w, h, 4);
  ctx.moveTo(x - 2.2, by + h);
  ctx.lineTo(x, by + h + 3.2);
  ctx.lineTo(x + 2.2, by + h);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.strokeStyle = '#4a3f55';
  ctx.lineWidth = 0.6;
  ctx.beginPath();
  ctx.roundRect(bx, by, w, h, 4);
  ctx.stroke();
  ctx.fillStyle = fg;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.beginPath();
  ctx.rect(bx + 3, by, w - 6, h);
  ctx.clip();
  ctx.fillText(text, bx + 4.5, by + h / 2 + 0.5);
  ctx.restore();
}

export function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}

export function nameTag(ctx: Ctx, x: number, y: number, text: string, model: ModelTier, selected: boolean) {
  ctx.font = '700 5px ui-sans-serif, system-ui, sans-serif';
  const w = ctx.measureText(text).width + 7;
  const bx = x - w / 2;
  ctx.save();
  ctx.fillStyle = selected ? '#fff6d8' : 'rgba(28,24,38,0.82)';
  roundRect(ctx, bx, y, w, 7.5, 3.5);
  ctx.strokeStyle = UNIFORM[model].main;
  ctx.lineWidth = 0.7;
  ctx.beginPath();
  ctx.roundRect(bx, y, w, 7.5, 3.5);
  ctx.stroke();
  ctx.fillStyle = selected ? '#2b2433' : '#f4efe6';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + 4);
  ctx.restore();
}
