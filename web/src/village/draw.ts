import { BUILDING, CORRIDOR, MAP_H, ROOMS, T, WORLD_H, WORLD_W, type Room } from './map.ts';

/**
 * Static scenery in a soft RPG-Maker-like style: 3/4 view walls with a visible face,
 * textured floors, outlined furniture with highlights and soft shadows.
 * Painted once at SCALE× resolution so it stays crisp when zoomed in.
 */
export const SCALE = 3;

/** Screens that light up while their owner works, in world pixels. */
export const MONITORS: Record<string, { x: number; y: number; w: number; h: number }> = {
  qa: { x: 83, y: 92, w: 10, h: 7 },
  pm: { x: 258, y: 101, w: 36, h: 5 },
  security: { x: 467, y: 92, w: 10, h: 7 },
  finance: { x: 675, y: 92, w: 10, h: 7 },
  designer: { x: 81, y: 300, w: 14, h: 13 },
  releaser: { x: 467, y: 298, w: 10, h: 7 },
  translator: { x: 765, y: 92, w: 10, h: 7 },
  integrator: { x: 765, y: 298, w: 10, h: 7 },
};

/** Live panels drawn every frame. */
export const VIEWSCREEN = { x: 250, y: 50, w: 140, h: 12 };
export const GAUGE = { x: 600, y: 51, w: 56, h: 10 };
export const INBOX = { x: 668, y: 296, w: 18, h: 10 };

/** Name plates: top rooms on the outer wall, bottom rooms on the corridor wall left of the door. */
export function plateFor(room: Room): { x: number; y: number; w: number; h: number } {
  if (room.y0 < CORRIDOR.y0) {
    const w = (room.x1 - room.x0 + 1) * T - 16;
    return { x: room.x0 * T + 8, y: 2 * T + 3, w, h: 10 };
  }
  const w = (room.doorX - room.x0) * T - 6;
  return { x: room.x0 * T + 3, y: 15 * T + 3, w, h: 10 };
}

type Ctx = CanvasRenderingContext2D;
const LINE = 'rgba(46,32,28,0.9)';

function mulberry(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (c: number) => Math.max(0, Math.min(255, Math.round(amt > 0 ? c + (255 - c) * amt : c * (1 + amt))));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}

function fill(ctx: Ctx, x: number, y: number, w: number, h: number, color: string) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

/** Outlined rounded box with a lighter top edge: the basic RPG furniture block. */
function box(ctx: Ctx, x: number, y: number, w: number, h: number, color: string, r = 1.5, line = true) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.save();
  ctx.clip();
  fill(ctx, x, y, w, Math.min(2, h / 3), shade(color.startsWith('#') ? color : '#888888', 0.22));
  fill(ctx, x, y + h - Math.min(1.5, h / 4), w, Math.min(1.5, h / 4), 'rgba(0,0,0,0.18)');
  ctx.restore();
  if (line) {
    ctx.strokeStyle = LINE;
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.stroke();
  }
}

function shadow(ctx: Ctx, x: number, y: number, w: number, h = 4) {
  ctx.fillStyle = 'rgba(30,20,30,0.2)';
  ctx.beginPath();
  ctx.ellipse(x + w / 2, y, w / 2 + 1, h / 2, 0, 0, Math.PI * 2);
  ctx.fill();
}

function ellipse(ctx: Ctx, x: number, y: number, rx: number, ry: number, color: string, line = true) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  if (line) {
    ctx.strokeStyle = LINE;
    ctx.lineWidth = 0.6;
    ctx.stroke();
  }
}

// ---------------------------------------------------------------- outdoors

function grass(ctx: Ctx) {
  const rnd = mulberry(7);
  fill(ctx, 0, 0, WORLD_W, WORLD_H, '#78b04f');
  // soft darker and lighter patches
  for (let i = 0; i < 70; i++) {
    const x = rnd() * WORLD_W;
    const y = rnd() * WORLD_H;
    ctx.fillStyle = rnd() > 0.5 ? 'rgba(60,120,50,0.22)' : 'rgba(170,210,110,0.18)';
    ctx.beginPath();
    ctx.ellipse(x, y, 10 + rnd() * 26, 6 + rnd() * 12, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // grass tufts
  ctx.strokeStyle = '#5c9640';
  ctx.lineWidth = 0.7;
  ctx.lineCap = 'round';
  for (let i = 0; i < 520; i++) {
    const x = rnd() * WORLD_W;
    const y = rnd() * WORLD_H;
    ctx.beginPath();
    ctx.moveTo(x - 1.3, y - 1.8);
    ctx.lineTo(x, y);
    ctx.lineTo(x + 1.3, y - 1.8);
    ctx.moveTo(x, y);
    ctx.lineTo(x, y - 2.4);
    ctx.stroke();
  }
  // little flowers
  for (let i = 0; i < 90; i++) {
    const x = rnd() * WORLD_W;
    const y = rnd() * WORLD_H;
    const c = ['#fff6f0', '#f6c6dc', '#f7e07a', '#c9b6f2'][Math.floor(rnd() * 4)];
    for (let p = 0; p < 4; p++) {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(x + Math.cos((p * Math.PI) / 2) * 1, y + Math.sin((p * Math.PI) / 2) * 1, 0.8, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#f2a93b';
    ctx.beginPath();
    ctx.arc(x, y, 0.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

export function tree(ctx: Ctx, x: number, y: number, s = 1) {
  ctx.fillStyle = 'rgba(30,40,20,0.25)';
  ctx.beginPath();
  ctx.ellipse(x + 2 * s, y, 11 * s, 3.5 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  box(ctx, x - 2 * s, y - 9 * s, 4 * s, 9.5 * s, '#86603e', 1);
  const blobs: Array<[number, number, number, string]> = [
    [0, -15, 10, '#3f7d3a'],
    [-6, -12, 6.5, '#3f7d3a'],
    [6, -12, 6.5, '#3f7d3a'],
    [-2, -19, 6.5, '#4f9444'],
    [3, -16, 6, '#4f9444'],
    [-3.5, -16, 4.2, '#66ad55'],
    [1.5, -21, 3.2, '#7dc265'],
  ];
  // outline pass
  ctx.fillStyle = LINE;
  for (const [bx, by, r] of blobs.slice(0, 4)) {
    ctx.beginPath();
    ctx.arc(x + bx * s, y + by * s, r * s + 0.7, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const [bx, by, r, c] of blobs) {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.arc(x + bx * s, y + by * s, r * s, 0, Math.PI * 2);
    ctx.fill();
  }
}

function bush(ctx: Ctx, x: number, y: number) {
  ctx.fillStyle = 'rgba(30,40,20,0.22)';
  ctx.beginPath();
  ctx.ellipse(x, y + 1, 8, 2.5, 0, 0, Math.PI * 2);
  ctx.fill();
  for (const [bx, by, r, c] of [
    [-3.5, -3, 4.2, '#3f7d3a'],
    [3.5, -3, 4.2, '#3f7d3a'],
    [0, -5, 4.6, '#4f9444'],
    [-1.5, -6.5, 2, '#7dc265'],
  ] as Array<[number, number, number, string]>) {
    ellipse(ctx, x + bx, y + by, r, r * 0.9, c, c === '#3f7d3a');
  }
  ctx.fillStyle = '#e6556a';
  ctx.beginPath();
  ctx.arc(x + 2.5, y - 5, 0.9, 0, Math.PI * 2);
  ctx.arc(x - 3, y - 2.5, 0.9, 0, Math.PI * 2);
  ctx.fill();
}

function street(ctx: Ctx) {
  const walkY = 26 * T + 6;
  // paver sidewalk
  fill(ctx, 0, walkY, WORLD_W, T - 6, '#cfc6b4');
  ctx.strokeStyle = 'rgba(120,105,85,0.45)';
  ctx.lineWidth = 0.5;
  for (let x = 0; x < WORLD_W; x += 8) {
    ctx.beginPath();
    ctx.moveTo(x, walkY);
    ctx.lineTo(x, walkY + T - 6);
    ctx.stroke();
  }
  fill(ctx, 0, walkY + T - 7, WORLD_W, 1.5, '#9e9482');
  // asphalt
  const roadY = 27 * T;
  fill(ctx, 0, roadY, WORLD_W, 2 * T, '#55596a');
  const rnd = mulberry(3);
  for (let i = 0; i < 400; i++) fill(ctx, rnd() * WORLD_W, roadY + rnd() * 2 * T, 1, 1, rnd() > 0.5 ? '#5e6375' : '#4c5060');
  for (let x = 6; x < WORLD_W; x += 26) box(ctx, x, roadY + T - 1, 13, 2, '#f1ead2', 1, false);
  fill(ctx, 0, roadY + 2 * T - 1.5, WORLD_W, 1.5, '#9e9482');
  // street lamps
  for (let x = 60; x < WORLD_W; x += 130) {
    if (x > 290 && x < 350) continue;
    shadow(ctx, x - 3, walkY + 8, 6, 2);
    box(ctx, x - 0.8, walkY - 14, 1.6, 22, '#4b4f5c', 0.6);
    box(ctx, x - 3, walkY - 18, 6, 5, '#4b4f5c', 1.5);
    ellipse(ctx, x, walkY - 14.5, 2, 1.4, '#ffe9a0', false);
  }
  // parked car
  const cx = 520;
  const cy = roadY + 5;
  shadow(ctx, cx, cy + 15, 32, 4);
  box(ctx, cx, cy + 3, 32, 11, '#d6544a', 3.5);
  box(ctx, cx + 7, cy - 2, 17, 8, '#d6544a', 3);
  box(ctx, cx + 9, cy - 0.5, 6, 5, '#bfe6f5', 1.2);
  box(ctx, cx + 16, cy - 0.5, 6, 5, '#bfe6f5', 1.2);
  ellipse(ctx, cx + 7, cy + 14, 3, 3, '#262630');
  ellipse(ctx, cx + 25, cy + 14, 3, 3, '#262630');
  ellipse(ctx, cx + 30.5, cy + 6.5, 1.3, 1, '#fff3b0', false);
}

function outdoorPlants(ctx: Ctx) {
  for (let x = 12; x < WORLD_W; x += 30) tree(ctx, x, 26, 0.85);
  for (let y = 62; y < 25 * T; y += 36) {
    tree(ctx, 13, y, 0.8);
    tree(ctx, WORLD_W - 13, y, 0.8);
  }
  for (let x = 20; x < WORLD_W; x += 38) tree(ctx, x, MAP_H * T - 2, 0.85);
  for (const x of [60, 120, 200, 420, 480, 580, 660, 720, 800, 860]) bush(ctx, x, 26 * T + 5);
}

// ---------------------------------------------------------------- floors

function interior(room: Room) {
  return { x: room.x0 * T, y: (room.y0 + 1) * T, w: (room.x1 - room.x0 + 1) * T, h: (room.y1 - room.y0) * T };
}

function woodFloor(ctx: Ctx, room: Room, base: string, seed: number) {
  const r = interior(room);
  const rnd = mulberry(seed);
  fill(ctx, r.x, r.y, r.w, r.h, base);
  const ph = 5.33;
  for (let py = r.y, row = 0; py < r.y + r.h; py += ph, row++) {
    let px = r.x - (row % 3) * 9;
    while (px < r.x + r.w) {
      const len = 22 + rnd() * 20;
      const x0 = Math.max(px, r.x);
      const x1 = Math.min(px + len, r.x + r.w);
      fill(ctx, x0, py, x1 - x0, ph, shade(base, rnd() * 0.1 - 0.05));
      // grain
      ctx.strokeStyle = 'rgba(70,40,20,0.12)';
      ctx.lineWidth = 0.4;
      ctx.beginPath();
      ctx.moveTo(x0 + 2, py + 1.8 + rnd() * 2);
      ctx.quadraticCurveTo((x0 + x1) / 2, py + 1 + rnd() * 3, x1 - 2, py + 2 + rnd() * 2);
      ctx.stroke();
      fill(ctx, x1 - 0.5, py, 0.5, ph, 'rgba(60,35,18,0.35)');
      px += len;
    }
    fill(ctx, r.x, py + ph - 0.5, r.w, 0.5, 'rgba(60,35,18,0.35)');
    fill(ctx, r.x, py, r.w, 0.4, 'rgba(255,240,210,0.12)');
  }
}

function tileFloor(ctx: Ctx, room: Room, a: string, b: string, size = 8) {
  const r = interior(room);
  for (let y = r.y, j = 0; y < r.y + r.h; y += size, j++) {
    for (let x = r.x, i = 0; x < r.x + r.w; x += size, i++) {
      fill(ctx, x, y, size, size, (i + j) % 2 ? a : b);
      fill(ctx, x, y, size, 0.6, 'rgba(255,255,255,0.25)');
      fill(ctx, x, y + size - 0.5, size, 0.5, 'rgba(0,0,0,0.12)');
      fill(ctx, x + size - 0.5, y, 0.5, size, 'rgba(0,0,0,0.1)');
    }
  }
}

function carpet(ctx: Ctx, room: Room, base: string, dots: string, seed: number) {
  const r = interior(room);
  fill(ctx, r.x, r.y, r.w, r.h, base);
  const rnd = mulberry(seed);
  for (let i = 0; i < (r.w * r.h) / 14; i++) fill(ctx, r.x + rnd() * r.w, r.y + rnd() * r.h, 0.8, 0.8, dots);
}

function plateFloor(ctx: Ctx, room: Room) {
  const r = interior(room);
  fill(ctx, r.x, r.y, r.w, r.h, '#8e98a8');
  for (let y = r.y; y < r.y + r.h; y += 16) {
    for (let x = r.x; x < r.x + r.w; x += 16) {
      fill(ctx, x, y, 16, 0.6, 'rgba(255,255,255,0.22)');
      fill(ctx, x, y, 0.6, 16, 'rgba(255,255,255,0.15)');
      fill(ctx, x + 15.4, y, 0.6, 16, 'rgba(0,0,0,0.2)');
      fill(ctx, x, y + 15.4, 16, 0.6, 'rgba(0,0,0,0.2)');
      ctx.strokeStyle = 'rgba(60,66,80,0.35)';
      ctx.lineWidth = 0.6;
      for (let k = 0; k < 4; k++) {
        const sx = x + 2 + (k % 2) * 8;
        const sy = y + 3 + Math.floor(k / 2) * 8;
        ctx.beginPath();
        ctx.moveTo(sx, sy + (k % 2 ? 0 : 3));
        ctx.lineTo(sx + 3, sy + (k % 2 ? 3 : 0));
        ctx.stroke();
      }
    }
  }
}

function floors(ctx: Ctx) {
  for (const room of ROOMS) {
    if (room.id === 'lab') tileFloor(ctx, room, '#eef3f7', '#dde6ee');
    else if (room.id === 'reception') tileFloor(ctx, room, '#f2ead8', '#ddd0b6', 16);
    else if (room.id === 'bridge') carpet(ctx, room, '#26345e', 'rgba(140,160,220,0.35)', 11);
    else if (room.id === 'lounge') carpet(ctx, room, '#4f8a6e', 'rgba(20,60,40,0.25)', 13);
    else if (room.id === 'vault') plateFloor(ctx, room);
    else if (room.id === 'treasury') woodFloor(ctx, room, '#8a5a36', 21);
    else if (room.id === 'studio') woodFloor(ctx, room, '#d8b07c', 23);
    else if (room.id === 'school') carpet(ctx, room, '#7b5aa6', 'rgba(255,255,255,0.16)', 17);
    else if (room.id === 'hub') tileFloor(ctx, room, '#3e4655', '#353c4a', 8);
    else woodFloor(ctx, room, '#a7805a', 29);
    // soft shadow cast by the back wall and the side walls
    const r = interior(room);
    const g = ctx.createLinearGradient(0, r.y, 0, r.y + 9);
    g.addColorStop(0, 'rgba(20,10,30,0.3)');
    g.addColorStop(1, 'rgba(20,10,30,0)');
    ctx.fillStyle = g;
    ctx.fillRect(r.x, r.y, r.w, 9);
    const gl = ctx.createLinearGradient(r.x, 0, r.x + 6, 0);
    gl.addColorStop(0, 'rgba(20,10,30,0.18)');
    gl.addColorStop(1, 'rgba(20,10,30,0)');
    ctx.fillStyle = gl;
    ctx.fillRect(r.x, r.y, 6, r.h);
  }
}

// ---------------------------------------------------------------- walls

/** The visible vertical face of a wall in 3/4 view: wallpaper, wainscot and trims. */
function wallFace(ctx: Ctx, x: number, y: number, w: number, h: number, color: string) {
  fill(ctx, x, y, w, h, color);
  for (let sx = x + 2; sx < x + w; sx += 4) fill(ctx, sx, y + 2, 1.4, h - 7, 'rgba(255,255,255,0.08)');
  fill(ctx, x, y, w, 1.6, shade(color, -0.3));
  fill(ctx, x, y + 1.6, w, 0.6, 'rgba(255,255,255,0.3)');
  const wain = shade(color, -0.22);
  fill(ctx, x, y + h - 5, w, 5, wain);
  fill(ctx, x, y + h - 5, w, 0.8, shade(color, 0.25));
  for (let sx = x + 6; sx < x + w; sx += 12) fill(ctx, sx, y + h - 4, 0.5, 3.4, 'rgba(0,0,0,0.15)');
  fill(ctx, x, y + h - 0.8, w, 0.8, 'rgba(30,20,20,0.45)');
}

const TOP = '#5a4d66';
const TOP_EDGE = '#7a6d88';

/** Top of a wall seen from above: dark band with a light inner edge. */
function wallTop(ctx: Ctx, tx: number, ty: number, w = 1, h = 1) {
  const x = tx * T;
  const y = ty * T;
  fill(ctx, x, y, w * T, h * T, TOP);
  ctx.strokeStyle = TOP_EDGE;
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 1.5, y + 1.5, w * T - 3, h * T - 3);
  ctx.strokeStyle = 'rgba(25,18,30,0.7)';
  ctx.lineWidth = 0.6;
  ctx.strokeRect(x + 0.3, y + 0.3, w * T - 0.6, h * T - 0.6);
}

function walls(ctx: Ctx) {
  // back wall faces of every room
  for (const room of ROOMS) wallFace(ctx, room.x0 * T, room.y0 * T, (room.x1 - room.x0 + 1) * T, T, room.wall);

  const { x0, y0, x1, y1 } = BUILDING;
  wallTop(ctx, x0, y0, x1 - x0 + 1, 1);
  wallTop(ctx, x0, y0, 1, y1 - y0 + 1);
  wallTop(ctx, x1, y0, 1, y1 - y0 + 1);
  // inner walls between rooms of the top row (front wall at y 11) and the bottom row (y 15)
  const dividers = (doorY: number) => ROOMS.filter((r) => r.doorY === doorY && r.x1 + 1 < x1).map((r) => r.x1 + 1);
  for (const x of dividers(11)) wallTop(ctx, x, 3, 1, 9);
  for (const x of dividers(15)) wallTop(ctx, x, 15, 1, 11);
  for (const y of [11, 15]) {
    let run = -1;
    const inner = dividers(y);
    for (let x = 3; x <= x1; x++) {
      const door = ROOMS.some((r) => r.doorY === y && (x === r.doorX || x === r.doorX + 1));
      const solid = x <= x1 - 1 && !door && !inner.includes(x);
      if (solid && run < 0) run = x;
      if (!solid && run >= 0) {
        wallTop(ctx, run, y, x - run, 1);
        run = -1;
      }
    }
  }
  // corridor-side face of the top rooms' front wall
  for (const room of ROOMS.filter((r) => r.doorY === 11)) {
    const left = room.x0 * T;
    const right = (room.x1 + 1) * T;
    const dl = room.doorX * T;
    const dr = (room.doorX + 2) * T;
    wallFace(ctx, left, 12 * T, dl - left, 9, '#d9cdb7');
    wallFace(ctx, dr, 12 * T, right - dr, 9, '#d9cdb7');
  }
  for (const x of dividers(11)) wallFace(ctx, x * T, 12 * T, T, 9, '#d9cdb7');
  // door frames and thresholds
  for (const room of ROOMS) {
    const x = room.doorX * T;
    const y = room.doorY * T;
    fill(ctx, x, y, 2 * T, T, '#b8a98d');
    for (let i = 0; i < 4; i++) fill(ctx, x, y + i * 4, 2 * T, 0.5, 'rgba(90,70,50,0.35)');
    box(ctx, x - 1.5, y - 1, 3, T + 2, '#8a6a4a', 0.8);
    box(ctx, x + 2 * T - 1.5, y - 1, 3, T + 2, '#8a6a4a', 0.8);
  }
  // front facade facing the street, with the main entrance
  const fy = 26 * T;
  wallFace(ctx, BUILDING.x0 * T, fy, (BUILDING.x1 - BUILDING.x0 + 1) * T, 7, '#e4d6bb');
  wallTop(ctx, x0, y1, 19 - x0, 1);
  wallTop(ctx, 21, y1, x1 - 21 + 1, 1);
  box(ctx, 19 * T, y1 * T, 2 * T, T + 7, '#7b4a36', 1);
  box(ctx, 19 * T + 2, y1 * T + 3, T - 3, T + 2, '#a86a4a', 1);
  box(ctx, 20 * T + 1, y1 * T + 3, T - 3, T + 2, '#a86a4a', 1);
  ellipse(ctx, 20 * T - 2.5, y1 * T + 12, 0.8, 0.8, '#f2d27a', false);
  ellipse(ctx, 20 * T + 2.5, y1 * T + 12, 0.8, 0.8, '#f2d27a', false);
  box(ctx, 18.6 * T, fy + 6, 2.8 * T, 4, '#b85a5a', 1);
  // windows on the facade
  for (const wx of [6, 10, 23, 31, 39, 42, 47, 51]) window_(ctx, wx * T, fy - 0.5, 14, 6.5, '#f7f0dc');
}

function window_(ctx: Ctx, x: number, y: number, w: number, h: number, frame = '#f3ead6') {
  box(ctx, x - 1, y - 1, w + 2, h + 2, frame, 1);
  const g = ctx.createLinearGradient(x, y, x + w, y + h);
  g.addColorStop(0, '#bfe4f7');
  g.addColorStop(1, '#7fb6e0');
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = 'rgba(255,255,255,0.7)';
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(x + 2, y + h - 2);
  ctx.lineTo(x + Math.min(6, w / 2), y + 1.5);
  ctx.stroke();
  fill(ctx, x + w / 2 - 0.4, y, 0.8, h, frame);
}

function corridor(ctx: Ctx) {
  const { x0, y0, x1, y1 } = CORRIDOR;
  const x = x0 * T;
  const y = y0 * T;
  const w = (x1 - x0 + 1) * T;
  const h = (y1 - y0 + 1) * T;
  for (let ty = y; ty < y + h; ty += 8) {
    for (let tx = x, i = 0; tx < x + w; tx += 8, i++) {
      fill(ctx, tx, ty, 8, 8, (i + ty / 8) % 2 ? '#d8ccb4' : '#cfc2a8');
      fill(ctx, tx, ty, 8, 0.5, 'rgba(255,255,255,0.3)');
      fill(ctx, tx + 7.5, ty, 0.5, 8, 'rgba(0,0,0,0.08)');
    }
  }
  // runner rug
  box(ctx, x + 10, 13 * T + 1, w - 20, 13, '#8e3b4f', 2);
  ctx.strokeStyle = '#d9a35a';
  ctx.lineWidth = 0.7;
  ctx.strokeRect(x + 12, 13 * T + 3, w - 24, 9);
  for (let rx = x + 20; rx < x + w - 20; rx += 14) {
    ctx.fillStyle = 'rgba(217,163,90,0.55)';
    ctx.beginPath();
    ctx.moveTo(rx, 13 * T + 7.5);
    ctx.lineTo(rx + 3, 13 * T + 5);
    ctx.lineTo(rx + 6, 13 * T + 7.5);
    ctx.lineTo(rx + 3, 13 * T + 10);
    ctx.fill();
  }
}

// ---------------------------------------------------------------- furniture

function plant(ctx: Ctx, x: number, y: number) {
  shadow(ctx, x - 5, y, 10, 3);
  ctx.beginPath();
  ctx.moveTo(x - 4.5, y - 7);
  ctx.lineTo(x + 4.5, y - 7);
  ctx.lineTo(x + 3.5, y);
  ctx.lineTo(x - 3.5, y);
  ctx.closePath();
  ctx.fillStyle = '#c0714a';
  ctx.fill();
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 0.6;
  ctx.stroke();
  box(ctx, x - 5, y - 8, 10, 2.4, '#d98a5f', 1);
  const leaves: Array<[number, number, number, number, string]> = [
    [-4, -12, 4, 2.2, '#3f8a45'],
    [4, -12, 4, 2.2, '#3f8a45'],
    [-2, -16, 3, 4, '#4fa055'],
    [2.5, -16, 3, 4, '#4fa055'],
    [0, -18, 2.4, 4.5, '#64b866'],
  ];
  for (const [lx, ly, rx, ry, c] of leaves) ellipse(ctx, x + lx, y + ly, rx, ry, c);
}

function desk(ctx: Ctx, x: number, y: number, w = 24, color = '#b07a4c') {
  shadow(ctx, x, y + 15, w, 4);
  box(ctx, x + 1, y + 8, 2, 7, shade(color, -0.35), 0.5);
  box(ctx, x + w - 3, y + 8, 2, 7, shade(color, -0.35), 0.5);
  box(ctx, x, y + 6, w, 5, shade(color, -0.18), 1);
  box(ctx, x, y, w, 7, color, 1.5);
}

function monitor(ctx: Ctx, m: { x: number; y: number; w: number; h: number }) {
  box(ctx, m.x + m.w / 2 - 1.5, m.y + m.h, 3, 3, '#3a3d48', 0.5);
  box(ctx, m.x - 1.2, m.y - 1.2, m.w + 2.4, m.h + 2.4, '#2c2f3a', 1);
  fill(ctx, m.x, m.y, m.w, m.h, '#1a2840');
  fill(ctx, m.x + 0.5, m.y + 0.5, m.w / 2, 0.6, 'rgba(255,255,255,0.25)');
}

function chair(ctx: Ctx, x: number, y: number, color = '#4a5068') {
  shadow(ctx, x - 6, y + 1, 12, 3);
  box(ctx, x - 0.7, y - 4, 1.4, 4, '#2c2f3a', 0.4);
  box(ctx, x - 6, y - 7, 12, 5, color, 2);
  box(ctx, x - 5.5, y - 13, 11, 7, shade(color, -0.12), 2.5);
}

function bookshelf(ctx: Ctx, x: number, y: number, w: number, h: number, seed: number) {
  shadow(ctx, x, y + h, w, 4);
  box(ctx, x, y, w, h, '#7a4f30', 1);
  const rnd = mulberry(seed);
  const rows = Math.floor((h - 3) / 9);
  for (let r = 0; r < rows; r++) {
    const sy = y + 2 + r * 9;
    fill(ctx, x + 1.5, sy, w - 3, 8, '#4a2e1c');
    let bx = x + 2;
    while (bx < x + w - 4) {
      const bw = 2 + rnd() * 2;
      const bh = 5 + rnd() * 2.5;
      fill(ctx, bx, sy + 8 - bh, bw, bh, ['#c0504d', '#4f81bd', '#9bbb59', '#e5b53b', '#8064a2', '#e8e0cf'][Math.floor(rnd() * 6)]);
      fill(ctx, bx, sy + 8 - bh + 1, bw, 0.5, 'rgba(255,255,255,0.35)');
      bx += bw + 0.4;
    }
    fill(ctx, x + 1, sy + 8, w - 2, 1, '#9a6a44');
  }
}

function lab(ctx: Ctx) {
  window_(ctx, 58, 51, 22, 8);
  // whiteboard with test results
  box(ctx, 116, 48, 60, 13, '#f9fbfd', 1);
  for (let i = 0; i < 6; i++) box(ctx, 121 + i * 9, 52, 5, 5, i === 4 ? '#e06060' : '#4cc487', 1, false);
  fill(ctx, 116, 61, 60, 1.5, '#a9b2bd');
  desk(ctx, 76, 99, 24, '#c9d3dd');
  monitor(ctx, MONITORS.qa);
  chair(ctx, 88, 130);
  // test tube rack
  desk(ctx, 150, 119, 40, '#dfe6ec');
  for (let i = 0; i < 6; i++) {
    box(ctx, 154 + i * 6, 109, 3.4, 12, 'rgba(240,248,252,0.9)', 1.5);
    fill(ctx, 154.5 + i * 6, 115, 2.4, 5.5, ['#5ad1e6', '#e6c85a', '#c77de6', '#5ae69a', '#e67a5a', '#5a8ae6'][i]);
  }
  // analysis machine
  shadow(ctx, 178, 97, 24, 4);
  box(ctx, 178, 68, 24, 29, '#7a8496', 2);
  box(ctx, 181, 72, 18, 9, '#1a2840', 1);
  for (let i = 0; i < 4; i++) ellipse(ctx, 184 + i * 4, 87, 1.2, 1.2, i % 2 ? '#4cc487' : '#e6c85a', false);
  plant(ctx, 60, 172);
  plant(ctx, 196, 172);
}

function bridge(ctx: Ctx) {
  // viewscreen frame (content drawn live)
  box(ctx, VIEWSCREEN.x - 4, VIEWSCREEN.y - 3, VIEWSCREEN.w + 8, VIEWSCREEN.h + 6, '#2c3040', 2);
  // gold-trimmed round rug
  ellipse(ctx, 320, 132, 74, 36, '#33477e');
  ctx.strokeStyle = '#e5b53b';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.ellipse(320, 132, 69, 31.5, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 0.5;
  ctx.beginPath();
  ctx.ellipse(320, 132, 66, 29, 0, 0, Math.PI * 2);
  ctx.stroke();
  // consoles
  for (const cx of [252, 340]) {
    shadow(ctx, cx, 114, 48, 4);
    box(ctx, cx, 104, 48, 9, '#3c4664', 1.5);
    box(ctx, cx, 97, 48, 9, '#56628a', 2);
    if (cx === 340) {
      fill(ctx, cx + 4, 100, 40, 4, '#16223a');
      for (let i = 0; i < 6; i++) fill(ctx, cx + 6 + i * 6, 101, 3, 2, ['#5ad1e6', '#e6c85a', '#e06060'][i % 3]);
    }
  }
  chair(ctx, 280, 132, '#4d5778');
  chair(ctx, 364, 132, '#4d5778');
  // captain chair
  shadow(ctx, 308, 152, 24, 5);
  box(ctx, 309, 139, 22, 12, '#b54444', 3);
  box(ctx, 312, 132, 16, 9, '#c95454', 3);
  box(ctx, 307, 141, 4, 10, '#8f3434', 1.5);
  box(ctx, 329, 141, 4, 10, '#8f3434', 1.5);
  // side stations
  for (const [sx, c] of [
    [228, '#5ad1e6'],
    [400, '#e6c85a'],
  ] as const) {
    shadow(ctx, sx, 100, 12, 3);
    box(ctx, sx, 68, 12, 32, '#4a5578', 2);
    box(ctx, sx + 2, 72, 8, 11, c, 1);
  }
}

function vault(ctx: Ctx) {
  window_(ctx, 488, 51, 18, 8, '#c9ced8');
  // shield emblem
  ctx.beginPath();
  ctx.moveTo(441, 49);
  ctx.lineTo(453, 49);
  ctx.lineTo(453, 56);
  ctx.quadraticCurveTo(447, 63, 447, 63);
  ctx.quadraticCurveTo(441, 59, 441, 56);
  ctx.closePath();
  ctx.fillStyle = '#3f7fd8';
  ctx.fill();
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 0.6;
  ctx.stroke();
  fill(ctx, 446.2, 51, 1.6, 8, '#f4f6fa');
  fill(ctx, 443.5, 53.5, 7, 1.6, '#f4f6fa');
  desk(ctx, 460, 99, 24, '#7d8798');
  monitor(ctx, MONITORS.security);
  chair(ctx, 472, 130);
  // big safe door
  shadow(ctx, 516, 104, 44, 5);
  box(ctx, 516, 58, 44, 46, '#646c7c', 3);
  ellipse(ctx, 538, 80, 18, 18, '#8a93a4');
  ellipse(ctx, 538, 80, 13, 13, '#a3acbc');
  ctx.strokeStyle = '#e8ecf2';
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  for (let a = 0; a < 3; a++) {
    const ang = (a * Math.PI) / 3;
    ctx.beginPath();
    ctx.moveTo(538 + Math.cos(ang) * 9, 80 + Math.sin(ang) * 9);
    ctx.lineTo(538 - Math.cos(ang) * 9, 80 - Math.sin(ang) * 9);
    ctx.stroke();
  }
  ellipse(ctx, 538, 80, 3, 3, '#e5b53b');
  for (const [bx, by] of [
    [520, 62],
    [556, 62],
    [520, 98],
    [556, 98],
  ]) ellipse(ctx, bx, by, 1, 1, '#c2c8d2', false);
  // server racks
  for (const x of [538, 556]) {
    shadow(ctx, x, 170, 15, 4);
    box(ctx, x, 112, 15, 58, '#2e333f', 1.5);
    for (let y = 116; y < 166; y += 6) {
      fill(ctx, x + 2, y, 11, 4, '#3d4452');
      ellipse(ctx, x + 11, y + 2, 0.7, 0.7, (y / 6) % 3 ? '#4cc487' : '#e6c85a', false);
    }
  }
}

function treasury(ctx: Ctx) {
  box(ctx, GAUGE.x - 3, GAUGE.y - 3, GAUGE.w + 6, GAUGE.h + 6, '#5a3b22', 2);
  window_(ctx, 664, 51, 22, 8);
  // wall clock
  ellipse(ctx, 700, 55, 5, 5, '#f7efd8');
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 0.6;
  ctx.beginPath();
  ctx.moveTo(700, 55);
  ctx.lineTo(700, 51.5);
  ctx.moveTo(700, 55);
  ctx.lineTo(702.5, 55);
  ctx.stroke();
  desk(ctx, 668, 99, 24, '#8a5a32');
  monitor(ctx, MONITORS.finance);
  chair(ctx, 680, 130, '#8e3a3a');
  // small safe with gold
  shadow(ctx, 600, 127, 24, 4);
  box(ctx, 600, 103, 24, 24, '#4e5562', 2);
  box(ctx, 603, 106, 18, 18, '#68707e', 1.5);
  ellipse(ctx, 616, 115, 2.2, 2.2, '#e5b53b');
  for (let i = 0; i < 4; i++) {
    const h = 3 + i * 2.5;
    box(ctx, 602 + i * 7, 154 - h, 6, h, '#e5b53b', 1);
    ellipse(ctx, 605 + i * 7, 154 - h, 3, 1, '#f7dc84', false);
  }
  bookshelf(ctx, 700, 66, 18, 32, 5);
  plant(ctx, 708, 172);
}

function flag(ctx: Ctx, x: number, y: number, stripes: string[], vertical: boolean) {
  box(ctx, x - 0.8, y - 0.8, 13.6, 9.6, '#5a3b22', 0.8);
  stripes.forEach((c, i) =>
    vertical ? fill(ctx, x + (i * 12) / stripes.length, y, 12 / stripes.length, 8, c) : fill(ctx, x, y + (i * 8) / stripes.length, 12, 8 / stripes.length, c),
  );
}

function school(ctx: Ctx) {
  window_(ctx, 748, 51, 20, 8);
  // world map on the back wall
  box(ctx, 784, 48, 52, 14, '#cfe7f5', 1);
  for (const [cx, cy, rx, ry] of [
    [794, 53, 5, 3],
    [797, 58.5, 2.5, 2.5],
    [812, 52.5, 6, 2.5],
    [815, 57.5, 3, 3],
    [826, 54, 6, 3.2],
    [830, 59.5, 2.5, 1.5],
  ]) ellipse(ctx, cx, cy, rx, ry, '#7fbf6a', false);
  // little flags of the five languages
  flag(ctx, 842, 49, ['#2e9e4f', '#f2d23a', '#2e9e4f'], false);
  flag(ctx, 858, 49, ['#2b4ea2', '#f4f4f4', '#d23b3b'], true);
  flag(ctx, 842, 62, ['#f4f4f4', '#2b4ea2', '#d23b3b'], false);
  flag(ctx, 858, 62, ['#c9302c', '#f2c33a', '#f2c33a', '#c9302c'], false);
  ellipse(ctx, 848, 53, 2.2, 1.6, '#f2d23a', false);
  desk(ctx, 756, 99, 28, '#a8744a');
  monitor(ctx, MONITORS.translator);
  chair(ctx, 770, 130, '#6a4c8c');
  // globe on a side table
  shadow(ctx, 806, 140, 22, 4);
  box(ctx, 808, 124, 18, 14, '#8a5a36', 1.5);
  box(ctx, 815.5, 116, 3, 9, '#5a3b22', 0.5);
  ellipse(ctx, 817, 110, 7, 7, '#4a8ae6');
  ellipse(ctx, 815, 108, 3, 2, '#7fbf6a', false);
  ellipse(ctx, 820, 113, 2, 1.6, '#7fbf6a', false);
  // dictionaries
  bookshelf(ctx, 842, 76, 30, 32, 9);
  // chalkboard with greetings
  box(ctx, 840, 122, 32, 20, '#2f4a3a', 1.5);
  for (let i = 0; i < 4; i++) fill(ctx, 844, 126 + i * 4, 10 + ((i * 7) % 14), 1.2, 'rgba(245,245,235,0.8)');
  plant(ctx, 750, 172);
  plant(ctx, 870, 172);
}

function studio(ctx: Ctx) {
  // swatches on the wall
  const sw = ['#e05a5a', '#f09a4a', '#f0c84a', '#4cc487', '#4a8ae6', '#9a5ae0', '#2b2433', '#fbf6ea'];
  sw.forEach((c, i) => box(ctx, 108 + i * 11, 258, 8, 8, c, 1));
  window_(ctx, 64, 258, 22, 8);
  // easel (canvas drawn live)
  shadow(ctx, 78, 331, 20, 4);
  ctx.strokeStyle = '#7a5233';
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(82, 331);
  ctx.lineTo(88, 296);
  ctx.lineTo(94, 331);
  ctx.moveTo(88, 296);
  ctx.lineTo(88, 331);
  ctx.stroke();
  box(ctx, 78.5, 298.5, 19, 16, '#fbf6ea', 1);
  box(ctx, 77, 314, 22, 2.5, '#9a6a44', 1);
  // drafting table
  shadow(ctx, 140, 364, 52, 5);
  box(ctx, 142, 350, 3, 13, '#7a5233', 0.5);
  box(ctx, 187, 350, 3, 13, '#7a5233', 0.5);
  box(ctx, 140, 330, 52, 21, '#efe6d2', 2);
  box(ctx, 146, 335, 20, 11, '#cfe0f4', 1);
  fill(ctx, 170, 338, 15, 1.6, '#e05a5a');
  fill(ctx, 170, 342, 10, 1.6, '#4a8ae6');
  // paint pots
  for (let i = 0; i < 3; i++) {
    box(ctx, 103 + i * 7, 324, 5.5, 6, '#e8e8ee', 1);
    ellipse(ctx, 105.75 + i * 7, 324.5, 2.4, 1, ['#e05a5a', '#4a8ae6', '#f0c84a'][i], false);
  }
  plant(ctx, 196, 302);
  plant(ctx, 60, 396);
}

function sofa(ctx: Ctx, x: number, y: number, w: number, facing: 'down' | 'up') {
  const c = '#8f5ad8';
  shadow(ctx, x - 2, y + 19, w + 4, 4);
  if (facing === 'down') {
    box(ctx, x, y, w, 9, shade(c, -0.15), 3);
    box(ctx, x, y + 7, w, 11, c, 3);
    for (let i = 0; i < 2; i++) box(ctx, x + 3 + i * (w / 2 - 2), y + 8, w / 2 - 4, 8, shade(c, 0.12), 2.5);
  } else {
    box(ctx, x, y, w, 11, c, 3);
    for (let i = 0; i < 2; i++) box(ctx, x + 3 + i * (w / 2 - 2), y + 1, w / 2 - 4, 8, shade(c, 0.12), 2.5);
    box(ctx, x, y + 9, w, 9, shade(c, -0.15), 3);
  }
  box(ctx, x - 3, y + 3, 5, 15, shade(c, -0.25), 2);
  box(ctx, x + w - 2, y + 3, 5, 15, shade(c, -0.25), 2);
}

function lounge(ctx: Ctx) {
  // posters and window
  box(ctx, 236, 257, 18, 12, '#f09a4a', 1);
  box(ctx, 240, 260, 10, 5, '#fbf6ea', 0.5, false);
  box(ctx, 330, 257, 22, 12, '#4a8ae6', 1);
  fill(ctx, 334, 260, 14, 1.6, '#fbf6ea');
  fill(ctx, 334, 263, 9, 1.6, '#fbf6ea');
  window_(ctx, 290, 258, 26, 8);
  // rug
  box(ctx, 230, 298, 80, 94, '#e9dcbc', 3);
  box(ctx, 234, 302, 72, 86, '#d9b77a', 2, false);
  ctx.strokeStyle = '#b5543f';
  ctx.lineWidth = 0.8;
  ctx.strokeRect(237, 305, 66, 80);
  sofa(ctx, 236, 296, 52, 'down');
  // coffee table
  shadow(ctx, 244, 346, 40, 4);
  box(ctx, 244, 326, 40, 18, '#9a6a44', 2);
  box(ctx, 251, 330, 7, 6, '#fbf6ea', 1);
  ellipse(ctx, 271, 334, 4, 3, '#f0c84a');
  sofa(ctx, 236, 366, 52, 'up');
  // ping-pong table
  shadow(ctx, 344, 362, 60, 5);
  box(ctx, 346, 356, 3, 6, '#3a3d48', 0.5);
  box(ctx, 399, 356, 3, 6, '#3a3d48', 0.5);
  box(ctx, 344, 326, 60, 32, '#2f8a62', 1.5);
  ctx.strokeStyle = '#f6f2e6';
  ctx.lineWidth = 0.8;
  ctx.strokeRect(345.5, 327.5, 57, 29);
  fill(ctx, 373, 322, 2, 38, '#e8ecf2');
  ellipse(ctx, 356, 340, 1.4, 1.4, '#ffffff');
  // coffee machine and fridge
  shadow(ctx, 380, 288, 18, 3);
  box(ctx, 380, 264, 18, 24, '#454a58', 2);
  box(ctx, 383, 268, 12, 6, '#1a2840', 1);
  box(ctx, 386, 279, 6, 6, '#fbf6ea', 1);
  shadow(ctx, 400, 294, 16, 3);
  box(ctx, 400, 260, 16, 34, '#eef2f6', 2);
  fill(ctx, 400, 276, 16, 0.8, '#a9b2bd');
  fill(ctx, 412, 266, 1.2, 6, '#a9b2bd');
  fill(ctx, 412, 280, 1.2, 8, '#a9b2bd');
  plant(ctx, 228, 398);
  plant(ctx, 410, 398);
}

function post(ctx: Ctx) {
  // shelves with packages on the back wall
  shadow(ctx, 500, 306, 70, 4);
  box(ctx, 500, 272, 70, 34, '#7a4f30', 1.5);
  for (let r = 0; r < 2; r++) {
    fill(ctx, 502, 275 + r * 15, 66, 13, '#4a2e1c');
    fill(ctx, 501, 288 + r * 15, 68, 1.6, '#9a6a44');
    for (let i = 0; i < 5; i++) {
      const w = 8 + ((i * 3 + r) % 4);
      box(ctx, 504 + i * 13, 278 + r * 15, w, 10, i % 2 ? '#d7ab78' : '#c4976a', 1);
      fill(ctx, 504 + i * 13 + w / 2 - 0.8, 278 + r * 15, 1.6, 10, '#f0d5a8');
    }
  }
  desk(ctx, 456, 306, 32, '#9a6a44');
  monitor(ctx, MONITORS.releaser);
  chair(ctx, 472, 338);
  // mailboxes
  shadow(ctx, 434, 358, 20, 3);
  box(ctx, 434, 328, 20, 30, '#3f6fc0', 1.5);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 2; c++) {
      box(ctx, 436 + c * 9, 330 + r * 9, 7.5, 7.5, '#5a8ae6', 1);
      fill(ctx, 438 + c * 9, 333 + r * 9, 3.5, 1, '#1f2a44');
    }
  }
  // crates
  for (const [cx, cy, w, h] of [
    [540, 360, 20, 18],
    [552, 344, 16, 15],
    [520, 372, 14, 12],
  ]) {
    shadow(ctx, cx, cy + h, w, 3);
    box(ctx, cx, cy, w, h, '#c99a64', 1);
    ctx.strokeStyle = 'rgba(110,70,35,0.6)';
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    ctx.moveTo(cx + 1, cy + 1);
    ctx.lineTo(cx + w - 1, cy + h - 1);
    ctx.moveTo(cx + w - 1, cy + 1);
    ctx.lineTo(cx + 1, cy + h - 1);
    ctx.stroke();
  }
  plant(ctx, 440, 398);
}

function reception(ctx: Ctx) {
  window_(ctx, 610, 258, 22, 8);
  window_(ctx, 690, 258, 18, 8);
  // counter
  shadow(ctx, 606, 324, 96, 4);
  box(ctx, 606, 312, 96, 12, '#7a5a8e', 1.5);
  box(ctx, 606, 305, 96, 8, '#a383b8', 2);
  // inbox tray (flag drawn live)
  box(ctx, INBOX.x, INBOX.y + 3, INBOX.w, INBOX.h - 3, '#8a93a4', 1);
  // bell
  ellipse(ctx, 633, 302, 3.5, 2.6, '#f0c84a');
  ellipse(ctx, 633, 299, 0.9, 0.9, '#f0c84a');
  // waiting chairs
  for (let i = 0; i < 4; i++) {
    const x = 612 + i * 22;
    shadow(ctx, x, 374, 14, 3);
    box(ctx, x, 356, 14, 6, '#3561b4', 2);
    box(ctx, x, 361, 14, 11, '#4a8ae6', 2);
  }
  plant(ctx, 600, 398);
  plant(ctx, 712, 398);
  plant(ctx, 708, 300);
}

/** Integrations hub: server racks, patch cables and a plug sign for the MCP server. */
function hub(ctx: Ctx) {
  window_(ctx, 748, 258, 20, 8);
  // plug sign on the back wall
  box(ctx, 784, 256, 34, 14, '#26303e', 1);
  box(ctx, 791, 260, 9, 6, '#e5b53b', 1);
  fill(ctx, 793, 257.5, 1.4, 2.5, '#c9ced6');
  fill(ctx, 797, 257.5, 1.4, 2.5, '#c9ced6');
  fill(ctx, 800, 262.5, 6, 1.2, '#e5b53b');
  fill(ctx, 806, 260, 8, 6, '#7fd0a8');
  // server racks with status lights
  for (const x of [834, 856]) {
    shadow(ctx, x, 330, 18, 4);
    box(ctx, x, 274, 18, 56, '#2b303a', 1.5);
    for (let r = 0; r < 6; r++) {
      box(ctx, x + 2, 277 + r * 8.5, 14, 7, '#3d4452', 0.8);
      ellipse(ctx, x + 5, 280.5 + r * 8.5, 0.9, 0.9, r % 3 ? '#5ad08a' : '#f0c84a', false);
      fill(ctx, x + 8, 280 + r * 8.5, 6, 1, '#5aa2ff');
    }
  }
  // patch cables from the racks to the desk
  ctx.lineCap = 'round';
  ctx.lineWidth = 1.4;
  for (const [color, dy] of [
    ['#e05a5a', 0],
    ['#4a8ae6', 3],
    ['#f0c84a', 6],
  ] as const) {
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(843, 330);
    ctx.bezierCurveTo(840, 350 + dy, 800, 352 + dy, 786, 322);
    ctx.stroke();
  }
  desk(ctx, 756, 306, 30, '#5b6474');
  monitor(ctx, MONITORS.integrator);
  chair(ctx, 770, 338, '#2f6f8f');
  plant(ctx, 740, 398);
  plant(ctx, 868, 398);
}

/** Paints everything that never changes into an offscreen canvas at SCALE× resolution. */
export function paintBackground(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = WORLD_W * SCALE;
  canvas.height = WORLD_H * SCALE;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(SCALE, SCALE);
  ctx.lineJoin = 'round';
  grass(ctx);
  street(ctx);
  // building drop shadow on the grass
  ctx.fillStyle = 'rgba(20,30,10,0.28)';
  ctx.beginPath();
  ctx.roundRect(BUILDING.x0 * T + 5, BUILDING.y0 * T + 6, (BUILDING.x1 - BUILDING.x0 + 1) * T, (BUILDING.y1 - BUILDING.y0 + 1) * T + 7, 4);
  ctx.fill();
  corridor(ctx);
  floors(ctx);
  walls(ctx);
  lab(ctx);
  bridge(ctx);
  vault(ctx);
  treasury(ctx);
  school(ctx);
  studio(ctx);
  lounge(ctx);
  post(ctx);
  reception(ctx);
  hub(ctx);
  // corridor plants and water cooler stand in front of the corridor wall face
  for (const x of [11, 23, 34, 43, 53]) plant(ctx, x * T + 8, 12 * T + 15);
  shadow(ctx, 26 * T + 1, 12 * T + 15, 12, 3);
  box(ctx, 26 * T + 2, 12 * T + 3, 10, 12, '#eef2f6', 1.5);
  box(ctx, 26 * T + 3, 12 * T - 5, 8, 9, 'rgba(140,205,240,0.95)', 3);
  outdoorPlants(ctx);
  return canvas;
}
