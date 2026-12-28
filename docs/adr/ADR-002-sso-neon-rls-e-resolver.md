# ADR-002: SSO Central (`satortenet-account`), Neon PostgreSQL com FORCE RLS e Resolver `/q/:public_id`

- **Status:** Implementado localmente nas Fatias 2–3 (provisionamento remoto e PR no `7venbox` aguardam autorização explícita)
- **Escopo:** `worker/auth.ts`, `worker/db.ts`, `worker/linksStore.ts`, `worker/linksApi.ts`, `worker/resolver.ts`, `db/001_likify_dynamic_links.sql`, `scripts/db-cli.mjs`, `src/domain/links/`, `/entrar`, `/painel`
- **Referências:** [ADR-001](ADR-001-arquitetura-base-e-limites-likify.md), `docs/discovery/LIKIFY_R06_Engenharia_Seguranca_e_Regras_de_Acesso.md`, `docs/discovery/SATORTENET_APP_CONTRACT_v1_0_snapshot.md`

## 1. Autenticação Central SSO (OIDC Authorization Code + PKCE S256)

Seguindo exatamente o contrato `SATORTENET_APP_CONTRACT` v1.0 do ecossistema Satortenet:

- **Sem tabela de usuários/senhas no Likify:** toda identidade pertence ao `satortenet-account` (`account.satortenet.com`).
- **Service Binding (`ACCOUNT_SERVICE`):**
  - `POST https://account.internal/api/v1/internal/sessions/exchange`
  - `POST https://account.internal/api/v1/internal/sessions/verify`
  - `POST https://account.internal/api/v1/internal/sessions/revoke`
- **Cookies host-only obrigatórios:**
  - Sessão: `__Host-satortenet_session` (`Path=/; HttpOnly; Secure; SameSite=Lax`, **sem** `Domain`).
  - Transitório OIDC: `__Host-satortenet_likify_oidc` (`Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600`).
- **Produto gratuito:** `verifySession` valida `authenticated === true` e UUID válido do usuário, mas **não** exige `hasActiveEntitlement`.
- **CSRF obrigatório em todas as mutações autenticadas:** validação estrita de `Origin === requestUrl.origin` (ou `Sec-Fetch-Site === 'same-origin'` quando `Origin` não estiver presente).
- **Prevenção de Open Redirect:** `returnTo` aceita apenas caminhos relativos internos iniciando com `/` (rejeitando `//`, `://`, `\`, caracteres de controle e `/api/`).

## 2. Banco de Dados Neon PostgreSQL + Defesa em Profundidade (FORCE RLS)

O Likify utiliza banco Neon próprio via Cloudflare Hyperdrive (`caching.disabled = true`) e driver `pg` (`nodejs_compat`), com **duas roles de privilégio mínimo** (`NOLOGIN NOBYPASSRLS`):

1. **`likify_app` (rotas autenticadas `/api/v1/links*`):**
   - Opera sempre dentro de transação com `SET LOCAL ROLE likify_app` e `set_config('app.current_user_id', $1, true)`.
   - Todas as tabelas possuem `ENABLE` e `FORCE ROW LEVEL SECURITY` isolando estritamente por `owner_user_id`.
   - `likify_link_revisions` e `likify_audit_events` são **append-only** (triggers + grants sem `UPDATE`/`DELETE`).
   - `likify_public_ids` **nunca** permite `DELETE` nem reativar um `tombstone` (trigger `prevent_public_id_reuse()`).
2. **`likify_resolver` (rota pública `GET`/`HEAD /q/:public_id`):**
   - Somente `SELECT` em `likify_public_ids`, `likify_dynamic_links`, `likify_link_revisions`.
   - `SELECT, INSERT, UPDATE` restrito a `likify_daily_metrics` para agregação diária sem PII.
   - **Independência total de SSO:** o resolver público nunca chama `ACCOUNT_SERVICE`.

## 3. Invariantes do Resolver e QR Dinâmico

- **Entidade única:** QR Code dinâmico e link curto compartilham o mesmo `public_id` (mínimo 96 bits / padrão 128 bits = 16 bytes em base64url sem padding, 22 caracteres).
- **URL canônica única:** `${origin}/q/${publicId}` gerada por `buildCanonicalShortUrl` — mesma URL usada no QR baixado, no painel e no resolver. Nunca há `/q/preview-*` distribuível.
- **Quota transacional (`3` QR dinâmicos por conta):** serializada com `pg_advisory_xact_lock` por `owner_user_id`, contando estados `active` e `paused`; `deleted` libera quota sem reciclar o `public_id`.
- **CAS (`409 Conflict`) e Idempotência:** edições de destino e rollbacks exigem `expectedVersion`, validam novamente o destino contra a política anti-SSRF/phishing e criam uma nova revisão imutável (`rev_number + 1`). `Idempotency-Key` evita duplicações em retries de rede.
- **Resolução `no-store`:**
  - `active` + `url`/`whatsapp` → `302 Found` com `Cache-Control: no-store, no-cache, must-revalidate` (nunca `301`/`308`).
  - `active` + `text` → `200 OK` HTML escapado contra XSS, sem anúncios.
  - `paused`/`suspended` → `423 Locked` genérico (sem vazar destino).
  - `deleted`/`tombstone` → `410 Gone` genérico (sem vazar destino).
  - Inexistente/formato inválido → `404 Not Found`.
  - Indisponibilidade de banco → `503 Service Unavailable`.
  - Parâmetros de query (`?url=...`) são **totalmente ignorados**.
- **Métricas honestas:** `HEAD`, prefetch (`Purpose`/`Sec-Purpose`/`X-Purpose`) e bots conhecidos (`WhatsApp/`, `facebookexternalhit`, `Googlebot`, etc.) não incrementam `likify_daily_metrics`. A gravação roda em `ctx.waitUntil` com `try/catch` isolado para nunca bloquear a resolução.

## 4. Registro Coordenado no `7venbox` (aplicado em `feat/register-likify-product`)

Aplicado na branch `feat/register-likify-product` de `c:\projetos\7venbox` (aguardando merge em `main` via PR; `satortenet-account` já publicado para habilitar SSO em staging):

1. `packages/db/migrations/017_add_likify_product.sql`: replica `015_add_rekfy_product.sql` adicionando `'likify'` nas `CHECK` constraints (mantendo `'linka'` apenas como legado oculto para integridade histórica) — aplicada nos bancos Neon `staging`, `test` e `production`.
2. `packages/auth-core/src/types.ts`: `'likify'` adicionado em `ProductId` (com comentário marcando `'linka'` como legado).
3. `packages/auth-core/src/products.ts`: `'likify'` adicionado (`accentColor: '#4F46E5'`, `accessModel: 'free'`, `status: 'coming_soon'`, `supportsEditorial: true`, `supportsMcp: true`, `supportsEntitlement: false`, `showInHub: false`, `showInAccount: false`, `showInPanel: true`) e `'linka'` desativado (`showInHub: false`, `showInAccount: false`, `showInPanel: false`, `supportsEditorial: false`, `supportsMcp: false`).
4. `apps/account/worker/index.ts`: `likify` registrado em `SSO_ALLOWED_CLIENTS` (`https://likify.satortenet.com`, `https://likify-staging.smkahrun01.workers.dev`, `http://127.0.0.1:4329`, `http://localhost:4329`) e `'Suporte Likify'` adicionado em `CONTACT_ALLOWED_TOPICS`.
5. Guardrails anti-mistura adicionados em `AGENTS.md`, `GEMINI.md` e `docs/architecture/SATORTENET_APP_CONTRACT.md`.
