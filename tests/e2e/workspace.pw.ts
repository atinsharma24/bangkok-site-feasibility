import { expect, test, type Page } from '@playwright/test';

const fixture = '/tests/e2e/fixture.html';
const emptyContext = { type: 'FeatureCollection', features: [] };
const status = (page: Page) => page.getByTestId('compute-status');
const widthInput = (page: Page) => page.getByRole('spinbutton', { name: 'Scenario ROW width (m)' });
const mapWorkspace = (page: Page) => page.getByRole('region', { name: 'Map workspace' });
const mapView = (page: Page, name: string) => mapWorkspace(page).getByRole('button', { name, exact: true });
const currentResult = (page: Page) => page.getByRole('region', { name: 'Current feasibility result' });
const drawnArea = (page: Page) => page.locator('.site-facts').filter({ hasText: 'Drawn area' }).locator('strong').last();

async function emptyLocalContext(page: Page) {
  await page.route('**/data/*.geojson', (route) => route.fulfill({ json: emptyContext }));
}

async function drawAndEditParcel(page: Page) {
  await page.getByRole('button', { name: 'Draw parcel' }).click();
  await expect(status(page)).toHaveText('Editing parcel');
  await expect(currentResult(page)).toHaveCount(0);
  await expect(mapView(page, 'Concept')).toBeDisabled();
  const canvas = await page.getByTestId('map-canvas').boundingBox();
  if (!canvas) throw new Error('Map canvas has no bounds');
  const cx = canvas.x + canvas.width / 2;
  const cy = canvas.y + canvas.height / 2;
  const vertices = [[cx - 100, cy + 64], [cx + 80, cy + 64], [cx + 58, cy - 55], [cx - 68, cy - 57]] as const;
  for (const [x, y] of vertices) await page.mouse.click(x, y);
  await page.keyboard.press('Enter');
  await expect(page.getByText('User-drawn parcel & assumed ROW')).toBeVisible();
  await expect(status(page)).toHaveText('Scenario incomplete');
  await page.getByRole('button', { name: 'Pick frontage' }).click();
  await page.getByRole('button', { name: 'Select map frontage edge 2' }).click();
  await expect(page.getByLabel('Frontage edge')).toHaveValue('1');

  const area = drawnArea(page);
  await expect(area).toHaveText(/\d m²$/);
  const before = await area.innerText();
  await page.getByRole('button', { name: 'Edit vertices' }).click();
  await expect(page.getByText('Drag a vertex to move it.', { exact: false })).toBeVisible();
  const [x, y] = vertices[0];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 28, y + 22, { steps: 6 });
  await page.mouse.up();
  await page.getByRole('button', { name: 'Save vertices' }).click();
  await expect(area).not.toHaveText(before);
  await expect(page.getByLabel('Frontage edge')).toHaveValue('1');
}

test('draws and edits a parcel, selects map frontage, and renders results for the edited use and ROW', async ({ page }) => {
  await emptyLocalContext(page);
  await page.goto(fixture);
  await expect(page.getByText('TEST FIXTURE', { exact: false })).toBeVisible();
  await expect(mapWorkspace(page)).toHaveAttribute('data-map-ready', 'true');
  await expect(status(page)).toHaveText('Checked concept available');
  await expect(currentResult(page).getByText('1 of 2 intended candidates generated and independently checked')).toBeVisible();
  await expect(currentResult(page).getByText('Reasons for missing candidates are unknown.')).toBeVisible();
  await drawAndEditParcel(page);

  await page.getByText('Office', { exact: true }).click();
  await expect(page.getByRole('radio', { name: 'Office' })).toBeChecked();
  await widthInput(page).fill('12');
  await expect(page.getByText('720 m²', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Envelope', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Envelope height band' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Envelope height band' }).selectOption('0');
  await page.getByRole('button', { name: 'Concept', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Envelope height band' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Checks' }).click();
  await page.getByText('C-5 floor area ratio <= 10:1').click();
  await expect(page.getByRole('link', { name: /§22 FAR/ })).toBeVisible();
  await expect(page.getByText('Fails check', { exact: true })).toBeVisible();
});

test('keeps just the most recent queued edit and never displays the stale worker result', async ({ page }) => {
  await page.addInitScript(() => {
    const observed = document.createElement('div');
    observed.id = 'fixture-observer';
    observed.hidden = true;
    observed.dataset.requests = '[]';
    observed.dataset.gfa = '[]';
    document.addEventListener('DOMContentLoaded', () => {
      document.body.append(observed);
      new MutationObserver(() => {
        const metric = Array.from(document.querySelectorAll('.metrics dt'))
          .find((label) => label.textContent === 'Counted GFA')?.nextElementSibling?.textContent;
        const values: string[] = JSON.parse(observed.dataset.gfa!);
        if (metric && values.at(-1) !== metric) observed.dataset.gfa = JSON.stringify([...values, metric]);
      }).observe(document.getElementById('root')!, { subtree: true, childList: true, characterData: true });
    });
    window.addEventListener('fixture:request', (event) => {
      const value = (event as CustomEvent<{ width: number }>).detail.width;
      const widths: number[] = JSON.parse(observed.dataset.requests!);
      observed.dataset.requests = JSON.stringify([...widths, value]);
    });
  });
  await emptyLocalContext(page);
  await page.goto(fixture);
  const observed = page.locator('#fixture-observer');
  await expect(page.getByText('1,440 m²', { exact: true })).toBeVisible();
  await widthInput(page).fill('16');
  await expect(observed).toHaveAttribute('data-requests', '[34,16]');
  await widthInput(page).fill('9');
  await widthInput(page).fill('24');
  await expect(status(page)).toHaveText('Computing scenario');
  await expect(status(page)).toHaveAttribute('data-tone', 'pending');
  await expect(page.getByText('1,440 m²', { exact: true })).toHaveCount(0);
  await expect(page.getByText('1,080 m²', { exact: true })).toBeVisible();
  await expect(observed).toHaveAttribute('data-requests', '[34,16,24]');
  await expect(observed).toHaveAttribute('data-gfa', '["1,440 m²","1,080 m²"]');
});

test('surfaces local context failure and recovers independently of feasibility', async ({ page }) => {
  let healthy = false;
  await page.route('**/data/*.geojson', (route) => healthy
    ? route.fulfill({ json: emptyContext })
    : route.fulfill({ status: 404, body: 'Local file is missing' }));
  await page.goto(fixture);
  const alert = page.getByRole('alert').filter({ hasText: 'Local map context unavailable' });
  await expect(alert).toContainText('building.geojson, segment.geojson');
  await expect(status(page)).toHaveText('Checked concept available');
  healthy = true;
  await alert.getByRole('button', { name: 'Retry' }).click();
  await expect(alert).toHaveCount(0);
  await expect(page.getByText('Local context files are empty.')).toBeVisible();
});

test('reports invalid inputs, worker errors and a valid result with no checked concept', async ({ page }) => {
  await emptyLocalContext(page);
  await page.goto(fixture);
  await widthInput(page).fill('0');
  await expect(status(page)).toHaveText('Scenario incomplete');
  await expect(widthInput(page)).toHaveAttribute('aria-invalid', 'true');
  await widthInput(page).fill('7');
  await expect(status(page)).toHaveText('Invalid scenario');
  await expect(page.getByText('Synthetic invalid-alignment case from the test fixture.')).toBeVisible();
  await widthInput(page).fill('8');
  await expect(status(page)).toHaveText('Compute error');
  await expect(status(page)).toHaveAttribute('data-tone', 'error');
  await expect(page.getByRole('button', { name: 'Retry computation' })).toBeVisible();
  await widthInput(page).fill('6');
  await expect(status(page)).toHaveText('No checked concept');
  await expect(currentResult(page).getByText('0 of 2 intended candidates generated and independently checked')).toBeVisible();
  await expect(page.getByText('No checked concept found for this scenario.')).toBeVisible();
  await expect(currentResult(page).getByText('Feasibility remains undetermined.')).toBeVisible();
  await expect(mapWorkspace(page)).toHaveAttribute('data-map-ready', 'true');
  await expect(page.getByRole('button', { name: 'Envelope', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Concept', exact: true })).toBeDisabled();
});

test('uses the production entry without a fixture and fits requested desktop and mobile layouts', async ({ page }) => {
  await page.goto('/');
  await expect(status(page)).toHaveText('Checked concept available');
  await expect(page.getByText('TEST FIXTURE', { exact: false })).toHaveCount(0);
  await expect(page.getByText('Synthetic parcel & assumed ROW')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Illustrative parcel near 313 Silom Road' })).toBeVisible();
  await expect(page.getByLabel('Site mode')).toHaveCount(0);
  await expect(mapView(page, 'Concept')).toBeEnabled();
  await expect(drawnArea(page)).toHaveText('4,864 m²');
  const far = page.locator('.nominal-far');
  await expect(far).toContainText('≈ 48,640 m²');
  await expect(far).toContainText('10× traced site area');
  await expect(far).toContainText('Conditional on zoning and site-area verification');
  const result = currentResult(page);
  await expect(result.getByText('2 of 2 intended candidates generated and independently checked')).toBeVisible();
  const envelope = result.locator('.envelope-note');
  await expect(envelope.getByText('Restricted low-rise screening envelope', { exact: true })).toBeVisible();
  await expect(envelope).toContainText('Modeled counted floor-area upper bound 9,995 m²');
  await expect(envelope).toContainText('22 m above construction ground for the envelope top and 9,995 m²');
  await expect(envelope).toContainText('≥23 m for high-rise (roof deck above construction ground)');
  await expect(envelope).toContainText('≥10,000 m² for extra-large (counted floor area in one building)');
  await mapView(page, 'Envelope').click();
  await expect(mapWorkspace(page).getByText('Restricted low-rise screening envelope', { exact: true })).toBeVisible();
  await expect(mapWorkspace(page).getByText('Road setback and height screening conditional')).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Envelope height band' }).locator('option').last()).toHaveText('20–22 m');
  for (const [width, height] of [[1280, 800], [1440, 900], [390, 844]]) {
    await page.setViewportSize({ width: width!, height: height! });
    const map = await mapWorkspace(page).boundingBox();
    expect(map!.height).toBeGreaterThan(340);
    expect(map!.width).toBeGreaterThan(width! * .6);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  const scenario = page.getByRole('tab', { name: 'Scenario' });
  await scenario.focus();
  await page.keyboard.press('End');
  await expect(page.getByRole('tab', { name: 'Evidence' })).toBeFocused();
  await expect(page.getByText('Reported aggregate area')).toBeVisible();
});

test('runs live feasibility with local context, updates both concepts, and checks a drawn parcel', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto('/');

  await test.step('load the interactive map and local Overture context', async () => {
    await expect(mapWorkspace(page)).toHaveAttribute('data-map-ready', 'true');
    await mapView(page, 'Existing').click();
    await expect(mapView(page, 'Existing')).toHaveAttribute('aria-pressed', 'true');
    await page.getByText('Map legend', { exact: true }).click();
    // Counts come from the staged Overture release manifest. The legend counts parsed features.
    await expect(page.getByText('3,685 building footprints · 2,123 transport segments')).toBeVisible();
    await expect(page.getByText('Heights use recorded values, floor count × 3.2 m, or a neutral 8 m estimate. Select a building for details.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Overture Maps' })).toBeVisible();
    await page.getByText('Map legend', { exact: true }).click();
  });

  const result = currentResult(page);
  const concepts = result.getByRole('combobox', { name: 'Checked concept' });
  const highestPoint = result.getByText('Highest point', { exact: true }).locator('..').locator('dd');
  const gfa = result.getByText('Counted GFA', { exact: true }).locator('..').locator('dd');
  const broad = 'Broad lower block · 1';
  const stepped = 'Stepped block · 2';

  await test.step('select both checked alternatives and recompute the office use', async () => {
    await expect(status(page)).toHaveText('Checked concept available');
    await expect(result.getByText('Concept-stage conditional', { exact: true })).toBeVisible();
    await expect(widthInput(page)).toHaveValue('34');
    await expect(concepts.locator('option')).toHaveText([broad, stepped]);
    await concepts.selectOption({ label: stepped });
    await expect(mapView(page, 'Concept')).toHaveAttribute('aria-pressed', 'true');
    await expect(highestPoint).toHaveText('15.6 m');
    await concepts.selectOption({ label: broad });
    await expect(highestPoint).toHaveText('9.6 m');
    await expect(gfa).toHaveText(/^\d.* m²$/);

    await page.getByText('Office', { exact: true }).click();
    await expect(page.getByRole('radio', { name: 'Office' })).toBeChecked();
    await expect(highestPoint).toHaveText('11.1 m');
    await expect(concepts.locator('option')).toHaveText([broad, stepped]);
  });

  await test.step('recompute at a narrower ROW while clearing the previous result', async () => {
    const previousGfa = await gfa.innerText();
    // Record committed DOM states without delaying or intercepting the real worker.
    const history = await page.evaluateHandle(() => {
      const metrics: (string | null)[] = [];
      const observer = new MutationObserver(() => {
        const width = document.querySelector<HTMLInputElement>('[aria-label="Scenario ROW width (m)"]');
        if (width?.value !== '6') return;
        const label = [...document.querySelectorAll('.metrics dt')].find(({ textContent }) => textContent === 'Counted GFA');
        const metric = label?.nextElementSibling?.textContent ?? null;
        if (metrics.at(-1) !== metric) metrics.push(metric);
      });
      observer.observe(document.querySelector('.sidebar-scroll')!, { childList: true, characterData: true, subtree: true });
      return { metrics, observer };
    });
    await widthInput(page).fill('6');
    await expect(gfa).toHaveText(/^\d.* m²$/);
    await expect(gfa).not.toHaveText(previousGfa);
    const currentGfa = await gfa.innerText();
    expect(await history.evaluate(({ metrics, observer }) => {
      observer.disconnect();
      return metrics;
    })).toEqual([null, currentGfa]);
    await history.dispose();

    await expect(concepts.locator('option')).toHaveText([broad, stepped]);
    await concepts.selectOption({ label: stepped });
    await expect(highestPoint).toHaveText('18.1 m');
    await mapView(page, 'Envelope').click();
    await page.getByRole('combobox', { name: 'Envelope height band' }).selectOption('0');
    await expect(mapView(page, 'Envelope')).toHaveAttribute('aria-pressed', 'true');
  });

  await test.step('show the changed road check and open regulatory evidence', async () => {
    await page.getByRole('tab', { name: 'Checks' }).click();
    const checks = page.getByRole('tabpanel', { name: 'Checks' });
    await expect(checks.getByText('Stepped block', { exact: true })).toBeVisible();
    const zone = checks.locator('summary').filter({ hasText: 'Parcel lies wholly inside C-5-6' });
    await expect(zone.getByText('Unknown', { exact: true })).toBeVisible();
    const road = checks.locator('summary').filter({ hasText: 'Road setback by ROW width (§50)' });
    await expect(road.getByText('Check passes', { exact: true })).toBeVisible();
    await expect(road.getByText('≥ 6 m', { exact: false })).toBeVisible();

    await page.getByRole('tab', { name: 'Evidence' }).click();
    const evidence = page.getByRole('tabpanel', { name: 'Evidence' });
    await expect(evidence.getByText('Parcel containment within C-5-6 has not been established.')).toBeVisible();
    await expect(evidence.getByRole('listitem').filter({ hasText: 'Right-of-way width' })).toContainText('6 m');
    await expect(evidence.getByRole('listitem').filter({ hasText: 'Office operating area' })).toContainText('unknown');
  });

  await test.step('draw and drag real parcel vertices and recompute', async () => {
    await page.getByRole('tab', { name: 'Scenario' }).click();
    const originalArea = await drawnArea(page).innerText();
    await drawAndEditParcel(page);
    await expect(drawnArea(page)).not.toHaveText(originalArea);
    await expect(status(page)).toHaveText('Checked concept available');
    await expect(currentResult(page).getByRole('combobox', { name: 'Checked concept' })).toBeVisible();
    await expect(mapWorkspace(page).getByRole('alert')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });
});

test('withholds the production screening envelope for an inner notch frontage and restores it on an outer edge', async ({ page }) => {
  await page.goto('/');
  const map = mapWorkspace(page);
  await expect(map).toHaveAttribute('data-map-ready', 'true');
  await page.getByRole('button', { name: 'Draw parcel' }).click();
  const canvas = await page.getByTestId('map-canvas').boundingBox();
  if (!canvas) throw new Error('Map canvas has no bounds');
  const cx = canvas.x + canvas.width / 2;
  const cy = canvas.y + canvas.height / 2;
  const vertices = [[-112, 70], [112, 70], [112, -70], [35, -70], [35, 8], [-35, 8], [-35, -70], [-112, -70]] as const;
  for (const [x, y] of vertices) await page.mouse.click(cx + x, cy + y);
  await page.keyboard.press('Enter');
  await expect(status(page)).toHaveText('Scenario incomplete');

  const frontage = page.getByLabel('Frontage edge');
  await frontage.selectOption('4');
  await expect(map.getByText('Road setback and height unsupported')).toBeVisible();
  await expect(map.getByText('Screening envelope unavailable', { exact: true })).toBeVisible();
  await expect(page.getByRole('complementary').getByText(/The selected frontage is an inner edge/)).toBeVisible();
  await expect(currentResult(page).getByRole('button', { name: 'View envelope' })).toBeDisabled();
  await expect(mapView(page, 'Envelope')).toBeDisabled();

  await frontage.selectOption('0');
  await expect(map.getByText('Road setback and height unsupported')).toHaveCount(0);
  await expect(mapView(page, 'Envelope')).toBeEnabled();
  await mapView(page, 'Envelope').click();
  await expect(map.getByText('Road setback and height screening conditional')).toBeVisible();
});

test('compares both checked designs, selects their 3D views, and links to bundled map attribution', async ({ page }) => {
  await page.route('**/data/segment.geojson', (route) => route.fulfill({ status: 404 }));
  await page.goto('/');
  const result = currentResult(page);
  const comparison = result.getByRole('table', { name: 'Compare checked concepts' });
  const select = result.getByRole('combobox', { name: 'Checked concept' });
  const broadView = comparison.getByRole('button', { name: 'View 3D for Broad lower block · 1' });
  const steppedView = comparison.getByRole('button', { name: 'View 3D for Stepped block · 2' });
  const cells = (name: string) => comparison.getByRole('row')
    .filter({ has: page.getByRole('rowheader', { name, exact: true }) }).getByRole('cell');

  await expect(result.getByText(/Concept footprints are grid-aligned regardless of frontage orientation/)).toBeVisible();
  await expect(cells('Top height')).toHaveText(['9.6 m', '15.6 m']);
  await expect(cells('Most storeys')).toHaveText(['3', '5']);
  await expect(cells('Assessment')).toHaveText(['Conditional', 'Conditional']);
  for (const row of ['Counted floor area', 'Modeled roofed footprint', 'C-5 open space']) {
    await expect(cells(row)).toHaveText([/^\d.* m²$/, /^\d.* m²$/]);
  }
  await expect(comparison.getByText(/Broad lower block.* has the lower top height/)).toBeVisible();
  const firstOpen = cells('Open rules').first();
  await firstOpen.locator('summary').click();
  const zone = firstOpen.getByRole('listitem').filter({ hasText: 'Parcel lies wholly inside C-5-6' });
  await expect(zone.getByText('Unknown', { exact: true })).toBeVisible();
  await firstOpen.locator('summary').click();

  await expect(result.locator('.envelope-note')).toContainText('20.5% of the nominal FAR ceiling');
  await expect(result.locator('.envelope-note')).toContainText('Capacity above 22 m is outside this screening.');
  await expect(page.locator('.nominal-far')).toContainText('≈ 48,640 m²');

  await steppedView.click();
  await expect(select.locator('option:checked')).toHaveText('Stepped block · 2');
  await expect(mapView(page, 'Concept')).toHaveAttribute('aria-pressed', 'true');
  await expect(steppedView).toHaveAttribute('aria-pressed', 'true');
  const map = mapWorkspace(page);
  await map.getByRole('button', { name: 'Switch to plan camera' }).click();
  await expect(map.getByRole('button', { name: 'Switch to 3D camera' })).toBeVisible();
  await broadView.click();
  await expect(select.locator('option:checked')).toHaveText('Broad lower block · 1');
  await expect(map.getByRole('button', { name: 'Switch to plan camera' })).toBeVisible();
  await expect(broadView).toHaveAttribute('aria-pressed', 'true');
  await expect(steppedView).toHaveAttribute('aria-pressed', 'false');
  await expect(result.locator('.metrics dd').first()).toHaveText(await cells('Counted floor area').first().innerText());

  const attribution = map.getByRole('navigation', { name: 'Map data attribution' });
  await expect(map.getByRole('alert').filter({ hasText: 'Local map context unavailable' })).toContainText('segment.geojson');
  await expect(attribution.getByRole('link', { name: 'Overture Maps' })).toBeVisible();
  await expect(attribution.getByRole('link', { name: '© OpenStreetMap contributors' })).toBeVisible();
  await expect(attribution.getByRole('link', { name: 'ODbL 1.0 (declared)' }))
    .toHaveAttribute('href', 'https://opendatacommons.org/licenses/odbl/1-0/');
  const notice = attribution.getByRole('link', { name: 'Full data notice' });
  await expect(notice).toHaveAttribute('href', '/data/ATTRIBUTION.md');
  const localNotice = await page.request.get('/data/ATTRIBUTION.md');
  expect(localNotice.ok()).toBe(true);
  const noticeText = await localNotice.text();
  expect(noticeText).toContain('https://stac.overturemaps.org/2026-11-18.0/buildings/building/collection.json');
  expect(noticeText).toContain('https://stac.overturemaps.org/2026-11-18.0/transportation/segment/collection.json');
  expect(noticeText).toContain('[building.geojson](building.geojson)');
  expect(noticeText).toContain('[segment.geojson](segment.geojson)');
  expect(noticeText).toContain('Open Database License 1.0');
  expect(noticeText).toContain('not a legal opinion or independent verification of every upstream content right.');

  await page.setViewportSize({ width: 320, height: 800 });
  await expect(comparison).toBeVisible();
  const broad = await broadView.boundingBox();
  const stepped = await steppedView.boundingBox();
  expect(broad!.x + broad!.width).toBeLessThan(stepped!.x);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await notice.scrollIntoViewIfNeeded();
  await expect(notice).toBeInViewport();
});

test('shows a single checked design, explains a zero bound, and withholds a mismatched concept', async ({ page }) => {
  await emptyLocalContext(page);
  await page.goto(fixture);
  const result = currentResult(page);
  const comparison = result.getByRole('table', { name: 'Compare checked concepts' });
  const select = result.getByRole('combobox', { name: 'Checked concept' });
  await expect(select.locator('option')).toHaveCount(1);
  await expect(comparison).toHaveCount(0);
  await expect(result.getByText(/Concept footprints are grid-aligned/)).toBeVisible();
  await expect(result.getByRole('button', { name: 'View concept' })).toBeEnabled();

  await widthInput(page).fill('6');
  await expect(status(page)).toHaveText('No checked concept');
  await expect(result.locator('.envelope-note')).toContainText('0% of the nominal FAR ceiling');
  await expect(result.locator('.envelope-note')).toContainText('The envelope allows zero counted floor area under the modeled limits.');
  await expect(select).toHaveCount(0);
  await expect(comparison).toHaveCount(0);

  await widthInput(page).fill('10');
  await expect(result.getByText('Generated and checked count unavailable')).toBeVisible();
  await expect(result.getByText('Only concepts with a matching report for the current scenario are available.')).toBeVisible();
  await expect(status(page)).toHaveText('No checked concept');
  await expect(select).toHaveCount(0);
  await expect(comparison).toHaveCount(0);
  await expect(mapView(page, 'Concept')).toBeDisabled();
});
