import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import type { ClipParams, GeneratedObject, IconId, TrackerItem } from './types';

export type MiniId = 'knight' | 'hobgoblin' | 'fighter' | 'owlbear' | 'mage' | 'elemental';

interface MiniAssetSpec {
  id: MiniId;
  url: string;
  color: number;
  roughness: number;
  metalness: number;
}

const MINI_SPECS: MiniAssetSpec[] = [
  { id: 'knight', url: './models/minis/knight.stl', color: 0x8b95a5, roughness: 0.44, metalness: 0.32 },
  { id: 'hobgoblin', url: './models/minis/hobgoblin.stl', color: 0x7c6f68, roughness: 0.62, metalness: 0.1 },
  { id: 'fighter', url: './models/minis/fighter.stl', color: 0xa0988c, roughness: 0.52, metalness: 0.18 },
  { id: 'owlbear', url: './models/minis/owlbear.stl', color: 0x7e6d5c, roughness: 0.68, metalness: 0.06 },
  { id: 'mage', url: './models/minis/mage.stl', color: 0x736c82, roughness: 0.56, metalness: 0.14 },
  { id: 'elemental', url: './models/minis/elemental.stl', color: 0x6f746d, roughness: 0.78, metalness: 0.05 },
];

interface NormalizedMini {
  geometry: THREE.BufferGeometry;
  footprint: number;
  height: number;
  material: THREE.MeshStandardMaterial;
}

export class TabletopMiniLibrary {
  private loader = new STLLoader();
  private cache = new Map<MiniId, NormalizedMini>();
  private loadingStarted = false;
  private onLoadedCallback: (() => void) | null = null;

  public preload(onLoaded: () => void) {
    this.onLoadedCallback = onLoaded;
    if (this.loadingStarted) return;
    this.loadingStarted = true;

    let remaining = MINI_SPECS.length;
    for (const spec of MINI_SPECS) {
      this.loader.load(
        spec.url,
        (rawGeo) => {
          rawGeo.computeBoundingBox();
          const bb = rawGeo.boundingBox!;
          const cx = (bb.min.x + bb.max.x) * 0.5;
          const cy = (bb.min.y + bb.max.y) * 0.5;
          rawGeo.translate(-cx, -cy, -bb.min.z);
          rawGeo.computeVertexNormals();
          rawGeo.computeBoundingBox();
          const nb = rawGeo.boundingBox!;
          const dx = nb.max.x - nb.min.x;
          const dy = nb.max.y - nb.min.y;
          const dz = nb.max.z - nb.min.z;

          const mat = new THREE.MeshStandardMaterial({
            color: spec.color,
            roughness: spec.roughness,
            metalness: spec.metalness,
          });
          this.cache.set(spec.id, {
            geometry: rawGeo,
            footprint: Math.max(10, Math.max(dx, dy)),
            height: Math.max(10, dz),
            material: mat,
          });
          remaining--;
          if (remaining === 0 || this.cache.size === 2) {
            this.onLoadedCallback?.();
          }
        },
        undefined,
        () => {
          remaining--;
        }
      );
    }
  }

  public get(id: MiniId): NormalizedMini | undefined {
    return this.cache.get(id);
  }

  public isSharedGeometry(geo: THREE.BufferGeometry): boolean {
    for (const m of this.cache.values()) {
      if (m.geometry === geo) return true;
    }
    return false;
  }

  public isSharedMaterial(mat: THREE.Material): boolean {
    for (const m of this.cache.values()) {
      if (m.material === mat) return true;
    }
    return false;
  }
}

export function pickMiniIdForItem(item: TrackerItem, index: number, ringOuterDia: number): MiniId {
  if (ringOuterDia >= 45 || item.icon === 'dragon' || item.icon === 'lair') {
    return index % 2 === 0 ? 'owlbear' : 'elemental';
  }
  const icon: IconId = item.icon;
  if (icon === 'shield') return 'knight';
  if (icon === 'person' || icon === 'friends') {
    return index % 2 === 0 ? 'fighter' : 'knight';
  }
  if (icon === 'star') return 'mage';
  // Default enemy rotation
  const enemyCycle: MiniId[] = ['hobgoblin', 'mage', 'knight', 'fighter'];
  return enemyCycle[index % enemyCycle.length];
}

// --- Cached Procedural Textures ---
let cachedWoodTex: THREE.CanvasTexture | null = null;
let cachedMapTex: THREE.CanvasTexture | null = null;
let cachedScreenCenterTex: THREE.CanvasTexture | null = null;
let cachedScreenWingTex: THREE.CanvasTexture | null = null;

function createWoodTexture(): THREE.CanvasTexture {
  if (cachedWoodTex) return cachedWoodTex;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#3a2518';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle walnut grain streaks
  for (let i = 0; i < 240; i++) {
    const y = (i / 240) * 512;
    const h = 1 + (i % 4);
    const alpha = 0.04 + ((i * 37) % 10) * 0.008;
    ctx.fillStyle = i % 2 === 0 ? `rgba(22, 11, 5, ${alpha})` : `rgba(110, 72, 44, ${alpha})`;
    ctx.fillRect(0, y, 512, h);
  }
  // Plank seams
  ctx.strokeStyle = 'rgba(15, 8, 3, 0.38)';
  ctx.lineWidth = 2;
  for (const py of [128, 256, 384]) {
    ctx.beginPath();
    ctx.moveTo(0, py);
    ctx.lineTo(512, py);
    ctx.stroke();
  }

  cachedWoodTex = new THREE.CanvasTexture(c);
  cachedWoodTex.wrapS = THREE.RepeatWrapping;
  cachedWoodTex.wrapT = THREE.RepeatWrapping;
  cachedWoodTex.colorSpace = THREE.SRGBColorSpace;
  return cachedWoodTex;
}

function createBattleMapTexture(): THREE.CanvasTexture {
  if (cachedMapTex) return cachedMapTex;
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 640;
  const ctx = c.getContext('2d')!;

  // Dark weathered dungeon stone / parchment-slate base
  const grad = ctx.createRadialGradient(512, 320, 60, 512, 320, 600);
  grad.addColorStop(0, '#30343d');
  grad.addColorStop(0.65, '#252931');
  grad.addColorStop(1, '#1a1d24');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 640);

  // Subtle dungeon flagstone variation per 1-inch square (16 x 10 grid)
  const cols = 16;
  const rows = 10;
  const cellW = 1024 / cols;
  const cellH = 640 / rows;
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      const seed = (r * 31 + col * 17) % 11;
      const shade = seed > 5 ? `rgba(255,245,220,${(seed - 5) * 0.008})` : `rgba(0,0,0,${seed * 0.015})`;
      ctx.fillStyle = shade;
      ctx.fillRect(col * cellW + 2, r * cellH + 2, cellW - 4, cellH - 4);
    }
  }

  // Crisp 1-inch tactical grid lines
  ctx.strokeStyle = 'rgba(186, 174, 148, 0.24)';
  ctx.lineWidth = 1.6;
  for (let col = 0; col <= cols; col++) {
    const x = Math.round(col * cellW) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 640);
    ctx.stroke();
  }
  for (let r = 0; r <= rows; r++) {
    const y = Math.round(r * cellH) + 0.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(1024, y);
    ctx.stroke();
  }

  // Subtle inner map border
  ctx.strokeStyle = 'rgba(200, 161, 90, 0.35)';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, 1016, 632);

  cachedMapTex = new THREE.CanvasTexture(c);
  cachedMapTex.colorSpace = THREE.SRGBColorSpace;
  cachedMapTex.anisotropy = 8;
  return cachedMapTex;
}

function createDmScreenTexture(isCenter: boolean): THREE.CanvasTexture {
  if (isCenter && cachedScreenCenterTex) return cachedScreenCenterTex;
  if (!isCenter && cachedScreenWingTex) return cachedScreenWingTex;

  const c = document.createElement('canvas');
  c.width = isCenter ? 768 : 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const w = c.width;
  const h = c.height;

  // Deep embossed leatherette mahogany gradient
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#2a1d19');
  grad.addColorStop(0.5, '#1f1512');
  grad.addColorStop(1, '#160f0d');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle leather pebble grain
  for (let i = 0; i < 1200; i++) {
    const x = (i * 197) % w;
    const y = (i * 311) % h;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,230,190,0.025)' : 'rgba(0,0,0,0.06)';
    ctx.fillRect(x, y, 3, 3);
  }

  // Ornate double gold border
  ctx.strokeStyle = '#b9934c';
  ctx.lineWidth = 5;
  ctx.strokeRect(20, 20, w - 40, h - 40);
  ctx.strokeStyle = 'rgba(185, 147, 76, 0.45)';
  ctx.lineWidth = 2;
  ctx.strokeRect(32, 32, w - 64, h - 64);

  // Corner diamonds
  ctx.fillStyle = '#c8a15a';
  for (const [cx, cy] of [
    [32, 32],
    [w - 32, 32],
    [32, h - 32],
    [w - 32, h - 32],
  ]) {
    ctx.beginPath();
    ctx.moveTo(cx, cy - 10);
    ctx.lineTo(cx + 10, cy);
    ctx.lineTo(cx, cy + 10);
    ctx.lineTo(cx - 10, cy);
    ctx.closePath();
    ctx.fill();
  }

  if (isCenter) {
    // Center d20 / compass emblem
    const cx = w * 0.5;
    const cy = h * 0.54;
    ctx.strokeStyle = 'rgba(200, 161, 90, 0.55)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, 94, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 78, 0, Math.PI * 2);
    ctx.stroke();

    // Hexagon d20 outline
    ctx.strokeStyle = '#d4af64';
    ctx.lineWidth = 4;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3 - Math.PI / 2;
      const px = cx + Math.cos(a) * 62;
      const py = cy + Math.sin(a) * 62;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();

    // Inner triangle
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    for (let i = 0; i < 3; i++) {
      const a = (i * 2 * Math.PI) / 3 - Math.PI / 2;
      const px = cx + Math.cos(a) * 42;
      const py = cy + Math.sin(a) * 42;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();

    // Center "20"
    ctx.fillStyle = '#d8b46a';
    ctx.font = '700 32px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('20', cx, cy + 4);
  } else {
    // Wing subtle crest diamond
    const cx = w * 0.5;
    const cy = h * 0.54;
    ctx.strokeStyle = 'rgba(200, 161, 90, 0.35)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 75);
    ctx.lineTo(cx + 55, cy);
    ctx.lineTo(cx, cy + 75);
    ctx.lineTo(cx - 55, cy);
    ctx.closePath();
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  if (isCenter) cachedScreenCenterTex = tex;
  else cachedScreenWingTex = tex;
  return tex;
}

// --- Polyhedral D&D Dice ---

function createD10Geometry(radius: number, height: number): THREE.BufferGeometry {
  // Pentagonal trapezohedron (classic d10)
  const verts: number[] = [];
  const indices: number[] = [];
  const topPole = [0, 0, height * 0.5];
  const botPole = [0, 0, -height * 0.5];
  const ringZ = height * 0.11;

  verts.push(...topPole, ...botPole); // 0 = top, 1 = bot
  // Upper ring: 2..6 (5 verts), Lower ring: 7..11 (offset by 36 deg)
  for (let i = 0; i < 5; i++) {
    const a = (i * 2 * Math.PI) / 5;
    verts.push(Math.cos(a) * radius, Math.sin(a) * radius, ringZ);
  }
  for (let i = 0; i < 5; i++) {
    const a = (i * 2 * Math.PI) / 5 + Math.PI / 5;
    verts.push(Math.cos(a) * radius, Math.sin(a) * radius, -ringZ);
  }

  for (let i = 0; i < 5; i++) {
    const u0 = 2 + i;
    const u1 = 2 + ((i + 1) % 5);
    const l0 = 7 + i;
    const lPrev = 7 + ((i + 4) % 5);
    // Upper kite (2 tris)
    indices.push(0, u0, l0, 0, l0, u1);
    // Lower kite (2 tris)
    indices.push(1, l0, u0, 1, u0, lPrev);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setIndex(indices);
  const nonIndexed = geo.toNonIndexed();
  geo.dispose();
  nonIndexed.computeVertexNormals();
  return nonIndexed;
}

function groundMeshToZ(mesh: THREE.Mesh, zFloor: number) {
  mesh.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(mesh);
  mesh.position.z += zFloor - box.min.z;
}

export interface DiceBody {
  mesh: THREE.Mesh;
  radius: number;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  sleeping: boolean;
  zFloor: number;
}

export function buildInteractiveDice(): DiceBody[] {
  const bodies: DiceBody[] = [];

  const makeDie = (
    geo: THREE.BufferGeometry,
    radius: number,
    color: number,
    pos: [number, number],
    rot: [number, number, number],
    zFloor: number,
    metalness = 0.14,
    roughness = 0.22
  ) => {
    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness,
      flatShading: true,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(pos[0], pos[1], 15);
    mesh.rotation.set(rot[0], rot[1], rot[2]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    groundMeshToZ(mesh, zFloor);

    const body: DiceBody = {
      mesh,
      radius,
      vel: new THREE.Vector3(),
      angVel: new THREE.Vector3(),
      sleeping: true,
      zFloor,
    };
    mesh.userData = { diceBody: body };
    bodies.push(body);
  };

  // Front-left dice cluster
  makeDie(new THREE.IcosahedronGeometry(11.5, 0), 11.0, 0xb81d24, [-196, -118], [0.36, 0.22, 0.4], 0.12, 0.18, 0.2); // Ruby d20
  makeDie(new THREE.DodecahedronGeometry(10.5, 0), 10.2, 0x1d4e89, [-228, -94], [0.55, 0.12, 0.8], 0.12, 0.18, 0.22); // Sapphire d12
  makeDie(createD10Geometry(10.2, 19.0), 10.0, 0x262932, [-174, -142], [1.18, 0.35, 0.6], 0.12, 0.45, 0.26); // Obsidian d10
  makeDie(new THREE.OctahedronGeometry(10.0, 0), 9.6, 0x1e7a4c, [-224, -132], [0.95, 0.78, 0.2], 0.12, 0.15, 0.22); // Emerald d8
  makeDie(new THREE.BoxGeometry(15.2, 15.2, 15.2), 10.2, 0xece3cf, [-150, -150], [0, 0, 0.42], 0.12, 0.08, 0.28); // Ivory d6
  makeDie(new THREE.TetrahedronGeometry(11.5, 0), 9.6, 0x6b3fa0, [-204, -152], [0.62, 0.78, 1.1], 0.12, 0.15, 0.22); // Amethyst d4

  // Front-right hero gold d20 + crimson d6
  makeDie(new THREE.IcosahedronGeometry(11.8, 0), 11.2, 0xc99c45, [196, -116], [0.36, 0.64, -0.3], 0.12, 0.68, 0.26); // Brass/gold d20
  makeDie(new THREE.BoxGeometry(15.2, 15.2, 15.2), 10.2, 0x9e1b22, [224, -92], [0, 0, -0.35], 0.12, 0.15, 0.24); // Crimson d6

  return bodies;
}

export function throwDie(body: DiceBody, vx?: number, vy?: number, vz?: number) {
  const m = body.mesh;
  // Aim gently toward the center of the battle mat if no custom velocity given
  const toCenterX = -m.position.x * 0.65 + (Math.random() - 0.5) * 200;
  const toCenterY = (-20 - m.position.y) * 0.65 + (Math.random() - 0.5) * 160;
  body.vel.set(
    vx ?? Math.max(-340, Math.min(340, toCenterX)),
    vy ?? Math.max(-320, Math.min(320, toCenterY)),
    vz ?? (360 + Math.random() * 140)
  );
  body.angVel.set(
    (Math.random() - 0.5) * 18,
    (Math.random() - 0.5) * 18,
    (Math.random() - 0.5) * 14
  );
  if (m.position.z < body.radius + 2) {
    m.position.z = body.radius + 3;
  }
  body.sleeping = false;
}

export function throwAllDice(bodies: DiceBody[]) {
  bodies.forEach((b, idx) => {
    const angle = (idx / Math.max(1, bodies.length)) * Math.PI * 0.8 - Math.PI * 0.4;
    const speed = 170 + Math.random() * 140;
    const side = b.mesh.position.x >= 0 ? -1 : 1;
    throwDie(
      b,
      side * (110 + Math.random() * 150) + Math.sin(angle) * 60,
      speed * 0.65 + (Math.random() - 0.5) * 120,
      360 + Math.random() * 160
    );
  });
}

export function stepDicePhysics(bodies: DiceBody[], dt: number): boolean {
  let anyActive = false;
  const gravity = 1650; // mm/s² (cinematic tabletop scale)
  const minX = -246;
  const maxX = 246;
  const minY = -166;
  const maxY = 166;

  for (const b of bodies) {
    if (b.sleeping) continue;
    anyActive = true;

    const m = b.mesh;
    b.vel.z -= gravity * dt;
    m.position.x += b.vel.x * dt;
    m.position.y += b.vel.y * dt;
    m.position.z += b.vel.z * dt;

    m.rotation.x += b.angVel.x * dt;
    m.rotation.y += b.angVel.y * dt;
    m.rotation.z += b.angVel.z * dt;

    // Gentle air drag
    b.vel.x *= Math.pow(0.86, dt);
    b.vel.y *= Math.pow(0.86, dt);

    // Table rim wall collisions
    if (m.position.x - b.radius < minX) {
      m.position.x = minX + b.radius;
      b.vel.x = Math.abs(b.vel.x) * 0.55;
      b.angVel.y += b.vel.x * 0.03;
    } else if (m.position.x + b.radius > maxX) {
      m.position.x = maxX - b.radius;
      b.vel.x = -Math.abs(b.vel.x) * 0.55;
      b.angVel.y += b.vel.x * 0.03;
    }
    if (m.position.y - b.radius < minY) {
      m.position.y = minY + b.radius;
      b.vel.y = Math.abs(b.vel.y) * 0.55;
      b.angVel.x -= b.vel.y * 0.03;
    } else if (m.position.y + b.radius > maxY) {
      m.position.y = maxY - b.radius;
      b.vel.y = -Math.abs(b.vel.y) * 0.55;
      b.angVel.x -= b.vel.y * 0.03;
    }

    // DM screen front collision wall (center panel)
    if (
      Math.abs(m.position.x) < DM_SCREEN_CENTER_W * 0.5 + b.radius &&
      m.position.y + b.radius > DM_SCREEN_Y - 6 &&
      m.position.y < DM_SCREEN_Y + 6 &&
      m.position.z < DM_SCREEN_H
    ) {
      m.position.y = DM_SCREEN_Y - 6 - b.radius;
      b.vel.y = -Math.abs(b.vel.y) * 0.52;
      b.angVel.x -= b.vel.y * 0.03;
    }

    // Exact floor collision using world Box3 min.z
    m.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(m);
    if (box.min.z <= b.zFloor) {
      m.position.z += b.zFloor - box.min.z;
      if (b.vel.z < -35) {
        b.vel.z = -b.vel.z * 0.42;
        b.vel.x *= 0.78;
        b.vel.y *= 0.78;
        b.angVel.x = b.angVel.x * 0.65 - b.vel.y * 0.025;
        b.angVel.y = b.angVel.y * 0.65 + b.vel.x * 0.025;
        b.angVel.z *= 0.65;
      } else {
        b.vel.z = 0;
        b.vel.x *= Math.pow(0.06, dt);
        b.vel.y *= Math.pow(0.06, dt);
        b.angVel.multiplyScalar(Math.pow(0.04, dt));
      }

      const linSpeed = Math.hypot(b.vel.x, b.vel.y, b.vel.z);
      const angSpeed = b.angVel.length();
      if (linSpeed < 12 && angSpeed < 0.45 && Math.abs(b.vel.z) < 5) {
        b.vel.set(0, 0, 0);
        b.angVel.set(0, 0, 0);
        groundMeshToZ(m, b.zFloor);
        b.sleeping = true;
      }
    }
  }

  // Pairwise die-to-die elastic collisions
  for (let i = 0; i < bodies.length; i++) {
    for (let j = i + 1; j < bodies.length; j++) {
      const a = bodies[i];
      const b = bodies[j];
      if (a.sleeping && b.sleeping) continue;
      const dx = b.mesh.position.x - a.mesh.position.x;
      const dy = b.mesh.position.y - a.mesh.position.y;
      const dz = b.mesh.position.z - a.mesh.position.z;
      const dist = Math.hypot(dx, dy, dz);
      const minDist = a.radius + b.radius;
      if (dist > 0.001 && dist < minDist) {
        const nx = dx / dist;
        const ny = dy / dist;
        const nz = dz / dist;
        const overlap = (minDist - dist) * 0.52;
        a.mesh.position.x -= nx * overlap;
        a.mesh.position.y -= ny * overlap;
        b.mesh.position.x += nx * overlap;
        b.mesh.position.y += ny * overlap;

        const rvx = b.vel.x - a.vel.x;
        const rvy = b.vel.y - a.vel.y;
        const rvz = b.vel.z - a.vel.z;
        const velAlongN = rvx * nx + rvy * ny + rvz * nz;
        if (velAlongN < 0) {
          const imp = -0.82 * velAlongN;
          a.vel.x -= imp * nx;
          a.vel.y -= imp * ny;
          a.vel.z -= imp * nz * 0.4;
          b.vel.x += imp * nx;
          b.vel.y += imp * ny;
          b.vel.z += imp * nz * 0.4;
          a.sleeping = false;
          b.sleeping = false;
        }
      }
    }
  }

  return anyActive;
}

/**
 * Builds a realistic beveled circular tabletop miniature base (Games Workshop / WizKids style)
 * sized to sit cleanly inside a Mini Base Ring on top of its bottom holder braces.
 */
export function buildMiniBaseMesh(innerDiameter: number): THREE.Mesh {
  const botR = Math.max(8, (innerDiameter - 0.8) * 0.5);
  const topR = Math.max(6.5, botR - 0.9);
  const baseH = 2.8;
  const geo = new THREE.CylinderGeometry(topR, botR, baseH, 32);
  // Rotate CylinderGeometry (Y-up) into Z-up and place bottom at z = 0
  geo.rotateX(Math.PI / 2);
  geo.translate(0, 0, baseH * 0.5);
  const mat = new THREE.MeshStandardMaterial({
    color: 0x1c1f26,
    roughness: 0.72,
    metalness: 0.08,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

// --- Tabletop + 3-Panel Hinged DM Screen ---

export const DM_SCREEN_Y = 106;
export const DM_SCREEN_H = 148;
export const DM_SCREEN_CENTER_W = 256;
export const DM_SCREEN_WING_W = 138;
export const DM_SCREEN_WING_ANGLE = (28 * Math.PI) / 180;

export function buildTabletopEnvironment(clipGap: number): THREE.Group {
  const env = new THREE.Group();
  const woodTex = createWoodTexture();
  const mapTex = createBattleMapTexture();

  // 1. Warm walnut wooden gaming table slab (540 x 380 x 14 mm, top at z = 0)
  const woodMat = new THREE.MeshStandardMaterial({
    map: woodTex,
    roughness: 0.66,
    metalness: 0.05,
  });
  const tableSlab = new THREE.Mesh(new THREE.BoxGeometry(540, 380, 14), woodMat);
  tableSlab.position.set(0, 0, -7);
  tableSlab.receiveShadow = true;
  env.add(tableSlab);

  // Subtle raised outer wooden table rim (like a real recessed gaming table!)
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0x2c1b11,
    roughness: 0.58,
    metalness: 0.08,
  });
  const rimH = 5.5;
  const rimW = 14;
  const northRim = new THREE.Mesh(new THREE.BoxGeometry(540, rimW, rimH), rimMat);
  northRim.position.set(0, 190 - rimW * 0.5, rimH * 0.5);
  northRim.receiveShadow = true;
  const southRim = new THREE.Mesh(new THREE.BoxGeometry(540, rimW, rimH), rimMat);
  southRim.position.set(0, -190 + rimW * 0.5, rimH * 0.5);
  southRim.receiveShadow = true;
  const westRim = new THREE.Mesh(new THREE.BoxGeometry(rimW, 380 - 2 * rimW, rimH), rimMat);
  westRim.position.set(-270 + rimW * 0.5, 0, rimH * 0.5);
  westRim.receiveShadow = true;
  const eastRim = new THREE.Mesh(new THREE.BoxGeometry(rimW, 380 - 2 * rimW, rimH), rimMat);
  eastRim.position.set(270 - rimW * 0.5, 0, rimH * 0.5);
  eastRim.receiveShadow = true;
  env.add(northRim, southRim, westRim, eastRim);

  // 2. Inset 1-inch battle map mat (406.4 x 254.0 mm = 16 x 10 inches)
  const mapMat = new THREE.MeshStandardMaterial({
    map: mapTex,
    roughness: 0.88,
    metalness: 0.02,
  });
  const battleMap = new THREE.Mesh(new THREE.PlaneGeometry(406.4, 254.0), mapMat);
  battleMap.position.set(0, -24, 0.08);
  battleMap.receiveShadow = true;
  env.add(battleMap);

  // 3. 3-Panel Hinged DM Screen (dynamic thickness matching clipGap!)
  const screenT = Math.max(1.2, clipGap - 0.3);
  const centerTex = createDmScreenTexture(true);
  const wingTex = createDmScreenTexture(false);
  const edgeMat = new THREE.MeshStandardMaterial({
    color: 0x221612,
    roughness: 0.55,
    metalness: 0.12,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xc8a15a,
    roughness: 0.34,
    metalness: 0.72,
  });

  const makePanel = (width: number, tex: THREE.CanvasTexture): THREE.Group => {
    const pGrp = new THREE.Group();
    const faceMat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.62,
      metalness: 0.08,
    });
    const backMat = new THREE.MeshStandardMaterial({
      color: 0x231b16,
      roughness: 0.74,
      metalness: 0.05,
    });
    // BoxGeometry material order: +X, -X, +Y (DM side), -Y (player side), +Z (top), -Z (bottom)
    const panel = new THREE.Mesh(new THREE.BoxGeometry(width, screenT, DM_SCREEN_H), [
      edgeMat,
      edgeMat,
      backMat,
      faceMat,
      edgeMat,
      edgeMat,
    ]);
    panel.position.set(0, 0, DM_SCREEN_H * 0.5);
    panel.castShadow = true;
    panel.receiveShadow = true;
    pGrp.add(panel);

    // Subtle brass bottom trim strip
    const botTrim = new THREE.Mesh(
      new THREE.BoxGeometry(width + 0.6, screenT + 0.8, 3.2),
      brassMat
    );
    botTrim.position.set(0, 0, 1.6);
    pGrp.add(botTrim);

    return pGrp;
  };

  const centerPanel = makePanel(DM_SCREEN_CENTER_W, centerTex);
  centerPanel.position.set(0, DM_SCREEN_Y, 0);
  env.add(centerPanel);

  // Left wing hinged at (-DM_SCREEN_CENTER_W / 2, DM_SCREEN_Y), folded BACK toward the DM (+Y)
  const leftPivot = new THREE.Group();
  leftPivot.position.set(-DM_SCREEN_CENTER_W * 0.5, DM_SCREEN_Y, 0);
  leftPivot.rotation.z = -DM_SCREEN_WING_ANGLE;
  const leftWing = makePanel(DM_SCREEN_WING_W, wingTex);
  leftWing.position.set(-DM_SCREEN_WING_W * 0.5, 0, 0);
  leftPivot.add(leftWing);
  env.add(leftPivot);

  // Right wing hinged at (+DM_SCREEN_CENTER_W / 2, DM_SCREEN_Y), folded BACK toward the DM (+Y)
  const rightPivot = new THREE.Group();
  rightPivot.position.set(DM_SCREEN_CENTER_W * 0.5, DM_SCREEN_Y, 0);
  rightPivot.rotation.z = DM_SCREEN_WING_ANGLE;
  const rightWing = makePanel(DM_SCREEN_WING_W, wingTex);
  rightWing.position.set(DM_SCREEN_WING_W * 0.5, 0, 0);
  rightPivot.add(rightWing);
  env.add(rightPivot);

  // Brass vertical hinge rods at the two folds
  for (const hx of [-DM_SCREEN_CENTER_W * 0.5, DM_SCREEN_CENTER_W * 0.5]) {
    const hinge = new THREE.Mesh(
      new THREE.CylinderGeometry(2.4, 2.4, DM_SCREEN_H - 6, 12),
      brassMat
    );
    hinge.rotation.x = Math.PI / 2;
    hinge.position.set(hx, DM_SCREEN_Y, DM_SCREEN_H * 0.5);
    hinge.castShadow = true;
    env.add(hinge);
  }

  return env;
}

/**
 * Computes clean, non-overlapping tactical positions on the 1-inch battle grid
 * for up to 8 Mini Base Rings of any mix of sizes (Medium..Gargantuan).
 */
export function computeBattleGridPositions(
  diameters: number[]
): Array<{ x: number; y: number; yaw: number }> {
  const placed: Array<{ x: number; y: number; r: number; yaw: number }> = [];
  // Curated tactical candidate slots on the 16x10 inch battle mat (centered at y = -14)
  const candidates: Array<[number, number, number]> = [
    [-38, -22, 0.08],
    [38, -16, -0.1],
    [-96, -42, 0.14],
    [98, -36, -0.12],
    [0, 32, 0.04],
    [-64, 28, 0.1],
    [66, 30, -0.08],
    [-128, 12, 0.16],
    [128, 10, -0.14],
    [-14, -74, 0.06],
    [48, -76, -0.09],
    [-76, -82, 0.12],
    [116, -80, -0.12],
    [-142, -58, 0.15],
    [142, -56, -0.15],
  ];

  const minPad = 10;
  for (let i = 0; i < diameters.length; i++) {
    const r = diameters[i] * 0.5;
    let chosen: { x: number; y: number; r: number; yaw: number } | null = null;

    for (const [cx, cy, yaw] of candidates) {
      // Keep inside battle map bounds
      if (Math.abs(cx) + r > 186 || cy + r > 86 || cy - r < -118) continue;
      const collides = placed.some(
        (p) => Math.hypot(p.x - cx, p.y - cy) < p.r + r + minPad
      );
      if (!collides) {
        chosen = { x: cx, y: cy, r, yaw };
        break;
      }
    }

    if (!chosen) {
      // Fallback spiral search if many Huge/Gargantuan rings are present
      outer: for (let ring = 0; ring <= 140; ring += 22) {
        for (let a = 0; a < 12; a++) {
          const ang = (a * Math.PI * 2) / 12;
          const cx = Math.cos(ang) * ring;
          const cy = -18 + Math.sin(ang) * Math.min(ring, 80);
          if (Math.abs(cx) + r > 186 || cy + r > 86 || cy - r < -118) continue;
          const collides = placed.some(
            (p) => Math.hypot(p.x - cx, p.y - cy) < p.r + r + minPad
          );
          if (!collides) {
            chosen = { x: cx, y: cy, r, yaw: 0 };
            break outer;
          }
        }
      }
    }

    if (chosen) placed.push(chosen);
  }

  return placed.map(({ x, y, yaw }) => ({ x, y, yaw }));
}

/**
 * Computes mounting transforms along the top edge of the 3-panel DM screen
 * for up to 12 clips (first 9 along center panel, overflow onto wings).
 */
export function computeScreenClipSlots(
  count: number,
  clipWidth: number
): Array<{ x: number; y: number; rotZ: number }> {
  const slots: Array<{ x: number; y: number; rotZ: number }> = [];
  const centerMax = Math.min(count, 9);
  const spacing = Math.min(27, Math.max(clipWidth + 3.5, 224 / Math.max(1, centerMax)));
  const startX = -((centerMax - 1) * spacing) * 0.5;

  for (let i = 0; i < centerMax; i++) {
    slots.push({
      x: startX + i * spacing,
      y: DM_SCREEN_Y,
      rotZ: 0,
    });
  }

  // Overflow clips onto left & right angled wings (folded back toward +Y)
  for (let extra = centerMax; extra < count; extra++) {
    const idx = extra - centerMax;
    const isLeft = idx % 2 === 0;
    const wingIdx = Math.floor(idx / 2);
    const distFromHinge = 32 + wingIdx * (clipWidth + 6);
    if (distFromHinge > DM_SCREEN_WING_W - 18) break;

    const hingeX = isLeft ? -DM_SCREEN_CENTER_W * 0.5 : DM_SCREEN_CENTER_W * 0.5;
    const dir = isLeft ? -1 : 1;
    const ang = isLeft ? -DM_SCREEN_WING_ANGLE : DM_SCREEN_WING_ANGLE;
    slots.push({
      x: hingeX + dir * Math.cos(DM_SCREEN_WING_ANGLE) * distFromHinge,
      y: DM_SCREEN_Y + Math.sin(DM_SCREEN_WING_ANGLE) * distFromHinge,
      rotZ: ang,
    });
  }

  return slots;
}

/**
 * Assembles a single item's DM clip objects (2-part or 1-piece) and returns a
 * THREE.Group whose origin sits at (clipCenterX = 0, gapCenterY = 0, bridgeUndersideZ = 0)
 * with Front Plate facing -Y (toward players) and Back Plate facing +Y (toward DM).
 */
export function mountClipAssemblyAtOrigin(
  clipObjs: GeneratedObject[],
  clipParams: ClipParams,
  objectToGroup: (obj: GeneratedObject) => THREE.Group
): THREE.Group | null {
  const onePiece = clipObjs.find((o) => o.kind === 'clip-onepiece');
  const T = clipParams.legThickness;
  const G = clipParams.clipGap;

  if (onePiece) {
    const root = new THREE.Group();
    const grp = objectToGroup(onePiece);
    // Undo the side-lying rotation from generateDmClip
    grp.rotation.y = -Math.PI / 2;
    const inner = new THREE.Group();
    inner.add(grp);
    inner.rotation.x = Math.PI / 2;
    inner.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(inner);
    // Center X and Y (gap center), place top edge at bridgeInset + bridgeLength above z=0
    const bridgeOffsetFromTop = clipParams.bridgeInset + clipParams.bridgeLength;
    inner.position.set(
      -(box.min.x + box.max.x) * 0.5,
      -(box.min.y + box.max.y) * 0.5,
      bridgeOffsetFromTop - box.max.z
    );
    root.add(inner);
    return root;
  }

  const front = clipObjs.find((o) => o.kind === 'clip-front');
  const back = clipObjs.find((o) => o.kind === 'clip-back');
  const bridge = clipObjs.find((o) => o.kind === 'clip-bridge');
  if (!front && !back) return null;

  const clipRoot = new THREE.Group();
  let lFront = clipParams.frontLegLength;
  if (front) {
    lFront = front.bounds.max[1] - front.bounds.min[1];
    const grp = objectToGroup(front);
    grp.position.set(0, 0, T + G);
    clipRoot.add(grp);
  }
  if (back) {
    const grp = objectToGroup(back);
    grp.rotation.y = Math.PI;
    const offY = back.previewOffset?.[1] ?? 0;
    grp.position.set(0, offY, T);
    clipRoot.add(grp);
  }
  if (bridge) {
    const grp = objectToGroup(bridge);
    const off = bridge.previewOffset ?? [0, 0, 0];
    grp.position.set(off[0], off[1], off[2]);
    clipRoot.add(grp);
  }

  // Rotate +90° around X: local +Z (front face) -> world -Y (players), local +Y (top) -> world +Z (up)
  clipRoot.rotation.x = Math.PI / 2;
  const bridgeUndersideLocalY =
    lFront * 0.5 - clipParams.bridgeInset - clipParams.bridgeLength;
  clipRoot.position.set(0, T + G * 0.5, -bridgeUndersideLocalY);

  const wrapper = new THREE.Group();
  wrapper.add(clipRoot);
  return wrapper;
}
