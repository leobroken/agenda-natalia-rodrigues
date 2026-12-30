# Especificação e checklist — Agenda Natália Rodrigues

Status da primeira versão local (site estático, dados no navegador).
Legenda: ✅ funcional nesta versão · 🔜 fase de produção (login/banco compartilhado)

## Identidade visual
- ✅ Tema premium preto & dourado: preto profundo/grafite nas superfícies, dourado
  elegante contido em bordas finas, ícones, estados ativos e botões principais.
- ✅ Logomarca do salão repaginada em preto & dourado, preservando círculo aberto,
  perfil feminino, caligrafia “Natalia”, “RODRIGUES” e “Mega Hair” (menu lateral,
  página pública, PNG transparente e favicon do perfil).
- ✅ Títulos em serifada elegante (stack do sistema), interface em sans limpa.
- ✅ Texto marfim/branco suave e secundário cinza quente, contraste AA verificado.
- ✅ Responsivo (celular/computador), menu recolhível no celular.
- ✅ Impressão de relatórios em fundo claro e texto escuro.

## Seções
1. **Início/dashboard** ✅ indicadores dia/mês, próximos atendimentos, comandas
   abertas, saldo a receber, estoque baixo/zerado, atalhos, aviso de solicitações online.
2. **Agenda** ✅ dia e semana/lista, filtros profissional/status, criar/editar/
   remarcar/cancelar, confirmar/concluir/faltou, observações, conflito com encaixe
   consciente, gerar comanda, texto de confirmação copiar/WhatsApp.
3. **Agendamento online/catálogo** ✅ prévia da página pública, solicitação pendente
   na agenda, catálogo serviços/produtos com contato. 🔜 link público real com
   disponibilidade e confirmação automática.
4. **Vendas/comandas** ✅ itens serviço/produto/pacote/crédito, profissional por item,
   qtd/preço/desconto, comissão on/off e %, pagamentos múltiplos com parcelas,
   adiantamento, total/pago/saldo/troco, aberta/concluída/cancelada, devedoras/
   credoras, baixa de estoque e crédito de pacote sem duplicar em edições repetidas.
5. **Clientes** ✅ CRUD, busca, contato/WhatsApp, aniversário, observações, anamnese,
   histórico de agendamentos/compras, pacotes e saldo.
6. **Profissionais** ✅ CRUD, especialidades, horários, ativo/inativo, regra de
   comissão (Tayna/Anaile sem percentual; Júlia 50% só no gel).
7. **Serviços** ✅ CRUD, categoria, duração, preço, comissão padrão, ativo/inativo,
   marcação de serviço de gel. 16 serviços iniciais editáveis.
8. **Produtos/estoque** ✅ CRUD, categoria, custo/preço/qtd/mínimo, fornecedor,
   catálogo, alertas zero/baixo/negativo, entradas/saídas/ajustes, histórico.
9. **Pacotes** ✅ modelos, venda/ativação, créditos totais/usados/restantes,
   validade, histórico de uso.
10. **Financeiro** ✅ receitas, despesas CRUD, categorias, formas de pagamento,
    fluxo por período, contas a pagar/receber, fechamento/resumo, CSV.
11. **Comissões** ✅ por profissional/período com as regras do salão, detalhe por
    item, pago/pendente.
12. **Relatórios** ✅ período; vendas por dia/profissional/serviço/produto/forma de
    pagamento; clientes; estoque; CSV e impressão.
13. **Marketing** ✅ modelos, confirmações do dia, aniversariantes, sem retorno,
    copiar texto e link wa.me. 🔜 envio automático (exige integração oficial).
14. **Fornecedores** ✅ CRUD e produtos vinculados.
15. **Configurações** ✅ salão/horários/unidade/formas de pagamento, usuários/perfis
    demonstrativos, backup JSON exportar/importar, restaurar exemplos, avisos de limite.

## Plataforma
- ✅ Site estático pronto para GitHub Pages, sem build, pt-BR, BRL/data/hora.
- ✅ Persistência local (localStorage) + backup/importação/restauração.
- ✅ Validação de formulários, estados vazios, confirmação antes de excluir,
  acessibilidade básica (foco visível, aria, contraste AA).
- 🔜 Login real e perfis com permissão de verdade.
- 🔜 Banco compartilhado (Firebase/Supabase) e sincronização entre aparelhos.
- 🔜 Agendamento online público, lembretes automáticos, auditoria de alterações.

## Regras de negócio travadas
- Tayna e Anaile: assalariadas, **nenhum** percentual, em nenhum item.
- Júlia: **50% apenas** em unha de gel, manutenção de gel e extensão de unha.
- Adiantamento = pagamento normal na comanda.
- Concluir comanda baixa estoque/usa crédito **uma única vez** por item;
  cancelar estorna.
- Receita do financeiro = pagamentos recebidos (não é lucro).
- Estoque exibido = posição registrada (não é contagem física).
