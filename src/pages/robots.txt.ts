import type { APIRoute } from 'astro';

export const GET: APIRoute = ({ site }) => {
  const baseUrl = (site?.toString() || 'https://likify.satortenet.com').replace(/\/+$/, '');
  const policy = import.meta.env.PUBLIC_ROBOTS_POLICY || 'index,follow,max-image-preview:large';
  const isNoIndex = policy.toLowerCase().includes('noindex');

  const body = isNoIndex
    ? ['User-agent: *', 'Disallow: /'].join('\n')
    : [
        'User-agent: *',
        'Allow: /',
        'Disallow: /api/',
        'Disallow: /painel',
        'Disallow: /q/',
        `Sitemap: ${baseUrl}/sitemap.xml`,
      ].join('\n');

  return new Response(`${body}\n`, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
    },
  });
};
