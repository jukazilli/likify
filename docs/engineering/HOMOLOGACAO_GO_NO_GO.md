# Fatia 7 — Homologação e Relatório GO / NO-GO (Publicado em Produção)

- **Data:** 2026-12-28
- **Repositório:** `jukazilli/likify` (branch `main`, publicado após autorização explícita do titular)
- **Core integrado:** `jukazilli/7venbox` (branch `feat/register-likify-product`)
- **Staging live:** `https://likify-staging.smkahrun01.workers.dev` (`PUBLIC_ROBOTS_POLICY=noindex,nofollow`)
- **Produção live:** **`https://likify.satortenet.com`** (`PUBLIC_ROBOTS_POLICY=index,follow,max-image-preview:large`, zero AdSense)

---

## 1. Decisão Executiva GO / NO-GO e Registro de Deploy

| Escopo | Decisão | Status / Version ID |
|---|---|---|
| **Staging / Beta Privado** (`likify-staging.smkahrun01.workers.dev`) | **GO** | LIVE — Version ID `e4c60038-6c9c-49d1-a2ab-dcb8737244af` |
| **Produção** (`likify.satortenet.com`) | **GO (Autorizado e Publicado)** | LIVE — Version ID **`58437617-42b1-451b-9026-a3ce07daf59b`** |
| **Propagação Ecossistema Satortenet** (`7venbox`) | **GO (Autorizado e Publicado)** | `satortenet-hub` `79f6ee27-0226-4d36-ab2c-5bbe478e4730` · `satortenet-account` `708194af-ebf6-4dce-afd2-796c2e47948f` · `satortenet-painel` `dc972b29-ca80-422a-b81a-9971456a5b69` · `satortenet-mcp-editorial` `a48a09a8-8a1d-4bad-9998-b10559d91397` |
| **Google AdSense no Likify** | **NO-GO nesta etapa** | Mantido desligado (zero scripts `adsbygoogle`/`googlesyndication`) até autorização separada |

### Smoke Tests Live de Produção (2026-12-28)
- `GET https://likify.satortenet.com/api/v1/health` → `200 OK` (`ok: true`, `product: "likify"`, `slice: "v1.0"`, `env: "production"`, `db: "connected"`, `likifyAppRole: true`, `ssoBound: true`, `mediaBound: true`).
- `GET https://likify.satortenet.com/` → `200 OK`, canonical `https://likify.satortenet.com/`, `index,follow,max-image-preview:large`, zero AdSense.
- `GET https://likify.satortenet.com/robots.txt` → `200 OK` (`Allow: /`, `Disallow: /api/`, `/painel`, `/q/`, `Sitemap: https://likify.satortenet.com/sitemap.xml`).
- `GET https://likify.satortenet.com/sitemap.xml` e `/blog/feed.xml` → `200 OK`.
- `GET https://likify.satortenet.com/api/v1/auth/sso/login?returnTo=/painel` → `302 Found` para `account.satortenet.com/entrar?client_id=likify...` com cookie `__Host-satortenet_likify_oidc`.
- `GET https://likify.satortenet.com/q/ZZZZZZZZZZZZZZZZZZZZZZ` e `/c/ZZZZZZZZZZZZZZZZZZZZZZ` → `404` (`no-store`, `noindex, nofollow`).
- `GET https://likify.satortenet.com/painel/` e `/entrar/` → `200 OK` (`private, no-store`, `noindex, nofollow`).
- `POST https://account.satortenet.com/api/v1/sso/authorize` (`clientId: "likify"`, callback de produção) → `401` (cliente e callback aceitos; requer sessão).
- `https://satortenet.com/` (`200`, 5 produtos ativos + card **Blog do Likify**), `/sobre/` (`200`), `/contato/` (`200`), `account.satortenet.com/` (`200`), `painel.satortenet.com/` (`200`), `mcp.satortenet.com/.well-known/oauth-authorization-server` (`200`).

---

## 2. Matriz de Gates R06 (`G0`–`G6`)

| Gate | Critério | Status | Evidência Real |
|---|---|---|---|
| **G0** | Repositório independente, contrato SSO v1.0 conferido, `linka` → `likify` com guardrails, R05 preservado | **PASS** | `7venbox` commit `519b1ea` + migration `017` nos 3 Neon; `ADR-001`–`003`; `PROTOTYPE_SHA256SUMS.txt` **`18/18`** OK |
| **G1** | Biblioteca QR madura, >105 bytes UTF-8, SVG/PNG válidos, margem 4 módulos, decode independente | **PASS** | `qrIndependentDecode.test.ts` (`pngjs` + `jsqr`, 7 testes, vCard >200 bytes) + XML válido sem atributo duplicado *(leitura física em papel: pendente manual na §4)* |
| **G2** | SSO real em staging, isolamento Conta A vs B, CSRF, XSS, SQL, quotas concorrentes | **PASS** | `authWorker.test.ts` + `linksApiAndSecurity.test.ts` + `db:verify-rls` (`10/10` PASS staging & prod) + `/api/v1/sso/authorize` (`401` staging/prod, `400` evil origin) *(1 login OTP real: pendente manual na §4)* |
| **G3** | Resolver `/q/:id` end-to-end (`A → B → texto → cartão → rollback`), `no-store`, `404`/`410`/`423`, sem reciclagem | **PASS** | `resolverEndToEnd.test.ts` (mesmos bytes PNG) + `bench:staging` (`170,76 ms` propagação, `0` erros, `no-store`, `423`/`410`/`404`, `beforeHits=68 / afterHits=68`) |
| **G4** | Cartão/bio, upload R2 seguro, bloqueio SVG/pixel-bomb, strip EXIF, purga, vCard RFC 3.0 anti-CRLF | **PASS** | `mediaSecurity.test.ts` + `profilesAndVCard.test.ts` + `profilesAndModerationApi.test.ts` + `likify.spec.ts` |
| **G5** | Carga, latência p50/p95, backup/restore com ID/revisão consistentes, custo modelado | **PASS** | `bench:staging` (`p50=140,92 ms`, `p95=181,42 ms`) + `db:verify-restore` (`9/9` tabelas, `8/8` linhas, `hashMatch=true`, trigger ativo) + modelo em [FATIA6_RESILIENCIA_SEGURANCA_LGPD.md](FATIA6_RESILIENCIA_SEGURANCA_LGPD.md) |
| **G6** | Segurança, LGPD, scan segredos/dependências, acessibilidade, zoom 200%, SEO real, zero ads | **PASS (com nota de build-time)** | `security:scan` `5/5` PASS; `zod@4.6.6` no runtime; Playwright `12/12` PASS (axe WCAG 2.2 AA, 360/390/768/1280, zoom 200%, `prefers-reduced-motion`, sitemap/robots/RSS); alertas build-time `astro@5.18.2` documentados |

---

## 3. Resolução dos 8 Bloqueadores P0 da Auditoria R05 (`R06 §2`)

| Achado R05 | Como foi resolvido | Evidência |
|---|---|---|
| Login booleano em `localStorage` | Substituído por SSO central OIDC/PKCE S256 (`satortenet-account`) + cookie `__Host-satortenet_session` | `worker/auth.ts` + `authWorker.test.ts` + live `/api/v1/sso/authorize` |
| `/q/preview-ID` divergente de `/q/ID` | ID opaco de 128 bits gerado no servidor; mesma URL canônica no QR, painel e resolver; prévia anônima nunca exibe URL falsa | `security:scan` + `likify.spec.ts` |
| Toasts de sucesso apesar de falha | Mutações aguardam commit real no Postgres (CAS `version` + `Idempotency-Key`); falha preserva revisão anterior e exibe toast de erro | `linksApiAndSecurity.test.ts` + `DashboardApp.tsx` |
| Encoder QR fixo 5-L / 105 bytes | Biblioteca `qrcode` (MIT) com seleção automática de versão/máscara, 4 módulos quiet zone, SVG XML válido + PNG | `qrIndependentDecode.test.ts` + `src/domain/qr/generator.ts` |
| Validação URL/WhatsApp apenas no cliente | `urlPolicy.ts` anti-SSRF/open-redirect + `libphonenumber-js` E.164 executados no cliente e revalidados no servidor a cada mutação | `urlPolicy.test.ts` + `whatsapp.test.ts` |
| Upload base64 local sem verificação | Bucket R2 privado (`MEDIA_BUCKET`), inspeção mágica/dimensões (`inspectImageHeader`), remoção binária de `EXIF`/`XMP `/`ICCP` (`stripWebpMetadata`), `/m/:assetId` revogável | `mediaSecurity.test.ts` + `profilesAndModerationApi.test.ts` |
| Limites 3/1/1 locais, sem moderação/métricas | Quotas transacionais no Postgres (`pg_advisory_xact_lock` + índice único parcial), `/api/v1/reports` (`429` rate limit), métricas filtradas (`HEAD`/bots/prefetch) | `db/001`, `db/002`, `bench:staging` |
| Navegação hash sem SEO real | Astro 5 SSG com 20 páginas estáticas, URLs amigáveis, canonical, Open Graph, `sitemap.xml`, `robots.txt` e `blog/feed.xml` (6 guias originais) | `homologation.spec.ts` |

---

## 4. Verificações Manuais Pendentes do Titular (antes de produção pública)

Como ambiente automatizado não substitui câmera física nem caixa de entrada real de e-mail:

1. **Leitura física de QR impresso:** imprimir 1 QR estático (`vCard`) e 1 QR dinâmico de staging (`https://likify-staging.smkahrun01.workers.dev/q/<id>`) e testar câmera nativa em iOS e Android (incluindo pós-edição `A → B`).
2. **1 fluxo interativo completo de login OTP em staging:** acessar `https://likify-staging.smkahrun01.workers.dev/entrar`, autenticar com e-mail real via `account.satortenet.com`, publicar 1 QR dinâmico + 1 cartão digital com foto e baixar `.vcf` em iOS/Android.
3. **Revisão e merge do PR no `7venbox`:** `https://github.com/jukazilli/7venbox/pull/new/feat/register-likify-product` (`main` ainda não foi alterada).
4. **Configuração de alertas de monitoramento** (uptime externo em `/api/v1/health` e alerta de `5xx`/CU-h Neon).
5. **Revisão jurídica/LGPD final** dos textos de `/privacidade` e `/termos` antes de abertura comercial ampla.

---

## 5. Evoluções Intencionais vs Protótipo R05 Congelado

- Protótipo congelado `docs/design/prototypes/likify/r05/` intacto (**`18/18` SHA-256 exatos**).
- Identidade visual preservada: `--violet: #4f46e5`, `--ink: #171b2f`, verde menta, fonte Poppins local (`woff2`), imagens WebP aprovadas e logo `likify.`.
- Evoluções estritamente funcionais/de segurança:
  - Remoção de `Continuar demonstração` e `/q/preview-*`.
  - Adição das rotas reais `/entrar`, `/painel`, `/denunciar`, `/sobre`, `/privacidade`, `/termos`, `/q/:id`, `/c/:id`, `/c/:id.vcf`, `/p/:id`, `/m/:assetId`.
  - Substituição de `dangerouslySetInnerHTML` por `<img src="data:image/svg+xml;charset=utf-8,..." />`.
  - Todos os estados `:hover` encapsulados em `@media (hover: hover)` para uso touchscreen nativo.

---

## 6. Comando de Lançamento em Produção (NÃO executado — somente após aprovação)

Quando o titular autorizar explicitamente o deploy em `likify.satortenet.com`:

```powershell
# 1. Garantir variáveis de build de produção (PUBLIC_ROBOTS_POLICY=index,follow, PUBLIC_SITE_URL=https://likify.satortenet.com)
# 2. Build + deploy apenas após merge e aprovação:
pnpm build
$env:WRANGLER_HIDE_BANNER='true'
npx wrangler deploy --env production
```
