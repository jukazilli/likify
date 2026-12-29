import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import fs from 'node:fs';

const VIEWPORTS = [
  { width: 360, height: 740 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
] as const;

test.describe('Likify Fatia 1 — E2E & Accessibility', () => {
  test('home loads cleanly with real routes, images and zero axe critical/serious violations', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page).toHaveTitle(/Likify/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Crie uma vez.');

    // Verify all visible images loaded properly.
    const brokenImages = await page.evaluate(() => {
      const imgs = Array.from(document.querySelectorAll('img'));
      return imgs
        .filter((img) => img.complete && img.naturalWidth === 0)
        .map((img) => img.getAttribute('src'));
    });
    expect(brokenImages).toEqual([]);

    // Interactive concept demo switches label without fake backend calls.
    await page.getByRole('button', { name: 'Cardápio B' }).click();
    await expect(page.getByRole('heading', { name: 'Cardápio B' })).toBeVisible();

    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag22aa'])
      .analyze();
    const severe = axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
    expect(severe).toEqual([]);
  });

  test('static QR wizard generates real PNG and SVG downloads (including vCard >105 bytes)', async ({
    page,
  }) => {
    await page.goto('/gerador-qr-code');
    await page.getByRole('button', { name: /Contato \(vCard\)/i }).click();
    await page.getByRole('button', { name: 'Continuar' }).click();

    await page.getByLabel('Nome completo').fill('Marina Costa Oliveira');
    await page.getByLabel('Cargo ou profissão').fill('Arquiteta de Interiores');
    await page.getByLabel('Empresa').fill('Estúdio Norte Arquitetura');
    await page.getByLabel('Telefone / WhatsApp').fill('+5547999991234');
    await page.getByLabel('E-mail').fill('marina@exemplo.com.br');
    await page.getByLabel('Site').fill('https://exemplo.com.br/portfolio');
    await page.getByLabel('Observação opcional').fill('Atendimento com hora marcada.');

    await page.getByRole('button', { name: 'Continuar' }).click();
    await page.getByRole('button', { name: 'Gerar QR Code' }).click();

    await expect(page.getByRole('heading', { name: 'QR Code gerado' })).toBeVisible();

    const svgDownloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Baixar SVG' }).click();
    const svgDownload = await svgDownloadPromise;
    const svgPath = await svgDownload.path();
    expect(svgPath).not.toBeNull();
    if (svgPath) {
      const svgContent = fs.readFileSync(svgPath, 'utf8');
      expect(svgContent).toContain('<svg');
      expect(svgContent).toContain('role="img"');
    }

    const pngDownloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Baixar PNG' }).click();
    const pngDownload = await pngDownloadPromise;
    const pngPath = await pngDownload.path();
    expect(pngPath).not.toBeNull();
    if (pngPath) {
      const buf = fs.readFileSync(pngPath);
      // PNG magic header: 89 50 4E 47
      expect(buf[0]).toBe(0x89);
      expect(buf[1]).toBe(0x50);
      expect(buf[2]).toBe(0x4e);
      expect(buf[3]).toBe(0x47);
    }

    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag22aa'])
      .analyze();
    const severe = axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
    expect(severe).toEqual([]);
  });

  test('dynamic QR mode never exposes fake /q/preview-* URL or simulated login', async ({
    page,
  }) => {
    await page.goto('/gerador-qr-code');
    await page.getByRole('button', { name: /Dinâmico/i }).click();
    await expect(
      page.getByText('Crie sua conta gratuita para salvar, publicar e editar seu QR Code.'),
    ).toBeVisible();
    await expect(page.locator('body')).not.toContainText('/q/preview-');
    await expect(page.getByRole('button', { name: 'Continuar demonstração' })).toHaveCount(0);
  });

  test('WhatsApp generator validates invalid numbers with focus and builds valid wa.me link', async ({
    page,
  }) => {
    await page.goto('/gerador-link-whatsapp');

    await page.getByLabel('Número com código do país e DDD').fill('1234');
    await page.getByRole('button', { name: 'Gerar link' }).click();
    await expect(page.locator('#wa-error')).toBeVisible();
    await expect(page.getByLabel('Número com código do país e DDD')).toBeFocused();

    await page.getByLabel('Número com código do país e DDD').fill('5547999991234');
    await page.getByLabel('Mensagem opcional').fill('Olá! Quero orçamento.');
    await page.getByRole('button', { name: 'Gerar link' }).click();
    await expect(page.locator('.preview-link')).toContainText('https://wa.me/5547999991234?text=');

    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag22aa'])
      .analyze();
    const severe = axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
    expect(severe).toEqual([]);
  });

  test('no horizontal overflow across 360/390/768/1280 viewports', async ({ page }) => {
    const routes = [
      '/',
      '/gerador-qr-code',
      '/gerador-link-whatsapp',
      '/cartao-de-visita-digital',
      '/link-na-bio',
      '/denunciar',
      '/entrar',
      '/painel',
      '/blog',
      '/blog/cardapio',
    ];
    for (const vp of VIEWPORTS) {
      await page.setViewportSize(vp);
      for (const route of routes) {
        await page.goto(route);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        expect(overflow, `Overflow on ${route} at ${vp.width}px`).toBeLessThanOrEqual(1);
      }
    }
  });

  test('digital card editor updates live mobile preview and passes axe WCAG 2.2 AA', async ({
    page,
  }) => {
    await page.goto('/cartao-de-visita-digital');
    await page.getByLabel('Nome completo').fill('Marina Costa');
    await page.getByLabel('Profissão ou cargo').fill('Arquiteta');
    await page.getByRole('button', { name: 'Adicionar link' }).click();
    await page.getByLabel('Título').fill('Instagram');
    await page.getByLabel('URL').fill('https://instagram.com/marina');
    await page.getByRole('button', { name: 'Menta', exact: true }).click();

    const preview = page.locator('#live-preview-shell');
    await expect(preview).toContainText('Marina Costa');
    await expect(preview).toContainText('Arquiteta');
    await expect(preview).toContainText('Instagram');
    await expect(preview.locator('.phone')).toHaveClass(/mint/);

    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag22aa'])
      .analyze();
    const severe = axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
    expect(severe).toEqual([]);
  });

  test('bio editor and abuse report pages pass axe WCAG 2.2 AA', async ({ page }) => {
    for (const route of ['/link-na-bio', '/denunciar']) {
      await page.goto(route);
      const axe = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag22aa'])
        .analyze();
      const severe = axe.violations.filter(
        (v) => v.impact === 'critical' || v.impact === 'serious',
      );
      expect(severe).toEqual([]);
    }
  });

  test('login and dashboard pages show honest unauthenticated state without axe violations', async ({
    page,
  }) => {
    for (const route of ['/entrar', '/painel']) {
      await page.goto(route);
      await expect(page.locator('body')).not.toContainText('Continuar demonstração');
      await expect(page.locator('body')).not.toContainText('/q/preview-');
      const axe = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag22aa'])
        .analyze();
      const severe = axe.violations.filter(
        (v) => v.impact === 'critical' || v.impact === 'serious',
      );
      expect(severe).toEqual([]);
    }
  });
});
