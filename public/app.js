// App do remédio do cachorro. Uma página só; o banco fica no Supabase, atrás da
// Edge Function `remedio-api`. O celular guarda só o PIN da casa e quem é a pessoa.

const API = 'https://sfsudyytbushirwlfsce.supabase.co/functions/v1/remedio-api';
const CORES = { roxo: ['#ede4ff', '#6b47d6'], rosa: ['#ffe4ea', '#c23b5b'], amarelo: ['#fff1cc', '#b07800'], verde: ['#d9f2ea', '#1c7a5e'] };
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const $ = (id) => document.getElementById(id);
const app = $('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');

/* ---------- sessão no celular ---------- */
function leSessao() { try { return JSON.parse(localStorage.getItem('remedio.sessao')) || {}; } catch { return {}; } }
function gravaSessao(s) { try { localStorage.setItem('remedio.sessao', JSON.stringify(s)); } catch { /* sem armazenamento: vale só nesta aba */ } }
let sessao = leSessao();

async function api(acao, dados = {}) {
  const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-region': 'us-west-2' }, body: JSON.stringify({ acao, pin: sessao.pin, pessoa_id: sessao.pessoa?.id, ...dados }) });
  const j = await r.json().catch(() => ({ erro: 'Sem resposta do servidor.' }));
  if (r.status === 401 && acao !== 'entrar') { sessao = {}; gravaSessao(sessao); inicia(); throw new Error('PIN mudou. Entre de novo.'); }
  if (!r.ok) throw new Error(j.erro || 'Falhou.');
  return j;
}

/* ---------- datas (sempre texto AAAA-MM-DD, no fuso da casa) ---------- */
const soma = (d, n) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const diasEntre = (a, b) => Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 864e5);
const diaSemana = (d) => new Date(d + 'T12:00:00Z').getUTCDay();
const ddmm = (d) => d.slice(8, 10) + '/' + d.slice(5, 7);
const min = (h) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
const horaCurta = (h) => (h.slice(3, 5) === '00' ? Number(h.slice(0, 2)) + 'h' : Number(h.slice(0, 2)) + 'h' + h.slice(3, 5));
const periodo = (h) => (min(h) < 720 ? ['Manhã', 'ti-sunrise'] : min(h) < 1080 ? ['Tarde', 'ti-sun-high'] : ['Noite', 'ti-moon']);
const ativo = (r, d) => d >= r.inicio && (r.continuo || !r.fim || d <= r.fim);
const previstas = (rs, d) => rs.filter((r) => ativo(r, d)).flatMap((r) => r.horarios.map((h) => ({ r, h })));
const chave = (rid, d, h) => rid + '|' + d + '|' + h;

/* ---------- toast ---------- */
let tmToast;
function toast(txt, { erro = false, acao = null } = {}) {
  const t = $('toast');
  t.className = 'toast on' + (erro ? ' erro' : '');
  t.innerHTML = `<i class="ti ${erro ? 'ti-alert-circle' : 'ti-circle-check'}" style="font-size:18px" aria-hidden="true"></i><span style="flex:1">${esc(txt)}</span>`;
  if (acao) { const b = document.createElement('button'); b.textContent = acao.rotulo; b.onclick = () => { t.classList.remove('on'); acao.fn(); }; t.appendChild(b); }
  clearTimeout(tmToast);
  tmToast = setTimeout(() => t.classList.remove('on'), acao ? 6000 : 3500);
}

/* ---------- entrada: primeira vez da casa, ou celular novo ---------- */
async function inicia() {
  app.innerHTML = '<div class="carregando"><i class="ti ti-loader-2 gira" aria-hidden="true"></i> Carregando…</div>';
  $('nav').hidden = true;
  if (sessao.pin && sessao.pessoa) { rota(); return; }
  let e;
  try { e = await api('estado'); } catch (err) { app.innerHTML = `<div class="entrada"><p class="titulo">Sem conexão</p><p class="sub" style="margin-top:8px">${esc(err.message)}</p><button class="b1" style="margin-top:20px" onclick="location.reload()">Tentar de novo</button></div>`; return; }
  if (!e.configurado) telaConfigurar(); else telaEntrar(e);
}

function cabecalhoEntrada(t, s) {
  return `<div class="logo" style="width:56px;height:56px;border-radius:14px;font-size:30px"><i class="ti ti-paw" aria-hidden="true"></i></div>
  <p class="titulo" style="margin-top:20px">${t}</p><p class="sub" style="margin-top:6px;font-size:15px;line-height:1.5">${s}</p>`;
}

function telaConfigurar() {
  app.innerHTML = `<form class="entrada" id="f" autocomplete="off">${cabecalhoEntrada('Remédios do dog', 'Primeira vez aqui. Configure a casa: depois, cada pessoa entra com o PIN que você criar.')}
  <label class="campo"><span>Nome do cachorro</span><input id="cao" maxlength="30" required></label>
  <label class="campo"><span>Seu nome</span><input id="nome" maxlength="40" required></label>
  <label class="campo"><span>Crie um PIN da casa (4 a 8 números)</span><input id="pin" inputmode="numeric" pattern="[0-9]*" maxlength="8" type="password" required></label>
  <label class="campo"><span>Repita o PIN</span><input id="pin2" inputmode="numeric" pattern="[0-9]*" maxlength="8" type="password" required></label>
  <p class="erro-txt" id="er"></p>
  <button class="b1" style="width:100%;margin-top:8px;padding:14px" id="ok">Começar</button></form>`;
  $('f').onsubmit = async (ev) => {
    ev.preventDefault();
    const pin = $('pin').value.trim();
    if (!/^\d{4,8}$/.test(pin)) return ($('er').textContent = 'O PIN tem de ter de 4 a 8 números.');
    if (pin !== $('pin2').value.trim()) return ($('er').textContent = 'Os dois PINs não batem.');
    $('ok').disabled = true;
    try {
      const r = await api('configurar', { pin, nome_cachorro: $('cao').value, nome: $('nome').value });
      sessao = { pin, pessoa: r.pessoa }; gravaSessao(sessao); rota();
    } catch (err) { $('er').textContent = err.message; $('ok').disabled = false; }
  };
}

function telaEntrar(e) {
  const nomes = e.pessoas.map((p) => `<button type="button" class="chip" data-n="${esc(p.nome)}">${esc(p.nome)}</button>`).join('');
  app.innerHTML = `<form class="entrada" id="f" autocomplete="off">${cabecalhoEntrada('Remédios', 'Entre com o PIN da casa. Peça para quem configurou o app.')}
  <label class="campo"><span>PIN da casa</span><input id="pin" inputmode="numeric" pattern="[0-9]*" maxlength="8" type="password" required></label>
  <div class="campo"><span>Quem é você?</span>${nomes ? `<div class="chips" style="flex-wrap:wrap">${nomes}</div>` : ''}<input id="nome" maxlength="40" placeholder="${nomes ? 'Ou escreva outro nome' : 'Seu nome'}" style="margin-top:${nomes ? 8 : 0}px" required></div>
  <p class="erro-txt" id="er"></p>
  <button class="b1" style="width:100%;margin-top:8px;padding:14px" id="ok">Entrar</button></form>`;
  app.querySelectorAll('[data-n]').forEach((b) => (b.onclick = () => { app.querySelectorAll('[data-n]').forEach((x) => x.classList.toggle('on', x === b)); $('nome').value = b.dataset.n; }));
  $('f').onsubmit = async (ev) => {
    ev.preventDefault();
    $('ok').disabled = true;
    const pin = $('pin').value.trim();
    sessao = { pin };
    try {
      const r = await api('entrar', { nome: $('nome').value });
      sessao = { pin, pessoa: r.pessoa }; gravaSessao(sessao); rota();
    } catch (err) { $('er').textContent = err.message; $('ok').disabled = false; sessao = {}; }
  };
}

/* ---------- navegação ---------- */
let dados = null;
let tela = 'hoje';
function rota() {
  tela = (location.hash.replace('#', '') || 'hoje');
  if (!['hoje', 'historico', 'pessoas'].includes(tela)) tela = 'hoje';
  $('nav').hidden = false;
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('on', a.dataset.t === tela));
  carrega();
}
window.addEventListener('hashchange', () => { if (sessao.pessoa) rota(); });

// Mostra na hora o que o celular já tem (da última vez) e atualiza em seguida, sem "Carregando…".
const cacheDados = new Map();
try { const c = JSON.parse(localStorage.getItem('remedio.cache')); if (c?.k && c?.v) cacheDados.set(c.k, c.v); } catch { /* sem cache */ }
let pedidoAtual = 0;
async function carrega(silencioso = false) {
  let de, ate;
  if (tela === 'historico') {
    if (!mesVisto) mesVisto = (dados?.hoje || new Date().toISOString().slice(0, 10)).slice(0, 7);
    de = mesVisto + '-01'; ate = soma(soma(de, 32).slice(0, 7) + '-01', -1);
  } else { const h = dados?.hoje || new Date().toISOString().slice(0, 10); de = soma(h, -7); ate = soma(h, 1); }
  const k = de + '|' + ate, desenha = () => ({ hoje: telaHoje, historico: telaHistorico, pessoas: telaPessoas })[tela]();
  const guardado = cacheDados.get(k);
  let desenhou = false;
  if (!silencioso) {
    if (guardado) { dados = guardado; desenha(); desenhou = true; }
    else app.innerHTML = '<div class="carregando"><i class="ti ti-loader-2 gira" aria-hidden="true"></i> Carregando…</div>';
  }
  const meu = ++pedidoAtual;
  try {
    const novo = await api('dados', { de, ate });
    if (meu !== pedidoAtual) return; // chegou um pedido mais novo (troca rápida de aba ou mês)
    const mudou = JSON.stringify(novo) !== JSON.stringify(dados);
    cacheDados.set(k, novo);
    if (tela !== 'historico') { try { localStorage.setItem('remedio.cache', JSON.stringify({ k, v: novo })); } catch { /* cheio ou bloqueado */ } }
    dados = novo;
    document.title = 'Remédios';
    if (mudou || !desenhou) desenha();
    if (!silencioso) inscreveSeJaPermitiu();
  } catch (err) { if (!silencioso && !desenhou) app.innerHTML = `<div class="entrada"><p class="titulo">Não carregou</p><p class="sub" style="margin-top:8px">${esc(err.message)}</p><button class="b1" style="margin-top:20px" onclick="location.reload()">Tentar de novo</button></div>`; }
}
setInterval(() => { if (sessao.pessoa && document.visibilityState === 'visible' && !folhaAberta) carrega(true); }, 30000);
document.addEventListener('visibilitychange', () => { if (sessao.pessoa && document.visibilityState === 'visible' && !folhaAberta) carrega(true); });

/* ---------- animais ---------- */
const AVATARES = [['caramelo', 'Vira-lata caramelo'], ['tricolor', 'Vira-lata tricolor'], ['preto-e-branco', 'Vira-lata preto e branco'], ['labrador-preto', 'Labrador preto'], ['labrador-marrom', 'Labrador marrom'], ['golden', 'Golden'], ['beagle', 'Beagle'], ['shih-tzu', 'Shih tzu'], ['salsicha', 'Salsicha'], ['dalmata', 'Dálmata'], ['pug', 'Pug'], ['pitbull', 'Pitbull']];
const ICONES_REM = ['ti-pill', 'ti-capsule-horizontal', 'ti-sun', 'ti-droplet', 'ti-vaccine', 'ti-bone', 'ti-heart', 'ti-bottle'];
// A carinha fica dentro de um quadro branco com folga em cima e dos lados (a base encosta, como um busto).
const avatarImg = (a, px) => `<span class="avt" style="width:${px}px;height:${px}px;border-radius:${Math.round(px / 3.6)}px;padding:${Math.round(px * 0.1)}px ${Math.round(px * 0.1)}px 0"><img src="/avatares/${esc(a?.avatar || 'caramelo')}.webp?v=4" alt="" width="${px}" height="${px}"></span>`;
function leAnimalSel() { try { return Number(localStorage.getItem('remedio.animal')) || null; } catch { return null; } }
function animalAtual() {
  const lista = dados?.animais || [];
  let id = leAnimalSel();
  return lista.find((a) => a.id === id) || lista[0] || null;
}
function escolheAnimal(id) { try { localStorage.setItem('remedio.animal', String(id)); } catch { /* só nesta aba */ } }
const remediosDo = (a) => (a ? dados.remedios.filter((r) => r.animal_id === a.id) : []);
function fileiraAnimais(atual) {
  return `<div class="pets">${dados.animais.map((a) => `<button class="pet${a.id === atual?.id ? ' on' : ''}" data-pet="${a.id}"><span class="av">${avatarImg(a, 56)}</span>${esc(a.nome)}</button>`).join('')}<button class="pet" data-pet-novo><span class="av add"><i class="ti ti-plus" aria-hidden="true"></i></span>Novo</button></div>`;
}
function ligaFileira(depois) {
  app.querySelectorAll('[data-pet]').forEach((b) => (b.onclick = () => { escolheAnimal(Number(b.dataset.pet)); depois(); }));
  const n = app.querySelector('[data-pet-novo]'); if (n) n.onclick = () => abreFolhaAnimal(null);
}

const MOTIVO = { longe: 'longe do animal', impreciso: 'GPS impreciso', cedo: 'antes da hora', sem_local: 'local não marcado', sem_gps: 'sem localização' };
const textoTentativa = (t) => `${esc(t.pessoa || 'Alguém')} às ${t.hora}${t.distancia_m != null ? ` · a ${t.distancia_m} m` : ''} · ${MOTIVO[t.motivo] || t.motivo}`;
const localDe = (a) => (a.lat == null ? '<span style="color:var(--laranja);font-weight:500">Ainda não marcado</span>' : a.local_por ? `Marcado por ${esc(a.local_por)} em ${esc(a.local_em)} · raio de ${a.raio_m} m` : `Marcado (sem registro de quem) · raio de ${a.raio_m} m`);

/* ---------- GPS ---------- */
function metros(lat1, lng1, lat2, lng2) {
  const R = 6371000, rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
const dentro = (a, dist, prec) => prec <= 50 && dist <= a.raio_m + Math.min(prec, 15) / 2;
// Acompanha o GPS por até `ms`, chamando `cada(leituras)` a cada leitura nova. Devolve a função que para.
function acompanhaGPS(ms, cada, erro) {
  if (!('geolocation' in navigator)) { erro('Este navegador não dá a localização.'); return () => {}; }
  const leituras = [];
  navigator.geolocation.getCurrentPosition((p) => { if (!leituras.length) { leituras.push({ lat: p.coords.latitude, lng: p.coords.longitude, prec: p.coords.accuracy }); cada(leituras); } }, () => {}, { enableHighAccuracy: false, maximumAge: 60000, timeout: 2000 });
  const id = navigator.geolocation.watchPosition(
    (p) => { leituras.push({ lat: p.coords.latitude, lng: p.coords.longitude, prec: p.coords.accuracy }); cada(leituras); },
    (e) => erro(e.code === 1 ? 'A localização está bloqueada para este app. Libere nas configurações do navegador e tente de novo.' : 'Não deu para achar a localização. Ligue o GPS e o Wi-Fi e tente de novo.'),
    { enableHighAccuracy: true, maximumAge: 0, timeout: ms });
  const t = setTimeout(() => navigator.geolocation.clearWatch(id), ms);
  return () => { clearTimeout(t); navigator.geolocation.clearWatch(id); };
}
const melhor = (ls) => ls.reduce((m, l) => (!m || l.prec < m.prec ? l : m), null);
// Média pesada pela precisão (leitura mais precisa pesa mais) — para marcar o ponto do animal.
function media(ls) {
  const boas = ls.filter((l) => l.prec <= 30); if (!boas.length) return null;
  let sw = 0, la = 0, ln = 0; for (const l of boas) { const w = 1 / (l.prec * l.prec); sw += w; la += l.lat * w; ln += l.lng * w; }
  return { lat: la / sw, lng: ln / sw, prec: melhor(boas).prec, n: boas.length };
}

/* ---------- folha genérica ---------- */
let aoFecharFolha = null;
function abreFolha(html, ligar, aoFechar) {
  folhaAberta = true; aoFecharFolha = aoFechar || null;
  $('sh').innerHTML = `<div class="alca"></div>${html}`;
  ligar($('sh'));
  $('ov').classList.add('on'); $('sh').classList.add('on');
}

/* ---------- Dei agora: janela + local ---------- */
function abreFolhaDar(r, h) {
  const a = dados.animais.find((x) => x.id === r.animal_id), [bg, fg] = CORES[r.cor] || CORES.roxo;
  let pos = null, parar = () => {};
  const html = `<div style="display:flex;align-items:center;gap:12px;margin-bottom:16px"><div class="ic" style="background:${bg};color:${fg}"><i class="ti ${esc(r.icone)}" aria-hidden="true"></i></div><div class="min0"><p class="sub">Registrar dose</p><p style="margin:0;font-size:20px;font-weight:700;line-height:1.2">${esc(r.nome)} do ${esc(a.nome)} · ${horaCurta(h)}</p></div><button class="ib" id="dx" aria-label="Fechar" style="margin-left:auto"><i class="ti ti-x" aria-hidden="true"></i></button></div>
  <div class="card" style="padding:4px 14px">
    <div class="chk"><span class="dotok" id="gIc"><i class="ti ti-loader-2 gira" aria-hidden="true"></i></span><div class="min0"><b style="font-weight:600">Perto do ${esc(a.nome)}</b><br><span class="sub" style="font-size:13px" id="gTx">Procurando você no GPS…</span></div></div>
    <div class="chk"><span class="dotok"><i class="ti ti-clock" aria-hidden="true"></i></span><div class="min0"><b style="font-weight:600">Hora de agora</b><br><span class="sub" style="font-size:13px">Fica registrado ${esc(sessao.pessoa.nome)}, na hora exata do toque.</span></div></div>
  </div>
  <p class="sub" style="font-size:13px;margin:12px 2px 0;line-height:1.5">Dica: com o Wi-Fi ligado o celular se localiza melhor dentro da empresa.</p>
  <div style="display:flex;gap:10px;margin-top:16px"><button class="b2" id="dc" style="padding:12px 16px;font-size:15px">Cancelar</button><button class="b1" id="ds" style="flex:1" disabled>Aguardando o GPS…</button></div>`;
  abreFolha(html, (sh) => {
    const ic = sh.querySelector('#gIc'), tx = sh.querySelector('#gTx'), bt = sh.querySelector('#ds');
    const estado = (ok, texto, rotulo) => {
      ic.innerHTML = `<i class="ti ${ok === null ? 'ti-loader-2 gira' : ok ? 'ti-check' : 'ti-x'}" aria-hidden="true"></i>`;
      ic.style.background = ok === false ? 'var(--verm-bg)' : ok ? 'var(--carvao)' : 'var(--linha)';
      ic.style.color = ok === false ? 'var(--verm)' : ok ? '#fff' : 'var(--ardosia)';
      tx.textContent = texto; bt.disabled = !ok; bt.textContent = rotulo;
    };
    if (a.lat == null) {
      estado(false, `O local do ${a.nome} ainda não foi marcado.`, `Marcar: o ${a.nome} fica aqui`);
      bt.disabled = false; bt.onclick = () => { fechaFolha(); marcaLocal(a); };
    } else {
      parar = acompanhaGPS(25000, (ls) => {
        const m = melhor(ls); pos = m;
        const d = Math.round(metros(m.lat, m.lng, a.lat, a.lng));
        if (m.prec > 50) estado(null, `GPS impreciso (±${Math.round(m.prec)} m). Aguarde…`, 'Aguardando o GPS…');
        else if (dentro(a, d, m.prec)) { estado(true, `Você está a ${d} m do ${a.nome}.`, 'Sim, dei agora'); }
        else estado(false, `Você está a ${d} m do ${a.nome}. Chegue mais perto (até ${a.raio_m} m).`, 'Longe demais para registrar');
      }, (msg) => { estado(false, msg, 'Sem localização'); });
      bt.onclick = async () => {
        if (!pos) return;
        bt.disabled = true; bt.innerHTML = '<i class="ti ti-loader-2 gira" aria-hidden="true"></i>';
        try {
          const res = await api('dar', { remedio_id: r.id, horario: h, lat: pos.lat, lng: pos.lng, precisao: pos.prec });
          parar(); fechaFolha(); ultimaDada = res.dose.id;
          dados.doses.push({ id: res.dose.id, remedio_id: r.id, dia: dados.hoje, horario: h, hora: res.dose.hora, pessoa: sessao.pessoa.nome, desfazivel: true });
          telaHoje(); ultimaDada = res.dose.id;
          carrega(true);
          toast(`${r.nome}: dado às ${res.dose.hora}`, { acao: { rotulo: 'Desfazer', fn: () => desfaz(res.dose.id) } });
        } catch (err) { toast(err.message, { erro: true }); bt.disabled = false; bt.textContent = 'Tentar de novo'; }
      };
    }
    sh.querySelector('#dx').onclick = sh.querySelector('#dc').onclick = fechaFolha;
  }, () => parar());
}

/* ---------- "o Bruno fica aqui": marca o ponto do animal ---------- */
function marcaLocal(a) {
  confirma(`Você está ao lado do ${a.nome}?`, `O app vai guardar este ponto como o lugar do ${a.nome}. Daí em diante, só marca remédio quem estiver a até ${a.raio_m} m daqui.`, 'Sim, marcar aqui', () => {
    let parar = () => {};
    dialogo(`<p style="margin:0;font-size:18px;font-weight:700">Marcando o local…</p><p class="sub" id="lTx" style="margin-top:8px;font-size:14px;line-height:1.5">Fique parado ao lado do ${esc(a.nome)} por uns segundos.</p><div style="height:6px;background:var(--linha);border-radius:3px;margin-top:16px;overflow:hidden"><div id="lBar" style="height:100%;width:0;background:var(--carvao);transition:width .4s"></div></div><button class="b2" data-x style="width:100%;justify-content:center;margin-top:18px;padding:11px">Cancelar</button>`, (d) => {
      const tx = d.querySelector('#lTx'), bar = d.querySelector('#lBar');
      d.querySelector('[data-x]').onclick = () => { parar(); d.close(); };
      const ini = Date.now(), DUR = 10000;
      const tick = setInterval(() => { bar.style.width = Math.min(100, ((Date.now() - ini) / DUR) * 100) + '%'; }, 200);
      let ult = [];
      parar = acompanhaGPS(DUR, (ls) => { ult = ls; const m = melhor(ls); tx.textContent = `Precisão do GPS: ±${Math.round(m.prec)} m · ${ls.length} leitura${ls.length > 1 ? 's' : ''}`; }, (msg) => { clearInterval(tick); tx.textContent = msg; });
      setTimeout(async () => {
        clearInterval(tick); parar();
        const m = media(ult);
        if (!m) { tx.textContent = 'O GPS não ficou preciso o bastante (precisa de ±30 m ou menos). Ligue o Wi-Fi e tente de novo, de preferência perto de uma janela.'; return; }
        try {
          await api('animal_local', { animal_id: a.id, lat: m.lat, lng: m.lng, precisao: m.prec });
          d.close(); toast(`Local do ${a.nome} marcado (±${Math.round(m.prec)} m)`); carrega(true);
        } catch (err) { tx.textContent = err.message; }
      }, DUR + 300);
    });
  });
}

/* ---------- perfil do animal ---------- */
function abreFolhaAnimal(a) {
  let av = a?.avatar || 'caramelo';
  const html = `<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px"><p style="margin:0;font-size:20px;font-weight:700">${a ? 'Perfil do animal' : 'Novo animal'}</p><button class="ib" id="ax" aria-label="Fechar"><i class="ti ti-x" aria-hidden="true"></i></button></div>
  <div style="display:flex;justify-content:center" id="aBig">${avatarImg({ avatar: av }, 104)}</div>
  <label class="campo"><span>Nome</span><input id="aNome" maxlength="30" value="${esc(a?.nome || '')}" placeholder="Nome do animal"></label>
  <p style="margin:18px 0 8px;font-size:14px;font-weight:500;color:var(--grafite)">Carinha</p>
  <div class="grade-av">${AVATARES.map(([id, n]) => `<button class="opt${id === av ? ' on' : ''}" data-av="${id}" aria-label="${n}"><img src="/avatares/${id}.webp?v=4" alt="" width="64" height="64"></button>`).join('')}</div>
  ${a ? `<div class="card trat" style="margin-top:18px"><div class="linha"><div class="ic p" style="background:var(--gelo);color:#000"><i class="ti ti-map-pin" aria-hidden="true"></i></div><div class="min0"><p class="nm" style="font-size:15px">Local do ${esc(a.nome)}</p><p class="st">${localDe(a)}</p></div><button class="b2" id="aLocal">${a.lat == null ? 'Marcar' : 'Marcar de novo'}</button></div></div>` : ''}
  <p class="erro-txt" id="aEr"></p>
  <div style="display:flex;gap:10px;margin-top:4px"><button class="b2" id="ac" style="padding:12px 16px;font-size:15px">Cancelar</button><button class="b1" id="as" style="flex:1">${a ? 'Salvar' : 'Criar animal'}</button></div>`;
  abreFolha(html, (sh) => {
    sh.querySelectorAll('[data-av]').forEach((b) => (b.onclick = () => { av = b.dataset.av; sh.querySelectorAll('[data-av]').forEach((x) => x.classList.toggle('on', x === b)); sh.querySelector('#aBig').innerHTML = avatarImg({ avatar: av }, 104); }));
    sh.querySelector('#ax').onclick = sh.querySelector('#ac').onclick = fechaFolha;
    const l = sh.querySelector('#aLocal'); if (l) l.onclick = () => { fechaFolha(); marcaLocal(a); };
    sh.querySelector('#as').onclick = async () => {
      const nome = sh.querySelector('#aNome').value.trim();
      if (!nome) return (sh.querySelector('#aEr').textContent = 'Escreva o nome do animal.');
      try {
        const r = await api('animal_salvar', { id: a?.id, nome, avatar: av });
        escolheAnimal(r.id); fechaFolha(); toast(a ? 'Perfil salvo' : `${nome} cadastrado. Agora marque o local e os remédios.`); carrega(true);
      } catch (err) { sh.querySelector('#aEr').textContent = err.message; }
    };
  });
}

/* ---------- novo remédio ---------- */
function abreFolhaRemedio(a) {
  let icone = 'ti-pill', cor = 'roxo', dur = null, horarios = ['07:00'];
  const desenha = (sh) => {
    sh.querySelector('#rIc').innerHTML = ICONES_REM.map((i) => `<button class="opt ic-opt${i === icone ? ' on' : ''}" data-ic="${i}" aria-label="Ícone"><i class="ti ${i}" aria-hidden="true"></i></button>`).join('');
    sh.querySelector('#rCor').innerHTML = Object.entries(CORES).map(([k, [b, f]]) => `<button class="opt cor-opt${k === cor ? ' on' : ''}" data-cor="${k}" aria-label="${k}" style="background:${b};color:${f}"><i class="ti ${icone}" aria-hidden="true"></i></button>`).join('');
    sh.querySelector('#rHs').innerHTML = horarios.map((h, i) => `<div class="hora-lin"><input type="time" value="${h}" data-h="${i}">${horarios.length > 1 ? `<button class="ib" data-hx="${i}" aria-label="Tirar horário"><i class="ti ti-trash" aria-hidden="true"></i></button>` : ''}</div>`).join('');
    sh.querySelector('#rDur').innerHTML = [[5, '5 dias'], [7, '7 dias'], [10, '10 dias'], [14, '14 dias'], [30, '30 dias'], ['c', 'Uso contínuo'], [null, 'Definir depois']].map(([v, n]) => `<button class="chip${dur === v ? ' on' : ''}" data-dur="${v}">${n}</button>`).join('');
    sh.querySelectorAll('[data-ic]').forEach((b) => (b.onclick = () => { icone = b.dataset.ic; desenha(sh); }));
    sh.querySelectorAll('[data-cor]').forEach((b) => (b.onclick = () => { cor = b.dataset.cor; desenha(sh); }));
    sh.querySelectorAll('[data-h]').forEach((i) => (i.onchange = () => { horarios[Number(i.dataset.h)] = i.value; }));
    sh.querySelectorAll('[data-hx]').forEach((b) => (b.onclick = () => { horarios.splice(Number(b.dataset.hx), 1); desenha(sh); }));
    sh.querySelectorAll('[data-dur]').forEach((b) => (b.onclick = () => { const v = b.dataset.dur; dur = v === 'null' ? null : v === 'c' ? 'c' : Number(v); desenha(sh); }));
  };
  const html = `<div style="display:flex;align-items:center;gap:12px;margin-bottom:8px">${avatarImg(a, 44)}<div class="min0"><p class="sub">Novo remédio do</p><p style="margin:0;font-size:20px;font-weight:700;line-height:1.2">${esc(a.nome)}</p></div><button class="ib" id="rx" aria-label="Fechar" style="margin-left:auto"><i class="ti ti-x" aria-hidden="true"></i></button></div>
  <label class="campo"><span>Nome do remédio</span><input id="rNome" maxlength="30" placeholder="Vermífugo"></label>
  <p class="rot">Ícone</p><div class="grade-ic" id="rIc"></div>
  <p class="rot">Cor</p><div class="grade-ic" id="rCor"></div>
  <p class="rot">Horários</p><div id="rHs"></div><button class="b2" id="rMais" style="margin-top:8px"><i class="ti ti-plus" aria-hidden="true"></i>Outro horário</button>
  <p class="rot">Por quanto tempo</p><div class="qs" id="rDur"></div>
  <p class="erro-txt" id="rEr"></p>
  <div style="display:flex;gap:10px;margin-top:4px"><button class="b2" id="rc" style="padding:12px 16px;font-size:15px">Cancelar</button><button class="b1" id="rs" style="flex:1">Adicionar remédio</button></div>`;
  abreFolha(html, (sh) => {
    desenha(sh);
    sh.querySelector('#rMais').onclick = () => { if (horarios.length < 6) { horarios.push('19:00'); desenha(sh); } };
    sh.querySelector('#rx').onclick = sh.querySelector('#rc').onclick = fechaFolha;
    sh.querySelector('#rs').onclick = async () => {
      const nome = sh.querySelector('#rNome').value.trim();
      if (!nome) return (sh.querySelector('#rEr').textContent = 'Escreva o nome do remédio.');
      const fim = typeof dur === 'number' ? soma(dados.hoje, dur - 1) : null;
      try {
        await api('remedio_salvar', { animal_id: a.id, nome, icone, cor, horarios, continuo: dur === 'c', fim });
        fechaFolha(); toast(`${nome} adicionado para o ${a.nome}`); carrega(true);
      } catch (err) { sh.querySelector('#rEr').textContent = err.message; }
    };
  });
}

/* ---------- registro do admin (sem GPS e sem horário) ---------- */
const souAdmin = () => !!dados?.pessoas?.find((p) => p.id === sessao.pessoa?.id)?.admin;
const botaoAdmin = (rid, dia, h) => `<div class="adm-lin"><button class="b2" data-adm="${rid}|${dia}|${h}"><i class="ti ti-shield-check" aria-hidden="true"></i>Registrar como admin</button></div>`;
function ligaAdmin(raiz) {
  raiz.querySelectorAll('[data-adm]').forEach((b) => (b.onclick = () => {
    const [rid, dia, h] = b.dataset.adm.split('|');
    abreFolhaAdmin(dados.remedios.find((r) => r.id === Number(rid)), dia, h);
  }));
}
function abreFolhaAdmin(r, dia, h) {
  const a = dados.animais.find((x) => x.id === r.animal_id), [bg, fg] = CORES[r.cor] || CORES.roxo;
  const agoraHM = () => { const n = new Date(); return pad(n.getHours()) + ':' + pad(n.getMinutes()); };
  let quem = sessao.pessoa.id, hora = dia === dados.hoje && min(agoraHM()) < min(h) ? agoraHM() : h;
  const html = `<div style="display:flex;align-items:center;gap:12px;margin-bottom:12px"><div class="ic" style="background:${bg};color:${fg}"><i class="ti ${esc(r.icone)}" aria-hidden="true"></i></div><div class="min0"><p class="sub">Registro do admin · ${ddmm(dia)}</p><p style="margin:0;font-size:20px;font-weight:700;line-height:1.2">${esc(r.nome)} do ${esc(a?.nome || '')} · ${horaCurta(h)}</p></div><button class="ib" id="mx" aria-label="Fechar" style="margin-left:auto"><i class="ti ti-x" aria-hidden="true"></i></button></div>
  <p class="rot">Quem deu</p><div class="qs" id="mQuem">${dados.pessoas.map((p) => `<button class="chip${p.id === quem ? ' on' : ''}" data-q="${p.id}">${esc(p.nome)}</button>`).join('')}</div>
  <p class="rot">A que horas</p>
  <div class="hora-lin"><input type="time" id="mHora" value="${hora}"></div>
  <div class="qs" style="margin-top:8px"><button class="chip" data-atalho="agora">Agora</button><button class="chip" data-atalho="dose">Na hora da dose</button></div>
  <div style="background:var(--laranja-bg);border-radius:10px;padding:10px 12px;margin-top:14px;font-size:13px;color:#7a3a07;line-height:1.5"><i class="ti ti-shield-check" aria-hidden="true"></i> Sem GPS. No histórico fica "registrado pelo ${esc(sessao.pessoa.nome)}". Os alertas dessa dose param na hora.</div>
  <p class="erro-txt" id="mEr"></p>
  <div style="display:flex;gap:10px;margin-top:4px"><button class="b2" id="mc" style="padding:12px 16px;font-size:15px">Cancelar</button><button class="b1" id="ms" style="flex:1"></button></div>`;
  abreFolha(html, (sh) => {
    const rotulo = () => { sh.querySelector('#ms').textContent = `Registrar: ${dados.pessoas.find((p) => p.id === quem)?.nome} às ${hora}`; };
    rotulo();
    sh.querySelectorAll('[data-q]').forEach((b) => (b.onclick = () => { quem = Number(b.dataset.q); sh.querySelectorAll('[data-q]').forEach((x) => x.classList.toggle('on', x === b)); rotulo(); }));
    const campo = sh.querySelector('#mHora');
    campo.onchange = () => { hora = campo.value; rotulo(); };
    sh.querySelectorAll('[data-atalho]').forEach((b) => (b.onclick = () => { hora = b.dataset.atalho === 'agora' ? agoraHM() : h; campo.value = hora; rotulo(); }));
    sh.querySelector('#mx').onclick = sh.querySelector('#mc').onclick = fechaFolha;
    sh.querySelector('#ms').onclick = async () => {
      if (!/^\d\d:\d\d$/.test(hora)) return (sh.querySelector('#mEr').textContent = 'Escolha a hora.');
      const bt = sh.querySelector('#ms'); bt.disabled = true;
      try {
        await api('dar_admin', { remedio_id: r.id, dia, horario: h, quem_id: quem, hora });
        fechaFolha(); toast(`${r.nome} das ${horaCurta(h)} registrado`); carrega(true);
      } catch (err) { sh.querySelector('#mEr').textContent = err.message; bt.disabled = false; }
    };
  });
}

/* ---------- HOJE ---------- */
function telaHoje() {
  const { hoje, agora, doses } = dados;
  const bicho = animalAtual(), remedios = remediosDo(bicho), janela = dados.janela_antes_min || 0;
  const dadas = new Map(doses.filter((d) => d.dia === hoje).map((d) => [d.remedio_id + '|' + d.horario, d]));
  const lista = previstas(remedios, hoje).sort((a, b) => min(a.h) - min(b.h) || a.r.ordem - b.r.ordem);
  const feitas = lista.filter((x) => dadas.has(x.r.id + '|' + x.h)).length;
  const atrasadas = lista.filter((x) => !dadas.has(x.r.id + '|' + x.h) && min(agora) >= min(x.h) + 5);
  const faltam = lista.filter((x) => !dadas.has(x.r.id + '|' + x.h));
  const proxH = faltam.map((x) => x.h).filter((h) => min(h) > min(agora)).sort()[0];
  const prox = proxH ? faltam.filter((x) => x.h === proxH) : [];
  const data = `${SEMANA[diaSemana(hoje)][0].toUpperCase() + SEMANA[diaSemana(hoje)].slice(1)}, ${Number(hoje.slice(8))} de ${MESES[Number(hoje.slice(5, 7)) - 1]}`;
  const circ = 213.6, frac = lista.length ? feitas / lista.length : 0;

  let heroiTxt;
  if (!lista.length) heroiTxt = '<p style="font-size:13px;color:var(--grafite)">Hoje</p><p style="font-size:22px;font-weight:700;line-height:1.2">Nenhum remédio</p>';
  else if (!faltam.length) heroiTxt = '<p style="font-size:13px;color:var(--grafite)">Hoje</p><p style="font-size:26px;font-weight:700;line-height:1.15">Tudo dado</p><p style="font-size:13px;color:var(--grafite);margin-top:2px">Nenhuma dose faltando.</p>';
  else if (prox.length) { const m = min(proxH) - min(agora); heroiTxt = `<p style="font-size:13px;color:var(--grafite)">Próxima dose</p><p style="font-size:30px;font-weight:700;line-height:1.15">${horaCurta(proxH)}</p><p style="font-size:13px;color:var(--grafite);margin-top:2px">em ${Math.floor(m / 60) ? Math.floor(m / 60) + 'h ' : ''}${pad(m % 60)}min</p><p style="font-size:13px;color:var(--grafite)">${esc(juntaNomes(prox.map((x) => x.r.nome)))}</p>`; }
  else heroiTxt = `<p style="font-size:13px;color:var(--grafite)">Faltando</p><p style="font-size:26px;font-weight:700;line-height:1.15">${faltam.length} dose${faltam.length > 1 ? 's' : ''}</p><p style="font-size:13px;color:var(--grafite);margin-top:2px">Já passou da hora.</p>`;

  // semana: 6 dias antes + hoje
  let semana = '';
  for (let i = 6; i >= 0; i--) {
    const d = soma(hoje, -i), pv = previstas(remedios, d), g = pv.filter((x) => doses.some((z) => z.dia === d && z.remedio_id === x.r.id && z.horario === x.h)).length;
    let st = 'background:var(--osso);color:var(--nevoa2)', ct = '';
    if (i === 0) { st = 'border:1.5px solid var(--carvao);color:#000'; ct = pv.length ? g : '–'; }
    else if (pv.length) { if (g === pv.length) { st = 'background:var(--carvao);color:#fff'; ct = '<i class="ti ti-check" aria-hidden="true"></i>'; } else if (g) { st = 'background:var(--laranja-bg);color:var(--laranja)'; ct = g; } else { st = 'background:var(--verm-bg);color:var(--verm)'; ct = '0'; } }
    semana += `<div class="dia${i === 0 ? ' hj' : ''}">${SEMANA[diaSemana(d)][0].toUpperCase()}<div class="dot" style="${st}">${ct}</div></div>`;
  }

  // doses agrupadas por horário
  let grupos = '', hAtual = null;
  for (const x of lista) {
    if (x.h !== hAtual) { hAtual = x.h; const [p, ic] = periodo(x.h); grupos += `<div class="sec"><i class="ti ${ic}" aria-hidden="true"></i><b>${p}</b> · ${horaCurta(x.h)}</div>`; }
    const d = dadas.get(x.r.id + '|' + x.h), [bg, fg] = CORES[x.r.cor] || CORES.roxo;
    const late = !d && min(agora) >= min(x.h) + 5;
    const dl = min(agora) - min(x.h);
    const st = d ? `${esc(d.pessoa || 'Alguém')} deu às ${d.hora}${d.registrado_por ? ' · registro do admin' : ''}` : late ? `Atrasada ${dl >= 60 ? Math.floor(dl / 60) + 'h' + (dl % 60 ? pad(dl % 60) : '') : dl + ' min'}` : min(agora) >= min(x.h) ? 'Agora' : `Às ${horaCurta(x.h)}${x.r.alerta ? ' · lembrete às ' + horaCurta(pad(Math.floor((min(x.h) - 10) / 60)) + ':' + pad((min(x.h) - 10) % 60)) : ''}`;
    grupos += `<div class="card dose${d ? ' ok' : late ? ' late' : ''}"><div class="ic" style="background:${bg};color:${fg}"><i class="ti ${esc(x.r.icone)}" aria-hidden="true"></i></div><div class="min0"><p class="nm">${esc(x.r.nome)}</p><p class="st">${st}</p></div>${d ? `<div class="ck${d.id === ultimaDada ? ' novo' : ''}"><i class="ti ti-check" aria-hidden="true"></i></div>` : min(agora) >= min(x.h) - janela ? `<button class="b1" data-r="${x.r.id}" data-h="${x.h}">Dei agora</button>` : `<button class="b2 cedo" data-cedo="${x.h}">Libera ${horaCurta(pad(Math.floor((min(x.h) - janela) / 60)) + ':' + pad((min(x.h) - janela) % 60))}</button>`}</div>${!d && souAdmin() ? botaoAdmin(x.r.id, hoje, x.h) : ''}`;
  }
  if (!lista.length) grupos = '<div class="card" style="padding:20px;margin-top:24px;text-align:center"><p class="sub" style="font-size:14px">Nenhum remédio para hoje. Veja o tratamento abaixo.</p></div>';

  app.innerHTML = `<div class="tela">
  <div class="topo">${bicho ? `<button class="sem-botao" id="perfil" aria-label="Perfil do ${esc(bicho.nome)}">${avatarImg(bicho, 48)}</button>` : ''}
  <div style="flex:1;min-width:0"><p class="titulo">${esc(bicho?.nome || 'Remédios')}</p><p class="sub">${data}</p></div>
  <a class="eu" href="#pessoas"><span class="inicial">${esc((sessao.pessoa.nome || '?')[0].toUpperCase())}</span><span>${esc(sessao.pessoa.nome)}</span></a></div>
  ${fileiraAnimais(bicho)}
  ${bicho && bicho.lat == null ? `<div class="card aviso" style="margin-top:16px"><span class="q" style="background:var(--laranja-bg);color:var(--laranja)"><i class="ti ti-map-pin" aria-hidden="true"></i></span><div style="flex:1"><p style="margin:0;font-weight:600;color:#000">Marque onde o ${esc(bicho.nome)} fica</p><p class="sub" style="font-size:13px;margin-top:2px">Sem o local marcado, ninguém consegue registrar os remédios dele. Toque estando ao lado dele.</p></div><button class="b1" id="ficaAqui" style="padding:10px 12px;font-size:14px;white-space:nowrap">Fica aqui</button></div>` : ''}
  ${(() => { const ts = (dados.tentativas || []).filter((t) => t.dia === hoje && remedios.some((r) => r.id === t.remedio_id)); return ts.length ? `<a class="card aviso" href="#historico" style="margin-top:16px;text-decoration:none;align-items:flex-start"><span class="q" style="background:var(--verm-bg);color:var(--verm)"><i class="ti ti-map-pin-off" aria-hidden="true"></i></span><div style="flex:1"><p style="margin:0;font-weight:600;color:#000">${ts.length} tentativa${ts.length > 1 ? 's' : ''} barrada${ts.length > 1 ? 's' : ''} hoje</p><p class="sub" style="font-size:13px;margin-top:2px;line-height:1.5">${ts.slice(-3).map((t) => `${esc(remedios.find((r) => r.id === t.remedio_id)?.nome || '')}: ${textoTentativa(t)}`).join('<br>')}</p></div><i class="ti ti-chevron-right" style="color:var(--ardosia)" aria-hidden="true"></i></a>` : ''; })()}
  <div id="instalar"></div>
  <div id="avisoPush"></div>
  <div class="heroi"><svg width="84" height="84" viewBox="0 0 84 84" style="flex:none" aria-hidden="true"><circle cx="42" cy="42" r="34" fill="none" stroke="rgba(0,0,0,.08)" stroke-width="8"/><circle cx="42" cy="42" r="34" fill="none" stroke="#121212" stroke-width="8" stroke-linecap="round" stroke-dasharray="${circ}" stroke-dashoffset="${circ * (1 - frac)}" transform="rotate(-90 42 42)" style="transition:stroke-dashoffset .6s ease-out"/><text x="42" y="41" text-anchor="middle" style="font:700 20px Figtree,sans-serif;fill:#000">${feitas}/${lista.length}</text><text x="42" y="57" text-anchor="middle" style="font:400 12px Figtree,sans-serif;fill:#333">doses</text></svg><div>${heroiTxt}</div></div>
  ${atrasadas.length ? `<div class="card aviso"><span class="q" style="background:var(--laranja-bg);color:var(--laranja)"><i class="ti ti-alert-triangle" aria-hidden="true"></i></span><span style="flex:1">${atrasadas.length} dose${atrasadas.length > 1 ? 's' : ''} já passou da hora e ninguém marcou</span></div>` : ''}
  <div class="card semana">${semana}</div>
  ${grupos}
  <div class="secao"><p>Tratamento${bicho ? ' do ' + esc(bicho.nome) : ''}</p><span>Até quando dar cada um</span></div>
  <div class="card trat">${remedios.map((r) => { const [bg, fg] = CORES[r.cor] || CORES.roxo; return `<div class="linha"><div class="ic p" style="background:${bg};color:${fg}"><i class="ti ${esc(r.icone)}" aria-hidden="true"></i></div><div class="min0"><p class="nm" style="font-size:15px">${esc(r.nome)}</p><p class="st">${descFim(r, hoje)}</p></div><button class="b2" data-fim="${r.id}"><i class="ti ti-calendar-event" style="font-size:15px" aria-hidden="true"></i>${r.continuo || r.fim ? 'Mudar' : 'Até quando?'}</button></div>`; }).join('')}${bicho ? `<div class="linha"><button class="b2" id="novoRem" style="margin:0"><i class="ti ti-plus" aria-hidden="true"></i>Adicionar remédio</button></div>` : ''}</div>
  </div>`;

  app.querySelectorAll('[data-r]').forEach((b) => (b.onclick = () => abreFolhaDar(remedios.find((x) => x.id === Number(b.dataset.r)), b.dataset.h)));
  app.querySelectorAll('[data-cedo]').forEach((b) => (b.onclick = () => toast(`Ainda é cedo: a dose das ${horaCurta(b.dataset.cedo)} só pode ser marcada ${janela} minutos antes da hora.`, { erro: true })));
  ligaFileira(telaHoje);
  ligaAdmin(app);
  if ($('perfil')) $('perfil').onclick = () => abreFolhaAnimal(bicho);
  if ($('ficaAqui')) $('ficaAqui').onclick = () => marcaLocal(bicho);
  if ($('novoRem')) $('novoRem').onclick = () => abreFolhaRemedio(bicho);
  app.querySelectorAll('[data-fim]').forEach((b) => (b.onclick = () => abreFolhaFim(remedios.find((r) => r.id === Number(b.dataset.fim)))));
  desenhaAvisoPush();
  desenhaInstalar();
  ultimaDada = null;
}

const juntaNomes = (l) => (l.length > 1 ? l.slice(0, -1).join(', ') + ' e ' + l[l.length - 1] : l[0] || '');
function descFim(r, hoje) {
  if (r.continuo) return 'Uso contínuo';
  if (!r.fim) return '<span style="color:var(--laranja);font-weight:500">Sem data de fim definida</span>';
  const k = diasEntre(hoje, r.fim);
  if (k < 0) return `Terminou em ${ddmm(r.fim)}`;
  if (k === 0) return 'Hoje é o último dia';
  return `Até ${ddmm(r.fim)} · falta${k === 1 ? '' : 'm'} ${k} dia${k === 1 ? '' : 's'}`;
}

let ultimaDada = null;
async function darDose(botao, remedio_id, horario) {
  botao.disabled = true;
  botao.innerHTML = '<i class="ti ti-loader-2 gira" aria-hidden="true"></i>';
  try {
    const r = await api('dar', { remedio_id, horario });
    ultimaDada = r.dose.id;
    const nome = dados.remedios.find((x) => x.id === remedio_id)?.nome || 'Dose';
    await carrega(true);
    toast(`${nome}: dado às ${r.dose.hora}`, { acao: { rotulo: 'Desfazer', fn: () => desfaz(r.dose.id) } });
  } catch (err) { toast(err.message, { erro: true }); carrega(true); }
}
async function desfaz(dose_id) {
  try { await api('desfazer', { dose_id }); toast('Desfeito'); } catch (err) { toast(err.message, { erro: true }); }
  carrega(true);
}

/* ---------- folha "até quando" ---------- */
let folhaAberta = false, fr = null, escolha = null, mesFolha = null;
function abreFolhaFim(r) {
  fr = r; escolha = r.continuo ? 'c' : r.fim && r.fim >= dados.hoje ? r.fim : null;
  mesFolha = (typeof escolha === 'string' && escolha !== 'c' ? escolha : dados.hoje).slice(0, 7);
  folhaAberta = true;
  desenhaFolha();
  $('ov').classList.add('on'); $('sh').classList.add('on');
}
function fechaFolha() { folhaAberta = false; $('ov').classList.remove('on'); $('sh').classList.remove('on'); if (aoFecharFolha) { const f = aoFecharFolha; aoFecharFolha = null; f(); } }
$('ov').onclick = fechaFolha;
function desenhaFolha() {
  const r = fr, hoje = dados.hoje, [bg, fg] = CORES[r.cor] || CORES.roxo;
  const quick = [5, 7, 10, 14, 30].map((n) => `<button class="chip${escolha === soma(hoje, n - 1) ? ' on' : ''}" data-q="${n}">${n} dias</button>`).join('') + `<button class="chip${escolha === 'c' ? ' on' : ''}" data-q="c">Uso contínuo</button>`;
  const ini = mesFolha + '-01', ult = soma(soma(ini, 32).slice(0, 7) + '-01', -1);
  let cal = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((w) => `<div class="wd">${w}</div>`).join('') + '<div></div>'.repeat(diaSemana(ini));
  for (let d = ini; d <= ult; d = soma(d, 1)) {
    let c = 'cd';
    if (escolha && escolha !== 'c') { if (d === escolha) c += ' end'; else if (d >= hoje && d < escolha) c += ' rg'; }
    if (d === hoje && !c.includes('end')) c += ' td';
    cal += `<button class="${c}" data-d="${d}"${d < hoje ? ' disabled' : ''}>${Number(d.slice(8))}</button>`;
  }
  let resumo, rotulo = 'Salvar';
  if (escolha === 'c') resumo = `Sem data para parar. O ${esc(r.nome.toLowerCase())} fica na lista todos os dias.`;
  else if (!escolha) resumo = 'Escolha um atalho ou toque no dia da última dose.';
  else {
    const k = diasEntre(hoje, escolha) + 1, jaHoje = dados.doses.filter((d) => d.dia === hoje && d.remedio_id === r.id).length;
    const n = k * r.horarios.length - jaHoje, ultH = r.horarios[r.horarios.length - 1];
    resumo = `Última dose em <b>${ddmm(escolha)}, às ${horaCurta(ultH)}</b><br>${k} dia${k > 1 ? 's' : ''} · ${n} dose${n === 1 ? '' : 's'} a partir de agora`;
    rotulo = 'Salvar até ' + ddmm(escolha);
  }
  const podeVoltar = mesFolha > hoje.slice(0, 7);
  $('sh').innerHTML = `<div class="alca"></div>
  <div style="display:flex;align-items:center;gap:12px;margin-bottom:16px"><div class="ic" style="background:${bg};color:${fg}"><i class="ti ${esc(r.icone)}" aria-hidden="true"></i></div><div><p class="sub">Até quando dar o</p><p style="margin:0;font-size:20px;font-weight:700;line-height:1.2">${esc(r.nome)}</p></div><button class="ib" id="fx" aria-label="Fechar" style="margin-left:auto"><i class="ti ti-x" aria-hidden="true"></i></button></div>
  <div class="qs">${quick}</div>
  <div style="border:1px solid var(--linha);border-radius:12px;padding:12px;margin-top:14px;opacity:${escolha === 'c' ? 0.4 : 1};transition:opacity .2s">
  <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px"><button class="ib" id="mp" aria-label="Mês anterior"${podeVoltar ? '' : ' disabled'}><i class="ti ti-chevron-left" aria-hidden="true"></i></button><p style="margin:0;font-size:15px;font-weight:600">${MESES[Number(mesFolha.slice(5)) - 1][0].toUpperCase() + MESES[Number(mesFolha.slice(5)) - 1].slice(1)} ${mesFolha.slice(0, 4)}</p><button class="ib" id="mn" aria-label="Próximo mês"><i class="ti ti-chevron-right" aria-hidden="true"></i></button></div>
  <div class="cal cal2">${cal}</div></div>
  <div class="resumo"><i class="ti ti-calendar-check" style="font-size:20px" aria-hidden="true"></i><p>${resumo}</p></div>
  <div style="display:flex;gap:10px;margin-top:16px"><button class="b2" id="fc" style="padding:12px 16px;font-size:15px">Cancelar</button><button class="b1" id="fs" style="flex:1"${escolha ? '' : ' disabled'}>${rotulo}</button></div>`;
  $('sh').querySelectorAll('[data-q]').forEach((b) => (b.onclick = () => { if (b.dataset.q === 'c') escolha = 'c'; else { escolha = soma(hoje, Number(b.dataset.q) - 1); mesFolha = escolha.slice(0, 7); } desenhaFolha(); }));
  $('sh').querySelectorAll('.cal2 [data-d]:not([disabled])').forEach((b) => (b.onclick = () => { escolha = b.dataset.d; desenhaFolha(); }));
  $('mp').onclick = () => { mesFolha = soma(mesFolha + '-01', -1).slice(0, 7); desenhaFolha(); };
  $('mn').onclick = () => { mesFolha = soma(mesFolha + '-01', 32).slice(0, 7); desenhaFolha(); };
  $('fx').onclick = $('fc').onclick = fechaFolha;
  $('fs').onclick = async () => {
    if (!escolha) return;
    $('fs').disabled = true;
    try {
      await api('fim', escolha === 'c' ? { remedio_id: r.id, continuo: true } : { remedio_id: r.id, fim: escolha });
      fechaFolha();
      toast(`${r.nome}: ${escolha === 'c' ? 'uso contínuo' : 'até ' + ddmm(escolha)}`);
      carrega(true);
    } catch (err) { toast(err.message, { erro: true }); $('fs').disabled = false; }
  };
}

/* ---------- HISTÓRICO ---------- */
let mesVisto = null, filtroR = 'todos', filtroP = 'todos', diaSel = null;
const abertos = new Set();
function telaHistorico() {
  const { hoje, doses, alertas } = dados;
  const bicho = animalAtual(), remedios = remediosDo(bicho);
  const ini = mesVisto + '-01', ult = soma(soma(ini, 32).slice(0, 7) + '-01', -1);
  const comeco = remedios.map((r) => r.inicio).sort()[0] || hoje;
  const dadaEm = new Map(doses.map((d) => [chave(d.remedio_id, d.dia, d.horario), d]));
  const avisos = new Map(alertas.map((a) => [chave(a.remedio_id, a.dia, a.horario), a.enviados]));
  const estado = (d) => {
    if (d < comeco) return 'off';
    if (d > hoje) return 'fut';
    const pv = previstas(remedios, d);
    if (!pv.length) return 'off';
    const g = pv.filter((x) => dadaEm.has(chave(x.r.id, d, x.h))).length;
    if (d === hoje) return 'today';
    return g === 0 ? 'miss' : g < pv.length ? 'part' : 'full';
  };
  const conta = (d) => { const pv = previstas(remedios, d); return [pv.filter((x) => dadaEm.has(chave(x.r.id, d, x.h))).length, pv.length]; };

  let cal = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((w) => `<div class="wd">${w}</div>`).join('') + '<div></div>'.repeat(diaSemana(ini));
  for (let d = ini; d <= ult; d = soma(d, 1)) {
    const s = estado(d), [g, t] = conta(d), dis = s === 'off' || s === 'fut';
    cal += `<button class="cd c-${s}${diaSel === d ? ' sel' : ''}" data-d="${d}"${dis ? ' disabled' : ''} aria-label="Dia ${Number(d.slice(8))}"><span class="n">${Number(d.slice(8))}</span>${s === 'part' || s === 'today' ? `<small>${g}/${t}</small>` : ''}</button>`;
  }

  const pessoas = [...new Set(doses.map((d) => d.pessoa).filter(Boolean))].sort();
  let tot = 0, dad = 0, noh = 0, soma_ = 0, lista = '';
  const fim = ult < hoje ? ult : hoje;
  for (let d = fim; d >= ini && d >= comeco; d = soma(d, -1)) {
    const s = estado(d); if (s === 'off') continue;
    const pv = previstas(remedios, d).sort((a, b) => min(a.h) - min(b.h) || a.r.ordem - b.r.ordem);
    const linhas = pv.filter((x) => (filtroR === 'todos' || x.r.id === filtroR) && (filtroP === 'todos' || dadaEm.get(chave(x.r.id, d, x.h))?.pessoa === filtroP));
    if (!linhas.length) continue;
    const [g, t] = conta(d);
    let atrasos = 0, rows = '';
    for (const x of linhas) {
      const z = dadaEm.get(chave(x.r.id, d, x.h)), al = avisos.get(chave(x.r.id, d, x.h)) || 0, [bg, fg] = CORES[x.r.cor] || CORES.roxo;
      let tag, st;
      if (!z && d === hoje && min(dados.agora) < min(x.h) + 5) { tag = '<span class="tg" style="background:var(--osso);color:var(--ardosia)">Mais tarde</span>'; st = 'Às ' + horaCurta(x.h); }
      else if (!z) { tot++; tag = '<span class="tg" style="background:var(--verm-bg);color:var(--verm)">Não dada</span>'; st = `Marcada ${x.h}` + (al ? ` · ${al} aviso${al > 1 ? 's' : ''} sem resposta` : ' · ninguém registrou') + (souAdmin() ? `<br>${botaoAdmin(x.r.id, d, x.h)}` : ''); }
      else {
        tot++; dad++;
        const dl = min(z.hora) - min(x.h);
        if (dl <= 15) { noh++; tag = '<span class="tg" style="background:#eef0f3;color:var(--grafite)">No horário</span>'; }
        else { atrasos++; tag = `<span class="tg" style="background:var(--laranja-bg);color:var(--laranja)">+${dl >= 60 ? Math.floor(dl / 60) + 'h' + pad(dl % 60) : dl + ' min'}</span>`; }
        soma_ += Math.max(0, dl);
        st = `<b style="font-weight:600;color:#000">${esc(z.pessoa || 'Alguém')}</b> deu · marcada ${x.h}` + (al ? ` · ${al} aviso${al > 1 ? 's' : ''}` : '')
          + (z.distancia_m != null ? ` · <i class="ti ti-map-pin" aria-hidden="true"></i> ${z.distancia_m} m` : '')
          + (z.registrado_por ? `<br><i class="ti ti-shield-check" aria-hidden="true"></i> registrado pelo ${esc(z.registrado_por)} em ${esc(z.registrado_em)}` : '')
          + (z.rede_empresa === true ? ' · <i class="ti ti-wifi" aria-hidden="true"></i> rede da empresa' : z.rede_empresa === false ? ' · <span style="color:var(--laranja)"><i class="ti ti-wifi-off" aria-hidden="true"></i> outra rede</span>' : '');
      }
      rows += `<div class="row"><div class="ic p" style="background:${bg};color:${fg}"><i class="ti ${esc(x.r.icone)}" aria-hidden="true"></i></div><div class="min0"><p class="nm">${esc(x.r.nome)}</p><p class="st">${st}</p></div><div class="tm"><p class="h" style="color:${z ? '#000' : 'var(--nevoa)'}">${z ? z.hora : '—'}</p>${tag}</div></div>`;
    }
    const bs = { full: 'background:var(--carvao);color:#fff', part: 'background:var(--laranja-bg);color:var(--laranja)', miss: 'background:var(--verm-bg);color:var(--verm)', today: 'background:#fff;color:#000;box-shadow:inset 0 0 0 2px var(--carvao)' }[s];
    const tentsDia = (dados.tentativas || []).filter((t) => t.dia === d && remedios.some((r) => r.id === t.remedio_id) && (filtroR === 'todos' || t.remedio_id === filtroR) && (filtroP === 'todos' || t.pessoa === filtroP));
    for (const t of tentsDia) rows += `<div class="row" style="background:#fff7f7"><div class="ic p" style="background:var(--verm-bg);color:var(--verm)"><i class="ti ti-map-pin-off" aria-hidden="true"></i></div><div class="min0"><p class="nm" style="color:var(--verm)">Tentativa barrada · ${esc(remedios.find((r) => r.id === t.remedio_id)?.nome || '')}</p><p class="st">${textoTentativa(t)}</p></div></div>`;
    const sub = (s === 'full' ? 'Todas dadas' + (atrasos ? ` · ${atrasos} com atraso` : ' no horário') : s === 'miss' ? 'Nenhuma dose marcada' : s === 'today' ? `${g} de ${t} até agora` : `${t - g} dose${t - g > 1 ? 's' : ''} faltando`) + (tentsDia.length ? ` · <span style="color:var(--verm)">${tentsDia.length} barrada${tentsDia.length > 1 ? 's' : ''}</span>` : '');
    const lab = d === hoje ? 'Hoje' : d === soma(hoje, -1) ? 'Ontem' : SEMANA[diaSemana(d)][0].toUpperCase() + SEMANA[diaSemana(d)].slice(1);
    const op = abertos.has(d);
    lista += `<div class="card acc${op ? ' op' : ''}${diaSel === d ? ' hl' : ''}" id="a${d}"><button class="ah" data-a="${d}" aria-expanded="${op}"><div class="badge" style="${bs}"><b>${Number(d.slice(8))}</b><span>${MESES[Number(d.slice(5, 7)) - 1].slice(0, 3)}</span></div><div><p class="nm" style="font-size:15px">${lab}</p><p class="st">${sub}</p></div><i class="ti ti-chevron-down chev" aria-hidden="true"></i></button><div class="ab"><div>${rows}</div></div></div>`;
  }

  const podeVoltar = mesVisto > comeco.slice(0, 7), podeIr = mesVisto < hoje.slice(0, 7);
  const nomeMes = MESES[Number(mesVisto.slice(5)) - 1];
  app.innerHTML = `<div class="tela">
  <div style="display:flex;align-items:center;justify-content:space-between;gap:12px"><p class="titulo">Histórico</p><button class="b2 naoimprime" id="pdf"><i class="ti ti-file-type-pdf" style="font-size:17px" aria-hidden="true"></i>PDF para o vet</button></div>
  <div class="naoimprime">${fileiraAnimais(bicho)}</div>
  <div class="card" style="padding:16px 14px;margin-top:20px">
  <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px"><button class="ib naoimprime" id="mp" aria-label="Mês anterior"${podeVoltar ? '' : ' disabled'}><i class="ti ti-chevron-left" aria-hidden="true"></i></button>
  <div style="text-align:center"><p style="margin:0;font-size:16px;font-weight:600">${nomeMes[0].toUpperCase() + nomeMes.slice(1)} ${mesVisto.slice(0, 4)}</p><p class="sub" style="font-size:12px">${esc(bicho?.nome || '')} · tratamento desde ${ddmm(comeco)}</p></div>
  <button class="ib naoimprime" id="mn" aria-label="Próximo mês"${podeIr ? '' : ' disabled'}><i class="ti ti-chevron-right" aria-hidden="true"></i></button></div>
  <div class="cal" id="cal">${cal}</div>
  <div class="lg"><span><i style="background:var(--carvao)"></i>Todas dadas</span><span><i style="background:var(--laranja-bg);border:1px solid var(--laranja-borda)"></i>Faltou dose</span><span><i style="background:var(--verm-bg);border:1px solid #e57373"></i>Nenhuma</span><span><i style="background:#fff;border:2px solid var(--carvao)"></i>Hoje</span></div></div>
  <div class="mets"><div class="card met"><p class="sub">Dadas</p><p class="v">${dad}/${tot}</p></div><div class="card met"><p class="sub">No horário</p><p class="v">${dad ? Math.round((noh / dad) * 100) + '%' : '—'}</p></div><div class="card met" style="background:var(--gelo);box-shadow:none"><p class="sub" style="color:var(--grafite)">Atraso médio</p><p class="v">${dad ? Math.round(soma_ / dad) + ' min' : '—'}</p></div></div>
  <div class="secao"><p>Dia a dia</p><span class="naoimprime">Toque para abrir</span></div>
  <div class="chips naoimprime">${[['todos', 'Todos'], ...remedios.map((r) => [r.id, r.nome])].map(([v, n]) => `<button class="chip${filtroR === v ? ' on' : ''}" data-fr="${v}">${esc(n)}</button>`).join('')}</div>
  ${pessoas.length > 1 ? `<div class="chips naoimprime" style="margin-bottom:14px">${['todos', ...pessoas].map((p) => `<button class="chip${filtroP === p ? ' on' : ''}" data-fp="${esc(p)}">${p === 'todos' ? 'Todas as pessoas' : esc(p)}</button>`).join('')}</div>` : '<div style="height:6px"></div>'}
  ${lista || '<p class="sub" style="text-align:center;margin:32px 0;font-size:14px">Nenhuma dose neste mês com esse filtro.</p>'}
  </div>`;

  app.querySelectorAll('#cal [data-d]:not([disabled])').forEach((b) => (b.onclick = () => {
    const d = b.dataset.d;
    if (diaSel === d) { diaSel = null; abertos.delete(d); } else { diaSel = d; abertos.add(d); }
    telaHistorico();
    const alvo = $('a' + d);
    if (alvo && diaSel) alvo.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  }));
  app.querySelectorAll('[data-a]').forEach((b) => (b.onclick = () => {
    const d = b.dataset.a, a = b.parentElement;
    if (abertos.has(d)) { abertos.delete(d); if (diaSel === d) diaSel = null; a.classList.remove('hl'); } else abertos.add(d);
    a.classList.toggle('op', abertos.has(d)); b.setAttribute('aria-expanded', abertos.has(d));
    app.querySelectorAll('#cal .cd').forEach((c) => c.classList.toggle('sel', c.dataset.d === diaSel));
  }));
  app.querySelectorAll('[data-fr]').forEach((b) => (b.onclick = () => { filtroR = b.dataset.fr === 'todos' ? 'todos' : Number(b.dataset.fr); telaHistorico(); }));
  app.querySelectorAll('[data-fp]').forEach((b) => (b.onclick = () => { filtroP = b.dataset.fp; telaHistorico(); }));
  $('mp').onclick = () => { mesVisto = soma(mesVisto + '-01', -1).slice(0, 7); diaSel = null; carrega(); };
  $('mn').onclick = () => { mesVisto = soma(mesVisto + '-01', 32).slice(0, 7); diaSel = null; carrega(); };
  $('pdf').onclick = () => window.print();
  ligaFileira(() => { filtroR = 'todos'; filtroP = 'todos'; diaSel = null; telaHistorico(); });
  ligaAdmin(app);
}

/* ---------- PESSOAS ---------- */
function telaPessoas() {
  const { pessoas, animais } = dados;
  const nomesAnimais = juntaNomes(animais.map((a) => a.nome)) || 'dog';
  app.innerHTML = `<div class="tela">
  <p class="titulo">Pessoas</p><p class="sub" style="margin-top:4px">Quem marca os remédios de ${esc(nomesAnimais)}.</p>
  <div class="card trat" style="margin-top:20px">${pessoas.map((p) => `<div class="linha"><span class="inicial" style="width:36px;height:36px;border-radius:10px;font-size:15px;${p.id === sessao.pessoa.id ? '' : 'background:var(--osso);color:#000;box-shadow:var(--sombra)'}">${esc(p.nome[0].toUpperCase())}</span><div class="min0"><p class="nm" style="font-size:15px">${esc(p.nome)}${p.id === sessao.pessoa.id ? ' <span class="sub">(você)</span>' : ''}</p><p class="st">${p.aparelhos ? `<i class="ti ti-bell" aria-hidden="true"></i> Avisos ligados em ${p.aparelhos} celular${p.aparelhos > 1 ? 'es' : ''}` : '<span style="color:var(--laranja)">Avisos desligados</span>'}</p></div></div>`).join('')}</div>
  <div class="card aviso" style="margin-top:12px"><span class="q" style="background:#dcf8e6;color:#128c4a"><i class="ti ti-brand-whatsapp" aria-hidden="true"></i></span><div style="flex:1"><p style="margin:0;font-weight:600;color:#000">Chamar mais alguém</p><p class="sub" style="font-size:13px;margin-top:2px">Manda o link do app pelo WhatsApp. O PIN você passa à parte.</p></div><a class="b1" id="zap" href="#" style="padding:10px 14px;font-size:14px;text-decoration:none;white-space:nowrap">Compartilhar</a></div>
  <div class="secao"><p>Avisos neste celular</p></div>
  <div id="avisoPush2"></div>
  <div class="secao"><p>Casa</p></div>
  <div class="card trat">
  ${animais.map((a) => `<div class="linha">${avatarImg(a, 36)}<div class="min0"><p class="nm" style="font-size:15px">${esc(a.nome)}</p><p class="st">${localDe(a)}</p></div><button class="b2" data-edit-animal="${a.id}">Editar</button></div>`).join('')}
  <div class="linha"><button class="b2" id="novoAnimal" style="margin:0"><i class="ti ti-plus" aria-hidden="true"></i>Adicionar animal</button></div>
  <div class="linha"><div class="ic p" style="background:var(--gelo);color:#000"><i class="ti ti-wifi" aria-hidden="true"></i></div><div class="min0"><p class="nm" style="font-size:15px">Rede da empresa</p><p class="st">${!dados.tem_rede ? 'Não gravada' : dados.na_rede ? 'Este celular está nela agora' : 'Gravada · este celular está em outra rede'}</p></div><button class="b2" id="gravaRede">${dados.tem_rede ? 'Gravar de novo' : 'Gravar'}</button></div>
  <div class="linha"><div class="ic p" style="background:var(--osso);color:#000"><i class="ti ti-lock" aria-hidden="true"></i></div><div class="min0"><p class="nm" style="font-size:15px">PIN da casa</p><p class="st" id="pinTxt">••••</p></div><button class="b2" id="verPin">Ver</button><button class="b2" id="trocaPin" style="margin-left:6px">Trocar</button></div>
  <div class="linha"><div class="ic p" style="background:var(--osso);color:#000"><i class="ti ti-switch-horizontal" aria-hidden="true"></i></div><div class="min0"><p class="nm" style="font-size:15px">Trocar de pessoa</p><p class="st">Este celular está como ${esc(sessao.pessoa.nome)}.</p></div><button class="b2" id="troca">Trocar</button></div>
  <div class="linha"><div class="ic p" style="background:var(--verm-bg);color:var(--verm)"><i class="ti ti-logout" aria-hidden="true"></i></div><div class="min0"><p class="nm" style="font-size:15px">Sair deste celular</p><p class="st">Esquece o PIN aqui. Os registros continuam.</p></div><button class="b2" id="sai">Sair</button></div>
  </div></div>`;
  desenhaAvisoPush('avisoPush2', true);
  const texto = `Oi! Estou usando um app para marcar os remédios de ${nomesAnimais}: quem deu e a que horas, com aviso no celular se ninguém der. Abre aqui: ${location.origin}
O PIN da casa eu te passo.`;
  $('zap').href = 'https://wa.me/?text=' + encodeURIComponent(texto);
  $('zap').target = '_blank'; $('zap').rel = 'noopener';
  $('verPin').onclick = () => { const t = $('pinTxt'), vis = t.dataset.v === '1'; t.textContent = vis ? '••••' : sessao.pin; t.dataset.v = vis ? '0' : '1'; $('verPin').textContent = vis ? 'Ver' : 'Esconder'; };
  $('trocaPin').onclick = () => pergunta('PIN novo (4 a 8 números)', '', async (v) => {
    if (!/^\d{4,8}$/.test(v)) throw new Error('O PIN tem de ter de 4 a 8 números.');
    await api('trocar_pin', { novo_pin: v });
    sessao.pin = v; gravaSessao(sessao);
    toast('PIN trocado. Os outros celulares vão pedir o PIN novo.');
    telaPessoas();
  });
  app.querySelectorAll('[data-edit-animal]').forEach((b) => (b.onclick = () => abreFolhaAnimal(animais.find((a) => a.id === Number(b.dataset.editAnimal)))));
  $('novoAnimal').onclick = () => abreFolhaAnimal(null);
  $('gravaRede').onclick = () => confirma('Gravar a rede da empresa?', 'Faça isso conectado no Wi-Fi da empresa. Cada dose passa a mostrar se foi marcada nessa rede ou em outra. Não bloqueia ninguém.', 'Gravar esta rede', async () => { try { await api('rede_empresa'); toast('Rede da empresa gravada'); carrega(true); } catch (err) { toast(err.message, { erro: true }); } });
  $('troca').onclick = () => confirma('Trocar de pessoa?', 'Você escolhe outro nome com o mesmo PIN.', 'Trocar', () => { const pin = sessao.pin; sessao = {}; gravaSessao({}); sessao.pin = pin; api('estado').then((e) => { $('nav').hidden = true; telaEntrar(e); $('pin').value = pin; }); });
  $('sai').onclick = () => confirma('Sair deste celular?', 'Para entrar de novo, vai precisar do PIN da casa.', 'Sair', () => { sessao = {}; gravaSessao({}); try { localStorage.removeItem('remedio.cache'); } catch { /* nada */ } location.hash = ''; inicia(); });
}

/* ---------- diálogos próprios (sem prompt/confirm do navegador) ---------- */
function dialogo(html, aoAbrir) {
  const d = document.createElement('dialog');
  d.style.cssText = 'border:none;border-radius:18px;padding:22px;max-width:340px;width:calc(100% - 32px);box-shadow:0 10px 40px rgba(0,0,0,.2);font-family:inherit';
  d.innerHTML = html;
  document.body.appendChild(d);
  d.addEventListener('close', () => d.remove());
  d.showModal();
  aoAbrir(d);
}
function confirma(t, s, rotulo, fn) {
  dialogo(`<p style="margin:0;font-size:18px;font-weight:700">${esc(t)}</p><p class="sub" style="margin-top:6px;font-size:14px;line-height:1.5">${esc(s)}</p><div style="display:flex;gap:10px;margin-top:20px"><button class="b2" data-x style="flex:1;justify-content:center;padding:11px">Cancelar</button><button class="b1" data-ok style="flex:1">${esc(rotulo)}</button></div>`, (d) => {
    d.querySelector('[data-x]').onclick = () => d.close();
    d.querySelector('[data-ok]').onclick = () => { d.close(); fn(); };
  });
}
function pergunta(t, valor, fn) {
  dialogo(`<form method="dialog"><p style="margin:0;font-size:18px;font-weight:700">${esc(t)}</p><label class="campo" style="margin-top:12px"><input data-v maxlength="30" value="${esc(valor)}" required></label><p class="erro-txt" data-e></p><div style="display:flex;gap:10px;margin-top:8px"><button type="button" class="b2" data-x style="flex:1;justify-content:center;padding:11px">Cancelar</button><button class="b1" data-ok style="flex:1">Salvar</button></div></form>`, (d) => {
    d.querySelector('[data-x]').onclick = () => d.close();
    d.querySelector('form').onsubmit = async (ev) => {
      ev.preventDefault();
      const v = d.querySelector('[data-v]').value.trim();
      if (!v) return (d.querySelector('[data-e]').textContent = 'Escreva um nome.');
      try { await fn(v); d.close(); } catch (err) { d.querySelector('[data-e]').textContent = err.message; }
    };
  });
}

/* ---------- avisos no celular (Web Push) ---------- */
const ehIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const instalado = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const temPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
let registro = null;
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').then((r) => (registro = r)).catch(() => {});

function b64(s) { const p = '='.repeat((4 - (s.length % 4)) % 4), b = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from([...b].map((c) => c.charCodeAt(0))); }
async function assinatura() { const r = registro || (await navigator.serviceWorker.ready); return r.pushManager.getSubscription(); }
async function ligaAvisos() {
  try {
    const p = await Notification.requestPermission();
    if (p !== 'granted') { toast('Os avisos ficaram bloqueados neste celular.', { erro: true }); desenhaAvisos(); return; }
    const r = registro || (await navigator.serviceWorker.ready);
    const s = (await r.pushManager.getSubscription()) || (await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(dados.vapid) }));
    await api('inscrever', { sub: s.toJSON() });
    toast('Avisos ligados neste celular');
    carrega(true);
  } catch (err) { toast('Não deu para ligar os avisos: ' + err.message, { erro: true }); }
}
let jaInscreveu = false;
async function inscreveSeJaPermitiu() {
  if (jaInscreveu || !temPush || Notification.permission !== 'granted' || !dados?.vapid) return;
  jaInscreveu = true;
  try { const s = await assinatura(); if (s) await api('inscrever', { sub: s.toJSON() }); } catch { /* tenta na próxima abertura */ }
}
let alvoAviso = 'avisoPush', completo = false;
function desenhaAvisoPush(alvo = 'avisoPush', comp = false) { alvoAviso = alvo; completo = comp; desenhaAvisos(); }
async function desenhaAvisos() {
  const el = $(alvoAviso); if (!el) return;
  const caixa = (ic, cor, t, s, bt) => `<div class="card aviso" style="margin-top:${completo ? 0 : 16}px;align-items:flex-start"><span class="q" style="${cor}"><i class="ti ${ic}" aria-hidden="true"></i></span><div style="flex:1"><p style="margin:0;font-weight:600;color:#000">${t}</p><div class="sub" style="font-size:13px;margin-top:2px;line-height:1.5">${s}</div>${bt || ''}</div></div>`;
  if (ehIOS && !instalado) {
    el.innerHTML = caixa('ti-device-mobile', 'background:var(--gelo);color:#000', 'Para receber os avisos no iPhone', '<ol class="passos"><li>Toque em <i class="ti ti-share-2" aria-hidden="true"></i> <b>Compartilhar</b>, embaixo no Safari</li><li>Escolha <b>Adicionar à Tela de Início</b></li><li>Abra o app pelo ícone novo e ligue os avisos</li></ol>');
    return;
  }
  if (!temPush) { el.innerHTML = completo ? caixa('ti-bell-off', 'background:var(--osso);color:var(--ardosia)', 'Este navegador não recebe avisos', 'Abra no Chrome (Android) ou pelo ícone na Tela de Início (iPhone).') : ''; return; }
  if (Notification.permission === 'denied') { el.innerHTML = caixa('ti-bell-off', 'background:var(--verm-bg);color:var(--verm)', 'Avisos bloqueados neste celular', 'Libere as notificações deste site nas configurações do navegador e abra o app de novo.'); return; }
  const s = Notification.permission === 'granted' ? await assinatura().catch(() => null) : null;
  if (s) {
    el.innerHTML = completo ? caixa('ti-bell-ringing', 'background:var(--gelo);color:#000', 'Avisos ligados', '10 minutos antes da hora chega um lembrete. Se ninguém marcar, este celular toca 5 minutos depois da hora e daí de 5 em 5 minutos até alguém marcar.', '<button class="b2" id="testa" style="margin-top:10px">Mandar um aviso de teste</button>') : '';
    const t = $('testa'); if (t) t.onclick = async () => { t.disabled = true; try { await api('testar_aviso'); toast('Aviso de teste enviado'); } catch (err) { toast(err.message, { erro: true }); } t.disabled = false; };
    return;
  }
  el.innerHTML = caixa('ti-bell', 'background:var(--laranja-bg);color:var(--laranja)', 'Ligue os avisos', 'Assim este celular toca se o remédio não for dado na hora.', '<button class="b1" id="liga" style="margin-top:10px;padding:10px 14px;font-size:14px">Ligar avisos</button>');
  $('liga').onclick = ligaAvisos;
}

/* ---------- ícone na tela inicial (Android: botão; iPhone: pelo Safari) ---------- */
let pedidoInstalar = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); pedidoInstalar = e; desenhaInstalar(); });
window.addEventListener('appinstalled', () => { pedidoInstalar = null; desenhaInstalar(); toast('App instalado na tela inicial'); });
function desenhaInstalar() {
  const el = $('instalar'); if (!el) return;
  if (instalado || !pedidoInstalar) { el.innerHTML = ''; return; }
  el.innerHTML = `<div class="card aviso" style="margin-top:16px"><span class="q logo" style="border-radius:8px"><i class="ti ti-paw" aria-hidden="true"></i></span><div style="flex:1"><p style="margin:0;font-weight:600;color:#000">Ícone na tela inicial</p><p class="sub" style="font-size:13px;margin-top:2px">Abre direto, como um app.</p></div><button class="b1" id="bInstalar" style="padding:10px 14px;font-size:14px">Instalar</button></div>`;
  $('bInstalar').onclick = async () => { const p = pedidoInstalar; pedidoInstalar = null; p.prompt(); await p.userChoice.catch(() => {}); desenhaInstalar(); };
}

inicia();
