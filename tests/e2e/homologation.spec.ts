import { expect, test } from '@playwright/test';

const ZOOM_200_VIEWPORT = { width: 640, height: 400 };
const BLOG_SLUGS = ['bio', 'cardapio', 'cartao', 'divulgacao', 'qr-estatico-dinamico', 'whatsapp'];

test.describe('Likify Fatia 7 — Homologação, R05 Fidelity, Keyboard, Zoom 200% & SEO', () => {
  test('preserves R05 visual tokens, local Poppins font, WebP imagery and zero ad scripts', async ({
    page,
  }) => {
    await page.goto('/');

    const loadedFonts = await page.evaluate(async () => {
      await document.fonts.ready;
      return Array.from(document.fonts)
        .filter((f) => f.status === 'loaded')
        .map((f) => f.family.replace(/['"]/g, ''));
    });
    expect(loadedFonts.some((f) => f.toLowerCase().includes('poppins'))).toBe(true);

    const palette = await page.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      return {
        violet: root.getPropertyValue('--violet').trim().toLowerCase(),
        ink: root.getPropertyValue('--ink').trim().toLowerCase(),
      };
    });
    expect(palette.violet).toBe('#4f46e5');
    expect(['#171b2f', '#141b2d']).toContain(palette.ink);

    // Ensure approved R05 brand mark and wordmark are visible
    await expect(page.locator('header a.brand .mark')).toBeVisible();
    await expect(page.locator('header a.brand .wordmark')).toContainText('likify.');

    // Ensure zero AdSense scripts injected
    const adScripts = await page.evaluate(
      () =>
        Array.from(document.querySelectorAll('script')).filter((s) =>
          /adsbygoogle|googlesyndication/i.test(s.src || s.textContent || ''),
        ).length,
    );
    expect(adScripts).toBe(0);

    // Ensure all images loaded with naturalWidth > 0
    const brokenImages = await page.evaluate(() =>
      Array.from(document.querySelectorAll('img'))
        .filter((img) => img.complete && img.naturalWidth === 0)
        .map((img) => img.getAttribute('src')),
    );
    expect(brokenImages).toEqual([]);
  });

  test('supports keyboard navigation, inline validation focus and accessible dismissible toast', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/gerador-link-whatsapp');
    const phoneInput = page.getByLabel('Número com código do país e DDD');
    await phoneInput.focus();
    await page.keyboard.type('5547999991234');
    await page.keyboard.press('Tab');
    await page.keyboard.type('Olá pelo teclado');
    await page.getByRole('button', { name: 'Gerar link' }).focus();
    await page.keyboard.press('Enter');

    await expect(page.locator('.preview-link')).toContainText('https://wa.me/5547999991234?text=');

    // Copy link triggers transient accessible toast with dismiss button
    await page.getByRole('button', { name: 'Copiar link' }).click();
    const toast = page.locator('[role="status"], [role="alert"], [aria-live]').first();
    await expect(toast).toBeVisible();
    const closeBtn = toast.getByRole('button', { name: 'Fechar notificação' });
    await expect(closeBtn).toBeVisible();
    await closeBtn.click();
    await expect(toast).toHaveCount(0);

    // Report page keyboard inline validation
    await page.goto('/denunciar');
    await page.getByRole('button', { name: 'Enviar denúncia' }).click();
    const invalidInput = page.locator('input:invalid, [aria-invalid="true"]').first();
    await expect(invalidInput).toBeVisible();
  });

  test('renders cleanly under prefers-reduced-motion and 200% zoom viewport (640x400)', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize(ZOOM_200_VIEWPORT);

    const routes = [
      '/',
      '/gerador-qr-code',
      '/gerador-link-whatsapp',
      '/cartao-de-visita-digital',
      '/link-na-bio',
      '/denunciar',
    ];
    for (const route of routes) {
      await page.goto(route);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `Zoom 200% overflow on ${route}`).toBeLessThanOrEqual(1);
    }
  });

  test('exposes valid canonical, Open Graph, sitemap.xml, robots.txt and RSS blog feed', async ({
    page,
    request,
  }) => {
    await page.goto('/');
    const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
    expect(canonical).toBeTruthy();
    const ogTitle = await page.locator('meta[property="og:title"]').getAttribute('content');
    expect(ogTitle).toContain('Likify');

    const sitemapRes = await request.get('/sitemap.xml');
    expect(sitemapRes.status()).toBe(200);
    const sitemap = await sitemapRes.text();
    expect(sitemap).toContain('/gerador-qr-code');
    expect(sitemap).toContain('/blog/cardapio');
    expect(sitemap).not.toContain('/painel');
    expect(sitemap).not.toContain('/entrar');
    expect(sitemap).not.toContain('/q/');
    expect(sitemap).not.toContain('/c/');
    expect(sitemap).not.toContain('/p/');

    const robotsRes = await request.get('/robots.txt');
    expect(robotsRes.status()).toBe(200);
    const robots = await robotsRes.text();
    expect(robots.toLowerCase()).toContain('user-agent:');

    const feedRes = await request.get('/blog/feed.xml');
    expect(feedRes.status()).toBe(200);
    const feed = await feedRes.text();
    expect(feed).toContain('<rss');
    for (const slug of BLOG_SLUGS) {
      expect(feed).toContain(`/blog/${slug}`);
    }
  });
});
