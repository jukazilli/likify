# Likify — Handoff R07
27/12/2026. Design R05 aprovado; R06 documenta regras e bloqueadores. Este pacote é uma referência de produto e implementação, **não** aplicação comercial.

1. Leia `PROMPT_GEMINI_LIKIFY_R07.md` e entregue ao Gemini junto com todo o pacote.
2. Leia os arquivos R01, R02, R03 e R06 em `docs/discovery` e o contrato central (snapshot; conferir versão atual no core).
3. Abra `docs/design/prototypes/likify/r05/index.html` ou inicie servidor HTTP local:
   ```sh
   python3 -m http.server 8080 --directory docs/design/prototypes/likify/r05
   ```
   Acesse http://localhost:8080/. Não use códigos demonstrativos comercialmente.
4. A versão R05 hospedada está em https://likify-prototipo-r04.juliano-zilli.chatgpt.site; Git de Sites commit 0ce5dc61168c109572474cd06a068613eb4ad5c1. O nome da URL é histórico.
5. Repositório de produto deve ser independente e preferencialmente privado. O core 7venbox é público; não publique o pacote nele sem autorização. O snapshot visual foi extraído do archive R05 e os arquivos de entrega (HTML, CSS, JS, imagens, fontes) estão intactos; foi omitido apenas o manifest interno de hosting. Os metadados da prévia continuam no HTML (noindex). Não há chaves de acesso.
6. `PROTOTYPE_SHA256SUMS.txt` permite verificar integridade dos arquivos visuais. Os MD anteriores foram exportados do Library e conferidos contra os tamanhos de origem; R06 comparado byte a byte com cópia local.
7. Não provisionar serviços, alterar DNS/core/produção ou lançar Ads sem autorização. Primeiro diagnóstico e implementação local por fatias; gates R06 antes do uso comercial.

O protótipo é base visual, não backend: login, QR dinâmico e persistência são demonstrações. O prompt exige substituir as simulações por lógica real.
