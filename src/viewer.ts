import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  DM_SCREEN_H,
  TabletopMiniLibrary,
  buildInteractiveDice,
  buildMiniBaseMesh,
  buildTabletopEnvironment,
  computeBattleGridPositions,
  computeScreenClipSlots,
  mountClipAssemblyAtOrigin,
  pickMiniIdForItem,
  stepDicePhysics,
  throwAllDice,
  throwDie,
  type DiceBody,
} from './tabletopScene';
import type {
  ClipParams,
  ColorConfig,
  GeneratedObject,
  GeneratedPart,
  PlateConfig,
  TrackerItem,
} from './types';

export type ViewMode = 'cinematic' | 'single' | 'plate';
export type ClipPose = 'assembled' | 'exploded' | 'flat';

export interface CinematicEntry {
  item: TrackerItem;
  ring?: GeneratedObject;
  clipObjs: GeneratedObject[];
}

export class StudioViewer {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private plateGroup = new THREE.Group();
  private contentGroup = new THREE.Group();
  private diceGroup = new THREE.Group();
  private diceBodies: DiceBody[] = [];
  private miniTokens: THREE.Group[] = [];
  private customMiniPositions = new Map<string, { x: number; y: number }>();
  private raycaster = new THREE.Raycaster();
  private dragPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  private pointerNdc = new THREE.Vector2();
  private dragState:
    | {
        kind: 'mini';
        token: THREE.Group;
        itemId: string;
        radius: number;
        offsetX: number;
        offsetY: number;
      }
    | {
        kind: 'die';
        body: DiceBody;
        startClientX: number;
        startClientY: number;
        moved: boolean;
        lastX: number;
        lastY: number;
        lastTime: number;
        vx: number;
        vy: number;
      }
    | null = null;
  private lastFrameTime = performance.now();
  private materials: Record<1 | 2 | 3, THREE.MeshStandardMaterial>;
  private partMaterialCache = new Map<string, THREE.MeshStandardMaterial>();
  private miniLib = new TabletopMiniLibrary();
  private lastCinematic: {
    entries: CinematicEntry[];
    clipParams: ClipParams;
    braceHeight: number;
    showcaseObjs?: GeneratedObject[];
  } | null = null;
  private isCinematicMode = false;
  private keyLight!: THREE.DirectionalLight;
  private rimLight!: THREE.DirectionalLight;
  private resizeObserver: ResizeObserver;
  private rafId = 0;

  constructor(container: HTMLElement, colors: ColorConfig) {
    this.container = container;

    this.scene = new THREE.Scene();
    this.scene.background = null;

    // Z-up to match CAD and Bambu Studio coordinates 1:1
    this.camera = new THREE.PerspectiveCamera(36, 1, 0.5, 4000);
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(55, -75, 65);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxDistance = 1400;
    this.controls.minDistance = 10;

    // Crisp studio lighting
    const hemi = new THREE.HemisphereLight(0xf3f7ff, 0x262c38, 0.9);
    hemi.position.set(0, 0, 300);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xffffff, 1.45);
    key.position.set(160, -140, 260);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.near = 20;
    key.shadow.camera.far = 900;
    const d = 290;
    key.shadow.camera.left = -d;
    key.shadow.camera.right = d;
    key.shadow.camera.top = d;
    key.shadow.camera.bottom = -d;
    key.shadow.bias = -0.0005;
    this.keyLight = key;
    this.scene.add(key);

    const rim = new THREE.DirectionalLight(0xb8d0ff, 0.6);
    rim.position.set(-160, 180, 120);
    this.rimLight = rim;
    this.scene.add(rim);

    this.materials = {
      1: new THREE.MeshStandardMaterial({
        color: colors.body,
        roughness: 0.42,
        metalness: 0.04,
      }),
      2: new THREE.MeshStandardMaterial({
        color: colors.text,
        roughness: 0.38,
        metalness: 0.02,
      }),
      3: new THREE.MeshStandardMaterial({
        color: colors.inset,
        roughness: 0.48,
        metalness: 0.04,
      }),
    };

    this.scene.add(this.plateGroup);
    this.scene.add(this.contentGroup);
    this.scene.add(this.diceGroup);

    // Initialize interactive polyhedral dice once
    this.diceBodies = buildInteractiveDice();
    for (const d of this.diceBodies) {
      this.diceGroup.add(d.mesh);
    }
    this.diceGroup.visible = false;

    this.bindPointerInteractions();

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    this.animate();

    // Preload open-licensed D&D miniature STLs asynchronously for cinematic tabletop view
    this.miniLib.preload(() => {
      if (this.isCinematicMode && this.lastCinematic) {
        this.showCinematic(
          this.lastCinematic.entries,
          this.lastCinematic.clipParams,
          this.lastCinematic.braceHeight,
          false,
          this.lastCinematic.showcaseObjs
        );
      }
    });
  }

  private animate = () => {
    this.rafId = requestAnimationFrame(this.animate);
    const now = performance.now();
    const dt = Math.min(0.033, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;
    if (this.isCinematicMode && this.diceBodies.length > 0) {
      stepDicePhysics(this.diceBodies, dt);
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  public rollDice() {
    if (!this.isCinematicMode) return;
    throwAllDice(this.diceBodies);
  }

  private getPointerRayHitOnPlane(e: PointerEvent, zPlane = 0): THREE.Vector3 | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    this.dragPlane.constant = -zPlane;
    const hit = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(this.dragPlane, hit) ? hit : null;
  }

  private findMiniTokenAncestor(obj: THREE.Object3D | null): THREE.Group | null {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (cur.userData?.draggableMini) return cur as THREE.Group;
      cur = cur.parent;
    }
    return null;
  }

  private bindPointerInteractions() {
    const dom = this.renderer.domElement;

    const onPointerDown = (e: PointerEvent) => {
      if (!this.isCinematicMode || e.button !== 0) return;
      const rect = dom.getBoundingClientRect();
      this.pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.pointerNdc, this.camera);

      // 1. Check dice first
      const diceMeshes = this.diceBodies.map((d) => d.mesh);
      const dieHits = this.raycaster.intersectObjects(diceMeshes, false);
      if (dieHits.length > 0) {
        const body = dieHits[0].object.userData.diceBody as DiceBody;
        this.controls.enabled = false;
        body.sleeping = true;
        body.vel.set(0, 0, 0);
        body.angVel.set(0, 0, 0);
        this.dragState = {
          kind: 'die',
          body,
          startClientX: e.clientX,
          startClientY: e.clientY,
          moved: false,
          lastX: body.mesh.position.x,
          lastY: body.mesh.position.y,
          lastTime: performance.now(),
          vx: 0,
          vy: 0,
        };
        dom.style.cursor = 'grabbing';
        dom.setPointerCapture(e.pointerId);
        e.stopPropagation();
        return;
      }

      // 2. Check draggable miniature tokens (ring + base + STL sculpt)
      if (this.miniTokens.length > 0) {
        const miniHits = this.raycaster.intersectObjects(this.miniTokens, true);
        if (miniHits.length > 0) {
          const token = this.findMiniTokenAncestor(miniHits[0].object);
          const planeHit = this.getPointerRayHitOnPlane(e, 0);
          if (token && planeHit) {
            this.controls.enabled = false;
            token.position.z = 6.5; // tactile tabletop pickup lift
            this.dragState = {
              kind: 'mini',
              token,
              itemId: String(token.userData.itemId ?? ''),
              radius: Number(token.userData.radius ?? 14),
              offsetX: token.position.x - planeHit.x,
              offsetY: token.position.y - planeHit.y,
            };
            dom.style.cursor = 'grabbing';
            dom.setPointerCapture(e.pointerId);
            e.stopPropagation();
          }
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!this.isCinematicMode) {
        dom.style.cursor = '';
        return;
      }

      if (this.dragState) {
        if (this.dragState.kind === 'mini') {
          const hit = this.getPointerRayHitOnPlane(e, 0);
          if (hit) {
            const r = this.dragState.radius;
            const nx = Math.max(-196 + r, Math.min(196 - r, hit.x + this.dragState.offsetX));
            const ny = Math.max(-146 + r, Math.min(94 - r, hit.y + this.dragState.offsetY));
            this.dragState.token.position.x = nx;
            this.dragState.token.position.y = ny;
          }
        } else if (this.dragState.kind === 'die') {
          const distPx = Math.hypot(
            e.clientX - this.dragState.startClientX,
            e.clientY - this.dragState.startClientY
          );
          if (distPx >= 6) {
            this.dragState.moved = true;
            const hit = this.getPointerRayHitOnPlane(e, 24);
            if (hit) {
              const now = performance.now();
              const dt = Math.max(0.008, (now - this.dragState.lastTime) / 1000);
              const nx = Math.max(-236, Math.min(236, hit.x));
              const ny = Math.max(-156, Math.min(92, hit.y));
              this.dragState.vx = this.dragState.vx * 0.45 + ((nx - this.dragState.lastX) / dt) * 0.55;
              this.dragState.vy = this.dragState.vy * 0.45 + ((ny - this.dragState.lastY) / dt) * 0.55;
              this.dragState.lastX = nx;
              this.dragState.lastY = ny;
              this.dragState.lastTime = now;
              this.dragState.body.mesh.position.set(nx, ny, 24);
              this.dragState.body.mesh.rotation.x += 0.12;
              this.dragState.body.mesh.rotation.y += 0.15;
            }
          }
        }
        return;
      }

      // Hover cursor check
      const rect = dom.getBoundingClientRect();
      this.pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.pointerNdc, this.camera);
      const diceHits = this.raycaster.intersectObjects(
        this.diceBodies.map((d) => d.mesh),
        false
      );
      if (diceHits.length > 0) {
        dom.style.cursor = 'pointer';
        return;
      }
      const miniHits =
        this.miniTokens.length > 0
          ? this.raycaster.intersectObjects(this.miniTokens, true)
          : [];
      dom.style.cursor = miniHits.length > 0 ? 'grab' : '';
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!this.dragState) return;
      const st = this.dragState;
      this.dragState = null;
      this.controls.enabled = true;
      dom.style.cursor = '';
      if (dom.hasPointerCapture(e.pointerId)) {
        dom.releasePointerCapture(e.pointerId);
      }

      if (st.kind === 'mini') {
        st.token.position.z = 0.1;
        if (st.itemId) {
          this.customMiniPositions.set(st.itemId, {
            x: st.token.position.x,
            y: st.token.position.y,
          });
        }
      } else if (st.kind === 'die') {
        if (!st.moved) {
          // Simple click throws the die!
          throwDie(st.body);
        } else {
          // Flick-release throws along pointer velocity
          const vx = Math.max(-520, Math.min(520, st.vx * 0.75));
          const vy = Math.max(-520, Math.min(520, st.vy * 0.75));
          const speed = Math.hypot(vx, vy);
          throwDie(st.body, vx, vy, 220 + Math.min(260, speed * 0.45));
        }
      }
    };

    dom.addEventListener('pointerdown', onPointerDown, true);
    dom.addEventListener('pointermove', onPointerMove);
    dom.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('pointercancel', onPointerUp);
  }

  private resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  public updateColors(colors: ColorConfig) {
    this.materials[1].color.set(colors.body);
    this.materials[2].color.set(colors.text);
    this.materials[3].color.set(colors.inset);
  }

  private getMaterialForPart(part: GeneratedPart): THREE.MeshStandardMaterial {
    if (!part.colorHex) {
      return this.materials[(part.extruder === 2 ? 2 : part.extruder === 3 ? 3 : 1)];
    }
    const norm = part.colorHex.trim().toLowerCase();
    const key = `${part.role}:${norm}`;
    let mat = this.partMaterialCache.get(key);
    if (!mat) {
      const roughness = part.role === 'text' ? 0.38 : part.role === 'inset' ? 0.48 : 0.42;
      const metalness = part.role === 'text' ? 0.02 : 0.04;
      mat = new THREE.MeshStandardMaterial({
        color: norm,
        roughness,
        metalness,
      });
      this.partMaterialCache.set(key, mat);
    }
    return mat;
  }

  private isSharedMaterial(mat: THREE.Material): boolean {
    if (Object.values(this.materials).includes(mat as THREE.MeshStandardMaterial)) {
      return true;
    }
    for (const cached of this.partMaterialCache.values()) {
      if (cached === mat) return true;
    }
    return this.miniLib.isSharedMaterial(mat);
  }

  private clearGroup(group: THREE.Group) {
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        if (!this.miniLib.isSharedGeometry(obj.geometry)) {
          obj.geometry.dispose();
        }
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => {
            if (!this.isSharedMaterial(m)) m.dispose();
          });
        } else if (obj.material instanceof THREE.Material && !this.isSharedMaterial(obj.material)) {
          obj.material.dispose();
        }
      }
    });
    group.clear();
  }

  private setLightingMode(cinematic: boolean) {
    this.isCinematicMode = cinematic;
    this.diceGroup.visible = cinematic;
    if (!cinematic) {
      this.miniTokens = [];
      this.dragState = null;
      this.controls.enabled = true;
      this.renderer.domElement.style.cursor = '';
    }
    if (cinematic) {
      this.keyLight.color.setHex(0xfff1dc);
      this.keyLight.intensity = 1.65;
      this.keyLight.position.set(140, -200, 300);
      this.rimLight.color.setHex(0xc4d8ff);
      this.rimLight.intensity = 0.7;
    } else {
      this.keyLight.color.setHex(0xffffff);
      this.keyLight.intensity = 1.45;
      this.keyLight.position.set(160, -140, 260);
      this.rimLight.color.setHex(0xb8d0ff);
      this.rimLight.intensity = 0.6;
    }
  }

  private buildPlateGrid(plate: PlateConfig, plateCount: number) {
    this.clearGroup(this.plateGroup);
    const stride = plate.width + 24;
    const count = Math.max(1, plateCount);

    for (let i = 0; i < count; i++) {
      const cx = plate.width * 0.5 + i * stride;
      const cy = plate.depth * 0.5;

      // Textured dark PEI-style plate surface
      const slabGeo = new THREE.BoxGeometry(plate.width, plate.depth, 1.4);
      const slabMat = new THREE.MeshStandardMaterial({
        color: 0x1d232f,
        roughness: 0.78,
        metalness: 0.18,
      });
      const slab = new THREE.Mesh(slabGeo, slabMat);
      slab.position.set(cx, cy, -0.72);
      slab.receiveShadow = true;
      this.plateGroup.add(slab);

      // Subtle 10mm grid lines
      const grid = new THREE.GridHelper(
        Math.max(plate.width, plate.depth),
        Math.round(Math.max(plate.width, plate.depth) / 16),
        0x3a465c,
        0x262e3e
      );
      grid.rotation.x = Math.PI / 2;
      grid.position.set(cx, cy, 0.01);
      grid.scale.set(
        plate.width / Math.max(plate.width, plate.depth),
        1,
        plate.depth / Math.max(plate.width, plate.depth)
      );
      this.plateGroup.add(grid);

      // Outer border frame
      const borderGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(plate.width, plate.depth, 0.2));
      const borderMat = new THREE.LineBasicMaterial({ color: 0x52617d });
      const border = new THREE.LineSegments(borderGeo, borderMat);
      border.position.set(cx, cy, 0.02);
      this.plateGroup.add(border);
    }
  }

  private objectToGroup(obj: GeneratedObject): THREE.Group {
    const grp = new THREE.Group();
    grp.name = obj.name;
    for (const part of obj.parts) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(part.mesh.vertices, 3));
      geo.setIndex(new THREE.BufferAttribute(part.mesh.indices, 1));
      const creasedGeo = toCreasedNormals(geo, Math.PI / 6);
      geo.dispose();
      const mesh = new THREE.Mesh(creasedGeo, this.getMaterialForPart(part));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      grp.add(mesh);
    }
    return grp;
  }

  public showPlate(
    objects: GeneratedObject[],
    plate: PlateConfig,
    refit = false
  ) {
    this.setLightingMode(false);
    const maxPlate = objects.reduce((m, o) => Math.max(m, o.plateIndex ?? 0), 0);
    this.buildPlateGrid(plate, maxPlate + 1);
    this.clearGroup(this.contentGroup);

    for (const obj of objects) {
      const grp = this.objectToGroup(obj);
      const tx = obj.plateX ?? plate.width * 0.5;
      const ty = obj.plateY ?? plate.depth * 0.5;
      const tz = -obj.bounds.min[2];
      grp.position.set(tx, ty, tz);
      this.contentGroup.add(grp);
    }

    if (refit) {
      this.fitCameraToContent(true);
    }
  }

  public showSingle(
    objects: GeneratedObject[],
    pose: ClipPose,
    clipGap: number,
    legThickness: number,
    refit = false
  ) {
    this.setLightingMode(false);
    this.clearGroup(this.plateGroup);

    const rings = objects.filter((o) => o.kind === 'ring');
    const clipsTwoPart = objects.filter(
      (o) =>
        o.kind === 'clip-front' ||
        o.kind === 'clip-back' ||
        o.kind === 'clip-bridge'
    );
    const clipsOnePiece = objects.filter((o) => o.kind === 'clip-onepiece');
    const jigs = objects.filter(
      (o) =>
        o.kind === 'clip-jig' ||
        o.kind === 'storage-tray' ||
        o.kind === 'storage-lid'
    );

    const hasRing = rings.length > 0;
    const hasClip = clipsTwoPart.length > 0 || clipsOnePiece.length > 0;
    const hasJig = jigs.length > 0;

    // Dynamic spacing so Large / Huge / Gargantuan rings never collide with the clip preview
    const ringW = hasRing
      ? Math.max(...rings.map((r) => r.bounds.max[0] - r.bounds.min[0]))
      : 0;
    const ringD = hasRing
      ? Math.max(...rings.map((r) => r.bounds.max[1] - r.bounds.min[1]))
      : 0;
    const jigW = hasJig
      ? Math.max(...jigs.map((j) => j.bounds.max[0] - j.bounds.min[0]))
      : 0;
    const jigD = hasJig
      ? Math.max(...jigs.map((j) => j.bounds.max[1] - j.bounds.min[1]))
      : 0;
    const clipW = hasClip ? (pose === 'flat' ? 56 : 24) : 0;
    const gap = hasRing && hasClip ? 12 : 0;
    const totalW = ringW + gap + clipW;
    const ringOffsetX = hasRing && hasClip ? -totalW * 0.5 + ringW * 0.5 : 0;
    const clipOffsetX = hasRing && hasClip ? totalW * 0.5 - clipW * 0.5 : 0;

    // Scale circular studio mat & grid smoothly for larger bases (up to 104 mm+ Gargantuan or 185 mm jig)
    const maxDim = Math.max(totalW, ringD, jigW, jigD, 80);
    const matRadius = Math.max(58, maxDim * 0.62);
    const gridSize = Math.ceil((matRadius * 1.72) / 20) * 20;
    const matGeo = new THREE.CylinderGeometry(matRadius, matRadius + 2, 0.8, 64);
    const matMat = new THREE.MeshStandardMaterial({
      color: 0x1a202c,
      roughness: 0.85,
      metalness: 0.12,
    });
    const mat = new THREE.Mesh(matGeo, matMat);
    mat.rotation.x = Math.PI / 2;
    mat.position.set(0, 0, -0.42);
    mat.receiveShadow = true;
    this.plateGroup.add(mat);

    const grid = new THREE.GridHelper(
      gridSize,
      Math.max(10, Math.round(gridSize / 10)),
      0x3b4861,
      0x252d3c
    );
    grid.rotation.x = Math.PI / 2;
    grid.position.set(0, 0, 0.01);
    this.plateGroup.add(grid);

    this.clearGroup(this.contentGroup);

    for (const r of rings) {
      const grp = this.objectToGroup(r);
      grp.position.set(ringOffsetX, 0, -r.bounds.min[2]);
      this.contentGroup.add(grp);
    }

    if (clipsOnePiece.length > 0) {
      for (const c of clipsOnePiece) {
        const grp = this.objectToGroup(c);
        // Stand upright in assembled preview for clear inspection; lie flat in flat mode!
        if (pose === 'flat') {
          grp.position.set(clipOffsetX, 0, -c.bounds.min[2]);
        } else {
          grp.rotation.y = -Math.PI / 2;
          grp.position.set(clipOffsetX, 0, c.bounds.max[0] * 0.5 + 1);
          // Re-center vertically so standing clip rests neatly above mat
          const box = new THREE.Box3().setFromObject(grp);
          grp.position.z -= box.min.z;
          grp.position.x -= (box.min.x + box.max.x) * 0.5 - clipOffsetX;
        }
        this.contentGroup.add(grp);
      }
    } else if (clipsTwoPart.length > 0) {
      if (pose === 'flat') {
        // Place Front, Back, Bridge side-by-side flat on the bed
        let xCursor = clipOffsetX - 18;
        for (const c of clipsTwoPart) {
          const w = c.bounds.max[0] - c.bounds.min[0];
          const grp = this.objectToGroup(c);
          grp.position.set(xCursor + w * 0.5, 0, -c.bounds.min[2]);
          this.contentGroup.add(grp);
          xCursor += w + 5;
        }
      } else {
        // Assembled or Exploded vertical U-clip orientation so Job sees both sides!
        const explode = pose === 'exploded' ? 12 : 0;
        const clipRoot = new THREE.Group();

        const front = clipsTwoPart.find((o) => o.kind === 'clip-front');
        const back = clipsTwoPart.find((o) => o.kind === 'clip-back');
        const bridge = clipsTwoPart.find((o) => o.kind === 'clip-bridge');

        if (front) {
          const grp = this.objectToGroup(front);
          grp.position.set(0, 0, legThickness + clipGap + explode);
          clipRoot.add(grp);
        }
        if (back) {
          const grp = this.objectToGroup(back);
          // Rotate 180 deg around Y so text faces outward (-Z), matching DM side!
          grp.rotation.y = Math.PI;
          const offY = back.previewOffset?.[1] ?? 0;
          grp.position.set(0, offY, legThickness - explode);
          clipRoot.add(grp);
        }
        if (bridge) {
          const grp = this.objectToGroup(bridge);
          const off = bridge.previewOffset ?? [0, 0, 0];
          grp.position.set(off[0], off[1], off[2]);
          clipRoot.add(grp);
        }

        // Tilt clip upright gently so both faces & gap are super easy to orbit around
        clipRoot.rotation.x = Math.PI / 2 - 0.12;
        const box = new THREE.Box3().setFromObject(clipRoot);
        clipRoot.position.set(
          clipOffsetX - (box.min.x + box.max.x) * 0.5,
          -(box.min.y + box.max.y) * 0.5,
          -box.min.z + 2
        );
        this.contentGroup.add(clipRoot);
      }
    }

    const trayObj = jigs.find((o) => o.kind === 'storage-tray');
    const lidObj = jigs.find((o) => o.kind === 'storage-lid');
    for (const j of jigs) {
      const grp = this.objectToGroup(j);
      if (j === lidObj && trayObj) {
        const trayH = trayObj.bounds.max[2] - trayObj.bounds.min[2];
        if (pose === 'flat') {
          const w = trayObj.bounds.max[0] - trayObj.bounds.min[0];
          grp.position.set(w + 14, 0, -j.bounds.min[2]);
        } else {
          grp.position.set(0, 0, trayH + (pose === 'exploded' ? 22 : 12) - j.bounds.min[2]);
        }
      } else {
        grp.position.set(0, 0, -j.bounds.min[2]);
      }
      this.contentGroup.add(grp);
    }

    if (refit) {
      this.fitCameraToContent(false);
    }
  }

  public showCinematic(
    entries: CinematicEntry[],
    clipParams: ClipParams,
    braceHeight: number,
    refit = false,
    showcaseObjs?: GeneratedObject[]
  ) {
    this.lastCinematic = { entries, clipParams, braceHeight, showcaseObjs };
    this.setLightingMode(true);
    this.clearGroup(this.plateGroup);
    this.clearGroup(this.contentGroup);

    // 1. Gaming table, 1-inch battle map, 3-panel hinged DM screen, and dice
    const env = buildTabletopEnvironment(clipParams.clipGap);
    this.plateGroup.add(env);

    // 2. Mount user's actual DM screen clips along the top edge of the DM screen
    const clipEntries = entries.filter((e) => e.clipObjs.length > 0).slice(0, 12);
    if (clipEntries.length > 0) {
      const slots = computeScreenClipSlots(clipEntries.length, clipParams.clipWidth);
      for (let i = 0; i < Math.min(clipEntries.length, slots.length); i++) {
        const mounted = mountClipAssemblyAtOrigin(
          clipEntries[i].clipObjs,
          clipParams,
          (o) => this.objectToGroup(o)
        );
        if (!mounted) continue;
        const slot = slots[i];
        mounted.position.set(slot.x, slot.y, DM_SCREEN_H);
        mounted.rotation.z = slot.rotZ;
        this.contentGroup.add(mounted);
      }
    }

    // 3. If Gluing Jig or Storage Tray/Lid scope is active, showcase it on the battle mat
    this.miniTokens = [];
    if (showcaseObjs && showcaseObjs.length > 0) {
      const trayObj = showcaseObjs.find((o) => o.kind === 'storage-tray');
      const lidObj = showcaseObjs.find((o) => o.kind === 'storage-lid');
      for (const s of showcaseObjs) {
        const grp = this.objectToGroup(s);
        if (s === lidObj && trayObj) {
          const trayH = trayObj.bounds.max[2] - trayObj.bounds.min[2];
          grp.position.set(0, -22, 0.1 + trayH + 14 - s.bounds.min[2]);
        } else {
          grp.position.set(0, -22, 0.1 - s.bounds.min[2]);
        }
        this.contentGroup.add(grp);
      }
    } else {
      // 4. Mount user's generated Mini Base Rings + beveled bases + 3D STL miniatures on the battle grid
      const ringEntries = entries.filter((e) => e.ring).slice(0, 8);
      if (ringEntries.length > 0) {
        const diameters = ringEntries.map((e) => {
          const r = e.ring!;
          return Math.max(r.bounds.max[0] - r.bounds.min[0], r.bounds.max[1] - r.bounds.min[1]);
        });
        const positions = computeBattleGridPositions(diameters);

        for (let i = 0; i < Math.min(ringEntries.length, positions.length); i++) {
          const entry = ringEntries[i];
          const ringObj = entry.ring!;
          const defaultPos = positions[i];
          const savedPos = this.customMiniPositions.get(entry.item.id);
          const px = savedPos ? savedPos.x : defaultPos.x;
          const py = savedPos ? savedPos.y : defaultPos.y;
          const ringDia = diameters[i];
          const innerDia = Math.max(16, ringDia - 4.0);
          const baseZ = Math.max(0.8, braceHeight);

          // Group ring + miniature base + STL sculpt into one draggable tabletop token!
          const tokenGrp = new THREE.Group();
          tokenGrp.position.set(px, py, 0.1);
          tokenGrp.rotation.z = defaultPos.yaw;
          tokenGrp.userData = {
            draggableMini: true,
            itemId: entry.item.id,
            radius: ringDia * 0.5,
          };

          const ringGrp = this.objectToGroup(ringObj);
          ringGrp.position.set(0, 0, -ringObj.bounds.min[2]);
          tokenGrp.add(ringGrp);

          // Beveled dark charcoal tabletop miniature base sitting inside the ring
          const baseMesh = buildMiniBaseMesh(innerDia);
          baseMesh.position.set(0, 0, baseZ);
          tokenGrp.add(baseMesh);

          // Place matching 3D miniature STL cleanly on top of the 2.8 mm miniature base
          const miniId = pickMiniIdForItem(entry.item, i, ringDia);
          const mini = this.miniLib.get(miniId);
          if (mini) {
            const targetFootprint = innerDia * 0.82;
            const scale = Math.min(3.4, Math.max(0.65, targetFootprint / mini.footprint));

            const miniMesh = new THREE.Mesh(mini.geometry, mini.material);
            miniMesh.scale.setScalar(scale);
            miniMesh.position.set(0, 0, baseZ + 2.75);
            miniMesh.rotation.z = i % 2 === 0 ? -0.22 : 0.22;
            miniMesh.castShadow = true;
            miniMesh.receiveShadow = true;
            tokenGrp.add(miniMesh);
          }

          this.contentGroup.add(tokenGrp);
          this.miniTokens.push(tokenGrp);
        }
      }
    }

    if (refit) {
      this.fitCinematicCamera();
    }
  }

  public fitCinematicCamera() {
    this.controls.target.set(0, 14, 54);
    this.camera.position.set(74, -345, 232);
    this.controls.update();
  }

  public fitCameraToContent(topDownBias = false) {
    if (this.isCinematicMode) {
      this.fitCinematicCamera();
      return;
    }
    const box = new THREE.Box3().setFromObject(this.contentGroup);
    if (box.isEmpty()) {
      this.controls.target.set(0, 0, 0);
      this.camera.position.set(0, -80, 80);
      this.controls.update();
      return;
    }
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 20);
    const dist = maxDim * (topDownBias ? 1.55 : 1.75);

    this.controls.target.copy(center);
    if (topDownBias) {
      this.camera.position.set(
        center.x,
        center.y - dist * 0.55,
        center.z + dist * 0.92
      );
    } else {
      this.camera.position.set(
        center.x + dist * 0.45,
        center.y - dist * 0.85,
        center.z + dist * 0.72
      );
    }
    this.controls.update();
  }

  public dispose() {
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.clearGroup(this.plateGroup);
    this.clearGroup(this.contentGroup);
    Object.values(this.materials).forEach((m) => m.dispose());
    this.partMaterialCache.forEach((m) => m.dispose());
    this.partMaterialCache.clear();
    this.controls.dispose();
    this.renderer.dispose();
  }
}
