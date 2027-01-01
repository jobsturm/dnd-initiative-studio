import type { GeneratedObject, PlateConfig } from '../types';

export interface PackedPlate {
  plateIndex: number;
  objects: GeneratedObject[];
}

/**
 * Shelf-packs generated objects cleanly onto one or more build plates,
 * centering each plate's contents around (plateW / 2, plateD / 2).
 * Mutates plateX, plateY, plateIndex on shallow clones and returns packed plates.
 */
export function layoutOnPlates(
  objects: GeneratedObject[],
  plate: PlateConfig
): PackedPlate[] {
  if (objects.length === 0) return [];

  const usableW = Math.max(40, plate.width - 2 * plate.margin);
  const usableD = Math.max(40, plate.depth - 2 * plate.margin);
  const gap = Math.max(1.5, plate.spacing);

  interface PlacedItem {
    obj: GeneratedObject;
    localX: number; // center X inside shelf box
    localY: number; // center Y inside shelf box
    w: number;
    d: number;
  }

  const platesRaw: PlacedItem[][] = [];
  let currentPlate: PlacedItem[] = [];
  let cursorX = 0;
  let cursorY = 0;
  let shelfH = 0;

  for (const obj of objects) {
    const w = Math.max(1, obj.bounds.max[0] - obj.bounds.min[0]);
    const d = Math.max(1, obj.bounds.max[1] - obj.bounds.min[1]);

    // Move to next row if object exceeds usable width
    if (cursorX > 0 && cursorX + w > usableW) {
      cursorX = 0;
      cursorY += shelfH + gap;
      shelfH = 0;
    }

    // Move to next plate if row exceeds usable depth
    if (cursorY > 0 && cursorY + d > usableD) {
      platesRaw.push(currentPlate);
      currentPlate = [];
      cursorX = 0;
      cursorY = 0;
      shelfH = 0;
    }

    currentPlate.push({
      obj,
      localX: cursorX + w * 0.5,
      localY: cursorY + d * 0.5,
      w,
      d,
    });

    cursorX += w + gap;
    shelfH = Math.max(shelfH, d);
  }

  if (currentPlate.length > 0) {
    platesRaw.push(currentPlate);
  }

  // Center each plate's bounding box on (plate.width/2, plate.depth/2)
  // For multi-plate exports in Bambu Studio, space extra plates along X so nothing overlaps
  const plateStride = plate.width + 24;

  return platesRaw.map((items, plateIndex) => {
    let maxX = 0;
    let maxY = 0;
    for (const it of items) {
      maxX = Math.max(maxX, it.localX + it.w * 0.5);
      maxY = Math.max(maxY, it.localY + it.d * 0.5);
    }
    const offsetX = (plate.width - maxX) * 0.5 + plateIndex * plateStride;
    // Flip Y ordering visually so top-to-bottom shelves start at back (+Y) of plate
    const offsetY = (plate.depth - maxY) * 0.5;

    const placed = items.map((it) => {
      const bMinX = it.obj.bounds.min[0];
      const bMaxX = it.obj.bounds.max[0];
      const bMinY = it.obj.bounds.min[1];
      const bMaxY = it.obj.bounds.max[1];
      const centerShiftX = -(bMinX + bMaxX) * 0.5;
      const centerShiftY = -(bMinY + bMaxY) * 0.5;
      return {
        ...it.obj,
        plateIndex,
        plateX: offsetX + it.localX + centerShiftX,
        plateY: offsetY + (maxY - it.localY) + centerShiftY,
      };
    });

    return { plateIndex, objects: placed };
  });
}
