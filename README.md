# Apontamento de Horas

Aplicação web para calcular as horas trabalhadas a partir das batidas de ponto e lançá-las no **Businessmap**.

## Funcionalidades

- **Período e feriados:** atalhos (hoje, semana, mês) e detecção de fins de semana e feriados nacionais e estaduais da UF, inclusive em períodos que atravessam o ano.
- **Colar do ponto:** cole o espelho de ponto (Ctrl+V) e as batidas são preenchidas. O leitor aceita:
  - rótulos em linhas separadas (`Entrada` / `08:00` / `Saída` / `12:00`);
  - rótulo e horário na mesma linha (`Entrada 08:00`);
  - várias batidas na mesma linha, separadas por espaço ou tabulação;
  - `Horas extras` e `Ausências`.
- **Importar o relatório do ponto (PDF):** no passo 1 ou 2, clique em **Importar PDF do ponto** (ou arraste o arquivo). O app lê o *Cartão de Ponto* no próprio navegador (o arquivo não é enviado a nenhum servidor), monta o período do relatório, preenche as batidas e mostra o total trabalhado e o saldo do banco de horas. Day off, folgas, férias, atestados e feriados do relatório viram a situação do dia. Colar o texto copiado do PDF também funciona.
- **Cálculo robusto** (em minutos inteiros):
  - avisa sobre batida sem par, intervalos sobrepostos, virada da meia-noite e jornada acima de 12h;
  - quando as batidas diferem de *jornada + HE − AUS* do ponto, mostra um alerta e você escolhe qual valor vale.
- **Lançamento no Businessmap:**
  - clique nas horas de um dia, ou em "Lançar dias pendentes";
  - busque o card em **Meus cards**, **Por quadro**, **Recentes** ou **Buscar em todos**, que procura pelo número ou pelo nome em qualquer quadro, mesmo em cards que não são seus;
  - escolha entre **uma atividade** ou **dividir** entre várias (em horas ou %, com a soma sempre fechando no total);
  - no lançamento de vários dias, vincule cada parte a um dia e informe horas ou percentual das horas pendentes desse dia; a revisão só é liberada quando todos os dias fecham;
  - opção de aplicar a mesma divisão aos outros dias;
  - revisão antes do envio, com aviso se o dia já tem horas lançadas no Businessmap.
- **Categoria** do tempo (Desenvolvimento, Produto, Reunião Interna…), escolhida por atividade. O app lembra a última categoria usada em cada quadro.
- **Tipo de atividade** (Melhoria, Correção, Suporte): quando a atividade não tem categoria, o tipo vai no início do comentário.
- **Conferência** (aba no topo): lista os seus lançamentos do Businessmap em um período, com dia, quadro, card, subtarefa, categoria e comentário.
  - atualiza sozinha ao mudar o período e sempre que você entra na aba (o botão "Buscar lançamentos" continua disponível);
  - filtros por quadro e categoria, e busca por card, ID, subtarefa ou comentário;
  - agrupamento por dia (com comparação ao total trabalhado, quando o dia está no período em apuração) ou por card;
  - **editar** tempo, comentário, data e categoria direto no Businessmap (`PATCH`);
  - **remover a categoria**: a API não aceita categoria vazia na edição, então o app cadastra um novo lançamento sem categoria e exclui o antigo (nessa ordem, para nada se perder; se a exclusão falhar, o app avisa). O mesmo recurso é oferecido, com confirmação, se o Businessmap recusar uma mudança de data ou categoria;
  - **excluir** um lançamento, com confirmação.
- **Kanban** (aba no topo), em três visões:
  - **Meu foco**: seus cards em andamento, bloqueados e próximos, como responsável ou corresponsável, em todos os seus times, com cronômetro, lançamento e as horas de hoje;
  - **Todos os times**: cards por seção, bloqueados, parados e limites estourados de cada time, e a lista do que precisa de atenção;
  - **Quadro**: mostra o quadro do time escolhido, com as colunas, subcolunas, raias e limites do Businessmap.
  - seletor de time (quadro) com busca, agrupado por área de trabalho; o app lembra o último;
  - filtros por texto, pessoa, tipo, bloqueados e parados (em andamento e há 5 dias ou mais na mesma posição);
  - raias do quadro, por pessoa ou por prioridade; clique no título de uma coluna para recolhê-la;
  - colunas acima do limite ficam destacadas (limites de áreas mescladas ainda não são considerados);
  - **mover cards** arrastando (no celular, segure o card), com `Shift` + `←`/`→` no card em foco ou pelo campo Coluna dos detalhes. A mudança é gravada no Businessmap e pode ser desfeita; se for recusada, o card volta ao lugar;
  - ao passar de um limite, vale a política do quadro (livre, com motivo ou proibido); critérios de saída pendentes pedem confirmação;
  - se o quadro tiver uma regra de chegada ou de saída que o card não atende, o app busca a regra e mostra as condições;
  - se outra pessoa já moveu o card, o app avisa e atualiza o quadro em vez de sobrescrever;
  - em raias por pessoa ou por prioridade, soltar o card em outra raia muda o responsável ou a prioridade;
  - clique no card para ver a descrição e, no mesmo painel, **lançar horas**, trocar responsável, corresponsáveis, prioridade e prazo, concluir ou criar subtarefas, comentar e **bloquear**;
  - **novo card** pelo botão ou pela tecla `C`, com card pai opcional (alguns quadros o exigem).
- **Cronômetro**: iniciado no painel do card, aparece no topo em todas as abas e continua ao recarregar a página (fica só neste navegador). Há um por vez; ao parar, ele abre o lançamento já preenchido, e o tempo só é apagado depois de lançado.
- **Resultado sempre em dia:** ao abrir o passo 3 ou voltar para o Apontar, o app confere em segundo plano (uma consulta) o que está lançado no Businessmap no período. Lançamentos feitos direto no Businessmap ou em outro computador também contam.
- **Exportação Excel** com batidas, totais, tipo, cards lançados e status.
- **Meu perfil**: o avatar no canto superior direito (visível quando conectado) abre uma tela de consulta com o nome completo, o usuário, o e-mail e a foto cadastrados no Businessmap. Para alterar esses dados, use **Minha conta** no próprio Businessmap.
- **Interface responsiva** (celular, tablet e desktop), com tema claro e escuro.

## Pull requests do GitHub (opcional)

Em **Configurações**, informe um token do GitHub com leitura de *Pull requests* (e de *Contents* e *Commit statuses*, para o CI) e a organização ou os repositórios do time. O Kanban passa a mostrar a situação do PR em cada card, e **Meu foco**, os reviews que esperam por você.

Um PR é ligado ao card quando tem o número (3 dígitos ou mais) ou o ID personalizado dele na branch ou no título, ou o link do card na descrição. São lidos os PRs abertos e os integrados nos últimos 14 dias. O token fica só no navegador e vai ao backend pelo header `X-Github-Token`, que o repassa ao GitHub sem gravar nem registrar em log.

## API Key do Businessmap

1. No Businessmap, clique no canto superior direito → **My Account** → **API** → **Show API key**.
2. No app, abra **Configurações**, cole a chave e clique em **Salvar e testar**.

A chave fica salva **apenas no seu navegador** (localStorage) e vai para o backend em cada chamada pelo header `X-Businessmap-Key`. O backend só repassa a chave ao Businessmap: não grava nem registra em log.

## Como executar localmente

```bash
cd backend
pip install -r requirements.txt
python app.py
```

No Windows, se `python` não for encontrado, use `py app.py`. Depois abra **http://localhost:8000**: o backend também serve o frontend.

## Testes

```bash
# Núcleo de cálculo, leitor do ponto e fluxo de lançamento (Node 18+)
node --test frontend/tests/*.test.mjs

# Cliente/proxy do Businessmap (respostas simuladas, sem chamar a API real)
cd backend
pip install -r requirements-dev.txt
python -m pytest
```

## Variáveis de ambiente (backend)

| Variável | Padrão | Uso |
| --- | --- | --- |
| `GITHUB_GRAPHQL_URL` | `https://api.github.com/graphql` | Endereço da API GraphQL do GitHub |
| `BUSINESSMAP_BASE_URL` | `https://lugardegente.businessmap.io/api/v2` | Endereço da API v2 |
| `ALLOWED_ORIGINS` | `*` | Origens permitidas no CORS, separadas por vírgula |
| `PORT` | `8000` | Porta (apenas `python app.py`) |

## Estrutura

```
apontamento-horas/
├── backend/
│   ├── app.py                       # FastAPI: feriados, Excel e proxy /api/bm/*
│   ├── services/
│   │   ├── businessmap_client.py    # Cliente da API v2 do Businessmap
│   │   ├── kanban_board.py          # Monta o quadro Kanban (puro, testável)
│   │   ├── github_client.py, github_error.py # Busca de pull requests no GitHub
│   │   ├── pull_requests.py         # Situação dos pull requests (puro, testável)
│   │   ├── kanban_overview.py       # Resumo de vários times (puro, testável)
│   │   └── holidays_service.py      # Feriados por UF
│   └── tests/
├── frontend/
│   ├── index.html
│   ├── css/                 # style.css (geral) e kanban.css
│   ├── js/
│   │   ├── hours.js     # Cálculo, divisão e leitor do ponto colado (puro, testável)
│   │   ├── ponto-report.js # Leitor do relatório "Cartão de Ponto" (puro, testável)
│   │   ├── pdf-text.js  # Texto do PDF no navegador (pdf.js sob demanda)
│   │   ├── launched-sync.js # Concilia os lançamentos do período com o Businessmap
│   │   ├── api.js       # Backend + Businessmap (chave no navegador)
│   │   ├── launch.js    # Fluxo de lançamento
│   │   ├── conference.js # Conferência: listar, filtrar, editar e excluir lançamentos
│   │   ├── kanban.js    # Aba Kanban: estado, busca e ações
│   │   ├── kanban-board.js # Filtros, raias e limites do quadro (puro, testável)
│   │   ├── kanban-moves.js # Posição, limites e critérios ao mover (puro, testável)
│   │   ├── kanban-rules.js # Explica regras de chegada e saída (puro, testável)
│   │   ├── kanban-drag.js  # Arrastar e soltar com mouse ou toque
│   │   ├── kanban-view.js  # HTML do quadro
│   │   ├── kanban-details-view.js # HTML do painel do card
│   │   ├── kanban-card-actions.js # Gravações do painel do card
│   │   ├── kanban-overview.js # Regras de Meu foco e Todos os times (puro, testável)
│   │   ├── kanban-overview-screen.js # Busca e ações dessas duas visões
│   │   ├── kanban-focus-view.js, kanban-teams-view.js, kanban-overview-line.js # HTML das duas visões
│   │   ├── github.js, github-settings.js # Token e configuração do GitHub
│   │   ├── pull-requests.js # Vínculo e situação dos PRs (puro, testável)
│   │   ├── pulls-store.js, pulls-view.js # PRs carregados e seu HTML
│   │   ├── kanban-options.js # Opções dos campos de seleção
│   │   ├── kanban-new-card-dialog.js, kanban-block-dialog.js # Diálogos do Kanban
│   │   ├── kanban-co-owners.js # Campo de corresponsáveis
│   │   ├── kanban-parent-picker.js # Escolha do card pai
│   │   ├── log-dialog.js # Lançar horas em um card
│   │   ├── timer.js     # Regras do cronômetro (puro, testável)
│   │   ├── timer-bar.js # Cronômetro na barra do topo
│   │   ├── ui.js        # Helpers de interface
│   │   └── app.js       # Orquestração dos 3 passos
│   └── tests/hours.test.mjs
└── docs/businessmap-openapi.json    # Spec da API usada como referência
```

## Detalhes da integração

- O tempo é enviado em **segundos** (`minutos × 60`), que é o formato do campo `time` da API, então não há perda por arredondamento.
- A busca em todos os quadros usa `GET /cards` (`card_ids`/`custom_ids`) para números e `POST /openSearch/cards` para nomes.
- A conferência usa `GET /loggedTime` e completa card, quadro, subtarefa e categoria. A edição usa `PATCH /loggedTime/{id}` (tempo, comentário, data e categoria), e a exclusão usa `DELETE /loggedTime/{id}`.
- Meu foco e Todos os times usam uma busca só: `GET /boards?expand=structure` e `GET /cards` por seção, em geral três consultas.
- O Kanban usa `GET /boards/{id}/currentStructure` e `GET /cards` a cada busca (em geral, duas consultas) e só repete ao voltar à aba depois de um minuto ou pelo botão de atualizar.
- Mover um card usa `GET /cards/{id}` (confere se ele ainda está no mesmo lugar) e `PATCH /cards/{id}` com `column_id`, `lane_id`, `position` e, se preciso, `exceeding_reason`.
- Chamadas que criam algo (horas, cards, comentários, subtarefas) não são repetidas depois de um erro 502, 503 ou 504, porque o Businessmap pode ter gravado antes de falhar.
- Todos os lançamentos de um envio vão em um único `POST /loggedTime/createMany`. Se um item for recusado, nenhum é salvo.
- Limites padrão da API: 30 requisições por minuto e 600 por hora. Ao receber 429 com espera curta, o backend tenta de novo automaticamente.
