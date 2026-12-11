/**
 * Village layout in tiles (16 px). Coordinates of spots are in tile units but may be
 * fractional; multiply by T to get world pixels. A spot is where a character's feet stand.
 */
export const T = 16;
export const MAP_W = 58;
export const MAP_H = 31;
export const WORLD_W = MAP_W * T;
export const WORLD_H = MAP_H * T;

export type RoomId = 'lab' | 'bridge' | 'vault' | 'treasury' | 'school' | 'studio' | 'lounge' | 'post' | 'reception' | 'hub';

export interface Room {
  id: RoomId;
  label: string;
  /** Interior, inclusive. Row y0 is the back wall face, the floor starts at y0 + 1. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Left tile of the 2-tile door in the corridor wall. */
  doorX: number;
  doorY: number;
  floor: [string, string];
  wall: string;
  /** Crew member who works here; clicking the room selects them. */
  agent?: string;
}

export const ROOMS: Room[] = [
  { id: 'lab', label: 'LABORATÓRIO DE TESTES', x0: 3, y0: 3, x1: 12, y1: 10, doorX: 7, doorY: 11, floor: ['#dfe6ee', '#cfd8e2'], wall: '#d9e4ea', agent: 'qa' },
  { id: 'bridge', label: 'PONTE DE COMANDO', x0: 14, y0: 3, x1: 25, y1: 10, doorX: 19, doorY: 11, floor: ['#1f2a4a', '#24315a'], wall: '#2c3550', agent: 'pm' },
  { id: 'vault', label: 'COFRE DE SEGURANÇA', x0: 27, y0: 3, x1: 35, y1: 10, doorX: 31, doorY: 11, floor: ['#8b95a5', '#7f8899'], wall: '#5b6372', agent: 'security' },
  { id: 'treasury', label: 'TESOURARIA', x0: 37, y0: 3, x1: 44, y1: 10, doorX: 40, doorY: 11, floor: ['#7a5233', '#6e4a2e'], wall: '#e7d8b8', agent: 'finance' },
  { id: 'school', label: 'ESCOLA DE IDIOMAS', x0: 46, y0: 3, x1: 54, y1: 10, doorX: 49, doorY: 11, floor: ['#7b5aa6', '#71519b'], wall: '#efe3f5', agent: 'translator' },
  { id: 'studio', label: 'ESTÚDIO DE DESIGN', x0: 3, y0: 16, x1: 12, y1: 24, doorX: 7, doorY: 15, floor: ['#c9a06b', '#bf9761'], wall: '#f0e2cf', agent: 'designer' },
  { id: 'lounge', label: 'LOUNGE', x0: 14, y0: 16, x1: 25, y1: 24, doorX: 19, doorY: 15, floor: ['#3f6e5a', '#457762'], wall: '#e9dcc4' },
  { id: 'post', label: 'CORREIO', x0: 27, y0: 16, x1: 35, y1: 24, doorX: 31, doorY: 15, floor: ['#9b7653', '#8f6c4a'], wall: '#eadcc0', agent: 'releaser' },
  { id: 'reception', label: 'APROVAÇÕES', x0: 37, y0: 16, x1: 44, y1: 24, doorX: 41, doorY: 15, floor: ['#e8e0cf', '#d4cab5'], wall: '#efe6d3' },
  { id: 'hub', label: 'INTEGRAÇÕES', x0: 46, y0: 16, x1: 54, y1: 24, doorX: 50, doorY: 15, floor: ['#3a4250', '#343b48'], wall: '#cfd6e0', agent: 'integrator' },
];

export const CORRIDOR = { x0: 3, y0: 12, x1: 54, y1: 14 };
export const CORRIDOR_Y = 13.4;
export const BUILDING = { x0: 2, y0: 2, x1: 55, y1: 25 };

export interface Spot {
  x: number;
  y: number;
  room: RoomId | 'corridor';
  face: 'up' | 'down' | 'left' | 'right';
  sit?: boolean;
}

export const SPOTS: Record<string, Spot> = {
  'pm.work': { x: 17.5, y: 7.9, room: 'bridge', face: 'up', sit: true },
  'pm.idle': { x: 20, y: 9.3, room: 'bridge', face: 'down', sit: true },
  'qa.work': { x: 5.5, y: 7.9, room: 'lab', face: 'up', sit: true },
  'security.work': { x: 29.5, y: 7.9, room: 'vault', face: 'up', sit: true },
  'finance.work': { x: 42.5, y: 7.9, room: 'treasury', face: 'up', sit: true },
  'finance.idle': { x: 42.5, y: 7.9, room: 'treasury', face: 'up', sit: true },
  'translator.work': { x: 48.1, y: 7.9, room: 'school', face: 'up', sit: true },
  'designer.work': { x: 5.5, y: 20.9, room: 'studio', face: 'up' },
  'releaser.work': { x: 29.5, y: 20.9, room: 'post', face: 'up', sit: true },
  'integrator.work': { x: 48.1, y: 20.9, room: 'hub', face: 'up', sit: true },
  'qa.idle': { x: 15.6, y: 19.6, room: 'lounge', face: 'down', sit: true },
  'security.idle': { x: 17.4, y: 19.6, room: 'lounge', face: 'down', sit: true },
  'designer.idle': { x: 15.6, y: 23.5, room: 'lounge', face: 'up', sit: true },
  'releaser.idle': { x: 17.4, y: 23.5, room: 'lounge', face: 'up', sit: true },
  // the Translator kills time at the ping-pong table
  'translator.idle': { x: 21.1, y: 21.4, room: 'lounge', face: 'right' },
  // ...and the Integrator plays against them from the other side
  'integrator.idle': { x: 25.6, y: 21.4, room: 'lounge', face: 'left' },
};

export function roomById(id: RoomId): Room {
  return ROOMS.find((r) => r.id === id)!;
}

/** Waiting spot in the corridor, in front of the agent's own room. */
export function queueSpot(agentId: string): Spot {
  const work = SPOTS[`${agentId}.work`];
  const room = work && work.room !== 'corridor' ? roomById(work.room) : roomById('lounge');
  const top = room.doorY < CORRIDOR.y0 + 1;
  return { x: room.doorX + 1 + 1.3, y: top ? 12.6 : 14.4, room: 'corridor', face: top ? 'up' : 'down' };
}

export function spotFor(agentId: string, key: 'work' | 'idle' | 'queue'): Spot {
  if (key === 'queue') return queueSpot(agentId);
  return SPOTS[`${agentId}.${key}`] ?? SPOTS[`${agentId}.work`] ?? { x: 20, y: 20, room: 'lounge', face: 'down' };
}

type P = { x: number; y: number };

/** Points from a spot out to the corridor walking line. */
function exitPath(s: Spot): P[] {
  if (s.room === 'corridor') return [{ x: s.x, y: s.y }, { x: s.x, y: CORRIDOR_Y }];
  const room = roomById(s.room);
  const doorX = room.doorX + 1;
  return [{ x: s.x, y: s.y }, { x: doorX, y: s.y }, { x: doorX, y: CORRIDOR_Y }];
}

/** Walking route between two spots, in tile units. Rooms connect only through the corridor. */
export function route(from: Spot, to: Spot): P[] {
  if (from.room === to.room && from.room !== 'corridor') {
    return [{ x: from.x, y: from.y }, { x: to.x, y: from.y }, { x: to.x, y: to.y }];
  }
  const out = exitPath(from);
  const back = exitPath(to).reverse();
  return [...out, ...back];
}

/** Room under a tile coordinate, if any. */
export function roomAt(tx: number, ty: number): Room | null {
  return ROOMS.find((r) => tx >= r.x0 && tx <= r.x1 + 0.999 && ty >= r.y0 && ty <= r.y1 + 0.999) ?? null;
}
