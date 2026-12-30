# Agenda Natália Rodrigues

Sistema próprio de gestão do **Espaço de Beleza (Lorena)** — cópia fiel das
rotinas que a equipe já usa (menu, telas, campos e fluxos), com identidade
preto & dourado e a logomarca repaginada do salão. **Independente**: não há
conexão nem sincronização com nenhum outro sistema; os dados são importados
uma única vez para o banco privado do salão e depois o sistema anda sozinho.

Código e visual originais. A logomarca preserva o círculo aberto, o perfil
feminino, a caligrafia “Natalia”, “RODRIGUES” espaçado e “Mega Hair”, em
dourado elegante sobre preto.

## Arquitetura

- **Frontend estático** (GitHub Pages): `index.html` + `css/styles.css` +
  `js/app.js`, sem build. Única dependência externa: `@supabase/supabase-js`
  via CDN.
- **Banco/login**: Supabase (Auth e-mail/senha + Postgres com RLS por unidade
  e papel: administrador, recepção, profissional). Schema em
  `supabase/001_schema.sql` e políticas em `supabase/002_rls.sql`
  (migrações em `supabase/migrations/`).
- **`js/config.js`** guarda a URL do projeto e a chave **publicável**
  (publishable) — pública por design; quem protege os dados são o login e o
  RLS. Nunca coloque `service_role`/secret nem senha do banco no frontend.
- Sem login válido, o sistema mostra só a tela de acesso (e a página pública
  de agendamento). **Nenhum dado fictício** é exibido como real e não há
  `localStorage` como fonte de verdade.

## Telas (menu na ordem das rotinas do salão)

Vendas · Agenda · Clientes · Relatórios · Financeiro · Comissões ·
Anamneses · Galeria · Serviços · Pacotes · Produtos · Fornecedores ·
Profissionais · Negócio · Configurações · Assinatura · Ajuda · Sobre · Sair.
(Sem módulo de marketing: notificações ficam em Configurações e
aniversariantes/ausentes em Relatórios.)

Padrão de app: listas em cartões, busca/filtro, botão verde **+ Adicionar**,
toque no cartão abre o modal inferior de ações/detalhe.

- **Vendas/comandas**: abas Abertas/Concluídas, filtro por período/cliente/
  profissional/comissões; itens de serviço/produto/pacote/crédito com
  profissional por item; **pagamentos separados por linha, com a data real
  do recebimento** (adiantamento é pagamento comum); desconto, saldo,
  concluir/reabrir/cancelar pelas funções do banco (baixa de estoque e
  crédito uma única vez), recibo imprimível.
- **Agenda**: grade por profissional + lista, Hoje/Calendário/Filtrar,
  status, Confirmar/Concluir/Não compareceu/Cancelar/Excluir, lembrete no
  WhatsApp, alterar, gerar comanda e solicitações online pendentes no topo.
- **Clientes**: busca nome/telefone, Devedores/Credores, Histórico, Pacotes,
  Anamnese, Galeria, WhatsApp, Ligar, Agendar, Vender, Alterar, Deletar.
- **Relatórios**: aniversariantes, Visão 360°, ausentes 30+, devedores/
  credores, pacotes abertos, financeiro sintético/mensal/fluxo/contas,
  vendas analítico/profissional/serviço/formas, agenda por status, estoque,
  comissões — com exportação CSV.
- **Financeiro**: resumo receitas/despesas/saldo, lançamentos com
  categoria/conta/forma/status; recebimentos de comanda entram uma vez por
  pagamento (sem dupla contagem).
- **Comissões**: por mês/profissional, detalhe por item, pagamento dos
  pendentes. Regras travadas também no banco: **Tayna e Anaile assalariadas,
  sem percentual; Júlia 50% somente em unha de gel, manutenção de gel e
  extensão de unha**.
- **Anamneses**: fichas das clientes (ficha, alergias, preferências).
- **Galeria**: fotos por URL (ver pendências).
- **Serviços/Pacotes/Produtos/Fornecedores**: cadastros completos; pacotes
  com itens/quantidades e saldos por cliente; produtos com estoque,
  movimentações e entrada/ajuste.
- **Profissionais/usuários**: cadastro, cor na agenda, regra de comissão,
  **Permissões** (papel + acessos) e **Horários** por dia da semana.
- **Negócio**: dados da unidade e horários.
- **Configurações**: Conta e acesso, Agenda (incl. agendamento online),
  Vendas (formas de pagamento), Financeiro (categorias/contas),
  Notificações (modelos), Integrações, Exportação (CSV clientes/financeiro).
- **Agendamento online público**: `index.html#agendar` — lê só as views
  públicas e grava solicitação **pendente** para a equipe confirmar.

## Como testar localmente

```bash
cd agenda-natalia-rodrigues
python3 -m http.server 8000
# abra http://localhost:8000          (login da equipe)
# abra http://localhost:8000/#agendar (página pública)
node --check js/app.js   # sintaxe
node tests/logic.test.js # menu, comissões, totais, estrutura
node tests/dom.test.js   # renderização em DOM simulado (sem rede)
```

## Estado e pendências honestas

- O frontend já fala com o projeto Supabase real pela chave publicável, mas
  **ainda não há usuários nem dados importados**: o login só funcionará após
  a criação dos usuários da equipe e a importação dos cadastros/históricos.
  Quem entra sem vínculo com a unidade vê o aviso “Acesso ainda não liberado”.
- Primeiro acesso/recuperação de senha usam o e-mail do Supabase Auth
  (link de redefinição); a pessoa cria a própria senha — senhas antigas não
  são importáveis.
- Galeria guarda URLs em `unit_settings.branding.gallery` (o schema não tem
  tabela própria); upload de arquivo para o Supabase Storage é pendência.
- Crédito de pacote no editor de comanda pede o ID do pacote aberto da
  cliente; selecionar a partir da ficha da cliente é melhoria pendente.
- Só após login/importação dá para provar em produção: RLS por papel,
  conclusão de comanda com baixa única, comissões lançadas e solicitação
  online caindo na agenda.

## Estrutura

```
index.html          login, agendamento público e shell do app
assets/             logomarca repaginada (WebP/PNG) e favicon
css/styles.css      tema preto & dourado, padrão de app, impressão clara
js/config.js        URL + chave publicável do Supabase
js/app.js           autenticação, telas, fluxos e camada de dados
supabase/           schema, RLS, migrações e plano de migração
tests/              testes de lógica e de renderização (Node, sem rede)
ESPECIFICACAO.md    checklist seção por seção e status
```
