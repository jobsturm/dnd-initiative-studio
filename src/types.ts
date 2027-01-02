export type IconId =
  | 'skull'
  | 'person'
  | 'friends'
  | 'shield'
  | 'lair'
  | 'dragon'
  | 'star'
  | 'none';

export type ExportScope =
  | 'both'
  | 'rings'
  | 'clips'
  | 'bridges'
  | 'jig'
  | 'storage-tray'
  | 'storage-lid'
  | 'storage-set';
export type ClipPrintStyle = 'two-part-flat' | 'one-piece-side';
export type ClipColorMode = 'two-color' | 'three-color';
export type ClipLayoutMode = 'auto' | 'number-icon' | 'icon-name';
export type IroningMode = 'text-only' | 'all-top' | 'off';
export type MiniSizePreset = 'medium' | 'large' | 'huge' | 'gargantuan' | 'custom';
export type ConcreteMiniSize = Exclude<MiniSizePreset, 'custom'>;
export type PlatePreset = 'bambu-256' | 'a1-mini-180';

export interface TrackerItem {
  id: string;
  label: string;
  icon: IconId;
  size?: ConcreteMiniSize;
  color?: string; // optional hex body/frame color override
}

export interface RingParams {
  outerDiameter: number; // mm (27.7 for 25mm / 1" medium mini base)
  ringWall: number; // mm (1.6)
  ringHeight: number; // mm (3.0 without text)
  textHeight: number; // mm (1.0 raised above ring -> 4.0 total)
  flushText: boolean; // if true, inlays text flush at ringHeight
  braceHeight: number; // mm (1.0 bottom holder braces)
  braceWidth: number; // mm (1.5)
  topGap: number; // mm (4.2)
  braceSplitGap: number; // mm (2.2)
  braceClearanceRatio: number; // ratio of ID to centerline apex (0.31 -> ~6.1mm open gap)
  tabProtrusion: number; // mm beyond R_out (3.9 matching RICARDO scan)
  fontSize: number; // mm cap height (4.0)
  tabPadding: number; // mm arc padding each side of text (2.0)
}

export interface ClipParams {
  clipWidth: number; // mm (20.5)
  legThickness: number; // mm (4.2)
  clipGap: number; // mm (6.4)
  backLegLength: number; // mm (25.0)
  frontLegLengthAuto: boolean;
  frontLegLength: number; // mm (40.5 short / 56.0 long)
  cornerRadius: number; // mm (3.5)
  recessDepth: number; // mm (0.6)
  textProud: number; // mm above frame (0 = flush at legThickness, 0.2 = slightly raised)
  bridgeInset: number; // mm from top edge (4.3)
  bridgeLength: number; // mm along leg (9.1)
  fitTolerance: number; // mm per side (0.15)
  printStyle: ClipPrintStyle;
  colorMode: ClipColorMode;
  layoutMode: ClipLayoutMode;
}

export interface ColorConfig {
  body: string; // Extruder 1 (Ring & Clip frame)
  text: string; // Extruder 2 (Text & Icon)
  inset: string; // Extruder 3 (Clip inset panel, only used in 3-color mode)
}

export interface PlateConfig {
  preset: PlatePreset;
  width: number; // mm
  depth: number; // mm
  spacing: number; // mm
  margin: number; // mm
}

export interface FinishConfig {
  crispTextWalls: boolean; // wall_generator=arachne, only_one_wall_top=1, top_surface_line_width=0.34
  ironingMode: IroningMode; // 'text-only' | 'all-top' | 'off'
  ironingSpeed: number; // mm/s (65 tuned for P1S PLA Matte)
  ironingFlow: number; // % (20 tuned for P1S PLA Matte)
  ironingSpacing: number; // mm (0.15)
}

export interface StudioConfig {
  scope: ExportScope;
  miniPreset: MiniSizePreset;
  ring: RingParams;
  clip: ClipParams;
  colors: ColorConfig;
  plate: PlateConfig;
  finish: FinishConfig;
}

export const ICON_META: { id: IconId; label: string; desc: string }[] = [
  { id: 'skull', label: 'Skull', desc: 'Enemies / Monsters' },
  { id: 'person', label: 'Person', desc: 'Player / Character' },
  { id: 'friends', label: 'Friends', desc: 'Allies / Party' },
  { id: 'shield', label: 'Shield', desc: 'Companion / Guard' },
  { id: 'lair', label: 'Lair', desc: 'Lair Action / Keep' },
  { id: 'dragon', label: 'Crown', desc: 'Boss / Legendary' },
  { id: 'star', label: 'Star', desc: 'Effect / Hazard' },
  { id: 'none', label: 'None', desc: 'Text Only' },
];

export interface MiniPresetSpec {
  short: string;
  label: string;
  outerDiameter: number;
  ringWall: number;
  topGap: number;
  braceWidth: number;
  braceSplitGap: number;
  tabProtrusion: number;
  fontSize: number;
}

export const MINI_SIZE_ORDER: ConcreteMiniSize[] = ['medium', 'large', 'huge', 'gargantuan'];

export const MINI_PRESETS: Record<ConcreteMiniSize, MiniPresetSpec> = {
  medium: {
    short: 'M',
    label: 'Medium (25 mm / 1")',
    outerDiameter: 27.7,
    ringWall: 1.6,
    topGap: 4.2,
    braceWidth: 1.5,
    braceSplitGap: 2.2,
    tabProtrusion: 3.9,
    fontSize: 4.0,
  },
  large: {
    short: 'L',
    label: 'Large (50 mm / 2")',
    outerDiameter: 53.2,
    ringWall: 1.9,
    topGap: 6.5,
    braceWidth: 2.0,
    braceSplitGap: 3.5,
    tabProtrusion: 4.8,
    fontSize: 5.0,
  },
  huge: {
    short: 'H',
    label: 'Huge (75 mm / 3")',
    outerDiameter: 78.6,
    ringWall: 2.1,
    topGap: 8.5,
    braceWidth: 2.4,
    braceSplitGap: 4.5,
    tabProtrusion: 5.4,
    fontSize: 5.6,
  },
  gargantuan: {
    short: 'G',
    label: 'Gargantuan / Gigantic (100 mm / 4")',
    outerDiameter: 104.0,
    ringWall: 2.3,
    topGap: 10.5,
    braceWidth: 2.8,
    braceSplitGap: 5.5,
    tabProtrusion: 6.0,
    fontSize: 6.4,
  },
};

export function resolveRingParamsForItem(
  item: TrackerItem,
  config: StudioConfig
): RingParams {
  if (!item.size) return config.ring;
  const preset = MINI_PRESETS[item.size];
  if (!preset) return config.ring;
  if (config.miniPreset === item.size) return config.ring;
  return {
    ...config.ring,
    outerDiameter: preset.outerDiameter,
    ringWall: preset.ringWall,
    topGap: preset.topGap,
    braceWidth: preset.braceWidth,
    braceSplitGap: preset.braceSplitGap,
    tabProtrusion: preset.tabProtrusion,
    fontSize: preset.fontSize,
  };
}

export const BAMBU_SWATCHES = [
  { name: 'Red', hex: '#D92626' },
  { name: 'White', hex: '#F4F4F1' },
  { name: 'Black', hex: '#1F2022' },
  { name: 'Blue', hex: '#2878B5' },
  { name: 'Navy', hex: '#1D2B4F' },
  { name: 'Gold', hex: '#C8A15A' },
  { name: 'Green', hex: '#2C8C56' },
  { name: 'Purple', hex: '#6E479E' },
  { name: 'Orange', hex: '#E66E24' },
  { name: 'Tan', hex: '#CBB298' },
];

export function createDefaultConfig(): StudioConfig {
  return {
    scope: 'both',
    miniPreset: 'medium',
    ring: {
      outerDiameter: 27.7,
      ringWall: 1.6,
      ringHeight: 3.0,
      textHeight: 1.0,
      flushText: false,
      braceHeight: 1.0,
      braceWidth: 1.5,
      topGap: 4.2,
      braceSplitGap: 2.2,
      braceClearanceRatio: 0.31,
      tabProtrusion: 3.9,
      fontSize: 4.0,
      tabPadding: 2.0,
    },
    clip: {
      clipWidth: 20.5,
      legThickness: 4.2,
      clipGap: 6.4,
      backLegLength: 25.0,
      frontLegLengthAuto: true,
      frontLegLength: 40.5,
      cornerRadius: 3.5,
      recessDepth: 0.6,
      textProud: 0.0,
      bridgeInset: 4.3,
      bridgeLength: 9.1,
      fitTolerance: 0.15,
      printStyle: 'two-part-flat',
      colorMode: 'two-color',
      layoutMode: 'auto',
    },
    colors: {
      body: '#D92626',
      text: '#F4F4F1',
      inset: '#1D2B4F',
    },
    plate: {
      preset: 'bambu-256',
      width: 256,
      depth: 256,
      spacing: 4.0,
      margin: 8.0,
    },
    finish: {
      crispTextWalls: true,
      ironingMode: 'text-only',
      ironingSpeed: 65,
      ironingFlow: 20,
      ironingSpacing: 0.15,
    },
  };
}

export interface RawMesh {
  vertices: Float32Array;
  indices: Uint32Array;
}

export interface BoundingBox3D {
  min: [number, number, number];
  max: [number, number, number];
}

export interface GeneratedPart {
  name: string;
  extruder: number;
  role: 'body' | 'text' | 'inset' | 'bridge';
  colorHex?: string;
  mesh: RawMesh;
  bounds: BoundingBox3D;
  volumeMm3: number;
  manifoldStatus: string;
}

export interface GeneratedObject {
  id: string;
  name: string;
  kind:
    | 'ring'
    | 'clip-front'
    | 'clip-back'
    | 'clip-bridge'
    | 'clip-onepiece'
    | 'clip-jig'
    | 'storage-tray'
    | 'storage-lid';
  parts: GeneratedPart[];
  bounds: BoundingBox3D;
  /** Optional offset for assembled / exploded 3D preview only */
  previewOffset?: [number, number, number];
  plateX?: number;
  plateY?: number;
  plateIndex?: number;
}
