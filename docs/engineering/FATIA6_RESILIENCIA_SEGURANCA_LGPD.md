# Fatia 6 — Resiliência, Carga, Backup/Restore, Segurança, Custos e LGPD

- **Data de medição:** 2026-12-28
- **Ambiente medido:** Staging (`https://likify-staging.smkahrun01.workers.dev`) + Neon PostgreSQL staging (`sa-east-1`)
- **Escopo:** Evidências reais da arquitetura Cloudflare Workers + Hyperdrive + Neon PostgreSQL + R2 privado + `satortenet-account` SSO (`SATORTENET_APP_CONTRACT` v1.0).
- **Aviso de transparência:** Todos os números de latência, propagação e restore abaixo foram **medidos diretamente**. Projeções de custo em 1k/10k/100k/1M resoluções/mês são **estimativas de planejamento**, não aprovação de gasto nem SLA contratual.

---

## 1. Benchmark Real em Staging (`pnpm bench:staging`)

Comando executado: `node scripts/benchmark-resolver.mjs` (exit code `0`) contra `https://likify-staging.smkahrun01.workers.dev` com `public_id` sintético de 128 bits (`N4FgDjNw08NyDNLpwKvnVw`, imediatamente colocado em `tombstone` ao final).

### 1.1 Latência de Resolução Concorrente (`GET /q/:public_id`)

| Métrica | Valor Medido |
|---|---|
| Warmup | `5` requisições sequenciais |
| Requisições medidas | `60` (`6` lotes × `10` concorrentes) |
| Taxa de erro | **`0 / 60` (`0%`)** |
| Status `302 Found` | `100%` (`all302: true`) |
| Header `Cache-Control: no-store` | `100%` (`allNoStore: true`) |
| `min` | `90,40 ms` |
| **`p50`** | **`140,92 ms`** |
| **`p95`** | **`181,42 ms`** |
| `p99` | `263,55 ms` |
| `max` | `263,55 ms` |

### 1.2 Invariantes Funcionais e de Segurança Validados Live

| Cenário | Resultado Real |
|---|---|
| Health Check (`GET /api/v1/health`) | `200 OK` — `db: "connected"`, `likifyAppRole: true`, `ssoBound: true`, `mediaBound: true` |
| Adulteração de query (`?url=https://evil.example`) | `302 Found` para destino salvo (`https://example.com/likify-bench-a`), `no-store` |
| Propagação de troca `A → B` | **`170,76 ms`** (meta de laboratório: `<= 5000 ms`) |
| Troca `B → Texto` com `<script>alert("xss")</script>` | `200 OK`, `no-store`, `X-Robots-Tag: noindex, nofollow`, `<script>` escapado |
| Filtro de métricas (`HEAD`, `Googlebot`, `WhatsApp`, `Sec-Purpose: prefetch`) | `beforeHits = 68`, `afterHits = 68` (exatamente as 68 leituras humanas contabilizadas; 0 falsos positivos de bot/HEAD/prefetch) |
| Estado `paused` | `423 Locked` (sem vazamento do destino anterior) |
| Estado `deleted` / `tombstone` | `410 Gone` (sem vazamento do destino anterior) |
| ID inexistente | `404 Not Found` |

> **Nota metodológica:** A medição foi executada a partir da máquina local no Brasil até o edge de São Paulo (`GRU`) e Neon `sa-east-1`, com `caching.disabled = true` no Hyperdrive. Picos ocasionais de cold start do Neon (scale-to-zero) podem elevar a primeira requisição após ociosidade prolongada.

---

## 2. Backup, Restore Real e Metas de RPO/RTO/SLO

Comando executado: `node scripts/verify-backup-restore.mjs` (exit code `0`) no banco Neon staging.

| Métrica | Resultado Real |
|---|---|
| Tabelas verificadas | `9 / 9` (`likify_public_ids`, `likify_media_assets`, `likify_dynamic_links`, `likify_link_revisions`, `likify_profiles`, `likify_profile_revisions`, `likify_daily_metrics`, `likify_audit_events`, `likify_moderation_reports`) |
| Linhas exportadas e restauradas | `8 / 8` em schema isolado (`likify_restore_verify_*`) |
| Integridade canônica SHA-256 | **`9 / 9` tabelas idênticas** (`hashMatch: true`) |
| Trigger `prevent_public_id_reuse()` pós-restore | **Ativo** (`ERRCODE 23514` confirmado) |
| Duração do backup lógico | `1101,00 ms` |
| Duração do restore em schema limpo (migrations `001`+`002` + carga FK-safe) | `2162,47 ms` |
| Limpeza do schema temporário | `true` (`DROP SCHEMA ... CASCADE`) |

### Metas Operacionais Internas (NÃO são SLA comercial)

| Indicador | Meta Interna Beta | Mecanismo Real |
|---|---|---|
| **RPO** | `<= 24 h` (Free) / `<= 5 min` (Launch PITR) | Histórico Point-in-Time nativo do Neon + export lógico `db:verify-restore` |
| **RTO** | `< 30 min` operacional | Restore de branch PITR no Neon ou replay de migrations + dump lógico (`2,16 s` em base pequena de staging) |
| **Propagação `A → B`** | `<= 5 s` (meta lab) | Medido `170,76 ms` com `Cache-Control: no-store` e Hyperdrive sem cache |
| **Disponibilidade do resolver** | Best-effort beta (objetivo 99,5%+) | Independente de SSO (`ACCOUNT_SERVICE`) e falha de analytics (`waitUntil` isolado) |

---

## 3. Modelo de Custos Operacionais (Estimativa — NÃO autorização de gasto)

Teto histórico compartilhado do ecossistema Satortenet: **R$ 150,00 / mês** (a confirmar pelo titular). Câmbio de referência ilustrativo: US$ 1 ≈ R$ 5,50–6,00.

| Cenário mensal (resoluções `/q/`) | Cloudflare Workers | Hyperdrive | Neon PostgreSQL | Cloudflare R2 (2×180 KiB/perfil) | Total estimado/mês |
|---|---|---|---|---|---|
| **1.000** (beta inicial) | Free (100k req/dia) | Incluído | Free (191,9 CU-h / 0,5 GB) | Free (10 GB, 1M A, 10M B) | **R$ 0** |
| **10.000** (pequenos negócios) | Free | Incluído | Free | Free | **R$ 0** |
| **100.000** (tração orgânica) | Free (~3,3k/dia) | Incluído | Free (monitorar CU-h) | Free | **R$ 0** |
| **1.000.000** (~33k/dia) | Free ou Paid US$ 5 | Incluído | Launch (~US$ 15–19 se >191 CU-h) | Free–US$ 1 | **~US$ 5–25 (~R$ 30–150)** |

- **Premissas de mídia:** cada perfil publicado usa no máximo `1` avatar + `1` capa (`<= 180 KiB` cada = `<= 360 KiB`). 1.000 perfis completos consomem `< 360 MB` (`< 3,6%` do Free Tier R2 de 10 GB).
- **Fronteira de monetização:** AdSense permanece **proibido** em `/q/*`, `/c/*`, `/p/*`, `/painel`, `/entrar` e `/denunciar`. Receita eventual de blog/ferramentas estáticas não garante custeio do resolver.

---

## 4. Segurança, Scan Estático e Auditoria de Dependências

### 4.1 `pnpm security:scan` — **`5 / 5 PASS`**

| Verificação | Resultado |
|---|---|
| `tracked_secret_files` | PASS (`143` arquivos inspecionados; zero `.env`, `.pem`, `.key`) |
| `secret_pattern_scan` | PASS (`0` segredos potenciais encontrados) |
| `mobile_no_unguarded_hover` | PASS (`2` arquivos CSS — todo `:hover` protegido por `@media (hover: hover)`) |
| `r05_r06_anti_regressions` | PASS (`66` arquivos limpos — zero `/q/preview-`, `demoLogin`, `dangerouslySetInnerHTML`, legado `linka`, `adsbygoogle`, ou `301`/`308`) |
| `r05_prototype_sha256` | PASS (`18 / 18` arquivos congelados R05 com SHA-256 exato) |

> **Correção de segurança adicional aplicada nesta fatia:**
> - Os 3 usos de `dangerouslySetInnerHTML` (SVG de QR Code interno) em `DynamicDemoSection.tsx`, `DashboardApp.tsx` e `QrGeneratorWizard.tsx` foram substituídos por `<img src="data:image/svg+xml;charset=utf-8,..." />`.
> - Durante a verificação Playwright, foi descoberto e corrigido um bug real em `src/domain/qr/generator.ts`: o atributo XML `shape-rendering="crispEdges"` era duplicado na tag `<svg>`, o que invalidava o XML em renderizadores estritos (`<img>`). Agora é validado e emitido exatamente uma vez com `xmlns` garantido.

### 4.2 `pnpm audit --prod` — Análise de Runtime vs Build-Time

- **Runtime (Cloudflare Worker + Browser):**
  - `zod` foi atualizado de `3.25.76` para **`4.6.6`** (dependência direta usada em `src/domain/profiles/validation.ts` e `src/domain/qr/payloads.ts`), mitigando a vulnerabilidade `high` no runtime.
  - **Zero** vulnerabilidades conhecidas nas demais dependências diretas de runtime (`pg`, `qrcode`, `libphonenumber-js`, `lucide-react`, `react`, `react-dom`).
- **Alertas residuais estritamente build-time SSG (`27` advisories: `1 critical`, `8 high`, `14 moderate`, `4 low`):**
  - Origem: `astro@5.18.2` (e seus transitivos `sharp`, `domutils`, `css-what`, `esbuild`, `zod@3.25.76`).
  - **Impacto real em produção:** **Nenhum no runtime do Worker.** O Likify compila com `output: "static"` e faz deploy apenas dos arquivos HTML/CSS/JS estáticos em `dist/` servidos pelo Worker customizado; o runtime do Astro, `@astrojs/node` e `sharp` nunca são executados em produção nem expostos à internet.
  - **Plano de remediação coordenado (P1/P2):** migrar `astro` `5 → 7` em ciclo coordenado para todo o ecossistema `7venbox` (já que `tic`, `hub`, `account`, `painel` e `likify` compartilham `astro ^5.16.6`).

### 4.3 Threat Model (STRIDE + R06 §4)

| Ameaça | Controle Implementado | Evidência |
|---|---|---|
| Spoofing / Sequestro de sessão | OIDC Authorization Code + PKCE S256 via `ACCOUNT_SERVICE`; cookie `__Host-satortenet_session` host-only `HttpOnly; Secure; SameSite=Lax`; CSRF (`Origin`/`Sec-Fetch-Site`) | `authWorker.test.ts` + SSO live validado |
| Tampering / Acesso cruzado (Conta A → B) | Autorização owner server-side + `ENABLE`/`FORCE ROW LEVEL SECURITY` (`likify_app` `NOBYPASSRLS`) + CAS `version` (`409`) | `db:verify-rls` (`10/10` PASS) + `linksApiAndSecurity.test.ts` |
| Open Redirect / SSRF / Phishing | `urlPolicy.ts` bloqueia esquemas não-HTTP(S), credenciais, hosts internos e loops; resolver ignora `?url=`; sem fetch de URLs externas; `/denunciar` com rate limit `5/15m` | `urlPolicy.test.ts` + `bench:staging` |
| XSS / SVG malicioso / EXIF | Zero `dangerouslySetInnerHTML`; escape HTML estrito em `/q/:id`, `/c/:id`, `/p/:id`; `inspectImageHeader` bloqueia SVG/HTML/PDF/pixel-bombs; `stripWebpMetadata` remove `EXIF`/`XMP `/`ICCP` | `security:scan` + `mediaSecurity.test.ts` + `bench:staging` |
| Repudiation / Reuso de QR impresso | `likify_audit_events` + `likify_link_revisions` + `likify_profile_revisions` append-only; `likify_public_ids` tombstone irreversível | Triggers Postgres + `db:verify-restore` |
| Denial of Service / Abuso | Quotas transacionais (`pg_advisory_xact_lock`, `3` QRs / `1` cartão / `1` bio); rate limit em `/api/v1/reports` (`429`); analytics em `waitUntil` isolado | `linksApiAndSecurity.test.ts` + `profilesAndModerationApi.test.ts` |

---

## 5. Mapeamento LGPD (Operacional — NÃO constitui parecer ou certificação jurídica)

| Dado | Finalidade | Base legal provável | Retenção |
|---|---|---|---|
| `owner_user_id` (UUID opaco vindo do `satortenet-account`) | Propriedade dos recursos e isolamento RLS | Execução de contrato (Art. 7º, V) | Enquanto a conta existir |
| Destinos de QR / dados de cartão/bio publicados pelo usuário | Renderização e redirecionamento solicitados pelo titular | Execução de contrato / consentimento na publicação | Até edição ou exclusão pelo titular |
| Imagens de perfil/capa (WebP sem metadados EXIF) | Exibição no cartão/bio | Execução de contrato | Até substituição ou exclusão (`DELETE` físico no R2 + marcação `deleted`) |
| `likify_daily_metrics` (data, `revision_id`, contagem) | Estatísticas agregadas sem PII, sem IP, sem cookie | Legítimo interesse (Art. 7º, IX) | 90 dias (candidato) |
| `reporter_ip_hash` em `likify_moderation_reports` | Rate limiting e combate a abuso | Legítimo interesse / obrigação legal | Hash SHA-256 (sem IP em texto puro); revisar expurgo periódico |
| `likify_public_ids` em `tombstone` | Impedir redirecionamento de QR impresso para terceiros | Legítimo interesse e segurança do usuário | Permanente, **sem PII** (apenas `public_id`, `entity_kind`, `status`, datas) |

- **Subprocessadores:** Cloudflare (Workers, R2, Hyperdrive, DNS/TLS), Neon (PostgreSQL `sa-east-1`), Resend (via `satortenet-account` para OTP/transacional).
- **Exclusão de conta:** despublica todos os links e perfis do usuário, purga objetos WebP no R2, remove conteúdo textual/URLs e mantém apenas o `tombstone` anônimo em `likify_public_ids` (`410 Gone`) para proteger terceiros que escaneiem QR Codes antigos impressos.
- **Direitos do titular (Art. 18):** canal de contato via `satortenet-account` (`Privacidade / LGPD` e `Suporte Likify`).

---

## 6. Runbook Operacional

### 6.1 Suspender um QR/Perfil por abuso ou phishing
```sql
-- Executar como owner no Neon (registra motivo e impede reativação pelo dono)
UPDATE likify_dynamic_links
   SET status = 'suspended', suspended_reason = 'Phishing confirmado — denúncia #<id>'
 WHERE public_id = '<PUBLIC_ID>';

INSERT INTO likify_audit_events (owner_user_id, entity_id, actor_user_id, action, metadata)
SELECT owner_user_id, id, '<ADMIN_UUID>'::uuid, 'link_suspended', jsonb_build_object('reason', 'abuse')
  FROM likify_dynamic_links WHERE public_id = '<PUBLIC_ID>';
```
O resolver passa a responder `423 Locked` imediatamente (`Cache-Control: no-store`).

### 6.2 Revogar uma mídia (`/m/:assetId`)
Atualizar `status = 'deleted', deleted_at = now()` em `likify_media_assets` e remover o objeto no R2 (`wrangler r2 object delete`). O endpoint `/m/:assetId` passa a responder `404`.

### 6.3 Rollback de deploy do Worker
```powershell
$env:WRANGLER_HIDE_BANNER='true'
npx wrangler rollback --env production   # ou sem --env para staging
```

### 6.4 Alertas Recomendados antes de escalar tráfego
- Uptime monitor externo em `GET /api/v1/health` (intervalo 1–5 min).
- Alerta Cloudflare Observability: taxa de `5xx > 1%` ou `p95 > 500 ms` por 5 min.
- Alerta de orçamento Neon (`CU-h` > 75% do limite do plano) e R2 (`storage` > 7 GB).
- Revisão periódica da fila `SELECT * FROM likify_moderation_reports WHERE status = 'open' ORDER BY created_at;`.
