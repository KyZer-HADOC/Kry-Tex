import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('Kry Tex promo button is available on sign-in and main headers', async () => {
  const app = await read('../src/app.js');
  assert.ok(app.includes("const PROMO_CODE = 'KryTex-6514'"));
  assert.ok(app.includes("const PROMO_GEMS = 300"));
  assert.ok(app.includes("function promoButton()"));
  assert.ok(app.includes("function promoInlineCard()"));
  assert.ok(app.includes("promo-inline-card"));
  assert.ok(app.includes("promo-inline-code"));
  assert.ok(app.includes("Copy code"));
  assert.ok(app.includes("Open Gems Shop"));
  assert.ok(app.includes("promoButton(),"));
  assert.ok(app.includes("function renderPromoDialog()"));
  assert.ok((app.match(/promoButton\(\)/g) || []).length >= 3);
});

test('promo dialog copies the code and opens the Gems Shop natively', async () => {
  const app = await read('../src/app.js');
  assert.ok(app.includes("async function copyPromoCode()"));
  assert.ok(app.includes("navigator.clipboard?.writeText"));
  assert.ok(app.includes("await navigator.clipboard.writeText(PROMO_CODE)"));
  assert.ok(app.includes("await invoke('open_gems_shop')"));
  assert.ok(app.includes("label: 'Copy code'"));
  assert.ok(app.includes("label: 'Open Gems Shop'"));
});

test('Tauri exposes a fixed safe Gems Shop URL command', async () => {
  const rust = await read('../src-tauri/src/main.rs');
  assert.ok(rust.includes('const GEMS_SHOP_URL: &str = "https://kyzerhadoc.netlify.app/shop.html"'));
  assert.ok(rust.includes("fn open_gems_shop() -> Result<(), String>"));
  assert.ok(rust.includes("generate_handler![open_gems_shop]"));
});

test('frontend and Tauri package versions stay aligned', async () => {
  const pkg = JSON.parse(await read('../package.json'));
  const conf = JSON.parse(await read('../src-tauri/tauri.conf.json'));
  const cargo = await read('../src-tauri/Cargo.toml');
  assert.equal(pkg.version, '1.1.5');
  assert.equal(conf.version, pkg.version);
  assert.ok(cargo.includes('version = "1.1.5"'));
  assert.equal(pkg.dependencies['@tauri-apps/api'], '2.13.0');
});

test('promo code is visibly restored on sign-in and Friends screens', async () => {
  const app = await read('../src/app.js');
  assert.ok(app.includes('status, guide, promoInlineCard(), username'));
  assert.ok(app.includes('    promoInlineCard(),'));
  assert.ok(app.includes('function renderPromoDialog()'));
});
