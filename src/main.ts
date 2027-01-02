import './styles.css';
import { initManifold } from './cad/engine';
import { loadFont, type LoadedFont } from './cad/text';
import { generateMiniRing } from './cad/miniRing';
import { generateClipBridge, generateClipGluingJig, generateDmClip } from './cad/dmClip';
import { generateStorageLid, generateStorageTray } from './cad/storageTray';
import { layoutOnPlates } from './cad/plateLayout';
import { iconSvgMarkup } from './cad/icons';
import { exportBambu3MF, triggerDownload } from './export/threemf';
import { exportBinarySTL } from './export/stl';
import {
  applyUrlParams,
  buildShareUrl,
  parseItemsFromJson,
  serializeItemsToJson,
} from './urlState';
import { StudioViewer, type CinematicEntry, type ClipPose, type ViewMode } from './viewer';
import {
  BAMBU_SWATCHES,
  ICON_META,
  MINI_PRESETS,
  MINI_SIZE_ORDER,
  createDefaultConfig,
  resolveRingParamsForItem,
  type ConcreteMiniSize,
  type GeneratedObject,
  type IconId,
  type StudioConfig,
  type TrackerItem,
} from './types';

function makeRangeItems(start: number, end: number, icon: IconId): TrackerItem[] {
  const list: TrackerItem[] = [];
  const step = start <= end ? 1 : -1;
  for (let n = start; step > 0 ? n <= end : n >= end; n += step) {
    list.push({
      id: `item-${n}-${Math.random().toString(36).slice(2, 7)}`,
      label: String(n),
      icon,
    });
  }
  return list;
}

function parseBulkInput(raw: string, defaultIcon: IconId): TrackerItem[] {
  const items: TrackerItem[] = [];
  const tokens = raw
    .split(/[\n,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  for (const tok of tokens) {
    // Numeric range: e.g. 10-30 or 10..30
    const numRange = tok.match(/^(\d+)\s*(?:-|\.\.|to)\s*(\d+)$/i);
    if (numRange) {
      const a = parseInt(numRange[1], 10);
      const b = parseInt(numRange[2], 10);
      if (Math.abs(b - a) <= 100) {
        items.push(...makeRangeItems(a, b, defaultIcon));
        continue;
      }
    }
    // Letter range: e.g. A-F or a-f
    const alphaRange = tok.match(/^([A-Za-z])\s*(?:-|\.\.)\s*([A-Za-z])$/);
    if (alphaRange) {
      const c1 = alphaRange[1].charCodeAt(0);
      const c2 = alphaRange[2].charCodeAt(0);
      if (Math.abs(c2 - c1) <= 26) {
        const step = c1 <= c2 ? 1 : -1;
        for (let c = c1; step > 0 ? c <= c2 : c >= c2; c += step) {
          items.push({
            id: `item-${String.fromCharCode(c)}-${Math.random().toString(36).slice(2, 7)}`,
            label: String.fromCharCode(c),
            icon: defaultIcon,
          });
        }
        continue;
      }
    }
    // Literal label
    items.push({
      id: `item-${Math.random().toString(36).slice(2, 9)}`,
      label: tok.slice(0, 18),
      icon: defaultIcon,
    });
  }
  return items;
}

class StudioApp {
  private config: StudioConfig = createDefaultConfig();
  private items: TrackerItem[] = makeRangeItems(10, 30, 'skull');
  private selectedId: string;
  private checkedIds = new Set<string>();
  private cloneSourceId: string | null = null;
  private viewMode: ViewMode = 'cinematic';
  private clipPose: ClipPose = 'assembled';
  private font: LoadedFont | null = null;
  private viewer: StudioViewer;
  private rebuildTimer: number | null = null;
  private toastTimer: number | null = null;

  private loadedFromUrl = false;

  constructor() {
    const applied = applyUrlParams(window.location.search, this.config, this.items);
    this.config = applied.config;
    this.items = applied.items;
    this.viewMode = applied.viewMode;
    this.clipPose = applied.clipPose;
    this.loadedFromUrl = applied.loadedFromUrl;
    this.selectedId = this.items[applied.selectedIndex]?.id ?? this.items[0]?.id ?? '';

    const viewport = document.getElementById('viewport')!;
    this.viewer = new StudioViewer(viewport, this.config.colors);

    // Sync view/pose toolbar active states from URL params
    document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((b) =>
      b.classList.toggle('active', b.dataset.view === this.viewMode)
    );
    document.querySelectorAll<HTMLButtonElement>('[data-pose]').forEach((b) =>
      b.classList.toggle('active', b.dataset.pose === this.clipPose)
    );

    this.initSelectsAndSwatches();
    this.syncInputsFromConfig();
    this.renderItemsList();
    this.bindEvents();
    this.bootstrap();
  }

  private async bootstrap() {
    const overlay = document.getElementById('loading-overlay')!;
    const text = document.getElementById('loading-text')!;
    try {
      text.textContent = 'Loading Manifold 3D WASM & font…';
      await initManifold('./manifold.wasm');
      this.font = await loadFont('./fonts/label-bold.ttf');
      overlay.classList.add('hidden');
      this.rebuildPreview(true);
      if (this.loadedFromUrl) {
        this.showToast(`Loaded ${this.items.length} item${this.items.length === 1 ? '' : 's'} from URL — ready to export!`);
      }
    } catch (err) {
      console.error('Initialization failed:', err);
      text.textContent = `Error loading engine: ${String(err)}`;
    }
  }

  private showToast(msg: string) {
    const el = document.getElementById('toast')!;
    el.textContent = msg;
    el.classList.add('show');
    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => el.classList.remove('show'), 2800);
  }

  private initSelectsAndSwatches() {
    const iconOptsHtml = ICON_META.map(
      (m) => `<option value="${m.id}">${m.label}</option>`
    ).join('');
    (document.getElementById('me-icon') as HTMLSelectElement).innerHTML = iconOptsHtml;
    (document.getElementById('clone-icon') as HTMLSelectElement).innerHTML = iconOptsHtml;

    const meSwatches = document.getElementById('me-swatches')!;
    meSwatches.innerHTML = BAMBU_SWATCHES.slice(0, 7)
      .map(
        (s) =>
          `<button type="button" class="swatch" title="${s.name}" data-hex="${s.hex}" style="background:${s.hex}"></button>`
      )
      .join('');
    meSwatches.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('.swatch');
      if (!btn) return;
      (document.getElementById('me-color') as HTMLInputElement).value = btn.dataset.hex!;
    });

    document.querySelectorAll<HTMLElement>('.swatches[data-target]').forEach((wrap) => {
      const target = wrap.dataset.target as 'body' | 'text' | 'inset';
      wrap.innerHTML = BAMBU_SWATCHES.map(
        (s) =>
          `<button type="button" class="swatch" title="${s.name}" data-hex="${s.hex}" style="background:${s.hex}"></button>`
      ).join('');
      wrap.addEventListener('click', (e) => {
        const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('.swatch');
        if (!btn) return;
        const hex = btn.dataset.hex!;
        this.config.colors[target] = hex;
        this.syncColorInputs();
        this.viewer.updateColors(this.config.colors);
        this.renderItemsList();
        this.scheduleRebuild(false);
      });
    });
  }

  private syncColorInputs() {
    (document.getElementById('color-body') as HTMLInputElement).value = this.config.colors.body;
    (document.getElementById('color-text') as HTMLInputElement).value = this.config.colors.text;
    (document.getElementById('color-inset') as HTMLInputElement).value = this.config.colors.inset;
    const insetWrap = document.getElementById('slot-inset-wrap')!;
    insetWrap.classList.toggle('disabled', this.config.clip.colorMode !== 'three-color');

    document.querySelectorAll<HTMLElement>('.swatches[data-target]').forEach((wrap) => {
      const target = wrap.dataset.target as 'body' | 'text' | 'inset';
      const curVal = this.config.colors[target];
      if (!curVal) return;
      const cur = curVal.toLowerCase();
      wrap.querySelectorAll<HTMLButtonElement>('.swatch').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.hex!.toLowerCase() === cur);
      });
    });
  }

  private syncInputsFromConfig() {
    (document.getElementById('opt-scope') as HTMLSelectElement).value = this.config.scope;
    (document.getElementById('opt-clip-style') as HTMLSelectElement).value = this.config.clip.printStyle;
    (document.getElementById('opt-clip-colors') as HTMLSelectElement).value = this.config.clip.colorMode;
    (document.getElementById('opt-clip-layout') as HTMLSelectElement).value = this.config.clip.layoutMode;
    (document.getElementById('opt-ironing') as HTMLSelectElement).value = this.config.finish.ironingMode;
    (document.getElementById('opt-crisp-walls') as HTMLInputElement).checked = this.config.finish.crispTextWalls;
    (document.getElementById('fin-iron-speed') as HTMLInputElement).value = String(this.config.finish.ironingSpeed);
    (document.getElementById('fin-iron-flow') as HTMLInputElement).value = String(this.config.finish.ironingFlow);
    (document.getElementById('fin-iron-spacing') as HTMLInputElement).value = String(this.config.finish.ironingSpacing);
    (document.getElementById('opt-mini-preset') as HTMLSelectElement).value = this.config.miniPreset;
    (document.getElementById('opt-plate') as HTMLSelectElement).value = this.config.plate.preset;

    (document.getElementById('ring-od') as HTMLInputElement).value = String(this.config.ring.outerDiameter);
    (document.getElementById('ring-wall') as HTMLInputElement).value = String(this.config.ring.ringWall);
    (document.getElementById('ring-h') as HTMLInputElement).value = String(this.config.ring.ringHeight);
    (document.getElementById('ring-text-h') as HTMLInputElement).value = String(this.config.ring.textHeight);
    (document.getElementById('ring-brace-h') as HTMLInputElement).value = String(this.config.ring.braceHeight);
    (document.getElementById('ring-tab-ext') as HTMLInputElement).value = String(this.config.ring.tabProtrusion);
    (document.getElementById('ring-font') as HTMLInputElement).value = String(this.config.ring.fontSize);
    (document.getElementById('ring-top-gap') as HTMLInputElement).value = String(this.config.ring.topGap);
    (document.getElementById('ring-flush-text') as HTMLInputElement).checked = this.config.ring.flushText;

    (document.getElementById('clip-w') as HTMLInputElement).value = String(this.config.clip.clipWidth);
    (document.getElementById('clip-t') as HTMLInputElement).value = String(this.config.clip.legThickness);
    (document.getElementById('clip-gap') as HTMLInputElement).value = String(this.config.clip.clipGap);
    this.syncScreenThicknessInputs();
    (document.getElementById('clip-back-l') as HTMLInputElement).value = String(this.config.clip.backLegLength);
    (document.getElementById('clip-front-l') as HTMLInputElement).value = String(this.config.clip.frontLegLength);
    (document.getElementById('clip-tol') as HTMLInputElement).value = String(this.config.clip.fitTolerance);
    (document.getElementById('clip-recess') as HTMLInputElement).value = String(this.config.clip.recessDepth);
    (document.getElementById('clip-proud') as HTMLInputElement).value = String(this.config.clip.textProud);
    (document.getElementById('clip-front-auto') as HTMLInputElement).checked = this.config.clip.frontLegLengthAuto;
    (document.getElementById('clip-front-l') as HTMLInputElement).disabled = this.config.clip.frontLegLengthAuto;

    this.syncColorInputs();
    this.updatePoseToggleVisibility();
  }

  private syncScreenThicknessInputs() {
    const val = this.config.clip.clipGap;
    const mainInp = document.getElementById('opt-screen-thickness') as HTMLInputElement | null;
    if (mainInp) mainInp.value = String(val);
    const advInp = document.getElementById('clip-gap') as HTMLInputElement | null;
    if (advInp) advInp.value = String(val);
    document.querySelectorAll<HTMLButtonElement>('.thick-preset').forEach((btn) => {
      const target = parseFloat(btn.dataset.thickness ?? '');
      btn.classList.toggle('active', Number.isFinite(target) && Math.abs(target - val) < 0.05);
    });
  }

  private updatePoseToggleVisibility() {
    const seg = document.getElementById('clip-pose-seg')!;
    const show =
      this.viewMode === 'single' &&
      this.config.scope !== 'rings' &&
      this.config.scope !== 'jig';
    seg.classList.toggle('hidden', !show);

    const rollBtn = document.getElementById('btn-roll-dice');
    if (rollBtn) rollBtn.classList.toggle('hidden', this.viewMode !== 'cinematic');
  }

  private syncSelectionBar() {
    // Drop stale checked IDs
    const validIds = new Set(this.items.map((i) => i.id));
    for (const id of [...this.checkedIds]) {
      if (!validIds.has(id)) this.checkedIds.delete(id);
    }
    const count = this.checkedIds.size;
    const total = this.items.length;
    const chkAll = document.getElementById('chk-select-all') as HTMLInputElement;
    chkAll.checked = total > 0 && count === total;
    chkAll.indeterminate = count > 0 && count < total;

    document.getElementById('sel-count')!.textContent =
      count === 0 ? '0 selected' : count === total ? `All ${total} selected` : `${count} selected`;

    const hasSel = count > 0;
    document.querySelectorAll<HTMLButtonElement>('.me-apply, #btn-delete-selected').forEach((b) => {
      b.disabled = !hasSel;
    });
  }

  private renderItemsList() {
    const listEl = document.getElementById('items-list')!;
    document.getElementById('item-count')!.textContent = String(this.items.length);

    if (this.items.length === 0) {
      listEl.innerHTML = `<div style="font-size:12px;color:#8c98ad;padding:8px 4px;">No items yet. Use the box above (e.g. <code>10-30</code>) or click a preset.</div>`;
      this.syncSelectionBar();
      return;
    }

    const iconOpts = (cur: IconId) =>
      ICON_META.map(
        (m) => `<option value="${m.id}"${m.id === cur ? ' selected' : ''}>${m.label}</option>`
      ).join('');

    const sizeOpts = (cur: ConcreteMiniSize) =>
      MINI_SIZE_ORDER.map(
        (sz) =>
          `<option value="${sz}"${sz === cur ? ' selected' : ''}>${
            sz === 'gargantuan' ? 'Gargantuan (4")' : `${MINI_PRESETS[sz].label.split(' ')[0]} (${MINI_PRESETS[sz].label.match(/\d+\s*mm/)?.[0] ?? ''})`
          }</option>`
      ).join('');

    listEl.innerHTML = this.items
      .map((it) => {
        const effSize: ConcreteMiniSize =
          it.size ?? (this.config.miniPreset !== 'custom' ? this.config.miniPreset : 'medium');
        const effColor = it.color ?? this.config.colors.body;
        const isChecked = this.checkedIds.has(it.id);
        return `
      <div class="item-row${it.id === this.selectedId ? ' selected' : ''}${isChecked ? ' checked' : ''}" data-id="${it.id}">
        <input type="checkbox" class="item-check"${isChecked ? ' checked' : ''} aria-label="Select ${it.label.replace(/"/g, '&quot;')}" />
        <span class="item-icon-preview">${iconSvgMarkup(it.icon)}</span>
        <input type="text" class="item-label" value="${it.label.replace(/"/g, '&quot;')}" maxlength="24" aria-label="Label" />
        <input type="color" class="item-color" value="${effColor}" title="Item color (overrides AMS 1)" aria-label="Color" />
        <select class="item-size-select" aria-label="Mini base size">${sizeOpts(effSize)}</select>
        <select class="item-icon-select" aria-label="Clip logo">${iconOpts(it.icon)}</select>
        <button type="button" class="item-clone" title="Bulk add / clone (+N)">+N</button>
        <button type="button" class="item-del" title="Remove">&times;</button>
      </div>`;
      })
      .join('');

    this.syncSelectionBar();
  }

  private defaultCloneTemplate(label: string): { template: string; hadTemplate: boolean } {
    const trimmed = label.trim();
    if (trimmed.includes('${n}')) {
      return { template: trimmed, hadTemplate: true };
    }
    const m = trimmed.match(/^(.*?)(\d+)$/);
    if (m) {
      return { template: `${m[1]}\${n}`, hadTemplate: false };
    }
    return { template: trimmed ? `${trimmed} \${n}` : '${n}', hadTemplate: false };
  }

  private expandCloneLabels(template: string, count: number, start: number): string[] {
    const base = template.trim() || '${n}';
    const tpl = base.includes('${n}') ? base : `${base} \${n}`;
    const out: string[] = [];
    for (let i = 0; i < count; i++) {
      out.push(tpl.replaceAll('${n}', String(start + i)).slice(0, 24));
    }
    return out;
  }

  private updateClonePreview() {
    const tpl = (document.getElementById('clone-template') as HTMLInputElement).value;
    const count = Math.max(1, Math.min(100, parseInt((document.getElementById('clone-count') as HTMLInputElement).value, 10) || 1));
    const start = Math.max(0, parseInt((document.getElementById('clone-start') as HTMLInputElement).value, 10) || 0);
    const labels = this.expandCloneLabels(tpl, count, start);
    const preview =
      labels.length <= 6
        ? labels.join(', ')
        : `${labels.slice(0, 5).join(', ')}, … ${labels[labels.length - 1]}`;
    document.getElementById('clone-preview')!.textContent = `${preview}  (${labels.length} total)`;
  }

  private openBulkAddDialog(sourceId?: string) {
    const item = sourceId ? this.items.find((i) => i.id === sourceId) : undefined;
    this.cloneSourceId = item ? item.id : null;

    const hintEl = document.getElementById('clone-hint-text')!;
    const replaceWrap = document.getElementById('clone-replace-wrap')!;
    const defaultSize: ConcreteMiniSize =
      this.config.miniPreset !== 'custom' ? this.config.miniPreset : 'medium';

    if (item) {
      const { template, hadTemplate } = this.defaultCloneTemplate(item.label);
      hintEl.innerHTML = `Use <code>\${n}</code> anywhere in the text to auto-number. Pre-filled from <strong>${(item.label || '(blank)').replace(/</g, '&lt;')}</strong>.`;
      (document.getElementById('clone-template') as HTMLInputElement).value = template;
      (document.getElementById('clone-size') as HTMLSelectElement).value = item.size ?? defaultSize;
      (document.getElementById('clone-icon') as HTMLSelectElement).value = item.icon;
      (document.getElementById('clone-color') as HTMLInputElement).value = item.color ?? this.config.colors.body;
      (document.getElementById('clone-replace') as HTMLInputElement).checked = hadTemplate;
      replaceWrap.style.display = '';
    } else {
      hintEl.innerHTML = 'Use <code>${n}</code> anywhere in the text to auto-number items.';
      (document.getElementById('clone-template') as HTMLInputElement).value = 'Goblin ${n}';
      (document.getElementById('clone-size') as HTMLSelectElement).value = defaultSize;
      (document.getElementById('clone-icon') as HTMLSelectElement).value = 'skull';
      (document.getElementById('clone-color') as HTMLInputElement).value = this.config.colors.body;
      (document.getElementById('clone-replace') as HTMLInputElement).checked = false;
      replaceWrap.style.display = 'none';
    }

    (document.getElementById('clone-count') as HTMLInputElement).value = '5';
    (document.getElementById('clone-start') as HTMLInputElement).value = '1';
    this.updateClonePreview();

    const dlg = document.getElementById('clone-dialog') as HTMLDialogElement;
    dlg.showModal();
    const tplInp = document.getElementById('clone-template') as HTMLInputElement;
    tplInp.focus();
    tplInp.select();
  }

  private bindEvents() {
    // Quick presets
    document.getElementById('preset-10-30')!.addEventListener('click', () => {
      this.items = makeRangeItems(10, 30, 'skull');
      this.selectedId = this.items[0].id;
      this.config.colors.body = '#D92626';
      this.config.colors.text = '#F4F4F1';
      this.config.clip.colorMode = 'two-color';
      this.syncInputsFromConfig();
      this.viewer.updateColors(this.config.colors);
      this.renderItemsList();
      this.scheduleRebuild(true);
    });

    document.getElementById('preset-1-9')!.addEventListener('click', () => {
      this.items = makeRangeItems(1, 9, 'skull');
      this.selectedId = this.items[0].id;
      this.renderItemsList();
      this.scheduleRebuild(true);
    });

    document.getElementById('preset-party')!.addEventListener('click', () => {
      this.items = [
        { id: 'p-louisa', label: 'Louisa', icon: 'person' },
        { id: 'p-ricardo', label: 'RICARDO', icon: 'person' },
        { id: 'p-ally', label: 'Ally', icon: 'friends' },
        { id: 'p-lair', label: 'Lair', icon: 'lair' },
        { id: 'p-boss', label: 'Boss', icon: 'dragon', size: 'large' },
        { id: 'p-hazard', label: 'Spell', icon: 'star' },
      ];
      this.selectedId = this.items[0].id;
      this.config.colors.body = '#2878B5';
      this.config.colors.inset = '#1D2B4F';
      this.config.colors.text = '#F4F4F1';
      this.config.clip.colorMode = 'three-color';
      this.syncInputsFromConfig();
      this.viewer.updateColors(this.config.colors);
      this.renderItemsList();
      this.scheduleRebuild(true);
    });

    // Clear items
    document.getElementById('btn-clear-items')!.addEventListener('click', () => {
      this.items = [];
      this.selectedId = '';
      this.renderItemsList();
      this.scheduleRebuild(false);
    });

    // Bulk add
    const addBulk = () => {
      const inp = document.getElementById('bulk-input') as HTMLInputElement;
      const iconSel = document.getElementById('me-icon') as HTMLSelectElement;
      const added = parseBulkInput(inp.value, iconSel.value as IconId);
      if (added.length === 0) return;
      this.items.push(...added);
      this.selectedId = added[0].id;
      inp.value = '';
      this.renderItemsList();
      this.scheduleRebuild(true);
      this.showToast(`Added ${added.length} item${added.length === 1 ? '' : 's'}`);
    };
    document.getElementById('btn-bulk-add')!.addEventListener('click', addBulk);
    document.getElementById('bulk-input')!.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') addBulk();
    });

    // Multi-edit: Select all / Delete selected
    document.getElementById('chk-select-all')!.addEventListener('change', (e) => {
      const checked = (e.target as HTMLInputElement).checked;
      this.checkedIds.clear();
      if (checked) {
        this.items.forEach((it) => this.checkedIds.add(it.id));
      }
      this.renderItemsList();
    });

    document.getElementById('btn-delete-selected')!.addEventListener('click', () => {
      if (this.checkedIds.size === 0) return;
      const count = this.checkedIds.size;
      this.items = this.items.filter((i) => !this.checkedIds.has(i.id));
      this.checkedIds.clear();
      if (!this.items.some((i) => i.id === this.selectedId)) {
        this.selectedId = this.items[0]?.id ?? '';
      }
      this.renderItemsList();
      this.scheduleRebuild(false);
      this.showToast(`Deleted ${count} item${count === 1 ? '' : 's'}`);
    });

    // Multi-edit actions
    const applyToChecked = (fn: (item: TrackerItem) => void, msg: (n: number) => string, refit = false) => {
      if (this.checkedIds.size === 0) return;
      let n = 0;
      for (const it of this.items) {
        if (this.checkedIds.has(it.id)) {
          fn(it);
          n++;
        }
      }
      this.renderItemsList();
      this.scheduleRebuild(refit);
      this.showToast(msg(n));
    };

    document.getElementById('btn-me-prefix')!.addEventListener('click', () => {
      const prefix = (document.getElementById('me-prefix') as HTMLInputElement).value;
      if (!prefix) return;
      applyToChecked(
        (it) => {
          if (!it.label.startsWith(prefix)) {
            it.label = `${prefix}${it.label}`.slice(0, 24);
          }
        },
        (n) => `Prefixed ${n} item${n === 1 ? '' : 's'}`
      );
    });

    document.getElementById('btn-me-size')!.addEventListener('click', () => {
      const size = (document.getElementById('me-size') as HTMLSelectElement).value as ConcreteMiniSize;
      applyToChecked(
        (it) => (it.size = size),
        (n) => `Set ${n} item${n === 1 ? '' : 's'} to ${MINI_PRESETS[size].label}`,
        true
      );
    });

    document.getElementById('btn-me-color')!.addEventListener('click', () => {
      const hex = (document.getElementById('me-color') as HTMLInputElement).value;
      applyToChecked(
        (it) => (it.color = hex),
        (n) => `Updated color on ${n} item${n === 1 ? '' : 's'}`
      );
    });

    document.getElementById('btn-me-color-reset')!.addEventListener('click', () => {
      applyToChecked(
        (it) => delete it.color,
        (n) => `Reset ${n} item${n === 1 ? '' : 's'} to default AMS 1 color`
      );
    });

    document.getElementById('btn-me-icon')!.addEventListener('click', () => {
      const icon = (document.getElementById('me-icon') as HTMLSelectElement).value as IconId;
      applyToChecked(
        (it) => (it.icon = icon),
        (n) => `Updated logo on ${n} item${n === 1 ? '' : 's'}`
      );
    });

    // Bulk Add dialog + JSON Copy/Paste modal
    document.getElementById('btn-open-clone-selected')!.addEventListener('click', () => {
      this.openBulkAddDialog();
    });

    const jsonDlg = document.getElementById('json-dialog') as HTMLDialogElement;
    const jsonTextarea = document.getElementById('json-textarea') as HTMLTextAreaElement;
    const jsonError = document.getElementById('json-error')!;
    const importFileInp = document.getElementById('import-json-file') as HTMLInputElement;

    document.getElementById('btn-open-json')!.addEventListener('click', () => {
      jsonTextarea.value = serializeItemsToJson(this.items, this.config);
      jsonError.textContent = '';
      jsonDlg.showModal();
      jsonTextarea.focus();
      jsonTextarea.select();
    });

    const closeJson = () => {
      jsonError.textContent = '';
      jsonDlg.close();
    };
    document.getElementById('btn-json-close')!.addEventListener('click', closeJson);
    document.getElementById('btn-json-cancel')!.addEventListener('click', closeJson);

    document.getElementById('btn-json-copy')!.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(jsonTextarea.value);
        this.showToast('Copied JSON to clipboard!');
      } catch {
        jsonTextarea.select();
        document.execCommand('copy');
        this.showToast('Copied JSON to clipboard!');
      }
    });

    document.getElementById('btn-json-download')!.addEventListener('click', () => {
      const content = jsonTextarea.value || serializeItemsToJson(this.items, this.config);
      triggerDownload(
        new Blob([content], { type: 'application/json' }),
        'DND-initiative-list.json',
        'application/json'
      );
      this.showToast('Downloaded DND-initiative-list.json');
    });

    document.getElementById('btn-json-load-file')!.addEventListener('click', () => {
      importFileInp.click();
    });
    importFileInp.addEventListener('change', async () => {
      const file = importFileInp.files?.[0];
      if (!file) return;
      try {
        jsonTextarea.value = await file.text();
        jsonError.textContent = '';
        this.showToast('Loaded file — click Apply JSON');
      } catch (err) {
        jsonError.textContent = `Could not read file: ${err instanceof Error ? err.message : String(err)}`;
      } finally {
        importFileInp.value = '';
      }
    });

    const applyJsonFromModal = () => {
      try {
        const imported = parseItemsFromJson(jsonTextarea.value, 'skull');
        this.items = imported;
        this.checkedIds.clear();
        this.selectedId = imported[0]?.id ?? '';
        jsonError.textContent = '';
        jsonDlg.close();
        this.renderItemsList();
        this.scheduleRebuild(true);
        this.showToast(`Loaded ${imported.length} item${imported.length === 1 ? '' : 's'} from JSON`);
      } catch (err) {
        jsonError.textContent = err instanceof Error ? err.message : String(err);
      }
    };

    document.getElementById('btn-json-apply')!.addEventListener('click', applyJsonFromModal);
    jsonTextarea.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        applyJsonFromModal();
      }
    });

    const cloneDlg = document.getElementById('clone-dialog') as HTMLDialogElement;
    document.getElementById('btn-clone-cancel')!.addEventListener('click', () => cloneDlg.close());
    document.getElementById('btn-clone-cancel-2')!.addEventListener('click', () => cloneDlg.close());
    ['clone-template', 'clone-count', 'clone-start'].forEach((id) => {
      document.getElementById(id)!.addEventListener('input', () => this.updateClonePreview());
    });
    document.getElementById('clone-form')!.addEventListener('submit', (e) => {
      e.preventDefault();
      const tpl = (document.getElementById('clone-template') as HTMLInputElement).value;
      const count = Math.max(1, Math.min(100, parseInt((document.getElementById('clone-count') as HTMLInputElement).value, 10) || 1));
      const start = Math.max(0, parseInt((document.getElementById('clone-start') as HTMLInputElement).value, 10) || 0);
      const size = (document.getElementById('clone-size') as HTMLSelectElement).value as ConcreteMiniSize;
      const icon = (document.getElementById('clone-icon') as HTMLSelectElement).value as IconId;
      const color = (document.getElementById('clone-color') as HTMLInputElement).value;
      const replace = (document.getElementById('clone-replace') as HTMLInputElement).checked;

      const labels = this.expandCloneLabels(tpl, count, start);
      const added: TrackerItem[] = labels.map((label) => ({
        id: `item-${Math.random().toString(36).slice(2, 9)}`,
        label,
        icon,
        size,
        color,
      }));

      const srcIdx = this.cloneSourceId
        ? this.items.findIndex((i) => i.id === this.cloneSourceId)
        : -1;

      if (srcIdx >= 0 && replace) {
        this.checkedIds.delete(this.items[srcIdx].id);
        this.items.splice(srcIdx, 1, ...added);
      } else if (srcIdx >= 0) {
        this.items.splice(srcIdx + 1, 0, ...added);
      } else {
        this.items.push(...added);
      }
      this.selectedId = added[0].id;
      cloneDlg.close();
      this.renderItemsList();
      this.scheduleRebuild(true);
      this.showToast(`Added ${added.length} item${added.length === 1 ? '' : 's'}`);
    });

    // Item list delegation
    const listEl = document.getElementById('items-list')!;
    listEl.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      const row = target.closest<HTMLElement>('.item-row');
      if (!row) return;
      const id = row.dataset.id!;
      if (target.classList.contains('item-check')) {
        if ((target as HTMLInputElement).checked) {
          this.checkedIds.add(id);
        } else {
          this.checkedIds.delete(id);
        }
        row.classList.toggle('checked', this.checkedIds.has(id));
        this.syncSelectionBar();
        return;
      }
      if (target.closest('.item-del')) {
        this.items = this.items.filter((i) => i.id !== id);
        this.checkedIds.delete(id);
        if (this.selectedId === id) this.selectedId = this.items[0]?.id ?? '';
        this.renderItemsList();
        this.scheduleRebuild(false);
        return;
      }
      if (target.closest('.item-clone')) {
        this.selectedId = id;
        this.openBulkAddDialog(id);
        return;
      }
      if (this.selectedId !== id) {
        this.selectedId = id;
        listEl.querySelectorAll('.item-row').forEach((r) => {
          r.classList.toggle('selected', (r as HTMLElement).dataset.id === id);
        });
        this.scheduleRebuild(false);
      }
    });

    listEl.addEventListener('input', (e) => {
      const target = e.target as HTMLInputElement;
      const row = target.closest<HTMLElement>('.item-row');
      if (!row) return;
      const id = row.dataset.id!;
      const item = this.items.find((i) => i.id === id);
      if (!item) return;

      if (target.classList.contains('item-label')) {
        item.label = target.value;
        this.selectedId = id;
        this.scheduleRebuild(false);
      } else if (target.classList.contains('item-color')) {
        item.color = target.value;
        this.selectedId = id;
        this.scheduleRebuild(false);
      }
    });

    listEl.addEventListener('change', (e) => {
      const target = e.target as HTMLSelectElement;
      if (target.tagName !== 'SELECT') return;
      const row = target.closest<HTMLElement>('.item-row');
      if (!row) return;
      const id = row.dataset.id!;
      const item = this.items.find((i) => i.id === id);
      if (!item) return;

      if (target.classList.contains('item-icon-select')) {
        item.icon = target.value as IconId;
        const preview = row.querySelector('.item-icon-preview');
        if (preview) preview.innerHTML = iconSvgMarkup(item.icon);
        this.selectedId = id;
        this.scheduleRebuild(false);
      } else if (target.classList.contains('item-size-select')) {
        item.size = target.value as ConcreteMiniSize;
        this.selectedId = id;
        this.scheduleRebuild(true);
      }
    });

    // Piece & print options
    document.getElementById('opt-scope')!.addEventListener('change', (e) => {
      this.config.scope = (e.target as HTMLSelectElement).value as StudioConfig['scope'];
      this.updatePoseToggleVisibility();
      this.scheduleRebuild(true);
    });
    document.getElementById('opt-clip-style')!.addEventListener('change', (e) => {
      this.config.clip.printStyle = (e.target as HTMLSelectElement).value as StudioConfig['clip']['printStyle'];
      this.scheduleRebuild(true);
    });
    document.getElementById('opt-clip-colors')!.addEventListener('change', (e) => {
      this.config.clip.colorMode = (e.target as HTMLSelectElement).value as StudioConfig['clip']['colorMode'];
      this.syncColorInputs();
      this.scheduleRebuild(false);
    });
    document.getElementById('opt-clip-layout')!.addEventListener('change', (e) => {
      this.config.clip.layoutMode = (e.target as HTMLSelectElement).value as StudioConfig['clip']['layoutMode'];
      this.scheduleRebuild(false);
    });
    document.getElementById('opt-ironing')!.addEventListener('change', (e) => {
      this.config.finish.ironingMode = (e.target as HTMLSelectElement).value as StudioConfig['finish']['ironingMode'];
    });
    document.getElementById('opt-crisp-walls')!.addEventListener('change', (e) => {
      this.config.finish.crispTextWalls = (e.target as HTMLInputElement).checked;
    });

    // Color pickers
    (['body', 'text', 'inset'] as const).forEach((k) => {
      document.getElementById(`color-${k}`)!.addEventListener('input', (e) => {
        this.config.colors[k] = (e.target as HTMLInputElement).value;
        this.syncColorInputs();
        this.viewer.updateColors(this.config.colors);
      });
    });

    // Mini preset
    document.getElementById('opt-mini-preset')!.addEventListener('change', (e) => {
      const val = (e.target as HTMLSelectElement).value as StudioConfig['miniPreset'];
      this.config.miniPreset = val;
      if (val !== 'custom') {
        const p = MINI_PRESETS[val];
        this.config.ring.outerDiameter = p.outerDiameter;
        this.config.ring.ringWall = p.ringWall;
        this.config.ring.topGap = p.topGap;
        this.config.ring.braceWidth = p.braceWidth;
        this.config.ring.braceSplitGap = p.braceSplitGap;
        this.config.ring.tabProtrusion = p.tabProtrusion;
        this.config.ring.fontSize = p.fontSize;
        // Clear per-item overrides so all items adopt the newly selected global preset
        this.items = this.items.map((it) => ({ ...it, size: undefined }));
        this.syncInputsFromConfig();
        this.renderItemsList();
      }
      this.scheduleRebuild(true);
    });

    // Numeric ring bindings
    const bindNum = (id: string, apply: (v: number) => void, refit = false) => {
      document.getElementById(id)!.addEventListener('input', (e) => {
        const v = parseFloat((e.target as HTMLInputElement).value);
        if (Number.isFinite(v)) {
          apply(v);
          this.scheduleRebuild(refit);
        }
      });
    };

    bindNum('ring-od', (v) => {
      this.config.ring.outerDiameter = v;
      this.config.miniPreset = 'custom';
      (document.getElementById('opt-mini-preset') as HTMLSelectElement).value = 'custom';
    }, true);
    bindNum('ring-wall', (v) => (this.config.ring.ringWall = v));
    bindNum('ring-h', (v) => (this.config.ring.ringHeight = v));
    bindNum('ring-text-h', (v) => (this.config.ring.textHeight = v));
    bindNum('ring-brace-h', (v) => (this.config.ring.braceHeight = v));
    bindNum('ring-tab-ext', (v) => (this.config.ring.tabProtrusion = v));
    bindNum('ring-font', (v) => (this.config.ring.fontSize = v));
    bindNum('ring-top-gap', (v) => (this.config.ring.topGap = v));

    document.getElementById('ring-flush-text')!.addEventListener('change', (e) => {
      this.config.ring.flushText = (e.target as HTMLInputElement).checked;
      this.scheduleRebuild(false);
    });

    // DM Screen Thickness (prominent control + quick presets, synced with #clip-gap)
    const applyScreenThickness = (v: number) => {
      const clamped = Math.max(1.5, Math.min(15.0, v));
      this.config.clip.clipGap = Math.round(clamped * 10) / 10;
      this.syncScreenThicknessInputs();
      this.scheduleRebuild(false);
    };
    document.getElementById('opt-screen-thickness')!.addEventListener('input', (e) => {
      const v = parseFloat((e.target as HTMLInputElement).value);
      if (Number.isFinite(v)) applyScreenThickness(v);
    });
    document.querySelectorAll<HTMLButtonElement>('.thick-preset').forEach((btn) => {
      btn.addEventListener('click', () => {
        const v = parseFloat(btn.dataset.thickness ?? '');
        if (Number.isFinite(v)) applyScreenThickness(v);
      });
    });

    // Numeric clip bindings
    bindNum('clip-w', (v) => (this.config.clip.clipWidth = v));
    bindNum('clip-t', (v) => (this.config.clip.legThickness = v));
    bindNum('clip-gap', (v) => {
      this.config.clip.clipGap = v;
      this.syncScreenThicknessInputs();
    });
    bindNum('clip-back-l', (v) => (this.config.clip.backLegLength = v));
    bindNum('clip-front-l', (v) => (this.config.clip.frontLegLength = v));
    bindNum('clip-tol', (v) => (this.config.clip.fitTolerance = v));
    bindNum('clip-recess', (v) => (this.config.clip.recessDepth = v));
    bindNum('clip-proud', (v) => (this.config.clip.textProud = v));
    bindNum('fin-iron-speed', (v) => (this.config.finish.ironingSpeed = v));
    bindNum('fin-iron-flow', (v) => (this.config.finish.ironingFlow = v));
    bindNum('fin-iron-spacing', (v) => (this.config.finish.ironingSpacing = v));

    document.getElementById('clip-front-auto')!.addEventListener('change', (e) => {
      this.config.clip.frontLegLengthAuto = (e.target as HTMLInputElement).checked;
      (document.getElementById('clip-front-l') as HTMLInputElement).disabled =
        this.config.clip.frontLegLengthAuto;
      this.scheduleRebuild(false);
    });

    // Build plate preset
    document.getElementById('opt-plate')!.addEventListener('change', (e) => {
      const val = (e.target as HTMLSelectElement).value as StudioConfig['plate']['preset'];
      this.config.plate.preset = val;
      if (val === 'a1-mini-180') {
        this.config.plate.width = 180;
        this.config.plate.depth = 180;
      } else {
        this.config.plate.width = 256;
        this.config.plate.depth = 256;
      }
      this.scheduleRebuild(this.viewMode === 'plate');
    });

    document.getElementById('btn-reset-defaults')!.addEventListener('click', () => {
      const colors = { ...this.config.colors };
      this.config = createDefaultConfig();
      this.config.colors = colors;
      this.syncInputsFromConfig();
      this.scheduleRebuild(true);
      this.showToast('Reset to verified scan measurements');
    });

    // View mode toggle
    document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.viewMode = btn.dataset.view as ViewMode;
        document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((b) =>
          b.classList.toggle('active', b === btn)
        );
        this.updatePoseToggleVisibility();
        this.rebuildPreview(true);
      });
    });

    // Clip pose toggle
    document.querySelectorAll<HTMLButtonElement>('[data-pose]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.clipPose = btn.dataset.pose as ClipPose;
        document.querySelectorAll<HTMLButtonElement>('[data-pose]').forEach((b) =>
          b.classList.toggle('active', b === btn)
        );
        this.rebuildPreview(true);
      });
    });

    document.getElementById('btn-copy-link')!.addEventListener('click', async () => {
      const shareUrl = buildShareUrl(
        window.location.href,
        this.config,
        this.items,
        this.viewMode,
        this.clipPose
      );
      try {
        await navigator.clipboard.writeText(shareUrl);
        this.showToast('Copied shareable URL!');
      } catch {
        window.prompt('Copy this shareable URL:', shareUrl);
      }
    });

    document.getElementById('btn-roll-dice')!.addEventListener('click', () => {
      this.viewer.rollDice();
    });

    document.getElementById('btn-reset-cam')!.addEventListener('click', () => {
      this.viewer.fitCameraToContent(this.viewMode === 'plate');
    });

    // Exports
    document.getElementById('btn-export-single')!.addEventListener('click', () => this.exportSingle3MF());
    document.getElementById('btn-export-batch')!.addEventListener('click', () => this.exportBatch3MF());
    document.getElementById('btn-export-stl')!.addEventListener('click', () => this.exportSingleSTL());
  }

  private scheduleRebuild(refit: boolean) {
    if (this.rebuildTimer) window.clearTimeout(this.rebuildTimer);
    this.rebuildTimer = window.setTimeout(() => {
      this.rebuildPreview(refit);
    }, 90);
  }

  private isAccessoryScope(scope = this.config.scope): boolean {
    return (
      scope === 'jig' ||
      scope === 'storage-tray' ||
      scope === 'storage-lid' ||
      scope === 'storage-set'
    );
  }

  private accessoryLabel(scope = this.config.scope): string {
    if (scope === 'jig') return 'Gluing Jig (10×)';
    if (scope === 'storage-tray') return 'Storage Tray (10 Pairs)';
    if (scope === 'storage-lid') return 'Storage Lid (10 Pairs)';
    if (scope === 'storage-set') return 'Storage Tray + Lid (10 Pairs)';
    return '';
  }

  private generateAccessoryObjects(): GeneratedObject[] {
    const scope = this.config.scope;
    const out: GeneratedObject[] = [];
    if (scope === 'jig') {
      out.push(generateClipGluingJig(this.config.clip, 10));
    } else if (scope === 'storage-tray') {
      out.push(generateStorageTray(this.config.clip, this.config.ring, 5, 2));
    } else if (scope === 'storage-lid') {
      out.push(generateStorageLid(this.config.clip, this.config.ring, 5, 2));
    } else if (scope === 'storage-set') {
      out.push(
        generateStorageTray(this.config.clip, this.config.ring, 5, 2),
        generateStorageLid(this.config.clip, this.config.ring, 5, 2)
      );
    }
    for (const obj of out) {
      for (const part of obj.parts) {
        part.colorHex = this.config.colors.body;
      }
    }
    return out;
  }

  private generateForItems(items: TrackerItem[]): GeneratedObject[] {
    if (!this.font) return [];
    const out: GeneratedObject[] = [];
    const scope = this.config.scope;

    if (this.isAccessoryScope(scope)) {
      return this.generateAccessoryObjects();
    }

    for (const item of items) {
      const bodyHex = item.color ?? this.config.colors.body;
      const stampColors = (obj: GeneratedObject) => {
        for (const part of obj.parts) {
          part.colorHex =
            part.role === 'text'
              ? this.config.colors.text
              : part.role === 'inset'
                ? this.config.colors.inset
                : bodyHex;
        }
        return obj;
      };
      if (scope === 'bridges') {
        out.push(
          stampColors(
            generateClipBridge(
              this.config.clip,
              `clip-bridge-${item.id}`,
              `Divider ${item.label || item.id}`
            )
          )
        );
      }
      if (scope === 'both' || scope === 'rings') {
        const ringParams = resolveRingParamsForItem(item, this.config);
        const effSize =
          item.size ?? (this.config.miniPreset !== 'custom' ? this.config.miniPreset : undefined);
        out.push(stampColors(generateMiniRing(item, ringParams, this.font, effSize)));
      }
      if (scope === 'both' || scope === 'clips') {
        out.push(...generateDmClip(item, this.config.clip, this.font).map(stampColors));
      }
    }
    return out;
  }

  private pickCinematicItems(limit = 10): TrackerItem[] {
    if (this.items.length <= limit) return this.items;
    const selected = this.items.find((i) => i.id === this.selectedId);
    const slice = this.items.slice(0, limit);
    if (selected && !slice.some((i) => i.id === selected.id)) {
      slice[slice.length - 1] = selected;
    }
    return slice;
  }

  private rebuildPreview(refit: boolean) {
    if (!this.font) return;
    try {
      const selected = this.items.find((i) => i.id === this.selectedId) ?? this.items[0];
      const isAcc = this.isAccessoryScope();
      if (!selected && !isAcc && this.viewMode !== 'cinematic') {
        this.viewer.showSingle([], this.clipPose, this.config.clip.clipGap, this.config.clip.legThickness, false);
        this.updateHud([], 0);
        return;
      }

      if (this.viewMode === 'cinematic') {
        const showcaseItems = this.pickCinematicItems(10);
        const entries: CinematicEntry[] = [];
        const allGenerated: GeneratedObject[] = [];
        const showcaseObjs = isAcc ? this.generateAccessoryObjects() : undefined;
        if (showcaseObjs) allGenerated.push(...showcaseObjs);

        // Always render clips on the DM screen and rings on the board in cinematic view
        const showRings = this.config.scope === 'both' || this.config.scope === 'rings';
        const showClips =
          this.config.scope === 'both' ||
          this.config.scope === 'clips' ||
          this.config.scope === 'bridges' ||
          isAcc;

        for (const item of showcaseItems) {
          const bodyHex = item.color ?? this.config.colors.body;
          const stamp = (obj: GeneratedObject) => {
            for (const part of obj.parts) {
              part.colorHex =
                part.role === 'text'
                  ? this.config.colors.text
                  : part.role === 'inset'
                    ? this.config.colors.inset
                    : bodyHex;
            }
            return obj;
          };
          let ring: GeneratedObject | undefined;
          if (showRings) {
            const ringParams = resolveRingParamsForItem(item, this.config);
            const effSize =
              item.size ?? (this.config.miniPreset !== 'custom' ? this.config.miniPreset : undefined);
            ring = stamp(generateMiniRing(item, ringParams, this.font, effSize));
            allGenerated.push(ring);
          }
          const clipObjs = showClips
            ? generateDmClip(item, this.config.clip, this.font).map(stamp)
            : [];
          allGenerated.push(...clipObjs);
          entries.push({ item, ring, clipObjs });
        }

        this.viewer.showCinematic(
          entries,
          this.config.clip,
          this.config.ring.braceHeight,
          refit,
          showcaseObjs
        );
        const label = isAcc
          ? `Tabletop · ${this.accessoryLabel()}`
          : `Tabletop (${showcaseItems.length}/${this.items.length} shown)`;
        this.updateHud(allGenerated, 1, label);
      } else if (this.viewMode === 'single') {
        const objs = this.generateForItems(selected ? [selected] : []);
        this.viewer.showSingle(
          objs,
          this.clipPose,
          this.config.clip.clipGap,
          this.config.clip.legThickness,
          refit
        );
        this.updateHud(objs, 1, isAcc ? this.accessoryLabel() : selected!.label);
      } else {
        const allObjs = this.generateForItems(this.items);
        const plates = layoutOnPlates(allObjs, this.config.plate);
        const flat = plates.flatMap((p) => p.objects);
        this.viewer.showPlate(flat, this.config.plate, refit);
        this.updateHud(
          flat,
          plates.length,
          isAcc ? this.accessoryLabel() : `${this.items.length} items`
        );
      }
    } catch (err) {
      console.error('Preview rebuild failed:', err);
      this.showToast(`Preview error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private updateHud(objs: GeneratedObject[], plateCount: number, label = '—') {
    document.getElementById('stat-item')!.textContent = label || '—';

    const bad = objs.flatMap((o) => o.parts).filter((p) => p.manifoldStatus !== 'NoError');
    const manEl = document.getElementById('stat-manifold')!;
    if (objs.length === 0) {
      manEl.textContent = 'Empty';
      manEl.className = 'stat-pill';
    } else if (bad.length === 0) {
      manEl.textContent = `Manifold OK (${objs.length} parts)`;
      manEl.className = 'stat-pill ok';
    } else {
      manEl.textContent = `Warning: ${bad.length} non-manifold`;
      manEl.className = 'stat-pill warn';
    }

    const ring = objs.find((o) => o.kind === 'ring');
    const dimsEl = document.getElementById('stat-dims')!;
    if (ring) {
      const w = (ring.bounds.max[0] - ring.bounds.min[0]).toFixed(1);
      const d = (ring.bounds.max[1] - ring.bounds.min[1]).toFixed(1);
      const h = (ring.bounds.max[2] - ring.bounds.min[2]).toFixed(1);
      dimsEl.textContent = `Ring: ${w}×${d}×${h} mm`;
    } else if (objs[0]) {
      const o = objs[0];
      const w = (o.bounds.max[0] - o.bounds.min[0]).toFixed(1);
      const d = (o.bounds.max[1] - o.bounds.min[1]).toFixed(1);
      const h = (o.bounds.max[2] - o.bounds.min[2]).toFixed(1);
      dimsEl.textContent = `${w}×${d}×${h} mm`;
    } else {
      dimsEl.textContent = '—';
    }

    document.getElementById('stat-plates')!.textContent =
      plateCount > 0 ? `${plateCount} plate${plateCount === 1 ? '' : 's'}` : '0 plates';

    // Estimate AMS color swaps per 0.2mm layer height
    const extrudersUsed = new Set(objs.flatMap((o) => o.parts.map((p) => p.extruder)));
    const layers =
      this.config.clip.printStyle === 'two-part-flat'
        ? this.config.clip.colorMode === 'three-color'
          ? 6
          : 4
        : Math.ceil(this.config.clip.clipWidth / 0.2);
    const swapTxt =
      extrudersUsed.size <= 1
        ? '1 color (0 swaps)'
        : `${extrudersUsed.size} AMS colors · ~${Math.min(layers, this.config.scope === 'rings' ? 5 : layers)} swap layers`;
    document.getElementById('stat-swaps')!.textContent = swapTxt;
  }

  private resolveColorName(hex: string): string {
    const clean = hex.trim().toLowerCase();
    const swatch = BAMBU_SWATCHES.find((s) => s.hex.toLowerCase() === clean);
    if (swatch) return swatch.name.toLowerCase();

    const m = clean.replace(/^#/, '').match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/);
    if (!m) return 'custom';
    const r = parseInt(m[1], 16);
    const g = parseInt(m[2], 16);
    const b = parseInt(m[3], 16);

    const palette: [string, number, number, number][] = [
      ['red', 217, 38, 38],
      ['orange', 230, 110, 36],
      ['yellow', 235, 200, 40],
      ['gold', 200, 161, 90],
      ['green', 44, 140, 86],
      ['teal', 32, 160, 155],
      ['blue', 40, 120, 181],
      ['navy', 29, 43, 79],
      ['purple', 110, 71, 158],
      ['pink', 225, 110, 165],
      ['brown', 120, 75, 45],
      ['tan', 203, 178, 152],
      ['white', 244, 244, 241],
      ['gray', 130, 134, 140],
      ['black', 31, 32, 34],
    ];

    let bestName = 'custom';
    let bestDist = Infinity;
    for (const [name, pr, pg, pb] of palette) {
      const d = (r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2;
      if (d < bestDist) {
        bestDist = d;
        bestName = name;
      }
    }
    return bestName;
  }

  private buildExportFilename(items: TrackerItem[], ext: '3mf' | 'stl'): string {
    const slug = (s: string) =>
      s
        .trim()
        .replace(/[^a-zA-Z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'item';

    if (this.config.scope === 'jig') {
      return `DND-initiative-clip-gluing-jig-10x-${this.resolveColorName(this.config.colors.body)}.${ext}`;
    }
    if (this.config.scope === 'storage-tray') {
      return `DND-initiative-storage-tray-10x-${this.resolveColorName(this.config.colors.body)}.${ext}`;
    }
    if (this.config.scope === 'storage-lid') {
      return `DND-initiative-storage-lid-10x-${this.resolveColorName(this.config.colors.body)}.${ext}`;
    }
    if (this.config.scope === 'storage-set') {
      return `DND-initiative-storage-set-10x-${this.resolveColorName(this.config.colors.body)}.${ext}`;
    }

    const typePart =
      this.config.scope === 'rings'
        ? items.length > 1
          ? 'rings'
          : 'ring'
        : this.config.scope === 'clips'
          ? items.length > 1
            ? 'clips'
            : 'clip'
          : this.config.scope === 'bridges'
            ? items.length > 1
              ? 'bridges'
              : 'bridge'
            : 'ring-clip';

    const labelPart =
      items.length <= 1
        ? slug(items[0]?.label ?? 'item')
        : (() => {
            const first = slug(items[0].label);
            const last = slug(items[items.length - 1].label);
            return first === last ? first : `${first}-to-${last}`;
          })();

    const sizes = new Set(
      items.map((it) => it.size ?? (this.config.miniPreset !== 'custom' ? this.config.miniPreset : 'medium'))
    );
    const sizePart =
      this.config.scope === 'clips' || this.config.scope === 'bridges'
        ? ''
        : sizes.size === 1
          ? [...sizes][0] === 'medium'
            ? ''
            : `${[...sizes][0]}-`
          : 'mixed-';

    const distinctColors = new Set(
      items.map((it) => (it.color ?? this.config.colors.body).trim().toLowerCase())
    );
    const colorPart =
      distinctColors.size === 1
        ? this.resolveColorName([...distinctColors][0])
        : 'multicolor';
    return `DND-initiative-${typePart}-${sizePart}${labelPart}-${colorPart}.${ext}`;
  }

  private async exportSingle3MF() {
    const selected = this.items.find((i) => i.id === this.selectedId) ?? this.items[0];
    const isAcc = this.isAccessoryScope();
    if ((!selected && !isAcc) || !this.font) return;
    const btn = document.getElementById('btn-export-single') as HTMLButtonElement;
    btn.disabled = true;
    try {
      const targetItems = selected ? [selected] : [];
      const objs = this.generateForItems(targetItems);
      const plates = layoutOnPlates(objs, this.config.plate);
      const packed = plates.flatMap((p) => p.objects);
      const bytes = await exportBambu3MF(
        packed,
        this.config.colors,
        this.config.plate,
        isAcc ? `D&D ${this.accessoryLabel()}` : `D&D Tracker ${selected!.label}`,
        this.config.finish
      );
      const fname = this.buildExportFilename(targetItems, '3mf');
      triggerDownload(bytes, fname, 'model/3mf');
      this.showToast(`Exported ${fname}`);
    } finally {
      btn.disabled = false;
    }
  }

  private async exportBatch3MF() {
    const isAcc = this.isAccessoryScope();
    if ((this.items.length === 0 && !isAcc) || !this.font) return;
    const btn = document.getElementById('btn-export-batch') as HTMLButtonElement;
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Generating…';
    // Let UI paint progress label
    await new Promise((r) => setTimeout(r, 20));
    try {
      const allObjs = this.generateForItems(this.items);
      const plates = layoutOnPlates(allObjs, this.config.plate);
      const packed = plates.flatMap((p) => p.objects);
      const bytes = await exportBambu3MF(
        packed,
        this.config.colors,
        this.config.plate,
        isAcc
          ? `D&D ${this.accessoryLabel()}`
          : `D&D Trackers (${this.items.length} items)`,
        this.config.finish
      );
      const fname = this.buildExportFilename(this.items, '3mf');
      triggerDownload(bytes, fname, 'model/3mf');
      this.showToast(`Exported ${fname} (${plates.length} plate${plates.length === 1 ? '' : 's'})`);
    } catch (err) {
      console.error(err);
      this.showToast(`Export failed: ${String(err)}`);
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  }

  private exportSingleSTL() {
    const selected = this.items.find((i) => i.id === this.selectedId) ?? this.items[0];
    const isAcc = this.isAccessoryScope();
    if ((!selected && !isAcc) || !this.font) return;
    const targetItems = selected ? [selected] : [];
    const objs = this.generateForItems(targetItems);
    const plates = layoutOnPlates(objs, this.config.plate);
    const packed = plates.flatMap((p) => p.objects);
    const bytes = exportBinarySTL(packed);
    const fname = this.buildExportFilename(targetItems, 'stl');
    triggerDownload(bytes, fname, 'model/stl');
    this.showToast(`Exported ${fname}`);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new StudioApp();
});
