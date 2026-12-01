// Prueba de humo en navegador: abre index.html, carga los CSV de ejemplo, recorre todas las
// solapas y verifica que no haya errores y que los KPIs coincidan con lo calculado a mano.
//
// Uso:  npm run test:e2e   (las librerías están en vendor/: no requiere internet)
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ROOT } from '../helpers/cargar-modulos.mjs';

const CSV = ['data/ejemplo/encuestas_ejemplo.csv', 'data/ejemplo/detalle_tipologias_ejemplo.csv'].map(f => path.join(ROOT, f));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
const errores = [];
page.on('pageerror', e => errores.push(e.message));
page.on('console', msg => { if (msg.type() === 'error') errores.push(msg.text()); });
// Bloquea cualquier pedido a internet: el tablero debe funcionar solo con archivos locales
await page.route(/^https?:\/\//, route => { errores.push('pedido externo: ' + route.request().url()); route.abort(); });

try {
  await page.goto('file://' + path.join(ROOT, 'index.html'));
  // Pantalla de inicio: elegir el área
  await page.click('[data-elegir="postventa"]');
  await page.setInputFiles('#fileInput', CSV);
  await page.waitForFunction('surveyData.length === 60 && originalData.length === 33');

  // Resumen (primera solapa)
  const kpis = await page.locator('#statsGrid').innerText();
  for (const esperado of [/Encuestas generadas\s+60/i, /44\s+Completada\s+73%/i, /LVS ⭐\s+4\.23/i, /Puntuación 4\s+4\b/i, /% Reclamos \(≠5\)\s+36%\s+16 de 44 completadas/i])
    assert.match(kpis, esperado);

  // Todas las solapas visibles del área tienen contenido
  const solapas = await page.$$eval('.tab-btn', bs => bs.filter(b => b.offsetParent).map(b => b.dataset.tab));
  assert.ok(solapas.length >= 9, 'deben verse las solapas de Postventa');
  for (const n of solapas) {
    await page.click(`.tab-btn[data-tab="${n}"]`);
    await page.waitForTimeout(200);
    const texto = await page.locator('#tab' + n).innerText();
    assert.ok(texto.trim().length > 0, `la solapa ${n} quedó vacía`);
  }

  // Filtro por taller (se aplica al elegir)
  await page.evaluate(() => {
    const s = document.getElementById('tallerFilter');
    [...s.options].forEach(o => { o.selected = o.value === 'TALLER VW CENTRO'; });
    s.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.waitForTimeout(300);
  const filtradas = await page.evaluate('filteredSurvey().length');
  assert.ok(filtradas > 0 && filtradas < 60, 'el filtro de taller debe reducir las encuestas');

  // Coaching ordenado por LVS ascendente
  await page.click('.tab-btn[data-tab="7"]');
  await page.waitForTimeout(300);
  const lvs = await page.$$eval('#coachingTable tbody tr td:nth-child(2) strong', els => els.map(e => parseFloat(e.textContent)));
  assert.deepEqual(lvs, [...lvs].sort((a, b) => a - b), 'coaching debe ordenarse por LVS ascendente');

  assert.deepEqual(errores, [], 'no debe haber errores en consola');
  console.log(`✓ Prueba de humo OK: ${solapas.length} solapas, KPIs correctos, filtro de taller y orden por LVS verificados`);
} finally {
  await browser.close();
}
