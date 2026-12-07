import { expect, test, type Page } from '@playwright/test';

const fixture = '/tests/e2e/fixture.html';
const emptyContext = { type: 'FeatureCollection', features: [] };
const status = (page: Page) => page.getByTestId('compute-status');
const widthInput = (page: Page) => page.getByRole('spinbutton', { name: 'Scenario ROW width (m)' });
const mapWorkspace = (page: Page) => page.getByRole('region', { name: 'Map workspace' });

async function emptyLocalContext(page: Page) {
  await page.route('**/data/*.geojson', (route) => route.fulfill({ json: emptyContext }));
}

test('draws and edits a parcel, selects map frontage, and renders results for the edited use and ROW', async ({ page }) => {
  await emptyLocalContext(page);
  await page.goto(fixture);
  await expect(page.getByText('TEST FIXTURE', { exact: false })).toBeVisible();
  await expect(mapWorkspace(page)).toHaveAttribute('data-map-ready', 'true');
  await expect(status(page)).toHaveText('Checked concept available');
  await page.getByRole('button', { name: 'Draw parcel' }).click();
  await expect(status(page)).toHaveText('Editing parcel');
  const canvas = await page.getByTestId('map-canvas').boundingBox();
  if (!canvas) throw new Error('Map canvas has no bounds');
  const cx = canvas.x + canvas.width / 2;
  const cy = canvas.y + canvas.height / 2;
  const vertices = [[cx - 100, cy + 64], [cx + 80, cy + 64], [cx + 58, cy - 55], [cx - 68, cy - 57]];
  for (const [x, y] of vertices) await page.mouse.click(x!, y!);
  await page.keyboard.press('Enter');
  await expect(page.getByText('User-drawn parcel & assumed ROW')).toBeVisible();
  await expect(status(page)).toHaveText('Scenario incomplete');
  await page.getByRole('button', { name: 'Pick frontage' }).click();
  await page.getByRole('button', { name: 'Select map frontage edge 2' }).click();
  await expect(page.getByLabel('Frontage edge')).toHaveValue('1');

  const area = page.locator('.site-facts').filter({ hasText: 'Drawn area' }).locator('strong').last();
  const before = await area.textContent();
  await page.getByRole('button', { name: 'Edit vertices' }).click();
  const [x, y] = vertices[0]!;
  await page.mouse.move(x!, y!);
  await page.mouse.down();
  await page.mouse.move(x! - 28, y! + 22, { steps: 6 });
  await page.mouse.up();
  await page.getByRole('button', { name: 'Save vertices' }).click();
  await expect(area).not.toHaveText(before!);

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
  await expect(page.getByRole('button', { name: 'Retry computation' })).toBeVisible();
  await widthInput(page).fill('6');
  await expect(status(page)).toHaveText('No checked concept');
  await expect(page.getByText('No checked concept found for this scenario.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Envelope', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Concept', exact: true })).toBeDisabled();
});

test('uses the production entry without a fixture and fits requested desktop and mobile layouts', async ({ page }) => {
  await emptyLocalContext(page);
  await page.goto('/');
  await expect(status(page)).toHaveText('Worker unavailable');
  await expect(page.getByText('Synthetic parcel & assumed ROW')).toBeVisible();
  await expect(page.getByLabel('Site mode')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Concept', exact: true })).toBeDisabled();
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
