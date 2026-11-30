# PRD — Bookafé · Pedidos e Comandas

| | |
|---|---|
| **Produto** | Sistema de pedidos do Bookafé (cardápio digital + operação de pedidos) |
| **Versão** | 0.1 (rascunho para aprovação) |
| **Data** | 2026-11-30 |
| **Status** | Aguardando revisão do dono |
| **Base** | Código atual do repositório (`index.html`, `qr-mesas.html`, `README.md`) |

> **Como ler este documento.** Itens marcados **[SUPOSIÇÃO]** foram deduzidos do código e não confirmados. Itens marcados **[DECISÃO]** precisam de aprovação do dono antes de seguir para DESIGN.md e ARCHITECTURE.md. Este PRD não contém código.

---

## 1. Contexto e situação atual

O Bookafé é uma cafeteria em Nhandeara-SP, aberta desde 2011, com o lema "Livros que levam à fé".

**O que existe hoje (v1, estática):**

- Um cardápio digital em um único arquivo (`index.html`), hospedado no GitHub Pages, sem backend e sem banco de dados.
- O cliente escolhe os itens, vê subtotais e total, informa o nome e o jeito de receber (na mesa ou retirada; entrega existe no código, mas está desligada).
- Pagamento por **Pix** (QR Code com valor e identificador do pedido, ex.: `BKF4K9Z2Q`) ou **presencial** (cartão de débito, crédito ou dinheiro, com campo de troco).
- O pedido sai como **mensagem de WhatsApp** para o número do Bookafé.
- 10 mesas, cada uma com QR Code próprio que abre o cardápio com o número da mesa preenchido.
- O dono edita cardápio, preços, chave Pix e textos direto no arquivo (bloco "ÁREA DE EDIÇÃO"). Item esgotado = editar o arquivo e republicar.
- Modo `emAtualizacao`: enquanto ligado, os pedidos ficam pausados para o público (equipe testa com `?teste=1`).

**Estado de produção hoje:** o app ainda está em modo de atualização e com dados provisórios (WhatsApp e chave Pix "A PREENCHER", itens e preços ilustrativos, textos de endereço, horário e livros pendentes). **[DECISÃO D1]** O lançamento com dados reais é pré-requisito de tudo neste PRD (ver §11).

---

## 2. Problema

Quem opera o salão e o balcão tem hoje quatro dores. Elas decorrem do desenho atual: o app só **gera uma mensagem**, não **gerencia pedidos**.

| # | Dor | Causa raiz | Quem sofre |
|---|---|---|---|
| P1 | O Pix precisa ser conferido à mão no app do banco, comparando valor e identificador, antes de preparar | A página não sabe se o Pix caiu | Atendente / dono |
| P2 | Os pedidos chegam como mensagens soltas no WhatsApp, sem fila nem status | Não existe lista de pedidos | Cozinha / atendente |
| P3 | Item esgotado exige editar o código e republicar; enquanto isso o cliente pede o que acabou | O cardápio é um arquivo, não um dado editável | Dono / cliente |
| P4 | Não há visão da mesa nem histórico: várias pessoas pedem na mesma mesa, ninguém vê a conta acumulada e não há relatório de vendas | Cada pedido é independente e nada é guardado | Dono / atendente |

**[SUPOSIÇÃO S1]** A prioridade de dor é P1 → P2 → P3 → P4. Não foi confirmada pelo dono.
**[SUPOSIÇÃO S2]** Volume de pedidos: baixo a médio (dezenas por dia, com picos em horários de café e fim de tarde). Não confirmado. Isso define o porte da solução: simples, sem infraestrutura pesada.

---

## 3. Proposta de valor

Transformar o cardápio digital em um **sistema leve de pedidos** em que:

1. o pagamento Pix é **confirmado automaticamente**;
2. a equipe tem uma **fila de pedidos com status** em vez de mensagens soltas;
3. o dono marca item **esgotado em segundos pelo celular**;
4. (fase seguinte) a equipe vê a **comanda por mesa** e o **resumo do dia**.

O cliente continua com a experiência atual: escanear o QR da mesa, escolher, pagar, sem instalar app e sem criar conta.

---

## 4. Usuários e papéis

| Papel | Quem é | O que precisa fazer | Autenticação |
|---|---|---|---|
| **Cliente** | Pessoa na mesa, no balcão ou pedindo para retirar | Ver cardápio, montar pedido, pagar, acompanhar o status | Nenhuma (só informa o nome) |
| **Atendente / Cozinha** | Funcionário do salão ou da cozinha | Ver fila, mudar status do pedido, marcar esgotado, cobrar presencial | Login simples |
| **Dono (admin)** | Responsável pelo Bookafé | Tudo do atendente + editar cardápio e preços, ver relatório, gerir usuários da equipe | Login |

**[SUPOSIÇÃO S3]** A equipe tem até ~5 pessoas e usa o celular ou um tablet no balcão. **[DECISÃO D2]** Quantas pessoas da equipe usarão o painel e em quais aparelhos?

---

## 5. Jornadas principais

### J1 — Cliente pede na mesa e paga com Pix *(existe hoje; muda a confirmação)*
1. Escaneia o QR da mesa → o cardápio abre com "Você está na mesa N".
2. Adiciona itens, informa o nome, escolhe "Pix agora".
3. Paga no app do banco com o QR/copia e cola.
4. **Novo:** a tela do cliente passa para "Pagamento confirmado" sozinha, sem tocar em "Já paguei".
5. **Novo:** o pedido aparece na fila da equipe já marcado como **pago**.
6. **Novo:** o cliente vê o andamento (recebido → preparando → pronto).

### J2 — Cliente pede e paga ao atendente *(existe hoje)*
1. Mesmo caminho até a escolha de pagamento; escolhe "Chamar atendente na mesa" e a forma (débito, crédito ou dinheiro, com troco).
2. **Novo:** o pedido entra na fila como **pagar na mesa** (forma e troco visíveis).
3. O atendente cobra, marca como **pago** e o pedido segue.

### J3 — Cliente retira no balcão *(existe hoje)*
Igual a J1 ou J2, com "Retirada no balcão". **Novo:** o cliente vê quando o pedido está pronto.

### J4 — Equipe trabalha a fila *(novo)*
1. Abre o painel da equipe; vê pedidos novos em ordem de chegada, com mesa/nome, itens, observações e situação do pagamento.
2. Marca **preparando** → **pronto** → **entregue**.
3. Pedido novo dispara aviso visível/sonoro no painel.
4. Pedido pago-na-mesa: o atendente confirma o recebimento.

### J5 — Dono marca item esgotado *(novo)*
1. Abre o painel pelo celular → Cardápio → alterna "Esgotado" no item.
2. O cardápio público reflete a mudança sem republicar nada.

### J6 — Dono edita cardápio e vê o dia *(novo, fase 2)*
Cria/edita itens, categorias e preços pelo painel; consulta vendas do dia e itens mais pedidos.

### J7 — Comanda da mesa *(novo, fase 2)*
O atendente abre a mesa N e vê todos os pedidos acumulados e o total, e fecha a conta.

---

## 6. Requisitos funcionais

Prioridade: **M** = MVP (obrigatório) · **F2** = fase 2 · **F3** = depois.

### 6.1 Cardápio e pedido (cliente)
| ID | Requisito | Prior. |
|---|---|---|
| RF-01 | Manter a experiência atual: categorias, itens, tags (vegetariano, sem lactose, sem glúten, destaque), subtotal por item e total | M |
| RF-02 | Itens esgotados aparecem como indisponíveis e não podem ser adicionados | M |
| RF-03 | Carrinho continua a funcionar sem login; nome do cliente obrigatório | M |
| RF-04 | Modos de recebimento: na mesa (com nº de 1 a N), retirada no balcão; entrega permanece desligada | M |
| RF-05 | A mesa vem preenchida pelo QR (`?mesa=N`) e é validada contra o número de mesas configurado | M |
| RF-06 | Modo "cardápio em atualização" (pedidos pausados) e modo de teste continuam disponíveis | M |
| RF-07 | O servidor **recalcula o total** a partir dos preços do cardápio; nunca confia no valor enviado pelo navegador | M |
| RF-08 | O cliente não consegue pedir item que ficou esgotado entre a abertura da página e o envio; recebe aviso claro | M |

### 6.2 Pagamento
| ID | Requisito | Prior. |
|---|---|---|
| RF-10 | Pix com QR Code e copia e cola, valor exato e identificador único por pedido (como hoje) | M |
| RF-11 | **Confirmação automática do Pix** por intermediador de pagamento: o pedido muda para "pago" sem ação humana | M |
| RF-12 | A confirmação é idempotente: um mesmo aviso do intermediador, recebido duas vezes, não duplica o pagamento | M |
| RF-13 | Se a confirmação demorar ou falhar, o painel permite **confirmação manual** pelo atendente, com registro de quem confirmou | M |
| RF-14 | Pagamento presencial (débito, crédito, dinheiro, com troco) continua; fica "a receber" até o atendente confirmar | M |
| RF-15 | Pix expirado ou não pago: o pedido não entra na fila de preparo (decisão em D3) | M |
| RF-16 | Estorno/cancelamento de pedido pago é feito pelo dono, com registro | F2 |

### 6.3 Fila e status (equipe)
| ID | Requisito | Prior. |
|---|---|---|
| RF-20 | Painel da equipe com fila de pedidos em tempo quase real, mais antigos primeiro | M |
| RF-21 | Cada pedido mostra: identificador, mesa ou nome/modo, itens com quantidade, observações, forma e situação de pagamento, hora | M |
| RF-22 | Status: **recebido → preparando → pronto → entregue**; também **cancelado** | M |
| RF-23 | Aviso visual e sonoro de pedido novo | M |
| RF-24 | O cliente acompanha o status do próprio pedido na tela de confirmação, sem login (por identificador do pedido) | M |
| RF-25 | Filtro simples: abertos / pagos / a receber / finalizados do dia | F2 |
| RF-26 | Impressão do pedido para a cozinha | F3 |

### 6.4 Gestão do cardápio (equipe / dono)
| ID | Requisito | Prior. |
|---|---|---|
| RF-30 | Alternar **esgotado / disponível** de um item pelo celular, com efeito imediato no cardápio público | M |
| RF-31 | Criar, editar, ocultar itens e categorias; alterar preços | F2 |
| RF-32 | Histórico de alteração de preço | F3 |

### 6.5 Mesas e comandas
| ID | Requisito | Prior. |
|---|---|---|
| RF-40 | Cada pedido fica vinculado à mesa informada | M |
| RF-41 | Comanda da mesa: todos os pedidos da mesa, total acumulado, fechamento da conta | F2 |
| RF-42 | Divisão da conta por pessoa | F3 |

### 6.6 Relatórios
| ID | Requisito | Prior. |
|---|---|---|
| RF-50 | Resumo do dia: nº de pedidos, faturamento, por forma de pagamento | F2 |
| RF-51 | Itens mais vendidos e horários de pico | F2 |
| RF-52 | Exportar vendas em planilha | F3 |

### 6.7 Acesso
| ID | Requisito | Prior. |
|---|---|---|
| RF-60 | Login da equipe; o painel e as ações de gestão exigem autenticação | M |
| RF-61 | Dois papéis: atendente (fila, esgotado, confirmar pagamento) e dono (tudo) | M |
| RF-62 | Toda permissão é verificada no servidor, nunca só na tela | M |

---

## 7. Requisitos não funcionais

| ID | Requisito |
|---|---|
| RNF-01 | **Mobile-first:** cliente e equipe usam o celular; telas funcionam em tela pequena e conexão 4G fraca |
| RNF-02 | **Sem instalação e sem conta para o cliente.** Abrir pelo QR e pedir |
| RNF-03 | **Disponibilidade:** o app não pode ficar fora no horário de funcionamento. Se o sistema de pedidos cair, o cliente ainda consegue enviar o pedido pelo WhatsApp (contingência, ver RNF-04) |
| RNF-04 | **Degradação segura:** se o servidor de pedidos estiver indisponível, o cardápio continua visível e oferece o envio por WhatsApp, como hoje |
| RNF-05 | **Desempenho:** cardápio abre em até 3 s em 4G; atualização da fila em até 5 s |
| RNF-06 | **Segurança:** segredos (chaves do intermediador, credenciais) nunca no navegador; autorização no servidor; entrada validada; confirmação de pagamento com verificação de assinatura |
| RNF-07 | **Privacidade (LGPD):** coletar só o necessário (nome e mesa). Sem telefone/CPF do cliente no MVP. Definir prazo de retenção do histórico (D6) |
| RNF-08 | **Simplicidade operacional:** dono sem perfil técnico consegue operar; poucas peças para manter e custo mensal baixo |
| RNF-09 | **Acessibilidade:** contraste legível, botões grandes, textos claros em português |
| RNF-10 | **Rastreabilidade:** toda mudança de status e de pagamento registra quem e quando |

---

## 8. Telas

**Cliente (público)**
1. Cardápio (existente): abas de categoria, itens, barra do pedido fixa.
2. Janela do pedido (existente): itens, nome, modo, mesa, pagamento.
3. Pagamento Pix (existente): QR, copia e cola. **Novo:** estado "aguardando pagamento" com confirmação automática.
4. Acompanhamento do pedido (novo, substitui "Pedido enviado"): status em tempo quase real.

**Equipe (autenticada)**
5. Login.
6. Fila de pedidos.
7. Detalhe do pedido (ações de status e pagamento).
8. Cardápio: lista com chave esgotado/disponível (edição completa em F2).
9. Mesas / comandas (F2).
10. Resumo do dia (F2).

**Estados obrigatórios em todas as telas:** carregando, vazio (ex.: "Nenhum pedido agora"), erro com mensagem clara e ação de tentar de novo, e sem conexão.

---

## 9. Dados necessários (nível de requisito)

Detalhamento técnico fica para DATABASE.md. O produto precisa guardar:

- **Itens do cardápio:** nome, descrição, tamanho, preço, tags, categoria, esgotado, ordem, ativo.
- **Pedido:** identificador público, data/hora, nome do cliente, modo, mesa, observações, status, total (calculado no servidor).
- **Itens do pedido:** item, quantidade e **preço no momento do pedido** (para o histórico não mudar se o preço mudar).
- **Pagamento:** forma, situação (pendente, pago, falhou, expirado), valor, identificador do Pix, confirmação (automática ou manual e por quem), troco informado.
- **Equipe:** nome, e-mail/login, papel.
- **Registro de eventos:** mudanças de status e pagamento, com autor e hora.
- **Configuração da loja:** nome, nº de mesas, modos ativos, modo de atualização, dados de contato.

---

## 10. Integrações

| Integração | Uso | Prior. |
|---|---|---|
| **Intermediador de pagamento Pix** (Mercado Pago, Asaas ou PagSeguro) | Gerar a cobrança Pix e avisar o sistema quando for paga (webhook) | M |
| **WhatsApp** | Contingência de envio de pedido (RNF-04) e canal de contato; envio de mensagens automáticas ao cliente é opcional | M (contingência) |
| **GitHub Pages** | Hospedagem atual do cardápio | M (mantém) |
| **Impressora de pedidos** | Impressão para a cozinha | F3 |

**[DECISÃO D4]** Qual intermediador usar? Critérios: taxa por Pix recebido, facilidade de abrir conta para o CNPJ/CPF do Bookafé, prazo para o dinheiro cair, qualidade da documentação do webhook. Não escolhi um por falta de dados de custo e elegibilidade.

---

## 11. Escopo

### 11.1 MVP (primeira entrega)
Resolve P1, P2 e P3, as três dores de maior retorno:

- Lançamento com dados reais (D1), preservando o modo de atualização e o de teste.
- Cardápio vindo de uma fonte editável (para o esgotado funcionar sem republicar), com o servidor validando preço e disponibilidade.
- Pedido registrado no sistema, com identificador e status.
- Pix com confirmação automática + confirmação manual de contingência.
- Pagamento presencial com confirmação do atendente.
- Painel da equipe: login, fila, mudança de status, aviso de pedido novo.
- Acompanhamento do pedido pelo cliente.
- Alternar esgotado/disponível pelo celular.
- Contingência por WhatsApp quando o sistema estiver fora.

### 11.2 Fase 2
Comanda por mesa e fechamento de conta, edição completa de cardápio e preços, filtros da fila, resumo do dia, itens mais vendidos e horários de pico, estorno/cancelamento com registro.

### 11.3 Fora de escopo (por ora)
Entrega em domicílio · conta/login do cliente · programa de fidelidade · cupons e promoções · venda e estoque de livros · controle de estoque de insumos · emissão de nota fiscal · app nativo · múltiplas lojas · impressão automática · divisão da conta por pessoa.

> **Sobre os livros.** O Bookafé é também uma livraria/espaço de leitura, e o texto `livros` está pendente no app atual. **[DECISÃO D5]** O sistema de pedidos deve tratar livros (venda ou empréstimo) ou fica restrito a cafeteria? Assumi que fica restrito à cafeteria no MVP.

---

## 12. Critérios de sucesso

Os valores-alvo são sugestões. **[DECISÃO D7]** confirmar as metas.

| Métrica | Hoje (estimado) | Meta do MVP |
|---|---|---|
| Pedidos Pix conferidos manualmente | 100% | **~0%** (confirmação automática; manual só em contingência) |
| Tempo entre o cliente pagar e o pedido estar liberado para preparo | Depende de alguém conferir o banco | **Menos de 30 s** |
| Pedidos perdidos ou esquecidos (relato da equipe) | Sem medição | **Zero por semana** |
| Tempo para marcar um item esgotado | Editar código e republicar | **Menos de 1 min, pelo celular** |
| Pedidos de itens esgotados | Sem medição | **Zero** |
| Adoção pela equipe | — | **100% dos pedidos passam pela fila** em 2 semanas |
| Disponibilidade no horário de funcionamento | — | ≥ 99% (com contingência por WhatsApp nos demais casos) |

---

## 13. Riscos

| Risco | Impacto | Mitigação |
|---|---|---|
| Intermediador exige conta/documentos que o Bookafé ainda não tem | Atrasa P1 | Decidir D4 cedo; começar a abertura da conta em paralelo |
| Taxa por transação reduz a margem de cafés de baixo valor | Custo recorrente | Levantar taxas antes de aprovar; considerar manter "Pix direto" como opção (D3) |
| Equipe não adota o painel e continua pelo WhatsApp | Entrega sem valor | Treino curto, painel simples, um mês de uso lado a lado |
| Sistema cai em horário de pico | Perda de pedidos | Contingência por WhatsApp (RNF-04); monitoramento |
| Pagamento confirmado duas vezes ou perdido | Erro financeiro | Idempotência (RF-12) e confirmação manual com registro (RF-13) |
| Cliente adultera valor ou item no navegador | Prejuízo | Total e disponibilidade validados no servidor (RF-07, RF-08) |
| Dados provisórios (WhatsApp, Pix, preços) vão ao ar | Pagamento para destino errado | Checklist de lançamento (D1) e auditoria final (etapa 20 do pipeline) |

---

## 14. Decisões que dependem do dono

| ID | Decisão | Recomendação provisória |
|---|---|---|
| **D1** | Data e checklist para sair do modo "em atualização" com dados reais (WhatsApp, chave Pix, preços, endereço, horário) | Fazer antes de qualquer desenvolvimento novo |
| **D2** | Quantas pessoas e que aparelhos usarão o painel | Celular de cada atendente + um tablet ou celular fixo no balcão/cozinha |
| **D3** | O que acontece com Pix não pago: cancelar o pedido após X minutos? Manter "Pix direto sem intermediador" como alternativa? | Cancelar após 10 min e não manter a alternativa |
| **D4** | Qual intermediador de pagamento Pix | Comparar taxas e requisitos dos 3 candidatos |
| **D5** | Livros entram no sistema de pedidos? | Não, só cafeteria no MVP |
| **D6** | Por quanto tempo guardar o histórico de pedidos | 12 meses, só nome e mesa |
| **D7** | Metas de sucesso (§12) | Aprovar ou ajustar |
| **D8** | Fase 2 começa com comanda por mesa ou com relatório? | Comanda, se a dor P4 for sentida no salão |

---

## 15. Suposições, resumidas

- **S1** Prioridade das dores: P1 → P2 → P3 → P4.
- **S2** Volume baixo a médio, com picos.
- **S3** Equipe de até ~5 pessoas, com celular ou tablet.
- **S4** O Bookafé tem ou consegue abrir conta em um intermediador de pagamento Pix.
- **S5** A equipe tem acesso à internet estável no local.
- **S6** O cliente usa o celular próprio para escanear o QR e pagar.
- **S7** Um único ponto de venda, em um único idioma (português).

---

## 16. Próximo passo

Aprovar este PRD (ou devolver ajustes nas decisões D1 a D8) para seguir ao **DESIGN.md**.
