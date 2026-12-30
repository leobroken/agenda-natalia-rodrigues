# Agenda Natália Rodrigues

Sistema web de gestão do **Espaço de Beleza (Lorena)** — agenda, agendamento online,
comandas/vendas, clientes, profissionais, serviços, produtos/estoque, pacotes,
financeiro, comissões, relatórios, marketing, fornecedores e configurações.

Código e visual do sistema **originais** (identidade premium preto & dourado).
A logomarca do salão foi repaginada a partir da arte enviada pelo Leo, preservando
o círculo aberto, o perfil feminino, a caligrafia “Natalia”, “RODRIGUES” espaçado
e “Mega Hair”, agora em dourado elegante sobre preto. As funcionalidades são
rotinas genéricas de gestão de salão, implementadas do zero.

## Como abrir

É um site estático, sem build:

- **Direto no navegador:** abra o `index.html`.
- **Servidor local (recomendado para testar):**
  ```bash
  cd agenda-natalia-rodrigues
  python3 -m http.server 8000
  # abra http://localhost:8000
  ```

## Como publicar no GitHub Pages

1. Envie estes arquivos para a raiz do repositório (ou pasta `docs/`).
2. No GitHub: **Settings → Pages → Build and deployment → Deploy from a branch**,
   escolha a branch e a pasta onde está o `index.html`.
3. O site fica em `https://<usuario>.github.io/<repositorio>/`.

Não há etapa de build nem dependências externas (fontes do sistema, CSS/JS próprios).

## O que funciona nesta versão

- **Início:** indicadores do dia/mês, próximos atendimentos, comandas abertas,
  saldo a receber, estoque baixo/zerado e atalhos.
- **Agenda:** visão do dia e semana/lista, filtros por profissional/status,
  criar/editar/remarcar/cancelar, confirmar, concluir, faltou, observações,
  alerta de conflito com opção consciente de encaixe, gerar comanda do atendimento
  e texto de confirmação pronto para copiar/WhatsApp.
- **Agendamento online:** prévia da página pública (serviço/profissional/data/hora)
  criando solicitação pendente na agenda + catálogo de serviços/produtos com contato.
- **Vendas/comandas:** itens de serviço/produto/pacote/crédito, profissional por item,
  desconto, comissão ligada/desligada e percentual, pagamentos múltiplos
  (forma/data/valor/parcelas), adiantamento como pagamento, total/pago/saldo/troco,
  aberta/concluída/cancelada, devedoras e credoras, baixa de estoque e uso de
  crédito de pacote **uma única vez** mesmo com edições repetidas.
- **Clientes:** CRUD, busca, contato/WhatsApp, aniversário, observações, anamnese,
  histórico de agendamentos/compras, pacotes e saldo.
- **Profissionais:** CRUD, especialidades, horários, ativo/inativo e regra de comissão.
  Regras do salão já aplicadas: **Tayna e Anaile assalariadas, sem percentual;
  Júlia 50% somente em unha de gel, manutenção de gel e extensão de unha**
  (nunca mão/pé normal).
- **Serviços:** CRUD, categoria, duração, preço, comissão padrão, ativo/inativo.
  Os 16 serviços iniciais têm preços/durações de cadastro inicial, editáveis.
- **Produtos/estoque:** CRUD, categoria, custo, preço, quantidade, mínimo, fornecedor,
  catálogo público, alertas zero/baixo/negativo, entradas/saídas/ajustes e histórico.
- **Pacotes:** modelos, venda/ativação para cliente, créditos totais/usados/restantes,
  validade e histórico de uso.
- **Financeiro:** receitas de vendas, despesas (CRUD), categorias, formas de pagamento,
  fluxo por período, contas a pagar/receber e fechamento/resumo.
- **Comissões:** cálculo por profissional e período respeitando as regras acima,
  detalhe por item e status pago/pendente.
- **Relatórios:** filtros por período; vendas por dia, profissional, serviço, produto
  e forma de pagamento; clientes; estoque; exportação CSV e impressão
  (impressão em fundo claro/texto escuro).
- **Marketing:** modelos de mensagens, confirmações do dia, aniversariantes e
  clientes sem retorno, com copiar texto e link `wa.me`.
- **Fornecedores:** CRUD e vínculo com produtos.
- **Configurações:** dados do salão, horários, unidade, formas de pagamento,
  usuários/perfis (demonstrativo), backup/importação/restauração.

Todos os dados iniciais são **fictícios** (“Cliente Exemplo”, telefones 90000-000x).
Nenhum cliente, valor ou telefone real está no código.

## Limites reais desta versão (importante)

- **Dados só neste navegador** (`localStorage`): não sincroniza entre celular e
  computador, e limpar os dados do navegador apaga tudo. Use **Exportar backup**
  em Configurações com frequência.
- **Login é apenas demonstrativo** (cadastro de usuários/perfis): não protege os
  dados e não é multiusuário de verdade.
- **Não é seguro para produção** com várias pessoas nem para dados reais sensíveis
  enquanto não houver login real + banco compartilhado.
- Agendamento online é uma prévia local: a solicitação cai na agenda deste mesmo
  navegador. Para clientes de verdade, precisa da fase com banco compartilhado.

## Próximos passos para produção

1. Publicar esta versão no GitHub Pages e testar telas/fluxos com a equipe.
2. Criar projeto **Firebase** ou **Supabase**: autenticação real (e-mail/senha),
   banco compartilhado e regras de acesso por perfil (administrador, recepção,
   profissional, financeiro).
3. Migrar a persistência: toda leitura/escrita passa por `loadState()`/`saveState()`
   em `js/app.js`; trocar essas funções por chamadas à API mantém telas e regras.
4. Página pública de agendamento com link próprio, disponibilidade real e
   confirmação automática no WhatsApp.
5. Backups automáticos, histórico de alterações por usuário e, depois, lembretes
   automáticos e relatórios avançados.

## Estrutura

```
index.html          página única (shell + navegação)
assets/             logomarca repaginada (WebP/PNG transparente) e favicon
css/styles.css      tema preto & dourado, responsivo e impressão clara
js/app.js           dados, regras de negócio, telas e eventos (sem dependências)
tests/logic.test.js testes das regras críticas (node tests/logic.test.js)
ESPECIFICACAO.md    checklist seção por seção e status
```

## Testes

```bash
node --check js/app.js     # sintaxe
node tests/logic.test.js   # comissão, conflito, comanda, estoque, pacote
```
