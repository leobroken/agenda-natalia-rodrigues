/* Testes das regras puras e da estrutura do frontend.
 * Rode: node tests/logic.test.js
 * Não acessa rede nem contas: valida menu, comissões, totais da comanda
 * e presença das seções/tabelas reais do schema no código. */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const app = require('../js/app.js');
let passed = 0;
function test(name, fn) { fn(); passed++; console.log('ok -', name); }

test('menu na ordem exata, sem Marketing', () => {
  assert.deepStrictEqual(app.MENU.map(m => m[1]), [
    'Vendas', 'Agenda', 'Clientes', 'Relatórios', 'Financeiro', 'Comissões',
    'Anamneses', 'Galeria', 'Serviços', 'Pacotes', 'Produtos', 'Fornecedores',
    'Profissionais', 'Negócio', 'Configurações', 'Assinatura', 'Ajuda', 'Sobre', 'Sair'
  ]);
});

test('comissão: política none (Tayna/Anaile) sempre zero', () => {
  const prof = { commission_policy: 'none' };
  const item = { item_type: 'service', quantity: 1, unit_price: 200, discount_amount: 0,
    commission_enabled: true, commission_rate: 50 };
  assert.deepStrictEqual(app.commissionFor(prof, item, { gel_eligible: true }),
    { enabled: false, rate: 0, amount: 0 });
});

test('comissão: gel_50 (Júlia) 50% só em serviço de gel', () => {
  const prof = { commission_policy: 'gel_50' };
  const gel = { item_type: 'service', quantity: 1, unit_price: 180, discount_amount: 0,
    commission_enabled: false, commission_rate: 0 };
  assert.strictEqual(app.commissionFor(prof, gel, { gel_eligible: true }).amount, 90);
  assert.strictEqual(app.commissionFor(prof, gel, { gel_eligible: false }).amount, 0);
  assert.strictEqual(app.commissionFor(prof,
    Object.assign({}, gel, { item_type: 'product' }), { gel_eligible: true }).amount, 0);
});

test('comissão: personalizada respeita liga/desliga e percentual', () => {
  const prof = { commission_policy: 'custom' };
  const item = { item_type: 'service', quantity: 2, unit_price: 100, discount_amount: 20,
    commission_enabled: true, commission_rate: 30 };
  assert.strictEqual(app.commissionFor(prof, item, null).amount, 54);
  assert.strictEqual(app.commissionFor(prof,
    Object.assign({}, item, { commission_enabled: false }), null).amount, 0);
});

test('comanda: pagamentos separados, adiantamento soma sem fundir linhas', () => {
  const items = [
    { quantity: 1, unit_price: 630, discount_amount: 0 },
    { quantity: 1, unit_price: 300, discount_amount: 0 }
  ];
  const payments = [
    { amount: 400, status: 'received', paid_at: '2026-12-01' }, // adiantamento
    { amount: 300, status: 'received', paid_at: '2026-12-10' },
    { amount: 999, status: 'pending', paid_at: '2026-12-10' }   // não recebido: fora
  ];
  const t = app.saleTotals(items, payments, 30);
  assert.strictEqual(t.subtotal, 930);
  assert.strictEqual(t.total, 900);
  assert.strictEqual(t.paid, 700);
  assert.strictEqual(t.balance, 200);
});

test('frontend fala com tabelas/views/funções reais do schema', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');
  for (const name of ['sales', 'sale_items', 'sale_payments', 'appointments', 'clients',
    'professionals', 'professional_schedules', 'services', 'package_templates',
    'package_template_items', 'products', 'stock_movements', 'suppliers',
    'financial_entries', 'commission_ledger', 'commission_payouts', 'unit_settings',
    'unit_memberships', 'profiles', 'payment_methods', 'online_booking_requests',
    'client_balances', 'package_balance_summary', 'stock_position',
    'financial_monthly_summary', 'commission_summary',
    'public_units', 'public_services', 'public_professionals',
    'conclude_sale', 'reopen_sale', 'cancel_sale', 'online_booking_enabled']) {
    assert.ok(src.includes(name), 'faltando referência a ' + name);
  }
  for (const section of ['vendas', 'agenda', 'clientes', 'relatorios', 'financeiro',
    'comissoes', 'anamneses', 'galeria', 'servicos', 'pacotes', 'produtos',
    'fornecedores', 'profissionais', 'negocio', 'configuracoes', 'assinatura',
    'ajuda', 'sobre']) {
    assert.ok(src.includes('SCREENS.' + section), 'faltando tela ' + section);
  }
});

test('sem localStorage como fonte de verdade e sem dados fictícios', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');
  assert.ok(!/localStorage\.(getItem|setItem)\(\s*'(?!anr-theme)/.test(src), 'localStorage só para preferência de tema');
  assert.ok(!/Cliente Exemplo|90000-/.test(src), 'não deve conter dados fictícios');
});

test('config aponta para o projeto Supabase com chave publicável', () => {
  const cfg = fs.readFileSync(path.join(__dirname, '..', 'js', 'config.js'), 'utf8');
  assert.ok(cfg.includes('https://dohthmametzalrjdkurc.supabase.co'));
  assert.ok(/sb_publishable_[A-Za-z0-9_-]+/.test(cfg), 'publishable key presente');
  assert.ok(!/service_role|sb_secret_/.test(cfg.replace(/NUNCA[\s\S]*?banco\./, '')),
    'nenhuma chave secreta no config');
});

console.log('\n' + passed + ' testes passaram.');
