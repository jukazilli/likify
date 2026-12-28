# Likify — Diretrizes Permanentes para Agentes e Engenharia

## 1. Identidade Oficial e Regra Anti-Mistureba (OBRIGATÓRIA)

- **Identificador oficial do produto:** `likify`
- **Domínio de produção previsto:** `likify.satortenet.com`
- **Repositório independente:** `https://github.com/jukazilli/likify` (público — **não** usar `git submodule` no `7venbox`, **não** gravar segredos ou dados reais).
- **`linka` é APENAS legado histórico** mantido exclusivamente em `CHECK` constraints antigas do banco central do `7venbox` para evitar quebra de registros legados. **Nunca** utilize `linka` em código novo, rotas, nomes de cookies, variáveis de ambiente, tabelas, componentes, testes, artigos ou textos de interface do Likify.
- **Isolamento de produtos Satortenet:** o Likify é uma aplicação 100% independente. **Jamais** misture código, rotas, regras de negócio, cookies ou bancos de `Tic`, `Festi`, `Rekfy`, `MyFitPenPal` ou `Ingify` neste repositório.

## 2. Fontes de Verdade (Ordem de Precedência)

1. **`PROMPT_GEMINI_LIKIFY_R07.md`** — escopo, fatias, requisitos de handoff e Definition of Done.
2. **`docs/discovery/LIKIFY_R06_Engenharia_Seguranca_e_Regras_de_Acesso.md`** — prevalece em segurança, autorização, arquitetura, mídia, limites e gates.
3. **`docs/discovery/LIKIFY_R03_PRD_e_Regras_de_Negocio.md`** e **`LIKIFY_R03_Estrategia_Editorial_Blog_SEO.md`** — regras de negócio e estratégia editorial.
4. **`docs/adr/`** — decisões arquiteturais versionadas do Likify (começando por [ADR-001](docs/adr/ADR-001-arquitetura-base-e-limites-likify.md)).
5. **`docs/design/prototypes/likify/r05/`** — referência visual congelada e **imutável**. Nunca edite arquivos dentro dessa pasta nem importe código dela no bundle de produção.

## 3. Regras de Engenharia e Qualidade

- **Stack:** Astro 5 (SSG) + islands React 19 + TypeScript strict (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`) + Cloudflare Worker (`nodejs_compat`) + Neon PostgreSQL (Fatia 2+) + Cloudflare R2 privado (Fatia 4+).
- **Fronteiras limpas:**
  - `src/domain/`: código **100% puro** (sem `window`, `document`, `localStorage`, `sessionStorage`, rede ou relógio implícito).
  - `src/components/`: UI React fiel ao R05 (sem regras de negócio duplicadas).
  - `worker/`: edge runtime, cabeçalhos de segurança, APIs e futuro resolver `/q/:public_id`.
- **Zero simulação:** nunca crie login falso em `localStorage`, URL `/q/preview-*` distribuível, toast de sucesso antes do commit, botões mortos ou métricas inventadas.
- **QR Code real:** use biblioteca madura (`qrcode`, licença MIT) com seleção automática de versão/máscara, quiet zone obrigatória de **4 módulos**, exportação real SVG/PNG e validação com decoder independente nos testes.
- **Segurança:** validação runtime com `zod`, parsing canônico de URLs (`http:`/`https:`, anti-SSRF, sem credenciais, sem self-loops), telefone internacional via `libphonenumber-js`, escape rigoroso em vCard e Wi-Fi, CSP restritivo e zero segredos no Git.
- **Interfaces móveis / touchscreen:** todo efeito `:hover` em CSS deve estar **estritamente** dentro de `@media (hover: hover) and (pointer: fine)`. Use `:active` e `:focus-visible` para feedback de toque e acessibilidade.
- **Infraestrutura e gastos:** nunca provisione recursos pagos, altere DNS, publique em produção, modifique o `7venbox` ou ative AdSense sem autorização explícita do proprietário.

## 4. Verificação Obrigatória Antes de Commit

Execute e confirme saída 0 em:

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm test:e2e
```
