# AGENTS.md — Nuvio Stream Aggregators

Instruções para qualquer agente (humano ou automático) que trabalhe neste
repositório. Leia isso **antes** de criar ou editar providers.

## 1. O que é este projeto

Repositório de **providers JavaScript dedicados para o Nuvio TV**, construídos a
partir de listas do [FMHY](https://fmhy.net/video). Cada serviço da lista tem um
arquivo próprio em `providers/<id>.js` que encontra streams reproduzíveis para
um filme, série ou episódio identificado pelo TMDB.

Não existe "adapter genérico": a busca e a extração de stream são investigadas
**site a site**. Isso é mais trabalhoso, mas evita que um site quebrado derrube
todos os outros providers.

### Escopo e ordem (roadmap)

1. **Stream Aggregators** — seção `#stream-aggregators` (70 serviços, ids sem prefixo).
2. **Dedicated Server** — seção `#dedicated-server` (27 serviços, ids `ds-*`).
3. **Anime Streaming** — seção `#anime-streaming` (ids `anime-*`), **depois** das duas acima.
4. **TV Streaming** — seção `#tv-streaming` (ids `tv-*`).
5. **Multi-Server** — seção `#multi-server` (ids `ms-*`), por fim.

Prefixos existem porque os mesmos nomes aparecem em várias seções. Nunca
renomeie um id já existente: os arquivos e o manifest dependem dele.

## 2. Estrutura

| Caminho | Papel |
| --- | --- |
| `data/sites.json` | registro canônico: id, nome, seção, domínios; **gerado/validado por scripts** |
| `data/reachability.json` | varredura dos domínios (HTTP, Cloudflare, erros) |
| `template/provider.js` | modelo obrigatório para novos providers |
| `providers/<id>.js` | um provider dedicado por serviço, arquivo único |
| `status/<id>.json` | resultado da pesquisa/site e classificação de confiança |
| `manifest.json` | **gerado**; nunca editar à mão |
| `scripts/parse-fmhy.js` | extrai seções do HTML do FMHY para `sites.json` |
| `scripts/check-domains.js` | atualiza `reachability.json` |
| `scripts/build-manifest.js` | gera `manifest.json` a partir de sites + status |
| `scripts/serve.js` | servidor local para o Plugin Tester do Nuvio |
| `test/project.test.js` | validação estrutural e de compatibilidade |
| `scripts/validate-sites.js` | classifica cada site como enabled/disabled/invalid/off |
| `data/manifest-report.json` | relatório gerado com a decisão de cada site |
| `scripts/auto-manifest.js` | valida, gera, commita (e opcionalmente faz push) |

## 3. Contrato do provider

Todo `providers/<id>.js` deve:

- ser um **arquivo único e autônomo** (o Nuvio carrega o arquivo direto);
- exportar `getStreams(tmdbId, mediaType, season, episode, userConfig)` via
  `module.exports`, `globalThis.getStreams` e `global.getStreams`;
- **sempre resolver com um array** (nunca rejeitar a Promise), mesmo em erro de rede;
- usar **ES5-friendly / Hermes-compatible**: nada de `async`, `await`, `?.`, `...`
  (spread), classes, `import`/`require` externo;
- implementar a busca e a extração com endpoints **reais**, descobertos no site;
- usar `makeStream()` do template para normalizar a saída.

Formato mínimo do stream retornado:

```js
{
  id: "<provider>:<identificador-unico>",
  name: "NomeDoProvider 1080p",
  title: "Titulo • Ep 2 • 1080p • NomeDoProvider",
  url: "https://.../master.m3u8",   // http(s), m3u8 ou mp4
  quality: "1080p",                  // 4k, 1080p, 720p, 480p, 360p
  format: "m3u8",
  type: "m3u8",
  headers: { "User-Agent": "...", "Referer": "..." },
  provider: "<id>"
}
```

`findMedia(title, mediaType)` deve devolver `{ id, title, ... }` ou `null`.
`getPlayableStreams(media, mediaType, season, episode)` deve devolver a lista de
streams. Quando o site não permite, devolva `[]` com comentário `TODO` explicando
o que falta.

## 4. Regras de pesquisa (importantíssimas)

1. **Nunca invente endpoint.** Use `curl -sSL -A "Mozilla/5.0 ..."`, `webfetch`
   e inspeção de bundles JS para encontrar rotas reais.
2. Teste a rota antes de escrever o provider: observe uma resposta HTTP real
   (JSON com resultados, manifest `#EXTM3U`, etc.).
3. Respeite o limite de tempo: se um site não renderiza ou exige navegador,
   classifique como `blocked`/`unverified` e escreva um stub seguro.
4. Sites protegidos por Cloudflare, Turnstile, captcha, WebAssembly ou streaming
   SSE não precisam ser forçados. Documente o bloqueio no `status` e siga em frente.
5. Chaves TMDB embutidas em bundles são públicas e podem mudar; o provider aceita
   `userConfig.tmdbApiKey` como alternativa.
6. Não persista segredos, tokens de sessão ou cookies de usuário nos arquivos.

## 5. Regras de status

Cada `status/<id>.json` **deve** conter:

```json
{
  "id": "<id>",
  "site": "Nome",
  "status": "verified | unverified | blocked | dead | stub | error",
  "checkedAt": "ISO-8601",
  "domainsTestados": ["..."],
  "endpoints": ["..."],
  "notes": "motivo da classificação (obrigatório)",
  "version": "0.1.0",
  "supportedTypes": ["movie", "tv"],
  "formats": ["m3u8", "mp4"]
}
```

Significado:

- `verified`: você **observou** uma busca ou player respondendo com dados reais;
- `unverified`: site responde, mas a API/player não foi confirmada;
- `blocked`: Cloudflare/403/captcha/verificação;
- `dead`: domínio fora do ar;
- `stub`: sem informação suficiente;
- `error`: falha inesperada ao investigar.

Somente `verified` entra habilitado no manifest — e apenas se o provider existir.
Todos os outros ficam listados com `enabled: false` e o motivo na descrição.

## 6. Fluxo de trabalho

Para cada site:

1. Pesquise e valide os endpoints.
2. Copie `template/provider.js` para `providers/<id>.js` e implemente as duas
   funções específicas.
3. Escreva `status/<id>.json`.
4. Rode `node --check providers/<id>.js`.
5. Faça commit **somente dos seus arquivos** (use pathspec explícito no `git add`).
6. Ao final da leva, rode `node scripts/auto-manifest.js`. Ele valida cada site,
   gera `manifest.json` + `data/manifest-report.json` e commita apenas esses
   arquivos. Use `--refresh` para atualizar a reachability e `--push` para
   publicar. Sites `off`/`invalid` ficam **fora** do manifest, com o motivo no
   relatório; nunca reinsira esses sites manualmente.

Regras de colaboração:

- **Máximo de 3 subagentes simultâneos.** O restante fica em fila e é retomado
  depois; trabalho parcial deve ser commitado antes de pausar.
- Nunca edite `manifest.json` à mão — regenere com `scripts/build-manifest.js`.
- Nunca altere providers/status de outro agente. Se precisar corrigir, mencione
  no relatório para o coordenador.
- Ao receber ordem de parar: pare imediatamente, commite o que já tem e informe
  o que ficou pendente e os achados parciais. Isso evita perda de trabalho.

## 7. Comandos

```bash
node scripts/parse-fmhy.js /caminho/video.html   # reextrai seções do FMHY
node scripts/check-domains.js                    # atualiza reachability
node scripts/build-manifest.js                   # regenera manifest.json
node test/project.test.js                        # valida providers e manifest
node scripts/serve.js                            # serve o manifest na rede local
```

Se `npm` não existir, use `node` diretamente. Se o shell da sessão principal
falhar com `SIGTRAP`, delegue os comandos a um subagentes e preserve o trabalho
em commits pequenos.

## 8. Definição de "pronto"

Um serviço só está pronto quando:

- `providers/<id>.js` existe, passa em `node --check` e exporta `getStreams`;
- `status/<id>.json` existe com `notes` preenchido e status honesto;
- `node test/project.test.js` passa para aquele site;
- `manifest.json` foi regenerado depois das mudanças.

Um provider `verified` ainda deve passar pelo Plugin Tester da versão debug do
Nuvio antes de ser recomendado ao usuário final.

## 9. Aviso legal

Este projeto não hospeda nem distribui conteúdo. Sites mudam de domínio, exigem
login ou bloqueiam acesso a qualquer momento. Use com responsabilidade e apenas
onde você tenha direito de acessar o material.
