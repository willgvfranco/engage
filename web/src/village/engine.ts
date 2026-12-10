import type { ModelTier } from '../api.ts';
import { GAUGE, INBOX, MONITORS, VIEWSCREEN, paintBackground, plateFor } from './draw.ts';
import { ROOMS, T, WORLD_H, WORLD_W, roomAt, route, spotFor, type Spot } from './map.ts';
import { UNIFORM, bubble, drawCrew, nameTag, roundRect, type Dir } from './sprites.ts';

export type CrewMode = 'idle' | 'working' | 'queued' | 'failed' | 'stopped' | 'done';

export interface CrewVisual {
  id: string;
  name: string;
  model: ModelTier;
  mode: CrewMode;
  activity: string | null;
  project: string | null;
  count: number;
}

export interface VillageSnapshot {
  crew: CrewVisual[];
  approvals: number;
  finance: { ratio: number; level: string };
  bridge: { project: string | null; stage: string | null };
}

export type VillageClick = { kind: 'agent'; id: string } | { kind: 'approvals' } | { kind: 'none' };

interface Walker {
  id: string;
  x: number;
  y: number;
  path: Array<{ x: number; y: number }>;
  dir: Dir;
  walked: number;
  spotKey: string;
  spot: Spot;
}

const SPEED = 95; // world px per second: a full trip lounge → desk takes ~6 s
const BG = '#5f9a43';

function spotKeyFor(c: CrewVisual): 'work' | 'idle' | 'queue' {
  if (c.mode === 'working') return 'work';
  if (c.mode === 'queued') return 'queue';
  return 'idle';
}

export class Village {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private bg: HTMLCanvasElement;
  private snapshot: VillageSnapshot | null = null;
  private walkers = new Map<string, Walker>();
  private raf = 0;
  private last = 0;
  private cam = { x: 0, y: 0, z: 1 };
  private dpr = 1;
  private selected: string | null = null;
  private hover: string | null = null;
  private drag: { x: number; y: number; camX: number; camY: number; moved: boolean } | null = null;
  private onClick: (c: VillageClick) => void;
  private resizeObserver: ResizeObserver;
  private fitted = false;

  constructor(canvas: HTMLCanvasElement, onClick: (c: VillageClick) => void) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.bg = paintBackground();
    this.onClick = onClick;
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    canvas.addEventListener('pointerdown', this.pointerDown);
    canvas.addEventListener('pointermove', this.pointerMove);
    canvas.addEventListener('pointerup', this.pointerUp);
    canvas.addEventListener('pointerleave', this.pointerLeave);
    canvas.addEventListener('wheel', this.wheel, { passive: false });
    this.resize();
    this.raf = requestAnimationFrame(this.frame);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    this.canvas.removeEventListener('pointerdown', this.pointerDown);
    this.canvas.removeEventListener('pointermove', this.pointerMove);
    this.canvas.removeEventListener('pointerup', this.pointerUp);
    this.canvas.removeEventListener('pointerleave', this.pointerLeave);
    this.canvas.removeEventListener('wheel', this.wheel);
  }

  setSelected(id: string | null) {
    this.selected = id;
  }

  setSnapshot(s: VillageSnapshot) {
    this.snapshot = s;
    for (const c of s.crew) {
      const key = spotKeyFor(c);
      const spot = spotFor(c.id, key);
      const w = this.walkers.get(c.id);
      if (!w) {
        // First sighting: appear in place, no walk.
        this.walkers.set(c.id, { id: c.id, x: spot.x * T, y: spot.y * T, path: [], dir: spot.face, walked: 0, spotKey: key, spot });
        continue;
      }
      if (w.spotKey === key) continue;
      const pts = route(w.spot, spot).map((p) => ({ x: p.x * T, y: p.y * T }));
      // Start from where the character actually is, even mid-walk.
      w.path = [{ x: w.x, y: w.y }, ...pts.slice(1)];
      w.spotKey = key;
      w.spot = spot;
    }
  }

  // ---------------------------------------------------------------- camera

  fit() {
    const cw = this.canvas.clientWidth;
    const ch = this.canvas.clientHeight;
    if (!cw || !ch) return;
    const z = Math.min(cw / WORLD_W, ch / WORLD_H);
    this.cam = { z, x: (WORLD_W - cw / z) / 2, y: (WORLD_H - ch / z) / 2 };
  }

  zoomBy(f: number, sx?: number, sy?: number) {
    const cw = this.canvas.clientWidth;
    const ch = this.canvas.clientHeight;
    const px = sx ?? cw / 2;
    const py = sy ?? ch / 2;
    const wx = this.cam.x + px / this.cam.z;
    const wy = this.cam.y + py / this.cam.z;
    const z = Math.max(0.5, Math.min(6, this.cam.z * f));
    this.cam = { z, x: wx - px / z, y: wy - py / z };
    this.clamp();
  }

  private clamp() {
    const cw = this.canvas.clientWidth / this.cam.z;
    const ch = this.canvas.clientHeight / this.cam.z;
    const mx = Math.max(0, (cw - WORLD_W) / 2);
    const my = Math.max(0, (ch - WORLD_H) / 2);
    this.cam.x = cw >= WORLD_W ? -mx : Math.max(-40, Math.min(WORLD_W - cw + 40, this.cam.x));
    this.cam.y = ch >= WORLD_H ? -my : Math.max(-40, Math.min(WORLD_H - ch + 40, this.cam.y));
  }

  private resize() {
    this.dpr = window.devicePixelRatio || 1;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    this.canvas.width = Math.max(1, Math.round(w * this.dpr));
    this.canvas.height = Math.max(1, Math.round(h * this.dpr));
    if (!this.fitted && w && h) {
      this.fit();
      this.fitted = true;
    } else {
      this.clamp();
    }
  }

  private toWorld(e: PointerEvent | WheelEvent) {
    const r = this.canvas.getBoundingClientRect();
    const sx = e.clientX - r.left;
    const sy = e.clientY - r.top;
    return { sx, sy, x: this.cam.x + sx / this.cam.z, y: this.cam.y + sy / this.cam.z };
  }

  private crewAt(x: number, y: number): string | null {
    let best: string | null = null;
    let bestY = -Infinity;
    for (const w of this.walkers.values()) {
      if (x >= w.x - 8 && x <= w.x + 8 && y >= w.y - 28 && y <= w.y + 4 && w.y > bestY) {
        best = w.id;
        bestY = w.y;
      }
    }
    return best;
  }

  private hitTest(x: number, y: number): VillageClick {
    const crew = this.crewAt(x, y);
    if (crew) return { kind: 'agent', id: crew };
    const room = roomAt(x / T, y / T);
    if (room?.id === 'reception') return { kind: 'approvals' };
    if (room?.agent) return { kind: 'agent', id: room.agent };
    return { kind: 'none' };
  }

  private pointerDown = (e: PointerEvent) => {
    this.canvas.setPointerCapture(e.pointerId);
    this.drag = { x: e.clientX, y: e.clientY, camX: this.cam.x, camY: this.cam.y, moved: false };
  };

  private pointerMove = (e: PointerEvent) => {
    if (this.drag) {
      const dx = e.clientX - this.drag.x;
      const dy = e.clientY - this.drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) this.drag.moved = true;
      if (this.drag.moved) {
        this.cam.x = this.drag.camX - dx / this.cam.z;
        this.cam.y = this.drag.camY - dy / this.cam.z;
        this.clamp();
        this.canvas.style.cursor = 'grabbing';
        return;
      }
    }
    const p = this.toWorld(e);
    const hit = this.hitTest(p.x, p.y);
    this.hover = hit.kind === 'agent' ? hit.id : hit.kind === 'approvals' ? '#approvals' : null;
    this.canvas.style.cursor = hit.kind === 'none' ? 'grab' : 'pointer';
  };

  private pointerUp = (e: PointerEvent) => {
    const drag = this.drag;
    this.drag = null;
    this.canvas.style.cursor = 'grab';
    if (drag && !drag.moved) {
      const p = this.toWorld(e);
      this.onClick(this.hitTest(p.x, p.y));
    }
  };

  private pointerLeave = () => {
    this.hover = null;
  };

  private wheel = (e: WheelEvent) => {
    e.preventDefault();
    const p = this.toWorld(e);
    this.zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15, p.sx, p.sy);
  };

  // ---------------------------------------------------------------- loop

  private frame = (now: number) => {
    // Use real elapsed time (in small sub-steps) so walks keep pace even when the
    // browser throttles frames in a background tab or on a slow machine.
    let elapsed = Math.min(3, (now - (this.last || now)) / 1000);
    this.last = now;
    while (elapsed > 0) {
      const dt = Math.min(0.05, elapsed);
      this.step(dt);
      elapsed -= dt;
    }
    this.render(now);
    this.raf = requestAnimationFrame(this.frame);
  };

  private step(dt: number) {
    for (const w of this.walkers.values()) {
      let budget = SPEED * dt;
      while (budget > 0 && w.path.length > 1) {
        const [a, b] = w.path;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.hypot(dx, dy);
        if (len < 0.01) {
          w.path.shift();
          continue;
        }
        w.dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
        const move = Math.min(budget, len);
        a.x += (dx / len) * move;
        a.y += (dy / len) * move;
        w.x = a.x;
        w.y = a.y;
        w.walked += move;
        budget -= move;
        if (move >= len - 0.01) w.path.shift();
      }
      if (w.path.length <= 1) {
        w.path = [];
        w.dir = w.spot.face;
        w.x = w.spot.x * T;
        w.y = w.spot.y * T;
      }
    }
  }

  private render(now: number) {
    const ctx = this.ctx;
    const s = this.snapshot;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const k = this.cam.z * this.dpr;
    ctx.setTransform(k, 0, 0, k, -this.cam.x * k, -this.cam.y * k);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.bg, 0, 0, WORLD_W, WORLD_H);

    this.drawPlates(ctx);
    if (s) this.drawLive(ctx, s, now);

    // characters, back to front
    const crew = new Map(s?.crew.map((c) => [c.id, c]) ?? []);
    const walkers = [...this.walkers.values()].sort((a, b) => a.y - b.y);
    for (const w of walkers) {
      const c = crew.get(w.id);
      if (!c) continue;
      const moving = w.path.length > 1;
      if (this.selected === w.id || this.hover === w.id) {
        ctx.strokeStyle = this.selected === w.id ? '#f5d77a' : 'rgba(255,255,255,0.6)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(w.x, w.y + 0.5, 8.5, 3, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      drawCrew(ctx, w.x, w.y, {
        agentId: w.id,
        model: c.model,
        dir: w.dir,
        frame: moving ? Math.floor(w.walked / 5) % 2 : 0,
        sitting: !moving && Boolean(w.spot.sit),
        typing: !moving && c.mode === 'working',
        time: now,
      });
    }

    // labels on top of everything
    for (const w of walkers) {
      const c = crew.get(w.id);
      if (!c) continue;
      const moving = w.path.length > 1;
      nameTag(ctx, w.x, w.y + 3, c.name.split(' ')[0] + (c.count > 1 ? ` ×${c.count}` : ''), c.model, this.selected === w.id);
      const headY = w.y - 27 + (w.spot.sit && !moving ? 2.5 : 0);
      if (c.mode === 'working' && !moving) bubble(ctx, w.x, headY, c.activity ?? 'trabalhando…');
      else if (c.mode === 'queued') bubble(ctx, w.x, headY, 'na fila…', 'wait');
      else if (c.mode === 'failed') bubble(ctx, w.x, headY, '! falhou', 'bad');
      else if (c.mode === 'stopped') bubble(ctx, w.x, headY, '■ parado', 'bad');
      else if (c.mode === 'done' && !moving) bubble(ctx, w.x, headY, '✓ concluído', 'ok');
    }
  }

  private drawPlates(ctx: CanvasRenderingContext2D) {
    ctx.font = '700 6px ui-sans-serif, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    for (const room of ROOMS) {
      const p = plateFor(room);
      ctx.fillStyle = '#6b4a2e';
      roundRect(ctx, p.x, p.y, p.w, p.h, 2);
      ctx.strokeStyle = '#d9a35a';
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      ctx.roundRect(p.x + 0.8, p.y + 0.8, p.w - 1.6, p.h - 1.6, 1.5);
      ctx.stroke();
      ctx.fillStyle = '#f6ead0';
      ctx.save();
      ctx.beginPath();
      ctx.rect(p.x, p.y, p.w, p.h);
      ctx.clip();
      ctx.fillText(room.label, p.x + 5, p.y + p.h / 2 + 0.5);
      ctx.restore();
      if (room.agent) {
        ctx.fillStyle = '#f0c84a';
        ctx.beginPath();
        ctx.arc(p.x + p.w - 5, p.y + p.h / 2, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  private drawLive(ctx: CanvasRenderingContext2D, s: VillageSnapshot, now: number) {
    // monitors glow for whoever is working
    for (const c of s.crew) {
      const m = MONITORS[c.id];
      if (!m) continue;
      if (c.mode === 'working') {
        const flick = Math.floor(now / 220) % 3;
        ctx.fillStyle = UNIFORM[c.model].main;
        ctx.globalAlpha = 0.25;
        ctx.fillRect(m.x - 3, m.y - 3, m.w + 6, m.h + 6);
        ctx.globalAlpha = 1;
        ctx.fillStyle = c.id === 'designer' ? '#f4efe6' : '#123049';
        ctx.fillRect(m.x, m.y, m.w, m.h);
        if (c.id === 'designer') {
          const colors = ['#d64545', '#3d7fe0', '#e5b53b', '#3cbf7a'];
          for (let i = 0; i < 4; i++) {
            ctx.fillStyle = colors[(i + flick) % 4];
            ctx.fillRect(m.x + 2 + (i % 2) * 6, m.y + 2 + Math.floor(i / 2) * 5, 4, 3);
          }
        } else {
          for (let i = 0; i < Math.min(4, Math.floor(m.h / 2)); i++) {
            ctx.fillStyle = i === flick ? '#8ff0bd' : '#5aa2ff';
            ctx.fillRect(m.x + 1, m.y + 1 + i * 2, Math.max(2, ((i * 7 + flick * 3) % (m.w - 1)) + 2), 1);
          }
        }
      }
    }

    // bridge viewscreen: current project and stage
    const v = VIEWSCREEN;
    ctx.fillStyle = '#05070d';
    ctx.fillRect(v.x, v.y, v.w, v.h);
    for (let i = 0; i < 14; i++) {
      const sx = v.x + ((i * 37 + now / 40) % v.w);
      ctx.fillStyle = i % 3 ? '#6a7899' : '#e6eaf2';
      ctx.fillRect(sx, v.y + ((i * 5) % (v.h - 1)), 1, 1);
    }
    ctx.font = '700 6px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f5d77a';
    ctx.fillText(
      s.bridge.project ? `${s.bridge.project} · ${s.bridge.stage ?? ''}` : 'sem missão ativa',
      v.x + v.w / 2,
      v.y + v.h / 2 + 0.5,
    );

    // treasury gauge
    const g = GAUGE;
    const pct = Math.max(0, Math.min(1, s.finance.ratio));
    ctx.fillStyle = '#0b0f17';
    ctx.fillRect(g.x, g.y, g.w, g.h);
    ctx.fillStyle = pct >= 1 ? '#f2555a' : pct >= 0.9 ? '#f08a29' : pct >= 0.8 ? '#f0b429' : '#3ccf8e';
    ctx.fillRect(g.x + 1, g.y + 1, Math.max(1, (g.w - 2) * pct), g.h - 2);
    ctx.fillStyle = '#e6eaf2';
    ctx.font = '700 5px ui-sans-serif, system-ui, sans-serif';
    ctx.fillText(`${Math.round(pct * 100)}%`, g.x + g.w / 2, g.y + g.h / 2 + 0.5);

    // approvals inbox: raised flag and count
    const ib = INBOX;
    if (s.approvals > 0) {
      const wave = Math.floor(now / 300) % 2;
      ctx.fillStyle = '#55585f';
      ctx.fillRect(ib.x + ib.w - 2, ib.y - 10, 1, 14);
      ctx.fillStyle = '#f2555a';
      ctx.fillRect(ib.x + ib.w - 1, ib.y - 10 + wave, 6, 4);
      ctx.fillStyle = '#f7f4ea';
      ctx.fillRect(ib.x + 2, ib.y + 1, ib.w - 6, 4);
      ctx.fillStyle = '#5aa2ff';
      roundRect(ctx, ib.x - 18, ib.y - 14, 24, 11, 3);
      ctx.fillStyle = '#05101f';
      ctx.font = '800 6px ui-sans-serif, system-ui, sans-serif';
      ctx.fillText(`${s.approvals} OK?`, ib.x - 6, ib.y - 8.2);
    }
    if (this.hover === '#approvals') {
      ctx.strokeStyle = 'rgba(255,255,255,0.5)';
      ctx.strokeRect(37 * T + 0.5, 16 * T + 0.5, 8 * T - 1, 9 * T - 1);
    }
  }
}
