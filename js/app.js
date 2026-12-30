/* Agenda Natália Rodrigues — sistema próprio do Espaço de Beleza (Lorena).
 * Código original, identidade preto & dourado. Fluxos espelham as rotinas
 * que a equipe já usa (menu, cartões, modal inferior), sem conexão nem
 * sincronização com nenhum sistema externo: os dados vivem no banco
 * privado do salão (Supabase: Auth + Postgres com RLS por unidade/papel).
 * Nenhum dado fictício é exibido como real: sem login válido, só a tela
 * de acesso e a página pública de agendamento aparecem.
 */
'use strict';

/* ================= Constantes e regras puras (testáveis) ================= */

// Menu na ordem exata das rotinas do salão. Sem módulo de marketing:
// notificações ficam em Configurações e aniversariantes/ausentes em Relatórios.
const MENU = [
  ['vendas', 'Vendas', '▤'],
  ['agenda', 'Agenda', '▦'],
  ['clientes', 'Clientes', '◉'],
  ['relatorios', 'Relatórios', '▥'],
  ['financeiro', 'Financeiro', '$'],
  ['comissoes', 'Comissões', '%'],
  ['anamneses', 'Anamneses', '✎'],
  ['galeria', 'Galeria', '▧'],
  ['servicos', 'Serviços', '✂'],
  ['pacotes', 'Pacotes', '▣'],
  ['produtos', 'Produtos', '⬢'],
  ['fornecedores', 'Fornecedores', '⬡'],
  ['profissionais', 'Profissionais', '♟'],
  ['negocio', 'Negócio', '⌂'],
  ['configuracoes', 'Configurações', '⚙'],
  ['assinatura', 'Assinatura', '★'],
  ['ajuda', 'Ajuda', '?'],
  ['sobre', 'Sobre', 'ℹ'],
  ['sair', 'Sair', '⎋']
];

const APPT_STATUS = {
  requested: 'Solicitado', scheduled: 'Agendado', confirmed: 'Confirmado',
  arrived: 'Chegou', in_progress: 'Em atendimento', completed: 'Concluído',
  cancelled: 'Cancelado', no_show: 'Não compareceu'
};
const SALE_STATUS = { open: 'Aberta', completed: 'Concluída', cancelled: 'Cancelada' };
const FIN_STATUS = { pending: 'Pendente', paid: 'Pago', overdue: 'Atrasado', cancelled: 'Cancelado' };
const COMMISSION_STATUS = {
  pending: 'A pagar', paid: 'Pago', cancelled: 'Cancelado',
  adjustment_required: 'Ajuste necessário', reversal_required: 'Estorno necessário'
};
const ROLE_LABEL = { admin: 'Administrador', reception: 'Recepção', professional: 'Profissional' };
const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

function money(v) {
  const n = Number(v) || 0;
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}
function num(v) { const n = Number(String(v == null ? '' : v).replace(',', '.')); return isNaN(n) ? 0 : n; }
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function onlyDigits(s) { return String(s || '').replace(/\D/g, ''); }
function waLink(phone, text) {
  let d = onlyDigits(phone);
  if (!d) return '';
  if (d.length <= 11) d = '55' + d;
  return 'https://wa.me/' + d + (text ? '?text=' + encodeURIComponent(text) : '');
}
function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso.length === 10 ? iso + 'T12:00:00' : iso);
  return isNaN(d) ? '—' : d.toLocaleDateString('pt-BR');
}
function fmtTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}
function fmtDateTime(iso) { return iso ? fmtDate(iso) + ' ' + fmtTime(iso) : '—'; }
function toDateInput(d) {
  const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset());
  return x.toISOString().slice(0, 10);
}
function toDateTimeInput(iso) {
  if (!iso) return '';
  const x = new Date(iso); x.setMinutes(x.getMinutes() - x.getTimezoneOffset());
  return x.toISOString().slice(0, 16);
}
function initials(name) {
  return String(name || '?').trim().split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase() || '?';
}

/* Regra de comissão do salão (espelho da trava no banco):
 * - política 'none' (Tayna/Anaile, assalariadas): sempre zero;
 * - política 'gel_50' (Júlia): 50% somente em serviço marcado gel_eligible;
 * - 'custom': percentual do item/serviço, se a comissão estiver ligada. */
function commissionFor(professional, item, service) {
  if (!professional || !item) return { enabled: false, rate: 0, amount: 0 };
  const base = Math.max((num(item.quantity) || 1) * num(item.unit_price) - num(item.discount_amount), 0);
  const policy = professional.commission_policy || 'custom';
  if (policy === 'none') return { enabled: false, rate: 0, amount: 0 };
  if (policy === 'gel_50') {
    if (item.item_type !== 'service' || !service || !service.gel_eligible) {
      return { enabled: false, rate: 0, amount: 0 };
    }
    return { enabled: true, rate: 50, amount: Math.round(base * 50) / 100 };
  }
  if (!item.commission_enabled) return { enabled: false, rate: 0, amount: 0 };
  const rate = num(item.commission_rate);
  return { enabled: true, rate, amount: Math.round(base * rate) / 100 };
}

/* Totais da comanda a partir de itens e pagamentos separados.
 * Adiantamento é pagamento comum com a data real do recebimento;
 * pagamentos distintos nunca são fundidos. */
function saleTotals(items, payments, discount) {
  const subtotal = (items || []).reduce((s, i) =>
    s + Math.max((num(i.quantity) || 1) * num(i.unit_price) - num(i.discount_amount), 0), 0);
  const total = Math.max(subtotal - num(discount), 0);
  const paid = (payments || []).filter(p => (p.status || 'received') === 'received')
    .reduce((s, p) => s + num(p.amount), 0);
  return { subtotal, total, paid, balance: total - paid };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { MENU, APPT_STATUS, SALE_STATUS, commissionFor, saleTotals, money, waLink, onlyDigits };
}
if (typeof document === 'undefined') { /* ambiente de teste (Node) */ }
else { initApp(); }

function initApp() {

/* ================= Estado e camada de dados ================= */
const cfg = window.AGENDA_CONFIG || {};
const configured = cfg.SUPABASE_URL && cfg.SUPABASE_PUBLISHABLE_KEY &&
  !/PREENCHER/.test(cfg.SUPABASE_PUBLISHABLE_KEY);
const sb = (configured && window.supabase)
  ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_PUBLISHABLE_KEY)
  : null;

const S = {
  user: null, profile: null, membership: null, unit: null,
  section: 'agenda', ref: {}, // dados de referência da unidade
  agendaDate: toDateInput(new Date()), agendaMode: 'grade',
  salesTab: 'open', salesFrom: '', salesTo: ''
};
const $ = sel => document.querySelector(sel);
const main = () => $('#main');

function toast(msg, isError) {
  const el = document.createElement('div');
  el.className = 'toast' + (isError ? ' error' : '');
  el.textContent = msg;
  $('#toastRoot').appendChild(el);
  setTimeout(() => el.remove(), 5200);
}
function fail(e, fallback) {
  console.error(e);
  toast((e && e.message) || fallback || 'Algo deu errado. Tente novamente.', true);
}
async function q(builder) {
  const { data, error } = await builder;
  if (error) throw error;
  return data;
}
const unitId = () => S.unit && S.unit.id;
const isAdmin = () => S.membership && S.membership.role === 'admin';
const canOperate = () => S.membership && ['admin', 'reception'].includes(S.membership.role);
const canFinancials = () => isAdmin() || (S.membership && S.membership.can_view_financials);
function refName(list, id, field) {
  const row = (S.ref[list] || []).find(r => r.id === id);
  return row ? (row[field || 'name'] || '—') : '—';
}
async function loadRefs() {
  if (!sb || !unitId()) return;
  const u = unitId();
  const [professionals, services, serviceCategories, products, productCategories,
    paymentMethods, packageTemplates, clients, suppliers, settings] = await Promise.all([
    q(sb.from('professionals').select('*').eq('unit_id', u).is('deleted_at', null).order('name')),
    q(sb.from('services').select('*').eq('unit_id', u).is('deleted_at', null).order('name')),
    q(sb.from('service_categories').select('*').eq('unit_id', u).order('sort_order')),
    q(sb.from('products').select('*').eq('unit_id', u).is('deleted_at', null).order('name')),
    q(sb.from('product_categories').select('*').eq('unit_id', u).order('sort_order')),
    q(sb.from('payment_methods').select('*').eq('unit_id', u).eq('active', true).order('sort_order')),
    q(sb.from('package_templates').select('*').eq('unit_id', u).is('deleted_at', null).order('name')),
    q(sb.from('clients').select('id,name,phone,whatsapp,email,birthday').eq('unit_id', u).is('deleted_at', null).order('name').limit(2000)),
    q(sb.from('suppliers').select('*').eq('unit_id', u).is('deleted_at', null).order('name')),
    q(sb.from('unit_settings').select('*').eq('unit_id', u).maybeSingle())
  ]);
  S.ref = { professionals, services, serviceCategories, products, productCategories,
    paymentMethods, packageTemplates, clients, suppliers, settings };
}

/* ================= Modal inferior e formulários ================= */
function openSheet(html) {
  const root = $('#sheetRoot');
  root.innerHTML = `<div class="sheet-backdrop" id="sheetBackdrop">
    <div class="sheet" role="dialog" aria-modal="true"><div class="sheet-grip"></div>${html}</div></div>`;
  $('#sheetBackdrop').addEventListener('click', e => { if (e.target.id === 'sheetBackdrop') closeSheet(); });
  const first = root.querySelector('input,select,textarea,button.action-btn,.sheet-actions .btn');
  if (first) first.focus();
  return root.querySelector('.sheet');
}
function closeSheet() { $('#sheetRoot').innerHTML = ''; }
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });

function actionSheet(title, sub, actions) {
  const sheet = openSheet(`<h2>${esc(title)}</h2>${sub ? `<p class="sheet-sub">${esc(sub)}</p>` : ''}
    <div class="action-list">${actions.map((a, i) =>
      `<button class="action-btn${a.danger ? ' danger' : ''}" data-act="${i}">
        <span class="nav-ico">${a.icon || '›'}</span>${esc(a.label)}</button>`).join('')}</div>`);
  sheet.querySelectorAll('[data-act]').forEach(btn => btn.addEventListener('click', () => {
    const a = actions[Number(btn.dataset.act)];
    if (!a.keepOpen) closeSheet();
    a.fn && a.fn();
  }));
  return sheet;
}
function confirmSheet(title, text, confirmLabel, fn, danger) {
  const sheet = openSheet(`<h2>${esc(title)}</h2><p class="sheet-sub">${esc(text)}</p>
    <div class="sheet-actions">
      <button class="btn" data-x="cancel">Voltar</button>
      <button class="btn ${danger ? 'btn-danger' : 'btn-gold'}" data-x="ok">${esc(confirmLabel)}</button>
    </div>`);
  sheet.querySelector('[data-x=cancel]').onclick = closeSheet;
  sheet.querySelector('[data-x=ok]').onclick = async ev => {
    ev.target.disabled = true;
    try { await fn(); closeSheet(); } catch (e) { fail(e); ev.target.disabled = false; }
  };
}

/* Formulário genérico: fields = [{key,label,type,options,required,step,placeholder,rows}]
 * types: text, tel, email, number, money, date, time, datetime, textarea, select, check, color, password */
function fieldHtml(f, value) {
  const v = value == null ? '' : value;
  if (f.type === 'check') {
    return `<label class="check"><input type="checkbox" name="${f.key}" ${v ? 'checked' : ''}> ${esc(f.label)}</label>`;
  }
  if (f.type === 'select') {
    const opts = (f.options || []).map(o => {
      const val = Array.isArray(o) ? o[0] : o, lab = Array.isArray(o) ? o[1] : o;
      return `<option value="${esc(val)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(lab)}</option>`;
    }).join('');
    return `<label class="field"><span>${esc(f.label)}${f.required ? ' *' : ''}</span>
      <select name="${f.key}" ${f.required ? 'required' : ''}>${f.allowEmpty ? '<option value="">—</option>' : ''}${opts}</select></label>`;
  }
  if (f.type === 'textarea') {
    return `<label class="field"><span>${esc(f.label)}</span>
      <textarea name="${f.key}" placeholder="${esc(f.placeholder || '')}">${esc(v)}</textarea></label>`;
  }
  const type = { money: 'number', number: 'number', datetime: 'datetime-local' }[f.type] || f.type || 'text';
  const step = f.type === 'money' ? '0.01' : (f.step || 'any');
  return `<label class="field"><span>${esc(f.label)}${f.required ? ' *' : ''}</span>
    <input type="${type}" name="${f.key}" value="${esc(v)}" ${type === 'number' ? `step="${step}" min="0"` : ''}
      placeholder="${esc(f.placeholder || '')}" ${f.required ? 'required' : ''}></label>`;
}
function readForm(form, fields) {
  const out = {};
  for (const f of fields) {
    const el = form.elements[f.key];
    if (!el) continue;
    if (f.type === 'check') out[f.key] = el.checked;
    else if (f.type === 'number' || f.type === 'money') out[f.key] = el.value === '' ? null : num(el.value);
    else if (f.type === 'datetime') out[f.key] = el.value ? new Date(el.value).toISOString() : null;
    else out[f.key] = el.value.trim() === '' ? null : el.value.trim();
  }
  return out;
}
function formSheet({ title, sub, fields, values, submitLabel, onSubmit, extraHtml }) {
  const sheet = openSheet(`<h2>${esc(title)}</h2>${sub ? `<p class="sheet-sub">${esc(sub)}</p>` : ''}
    <form id="sheetForm">${fields.map(f => fieldHtml(f, values ? values[f.key] : f.default)).join('')}
    ${extraHtml || ''}
    <div class="sheet-actions">
      <button type="button" class="btn" data-x="cancel">Cancelar</button>
      <button type="submit" class="btn btn-gold">${esc(submitLabel || 'Salvar')}</button>
    </div></form>`);
  const form = sheet.querySelector('#sheetForm');
  form.querySelector('[data-x=cancel]').onclick = closeSheet;
  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    try { await onSubmit(readForm(form, fields), form); closeSheet(); }
    catch (e) { fail(e); btn.disabled = false; }
  });
  return sheet;
}

/* Lista em cartões com busca e botão "+ Adicionar" (padrão do app). */
function listScreen({ searchPlaceholder, toolbarExtra, cardsHtml, addLabel, onAdd, emptyTitle, emptyText, onSearch }) {
  main().innerHTML = `
    <div class="toolbar">
      <div class="search-wrap"><input type="search" id="listSearch" placeholder="${esc(searchPlaceholder || 'Buscar')}" aria-label="Buscar"></div>
      ${toolbarExtra || ''}
    </div>
    <div id="listBody"></div>
    ${addLabel ? `<button class="btn btn-green fab-add" id="listAdd">+ ${esc(addLabel)}</button>` : ''}`;
  const body = $('#listBody');
  const render = term => {
    const html = cardsHtml((term || '').toLowerCase());
    body.innerHTML = html || `<div class="empty"><strong>${esc(emptyTitle || 'Nada por aqui ainda')}</strong>${esc(emptyText || '')}</div>`;
    if (onSearch) onSearch(body);
  };
  render('');
  $('#listSearch').addEventListener('input', e => render(e.target.value));
  if (addLabel && onAdd) $('#listAdd').onclick = onAdd;
  return render;
}
function cardHtml({ avatar, title, sub, side, value, chip, attrs }) {
  return `<button class="card" ${attrs || ''}><div class="card-row">
    ${avatar != null ? `<div class="avatar">${esc(avatar)}</div>` : ''}
    <div class="card-main"><div class="card-title">${esc(title)}</div>
    ${sub ? `<div class="card-sub">${esc(sub)}</div>` : ''}</div>
    <div class="card-side">${value ? `<div class="card-value">${esc(value)}</div>` : ''}
    ${chip || ''}${side ? `<div class="card-sub">${esc(side)}</div>` : ''}</div>
  </div></button>`;
}
function chipFor(status, map) {
  const cls = { confirmed: 'ok', completed: 'gold', cancelled: 'bad', no_show: 'bad',
    open: 'warn', paid: 'ok', overdue: 'bad', pending: 'warn', requested: 'warn' }[status] || '';
  return `<span class="chip ${cls}">${esc((map || {})[status] || status || '')}</span>`;
}
function loading() { main().innerHTML = '<div class="empty"><strong>Carregando…</strong>Buscando os dados da unidade.</div>'; }
function errorScreen(e) {
  main().innerHTML = `<div class="notice error">Não foi possível carregar: ${esc(e.message || e)}<br>
    <span class="small">Se o problema continuar, confira sua conexão e tente de novo.</span></div>
    <button class="btn btn-gold" onclick="location.reload()">Recarregar</button>`;
}
async function saveRow(table, values, id) {
  const payload = Object.assign({}, values, { unit_id: unitId() });
  if (id) return q(sb.from(table).update(payload).eq('id', id).eq('unit_id', unitId()).select().single());
  return q(sb.from(table).insert(payload).select().single());
}
async function softDelete(table, id) {
  return q(sb.from(table).update({ deleted_at: new Date().toISOString(), active: false })
    .eq('id', id).eq('unit_id', unitId()));
}

/* ================= Autenticação (Supabase Auth) ================= */
let authMode = 'login'; // login | forgot | first | reset
function showView(name) {
  $('#authView').hidden = name !== 'auth';
  $('#bookingView').hidden = name !== 'booking';
  $('#appView').hidden = name !== 'app';
}
function authNotice(html, cls) {
  $('#authNotice').innerHTML = html ? `<div class="notice ${cls || ''}">${html}</div>` : '';
}
function setAuthMode(mode) {
  authMode = mode;
  const conf = {
    login: ['Entre com seu e-mail e senha.', 'Entrar', true, false],
    forgot: ['Informe seu e-mail para receber o link de redefinição de senha.', 'Enviar link', false, false],
    first: ['Primeiro acesso: informe o e-mail cadastrado pela administração para criar sua senha.', 'Enviar link de acesso', false, false],
    reset: ['Bem-vinda(o) à Agenda Natália Rodrigues! Crie sua senha de acesso para entrar.', 'Criar senha e entrar', true, true]
  }[mode];
  $('#authSub').textContent = conf[0];
  $('#authSubmit').textContent = conf[1];
  $('#authPasswordField').hidden = !conf[2];
  $('#authEmailField').hidden = mode === 'reset';
  $('#authPassword2Field').hidden = !conf[3];
  $('#authPassword').autocomplete = mode === 'reset' ? 'new-password' : 'current-password';
  $('#authBack').hidden = mode === 'login';
  $('#authForgot').hidden = mode !== 'login';
  $('#authFirst').hidden = mode !== 'login';
  if (!configured) {
    authNotice('<strong>Configuração pendente.</strong> A chave pública do banco ainda não foi ' +
      'preenchida em <code>js/config.js</code>, então o login está desativado. Nenhum dado é exibido sem acesso válido.', 'error');
    $('#authSubmit').disabled = true;
  } else if (mode === 'login') {
    authNotice('Os acessos da equipe são criados pela administração. Se você ainda não tem senha, use <strong>Primeiro acesso</strong>.');
  } else authNotice('');
}
async function handleAuth(ev) {
  ev.preventDefault();
  if (!sb) return;
  const email = $('#authEmail').value.trim();
  const password = $('#authPassword').value;
  const btn = $('#authSubmit');
  btn.disabled = true;
  try {
    if (authMode === 'login') {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw new Error('E-mail ou senha inválidos. Se seu acesso ainda não foi criado, fale com a administração ou use “Primeiro acesso”.');
      await bootSession();
    } else if (authMode === 'forgot' || authMode === 'first') {
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
      if (error) throw error;
      authNotice('Se este e-mail estiver cadastrado, você receberá um link para criar/redefinir a senha. Confira também a caixa de spam.', 'ok');
      setTimeout(() => setAuthMode('login'), 4000);
    } else if (authMode === 'reset') {
      if (password.length < 8) throw new Error('A senha precisa ter pelo menos 8 caracteres.');
      if (password !== $('#authPassword2').value) throw new Error('As senhas não conferem.');
      const { error } = await sb.auth.updateUser({ password });
      if (error) throw error;
      toast('Senha salva. Bem-vinda(o)!');
      await bootSession();
    }
  } catch (e) { authNotice(esc(e.message || e), 'error'); }
  btn.disabled = false;
}
async function bootSession() {
  const { data } = await sb.auth.getSession();
  if (!data.session) { showView('auth'); setAuthMode('login'); return; }
  S.user = data.session.user;
  try {
    S.profile = await q(sb.from('profiles').select('*').eq('id', S.user.id).maybeSingle());
    const memberships = await q(sb.from('unit_memberships')
      .select('*, units(*)').eq('user_id', S.user.id).eq('active', true));
    if (!memberships.length) {
      showView('auth'); setAuthMode('login');
      authNotice('<strong>Acesso ainda não liberado.</strong> Seu login existe, mas ainda não está vinculado ' +
        'a uma unidade do salão. Peça à administração para concluir seu cadastro de usuário.', 'error');
      await sb.auth.signOut();
      return;
    }
    S.membership = memberships[0];
    S.unit = S.membership.units;
    await loadRefs();
    showView('app');
    renderNav();
    go(S.section || 'agenda');
  } catch (e) {
    showView('auth'); setAuthMode('login');
    authNotice('Não foi possível carregar seu acesso: ' + esc(e.message || e), 'error');
  }
}
async function signOut() {
  confirmSheet('Sair', 'Deseja sair do Agenda Natália Rodrigues?', 'Sair', async () => {
    if (sb) await sb.auth.signOut();
    S.user = S.profile = S.membership = S.unit = null;
    showView('auth'); setAuthMode('login');
  });
}

/* ================= Navegação ================= */
const SCREENS = {}; // preenchido abaixo: id -> função de renderização
function renderNav() {
  $('#drawerUnit').textContent = S.unit ? S.unit.name : 'Espaço de Beleza';
  $('#drawerUser').textContent = (S.profile && S.profile.display_name) || (S.user && S.user.email) || '';
  $('#drawerRole').textContent = ROLE_LABEL[S.membership.role] || S.membership.role;
  $('#nav').innerHTML = MENU.map(([id, label, icon]) =>
    `<button class="nav-item${S.section === id ? ' active' : ''}" data-nav="${id}">
      <span class="nav-ico">${icon}</span>${esc(label)}</button>`).join('');
  document.querySelectorAll('[data-nav]').forEach(b => b.onclick = () => go(b.dataset.nav));
}
function closeDrawer() {
  $('#drawer').classList.remove('open');
  $('#scrim').hidden = true;
  $('#menuBtn').setAttribute('aria-expanded', 'false');
}
async function go(section) {
  if (section === 'sair') { closeDrawer(); return signOut(); }
  S.section = section;
  closeDrawer();
  const item = MENU.find(m => m[0] === section);
  $('#pageTitle').textContent = item ? item[1] : section;
  $('#topActions').innerHTML = '';
  renderNav();
  try { await SCREENS[section](); }
  catch (e) { console.error(e); errorScreen(e); }
  main().focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

/* ================= Agendamento online público =================
 * Lê apenas as views públicas (public_units/services/professionals) e
 * insere uma solicitação pendente em online_booking_requests — a equipe
 * confirma depois na Agenda. Sem chave configurada, mostra aviso claro. */
async function renderBooking() {
  showView('booking');
  const body = $('#bookingBody');
  if (!sb) {
    body.innerHTML = `<div class="notice error"><strong>Agendamento online indisponível no momento.</strong><br>
      A configuração do sistema ainda está sendo concluída. Fale com o salão pelo WhatsApp.</div>`;
    return;
  }
  body.innerHTML = '<p class="muted">Carregando serviços…</p>';
  try {
    const units = await q(sb.from('public_units').select('*'));
    const unit = units.find(u => u.slug === cfg.PUBLIC_UNIT_SLUG) || units[0];
    if (!unit) {
      body.innerHTML = `<div class="notice">O agendamento online ainda não foi liberado para esta unidade.
        Fale com o salão pelo WhatsApp.</div>`;
      return;
    }
    $('#bookingTitle').textContent = unit.name;
    const enabled = await q(sb.rpc('online_booking_enabled', { p_unit_id: unit.id })).catch(() => false);
    if (!enabled) {
      body.innerHTML = `<div class="notice">O agendamento online está desativado no momento.
        Fale com o salão pelo WhatsApp${unit.whatsapp ? `: <a href="${waLink(unit.whatsapp)}" target="_blank" rel="noopener">${esc(unit.whatsapp)}</a>` : ''}.</div>`;
      return;
    }
    const [services, professionals] = await Promise.all([
      q(sb.from('public_services').select('*').eq('unit_id', unit.id).order('sort_order')),
      q(sb.from('public_professionals').select('*').eq('unit_id', unit.id).order('name'))
    ]);
    if (!services.length) {
      body.innerHTML = `<div class="notice">Nenhum serviço disponível para agendamento online ainda.
        Fale com o salão pelo WhatsApp${unit.whatsapp ? `: <a href="${waLink(unit.whatsapp)}" target="_blank" rel="noopener">${esc(unit.whatsapp)}</a>` : ''}.</div>`;
      return;
    }
    body.innerHTML = `<form id="bookingForm">
      ${fieldHtml({ key: 'client_name', label: 'Seu nome', required: true })}
      ${fieldHtml({ key: 'client_phone', label: 'WhatsApp (com DDD)', type: 'tel', required: true })}
      ${fieldHtml({ key: 'client_email', label: 'E-mail (opcional)', type: 'email' })}
      ${fieldHtml({ key: 'service_id', label: 'Serviço', type: 'select', required: true,
        options: services.map(s => [s.id, `${s.name} · ${s.duration_minutes} min · ${money(s.price)}`]) })}
      ${fieldHtml({ key: 'professional_id', label: 'Profissional (opcional)', type: 'select', allowEmpty: true,
        options: professionals.map(p => [p.id, p.name]) })}
      ${fieldHtml({ key: 'desired', label: 'Data e hora desejadas', type: 'datetime', required: true })}
      ${fieldHtml({ key: 'notes', label: 'Observação', type: 'textarea' })}
      <button class="btn btn-gold btn-block" type="submit">Solicitar agendamento</button>
      <p class="small muted" style="margin-top:10px">A solicitação fica pendente até a equipe confirmar pelo WhatsApp.</p>
    </form>`;
    $('#bookingForm').addEventListener('submit', async ev => {
      ev.preventDefault();
      const f = ev.target, btn = f.querySelector('[type=submit]');
      btn.disabled = true;
      try {
        const { error } = await sb.from('online_booking_requests').insert({
          unit_id: unit.id,
          client_name: f.elements.client_name.value.trim(),
          client_phone: f.elements.client_phone.value.trim(),
          client_email: f.elements.client_email.value.trim() || null,
          service_id: f.elements.service_id.value || null,
          professional_id: f.elements.professional_id.value || null,
          desired_starts_at: new Date(f.elements.desired.value).toISOString(),
          notes: f.elements.notes.value.trim() || null,
          status: 'pending'
        });
        if (error) throw error;
        body.innerHTML = `<div class="notice ok"><strong>Solicitação enviada!</strong><br>
          A equipe do ${esc(unit.name)} vai confirmar seu horário pelo WhatsApp. Obrigada(o)!</div>`;
      } catch (e) {
        body.insertAdjacentHTML('afterbegin',
          `<div class="notice error">Não foi possível enviar: ${esc(e.message || e)}</div>`);
        btn.disabled = false;
      }
    });
  } catch (e) {
    body.innerHTML = `<div class="notice error">Não foi possível carregar o agendamento: ${esc(e.message || e)}</div>`;
  }
}

/* ================= Vendas / Comandas ================= */
SCREENS.vendas = async function () {
  loading();
  if (!S.salesFrom) { const d = new Date(); d.setDate(d.getDate() - 30); S.salesFrom = toDateInput(d); }
  if (!S.salesTo) S.salesTo = toDateInput(new Date());
  main().innerHTML = `
    <div class="tabs" role="tablist">
      <button data-tab="open" class="${S.salesTab === 'open' ? 'active' : ''}">Abertas</button>
      <button data-tab="completed" class="${S.salesTab === 'completed' ? 'active' : ''}">Concluídas</button>
    </div>
    <div class="toolbar">
      <div class="search-wrap"><input type="search" id="saleSearch" placeholder="Buscar cliente"></div>
      <button class="btn" id="saleFilter">Filtrar</button>
    </div>
    <div id="saleList"></div>
    ${canOperate() ? '<button class="btn btn-green fab-add" id="saleAdd">+ Adicionar</button>' : ''}`;
  document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { S.salesTab = b.dataset.tab; SCREENS.vendas(); });
  $('#saleFilter').onclick = () => formSheet({
    title: 'Filtrar vendas', submitLabel: 'Aplicar',
    fields: [
      { key: 'from', label: 'De', type: 'date' }, { key: 'to', label: 'Até', type: 'date' },
      { key: 'professional_id', label: 'Profissional', type: 'select', allowEmpty: true,
        options: S.ref.professionals.map(p => [p.id, p.name]) },
      { key: 'only_commissions', label: 'Apenas com comissões', type: 'check' }
    ],
    values: { from: S.salesFrom, to: S.salesTo },
    onSubmit: async v => { S.salesFrom = v.from || S.salesFrom; S.salesTo = v.to || S.salesTo;
      S.salesFilter = v; await loadSales(); }
  });
  if ($('#saleAdd')) $('#saleAdd').onclick = () => saleEditor(null);
  $('#saleSearch').addEventListener('input', e => renderSaleCards(e.target.value.toLowerCase()));
  await loadSales();
};
let salesCache = [];
async function loadSales() {
  let query = sb.from('sales')
    .select('*, clients(name,phone), sale_items(description,professional_id,commission_amount), sale_payments(amount,payment_method_name,paid_at,status)')
    .eq('unit_id', unitId()).is('deleted_at', null)
    .gte('opened_at', S.salesFrom + 'T00:00:00').lte('opened_at', S.salesTo + 'T23:59:59')
    .order('opened_at', { ascending: false }).limit(500);
  query = S.salesTab === 'open' ? query.eq('status', 'open') : query.in('status', ['completed', 'cancelled']);
  salesCache = await q(query);
  const f = S.salesFilter || {};
  if (f.professional_id) salesCache = salesCache.filter(s =>
    (s.sale_items || []).some(i => i.professional_id === f.professional_id));
  if (f.only_commissions) salesCache = salesCache.filter(s =>
    (s.sale_items || []).some(i => num(i.commission_amount) > 0));
  renderSaleCards('');
}
function renderSaleCards(term) {
  const rows = salesCache.filter(s => !term ||
    ((s.clients && s.clients.name) || '').toLowerCase().includes(term));
  $('#saleList').innerHTML = rows.length ? `<div class="card-list">${rows.map(s => cardHtml({
    avatar: initials(s.clients && s.clients.name),
    title: (s.clients && s.clients.name) || 'Cliente não informada',
    sub: fmtDate(s.opened_at) + ' · ' + ((s.sale_items || []).map(i => i.description).join(', ') || 'Sem itens'),
    value: money(s.total_amount),
    chip: chipFor(s.status, SALE_STATUS) +
      (num(s.balance_amount) > 0 ? ` <span class="chip bad">Saldo ${money(s.balance_amount)}</span>` : ''),
    attrs: `data-sale="${s.id}"`
  })).join('')}</div>`
  : `<div class="empty"><strong>Nenhuma comanda ${S.salesTab === 'open' ? 'aberta' : 'concluída'} no período</strong>
     Ajuste o filtro de datas ou adicione uma nova venda.</div>`;
  document.querySelectorAll('[data-sale]').forEach(b => b.onclick = () => saleDetail(b.dataset.sale));
}
async function fetchSale(id) {
  return q(sb.from('sales')
    .select('*, clients(name,phone,whatsapp), sale_items(*), sale_payments(*)')
    .eq('id', id).eq('unit_id', unitId()).single());
}
async function saleDetail(id) {
  const s = await fetchSale(id).catch(e => { fail(e); return null; });
  if (!s) return;
  const items = (s.sale_items || []).sort((a, b) => a.sort_order - b.sort_order);
  const payments = (s.sale_payments || []).sort((a, b) => new Date(a.paid_at) - new Date(b.paid_at));
  const t = saleTotals(items, payments, s.discount_amount);
  const sheet = openSheet(`
    <h2>${esc((s.clients && s.clients.name) || 'Comanda')}</h2>
    <p class="sheet-sub">${fmtDateTime(s.opened_at)} · ${chipFor(s.status, SALE_STATUS)}</p>
    ${items.map(i => `<div class="kv"><span>${esc(i.description)}${i.professional_id ? ' · ' + esc(refName('professionals', i.professional_id)) : ''}
      ${num(i.quantity) !== 1 ? ' × ' + i.quantity : ''}</span><strong>${money(i.line_total)}</strong></div>`).join('') || '<p class="muted">Sem itens.</p>'}
    <div class="kv"><span>Subtotal</span><strong>${money(t.subtotal)}</strong></div>
    ${num(s.discount_amount) ? `<div class="kv"><span>Desconto</span><strong>− ${money(s.discount_amount)}</strong></div>` : ''}
    <div class="kv"><span>Total</span><strong>${money(t.total)}</strong></div>
    ${payments.map(p => `<div class="kv"><span>${esc(p.payment_method_name)} · ${fmtDate(p.paid_at)}${p.installments > 1 ? ' · ' + p.installments + 'x' : ''}</span>
      <strong>${money(p.amount)}</strong></div>`).join('')}
    <div class="kv"><span>${t.balance > 0 ? 'Saldo a receber' : t.balance < 0 ? 'Crédito/troco' : 'Situação'}</span>
      <strong>${t.balance === 0 ? 'Quitada' : money(Math.abs(t.balance))}</strong></div>
    ${s.notes ? `<p class="small muted">${esc(s.notes)}</p>` : ''}
    <div class="action-list" id="saleActions"></div>`);
  const actions = [];
  if (canOperate() && s.status === 'open') {
    actions.push({ label: 'Alterar itens e pagamentos', icon: '✎', fn: () => saleEditor(s) });
    actions.push({ label: 'Concluir comanda', icon: '✓', fn: () => confirmSheet('Concluir comanda',
      'Ao concluir, o estoque e os créditos de pacote são baixados uma única vez e as comissões são lançadas.',
      'Concluir', async () => { await q(sb.rpc('conclude_sale', { p_sale_id: s.id }));
        toast('Comanda concluída.'); SCREENS.vendas(); }) });
  }
  if (canOperate() && s.status === 'completed') {
    actions.push({ label: 'Reabrir', icon: '↩', fn: () => confirmSheet('Reabrir comanda',
      'A comanda volta para Abertas para alteração. Estoque/créditos já baixados não são duplicados ao concluir de novo.',
      'Reabrir', async () => { await q(sb.rpc('reopen_sale', { p_sale_id: s.id }));
        toast('Comanda reaberta.'); S.salesTab = 'open'; SCREENS.vendas(); }) });
  }
  actions.push({ label: 'Recibo', icon: '▤', fn: () => saleReceipt(s, items, payments, t) });
  if (canOperate() && s.status !== 'cancelled') {
    actions.push({ label: 'Cancelar comanda', icon: '✕', danger: true, fn: () => confirmSheet('Cancelar comanda',
      'O cancelamento estorna estoque e créditos e marca comissões pagas para reversão. O histórico é mantido.',
      'Cancelar comanda', async () => { await q(sb.rpc('cancel_sale', { p_sale_id: s.id, p_reason: null }));
        toast('Comanda cancelada.'); SCREENS.vendas(); }, true) });
  }
  if (isAdmin()) {
    actions.push({ label: 'Deletar', icon: '🗑', danger: true, fn: () => confirmSheet('Deletar comanda',
      'Prefira cancelar para manter o histórico. Deletar remove a comanda das listas.', 'Deletar',
      async () => { await softDelete('sales', s.id); toast('Comanda deletada.'); SCREENS.vendas(); }, true) });
  }
  const list = sheet.querySelector('#saleActions');
  list.innerHTML = actions.map((a, i) => `<button class="action-btn${a.danger ? ' danger' : ''}" data-a="${i}">
    <span class="nav-ico">${a.icon}</span>${esc(a.label)}</button>`).join('');
  list.querySelectorAll('[data-a]').forEach(b => b.onclick = () => { closeSheet(); actions[Number(b.dataset.a)].fn(); });
}
function saleReceipt(s, items, payments, t) {
  const sheet = openSheet(`<h2>Recibo</h2><div class="receipt">
    <h3>${esc(S.unit.name)}</h3>
    <p class="center">${esc((s.clients && s.clients.name) || '')} · ${fmtDateTime(s.opened_at)}</p>
    ${items.map(i => `<div class="kv"><span>${esc(i.description)}</span><strong>${money(i.line_total)}</strong></div>`).join('')}
    ${num(s.discount_amount) ? `<div class="kv"><span>Desconto</span><strong>− ${money(s.discount_amount)}</strong></div>` : ''}
    <div class="kv"><span>Total</span><strong>${money(t.total)}</strong></div>
    ${payments.map(p => `<div class="kv"><span>${esc(p.payment_method_name)} · ${fmtDate(p.paid_at)}</span><strong>${money(p.amount)}</strong></div>`).join('')}
    ${t.balance > 0 ? `<div class="kv"><span>Saldo</span><strong>${money(t.balance)}</strong></div>` : ''}
    <p class="center">Obrigada pela preferência!</p></div>
    <div class="sheet-actions"><button class="btn" data-x="close">Fechar</button>
    <button class="btn btn-gold" data-x="print">Imprimir</button></div>`);
  sheet.querySelector('[data-x=close]').onclick = closeSheet;
  sheet.querySelector('[data-x=print]').onclick = () => window.print();
}

/* Editor de comanda: itens com profissional próprio e pagamentos separados.
 * Adiantamento = pagamento comum com a data real em que o dinheiro chegou. */
function saleEditor(existing, presetClientId) {
  const items = existing ? (existing.sale_items || []).map(i => Object.assign({}, i)) : [];
  const payments = existing ? (existing.sale_payments || []).map(p => Object.assign({}, p)) : [];
  const sheet = openSheet(`
    <h2>${existing ? 'Alterar comanda' : 'Nova venda'}</h2>
    <form id="saleForm">
      ${fieldHtml({ key: 'client_id', label: 'Cliente', type: 'select', allowEmpty: true,
        options: S.ref.clients.map(c => [c.id, c.name]) },
        existing ? existing.client_id : (presetClientId || ''))}
      <div class="field-row">
        ${fieldHtml({ key: 'opened_at', label: 'Data', type: 'datetime' },
          toDateTimeInput(existing ? existing.opened_at : new Date().toISOString()))}
        ${fieldHtml({ key: 'discount_amount', label: 'Desconto (R$)', type: 'money' },
          existing ? existing.discount_amount : 0)}
      </div>
      <h3 class="section-title">Itens</h3><div id="itemRows"></div>
      <div class="toolbar">
        <button type="button" class="btn btn-sm" data-add="service">+ Serviço</button>
        <button type="button" class="btn btn-sm" data-add="product">+ Produto</button>
        <button type="button" class="btn btn-sm" data-add="package">+ Pacote</button>
        <button type="button" class="btn btn-sm" data-add="package_credit">+ Crédito de pacote</button>
      </div>
      <h3 class="section-title">Pagamentos</h3>
      <p class="small muted">Cada recebimento em sua linha, com a data real — inclusive adiantamentos.</p>
      <div id="payRows"></div>
      <button type="button" class="btn btn-sm" id="payAdd">+ Pagamento</button>
      ${fieldHtml({ key: 'notes', label: 'Observação', type: 'textarea' }, existing ? existing.notes : '')}
      <div class="notice" id="saleSummary"></div>
      <div class="sheet-actions">
        <button type="button" class="btn" data-x="cancel">Cancelar</button>
        <button type="submit" class="btn btn-gold">Salvar comanda</button>
      </div>
    </form>`);
  const form = sheet.querySelector('#saleForm');

  function itemRow(i, idx) {
    const typeLabel = { service: 'Serviço', product: 'Produto', package: 'Pacote', package_credit: 'Crédito de pacote' }[i.item_type];
    const catalog = i.item_type === 'service' ? S.ref.services
      : i.item_type === 'product' ? S.ref.products : S.ref.packageTemplates;
    const refKey = i.item_type === 'service' || i.item_type === 'package_credit' ? 'service_id'
      : i.item_type === 'product' ? 'product_id' : 'package_template_id';
    return `<div class="dyn-row" data-item="${idx}">
      <div class="dyn-head"><strong>${typeLabel}</strong>
        <button type="button" class="remove-btn" data-remove-item="${idx}">Remover</button></div>
      ${i.item_type === 'package_credit'
        ? fieldHtml({ key: 'client_package_id', label: 'Pacote da cliente (ID do pacote aberto)', placeholder: 'Selecione na ficha da cliente se preferir' }, i.client_package_id)
        : ''}
      <label class="field"><span>${typeLabel}</span><select data-f="${refKey}">
        <option value="">—</option>${catalog.map(c =>
          `<option value="${c.id}" ${c.id === i[refKey] ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
      </select></label>
      ${fieldHtml({ key: 'description', label: 'Descrição' }, i.description)}
      <label class="field"><span>Profissional</span><select data-f="professional_id">
        <option value="">—</option>${S.ref.professionals.map(p =>
          `<option value="${p.id}" ${p.id === i.professional_id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
      </select></label>
      <div class="field-row">
        ${fieldHtml({ key: 'quantity', label: 'Quantidade', type: 'number' }, i.quantity == null ? 1 : i.quantity)}
        ${fieldHtml({ key: 'unit_price', label: 'Valor unitário (R$)', type: 'money' }, i.unit_price || 0)}
      </div>
      <div class="field-row">
        ${fieldHtml({ key: 'discount_amount', label: 'Desconto do item (R$)', type: 'money' }, i.discount_amount || 0)}
        ${fieldHtml({ key: 'commission_rate', label: 'Comissão %', type: 'number' }, i.commission_rate || 0)}
      </div>
      <label class="check"><input type="checkbox" data-f="commission_enabled" ${i.commission_enabled ? 'checked' : ''}>
        Comissão ligada <span class="muted small">(Tayna/Anaile: sempre zero · Júlia: 50% só no gel)</span></label>
      <div class="small muted" data-commission-preview></div>
    </div>`;
  }
  function payRow(p, idx) {
    return `<div class="dyn-row" data-pay="${idx}">
      <div class="dyn-head"><strong>Pagamento ${idx + 1}</strong>
        <button type="button" class="remove-btn" data-remove-pay="${idx}">Remover</button></div>
      <label class="field"><span>Forma de pagamento</span><select data-f="payment_method_id">
        <option value="">—</option>${S.ref.paymentMethods.map(m =>
          `<option value="${m.id}" ${m.id === p.payment_method_id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}
      </select></label>
      <div class="field-row">
        ${fieldHtml({ key: 'amount', label: 'Valor (R$)', type: 'money' }, p.amount || '')}
        ${fieldHtml({ key: 'paid_at', label: 'Data do recebimento', type: 'datetime' },
          toDateTimeInput(p.paid_at || new Date().toISOString()))}
      </div>
      ${fieldHtml({ key: 'installments', label: 'Parcelas', type: 'number' }, p.installments || 1)}
    </div>`;
  }
  function collect() {
    sheet.querySelectorAll('[data-item]').forEach((row, idx) => {
      const i = items[idx]; if (!i) return;
      row.querySelectorAll('[data-f], [name]').forEach(el => {
        const k = el.dataset.f || el.name;
        if (el.type === 'checkbox') i[k] = el.checked;
        else if (['quantity', 'unit_price', 'discount_amount', 'commission_rate'].includes(k)) i[k] = num(el.value);
        else i[k] = el.value || null;
      });
    });
    sheet.querySelectorAll('[data-pay]').forEach((row, idx) => {
      const p = payments[idx]; if (!p) return;
      row.querySelectorAll('[data-f], [name]').forEach(el => {
        const k = el.dataset.f || el.name;
        if (k === 'amount') p[k] = num(el.value);
        else if (k === 'installments') p[k] = Math.max(1, Math.round(num(el.value)) || 1);
        else if (k === 'paid_at') p[k] = el.value ? new Date(el.value).toISOString() : new Date().toISOString();
        else p[k] = el.value || null;
      });
      const method = S.ref.paymentMethods.find(m => m.id === p.payment_method_id);
      p.payment_method_name = method ? method.name : (p.payment_method_name || 'Outro');
      p.status = p.status || 'received';
    });
  }
  function renderRows() {
    sheet.querySelector('#itemRows').innerHTML = items.map(itemRow).join('') ||
      '<p class="muted small">Nenhum item ainda.</p>';
    sheet.querySelector('#payRows').innerHTML = payments.map(payRow).join('') ||
      '<p class="muted small">Nenhum pagamento ainda. Adiantamento entra aqui, com a data em que o dinheiro chegou.</p>';
    sheet.querySelectorAll('[data-remove-item]').forEach(b => b.onclick = () => {
      collect(); items.splice(Number(b.dataset.removeItem), 1); renderRows(); });
    sheet.querySelectorAll('[data-remove-pay]').forEach(b => b.onclick = () => {
      collect(); payments.splice(Number(b.dataset.removePay), 1); renderRows(); });
    sheet.querySelectorAll('[data-item] select[data-f$="_id"]').forEach(sel => sel.onchange = () => {
      collect();
      const idx = Number(sel.closest('[data-item]').dataset.item);
      const i = items[idx];
      const catalog = i.item_type === 'service' || i.item_type === 'package_credit' ? S.ref.services
        : i.item_type === 'product' ? S.ref.products : S.ref.packageTemplates;
      const found = catalog.find(c => c.id === sel.value);
      if (found) {
        i.description = found.name;
        i.unit_price = i.item_type === 'package_credit' ? 0
          : num(found.price != null ? found.price : found.sale_price);
        if (found.default_commission_rate) { i.commission_rate = num(found.default_commission_rate); i.commission_enabled = true; }
      }
      renderRows();
    });
    form.querySelectorAll('input,select').forEach(el => el.addEventListener('input', summary));
    summary();
  }
  function summary() {
    collect();
    items.forEach((i, idx) => {
      const prof = S.ref.professionals.find(p => p.id === i.professional_id);
      const svc = S.ref.services.find(s => s.id === i.service_id);
      const c = commissionFor(prof, i, svc);
      const el = sheet.querySelector(`[data-item="${idx}"] [data-commission-preview]`);
      if (el) el.textContent = prof
        ? (c.amount > 0 ? `Comissão de ${prof.name}: ${money(c.amount)} (${c.rate}%)`
                        : `Sem comissão para ${prof.name} neste item.`) : '';
    });
    const t = saleTotals(items, payments, num(form.elements.discount_amount.value));
    sheet.querySelector('#saleSummary').innerHTML =
      `Subtotal <strong>${money(t.subtotal)}</strong> · Total <strong>${money(t.total)}</strong> · ` +
      `Pago <strong>${money(t.paid)}</strong> · ${t.balance > 0 ? 'Saldo <strong>' + money(t.balance) + '</strong>'
        : t.balance < 0 ? 'Crédito/troco <strong>' + money(-t.balance) + '</strong>' : '<strong>Quitada</strong>'}`;
  }
  sheet.querySelectorAll('[data-add]').forEach(b => b.onclick = () => {
    collect();
    items.push({ item_type: b.dataset.add, description: '', quantity: 1, unit_price: 0,
      discount_amount: 0, commission_enabled: false, commission_rate: 0 });
    renderRows();
  });
  sheet.querySelector('#payAdd').onclick = () => { collect(); payments.push({ amount: '', installments: 1 }); renderRows(); };
  form.querySelector('[data-x=cancel]').onclick = closeSheet;
  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    collect();
    if (!items.length) return toast('Adicione pelo menos um item.', true);
    const btn = form.querySelector('[type=submit]'); btn.disabled = true;
    try {
      const saleValues = {
        client_id: form.elements.client_id.value || null,
        opened_at: form.elements.opened_at.value
          ? new Date(form.elements.opened_at.value).toISOString() : new Date().toISOString(),
        discount_amount: num(form.elements.discount_amount.value),
        notes: form.elements.notes.value.trim() || null,
        status: existing ? existing.status : 'open'
      };
      const sale = existing
        ? await q(sb.from('sales').update(saleValues).eq('id', existing.id).eq('unit_id', unitId()).select().single())
        : await q(sb.from('sales').insert(Object.assign({ unit_id: unitId() }, saleValues)).select().single());
      // Itens e pagamentos são regravados linha a linha (nunca fundidos).
      await q(sb.from('sale_items').delete().eq('sale_id', sale.id).eq('unit_id', unitId()));
      await q(sb.from('sale_items').insert(items.map((i, idx) => ({
        unit_id: unitId(), sale_id: sale.id, item_type: i.item_type,
        service_id: i.service_id || null, product_id: i.product_id || null,
        package_template_id: i.package_template_id || null,
        client_package_id: i.client_package_id || null,
        professional_id: i.professional_id || null,
        description: i.description || 'Item', quantity: num(i.quantity) || 1,
        unit_price: num(i.unit_price), discount_amount: num(i.discount_amount),
        commission_enabled: !!i.commission_enabled, commission_rate: num(i.commission_rate),
        sort_order: idx
      }))));
      const keptPayIds = payments.filter(p => p.id).map(p => p.id);
      let del = sb.from('sale_payments').delete().eq('sale_id', sale.id).eq('unit_id', unitId());
      if (keptPayIds.length) del = del.not('id', 'in', `(${keptPayIds.join(',')})`);
      await q(del);
      for (const p of payments) {
        const payload = { unit_id: unitId(), sale_id: sale.id,
          payment_method_id: p.payment_method_id || null,
          payment_method_name: p.payment_method_name || 'Outro',
          amount: num(p.amount), paid_at: p.paid_at, installments: p.installments || 1,
          status: p.status || 'received' };
        if (num(p.amount) <= 0) continue;
        if (p.id) await q(sb.from('sale_payments').update(payload).eq('id', p.id).eq('unit_id', unitId()));
        else await q(sb.from('sale_payments').insert(payload));
      }
      closeSheet();
      toast('Comanda salva.');
      S.salesTab = sale.status === 'open' ? 'open' : 'completed';
      SCREENS.vendas();
    } catch (e) { fail(e); btn.disabled = false; }
  });
  renderRows();
}


/* Calendário do mês com bolinhas por dia (como no fluxo de agenda):
   verde = comanda fechada/concluída, laranja = comanda aberta,
   cinza = agendamento marcado. */
async function calendarSheet(selectedDay, onPick) {
  let cursor = new Date((selectedDay || toDateInput(new Date())) + 'T12:00:00');
  cursor.setDate(1);
  const sheet = openSheet('<h2>Calendário</h2><p class="sheet-sub">Carregando…</p>');
  async function render() {
    const y = cursor.getFullYear(), m = cursor.getMonth();
    const first = new Date(y, m, 1), last = new Date(y, m + 1, 0);
    const from = toDateInput(first) + 'T00:00:00', to = toDateInput(last) + 'T23:59:59';
    let sales = [], appts = [];
    try {
      [sales, appts] = await Promise.all([
        q(sb.from('sales').select('opened_at,status').eq('unit_id', unitId())
          .is('deleted_at', null).gte('opened_at', from).lte('opened_at', to).limit(2000)),
        q(sb.from('appointments').select('starts_at,status').eq('unit_id', unitId())
          .is('deleted_at', null).gte('starts_at', from).lte('starts_at', to).limit(2000))
      ]);
    } catch (e) { fail(e); }
    const marks = {};
    const mark = (iso, kind) => {
      const d = String(iso || '').slice(0, 10);
      if (!d) return;
      marks[d] = marks[d] || {};
      marks[d][kind] = (marks[d][kind] || 0) + 1;
    };
    sales.forEach(v => mark(v.opened_at,
      v.status === 'open' ? 'open' : v.status === 'completed' ? 'closed' : 'other'));
    appts.forEach(a => {
      if (!['cancelled', 'no_show'].includes(a.status)) mark(a.starts_at, 'appt');
    });
    const monthLabel = first.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
    const blanks = first.getDay();
    const today = toDateInput(new Date());
    let cells = '';
    for (let i = 0; i < blanks; i++) cells += '<span class="cal-day empty"></span>';
    for (let d = 1; d <= last.getDate(); d++) {
      const iso = toDateInput(new Date(y, m, d));
      const mk = marks[iso] || {};
      const dots = [
        mk.closed ? '<i class="dot dot-green" title="Comanda fechada"></i>' : '',
        mk.open ? '<i class="dot dot-orange" title="Comanda aberta"></i>' : '',
        mk.appt ? '<i class="dot dot-gray" title="Agendamento"></i>' : ''
      ].join('');
      cells += `<button class="cal-day${iso === selectedDay ? ' selected' : ''}${iso === today ? ' today' : ''}" data-day="${iso}" aria-label="${d}">${d}<span class="cal-dots">${dots}</span></button>`;
    }
    sheet.innerHTML = `<div class="sheet-grip"></div>
      <div class="cal-head">
        <button class="btn btn-sm" id="calPrev" aria-label="Mês anterior">‹</button>
        <h2 class="cal-title">${esc(monthLabel)}</h2>
        <button class="btn btn-sm" id="calNext" aria-label="Próximo mês">›</button>
      </div>
      <div class="cal-week">${['D','S','T','Q','Q','S','S'].map(w => `<span>${w}</span>`).join('')}</div>
      <div class="cal-grid">${cells}</div>
      <p class="cal-legend">
        <span><i class="dot dot-green"></i> Comanda fechada</span>
        <span><i class="dot dot-orange"></i> Comanda aberta</span>
        <span><i class="dot dot-gray"></i> Agendamento</span>
      </p>`;
    sheet.querySelector('#calPrev').onclick = () => { cursor.setMonth(cursor.getMonth() - 1); render(); };
    sheet.querySelector('#calNext').onclick = () => { cursor.setMonth(cursor.getMonth() + 1); render(); };
    sheet.querySelectorAll('[data-day]').forEach(b => b.onclick = () => {
      closeSheet(); onPick(b.dataset.day);
    });
  }
  render();
}

/* ================= Agenda (grade por profissional + lista) ================= */
SCREENS.agenda = async function () {
  loading();
  const day = S.agendaDate;
  const [appts, requests, daySales] = await Promise.all([
    q(sb.from('appointments')
      .select('*, clients(name,phone,whatsapp), services(name,duration_minutes,price), professionals(name,color)')
      .eq('unit_id', unitId()).is('deleted_at', null)
      .gte('starts_at', day + 'T00:00:00').lte('starts_at', day + 'T23:59:59')
      .order('starts_at')),
    q(sb.from('online_booking_requests').select('*, services(name), professionals(name)')
      .eq('unit_id', unitId()).eq('status', 'pending').order('desired_starts_at')),
    q(sb.from('sales')
      .select('id,status,opened_at,total_amount,notes,client_id,clients(name),sale_items(description,professional_id)')
      .eq('unit_id', unitId()).is('deleted_at', null)
      .gte('opened_at', day + 'T00:00:00').lte('opened_at', day + 'T23:59:59')
      .order('opened_at').limit(500))
  ]);
  const f = S.agendaFilter || {};
  /* Comandas do dia também aparecem na agenda: abertas e concluídas,
     na coluna da profissional dos itens (sem horário real no histórico). */
  const saleEntries = (f.status ? [] : daySales).map(v => {
    const items = v.sale_items || [];
    const profItem = items.find(i => i.professional_id);
    const noteName = /^Cliente Corthy: (.+)$/.exec(v.notes || '');
    const client = (v.clients && v.clients.name) || (noteName && noteName[1]) || 'Cliente';
    const norm = t => (t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
    const match = appts.find(a => (v.client_id && a.client_id === v.client_id) ||
      norm(apptClientName(a)) === norm(client));
    const opened = new Date(v.opened_at);
    const realTime = !(opened.getHours() === 12 && opened.getMinutes() === 0);
    return {
      id: v.id, status: v.status,
      professional_id: profItem ? profItem.professional_id : (match && match.professional_id) || null,
      client,
      items: items.map(i => i.description).join(', '),
      total: v.total_amount,
      appt_id: match ? match.id : null,
      hour: match ? new Date(match.starts_at).getHours() : (realTime ? opened.getHours() : null),
      time: match ? fmtTime(match.starts_at) : (realTime ? fmtTime(v.opened_at) : null)
    };
  }).filter(v => !f.professional_id || v.professional_id === f.professional_id);
  const saleChip = v => v.status === 'open'
    ? '<span class="chip warn">Comanda aberta</span>'
    : v.status === 'completed' ? '<span class="chip ok">Concluída</span>'
    : chipFor(v.status, SALE_STATUS);
  const matchedAppts = new Set(saleEntries.map(v => v.appt_id).filter(Boolean));
  const visible = appts.filter(a => !matchedAppts.has(a.id) &&
    (!f.professional_id || a.professional_id === f.professional_id) &&
    (!f.status || a.status === f.status) &&
    (f.show_cancelled || !['cancelled', 'no_show'].includes(a.status)));
  const dateLabel = new Date(day + 'T12:00:00')
    .toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
  main().innerHTML = `
    ${requests.length ? `<div class="notice"><strong>${requests.length} solicitação(ões) de agendamento online pendente(s).</strong>
      <div class="action-list">${requests.map(r => `<button class="action-btn" data-req="${r.id}">
        <span class="nav-ico">✉</span>${esc(r.client_name)} · ${esc((r.services && r.services.name) || 'Serviço')} · ${fmtDateTime(r.desired_starts_at)}</button>`).join('')}</div></div>` : ''}
    <div class="agenda-head">
      <button class="btn btn-sm" id="dayPrev" aria-label="Dia anterior">‹</button>
      <button class="date-label" id="dateLabelBtn" type="button">${esc(dateLabel)}</button>
      <button class="btn btn-sm" id="dayNext" aria-label="Próximo dia">›</button>
    </div>
    <div class="toolbar">
      <button class="btn btn-sm" id="dayToday">Hoje</button>
      <button class="btn btn-sm" id="dayCalendar">Calendário</button>
      <button class="btn btn-sm" id="dayPick" type="button" aria-label="Escolher dia">${day.slice(8,10)}/${day.slice(5,7)}/${day.slice(0,4)}</button>
      <button class="btn btn-sm" id="agendaFilterBtn">Filtrar</button>
      <span class="grow"></span>
      <button class="btn btn-sm ${S.agendaMode === 'grade' ? 'btn-gold' : ''}" id="modeGrid">Grade</button>
      <button class="btn btn-sm ${S.agendaMode === 'lista' ? 'btn-gold' : ''}" id="modeList">Lista</button>
    </div>
    <div id="agendaBody"></div>
    ${canOperate() ? '<button class="btn btn-green fab-add" id="apptAdd">+ Adicionar</button>' : ''}`;
  const shift = n => { const d = new Date(day + 'T12:00:00'); d.setDate(d.getDate() + n);
    S.agendaDate = toDateInput(d); SCREENS.agenda(); };
  $('#dayPrev').onclick = () => shift(-1);
  $('#dayNext').onclick = () => shift(1);
  $('#dayToday').onclick = () => { S.agendaDate = toDateInput(new Date()); SCREENS.agenda(); };
  const openCal = () => calendarSheet(day, picked => {
    S.agendaDate = picked; SCREENS.agenda();
  });
  $('#dayCalendar').onclick = openCal;
  $('#dayPick').onclick = openCal;
  $('#dateLabelBtn').onclick = openCal;
  $('#modeGrid').onclick = () => { S.agendaMode = 'grade'; SCREENS.agenda(); };
  $('#modeList').onclick = () => { S.agendaMode = 'lista'; SCREENS.agenda(); };
  $('#agendaFilterBtn').onclick = () => formSheet({
    title: 'Filtrar agenda', submitLabel: 'Aplicar',
    fields: [
      { key: 'professional_id', label: 'Profissional', type: 'select', allowEmpty: true,
        options: S.ref.professionals.map(p => [p.id, p.name]) },
      { key: 'status', label: 'Status', type: 'select', allowEmpty: true,
        options: Object.entries(APPT_STATUS) },
      { key: 'show_cancelled', label: 'Mostrar cancelados e faltas', type: 'check' }
    ],
    values: f,
    onSubmit: async v => { S.agendaFilter = v; SCREENS.agenda(); }
  });
  if ($('#apptAdd')) $('#apptAdd').onclick = () => appointmentEditor(null);
  document.querySelectorAll('[data-req]').forEach(b => b.onclick = () =>
    requestDetail(requests.find(r => r.id === b.dataset.req)));

  const body = $('#agendaBody');
  if (S.agendaMode === 'lista') {
    body.innerHTML = (visible.length || saleEntries.length) ? `<div class="card-list">${visible.map(a => cardHtml({
      avatar: initials(apptClientName(a)),
      title: apptClientName(a),
      sub: `${fmtTime(a.starts_at)}–${fmtTime(a.ends_at)} · ${(a.services && a.services.name) || ''} · ${(a.professionals && a.professionals.name) || ''}`,
      chip: chipFor(a.status, APPT_STATUS),
      attrs: `data-appt="${a.id}"`
    })).join('')}${saleEntries.map(v => cardHtml({
      avatar: initials(v.client),
      title: v.client,
      sub: `${v.time ? v.time + ' · ' : ''}${v.items || 'Comanda'}`,
      value: money(v.total),
      chip: saleChip(v),
      attrs: `data-sale="${v.id}"`
    })).join('')}</div>`
    : '<div class="empty"><strong>Nada neste dia</strong>Sem agendamentos nem comandas. Use + Adicionar para marcar um horário.</div>';
  } else {
    const profs = S.ref.professionals.filter(p => p.active && p.has_schedule !== false &&
      (!f.professional_id || p.id === f.professional_id));
    const cols = saleEntries.some(v => !v.professional_id) && !f.professional_id
      ? profs.concat([{ id: null, name: 'Sem profissional' }]) : profs;
    const settings = S.ref.settings || {};
    const openH = settings.opens_at ? Number(settings.opens_at.slice(0, 2)) : 8;
    const closeH = settings.closes_at ? Number(settings.closes_at.slice(0, 2)) : 19;
    const hours = [];
    for (let h = Math.min(openH, 8); h <= Math.max(closeH, 19); h++) hours.push(h);
    body.innerHTML = profs.length ? `<div class="grid-wrap"><div class="agenda-grid"
      style="grid-template-columns:52px repeat(${cols.length},minmax(150px,1fr))">
      <div class="gh"></div>${cols.map(p =>
        `<div class="gh" ${p.color ? `style="box-shadow:inset 0 -3px 0 ${esc(p.color)}"` : ''}>${esc(p.name)}</div>`).join('')}
      ${saleEntries.some(v => v.hour === null) ? `<div class="gt">Comandas</div>${cols.map(p => {
        const cell = saleEntries.filter(v => v.professional_id === p.id && v.hour === null);
        return `<div class="gc">${cell.map(v => `<button class="appt sale-${v.status}" data-sale="${v.id}">
          <strong>${esc(v.client)}</strong>
          ${esc(v.items || 'Comanda')} · ${money(v.total)}<br>
          ${v.status === 'open' ? '🟠 Aberta' : v.status === 'completed' ? '🟢 Concluída' : esc(SALE_STATUS[v.status] || v.status)}</button>`).join('')}</div>`;
      }).join('')}` : ''}
      ${hours.map(h => `<div class="gt">${String(h).padStart(2, '0')}:00</div>` + cols.map(p => {
        const cell = visible.filter(a => a.professional_id === p.id &&
          new Date(a.starts_at).getHours() === h);
        const hh = String(h).padStart(2, '0') + ':00';
        const salesCell = saleEntries.filter(v => v.professional_id === p.id && v.hour === h);
        return `<div class="gc">${cell.map(a => `<button class="appt st-${a.status}" data-appt="${a.id}">
          <strong>${fmtTime(a.starts_at)} ${esc(apptClientName(a))}</strong>
          ${esc((a.services && a.services.name) || '')}</button>`).join('')}${salesCell.map(v => `<button class="appt sale-${v.status}" data-sale="${v.id}">
          <strong>${v.time ? esc(v.time) + ' ' : ''}${esc(v.client)}</strong>
          ${esc(v.items || 'Comanda')} · ${money(v.total)}<br>
          ${v.status === 'open' ? '🟠 Aberta' : v.status === 'completed' ? '🟢 Concluída' : esc(SALE_STATUS[v.status] || v.status)}</button>`).join('')}${!cell.length && !salesCell.length && canOperate() && p.id
          ? `<button class="slot-empty" data-slot="${p.id}|${hh}" aria-label="Agendar ${esc(p.name)} às ${hh}">${hh}</button>` : ''}</div>`;
      }).join('')).join('')}
    </div></div>`
    : '<div class="empty"><strong>Nenhuma profissional ativa</strong>Cadastre a equipe em Profissionais.</div>';
  }
  body.querySelectorAll('[data-appt]').forEach(b => b.onclick = () =>
    appointmentDetail(visible.find(a => a.id === b.dataset.appt)));
  body.querySelectorAll('[data-sale]').forEach(b => b.onclick = () => saleDetail(b.dataset.sale));
  body.querySelectorAll('[data-slot]').forEach(b => b.onclick = () => {
    const [pid, hh] = b.dataset.slot.split('|');
    appointmentEditor(null, { desired_starts_at: `${day}T${hh}:00`, professional_id: pid });
  });
};
function apptClientName(a) { return (a.clients && a.clients.name) || a.guest_name || 'Cliente'; }
function apptPhone(a) { return (a.clients && (a.clients.whatsapp || a.clients.phone)) || a.guest_phone || ''; }

function appointmentDetail(a) {
  if (!a) return;
  const phone = apptPhone(a);
  const confirmText = `Olá, ${apptClientName(a)}! Confirmando seu horário no ${S.unit.name}: ` +
    `${(a.services && a.services.name) || 'atendimento'} com ${(a.professionals && a.professionals.name) || ''} ` +
    `em ${fmtDate(a.starts_at)} às ${fmtTime(a.starts_at)}. Podemos confirmar?`;
  const actions = [];
  const setStatus = async (status, extra) => {
    await q(sb.from('appointments').update(Object.assign({ status }, extra || {}))
      .eq('id', a.id).eq('unit_id', unitId()));
    toast('Agendamento atualizado.'); SCREENS.agenda();
  };
  if (canOperate() && ['scheduled', 'requested'].includes(a.status))
    actions.push({ label: 'Confirmar', icon: '✓', fn: () => setStatus('confirmed', { confirmed_at: new Date().toISOString() }) });
  if (canOperate() && !['completed', 'cancelled', 'no_show'].includes(a.status)) {
    actions.push({ label: 'Concluir', icon: '✔', fn: () => setStatus('completed', { completed_at: new Date().toISOString() }) });
    actions.push({ label: 'Não compareceu', icon: '◌', fn: () => setStatus('no_show') });
    actions.push({ label: 'Cancelar agendamento', icon: '✕', danger: true, fn: () =>
      confirmSheet('Cancelar agendamento', 'O horário fica registrado como cancelado.', 'Cancelar',
        () => setStatus('cancelled', { cancelled_at: new Date().toISOString() }), true) });
  }
  if (phone) actions.push({ label: 'Lembrete no WhatsApp', icon: '✆',
    fn: () => window.open(waLink(phone, confirmText), '_blank') });
  if (canOperate()) actions.push({ label: 'Alterar', icon: '✎', fn: () => appointmentEditor(a) });
  if (canOperate()) actions.push({ label: 'Gerar comanda', icon: '▤', fn: () => { go('vendas'); setTimeout(() => saleEditor(null, a.client_id), 350); } });
  if (isAdmin()) actions.push({ label: 'Excluir', icon: '🗑', danger: true, fn: () =>
    confirmSheet('Excluir agendamento', 'Excluir remove o agendamento das listas. Prefira cancelar para manter histórico.',
      'Excluir', async () => { await softDelete('appointments', a.id); toast('Agendamento excluído.'); SCREENS.agenda(); }, true) });
  const sheet = openSheet(`
    <h2>${esc(apptClientName(a))}</h2>
    <p class="sheet-sub">${phone ? esc(phone) + ' · ' : ''}${chipFor(a.status, APPT_STATUS)}</p>
    <div class="kv"><span>Data e hora</span><strong>${fmtDate(a.starts_at)} · ${fmtTime(a.starts_at)}–${fmtTime(a.ends_at)}</strong></div>
    <div class="kv"><span>Profissional</span><strong>${esc((a.professionals && a.professionals.name) || '—')}</strong></div>
    <div class="kv"><span>Serviço</span><strong>${esc((a.services && a.services.name) || '—')}${a.services ? ' · ' + a.services.duration_minutes + ' min' : ''}</strong></div>
    ${a.services ? `<div class="kv"><span>Valor</span><strong>${money(a.services.price)}</strong></div>` : ''}
    ${a.notes ? `<div class="kv"><span>Observação</span><strong>${esc(a.notes)}</strong></div>` : ''}
    <div class="action-list">${actions.map((x, i) =>
      `<button class="action-btn${x.danger ? ' danger' : ''}" data-a="${i}"><span class="nav-ico">${x.icon}</span>${esc(x.label)}</button>`).join('')}</div>`);
  sheet.querySelectorAll('[data-a]').forEach(b => b.onclick = async () => {
    closeSheet();
    try { await actions[Number(b.dataset.a)].fn(); } catch (e) { fail(e); }
  });
}
function appointmentEditor(existing, preset) {
  const start = existing ? existing.starts_at
    : (preset && preset.desired_starts_at) || (S.agendaDate + 'T09:00:00');
  formSheet({
    title: existing ? 'Alterar agendamento' : 'Novo agendamento',
    submitLabel: 'Salvar',
    fields: [
      { key: 'client_id', label: 'Cliente', type: 'select', allowEmpty: true,
        options: S.ref.clients.map(c => [c.id, c.name]) },
      { key: 'guest_name', label: 'Nome (se não for cliente cadastrada)' },
      { key: 'guest_phone', label: 'Telefone/WhatsApp', type: 'tel' },
      { key: 'service_id', label: 'Serviço', type: 'select', allowEmpty: true,
        options: S.ref.services.map(s => [s.id, `${s.name} · ${s.duration_minutes} min`]) },
      { key: 'professional_id', label: 'Profissional', type: 'select', required: true,
        options: S.ref.professionals.filter(p => p.active && p.has_schedule !== false).map(p => [p.id, p.name]) },
      { key: 'starts_at', label: 'Início', type: 'datetime', required: true },
      { key: 'status', label: 'Status', type: 'select', options: Object.entries(APPT_STATUS) },
      { key: 'notes', label: 'Observação', type: 'textarea' }
    ],
    values: existing ? Object.assign({}, existing, { starts_at: toDateTimeInput(existing.starts_at) })
      : { starts_at: toDateTimeInput(start), status: 'scheduled',
          guest_name: preset ? preset.client_name : '', guest_phone: preset ? preset.client_phone : '',
          service_id: preset ? preset.service_id : '', professional_id: preset ? preset.professional_id : '' },
    onSubmit: async v => {
      const svc = S.ref.services.find(s => s.id === v.service_id);
      const starts = new Date(v.starts_at);
      const ends = new Date(starts.getTime() + (svc ? svc.duration_minutes : 60) * 60000);
      const values = Object.assign({}, v, { ends_at: ends.toISOString(), source: 'manual' });
      if (existing) await q(sb.from('appointments').update(values).eq('id', existing.id).eq('unit_id', unitId()));
      else await saveRow('appointments', values);
      if (preset && preset.id) await q(sb.from('online_booking_requests')
        .update({ status: 'confirmed', reviewed_at: new Date().toISOString() }).eq('id', preset.id));
      toast('Agendamento salvo.');
      S.agendaDate = toDateInput(starts);
      SCREENS.agenda();
    }
  });
}
function requestDetail(r) {
  if (!r) return;
  actionSheet(r.client_name,
    `${(r.services && r.services.name) || 'Serviço'} · ${fmtDateTime(r.desired_starts_at)} · ${r.client_phone}`,
    [
      { label: 'Confirmar e agendar', icon: '✓', fn: () => appointmentEditor(null, r) },
      { label: 'WhatsApp da cliente', icon: '✆', fn: () => window.open(waLink(r.client_phone), '_blank') },
      { label: 'Recusar solicitação', icon: '✕', danger: true, fn: () => confirmSheet(
        'Recusar solicitação', 'A solicitação sai da lista de pendentes.', 'Recusar', async () => {
          await q(sb.from('online_booking_requests')
            .update({ status: 'rejected', reviewed_at: new Date().toISOString() }).eq('id', r.id));
          toast('Solicitação recusada.'); SCREENS.agenda();
        }, true) }
    ]);
}

/* ================= Clientes ================= */
const CLIENT_FIELDS = [
  { key: 'name', label: 'Nome', required: true },
  { key: 'phone', label: 'Telefone/WhatsApp', type: 'tel' },
  { key: 'whatsapp', label: 'WhatsApp (se diferente)', type: 'tel' },
  { key: 'email', label: 'E-mail', type: 'email' },
  { key: 'birthday', label: 'Aniversário', type: 'date' },
  { key: 'document', label: 'CPF' },
  { key: 'profession', label: 'Profissão' },
  { key: 'address_text', label: 'Endereço' },
  { key: 'notes', label: 'Observação', type: 'textarea' },
  { key: 'anamnesis', label: 'Anamnese', type: 'textarea' },
  { key: 'allergies', label: 'Alergias', type: 'textarea' },
  { key: 'preferences', label: 'Preferências', type: 'textarea' }
];
function clientValues(c) {
  if (!c) return {};
  const addr = c.address || {};
  return Object.assign({}, c, {
    profession: addr.profession || '', address_text: addr.text || ''
  });
}
function clientPayload(v) {
  const out = Object.assign({}, v);
  out.address = { text: v.address_text || '', profession: v.profession || '' };
  delete out.address_text; delete out.profession;
  return out;
}
SCREENS.clientes = async function () {
  loading();
  const [clients, balances] = await Promise.all([
    q(sb.from('clients').select('*').eq('unit_id', unitId()).is('deleted_at', null).order('name').limit(2000)),
    q(sb.from('client_balances').select('*').eq('unit_id', unitId())).catch(() => [])
  ]);
  const bal = {}; balances.forEach(b => { bal[b.client_id] = b; });
  let filter = 'all';
  main().innerHTML = `
    <div class="toolbar">
      <div class="search-wrap"><input type="search" id="cliSearch" placeholder="Buscar nome ou telefone"></div>
      <button class="btn btn-sm" data-f="debtors">Devedores</button>
      <button class="btn btn-sm" data-f="creditors">Credores</button>
      <button class="btn btn-sm" id="cliFilter">Filtrar</button>
    </div>
    <p class="small muted">${clients.length} cliente(s) cadastrada(s)</p>
    <div id="cliList"></div>
    ${canOperate() ? '<button class="btn btn-green fab-add" id="cliAdd">+ Adicionar</button>' : ''}`;
  const render = () => {
    const term = $('#cliSearch').value.toLowerCase();
    const digits = onlyDigits(term);
    let rows = clients.filter(c => !term || c.name.toLowerCase().includes(term) ||
      (digits && onlyDigits(c.phone).includes(digits)));
    if (filter === 'debtors') rows = rows.filter(c => bal[c.id] && num(bal[c.id].amount_due) > 0);
    if (filter === 'creditors') rows = rows.filter(c => bal[c.id] && num(bal[c.id].credit_balance) > 0);
    if (S.clientSort === 'recent') rows = rows.slice().sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    if (S.clientSort === 'birthday') rows = rows.filter(c => c.birthday &&
      new Date(c.birthday + 'T12:00:00').getMonth() === new Date().getMonth());
    $('#cliList').innerHTML = rows.length ? `<div class="card-list">${rows.map(c => {
      const b = bal[c.id] || {};
      return cardHtml({
        avatar: initials(c.name), title: c.name,
        sub: c.phone || c.email || 'Sem telefone',
        chip: (num(b.amount_due) > 0 ? `<span class="chip bad">Deve ${money(b.amount_due)}</span>` : '') +
              (num(b.credit_balance) > 0 ? `<span class="chip ok">Crédito ${money(b.credit_balance)}</span>` : ''),
        attrs: `data-client="${c.id}"`
      });
    }).join('')}</div>`
    : '<div class="empty"><strong>Nenhuma cliente encontrada</strong>Ajuste a busca ou adicione uma nova cliente.</div>';
    document.querySelectorAll('[data-client]').forEach(el => el.onclick = () =>
      clientActions(clients.find(c => c.id === el.dataset.client)));
  };
  $('#cliSearch').addEventListener('input', render);
  document.querySelectorAll('[data-f]').forEach(b => b.onclick = () => {
    filter = filter === b.dataset.f ? 'all' : b.dataset.f; render();
  });
  $('#cliFilter').onclick = () => formSheet({
    title: 'Filtrar clientes', submitLabel: 'Aplicar',
    fields: [{ key: 'sort', label: 'Ordenação', type: 'select', options: [
      ['name', 'Nome'], ['recent', 'Mais recentes'], ['birthday', 'Aniversariantes do mês']] }],
    values: { sort: S.clientSort || 'name' },
    onSubmit: async v => { S.clientSort = v.sort; render(); }
  });
  if ($('#cliAdd')) $('#cliAdd').onclick = () => clientEditor(null);
  render();
};
function clientEditor(c) {
  formSheet({
    title: c ? 'Alterar cliente' : 'Nova cliente', fields: CLIENT_FIELDS,
    values: clientValues(c), submitLabel: 'Salvar',
    onSubmit: async v => {
      if (c) await q(sb.from('clients').update(clientPayload(v)).eq('id', c.id).eq('unit_id', unitId()));
      else await saveRow('clients', clientPayload(v));
      await loadRefs(); toast('Cliente salva.'); SCREENS.clientes();
    }
  });
}
function clientActions(c) {
  if (!c) return;
  const phone = c.whatsapp || c.phone;
  const actions = [
    { label: 'Histórico', icon: '▤', fn: () => clientHistory(c) },
    { label: 'Pacotes', icon: '▣', fn: () => clientPackages(c) },
    { label: 'Anamnese', icon: '✎', fn: () => openSheet(`<h2>Anamnese — ${esc(c.name)}</h2>
        <div class="kv"><span>Ficha</span><strong>${esc(c.anamnesis || 'Não preenchida')}</strong></div>
        <div class="kv"><span>Alergias</span><strong>${esc(c.allergies || '—')}</strong></div>
        <div class="kv"><span>Preferências</span><strong>${esc(c.preferences || '—')}</strong></div>
        <div class="sheet-actions"><button class="btn" onclick="document.querySelector('#sheetRoot').innerHTML=''">Fechar</button>
        ${canOperate() ? '<button class="btn btn-gold" id="anamneseEdit">Alterar</button>' : ''}</div>`)
        .querySelector('#anamneseEdit') && ($('#anamneseEdit').onclick = () => clientEditor(c)) },
    { label: 'Galeria', icon: '▧', fn: () => go('galeria') }
  ];
  if (phone) {
    actions.push({ label: 'WhatsApp', icon: '✆', fn: () => window.open(waLink(phone), '_blank') });
    actions.push({ label: 'Ligar', icon: '☎', fn: () => { location.href = 'tel:' + onlyDigits(phone); } });
  }
  if (canOperate()) {
    actions.push({ label: 'Agendar', icon: '▦', fn: () => appointmentEditor(null,
      { client_name: c.name, client_phone: phone || '' }) });
    actions.push({ label: 'Vender', icon: '▤', fn: () => saleEditor(null, c.id) });
    actions.push({ label: 'Alterar', icon: '✎', fn: () => clientEditor(c) });
  }
  if (isAdmin()) actions.push({ label: 'Deletar', icon: '🗑', danger: true, fn: () =>
    confirmSheet('Deletar cliente', `Deletar ${c.name}? O histórico de vendas é mantido.`, 'Deletar',
      async () => { await softDelete('clients', c.id); await loadRefs(); toast('Cliente deletada.'); SCREENS.clientes(); }, true) });
  actionSheet(c.name, [c.phone, c.email, c.birthday ? 'Aniversário ' + fmtDate(c.birthday) : '']
    .filter(Boolean).join(' · '), actions);
}
async function clientHistory(c) {
  const sheet = openSheet(`<h2>Histórico — ${esc(c.name)}</h2><p class="sheet-sub">Carregando…</p>`);
  try {
    const [appts, sales] = await Promise.all([
      q(sb.from('appointments').select('*, services(name), professionals(name)')
        .eq('unit_id', unitId()).eq('client_id', c.id).order('starts_at', { ascending: false }).limit(50)),
      q(sb.from('sales').select('*').eq('unit_id', unitId()).eq('client_id', c.id)
        .order('opened_at', { ascending: false }).limit(50))
    ]);
    sheet.innerHTML = `<div class="sheet-grip"></div><h2>Histórico — ${esc(c.name)}</h2>
      <h3 class="section-title">Agendamentos</h3>
      ${appts.map(a => `<div class="kv"><span>${fmtDateTime(a.starts_at)} · ${esc((a.services && a.services.name) || '')} · ${esc((a.professionals && a.professionals.name) || '')}</span>
        <strong>${esc(APPT_STATUS[a.status] || a.status)}</strong></div>`).join('') || '<p class="muted">Nenhum agendamento.</p>'}
      <h3 class="section-title">Comandas</h3>
      ${sales.map(s => `<div class="kv"><span>${fmtDate(s.opened_at)} · ${esc(SALE_STATUS[s.status] || s.status)}</span>
        <strong>${money(s.total_amount)}${num(s.balance_amount) > 0 ? ' · saldo ' + money(s.balance_amount) : ''}</strong></div>`).join('') || '<p class="muted">Nenhuma comanda.</p>'}
      <div class="sheet-actions"><button class="btn btn-gold" data-x="close">Fechar</button></div>`;
    sheet.querySelector('[data-x=close]').onclick = closeSheet;
  } catch (e) { fail(e); }
}
async function clientPackages(c) {
  const sheet = openSheet(`<h2>Pacotes — ${esc(c.name)}</h2><p class="sheet-sub">Carregando…</p>`);
  try {
    const rows = await q(sb.from('package_balance_summary').select('*')
      .eq('unit_id', unitId()).eq('client_id', c.id));
    sheet.innerHTML = `<div class="sheet-grip"></div><h2>Pacotes — ${esc(c.name)}</h2>
      ${rows.map(r => `<div class="kv"><span>${esc(r.name)} · ${esc(refName('services', r.service_id))}</span>
        <strong>${r.remaining_credits} de ${r.total_credits} restante(s)</strong></div>`).join('')
        || '<p class="muted">Nenhum pacote aberto para esta cliente.</p>'}
      <div class="sheet-actions"><button class="btn btn-gold" data-x="close">Fechar</button></div>`;
    sheet.querySelector('[data-x=close]').onclick = closeSheet;
  } catch (e) { fail(e); }
}

/* ================= CRUD genérico de cadastros ================= */
function catalogScreen({ table, rows, searchPlaceholder, card, fields, values, payload, addLabel,
  emptyTitle, onSaved, extraActions, canEdit }) {
  const editable = canEdit == null ? canOperate() : canEdit;
  listScreen({
    searchPlaceholder,
    addLabel: editable ? addLabel : null,
    emptyTitle,
    cardsHtml: term => {
      const filtered = rows.filter(r => !term ||
        JSON.stringify(r).toLowerCase().includes(term));
      return filtered.length ? `<div class="card-list">${filtered.map(r =>
        cardHtml(Object.assign({}, card(r), { attrs: `data-row="${r.id}"` }))).join('')}</div>` : '';
    },
    onAdd: () => catalogEditor(null),
    onSearch: body => body.querySelectorAll('[data-row]').forEach(el => el.onclick = () => {
      const row = rows.find(r => r.id === el.dataset.row);
      const actions = [];
      if (extraActions) actions.push(...extraActions(row));
      if (editable) actions.push({ label: 'Alterar', icon: '✎', fn: () => catalogEditor(row) });
      if (isAdmin()) actions.push({ label: 'Deletar', icon: '🗑', danger: true, fn: () =>
        confirmSheet('Deletar', `Deletar “${row.name}”?`, 'Deletar', async () => {
          await softDelete(table, row.id); await loadRefs(); toast('Deletado.'); go(S.section);
        }, true) });
      actionSheet(row.name, card(row).sub || '', actions);
    })
  });
  function catalogEditor(row) {
    formSheet({
      title: row ? 'Alterar' : addLabel, fields,
      values: values ? values(row) : (row || {}), submitLabel: 'Salvar',
      onSubmit: async v => {
        const data = payload ? payload(v, row) : v;
        if (row) await q(sb.from(table).update(data).eq('id', row.id).eq('unit_id', unitId()));
        else await saveRow(table, data);
        await loadRefs();
        if (onSaved) await onSaved(v, row);
        toast('Salvo.'); go(S.section);
      }
    });
  }
}

/* ================= Serviços ================= */
SCREENS.servicos = async function () {
  loading(); await loadRefs();
  catalogScreen({
    table: 'services', rows: S.ref.services, searchPlaceholder: 'Buscar serviço',
    addLabel: 'Adicionar', emptyTitle: 'Nenhum serviço cadastrado',
    card: s => ({ avatar: '✂', title: s.name,
      sub: [refName('serviceCategories', s.category_id), s.duration_minutes + ' min',
        s.gel_eligible ? 'gel' : '', s.online_bookable ? 'online' : ''].filter(x => x && x !== '—').join(' · '),
      value: money(s.price),
      chip: num(s.default_commission_rate) > 0 ? `<span class="chip gold">${s.default_commission_rate}%</span>` : '' }),
    fields: [
      { key: 'name', label: 'Nome', required: true },
      { key: 'category_id', label: 'Categoria', type: 'select', allowEmpty: true,
        options: S.ref.serviceCategories.map(c => [c.id, c.name]) },
      { key: 'new_category', label: 'Nova categoria (opcional)' },
      { key: 'price', label: 'Preço (R$)', type: 'money' },
      { key: 'duration_minutes', label: 'Duração (minutos)', type: 'number' },
      { key: 'default_commission_rate', label: 'Comissão %', type: 'number' },
      { key: 'description', label: 'Descrição', type: 'textarea' },
      { key: 'gel_eligible', label: 'Serviço de gel (comissão da Júlia)', type: 'check' },
      { key: 'online_bookable', label: 'Exibir no agendamento online', type: 'check', default: true },
      { key: 'active', label: 'Ativo', type: 'check', default: true }
    ],
    payload: v => { const o = Object.assign({}, v); delete o.new_category;
      o.duration_minutes = Math.max(5, Math.round(num(v.duration_minutes)) || 60); return o; },
    onSaved: async v => {
      if (v.new_category) { await saveRow('service_categories', { name: v.new_category }); await loadRefs(); }
    }
  });
};

/* ================= Pacotes ================= */
SCREENS.pacotes = async function () {
  loading(); await loadRefs();
  const items = await q(sb.from('package_template_items')
    .select('*, services(name)').eq('unit_id', unitId()));
  const byTemplate = {};
  items.forEach(i => { (byTemplate[i.package_template_id] = byTemplate[i.package_template_id] || []).push(i); });
  catalogScreen({
    table: 'package_templates', rows: S.ref.packageTemplates, searchPlaceholder: 'Buscar pacote',
    addLabel: 'Adicionar', emptyTitle: 'Nenhum pacote cadastrado',
    card: p => ({ avatar: '▣', title: p.name,
      sub: (byTemplate[p.id] || []).map(i => `${i.credits}× ${(i.services && i.services.name) || ''}`).join(' · ')
        || (p.validity_days ? `Validade ${p.validity_days} dias` : ''),
      value: money(p.price) }),
    fields: [
      { key: 'name', label: 'Nome', required: true },
      { key: 'price', label: 'Preço (R$)', type: 'money' },
      { key: 'validity_days', label: 'Validade em dias', type: 'number' },
      { key: 'description', label: 'Descrição', type: 'textarea' },
      { key: 'active', label: 'Ativo', type: 'check', default: true }
    ],
    extraActions: p => [{
      label: 'Itens do pacote', icon: '▣', fn: () => packageItemsEditor(p, byTemplate[p.id] || [])
    }, {
      label: 'Clientes com este pacote', icon: '◉', fn: async () => {
        const rows = await q(sb.from('package_balance_summary').select('*')
          .eq('unit_id', unitId()).eq('name', p.name));
        openSheet(`<h2>${esc(p.name)}</h2>
          ${rows.map(r => `<div class="kv"><span>${esc(refName('clients', r.client_id))} · ${esc(refName('services', r.service_id))}</span>
            <strong>${r.remaining_credits}/${r.total_credits}</strong></div>`).join('')
            || '<p class="muted">Nenhuma cliente com saldo neste pacote.</p>'}
          <div class="sheet-actions"><button class="btn btn-gold" onclick="document.querySelector('#sheetRoot').innerHTML=''">Fechar</button></div>`);
      }
    }]
  });
};
function packageItemsEditor(template, existing) {
  const rows = existing.map(i => ({ service_id: i.service_id, credits: i.credits }));
  const sheet = openSheet(`<h2>Itens — ${esc(template.name)}</h2>
    <p class="sheet-sub">Serviços e quantidades de créditos do pacote.</p>
    <div id="pkgRows"></div>
    <button type="button" class="btn btn-sm" id="pkgAdd">+ Serviço</button>
    <div class="sheet-actions"><button class="btn" data-x="cancel">Cancelar</button>
    <button class="btn btn-gold" data-x="save">Salvar itens</button></div>`);
  const render = () => {
    sheet.querySelector('#pkgRows').innerHTML = rows.map((r, idx) => `<div class="dyn-row">
      <div class="dyn-head"><strong>Item ${idx + 1}</strong>
      <button type="button" class="remove-btn" data-rm="${idx}">Remover</button></div>
      <label class="field"><span>Serviço</span><select data-svc="${idx}">
        ${S.ref.services.map(s => `<option value="${s.id}" ${s.id === r.service_id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
      </select></label>
      ${fieldHtml({ key: 'credits_' + idx, label: 'Quantidade', type: 'number' }, r.credits)}
    </div>`).join('') || '<p class="muted">Nenhum item.</p>';
    sheet.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { collect(); rows.splice(Number(b.dataset.rm), 1); render(); });
  };
  const collect = () => rows.forEach((r, idx) => {
    const sel = sheet.querySelector(`[data-svc="${idx}"]`);
    const qty = sheet.querySelector(`[name="credits_${idx}"]`);
    if (sel) r.service_id = sel.value;
    if (qty) r.credits = num(qty.value) || 1;
  });
  sheet.querySelector('#pkgAdd').onclick = () => { collect(); rows.push({ service_id: S.ref.services[0] && S.ref.services[0].id, credits: 1 }); render(); };
  sheet.querySelector('[data-x=cancel]').onclick = closeSheet;
  sheet.querySelector('[data-x=save]').onclick = async ev => {
    collect(); ev.target.disabled = true;
    try {
      await q(sb.from('package_template_items').delete()
        .eq('package_template_id', template.id).eq('unit_id', unitId()));
      if (rows.length) await q(sb.from('package_template_items').insert(rows.map(r => ({
        unit_id: unitId(), package_template_id: template.id,
        service_id: r.service_id, credits: r.credits }))));
      closeSheet(); toast('Itens do pacote salvos.'); SCREENS.pacotes();
    } catch (e) { fail(e); ev.target.disabled = false; }
  };
  render();
}

/* ================= Produtos / estoque ================= */
SCREENS.produtos = async function () {
  loading(); await loadRefs();
  catalogScreen({
    table: 'products', rows: S.ref.products, searchPlaceholder: 'Buscar produto',
    addLabel: 'Adicionar', emptyTitle: 'Nenhum produto cadastrado',
    canEdit: isAdmin() || (S.membership && S.membership.can_manage_stock) || canOperate(),
    card: p => ({ avatar: '⬢', title: p.name,
      sub: [refName('productCategories', p.category_id), 'Estoque ' + p.stock_quantity]
        .filter(x => x !== '—').join(' · '),
      value: money(p.sale_price),
      chip: num(p.stock_quantity) <= 0 ? '<span class="chip bad">Sem estoque</span>'
        : num(p.stock_quantity) <= num(p.minimum_stock) ? '<span class="chip warn">Estoque baixo</span>' : '' }),
    fields: [
      { key: 'name', label: 'Nome', required: true },
      { key: 'category_id', label: 'Categoria', type: 'select', allowEmpty: true,
        options: S.ref.productCategories.map(c => [c.id, c.name]) },
      { key: 'supplier_id', label: 'Fornecedor', type: 'select', allowEmpty: true,
        options: S.ref.suppliers.map(s => [s.id, s.name]) },
      { key: 'sale_price', label: 'Preço de venda (R$)', type: 'money' },
      { key: 'cost_price', label: 'Preço de custo (R$)', type: 'money' },
      { key: 'minimum_stock', label: 'Estoque mínimo', type: 'number' },
      { key: 'sku', label: 'Código de barras / SKU' },
      { key: 'description', label: 'Descrição', type: 'textarea' },
      { key: 'show_in_catalog', label: 'Exibir no catálogo público', type: 'check' },
      { key: 'active', label: 'Ativo', type: 'check', default: true }
    ],
    extraActions: p => [{
      label: 'Movimentações', icon: '⇅', fn: () => stockMovements(p)
    }, {
      label: 'Entrada / ajuste de estoque', icon: '+', fn: () => formSheet({
        title: 'Movimentar estoque — ' + p.name, submitLabel: 'Registrar',
        fields: [
          { key: 'movement_type', label: 'Tipo', type: 'select', options: [
            ['purchase', 'Entrada (compra)'], ['adjustment_in', 'Ajuste de entrada'],
            ['adjustment_out', 'Ajuste de saída'], ['loss', 'Perda'], ['opening', 'Saldo inicial']] },
          { key: 'quantity', label: 'Quantidade', type: 'number', required: true },
          { key: 'reason', label: 'Motivo' }
        ],
        onSubmit: async v => {
          const out = ['adjustment_out', 'loss'].includes(v.movement_type);
          await saveRow('stock_movements', {
            product_id: p.id, movement_type: v.movement_type,
            quantity_delta: out ? -Math.abs(num(v.quantity)) : Math.abs(num(v.quantity)),
            reason: v.reason });
          await loadRefs(); toast('Movimentação registrada.'); SCREENS.produtos();
        }
      })
    }]
  });
};
async function stockMovements(p) {
  const sheet = openSheet(`<h2>Movimentações — ${esc(p.name)}</h2><p class="sheet-sub">Carregando…</p>`);
  try {
    const rows = await q(sb.from('stock_movements').select('*')
      .eq('unit_id', unitId()).eq('product_id', p.id)
      .order('occurred_at', { ascending: false }).limit(100));
    const labels = { opening: 'Saldo inicial', purchase: 'Compra', sale: 'Venda',
      sale_reversal: 'Estorno de venda', return: 'Devolução', adjustment_in: 'Ajuste +',
      adjustment_out: 'Ajuste −', loss: 'Perda', transfer_in: 'Transferência +', transfer_out: 'Transferência −' };
    sheet.innerHTML = `<div class="sheet-grip"></div><h2>Movimentações — ${esc(p.name)}</h2>
      <p class="sheet-sub">Estoque atual: ${p.stock_quantity}</p>
      ${rows.map(m => `<div class="kv"><span>${fmtDateTime(m.occurred_at)} · ${esc(labels[m.movement_type] || m.movement_type)}${m.reason ? ' · ' + esc(m.reason) : ''}</span>
        <strong>${num(m.quantity_delta) > 0 ? '+' : ''}${m.quantity_delta}</strong></div>`).join('')
        || '<p class="muted">Nenhuma movimentação registrada.</p>'}
      <div class="sheet-actions"><button class="btn btn-gold" data-x="close">Fechar</button></div>`;
    sheet.querySelector('[data-x=close]').onclick = closeSheet;
  } catch (e) { fail(e); }
}

/* ================= Fornecedores ================= */
SCREENS.fornecedores = async function () {
  loading(); await loadRefs();
  catalogScreen({
    table: 'suppliers', rows: S.ref.suppliers, searchPlaceholder: 'Buscar fornecedor',
    addLabel: 'Adicionar', emptyTitle: 'Nenhum fornecedor cadastrado',
    card: s => ({ avatar: initials(s.name), title: s.name, sub: s.phone || s.email || '' }),
    fields: [
      { key: 'name', label: 'Nome', required: true },
      { key: 'phone', label: 'Telefone', type: 'tel' },
      { key: 'email', label: 'E-mail', type: 'email' },
      { key: 'document', label: 'CNPJ/CPF' },
      { key: 'contact_name', label: 'Contato' },
      { key: 'address_text', label: 'Endereço' },
      { key: 'notes', label: 'Observação', type: 'textarea' }
    ],
    values: s => s ? Object.assign({}, s, { address_text: (s.address || {}).text || '' }) : {},
    payload: v => { const o = Object.assign({}, v); o.address = { text: v.address_text || '' };
      delete o.address_text; return o; }
  });
};

/* ================= Financeiro ================= */
SCREENS.financeiro = async function () {
  loading();
  if (!canFinancials()) {
    main().innerHTML = `<div class="empty"><strong>Sem acesso ao financeiro</strong>
      Seu perfil não tem permissão para ver os lançamentos financeiros da unidade.</div>`;
    return;
  }
  if (!S.finFrom) { const d = new Date(); d.setDate(1); S.finFrom = toDateInput(d); }
  if (!S.finTo) S.finTo = toDateInput(new Date());
  const [entries, categories, accounts] = await Promise.all([
    q(sb.from('financial_entries')
      .select('*, financial_categories(name), financial_accounts(name)')
      .eq('unit_id', unitId()).is('deleted_at', null)
      .gte('created_at', S.finFrom + 'T00:00:00').lte('created_at', S.finTo + 'T23:59:59')
      .order('created_at', { ascending: false }).limit(1000)),
    q(sb.from('financial_categories').select('*').eq('unit_id', unitId()).order('name')),
    q(sb.from('financial_accounts').select('*').eq('unit_id', unitId()).order('name'))
  ]);
  S.ref.finCategories = categories; S.ref.finAccounts = accounts;
  const paid = entries.filter(e => e.status === 'paid');
  const income = paid.filter(e => e.entry_type === 'income').reduce((s, e) => s + num(e.amount), 0);
  const expense = paid.filter(e => e.entry_type === 'expense').reduce((s, e) => s + num(e.amount), 0);
  const pending = entries.filter(e => e.status !== 'paid' && e.status !== 'cancelled');
  main().innerHTML = `
    <div class="summary-grid">
      <div class="summary"><small>Receitas (pagas)</small><strong class="pos">${money(income)}</strong></div>
      <div class="summary"><small>Despesas (pagas)</small><strong class="neg">${money(expense)}</strong></div>
      <div class="summary"><small>Saldo do período</small><strong>${money(income - expense)}</strong></div>
      <div class="summary"><small>Pendentes</small><strong>${pending.length}</strong></div>
    </div>
    <div class="toolbar">
      <div class="search-wrap"><input type="search" id="finSearch" placeholder="Buscar lançamento"></div>
      <button class="btn btn-sm" id="finFilter">Filtrar</button>
    </div>
    <p class="small muted">Período: ${fmtDate(S.finFrom)} a ${fmtDate(S.finTo)} · recebimentos de comandas entram automaticamente, uma vez por pagamento.</p>
    <div id="finList"></div>
    <button class="btn btn-green fab-add" id="finAdd">+ Adicionar</button>`;
  const render = () => {
    const term = $('#finSearch').value.toLowerCase();
    const f = S.finFilter || {};
    const rows = entries.filter(e => (!term || e.description.toLowerCase().includes(term)) &&
      (!f.entry_type || e.entry_type === f.entry_type) && (!f.status || e.status === f.status));
    $('#finList').innerHTML = rows.length ? `<div class="card-list">${rows.map(e => cardHtml({
      avatar: e.entry_type === 'income' ? '↑' : e.entry_type === 'expense' ? '↓' : '⇄',
      title: e.description,
      sub: [fmtDate(e.paid_at || e.due_date || e.created_at),
        e.financial_categories && e.financial_categories.name,
        e.payment_method_name].filter(Boolean).join(' · '),
      value: (e.entry_type === 'expense' ? '− ' : '+ ') + money(e.amount),
      chip: chipFor(e.status, FIN_STATUS),
      attrs: `data-fin="${e.id}"`
    })).join('')}</div>`
    : '<div class="empty"><strong>Nenhum lançamento no período</strong>Ajuste o filtro ou adicione um lançamento.</div>';
    document.querySelectorAll('[data-fin]').forEach(el => el.onclick = () =>
      financialActions(entries.find(e => e.id === el.dataset.fin)));
  };
  $('#finSearch').addEventListener('input', render);
  $('#finFilter').onclick = () => formSheet({
    title: 'Filtrar financeiro', submitLabel: 'Aplicar',
    fields: [
      { key: 'from', label: 'De', type: 'date' }, { key: 'to', label: 'Até', type: 'date' },
      { key: 'entry_type', label: 'Tipo', type: 'select', allowEmpty: true,
        options: [['income', 'Receita'], ['expense', 'Despesa'], ['transfer', 'Transferência']] },
      { key: 'status', label: 'Status', type: 'select', allowEmpty: true,
        options: Object.entries(FIN_STATUS) }
    ],
    values: Object.assign({ from: S.finFrom, to: S.finTo }, S.finFilter || {}),
    onSubmit: async v => { S.finFrom = v.from || S.finFrom; S.finTo = v.to || S.finTo;
      S.finFilter = v; SCREENS.financeiro(); }
  });
  $('#finAdd').onclick = () => financialEditor(null);
  render();
};
function financialFields() {
  return [
    { key: 'entry_type', label: 'Tipo', type: 'select',
      options: [['income', 'Receita'], ['expense', 'Despesa']] },
    { key: 'description', label: 'Descrição', required: true },
    { key: 'amount', label: 'Valor (R$)', type: 'money', required: true },
    { key: 'category_id', label: 'Categoria', type: 'select', allowEmpty: true,
      options: (S.ref.finCategories || []).map(c => [c.id, c.name]) },
    { key: 'account_id', label: 'Conta', type: 'select', allowEmpty: true,
      options: (S.ref.finAccounts || []).map(a => [a.id, a.name]) },
    { key: 'payment_method_name', label: 'Forma de pagamento' },
    { key: 'due_date', label: 'Vencimento', type: 'date' },
    { key: 'paid_at', label: 'Data do pagamento', type: 'datetime' },
    { key: 'status', label: 'Status', type: 'select', options: Object.entries(FIN_STATUS) },
    { key: 'notes', label: 'Observação', type: 'textarea' }
  ];
}
function financialEditor(e) {
  formSheet({
    title: e ? 'Alterar lançamento' : 'Novo lançamento', fields: financialFields(),
    values: e ? Object.assign({}, e, { paid_at: toDateTimeInput(e.paid_at) })
      : { entry_type: 'expense', status: 'pending' },
    submitLabel: 'Salvar',
    onSubmit: async v => {
      if (e && e.sale_payment_id) throw new Error(
        'Este lançamento veio de um pagamento de comanda; altere o pagamento na comanda para não duplicar o financeiro.');
      if (e) await q(sb.from('financial_entries').update(v).eq('id', e.id).eq('unit_id', unitId()));
      else await saveRow('financial_entries', v);
      toast('Lançamento salvo.'); SCREENS.financeiro();
    }
  });
}
function financialActions(e) {
  const actions = [];
  if (e.status !== 'paid') actions.push({ label: 'Marcar como pago', icon: '✓', fn: async () => {
    await q(sb.from('financial_entries')
      .update({ status: 'paid', paid_at: new Date().toISOString() }).eq('id', e.id).eq('unit_id', unitId()));
    toast('Lançamento marcado como pago.'); SCREENS.financeiro();
  } });
  actions.push({ label: 'Alterar', icon: '✎', fn: () => financialEditor(e) });
  if (isAdmin() && !e.sale_payment_id) actions.push({ label: 'Deletar', icon: '🗑', danger: true,
    fn: () => confirmSheet('Deletar lançamento', `Deletar “${e.description}”?`, 'Deletar', async () => {
      await softDelete('financial_entries', e.id); toast('Deletado.'); SCREENS.financeiro();
    }, true) });
  actionSheet(e.description,
    `${e.entry_type === 'expense' ? 'Despesa' : 'Receita'} · ${money(e.amount)} · ${FIN_STATUS[e.status] || e.status}`,
    actions);
}

/* ================= Comissões ================= */
SCREENS.comissoes = async function () {
  loading();
  const now = new Date();
  if (!S.commMonth) S.commMonth = toDateInput(new Date(now.getFullYear(), now.getMonth(), 1)).slice(0, 7);
  const from = S.commMonth + '-01';
  const toDate = new Date(Number(S.commMonth.slice(0, 4)), Number(S.commMonth.slice(5, 7)), 0);
  const to = toDateInput(toDate);
  const ledger = await q(sb.from('commission_ledger')
    .select('*, professionals(name), sales(clients(name))')
    .eq('unit_id', unitId()).gte('earned_at', from + 'T00:00:00').lte('earned_at', to + 'T23:59:59')
    .order('earned_at', { ascending: false }).limit(1000));
  const byProf = {};
  ledger.forEach(l => {
    const k = l.professional_id;
    byProf[k] = byProf[k] || { name: (l.professionals && l.professionals.name) || '—',
      pending: 0, paid: 0, entries: [] };
    if (l.status === 'pending') byProf[k].pending += num(l.amount);
    if (l.status === 'paid') byProf[k].paid += num(l.amount);
    byProf[k].entries.push(l);
  });
  const profs = Object.entries(byProf);
  main().innerHTML = `
    <div class="toolbar">
      <input type="month" id="commMonth" value="${S.commMonth}" style="width:auto" aria-label="Mês">
      <span class="muted small">Tayna e Anaile são assalariadas (sem percentual). Júlia: 50% somente em gel.</span>
    </div>
    ${profs.length ? `<div class="card-list">${profs.map(([id, p]) => cardHtml({
      avatar: initials(p.name), title: p.name,
      sub: `${p.entries.length} lançamento(s) · pago ${money(p.paid)}`,
      value: money(p.pending),
      chip: p.pending > 0 ? '<span class="chip warn">A pagar</span>' : '<span class="chip ok">Em dia</span>',
      attrs: `data-comm="${id}"`
    })).join('')}</div>`
    : '<div class="empty"><strong>Nenhuma comissão neste mês</strong>As comissões são lançadas ao concluir comandas.</div>'}`;
  $('#commMonth').onchange = e => { if (e.target.value) { S.commMonth = e.target.value; SCREENS.comissoes(); } };
  document.querySelectorAll('[data-comm]').forEach(el => el.onclick = () => {
    const p = byProf[el.dataset.comm];
    const sheet = openSheet(`<h2>Comissões — ${esc(p.name)}</h2>
      <p class="sheet-sub">A pagar: <strong>${money(p.pending)}</strong> · Pago: ${money(p.paid)}</p>
      ${p.entries.map(l => `<div class="kv"><span>${fmtDate(l.earned_at)} · ${esc((l.sales && l.sales.clients && l.sales.clients.name) || 'Comanda')} · ${l.rate}% de ${money(l.base_amount)}</span>
        <strong>${money(l.amount)} · ${esc(COMMISSION_STATUS[l.status] || l.status)}</strong></div>`).join('')}
      <div class="sheet-actions"><button class="btn" data-x="close">Fechar</button>
      ${canFinancials() && p.pending > 0 ? '<button class="btn btn-gold" data-x="pay">Pagar pendentes</button>' : ''}</div>`);
    sheet.querySelector('[data-x=close]').onclick = closeSheet;
    const pay = sheet.querySelector('[data-x=pay]');
    if (pay) pay.onclick = async () => {
      pay.disabled = true;
      try {
        const payout = await saveRow('commission_payouts', {
          professional_id: el.dataset.comm, period_start: from, period_end: to,
          amount: p.pending, paid_at: new Date().toISOString(), status: 'paid' });
        await q(sb.from('commission_ledger')
          .update({ status: 'paid', payout_id: payout.id, paid_at: new Date().toISOString() })
          .eq('unit_id', unitId()).eq('professional_id', el.dataset.comm).eq('status', 'pending')
          .gte('earned_at', from + 'T00:00:00').lte('earned_at', to + 'T23:59:59'));
        closeSheet(); toast('Comissões pagas.'); SCREENS.comissoes();
      } catch (e) { fail(e); pay.disabled = false; }
    };
  });
};

/* ================= Relatórios ================= */
/* ================= Relatórios (estilo Corthy: cartões, roscas e mapa de calor) ================= */
const REPORT_PALETTE = ['#25b2a2', '#7a4fa3', '#3a7bd5', '#f26d5b', '#f5a623', '#e8c832', '#2e7d4f', '#9b7ed9', '#ef7fb1', '#b9c0c7'];
SCREENS.relatorios = async function () {
  const groups = [
    ['Clientes', [
      ['aniversariantes', 'Aniversariantes'], ['visao360', 'Visão 360°'],
      ['ausentes', 'Ausentes | 30+ dias'], ['devedores', 'Devedores e Credores'],
      ['pacotes-abertos', 'Pacotes abertos']]],
    ['Financeiro', [
      ['fin-sintetico', 'Sintético'], ['fin-mensal', 'Resultados mensais'],
      ['fin-formas', 'Formas de pagamento'], ['fin-despesas', 'Análise de despesas'],
      ['fin-comissoes', 'Comissões por profissional'], ['fin-previsao', 'Previsão de faturamento']]],
    ['Vendas', [
      ['vendas-profissional', 'Vendas por profissional'], ['vendas-servico', 'Vendas por serviço'],
      ['vendas-pacote', 'Vendas por pacote'], ['vendas-produto', 'Vendas por produto'],
      ['vendas-categoria', 'Vendas por categoria'], ['vendas-descontos', 'Análise de descontos'],
      ['estoque-patrimonio', 'Patrimônio em estoque']]],
    ['Mais', [
      ['ocupacao', 'Ocupação da agenda'], ['desempenho', 'Desempenho da equipe'],
      ['rank-clientes', 'Ranking de clientes'], ['rank-servicos', 'Ranking de serviços'],
      ['rank-pacotes', 'Ranking de pacotes'], ['rank-produtos', 'Ranking de produtos']]]
  ];
  main().innerHTML = `
    <div class="report-hero" aria-hidden="true">${[34, 48, 42, 62, 55, 74, 68, 88, 100]
      .map(h => `<span style="height:${h}%"></span>`).join('')}</div>
    <p class="muted" style="margin:2px 2px 10px">Dados inteligentes para ajudar na análise e crescimento do seu negócio.</p>
    ${groups.map(([title, items]) => `
    <h2 class="section-title report-group">${esc(title)}</h2>
    <div class="card-list">${items.map(([id, label]) => cardHtml({
      avatar: '▥', title: label + (id === 'desempenho' ? ' <span class="badge-breve">EM BREVE</span>' : ''),
      attrs: `data-report="${id}"` })).join('')}</div>`).join('')}`;
  document.querySelectorAll('[data-report]').forEach(el => el.onclick = () => {
    if (el.dataset.report === 'desempenho') {
      const s = openSheet(`<h2>Desempenho da equipe</h2>
        <p class="sheet-sub">Em breve ✨ — Funcionalidade em desenvolvimento. Estamos desenvolvendo melhorias e ela estará disponível em breve, agradecemos sua paciência.</p>
        <div class="sheet-actions"><button class="btn btn-gold" data-x="ok">Entendi</button></div>`);
      s.querySelector('[data-x=ok]').onclick = closeSheet;
      return;
    }
    runReport(el.dataset.report).catch(fail);
  });
};
function reportTable(title, headers, rows, numericCols) {
  const sheet = openSheet(`<h2>${esc(title)}</h2>
    ${rows.length ? `<div class="table-wrap"><table><thead><tr>${headers.map((h, i) =>
      `<th class="${(numericCols || []).includes(i) ? 'num' : ''}">${esc(h)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(r => `<tr>${r.map((c, i) =>
        `<td class="${(numericCols || []).includes(i) ? 'num' : ''}">${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
    : '<p class="muted">Sem dados para este relatório ainda.</p>'}
    <div class="sheet-actions"><button class="btn" data-x="close">Fechar</button>
    <button class="btn btn-gold" data-x="csv">Exportar CSV</button></div>`);
  sheet.querySelector('[data-x=close]').onclick = closeSheet;
  sheet.querySelector('[data-x=csv]').onclick = () => downloadCsv(title, headers, rows);
}
function downloadCsv(name, headers, rows) {
  const csv = [headers].concat(rows)
    .map(r => r.map(c => '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"').join(';')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
  a.download = name.toLowerCase().replace(/[^a-z0-9]+/gi, '-') + '.csv';
  a.click(); URL.revokeObjectURL(a.href);
}
/* ---------- peças visuais dos relatórios ---------- */
function repRange(kind) {
  const now = new Date(); const y = now.getFullYear(), m = now.getMonth();
  const iso = d => d.toISOString();
  if (kind === 'prev') return { from: iso(new Date(y, m - 1, 1)), to: iso(new Date(y, m, 0, 23, 59, 59)), label: fmtDate(new Date(y, m - 1, 1)) + ' - ' + fmtDate(new Date(y, m, 0)) };
  if (kind === '30d') { const f = new Date(now.getTime() - 29 * 86400000); return { from: iso(new Date(f.getFullYear(), f.getMonth(), f.getDate())), to: iso(now), label: fmtDate(f) + ' - ' + fmtDate(now) }; }
  if (kind === 'next30') { const t = new Date(now.getTime() + 30 * 86400000); return { from: iso(now), to: iso(t), label: fmtDate(now) + ' - ' + fmtDate(t) }; }
  return { from: iso(new Date(y, m, 1)), to: iso(new Date(y, m + 1, 0, 23, 59, 59)), label: fmtDate(new Date(y, m, 1)) + ' - ' + fmtDate(new Date(y, m + 1, 0)) };
}
function periodChips(id, cur) {
  return `<div class="period-chips">${[['month', 'Mês atual'], ['30d', 'Últimos 30 dias'], ['prev', 'Mês anterior']]
    .map(([k, l]) => `<button class="chip${k === cur ? ' on' : ''}" data-per="${k}">${l}</button>`).join('')}</div>`;
}
function sheetReport(id, title, periodLabel, body, withPeriod) {
  const sheet = openSheet(`<h2>${esc(title)}</h2>
    ${periodLabel ? `<p class="sheet-sub">${esc(periodLabel)}</p>` : ''}
    ${withPeriod ? periodChips(id, withPeriod) : ''}
    <div class="report-body">${body}</div>
    <div class="sheet-actions"><button class="btn btn-gold" data-x="close">Fechar</button></div>`);
  sheet.querySelector('[data-x=close]').onclick = closeSheet;
  sheet.querySelectorAll('[data-per]').forEach(b => b.onclick = () => runReport(id, b.dataset.per).catch(fail));
  return sheet;
}
const statCard = (label, value, cls) => `<div class="stat-card"><div class="stat-label">${esc(label)}</div><div class="stat-value ${cls || ''}">${esc(value)}</div></div>`;
const totalCard = v => `<div class="rep-total"><div class="stat-label">TOTAL</div><div class="rep-total-value">+ ${esc(money(v))}</div></div>`;
const repRow = (name, sub, value, green) => `<div class="rep-row"><div class="rep-row-main"><div class="rep-row-name">${esc(name)}</div>${sub ? `<div class="rep-row-sub">${esc(sub)}</div>` : ''}</div><div class="rep-row-value ${green ? 'green' : ''}">${esc(value)}</div></div>`;
const emptyRep = msg => `<div class="rep-empty"><div class="rep-empty-ico">▥</div><p class="muted">${esc(msg)}</p></div>`;
function donutSvg(segments, size) {
  const total = segments.reduce((s, x) => s + x.value, 0);
  const r = 15.9155, C = 2 * Math.PI * r;
  let acc = 0;
  const circles = total > 0 ? segments.filter(s => s.value > 0).map(s => {
    const frac = s.value / total, dash = frac * C, off = -acc * C; acc += frac;
    return `<circle r="${r}" cx="21" cy="21" fill="none" stroke="${s.color}" stroke-width="7" stroke-dasharray="${Math.max(dash - 1.2, 0.5)} ${C - Math.max(dash - 1.2, 0.5)}" stroke-dashoffset="${off}" transform="rotate(-90 21 21)"></circle>`;
  }).join('') : `<circle r="${r}" cx="21" cy="21" fill="none" stroke="#ddd" stroke-width="7"></circle>`;
  return `<svg class="donut" viewBox="0 0 42 42" width="${size || 190}" height="${size || 190}">${circles}</svg>`;
}
function donutBlock(segments, legendFmt) {
  const total = segments.reduce((s, x) => s + x.value, 0);
  return `<div class="donut-wrap">${donutSvg(segments)}
    <div class="donut-legend">${segments.map(s => `<div class="donut-leg-item"><span class="donut-sq" style="background:${s.color}"></span><span>${esc(s.label)}${legendFmt ? ' (' + s.count + ')' : ''}</span><b>${total > 0 ? (s.value / total * 100).toFixed(1).replace('.', ',') + '%' : '0%'}</b></div>`).join('')}</div></div>`;
}
async function salesInRange(from, to) {
  return q(sb.from('sales')
    .select('*, clients(name), sale_items(*), sale_payments(*)')
    .eq('unit_id', unitId()).is('deleted_at', null).neq('status', 'cancelled')
    .gte('opened_at', from).lte('opened_at', to).order('opened_at', { ascending: false }).limit(3000));
}
async function runReport(id, periodKey) {
  const u = unitId();
  const defPeriod = id.startsWith('vendas-') ? 'month' : (id === 'fin-mensal' ? '3m' : '30d');
  const per = periodKey || defPeriod;
  const range = per === '3m' ? null : repRange(per);
  /* ----- Clientes ----- */
  if (id === 'aniversariantes' || id === 'visao360' || id === 'ausentes' || id === 'devedores') {
    const clients = await q(sb.from('clients').select('*').eq('unit_id', u).is('deleted_at', null).order('name').limit(2000));
    if (id === 'aniversariantes') {
      const r = repRange('next30');
      const rows = clients.filter(c => c.birthday).map(c => {
        const b = new Date(c.birthday + 'T12:00:00');
        const next = new Date(new Date().getFullYear(), b.getMonth(), b.getDate());
        if (next < new Date(new Date().toDateString())) next.setFullYear(next.getFullYear() + 1);
        return { c, next };
      }).filter(x => x.next.getTime() - Date.now() <= 30 * 86400000 && x.next.getTime() - Date.now() >= -86400000)
        .sort((a, b) => a.next - b.next);
      return sheetReport(id, 'Clientes aniversariantes', r.label, rows.length
        ? rows.map(x => repRow(x.c.name, '', x.next.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' }))).join('')
        : emptyRep('Nenhuma aniversariante nos próximos 30 dias.'));
    }
    if (id === 'devedores') {
      const bal = await q(sb.from('client_balances').select('*').eq('unit_id', u));
      const rows = bal.filter(b => num(b.amount_due) > 0 || num(b.credit_balance) > 0);
      return sheetReport(id, 'Devedores e Credores', '', rows.length ? rows.map(b =>
        repRow(b.name, 'Comandas abertas: ' + b.open_sales, (num(b.amount_due) > 0 ? 'Deve ' + money(b.amount_due) : '') + (num(b.credit_balance) > 0 ? ' Crédito ' + money(b.credit_balance) : ''))).join('')
        : emptyRep('Ninguém devendo nem com crédito.'));
    }
    const sales = await q(sb.from('sales').select('client_id,opened_at,total_amount').eq('unit_id', u)
      .is('deleted_at', null).neq('status', 'cancelled').order('opened_at', { ascending: false }).limit(5000));
    const last = {}, spent = {};
    sales.forEach(s => { if (s.client_id) { if (!last[s.client_id]) last[s.client_id] = s.opened_at; spent[s.client_id] = (spent[s.client_id] || 0) + num(s.total_amount); } });
    if (id === 'ausentes') {
      const limit = Date.now() - 30 * 86400000;
      const rows = clients.filter(c => last[c.id] && new Date(last[c.id]).getTime() < limit)
        .map(c => ({ c, days: Math.floor((Date.now() - new Date(last[c.id]).getTime()) / 86400000) }))
        .sort((a, b) => a.days - b.days);
      return sheetReport(id, 'Ausentes | 30+ dias', 'Clientes com venda há mais de 30 dias', rows.length
        ? rows.map(x => repRow(x.c.name, x.c.phone || '', x.days + ' dias')).join('')
        : emptyRep('Nenhuma cliente ausente.'));
    }
    const bal = await q(sb.from('client_balances').select('*').eq('unit_id', u));
    const since30 = Date.now() - 30 * 86400000;
    const ativos = clients.filter(c => last[c.id] && new Date(last[c.id]).getTime() >= since30).length;
    const dev = bal.filter(b => num(b.amount_due) > 0), cred = bal.filter(b => num(b.credit_balance) > 0);
    const buyers = Object.keys(spent).length;
    const ticket = buyers ? Object.values(spent).reduce((a, b) => a + b, 0) / buyers : 0;
    return sheetReport(id, 'Visão 360° de clientes', '', `
      <div class="stat-grid">
        ${statCard('Total', clients.length)}
        ${statCard('Novos 30 D', clients.filter(c => Date.now() - new Date(c.created_at) < 30 * 86400000).length)}
        ${statCard('Ativos 30 D', ativos)}
        ${statCard('Ausentes 30 D', clients.length - ativos)}
        ${statCard('Devedores (' + dev.length + ')', money(dev.reduce((s, b) => s + num(b.amount_due), 0)))}
        ${statCard('Credores (' + cred.length + ')', money(cred.reduce((s, b) => s + num(b.credit_balance), 0)))}
      </div>
      <div class="rep-total"><div class="stat-label">TICKET MÉDIO GERAL</div><div class="rep-total-value dark">${money(ticket)}</div></div>`);
  }
  if (id === 'pacotes-abertos') {
    const rows = await q(sb.from('package_balance_summary').select('*').eq('unit_id', u).gt('remaining_credits', 0));
    const byPkg = {};
    rows.forEach(r => { const k = r.client_package_id || (r.client_id + '|' + r.name);
      byPkg[k] = byPkg[k] || { client: refName('clients', r.client_id), name: r.name, lines: [] };
      byPkg[k].lines.push(`${refName('services', r.service_id)} ${num(r.total_credits) - num(r.remaining_credits)}/${num(r.total_credits)}`); });
    const list = Object.values(byPkg);
    return sheetReport(id, 'Clientes com pacotes em aberto', '', list.length ? list.map(p =>
      `<div class="rep-row"><div class="rep-row-main"><div class="rep-row-name">${esc(p.client)}</div><div class="rep-row-sub">${esc(p.name)} · Contratado</div><div class="rep-row-sub">${p.lines.map(esc).join(' · ')}</div></div></div>`).join('')
      : emptyRep('Nenhum pacote em aberto.'));
  }
  /* ----- Financeiro ----- */
  if (id.startsWith('fin-')) {
    if (!canFinancials()) return toast('Sem permissão para relatórios financeiros.', true);
    const pays = await q(sb.from('sale_payments').select('*').eq('unit_id', u).eq('status', 'received').limit(5000));
    const entries = await q(sb.from('financial_entries').select('*').eq('unit_id', u).is('deleted_at', null).limit(3000));
    const inRange = (d, r) => d && new Date(d) >= new Date(r.from) && new Date(d) <= new Date(r.to);
    if (id === 'fin-mensal') {
      const months = {};
      pays.forEach(p => { if (!p.paid_at) return; const d = new Date(p.paid_at); const k = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
        months[k] = months[k] || { i: 0, o: 0 }; months[k].i += num(p.amount); });
      entries.filter(e => e.status === 'paid' && e.entry_type === 'expense').forEach(e => { const d = new Date(e.paid_at || e.created_at); const k = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
        months[k] = months[k] || { i: 0, o: 0 }; months[k].o += num(e.amount); });
      // financial_monthly_summary entra como conferência dos lançamentos manuais por mês
      const man = await q(sb.from('financial_monthly_summary').select('*').eq('unit_id', u));
      man.filter(r => r.entry_type === 'expense').forEach(r => { const d = new Date(r.month_start); const k = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
        if (months[k] && months[k].o === 0) months[k].o = num(r.total_amount); });
      const keys = Object.keys(months).sort().reverse().slice(0, 6);
      const totI = keys.reduce((s, k) => s + months[k].i, 0), totO = keys.reduce((s, k) => s + months[k].o, 0);
      const rows = keys.map(k => { const [yy, mm] = k.split('-');
        return [`${yy}/${new Date(yy, mm - 1, 1).toLocaleDateString('pt-BR', { month: 'short' })}`, money(months[k].i), money(months[k].o), money(months[k].i - months[k].o)]; });
      rows.push(['TOTAL', money(totI), money(totO), '+ ' + money(totI - totO)]);
      return reportTable('Financeiro por resultados mensais', ['ANO/MÊS', 'ENTRADAS', 'SAÍDAS', 'RESULTADO'], rows, [1, 2, 3]);
    }
    const entradas = pays.filter(p => inRange(p.paid_at, range)).reduce((s, p) => s + num(p.amount), 0);
    const saidasList = entries.filter(e => e.entry_type === 'expense' && e.status === 'paid' && inRange(e.paid_at || e.created_at, range));
    const saidas = saidasList.reduce((s, e) => s + num(e.amount), 0);
    if (id === 'fin-sintetico') {
      const segs = [{ label: 'ENTRADAS', value: entradas, color: '#2fa84f' }, { label: 'SAÍDAS', value: saidas, color: '#d9534f' }];
      return sheetReport(id, 'Financeiro sintético', range.label, `
        <div class="rep-total"><div class="stat-label">RESULTADO</div><div class="rep-total-value">+ ${money(entradas - saidas)}</div>
        <div class="rep-lines"><div><span>ENTRADAS</span><b class="green">${money(entradas)}</b></div><div><span>SAÍDAS</span><b class="red">${money(saidas)}</b></div></div></div>
        ${donutBlock(segs)}`, per);
    }
    if (id === 'fin-formas') {
      const by = {};
      pays.filter(p => inRange(p.paid_at, range)).forEach(p => { by[p.payment_method_name] = (by[p.payment_method_name] || 0) + num(p.amount); });
      const rows = Object.entries(by).sort((a, b) => b[1] - a[1]);
      return sheetReport(id, 'Financeiro por formas de pagamento', range.label,
        `<div class="rep-total"><div class="stat-label">ENTRADAS</div><div class="rep-total-value">+ ${money(entradas)}</div></div>` +
        (rows.length ? rows.map(([k, v]) => repRow(k, '', money(v))).join('') : emptyRep('Nenhuma entrada encontrada para o período.')), per);
    }
    if (id === 'fin-despesas') {
      const by = {};
      saidasList.forEach(e => { const k = e.category_name || e.description || 'Outros'; by[k] = (by[k] || 0) + num(e.amount); });
      const rows = Object.entries(by).sort((a, b) => b[1] - a[1]);
      return sheetReport(id, 'Análise de despesas', range.label, rows.length
        ? rows.map(([k, v]) => repRow(k, '', money(v))).join('') : emptyRep('Nenhuma despesa encontrada para o período.'), per);
    }
    if (id === 'fin-comissoes') {
      const rows = await q(sb.from('commission_summary').select('*').eq('unit_id', u).order('month_start', { ascending: false }));
      const by = {};
      rows.forEach(r => { const k = refName('professionals', r.professional_id); by[k] = (by[k] || 0) + num(r.commission_total); });
      const list = Object.entries(by).sort((a, b) => b[1] - a[1]);
      const tot = list.reduce((s, x) => s + x[1], 0);
      return sheetReport(id, 'Comissões por profissional', 'Todos os meses lançados', totalCard(tot) +
        (list.length ? list.map(([k, v]) => repRow(k, '', money(v), true)).join('') : emptyRep('Nenhuma comissão lançada.')));
    }
    if (id === 'fin-previsao') {
      const appts = await q(sb.from('appointments').select('service_id,status').eq('unit_id', u)
        .is('deleted_at', null).eq('status', 'scheduled').gte('starts_at', range.from).lte('starts_at', range.to).limit(3000));
      const price = sid => { const s = (S.ref.services || []).find(x => x.id === sid); return s ? num(s.price) : 0; };
      const tot = appts.reduce((s, a) => s + price(a.service_id), 0);
      return sheetReport(id, 'Previsão de faturamento', range.label, `
        <p class="muted">Previsão de faturamento com base nos agendamentos para o período.</p>
        ${totalCard(tot)}
        <p class="sheet-sub">Cálculo de previsão de ganhos com base nos serviços de ${appts.length} agendamentos marcados para o período.</p>
        <div class="rep-note">Este relatório é uma previsão, sendo assim pode não refletir para o período o mesmo valor de vendas e financeiro.</div>`, per);
    }
  }
  /* ----- Vendas ----- */
  if (id.startsWith('vendas-') || id === 'estoque-patrimonio') {
    if (id === 'estoque-patrimonio') {
      const rows = await q(sb.from('stock_position').select('*').eq('unit_id', u).order('name'));
      const val = r => Math.max(num(r.stock_quantity), 0) * num(r.sale_price);
      const tot = rows.reduce((s, r) => s + val(r), 0);
      const list = rows.filter(r => val(r) > 0).sort((a, b) => val(b) - val(a));
      return sheetReport(id, 'Patrimônio em estoque de produtos', 'Posição em ' + fmtDate(new Date()), totalCard(tot) +
        list.map(r => repRow(r.name, `${num(r.stock_quantity)} × ${money(r.sale_price)}`, money(val(r)), true)).join(''));
    }
    const sales = await salesInRange(range.from, range.to);
    const items = []; sales.forEach(s => (s.sale_items || []).forEach(i => items.push({ ...i, sale_id: s.id })));
    if (id === 'vendas-descontos') {
      const withD = sales.filter(s => num(s.discount_amount) > 0);
      const sub = sales.reduce((s, x) => s + num(x.subtotal_amount), 0);
      const desc = sales.reduce((s, x) => s + num(x.discount_amount), 0);
      const fin = sales.reduce((s, x) => s + num(x.total_amount), 0);
      return sheetReport(id, 'Análise de descontos', range.label, `
        <div class="rep-summary">
          ${repRow('VENDAS NO PERÍODO', '', sales.length)}
          ${repRow('VENDAS COM DESCONTO', '', withD.length + (sales.length ? ' (' + (withD.length / sales.length * 100).toFixed(2).replace('.', ',') + '%)' : ''))}
          ${repRow('VALOR TOTAL', '', money(sub))}
          <div class="rep-row"><div class="rep-row-main"><div class="rep-row-name red">VALOR DESCONTOS</div></div><div class="rep-row-value red">- ${money(desc)}${sub ? ' (' + (desc / sub * 100).toFixed(2).replace('.', ',') + '%)' : ''}</div></div>
          ${repRow('VALOR FINAL', '', '+ ' + money(fin))}
        </div>`, per);
    }
    if (id === 'vendas-categoria') {
      const groups = { 'SERVIÇOS': {}, 'PRODUTOS': {}, 'PACOTES': {} };
      const catName = (listName, catId) => refName(listName, catId) === '—' ? 'Outros' : refName(listName, catId);
      items.forEach(i => {
        if (i.item_type === 'service') { const s = (S.ref.services || []).find(x => x.id === i.service_id) || (S.ref.services || []).find(x => x.name === i.description);
          const k = s ? catName('serviceCategories', s.category_id) : 'Outros'; groups['SERVIÇOS'][k] = (groups['SERVIÇOS'][k] || 0) + num(i.line_total); }
        else if (i.item_type === 'product') { const p = (S.ref.products || []).find(x => x.id === i.product_id) || (S.ref.products || []).find(x => x.name === i.description);
          const k = p ? catName('productCategories', p.category_id) : 'Outros'; groups['PRODUTOS'][k] = (groups['PRODUTOS'][k] || 0) + num(i.line_total); }
        else if (i.item_type === 'package' || i.item_type === 'package_credit') { groups['PACOTES'][i.description] = (groups['PACOTES'][i.description] || 0) + num(i.line_total); }
      });
      const body = Object.entries(groups).map(([g, map]) => {
        const tot = Object.values(map).reduce((a, b) => a + b, 0);
        if (!tot) return '';
        return `<div class="rep-group-head"><span>${g}</span><b>${money(tot)}</b></div>` +
          Object.entries(map).sort((a, b) => b[1] - a[1]).map(([k, v]) =>
            `<div class="rep-row"><div class="rep-row-main"><div class="rep-row-name">${esc(k)}</div><div class="rep-row-sub">${(v / tot * 100).toFixed(2).replace('.', ',')}%</div></div><div class="rep-row-value">${money(v)}</div></div>`).join('');
      }).join('');
      return sheetReport(id, 'Vendas por categoria', range.label, body || emptyRep('Sem vendas no período.'), per);
    }
    const typeFilter = { 'vendas-servico': 'service', 'vendas-produto': 'product', 'vendas-pacote': 'package' }[id];
    const by = {};
    items.forEach(i => {
      let k;
      if (id === 'vendas-profissional') k = refName('professionals', i.professional_id);
      else { if (i.item_type !== typeFilter) return; k = i.description; }
      by[k] = by[k] || { n: new Set(), v: 0 }; by[k].n.add(i.sale_id); by[k].v += num(i.line_total);
    });
    const list = Object.entries(by).sort((a, b) => b[1].v - a[1].v);
    const tot = list.reduce((s, x) => s + x[1].v, 0);
    const titles = { 'vendas-profissional': 'Vendas por profissional', 'vendas-servico': 'Vendas por serviço', 'vendas-pacote': 'Vendas por pacote', 'vendas-produto': 'Vendas por produto' };
    return sheetReport(id, titles[id], range.label, totalCard(tot) +
      (list.length ? list.map(([k, v]) => repRow(k, 'Participou em ' + v.n.size, money(v.v), v.v > 0)).join('') : emptyRep('Sem vendas no período.')), per);
  }
  /* ----- Mais ----- */
  if (id === 'ocupacao') {
    const appts = await q(sb.from('appointments').select('starts_at').eq('unit_id', u)
      .is('deleted_at', null).neq('status', 'cancelled').gte('starts_at', range.from).lte('starts_at', range.to).limit(5000));
    const days = ['seg.', 'ter.', 'qua.', 'qui.', 'sex.', 'sáb.', 'dom.'];
    const hours = []; for (let h = 8; h <= 20; h++) hours.push(h);
    const grid = {}; let max = 0;
    const wdCount = {}, hrCount = {}, combo = {};
    appts.forEach(a => { const d = new Date(a.starts_at); const wd = (d.getDay() + 6) % 7, hr = d.getHours();
      const k = wd + '-' + hr; grid[k] = (grid[k] || 0) + 1; if (grid[k] > max) max = grid[k];
      wdCount[wd] = (wdCount[wd] || 0) + 1; hrCount[hr] = (hrCount[hr] || 0) + 1; combo[k] = grid[k]; });
    const cell = (wd, hr) => { const v = grid[wd + '-' + hr] || 0; const lvl = v === 0 ? 0 : Math.max(1, Math.round(v / Math.max(max, 1) * 5));
      return `<td class="hm hm${lvl}">${v || ''}</td>`; };
    const heat = `<div class="table-wrap"><table class="heatmap"><thead><tr><th></th>${hours.map(h => `<th>${h}h</th>`).join('')}</tr></thead>
      <tbody>${days.map((d, wd) => `<tr><th>${d}</th>${hours.map(h => cell(wd, h)).join('')}</tr>`).join('')}</tbody></table></div>
      <div class="hm-legend">0 ${[0, 1, 2, 3, 4, 5].map(l => `<span class="hm hm${l} hm-sq"></span>`).join('')} ${max}</div>`;
    const top = obj => Object.entries(obj).sort((a, b) => b[1] - a[1])[0];
    const low = obj => Object.entries(obj).sort((a, b) => a[1] - b[1])[0];
    const tw = top(wdCount), th = top(hrCount), tc = top(combo), lw = low(wdCount), lh = low(hrCount), lc = low(combo);
    const comboLabel = k => { const [wd, hr] = k.split('-'); return days[Number(wd)] + ' ' + String(hr).padStart(2, '0') + ':00 - ' + String(Number(hr) + 1).padStart(2, '0') + ':00'; };
    const summary = `<div class="rep-summary">
      ${repRow('TOTAL', '', appts.length)}
      ${tw ? repRow('Dia mais cheio', '', days[tw[0]] + ' (' + tw[1] + ')') : ''}
      ${th ? repRow('Horário mais cheio', '', String(th[0]).padStart(2, '0') + ':00 - ' + String(Number(th[0]) + 1).padStart(2, '0') + ':00 (' + th[1] + ')') : ''}
      ${tc ? repRow('Dia e horário mais cheios', '', comboLabel(tc[0]) + ' (' + tc[1] + ')') : ''}
      ${lw ? repRow('Dia menos cheio', '', days[lw[0]] + ' (' + lw[1] + ')') : ''}
      ${lh ? repRow('Horário menos cheio', '', String(lh[0]).padStart(2, '0') + ':00 - ' + String(Number(lh[0]) + 1).padStart(2, '0') + ':00 (' + lh[1] + ')') : ''}
      ${lc ? repRow('Dia e horário menos cheios', '', comboLabel(lc[0]) + ' (' + lc[1] + ')') : ''}</div>`;
    return sheetReport(id, 'Ocupação da agenda', range.label, `<p class="muted">Ocupação da agenda por dia da semana e horário para o período.</p>` + heat + summary, per);
  }
  if (id.startsWith('rank-')) {
    const sales = await salesInRange(range.from, range.to);
    if (id === 'rank-clientes') {
      const by = {};
      sales.forEach(s => { const k = (s.clients && s.clients.name) || '—'; by[k] = by[k] || { n: 0, v: 0, phone: '' }; by[k].n += 1; by[k].v += num(s.total_amount); });
      const list = Object.entries(by).sort((a, b) => b[1].v - a[1].v).slice(0, 10);
      return sheetReport(id, 'Top 10 clientes', range.label, list.length ? list.map(([k, v], i) =>
        `<div class="rep-row"><div class="rank-pos">${i + 1}º</div><div class="rep-row-main"><div class="rep-row-name">${esc(k)}</div><div class="rep-row-sub">Frequência ${v.n}x</div></div><div class="rep-row-value">Total de ${money(v.v)}</div></div>`).join('')
        : emptyRep('Sem vendas no período.'), per);
    }
    const typeFilter = { 'rank-servicos': 'service', 'rank-pacotes': 'package', 'rank-produtos': 'product' }[id];
    const by = {};
    sales.forEach(s => (s.sale_items || []).forEach(i => { if (i.item_type !== typeFilter) return;
      by[i.description] = (by[i.description] || 0) + num(i.quantity || 1); }));
    const list = Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 10);
    const segs = list.map(([k, v], i) => ({ label: k, value: v, count: v, color: REPORT_PALETTE[i % REPORT_PALETTE.length] }));
    const titles = { 'rank-servicos': 'Top 10 serviços', 'rank-pacotes': 'Top 10 pacotes', 'rank-produtos': 'Top 10 produtos' };
    return sheetReport(id, titles[id], range.label, list.length ? donutBlock(segs, true) : emptyRep('Sem vendas no período.'), per);
  }
}

/* ================= Anamneses ================= */
SCREENS.anamneses = async function () {
  loading();
  const clients = await q(sb.from('clients').select('*').eq('unit_id', unitId())
    .is('deleted_at', null).order('name').limit(2000));
  const withSheet = clients.filter(c => c.anamnesis || c.allergies);
  listScreen({
    searchPlaceholder: 'Buscar cliente',
    addLabel: canOperate() ? 'Adicionar' : null,
    emptyTitle: 'Nenhuma ficha de anamnese',
    emptyText: 'Toque em + Adicionar para preencher a ficha de uma cliente.',
    cardsHtml: term => {
      const rows = withSheet.filter(c => !term || c.name.toLowerCase().includes(term));
      return rows.length ? `<div class="card-list">${rows.map(c => cardHtml({
        avatar: initials(c.name), title: c.name,
        sub: (c.anamnesis || c.allergies || '').slice(0, 80),
        attrs: `data-anamnese="${c.id}"` })).join('')}</div>` : '';
    },
    onAdd: () => {
      const sheet = openSheet(`<h2>Nova anamnese</h2>
        ${fieldHtml({ key: 'client_id', label: 'Cliente', type: 'select', required: true,
          options: clients.map(c => [c.id, c.name]) })}
        <div class="sheet-actions"><button class="btn" data-x="cancel">Cancelar</button>
        <button class="btn btn-gold" data-x="go">Preencher ficha</button></div>`);
      sheet.querySelector('[data-x=cancel]').onclick = closeSheet;
      sheet.querySelector('[data-x=go]').onclick = () => {
        const c = clients.find(x => x.id === sheet.querySelector('[name=client_id]').value);
        if (c) clientEditor(c);
      };
    },
    onSearch: body => body.querySelectorAll('[data-anamnese]').forEach(el => el.onclick = () => {
      const c = clients.find(x => x.id === el.dataset.anamnese);
      openSheet(`<h2>Anamnese — ${esc(c.name)}</h2>
        <div class="kv"><span>Ficha</span><strong>${esc(c.anamnesis || 'Não preenchida')}</strong></div>
        <div class="kv"><span>Alergias</span><strong>${esc(c.allergies || '—')}</strong></div>
        <div class="kv"><span>Preferências</span><strong>${esc(c.preferences || '—')}</strong></div>
        <div class="sheet-actions"><button class="btn" onclick="document.querySelector('#sheetRoot').innerHTML=''">Fechar</button>
        ${canOperate() ? '<button class="btn btn-gold" id="anamneseEdit2">Alterar</button>' : ''}</div>`);
      const btn = $('#anamneseEdit2');
      if (btn) btn.onclick = () => clientEditor(c);
    })
  });
};

/* ================= Galeria =================
 * O schema atual não tem tabela própria de galeria; as fotos ficam como
 * URLs em unit_settings.branding.gallery (somente admin grava). Upload de
 * arquivo para o Storage é pendência registrada no README. */
SCREENS.galeria = async function () {
  loading(); await loadRefs();
  const branding = (S.ref.settings && S.ref.settings.branding) || {};
  const photos = Array.isArray(branding.gallery) ? branding.gallery : [];
  main().innerHTML = `
    ${photos.length ? `<div class="gallery-grid">${photos.map((p, i) => `
      <figure><img src="${esc(p.url)}" alt="${esc(p.caption || 'Foto do salão')}" loading="lazy">
      <figcaption>${esc(p.caption || '')}${isAdmin() ? ` · <button class="remove-btn" data-del-photo="${i}">Remover</button>` : ''}</figcaption></figure>`).join('')}</div>`
    : '<div class="empty"><strong>Nenhuma foto na galeria</strong>Adicione fotos dos trabalhos do salão.</div>'}
    ${isAdmin() ? '<button class="btn btn-green fab-add" id="photoAdd">+ Adicionar</button>' : ''}`;
  const saveGallery = async list => {
    const settings = S.ref.settings || { unit_id: unitId() };
    const next = Object.assign({}, settings.branding || {}, { gallery: list });
    await q(sb.from('unit_settings').upsert(
      Object.assign({}, settings, { unit_id: unitId(), branding: next })));
    await loadRefs(); SCREENS.galeria();
  };
  if ($('#photoAdd')) $('#photoAdd').onclick = () => formSheet({
    title: 'Adicionar foto', submitLabel: 'Adicionar',
    fields: [
      { key: 'url', label: 'Endereço (URL) da foto', required: true, placeholder: 'https://…' },
      { key: 'caption', label: 'Legenda' }
    ],
    onSubmit: async v => { await saveGallery(photos.concat([v])); toast('Foto adicionada.'); }
  });
  document.querySelectorAll('[data-del-photo]').forEach(b => b.onclick = () =>
    confirmSheet('Remover foto', 'Remover esta foto da galeria?', 'Remover',
      () => saveGallery(photos.filter((_, i) => i !== Number(b.dataset.delPhoto))), true));
};

/* ================= Profissionais / usuários ================= */
SCREENS.profissionais = async function () {
  loading(); await loadRefs();
  const memberships = isAdmin()
    ? await q(sb.from('unit_memberships').select('*, profiles(display_name,email)')
        .eq('unit_id', unitId())).catch(() => [])
    : [];
  const byProfessional = {};
  memberships.forEach(m => { if (m.professional_id) byProfessional[m.professional_id] = m; });
  catalogScreen({
    table: 'professionals', rows: S.ref.professionals, searchPlaceholder: 'Buscar profissional',
    addLabel: 'Adicionar', emptyTitle: 'Nenhuma profissional cadastrada',
    canEdit: isAdmin() || (S.membership && S.membership.can_manage_catalog),
    card: p => ({ avatar: initials(p.name), title: p.name,
      sub: [p.phone, p.email].filter(Boolean).join(' · '),
      chip: (byProfessional[p.id] && byProfessional[p.id].role === 'admin'
              ? '<span class="chip gold">Administrador</span>' : '') +
            (p.active ? '' : '<span class="chip bad">Inativa</span>') +
            (p.commission_policy === 'none' ? '<span class="chip">Assalariada</span>'
              : p.commission_policy === 'gel_50' ? '<span class="chip gold">50% gel</span>' : '') }),
    fields: [
      { key: 'name', label: 'Nome', required: true },
      { key: 'phone', label: 'Telefone', type: 'tel' },
      { key: 'email', label: 'E-mail (login)', type: 'email' },
      { key: 'role_title', label: 'Função' },
      { key: 'color', label: 'Cor na agenda', type: 'color' },
      { key: 'commission_policy', label: 'Regra de comissão', type: 'select', options: [
        ['none', 'Assalariada — sem percentual'],
        ['gel_50', '50% somente em serviços de gel'],
        ['custom', 'Percentual personalizado']] },
      { key: 'default_commission_rate', label: 'Comissão serviços % (personalizada)', type: 'number' },
      { key: 'online_bookable', label: 'Aparece no agendamento online', type: 'check', default: true },
      { key: 'active', label: 'Ativa', type: 'check', default: true },
      { key: 'notes', label: 'Observação', type: 'textarea' }
    ],
    payload: v => { const o = Object.assign({}, v);
      if (o.commission_policy === 'none') o.default_commission_rate = 0; return o; },
    extraActions: p => [
      { label: 'Permissões', icon: '⚿', fn: () => permissionsEditor(p, byProfessional[p.id]) },
      { label: 'Horários', icon: '◷', fn: () => schedulesEditor(p) }
    ]
  });
};
function permissionsEditor(p, membership) {
  if (!isAdmin()) return toast('Somente o administrador altera permissões.', true);
  if (!membership) {
    return openSheet(`<h2>Permissões — ${esc(p.name)}</h2>
      <div class="notice">Esta profissional ainda não tem login vinculado.
      O usuário é criado pela administração (convite por e-mail) e, no primeiro acesso,
      a própria pessoa cria a senha. Depois disso, as permissões aparecem aqui.</div>
      <div class="sheet-actions"><button class="btn btn-gold" onclick="document.querySelector('#sheetRoot').innerHTML=''">Entendi</button></div>`);
  }
  const perms = membership.permissions || {};
  const modules = ['vendas', 'agenda', 'clientes', 'relatorios', 'financeiro', 'comissoes',
    'servicos', 'pacotes', 'produtos', 'fornecedores', 'profissionais', 'configuracoes'];
  formSheet({
    title: 'Permissões — ' + p.name,
    sub: membership.role === 'admin'
      ? 'Administrador tem acesso a tudo; as permissões abaixo valem para os demais papéis.'
      : 'Ajuste o papel e os acessos desta usuária.',
    submitLabel: 'Salvar permissões',
    fields: [
      { key: 'role', label: 'Papel', type: 'select', options: Object.entries(ROLE_LABEL) },
      { key: 'can_view_financials', label: 'Ver financeiro', type: 'check' },
      { key: 'can_manage_financials', label: 'Gerenciar financeiro', type: 'check' },
      { key: 'can_manage_stock', label: 'Gerenciar estoque/produtos', type: 'check' },
      { key: 'can_manage_catalog', label: 'Gerenciar serviços/pacotes/profissionais', type: 'check' },
      { key: 'can_manage_users', label: 'Gerenciar usuários', type: 'check' },
      ...modules.map(m => ({ key: 'perm_' + m, label: 'Acesso: ' + m, type: 'check',
        default: perms[m] !== false }))
    ],
    values: Object.assign({}, membership,
      Object.fromEntries(modules.map(m => ['perm_' + m, perms[m] !== false]))),
    onSubmit: async v => {
      const permissions = {};
      modules.forEach(m => { permissions[m] = !!v['perm_' + m]; delete v['perm_' + m]; });
      await q(sb.from('unit_memberships').update(Object.assign(v, { permissions }))
        .eq('unit_id', unitId()).eq('user_id', membership.user_id));
      toast('Permissões salvas.');
    }
  });
}
async function schedulesEditor(p) {
  const sheet = openSheet(`<h2>Horários — ${esc(p.name)}</h2><p class="sheet-sub">Carregando…</p>`);
  try {
    const rows = await q(sb.from('professional_schedules').select('*')
      .eq('unit_id', unitId()).eq('professional_id', p.id).order('weekday'));
    const byDay = {}; rows.forEach(r => { byDay[r.weekday] = r; });
    sheet.innerHTML = `<div class="sheet-grip"></div><h2>Horários — ${esc(p.name)}</h2>
      <form id="schedForm">${WEEKDAYS.map((label, d) => {
        const r = byDay[d];
        return `<div class="dyn-row"><div class="dyn-head"><strong>${label}</strong></div>
          <label class="check"><input type="checkbox" name="on_${d}" ${r && r.active ? 'checked' : ''}> Trabalha neste dia</label>
          <div class="field-row">
            ${fieldHtml({ key: 'start_' + d, label: 'Início', type: 'time' }, r ? r.starts_at.slice(0, 5) : '09:00')}
            ${fieldHtml({ key: 'end_' + d, label: 'Fim', type: 'time' }, r ? r.ends_at.slice(0, 5) : '18:00')}
          </div></div>`;
      }).join('')}
      <div class="sheet-actions"><button type="button" class="btn" data-x="cancel">Cancelar</button>
      <button type="submit" class="btn btn-gold">Salvar horários</button></div></form>`;
    const form = sheet.querySelector('#schedForm');
    form.querySelector('[data-x=cancel]').onclick = closeSheet;
    form.addEventListener('submit', async ev => {
      ev.preventDefault();
      const btn = form.querySelector('[type=submit]'); btn.disabled = true;
      try {
        await q(sb.from('professional_schedules').delete()
          .eq('unit_id', unitId()).eq('professional_id', p.id));
        const inserts = WEEKDAYS.map((_, d) => form.elements['on_' + d].checked ? {
          unit_id: unitId(), professional_id: p.id, weekday: d,
          starts_at: form.elements['start_' + d].value || '09:00',
          ends_at: form.elements['end_' + d].value || '18:00', active: true } : null)
          .filter(Boolean);
        if (inserts.length) await q(sb.from('professional_schedules').insert(inserts));
        closeSheet(); toast('Horários salvos.');
      } catch (e) { fail(e); btn.disabled = false; }
    });
  } catch (e) { fail(e); }
}

/* ================= Negócio ================= */
SCREENS.negocio = async function () {
  loading(); await loadRefs();
  const u = S.unit, addr = u.address || {}, st = S.ref.settings || {};
  main().innerHTML = `
    <div class="card"><div class="card-row">
      <div class="avatar"><img src="assets/logo-natalia-rodrigues.webp" alt="Logomarca do salão"></div>
      <div class="card-main"><div class="card-title">${esc(u.name)}</div>
      <div class="card-sub">${esc([u.phone, u.email].filter(Boolean).join(' · '))}</div></div>
    </div></div>
    <div class="kv"><span>Endereço</span><strong>${esc(addr.text || '—')}</strong></div>
    <div class="kv"><span>Cidade/UF</span><strong>${esc([addr.city, addr.state].filter(Boolean).join('/') || '—')}</strong></div>
    <div class="kv"><span>Instagram/site</span><strong>${esc(addr.instagram || addr.site || '—')}</strong></div>
    <div class="kv"><span>Horário</span><strong>${st.opens_at ? st.opens_at.slice(0, 5) + '–' + (st.closes_at || '').slice(0, 5) : '—'}</strong></div>
    <div class="kv"><span>Agendamento online</span><strong>${st.online_booking_enabled ? 'Ativado' : 'Desativado'}</strong></div>
    ${isAdmin() ? '<button class="btn btn-gold fab-add" id="unitEdit">Alterar dados do negócio</button>' : ''}`;
  if ($('#unitEdit')) $('#unitEdit').onclick = () => formSheet({
    title: 'Dados do negócio', submitLabel: 'Salvar',
    fields: [
      { key: 'name', label: 'Nome', required: true },
      { key: 'phone', label: 'Telefone/WhatsApp', type: 'tel' },
      { key: 'whatsapp', label: 'WhatsApp', type: 'tel' },
      { key: 'email', label: 'E-mail', type: 'email' },
      { key: 'document', label: 'CNPJ/CPF' },
      { key: 'address_text', label: 'Endereço completo' },
      { key: 'city', label: 'Cidade' }, { key: 'state', label: 'UF' },
      { key: 'zip', label: 'CEP' }, { key: 'instagram', label: 'Instagram/site' },
      { key: 'description', label: 'Descrição', type: 'textarea' }
    ],
    values: Object.assign({}, u, { document: addr.document || '', address_text: addr.text || '',
      city: addr.city || '', state: addr.state || '', zip: addr.zip || '',
      instagram: addr.instagram || '', description: addr.description || '' }),
    onSubmit: async v => {
      const address = { text: v.address_text, city: v.city, state: v.state, zip: v.zip,
        instagram: v.instagram, document: v.document, description: v.description };
      const updated = await q(sb.from('units').update({
        name: v.name, phone: v.phone, whatsapp: v.whatsapp, email: v.email, address })
        .eq('id', unitId()).select().single());
      S.unit = updated; renderNav(); toast('Dados do negócio salvos.'); SCREENS.negocio();
    }
  });
};

/* ================= Configurações ================= */
SCREENS.configuracoes = async function () {
  const items = [
    ['conta', 'Conta e acesso', 'Seu perfil e senha'],
    ['cfg-agenda', 'Agenda', 'Horários, intervalo e agendamento online'],
    ['cfg-vendas', 'Vendas', 'Formas de pagamento, desconto e recibo'],
    ['cfg-financeiro', 'Financeiro', 'Categorias e contas'],
    ['notificacoes', 'Notificações', 'Modelos de mensagem e lembretes'],
    ['integracoes', 'Integrações', 'Banco de dados e link público'],
    ['exportacao', 'Exportação', 'Clientes e financeiro em CSV']
  ];
  main().innerHTML = `<div class="card-list">${items.map(([id, label, sub]) => cardHtml({
    avatar: '⚙', title: label, sub, attrs: `data-cfg="${id}"` })).join('')}</div>`;
  document.querySelectorAll('[data-cfg]').forEach(el => el.onclick = () =>
    configSection(el.dataset.cfg).catch(fail));
};
async function configSection(id) {
  if (id === 'conta') {
    return formSheet({
      title: 'Conta e acesso', submitLabel: 'Salvar',
      sub: 'Login: ' + ((S.user && S.user.email) || '') + ' · Papel: ' + (ROLE_LABEL[S.membership.role] || ''),
      fields: [
        { key: 'display_name', label: 'Nome', required: true },
        { key: 'phone', label: 'Telefone', type: 'tel' },
        { key: 'new_password', label: 'Nova senha (deixe vazio para manter)', type: 'password' }
      ],
      values: S.profile || {},
      onSubmit: async v => {
        await q(sb.from('profiles').update({ display_name: v.display_name, phone: v.phone })
          .eq('id', S.user.id));
        if (v.new_password) {
          if (v.new_password.length < 8) throw new Error('A senha precisa ter pelo menos 8 caracteres.');
          const { error } = await sb.auth.updateUser({ password: v.new_password });
          if (error) throw error;
        }
        S.profile = Object.assign({}, S.profile, v); renderNav(); toast('Conta atualizada.');
      }
    });
  }
  if (id === 'cfg-agenda') {
    if (!isAdmin()) return toast('Somente o administrador altera as configurações da agenda.', true);
    const st = S.ref.settings || {};
    return formSheet({
      title: 'Configurações da agenda', submitLabel: 'Salvar',
      fields: [
        { key: 'opens_at', label: 'Abre às', type: 'time' },
        { key: 'closes_at', label: 'Fecha às', type: 'time' },
        { key: 'slot_interval_minutes', label: 'Intervalo da grade (minutos)', type: 'number' },
        { key: 'online_booking_enabled', label: 'Agendamento online ativado', type: 'check' },
        { key: 'online_booking_min_notice_hours', label: 'Antecedência mínima (horas)', type: 'number' },
        { key: 'online_booking_max_days', label: 'Antecedência máxima (dias)', type: 'number' },
        { key: 'confirmation_template', label: 'Modelo de confirmação', type: 'textarea' }
      ],
      values: Object.assign({}, st, {
        opens_at: st.opens_at ? st.opens_at.slice(0, 5) : '08:00',
        closes_at: st.closes_at ? st.closes_at.slice(0, 5) : '19:00' }),
      onSubmit: async v => {
        await q(sb.from('unit_settings').upsert(Object.assign({}, st, v, { unit_id: unitId() })));
        await loadRefs(); toast('Configurações da agenda salvas.');
      }
    });
  }
  if (id === 'cfg-vendas') {
    const sheet = openSheet(`<h2>Vendas</h2><p class="sheet-sub">Formas de pagamento da unidade.</p>
      <div class="card-list">${S.ref.paymentMethods.map(m => cardHtml({
        avatar: '$', title: m.name, sub: m.method_type, attrs: `data-pm="${m.id}"` })).join('')
        || '<p class="muted">Nenhuma forma cadastrada.</p>'}</div>
      ${isAdmin() || canFinancials() ? '<button class="btn btn-green fab-add" id="pmAdd">+ Adicionar</button>' : ''}`);
    const editor = m => formSheet({
      title: m ? 'Alterar forma de pagamento' : 'Nova forma de pagamento', submitLabel: 'Salvar',
      fields: [
        { key: 'name', label: 'Nome', required: true },
        { key: 'method_type', label: 'Tipo', type: 'select', options: [
          ['pix', 'Pix'], ['cash', 'Dinheiro'], ['credit_card', 'Cartão de crédito'],
          ['debit_card', 'Cartão de débito'], ['transfer', 'Transferência'],
          ['boleto', 'Boleto'], ['voucher', 'Voucher'], ['other', 'Outro']] },
        { key: 'fee_percent', label: 'Taxa %', type: 'number' },
        { key: 'settlement_days', label: 'Prazo de recebimento (dias)', type: 'number' },
        { key: 'active', label: 'Ativa', type: 'check', default: true }
      ],
      values: m || { method_type: 'pix', active: true },
      onSubmit: async v => {
        if (m) await q(sb.from('payment_methods').update(v).eq('id', m.id).eq('unit_id', unitId()));
        else await saveRow('payment_methods', v);
        await loadRefs(); toast('Forma de pagamento salva.'); configSection('cfg-vendas');
      }
    });
    sheet.querySelectorAll('[data-pm]').forEach(el => el.onclick = () =>
      editor(S.ref.paymentMethods.find(m => m.id === el.dataset.pm)));
    const add = sheet.querySelector('#pmAdd');
    if (add) add.onclick = () => editor(null);
    return;
  }
  if (id === 'cfg-financeiro') {
    const [categories, accounts] = await Promise.all([
      q(sb.from('financial_categories').select('*').eq('unit_id', unitId()).order('name')),
      q(sb.from('financial_accounts').select('*').eq('unit_id', unitId()).order('name'))
    ]);
    const sheet = openSheet(`<h2>Financeiro</h2>
      <h3 class="section-title">Categorias</h3>
      <div class="card-list">${categories.map(c => cardHtml({ avatar: '▤', title: c.name,
        sub: c.entry_type === 'income' ? 'Receita' : 'Despesa' })).join('') || '<p class="muted">Nenhuma categoria.</p>'}</div>
      <button class="btn btn-sm" id="catAdd" style="margin-top:10px">+ Categoria</button>
      <h3 class="section-title">Contas</h3>
      <div class="card-list">${accounts.map(a => cardHtml({ avatar: '$', title: a.name,
        sub: a.account_type, value: money(a.opening_balance) })).join('') || '<p class="muted">Nenhuma conta.</p>'}</div>
      <button class="btn btn-sm" id="accAdd" style="margin-top:10px">+ Conta</button>`);
    sheet.querySelector('#catAdd').onclick = () => formSheet({
      title: 'Nova categoria', submitLabel: 'Salvar',
      fields: [{ key: 'name', label: 'Nome', required: true },
        { key: 'entry_type', label: 'Tipo', type: 'select',
          options: [['income', 'Receita'], ['expense', 'Despesa']] }],
      onSubmit: async v => { await saveRow('financial_categories', v);
        toast('Categoria salva.'); configSection('cfg-financeiro'); }
    });
    sheet.querySelector('#accAdd').onclick = () => formSheet({
      title: 'Nova conta', submitLabel: 'Salvar',
      fields: [{ key: 'name', label: 'Nome', required: true },
        { key: 'account_type', label: 'Tipo', type: 'select',
          options: [['bank', 'Banco'], ['cash', 'Caixa'], ['card', 'Cartão'], ['other', 'Outra']] },
        { key: 'opening_balance', label: 'Saldo inicial (R$)', type: 'money' }],
      onSubmit: async v => { await saveRow('financial_accounts', v);
        toast('Conta salva.'); configSection('cfg-financeiro'); }
    });
    return;
  }
  if (id === 'notificacoes') {
    const templates = await q(sb.from('marketing_templates').select('*')
      .eq('unit_id', unitId()).order('name')).catch(() => []);
    const sheet = openSheet(`<h2>Notificações</h2>
      <p class="sheet-sub">Modelos de mensagem para lembretes, aniversários e retorno.
      O envio é manual pelo WhatsApp (botão na agenda/cliente); não há disparo automático.</p>
      <div class="card-list">${templates.map(t => cardHtml({ avatar: '✉', title: t.name,
        sub: t.body.slice(0, 70), attrs: `data-tpl="${t.id}"` })).join('')
        || '<p class="muted">Nenhum modelo cadastrado.</p>'}</div>
      ${canOperate() ? '<button class="btn btn-green fab-add" id="tplAdd">+ Adicionar</button>' : ''}`);
    const editor = t => formSheet({
      title: t ? 'Alterar modelo' : 'Novo modelo', submitLabel: 'Salvar',
      fields: [{ key: 'name', label: 'Nome', required: true },
        { key: 'body', label: 'Mensagem', type: 'textarea', required: true,
          placeholder: 'Olá, {cliente}! …' },
        { key: 'active', label: 'Ativo', type: 'check', default: true }],
      values: t || { active: true },
      onSubmit: async v => {
        if (t) await q(sb.from('marketing_templates').update(v).eq('id', t.id).eq('unit_id', unitId()));
        else await saveRow('marketing_templates', Object.assign({ channel: 'whatsapp' }, v));
        toast('Modelo salvo.'); configSection('notificacoes');
      }
    });
    sheet.querySelectorAll('[data-tpl]').forEach(el => el.onclick = () =>
      editor(templates.find(t => t.id === el.dataset.tpl)));
    const add = sheet.querySelector('#tplAdd');
    if (add) add.onclick = () => editor(null);
    return;
  }
  if (id === 'integracoes') {
    const link = location.origin + location.pathname + '#agendar';
    return openSheet(`<h2>Integrações</h2>
      <div class="kv"><span>Banco de dados</span><strong>Supabase (privado, com login e permissões)</strong></div>
      <div class="kv"><span>Unidade</span><strong>${esc(S.unit.name)}</strong></div>
      <div class="kv"><span>Agendamento online</span><strong>${S.ref.settings && S.ref.settings.online_booking_enabled ? 'Ativado' : 'Desativado'}</strong></div>
      <p class="small muted">Link público de agendamento:</p>
      <p><a href="${esc(link)}" target="_blank" rel="noopener">${esc(link)}</a></p>
      <p class="small muted">Este sistema é independente: não há conexão nem sincronização com outros sistemas de agenda.</p>
      <div class="sheet-actions"><button class="btn btn-gold" onclick="document.querySelector('#sheetRoot').innerHTML=''">Fechar</button></div>`);
  }
  if (id === 'exportacao') {
    const sheet = openSheet(`<h2>Exportação</h2>
      <p class="sheet-sub">Arquivos CSV gerados dos dados atuais da unidade.</p>
      <div class="action-list">
        <button class="action-btn" data-exp="clientes"><span class="nav-ico">◉</span>Clientes</button>
        <button class="action-btn" data-exp="financeiro"><span class="nav-ico">$</span>Financeiro</button>
      </div>`);
    sheet.querySelector('[data-exp=clientes]').onclick = async () => {
      const rows = await q(sb.from('clients').select('*').eq('unit_id', unitId())
        .is('deleted_at', null).order('name').limit(5000));
      downloadCsv('clientes', ['Nome', 'Telefone', 'WhatsApp', 'E-mail', 'Aniversário', 'CPF', 'Observação'],
        rows.map(c => [c.name, c.phone || '', c.whatsapp || '', c.email || '',
          c.birthday || '', c.document || '', c.notes || '']));
      toast('CSV de clientes gerado.');
    };
    sheet.querySelector('[data-exp=financeiro]').onclick = async () => {
      if (!canFinancials()) return toast('Sem permissão para exportar o financeiro.', true);
      const rows = await q(sb.from('financial_entries').select('*').eq('unit_id', unitId())
        .is('deleted_at', null).order('created_at').limit(5000));
      downloadCsv('financeiro', ['Data', 'Tipo', 'Descrição', 'Valor', 'Status', 'Forma', 'Vencimento', 'Pagamento'],
        rows.map(e => [fmtDate(e.created_at), e.entry_type, e.description, e.amount,
          e.status, e.payment_method_name || '', e.due_date || '', e.paid_at ? fmtDate(e.paid_at) : '']));
      toast('CSV financeiro gerado.');
    };
    return;
  }
}

/* ================= Assinatura / Ajuda / Sobre ================= */
SCREENS.assinatura = async function () {
  main().innerHTML = `<div class="card">
    <div class="card-title">Agenda Natália Rodrigues</div>
    <p class="muted">Sistema próprio do ${esc(S.unit.name)}, com banco de dados privado e
    usuários da equipe. Não há mensalidade de sistema de agenda de terceiros:
    os custos são apenas os do banco de dados/hospedagem escolhidos pela administração.</p>
    <div class="kv"><span>Unidade</span><strong>${esc(S.unit.name)}</strong></div>
    <div class="kv"><span>Seu papel</span><strong>${esc(ROLE_LABEL[S.membership.role] || S.membership.role)}</strong></div>
    <div class="kv"><span>Usuários</span><strong>Gerenciados em Profissionais &gt; Permissões</strong></div>
  </div>`;
};
SCREENS.ajuda = async function () {
  const topics = [
    ['Como abro uma comanda?', 'Em Vendas, toque em + Adicionar, escolha a cliente, adicione itens (serviço, produto, pacote ou crédito) com a profissional de cada item e registre cada pagamento em sua linha, com a data real do recebimento.'],
    ['Adiantamento de cliente', 'Registre como pagamento comum na comanda, com a data em que o dinheiro chegou. Pagamentos diferentes ficam em linhas separadas.'],
    ['Comissões', 'Tayna e Anaile são assalariadas e não recebem percentual. Júlia recebe 50% somente em unha de gel, manutenção de gel e extensão de unha. A regra é travada no banco.'],
    ['Agendamento online', 'A cliente solicita pelo link público; a solicitação aparece pendente no topo da Agenda para a equipe confirmar.'],
    ['Primeiro acesso da equipe', 'Na tela de login, toque em “Primeiro acesso” e informe o e-mail cadastrado para criar a senha.'],
    ['Exportar dados', 'Em Configurações > Exportação você gera CSV de clientes e do financeiro.']
  ];
  main().innerHTML = `<div class="card-list">${topics.map(([t, b]) =>
    `<div class="card"><div class="card-title">${esc(t)}</div><p class="muted" style="margin:6px 0 0">${esc(b)}</p></div>`).join('')}</div>`;
};
SCREENS.sobre = async function () {
  main().innerHTML = `<div class="card" style="text-align:center">
    <img src="assets/logo-natalia-rodrigues.webp" alt="Logomarca Natalia Rodrigues Mega Hair"
      style="width:150px;height:150px;object-fit:contain;border-radius:50%;background:#000">
    <div class="card-title" style="margin-top:12px">Agenda Natália Rodrigues</div>
    <p class="muted">Sistema de gestão do Espaço de Beleza — vendas, agenda, clientes,
    financeiro, comissões, serviços, pacotes e estoque, com login próprio da equipe
    e dados guardados em banco privado.</p>
  </div>`;
};

/* ================= Inicialização ================= */
function initTheme() {
  const btn = $('#themeToggle');
  if (!btn || !document.documentElement) return;
  const paint = () => { btn.querySelector('.knob').textContent =
    document.documentElement.dataset.theme === 'light' ? '☀' : '☾'; };
  paint();
  btn.onclick = () => {
    const light = document.documentElement.dataset.theme !== 'light';
    document.documentElement.dataset.theme = light ? 'light' : 'dark';
    try { localStorage.setItem('anr-theme', light ? 'light' : 'dark'); } catch (e) {}
    paint();
  };
}
function init() {
  initTheme();
  $('#authForm').addEventListener('submit', handleAuth);
  $('#authForgot').onclick = () => setAuthMode('forgot');
  $('#authFirst').onclick = () => setAuthMode('first');
  $('#authBack').onclick = () => setAuthMode('login');
  $('#menuBtn').onclick = () => {
    const open = $('#drawer').classList.toggle('open');
    $('#scrim').hidden = !open;
    $('#menuBtn').setAttribute('aria-expanded', String(open));
  };
  $('#scrim').onclick = closeDrawer;
  const route = () => {
    if (location.hash === '#agendar') { renderBooking(); return true; }
    return false;
  };
  window.addEventListener('hashchange', () => { if (!route() && !S.user && authMode !== 'reset') { showView('auth'); setAuthMode('login'); } });
  if (route()) return;
  if (!sb) { showView('auth'); setAuthMode('login'); return; }
  // Link de convite/recuperação: a sessão chega com evento de recuperação.
  sb.auth.onAuthStateChange((event) => {
    if (event === 'PASSWORD_RECOVERY') { showView('auth'); setAuthMode('reset'); }
  });
  if (/type=(recovery|invite)/.test(location.hash)) { showView('auth'); setAuthMode('reset'); return; }
  bootSession();
}
document.addEventListener('DOMContentLoaded', init);

} /* fim initApp */
