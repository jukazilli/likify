import AxeBuilder from '@axe-core/playwright';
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

  test('supports PWA manifest, service worker, /carteira, /instalar, free cover gallery and 3D card layout', async ({
    page,
    request,
  }) => {
    const manifestRes = await request.get('/manifest.webmanifest');
    expect(manifestRes.status()).toBe(200);
    const manifest = (await manifestRes.json()) as {
      start_url: string;
      display: string;
      icons: Array<{ sizes: string }>;
    };
    expect(manifest.start_url).toBe('/carteira');
    expect(manifest.display).toBe('standalone');
    expect(manifest.icons.length).toBeGreaterThanOrEqual(2);

    const swRes = await request.get('/sw.js');
    expect(swRes.status()).toBe(200);
    const swText = await swRes.text();
    expect(swText).toContain('/q/');
    expect(swText).toContain('/api/');

    for (const route of ['/carteira', '/instalar']) {
      await page.goto(route);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `Overflow on ${route}`).toBeLessThanOrEqual(1);
    }

    await page.goto('/cartao-de-visita-digital');
    await page.getByRole('button', { name: 'Cartão 3D (com QR)' }).click();
    await page.getByRole('button', { name: 'Violeta 3D' }).click();
    await expect(page.locator('#live-preview-shell')).toContainText('Mostrar QR (virar 3D)');
    await page.getByRole('button', { name: /Mostrar QR \(virar 3D\)/i }).click();
    await expect(page.locator('#live-preview-shell')).toContainText('Ver frente');
  });

  test('renders mobile Bento Grid, 4-item Bottom Nav (Início/Carteira/Escanear/Perfil), /escanear, /configuracoes and no external wallet claims', async ({
    page,
  }) => {
    // No Google Wallet / Apple Wallet claims in public UI
    for (const route of ['/', '/carteira', '/instalar']) {
      await page.goto(route);
      await expect(page.locator('body')).not.toContainText(/google\s+wallet|apple\s+wallet/i);
    }

    // Mobile viewport: Bento Grid + expanding-pill icon-only Bottom Nav
    const expectedLabels = ['Início', 'Carteira', 'Escanear', 'Perfil'];
    const assertActiveBottomNavTab = async (activeLabel: string) => {
      const items = page.locator('.bottom-nav .bottom-nav-item');
      await expect(items).toHaveCount(4);
      const ariaLabels = await items.evaluateAll((els) =>
        els.map((el) => el.getAttribute('aria-label') || ''),
      );
      expect(ariaLabels).toEqual(expectedLabels);

      for (const label of expectedLabels) {
        const item = page.locator(`.bottom-nav .bottom-nav-item[aria-label="${label}"]`);
        const labelEl = item.locator('.bottom-nav-label');
        if (label === activeLabel) {
          await expect(item).toHaveAttribute('aria-current', 'page');
          await expect(labelEl).toBeVisible();
        } else {
          await expect(item).not.toHaveAttribute('aria-current', 'page');
          await expect(labelEl).toBeHidden();
        }
      }

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `Mobile overflow with active tab ${activeLabel}`).toBeLessThanOrEqual(1);
    };

    for (const viewport of [
      { width: 390, height: 844 },
      { width: 360, height: 740 },
    ]) {
      await page.setViewportSize(viewport);
      await page.goto('/');
      await expect(page.locator('.mobile-bento')).toBeVisible();
      await assertActiveBottomNavTab('Início');

      // Navigate through bottom nav and verify only active tab displays label inside pill
      await page.locator('.bottom-nav .bottom-nav-item[aria-label="Carteira"]').click();
      await expect(page).toHaveURL(/\/carteira/);
      await assertActiveBottomNavTab('Carteira');

      await page.locator('.bottom-nav .bottom-nav-item[aria-label="Escanear"]').click();
      await expect(page).toHaveURL(/\/escanear/);
      await assertActiveBottomNavTab('Escanear');
      await expect(page.getByRole('button', { name: 'Abrir câmera' })).toBeVisible();
      await expect(page.getByText('Ler QR de uma imagem')).toBeVisible();

      await page.locator('.bottom-nav .bottom-nav-item[aria-label="Perfil"]').click();
      await expect(page).toHaveURL(/\/painel/);
      await assertActiveBottomNavTab('Perfil');
    }

    // Perfil -> Configurações (Sair stays in Perfil, NOT in Configurações)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/painel');
    await expect(page.getByRole('link', { name: /Configurações/i })).toBeVisible();
    await page.getByRole('link', { name: /Configurações/i }).click();
    await expect(page).toHaveURL(/\/configuracoes/);
    await assertActiveBottomNavTab('Perfil');
    await expect(page.getByText('Política de privacidade')).toBeVisible();
    await expect(page.getByText('Termos de uso')).toBeVisible();
    await expect(page.getByText('Instalar aplicativo')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Sair$/i })).toHaveCount(0);
  });

  test('renders authenticated Bento dashboard, auth-aware header and accessible ... action menu', async ({
    page,
  }) => {
    const mockUser = {
      id: '11111111-1111-4111-8111-111111111111',
      email: 'teste@likify.satortenet.com',
      name: 'Teste Likify',
    };
    const mockLinks = {
      links: [
        {
          id: '22222222-2222-4222-8222-222222222222',
          publicId: 'Ab12Cd34',
          canonicalUrl: 'https://likify.satortenet.com/q/Ab12Cd34',
          name: 'Cardápio Principal',
          status: 'active',
          qrColor: '#141b2d',
          version: 2,
          currentRevisionId: 'rev-2',
          totalHits: 12,
          destination: { type: 'url', url: 'https://exemplo.com.br/cardapio' },
          createdAt: '2026-12-01T10:00:00.000Z',
          updatedAt: '2026-12-10T10:00:00.000Z',
        },
      ],
      quota: { used: 1, max: 3 },
    };
    const mockProfiles = {
      profiles: [
        {
          id: '33333333-3333-4333-8333-333333333333',
          kind: 'card',
          publicId: 'Xy98Zw76',
          canonicalUrl: 'https://likify.satortenet.com/c/Xy98Zw76',
          status: 'active',
          version: 1,
          createdAt: '2026-12-02T10:00:00.000Z',
          updatedAt: '2026-12-05T10:00:00.000Z',
          data: {
            name: 'Studio Exemplo',
            job: 'Design',
            company: 'Likify',
            desc: 'Cartão digital de exemplo',
            phone: '+5547999990000',
            email: 'contato@exemplo.com.br',
            site: 'https://exemplo.com.br',
            theme: 'light',
            layout: 'card3d',
            photoAssetId: null,
            coverAssetId: null,
            coverPreset: 'violet-3d',
            links: [],
            fields: [],
          },
        },
      ],
    };

    await page.route('**/api/v1/auth/me', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ authenticated: true, ssoConfigured: true, user: mockUser }),
      }),
    );
    await page.route('**/api/v1/links', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockLinks),
      }),
    );
    await page.route('**/api/v1/profiles', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockProfiles),
      }),
    );

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/painel');

    // Shell hides "Entrar" when authenticated and shows "Meu painel"
    await expect(page.locator('#header-auth-btn')).toHaveText('Meu painel');
    await expect(page.locator('#header-auth-btn')).toHaveAttribute('href', '/painel');
    await expect(page.locator('#header-primary-cta')).toBeHidden();
    await expect(page.locator('header')).not.toContainText('Entrar');

    // Bento Grid top + resource cards
    await expect(page.locator('.dash-bento-top')).toBeVisible();
    await expect(page.locator('.dash-resource-grid .dash-res-card')).toHaveCount(2);
    await expect(page.locator('.dash-hits-value')).toHaveText('12');

    // Open ... action menu and verify options + Escape closes
    const qrMenuBtn = page.getByRole('button', { name: 'Ações de Cardápio Principal' });
    await qrMenuBtn.click();
    const menu = page.getByRole('menu', { name: 'Opções de Cardápio Principal' });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Editar destino' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Copiar link' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Baixar PNG' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Baixar SVG' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Pausar' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Excluir' })).toBeVisible();

    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag22aa'])
      .analyze();
    const severe = axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
    expect(severe).toEqual([]);

    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);

    // Desktop + mobile overflow check
    const desktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(desktopOverflow).toBeLessThanOrEqual(1);

    await page.setViewportSize({ width: 390, height: 844 });
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(mobileOverflow).toBeLessThanOrEqual(1);
  });
});
