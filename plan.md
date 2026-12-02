# Plano — correção do fluxo de fontes e MP4 do CineFlix

## Objetivo

Usar `cineflix-atualizado-porém-com-bugs.zip` como base e preservar sua interface e experiência atuais. Comparar `original-para-analisar.zip` e adaptar a estratégia do Servidor 1 — consulta às fontes, resolução TMDb/IMDb, obtenção/renovação de URLs/token e fallback de proxy — ao serviço que o player atualizado já consome. Corrigir a entrega do vídeo para o player e seu proxy same-origin, sem reescrever o restante do site. Preservar o Servidor 2 (MyEmbed), perfis, catálogo, histórico e demais funcionalidades.

## Decisões de implementação

O player e a página atual usam `findDirectStreams` e `DirectStream`; esse contrato será mantido. A adaptação adicionará somente metadados e uma função de renovação da fonte, necessários para reproduzir a estratégia do original. Serão reaproveitados: consultas sem cache e canceláveis; consulta por TMDb e IMDb; fallback das consultas JSON ao proxy público usado pelo original; renovação de fontes/token por nova consulta; classificação e ordenação priorizando PT-BR e MP4; fontes diretas e proxificadas; e atualização parcial conforme as fontes respondem. A lista ampliada de provedores do atualizado será preservada.

O player conservará as regras já existentes de fallback por erro real, sem solicitar tokens por `waiting`/`stalled`, sem busca em loop e sem reiniciar silenciosamente a mídia. A integração de `renew()` será limitada e guardará a posição antes de tentar a mesma origem renovada. O proxy MP4 atual continuará limitado à allowlist, com suporte a `Range`, `206`, `Content-Range` e MIME; não se criará proxy aberto nem se ampliará a lista de hosts além dos domínios já definidos no próprio projeto. Falhas de fonte/renovação continuarão usando mensagens e controles atuais.

A UI, CSS, disposição do player, rotas, conteúdo e iframe/sandbox MyEmbed permanecem sem mudanças visuais. O projeto seguirá em React/TypeScript/Vite e Node com os scripts existentes, preparado para Preview e publicação manual pela Manus. Será entregue o projeto-fonte completo em ZIP e registrado checkpoint, sem publicar a versão em produção.

## Estrutura do projeto

- `src/services/streamService.ts`: consulta/normalização de fontes, token e lookup TMDb/IMDb, proxy para JSON, renovação e ordenação.
- `src/pages/Details.tsx`: ciclo cancelável de consulta de fontes e entrega de resultados ao player.
- `src/components/NativePlayer.tsx`: HTML5/HLS, fallback e estado visual existente, com renovação limitada em caso de expiração confirmada.
- `server/mediaProxy.mjs`, `server/api.mjs`, `server/dev.mjs` e `server/index.mjs`: ticket MP4 same-origin, encaminhamento de bytes e requisições `Range`.
- `public/manus-routes.json`, `package.json`, `Dockerfile` e `app.config.ts`: rotas, comandos, runtime e identidade existentes.

## Design

Reutilizar a interface enviada do CineFlix atualizado: estética cinematográfica escura, acentos vermelhos e controles Liquid Glass. Não substituir pela interface do original nem redesenhar o produto. A alteração deve ser funcional e visualmente neutra.
