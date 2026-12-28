# ADR-003: Cartões Digitais, Páginas de Links, Pipeline Seguro de Mídia R2 e Moderação

- **Status:** Implementado localmente nas Fatias 4–5 (provisionamento R2/Neon e deploy aguardam autorização explícita)
- **Escopo:** `db/002_likify_profiles_media_moderation.sql`, `src/domain/profiles/`, `src/domain/media/`, `worker/profilesStore.ts`, `worker/profilesApi.ts`, `worker/mediaApi.ts`, `worker/publicProfile.ts`, `worker/moderationApi.ts`, `ProfileEditorApp.tsx`, `/denunciar`
- **Referências:** [ADR-001](ADR-001-arquitetura-base-e-limites-likify.md), [ADR-002](ADR-002-sso-neon-rls-e-resolver.md), `docs/discovery/LIKIFY_R06_Engenharia_Seguranca_e_Regras_de_Acesso.md`

## 1. Modelo de Dados e Quotas (`002_likify_profiles_media_moderation.sql`)

- **`likify_media_assets`:** armazena apenas metadados de imagens WebP derivadas (`bytes_size <= 184320`, `width <= 960`, `height <= 512`, `sha256`, `r2_key` aleatório com UUID). Nenhum binário fica no PostgreSQL.
- **`likify_profiles`:** entidade única para `card` (cartão digital) e `bio` (página de links), vinculada a `likify_public_ids` com tombstone irreversível. Um índice único parcial `(owner_user_id, kind) WHERE status <> 'deleted'` garante no banco a quota de **1 cartão e 1 página de links por conta**.
- **`likify_profile_revisions`:** revisões imutáveis (append-only via trigger `prevent_profile_revision_mutation()`). Cada edição cria nova revisão e incrementa `version` (CAS `409`).
- **`likify_moderation_reports`:** denúncias públicas com `reporter_ip_hash` (SHA-256, nunca IP em texto puro), rate limit de 5 envios em 15 minutos e auditoria.
- Todas as novas tabelas possuem `ENABLE` + `FORCE ROW LEVEL SECURITY` isolando por `owner_user_id` para `likify_app`, enquanto `likify_resolver` tem apenas `SELECT` mínimo para renderização pública.

## 2. Pipeline de Mídia Compatível com Cloudflare Workers (R2 Privado)

Como `sharp` depende de binários nativos (`libvips`) indisponíveis no runtime V8 dos Cloudflare Workers, a estratégia segura para o MVP é:

1. **Otimização WebP no cliente:** redimensiona em `<canvas>` para até `512×512` (avatar) ou `960×400` (capa), comprimindo em WebP até `<= 180 KiB` (entrada bruta máxima `8 MiB`).
2. **Validação e sanitização server-side no Worker (`POST /api/v1/media`):**
   - Exige sessão verificada (`401`) e CSRF (`403`).
   - Lê os **magic bytes e dimensões reais pré-decode** (`inspectImageHeader`), aceitando exclusivamente `WebP` (rejeitando SVG, HTML, PDF, buffers truncados ou dimensões acima de `512×512` / `960×400` ou `16 MP`).
   - Executa **`stripWebpMetadata(bytes)`**: parser binário RIFF/WEBP puro que remove integralmente chunks `EXIF`, `XMP ` e `ICCP`, limpa os flags de metadata no header `VP8X` e recalcula o tamanho RIFF antes de persistir.
   - Grava no bucket R2 privado (`MEDIA_BUCKET`) sob chave aleatória `likify/<kind>/<uuid>.webp`.
3. **Entrega revogável (`GET /m/:assetId`):** verifica no banco se o asset está `active` (ou pertence ao dono autenticado). Ao substituir imagem ou excluir perfil, o asset é marcado como `deleted` e o objeto R2 é removido (`MEDIA_BUCKET.delete`).
4. **Evolução futura opcional:** se for necessário aceitar upload bruto server-side de JPG/PNG sem `<canvas>`, avaliar Cloudflare Images Binding (`env.IMAGES`) mediante aprovação de billing.

## 3. Páginas Públicas (`/c/:publicId`, `/c/:publicId.vcf`, `/p/:publicId`) e Moderação

- Renderizadas server-side no Worker com os 4 temas (`light`, `dark`, `mint`, `violet`) e 2 layouts (`classic`, `minimal`) aprovados no R05.
- **Cabeçalhos obrigatórios:** `X-Robots-Tag: noindex, nofollow`, `Cache-Control: no-store, no-cache, must-revalidate`, `Referrer-Policy: no-referrer`, CSP restritiva e **zero anúncios**.
- **vCard 3.0 (`/c/:publicId.vcf`):** gerado exclusivamente a partir dos campos publicados preenchidos, com UTF-8, `\r\n`, escape rigoroso e aviso de que agendas que já importaram o contato não sincronizam automaticamente.
- **QR dinâmico → Cartão/Bio:** no resolver `/q/:publicId`, destinos `card`/`bio` validam via `resolveOwnedActiveProfile` se o perfil pertence ao mesmo `owner_user_id` do link e está `active`, retornando `302` (`no-store`) para `/c/:profilePublicId` ou `/p/:profilePublicId` (ou `423` se despublicado/pausado).
- **Denúncia (`/denunciar` + `POST /api/v1/reports`):** acessível sem login, rate-limited por hash de IP, sem vazar se um identificador existe ou qual é seu destino.
