import JSZip from 'jszip';
import type { ColorConfig, FinishConfig, GeneratedObject, GeneratedPart, PlateConfig } from '../types';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function makeUuid(prefix: string, index: number, sub = 0): string {
  const a = prefix.padStart(8, '0').slice(0, 8);
  const b = index.toString(16).padStart(4, '0');
  const c = sub.toString(16).padStart(4, '0');
  return `${a}-${b}-${c}-9d28-80fed5dfa1dc`;
}

function formatNum(n: number): string {
  // 4 decimal places = 0.0001 mm precision, keeps 3MF files compact and fast
  const r = Math.abs(n) < 1e-6 ? 0 : n;
  return r.toFixed(4).replace(/\.?0+$/, '') || '0';
}

function normalizeColorHex(hex: string): string {
  const clean = hex.trim().replace(/^#/, '').toUpperCase();
  if (/^[0-9A-F]{6}$/.test(clean)) return `#${clean}FF`;
  if (/^[0-9A-F]{8}$/.test(clean)) return `#${clean}`;
  return '#D92626FF';
}

function colorForExtruder(extruder: number, colors: ColorConfig): string {
  if (extruder === 1) return normalizeColorHex(colors.body);
  if (extruder === 2) return normalizeColorHex(colors.text);
  return normalizeColorHex(colors.inset);
}

function buildPartMeshXml(part: GeneratedPart, objId: number, pid: number, pindex: number, uuid: string): string {
  const verts = part.mesh.vertices;
  const tris = part.mesh.indices;
  const vLines: string[] = [];
  for (let i = 0; i < verts.length; i += 3) {
    vLines.push(
      `     <vertex x="${formatNum(verts[i])}" y="${formatNum(verts[i + 1])}" z="${formatNum(verts[i + 2])}"/>`
    );
  }
  const tLines: string[] = [];
  for (let i = 0; i < tris.length; i += 3) {
    tLines.push(
      `     <triangle v1="${tris[i]}" v2="${tris[i + 1]}" v3="${tris[i + 2]}"/>`
    );
  }
  return [
    `  <object id="${objId}" name="${escapeXml(part.name)}" p:UUID="${uuid}" type="model" pid="${pid}" pindex="${pindex}">`,
    '   <mesh>',
    '    <vertices>',
    vLines.join('\n'),
    '    </vertices>',
    '    <triangles>',
    tLines.join('\n'),
    '    </triangles>',
    '   </mesh>',
    '  </object>',
  ].join('\n');
}

function buildObjectFileXml(
  obj: GeneratedObject,
  fileIdx: number,
  paletteHex: string[],
  partExtruders: number[],
  partIds: number[]
): string {
  const colorGroupId = 100 + fileIdx;
  const colorEntries = paletteHex
    .map((c) => `   <m:color color="${c}"/>`)
    .join('\n');

  const partXmls = obj.parts.map((part, i) => {
    const pindex = Math.max(0, partExtruders[i] - 1);
    const uuid = makeUuid('0002' + fileIdx.toString(16).padStart(4, '0'), fileIdx, i + 1);
    return buildPartMeshXml(part, partIds[i], colorGroupId, pindex, uuid);
  });

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<model unit="millimeter" xml:lang="en-US"',
    ' xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"',
    ' xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02"',
    ' xmlns:BambuStudio="http://schemas.bambulab.com/package/2021"',
    ' xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06"',
    ' requiredextensions="p">',
    ' <metadata name="BambuStudio:3mfVersion">1</metadata>',
    ' <resources>',
    `  <m:colorgroup id="${colorGroupId}">`,
    colorEntries,
    '  </m:colorgroup>',
    partXmls.join('\n'),
    ' </resources>',
    ' <build/>',
    '</model>',
  ].join('\n');
}

/**
 * Exports an array of already-laid-out GeneratedObjects into a genuine
 * Bambu Studio AMS-ready multi-part `.3mf` archive.
 *
 * Structure matches official Bambu Studio 3MF specs:
 *   - 3D/Objects/object_N.model  (sub-part meshes + m:colorgroup)
 *   - 3D/_rels/3dmodel.model.rels
 *   - 3D/3dmodel.model           (assembly objects + build plate transforms)
 *   - Metadata/model_settings.config (exact object/part IDs + extruder assignments 1/2/3)
 *   - Metadata/slice_info.config
 *
 * Intentionally omits project_settings.config so Job's own printer, plate,
 * and filament profiles remain untouched when opening in Bambu Studio!
 */
export async function exportBambu3MF(
  objects: GeneratedObject[],
  colors: ColorConfig,
  plate: PlateConfig,
  title = 'D&D Initiative Trackers',
  finish?: FinishConfig
): Promise<Uint8Array> {
  const zip = new JSZip();

  zip.file(
    '[Content_Types].xml',
    [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
      ' <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
      ' <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>',
      ' <Default Extension="png" ContentType="image/png"/>',
      ' <Default Extension="gcode" ContentType="text/x.gcode"/>',
      '</Types>',
    ].join('\n')
  );

  zip.file(
    '_rels/.rels',
    [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
      ' <Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>',
      '</Relationships>',
    ].join('\n')
  );

  const relsEntries: string[] = [];
  const rootResources: string[] = [];
  const buildItems: string[] = [];
  const modelSettingsObjects: string[] = [];
  const plateModelInstances: string[] = [];

  // Build dynamic ordered AMS palette across all objects so per-item colors map to E1..En
  const defaultBodyHex = normalizeColorHex(colors.body);
  const textHex = normalizeColorHex(colors.text);
  const insetHex = normalizeColorHex(colors.inset);

  const partEffectiveHex = (part: GeneratedPart): string =>
    part.colorHex ? normalizeColorHex(part.colorHex) : colorForExtruder(part.extruder, colors);

  const allParts = objects.flatMap((o) => o.parts);
  const bodyHexes = allParts
    .filter((p) => p.role === 'body' || p.role === 'bridge')
    .map(partEffectiveHex);
  const hasInset = allParts.some((p) => p.role === 'inset');

  const paletteHex: string[] = [];
  const hexToExtruder = new Map<string, number>();
  const registerColor = (hex: string): number => {
    const existing = hexToExtruder.get(hex);
    if (existing !== undefined) return existing;
    paletteHex.push(hex);
    const id = paletteHex.length;
    hexToExtruder.set(hex, id);
    return id;
  };

  // Slot 1: primary body color (config default if used, otherwise first body color)
  const slot1 = bodyHexes.includes(defaultBodyHex)
    ? defaultBodyHex
    : (bodyHexes[0] ?? defaultBodyHex);
  registerColor(slot1);
  // Slot 2: text/icon color
  registerColor(textHex);
  // Slot 3: inset panel color (when present)
  if (hasInset) {
    registerColor(insetHex);
  }
  // Additional unique per-item colors -> E3/E4/E5...
  for (const part of allParts) {
    registerColor(partEffectiveHex(part));
  }

  let nextId = 1;
  const identityMat = '1 0 0 0 1 0 0 0 1 0 0 0';
  const identityMat4 = '1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1';

  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    const fileIdx = i + 1;
    const objPath = `/3D/Objects/object_${fileIdx}.model`;

    // Unique part IDs inside this object file
    const partIds = obj.parts.map(() => nextId++);
    const partExtruders = obj.parts.map((part) => registerColor(partEffectiveHex(part)));
    const assemblyId = nextId++;

    // Write the per-object mesh file
    zip.file(
      `3D/Objects/object_${fileIdx}.model`,
      buildObjectFileXml(obj, fileIdx, paletteHex, partExtruders, partIds)
    );

    relsEntries.push(
      ` <Relationship Target="${objPath}" Id="rel-${fileIdx}" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>`
    );

    // Component list in 3D/3dmodel.model assembly object
    const componentsXml = obj.parts
      .map((part, pIdx) => {
        const pid = partIds[pIdx];
        const compUuid = makeUuid('00030000', fileIdx, pIdx + 1);
        void part;
        return `    <component p:path="${objPath}" objectid="${pid}" p:UUID="${compUuid}" transform="${identityMat}"/>`;
      })
      .join('\n');

    const asmUuid = makeUuid('00010000', fileIdx, 0);
    rootResources.push(
      [
        `  <object id="${assemblyId}" name="${escapeXml(obj.name)}" p:UUID="${asmUuid}" type="model">`,
        '   <components>',
        componentsXml,
        '   </components>',
        '  </object>',
      ].join('\n')
    );

    // Build placement: shift minZ to exactly 0.0 on the plate
    const tx = obj.plateX ?? plate.width * 0.5;
    const ty = obj.plateY ?? plate.depth * 0.5;
    const tz = -obj.bounds.min[2];
    const itemTransform = `1 0 0 0 1 0 0 0 1 ${formatNum(tx)} ${formatNum(ty)} ${formatNum(tz)}`;
    const itemUuid = makeUuid('00040000', fileIdx, 0);
    buildItems.push(
      `  <item objectid="${assemblyId}" p:UUID="${itemUuid}" transform="${itemTransform}" printable="1"/>`
    );

    // Compute total face count & primary extruder for Metadata/model_settings.config
    const totalFaces = obj.parts.reduce(
      (sum, p) => sum + p.mesh.indices.length / 3,
      0
    );
    const primaryExtruder = partExtruders[0] ?? 1;

    const ironingXml = (indent: string) =>
      finish && finish.ironingMode !== 'off'
        ? [
            `${indent}<metadata key="ironing_type" value="top"/>`,
            `${indent}<metadata key="ironing_speed" value="${formatNum(finish.ironingSpeed)}"/>`,
            `${indent}<metadata key="ironing_flow" value="${formatNum(finish.ironingFlow)}%"/>`,
            `${indent}<metadata key="ironing_spacing" value="${formatNum(finish.ironingSpacing)}"/>`,
          ]
        : [];

    const isBridge = obj.kind === 'clip-bridge';
    const isJig = obj.kind === 'clip-jig';
    const isStorage = obj.kind === 'storage-tray' || obj.kind === 'storage-lid';

    const partSettingsXml = obj.parts
      .map((part, pIdx) => {
        const pid = partIds[pIdx];
        const faceCount = part.mesh.indices.length / 3;
        const partIron =
          !isJig && !isStorage && finish?.ironingMode === 'text-only' && part.role === 'text'
            ? ironingXml('      ')
            : [];
        return [
          `    <part id="${pid}" subtype="normal_part">`,
          `      <metadata key="name" value="${escapeXml(part.name)}"/>`,
          `      <metadata key="matrix" value="${identityMat4}"/>`,
          `      <metadata key="source_object_id" value="${pid}"/>`,
          `      <metadata key="source_volume_id" value="${pIdx}"/>`,
          `      <metadata key="source_offset_x" value="0"/>`,
          `      <metadata key="source_offset_y" value="0"/>`,
          `      <metadata key="source_offset_z" value="0"/>`,
          `      <metadata key="extruder" value="${partExtruders[pIdx]}"/>`,
          ...partIron,
          `      <mesh_stat face_count="${faceCount}" edges_fixed="0" degenerate_facets="0" facets_removed="0" facets_reversed="0" backwards_edges="0"/>`,
          '    </part>',
        ].join('\n');
      })
      .join('\n');

    const objFinishXml: string[] = [];
    if (isBridge) {
      // Never auto-add a brim on chamfered divider blocks (keeps both mating ends clean)
      objFinishXml.push(
        '    <metadata key="brim_type" value="no_brim"/>',
        '    <metadata key="brim_width" value="0"/>'
      );
    } else if (isJig) {
      // Long narrow 185 mm jig: add a clean 5 mm outer brim for bulletproof bed adhesion
      objFinishXml.push(
        '    <metadata key="brim_type" value="outer_only"/>',
        '    <metadata key="brim_width" value="5"/>'
      );
    } else if (!isStorage) {
      if (finish?.crispTextWalls) {
        objFinishXml.push(
          '    <metadata key="wall_generator" value="arachne"/>',
          '    <metadata key="only_one_wall_top" value="1"/>',
          '    <metadata key="top_surface_line_width" value="0.34"/>'
        );
      }
      if (finish?.ironingMode === 'all-top') {
        objFinishXml.push(...ironingXml('    '));
      }
    }

    modelSettingsObjects.push(
      [
        `  <object id="${assemblyId}">`,
        `    <metadata key="name" value="${escapeXml(obj.name)}"/>`,
        `    <metadata key="extruder" value="${primaryExtruder}"/>`,
        ...objFinishXml,
        `    <metadata face_count="${totalFaces}"/>`,
        partSettingsXml,
        '  </object>',
      ].join('\n')
    );

    plateModelInstances.push(
      [
        '    <model_instance>',
        `      <metadata key="object_id" value="${assemblyId}"/>`,
        '      <metadata key="instance_id" value="0"/>',
        '      <metadata key="identify_id" value="1"/>',
        '    </model_instance>',
      ].join('\n')
    );
  }

  zip.file(
    '3D/_rels/3dmodel.model.rels',
    [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
      relsEntries.join('\n'),
      '</Relationships>',
    ].join('\n')
  );

  const today = new Date().toISOString().slice(0, 10);
  zip.file(
    '3D/3dmodel.model',
    [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<model unit="millimeter" xml:lang="en-US"',
      ' xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"',
      ' xmlns:BambuStudio="http://schemas.bambulab.com/package/2021"',
      ' xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06"',
      ' requiredextensions="p">',
      ' <metadata name="Application">DnDInitiativeStudio-1.0</metadata>',
      ' <metadata name="BambuStudio:3mfVersion">1</metadata>',
      ` <metadata name="CreationDate">${today}</metadata>`,
      ' <metadata name="Designer">D&amp;D Initiative Studio</metadata>',
      ` <metadata name="ModificationDate">${today}</metadata>`,
      ` <metadata name="Title">${escapeXml(title)}</metadata>`,
      ' <resources>',
      rootResources.join('\n'),
      ' </resources>',
      ' <build>',
      buildItems.join('\n'),
      ' </build>',
      '</model>',
    ].join('\n')
  );

  // Group model instances by plateIndex for Bambu Studio plate tabs
  const byPlate = new Map<number, string[]>();
  for (let i = 0; i < objects.length; i++) {
    const pIdx = (objects[i].plateIndex ?? 0) + 1;
    if (!byPlate.has(pIdx)) byPlate.set(pIdx, []);
    byPlate.get(pIdx)!.push(plateModelInstances[i]);
  }
  const plateBlocks = [...byPlate.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([pIdx, instances]) =>
      [
        '  <plate>',
        `    <metadata key="plater_id" value="${pIdx}"/>`,
        `    <metadata key="plater_name" value="Plate ${pIdx}"/>`,
        '    <metadata key="locked" value="false"/>',
        instances.join('\n'),
        '  </plate>',
      ].join('\n')
    )
    .join('\n');

  zip.file(
    'Metadata/model_settings.config',
    [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<config>',
      modelSettingsObjects.join('\n'),
      plateBlocks,
      '  <assemble/>',
      '</config>',
    ].join('\n')
  );

  zip.file(
    'Metadata/slice_info.config',
    [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<config>',
      '  <header>',
      '    <header_item key="X-BBL-Client-Type" value="slicer"/>',
      '    <header_item key="X-BBL-Client-Version" value="02.09.01.70"/>',
      '  </header>',
      '</config>',
    ].join('\n')
  );

  return zip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}

export function triggerDownload(
  data: Uint8Array | Blob,
  filename: string,
  mimeType: string
): void {
  const blob =
    data instanceof Blob
      ? data
      : new Blob([data.slice()], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
