# FMHY Stream Aggregators para Nuvio TV

Projeto separado de providers para o Nuvio, cobrindo as seções
[Stream Aggregators](https://fmhy.net/video#stream-aggregators) e
[Dedicated Server](https://fmhy.net/video#dedicated-server) do FMHY:
**97 serviços e 159 domínios** (incluindo espelhos), extraídos em `data/sites.json`.

Os 70 serviços de Stream Aggregators mantêm seus ids originais e o campo
`section: "Stream Aggregators"`. Os 27 serviços de Dedicated Server usam ids com
prefixo `ds-` (ex.: `ds-showbox`) e `section: "Dedicated Server"`; o prefixo evita
colisão com os ids já existentes. `scripts/parse-fmhy.js` reextrai as duas seções.

Cada serviço tem um **provider dedicado** em `providers/<id>.js`, escrito a partir
de `template/provider.js`. Nada de "adapter genérico": a busca e a extração de
streams são investigadas site a site.

## Ordem de execução (roadmap)

1. Concluir os 70 serviços de **Stream Aggregators** (em andamento).
2. Concluir os 27 serviços de **Dedicated Server** (`ds-*`).
3. Depois disso, adicionar a seção
   [Anime Streaming](https://fmhy.net/video#anime-streaming), com ids prefixados
   com `anime-` para evitar colisão com os sites de filmes/TV.
4. Adicionar a seção
   [TV Streaming](https://fmhy.net/video#tv-streaming), com ids prefixados com
   `tv-` (ela compartilha alguns nomes com as seções anteriores).
5. Por fim, adicionar a seção
   [Multi-Server](https://fmhy.net/video#multi-server), com ids prefixados com
   `ms-`.

Os lotes são processados com no máximo **3 subagentes simultâneos**; os demais
ficam em fila e retomam sem perder o trabalho já commitado.

## Estado atual

`data/reachability.json` registra uma varredura com User-Agent de navegador:
125 domínios devolveram HTTP 200 e 29 apresentaram desafio anti-bot. Isso **não**
significa que o site está funcional — service real é decidido por
`status/<id>.json`, onde cada provider é classificado como:

| Status | Significado | Habilitado no manifest? |
| --- | --- | --- |
| `verified` | Endpoint de busca ou player observado respondendo com dados reais | sim |
| `unverified` | Site responde, mas a API/rota não foi confirmada | não |
| `blocked` | Cloudflare/403 ou outro bloqueio | não |
| `dead` | Domínio fora do ar | não |
| `stub` | Sem informação suficiente; provider seguro que retorna `[]` | não |

Só entram habilitados no `manifest.json` os providers `verified` com arquivo
presente. Os demais continuam listados, desabilitados, com o motivo na descrição.

## Processo automático de manifest

`scripts/auto-manifest.js` valida **todos** os sites, gera `manifest.json` e
`data/manifest-report.json`, roda os testes e commita o resultado:

```bash
node scripts/auto-manifest.js            # valida + gera + commita
node scripts/auto-manifest.js --refresh  # atualiza reachability antes
node scripts/auto-manifest.js --push     # envia o commit para o GitHub
node scripts/auto-manifest.js --dry-run  # só simula
```

Decisões possíveis para cada site (todas registradas no relatório):

| Decisão | Entrada no manifest? | Significado |
| --- | --- | --- |
| `enabled` | sim, `enabled: true` | online, provider/status válidos e `verified` |
| `disabled` | sim, `enabled: false` | online e válido, mas ainda não verificado |
| `invalid` | **não** | provider/status ausente ou inválido |
| `off` | **não** | nenhum domínio respondeu ou status `dead` |

Sites `off` ficam marcados como `off` em `data/manifest-report.json` e são
removidos do manifest. O mesmo vale para `invalid`, para evitar referências a
arquivos inexistentes.

O repositório também tem `.github/workflows/auto-manifest.yml`: roda diariamente
e pode ser disparado manualmente em **Actions → Auto manifest → Run workflow**.
Ele atualiza a reachability e faz commit/push automáticos.

## Estrutura

```
nuvio-stream-aggregators/
├── data/
│   ├── sites.json          # 97 serviços (70 + 27 ds-*) e seus domínios (extraído do FMHY)
│   └── reachability.json   # varredura dos 159 domínios
├── template/provider.js    # modelo Hermes-compatible para providers dedicados
├── providers/<id>.js       # um provider por serviço
├── status/<id>.json        # resultado da pesquisa de cada serviço
├── scripts/
│   ├── parse-fmhy.js       # reextrai a lista do HTML do FMHY
│   ├── check-domains.js    # refaz a varredura de domínios
│   ├── build-manifest.js   # gera manifest.json a partir de sites + status
│   └── serve.js            # servidor local para o Plugin Tester
├── manifest.json           # gerado, não editar à mão
└── test/project.test.js    # validação estrutural
```

## Comandos

```bash
node scripts/parse-fmhy.js /caminho/video.html   # atualizar lista de serviços
node scripts/check-domains.js                    # atualizar reachability
node scripts/build-manifest.js                   # regenerar manifest.json
node test/project.test.js                        # validar providers e manifest
node scripts/serve.js                            # servir manifest na rede local
```

Sem `npm`: use os comandos `node` acima diretamente.

## Instalação no Nuvio

Depois do push para o GitHub:

```
https://raw.githubusercontent.com/Diegiwg/nuvio-repos/main/manifest.json
```

Em **Settings → Content & Discovery → Plugins → Add Plugin**. Ative somente os
providers que você testou no seu dispositivo (o Plugin Tester da versão debug do
app é o ambiente mais confiável para isso).

## Como adicionar/melhorar um provider

1. Copie `template/provider.js` para `providers/<id>.js`.
2. Implemente apenas `findMedia(title, mediaType)` e
   `getPlayableStreams(media, mediaType, season, episode)` com os endpoints
   reais do site. Use `makeStream()` para normalizar cada stream.
3. Escreva `status/<id>.json`. Marque `verified` **somente** depois de observar
   uma resposta real de busca ou player.
4. Rode `node --check providers/<id>.js`, `node test/project.test.js` e
   `node scripts/build-manifest.js`.

Regras dos providers: arquivo único, sem `async/await`, sem *optional chaining*,
sem *spread*, sem dependências externas. `getStreams` sempre resolve com um array
(nunca rejeita) para não derrubar o app.

## Aviso legal

Este projeto não hospeda nem distribui conteúdo. Sites terceiros podem mudar de
domínio, exigir login ou bloquear acesso a qualquer momento. Use com
responsabilidade e apenas onde você tenha direito de acessar o material.
