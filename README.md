# Likify — Satortenet

Plataforma independente do ecossistema **Satortenet** (`likify.satortenet.com`) para geração de QR Codes estáticos e dinâmicos, links curtos, QR Codes de WhatsApp, cartões de visita digitais (vCard) e páginas de links.

> **Referência visual congelada:** `docs/design/prototypes/likify/r05/index.html` (integridade conferida via `PROTOTYPE_SHA256SUMS.txt` — **18/18** arquivos). Não modifique o protótipo congelado nem os arquivos em `docs/discovery/`.

## Stack

- **Frontend / SEO:** Astro 5 (SSG) + React 19 + TypeScript strict + CSS com tokens R05 e Poppins local
- **Backend / Resolver:** Cloudflare Worker + Static Assets + Hyperdrive (`caching: disabled`)
- **Banco de dados:** Neon PostgreSQL (`ENABLE` + `FORCE ROW LEVEL SECURITY`, roles `likify_app` e `likify_resolver`)
- **Mídia:** Cloudflare R2 privado + inspeção de cabeçalho + remoção binária de metadados `EXIF`/`XMP `/`ICCP`
- **Identidade:** SSO central `satortenet-account` (`OIDC Authorization Code + PKCE S256` via Service Binding `ACCOUNT_SERVICE`)

## Scripts Principais

```sh
pnpm dev                  # Servidor local Astro em http://127.0.0.1:4329
pnpm check                # format:check + lint + typecheck + security:scan + vitest + build
pnpm test:e2e             # Playwright + axe-core WCAG 2.2 AA (likify.spec.ts + homologation.spec.ts)
pnpm security:scan        # Verifica segredos, CSS :hover mobile, anti-regressões R05/R06 e SHA-256 R05
pnpm db:status            # Status das migrations Neon staging (.env)
pnpm db:migrate           # Aplica migrations em staging
pnpm db:verify-rls        # Verifica isolamento FORCE RLS (10/10) em staging
pnpm db:verify-restore    # Backup lógico + restore real em schema isolado (staging)
pnpm bench:staging        # Benchmark de latência, propagação A->B e filtros em staging
pnpm cf:deploy:staging    # Build + deploy para likify-staging
```

Para produção, utilize `db:status:prod`, `db:migrate:prod` e `db:verify-rls:prod` (lê `.env.production`, nunca versionado).

## Ambientes

- **Staging:** `https://likify-staging.smkahrun01.workers.dev` (`noindex, nofollow`)
- **Produção (alvo — aguarda GO/NO-GO explícito):** `https://likify.satortenet.com`

## Documentação de Arquitetura e Homologação

- [Handoff R07](PROMPT_GEMINI_LIKIFY_R07.md)
- [ADR-001 — Arquitetura Base e Limites](docs/adr/ADR-001-arquitetura-base-e-limites-likify.md)
- [ADR-002 — SSO, Neon RLS e Resolver](docs/adr/ADR-002-sso-neon-rls-e-resolver.md)
- [ADR-003 — Perfis, vCard, Mídia R2 e Moderação](docs/adr/ADR-003-perfis-vcard-midia-r2-e-moderacao.md)
- [Fatia 6 — Resiliência, Carga, Backup/Restore, Segurança e LGPD](docs/engineering/FATIA6_RESILIENCIA_SEGURANCA_LGPD.md)
- [Fatia 7 — Homologação e Relatório GO/NO-GO](docs/engineering/HOMOLOGACAO_GO_NO_GO.md)
- Docs de discovery originais: `docs/discovery/` (`R01`, `R02`, `R03`, `R06` e snapshot do contrato Satortenet v1.0)
