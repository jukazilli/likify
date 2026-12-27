# Likify — Discovery R02: validação técnica, benchmark e escopo candidato
**27/12/2026 | Continuação R01.1 | Estado:** pesquisa documental + experimento isolado; proposta de MVP a aprovar. Nenhuma aplicação implantada, sem custo contratado. O repositório / produção permanecem intactos.
**Objetivo:** uma plataforma de QR Codes, links curtos e cartões/páginas digitais, com continuidade do endereço impresso e integração à conta Satortenet.

## 1. Conclusão executiva
GO condicionado para prototipação UX e PRD. QR dinâmico é tecnicamente viável e a existência de concorrentes comprova oferta de categoria, não demanda quantitativa nem diferenciação. A aposta é resolver em português, com fluxo de publicação e edição muito simples, ausência de anúncios no caminho de resolução, diferentes destinos editáveis e preço/continuidade transparentes. Não competir em checkout, IA, equipes e automações no MVP. O resultado do teste local comprova o mecanismo elementar, não escala, segurança ou confiabilidade de produção.

## 2. Benchmark ampliado — oferta pública
Consulta documental em português e inglês em 27/12/2026. Nenhum cadastro, downgrade, compra, cancelamento ou teste autenticado foi realizado. Preços publicados podem variar. ND = não determinado.
| Concorrente | QR dinâmico Free | Outra oferta | Preço pago documentado | Decisão |
|---|---|---|---|---|
| Geraqrcode | 1º grátis, até 500 leituras (página gerador) | PNG estático sem marca, modelos | ND | Concorrente nacional pela aquisição em ferramentas |
| VISU | Página de produto informa 2 códigos dinâmicos | Bio e contagem agregada; planos gerais exibem 3 QR sem discriminação | R$19/mês 10 dinâmicos; R$39 50; R$99 250 pela página específica | Comparar planos e limites de produto, não confundir total QR com dinâmicos |
| QR Master | 1 ativo na página específica e EN; 3 na página preços PT (INCERTO) | Estáticos ilimitados, PNG/SVG, afirma leituras sem limite | €9/mês para 50 na página PT, EN €190/ano para Pro: divergência, confirmar | Não fixar limites contraditórios como certeza |
| QRCodeChimp | 10 dinâmicos, até 1.000 leituras/mês, 1 cartão incluso | Smart QR muda tipo de destino | ND nesta rodada | Modelo multiuso semelhante |
| Bitly | 2 QR/mês no gratuito, sem troca de destino no comparativo oficial | Encurtador, páginas, anúncios Free | Core US$10/mês anual, 5 redirects/mês | Competir em edição de destino grátis e UX |
| QR Code Generator | Trial 14 dias, não plano gratuito dinâmico permanente confirmado | Design e dados | Starter US$9,99/mês anual, 2 dinâmicos/10 mil scans | Benchmark de monetização |
| ClickCard | Não especifica QR dinâmico independente | 2 cartões grátis, link/QR ilimitados | Pro R$6,99/mês ou R$69,99/ano | Mercado cartão digital com preço baixo |
| Linkeia | vCard grátis; link/QR | Fluxo 6 passos com foto, layout, cores, estilo, contatos, publicar | ND | Reduzir passos sem perder controle |
| Invoice24 | Cartão público gratuito (declaração) | Atualização de dados pelo app, site, orçamento | ND | Diferenciar via web sem app obrigatório |
| Linktree/Beacons | Links básicos grátis (R01) | Bio, analytics, comércio e IA | Ver R01 | Paridade de bio; não ampliar P0 para todas funções |

**Diferenciais candidatos (não exclusivos):** QR dinâmico como primeira classe, mesmo endereço aceita URL/mensagem/cartão/página; link + QR no mesmo fluxo; foco em cardápios já existentes, atendimento via WhatsApp e cartão de profissionais; transparência no status e continuidade; edição/preview em português; estático 100% local sem cadastro. Não afirmar que somos únicos ou que os concorrentes falham em todos esses itens. Validar experiência real e downgrade no gate de usabilidade.

## 3. Evidência de descoberta / SEO
Amostra de consultas públicas pelo buscador (não auditoria de ranking Google Brasil/desktop/mobile; resultados agregados, sem volume, sem posição orgânica confiável):
| Cluster | Resultado observado | Intenção | Página candidata |
|---|---|---|---|
| gerador QR Code / QR dinâmico grátis / editar QR impresso | Geraqrcode, QR Master, VISU e concorrentes globais | gerar/testar ou evitar reimpressão | /gerador-qr-code e /qr-code-dinamico |
| cartão de visita digital grátis com QR / WhatsApp | Invoice24, Linkeia, ClickCard, Genius7, get.Cards, QRLivo | montar e compartilhar | /cartao-de-visita-digital |
| QR Code vCard | Utiloz, infiniqr, Instant QR Codes, QrSensei, FazQR | gerar contato local, sem conta | /gerador-qr-code/vcard |
| QR Code para cardápio | páginas QR generalistas citam cardápios | atualizar link do menu existente | /qr-code-para-cardapio (somente conteúdo + função concreta) |
| link na bio / gerador WhatsApp / UTM | R01: concorrência forte; não mensurado | compilar links/contato | /link-na-bio, /gerador-link-whatsapp, /gerador-utm (último P1 proposto) |

Atenção: “QR Code dinâmico” também é intenção Pix. Evitar confusão usando “QR Code dinâmico para links” e não gerar cobrança Pix no MVP. Termos-semente a pesquisar em Google Trends e Keyword Planner (Brasil/PT, últimos 12 meses, 5 anos no Trends): gerador QR Code, QR Code dinâmico, QR Code editável, QR Code para cardápio, cartão de visita digital, cartão de contato digital, link na bio, encurtador de link, gerador link WhatsApp. Comparar clusters em lotes com âncora comum e interpretar Trends 0–100 como interesse relativo, não volume absoluto. Exportar data e parâmetros; Keyword Planner agrupa variantes próximas; não somar sinônimos como usuários únicos. **ND:** volumes mensais, CPC, dificuldade SEO, tendência temporal, top 10 exato e demanda pagante. Sem dados exportados; não inventar. Não publicar páginas vazias ou combinações em massa.

## 4. Validação técnica experimental (E3 isolada)
Executado localmente em Python 3 com Pillow, libqrencode e libzbar, SQLite in-memory e servidor HTTP loopback em porta aleatória; nenhum acesso externo e sem utilização de domínio/conta real. Arquivo de reprodução: LIKIFY_R02_Prova_de_Conceito.py. A imagem QR única contém o endereço local. Decodificador independente lido novamente a cada passo.
| Etapa | Resultado observado |
|---|---|
| QR original → menu A | 302, Location https://example.com/menu-a |
| mesmo QR → menu B | 302, Location https://example.com/menu-b |
| edição por proprietário errado | rejeitada (regra SQL owner no experimento) |
| edição com revisão obsoleta | rejeitada (condição rev) |
| destino javascript: | rejeitado (validação mínima de esquema) |
| mesmo QR → mensagem UTF-8 | 200, conteúdo da mensagem |
| mesmo QR → retorno a A | 302, Location original |
| mesmo QR pausado | 410 |
Todos os 5 acessos decodificaram a mesma imagem, e o header Cache-Control: no-store passou. O hash da imagem nesta execução foi ba69bd246d343d899f78496f28961580c796d9e3892d9f259b4d76767675c86a (porta dinâmica: hash pode mudar em nova execução). Sem redirecionar para example.com de fato: teste inspeciona Location sem segui-lo. **Limites:** não é serviço web real, autenticação apenas comparação de dono fictício, não valida segurança de URL além de esquema/host, QR não impresso, sem dispositivos reais, cartão/vCard e transferência de mídia não testados, zero disponibilidade de produção avaliada. Não reutilizar prova como código de backend. Licenças de bibliotecas candidatas de produção: node-qrcode MIT (arquivo license), ZXing JS Apache-2.0 (arquivo LICENSE), verificar versões, dependências e manutenção antes de adoção.

### Decisão de arquitetura candidata
Worker + Neon Postgres como fonte de verdade com leitura autoritativa do destino atual; rota /q/<id> com 302/307 e no-store; mudanças com revisão/owner/estado em transação. Sem cache de destino no MVP até medir consistência. Cache somente assets/revisões imutáveis. Cloudflare KV usa consistência eventual; alterações podem demorar 60 segundos ou mais em outra região, incompatível com meta provisória de <=5 s. Não usar KV como fonte única de destino imediatamente editável. Se escala/latência exigir, testar Durable Objects com armazenamento fortemente consistente; não duplicar fonte de verdade nem introduzir escrita dupla sem ADR, recovery e teste. Usar Hyperdrive/cache somente se sem cache de resultados mutáveis e de acordo com core. Medir cold start Neon, latência do Worker, concorrência e isolamento. Sem anúncio/interstitial antes de abrir destino. Fail closed se destino suspenso, erro claro se indisponível; nunca mandar para outro dono. Dados privados e tokens não entram em logs.

## 5. Economia de operação — cenários, não previsão
Fontes oficiais consultadas: Workers Free 100 mil requisições/dia em toda a conta (10ms CPU/invocação); Paid mínimo US$5/mês/conta, 10M requisições e 30M CPU-ms incluídos, excedentes US$0,30/M requests e US$0,02/M CPU-ms. Neon Free atual: 100 CU-h/projeto/mês, 1GB storage/projeto, 5GB transferência/projeto, scale-to-zero obrigatório, limites agregados de conta. R2 Standard: 10GB-mês, 1M classe A, 10M classe B/mês gratuitos. Quotas podem estar consumidas por outros produtos e planos mudar. Sem acesso a consumo real do core nesta rodada.
Premissa: 2 invocações Worker por acesso elegível (uma rota + reserva para gestão/recursos, simplificação), CPU média hipotética 2ms/invocação; picos e bots não incluídos.
| Acessos/mês | Requests estimados | CPU-ms | Média requests/dia (30 dias) | Worker excedente isolado se quota disponível |
|---:|---:|---:|---:|---:|
| 1.000 | 2.000 | 4.000 | 67 | US$0 |
| 10.000 | 20.000 | 40.000 | 667 | US$0 |
| 100.000 | 200.000 | 400.000 | 6.667 | US$0 |
| 1.000.000 | 2.000.000 | 4.000.000 | 66.667 | US$0 |
| 10.000.000 | 20.000.000 | 40.000.000 | 666.667 | US$3,20 sobre plano Paid* |
* Assumindo nenhuma outra carga, 10M requests e 10M CPU-ms excedentes. Total Worker US$8,20/mês com base de US$5; NÃO inclui banco, storage, domínio, moderação, suporte, impostos, câmbio, outros apps/serviços. Não usar média como garantia: teto diário Free pode ser atingido por pico; fazer observabilidade e plano de contingência. Não contratar nem alterar plano.
DB: 0,25 CU continuamente ativo durante 30 dias = 180 CU-h, acima da franquia de 100 CU-h. Distribuição de acessos e cold start influenciam tempo ativo, mesmo com poucas queries; medir cenário real antes de decidir. Storage ilustrativo: 1.000 páginas/cartões x 2 imagens comprimidas de 200KB = 400 MB; 10.000 = 4GB (sem versões/backups). Evitar vídeos hospedados, PDFs enviados e mídia ilimitada em P0; QR gerado a partir do payload, sem precisar armazenar imagem de cada download.
Analytics: gravar evento por leitura aumenta escrita, custo e risco; agregação/minimização, métricas não bloqueiam a resolução. Comparar alternativas (contadores agregados por lote, perdas explicitadas, filas se aprovadas) e não declarar scans únicos/fisicamente originados sem evidência.
**Política candidata Free:** 3 QR dinâmicos persistentes (contando endereços emitidos não excluídos, impedir contorno por churn/reativação), 1 página bio e 1 cartão por conta; endereços públicos de bio/cartão preservados independentemente da quota de QR; estáticos sem login, sem limite comercial artificial no navegador. Sem suspensão automática por contagem de leituras legítimas no piloto, sujeito a segurança, capacidade e custo. Em excesso de uso de métricas, limitar granularidade e não quebrar QR. Alterações manuais livres dentro de limites antiabuso. Quotas e duração ainda são proposta; não anunciar “para sempre”, nem SLA. Definir transição e migração antes de abrir impressão comercial, manter identificadores não recicláveis.
Monetização: AdSense apenas home editorial/ferramenta elegível, nunca página de terceiro, QR resolver ou gestão. Possíveis premium futuro (mais QR, equipes, agendamento, domínio próprio, histórico, relatórios) não aprovado. Não há dados para receita. Investigar custo real do suporte/abuso acima dos custos por request; orçamento portfólio original R$150/mês.
  
## 6. Escopo candidato (P0 / P1)
**P0 — essencial (3 superfícies com infraestrutura comum):**
A. Gerador QR público estático: URL/texto/Wi-Fi, WhatsApp, e-mail, contato vCard; preview e download PNG/SVG, alto contraste, margem adequada, cores básicas, dados locais. Wi-Fi e contatos podem conter informação privada: explicar exposição a qualquer leitor, não transmitir ao serviço. Padrão etiqueta impressa: sem logo por padrão, dimensões de saída selecionáveis. 
B. QR dinâmico/links: wizard tipo → conteúdo → estilo/preview → login central para publicar; destino URL externa, texto, WhatsApp, cartão, página; cardápio por URL; painel com nome, URL, QR, editar, publicar, pausar, revisar estado, reativar, histórico básico/restaurar revisão com revalidação, copiar/exportar; sem visitor login. Gerador de link curto compartilha a mesma entidade; sem duplicar serviço para QR.
C. Cartão + bio: dois templates sobre renderer de blocos comum, porém fluxos próprios; cartão com campos autorizados e vCard; página bio com links e estilo; prévia no editor, publicar após conta, endereço curto fixo, QR compartilhável; sem pagamentos, contato privado por default, denúncia/remoção.
D. Landing pública com 3 entradas primárias, blog inicial substantivo, gerador WhatsApp sem conta; SSO via Satortenet, isolamento, publicação, segurança, acessibilidade, estados reais e analytics básico agregado. AdSense desativado até autorização.
**P1:** agendar destino (ex. dia 25 automaticamente), upload PDF após custo e malware, cardápio nativo estruturado mediante demanda (P0 só URL/página), galeria avançada, mais páginas, domínio próprio, UTM standalone, analytics/exportação, etiquetas impressão. **P2:** equipe/API/bulk/NFC físico; não implementar compras, Pix dinâmico ou checkout.

## 7. Requisitos de UX e hipótese de fluxo
Home proposta: “Crie uma vez. Atualize quando quiser.” Ações “Criar QR Code” (primária), “Criar cartão” e “Criar página de links”. Explicar QR fixo/dinâmico perto da escolha sem jargão. Wizard em tela focada, voltar sem perder dados; mudança de destino posterior em uma tela com prévia, versão e Salvar alterações; nenhuma necessidade de refazer wizard. Dashboard com filtros QR/Links/Cartões/Páginas, não duplicar entidades, estado claro “Ativo/Pausado/Rascunho”. Mostrar link que já está impresso e destino atual lado a lado, status de atualização e histórico. No QR estático avisar “não pode ser editado depois de impresso”; no dinâmico “precisa de internet e conta para gerenciar”. Cartão público mobile, sem ads, ações de mensagem/telefone/e-mail/salvar contato claras. Identidade original, Poppins como padrão do ecossistema a validar; não copiar concorrentes. Nenhum layout visual aprovado ainda.

## 8. Matriz resumida de aceites (não executados, além da prova 4)
- QR: leitura SVG/PNG em iOS/Android, papel, 2 cm e tamanhos maiores a testar, contraste e margens; payload idêntico após mudança A/B/texto/cartão; vCard com caracteres especiais, Wi-Fi escapado, mensagens URL encodadas; não gerar pagamento Pix. Estático não envia PII.
- Resolver: 302/307 ou 200 para texto/cartão; mesma URL pública, sem ads/conta visitante; <=5s para publicação/suspensão como meta de teste, medição em mais de uma região após homologação; rollback/supressão/recuperação, health, backup restore. Verificar URL real em WhatsApp sem contar prefetch como scan. Casos concurrentes e leitura após falha, não reciclar ID.
- Segurança: autorização real, tentativas IDOR, desvio do redirect via query, destinos com esquemas inválidos, bypass por encoding, loops, proteção phishing/reports, revisões/suspensão auditáveis, sem HTML arbitrário; nenhum log com PII ou secret; servidor mantém fonte de verdade. Métricas separadas e atraso explicitado.
- Cartão: campos opt-in, VCF válido em iPhone/Android, atualização aparece em nova visita/download, dados já salvos não sincronizam automaticamente, despublicação; nenhuma conta visitante.
- UX: dispositivos 360/390/768/1280, foco teclado, contraste, reduced motion, erros sem perder formulário, ações completas. Metas de teste com 5–8 pessoas diversas: >=80% concluem sem ajuda; QR estático <=60 s, dinâmico <=2 min sem contabilizar atraso de e-mail externo, cartão <=3 min; observar tempo real separado de cadastro. Não são resultados.
- Infra: autenticação central do Satortenet, owner isolation, migrations, dependências, CI e teste de segurança em staging; não autorizar produção implicitamente.

## 9. Gate R03 — ação recomendada
Avançar para PRD e protótipo UX navegável fiel, mantendo a referência estática versionada depois de aprovada. Antes de deploy: pesquisa de volume (Keyword Planner/Trends); teste humano com 5–8 participantes (N=0 hoje); teste real de planos grátis/downgrade; marca Likify INPI pendente (R01), contrato core nome legado Linka; disponibilidade de domínio; prova de carga, custos consumidos por conta, validação de segurança/fallback, dispositivo e vCard. O dono precisa aprovar limites, nome/visual e lançamento. Não criar repos, recursos/custos ou alterações remotas nesta etapa.

## Fontes primárias
- R01.1 (Library, versão 1) — escopo e decisões originais.
- Geraqrcode https://geraqrcode.com.br/gerador-universal
- VISU https://visu.network/br/produtos/qr-code-dinamico/ ; https://visu.network/br/planos/
- QR Master https://www.qrmaster.net/pt-br/precos ; https://www.qrmaster.net/pt-br/qr-code-dinamico ; https://www.qrmaster.net/pricing
- QRCodeChimp https://help.qrcodechimp.com/article/29-what-is-the-validity-of-free-plan-qr-codes ; https://help.qrcodechimp.com/article/497-what-is-a-smart-qr-code
- Bitly https://bitly.com/pages/pricing/
- QR Code Generator https://www.qr-code-generator.com/pricing/
- ClickCard https://www.clickcardapp.com/pt/precos ; Linkeia https://linkeia.com/vcards?language=portuguese-br ; Invoice24 https://www.i24app.com/br/cartao-de-visita-digital
- Utiloz https://utiloz.com/pt/ferramentas/qr-code-cartao-de-visita ; infiniqr https://infiniqr.com/pt/qr-code-cartao-de-visita/ ; get.Cards https://get.cards/pt-br ; FazQR https://fazqr.com.br/qr-code-vcard
- Cloudflare https://developers.cloudflare.com/workers/platform/pricing/ ; https://www.cloudflare.com/plans/developer-platform-pricing/ ; https://developers.cloudflare.com/r2/pricing/ ; https://developers.cloudflare.com/kv/concepts/how-kv-works/ ; https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/
- Neon https://neon.com/docs/introduction/plans
- Bibliotecas https://github.com/soldair/node-qrcode/blob/master/license ; https://github.com/zxing-js/library/blob/master/LICENSE
- Google Trends https://support.google.com/trends/answer/4365533?hl=pt-br ; Keyword Planner https://support.google.com/google-ads/answer/3022575 ; AdSense https://support.google.com/adsense/answer/10008391?hl=pt-BR
- Satortenet https://github.com/jukazilli/7venbox/blob/main/docs/architecture/SATORTENET_APP_CONTRACT.md
