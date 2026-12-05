import manifest from '../../Examples/ShadowdarkRegistry/manifest.json' with { type: 'json' };
import { expect, test } from '@playwright/test';
import { ADMIN } from './instance';

test('publishes a Shadowdark sheet, copies it as a player, and imports the edited copy', async ({ page, browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'The shared template workflow is exercised on desktop.');
  const stamp = Date.now();
  const templateName = `Crawler template ${stamp}`;
  const email = `template-player-${stamp}@example.com`;

  expect((await page.request.post('/api/auth/login', { data: { email: ADMIN.email, password: ADMIN.password } })).status()).toBe(200);
  const campaign = await page.request.post('/api/campaigns', { data: { name: templateName, gameSystem: 'SHADOWDARK' } });
  expect(campaign.status()).toBe(201);
  const account = await page.request.post('/api/admin/users', { data: { email, displayName: 'Template Player' } });
  expect(account.status()).toBe(201);
  const { user, temporaryPassword } = await account.json() as { user: { id: string }; temporaryPassword: string };

  await page.goto('/character-templates');
  await page.getByRole('button', { name: 'New Template', exact: true }).first().click();
  const create = page.getByRole('dialog', { name: 'New Character Template' });
  await create.getByLabel('Template name').fill(templateName);
  await create.getByLabel('Game system').selectOption('SHADOWDARK');
  await create.getByRole('button', { name: 'Publish Template' }).click();
  await expect(create).toBeHidden();

  const openEditor = page.getByRole('button', { name: `Edit ${templateName}` });
  const editor = page.getByRole('dialog', { name: 'Edit Template' });
  await openEditor.click();
  await editor.getByLabel('Character name', { exact: true }).fill('Prepared Crawler');
  await editor.getByLabel('Level', { exact: true }).fill('1');
  await editor.getByLabel('Background', { exact: true }).fill('Caravan guard');
  const templateSaved = page.waitForResponse((response) =>
    response.request().method() === 'PUT' && response.url().includes('/api/character-templates/'));
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  const save = await templateSaved;
  expect(save.status()).toBe(200);
  const templateUrl = save.url();
  // Assemble the same small snapshot the offline tool records. The server has
  // no packs configured during this test.
  const [marsh, studio] = manifest.packs;
  const contentSelections = [marsh, studio].map(pack => ({
    schemaVersion: 1, packId: pack.id, packVersion: pack.version, source: pack.name,
    attribution: pack.attribution, definition: pack.definitions[0],
  }));
  const { data } = await save.json();
  expect((await page.request.put(templateUrl, { data: { data: { ...data, contentSelections } } })).status()).toBe(200);
  await editor.getByRole('button', { name: 'Close dialog' }).click();
  await expect(editor).toBeHidden();
  await page.reload();
  await openEditor.click();
  await expect(editor.getByLabel('Background', { exact: true })).toHaveValue('Caravan guard');

  const playerContext = await browser.newContext({ baseURL });
  try {
    const player = await playerContext.newPage();
    expect((await player.request.post('/api/auth/login', { data: { email, password: temporaryPassword } })).status()).toBe(200);
    const passwordChanged = await player.request.post('/api/auth/change-password', {
      data: { currentPassword: temporaryPassword, newPassword: `Template-pass-${stamp}!` },
    });
    expect(passwordChanged.ok()).toBe(true);
    await player.goto('/character-templates');
    await player.getByLabel('Filter by game system').selectOption('SHADOWDARK');
    const card = player.getByRole('article').filter({ hasText: templateName });
    await expect(card.getByRole('button', { name: `Edit ${templateName}` })).toHaveCount(0);

    const copyCreated = player.waitForResponse((response) =>
      response.request().method() === 'POST' && response.url().endsWith('/api/characters'));
    await card.getByRole('button', { name: 'Use', exact: true }).click();
    const copy = await copyCreated;
    expect(copy.status()).toBe(201);
    expect(await copy.json()).toMatchObject({
      character: { userId: user.id, gameSystem: 'SHADOWDARK', data: { background: 'Caravan guard', contentSelections } },
    });

    await expect(player).toHaveURL(/\/characters\/[^/]+\/edit$/);
    await player.getByLabel('Background', { exact: true }).fill('River guide');
    const characterSaved = player.waitForResponse((response) =>
      response.request().method() === 'PUT' && response.url().includes('/api/characters/'));
    await player.getByRole('button', { name: 'Save', exact: true }).click();
    expect((await characterSaved).status()).toBe(200);

    const original = await page.request.get(templateUrl);
    expect(await original.json()).toMatchObject({ data: { background: 'Caravan guard', contentSelections } });

    const download = player.waitForEvent('download');
    await player.getByTitle('Export character as JSON').click();
    const exported = testInfo.outputPath('crawler.json');
    await (await download).saveAs(exported);

    await player.goto('/character-templates');
    await player.getByRole('button', { name: 'Import', exact: true }).click();
    const importer = player.getByRole('dialog', { name: 'Import Template' });
    await importer.locator('input[type=file]').setInputFiles(exported);
    await expect(importer.getByText(/River guide/)).toBeVisible();
    const imported = player.waitForResponse((response) =>
      response.request().method() === 'POST' && response.url().endsWith('/api/character-templates'));
    await importer.getByRole('button', { name: 'Publish as Template' }).click();
    const published = await imported;
    expect(published.status()).toBe(201);
    expect(await published.json()).toMatchObject({
      createdById: user.id, gameSystem: 'SHADOWDARK', data: { background: 'River guide', contentSelections },
    });
  } finally {
    await playerContext.close();
  }
});
