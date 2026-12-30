/* Testes leves das regras críticas. Rode: node tests/logic.test.js */
'use strict';
const assert = require('assert');
const app = require('../js/app.js');
let passed = 0;
function test(name, fn) { fn(); passed++; console.log('ok -', name); }

test('seed tem profissionais, serviços e dados fictícios', () => {
  const s = app.seedState();
  assert.deepStrictEqual(s.professionals.map(p => p.name),
    ['Natália Rodrigues', 'Tayna', 'Anaile', 'Júlia']);
  assert.ok(s.services.length >= 16);
  assert.ok(s.clients.every(c => /Exemplo/.test(c.name)));
});

test('comissão: Tayna e Anaile nunca recebem percentual', () => {
  const s = app.seedState();
  const gel = s.services.find(x => x.name === 'Unha de Gel');
  for (const profId of ['prof-tayna', 'prof-anaile']) {
    const item = { type: 'service', refId: gel.id, name: gel.name, professionalId: profId,
      qty: 1, price: 200, commissionEnabled: true, commissionRate: 50 };
    assert.strictEqual(app.itemCommission(s, item), 0, profId);
    assert.deepStrictEqual(app.defaultCommission(s, profId, 'service', gel.id, gel.name),
      { enabled: false, rate: 0 });
  }
});

test('comissão: Júlia 50% só no gel, nunca mão/pé normal', () => {
  const s = app.seedState();
  for (const name of ['Unha de Gel', 'Manutenção de Gel', 'Extensão de Unha']) {
    const svc = s.services.find(x => x.name === name);
    const dc = app.defaultCommission(s, 'prof-julia', 'service', svc.id, svc.name);
    assert.deepStrictEqual(dc, { enabled: true, rate: 50 }, name);
    const item = { type: 'service', refId: svc.id, name, professionalId: 'prof-julia',
      qty: 1, price: svc.price, commissionEnabled: true, commissionRate: 50 };
    assert.strictEqual(app.itemCommission(s, item), svc.price * 0.5, name);
  }
  for (const name of ['Mão', 'Pé', 'Pé e Mão', 'Blindagem', 'Manutenção Fibra']) {
    const svc = s.services.find(x => x.name === name);
    const item = { type: 'service', refId: svc.id, name, professionalId: 'prof-julia',
      qty: 1, price: svc.price, commissionEnabled: true, commissionRate: 50 };
    assert.strictEqual(app.itemCommission(s, item), 0, name);
  }
});

test('agenda: conflito detectado e encaixe é decisão consciente', () => {
  const s = app.seedState();
  const base = s.appointments[0]; // Tayna hoje 10:00, 60 min
  const clash = { id: 'x', professionalId: base.professionalId, date: base.date, time: '10:30', duration: 60, status: 'agendado' };
  assert.strictEqual(app.appointmentsOverlap(s, clash, null).length, 1);
  const free = { ...clash, time: '11:00' };
  assert.strictEqual(app.appointmentsOverlap(s, free, null).length, 0);
  const otherProf = { ...clash, professionalId: 'prof-anaile' };
  assert.strictEqual(app.appointmentsOverlap(s, otherProf, null).length, 0);
});

test('comanda: pagamento parcial, total, saldo e troco', () => {
  const sale = { items: [{ qty: 1, price: 630 }, { qty: 2, price: 70 }], discount: 20,
    payments: [{ amount: 200 }] };
  let t = app.saleTotals(sale);
  assert.strictEqual(t.subtotal, 770); assert.strictEqual(t.total, 750);
  assert.strictEqual(t.paid, 200); assert.strictEqual(t.balance, 550);
  sale.payments.push({ amount: 600 });
  t = app.saleTotals(sale);
  assert.strictEqual(t.balance, -50); assert.strictEqual(t.change, 50);
});

test('estoque baixa uma única vez mesmo concluindo de novo', () => {
  const s = app.seedState();
  const prod = s.products[0]; const before = prod.qty;
  const sale = { id: 'sale-test', clientId: 'cli-1', status: 'aberta', discount: 0, payments: [],
    items: [{ id: 'i1', type: 'product', refId: prod.id, name: prod.name, qty: 2, price: prod.price, stockDeductedQty: 0 }] };
  app.concludeSale(s, sale);
  assert.strictEqual(prod.qty, before - 2);
  sale.status = 'aberta'; // reabrir e concluir de novo (edição repetida)
  app.concludeSale(s, sale);
  assert.strictEqual(prod.qty, before - 2, 'não pode baixar duas vezes');
  app.cancelSale(s, sale); // cancelamento estorna
  assert.strictEqual(prod.qty, before);
});

test('pacote: venda ativa créditos e uso de crédito não duplica', () => {
  const s = app.seedState();
  const tpl = s.packageTemplates[0];
  const sale = { id: 'sale-pkg', clientId: 'cli-2', status: 'aberta', discount: 0, payments: [],
    items: [{ id: 'i1', type: 'package', refId: tpl.id, name: tpl.name, qty: 1, price: tpl.price }] };
  app.concludeSale(s, sale);
  app.concludeSale(s, sale); // concluir de novo não cria outro pacote
  const created = s.clientPackages.filter(p => p.clientId === 'cli-2');
  assert.strictEqual(created.length, 1);
  assert.strictEqual(created[0].totalCredits, tpl.credits);

  const pkg = created[0];
  const useSale = { id: 'sale-use', clientId: 'cli-2', status: 'aberta', discount: 0, payments: [],
    items: [{ id: 'i2', type: 'credit', refId: pkg.serviceId, clientPackageId: pkg.id, name: 'Crédito', qty: 1, price: 0, creditApplied: false }] };
  app.concludeSale(s, useSale);
  app.concludeSale(s, useSale);
  assert.strictEqual(pkg.usedCredits, 1, 'crédito usado uma única vez');
  app.cancelSale(s, useSale);
  assert.strictEqual(pkg.usedCredits, 0, 'cancelamento estorna o crédito');
});

test('texto de confirmação pronto para WhatsApp', () => {
  const s = app.seedState();
  const text = app.confirmationText(s, s.appointments[0]);
  assert.ok(text.includes('Cliente Exemplo A'));
  assert.ok(text.includes('Escova'));
  assert.ok(text.includes('Tayna'));
});

console.log('\n' + passed + ' testes passaram.');
