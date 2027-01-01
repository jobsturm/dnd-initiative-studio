import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  DM_SCREEN_H,
  TabletopMiniLibrary,
  buildTabletopEnvironment,
  computeBattleGridPositions,
  computeScreenClipSlots,
  mountClipAssemblyAtOrigin,
  pickMiniIdForItem,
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
  private materials: Record<1 | 2 | 3, THREE.MeshStandardMaterial>;
  private partMaterialCache = new Map<string, THREE.MeshStandardMaterial>();
  private miniLib = new TabletopMiniLibrary();
  private lastCinematic: {
    entries: CinematicEntry[];
    clipParams: ClipParams;
    braceHeight: number;
    jig?: GeneratedObject;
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
          this.lastCinematic.jig
        );
      }
    });
  }

  private animate = () => {
    this.rafId = requestAnimationFrame(this.animate);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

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
    const jigs = objects.filter((o) => o.kind === 'clip-jig');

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

    for (const j of jigs) {
      const grp = this.objectToGroup(j);
      grp.position.set(0, 0, -j.bounds.min[2]);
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
    jig?: GeneratedObject
  ) {
    this.lastCinematic = { entries, clipParams, braceHeight, jig };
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

    // 3. If Gluing Jig scope is active, showcase the 10x jig front-and-center on the battle mat
    if (jig) {
      const grp = this.objectToGroup(jig);
      grp.position.set(0, -18, 0.1 - jig.bounds.min[2]);
      this.contentGroup.add(grp);
    } else {
      // 4. Mount user's generated Mini Base Rings + 3D STL miniatures on the battle grid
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
          const pos = positions[i];
          const ringDia = diameters[i];

          const ringGrp = this.objectToGroup(ringObj);
          ringGrp.position.set(pos.x, pos.y, 0.1 - ringObj.bounds.min[2]);
          ringGrp.rotation.z = pos.yaw;
          this.contentGroup.add(ringGrp);

          // Place matching 3D miniature STL cleanly inside the ring on top of its braces
          const miniId = pickMiniIdForItem(entry.item, i, ringDia);
          const mini = this.miniLib.get(miniId);
          if (mini) {
            const innerDia = Math.max(16, ringDia - 4.4);
            const targetFootprint = innerDia * 0.88;
            const scale = Math.min(3.4, Math.max(0.65, targetFootprint / mini.footprint));

            const miniMesh = new THREE.Mesh(mini.geometry, mini.material);
            miniMesh.scale.setScalar(scale);
            miniMesh.position.set(pos.x, pos.y, Math.max(0.8, braceHeight) + 0.15);
            // Face monsters/minis subtly toward the front/center of the encounter
            miniMesh.rotation.z = pos.yaw + (i % 2 === 0 ? -0.25 : 0.25);
            miniMesh.castShadow = true;
            miniMesh.receiveShadow = true;
            this.contentGroup.add(miniMesh);
          }
        }
      }
    }

    if (refit) {
      this.fitCinematicCamera();
    }
  }

  public fitCinematicCamera() {
    this.controls.target.set(0, 20, 48);
    this.camera.position.set(66, -305, 215);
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
