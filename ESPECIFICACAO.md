# Especificação e checklist — Agenda Natália Rodrigues

Status: frontend refeito espelhando os fluxos mapeados do sistema atual do
salão (cópia fiel e independente, sem conexão/sincronização), ligado ao
Supabase real pela chave publicável. Usuários e dados ainda não importados.
Legenda: ✅ implementado no frontend · 🔜 depende de login/importação para
provar em produção · ⚠️ limitação conhecida

## Identidade visual
- ✅ Tema preto & dourado, logomarca repaginada (menu, login, página pública, favicon).
- ✅ Padrão de app: barra superior, menu lateral/gaveta, cartões, busca/filtro,
  botão verde “+ Adicionar”, modal inferior de ações/detalhe.
- ✅ Responsivo (celular/computador) e impressão de recibo/relatórios.

## Menu (ordem exata, sem Marketing)
Vendas, Agenda, Clientes, Relatórios, Financeiro, Comissões, Anamneses,
Galeria, Serviços, Pacotes, Produtos, Fornecedores, Profissionais, Negócio,
Configurações, Assinatura, Ajuda, Sobre, Sair.

## Seções
1. **Vendas** ✅ abas Abertas/Concluídas, filtros, itens por profissional,
   pagamentos separados com data real (adiantamento = pagamento comum),
   desconto/saldo, concluir/reabrir/cancelar via RPC, recibo. 🔜 baixa única
   de estoque/crédito e comissões provadas após importação.
2. **Agenda** ✅ grade por profissional + lista, Hoje/Calendário/Filtrar,
   status e ações Confirmar/Concluir/Não compareceu/Cancelar/Excluir/
   WhatsApp/Alterar/Gerar comanda, solicitações online pendentes.
3. **Clientes** ✅ busca, devedores/credores, Histórico/Pacotes/Anamnese/
   Galeria/WhatsApp/Ligar/Agendar/Vender/Alterar/Deletar, campos mapeados
   (profissão/endereço em `address` jsonb).
4. **Relatórios** ✅ clientes (aniversariantes, 360°, ausentes, devedores,
   pacotes abertos), financeiro, vendas, agenda, estoque, comissões; CSV.
5. **Financeiro** ✅ resumo, lançamentos, categorias/contas, status;
   recebimento de comanda gera um lançamento por pagamento.
6. **Comissões** ✅ mês/profissional, detalhe, pagar pendentes; regras
   Tayna/Anaile zero e Júlia 50% só no gel (frontend + trava no banco).
7. **Anamneses** ✅ fichas a partir das clientes.
8. **Galeria** ⚠️ fotos por URL em `unit_settings.branding.gallery`;
   upload para Storage pendente (schema sem tabela própria).
9. **Serviços** ✅ categoria, preço, duração, comissão %, gel, online.
10. **Pacotes** ✅ modelo, validade, itens/quantidades, saldos por cliente.
11. **Produtos** ✅ custo/venda, estoque/mínimo, SKU, movimentações, ajuste.
12. **Fornecedores** ✅ cadastro completo.
13. **Profissionais** ✅ usuários, cor, regra de comissão, Permissões
    (papel + flags + módulos) e Horários. 🔜 vínculo login↔profissional
    nasce na criação dos usuários.
14. **Negócio** ✅ dados da unidade, endereço, horários, online.
15. **Configurações** ✅ Conta e acesso, Agenda, Vendas, Financeiro,
    Notificações (modelos), Integrações, Exportação CSV.
16. **Assinatura/Ajuda/Sobre** ✅ informativos do sistema próprio.
17. **Agendamento online** ✅ `#agendar`: views públicas + solicitação
    pendente; desativado mostra aviso. 🔜 provar com unidade/serviços reais.

## Plataforma
- ✅ Login real Supabase Auth (entrar, esqueci a senha, primeiro acesso,
  definir nova senha pelo link), papéis e RLS respeitados na camada de dados.
- ✅ Sem dados fictícios e sem localStorage como fonte de verdade.
- 🔜 Criar usuários da equipe, importar cadastros/históricos, reconciliar
  contagens/totais e testar com a equipe antes de aposentar o sistema atual.
- ⚠️ Crédito de pacote no editor pede ID do pacote aberto (seleção pela
  ficha da cliente é melhoria pendente).
