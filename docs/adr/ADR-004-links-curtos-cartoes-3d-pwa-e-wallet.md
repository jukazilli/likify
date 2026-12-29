# ADR-004 — Links Curtos (8 chars Base62), Biblioteca Gratuita de Capas, Cartão 3D, PWA e Carteira Likify

- **Data:** 2026-12-28 (atualizado em 2026-12-29)
- **Status:** Implementado nas evoluções v1.1 / v1.2 do Likify
- **Decisões do titular:** Base62 8 chars (retrocompatível com 22 chars), galeria curada embutida R\$ 0, foco exclusivo na **Carteira integrada do Likify** (`/carteira` em PWA Android + iOS), Cartão 3D com mini QR, leitor `/escanear` e menu mobile inferior (`Início`, `Carteira`, `Escanear`, `Perfil`).

## 1. Links Curtos (`public_id` de 8 caracteres Base62)
- Novos IDs gerados por `generateShortBase62Id(8)` usando alfabeto `0-9A-Za-z` com *rejection sampling* (sem *modulo bias*), oferecendo `62^8 ≈ 2,18 × 10^14` combinações (`~47,6 bits`).
- Todos os IDs antigos de 22 caracteres continuam 100% válidos (`PUBLIC_ID_PATTERN = /^[A-Za-z0-9_-]{8,32}$/`).
- Migration `003_short_public_ids.sql` recria apenas a constraint `CHECK` de `likify_public_ids.public_id`, mantendo tombstones irreversíveis.
- Defesas anti-enumeração preservadas: rate limiting de borda, páginas `noindex, nofollow`, zero vazamento de destino em `404`/`410`/`423`.

## 2. Biblioteca Gratuita de Capas e Texturas 3D
- `src/domain/profiles/coverGallery.ts` fornece 12 presets gratuitos locais (CSS puro + imagens WebP aprovadas em `/assets/`): zero custo, zero hotlink externo, zero rastreamento de terceiros e funcionamento instantâneo offline.
- `coverPreset: string | null` mantém retrocompatibilidade total com perfis já salvos no Neon.

## 3. Cartão 3D Interativo e Mini QR Code Anexado (Fluxo A ↔ B)
- Novo layout `card3d` (além de `classic` e `minimal`) com cena CSS 3D, giro frente/verso por toque (respeitando `prefers-reduced-motion`) e brilho especular controlado apenas em `@media (hover: hover) and (pointer: fine)`.
- Todos os layouts exibem QR Code real gerado pelo próprio Worker (`generateQrSvg` → `<img src="data:image/svg+xml;charset=utf-8,..." />`, zero `dangerouslySetInnerHTML`).
- Script externo estático `/assets/card-viewer.js` (`script-src 'self'`, sem `unsafe-inline`) controla giro 3D, modal `<dialog>` de QR ampliado, cópia de link curto e salvamento local na **Carteira Likify**.

## 4. PWA Instalável (`/carteira` e `/instalar`)
- `public/manifest.webmanifest` (`display: standalone`, `start_url: /carteira`, ícones `192×192` e `512×512`).
- `public/sw.js` com **bypass estrito (`NetworkOnly`)** para métodos `!= GET` e rotas `/api/*`, `/q/*`, `/entrar`, `/painel`, `/m/*`, preservando `Cache-Control: no-store` dos QR Codes dinâmicos.
- **Android / Desktop Chrome/Edge:** botão nativo 1-clique via `beforeinstallprompt`.
- **Apple iOS / Safari:** não existe `beforeinstallprompt` no Safari; a rota `/instalar` oferece guia ilustrado em 3 passos (`Safari → Compartilhar → Adicionar à Tela de Início`).

## 5. Estratégia de Carteira (foco exclusivo na Carteira Likify)
- **Decisão atual (v1.2):** manter exclusivamente a **Carteira integrada do Likify (`/carteira`)**, gratuita em Android e iOS via PWA, permitindo salvar e compartilhar cartões 3D com QR Code offline em 1 toque.
- **Carteiras externas (futuro):** integrações com Google Wallet e Apple Wallet (`.pkpass`, que exige assinatura anual Apple Developer de US\$ 99/ano) foram adiadas para um ciclo futuro; todo código inativo e referências públicas foram removidos para manter o app simples, enxuto e honesto com o usuário.
