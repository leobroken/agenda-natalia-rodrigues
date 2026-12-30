/* Agenda Natália Rodrigues — sistema de gestão de salão (versão local, dados no navegador).
   Código original. Arquitetura preparada para futura camada de login/banco compartilhado:
   toda a persistência passa por loadState()/saveState(); trocar essas funções por chamadas
   a uma API (Firebase/Supabase) é o caminho de migração — ver README.md. */
'use strict';

/* ============ Utilidades puras (testáveis em Node) ============ */
function uid(){return 'id'+Date.now().toString(36)+Math.random().toString(36).slice(2,8);}
function norm(s){return String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function money(v){return (Number(v)||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});}
function num(v){var n=parseFloat(String(v).replace(',','.'));return isNaN(n)?0:n;}
function todayISO(d){d=d||new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
function addDays(iso,n){var p=iso.split('-');var d=new Date(+p[0],+p[1]-1,+p[2]+n);return todayISO(d);}
function fmtDate(iso){if(!iso)return '—';var p=iso.split('-');return p.length===3?p[2]+'/'+p[1]+'/'+p[0]:iso;}
function monthKey(iso){return String(iso||'').slice(0,7);}
function timeToMin(t){var p=String(t||'00:00').split(':');return (+p[0])*60+(+p[1]||0);}
function minToTime(m){return String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');}
var WEEKDAYS=['domingo','segunda-feira','terça-feira','quarta-feira','quinta-feira','sexta-feira','sábado'];
function weekdayName(iso){var p=iso.split('-');return WEEKDAYS[new Date(+p[0],+p[1]-1,+p[2]).getDay()];}
var GEL_NAMES=['unha de gel','manutencao de gel','extensao de unha'];

/* ============ Dados de exemplo (fictícios) ============ */
function seedState(){
  var today=todayISO(), tomorrow=addDays(today,1), yesterday=addDays(today,-1);
  var profs=[
    {id:'prof-natalia',name:'Natália Rodrigues',role:'Proprietária / Mega Hair',specialties:'Mega Hair, coloração',hours:'09:00–18:00',active:true,commissionType:'custom',commissionRate:0},
    {id:'prof-tayna',name:'Tayna',role:'Cabeleireira (assalariada)',specialties:'Mega Hair, escova, progressiva',hours:'09:00–18:00',active:true,commissionType:'none',commissionRate:0},
    {id:'prof-anaile',name:'Anaile',role:'Cabeleireira (assalariada)',specialties:'Coloração, escova',hours:'09:00–18:00',active:true,commissionType:'none',commissionRate:0},
    {id:'prof-julia',name:'Júlia',role:'Manicure',specialties:'Unhas em gel/fibra, mão e pé',hours:'09:00–18:00',active:true,commissionType:'gel50',commissionRate:50}
  ];
  var svcDefs=[
    ['Mega Colocação','Mega Hair',240,900],['Mega Manutenção','Mega Hair',180,630],
    ['Coloração Raiz','Coloração',90,180],['Escova','Cabelo',60,80],
    ['Progressiva','Cabelo',150,350],['Botox Capilar','Cabelo',120,300],
    ['Mão','Unhas',45,40],['Pé','Unhas',60,50],['Pé e Mão','Unhas',90,80],
    ['SPA dos Pés','Unhas',60,90],['Blindagem','Unhas',60,90],
    ['Alongamento em Fibra','Unhas',180,220],['Manutenção Fibra','Unhas',120,110],
    ['Unha de Gel','Unhas',150,200],['Manutenção de Gel','Unhas',120,130],['Extensão de Unha','Unhas',150,210]
  ];
  var services=svcDefs.map(function(s,i){return {id:'svc-'+i,name:s[0],category:s[1],duration:s[2],price:s[3],commissionRate:0,active:true,gelEligible:GEL_NAMES.indexOf(norm(s[0]))>=0};});
  function svcId(name){var f=services.filter(function(s){return s.name===name;})[0];return f?f.id:'';}
  var suppliers=[
    {id:'sup-1',name:'Fornecedor Exemplo de Cosméticos',contact:'(11) 90000-1000',email:'contato@exemplo.invalid',notes:'Dados fictícios de exemplo.'},
    {id:'sup-2',name:'Distribuidora Exemplo Unhas',contact:'(11) 90000-2000',email:'vendas@exemplo.invalid',notes:'Dados fictícios de exemplo.'}
  ];
  var products=[
    {id:'prod-1',name:'Óleo Capilar Exemplo 60ml',category:'Home care',cost:35,price:70,qty:8,min:3,supplierId:'sup-1',catalog:true,active:true},
    {id:'prod-2',name:'Máscara Capilar Exemplo 300g',category:'Home care',cost:45,price:95,qty:2,min:4,supplierId:'sup-1',catalog:true,active:true},
    {id:'prod-3',name:'Esmalte Exemplo Vermelho',category:'Unhas',cost:6,price:15,qty:0,min:5,supplierId:'sup-2',catalog:false,active:true},
    {id:'prod-4',name:'Shampoo Exemplo 500ml',category:'Home care',cost:28,price:60,qty:12,min:4,supplierId:'sup-1',catalog:true,active:true}
  ];
  var clients=[
    {id:'cli-1',name:'Cliente Exemplo A',phone:'5511900000001',birthday:today.slice(0,5)+today.slice(5),notes:'Cliente fictícia para demonstração.',anamnesis:'Sem alergias relatadas (exemplo).'},
    {id:'cli-2',name:'Cliente Exemplo B',phone:'5511900000002',birthday:'1992-05-14',notes:'Prefere horários pela manhã (exemplo).',anamnesis:'Exemplo de anamnese.'},
    {id:'cli-3',name:'Cliente Exemplo C',phone:'5511900000003',birthday:'1988-11-02',notes:'',anamnesis:''}
  ];
  clients[0].birthday='1995-'+today.slice(5); /* aniversariante de hoje, para demonstrar o marketing */
  var appointments=[
    {id:'appt-1',clientId:'cli-1',clientName:'Cliente Exemplo A',serviceId:svcId('Escova'),professionalId:'prof-tayna',date:today,time:'10:00',duration:60,status:'confirmado',notes:'Exemplo',source:'manual'},
    {id:'appt-2',clientId:'cli-2',clientName:'Cliente Exemplo B',serviceId:svcId('Unha de Gel'),professionalId:'prof-julia',date:today,time:'13:00',duration:150,status:'agendado',notes:'',source:'manual'},
    {id:'appt-3',clientId:'cli-3',clientName:'Cliente Exemplo C',serviceId:svcId('Mega Manutenção'),professionalId:'prof-natalia',date:tomorrow,time:'09:30',duration:180,status:'agendado',notes:'',source:'manual'},
    {id:'appt-4',clientId:'cli-2',clientName:'Cliente Exemplo B',serviceId:svcId('Coloração Raiz'),professionalId:'prof-anaile',date:yesterday,time:'15:00',duration:90,status:'concluido',notes:'',source:'manual'}
  ];
  var packageTemplates=[
    {id:'pkt-1',name:'Pacote 4 Mãos (exemplo)',serviceId:svcId('Mão'),credits:4,price:140,validityDays:90},
    {id:'pkt-2',name:'Pacote 4 Manutenções Fibra (exemplo)',serviceId:svcId('Manutenção Fibra'),credits:4,price:380,validityDays:120}
  ];
  var clientPackages=[
    {id:'cpk-1',clientId:'cli-1',templateId:'pkt-1',name:'Pacote 4 Mãos (exemplo)',serviceId:svcId('Mão'),totalCredits:4,usedCredits:1,price:140,validUntil:addDays(today,60),status:'ativo',history:[{date:yesterday,note:'Uso de 1 crédito (exemplo)',saleId:''}]}
  ];
  var sales=[
    {id:'sale-1',date:yesterday,clientId:'cli-2',status:'concluida',discount:0,notes:'Venda de exemplo',appointmentId:'appt-4',
     items:[{id:'item-1',type:'service',refId:svcId('Coloração Raiz'),name:'Coloração Raiz',professionalId:'prof-anaile',qty:1,price:180,commissionEnabled:false,commissionRate:0}],
     payments:[{id:'pay-1',method:'Pix',date:yesterday,amount:180,installments:1}]},
    {id:'sale-2',date:today,clientId:'cli-3',status:'aberta',discount:0,notes:'Comanda aberta de exemplo (adiantamento parcial)',appointmentId:'',
     items:[{id:'item-2',type:'service',refId:svcId('Mega Manutenção'),name:'Mega Manutenção',professionalId:'prof-tayna',qty:1,price:630,commissionEnabled:false,commissionRate:0},
            {id:'item-3',type:'product',refId:'prod-1',name:'Óleo Capilar Exemplo 60ml',professionalId:'',qty:1,price:70,commissionEnabled:false,commissionRate:0,stockDeductedQty:0}],
     payments:[{id:'pay-2',method:'Pix',date:today,amount:200,installments:1}]}
  ];
  var expenses=[
    {id:'exp-1',date:today,description:'Material de limpeza (exemplo)',category:'Operacional',amount:85,method:'Pix',status:'pago',dueDate:today},
    {id:'exp-2',date:addDays(today,5),description:'Aluguel (exemplo)',category:'Estrutura',amount:1800,method:'Transferência',status:'pendente',dueDate:addDays(today,5)}
  ];
  return {
    version:1,
    settings:{salonName:'Agenda Natália Rodrigues',unit:'Espaço de Beleza · Lorena',phone:'(12) 90000-0000',address:'Endereço de exemplo — editar em Configurações',
      openTime:'09:00',closeTime:'18:00',workDays:'Terça a sábado',
      paymentMethods:['Pix','Dinheiro','Cartão de crédito','Cartão de débito','Transferência'],
      users:[{id:'usr-1',name:'Natália (administradora — demonstrativo)',profile:'Administrador'},{id:'usr-2',name:'Recepção (demonstrativo)',profile:'Recepção'}]},
    professionals:profs,services:services,products:products,suppliers:suppliers,clients:clients,
    appointments:appointments,sales:sales,expenses:expenses,
    packageTemplates:packageTemplates,clientPackages:clientPackages,
    stockMoves:[{id:'mov-1',date:yesterday,productId:'prod-1',type:'entrada',qty:8,reason:'Estoque inicial (exemplo)'}],
    commissionPaid:{},
    templates:[
      {id:'tpl-1',name:'Confirmação de horário',text:'Olá, {cliente}! Aqui é do Espaço de Beleza 💇‍♀️ Confirmando seu horário de {servico} no dia {data} às {hora} com {profissional}. Posso confirmar?'},
      {id:'tpl-2',name:'Aniversário',text:'Parabéns, {cliente}! 🎉 O Espaço de Beleza deseja um dia lindo. Temos um mimo especial para você neste mês — quer agendar?'},
      {id:'tpl-3',name:'Sentimos sua falta',text:'Olá, {cliente}! Sentimos sua falta por aqui 💛 Que tal agendar seu próximo horário? Temos opções esta semana.'}
    ]
  };
}

/* ============ Regras de negócio ============ */
function findById(list,id){return (list||[]).filter(function(x){return x.id===id;})[0]||null;}
function isGelService(state,item){
  var svc=item.refId?findById(state.services,item.refId):null;
  if(svc)return !!svc.gelEligible;
  return GEL_NAMES.indexOf(norm(item.name))>=0;
}
/* Comissão: Tayna/Anaile (commissionType 'none') nunca recebem percentual.
   Júlia ('gel50') recebe 50% só em unha de gel, manutenção de gel e extensão de unha. */
function itemCommission(state,item){
  var prof=findById(state.professionals,item.professionalId);
  if(!prof||prof.commissionType==='none')return 0;
  if(!item.commissionEnabled)return 0;
  var base=(Number(item.qty)||0)*(Number(item.price)||0);
  if(prof.commissionType==='gel50'){
    if(item.type!=='service'||!isGelService(state,item))return 0;
    return base*0.5;
  }
  return base*((Number(item.commissionRate)||0)/100);
}
function defaultCommission(state,professionalId,type,refId,name){
  var prof=findById(state.professionals,professionalId);
  if(!prof||prof.commissionType==='none')return {enabled:false,rate:0};
  if(prof.commissionType==='gel50'){
    var gel=type==='service'&&isGelService(state,{refId:refId,name:name});
    return {enabled:gel,rate:gel?50:0};
  }
  return {enabled:(Number(prof.commissionRate)||0)>0,rate:Number(prof.commissionRate)||0};
}
function saleTotals(sale){
  var subtotal=(sale.items||[]).reduce(function(a,i){return a+(Number(i.qty)||0)*(Number(i.price)||0);},0);
  var total=Math.max(0,subtotal-(Number(sale.discount)||0));
  var paid=(sale.payments||[]).reduce(function(a,p){return a+(Number(p.amount)||0);},0);
  return {subtotal:subtotal,total:total,paid:paid,balance:total-paid,change:Math.max(0,paid-total)};
}
function appointmentsOverlap(state,candidate,ignoreId){
  var cStart=timeToMin(candidate.time),cEnd=cStart+(Number(candidate.duration)||60);
  return state.appointments.filter(function(a){
    if(a.id===ignoreId||a.id===candidate.id)return false;
    if(a.professionalId!==candidate.professionalId||a.date!==candidate.date)return false;
    if(a.status==='cancelado'||a.status==='faltou')return false;
    var s=timeToMin(a.time),e=s+(Number(a.duration)||60);
    return cStart<e&&s<cEnd;
  });
}
/* Concluir comanda: baixa de estoque e crédito de pacote uma única vez por item,
   mesmo com edições/conclusões repetidas (controle por item). */
function concludeSale(state,sale){
  sale.status='concluida';
  (sale.items||[]).forEach(function(item){
    if(item.type==='product'&&item.refId){
      var prod=findById(state.products,item.refId);
      var already=Number(item.stockDeductedQty)||0;
      var delta=(Number(item.qty)||0)-already;
      if(prod&&delta!==0){
        prod.qty=(Number(prod.qty)||0)-delta;
        state.stockMoves.unshift({id:uid(),date:todayISO(),productId:prod.id,type:delta>0?'saida':'entrada',qty:Math.abs(delta),reason:'Comanda '+sale.id.slice(-6)});
      }
      item.stockDeductedQty=Number(item.qty)||0;
    }
    if(item.type==='package'&&item.refId&&!item.createdPackageId){
      var tpl=findById(state.packageTemplates,item.refId);
      if(tpl){
        var cp={id:uid(),clientId:sale.clientId,templateId:tpl.id,name:tpl.name,serviceId:tpl.serviceId,
          totalCredits:tpl.credits*(Number(item.qty)||1),usedCredits:0,price:item.price,
          validUntil:addDays(todayISO(),Number(tpl.validityDays)||90),status:'ativo',
          history:[{date:todayISO(),note:'Pacote ativado pela comanda',saleId:sale.id}]};
        state.clientPackages.unshift(cp);
        item.createdPackageId=cp.id;
      }
    }
    if(item.type==='credit'&&item.clientPackageId&&!item.creditApplied){
      var pkg=findById(state.clientPackages,item.clientPackageId);
      if(pkg&&pkg.usedCredits<pkg.totalCredits){
        pkg.usedCredits+=1;
        pkg.history.unshift({date:todayISO(),note:'Uso de 1 crédito na comanda',saleId:sale.id});
        item.creditApplied=true;
      }
    }
  });
  return sale;
}
function cancelSale(state,sale){
  (sale.items||[]).forEach(function(item){
    if(item.type==='product'&&item.refId&&(Number(item.stockDeductedQty)||0)>0){
      var prod=findById(state.products,item.refId);
      if(prod){
        prod.qty=(Number(prod.qty)||0)+Number(item.stockDeductedQty);
        state.stockMoves.unshift({id:uid(),date:todayISO(),productId:prod.id,type:'entrada',qty:Number(item.stockDeductedQty),reason:'Estorno — comanda cancelada'});
      }
      item.stockDeductedQty=0;
    }
    if(item.type==='credit'&&item.creditApplied&&item.clientPackageId){
      var pkg=findById(state.clientPackages,item.clientPackageId);
      if(pkg){pkg.usedCredits=Math.max(0,pkg.usedCredits-1);pkg.history.unshift({date:todayISO(),note:'Crédito estornado (comanda cancelada)',saleId:sale.id});}
      item.creditApplied=false;
    }
    if(item.createdPackageId){
      var created=findById(state.clientPackages,item.createdPackageId);
      if(created&&created.usedCredits===0)created.status='cancelado';
    }
  });
  sale.status='cancelada';
  return sale;
}
function confirmationText(state,appt){
  var svc=findById(state.services,appt.serviceId),prof=findById(state.professionals,appt.professionalId);
  return 'Olá, '+(appt.clientName||'cliente')+'! Aqui é do '+(state.settings.unit||'salão')+' 💇‍♀️\n'+
    'Confirmando seu horário: '+(svc?svc.name:'atendimento')+' no dia '+fmtDate(appt.date)+' ('+weekdayName(appt.date)+') às '+appt.time+
    (prof?' com '+prof.name:'')+'.\nPosso confirmar? Se precisar remarcar, é só me chamar por aqui. 💛';
}
function fillTemplate(text,vars){
  return String(text||'').replace(/\{(\w+)\}/g,function(m,k){return vars[k]!=null?vars[k]:m;});
}

/* ============ Persistência local ============ */
var STORAGE_KEY='agenda-natalia-rodrigues-v1';
function loadState(){
  try{
    var raw=localStorage.getItem(STORAGE_KEY);
    if(raw){var parsed=JSON.parse(raw);if(parsed&&parsed.settings)return parsed;}
  }catch(e){/* navegador sem acesso ao storage */}
  return seedState();
}
function saveState(){try{localStorage.setItem(STORAGE_KEY,JSON.stringify(state));}catch(e){toast('Não foi possível salvar neste navegador.','err');}}

/* ============ Interface ============ */
var SECTIONS=[
  ['inicio','Início','⌂','Visão geral do salão'],
  ['agenda','Agenda','🗓','Atendimentos do dia e da semana'],
  ['online','Agendamento online','✿','Página pública e catálogo (prévia)'],
  ['vendas','Vendas / Comandas','🧾','Comandas, pagamentos e saldos'],
  ['clientes','Clientes','👩','Cadastro, histórico e pacotes'],
  ['profissionais','Profissionais','✂','Equipe, horários e comissões'],
  ['servicos','Serviços','💅','Catálogo de serviços e preços'],
  ['produtos','Produtos / Estoque','🧴','Estoque, alertas e movimentações'],
  ['pacotes','Pacotes','🎁','Créditos de pacotes das clientes'],
  ['financeiro','Financeiro','💰','Receitas, despesas e fluxo'],
  ['comissoes','Comissões','🤝','Cálculo por profissional e período'],
  ['relatorios','Relatórios','📊','Resumos, CSV e impressão'],
  ['marketing','Marketing','💬','Mensagens prontas para WhatsApp'],
  ['fornecedores','Fornecedores','🚚','Cadastro e produtos vinculados'],
  ['configuracoes','Configurações','⚙','Salão, backup e limites da versão local']
];
var state=null,currentSection='inicio',modalSubmit=null;
var ui={agendaDate:todayISO(),agendaProf:'',agendaStatus:'',agendaView:'dia',
  saleStatus:'',clientSearch:'',productSearch:'',finFrom:todayISO().slice(0,8)+'01',finTo:todayISO(),
  comFrom:todayISO().slice(0,8)+'01',comTo:todayISO(),repFrom:todayISO().slice(0,8)+'01',repTo:todayISO(),
  onlineDate:addDays(todayISO(),1),editingSaleId:'',clientDetailId:''};

function toast(msg,kind){
  var root=document.getElementById('toastRoot');if(!root)return;
  var el=document.createElement('div');el.className='toast'+(kind==='err'?' err':'');el.textContent=msg;
  root.appendChild(el);setTimeout(function(){el.remove();},4200);
}
function clientName(id){var c=findById(state.clients,id);return c?c.name:'(sem cliente)';}
function profName(id){var p=findById(state.professionals,id);return p?p.name:'—';}
function serviceName(id){var s=findById(state.services,id);return s?s.name:'—';}
function statusPill(s){
  var map={agendado:'pill-info',solicitado:'pill-warn',confirmado:'pill-ok',concluido:'pill-brand',cancelado:'pill-danger',faltou:'pill-danger',
    aberta:'pill-warn',concluida:'pill-ok',cancelada:'pill-danger',ativo:'pill-ok',inativo:'pill-muted',pago:'pill-ok',pendente:'pill-warn',vencido:'pill-danger'};
  var label={agendado:'Agendado',solicitado:'Solicitação pendente',confirmado:'Confirmado',concluido:'Concluído',cancelado:'Cancelado',faltou:'Faltou',
    aberta:'Aberta',concluida:'Concluída',cancelada:'Cancelada',ativo:'Ativo',inativo:'Inativo',pago:'Pago',pendente:'Pendente',vencido:'Vencido'};
  return '<span class="pill '+(map[s]||'pill-muted')+'">'+esc(label[s]||s)+'</span>';
}
function emptyState(icon,text){return '<div class="empty"><span class="big">'+icon+'</span>'+esc(text)+'</div>';}
function options(list,value,labelFn,placeholder){
  var h=placeholder?'<option value="">'+esc(placeholder)+'</option>':'';
  return h+list.map(function(x){return '<option value="'+esc(x.id)+'"'+(x.id===value?' selected':'')+'>'+esc(labelFn(x))+'</option>';}).join('');
}
function field(label,inner,full){return '<div class="field'+(full?' full':'')+'"><label>'+esc(label)+'</label>'+inner+'</div>';}
function input(name,value,type,attrs){return '<input name="'+name+'" type="'+(type||'text')+'" value="'+esc(value==null?'':value)+'" '+(attrs||'')+'>';}
function openModal(title,sub,bodyHtml,onSubmit){
  modalSubmit=onSubmit;
  document.getElementById('modalRoot').innerHTML=
    '<div class="modal-back" data-action="modal-back"><div class="modal" role="dialog" aria-modal="true" aria-label="'+esc(title)+'">'+
    '<h2>'+esc(title)+'</h2>'+(sub?'<p class="modal-sub">'+esc(sub)+'</p>':'')+
    '<form id="modalForm">'+bodyHtml+
    '<div class="modal-foot"><button type="button" class="btn" data-action="modal-close">Cancelar</button>'+
    '<button type="submit" class="btn btn-primary">Salvar</button></div></form></div></div>';
  var first=document.querySelector('#modalForm input,#modalForm select,#modalForm textarea');
  if(first)first.focus();
}
function closeModal(){document.getElementById('modalRoot').innerHTML='';modalSubmit=null;}
function formData(form){
  var out={},fd=new FormData(form);
  fd.forEach(function(v,k){out[k]=v;});
  form.querySelectorAll('input[type=checkbox]').forEach(function(c){out[c.name]=c.checked;});
  return out;
}
function confirmAction(msg){return window.confirm(msg);}
function copyText(text){
  function done(){toast('Texto copiado. É só colar no WhatsApp.');}
  if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(text).then(done,function(){fallback();});}
  else fallback();
  function fallback(){
    var ta=document.createElement('textarea');ta.value=text;document.body.appendChild(ta);ta.select();
    try{document.execCommand('copy');done();}catch(e){toast('Não consegui copiar automaticamente. Selecione o texto e copie.','err');}
    ta.remove();
  }
}
function waLink(phone,text){
  var digits=String(phone||'').replace(/\D/g,'');
  if(!digits)return '';
  if(digits.length<=11)digits='55'+digits;
  return 'https://wa.me/'+digits+'?text='+encodeURIComponent(text);
}
function downloadFile(name,content,type){
  var blob=new Blob([content],{type:type||'text/plain;charset=utf-8'});
  var a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;
  document.body.appendChild(a);a.click();a.remove();
  setTimeout(function(){URL.revokeObjectURL(a.href);},2000);
}
function toCSV(rows){
  return '\ufeff'+rows.map(function(r){return r.map(function(c){
    var s=String(c==null?'':c);return /[";\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;
  }).join(';');}).join('\n');
}

/* ---------- Início / Dashboard ---------- */
function renderInicio(){
  var today=todayISO(),mk=monthKey(today);
  var apptsToday=state.appointments.filter(function(a){return a.date===today&&a.status!=='cancelado';})
    .sort(function(a,b){return a.time<b.time?-1:1;});
  var upcoming=state.appointments.filter(function(a){return a.date>=today&&['agendado','confirmado','solicitado'].indexOf(a.status)>=0;})
    .sort(function(a,b){return (a.date+a.time)<(b.date+b.time)?-1:1;}).slice(0,6);
  var openSales=state.sales.filter(function(s){return s.status==='aberta';});
  var receivable=openSales.reduce(function(a,s){return a+Math.max(0,saleTotals(s).balance);},0);
  var receivedMonth=state.sales.reduce(function(a,s){return a+(s.payments||[]).filter(function(p){return monthKey(p.date)===mk;})
    .reduce(function(x,p){return x+(Number(p.amount)||0);},0);},0);
  var expensesMonth=state.expenses.filter(function(e){return e.status==='pago'&&monthKey(e.date)===mk;})
    .reduce(function(a,e){return a+(Number(e.amount)||0);},0);
  var lowStock=state.products.filter(function(p){return p.active&&p.qty<=p.min;});
  var pendingOnline=state.appointments.filter(function(a){return a.status==='solicitado';});
  var h='<div class="grid grid-4">'+
    kpi('Atendimentos hoje',apptsToday.length,fmtDate(today)+' · '+weekdayName(today))+
    kpi('Recebido no mês',money(receivedMonth),'Pagamentos registrados no mês')+
    kpi('Comandas abertas',openSales.length,'A receber: '+money(receivable))+
    kpi('Despesas pagas no mês',money(expensesMonth),'Resultado simples: '+money(receivedMonth-expensesMonth))+
    '</div>';
  if(pendingOnline.length)h+='<div class="alert alert-warn" style="margin-top:16px">✿ Há <strong>'+pendingOnline.length+' solicitação(ões) de agendamento online</strong> aguardando confirmação na Agenda.</div>';
  h+='<div class="grid grid-2" style="margin-top:16px"><section class="card"><h2>Próximos atendimentos</h2>'+
    (upcoming.length?upcoming.map(apptRow).join(''):emptyState('🗓','Nenhum atendimento próximo. Que tal criar um agendamento?'))+
    '<div class="actions" style="margin-top:10px"><button class="btn btn-primary" data-goto="agenda">Abrir agenda</button></div></section>';
  h+='<section class="card"><h2>Estoque baixo ou zerado</h2>'+
    (lowStock.length?'<div class="table-wrap"><table><thead><tr><th>Produto</th><th class="num">Qtd.</th><th class="num">Mínimo</th><th>Situação</th></tr></thead><tbody>'+
      lowStock.map(function(p){return '<tr><td>'+esc(p.name)+'</td><td class="num">'+p.qty+'</td><td class="num">'+p.min+'</td><td>'+stockPill(p)+'</td></tr>';}).join('')+
      '</tbody></table></div>':emptyState('🧴','Estoque saudável: nada abaixo do mínimo.'))+
    '<div class="section-head"><h2>Atalhos</h2></div><div class="actions">'+
    '<button class="btn" data-goto="vendas">🧾 Nova comanda</button><button class="btn" data-goto="clientes">👩 Clientes</button>'+
    '<button class="btn" data-goto="financeiro">💰 Financeiro</button><button class="btn" data-goto="marketing">💬 Mensagens do dia</button>'+
    '<button class="btn" data-goto="online">✿ Página pública</button></div></section></div>';
  return h;
}
function kpi(label,value,sub){return '<section class="card kpi"><div class="label">'+esc(label)+'</div><div class="value">'+esc(value)+'</div><div class="sub">'+esc(sub)+'</div></section>';}
function stockPill(p){
  if(p.qty<0)return '<span class="pill pill-danger">Negativo</span>';
  if(p.qty===0)return '<span class="pill pill-danger">Zerado</span>';
  if(p.qty<=p.min)return '<span class="pill pill-warn">Baixo</span>';
  return '<span class="pill pill-ok">OK</span>';
}
function apptRow(a){
  var svc=findById(state.services,a.serviceId);
  return '<div class="appt"><div class="time">'+esc(a.time)+'<small>'+fmtDate(a.date)+'</small></div><div class="body">'+
    '<strong>'+esc(a.clientName||clientName(a.clientId))+'</strong> '+statusPill(a.status)+
    '<div class="meta">'+esc(svc?svc.name:'Serviço')+' · '+esc(profName(a.professionalId))+' · '+(a.duration||60)+' min'+(a.notes?' · '+esc(a.notes):'')+'</div>'+
    '<div class="actions" style="margin-top:8px">'+
    (a.status==='solicitado'||a.status==='agendado'?'<button class="btn btn-sm btn-ok" data-action="appt-status" data-id="'+a.id+'" data-status="confirmado">Confirmar</button>':'')+
    (a.status!=='concluido'&&a.status!=='cancelado'?'<button class="btn btn-sm" data-action="appt-status" data-id="'+a.id+'" data-status="concluido">Concluir</button>':'')+
    '<button class="btn btn-sm" data-action="appt-edit" data-id="'+a.id+'">Editar / remarcar</button>'+
    '<button class="btn btn-sm" data-action="appt-copy" data-id="'+a.id+'">Copiar confirmação</button>'+
    '<button class="btn btn-sm btn-gold" data-action="appt-to-sale" data-id="'+a.id+'">Gerar comanda</button>'+
    (a.status!=='cancelado'?'<button class="btn btn-sm" data-action="appt-status" data-id="'+a.id+'" data-status="faltou">Faltou</button>'+
    '<button class="btn btn-sm btn-danger" data-action="appt-status" data-id="'+a.id+'" data-status="cancelado">Cancelar</button>':'')+
    '</div></div></div>';
}

/* ---------- Agenda ---------- */
function renderAgenda(){
  var list=state.appointments.filter(function(a){
    if(ui.agendaView==='dia'&&a.date!==ui.agendaDate)return false;
    if(ui.agendaView==='semana'&&(a.date<ui.agendaDate||a.date>addDays(ui.agendaDate,6)))return false;
    if(ui.agendaProf&&a.professionalId!==ui.agendaProf)return false;
    if(ui.agendaStatus&&a.status!==ui.agendaStatus)return false;
    return true;
  }).sort(function(a,b){return (a.date+a.time)<(b.date+b.time)?-1:1;});
  var h='<div class="toolbar card" style="padding:14px">'+
    field('Data','<input type="date" id="fAgendaDate" value="'+ui.agendaDate+'">')+
    field('Profissional','<select id="fAgendaProf">'+options(state.professionals,ui.agendaProf,function(p){return p.name;},'Todas')+'</select>')+
    field('Status','<select id="fAgendaStatus"><option value="">Todos</option>'+
      ['solicitado','agendado','confirmado','concluido','faltou','cancelado'].map(function(s){
        return '<option value="'+s+'"'+(ui.agendaStatus===s?' selected':'')+'>'+s+'</option>';}).join('')+'</select>')+
    '<div class="tabs" style="margin:0"><button data-action="agenda-view" data-view="dia" class="'+(ui.agendaView==='dia'?'active':'')+'">Dia</button>'+
    '<button data-action="agenda-view" data-view="semana" class="'+(ui.agendaView==='semana'?'active':'')+'">Semana / lista</button></div>'+
    '<div class="spacer"></div><button class="btn btn-primary" data-action="appt-new">+ Novo agendamento</button></div>';
  if(ui.agendaView==='semana'){
    h+='<div class="week">';
    for(var i=0;i<7;i++){
      var d=addDays(ui.agendaDate,i);
      var dayList=list.filter(function(a){return a.date===d;});
      h+='<div class="day'+(d===todayISO()?' today':'')+'"><h4>'+weekdayName(d)+'<br>'+fmtDate(d)+'</h4>'+
        (dayList.length?dayList.map(function(a){return '<div class="mini"><strong>'+esc(a.time)+'</strong> '+esc(a.clientName||clientName(a.clientId))+'<br>'+esc(serviceName(a.serviceId))+' · '+esc(profName(a.professionalId))+'</div>';}).join(''):'<span class="meta" style="color:var(--muted);font-size:12px">Sem horários</span>')+'</div>';
    }
    h+='</div><div class="section-head"><h2>Lista da semana</h2></div>';
  }
  h+=list.length?list.map(apptRow).join(''):('<section class="card">'+emptyState('🗓','Nenhum atendimento neste filtro. Crie um novo agendamento no botão acima.')+'</section>');
  return h;
}
function apptForm(a){
  a=a||{date:ui.agendaDate,time:'10:00',duration:60,status:'agendado'};
  return '<div class="form-grid">'+
    field('Cliente cadastrada','<select name="clientId">'+options(state.clients,a.clientId,function(c){return c.name;},'— ou digite o nome ao lado —')+'</select>')+
    field('Nome da cliente',input('clientName',a.clientName||'','text','placeholder="Nome (obrigatório se não selecionar)"'))+
    field('Serviço','<select name="serviceId" required>'+options(state.services.filter(function(s){return s.active;}),a.serviceId,function(s){return s.name+' · '+s.duration+' min · '+money(s.price);})+'</select>')+
    field('Profissional','<select name="professionalId" required>'+options(state.professionals.filter(function(p){return p.active;}),a.professionalId,function(p){return p.name;})+'</select>')+
    field('Data',input('date',a.date,'date','required'))+
    field('Hora',input('time',a.time,'time','required'))+
    field('Duração (min)',input('duration',a.duration,'number','min="5" step="5" required'))+
    field('Status','<select name="status">'+['solicitado','agendado','confirmado','concluido','faltou','cancelado'].map(function(s){
      return '<option value="'+s+'"'+(a.status===s?' selected':'')+'>'+s+'</option>';}).join('')+'</select>')+
    field('Observações','<textarea name="notes">'+esc(a.notes||'')+'</textarea>',true)+
    '</div>';
}
function saveAppointment(existing,data){
  var svc=findById(state.services,data.serviceId);
  var client=findById(state.clients,data.clientId);
  var name=(data.clientName||'').trim()||(client?client.name:'');
  if(!name){toast('Informe a cliente.','err');return false;}
  var appt=existing||{id:uid(),source:'manual'};
  appt.clientId=data.clientId||'';appt.clientName=name;appt.serviceId=data.serviceId;
  appt.professionalId=data.professionalId;appt.date=data.date;appt.time=data.time;
  appt.duration=num(data.duration)||(svc?svc.duration:60);appt.status=data.status;appt.notes=data.notes||'';
  var conflicts=appointmentsOverlap(state,appt,existing?existing.id:null);
  if(conflicts.length&&appt.status!=='cancelado'&&appt.status!=='faltou'){
    var desc=conflicts.map(function(c){return c.time+' — '+(c.clientName||clientName(c.clientId))+' ('+serviceName(c.serviceId)+')';}).join('\n');
    if(!confirmAction('⚠️ Conflito de horário para '+profName(appt.professionalId)+':\n'+desc+'\n\nDeseja encaixar mesmo assim?'))return false;
    appt.notes=(appt.notes?appt.notes+' · ':'')+'Encaixe consciente';
  }
  if(!existing)state.appointments.push(appt);
  saveState();toast('Agendamento salvo.');return true;
}

/* ---------- Agendamento online / catálogo ---------- */
function renderOnline(){
  var activeServices=state.services.filter(function(s){return s.active;});
  var catalogProducts=state.products.filter(function(p){return p.active&&p.catalog;});
  var h='<div class="alert alert-info">Prévia da página pública. Nesta versão local, a solicitação cai direto nesta agenda como <strong>“Solicitação pendente”</strong>. Na versão com banco compartilhado, esta mesma página ficará aberta para as clientes pelo link do salão.</div>';
  h+='<section class="hero"><div><h2>'+esc(state.settings.salonName)+'</h2><p>'+esc(state.settings.unit)+' · '+esc(state.settings.workDays)+' · '+esc(state.settings.openTime)+' às '+esc(state.settings.closeTime)+'<br>Escolha o serviço, a profissional e o melhor horário. Confirmamos pelo WhatsApp. 💛</p></div><img class="hero-logo" src="assets/logo-natalia-rodrigues.webp" alt="Logomarca Natalia Rodrigues Mega Hair em dourado sobre fundo preto"></section>';
  h+='<div class="grid grid-2" style="margin-top:16px"><section class="card"><h2>Solicitar horário</h2><p class="hint">Preencha como uma cliente faria na página pública.</p>'+
    '<form id="onlineForm"><div class="form-grid">'+
    field('Seu nome',input('clientName','','text','required placeholder="Nome completo"'))+
    field('Seu WhatsApp',input('phone','','tel','placeholder="(12) 99999-9999"'))+
    field('Serviço','<select name="serviceId" required>'+options(activeServices,'',function(s){return s.name+' · '+money(s.price)+' · '+s.duration+' min';})+'</select>')+
    field('Profissional','<select name="professionalId" required>'+options(state.professionals.filter(function(p){return p.active;}),'',function(p){return p.name;})+'</select>')+
    field('Data',input('date',ui.onlineDate,'date','required min="'+todayISO()+'"'))+
    field('Hora',input('time','10:00','time','required'))+
    field('Observação','<textarea name="notes" placeholder="Algo que devemos saber?"></textarea>',true)+
    '</div><div class="modal-foot"><button class="btn btn-primary" type="submit">Enviar solicitação</button></div></form></section>';
  h+='<section class="card"><h2>Serviços</h2><div class="catalog">'+activeServices.map(function(s){
      return '<div class="item"><strong>'+esc(s.name)+'</strong><div class="meta" style="color:var(--muted);font-size:13px">'+esc(s.category)+' · '+s.duration+' min</div><div class="price">'+money(s.price)+'</div>'+
      '<button class="btn btn-sm btn-gold" data-action="catalog-contact" data-name="'+esc(s.name)+'">Tenho interesse</button></div>';
    }).join('')+'</div></section></div>';
  h+='<div class="section-head"><h2>Produtos do catálogo</h2></div>'+
    (catalogProducts.length?'<div class="catalog">'+catalogProducts.map(function(p){
      return '<div class="item"><strong>'+esc(p.name)+'</strong><div style="color:var(--muted);font-size:13px">'+esc(p.category)+(p.qty>0?' · disponível':' · consultar disponibilidade')+'</div><div class="price">'+money(p.price)+'</div>'+
      '<button class="btn btn-sm btn-gold" data-action="catalog-contact" data-name="'+esc(p.name)+'">Quero este produto</button></div>';
    }).join('')+'</div>':emptyState('🧴','Nenhum produto marcado para o catálogo. Ative em Produtos / Estoque.'));
  return h;
}

/* ---------- Vendas / Comandas ---------- */
function renderVendas(){
  var sales=state.sales.filter(function(s){return !ui.saleStatus||s.status===ui.saleStatus;})
    .slice().sort(function(a,b){return a.date<b.date?1:-1;});
  var open=state.sales.filter(function(s){return s.status==='aberta';});
  var debtors=open.filter(function(s){return saleTotals(s).balance>0.004;});
  var creditors=state.sales.filter(function(s){return s.status!=='cancelada'&&saleTotals(s).balance<-0.004;});
  var h='<div class="toolbar card" style="padding:14px">'+
    field('Status','<select id="fSaleStatus"><option value="">Todas</option>'+
      ['aberta','concluida','cancelada'].map(function(s){return '<option value="'+s+'"'+(ui.saleStatus===s?' selected':'')+'>'+s+'</option>';}).join('')+'</select>')+
    '<div class="spacer"></div><button class="btn btn-primary" data-action="sale-new">+ Nova comanda</button></div>';
  h+='<div class="grid grid-3">'+kpi('A receber (devedoras)',money(debtors.reduce(function(a,s){return a+saleTotals(s).balance;},0)),debtors.length+' comanda(s) com saldo')+
    kpi('Crédito de clientes',money(creditors.reduce(function(a,s){return a-saleTotals(s).balance;},0)),creditors.length+' comanda(s) pagas a maior / adiantadas')+
    kpi('Comandas abertas',open.length,'Inclui adiantamentos parciais')+'</div>';
  if(ui.editingSaleId){
    var editing=findById(state.sales,ui.editingSaleId);
    if(editing)h+=saleEditor(editing);
  }
  h+='<div class="section-head"><h2>Comandas</h2></div>';
  if(!sales.length)return h+'<section class="card">'+emptyState('🧾','Nenhuma comanda neste filtro.')+'</section>';
  h+='<div class="table-wrap"><table><thead><tr><th>Data</th><th>Cliente</th><th>Itens</th><th>Status</th><th class="num">Total</th><th class="num">Pago</th><th class="num">Saldo</th><th>Ações</th></tr></thead><tbody>'+
    sales.map(function(s){
      var t=saleTotals(s);
      return '<tr><td>'+fmtDate(s.date)+'</td><td><strong>'+esc(clientName(s.clientId))+'</strong>'+(s.notes?'<br><small style="color:var(--muted)">'+esc(s.notes)+'</small>':'')+'</td>'+
      '<td>'+(s.items||[]).map(function(i){return esc(i.name)+' ×'+i.qty;}).join('<br>')+'</td><td>'+statusPill(s.status)+'</td>'+
      '<td class="num">'+money(t.total)+'</td><td class="num">'+money(t.paid)+'</td>'+
      '<td class="num"><strong style="color:'+(t.balance>0.004?'var(--danger)':t.balance<-0.004?'var(--ok)':'inherit')+'">'+money(t.balance)+'</strong>'+(t.change>0?'<br><small>troco/crédito '+money(t.change)+'</small>':'')+'</td>'+
      '<td><div class="actions"><button class="btn btn-sm" data-action="sale-open" data-id="'+s.id+'">Abrir / editar</button>'+
      (s.status==='aberta'?'<button class="btn btn-sm btn-ok" data-action="sale-conclude" data-id="'+s.id+'">Concluir</button>':'')+
      (s.status==='concluida'?'<button class="btn btn-sm" data-action="sale-reopen" data-id="'+s.id+'">Reabrir</button>':'')+
      (s.status!=='cancelada'?'<button class="btn btn-sm btn-danger" data-action="sale-cancel" data-id="'+s.id+'">Cancelar</button>':'')+
      '</div></td></tr>';
    }).join('')+'</tbody></table></div>';
  if(debtors.length){
    h+='<div class="section-head"><h2>Devedoras (saldo em aberto)</h2></div><div class="table-wrap"><table><thead><tr><th>Cliente</th><th>Desde</th><th class="num">Saldo</th><th></th></tr></thead><tbody>'+
      debtors.map(function(s){return '<tr><td>'+esc(clientName(s.clientId))+'</td><td>'+fmtDate(s.date)+'</td><td class="num">'+money(saleTotals(s).balance)+'</td><td><button class="btn btn-sm" data-action="sale-open" data-id="'+s.id+'">Receber</button></td></tr>';}).join('')+
      '</tbody></table></div>';
  }
  return h;
}
function saleEditor(sale){
  var t=saleTotals(sale);
  var clientPkgs=state.clientPackages.filter(function(p){return p.clientId===sale.clientId&&p.status==='ativo'&&p.usedCredits<p.totalCredits;});
  var h='<section class="card" style="margin-top:16px;border-color:var(--gold)"><h2>Comanda — '+esc(clientName(sale.clientId))+' '+statusPill(sale.status)+'</h2>'+
    '<p class="hint">Adiantamento entra como pagamento normal. Ao concluir: produto baixa do estoque uma única vez e crédito de pacote é usado uma única vez, mesmo se editar e concluir de novo.</p>';
  h+='<form id="saleMetaForm" data-id="'+sale.id+'"><div class="form-grid">'+
    field('Cliente','<select name="clientId" required>'+options(state.clients,sale.clientId,function(c){return c.name;})+'</select>')+
    field('Data',input('date',sale.date,'date','required'))+
    field('Desconto (R$)',input('discount',sale.discount,'number','min="0" step="0.01"'))+
    field('Observações',input('notes',sale.notes||''))+
    '</div><div class="modal-foot" style="justify-content:flex-start"><button class="btn" type="submit">Salvar dados da comanda</button>'+
    '<button class="btn btn-ghost" type="button" data-action="sale-close-editor">Fechar editor</button></div></form>';
  h+='<div class="section-head"><h2>Itens</h2></div>';
  h+=(sale.items||[]).length?'<div class="table-wrap"><table><thead><tr><th>Item</th><th>Profissional</th><th class="num">Qtd.</th><th class="num">Preço</th><th>Comissão</th><th class="num">Subtotal</th><th></th></tr></thead><tbody>'+
    sale.items.map(function(i){
      var com=itemCommission(state,i);
      return '<tr><td><strong>'+esc(i.name)+'</strong><br><small style="color:var(--muted)">'+esc({service:'Serviço',product:'Produto',package:'Pacote',credit:'Crédito de pacote'}[i.type]||i.type)+'</small></td>'+
      '<td>'+esc(profName(i.professionalId))+'</td><td class="num">'+i.qty+'</td><td class="num">'+money(i.price)+'</td>'+
      '<td>'+(com>0?money(com)+' ('+(i.commissionRate||0)+'%)':'<span style="color:var(--muted)">sem comissão</span>')+'</td>'+
      '<td class="num">'+money(i.qty*i.price)+'</td>'+
      '<td><button class="btn btn-sm btn-danger" data-action="sale-item-remove" data-id="'+sale.id+'" data-item="'+i.id+'">Remover</button></td></tr>';
    }).join('')+'</tbody></table></div>':emptyState('🧾','Nenhum item ainda. Adicione serviço, produto, pacote ou crédito abaixo.');
  h+='<form id="saleItemForm" data-id="'+sale.id+'" style="margin-top:14px"><div class="form-grid">'+
    field('Tipo','<select name="type" id="itemType"><option value="service">Serviço</option><option value="product">Produto</option><option value="package">Pacote (venda)</option><option value="credit">Usar crédito de pacote</option></select>')+
    field('Item','<select name="refId" id="itemRef">'+options(state.services.filter(function(s){return s.active;}),'',function(s){return s.name+' · '+money(s.price);})+'</select>')+
    field('Profissional','<select name="professionalId">'+options(state.professionals.filter(function(p){return p.active;}),'',function(p){return p.name;},'—')+'</select>')+
    field('Quantidade',input('qty',1,'number','min="1" step="1" required'))+
    field('Preço unitário (R$) — vazio usa o cadastro',input('price','','number','min="0" step="0.01" placeholder="automático"'))+
    field('Crédito de pacote da cliente','<select name="clientPackageId">'+options(clientPkgs,'',function(p){return p.name+' · restam '+(p.totalCredits-p.usedCredits);},clientPkgs.length?'Selecione (se for crédito)':'Sem créditos disponíveis')+'</select>')+
    '</div><div class="modal-foot" style="justify-content:flex-start"><button class="btn btn-primary" type="submit">+ Adicionar item</button>'+
    '<span style="color:var(--muted);font-size:13px">Comissão é definida pela regra da profissional (Tayna/Anaile sem percentual; Júlia 50% só no gel).</span></div></form>';
  h+='<div class="section-head"><h2>Pagamentos</h2></div>';
  h+=(sale.payments||[]).length?'<div class="table-wrap"><table><thead><tr><th>Data</th><th>Forma</th><th class="num">Parcelas</th><th class="num">Valor</th><th></th></tr></thead><tbody>'+
    sale.payments.map(function(p){return '<tr><td>'+fmtDate(p.date)+'</td><td>'+esc(p.method)+'</td><td class="num">'+(p.installments||1)+'x</td><td class="num">'+money(p.amount)+'</td>'+
      '<td><button class="btn btn-sm btn-danger" data-action="sale-pay-remove" data-id="'+sale.id+'" data-pay="'+p.id+'">Remover</button></td></tr>';}).join('')+
    '</tbody></table></div>':emptyState('💰','Nenhum pagamento ainda. Adiantamento também entra aqui.');
  h+='<form id="salePayForm" data-id="'+sale.id+'" style="margin-top:14px"><div class="form-grid">'+
    field('Forma de pagamento','<select name="method">'+state.settings.paymentMethods.map(function(m){return '<option>'+esc(m)+'</option>';}).join('')+'</select>')+
    field('Data',input('date',todayISO(),'date','required'))+
    field('Valor (R$)',input('amount',t.balance>0?t.balance.toFixed(2):'','number','min="0.01" step="0.01" required'))+
    field('Parcelas',input('installments',1,'number','min="1" step="1"'))+
    '</div><div class="modal-foot" style="justify-content:flex-start"><button class="btn btn-gold" type="submit">+ Registrar pagamento</button></div></form>';
  h+='<div class="grid grid-4" style="margin-top:16px">'+
    kpi('Subtotal',money(t.subtotal),'Desconto: '+money(sale.discount))+
    kpi('Total',money(t.total),'')+kpi('Pago',money(t.paid),'')+
    kpi(t.balance>=0?'Saldo a receber':'Troco / crédito',money(Math.abs(t.balance)),t.balance>0.004?'Comanda em aberto':t.balance<-0.004?'Cliente com crédito':'Quitada')+'</div>';
  h+='<div class="actions" style="margin-top:14px">'+
    (sale.status!=='concluida'?'<button class="btn btn-ok" data-action="sale-conclude" data-id="'+sale.id+'">✓ Concluir comanda</button>':'')+
    (sale.status==='concluida'?'<button class="btn" data-action="sale-reopen" data-id="'+sale.id+'">Reabrir</button>':'')+
    (sale.status!=='cancelada'?'<button class="btn btn-danger" data-action="sale-cancel" data-id="'+sale.id+'">Cancelar comanda</button>':'')+'</div></section>';
  return h;
}
function newSale(clientId,presetItem,appointmentId){
  var sale={id:uid(),date:todayISO(),clientId:clientId||(state.clients[0]&&state.clients[0].id)||'',status:'aberta',
    discount:0,notes:'',appointmentId:appointmentId||'',items:presetItem?[presetItem]:[],payments:[]};
  state.sales.unshift(sale);ui.editingSaleId=sale.id;saveState();return sale;
}

/* ---------- Clientes ---------- */
function renderClientes(){
  var q=norm(ui.clientSearch);
  var list=state.clients.filter(function(c){return !q||norm(c.name).indexOf(q)>=0||String(c.phone).indexOf(q)>=0;});
  var h='<div class="toolbar card" style="padding:14px">'+
    field('Buscar cliente','<input id="fClientSearch" value="'+esc(ui.clientSearch)+'" placeholder="Nome ou telefone">')+
    '<div class="spacer"></div><button class="btn btn-primary" data-action="client-new">+ Nova cliente</button></div>';
  if(ui.clientDetailId){
    var c=findById(state.clients,ui.clientDetailId);
    if(c)h+=clientDetail(c);
  }
  if(!list.length)return h+'<section class="card">'+emptyState('👩','Nenhuma cliente encontrada.')+'</section>';
  h+='<div class="table-wrap"><table><thead><tr><th>Cliente</th><th>Contato</th><th>Aniversário</th><th class="num">Saldo em aberto</th><th>Pacotes ativos</th><th>Ações</th></tr></thead><tbody>'+
    list.map(function(c){
      var balance=state.sales.filter(function(s){return s.clientId===c.id&&s.status==='aberta';})
        .reduce(function(a,s){return a+saleTotals(s).balance;},0);
      var pkgs=state.clientPackages.filter(function(p){return p.clientId===c.id&&p.status==='ativo';});
      var wa=waLink(c.phone,'Olá, '+c.name+'! Aqui é do Espaço de Beleza 💛');
      return '<tr><td><strong>'+esc(c.name)+'</strong>'+(c.notes?'<br><small style="color:var(--muted)">'+esc(c.notes)+'</small>':'')+'</td>'+
      '<td>'+esc(c.phone||'—')+'</td><td>'+(c.birthday?fmtDate(c.birthday):'—')+'</td>'+
      '<td class="num">'+money(balance)+'</td><td>'+(pkgs.length?pkgs.map(function(p){return esc(p.name)+' ('+(p.totalCredits-p.usedCredits)+' restantes)';}).join('<br>'):'—')+'</td>'+
      '<td><div class="actions"><button class="btn btn-sm" data-action="client-detail" data-id="'+c.id+'">Histórico</button>'+
      '<button class="btn btn-sm" data-action="client-edit" data-id="'+c.id+'">Editar</button>'+
      (wa?'<a class="btn btn-sm btn-ok" href="'+wa+'" target="_blank" rel="noopener">WhatsApp</a>':'')+
      '<button class="btn btn-sm btn-danger" data-action="client-delete" data-id="'+c.id+'">Excluir</button></div></td></tr>';
    }).join('')+'</tbody></table></div>';
  return h;
}
function clientDetail(c){
  var appts=state.appointments.filter(function(a){return a.clientId===c.id;}).sort(function(a,b){return a.date<b.date?1:-1;});
  var sales=state.sales.filter(function(s){return s.clientId===c.id;}).sort(function(a,b){return a.date<b.date?1:-1;});
  var pkgs=state.clientPackages.filter(function(p){return p.clientId===c.id;});
  var h='<section class="card" style="margin-bottom:16px;border-color:var(--gold)"><h2>'+esc(c.name)+'</h2>'+
    '<p class="hint">Contato: '+esc(c.phone||'—')+' · Aniversário: '+(c.birthday?fmtDate(c.birthday):'—')+'</p>'+
    (c.anamnesis?'<p><strong>Anamnese:</strong> '+esc(c.anamnesis)+'</p>':'')+
    '<div class="grid grid-2"><div><h3>Agendamentos</h3>'+(appts.length?appts.map(function(a){
      return '<p>'+fmtDate(a.date)+' '+esc(a.time)+' — '+esc(serviceName(a.serviceId))+' com '+esc(profName(a.professionalId))+' '+statusPill(a.status)+'</p>';}).join(''):'<p style="color:var(--muted)">Sem agendamentos.</p>')+'</div>'+
    '<div><h3>Compras / comandas</h3>'+(sales.length?sales.map(function(s){
      var t=saleTotals(s);return '<p>'+fmtDate(s.date)+' — '+money(t.total)+' (pago '+money(t.paid)+', saldo '+money(t.balance)+') '+statusPill(s.status)+'</p>';}).join(''):'<p style="color:var(--muted)">Sem compras.</p>')+
    '<h3>Pacotes</h3>'+(pkgs.length?pkgs.map(function(p){
      return '<p>'+esc(p.name)+' — '+(p.totalCredits-p.usedCredits)+' de '+p.totalCredits+' créditos restantes · validade '+fmtDate(p.validUntil)+' '+statusPill(p.status)+'</p>';}).join(''):'<p style="color:var(--muted)">Sem pacotes.</p>')+
    '</div></div><button class="btn btn-ghost" data-action="client-detail-close">Fechar histórico</button></section>';
  return h;
}
function clientForm(c){
  c=c||{};
  return '<div class="form-grid">'+
    field('Nome',input('name',c.name,'text','required'))+
    field('Telefone / WhatsApp',input('phone',c.phone,'tel','placeholder="5511999999999"'))+
    field('Aniversário',input('birthday',c.birthday,'date'))+
    field('Observações',input('notes',c.notes))+
    field('Anamnese','<textarea name="anamnesis" placeholder="Alergias, químicas anteriores, cuidados...">'+esc(c.anamnesis||'')+'</textarea>',true)+
    '</div>';
}

/* ---------- Profissionais / Serviços / Fornecedores (CRUD) ---------- */
function renderProfissionais(){
  var h='<div class="alert alert-info">Regras atuais: <strong>Tayna e Anaile</strong> são assalariadas, sem percentual. <strong>Júlia</strong> recebe 50% somente em unha de gel, manutenção de gel e extensão de unha — nunca mão/pé normal.</div>';
  h+='<div class="toolbar"><div class="spacer"></div><button class="btn btn-primary" data-action="prof-new">+ Nova profissional</button></div>';
  h+='<div class="table-wrap"><table><thead><tr><th>Profissional</th><th>Especialidades</th><th>Horários</th><th>Regra de comissão</th><th>Status</th><th>Ações</th></tr></thead><tbody>'+
    state.professionals.map(function(p){
      var rule=p.commissionType==='none'?'Sem percentual (assalariada)':p.commissionType==='gel50'?'50% só em gel (unha/manutenção/extensão)':'Percentual padrão '+(p.commissionRate||0)+'%';
      return '<tr><td><strong>'+esc(p.name)+'</strong><br><small style="color:var(--muted)">'+esc(p.role||'')+'</small></td><td>'+esc(p.specialties||'')+'</td><td>'+esc(p.hours||'')+'</td><td>'+esc(rule)+'</td>'+
      '<td>'+statusPill(p.active?'ativo':'inativo')+'</td><td><div class="actions"><button class="btn btn-sm" data-action="prof-edit" data-id="'+p.id+'">Editar</button>'+
      '<button class="btn btn-sm btn-danger" data-action="prof-delete" data-id="'+p.id+'">Excluir</button></div></td></tr>';
    }).join('')+'</tbody></table></div>';
  return h;
}
function profForm(p){
  p=p||{active:true,commissionType:'custom',commissionRate:0};
  return '<div class="form-grid">'+
    field('Nome',input('name',p.name,'text','required'))+
    field('Função',input('role',p.role))+
    field('Especialidades',input('specialties',p.specialties))+
    field('Horários',input('hours',p.hours,'text','placeholder="09:00–18:00"'))+
    field('Regra de comissão','<select name="commissionType">'+
      [['none','Sem percentual (assalariada)'],['gel50','50% só em gel'],['custom','Percentual padrão']].map(function(o){
        return '<option value="'+o[0]+'"'+(p.commissionType===o[0]?' selected':'')+'>'+o[1]+'</option>';}).join('')+'</select>')+
    field('Percentual padrão (%)',input('commissionRate',p.commissionRate,'number','min="0" max="100" step="0.5"'))+
    '<label class="check"><input type="checkbox" name="active"'+(p.active?' checked':'')+'> Ativa</label>'+
    '</div>';
}
function renderServicos(){
  var h='<div class="alert alert-info">Preços e durações abaixo são um <strong>cadastro inicial editável</strong> — ajuste para os valores reais do salão.</div>';
  h+='<div class="toolbar"><div class="spacer"></div><button class="btn btn-primary" data-action="service-new">+ Novo serviço</button></div>';
  h+='<div class="table-wrap"><table><thead><tr><th>Serviço</th><th>Categoria</th><th class="num">Duração</th><th class="num">Preço</th><th class="num">Comissão padrão</th><th>Gel (Júlia 50%)</th><th>Status</th><th>Ações</th></tr></thead><tbody>'+
    state.services.map(function(s){
      return '<tr><td><strong>'+esc(s.name)+'</strong></td><td>'+esc(s.category)+'</td><td class="num">'+s.duration+' min</td><td class="num">'+money(s.price)+'</td>'+
      '<td class="num">'+(s.commissionRate||0)+'%</td><td>'+(s.gelEligible?'<span class="pill pill-brand">Sim</span>':'—')+'</td><td>'+statusPill(s.active?'ativo':'inativo')+'</td>'+
      '<td><div class="actions"><button class="btn btn-sm" data-action="service-edit" data-id="'+s.id+'">Editar</button>'+
      '<button class="btn btn-sm btn-danger" data-action="service-delete" data-id="'+s.id+'">Excluir</button></div></td></tr>';
    }).join('')+'</tbody></table></div>';
  return h;
}
function serviceForm(s){
  s=s||{duration:60,price:0,commissionRate:0,active:true};
  return '<div class="form-grid">'+
    field('Nome',input('name',s.name,'text','required'))+
    field('Categoria',input('category',s.category))+
    field('Duração (min)',input('duration',s.duration,'number','min="5" step="5" required'))+
    field('Preço (R$)',input('price',s.price,'number','min="0" step="0.01" required'))+
    field('Comissão padrão (%)',input('commissionRate',s.commissionRate,'number','min="0" max="100" step="0.5"'))+
    '<label class="check"><input type="checkbox" name="gelEligible"'+(s.gelEligible?' checked':'')+'> Serviço de gel (comissão 50% da Júlia)</label>'+
    '<label class="check"><input type="checkbox" name="active"'+(s.active?' checked':'')+'> Ativo</label>'+
    '</div>';
}
function renderFornecedores(){
  var h='<div class="toolbar"><div class="spacer"></div><button class="btn btn-primary" data-action="supplier-new">+ Novo fornecedor</button></div>';
  if(!state.suppliers.length)return h+'<section class="card">'+emptyState('🚚','Nenhum fornecedor cadastrado.')+'</section>';
  h+='<div class="table-wrap"><table><thead><tr><th>Fornecedor</th><th>Contato</th><th>Produtos vinculados</th><th>Observações</th><th>Ações</th></tr></thead><tbody>'+
    state.suppliers.map(function(s){
      var prods=state.products.filter(function(p){return p.supplierId===s.id;});
      return '<tr><td><strong>'+esc(s.name)+'</strong></td><td>'+esc(s.contact||'')+(s.email?'<br>'+esc(s.email):'')+'</td>'+
      '<td>'+(prods.length?prods.map(function(p){return esc(p.name);}).join('<br>'):'—')+'</td><td>'+esc(s.notes||'')+'</td>'+
      '<td><div class="actions"><button class="btn btn-sm" data-action="supplier-edit" data-id="'+s.id+'">Editar</button>'+
      '<button class="btn btn-sm btn-danger" data-action="supplier-delete" data-id="'+s.id+'">Excluir</button></div></td></tr>';
    }).join('')+'</tbody></table></div>';
  return h;
}
function supplierForm(s){
  s=s||{};
  return '<div class="form-grid">'+field('Nome',input('name',s.name,'text','required'))+
    field('Contato / telefone',input('contact',s.contact))+field('E-mail',input('email',s.email,'email'))+
    field('Observações',input('notes',s.notes))+'</div>';
}

/* ---------- Produtos / Estoque ---------- */
function renderProdutos(){
  var q=norm(ui.productSearch);
  var list=state.products.filter(function(p){return !q||norm(p.name).indexOf(q)>=0||norm(p.category).indexOf(q)>=0;});
  var stockValue=state.products.reduce(function(a,p){return a+(Number(p.qty)||0)*(Number(p.cost)||0);},0);
  var alerts=state.products.filter(function(p){return p.active&&p.qty<=p.min;});
  var h='<div class="grid grid-3">'+kpi('Produtos cadastrados',state.products.length,'')+
    kpi('Valor em estoque (custo)',money(stockValue),'Posição registrada, não é contagem física')+
    kpi('Alertas de estoque',alerts.length,'Zerados, baixos ou negativos')+'</div>';
  h+='<div class="toolbar card" style="padding:14px;margin-top:16px">'+
    field('Buscar produto','<input id="fProductSearch" value="'+esc(ui.productSearch)+'" placeholder="Nome ou categoria">')+
    '<div class="spacer"></div><button class="btn" data-action="stock-move-new">⇄ Entrada / saída / ajuste</button>'+
    '<button class="btn btn-primary" data-action="product-new">+ Novo produto</button></div>';
  if(!list.length)h+='<section class="card">'+emptyState('🧴','Nenhum produto encontrado.')+'</section>';
  else h+='<div class="table-wrap"><table><thead><tr><th>Produto</th><th>Categoria</th><th>Fornecedor</th><th class="num">Custo</th><th class="num">Preço</th><th class="num">Qtd.</th><th class="num">Mínimo</th><th>Situação</th><th>Catálogo</th><th>Ações</th></tr></thead><tbody>'+
    list.map(function(p){
      var sup=findById(state.suppliers,p.supplierId);
      return '<tr><td><strong>'+esc(p.name)+'</strong>'+(p.active?'':' <span class="pill pill-muted">inativo</span>')+'</td><td>'+esc(p.category)+'</td><td>'+esc(sup?sup.name:'—')+'</td>'+
      '<td class="num">'+money(p.cost)+'</td><td class="num">'+money(p.price)+'</td><td class="num"><strong>'+p.qty+'</strong></td><td class="num">'+p.min+'</td>'+
      '<td>'+stockPill(p)+'</td><td>'+(p.catalog?'Sim':'Não')+'</td>'+
      '<td><div class="actions"><button class="btn btn-sm" data-action="product-edit" data-id="'+p.id+'">Editar</button>'+
      '<button class="btn btn-sm btn-danger" data-action="product-delete" data-id="'+p.id+'">Excluir</button></div></td></tr>';
    }).join('')+'</tbody></table></div>';
  h+='<div class="section-head"><h2>Histórico de movimentações</h2></div>';
  h+=state.stockMoves.length?'<div class="table-wrap"><table><thead><tr><th>Data</th><th>Produto</th><th>Tipo</th><th class="num">Qtd.</th><th>Motivo</th></tr></thead><tbody>'+
    state.stockMoves.slice(0,50).map(function(m){
      var p=findById(state.products,m.productId);
      return '<tr><td>'+fmtDate(m.date)+'</td><td>'+esc(p?p.name:'(excluído)')+'</td><td>'+esc(m.type)+'</td><td class="num">'+m.qty+'</td><td>'+esc(m.reason||'')+'</td></tr>';
    }).join('')+'</tbody></table></div>':emptyState('⇄','Sem movimentações registradas.');
  return h;
}
function productForm(p){
  p=p||{cost:0,price:0,qty:0,min:0,catalog:false,active:true};
  return '<div class="form-grid">'+
    field('Nome',input('name',p.name,'text','required'))+
    field('Categoria',input('category',p.category))+
    field('Custo (R$)',input('cost',p.cost,'number','min="0" step="0.01"'))+
    field('Preço de venda (R$)',input('price',p.price,'number','min="0" step="0.01"'))+
    field('Quantidade em estoque',input('qty',p.qty,'number','step="1"'))+
    field('Estoque mínimo',input('min',p.min,'number','min="0" step="1"'))+
    field('Fornecedor','<select name="supplierId">'+options(state.suppliers,p.supplierId,function(s){return s.name;},'—')+'</select>')+
    '<label class="check"><input type="checkbox" name="catalog"'+(p.catalog?' checked':'')+'> Mostrar no catálogo público</label>'+
    '<label class="check"><input type="checkbox" name="active"'+(p.active?' checked':'')+'> Ativo</label>'+
    '</div>';
}

/* ---------- Pacotes ---------- */
function renderPacotes(){
  var h='<div class="toolbar"><div class="spacer"></div>'+
    '<button class="btn" data-action="package-template-new">+ Modelo de pacote</button>'+
    '<button class="btn btn-primary" data-action="package-activate">+ Vender / ativar para cliente</button></div>';
  h+='<div class="section-head"><h2>Modelos de pacote</h2></div>';
  h+=state.packageTemplates.length?'<div class="catalog">'+state.packageTemplates.map(function(t){
    return '<div class="item"><strong>'+esc(t.name)+'</strong><div style="color:var(--muted);font-size:13px">'+t.credits+' créditos de '+esc(serviceName(t.serviceId))+' · validade '+t.validityDays+' dias</div>'+
    '<div class="price">'+money(t.price)+'</div><div class="actions"><button class="btn btn-sm" data-action="package-template-edit" data-id="'+t.id+'">Editar</button>'+
    '<button class="btn btn-sm btn-danger" data-action="package-template-delete" data-id="'+t.id+'">Excluir</button></div></div>';
  }).join('')+'</div>':emptyState('🎁','Nenhum modelo de pacote.');
  h+='<div class="section-head"><h2>Pacotes das clientes</h2></div>';
  if(!state.clientPackages.length)return h+'<section class="card">'+emptyState('🎁','Nenhum pacote ativado ainda.')+'</section>';
  h+='<div class="table-wrap"><table><thead><tr><th>Cliente</th><th>Pacote</th><th>Créditos</th><th>Validade</th><th>Status</th><th>Histórico</th><th>Ações</th></tr></thead><tbody>'+
    state.clientPackages.map(function(p){
      var remaining=p.totalCredits-p.usedCredits;
      var pct=p.totalCredits?Math.round(p.usedCredits/p.totalCredits*100):0;
      var expired=p.validUntil<todayISO()&&p.status==='ativo';
      return '<tr><td><strong>'+esc(clientName(p.clientId))+'</strong></td><td>'+esc(p.name)+'</td>'+
      '<td><strong>'+remaining+' restantes</strong> de '+p.totalCredits+' ('+p.usedCredits+' usados)<div class="progress" style="margin-top:5px"><i style="width:'+pct+'%"></i></div></td>'+
      '<td>'+fmtDate(p.validUntil)+(expired?' <span class="pill pill-danger">vencido</span>':'')+'</td><td>'+statusPill(p.status)+'</td>'+
      '<td><small>'+(p.history||[]).slice(0,4).map(function(x){return fmtDate(x.date)+' — '+esc(x.note);}).join('<br>')+'</small></td>'+
      '<td><div class="actions">'+(p.status==='ativo'&&remaining>0?'<button class="btn btn-sm" data-action="package-use" data-id="'+p.id+'">Usar 1 crédito</button>':'')+
      '<button class="btn btn-sm btn-danger" data-action="package-delete" data-id="'+p.id+'">Excluir</button></div></td></tr>';
    }).join('')+'</tbody></table></div>';
  h+='<p style="color:var(--muted);font-size:13px">O uso de crédito também pode ser lançado dentro da comanda (item “Usar crédito de pacote”), sem baixar duas vezes.</p>';
  return h;
}
function packageTemplateForm(t){
  t=t||{credits:4,price:0,validityDays:90};
  return '<div class="form-grid">'+field('Nome do pacote',input('name',t.name,'text','required'))+
    field('Serviço', '<select name="serviceId" required>'+options(state.services,t.serviceId,function(s){return s.name;})+'</select>')+
    field('Créditos',input('credits',t.credits,'number','min="1" step="1" required'))+
    field('Preço (R$)',input('price',t.price,'number','min="0" step="0.01" required'))+
    field('Validade (dias)',input('validityDays',t.validityDays,'number','min="1" step="1"'))+'</div>';
}

/* ---------- Financeiro ---------- */
function paymentsInPeriod(from,to){
  var rows=[];
  state.sales.forEach(function(s){
    if(s.status==='cancelada')return;
    (s.payments||[]).forEach(function(p){
      if(p.date>=from&&p.date<=to)rows.push({date:p.date,method:p.method,amount:Number(p.amount)||0,clientId:s.clientId,saleId:s.id,installments:p.installments||1});
    });
  });
  return rows.sort(function(a,b){return a.date<b.date?-1:1;});
}
function renderFinanceiro(){
  var pays=paymentsInPeriod(ui.finFrom,ui.finTo);
  var revenue=pays.reduce(function(a,p){return a+p.amount;},0);
  var expenses=state.expenses.filter(function(e){return e.date>=ui.finFrom&&e.date<=ui.finTo;});
  var paidExp=expenses.filter(function(e){return e.status==='pago';}).reduce(function(a,e){return a+(Number(e.amount)||0);},0);
  var pendingExp=state.expenses.filter(function(e){return e.status==='pendente';});
  var receivable=state.sales.filter(function(s){return s.status==='aberta';})
    .reduce(function(a,s){return a+Math.max(0,saleTotals(s).balance);},0);
  var byMethod={};pays.forEach(function(p){byMethod[p.method]=(byMethod[p.method]||0)+p.amount;});
  var h='<div class="toolbar card" style="padding:14px">'+
    field('De','<input type="date" id="fFinFrom" value="'+ui.finFrom+'">')+
    field('Até','<input type="date" id="fFinTo" value="'+ui.finTo+'">')+
    '<div class="spacer"></div><button class="btn btn-primary" data-action="expense-new">+ Nova despesa</button></div>';
  h+='<div class="grid grid-4">'+kpi('Receitas no período',money(revenue),'Pagamentos de comandas')+
    kpi('Despesas pagas',money(paidExp),'No período')+
    kpi('Fluxo do período',money(revenue-paidExp),'Receitas − despesas pagas')+
    kpi('A receber',money(receivable),'Saldos de comandas abertas')+'</div>';
  h+='<div class="grid grid-2" style="margin-top:16px"><section class="card"><h2>Receitas por forma de pagamento</h2>'+
    (Object.keys(byMethod).length?'<div class="table-wrap"><table><thead><tr><th>Forma</th><th class="num">Total</th></tr></thead><tbody>'+
      Object.keys(byMethod).sort().map(function(m){return '<tr><td>'+esc(m)+'</td><td class="num">'+money(byMethod[m])+'</td></tr>';}).join('')+
      '</tbody></table></div>':emptyState('💰','Sem receitas no período.'))+
    '<div class="section-head"><h2>Contas a pagar (pendentes)</h2></div>'+
    (pendingExp.length?pendingExp.map(function(e){
      return '<p>'+fmtDate(e.dueDate||e.date)+' — '+esc(e.description)+' · <strong>'+money(e.amount)+'</strong> '+
      ((e.dueDate||e.date)<todayISO()?'<span class="pill pill-danger">vencida</span>':'')+
      ' <button class="btn btn-sm btn-ok" data-action="expense-pay" data-id="'+e.id+'">Marcar paga</button></p>';}).join(''):'<p style="color:var(--muted)">Nada pendente. 🎉</p>')+
    '</section>';
  h+='<section class="card"><h2>Fechamento / resumo do período</h2>'+
    '<p>Período: <strong>'+fmtDate(ui.finFrom)+' a '+fmtDate(ui.finTo)+'</strong></p>'+
    '<p>Receitas: <strong>'+money(revenue)+'</strong><br>Despesas pagas: <strong>'+money(paidExp)+'</strong><br>'+
    'Fluxo: <strong>'+money(revenue-paidExp)+'</strong><br>A receber (comandas abertas): <strong>'+money(receivable)+'</strong><br>'+
    'A pagar (pendentes): <strong>'+money(pendingExp.reduce(function(a,e){return a+(Number(e.amount)||0);},0))+'</strong></p>'+
    '<p style="color:var(--muted);font-size:13px">Receita é o que foi recebido (pagamentos), não é lucro: custos não lançados não entram aqui.</p>'+
    '<div class="actions"><button class="btn" data-action="fin-csv">⬇ Exportar CSV do período</button>'+
    '<button class="btn" onclick="window.print()">🖨 Imprimir</button></div></section></div>';
  h+='<div class="section-head"><h2>Despesas</h2></div>';
  h+=expenses.length?'<div class="table-wrap"><table><thead><tr><th>Data</th><th>Descrição</th><th>Categoria</th><th>Forma</th><th>Status</th><th class="num">Valor</th><th>Ações</th></tr></thead><tbody>'+
    expenses.slice().sort(function(a,b){return a.date<b.date?1:-1;}).map(function(e){
      return '<tr><td>'+fmtDate(e.date)+'</td><td><strong>'+esc(e.description)+'</strong></td><td>'+esc(e.category)+'</td><td>'+esc(e.method)+'</td><td>'+statusPill(e.status)+'</td>'+
      '<td class="num">'+money(e.amount)+'</td><td><div class="actions"><button class="btn btn-sm" data-action="expense-edit" data-id="'+e.id+'">Editar</button>'+
      '<button class="btn btn-sm btn-danger" data-action="expense-delete" data-id="'+e.id+'">Excluir</button></div></td></tr>';
    }).join('')+'</tbody></table></div>':emptyState('🧾','Sem despesas no período.');
  h+='<div class="section-head"><h2>Recebimentos do período</h2></div>';
  h+=pays.length?'<div class="table-wrap"><table><thead><tr><th>Data</th><th>Cliente</th><th>Forma</th><th class="num">Valor</th></tr></thead><tbody>'+
    pays.map(function(p){return '<tr><td>'+fmtDate(p.date)+'</td><td>'+esc(clientName(p.clientId))+'</td><td>'+esc(p.method)+(p.installments>1?' ('+p.installments+'x)':'')+'</td><td class="num">'+money(p.amount)+'</td></tr>';}).join('')+
    '</tbody></table></div>':emptyState('💰','Sem recebimentos no período.');
  return h;
}
function expenseForm(e){
  e=e||{date:todayISO(),dueDate:todayISO(),status:'pago',amount:0};
  var cats=['Operacional','Estrutura','Produtos','Equipe','Marketing','Impostos','Outros'];
  return '<div class="form-grid">'+
    field('Descrição',input('description',e.description,'text','required'))+
    field('Categoria','<select name="category">'+cats.map(function(c){return '<option'+(e.category===c?' selected':'')+'>'+c+'</option>';}).join('')+'</select>')+
    field('Valor (R$)',input('amount',e.amount,'number','min="0.01" step="0.01" required'))+
    field('Forma de pagamento','<select name="method">'+state.settings.paymentMethods.map(function(m){return '<option'+(e.method===m?' selected':'')+'>'+esc(m)+'</option>';}).join('')+'</select>')+
    field('Data',input('date',e.date,'date','required'))+
    field('Vencimento',input('dueDate',e.dueDate||e.date,'date'))+
    field('Status','<select name="status"><option value="pago"'+(e.status==='pago'?' selected':'')+'>Pago</option><option value="pendente"'+(e.status==='pendente'?' selected':'')+'>Pendente (a pagar)</option></select>')+
    '</div>';
}

/* ---------- Comissões ---------- */
function commissionRows(from,to){
  var rows=[];
  state.sales.forEach(function(s){
    if(s.status==='cancelada'||s.date<from||s.date>to)return;
    (s.items||[]).forEach(function(i){
      var com=itemCommission(state,i);
      if(com>0)rows.push({saleId:s.id,itemId:i.id,date:s.date,clientId:s.clientId,professionalId:i.professionalId,
        itemName:i.name,base:i.qty*i.price,rate:i.commissionRate,commission:com,
        paid:!!state.commissionPaid[s.id+':'+i.id]});
    });
  });
  return rows.sort(function(a,b){return a.date<b.date?-1:1;});
}
function renderComissoes(){
  var rows=commissionRows(ui.comFrom,ui.comTo);
  var h='<div class="alert alert-info">Tayna e Anaile não aparecem aqui (assalariadas, sem percentual). A Júlia só gera comissão em unha de gel, manutenção de gel e extensão de unha (50%).</div>';
  h+='<div class="toolbar card" style="padding:14px">'+
    field('De','<input type="date" id="fComFrom" value="'+ui.comFrom+'">')+
    field('Até','<input type="date" id="fComTo" value="'+ui.comTo+'">')+'</div>';
  h+='<div class="grid grid-4">'+state.professionals.map(function(p){
    var mine=rows.filter(function(r){return r.professionalId===p.id;});
    var total=mine.reduce(function(a,r){return a+r.commission;},0);
    var pending=mine.filter(function(r){return !r.paid;}).reduce(function(a,r){return a+r.commission;},0);
    return kpi(p.name,money(total),'Pendente: '+money(pending));
  }).join('')+'</div>';
  h+='<div class="section-head"><h2>Detalhe por item</h2></div>';
  h+=rows.length?'<div class="table-wrap"><table><thead><tr><th>Data</th><th>Profissional</th><th>Cliente</th><th>Item</th><th class="num">Base</th><th class="num">%</th><th class="num">Comissão</th><th>Status</th><th></th></tr></thead><tbody>'+
    rows.map(function(r){
      return '<tr><td>'+fmtDate(r.date)+'</td><td>'+esc(profName(r.professionalId))+'</td><td>'+esc(clientName(r.clientId))+'</td><td>'+esc(r.itemName)+'</td>'+
      '<td class="num">'+money(r.base)+'</td><td class="num">'+r.rate+'%</td><td class="num"><strong>'+money(r.commission)+'</strong></td>'+
      '<td>'+statusPill(r.paid?'pago':'pendente')+'</td>'+
      '<td><button class="btn btn-sm '+(r.paid?'':'btn-ok')+'" data-action="commission-toggle" data-key="'+r.saleId+':'+r.itemId+'">'+(r.paid?'Reabrir':'Marcar paga')+'</button></td></tr>';
    }).join('')+'</tbody></table></div>':emptyState('🤝','Nenhuma comissão no período. Lembrete: mão/pé normal da Júlia não gera comissão.');
  return h;
}

/* ---------- Relatórios ---------- */
function aggregate(rows,keyFn,valFn){
  var out={};
  rows.forEach(function(r){var k=keyFn(r);out[k]=(out[k]||0)+valFn(r);});
  return Object.keys(out).sort().map(function(k){return [k,out[k]];});
}
function reportData(from,to){
  var sales=state.sales.filter(function(s){return s.status!=='cancelada'&&s.date>=from&&s.date<=to;});
  var items=[];
  sales.forEach(function(s){(s.items||[]).forEach(function(i){items.push({sale:s,item:i,value:i.qty*i.price});});});
  var pays=paymentsInPeriod(from,to);
  return {
    sales:sales,
    byDay:aggregate(sales,function(s){return fmtDate(s.date);},function(s){return saleTotals(s).total;}),
    byProf:aggregate(items.filter(function(x){return x.item.professionalId;}),function(x){return profName(x.item.professionalId);},function(x){return x.value;}),
    byService:aggregate(items.filter(function(x){return x.item.type==='service';}),function(x){return x.item.name;},function(x){return x.value;}),
    byProduct:aggregate(items.filter(function(x){return x.item.type==='product';}),function(x){return x.item.name;},function(x){return x.value;}),
    byMethod:aggregate(pays,function(p){return p.method;},function(p){return p.amount;}),
    byClient:aggregate(sales,function(s){return clientName(s.clientId);},function(s){return saleTotals(s).total;}),
    totalSales:sales.reduce(function(a,s){return a+saleTotals(s).total;},0),
    totalReceived:pays.reduce(function(a,p){return a+p.amount;},0)
  };
}
function reportTable(title,rows){
  return '<section class="card"><h2>'+esc(title)+'</h2>'+
    (rows.length?'<div class="table-wrap"><table><thead><tr><th>Item</th><th class="num">Valor</th></tr></thead><tbody>'+
      rows.map(function(r){return '<tr><td>'+esc(r[0])+'</td><td class="num">'+money(r[1])+'</td></tr>';}).join('')+
      '</tbody></table></div>':emptyState('📊','Sem dados no período.'))+'</section>';
}
function renderRelatorios(){
  var d=reportData(ui.repFrom,ui.repTo);
  var h='<div class="toolbar card no-print" style="padding:14px">'+
    field('De','<input type="date" id="fRepFrom" value="'+ui.repFrom+'">')+
    field('Até','<input type="date" id="fRepTo" value="'+ui.repTo+'">')+
    '<div class="spacer"></div><button class="btn" data-action="report-csv">⬇ Exportar CSV</button>'+
    '<button class="btn" onclick="window.print()">🖨 Imprimir relatório</button></div>';
  h+='<div class="grid grid-3">'+kpi('Vendas no período',money(d.totalSales),d.sales.length+' comanda(s) não canceladas')+
    kpi('Recebido no período',money(d.totalReceived),'Pagamentos registrados')+
    kpi('Ticket médio',money(d.sales.length?d.totalSales/d.sales.length:0),'Por comanda')+'</div>';
  h+='<div class="grid grid-2" style="margin-top:16px">'+
    reportTable('Vendas por dia',d.byDay)+reportTable('Vendas por profissional',d.byProf)+
    reportTable('Vendas por serviço',d.byService)+reportTable('Vendas por produto',d.byProduct)+
    reportTable('Recebido por forma de pagamento',d.byMethod)+reportTable('Vendas por cliente',d.byClient)+'</div>';
  h+='<div class="section-head"><h2>Estoque atual</h2></div><div class="table-wrap"><table><thead><tr><th>Produto</th><th class="num">Qtd.</th><th class="num">Mínimo</th><th class="num">Valor (custo)</th><th>Situação</th></tr></thead><tbody>'+
    state.products.map(function(p){return '<tr><td>'+esc(p.name)+'</td><td class="num">'+p.qty+'</td><td class="num">'+p.min+'</td><td class="num">'+money(p.qty*p.cost)+'</td><td>'+stockPill(p)+'</td></tr>';}).join('')+
    '</tbody></table></div>';
  return h;
}

/* ---------- Marketing ---------- */
function renderMarketing(){
  var today=todayISO();
  var todays=state.appointments.filter(function(a){return a.date===today&&['agendado','confirmado','solicitado'].indexOf(a.status)>=0;})
    .sort(function(a,b){return a.time<b.time?-1:1;});
  var birthdays=state.clients.filter(function(c){return c.birthday&&c.birthday.slice(5)===today.slice(5);});
  var inactive=state.clients.map(function(c){
    var last=state.appointments.filter(function(a){return a.clientId===c.id&&a.status==='concluido';})
      .map(function(a){return a.date;}).sort().pop()||'';
    return {client:c,last:last};
  }).filter(function(x){return !x.last||x.last<addDays(today,-45);});
  function msgCard(title,text,phone){
    var wa=waLink(phone,text);
    return '<div class="card" style="margin-bottom:12px"><h3>'+esc(title)+'</h3>'+
      '<textarea class="copybox" readonly>'+esc(text)+'</textarea>'+
      '<div class="actions" style="margin-top:9px"><button class="btn btn-sm btn-primary" data-action="copy-text" data-text="'+esc(text)+'">Copiar texto</button>'+
      (wa?'<a class="btn btn-sm btn-ok" href="'+wa+'" target="_blank" rel="noopener">Abrir no WhatsApp</a>':'<span style="color:var(--muted);font-size:13px">Sem telefone cadastrado</span>')+'</div></div>';
  }
  var h='<div class="section-head" style="margin-top:0"><h2>Confirmações de hoje</h2></div>';
  h+=todays.length?todays.map(function(a){
    var c=findById(state.clients,a.clientId);
    return msgCard((a.clientName||clientName(a.clientId))+' · '+a.time+' · '+serviceName(a.serviceId),confirmationText(state,a),c?c.phone:'');
  }).join(''):emptyState('💬','Nenhum atendimento hoje para confirmar.');
  h+='<div class="section-head"><h2>Aniversariantes de hoje 🎂</h2></div>';
  var tplB=findById(state.templates,'tpl-2');
  h+=birthdays.length?birthdays.map(function(c){
    return msgCard(c.name,fillTemplate(tplB?tplB.text:'Parabéns, {cliente}!',{cliente:c.name}),c.phone);
  }).join(''):emptyState('🎂','Nenhuma aniversariante hoje.');
  h+='<div class="section-head"><h2>Clientes sem retorno (45+ dias)</h2></div>';
  var tplR=findById(state.templates,'tpl-3');
  h+=inactive.length?inactive.map(function(x){
    return msgCard(x.client.name+(x.last?' · último atendimento '+fmtDate(x.last):' · ainda sem atendimento concluído'),
      fillTemplate(tplR?tplR.text:'Olá, {cliente}!',{cliente:x.client.name}),x.client.phone);
  }).join(''):emptyState('💛','Todas as clientes voltaram recentemente.');
  h+='<div class="section-head"><h2>Modelos de mensagem</h2><div class="spacer"></div>'+
    '<button class="btn btn-primary" data-action="template-new">+ Novo modelo</button></div>';
  h+='<p style="color:var(--muted);font-size:13px">Variáveis disponíveis: {cliente} {servico} {data} {hora} {profissional}</p>';
  h+=state.templates.map(function(t){
    return '<div class="card" style="margin-bottom:12px"><h3>'+esc(t.name)+'</h3><p>'+esc(t.text)+'</p>'+
      '<div class="actions"><button class="btn btn-sm" data-action="template-edit" data-id="'+t.id+'">Editar</button>'+
      '<button class="btn btn-sm btn-danger" data-action="template-delete" data-id="'+t.id+'">Excluir</button></div></div>';
  }).join('');
  return h;
}

/* ---------- Configurações ---------- */
function renderConfiguracoes(){
  var s=state.settings;
  var h='<div class="alert alert-warn"><strong>Limites desta versão local:</strong> os dados ficam <strong>somente neste navegador</strong> (localStorage), sem sincronização entre aparelhos e sem login real — os usuários abaixo são apenas um cadastro demonstrativo. Não é seguro para produção com várias pessoas. A fase seguinte é login real + banco compartilhado (Firebase/Supabase), conforme o README.</div>';
  h+='<div class="grid grid-2"><section class="card"><h2>Dados do salão</h2>'+
    '<form id="settingsForm"><div class="form-grid">'+
    field('Nome do sistema',input('salonName',s.salonName,'text','required'))+
    field('Unidade',input('unit',s.unit))+
    field('Telefone / WhatsApp',input('phone',s.phone,'tel'))+
    field('Endereço',input('address',s.address))+
    field('Abre às',input('openTime',s.openTime,'time'))+
    field('Fecha às',input('closeTime',s.closeTime,'time'))+
    field('Dias de funcionamento',input('workDays',s.workDays))+
    field('Formas de pagamento (separadas por vírgula)',input('paymentMethods',s.paymentMethods.join(', ')),true)+
    '</div><div class="modal-foot" style="justify-content:flex-start"><button class="btn btn-primary" type="submit">Salvar configurações</button></div></form></section>';
  h+='<section class="card"><h2>Backup dos dados</h2><p class="hint">Exporte com frequência: limpar o navegador apaga os dados locais.</p>'+
    '<div class="actions"><button class="btn btn-gold" data-action="backup-export">⬇ Exportar backup (JSON)</button>'+
    '<label class="btn">⬆ Importar backup<input type="file" id="backupFile" accept="application/json" hidden></label>'+
    '<button class="btn btn-danger" data-action="backup-restore">Restaurar dados de exemplo</button></div>'+
    '<div class="section-head"><h2>Usuários e perfis (demonstrativo)</h2></div>'+
    '<p style="color:var(--muted);font-size:13px">Cadastro local apenas para desenhar os perfis. Não é login de verdade e não protege os dados.</p>'+
    (s.users.length?'<div class="table-wrap"><table><thead><tr><th>Usuário</th><th>Perfil</th><th></th></tr></thead><tbody>'+
      s.users.map(function(u){return '<tr><td>'+esc(u.name)+'</td><td>'+esc(u.profile)+'</td><td><button class="btn btn-sm btn-danger" data-action="user-delete" data-id="'+u.id+'">Excluir</button></td></tr>';}).join('')+
      '</tbody></table></div>':'')+
    '<form id="userForm" style="margin-top:12px"><div class="form-grid">'+
    field('Nome do usuário',input('name','','text','required'))+
    field('Perfil','<select name="profile"><option>Administrador</option><option>Recepção</option><option>Profissional</option><option>Financeiro</option></select>')+
    '</div><div class="modal-foot" style="justify-content:flex-start"><button class="btn" type="submit">+ Adicionar usuário (demo)</button></div></form>'+
    '</section></div>';
  h+='<section class="card" style="margin-top:16px"><h2>Próximos passos para produção</h2>'+
    '<ol><li>Publicar esta versão no GitHub Pages para testar telas e fluxos.</li>'+
    '<li>Criar projeto Firebase ou Supabase: login real (e-mail/senha), banco compartilhado e regras de acesso por perfil.</li>'+
    '<li>Trocar <code>loadState()/saveState()</code> por chamadas à API, mantendo as telas e regras.</li>'+
    '<li>Agendamento online público com link próprio e confirmação automática.</li>'+
    '<li>Backups automáticos e registro de quem alterou cada comanda.</li></ol></section>';
  return h;
}

/* ---------- Navegação e eventos ---------- */
var RENDERERS={inicio:renderInicio,agenda:renderAgenda,online:renderOnline,vendas:renderVendas,
  clientes:renderClientes,profissionais:renderProfissionais,servicos:renderServicos,produtos:renderProdutos,
  pacotes:renderPacotes,financeiro:renderFinanceiro,comissoes:renderComissoes,relatorios:renderRelatorios,
  marketing:renderMarketing,fornecedores:renderFornecedores,configuracoes:renderConfiguracoes};

function render(){
  var sec=SECTIONS.filter(function(s){return s[0]===currentSection;})[0]||SECTIONS[0];
  document.getElementById('pageTitle').textContent=sec[1];
  document.getElementById('pageSub').textContent=sec[3];
  document.getElementById('brandUnit').textContent=state.settings.unit||'';
  document.getElementById('nav').innerHTML=SECTIONS.map(function(s){
    return '<button data-goto="'+s[0]+'" class="'+(s[0]===currentSection?'active':'')+'" '+(s[0]===currentSection?'aria-current="page"':'')+'><span class="ic" aria-hidden="true">'+s[2]+'</span>'+esc(s[1])+'</button>';
  }).join('');
  document.getElementById('main').innerHTML=RENDERERS[currentSection]();
}
function goto(section){
  currentSection=section;render();
  document.getElementById('sidebar').classList.remove('open');
  window.scrollTo({top:0});
}
function refresh(){saveState();render();}

function crudModal(title,sub,formHtml,apply){
  openModal(title,sub,formHtml,function(data){
    if(apply(data)===false)return false;
    refresh();toast('Salvo com sucesso.');return true;
  });
}
function deleteWithConfirm(list,id,label){
  if(!confirmAction('Excluir '+label+'? Esta ação não pode ser desfeita.'))return;
  var idx=list.findIndex(function(x){return x.id===id;});
  if(idx>=0)list.splice(idx,1);
  refresh();toast('Excluído.');
}

function handleAction(action,el){
  var id=el.getAttribute('data-id');
  switch(action){
    case 'modal-close':closeModal();break;
    case 'modal-back':if(el===event.target)closeModal();break;
    case 'agenda-view':ui.agendaView=el.getAttribute('data-view');render();break;
    case 'appt-new':crudModal('Novo agendamento','Conflitos de horário pedem confirmação de encaixe.',apptForm(null),function(d){return saveAppointment(null,d);});break;
    case 'appt-edit':{var a=findById(state.appointments,id);if(a)crudModal('Editar / remarcar','Altere data/hora para remarcar.',apptForm(a),function(d){return saveAppointment(a,d);});break;}
    case 'appt-status':{var ap=findById(state.appointments,id);if(ap){ap.status=el.getAttribute('data-status');refresh();toast('Atendimento atualizado: '+ap.status+'.');}break;}
    case 'appt-copy':{var ac=findById(state.appointments,id);if(ac)copyText(confirmationText(state,ac));break;}
    case 'copy-text':copyText(el.getAttribute('data-text')||'');break;
    case 'appt-to-sale':{
      var at=findById(state.appointments,id);if(!at)break;
      var svc=findById(state.services,at.serviceId);
      var dc=defaultCommission(state,at.professionalId,'service',at.serviceId,svc?svc.name:'');
      var sale=newSale(at.clientId,{id:uid(),type:'service',refId:at.serviceId,name:svc?svc.name:'Serviço',
        professionalId:at.professionalId,qty:1,price:svc?svc.price:0,commissionEnabled:dc.enabled,commissionRate:dc.rate},at.id);
      if(!sale.clientId){toast('Cadastre a cliente antes de gerar a comanda.','err');break;}
      goto('vendas');toast('Comanda gerada a partir do atendimento.');break;}
    case 'catalog-contact':copyText('Olá! Tenho interesse em: '+el.getAttribute('data-name')+'. Pode me passar mais informações? 💛');break;
    case 'sale-new':{
      if(!state.clients.length){toast('Cadastre uma cliente primeiro.','err');goto('clientes');break;}
      newSale(state.clients[0].id,null,'');goto('vendas');toast('Nova comanda criada. Adicione itens e pagamentos.');break;}
    case 'sale-open':ui.editingSaleId=id;render();window.scrollTo({top:0,behavior:'smooth'});break;
    case 'sale-close-editor':ui.editingSaleId='';render();break;
    case 'sale-conclude':{var sc=findById(state.sales,id);if(sc){concludeSale(state,sc);refresh();toast('Comanda concluída. Estoque/créditos baixados uma única vez.');}break;}
    case 'sale-reopen':{var sr=findById(state.sales,id);if(sr){sr.status='aberta';refresh();toast('Comanda reaberta (baixas já feitas não duplicam ao concluir de novo).');}break;}
    case 'sale-cancel':{var sx=findById(state.sales,id);if(sx&&confirmAction('Cancelar esta comanda? Estoque e créditos serão estornados.')){cancelSale(state,sx);refresh();toast('Comanda cancelada e estornos feitos.');}break;}
    case 'sale-item-remove':{var si=findById(state.sales,id);if(si){si.items=si.items.filter(function(i){return i.id!==el.getAttribute('data-item');});refresh();}break;}
    case 'sale-pay-remove':{var sp=findById(state.sales,id);if(sp){sp.payments=sp.payments.filter(function(p){return p.id!==el.getAttribute('data-pay');});refresh();}break;}
    case 'client-new':crudModal('Nova cliente','',clientForm(null),function(d){
      if(!d.name.trim())return false;
      state.clients.push({id:uid(),name:d.name.trim(),phone:d.phone||'',birthday:d.birthday||'',notes:d.notes||'',anamnesis:d.anamnesis||''});});break;
    case 'client-edit':{var ce=findById(state.clients,id);if(ce)crudModal('Editar cliente','',clientForm(ce),function(d){
      ce.name=d.name.trim();ce.phone=d.phone||'';ce.birthday=d.birthday||'';ce.notes=d.notes||'';ce.anamnesis=d.anamnesis||'';});break;}
    case 'client-delete':deleteWithConfirm(state.clients,id,'esta cliente');break;
    case 'client-detail':ui.clientDetailId=id;render();window.scrollTo({top:0,behavior:'smooth'});break;
    case 'client-detail-close':ui.clientDetailId='';render();break;
    case 'prof-new':crudModal('Nova profissional','',profForm(null),function(d){
      state.professionals.push({id:uid(),name:d.name.trim(),role:d.role||'',specialties:d.specialties||'',hours:d.hours||'',active:!!d.active,commissionType:d.commissionType,commissionRate:num(d.commissionRate)});});break;
    case 'prof-edit':{var pe=findById(state.professionals,id);if(pe)crudModal('Editar profissional','',profForm(pe),function(d){
      pe.name=d.name.trim();pe.role=d.role||'';pe.specialties=d.specialties||'';pe.hours=d.hours||'';pe.active=!!d.active;pe.commissionType=d.commissionType;pe.commissionRate=num(d.commissionRate);});break;}
    case 'prof-delete':deleteWithConfirm(state.professionals,id,'esta profissional');break;
    case 'service-new':crudModal('Novo serviço','',serviceForm(null),function(d){
      state.services.push({id:uid(),name:d.name.trim(),category:d.category||'',duration:num(d.duration)||60,price:num(d.price),commissionRate:num(d.commissionRate),gelEligible:!!d.gelEligible,active:!!d.active});});break;
    case 'service-edit':{var se=findById(state.services,id);if(se)crudModal('Editar serviço','',serviceForm(se),function(d){
      se.name=d.name.trim();se.category=d.category||'';se.duration=num(d.duration)||60;se.price=num(d.price);se.commissionRate=num(d.commissionRate);se.gelEligible=!!d.gelEligible;se.active=!!d.active;});break;}
    case 'service-delete':deleteWithConfirm(state.services,id,'este serviço');break;
    case 'supplier-new':crudModal('Novo fornecedor','',supplierForm(null),function(d){
      state.suppliers.push({id:uid(),name:d.name.trim(),contact:d.contact||'',email:d.email||'',notes:d.notes||''});});break;
    case 'supplier-edit':{var sue=findById(state.suppliers,id);if(sue)crudModal('Editar fornecedor','',supplierForm(sue),function(d){
      sue.name=d.name.trim();sue.contact=d.contact||'';sue.email=d.email||'';sue.notes=d.notes||'';});break;}
    case 'supplier-delete':deleteWithConfirm(state.suppliers,id,'este fornecedor');break;
    case 'product-new':crudModal('Novo produto','',productForm(null),function(d){
      state.products.push({id:uid(),name:d.name.trim(),category:d.category||'',cost:num(d.cost),price:num(d.price),qty:num(d.qty),min:num(d.min),supplierId:d.supplierId||'',catalog:!!d.catalog,active:!!d.active});});break;
    case 'product-edit':{var pre=findById(state.products,id);if(pre)crudModal('Editar produto','Editar a quantidade aqui é um ajuste direto; prefira Entrada/Saída/Ajuste para manter histórico.',productForm(pre),function(d){
      pre.name=d.name.trim();pre.category=d.category||'';pre.cost=num(d.cost);pre.price=num(d.price);pre.qty=num(d.qty);pre.min=num(d.min);pre.supplierId=d.supplierId||'';pre.catalog=!!d.catalog;pre.active=!!d.active;});break;}
    case 'product-delete':deleteWithConfirm(state.products,id,'este produto');break;
    case 'stock-move-new':crudModal('Movimentação de estoque','Entrada soma, saída subtrai, ajuste define a quantidade final.',
      '<div class="form-grid">'+field('Produto','<select name="productId" required>'+options(state.products,'',function(p){return p.name+' (atual: '+p.qty+')';})+'</select>')+
      field('Tipo','<select name="type"><option value="entrada">Entrada</option><option value="saida">Saída</option><option value="ajuste">Ajuste (quantidade final)</option></select>')+
      field('Quantidade',input('qty',1,'number','min="0" step="1" required'))+
      field('Motivo',input('reason','','text','placeholder="Compra, uso interno, contagem..."'))+'</div>',
      function(d){
        var p=findById(state.products,d.productId);if(!p)return false;
        var q=num(d.qty);
        if(d.type==='entrada')p.qty+=q;else if(d.type==='saida')p.qty-=q;else p.qty=q;
        state.stockMoves.unshift({id:uid(),date:todayISO(),productId:p.id,type:d.type,qty:q,reason:d.reason||'Movimentação manual'});
      });break;
    case 'package-template-new':crudModal('Novo modelo de pacote','',packageTemplateForm(null),function(d){
      state.packageTemplates.push({id:uid(),name:d.name.trim(),serviceId:d.serviceId,credits:num(d.credits)||1,price:num(d.price),validityDays:num(d.validityDays)||90});});break;
    case 'package-template-edit':{var te=findById(state.packageTemplates,id);if(te)crudModal('Editar modelo de pacote','',packageTemplateForm(te),function(d){
      te.name=d.name.trim();te.serviceId=d.serviceId;te.credits=num(d.credits)||1;te.price=num(d.price);te.validityDays=num(d.validityDays)||90;});break;}
    case 'package-template-delete':deleteWithConfirm(state.packageTemplates,id,'este modelo de pacote');break;
    case 'package-activate':crudModal('Vender / ativar pacote','Cria a comanda do pacote e, ao concluir, ativa os créditos da cliente.',
      '<div class="form-grid">'+field('Cliente','<select name="clientId" required>'+options(state.clients,'',function(c){return c.name;})+'</select>')+
      field('Pacote','<select name="templateId" required>'+options(state.packageTemplates,'',function(t){return t.name+' · '+money(t.price);})+'</select>')+'</div>',
      function(d){
        var tpl=findById(state.packageTemplates,d.templateId);if(!tpl)return false;
        newSale(d.clientId,{id:uid(),type:'package',refId:tpl.id,name:tpl.name,professionalId:'',qty:1,price:tpl.price,commissionEnabled:false,commissionRate:0},'');
        setTimeout(function(){goto('vendas');},0);
        toast('Comanda do pacote criada. Registre o pagamento e conclua para ativar os créditos.');
      });break;
    case 'package-use':{var pu=findById(state.clientPackages,id);
      if(pu&&pu.usedCredits<pu.totalCredits&&confirmAction('Usar 1 crédito de '+pu.name+' para '+clientName(pu.clientId)+'?')){
        pu.usedCredits+=1;pu.history.unshift({date:todayISO(),note:'Uso manual de 1 crédito',saleId:''});refresh();toast('Crédito usado. Restam '+(pu.totalCredits-pu.usedCredits)+'.');
      }break;}
    case 'package-delete':deleteWithConfirm(state.clientPackages,id,'este pacote da cliente');break;
    case 'expense-new':crudModal('Nova despesa','',expenseForm(null),function(d){
      state.expenses.push({id:uid(),date:d.date,description:d.description.trim(),category:d.category,amount:num(d.amount),method:d.method,status:d.status,dueDate:d.dueDate||d.date});});break;
    case 'expense-edit':{var ee=findById(state.expenses,id);if(ee)crudModal('Editar despesa','',expenseForm(ee),function(d){
      ee.date=d.date;ee.description=d.description.trim();ee.category=d.category;ee.amount=num(d.amount);ee.method=d.method;ee.status=d.status;ee.dueDate=d.dueDate||d.date;});break;}
    case 'expense-delete':deleteWithConfirm(state.expenses,id,'esta despesa');break;
    case 'expense-pay':{var ep=findById(state.expenses,id);if(ep){ep.status='pago';ep.date=todayISO();refresh();toast('Despesa marcada como paga.');}break;}
    case 'commission-toggle':{var key=el.getAttribute('data-key');
      if(state.commissionPaid[key])delete state.commissionPaid[key];else state.commissionPaid[key]=true;
      refresh();break;}
    case 'fin-csv':{
      var pays=paymentsInPeriod(ui.finFrom,ui.finTo);
      var rows=[['Tipo','Data','Descrição/Cliente','Categoria/Forma','Valor']];
      pays.forEach(function(p){rows.push(['Receita',fmtDate(p.date),clientName(p.clientId),p.method,p.amount.toFixed(2).replace('.',',')]);});
      state.expenses.filter(function(e){return e.date>=ui.finFrom&&e.date<=ui.finTo;})
        .forEach(function(e){rows.push(['Despesa ('+e.status+')',fmtDate(e.date),e.description,e.category+' / '+e.method,(-e.amount).toFixed(2).replace('.',',')]);});
      downloadFile('financeiro-'+ui.finFrom+'-a-'+ui.finTo+'.csv',toCSV(rows),'text/csv;charset=utf-8');
      toast('CSV do financeiro exportado.');break;}
    case 'report-csv':{
      var d=reportData(ui.repFrom,ui.repTo);
      var r=[['Relatório Agenda Natália Rodrigues',fmtDate(ui.repFrom)+' a '+fmtDate(ui.repTo)],[],
        ['Vendas no período',d.totalSales.toFixed(2).replace('.',',')],['Recebido no período',d.totalReceived.toFixed(2).replace('.',',')],[]];
      [['Vendas por dia',d.byDay],['Vendas por profissional',d.byProf],['Vendas por serviço',d.byService],
       ['Vendas por produto',d.byProduct],['Recebido por forma de pagamento',d.byMethod],['Vendas por cliente',d.byClient]]
      .forEach(function(block){r.push([block[0]]);block[1].forEach(function(row){r.push([row[0],row[1].toFixed(2).replace('.',',')]);});r.push([]);});
      r.push(['Estoque atual','Quantidade','Mínimo','Valor custo']);
      state.products.forEach(function(p){r.push([p.name,p.qty,p.min,(p.qty*p.cost).toFixed(2).replace('.',',')]);});
      downloadFile('relatorio-'+ui.repFrom+'-a-'+ui.repTo+'.csv',toCSV(r),'text/csv;charset=utf-8');
      toast('Relatório CSV exportado.');break;}
    case 'template-new':crudModal('Novo modelo de mensagem','Variáveis: {cliente} {servico} {data} {hora} {profissional}',
      '<div class="form-grid">'+field('Nome',input('name','','text','required'))+
      field('Texto','<textarea name="text" required></textarea>',true)+'</div>',
      function(d){state.templates.push({id:uid(),name:d.name.trim(),text:d.text});});break;
    case 'template-edit':{var tple=findById(state.templates,id);if(tple)crudModal('Editar modelo','Variáveis: {cliente} {servico} {data} {hora} {profissional}',
      '<div class="form-grid">'+field('Nome',input('name',tple.name,'text','required'))+
      field('Texto','<textarea name="text" required>'+esc(tple.text)+'</textarea>',true)+'</div>',
      function(d){tple.name=d.name.trim();tple.text=d.text;});break;}
    case 'template-delete':deleteWithConfirm(state.templates,id,'este modelo');break;
    case 'user-delete':deleteWithConfirm(state.settings.users,id,'este usuário demonstrativo');break;
    case 'backup-export':
      downloadFile('agenda-natalia-rodrigues-backup-'+todayISO()+'.json',JSON.stringify(state,null,2),'application/json');
      toast('Backup exportado. Guarde o arquivo em local seguro.');break;
    case 'backup-restore':
      if(confirmAction('Restaurar os dados de exemplo? Todos os dados atuais deste navegador serão apagados.')){
        state=seedState();ui.editingSaleId='';ui.clientDetailId='';refresh();toast('Dados de exemplo restaurados.');
      }break;
  }
}

function handleSubmit(form){
  var data=formData(form);
  if(form.id==='modalForm'){
    if(modalSubmit&&modalSubmit(data)!==false)closeModal();
    return;
  }
  if(form.id==='onlineForm'){
    var svc=findById(state.services,data.serviceId);
    var appt={id:uid(),clientId:'',clientName:data.clientName.trim(),serviceId:data.serviceId,
      professionalId:data.professionalId,date:data.date,time:data.time,duration:svc?svc.duration:60,
      status:'solicitado',notes:(data.notes||'')+(data.phone?' · WhatsApp: '+data.phone:''),source:'online'};
    var conflicts=appointmentsOverlap(state,appt,null);
    state.appointments.push(appt);saveState();
    toast(conflicts.length?'Solicitação enviada! Este horário pode estar ocupado — o salão confirma pelo WhatsApp.':'Solicitação enviada! Aguarde a confirmação do salão pelo WhatsApp.');
    goto('agenda');return;
  }
  if(form.id==='saleMetaForm'){
    var sale=findById(state.sales,form.getAttribute('data-id'));if(!sale)return;
    sale.clientId=data.clientId;sale.date=data.date;sale.discount=num(data.discount);sale.notes=data.notes||'';
    refresh();toast('Comanda atualizada.');return;
  }
  if(form.id==='saleItemForm'){
    var s2=findById(state.sales,form.getAttribute('data-id'));if(!s2)return;
    var type=data.type,item=null;
    if(type==='credit'){
      var pkg=findById(state.clientPackages,data.clientPackageId);
      if(!pkg){toast('Selecione um pacote com crédito disponível para esta cliente.','err');return;}
      item={id:uid(),type:'credit',refId:pkg.serviceId,clientPackageId:pkg.id,name:'Crédito: '+pkg.name,
        professionalId:data.professionalId||'',qty:1,price:0,commissionEnabled:false,commissionRate:0,creditApplied:false};
    }else{
      var ref=null,basePrice=0,name='';
      if(type==='service'){ref=findById(state.services,data.refId);name=ref?ref.name:'';basePrice=ref?ref.price:0;}
      if(type==='product'){ref=findById(state.products,data.refId);name=ref?ref.name:'';basePrice=ref?ref.price:0;}
      if(type==='package'){ref=findById(state.packageTemplates,data.refId);name=ref?ref.name:'';basePrice=ref?ref.price:0;}
      if(!ref){toast('Selecione o item.','err');return;}
      var dc=defaultCommission(state,data.professionalId||'',type,ref.id,name);
      /* Serviço com comissão padrão cadastrada só vale para profissional de percentual padrão */
      var prof=findById(state.professionals,data.professionalId||'');
      if(type==='service'&&prof&&prof.commissionType==='custom'&&ref.commissionRate>0){
        dc={enabled:true,rate:ref.commissionRate};
      }
      item={id:uid(),type:type,refId:ref.id,name:name,professionalId:data.professionalId||'',
        qty:Math.max(1,num(data.qty)||1),price:data.price!==''?num(data.price):basePrice,
        commissionEnabled:dc.enabled,commissionRate:dc.rate,stockDeductedQty:0};
    }
    s2.items.push(item);refresh();toast('Item adicionado à comanda.');return;
  }
  if(form.id==='salePayForm'){
    var s3=findById(state.sales,form.getAttribute('data-id'));if(!s3)return;
    if(num(data.amount)<=0){toast('Informe um valor de pagamento válido.','err');return;}
    s3.payments.push({id:uid(),method:data.method,date:data.date,amount:num(data.amount),installments:Math.max(1,num(data.installments)||1)});
    refresh();toast('Pagamento registrado.');return;
  }
  if(form.id==='settingsForm'){
    state.settings.salonName=data.salonName.trim();state.settings.unit=data.unit||'';
    state.settings.phone=data.phone||'';state.settings.address=data.address||'';
    state.settings.openTime=data.openTime||'09:00';state.settings.closeTime=data.closeTime||'18:00';
    state.settings.workDays=data.workDays||'';
    state.settings.paymentMethods=String(data.paymentMethods||'').split(',').map(function(m){return m.trim();}).filter(Boolean);
    if(!state.settings.paymentMethods.length)state.settings.paymentMethods=['Pix'];
    refresh();toast('Configurações salvas.');return;
  }
  if(form.id==='userForm'){
    state.settings.users.push({id:uid(),name:data.name.trim(),profile:data.profile});
    refresh();toast('Usuário demonstrativo adicionado.');return;
  }
}

function init(){
  state=loadState();saveState();
  document.addEventListener('click',function(event){
    var gotoEl=event.target.closest('[data-goto]');
    if(gotoEl){goto(gotoEl.getAttribute('data-goto'));return;}
    var el=event.target.closest('[data-action]');
    if(el)handleAction(el.getAttribute('data-action'),el);
  });
  document.addEventListener('submit',function(event){
    event.preventDefault();handleSubmit(event.target);
  });
  document.addEventListener('change',function(event){
    var el=event.target;
    if(el.id==='fAgendaDate'){ui.agendaDate=el.value||todayISO();render();}
    if(el.id==='fAgendaProf'){ui.agendaProf=el.value;render();}
    if(el.id==='fAgendaStatus'){ui.agendaStatus=el.value;render();}
    if(el.id==='fSaleStatus'){ui.saleStatus=el.value;render();}
    if(el.id==='fFinFrom'){ui.finFrom=el.value;render();}
    if(el.id==='fFinTo'){ui.finTo=el.value;render();}
    if(el.id==='fComFrom'){ui.comFrom=el.value;render();}
    if(el.id==='fComTo'){ui.comTo=el.value;render();}
    if(el.id==='fRepFrom'){ui.repFrom=el.value;render();}
    if(el.id==='fRepTo'){ui.repTo=el.value;render();}
    if(el.id==='itemType'){
      var ref=document.getElementById('itemRef');if(!ref)return;
      if(el.value==='service')ref.innerHTML=options(state.services.filter(function(s){return s.active;}),'',function(s){return s.name+' · '+money(s.price);});
      if(el.value==='product')ref.innerHTML=options(state.products.filter(function(p){return p.active;}),'',function(p){return p.name+' · '+money(p.price)+' · estoque '+p.qty;});
      if(el.value==='package')ref.innerHTML=options(state.packageTemplates,'',function(t){return t.name+' · '+money(t.price);});
      if(el.value==='credit')ref.innerHTML='<option value="">Use o campo “Crédito de pacote” abaixo</option>';
    }
    if(el.id==='backupFile'&&el.files&&el.files[0]){
      var reader=new FileReader();
      reader.onload=function(){
        try{
          var parsed=JSON.parse(reader.result);
          if(!parsed||!parsed.settings||!parsed.clients)throw new Error('formato');
          if(confirmAction('Importar este backup? Os dados atuais deste navegador serão substituídos.')){
            state=parsed;ui.editingSaleId='';refresh();toast('Backup importado com sucesso.');
          }
        }catch(e){toast('Arquivo de backup inválido.','err');}
      };
      reader.readAsText(el.files[0]);
    }
  });
  document.addEventListener('input',function(event){
    var el=event.target;
    if(el.id==='fClientSearch'){ui.clientSearch=el.value;var pos=el.selectionStart;render();
      var again=document.getElementById('fClientSearch');if(again){again.focus();again.setSelectionRange(pos,pos);}}
    if(el.id==='fProductSearch'){ui.productSearch=el.value;var pos2=el.selectionStart;render();
      var again2=document.getElementById('fProductSearch');if(again2){again2.focus();again2.setSelectionRange(pos2,pos2);}}
  });
  document.getElementById('menuBtn').addEventListener('click',function(){
    var sb=document.getElementById('sidebar');sb.classList.toggle('open');
    this.setAttribute('aria-expanded',sb.classList.contains('open'));
  });
  document.addEventListener('keydown',function(event){
    if(event.key==='Escape')closeModal();
  });
  render();
}

if(typeof document!=='undefined'){
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);
  else init();
}
if(typeof module!=='undefined'&&module.exports){
  module.exports={seedState:seedState,itemCommission:itemCommission,defaultCommission:defaultCommission,
    saleTotals:saleTotals,appointmentsOverlap:appointmentsOverlap,concludeSale:concludeSale,
    cancelSale:cancelSale,confirmationText:confirmationText,findById:findById,todayISO:todayISO,addDays:addDays};
}
