# ADR-001: Arquitetura Base, Governança e Limites Beta do Likify

- **Status:** Aprovado pelo proprietário em 2026-12-28
- **Escopo:** Fundação local (Fatia 1) e alinhamento das Fatias 2–7
- **Referências:** `PROMPT_GEMINI_LIKIFY_R07.md`, `docs/discovery/LIKIFY_R06_Engenharia_Seguranca_e_Regras_de_Acesso.md`, `docs/discovery/LIKIFY_R03_PRD_e_Regras_de_Negocio.md`

## 1. Decisões Confirmadas pelo Proprietário

1. **Visibilidade do repositório:** `jukazilli/likify` permanece **público**. É estritamente proibido commitar segredos, credenciais, tokens, `.env` reais ou dados pessoais (PII).
2. **Coexistência nominal no `7venbox` (para Fatia 2 via PR separado):**
   - O identificador oficial e exclusivo do produto é **`likify`** (`likify.satortenet.com`).
   - O identificador legado **`linka`** permanece oculto apenas nas `CHECK` constraints históricas do `7venbox` para não quebrar registros legados, e nunca é utilizado em código novo do Likify ou em rotas públicas.
   - `AGENTS.md` e `GEMINI.md` reforçam esta regra para evitar confusão por agentes de IA.
3. **Limites Beta do MVP:**
   - **QR Code estático e gerador de WhatsApp:** sem login e sem limite comercial de geração (processamento 100% local no navegador; limites técnicos de payload e segurança).
   - **QR Code dinâmico / link curto:** `3` por conta (entidade única; pausados contam; excluir libera quota sem reciclar `public_id`; rascunhos não consomem quota).
   - **Cartão digital:** `1` por conta.
   - **Página de links (bio):** `1` por conta.
   - **Links por perfil/cartão:** até `20`.
   - **Campos personalizados:** até `15`.
   - **Mídia (Fatia 4):** derivada WebP `<= 180 KiB` (avatar até `512×512`, capa até `960×400`), upload bruto calibrado para **`8 MiB`** (máximo `4096×4096` / `16 MP` validados antes do decode).
   - **Histórico de revisões:** `20` revisões por recurso ou `90` dias.
   - **Leituras públicas (`/q/:public_id`):** sem limite comercial artificial que quebre códigos impressos; proteção anti-abuso e monitoramento de custo na Fatia 6.

## 2. Decisões de Arquitetura Técnica (Fatia 1)

- **Monólito modular** em TypeScript strict (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`).
- **Frontend SEO & Ferramentas:** Astro 5 (`output: 'static'`, `trailingSlash: 'never'`) + islands React 19 apenas nas áreas interativas. Artigos editoriais não carregam React.
- **Porta local padrão:** `4329` (evitando colisão com `tic:4321`, `hub:4323`, `account:4327`, `festi:4328`).
- **Edge Runtime:** Cloudflare Worker (`nodejs_compat`) servindo Static Assets + `GET/HEAD /api/v1/health` com headers de segurança e CSP restritivo.
- **Biblioteca QR Code:** `qrcode` (MIT) com seleção automática de versão e máscara, nível de correção de erro `M` por padrão e margem silenciosa obrigatória de **4 módulos** (`QR_QUIET_ZONE_MODULES = 4`).
- **Decoder independente de teste:** `pngjs` (MIT) + `jsqr` (Apache-2.0) validando leitura real de PNGs gerados para todos os 6 tipos de payload, incluindo UTF-8 acentuado e vCard > 200 bytes.
- **Validação de telefone:** `libphonenumber-js` (MIT) em formato E.164 (substituindo regex aproximada do R05).
- **Validação runtime de schemas:** `zod` (MIT).
- **Tipografia e ativos visuais:** Poppins WOFF2 local (OFL-1.1) e imagens WebP aprovadas copiadas de `docs/design/prototypes/likify/r05/assets/` para `public/assets/`. Os arquivos originais em `docs/design/prototypes/likify/r05/` permanecem intocados.
- **Design touchscreen-safe:** todos os efeitos `:hover` ficam restritos a `@media (hover: hover) and (pointer: fine)`.

## 3. O que NÃO faz parte da Fatia 1

- Autenticação SSO contra `satortenet-account` (Fatia 2).
- Banco Neon PostgreSQL e migrations RLS (Fatias 2–3).
- Resolver público `/q/:public_id` e gestão autenticada de QR dinâmicos (Fatia 3).
- Editor persistido de cartão/bio e upload R2 (Fatia 4).
- Integração editorial remota com `painel.satortenet.com` e moderação (Fatia 5).
- Provisionamento Cloudflare, DNS, AdSense ou deploy comercial.
