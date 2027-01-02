import {
  BAMBU_SWATCHES,
  MINI_PRESETS,
  type ConcreteMiniSize,
  type IconId,
  type StudioConfig,
  type TrackerItem,
} from './types';
import type { ClipPose, ViewMode } from './viewer';

const EXTRA_COLORS: Record<string, string> = {
  yellow: '#EBC828',
  pink: '#E16EA5',
  teal: '#20A09B',
  cyan: '#22B8CF',
  brown: '#784B2D',
  gray: '#82868C',
  grey: '#82868C',
  silver: '#B8C0CC',
  lime: '#74B816',
  crimson: '#B01C2E',
};

const SIZE_ALIASES: Record<string, ConcreteMiniSize> = {
  m: 'medium',
  med: 'medium',
  medium: 'medium',
  '25': 'medium',
  '25mm': 'medium',
  '1': 'medium',
  '1in': 'medium',
  l: 'large',
  lg: 'large',
  large: 'large',
  '50': 'large',
  '50mm': 'large',
  '2': 'large',
  '2in': 'large',
  h: 'huge',
  huge: 'huge',
  '75': 'huge',
  '75mm': 'huge',
  '3': 'huge',
  '3in': 'huge',
  g: 'gargantuan',
  garg: 'gargantuan',
  gargantuan: 'gargantuan',
  gigantic: 'gargantuan',
  giant: 'gargantuan',
  '100': 'gargantuan',
  '100mm': 'gargantuan',
  '4': 'gargantuan',
  '4in': 'gargantuan',
};

const ICON_ALIASES: Record<string, IconId> = {
  skull: 'skull',
  monster: 'skull',
  enemy: 'skull',
  person: 'person',
  player: 'person',
  pc: 'person',
  hero: 'person',
  friends: 'friends',
  ally: 'friends',
  allies: 'friends',
  party: 'friends',
  shield: 'shield',
  guard: 'shield',
  npc: 'shield',
  lair: 'lair',
  castle: 'lair',
  tower: 'lair',
  keep: 'lair',
  dragon: 'dragon',
  crown: 'dragon',
  boss: 'dragon',
  legendary: 'dragon',
  star: 'star',
  spell: 'star',
  effect: 'star',
  hazard: 'star',
  none: 'none',
  blank: 'none',
  off: 'none',
};

export function resolveColorInput(raw: string): string | null {
  const clean = raw.trim().toLowerCase();
  if (!clean) return null;

  const swatch = BAMBU_SWATCHES.find((s) => s.name.toLowerCase() === clean);
  if (swatch) return swatch.hex.toUpperCase();
  if (EXTRA_COLORS[clean]) return EXTRA_COLORS[clean].toUpperCase();

  const noHash = clean.replace(/^#/, '');
  if (/^[0-9a-f]{6}$/.test(noHash)) return `#${noHash.toUpperCase()}`;
  if (/^[0-9a-f]{3}$/.test(noHash)) {
    const r = noHash[0];
    const g = noHash[1];
    const b = noHash[2];
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return null;
}

export function parseSizeToken(raw: string): ConcreteMiniSize | null {
  return SIZE_ALIASES[raw.trim().toLowerCase()] ?? null;
}

export function parseIconToken(raw: string): IconId | null {
  return ICON_ALIASES[raw.trim().toLowerCase()] ?? null;
}

function makeItemId(prefix: string, idx: number): string {
  const slug = prefix.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 12) || 'item';
  return `url-${slug}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
}

function expandLabelExpr(
  labelExpr: string,
  count?: number,
  start?: number
): string[] {
  const trimmed = labelExpr.trim();
  if (count !== undefined || trimmed.includes('${n}')) {
    const nCount = Math.max(1, Math.min(100, count ?? 1));
    const nStart = start ?? 1;
    const tpl = trimmed.includes('${n}')
      ? trimmed
      : nCount > 1
        ? (trimmed ? `${trimmed} \${n}` : '${n}')
        : trimmed;
    const out: string[] = [];
    for (let i = 0; i < nCount; i++) {
      out.push(tpl.replaceAll('${n}', String(nStart + i)).slice(0, 24));
    }
    return out;
  }

  // Numeric range: e.g. 10-30 or 10..30
  const numRange = trimmed.match(/^(\d+)\s*(?:-|\.\.|to)\s*(\d+)$/i);
  if (numRange) {
    const a = parseInt(numRange[1], 10);
    const b = parseInt(numRange[2], 10);
    if (Math.abs(b - a) <= 100) {
      const step = a <= b ? 1 : -1;
      const out: string[] = [];
      for (let n = a; step > 0 ? n <= b : n >= b; n += step) {
        out.push(String(n));
      }
      return out;
    }
  }

  // Alpha range: e.g. A-F or a-f
  const alphaRange = trimmed.match(/^([A-Za-z])\s*(?:-|\.\.)\s*([A-Za-z])$/);
  if (alphaRange) {
    const c1 = alphaRange[1].charCodeAt(0);
    const c2 = alphaRange[2].charCodeAt(0);
    if (Math.abs(c2 - c1) <= 26) {
      const step = c1 <= c2 ? 1 : -1;
      const out: string[] = [];
      for (let c = c1; step > 0 ? c <= c2 : c >= c2; c += step) {
        out.push(String.fromCharCode(c));
      }
      return out;
    }
  }

  return [trimmed.slice(0, 24)];
}

/**
 * Parses a single pipe-delimited item specification:
 *   labelExpr[|size][|icon][|color][|xCOUNT[@START]]
 * Modifiers after the first pipe are order-independent!
 */
export function parseItemSpec(
  spec: string,
  defaultIcon: IconId,
  defaultSize?: ConcreteMiniSize,
  defaultColor?: string
): TrackerItem[] {
  const parts = spec.split('|').map((p) => p.trim()).filter((p, i) => i === 0 || p.length > 0);
  if (parts.length === 0 || !parts[0]) return [];

  const labelExpr = parts[0];
  let icon: IconId = defaultIcon;
  let size: ConcreteMiniSize | undefined = defaultSize;
  let color: string | undefined = defaultColor;
  let count: number | undefined;
  let start: number | undefined;

  for (let i = 1; i < parts.length; i++) {
    const tok = parts[i];

    // Repeat token: x5, x5@10, or 5@1
    const repX = tok.match(/^x(\d+)(?:@(\d+))?$/i);
    if (repX) {
      count = parseInt(repX[1], 10);
      if (repX[2] !== undefined) start = parseInt(repX[2], 10);
      continue;
    }
    const repAt = tok.match(/^(\d+)@(\d+)$/);
    if (repAt) {
      count = parseInt(repAt[1], 10);
      start = parseInt(repAt[2], 10);
      continue;
    }

    const sz = parseSizeToken(tok);
    if (sz) {
      size = sz;
      continue;
    }

    const ic = parseIconToken(tok);
    if (ic) {
      icon = ic;
      continue;
    }

    const col = resolveColorInput(tok);
    if (col) {
      color = col;
      continue;
    }
  }

  const labels = expandLabelExpr(labelExpr, count, start);
  return labels.map((label, idx) => ({
    id: makeItemId(label, idx),
    label,
    icon,
    ...(size ? { size } : {}),
    ...(color ? { color } : {}),
  }));
}

function parseBool(raw: string | null): boolean | null {
  if (raw === null) return null;
  const v = raw.trim().toLowerCase();
  if (v === 'true' || v === '1' || v === 'on' || v === 'yes') return true;
  if (v === 'false' || v === '0' || v === 'off' || v === 'no') return false;
  return null;
}

function parseNum(raw: string | null, min: number, max: number): number | null {
  if (raw === null) return null;
  const v = parseFloat(raw);
  if (!Number.isFinite(v)) return null;
  return Math.max(min, Math.min(max, v));
}

export interface AppliedUrlState {
  config: StudioConfig;
  items: TrackerItem[];
  viewMode: ViewMode;
  clipPose: ClipPose;
  selectedIndex: number;
  loadedFromUrl: boolean;
}

const KNOWN_PARAMS = [
  'item', 'items', 'itemsJson',
  'scope', 'size', 'icon',
  'color', 'bodyColor', 'textColor', 'insetColor',
  'clipStyle', 'clipColors', 'clipLayout',
  'ironing', 'crispWalls', 'flushText', 'plate',
  'view', 'pose', 'select',
  'ringOd', 'ringWall', 'ringHeight', 'textHeight', 'braceHeight',
  'tabProtrusion', 'fontSize', 'clipWidth', 'clipThickness', 'clipGap', 'bridgeTol',
];

export function serializeItemsToJson(
  items: TrackerItem[],
  config: StudioConfig
): string {
  const defaultSize: ConcreteMiniSize =
    config.miniPreset !== 'custom' ? config.miniPreset : 'medium';
  const payload = {
    version: 1,
    items: items.map((it) => ({
      label: it.label,
      size: it.size ?? defaultSize,
      icon: it.icon,
      color: (it.color ?? config.colors.body).toUpperCase(),
    })),
  };
  return JSON.stringify(payload, null, 2);
}

function parseItemArray(arr: unknown[], defaultIcon: IconId): TrackerItem[] {
  const out: TrackerItem[] = [];
  for (const entry of arr) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    const rawLabel = String(e.label ?? e.name ?? '').trim();
    if (!rawLabel) continue;
    const icon = parseIconToken(String(e.icon ?? '')) ?? defaultIcon;
    const size = e.size ? (parseSizeToken(String(e.size)) ?? undefined) : undefined;
    const color = e.color ? (resolveColorInput(String(e.color)) ?? undefined) : undefined;
    const count = typeof e.count === 'number' ? e.count : undefined;
    const start = typeof e.start === 'number' ? e.start : undefined;
    const labels = expandLabelExpr(rawLabel, count, start);
    for (let i = 0; i < labels.length; i++) {
      out.push({
        id: makeItemId(labels[i], i),
        label: labels[i],
        icon,
        ...(size ? { size } : {}),
        ...(color ? { color } : {}),
      });
    }
  }
  return out;
}

export function parseItemsFromJson(
  rawText: string,
  defaultIcon: IconId = 'skull'
): TrackerItem[] {
  const parsed = JSON.parse(rawText);
  const arr = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).items)
      ? ((parsed as Record<string, unknown>).items as unknown[])
      : null;
  if (!arr) {
    throw new Error('Expected a JSON array or an object with an "items" array.');
  }
  const items = parseItemArray(arr, defaultIcon);
  if (items.length === 0) {
    throw new Error('No valid items found in JSON.');
  }
  return items;
}

export function applyUrlParams(
  search: string,
  baseConfig: StudioConfig,
  defaultItems: TrackerItem[]
): AppliedUrlState {
  const params = new URLSearchParams(search);
  const hasAny = KNOWN_PARAMS.some((k) => params.has(k));
  if (!hasAny) {
    return {
      config: baseConfig,
      items: defaultItems,
      viewMode: 'cinematic',
      clipPose: 'assembled',
      selectedIndex: 0,
      loadedFromUrl: false,
    };
  }

  // Clone config cleanly so defaults aren't mutated
  const config: StudioConfig = {
    ...baseConfig,
    ring: { ...baseConfig.ring },
    clip: { ...baseConfig.clip },
    colors: { ...baseConfig.colors },
    plate: { ...baseConfig.plate },
    finish: { ...baseConfig.finish },
  };

  // Global scope
  const scopeRaw = params.get('scope')?.trim().toLowerCase();
  if (scopeRaw === 'both') config.scope = 'both';
  else if (scopeRaw === 'rings' || scopeRaw === 'ring') config.scope = 'rings';
  else if (scopeRaw === 'clips' || scopeRaw === 'clip') config.scope = 'clips';
  else if (scopeRaw === 'bridges' || scopeRaw === 'bridge') config.scope = 'bridges';
  else if (scopeRaw === 'jig' || scopeRaw === 'gluing-jig') config.scope = 'jig';
  else if (scopeRaw === 'storage-tray' || scopeRaw === 'tray') config.scope = 'storage-tray';
  else if (scopeRaw === 'storage-lid' || scopeRaw === 'lid') config.scope = 'storage-lid';
  else if (scopeRaw === 'storage-set' || scopeRaw === 'storage') config.scope = 'storage-set';

  // Global size preset
  const sizeRaw = params.get('size');
  if (sizeRaw) {
    const sz = parseSizeToken(sizeRaw);
    if (sz) {
      const p = MINI_PRESETS[sz];
      config.miniPreset = sz;
      config.ring.outerDiameter = p.outerDiameter;
      config.ring.ringWall = p.ringWall;
      config.ring.topGap = p.topGap;
      config.ring.braceWidth = p.braceWidth;
      config.ring.braceSplitGap = p.braceSplitGap;
      config.ring.tabProtrusion = p.tabProtrusion;
      config.ring.fontSize = p.fontSize;
    }
  }

  // Global colors
  const bodyColorRaw = params.get('color') ?? params.get('bodyColor');
  if (bodyColorRaw) {
    const col = resolveColorInput(bodyColorRaw);
    if (col) config.colors.body = col;
  }
  const textColorRaw = params.get('textColor');
  if (textColorRaw) {
    const col = resolveColorInput(textColorRaw);
    if (col) config.colors.text = col;
  }
  const insetColorRaw = params.get('insetColor');
  if (insetColorRaw) {
    const col = resolveColorInput(insetColorRaw);
    if (col) config.colors.inset = col;
  }

  // Clip settings
  const styleRaw = params.get('clipStyle')?.trim().toLowerCase();
  if (styleRaw === 'two-part-flat' || styleRaw === 'flat' || styleRaw === 'two-part') {
    config.clip.printStyle = 'two-part-flat';
  } else if (styleRaw === 'one-piece-side' || styleRaw === 'one-piece' || styleRaw === 'u-clip') {
    config.clip.printStyle = 'one-piece-side';
  }

  const ccRaw = params.get('clipColors')?.trim().toLowerCase();
  if (ccRaw === 'two-color' || ccRaw === '2') config.clip.colorMode = 'two-color';
  else if (ccRaw === 'three-color' || ccRaw === '3') config.clip.colorMode = 'three-color';

  const clRaw = params.get('clipLayout')?.trim().toLowerCase();
  if (clRaw === 'auto' || clRaw === 'number-icon' || clRaw === 'icon-name') {
    config.clip.layoutMode = clRaw;
  }

  // Finish settings
  const ironRaw = params.get('ironing')?.trim().toLowerCase();
  if (ironRaw === 'text-only' || ironRaw === 'text') config.finish.ironingMode = 'text-only';
  else if (ironRaw === 'all-top' || ironRaw === 'all') config.finish.ironingMode = 'all-top';
  else if (ironRaw === 'off' || ironRaw === 'none') config.finish.ironingMode = 'off';

  const crisp = parseBool(params.get('crispWalls'));
  if (crisp !== null) config.finish.crispTextWalls = crisp;

  const flush = parseBool(params.get('flushText'));
  if (flush !== null) config.ring.flushText = flush;

  // Build plate
  const plateRaw = params.get('plate')?.trim().toLowerCase();
  if (plateRaw === '180' || plateRaw === 'a1-mini' || plateRaw === 'a1-mini-180') {
    config.plate.preset = 'a1-mini-180';
    config.plate.width = 180;
    config.plate.depth = 180;
  } else if (plateRaw === '256' || plateRaw === 'bambu-256') {
    config.plate.preset = 'bambu-256';
    config.plate.width = 256;
    config.plate.depth = 256;
  }

  // Optional numeric overrides
  const ringOd = parseNum(params.get('ringOd'), 15, 150);
  if (ringOd !== null) {
    config.ring.outerDiameter = ringOd;
    config.miniPreset = 'custom';
  }
  const ringWall = parseNum(params.get('ringWall'), 1.0, 4.0);
  if (ringWall !== null) config.ring.ringWall = ringWall;
  const ringHeight = parseNum(params.get('ringHeight'), 1.5, 8.0);
  if (ringHeight !== null) config.ring.ringHeight = ringHeight;
  const textHeight = parseNum(params.get('textHeight'), 0.2, 3.0);
  if (textHeight !== null) config.ring.textHeight = textHeight;
  const braceHeight = parseNum(params.get('braceHeight'), 0.0, 4.0);
  if (braceHeight !== null) config.ring.braceHeight = braceHeight;
  const tabProtrusion = parseNum(params.get('tabProtrusion'), 2.0, 10.0);
  if (tabProtrusion !== null) config.ring.tabProtrusion = tabProtrusion;
  const fontSize = parseNum(params.get('fontSize'), 2.5, 9.0);
  if (fontSize !== null) config.ring.fontSize = fontSize;
  const clipWidth = parseNum(params.get('clipWidth'), 14, 35);
  if (clipWidth !== null) config.clip.clipWidth = clipWidth;
  const clipThickness = parseNum(params.get('clipThickness'), 2.0, 8.0);
  if (clipThickness !== null) config.clip.legThickness = clipThickness;
  const clipGap = parseNum(params.get('screenThickness') ?? params.get('clipGap'), 1.5, 15.0);
  if (clipGap !== null) config.clip.clipGap = clipGap;
  const bridgeTol = parseNum(params.get('bridgeTol'), 0.0, 0.5);
  if (bridgeTol !== null) config.clip.fitTolerance = bridgeTol;

  // Items list replacement when any items param is provided
  const defaultIcon: IconId = parseIconToken(params.get('icon') ?? '') ?? 'skull';
  const hasItemsParam = params.has('itemsJson') || params.has('item') || params.has('items');
  let items: TrackerItem[] = defaultItems;

  if (hasItemsParam) {
    const parsedItems: TrackerItem[] = [];

    const jsonRaw = params.get('itemsJson');
    if (jsonRaw) {
      try {
        parsedItems.push(...parseItemsFromJson(jsonRaw, defaultIcon));
      } catch {
        // Ignore malformed JSON gracefully
      }
    }

    for (const spec of params.getAll('item')) {
      parsedItems.push(...parseItemSpec(spec, defaultIcon));
    }

    const itemsCsv = params.get('items');
    if (itemsCsv) {
      for (const spec of itemsCsv.split(/[,;\n]+/)) {
        if (spec.trim()) {
          parsedItems.push(...parseItemSpec(spec.trim(), defaultIcon));
        }
      }
    }

    items = parsedItems;
  }

  // View & Pose
  const viewRaw = params.get('view')?.trim().toLowerCase();
  const viewMode: ViewMode =
    viewRaw === 'plate'
      ? 'plate'
      : viewRaw === 'single'
        ? 'single'
        : viewRaw === 'cinematic' || viewRaw === 'tabletop'
          ? 'cinematic'
          : hasItemsParam && items.length > 1
            ? 'plate'
            : 'cinematic';

  const poseRaw = params.get('pose')?.trim().toLowerCase();
  const clipPose: ClipPose =
    poseRaw === 'exploded' || poseRaw === 'flat' || poseRaw === 'assembled'
      ? poseRaw
      : 'assembled';

  // Selected item
  let selectedIndex = 0;
  const selRaw = params.get('select')?.trim();
  if (selRaw && items.length > 0) {
    if (/^\d+$/.test(selRaw)) {
      const idx = parseInt(selRaw, 10);
      if (idx >= 0 && idx < items.length) selectedIndex = idx;
    } else {
      const found = items.findIndex((it) => it.label.toLowerCase() === selRaw.toLowerCase());
      if (found >= 0) selectedIndex = found;
    }
  }

  return {
    config,
    items,
    viewMode,
    clipPose,
    selectedIndex,
    loadedFromUrl: true,
  };
}

function colorHexToShortName(hex: string): string {
  const clean = hex.trim().toLowerCase();
  const swatch = BAMBU_SWATCHES.find((s) => s.hex.toLowerCase() === clean);
  if (swatch) return swatch.name.toLowerCase();
  const extra = Object.entries(EXTRA_COLORS).find(([, v]) => v.toLowerCase() === clean);
  if (extra) return extra[0];
  return clean.replace(/^#/, '');
}

export function buildShareUrl(
  baseHref: string,
  config: StudioConfig,
  items: TrackerItem[],
  viewMode: ViewMode,
  clipPose: ClipPose
): string {
  const url = new URL(baseHref);
  url.search = '';
  url.hash = '';
  const p = url.searchParams;

  if (config.scope !== 'both') p.set('scope', config.scope);
  if (config.miniPreset !== 'medium' && config.miniPreset !== 'custom') {
    p.set('size', config.miniPreset);
  }
  p.set('color', colorHexToShortName(config.colors.body));
  if (config.colors.text.toUpperCase() !== '#F4F4F1') {
    p.set('textColor', colorHexToShortName(config.colors.text));
  }
  if (config.clip.colorMode === 'three-color') {
    p.set('clipColors', 'three-color');
    p.set('insetColor', colorHexToShortName(config.colors.inset));
  }
  if (config.clip.printStyle !== 'two-part-flat') p.set('clipStyle', config.clip.printStyle);
  if (config.clip.layoutMode !== 'auto') p.set('clipLayout', config.clip.layoutMode);
  if (config.finish.ironingMode !== 'text-only') p.set('ironing', config.finish.ironingMode);
  if (!config.finish.crispTextWalls) p.set('crispWalls', 'false');
  if (config.ring.flushText) p.set('flushText', 'true');
  if (Math.abs(config.clip.clipGap - 6.4) > 0.01) {
    p.set('screenThickness', String(Number(config.clip.clipGap.toFixed(2))));
  }
  if (config.plate.preset === 'a1-mini-180') p.set('plate', '180');
  if (viewMode !== 'cinematic') p.set('view', viewMode);
  if (clipPose !== 'assembled') p.set('pose', clipPose);

  const defaultSize = config.miniPreset !== 'custom' ? config.miniPreset : undefined;
  for (const it of items) {
    const segs = [it.label];
    if (it.size && it.size !== defaultSize) segs.push(it.size);
    if (it.icon && it.icon !== 'skull') segs.push(it.icon);
    if (it.color && it.color.toLowerCase() !== config.colors.body.toLowerCase()) {
      segs.push(colorHexToShortName(it.color));
    }
    p.append('item', segs.join('|'));
  }

  return url.toString();
}
