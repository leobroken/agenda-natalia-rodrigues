/* Teste de renderização com DOM simulado e Supabase falso (sem rede).
 * Rode: node tests/dom.test.js
 * Prova: sem sessão -> tela de login; com sessão+membership -> menu na
 * ordem exata e tela de Vendas renderiza; agendamento público desativado
 * mostra aviso claro. NÃO prova login real nem RLS (exige usuários/dados). */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function makeElement() {
  return {
    innerHTML: '', textContent: '', hidden: false, value: '', disabled: false,
    style: {}, dataset: {}, elements: {},
    classList: { add() {}, remove() {}, toggle() { return false; }, contains() { return false; } },
    setAttribute() {}, getAttribute() { return null; },
    addEventListener() {}, appendChild() {}, remove() {}, focus() {}, click() {},
    querySelector() { return makeElement(); },
    querySelectorAll() { return []; }
  };
}

function runApp({ session, hash }) {
  const registry = {};
  const listeners = {};
  const unit = { id: 'unit-1', name: 'Espaço de Beleza', slug: 'lorena', whatsapp: '5511999999999' };
  const tableData = {
    profiles: { id: 'user-1', display_name: 'Leo', email: 'leo@example.com' },
    unit_memberships: [{ unit_id: 'unit-1', user_id: 'user-1', role: 'admin',
      can_view_financials: true, permissions: {}, units: unit }],
    professionals: [], services: [], service_categories: [], products: [],
    product_categories: [], payment_methods: [], package_templates: [],
    clients: [], suppliers: [], unit_settings: null, sales: [],
    public_units: [unit], public_services: [], public_professionals: []
  };
  function chain(table) {
    const c = {};
    for (const m of ['select', 'eq', 'is', 'in', 'gte', 'lte', 'gt', 'order', 'limit', 'not', 'insert', 'update', 'delete', 'upsert']) {
      c[m] = () => c;
    }
    c.maybeSingle = async () => ({ data: tableData[table] || null, error: null });
    c.single = async () => ({ data: tableData[table] || null, error: null });
    c.then = resolve => resolve({ data: tableData[table] || [], error: null });
    return c;
  }
  const fakeSupabase = {
    auth: {
      getSession: async () => ({ data: { session } }),
      onAuthStateChange() {},
      signOut: async () => ({}),
      signInWithPassword: async () => ({ error: { message: 'invalid' } }),
      resetPasswordForEmail: async () => ({ error: null }),
      updateUser: async () => ({ error: null })
    },
    from: chain,
    rpc: async () => ({ data: false, error: null })
  };
  const sandbox = {
    console, setTimeout, clearTimeout, URL, Blob: class {},
    location: { hash: hash || '', origin: 'http://localhost', pathname: '/', href: 'http://localhost/' },
    document: {
      querySelector(sel) { return registry[sel] || (registry[sel] = makeElement()); },
      querySelectorAll() { return []; },
      createElement() { return makeElement(); },
      addEventListener(ev, fn) { listeners[ev] = fn; }
    }
  };
  sandbox.window = {
    AGENDA_CONFIG: { SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_teste', PUBLIC_UNIT_SLUG: '' },
    supabase: { createClient: () => fakeSupabase },
    addEventListener() {}, scrollTo() {}, open() {}
  };
  sandbox.window.location = sandbox.location;
  vm.createContext(sandbox);
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');
  vm.runInContext(src, sandbox);
  listeners.DOMContentLoaded();
  return registry;
}
const tick = () => new Promise(r => setTimeout(r, 30));

(async () => {
  // 1) Sem sessão: tela de login, sem dados fictícios.
  let reg = runApp({ session: null });
  await tick();
  assert.strictEqual(reg['#authView'].hidden, false, 'login visível sem sessão');
  assert.strictEqual(reg['#appView'].hidden, true, 'app oculto sem sessão');
  assert.ok(/Primeiro acesso/.test(reg['#authNotice'].innerHTML), 'aviso de primeiro acesso');
  console.log('ok - sem sessão mostra login com aviso de primeiro acesso');

  // 2) Com sessão + membership admin: menu exato e Vendas renderiza.
  reg = runApp({ session: { user: { id: 'user-1', email: 'leo@example.com' } } });
  await tick(); await tick();
  assert.strictEqual(reg['#appView'].hidden, false, 'app visível com sessão');
  const nav = reg['#nav'].innerHTML;
  const labels = ['Vendas', 'Agenda', 'Clientes', 'Relatórios', 'Financeiro', 'Comissões',
    'Anamneses', 'Galeria', 'Serviços', 'Pacotes', 'Produtos', 'Fornecedores',
    'Profissionais', 'Negócio', 'Configurações', 'Assinatura', 'Ajuda', 'Sobre', 'Sair'];
  let pos = -1;
  for (const label of labels) {
    const i = nav.indexOf('>' + label + '<');
    assert.ok(i > pos, 'menu fora de ordem em ' + label);
    pos = i;
  }
  assert.ok(!nav.includes('Marketing'), 'sem módulo Marketing');
  assert.ok(reg['#main'].innerHTML.includes('Abertas'), 'abas de Vendas renderizadas');
  console.log('ok - com sessão renderiza menu exato (19 itens) e tela de Vendas');

  // 3) Agendamento público com online desativado: aviso claro, sem formulário.
  reg = runApp({ session: null, hash: '#agendar' });
  await tick(); await tick();
  assert.strictEqual(reg['#bookingView'].hidden, false, 'página pública visível');
  assert.ok(/desativado/.test(reg['#bookingBody'].innerHTML), 'aviso de desativado');
  console.log('ok - agendamento público desativado mostra aviso claro');

  console.log('\n3 testes de renderização passaram.');
})().catch(e => { console.error(e); process.exit(1); });
