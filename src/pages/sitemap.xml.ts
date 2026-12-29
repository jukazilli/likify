import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';

const STATIC_ROUTES = [
  '/',
  '/gerador-qr-code',
  '/qr-code-dinamico',
  '/cartao-de-visita-digital',
  '/link-na-bio',
  '/gerador-link-whatsapp',
  '/carteira',
  '/escanear',
  '/instalar',
  '/blog',
  '/denunciar',
  '/sobre',
  '/privacidade',
  '/termos',
] as const;

export const GET: APIRoute = async ({ site }) => {
  const baseUrl = (site?.toString() || 'https://likify.satortenet.com').replace(/\/+$/, '');
  const articles = await getCollection('blog');

  const urls = [
    ...STATIC_ROUTES.map((route) => `${baseUrl}${route}`),
    ...articles.map((article) => `${baseUrl}/blog/${article.id}`),
  ];

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((loc) => `  <url><loc>${loc}</loc></url>`).join('\n')}
</urlset>`;

  return new Response(xml, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
    },
  });
};
