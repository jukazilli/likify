# Likify — R06 | Engenharia, segurança e regras de acesso
27/12/2026 • Gate pré-implementação • Design R05 aprovado pelo titular; decisões abaixo candidatas à homologação.
Base: R01 Discovery, R02 Validação, R03 PRD, arquivo de deploy R05 (commit 0ce5dc61168c109572474cd06a068613eb4ad5c1). Revisão estática, documentação oficial e modelagem de ameaças. Não é pentest, certificação, teste de escala, implementação de SSO nem provisionamento de serviços.

## 1. Decisão de produto
Princípio: usar sem conta quando não houver recurso gerenciado; experimentar editor sem cadastro; autenticar antes de persistir/publicar. Consumir conteúdo público não exige conta. Uma conta Satortenet, sem novos usuários/senhas duplicados. Usuário anônimo nunca recebe URL dinâmica utilizável; prévia deve ser indicada como não publicada, preferencialmente sem QR escaneável/baixável. Não presumir publicação ao fazer login: preservar rascunho temporário, confirmar intenção depois de retornar. Nenhuma promessa "2 minutos" antes de medir.

| Operação | Visitante anônimo | Proprietário autenticado |
|---|---|---|
| Gerar/baixar QR estático, link WhatsApp | Sim, processamento local | Sim |
| Experimentar editor QR dinâmico, cartão, bio | Sim, rascunho local efêmero | Sim |
| Guardar configuração de QR estático | Não; baixar arquivo sem conta | Opcional futura biblioteca; não confundir com edição de impresso |
| Publicar QR dinâmico/link curto, cartão/bio | Não | Sim, após validação, quota e commit |
| Editar, consultar histórico, pausar, reativar, excluir | Não | Apenas próprios recursos e permissões |
| Ler QR/abrir cartão ou bio publicados | Sim | Sim; conta não amplia acesso a gestão alheia |
| Denunciar abuso | Sim, rate limit | Sim |

Rascunho: memória da aba; se necessário sobrevivência ao redirecionamento SSO, sessão local temporária com TTL e mínimo de dados, sem token/segredo, limpeza após publicação/cancelamento/logout, cuidado com uso compartilhado. Upload real só autenticado. Preservar texto/formulário na transição, foto poderá ser reanexada se necessário; UX explicita isso. Sem recuperação de dados anônimos após apagar cache/fechar sessão; nunca inferir propriedade pela posse do QR ou dispositivo. Estático baixado funciona independentemente do Likify quando o payload é válido; URL externa ainda depende do site de destino/conexão. Não há estatísticas nem edição por Likify. Conteúdo público impresso não é segredo.
CTA: "Crie sua conta gratuita para salvar, publicar e editar seu QR Code." Avisar antes de gerar que somente o dinâmico pode mudar de destino, e que depende de serviço e domínio ativos.

## 2. Auditoria real do protótipo
Inspeção de dist/app.js, dist/qr.js e manifest no arquivo likify-r05-deploy.tar.gz; node --check passou para ambos JS. Não testamos backend porque não existe.
| Achado | Prioridade de produção | Aceite/correção |
|---|---|---|
| requireAccount/demoLogin gravam booleano em localStorage, data e perfis no navegador; nenhum autenticação/owner server-side. Rotas edit/view não verificam autorização real. | P0 bloqueador | Substituir integralmente por SSO e API; toda operação valida owner e permissão. Não promover o booleano nem localStorage a controle de acesso. |
| payload() cria URL /q/preview-ID, mas painel usa /q/ID. Nenhum resolver público. | P0 bloqueador | Reservar ID único no servidor, publicar transacionalmente e renderizar a mesma URL canônica no resultado, downloads e gestão. Prévia não distribuível. |
| nextQR(), saveEdit() e toggleItem() chamam save() sem verificar falha; toast pode declarar sucesso indevido. publishProfile verifica falha local mas não é persistência real. | P0 bloqueador | UI espera resposta durável do servidor, preserva última revisão e sinaliza falhas. Idempotência e CAS. |
| qr.js fixo versão 5-L, máscara 0, 105 bytes UTF-8; não suporta payload extenso. | P0 qualidade | Biblioteca QR madura/licença verificada, versão/máscara automáticas, limites de segurança/documentados, decodificação independente, acentos/VCF/Wi-Fi. |
| Validação URL permite http/https sem proteção server-side contra phishing, loops ou esquemas ambiguamente interpretados; WhatsApp usa regex aproximada. | P0 | Schema por tipo, parsing canônico, política de destino/abuso e telefone internacional; revalidar cada mutação. |
| Imagens comprimidas via canvas e armazenadas em base64 local, validação somente no cliente. | P0 | Autenticação, bucket privado e processamento/verificação real de conteúdo, dimensão, reputação e quota. |
| Limites 3/1/1 locais, conta demo, analytics inexistentes, sem moderação real ou continuidade. | P0 | Quota transacional, serviço público resiliente, denúncia, observabilidade, política de continuidade. |
| Navegação hash e meta no cliente, noindex correto para prévia; não é SEO indexável de produção. | P1 antes do lançamento orgânico | URLs reais, HTML de metadados por rota, sitemap e robots, conteúdo editorial original; excluir gestão, rascunhos e resolver. |
Conclusão: a UX é referência; não reutilizar lógica simulada como produção. Preservar HTML/identidade e reproduzir funcionalidade segura. Nenhuma vulnerabilidade em serviço de produção foi testada, pois não há serviço de produção.

## 3. Arquitetura candidata
Monólito modular TypeScript strict em Cloudflare Workers + Static Assets, Neon Postgres autoritativo, R2 mídia, SSO central Satortenet. Separar domínio/aplicação/infra/UI; módulos Auth/Ownership, QR/Resolver, Pages/Cards, Assets, Analytics, Trust & Safety. Sem nova infraestrutura redundante nem microserviços prematuros. Public resolver em caminho/host de propriedade estável, sem dependência de sessão e sem acesso a dados privados da conta. Separar domínio de resolução de administração/conta quando viável; manter estratégia de migração sem quebrar IDs.
- Neon: driver serverless HTTP em consultas e transações não interativas; avaliar WebSocket/Hyperdrive para transações interativas e latência. Roles mínimos para resolução e gestão, credenciais apenas no Worker, migrations versionadas. Queries parametrizadas; isolamento owner em todos os métodos, RLS como defesa adicional se compatível com identidade e pool; nunca confiar em owner_id do cliente.
- Dados: dynamic_links(id, public_id UNIQUE, owner_id, state, current_revision_id, version), link_revisions(link_id, type, payload validado, actor, timestamp), pages e revisions (bio/card), public_registry/tombstones, assets(owner, key, mime, bytes, estado), moderation_reports, audit_events, daily_metrics. Referências tipadas, FK, constraints, transações. O mesmo public_id é o link curto e payload do QR, não duplicar entidades. Limite de pelo menos 96 bits de entropia aleatória e índice único; colisão retry.
- API conceitual: GET /q/:public_id -> resolve GET/HEAD sem sessão; POST /api/links -> criar; PUT /api/links/:id/destination -> atualizar com versão; POST pause/reactivate/restore; DELETE -> tombstone; endpoints pages/assets próprios. Gestão autentica e verifica owner; payload e tipos validados; 401 sem sessão, 404 para recurso alheio/inexistente quando adequado, 409 conflito, 422 conteúdo inválido, 429 rate limit. Não confundir identificador com autorização. CSRF em mutações via cookie; CORS restritivo.
- Conta central: confirmar contrato vigente do core (OIDC/PKCE S256, state/nonce, redirect URI explícita, verificação emissor/audience/expiração, troca server-side, cookie host-only Secure HttpOnly SameSite adequado, revogação, rotação de sessões, logout/recovery verificados). Nenhuma chave/token em localStorage ou bundle. Reautenticação para ações de alto impacto. Segredos por ambiente, staging separado, identidade e autorização testadas.
- Resolver: ler estado/revisão atual do servidor; 302/307 para externo (sem 301/308); Cache-Control no-store e regras CDN que não sobrescrevem; mensagem HTML escapada, cartão/bio próprio por referência autorizada. Não usar destino da query. Laço/bounce internos bloqueados; cache só após prova de latência/invalidação e suspensão. Static assets imutáveis cacheáveis; acesso de mídia revogável não pode depender apenas de cache imutável.
- Publicação/troca: transação única, versionamento otimista (409), idempotency key para retries, rollback cria nova revisão validada. Só mostrar toast de sucesso após commit. Erro conserva último destino. Cliente não escolhe ID público; mesmo endereço após login, mudança de nome/cor e edição, exportação e nova leitura.
- Estados: rascunho (nenhum endereço distribuível), ativo, pausado (página genérica indisponível), suspenso (abuso, não reativável pelo dono), excluído (410, ID nunca reutilizado). 404 inexistente, 503 temporário para falha de infra. Não vazar destino privado em estados inativos. Exclusão explícita separada da pausa com aviso irreversível. Após exclusão de conta despublicar, remover conteúdo e revisar retenção de tombstone sem PII; nunca liberar ID impresso para terceiros. Não prometer recuperação depois da exclusão definitiva.

## 4. Confiança e ameaças
| Risco | Controle obrigatório e teste |
|---|---|
| Conta A altera QR de B ou outro perfil | Owner server-side, deny-by-default, acesso mínimo; testar leitura privada, edição, exclusão, upload e histórico com duas contas |
| Sequestro de conta | SSO validado, sessões curtas e revogáveis, recuperação segura, rate limit, alertas/auditoria de alterações críticas |
| QR para phishing depois de impresso | Verificar destinos na criação, edição e restauração; políticas, reputação/reavaliação, suspensão, canal de denúncia; aviso contextual para destino suspeito, não prometer detecção perfeita |
| Open redirect e SSRF | Resolver somente cadastro validado; rejeitar URL query arbitrária, credenciais, hosts internos/loops/esquemas proibidos; no MVP não buscar páginas remotas para prévia; validar redirecionamento em auth separatemente |
| XSS / SQL injection / CSRF | Texto escapado, campos tipados, sem HTML/JS/SVG arbitrário, CSP sem inline quando viável, parâmetros SQL, proteção CSRF, dependências verificadas |
| Spam, enumeração, DDoS, custos | Rate limits separados por conta e origem em gestão/denúncia; proteção edge e análise de volume, verificação adaptativa de bots; evitar interromper acessos legítimos indiscriminadamente; quotas atômicas |
| Perda de dados/cache de destino antigo | Backups e restore exercitados, invariantes ID/revisão, monitoramento, sem cache de resolução inicial, teste multi-região e falha |
| Abuso de cartão ou exposição de PII | Publicação explícita, apenas campos públicos preenchidos, não copiar perfil privado, denúncia/despublicação, retenção e direitos revistos; dados baixados/prints não são revogáveis |
| Adulteração física de etiqueta | Orientação de impressão/identificação de domínio e verificação periódica; sistema não garante que adesivo físico não foi substituído |
| Cadeia de suprimento / segredo vazado | Lockfile, revisão de licença e dependência, SCA/secret scanning CI, menor privilégio, logs sem payload/credenciais, ambientes separados |

Não executar teste ofensivo em terceiros. Controles verificáveis em ambiente isolado, com dados sintéticos. LGPD: mapear finalidades, bases, retenção, subprocessadores e direitos, revisão competente; não declarar conformidade automaticamente. Sem coleta de localização precisa ou CPF por padrão.

## 5. Upload seguro e R2
Cliente otimiza para WebP: avatar até 512×512 e capa até 960×400; limite derivada <=180 KiB (proposta confirmável); original de até 15 MiB é limite demonstrativo a calibrar, também limitar pixels para prevenir arquivos de descompressão excessiva. Foto/capa opcionais. Server verifica sessão, ownership, assinatura/quota, bytes e decodificação real; não confiar em extensão/MIME/EXIF cliente. Aceitar somente JPG/PNG/WebP, rejeitar SVG e executáveis/PDF no P0 de mídia; HEIC conversão futura ou instrução. Reprocessar com serviço/biblioteca compatível com runtime Workers, benchmark de CPU/memória antes de escolher; nunca usar storage como executor. Remover metadados, recortar, limitar saídas, chave aleatória; somente servir derivada publicada via Worker/CDN com autorização/estado e cache controlado. R2 privado, sem credenciais no cliente; URL assinada curta se necessária, não confundir URL assinada com autorização permanente. Original privado temporário; limpeza após sucesso ou falha; referências no Neon; exclusão idempotente e reconciliação de órfãos. Versões distintas de imagem, purga/revogação testadas. Validar moderação de mídia. Não anunciar upload R2 real ainda.

Cartão: campo custom label/valor/tipo (texto, URL, telefone, e-mail); max 15 candidato, limitar bytes/tamanho e total de links, escape sempre; vCard com campos compatíveis, sem injeção CRLF; campos custom considerados notas/opcionais. Importações antigas não atualizam. Não usar nome de campo como HTML; ações somente com destino válido; esconder campos vazios. Configuração pública explícita, perfil público não implica indexação.

## 6. Limites iniciais — hipóteses de beta, NÃO garantias
- QR estático e link WhatsApp sem quota comercial artificial: operação local com limite técnico de payload, tamanho/qualidade e throttling apenas de infraestrutura/abuso. Sem analytics de scan.
- 3 QR dinâmicos não excluídos, 1 cartão e 1 página de links por conta; pausados contam. Não contar recurso demo nem consumir quota no rascunho. Aplicar criação sob transação; testar concorrência. Exclusão libera quota sem reutilizar ID, limitar churn abusivo.
- Links/fields/cards: max 15 campos personalizados e hipótese 20 links, 80 caracteres label / 500 texto, URL até 2.048 caracteres candidata; ajustar pelas bibliotecas, internacionalização e UX. Mensagens dinâmicas 2.000 caracteres candidato, QR estático medido em bytes e capacidade do padrão.
- Histórico candidato últimas 20 revisões por recurso ou 90 dias; manter registro mínimo de segurança conforme política definida, sem promessa de histórico ilimitado.
- Leituras: não definir cap gratuito até teste de custo/abuso. Nunca interromper impresso silenciosamente por atingir limite de estatísticas. Limitar criação e administração, alertar antes de mudanças; avaliar rate limit defensivo público sem bloqueio indevido. Separar disponibilidade do resolver de API/SSO e analytics. Agregação por dia/revisão, sem atribuir scan físico/pessoa única/venda; filtrar HEAD, prefetch e bots, sem dados de telemetria sensíveis.
- Modelo de custo: 1k/10k/100k/1M resoluções por mês x requests Worker, CPU, consulta DB (compute/IO/suspensão), operações R2/cache, analytics/logs, moderação/suporte/backups; mídia 2×180 KiB por perfil publicado + variantes (se ativadas). Medir custo em staging e alertas de orçamento antes de liberar; orçamento compartilhado histórico R$150/mês a confirmar, não aprovar estimativa sem consumo atual. Separar tráfego elegível AdSense (blog/tools públicos) de acessos QR sem anúncio. Receita não garante custeio do resolver.
- Continuidade: controle DNS/TLS, domínio permanente sob titular, exportação lista de IDs/destinos e revisões permitidas, recuperação de backup, estratégia de migração mantendo host/IDs, aviso prévio de encerramento e plano de transição. Sem "QR para sempre", SLA ou ilimitado até validar. Se plano pago futuro, não quebrar links impressos sem política explícita.

## 7. Gates de engenharia e QA, antes de produção
G0: confirmar core/contrato SSO, nomenclatura Linka→Likify, arquitetura, domínios, regras, ownership e custos. Preservar design R05 (commit acima); não provisionar sem autorização.
G1: QR local com biblioteca madura e decoder independente, 105 bytes não é limite final, SVG/PNG, margem 4 módulos, contraste e leitura papel iOS/Android.
G2: SSO integrado em staging, duas contas A/B, negativos de autorização, expiração/logout/recovery, testes de CSRF, injection, scope e quotas concorrentes. Identidade de visitante jamais permite API de gestão.
G3: QR dinâmico end-to-end: gerar/baixar/imprimir A; trocar A→B→texto→cartão/bio→rollback; mesma imagem/ID, sem cache desatualizado. Rascunho não distribuível. Simular falha DB e retry; verificar 409, idempotência, nenhuma mensagem falsa de sucesso. Pausa, suspensão, 410, 404, 503; ID não reciclado. Testar corrida com moderação e rollback.
G4: cartão/bio, upload malformado/extensão falsa/oversize/dimensões/EXIF, isolamento de bucket, exclusão/purga, custo; vCard acentos/escape/iOS/Android, validação campos extras.
G5: carga concorrente e teste geográfico, medir p50/p95 resolução e propagação de troca (meta laboratório <=5 s, não SLA); falha do analytics e SSO não bloqueia leitura; restore de backup com ID/revisão consistentes; alertas uptime/5xx/latência/custo. Definir RPO/RTO com teste real antes de promessa.
G6: segurança e privacidade review, scanner de dependências e secrets, testes automatizados CI, revisão de políticas e termos, lançamento beta controlado, comunicação transparente. SEO real e blog útil, sem ads em resolver/conta/UGC; mecanismo de denúncia e suporte funcional; apenas então aprovar produção.

## 8. Fontes consultadas (27/12/2026)
- OWASP Authorization Cheat Sheet: https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html
- OWASP Session Management: https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html
- OWASP CSRF: https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html
- OWASP Unvalidated Redirects: https://cheatsheetseries.owasp.org/cheatsheets/Unvalidated_Redirects_and_Forwards_Cheat_Sheet.html
- OWASP File Upload: https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html
- Cloudflare Origin Cache Control: https://developers.cloudflare.com/cache/concepts/cache-control/
- Cloudflare R2 presigned URLs: https://developers.cloudflare.com/r2/api/s3/presigned-urls/
- Cloudflare R2 caching: https://developers.cloudflare.com/cache/interaction-cloudflare-products/r2/
- Neon connection methods: https://neon.com/docs/connect/choose-connection
- Neon serverless driver: https://neon.com/docs/serverless/serverless-driver
- ANPD Guia Orientativo de Segurança da Informação para Agentes de Tratamento de Pequeno Porte: https://www.gov.br/anpd/pt-br/centrais-de-conteudo/materiais-educativos-e-publicacoes/processo-guia-orientativo-sobre-seguranca-da-informacao-para-agentes-de-tratamento-de-pequeno-porte.pdf

Conclusão: GO para implementação local profissional por fatias, condicionado à aprovação das regras e quotas e à inspeção do contrato core. NO-GO para produção/QR comercial até gates. R05 permanece visual de referência. Não houve publicação, alteração do Git, contratação, nem teste de segurança de backend nesta rodada.
