import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('Kry Tex promo button is available on sign-in and main headers', async () => {
  const app = await read('../src/app.js');
  assert.match(app, /const PROMO_CODE = 'KryTex-6514'/);
  assert.match(app, /const PROMO_GEMS = 300/);
  assert.match(app, /function promoButton\(\)/);
  assert.match(app, /promoButton\(\),\s*el\('p', \{ class: 'auth-footer'/);
  assert.match(app, /function renderPromoDialog\(\)/);
  assert.ok((app.match(/promoButton\(\)/g) || []).length >= 3);
});

test('promo dialog copies the code and opens the Gems Shop natively', async () => {
  const app = await read('../src/app.js');
  assert.match(app, /async function copyPromoCode\(\)/);
  assert.match(app, /navigator\.clipboard\?\.writeText\(PROMO_CODE\)/);
  assert.match(app, /await invoke\('open_gems_shop'\)/);
  assert.match(app, /label: 'Copy code'/);
  assert.match(app, /label: 'Open Gems Shop'/);
});

test('Tauri exposes a fixed safe Gems Shop URL command', async () => {
  const rust = await read('../src-tauri/src/main.rs');
  assert.match(rust, /const GEMS_SHOP_URL: &str = "https:\/\/kyzerhadoc\.netlify\.app\/shop\.html"/);
  assert.match(rust, /fn open_gems_shop\(\) -> Result<\(\), String>/);
  assert.match(rust, /generate_handler!\[open_gems_shop\]/);
});

test('frontend and Tauri package versions stay aligned', async () => {
  const pkg = JSON.parse(await read('../package.json'));
  const conf = JSON.parse(await read('../src-tauri/tauri.conf.json'));
  const cargo = await read('../src-tauri/Cargo.toml');
  assert.equal(pkg.version, '1.1.4');
  assert.equal(conf.version, pkg.version);
  assert.match(cargo, /version = "1\.1\.4"/);
  assert.equal(pkg.dependencies['@tauri-apps/api'], '2.13.0');
});
