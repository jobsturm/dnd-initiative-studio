# D&D Initiative Studio

A zero-idle-resource, 100% browser-side parametric 3D CAD studio and **Bambu Studio AMS `.3mf`** generator for D&D miniature base rings and matching DM screen initiative clips.

Powered by [`manifold-3d`](https://github.com/elalish/manifold) (WASM watertight CSG), `opentype.js` (vector text outlines), `three` (interactive Z-up 3D preview), and `jszip` (in-browser multi-part `.3mf` packaging).

## What It Generates

- **Miniature Base Rings**
  - Calibrated defaults: `27.7 mm` OD (`1.6 mm` wall, Medium 25 mm / 1" base), `3.0 mm` ring height + `1.0 mm` raised text (`4.0 mm` total, or flush inlay toggle), `1.0 mm` bottom holder braces, `4.2 mm` top gap.
  - Presets for Medium (25 mm), Large (50 mm), Huge (75 mm), and Gargantuan (100 mm) bases.
  - Free-form text (numbers, letters, or names) always wraps cleanly around the bottom arc with an auto-extending curved notch.
- **DM Screen Initiative Clips**
  - Calibrated defaults: `20.5 mm` wide, `4.2 mm` legs, `6.4 mm` DM screen gap, `25.0 mm` DM-side leg, auto-extending player-side leg (`40.5–72 mm`).
  - **2-Part Flat + Snap Bridge (default):** Prints Front Plate, Back Plate, and `8.6 mm` spacer bridge flat on the build plate (textured PEI on both faces, minimal AMS swaps, no supports).
  - **1-Piece U-Clip toggle:** Single-piece print lying on its side (no assembly).
  - **2-Color** (frame + text/icon) and **3-Color** (frame + inset panel + text/icon) modes.
  - **8 vector icons:** Skull, Person, Friends, Shield, Lair (castle battlement), Crown (boss), Star (effect/hazard), and None.
- **Bambu Studio AMS `.3mf` Export**
  - Multi-part assemblies with explicit `AMS 1 / 2 / 3` extruder assignments (`Ring/Frame = 1`, `Text/Icon = 2`, `Inset = 3`).
  - Intentionally omits `project_settings.config` so opening the file keeps your own printer, plate, and filament profiles intact.
  - Includes single-color binary `.stl` export as a fallback.

## URL Parameters (Agent / Share Links)

You can pre-populate the entire items list and export settings via query params (or click **Copy Link** in the toolbar):

- Repeatable `item=LABEL|size|icon|color|xCOUNT@START` (modifiers are order-independent; `LABEL` supports `${n}` and ranges like `10-30` or `A-F`)
- Comma shorthand `items=...` or structured JSON `itemsJson=[...]`
- Global overrides: `scope`, `size`, `icon`, `color`, `textColor`, `insetColor`, `clipStyle`, `clipColors`, `clipLayout`, `ironing`, `crispWalls`, `flushText`, `plate`, `view`, `pose`, `select`

## Development

```bash
npm install
npm run dev
```

## Build & Verify

```bash
npm run build   # Type-checks and builds static bundle into dist/
npm run verify  # Runs headless Manifold assertions + Bambu Studio CLI import check
```

## Deploy

Hosted live at [https://initiative-rings.jms.dev](https://initiative-rings.jms.dev) via GitHub Pages.

Pushes to `main` automatically build `dist/` and publish through [`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml) (custom domain configured via `public/CNAME`).

To deploy the static bundle elsewhere via `rsync`:

```bash
DEPLOY_TARGET=user@host:/path/to/webroot/ DEPLOY_URL=https://example.com ./deploy.sh
```

## Font & Model Licenses

- The bundled label font (`public/fonts/label-bold.ttf`) is **Nunito ExtraBold**, licensed under the SIL Open Font License 1.1. See [`public/fonts/OFL.txt`](public/fonts/OFL.txt).
- The 6 preview miniature STLs in `public/models/minis/` are free D&D miniatures by **Miguel Zavala (mz4250)** under Creative Commons Attribution (`CC-BY`). See [`public/models/minis/ATTRIBUTION.md`](public/models/minis/ATTRIBUTION.md).
