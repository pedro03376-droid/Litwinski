/* Global Chart.js polish — applies to every chart, filled only where a
       chart's own options don't already override it (visual-only). */
    (function () {
      if (typeof Chart === 'undefined') return;
      const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      Chart.defaults.font.family = "'Inter', sans-serif";
      Chart.defaults.font.size = 12;
      Chart.defaults.color = '#94A3B8';
      Chart.defaults.animation = reduce ? false : { duration: 700, easing: 'easeOutQuart' };
      Chart.defaults.animations = reduce ? {} : { y: { from: (ctx) => (ctx.chart.scales.y ? ctx.chart.scales.y.getPixelForValue(0) : undefined) } };
      Chart.defaults.plugins.legend.labels.usePointStyle = true;
      Chart.defaults.plugins.legend.labels.boxWidth = 8;
      Chart.defaults.plugins.legend.labels.padding = 14;
      const tt = Chart.defaults.plugins.tooltip;
      tt.backgroundColor = 'rgba(15,23,42,.95)';
      tt.borderColor = 'rgba(255,255,255,.12)';
      tt.borderWidth = 1;
      tt.titleColor = '#F8FAFC';
      tt.bodyColor = '#CBD5E1';
      tt.padding = 12;
      tt.cornerRadius = 10;
      tt.boxPadding = 6;
      tt.usePointStyle = true;
      tt.titleFont = { weight: '700', size: 12 };
    })();
  

/* ── next inline block ── */


// ═══════════════════════════════════════════════════════════
// ARMAZENAMENTO DE FOTOS — IndexedDB (muito mais espaço que o
// localStorage ~5MB). As fotos (base64) saem das coleções e vão pro
// IndexedDB; a coleção guarda só uma referência "idb:<id>". Leitura é
// síncrona via cache em memória (hidratado no boot). Nuvem e backup
// continuam com a foto embutida (self-contained) — ver _schedulePush
// e _gkSnapshot. Degrada bem: sem IndexedDB, as fotos ficam inline.
// ═══════════════════════════════════════════════════════════
const _PHOTO_FIELD = { goleiras: 'foto', pen_fotos: 'foto' };
const _phCache = new Map();   // id -> dataURL
const _phRev = new Map();     // dataURL -> id
let _phDBp = null;
function _phDB() {
  if (_phDBp) return _phDBp;
  _phDBp = new Promise((res, rej) => {
    try { const r = indexedDB.open('gkhub_photos', 1);
      r.onupgradeneeded = () => { try { r.result.createObjectStore('photos'); } catch (e) {} };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    } catch (e) { rej(e); }
  });
  return _phDBp;
}
async function _photosHydrate() {
  if (!('indexedDB' in window)) return;
  try {
    const db = await _phDB();
    await new Promise((res) => {
      const tx = db.transaction('photos', 'readonly'); const cur = tx.objectStore('photos').openCursor();
      cur.onsuccess = e => { const c = e.target.result; if (c) { _phCache.set(c.key, c.value); _phRev.set(c.value, c.key); c.continue(); } else res(); };
      cur.onerror = () => res();
    });
  } catch (e) {}
}
function _phPut(id, url) { try { _phDB().then(db => { const tx = db.transaction('photos', 'readwrite'); tx.objectStore('photos').put(url, id); }).catch(() => {}); } catch (e) {} }
function _phNewId() { return 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
function _phRefToUrl(v) { if (typeof v !== 'string') return v; if (v.indexOf('idb:') === 0) { return _phCache.get(v.slice(4)) || ''; } return v; }
function _phUrlToRef(v) {
  if (typeof v !== 'string' || v.indexOf('data:') !== 0) return v;
  if (!('indexedDB' in window)) return v;   // sem IndexedDB: mantém inline
  let id = _phRev.get(v);
  if (!id) { id = _phNewId(); _phCache.set(id, v); _phRev.set(v, id); _phPut(id, v); }
  return 'idb:' + id;
}
function _phResolveArr(arr, f) { return Array.isArray(arr) ? arr.map(it => { if (it && typeof it === 'object' && f in it) { const u = _phRefToUrl(it[f]); if (u !== it[f]) return { ...it, [f]: u }; } return it; }) : arr; }
function _phExtractArr(arr, f) { return Array.isArray(arr) ? arr.map(it => { if (it && typeof it === 'object' && typeof it[f] === 'string' && it[f].indexOf('data:') === 0) return { ...it, [f]: _phUrlToRef(it[f]) }; return it; }) : arr; }
// Hidrata o cache e converte fotos inline já existentes em referências (libera o localStorage).
async function _photosBoot() {
  await _photosHydrate();
  const was = DB._suppressSync; DB._suppressSync = true;
  try { Object.keys(_PHOTO_FIELD).forEach(k => { try { const arr = DB.load(k); if (Array.isArray(arr) && arr.length) DB.save(k, arr); } catch (e) {} }); } catch (e) {}
  DB._suppressSync = was;
  try { const a = document.querySelector('.page.active')?.id?.replace('page-', ''); if (a && typeof navigate === 'function') navigate(a); } catch (e) {}
  try { if (typeof refreshDashboard === 'function') refreshDashboard(); } catch (e) {}
}

// ═══════════════════════════════════════════════════════════
// DATA STORE
// ═══════════════════════════════════════════════════════════
// Cache de leitura. O JSON.parse de uma coleção grande custa caro e helpers
// como _modalidadeOf/_naipeOf são chamados milhares de vezes num render só
// (medido: 4.688 leituras de goleiras na página executivo).
// A chave do cache é a PRÓPRIA string guardada no localStorage: se qualquer
// coisa gravar por fora (importar backup, trocar de clube, baixar da nuvem),
// a string muda e o cache erra sozinho. Não tem como servir dado velho.
const _dbCache = new Map();
const DB = {
  load(key) {
    const raw = localStorage.getItem('gkhub_' + key) || '[]';
    let c = _dbCache.get(key);
    if (!c || c.raw !== raw) {
      let v; try { v = JSON.parse(raw); } catch { return []; }
      c = { raw, val: v };
      _dbCache.set(key, c);
    }
    // Coleções com foto: _phResolveArr já devolve um array novo a cada chamada
    // (e precisa rodar sempre, porque o cache de fotos hidrata depois do boot).
    if (_PHOTO_FIELD[key]) return _phResolveArr(c.val, _PHOTO_FIELD[key]);
    // Demais: cópia rasa, para quem ordenar ou mexer na lista não afetar o cache.
    return Array.isArray(c.val) ? c.val.slice() : c.val;
  },
  save(key, data) {
    // Fotos vão pro IndexedDB; no localStorage guarda só a referência.
    const toStore = _PHOTO_FIELD[key] ? _phExtractArr(data, _PHOTO_FIELD[key]) : data;
    try {
      localStorage.setItem('gkhub_'+key, JSON.stringify(toStore));
    } catch (e) {
      // Armazenamento cheio: avisa em vez de falhar silenciosamente e perder dados.
      if (e && (e.name === 'QuotaExceededError' || e.code === 22 || /quota/i.test(e.message || ''))) {
        try { toast('Armazenamento deste navegador cheio. Exporte um backup e remova fotos/dados antigos para liberar espaço.', 'error'); } catch (_) {}
        return;   // não sincroniza um dado que não foi salvo localmente
      }
      throw e;
    }
    // Sincronização automática a cada ação: envia a coleção à nuvem (debounce)
    // com a foto EMBUTIDA (data, não a referência) — nuvem continua self-contained.
    if (!DB._suppressSync && typeof _schedulePush === 'function' && typeof _isAutoSync === 'function' && _isAutoSync(key)) _schedulePush(key, data);
  },
  get goleiras()  { return this.load('goleiras'); },
  get partidas()  { return this.load('partidas'); },
  get scouts()    { return this.load('scouts'); },
  saveGoleiras(d) { this.save('goleiras', d); },
  savePartidas(d) { this.save('partidas', d); },
  saveScouts(d)   { this.save('scouts', d); },
  get notifications() { return this.load('notifications'); },
  get auditlog()      { return this.load('auditlog'); },
  get reports()       { return this.load('reports'); },
  get lesoes()        { return this.load('lesoes'); },
  get pid()           { return this.load('pid'); },
  get seasons()       { return this.load('seasons'); },
  saveSeasons(d)      { this.save('seasons', d); },
  get competicoes()   { return this.load('competicoes'); },
  saveCompeticoes(d)  { this.save('competicoes', d); },
  get def_lances()    { return this.load('def_lances'); },
  saveDeflances(d)    { this.save('def_lances', d); },
  get penaltis()      { return this.load('penaltis'); },
  savePenaltis(d)     { this.save('penaltis', d); },
  get pen_fotos()     { return this.load('pen_fotos'); },
  savePenfotos(d)     { this.save('pen_fotos', d); },
  get reacao()        { return this.load('reacao'); },
  saveReacao(d)       { this.save('reacao', d); },
  get reacao_hist()   { return this.load('reacao_hist'); },
  saveReacaoHist(d)   { this.save('reacao_hist', d); },
  get periodizacao()  { return this.load('periodizacao'); },
  savePeriodizacao(d) { this.save('periodizacao', d); },
  get aianalyses()    { return this.load('aianalyses'); },
  saveAianalyses(d)   { this.save('aianalyses', d); },
  saveNotifications(d){ this.save('notifications', d); },
  saveAuditlog(d)     { this.save('auditlog', d); },
  saveReports(d)      { this.save('reports', d); },
  saveLesoes(d)       { this.save('lesoes', d); },
  savePID(d)          { this.save('pid', d); },
};

/* ═══════════════════════════════════════════════════════════
   SISTEMA — Notificações · Auditoria · Central de Relatórios
   Persistido em localStorage (mesmo padrão do DB). Aditivo.
   ═══════════════════════════════════════════════════════════ */
function _nowParts() {
  const d = new Date();
  return { ts: d.getTime(), date: d.toISOString().slice(0, 10), time: d.toTimeString().slice(0, 5) };
}
function _uid() { return 'x' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36); }
function _currentUserName() {
  // 'gkhub_backend_email' é resto do servidor central: só é lido, para o
  // histórico de quem já usava o app não trocar de autor de uma vez.
  return localStorage.getItem('gkhub_backend_email')
      || localStorage.getItem('gkhub_user_name')
      || 'Você';
}

// Audit log — capped ring buffer
function logAudit(module, description) {
  try {
    const { ts, date, time } = _nowParts();
    const list = DB.auditlog;
    list.unshift({ id: _uid(), user: _currentUserName(), ts, date, time, module, description });
    DB.saveAuditlog(list.slice(0, 500));
  } catch (e) {}
}

// In-app notification store
function pushNotif(type, title, text) {
  try {
    const { ts } = _nowParts();
    const list = DB.notifications;
    list.unshift({ id: _uid(), type: type || 'info', title, text: text || '', ts, read: false });
    DB.saveNotifications(list.slice(0, 200));
    updateNotifBadge();
  } catch (e) {}
}

// Report library entry (metadata for generated PDFs)
function logReport(meta) {
  try {
    const { ts, date } = _nowParts();
    const list = DB.reports;
    list.unshift({ id: _uid(), ts, date, favorite: false, ...meta });
    DB.saveReports(list.slice(0, 300));
  } catch (e) {}
}

function updateNotifBadge() {
  const badge = document.getElementById('notif-badge');
  if (!badge) return;
  const n = DB.notifications.filter(x => !x.read).length;
  if (n > 0) { badge.style.display = 'block'; badge.textContent = n > 99 ? '99+' : String(n); }
  else badge.style.display = 'none';
}

const _NOTIF_ICON = { match: '⚽', partida: '⚽', scout: '📊', pdf: '📄', report: '📄', alert: '⚠️', goal: '🎯', info: 'ℹ️', sync: '☁️', csv: '📁' };
function _relTime(ts) {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return 'agora';
  if (s < 3600) return Math.floor(s / 60) + ' min';
  if (s < 86400) return Math.floor(s / 3600) + ' h';
  const d = Math.floor(s / 86400);
  return d < 30 ? d + ' d' : formatDate(new Date(ts).toISOString().slice(0, 10));
}

// ── Notificações ──
function renderNotificacoes() {
  updateNotifBadge();
  const el = document.getElementById('notif-list');
  if (!el) return;
  const q = (document.getElementById('notif-search')?.value || '').trim().toLowerCase();
  const f = document.getElementById('notif-filter')?.value || '';
  let list = DB.notifications;
  if (f === 'unread') list = list.filter(n => !n.read);
  else if (f) list = list.filter(n => n.type === f);
  if (q) list = list.filter(n => (n.title || '').toLowerCase().includes(q) || (n.text || '').toLowerCase().includes(q));
  if (!list.length) { el.innerHTML = '<div class="empty-state"><p>Nenhuma notificação.</p></div>'; return; }
  el.innerHTML = list.map(n => `
    <div style="display:flex;gap:12px;align-items:flex-start;padding:12px 4px;border-bottom:1px solid var(--border);${n.read ? 'opacity:.62;' : ''}">
      <span style="font-size:18px;">${_NOTIF_ICON[n.type] || 'ℹ️'}</span>
      <div style="flex:1;min-width:0;">
        <div style="font-weight:700;font-size:13px;">${_esc(n.title || '')}${n.read ? '' : ' <span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--primary);vertical-align:middle;margin-left:4px;"></span>'}</div>
        <div style="font-size:12px;color:var(--muted);margin-top:2px;">${_esc(n.text || '')}</div>
      </div>
      <div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px;">
        <span style="font-size:11px;color:var(--muted);white-space:nowrap;">${_relTime(n.ts)}</span>
        <div style="display:flex;gap:4px;">
          ${n.read ? '' : `<button class="btn btn-ghost btn-sm" style="padding:2px 8px;" onclick="markNotifRead('${n.id}')">Lida</button>`}
          <button class="btn btn-ghost btn-sm" style="padding:2px 6px;color:#ef4444;" onclick="deleteNotif('${n.id}')">✕</button>
        </div>
      </div>
    </div>`).join('');
}
function markNotifRead(id) { const l = DB.notifications; const n = l.find(x => x.id === id); if (n) n.read = true; DB.saveNotifications(l); renderNotificacoes(); }
function deleteNotif(id) { DB.saveNotifications(DB.notifications.filter(x => x.id !== id)); renderNotificacoes(); }
function markAllNotifRead() { const l = DB.notifications.map(n => ({ ...n, read: true })); DB.saveNotifications(l); renderNotificacoes(); toast('Todas marcadas como lidas.', 'success'); }

// Auto-generate insight-based notifications (deduped so they don't spam)
function syncIntelligenceNotifications() {
  try {
    let seen = {};
    try { seen = JSON.parse(localStorage.getItem('gkhub_intel_notified') || '{}'); } catch (e) { seen = {}; }
    const activeKeys = new Set();
    DB.goleiras.forEach(g => {
      gkIntelligence(g.id, DB.partidas, DB.scouts).filter(i => i.level === 'warn').forEach(i => {
        const key = g.id + '::' + i.title;
        activeKeys.add(key);
        if (!seen[key]) { pushNotif('alert', i.title + ' — ' + g.nome, i.text); seen[key] = 1; }
      });
    });
    // Clear resolved conditions so they can fire again if they return
    Object.keys(seen).forEach(k => { if (!activeKeys.has(k)) delete seen[k]; });
    localStorage.setItem('gkhub_intel_notified', JSON.stringify(seen));
  } catch (e) {}
}

// ── Central de Relatórios ──
let repShowFav = false;
function renderCentralRelatorios() {
  const el = document.getElementById('rep-list');
  if (!el) return;
  const q = (document.getElementById('rep-search')?.value || '').trim().toLowerCase();
  const f = document.getElementById('rep-filter')?.value || '';
  const favBtn = document.getElementById('rep-fav-btn');
  if (favBtn) favBtn.className = 'btn btn-sm ' + (repShowFav ? 'btn-primary' : 'btn-secondary');
  let list = DB.reports;
  if (f) list = list.filter(r => r.type === f);
  if (repShowFav) list = list.filter(r => r.favorite);
  if (q) list = list.filter(r => (r.title || '').toLowerCase().includes(q) || (r.athlete || '').toLowerCase().includes(q) || (r.competition || '').toLowerCase().includes(q));
  if (!list.length) { el.innerHTML = '<div class="empty-state"><p>Nenhum relatório na biblioteca. Gere um PDF para começar.</p></div>'; return; }
  const typeLabel = { individual: 'Individual', geral: 'Geral', partidas: 'Partidas', competicao: 'Competição', analise: 'Análise IA', ia: 'Insights IA', treinos: 'Treinos' };
  el.innerHTML = list.map(r => `
    <div style="display:flex;gap:12px;align-items:center;padding:12px 4px;border-bottom:1px solid var(--border);">
      <span style="font-size:18px;"><svg class=ic><use href=#i-file-text></use></svg></span>
      <div style="flex:1;min-width:0;">
        <div style="font-weight:700;font-size:13px;">${_esc(r.title || 'Relatório')}</div>
        <div style="font-size:11px;color:var(--muted);margin-top:2px;">
          <span class="badge badge-dev">${typeLabel[r.type] || r.type}</span>
          ${r.athlete ? ' · ' + _esc(r.athlete) : ''}${r.competition ? ' · ' + _esc(r.competition) : ''} · ${formatDate(r.date)}
        </div>
      </div>
      <button class="btn btn-ghost btn-sm" style="padding:4px 8px;color:${r.favorite ? '#FCD34D' : 'var(--muted)'};" onclick="repToggleFav('${r.id}')" title="Favoritar">${r.favorite ? '<svg class=ic><use href=#i-star></use></svg>' : '☆'}</button>
      <button class="btn btn-secondary btn-sm" onclick="repRegen('${_esc(r.type)}','${_esc(r.athleteId || '')}')">Gerar novamente</button>
      <button class="btn btn-ghost btn-sm" style="padding:4px 6px;color:#ef4444;" onclick="repDelete('${r.id}')">✕</button>
    </div>`).join('');
}
function repToggleFav(id) { const l = DB.reports; const r = l.find(x => x.id === id); if (r) r.favorite = !r.favorite; DB.saveReports(l); renderCentralRelatorios(); }
function repDelete(id) { DB.saveReports(DB.reports.filter(x => x.id !== id)); renderCentralRelatorios(); }
function repRegen(type, athleteId) {
  // Take the user to the report generator with context (regeneration is manual
  // and always reflects the latest data — no stale snapshot stored).
  if (type === 'treinos') { navigate('treinos'); toast('Use “📄 Relatório PDF” na aba Treinos.', 'info'); return; }
  if ((type === 'individual' || type === 'analise') && athleteId) {
    navigate('relatorios');
    setTimeout(() => { const s = document.getElementById('pdf-gk-select'); if (s) { s.value = athleteId; } }, 200);
    toast('Selecione o formato e gere o relatório atualizado.', 'info');
    return;
  }
  navigate('relatorios');
}

// ── Auditoria ──
function renderAuditoria() {
  const tb = document.getElementById('audit-tbody');
  if (!tb) return;
  const q = (document.getElementById('audit-search')?.value || '').trim().toLowerCase();
  let list = DB.auditlog;
  if (q) list = list.filter(a => (a.description || '').toLowerCase().includes(q) || (a.user || '').toLowerCase().includes(q) || (a.module || '').toLowerCase().includes(q));
  if (!list.length) { tb.innerHTML = '<tr><td colspan="4"><div class="empty-state"><p>Nenhuma ação registrada ainda.</p></div></td></tr>'; return; }
  tb.innerHTML = list.slice(0, 200).map(a => `
    <tr>
      <td style="white-space:nowrap;">${formatDate(a.date)} <span style="color:var(--muted);">${a.time || ''}</span></td>
      <td>${_esc(a.user || '—')}</td>
      <td><span class="badge badge-dev">${_esc(a.module || '—')}</span></td>
      <td>${_esc(a.description || '')}</td>
    </tr>`).join('');
}
/* ── PLANILHAS (CSV) ──────────────────────────────────────────────────
   Feito para abrir no Excel em português do Brasil, que é onde o técnico
   trabalha. Três detalhes decidem se o arquivo abre certo ou vira uma
   coluna só de caracteres estranhos:

   1. Separador PONTO E VÍRGULA. O Excel em pt-BR usa a vírgula como
      separador decimal, então um CSV separado por vírgula joga tudo numa
      coluna só. (O export da Auditoria tinha esse defeito.)
   2. BOM no começo do arquivo. Sem ele o Excel lê como Latin-1 e "Goleira
      Mônica" vira "Goleira MÃ´nica".
   3. Números com VÍRGULA decimal, senão 7.5 é lido como texto e não entra
      em média nem em gráfico.                                            */
// Injeção de fórmula: o Excel e o Google Planilhas REMOVEM as aspas ao
// importar e interpretam um campo que começa com = + - @ (ou tabulação) como
// FÓRMULA. Uma goleira cadastrada como =HYPERLINK("http://...") viraria um
// link que vaza dados ao ser clicado, e no Windows =cmd|... chega a executar
// programa. Quem abre o arquivo é o técnico, na máquina dele.
// A defesa é prefixar com aspa simples: o Excel mostra o texto como está e
// não calcula nada. Vale só para TEXTO — números seguem intocados, senão
// deixariam de somar e de virar gráfico, que é o motivo de exportar.
const _CSV_PERIGO = /^[=+\-@\t\r]/;
function _csvValor(v) {
  if (v === null || v === undefined) return '""';
  if (typeof v === 'number') return '"' + String(v).replace('.', ',') + '"';
  let s = String(v);
  if (_CSV_PERIGO.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}
function _csvBaixar(nome, linhas) {
  const csv = linhas.map(l => l.map(_csvValor).join(';')).join('\r\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = nome; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
// Data em dd/mm/aaaa: é o formato que o Excel em pt-BR reconhece como data
// de verdade (dá para ordenar e filtrar por período).
function _csvData(iso) {
  if (!iso) return '';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? m[3] + '/' + m[2] + '/' + m[1] : String(iso);
}
const _CSV_SCOUT = [
  ['dad','Defesas altas direita'], ['dae','Defesas altas esquerda'],
  ['dbd','Defesas baixas direita'], ['dbe','Defesas baixas esquerda'],
  ['dc','Defesa central'], ['d1x1','Defesa 1x1'], ['esq','Esquadros'],
  ['gda','Gols dentro da área'], ['gfa','Gols fora da área'],
  ['gpe','Gols de pênalti'], ['gfl','Gols de falta'],
  ['tchmed','Chute de média'], ['tc1x1','Chute 1x1'],
  ['tchala','Chute de ala'], ['tchst','Chute segunda trave'],
  ['dpc','Distribuição pé certo'], ['dpe','Distribuição pé errado'],
  ['dmc','Distribuição mão certa'], ['dme','Distribuição mão errada'],
  ['int','Interceptações'], ['pose','Posicionamento esquerda'],
  ['posd','Posicionamento direita'], ['sai','Saídas do gol'],
  // Detalhamento do gol. Não somam no total de gols (os contadores acima já
  // o fazem); dizem DE ONDE saiu e ONDE entrou.
  ['go1x1','Gol · origem 1x1'], ['gocur','Gol · origem curta (área)'],
  ['gomed','Gol · origem média'], ['golon','Gol · origem longa'],
  ['gzae','Gol · zona alta esquerda'], ['gzc','Gol · zona central'],
  ['gzad','Gol · zona alta direita'],
  ['gzbe','Gol · zona baixa esquerda'], ['gzbd','Gol · zona baixa direita'],
];
const _n = (v) => { const x = parseFloat(v); return isFinite(x) ? x : 0; };
// Os valores internos (casa, futsal, feminino) vão para a planilha como o
// técnico os lê na tela, não como o banco os guarda.
const _CSV_ROTULO = {
  casa: 'Casa', fora: 'Fora', neutro: 'Neutro',
  futsal: 'Futsal', beach: 'Beach Soccer',
  feminino: 'Feminino', masculino: 'Masculino',
};
const _lbl = (v) => v ? (_CSV_ROTULO[String(v).toLowerCase()] || v) : '';

function exportCsvGoleiras() {
  const gks = DB.goleiras;
  if (!gks.length) { toast('Nenhum(a) goleiro(a) cadastrado(a) para exportar.', 'info'); return; }
  const partidas = DB.partidas, scouts = DB.scouts;
  const linhas = [['Nome','Número','Equipe','Categoria','Modalidade','Naipe','Nascimento',
    'Altura (cm)','Peso (kg)','Pé','Mão','Partidas','Defesas','Gols sofridos','Nota média','Observações']];
  gks.forEach(g => {
    const sc = scouts.filter(s => s.goalkeeperId === g.id);
    const pt = partidas.filter(p => p.goalkeeperId === g.id || p.gk2Id === g.id);
    const def = sc.reduce((a,s) => a + _n(s.dad)+_n(s.dae)+_n(s.dbd)+_n(s.dbe)+_n(s.dc), 0);
    const gol = sc.reduce((a,s) => a + _n(s.gda)+_n(s.gfa)+_n(s.gpe)+_n(s.gfl), 0);
    const notas = sc.map(s => parseFloat(s.nota)).filter(isFinite);
    linhas.push([g.nome||'', g.num||'', g.equipe||'', g.categoria||'', _lbl(g.modalidade), _lbl(g.naipe),
      _csvData(g.nascimento), _n(g.altura)||'', _n(g.peso)||'', g.pe||'', g.mao||'',
      pt.length, def, gol,
      notas.length ? +(notas.reduce((a,b)=>a+b,0)/notas.length).toFixed(2) : '',
      (g.obs||'').replace(/\s+/g,' ')]);
  });
  _csvBaixar('gkhub_goleiros_' + new Date().toISOString().slice(0,10) + '.csv', linhas);
  try { logAudit('Dados', 'Exportou a planilha de goleiros(as)'); } catch (e) {}
  toast(gks.length + ' goleiro(a)s exportados para planilha.', 'success');
}

function exportCsvPartidas() {
  const partidas = DB.partidas;
  if (!partidas.length) { toast('Nenhuma partida registrada para exportar.', 'info'); return; }
  const gkById = new Map(DB.goleiras.map(g => [g.id, g]));
  const defPorPartida = new Map();
  DB.scouts.forEach(s => { if (!s.partidaId) return;
    defPorPartida.set(s.partidaId, (defPorPartida.get(s.partidaId)||0)
      + _n(s.dad)+_n(s.dae)+_n(s.dbd)+_n(s.dbe)+_n(s.dc)); });
  const linhas = [['Data','Hora','Adversário','Competição','Fase','Local',
    'Goleiro(a)','Goleiro(a) 2º tempo','Gols a favor','Gols sofridos','Resultado','Defesas']];
  [...partidas].sort((a,b)=>String(a.data||'').localeCompare(String(b.data||''))).forEach(p => {
    const gf = p.gf ?? p.golsPro, gc = p.gc ?? p.golsContra;
    const res = (gf == null || gc == null) ? '' : (+gf > +gc ? 'Vitória' : +gf < +gc ? 'Derrota' : 'Empate');
    linhas.push([_csvData(p.data), p.hora||'', p.adversario||'', p.competicao||'', p.fase||'', _lbl(p.local),
      gkById.get(p.goalkeeperId)?.nome || '', p.gk2Id ? (gkById.get(p.gk2Id)?.nome || '') : '',
      gf == null ? '' : _n(gf), gc == null ? '' : _n(gc), res, defPorPartida.get(p.id) || 0]);
  });
  _csvBaixar('gkhub_partidas_' + new Date().toISOString().slice(0,10) + '.csv', linhas);
  try { logAudit('Dados', 'Exportou a planilha de partidas'); } catch (e) {}
  toast(partidas.length + ' partidas exportadas para planilha.', 'success');
}

// A planilha mais útil: uma linha por scout, já com o contexto da partida ao
// lado. É a tabela que dá para girar numa dinâmica do Excel sem precisar
// cruzar arquivo nenhum.
function exportCsvScouts() {
  const scouts = DB.scouts;
  if (!scouts.length) { toast('Nenhum scout registrado para exportar.', 'info'); return; }
  const gkById = new Map(DB.goleiras.map(g => [g.id, g]));
  const ptById = new Map(DB.partidas.map(p => [p.id, p]));
  const linhas = [[
    'Data','Adversário','Competição','Local','Goleiro(a)','Modalidade','Período',
    ..._CSV_SCOUT.map(c => c[1]),
    'Total de defesas','Total de gols sofridos','Taxa de defesa (%)',
    'Distribuições certas','Distribuições erradas','Precisão da distribuição (%)','Nota',
  ]];
  const ordenados = [...scouts].sort((a,b) => {
    const da = ptById.get(a.partidaId)?.data || a.data || '';
    const db = ptById.get(b.partidaId)?.data || b.data || '';
    return String(da).localeCompare(String(db));
  });
  ordenados.forEach(s => {
    const p = ptById.get(s.partidaId), g = gkById.get(s.goalkeeperId);
    const def = _n(s.dad)+_n(s.dae)+_n(s.dbd)+_n(s.dbe)+_n(s.dc);
    const gol = _n(s.gda)+_n(s.gfa)+_n(s.gpe)+_n(s.gfl);
    const distC = _n(s.dpc)+_n(s.dmc), distE = _n(s.dpe)+_n(s.dme);
    const nota = parseFloat(s.nota);
    linhas.push([
      _csvData(p?.data || s.data), p?.adversario || '', p?.competicao || '', _lbl(p?.local),
      g?.nome || '', _lbl(g?.modalidade || s.modalidade), s.periodo ?? '',
      ..._CSV_SCOUT.map(c => _n(s[c[0]])),
      def, gol,
      (def + gol) ? +((def / (def + gol)) * 100).toFixed(1) : '',
      distC, distE,
      (distC + distE) ? +((distC / (distC + distE)) * 100).toFixed(1) : '',
      isFinite(nota) ? +nota.toFixed(2) : '',
    ]);
  });
  _csvBaixar('gkhub_scouts_' + new Date().toISOString().slice(0,10) + '.csv', linhas);
  try { logAudit('Dados', 'Exportou a planilha de scouts'); } catch (e) {}
  toast(scouts.length + ' scouts exportados para planilha.', 'success');
}

function exportAuditCsv() {
  // Mesmo formato das demais planilhas (antes saía com vírgula e sem BOM, o
  // que juntava tudo numa coluna e estragava os acentos no Excel pt-BR).
  const linhas = [['Data', 'Hora', 'Usuário', 'Módulo', 'Descrição']].concat(
    DB.auditlog.map(a => [a.date || '', a.time || '', a.user || '', a.module || '', a.description || '']));
  _csvBaixar('gkhub_auditoria_' + new Date().toISOString().slice(0,10) + '.csv', linhas);
  toast('Auditoria exportada.', 'success');
}

/* ═══════════════════════════════════════════════════════════
   CONFIGURAÇÕES DO CLUBE
   ═══════════════════════════════════════════════════════════ */
function clubSettings() { try { return JSON.parse(localStorage.getItem('gkhub_club_settings') || '{}'); } catch (e) { return {}; } }
const _UFS = ['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'];
// Carrega municípios do estado (IBGE) com cache offline; popula o datalist de cidade.
async function _loadCidades(uf, resetCidade) {
  const dl = document.getElementById('clb-cidades-list');
  const cidadeInput = document.getElementById('clb-cidade');
  if (cidadeInput) cidadeInput.placeholder = uf ? 'Digite ou escolha a cidade' : 'Selecione o estado primeiro';
  if (resetCidade && cidadeInput) cidadeInput.value = '';
  if (!dl || !uf) { if (dl) dl.innerHTML = ''; return; }
  let cidades = null;
  try { cidades = JSON.parse(localStorage.getItem('gkhub_cidades_' + uf) || 'null'); } catch (e) {}
  if (!cidades) {
    try {
      const r = await fetch('https://servicodados.ibge.gov.br/api/v1/localidades/estados/' + uf + '/municipios?orderBy=nome');
      const d = await r.json();
      cidades = (d || []).map(m => m.nome);
      if (cidades.length) localStorage.setItem('gkhub_cidades_' + uf, JSON.stringify(cidades));
    } catch (e) { cidades = []; }
  }
  dl.innerHTML = (cidades || []).map(n => `<option value="${_esc(n)}"></option>`).join('');
}
let _clbEscudo = '';
function renderClube() {
  const c = clubSettings();
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ''; };
  // Popula o seletor de estados (UF) uma vez
  const ufSel = document.getElementById('clb-estado');
  if (ufSel && ufSel.options.length <= 1) ufSel.innerHTML = '<option value="">— UF —</option>' + _UFS.map(u => `<option value="${u}">${u}</option>`).join('');
  set('clb-nome', c.nome); set('clb-estado', c.estado);
  set('clb-pais', c.pais || 'Brasil'); set('clb-display', c.display);
  // Carrega cidades do estado salvo e depois preenche a cidade
  if (c.estado) { _loadCidades(c.estado, false).then(() => set('clb-cidade', c.cidade)); } else { set('clb-cidade', c.cidade); }
  set('clb-escala', c.escala || 10); set('clb-treino-min', c.treinoMin || 60);
  if (c.cor1) set('clb-cor1', c.cor1); if (c.cor2) set('clb-cor2', c.cor2);
  _clbEscudo = c.escudo || '';
  const prev = document.getElementById('clb-escudo-prev');
  if (prev) prev.innerHTML = _clbEscudo ? `<img src="${_imgSrc(_clbEscudo)}" style="width:100%;height:100%;object-fit:cover;">` : '<svg class=ic><use href=#i-bank></use></svg>';
  // IGD weight inputs
  const w = igdWeights();
  const wrap = document.getElementById('clb-igd-weights');
  if (wrap) wrap.innerHTML = Object.keys(IGD_DIM_LABEL).map(k => `
    <div class="form-group"><label class="form-label" for="clb-w-${k}">${IGD_DIM_LABEL[k]}</label>
      <input type="number" class="form-input" id="clb-w-${k}" value="${w[k]}" min="0" max="100"></div>`).join('');
  try { renderSubCard(); } catch (e) {}
}
function clbUploadEscudo(input) {
  const f = input.files && input.files[0];
  if (!_fileGuard(f)) { input.value = ''; return; }
  const r = new FileReader();
  r.onload = () => {
    // Abre o recortador (arrastar/zoom) para ajustar o escudo antes de salvar.
    if (typeof openCropModal === 'function') openCropModal(r.result, 'escudo');
    else { _clbEscudo = r.result; const p = document.getElementById('clb-escudo-prev'); if (p) p.innerHTML = `<img src="${_imgSrc(_clbEscudo)}" style="width:100%;height:100%;object-fit:cover;">`; }
  };
  r.readAsDataURL(f);
  input.value = '';
}
function ajustarEscudo() {
  if (_clbEscudo && typeof openCropModal === 'function') openCropModal(_clbEscudo, 'escudo');
  else toast('Envie um escudo primeiro.', 'info');
}
function _clbSetEscudo(dataUrl) {
  _clbEscudo = dataUrl;
  const p = document.getElementById('clb-escudo-prev');
  if (p) p.innerHTML = `<img src="${_imgSrc(_clbEscudo)}" style="width:100%;height:100%;object-fit:cover;">`;
}
function saveClube() {
  const val = (id) => (document.getElementById(id)?.value || '').trim();
  const c = {
    nome: val('clb-nome'), cidade: val('clb-cidade'), estado: val('clb-estado'),
    pais: val('clb-pais'), display: val('clb-display'),
    cor1: val('clb-cor1'), cor2: val('clb-cor2'),
    escala: parseInt(val('clb-escala'), 10) || 10, treinoMin: parseInt(val('clb-treino-min'), 10) || 60,
    escudo: _clbEscudo || '',
  };
  c.sub = clubSettings().sub;   // preserva o estado da assinatura ao salvar o clube
  localStorage.setItem('gkhub_club_settings', JSON.stringify(c));
  const w = {};
  Object.keys(IGD_DIM_LABEL).forEach(k => { w[k] = parseInt(document.getElementById('clb-w-' + k)?.value, 10) || 0; });
  localStorage.setItem('gkhub_igd_weights', JSON.stringify(w));
  applyClubBranding();
  try { _pushClubInfo({ ...c, igdWeights: w }); } catch (e) {}   // sincroniza identidade na nuvem
  logAudit('Clube', 'Atualizou as configurações do clube');
  toast('Configurações salvas!', 'success');
}
// Sincroniza a identidade do clube (nome/logo/cores) na nuvem — todos os
// aparelhos do clube veem o mesmo. Guarda em /<clube>/clubinfo.
function _pushClubInfo(c) {
  if (typeof rtdbUrl === 'undefined' || !rtdbUrl) return;
  try { netSetStatus('syncing'); rtdbPut(_cp('/clubinfo'), c).then(() => netMarkSynced()).catch(() => netSetStatus(navigator.onLine ? 'online' : 'offline')); } catch (e) {}
}
async function _pullClubInfo() {
  if (typeof rtdbUrl === 'undefined' || !rtdbUrl) return;
  try {
    const ci = await rtdbGet(_cp('/clubinfo'));
    if (ci && typeof ci === 'object') {
      const local = clubSettings();
      const merged = { ...local, ...ci };   // remoto (definido pelo clube) vence
      localStorage.setItem('gkhub_club_settings', JSON.stringify(merged));
      if (ci.igdWeights) localStorage.setItem('gkhub_igd_weights', JSON.stringify(ci.igdWeights));
      applyClubBranding();
      const a = document.querySelector('.page.active')?.id;
      if (a === 'page-clube') renderClube();
    }
  } catch (e) {}
}
function resetIgdWeights() { localStorage.removeItem('gkhub_igd_weights'); renderClube(); toast('Pesos do IGD restaurados.', 'info'); }

// ═══════════════════════════════════════════════════════════
// TEMPORADAS — iniciar / encerrar / trocar. Cada temporada é um
// período nomeado (início/fim). Fica em localStorage e sincroniza.
// ═══════════════════════════════════════════════════════════
function _today() { return new Date().toISOString().slice(0, 10); }
function _seasons() { return DB.seasons.slice().sort((a, b) => String(b.inicio || '').localeCompare(String(a.inicio || ''))); }
function _activeSeason() { return DB.seasons.find(s => s.active) || null; }

/* ── Grupos do menu que abrem e fecham ─────────────────────────────────
   Um grupo é um botão <nav-grupo> + um contêiner de itens. Cada um
   lembra se está aberto; "Principal" nasce aberto (é o uso diário) e
   "Sistema" nasce fechado (config, auditoria, nuvem — ninguém abre
   todo dia e oito linhas sempre visíveis empurravam o resto da tela). */
const _NAV_GRUPOS = {
  principal: { padrao: true },
  sistema:   { padrao: false },
};
function _navGrupoAberto(nome) {
  const cfg = _NAV_GRUPOS[nome] || { padrao: false };
  try {
    const v = localStorage.getItem('gkhub_nav_' + nome);
    return v === null ? cfg.padrao : v === '1';
  } catch (e) { return cfg.padrao; }
}
function _navGrupoAplicar(nome, aberto) {
  const cx = document.getElementById('nav-' + nome);
  const bt = document.getElementById('nav-' + nome + '-btn');
  if (!cx || !bt) return;
  cx.hidden = !aberto;
  bt.setAttribute('aria-expanded', aberto ? 'true' : 'false');
}
function toggleNavGrupo(nome) {
  const novo = !_navGrupoAberto(nome);
  try { localStorage.setItem('gkhub_nav_' + nome, novo ? '1' : '0'); } catch (e) {}
  _navGrupoAplicar(nome, novo);
}
// Estar numa página de dentro de um grupo fechado deixaria o menu sem
// marcar onde o usuário está. Nesse caso abre, sem gravar preferência:
// é correção de contexto, não escolha dele.
function _navGruposSincronizar(page) {
  Object.keys(_NAV_GRUPOS).forEach((nome) => {
    const cx = document.getElementById('nav-' + nome);
    if (!cx) return;
    const dentro = !!cx.querySelector('[data-page="' + page + '"]');
    _navGrupoAplicar(nome, dentro ? true : _navGrupoAberto(nome));
  });
}

function updateTopbarSeason() {
  const el = document.getElementById('topbar-season');
  if (!el) return;
  const s = _activeSeason();
  el.textContent = s ? s.nome : 'Sem temporada';
  el.style.cursor = 'pointer';
  el.title = 'Gerir temporadas';
  el.onclick = renderSeasonManager;
}

function iniciarTemporada() {
  const anoAtual = new Date().getFullYear();
  const sugestao = 'Temporada ' + anoAtual;
  const nome = (prompt('Nome da nova temporada:', sugestao) || '').trim();
  if (!nome) return;
  const list = DB.seasons;
  const hoje = _today();
  // Encerra a temporada ativa anterior (se houver e ainda estiver aberta).
  list.forEach(s => { if (s.active) { s.active = false; if (!s.fim) s.fim = hoje; } });
  const nova = { id: uid(), nome, inicio: hoje, fim: null, active: true };
  list.push(nova);
  DB.saveSeasons(list);
  try { cloudSet('seasons', nova); } catch (e) {}
  try { logAudit('Temporada', 'Iniciou a temporada "' + nome + '"'); } catch (e) {}
  updateTopbarSeason();
  renderSeasonManager();
  toast('Temporada "' + nome + '" iniciada! 🏁', 'success');
}

/* ═══════════════════════════════════════════════════════════════════════
   RETROSPECTIVA DA TEMPORADA

   Uma retrospectiva só vale se cada número tiver saído de algo que foi
   medido. Nenhum card é preenchido por estimativa: onde faltou registro,
   o card DIZ que faltou, em vez de mostrar zero com cara de resultado.
   É o mesmo princípio dos mapas — e aqui a tentação é maior, porque uma
   retrospectiva bonita e vazia passa despercebida.
   ═══════════════════════════════════════════════════════════════════════ */

// Mesma regra de filtro que o app já usa em outros lugares: por seasonId
// e, para registro antigo sem a marca, pelo intervalo de datas.
function _dadosDaTemporada(s) {
  if (!s) return null;
  const dentro = (d) => d && d >= (s.inicio || '') && (!s.fim || d <= s.fim);
  const partidas = DB.partidas.filter(p => p.seasonId === s.id || (!p.seasonId && dentro(p.data)));
  const ids = new Set(partidas.map(p => p.id));
  const scouts = DB.scouts.filter(x => ids.has(x.partidaId));
  const soma = (k) => scouts.reduce((a, x) => a + (+x[k] || 0), 0);
  const somaDe = (arr, k) => arr.reduce((a, x) => a + (+x[k] || 0), 0);

  const comPlacar = partidas.filter(p => p.gf != null && p.gc != null);
  const v = comPlacar.filter(p => +p.gf > +p.gc).length;
  const e = comPlacar.filter(p => +p.gf === +p.gc).length;
  const d = comPlacar.filter(p => +p.gf < +p.gc).length;

  const DEF_TIPOS = {
    dad: 'Alta direita', dae: 'Alta esquerda', dbd: 'Baixa direita',
    dbe: 'Baixa esquerda', dc: 'Central', d1x1: '1x1', esq: 'Esquadro',
  };
  const tiposDefesa = {};
  Object.keys(DEF_TIPOS).forEach(k => { tiposDefesa[k] = { rot: DEF_TIPOS[k], n: soma(k) }; });
  const defesas = soma('dad') + soma('dae') + soma('dbd') + soma('dbe') + soma('dc') + soma('d1x1');
  const penaltiGols = soma('gpe'), faltaGols = soma('gfl');
  const gols = soma('gda') + soma('gfa') + penaltiGols + faltaGols;
  const cleanSheets = comPlacar.filter(p => +p.gc === 0).length;

  // Agrupamentos de campanha: só com placar, senão V/E/D não existem.
  const agrupar = (chave, rotulo) => {
    const g = {};
    comPlacar.forEach(p => {
      const k = chave(p) || '—';
      (g[k] = g[k] || { nome: rotulo ? rotulo(k) : k, j: 0, v: 0, e: 0, d: 0, gs: 0 });
      g[k].j++; g[k].gs += (+p.gc || 0);
      if (+p.gf > +p.gc) g[k].v++; else if (+p.gf === +p.gc) g[k].e++; else g[k].d++;
    });
    return Object.values(g).map(x => Object.assign(x, {
      aprov: x.j ? Math.round(((x.v + x.e * 0.5) / x.j) * 100) : null,
    })).sort((a, b) => b.j - a.j);
  };
  const porComp = agrupar(p => (p.competicao || '').trim());
  const porLocal = agrupar(p => p.local, k =>
    k === 'casa' ? 'Casa' : k === 'fora' ? 'Fora' : k === 'neutro' ? 'Neutro' : '—');

  // Desempenho individual: tudo por goleiro(a), com a amostra ao lado.
  const porGk = {};
  scouts.forEach(x => {
    if (!x.goalkeeperId) return;
    (porGk[x.goalkeeperId] = porGk[x.goalkeeperId] || []).push(x);
  });
  const ranking = Object.keys(porGk).map(id => {
    const arr = porGk[id];
    const g = DB.goleiras.find(x => x.id === id);
    const notas = arr.map(calcPerformance).filter(n => n !== null);
    return {
      id, nome: g ? g.nome : '—', jogos: arr.length,
      defesas: somaDe(arr, 'dad') + somaDe(arr, 'dae') + somaDe(arr, 'dbd') +
               somaDe(arr, 'dbe') + somaDe(arr, 'dc') + somaDe(arr, 'd1x1'),
      golsSofridos: somaDe(arr, 'gda') + somaDe(arr, 'gfa') + somaDe(arr, 'gpe') + somaDe(arr, 'gfl'),
      media: notas.length ? Math.round((notas.reduce((a, b) => a + b, 0) / notas.length) * 10) / 10 : '—',
      notas,
    };
  }).sort((a, b) => (b.media === '—' ? -1 : b.media) - (a.media === '—' ? -1 : a.media));

  // Evolução só com 4+ jogos: com menos, a diferença entre metades é ruído.
  const evolucao = ranking.filter(r => r.notas.length >= 4).map(r => {
    const meio = Math.ceil(r.notas.length / 2);
    const m = a => Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 10) / 10;
    const ini = m(r.notas.slice(0, meio)), fim = m(r.notas.slice(-meio));
    return { nome: r.nome, jogos: r.notas.length, ini, fim, delta: Math.round((fim - ini) * 10) / 10 };
  }).sort((a, b) => b.delta - a.delta);

  const zonas = { ae: soma('gzae'), c: soma('gzc'), ad: soma('gzad'), be: soma('gzbe'), bd: soma('gzbd') };
  const zTot = Object.values(zonas).reduce((a, b) => a + b, 0);
  const origens = { um: soma('go1x1'), cur: soma('gocur'), med: soma('gomed'), lon: soma('golon') };
  const oTot = Object.values(origens).reduce((a, b) => a + b, 0);

  const peC = soma('dpc'), peT = peC + soma('dpe');
  const maoC = soma('dmc'), maoT = maoC + soma('dme');

  let melhor = null;
  scouts.forEach(x => {
    const n = calcPerformance(x);
    if (n === null) return;
    if (!melhor || n > melhor.nota) {
      const p = partidas.find(y => y.id === x.partidaId);
      const g = DB.goleiras.find(y => y.id === x.goalkeeperId);
      melhor = { nota: n, nome: g ? g.nome : '—', adversario: p ? p.adversario : '—', data: p ? p.data : '' };
    }
  });

  // ── Treinos ────────────────────────────────────────────────────────
  const sess = (DB.load('tp_sessions') || []).filter(t => dentro(t.date));
  const T = { sessoes: sess.length, realizadas: 0, minutos: 0, presentes: 0, presencaTotal: 0,
              rpeSoma: 0, rpeN: 0, carga: 0, avaliacoes: 0, porGk: [], porCategoria: [] };
  const gkTreino = {}, cat = {};
  sess.forEach(t => {
    const feita = t.status === 'finished';
    if (feita) { T.realizadas++; T.minutos += (+t.durationMinutes || 0); }
    const c = (t.category || 'Sem categoria');
    (cat[c] = cat[c] || { nome: c, n: 0, min: 0 });
    cat[c].n++; cat[c].min += (+t.durationMinutes || 0);
    (t.attendance || []).forEach(a => {
      T.presencaTotal++;
      const reg = gkTreino[a.goalkeeperId] = gkTreino[a.goalkeeperId] ||
        { id: a.goalkeeperId, presencas: 0, faltas: 0, carga: 0, rpeSoma: 0, rpeN: 0 };
      if (a.status === 'present' || a.status === 'presente') { T.presentes++; reg.presencas++; }
      else reg.faltas++;
    });
    (t.rpe || []).forEach(r => {
      if (r.value != null) { T.rpeSoma += (+r.value || 0); T.rpeN++; }
      T.carga += (+r.workload || 0);
      const reg = gkTreino[r.goalkeeperId] = gkTreino[r.goalkeeperId] ||
        { id: r.goalkeeperId, presencas: 0, faltas: 0, carga: 0, rpeSoma: 0, rpeN: 0 };
      reg.carga += (+r.workload || 0);
      if (r.value != null) { reg.rpeSoma += (+r.value || 0); reg.rpeN++; }
    });
    T.avaliacoes += (t.evaluations || []).length;
  });
  T.porGk = Object.values(gkTreino).map(g => {
    const gk = DB.goleiras.find(x => x.id === g.id);
    return Object.assign({}, g, { nome: gk ? gk.nome : '—', carga: Math.round(g.carga) });
  }).sort((a, b) => b.presencas - a.presencas);
  T.carga = Math.round(T.carga);
  T.porCategoria = Object.values(cat).sort((a, b) => b.n - a.n);

  const reacoes = DB.reacao_hist.filter(h => dentro(new Date(h.ts).toISOString().slice(0, 10))).length;
  const lesoes = DB.lesoes.filter(l => dentro(l.data || l.inicio)).length;
  const penal = DB.penaltis.filter(p => p.seasonId === s.id).length;
  const pid = DB.pid.length;

  return { s, partidas, scouts, v, e, d, comPlacar: comPlacar.length,
           aprov: comPlacar.length ? Math.round(((v + e * 0.5) / comPlacar.length) * 100) : null,
           defesas, tiposDefesa, gols, cleanSheets, penaltiGols, faltaGols,
           bolaParada: penaltiGols + faltaGols,
           porComp, porLocal, ranking, evolucao,
           zonas, zTot, origens, oTot,
           pePct: peT ? Math.round(peC / peT * 100) : null, peT,
           maoPct: maoT ? Math.round(maoC / maoT * 100) : null, maoT,
           melhor, treino: T, reacoes, lesoes, penal, pid };
}

const _RETRO_Z = { ae: 'Alta esquerda', ad: 'Alta direita', c: 'Central', be: 'Baixa esquerda', bd: 'Baixa direita' };
const _RETRO_O = { um: '1x1', cur: 'Curta (dentro da área)', med: 'Média distância', lon: 'Longa distância' };

let _retroDados = null;

/* ── Relatório de fim de temporada ─────────────────────────────────────
   Documento técnico, não vitrine: tabelas completas, totais explícitos e
   a amostra de onde cada número saiu. O que não foi registrado aparece
   como lacuna nomeada — um relatório que esconde o que falta é pior que
   nenhum, porque dá a impressão de que o retrato está completo.       */

function _retroPct(n, d) { return d > 0 ? Math.round((n / d) * 100) + '%' : '—'; }
function _retroTabela(cols, linhas, rodape) {
  if (!linhas.length) return '';
  return '<table style="width:100%;font-size:12px;"><thead><tr>' +
    cols.map((c, i) => '<th style="text-align:' + (i ? 'right' : 'left') + ';">' + _esc(c) + '</th>').join('') +
    '</tr></thead><tbody>' +
    linhas.map(l => '<tr>' + l.map((v, i) =>
      '<td data-label="' + _esc(cols[i] || '') + '" style="text-align:' + (i ? 'right' : 'left') + ';">' +
      (i === 0 ? '<strong>' + _esc(String(v)) + '</strong>' : _esc(String(v))) + '</td>').join('') + '</tr>').join('') +
    '</tbody></table>' +
    (rodape ? '<div style="font-size:11px;color:var(--muted);margin-top:6px;">' + _esc(rodape) + '</div>' : '');
}
function _retroSecao(titulo, conteudo, lacuna) {
  return '<div style="margin-bottom:22px;">' +
    '<div style="font-size:12px;font-weight:800;letter-spacing:.8px;text-transform:uppercase;color:var(--primary-text);' +
    'border-bottom:1px solid var(--border);padding-bottom:5px;margin-bottom:10px;">' + _esc(titulo) + '</div>' +
    (conteudo || '') +
    (lacuna ? '<div style="font-size:11px;color:var(--warning);margin-top:8px;">' + _esc(lacuna) + '</div>' : '') +
  '</div>';
}

// Monta o relatório inteiro como seções. Devolve também os dados crus,
// para o PDF e o texto usarem exatamente os mesmos números da tela.
function _retroRelatorio(D) {
  const s = D.s;
  const sec = [];

  // ── 1. Identificação ───────────────────────────────────────────────
  sec.push({ t: 'Identificação', linhas: [
    ['Temporada', s.nome],
    ['Período', (s.inicio || '—') + ' a ' + (s.fim || 'em aberto')],
    ['Partidas registradas', D.partidas.length],
    ['Scouts registrados', D.scouts.length],
    ['Goleiros(as) com dados', D.ranking.length],
    ['Emitido em', formatDate(_today())],
  ], cols: ['Item', 'Valor'] });

  // ── 2. Campanha ────────────────────────────────────────────────────
  if (D.comPlacar) {
    const golsPro = D.partidas.reduce((a, p) => a + (+p.gf || 0), 0);
    sec.push({ t: 'Campanha', cols: ['Indicador', 'Valor'], linhas: [
      ['Jogos com placar', D.comPlacar],
      ['Vitórias', D.v], ['Empates', D.e], ['Derrotas', D.d],
      ['Aproveitamento', D.aprov + '%'],
      ['Gols marcados', golsPro],
      ['Gols sofridos', D.gols],
      ['Saldo', (golsPro - D.gols > 0 ? '+' : '') + (golsPro - D.gols)],
      ['Jogos sem sofrer gol', D.cleanSheets + ' (' + _retroPct(D.cleanSheets, D.comPlacar) + ')'],
      ['Média de gols sofridos', D.comPlacar ? (D.gols / D.comPlacar).toFixed(2) : '—'],
    ], rodape: 'Aproveitamento por pontos: vitória 3, empate 1.' +
      (D.partidas.length > D.comPlacar ? ' ' + (D.partidas.length - D.comPlacar) + ' partida(s) sem placar ficaram de fora deste bloco.' : '') });
  } else {
    sec.push({ t: 'Campanha', cols: [], linhas: [],
      lacuna: D.partidas.length
        ? 'As ' + D.partidas.length + ' partidas da temporada estão sem placar registrado. Sem gols marcados e sofridos não há campanha a apurar.'
        : 'Nenhuma partida registrada nesta temporada.' });
  }

  // ── 3. Por competição ──────────────────────────────────────────────
  if (D.porComp.length > 1) {
    sec.push({ t: 'Por competição', cols: ['Competição', 'J', 'V', 'E', 'D', 'GS', 'Aprov.'],
      linhas: D.porComp.map(c => [c.nome, c.j, c.v, c.e, c.d, c.gs, c.aprov == null ? '—' : c.aprov + '%']) });
  }

  // ── 4. Mando de campo ──────────────────────────────────────────────
  if (D.porLocal.length) {
    sec.push({ t: 'Mando de campo', cols: ['Local', 'J', 'V', 'E', 'D', 'GS', 'Aprov.'],
      linhas: D.porLocal.map(c => [c.nome, c.j, c.v, c.e, c.d, c.gs, c.aprov == null ? '—' : c.aprov + '%']) });
  }

  // ── 5. Desempenho individual ───────────────────────────────────────
  if (D.ranking.length) {
    sec.push({ t: 'Desempenho por goleiro(a)',
      cols: ['Goleiro(a)', 'Jogos', 'Defesas', 'Gols', 'Taxa def.', 'Nota média'],
      linhas: D.ranking.map(r => [r.nome, r.jogos, r.defesas, r.golsSofridos,
        _retroPct(r.defesas, r.defesas + r.golsSofridos), r.media]),
      rodape: 'Nota média de quem tem menos de 3 jogos analisados diz mais sobre o acaso que sobre a atleta — leia com a coluna "Jogos" ao lado.' });
  } else {
    sec.push({ t: 'Desempenho por goleiro(a)', cols: [], linhas: [],
      lacuna: 'Nenhum scout foi registrado nesta temporada.' });
  }

  // ── 6. Evolução ────────────────────────────────────────────────────
  if (D.evolucao.length) {
    sec.push({ t: 'Evolução ao longo da temporada',
      cols: ['Goleiro(a)', 'Jogos', '1ª metade', '2ª metade', 'Variação'],
      linhas: D.evolucao.map(e => [e.nome, e.jogos, e.ini, e.fim,
        (e.delta > 0 ? '+' : '') + e.delta]),
      rodape: 'Compara a média da primeira metade dos jogos com a da segunda. Exige 4+ jogos analisados.' });
  }

  // ── 7. Defesas por tipo ────────────────────────────────────────────
  if (D.defesas > 0) {
    const td = D.tiposDefesa;
    sec.push({ t: 'Defesas por tipo', cols: ['Tipo', 'Total', '% das defesas'],
      linhas: Object.keys(td).map(k => [td[k].rot, td[k].n, _retroPct(td[k].n, D.defesas)])
        .sort((a, b) => b[1] - a[1]),
      rodape: 'Total de defesas: ' + D.defesas + '.' });
  }

  // ── 8. Gols sofridos: onde e de onde ───────────────────────────────
  if (D.zTot) {
    sec.push({ t: 'Gols sofridos — zona do gol', cols: ['Zona', 'Gols', '%'],
      linhas: Object.keys(D.zonas).map(k => [_RETRO_Z[k], D.zonas[k], _retroPct(D.zonas[k], D.zTot)])
        .sort((a, b) => b[1] - a[1]),
      rodape: D.zTot + ' de ' + D.gols + ' gols com a zona anotada.' +
        (D.gols > D.zTot ? ' Os outros ' + (D.gols - D.zTot) + ' foram contados sem zona.' : '') });
  }
  if (D.oTot) {
    sec.push({ t: 'Gols sofridos — origem da finalização', cols: ['Origem', 'Gols', '%'],
      linhas: Object.keys(D.origens).map(k => [_RETRO_O[k], D.origens[k], _retroPct(D.origens[k], D.oTot)])
        .sort((a, b) => b[1] - a[1]),
      rodape: D.oTot + ' de ' + D.gols + ' gols com a origem anotada.' });
  }
  if (D.gols > 0 && !D.zTot && !D.oTot) {
    sec.push({ t: 'Gols sofridos — detalhamento', cols: [], linhas: [],
      lacuna: 'Os ' + D.gols + ' gols foram contados, mas nenhum tem zona ou origem anotada. ' +
        'Marcando os dois no Match Center (dois toques por gol), na próxima temporada este bloco vira plano de treino.' });
  }
  if (D.bolaParada) {
    sec.push({ t: 'Gols de bola parada', cols: ['Tipo', 'Gols'],
      linhas: [['Pênalti', D.penaltiGols], ['Falta', D.faltaGols]],
      rodape: _retroPct(D.bolaParada, D.gols) + ' dos gols sofridos.' });
  }

  // ── 9. Saída de bola ───────────────────────────────────────────────
  if (D.peT || D.maoT) {
    const l = [];
    if (D.peT) l.push(['Pé', D.peT, D.pePct + '%']);
    if (D.maoT) l.push(['Mão', D.maoT, D.maoPct + '%']);
    sec.push({ t: 'Saída de bola', cols: ['Via', 'Tentativas', 'Precisão'], linhas: l,
      rodape: 'Precisão = passes certos sobre o total de tentativas.' });
  }

  // ── 10. Treinos ────────────────────────────────────────────────────
  const T = D.treino;
  if (T.sessoes) {
    const l = [
      ['Sessões realizadas', T.realizadas + ' de ' + T.sessoes],
      ['Minutos de treino', T.minutos],
      ['Duração média', T.realizadas ? Math.round(T.minutos / T.realizadas) + ' min' : '—'],
    ];
    if (T.presencaTotal) l.push(['Presença', T.presentes + '/' + T.presencaTotal + ' (' + _retroPct(T.presentes, T.presencaTotal) + ')']);
    if (T.rpeN) l.push(['PSE média', (T.rpeSoma / T.rpeN).toFixed(1) + ' / 10']);
    if (T.carga) l.push(['Carga acumulada', T.carga + ' UA']);
    if (T.avaliacoes) l.push(['Avaliações aplicadas', T.avaliacoes]);
    sec.push({ t: 'Treinos', cols: ['Indicador', 'Valor'], linhas: l,
      rodape: 'Carga em unidades arbitrárias: duração × PSE, somada por sessão.' +
        (!T.rpeN ? ' PSE não foi coletada nesta temporada.' : '') +
        (!T.presencaTotal ? ' Presença não foi registrada.' : '') });

    if (T.porGk.length) {
      // A coluna "coletas" não é enfeite: uma PSE média de 8,0 vinda de uma
      // única coleta e outra vinda de vinte são números diferentes, e sem a
      // contagem ao lado as duas parecem iguais na tabela.
      sec.push({ t: 'Treino por goleiro(a)',
        cols: ['Goleiro(a)', 'Presenças', 'Faltas', 'Carga (UA)', 'PSE média', 'Coletas de PSE'],
        linhas: T.porGk.map(g => [g.nome, g.presencas, g.faltas, g.carga,
          g.rpeN ? (g.rpeSoma / g.rpeN).toFixed(1) : '—', g.rpeN]),
        rodape: 'Carga = duração × PSE, somada por sessão. "Coletas" diz de quantas respostas a média saiu.' });
    }
    if (T.porCategoria.length > 1) {
      sec.push({ t: 'Treino por tipo', cols: ['Categoria', 'Sessões', 'Minutos'],
        linhas: T.porCategoria.map(c => [c.nome, c.n, c.min]) });
    }
  } else {
    sec.push({ t: 'Treinos', cols: [], linhas: [],
      lacuna: 'Nenhuma sessão de treino registrada no período desta temporada.' });
  }

  // ── 11. Trabalho complementar ──────────────────────────────────────
  const comp = [];
  if (D.reacoes) comp.push(['Séries de reação', D.reacoes]);
  if (D.penal) comp.push(['Cobranças de pênalti mapeadas', D.penal]);
  if (D.lesoes) comp.push(['Lesões registradas', D.lesoes]);
  if (D.pid) comp.push(['Objetivos de plano individual', D.pid]);
  if (comp.length) sec.push({ t: 'Trabalho complementar', cols: ['Item', 'Total'], linhas: comp });

  // ── 12. Melhor atuação ─────────────────────────────────────────────
  if (D.melhor) {
    sec.push({ t: 'Melhor atuação individual', cols: ['Item', 'Valor'], linhas: [
      ['Goleiro(a)', D.melhor.nome],
      ['Adversário', D.melhor.adversario],
      ['Data', D.melhor.data ? formatDate(D.melhor.data) : '—'],
      ['Nota', D.melhor.nota],
    ] });
  }

  // ── 13. O que ficou de fora ────────────────────────────────────────
  const lacunas = [];
  if (D.partidas.length > D.comPlacar) lacunas.push((D.partidas.length - D.comPlacar) + ' partida(s) sem placar');
  if (D.gols > D.zTot) lacunas.push((D.gols - D.zTot) + ' gol(s) sem zona anotada');
  if (D.gols > D.oTot) lacunas.push((D.gols - D.oTot) + ' gol(s) sem origem anotada');
  if (T.sessoes && !T.rpeN) lacunas.push('PSE não coletada nos treinos');
  if (T.sessoes && !T.presencaTotal) lacunas.push('presença não registrada nos treinos');
  if (!D.scouts.length) lacunas.push('nenhum scout registrado');
  if (lacunas.length) {
    sec.push({ t: 'Lacunas de registro', cols: ['O que faltou'], linhas: lacunas.map(x => [x]),
      rodape: 'Listado para que os números acima sejam lidos pelo que são: o retrato do que foi registrado, não do que aconteceu.' });
  }

  return sec;
}

function abrirRetrospectiva(seasonId) {
  const s = DB.seasons.find(x => x.id === seasonId) || _activeSeason();
  if (!s) { toast('Nenhuma temporada para resumir.', 'info'); return; }
  const D = _dadosDaTemporada(s);
  _retroDados = { D, secoes: _retroRelatorio(D) };
  let modal = document.getElementById('retro-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'retro-modal'; modal.className = 'modal-backdrop';
    document.body.appendChild(modal);
  }
  modal.innerHTML = '<div class="modal" style="max-width:720px;">' +
      '<div class="modal-header">' +
        '<span class="modal-title">Relatório de Temporada — ' + _esc(s.nome) + '</span>' +
        '<button class="modal-close" onclick="closeModal(\'retro-modal\')" aria-label="Fechar">&times;</button>' +
      '</div>' +
      '<div class="modal-body" id="retro-body"></div>' +
    '</div>';
  openModal('retro-modal');
  _retroRender();
}

function _retroRender() {
  const body = document.getElementById('retro-body');
  if (!body || !_retroDados) return;
  const corpo = _retroDados.secoes.map(sc =>
    _retroSecao(sc.t, _retroTabela(sc.cols, sc.linhas, sc.rodape), sc.lacuna)).join('');
  body.innerHTML = corpo +
    '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">' +
      '<button class="btn btn-secondary" style="flex:1;min-width:150px;" onclick="exportarRetrospectivaPDF()">' +
        '<svg class=ic><use href=#i-printer></use></svg> Gerar PDF</button>' +
      '<button class="btn btn-secondary" style="flex:1;min-width:150px;" onclick="exportarRetrospectiva()">' +
        'Copiar como texto</button>' +
    '</div>' +
    '<button class="btn btn-primary" style="width:100%;margin-top:8px;" onclick="iniciarTemporadaDepoisDaRetro()">' +
      'Começar nova temporada</button>';
}

function iniciarTemporadaDepoisDaRetro() {
  closeModal('retro-modal');
  iniciarTemporada();
}

function _retroTexto() {
  if (!_retroDados) return '';
  return _retroDados.secoes.map(sc => {
    const cab = sc.t.toUpperCase();
    if (!sc.linhas.length) return cab + '\n  ' + (sc.lacuna || '—');
    return cab + '\n' + sc.linhas.map(l => '  ' + l.join('  ·  ')).join('\n') +
      (sc.rodape ? '\n  (' + sc.rodape + ')' : '');
  }).join('\n\n');
}

function exportarRetrospectiva() {
  const txt = _retroTexto();
  try {
    if (navigator.clipboard) { navigator.clipboard.writeText(txt); toast('Relatório copiado.', 'success'); return; }
  } catch (e) {}
  _csvBaixar('relatorio-temporada.txt', [[txt]]);
}

function exportarRetrospectivaPDF() {
  if (!_retroDados) return;
  if (typeof window.jspdf === 'undefined') { toast('Biblioteca de PDF não carregou.', 'error'); return; }
  try {
    const D = _retroDados.D, s = D.s;
    // Usa o MESMO sistema dos outros relatórios. A versão anterior montava
    // o PDF na mão, com o azul padrão da biblioteca de tabelas — ficava com
    // cara de saída de ferramenta, e destoava de todo o resto do app.
    const R = _pdfReport('Relatório de Temporada', s.nome +
      ' · ' + (s.inicio || '—') + ' a ' + (s.fim || 'em aberto'));

    // Abre pelos números que o treinador vai procurar primeiro.
    R.kpiRow([
      { label: 'Partidas', value: D.partidas.length },
      { label: 'Aproveitamento', value: D.aprov == null ? '—' : D.aprov + '%',
        sub: D.comPlacar ? D.v + 'V ' + D.e + 'E ' + D.d + 'D' : 'sem placar' },
      { label: 'Gols sofridos', value: D.gols,
        sub: D.comPlacar ? (D.gols / D.comPlacar).toFixed(2) + ' por jogo' : '' },
      { label: 'Sem sofrer gol', value: D.cleanSheets,
        sub: D.comPlacar ? 'de ' + D.comPlacar + ' jogos' : '' },
    ].filter(k => k.value !== undefined));

    _retroDados.secoes.forEach(sc => {
      // Identificação já está na capa e nos indicadores: repetir seria ruído.
      if (/^Identifica/i.test(sc.t)) return;
      R.section(sc.t);
      if (sc.linhas.length) {
        R.table({ head: sc.cols.length ? [sc.cols] : undefined,
                  body: sc.linhas.map(l => l.map(String)) });
        if (sc.rodape) R.nota(sc.rodape);
      } else if (sc.lacuna) {
        R.paragraph(sc.lacuna, R.c.ink2);
      }
    });

    R.finish('relatorio-temporada-' + String(s.nome || '').replace(/[^\w-]+/g, '_') + '.pdf');
    toast('PDF gerado.', 'success');
  } catch (e) { toast('Não foi possível gerar o PDF.', 'error'); }
}

function encerrarTemporadaComRetro(id) {
  const s = DB.seasons.find(x => x.id === id) || _activeSeason();
  if (!s) { toast('Nenhuma temporada ativa para encerrar.', 'info'); return; }
  if (!confirm('Encerrar a temporada "' + s.nome + '" e ver a retrospectiva?\n\nNenhum dado é apagado.')) return;
  s.active = false; s.fim = s.fim || _today();
  DB.saveSeasons(DB.seasons);
  try { cloudSet('seasons', s); } catch (e) {}
  try { logAudit('Temporada', 'Encerrou a temporada "' + s.nome + '"'); } catch (e) {}
  updateTopbarSeason();
  abrirRetrospectiva(s.id);
}

function encerrarTemporada(id) {
  const list = DB.seasons;
  const s = list.find(x => x.id === id) || list.find(x => x.active);
  if (!s) { toast('Nenhuma temporada ativa para encerrar.', 'info'); return; }
  if (!confirm('Encerrar a temporada "' + s.nome + '"? Os dados continuam salvos; ela fica marcada como encerrada.')) return;
  s.active = false; s.fim = s.fim || _today();
  DB.saveSeasons(list);
  try { cloudSet('seasons', s); } catch (e) {}
  try { logAudit('Temporada', 'Encerrou a temporada "' + s.nome + '"'); } catch (e) {}
  updateTopbarSeason();
  renderSeasonManager();
  toast('Temporada "' + s.nome + '" encerrada.', 'info');
}

function ativarTemporada(id) {
  const list = DB.seasons;
  list.forEach(s => { s.active = (s.id === id); if (s.id === id && !s.inicio) s.inicio = _today(); });
  DB.saveSeasons(list);
  try { const a = list.find(s => s.id === id); if (a) cloudSet('seasons', a); } catch (e) {}
  updateTopbarSeason();
  renderSeasonManager();
  toast('Temporada ativada.', 'success');
}

function renomearTemporada(id) {
  const list = DB.seasons;
  const s = list.find(x => x.id === id);
  if (!s) return;
  const nome = (prompt('Novo nome da temporada:', s.nome) || '').trim();
  if (!nome) return;
  s.nome = nome;
  DB.saveSeasons(list);
  try { cloudSet('seasons', s); } catch (e) {}
  updateTopbarSeason();
  renderSeasonManager();
}

function vincularPartidasSeason(id) {
  const s = DB.seasons.find(x => x.id === id);
  if (!s) return;
  const partidas = DB.partidas;
  const semTemp = partidas.filter(p => !p.seasonId);
  if (!semTemp.length) { toast('Não há partidas sem temporada.', 'info'); return; }
  if (!confirm('Vincular ' + semTemp.length + ' partida(s) sem temporada à temporada "' + s.nome + '"?')) return;
  semTemp.forEach(p => { p.seasonId = id; try { cloudSet('partidas', p); } catch (e) {} });
  DB.savePartidas(partidas);
  try { logAudit('Temporada', 'Vinculou ' + semTemp.length + ' partida(s) a "' + s.nome + '"'); } catch (e) {}
  renderSeasonManager();
  toast(semTemp.length + ' partida(s) vinculada(s) a "' + s.nome + '"! 🔗', 'success');
}

function excluirTemporada(id) {
  const s = DB.seasons.find(x => x.id === id);
  if (!s) return;
  if (!confirm('Excluir a temporada "' + s.nome + '"? Isso NÃO apaga partidas nem scouts — só remove o rótulo da temporada.')) return;
  DB.saveSeasons(DB.seasons.filter(x => x.id !== id));
  updateTopbarSeason();
  renderSeasonManager();
  toast('Temporada excluída (dados preservados).', 'info');
}

function renderSeasonManager() {
  let modal = document.getElementById('season-modal');
  if (!modal) { modal = document.createElement('div'); modal.id = 'season-modal'; modal.className = 'modal-backdrop'; document.body.appendChild(modal); }
  const list = _seasons();
  const fmt = d => d ? formatDate(d) : '—';
  // Conta partidas por temporada (por seasonId, com fallback por intervalo de datas).
  const parts = DB.partidas;
  const countFor = (s) => parts.filter(p => p.seasonId === s.id ||
    (!p.seasonId && p.data && p.data >= (s.inicio || '') && (!s.fim || p.data <= s.fim))).length;
  const rows = list.length ? list.map(s => {
    const badge = s.active
      ? '<span style="font-size:10px;font-weight:800;color:#0d2c40;background:#34D399;border-radius:20px;padding:2px 8px;">ATIVA</span>'
      : '<span style="font-size:10px;font-weight:700;color:var(--muted);background:var(--bg);border:1px solid var(--border);border-radius:20px;padding:2px 8px;">encerrada</span>';
    return `<div style="border:1px solid ${s.active ? 'rgba(52,211,153,.4)' : 'var(--border)'};border-radius:12px;padding:12px 14px;margin-bottom:10px;">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <span style="font-weight:800;font-size:15px;">${_esc(s.nome)}</span>${badge}
        <span style="font-size:11px;color:var(--muted);margin-left:auto;">${countFor(s)} partida(s)</span>
      </div>
      <div style="font-size:11px;color:var(--muted);margin-top:4px;">Início: ${fmt(s.inicio)} · Fim: ${fmt(s.fim)}</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px;">
        ${!s.active
          ? `<button class="btn btn-sm btn-primary" onclick="ativarTemporada('${s.id}')">Ativar</button>
             <button class="btn btn-sm btn-secondary" onclick="abrirRetrospectiva('${s.id}')">Retrospectiva</button>`
          : `<button class="btn btn-sm btn-secondary" onclick="encerrarTemporadaComRetro('${s.id}')">Encerrar e ver retrospectiva</button>`}
        <button class="btn btn-sm btn-ghost" onclick="renomearTemporada('${s.id}')">Renomear</button>
        <button class="btn btn-sm btn-ghost" onclick="excluirTemporada('${s.id}')" style="color:var(--error);">Excluir</button>
      </div>
      ${parts.some(p => !p.seasonId) ? `<button class="btn btn-sm btn-secondary" style="width:100%;margin-top:8px;" onclick="vincularPartidasSeason('${s.id}')"><svg class=ic><use href=#i-link></use></svg> Vincular ${parts.filter(p => !p.seasonId).length} partida(s) sem temporada a esta</button>` : ''}
    </div>`;
  }).join('') : '<div style="color:var(--muted);font-size:13px;padding:8px 0;">Nenhuma temporada criada ainda. Comece iniciando a sua primeira temporada — as próximas partidas ficarão vinculadas a ela.</div>';

  // ── Competições da temporada ativa ──
  const sAtiva = _activeSeason();
  const comps = sAtiva ? _compsDaTemporada(sAtiva.id) : [];
  const compCount = (c) => parts.filter(p => p.competicaoId === c.id).length;
  const compRows = comps.length ? comps.map(c => {
    const badge = c.active
      ? '<span style="font-size:10px;font-weight:800;color:#0d2c40;background:#F5C542;border-radius:20px;padding:2px 8px;">ATIVA</span>'
      : '<span style="font-size:10px;font-weight:700;color:var(--muted);background:var(--bg);border:1px solid var(--border);border-radius:20px;padding:2px 8px;">encerrada</span>';
    return `<div style="border:1px solid ${c.active ? 'rgba(245,197,66,.4)' : 'var(--border)'};border-radius:10px;padding:10px 12px;margin-bottom:8px;">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <span style="font-weight:700;font-size:14px;"><svg class=ic><use href=#i-trophy></use></svg> ${_esc(c.nome)}</span>${badge}
        <span style="font-size:11px;color:var(--muted);margin-left:auto;">${compCount(c)} partida(s)</span>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">
        ${!c.active ? `<button class="btn btn-sm btn-primary" onclick="ativarCompeticao('${c.id}')">Ativar</button>` : `<button class="btn btn-sm btn-secondary" onclick="encerrarCompeticao('${c.id}')">Encerrar</button>`}
        <button class="btn btn-sm btn-ghost" onclick="renomearCompeticao('${c.id}')">Renomear</button>
        <button class="btn btn-sm btn-ghost" onclick="excluirCompeticao('${c.id}')" style="color:var(--error);">Excluir</button>
      </div>
      ${_compCandidatas(c).length ? `<button class="btn btn-sm btn-secondary" style="width:100%;margin-top:8px;" onclick="vincularPartidasCompeticao('${c.id}')"><svg class=ic><use href=#i-link></use></svg> Vincular partidas antigas a esta</button>` : ''}
    </div>`;
  }).join('') : `<div style="color:var(--muted);font-size:12px;padding:4px 0;">${sAtiva ? 'Nenhuma competição nesta temporada ainda.' : 'Inicie uma temporada para criar competições.'}</div>`;

  modal.innerHTML = `
    <div class="modal" style="max-width:520px;">
      <div class="modal-header"><span class="modal-title">🗓️ Temporadas & Competições</span><button class="modal-close" onclick="closeModal('season-modal')">&times;</button></div>
      <div class="modal-body">
        <div style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.6px;margin-bottom:8px;">Temporadas</div>
        <button class="btn btn-primary" style="width:100%;margin-bottom:14px;" onclick="iniciarTemporada()"><svg class=ic><use href=#i-flag-checkered></use></svg> Iniciar nova temporada</button>
        ${rows}
        <div style="border-top:1px solid var(--border);margin:16px 0 12px;"></div>
        <div style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.6px;margin-bottom:8px;">Competições ${sAtiva ? '· ' + _esc(sAtiva.nome) : ''}</div>
        <button class="btn btn-secondary" style="width:100%;margin-bottom:12px;" onclick="iniciarCompeticao()" ${!sAtiva ? 'disabled' : ''}><svg class=ic><use href=#i-trophy></use></svg> Iniciar competição</button>
        ${compRows}
        <div style="font-size:11px;color:var(--muted);margin-top:8px;line-height:1.5;">As novas partidas ficam vinculadas à temporada e à competição ativas. Nada é apagado ao encerrar ou excluir.</div>
      </div>
    </div>`;
  openModal('season-modal');
}

// ═══════════════════════════════════════════════════════════
// COMPETIÇÕES — dentro da temporada (Estadual, Copa, Liga…).
// Uma competição ativa por vez; novas partidas ficam vinculadas a ela.
// ═══════════════════════════════════════════════════════════
function _activeCompeticao() { return DB.competicoes.find(c => c.active) || null; }
function _compsDaTemporada(sid) { return DB.competicoes.filter(c => !sid || c.seasonId === sid); }
function iniciarCompeticao() {
  const s = _activeSeason();
  if (!s) { toast('Inicie uma temporada primeiro.', 'info'); return; }
  const nome = (prompt('Nome da competição (ex.: Estadual, Copa, Liga):') || '').trim();
  if (!nome) return;
  const list = DB.competicoes;
  list.forEach(c => { c.active = false; });   // uma ativa por vez
  const nova = { id: uid(), nome, seasonId: s.id, inicio: _today(), fim: null, active: true };
  list.push(nova);
  DB.saveCompeticoes(list);
  try { cloudSet('competicoes', nova); } catch (e) {}
  try { logAudit('Competição', 'Iniciou "' + nome + '"'); } catch (e) {}
  renderSeasonManager();
  toast('Competição "' + nome + '" iniciada! 🏆', 'success');
}
function ativarCompeticao(id) {
  const list = DB.competicoes;
  list.forEach(c => { c.active = (c.id === id); });
  DB.saveCompeticoes(list);
  try { const a = list.find(c => c.id === id); if (a) cloudSet('competicoes', a); } catch (e) {}
  renderSeasonManager();
  toast('Competição ativada.', 'success');
}
function encerrarCompeticao(id) {
  const list = DB.competicoes; const c = list.find(x => x.id === id); if (!c) return;
  if (!confirm('Encerrar a competição "' + c.nome + '"? Os dados continuam salvos.')) return;
  c.active = false; c.fim = c.fim || _today();
  DB.saveCompeticoes(list);
  try { cloudSet('competicoes', c); } catch (e) {}
  renderSeasonManager();
  toast('Competição encerrada.', 'info');
}
function renomearCompeticao(id) {
  const list = DB.competicoes; const c = list.find(x => x.id === id); if (!c) return;
  const nome = (prompt('Novo nome da competição:', c.nome) || '').trim(); if (!nome) return;
  c.nome = nome; DB.saveCompeticoes(list);
  try { cloudSet('competicoes', c); } catch (e) {}
  renderSeasonManager();
}
function excluirCompeticao(id) {
  const c = DB.competicoes.find(x => x.id === id); if (!c) return;
  if (!confirm('Excluir a competição "' + c.nome + '"? Isso NÃO apaga partidas — só remove o rótulo.')) return;
  DB.saveCompeticoes(DB.competicoes.filter(x => x.id !== id));
  renderSeasonManager();
  toast('Competição excluída (partidas preservadas).', 'info');
}
// Candidatas a vincular: partidas sem competição, da mesma temporada (ou sem temporada).
function _compCandidatas(c) {
  return DB.partidas.filter(p => !p.competicaoId && (p.seasonId === c.seasonId || !p.seasonId));
}
function vincularPartidasCompeticao(id) {
  const c = DB.competicoes.find(x => x.id === id); if (!c) return;
  const partidas = DB.partidas;   // uma única instância para filtrar E salvar
  const cand = partidas.filter(p => !p.competicaoId && (p.seasonId === c.seasonId || !p.seasonId));
  // Preferência: partidas cujo nome de competição (texto) casa com esta.
  const porNome = cand.filter(p => (p.competicao || '').trim().toLowerCase() === c.nome.trim().toLowerCase());
  let alvo, msg;
  if (porNome.length) { alvo = porNome; msg = 'Vincular ' + porNome.length + ' partida(s) chamada(s) "' + c.nome + '" a esta competição?'; }
  else if (cand.length) { alvo = cand; msg = 'Nenhuma partida com o nome "' + c.nome + '". Vincular TODAS as ' + cand.length + ' partida(s) sem competição a esta?'; }
  else { toast('Não há partidas sem competição para vincular.', 'info'); return; }
  if (!confirm(msg)) return;
  alvo.forEach(p => { p.competicaoId = c.id; if (!p.competicao) p.competicao = c.nome; if (!p.seasonId) p.seasonId = c.seasonId; try { cloudSet('partidas', p); } catch (e) {} });
  DB.savePartidas(partidas);
  try { logAudit('Competição', 'Vinculou ' + alvo.length + ' partida(s) a "' + c.nome + '"'); } catch (e) {}
  renderSeasonManager();
  toast(alvo.length + ' partida(s) vinculada(s) a "' + c.nome + '"! 🔗', 'success');
}

// ═══════════════════════════════════════════════════════════
// PERIODIZAÇÃO — planejamento da temporada por semanas, com intensidade
// (carga) e foco, marcando jogos e sugerindo polimento (taper) antes deles.
// ═══════════════════════════════════════════════════════════
const PER_INT = {
  descanso: { v: 0, label: 'Descanso', color: '#64748B' },
  leve:     { v: 1, label: 'Leve', color: '#10B981' },
  moderado: { v: 2, label: 'Moderado', color: '#3B82F6' },
  forte:    { v: 3, label: 'Forte', color: '#F59E0B' },
  taper:    { v: 1, label: 'Polimento', color: '#A78BFA' },
};
function _perParse(s) { const [y, m, d] = String(s || '').split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); }
function _perAddDays(dt, n) { const x = new Date(dt); x.setDate(x.getDate() + n); return x; }
function _perMonday(dt) { const x = new Date(dt); const g = (x.getDay() + 6) % 7; x.setDate(x.getDate() - g); x.setHours(0,0,0,0); return x; }
function _perFmt(dt) { return String(dt.getDate()).padStart(2,'0') + '/' + String(dt.getMonth()+1).padStart(2,'0'); }
function _perISO(dt) { return dt.getFullYear() + '-' + String(dt.getMonth()+1).padStart(2,'0') + '-' + String(dt.getDate()).padStart(2,'0'); }
function _perGet(sid, idx) { return DB.periodizacao.find(r => r.seasonId === sid && r.idx === idx); }
function _perSet(sid, idx, patch) {
  const list = DB.periodizacao;
  const i = list.findIndex(r => r.seasonId === sid && r.idx === idx);
  let rec = i >= 0 ? list[i] : { id: sid + '_w' + idx, seasonId: sid, idx, intensidade: '', foco: '' };
  rec = { ...rec, ...patch, ts: Date.now() };
  if (i >= 0) list[i] = rec; else list.push(rec);
  DB.savePeriodizacao(list);
  try { cloudSet('periodizacao', rec); } catch (e) {}
}
function perSetInt(idx, v) { const s = _activeSeason(); if (s) { _perSet(s.id, idx, { intensidade: v }); renderPeriodizacao(); } }
function perSetFoco(idx, v) { const s = _activeSeason(); if (s) _perSet(s.id, idx, { foco: v }); }

function renderPeriodizacao() {
  const el = document.getElementById('periodizacao-content');
  if (!el) return;
  const s = _activeSeason();
  if (!s) {
    el.innerHTML = '<div class="card" style="text-align:center;color:var(--muted);"><p>Nenhuma temporada ativa.</p><p style="font-size:12px;">Inicie uma temporada (clique em “Temporada” no topo) para planejar as semanas.</p></div>';
    return;
  }
  const start = _perMonday(_perParse(s.inicio));
  const end = s.fim ? _perParse(s.fim) : _perAddDays(start, 7 * 20 - 1);
  const partidas = DB.partidas.filter(p => p.data && (p.seasonId === s.id || (!p.seasonId && p.data >= (s.inicio || '') && (!s.fim || p.data <= s.fim))));
  const weeks = [];
  let d = new Date(start), idx = 0;
  while (d <= end && idx < 40) { weeks.push({ idx, start: new Date(d), end: _perAddDays(d, 6) }); d = _perAddDays(d, 7); idx++; }

  // Carga média planejada
  let loadSum = 0, loadN = 0;
  weeks.forEach(w => { const r = _perGet(s.id, w.idx); if (r && r.intensidade) { loadSum += PER_INT[r.intensidade].v; loadN++; } });
  const media = loadN ? (loadSum / loadN).toFixed(1) : '—';

  const rows = weeks.map(w => {
    const r = _perGet(s.id, w.idx) || {};
    const jogos = partidas.filter(p => { const pd = _perParse(p.data); return pd >= w.start && pd <= w.end; });
    // Sugestão de taper: semana com jogo e sem intensidade definida
    const nextHasGame = partidas.some(p => { const pd = _perParse(p.data); return pd >= _perAddDays(w.start, 7) && pd <= _perAddDays(w.start, 13); });
    const intInfo = r.intensidade ? PER_INT[r.intensidade] : null;
    const barW = intInfo ? Math.round(intInfo.v / 3 * 100) : 0;
    const opts = Object.keys(PER_INT).map(k => `<option value="${k}" ${r.intensidade === k ? 'selected' : ''}>${PER_INT[k].label}</option>`).join('');
    const jogosBadge = jogos.length ? jogos.map(j => `<span style="font-size:10px;background:rgba(239,68,68,.15);color:#EF4444;border-radius:4px;padding:1px 6px;font-weight:700;"><svg class=ic><use href=#i-soccer-ball></use></svg> ${_esc(j.adversario || 'Jogo')}</span>`).join(' ') : '';
    const tip = (nextHasGame && r.intensidade === 'forte') ? '<div style="font-size:10px;color:#A78BFA;margin-top:3px;"><svg class=ic><use href=#i-lightbulb></use></svg> Jogo na próxima semana — considere “Polimento” para chegar descansada.</div>' : '';
    return `<div style="border:1px solid ${jogos.length ? 'rgba(239,68,68,.3)' : 'var(--border)'};border-radius:10px;padding:10px 12px;margin-bottom:8px;">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <span style="font-weight:800;font-size:13px;min-width:70px;">Semana ${w.idx + 1}</span>
        <span style="font-size:11px;color:var(--muted);">${_perFmt(w.start)}–${_perFmt(w.end)}</span>
        <span style="margin-left:auto;display:flex;gap:4px;flex-wrap:wrap;">${jogosBadge}</span>
      </div>
      <div style="display:flex;gap:8px;align-items:center;margin-top:8px;flex-wrap:wrap;">
        <select class="form-select" style="width:150px;font-size:12px;padding:6px;" onchange="perSetInt(${w.idx}, this.value)"><option value="">Intensidade —</option>${opts}</select>
        <input class="form-input" style="flex:1;min-width:140px;font-size:12px;padding:6px;" placeholder="Foco da semana (ex.: reflexo, 1×1)" value="${_esc(r.foco || '')}" onchange="perSetFoco(${w.idx}, this.value)">
      </div>
      <div style="height:8px;border-radius:4px;background:var(--bg);overflow:hidden;margin-top:8px;"><div style="height:100%;width:${barW}%;background:${intInfo ? intInfo.color : 'transparent'};transition:width .3s;"></div></div>
      ${tip}
    </div>`;
  }).join('');

  el.innerHTML = `
    <div class="card" style="margin-bottom:16px;">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
        <span class="card-title">🗓️ Planejamento — ${_esc(s.nome)}</span>
        <span style="font-size:11px;color:var(--muted);margin-left:auto;">${weeks.length} semanas · carga média ${media}/3</span>
      </div>
      <div style="font-size:12px;color:var(--muted);margin-top:6px;">Defina a intensidade e o foco de cada semana. Semanas com jogo aparecem destacadas; antes delas, o app sugere polimento (taper).</div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:10px;">${Object.keys(PER_INT).map(k => `<span style="font-size:10px;display:flex;align-items:center;gap:4px;"><span style="width:10px;height:10px;border-radius:3px;background:${PER_INT[k].color};display:inline-block;"></span>${PER_INT[k].label}</span>`).join('')}</div>
    </div>
    ${rows}`;
}

// Metodologia — transparência das notas e referências por naipe (editável).
// Só futsal: era a única modalidade com referência de fato calibrada, e
// manter uma aba de beach soccer sugeria um ajuste que o app não oferece
// mais. O bloco de beach segue no código para ler cadastro antigo.
function openMetodologia() {
  const mod = 'futsal';
  const b = gkBench(mod);
  let modal = document.getElementById('metodo-modal');
  if (!modal) { modal = document.createElement('div'); modal.id = 'metodo-modal'; modal.className = 'modal-backdrop'; document.body.appendChild(modal); }
  const num = (v) => (v != null ? v : '');
  const eixos = `
        <ul style="margin:8px 0 8px 18px;">
          <li><b>Defesa</b> — eficiência defensiva (% de defesa), incluindo altas, baixas, central, 1×1 e esquadros.</li>
          <li><b>Distribuição</b> — precisão da reposição (curta + longa). No futsal de elite, ~41% das ações do goleiro são com bola.</li>
          <li><b>Tático</b> — interceptações e saídas (comando de área).</li>
        </ul>`;
  modal.innerHTML = `
    <div class="modal" style="max-width:640px;">
      <div class="modal-header"><span class="modal-title"><svg class=ic><use href=#i-books></use></svg> Metodologia &amp; Referências</span><button class="modal-close" onclick="closeModal('metodo-modal')">&times;</button></div>
      <div class="modal-body" style="font-size:13px;line-height:1.6;">
        <p><b>Modalidade: Futsal.</b> A nota automática combina três eixos:</p>
        ${eixos}
        <p><b>Ajuste por naipe:</b> a literatura aponta diferenças <i>qualitativas</i> (no feminino, menor velocidade de chute → mais defesas possíveis e ênfase em precisão/posicionamento). Não há normas numéricas fechadas por naipe, então os valores abaixo são <b>referências calibráveis</b> (o nível que corresponde à nota “Boa” = 7,0), não normas absolutas.</p>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin:12px 0;">
          <div>
            <div style="font-weight:700;margin-bottom:6px;">Feminino</div>
            <label class="form-label">% defesa ref.</label><input type="number" step="0.01" min="0" max="1" class="form-input" id="mt-f-save" value="${num(b.feminino.saveRate)}">
            <label class="form-label" style="margin-top:6px;">precisão distrib. ref.</label><input type="number" step="0.01" min="0" max="1" class="form-input" id="mt-f-dist" value="${num(b.feminino.dist)}">
          </div>
          <div>
            <div style="font-weight:700;margin-bottom:6px;">Masculino</div>
            <label class="form-label">% defesa ref.</label><input type="number" step="0.01" min="0" max="1" class="form-input" id="mt-m-save" value="${num(b.masculino.saveRate)}">
            <label class="form-label" style="margin-top:6px;">precisão distrib. ref.</label><input type="number" step="0.01" min="0" max="1" class="form-input" id="mt-m-dist" value="${num(b.masculino.dist)}">
          </div>
        </div>
        <div style="font-weight:700;margin:6px 0;">Pesos</div>
        <!-- step 0.01, não 0.05: os pesos padrão são 0,60 / 0,28 / 0,12 e
             com passo de 0,05 o próprio navegador marcava dois deles como
             inválidos (borda vermelha) assim que a janela abria. -->
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;">
          <div><label class="form-label" for="mt-w-def">Defesa</label><input type="number" step="0.01" min="0" max="1" class="form-input" id="mt-w-def" value="${num(b.weights.defesa)}" oninput="_mtSoma()"></div>
          <div><label class="form-label" for="mt-w-dist">Distribuição</label><input type="number" step="0.01" min="0" max="1" class="form-input" id="mt-w-dist" value="${num(b.weights.dist)}" oninput="_mtSoma()"></div>
          <div><label class="form-label" for="mt-w-tat">Tático</label><input type="number" step="0.01" min="0" max="1" class="form-input" id="mt-w-tat" value="${num(b.weights.tatico)}" oninput="_mtSoma()"></div>
        </div>
        <div style="font-size:11px;color:var(--muted);margin-top:4px;" id="mt-soma"></div>
        <details style="margin-top:14px;"><summary style="cursor:pointer;font-weight:600;">Como estes números foram escolhidos</summary>
          <div style="font-size:12px;color:var(--muted);margin-top:8px;">
            <b>O que é referência e o que é regra.</b> Os três pesos são uma escolha editorial do GK Hub, não um número publicado: a literatura diz <i>quais</i> indicadores importam, não quanto cada um vale numa nota única. Já as referências de % de defesa e de precisão de distribuição são âncoras — o valor que o app trata como desempenho “Bom” (7,0).<br><br>
            <b>Por que a distribuição pesa tanto no futsal.</b> Em nível de elite, perto de <b>41% das ações do goleiro são com a bola nos pés/mãos</b>, muito acima do futebol de campo; por isso ela entra com 0,28 e não como detalhe.<br><br>
            <b>Por que a referência feminina é maior que a masculina.</b> Não é julgamento de qualidade: com maior velocidade de chute no masculino, a mesma goleira defenderia uma fração menor das finalizações. Manter a mesma âncora nos dois naipes puniria o masculino por um fator que não é dele.<br><br>
            <b>Fontes:</b> indicadores de desempenho de goleiro (% de defesa, gols sofridos, distribuição, comando de área) — Apunts Sports Medicine (2023); perfil de ações no futsal de elite (~58% ofensivas / ~42% defensivas); diferenças por naipe em velocidade de finalização — De-la-Cruz-Torres et al. (2025).<br><br>
            <i>Nada aqui é norma de federação. Se a sua realidade é outra, troque os valores acima: a nota passa a ser calculada com eles. E a nota manual do scout sempre tem prioridade sobre a automática.</i>
          </div>
        </details>
      </div>
      <div class="modal-footer">
        <button class="btn btn-secondary" onclick="_metodoRestore('futsal')">Restaurar padrão</button>
        <button class="btn btn-primary" onclick="saveMetodologia()">Salvar referências</button>
      </div>
    </div>`;
  openModal('metodo-modal');
  _mtSoma();
}
// Os três pesos deveriam somar 1. Nada impede outro valor (a nota é
// normalizada), mas quem mexe num peso costuma não perceber que tirou a
// soma do lugar — então a tela diz quanto está dando.
function _mtSoma() {
  const el = document.getElementById('mt-soma'); if (!el) return;
  const v = ['mt-w-def', 'mt-w-dist', 'mt-w-tat']
    .map(id => parseFloat(document.getElementById(id)?.value) || 0);
  const s = Math.round(v.reduce((a, b) => a + b, 0) * 100) / 100;
  const certo = Math.abs(s - 1) < 0.005;
  el.style.color = certo ? 'var(--muted)' : 'var(--warning)';
  el.textContent = certo
    ? 'Soma: 1,00 — equilibrado.'
    : 'Soma: ' + s.toFixed(2).replace('.', ',') + ' — o ideal é 1,00.';
}
function _metodoRestore(mod) {
  try { const all = JSON.parse(localStorage.getItem('gkhub_bench') || '{}'); delete all[mod]; if (all.feminino || all.masculino || all.weights) { delete all.feminino; delete all.masculino; delete all.weights; } localStorage.setItem('gkhub_bench', JSON.stringify(all)); } catch (e) {}
  toast('Referências restauradas.', 'info');
  openMetodologia();
}
function saveMetodologia() {
  const num = (id) => parseFloat(document.getElementById(id)?.value);
  const mod = 'futsal';
  let all = {};
  try { all = JSON.parse(localStorage.getItem('gkhub_bench') || '{}'); } catch (e) { all = {}; }
  // compat: se houver bench antigo em formato plano, migra para futsal
  if (all.feminino || all.masculino || all.weights) { all = { futsal: { feminino: all.feminino, masculino: all.masculino, weights: all.weights } }; }
  all[mod] = {
    feminino:  { saveRate: num('mt-f-save'), dist: num('mt-f-dist') },
    masculino: { saveRate: num('mt-m-save'), dist: num('mt-m-dist') },
    weights:   { defesa: num('mt-w-def'), dist: num('mt-w-dist'), tatico: num('mt-w-tat') },
  };
  localStorage.setItem('gkhub_bench', JSON.stringify(all));
  logAudit('Clube', 'Ajustou a metodologia de notas (futsal)');
  closeModal('metodo-modal');
  toast('Referências salvas.', 'success');
  if (typeof refreshDashboard === 'function') refreshDashboard();
}
// Luminância relativa (0=preto, 1=branco) de uma cor hex.
function _hexLum(hex) {
  const m = String(hex || '').trim().replace('#', '');
  if (!/^([0-9a-f]{3}|[0-9a-f]{6})$/i.test(m)) return null;
  const h = m.length === 3 ? m.split('').map(x => x + x).join('') : m;
  const r = parseInt(h.slice(0, 2), 16) / 255, g = parseInt(h.slice(2, 4), 16) / 255, b = parseInt(h.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
// Identidade do clube (nome/logo) — fonte única para todo o app.
function _clubName() {
  const c = clubSettings();
  return c.display || c.nome || (document.getElementById('sidebar-club-name')?.textContent) || localStorage.getItem('gkhub_club_name') || 'GK Hub';
}
function _clubLogo() { return clubSettings().escudo || ''; }

function applyClubBranding() {
  const c = clubSettings();
  const root = document.documentElement.style;
  // Escudo + nome do clube no menu lateral
  try {
    const lumX = _hexLum(c.cor1);
    const teamOk = c.cor1 && lumX != null && lumX < 0.92;
    const logo = document.getElementById('sidebar-club-logo');
    if (logo) {
      if (c.escudo) { logo.innerHTML = `<img src="${_imgSrc(c.escudo)}" style="width:100%;height:100%;object-fit:cover;">`; logo.style.display = ''; }
      else { logo.innerHTML = ''; logo.style.display = 'none'; }
      logo.style.borderColor = teamOk ? c.cor1 : '';   // anel do escudo na cor do clube
    }
    if (c.display || c.nome) {
      const n = document.getElementById('sidebar-club-name'); if (n) n.textContent = c.display || c.nome;
      const sub = document.getElementById('sidebar-club-sub'); if (sub && (c.cidade || c.estado)) sub.textContent = [c.cidade, c.estado].filter(Boolean).join(' · ');
    }
    // Seletor rápido de clube no topo
    const tName = document.getElementById('topbar-club-name');
    if (tName) tName.textContent = (typeof _clubName === 'function') ? _clubName() : (c.display || c.nome || 'Meu Clube');
    const tLogo = document.getElementById('topbar-club-logo');
    if (tLogo) { if (c.escudo) { tLogo.innerHTML = `<img src="${_imgSrc(c.escudo)}">`; tLogo.style.display = ''; } else { tLogo.innerHTML = ''; tLogo.style.display = 'none'; } }
  } catch (e) {}
  // A cor do clube NÃO altera mais a UI global (botões, gráficos, status, notas,
  // texto). Ela vira um token de MARCA (--team) usado só no escudo/logo e no hero.
  root.removeProperty('--primary');
  root.removeProperty('--primary-d');
  root.removeProperty('--primary-g');
  const lum = _hexLum(c.cor1);
  if (c.cor1 && lum != null && lum < 0.92) {
    root.setProperty('--team', c.cor1);
    root.setProperty('--team-on', lum > 0.6 ? '#0B1120' : '#ffffff');
  } else {
    root.removeProperty('--team');
    root.removeProperty('--team-on');
  }
  if (c.cor1 && c.cor2 && _hexLum(c.cor1) != null && _hexLum(c.cor2) != null) root.setProperty('--team-g', `linear-gradient(135deg,${c.cor1},${c.cor2})`);
  else root.removeProperty('--team-g');
}

/* ═══════════════════════════════════════════════════════════
   CONTROLE DE LESÕES
   ═══════════════════════════════════════════════════════════ */
const LESAO_REGIOES = ['Ombro', 'Cotovelo', 'Punho/Mão', 'Dedos', 'Quadril', 'Coxa', 'Joelho', 'Tornozelo', 'Pé', 'Coluna', 'Cabeça', 'Outra'];
const LESAO_STATUS = { afastada: 'Afastada', recuperacao: 'Em recuperação', liberada_treino: 'Liberada p/ treino', liberada_jogo: 'Liberada p/ jogo' };
const LESAO_STATUS_COLOR = { afastada: 'var(--error)', recuperacao: 'var(--warning)', liberada_treino: 'var(--primary)', liberada_jogo: 'var(--success)' };
let lesaoChart = null;

function openLesaoForm() {
  const gkOpts = DB.goleiras.map(g => `<option value="${g.id}">${_esc(g.nome)}</option>`).join('');
  let modal = document.getElementById('lesao-modal');
  if (!modal) { modal = document.createElement('div'); modal.id = 'lesao-modal'; modal.className = 'modal-backdrop'; document.body.appendChild(modal); }
  modal.innerHTML = `
    <div class="modal" style="max-width:540px;">
      <div class="modal-header"><span class="modal-title">Registrar lesão</span><button class="modal-close" onclick="closeModal('lesao-modal')">&times;</button></div>
      <div class="modal-body">
        <div class="form-grid">
          <div class="form-group full"><label class="form-label">Goleiro(a) *</label><select class="form-select" id="les-gk"><option value="">Selecionar…</option>${gkOpts}</select></div>
          <div class="form-group"><label class="form-label">Tipo</label><input class="form-input" id="les-tipo" placeholder="Ex.: Entorse, Estiramento"></div>
          <div class="form-group"><label class="form-label">Região</label><select class="form-select" id="les-regiao">${LESAO_REGIOES.map(r => `<option>${r}</option>`).join('')}</select></div>
          <div class="form-group"><label class="form-label">Data *</label><input type="date" class="form-input" id="les-data"></div>
          <div class="form-group"><label class="form-label">Gravidade</label><select class="form-select" id="les-grav"><option>Leve</option><option>Moderada</option><option>Grave</option></select></div>
          <div class="form-group"><label class="form-label">Tempo previsto (dias)</label><input type="number" class="form-input" id="les-previsto" min="0" value="14"></div>
          <div class="form-group"><label class="form-label">Situação atual</label><select class="form-select" id="les-status">${Object.keys(LESAO_STATUS).map(s => `<option value="${s}">${LESAO_STATUS[s]}</option>`).join('')}</select></div>
          <div class="form-group full"><label class="form-label">Diagnóstico</label><textarea class="form-textarea" id="les-diag" rows="2"></textarea></div>
        </div>
      </div>
      <div class="modal-footer"><button class="btn btn-secondary" onclick="closeModal('lesao-modal')">Cancelar</button><button class="btn btn-primary" onclick="saveLesao()">Salvar</button></div>
    </div>`;
  openModal('lesao-modal');
}
function saveLesao() {
  const val = (id) => (document.getElementById(id)?.value || '').trim();
  const gkId = val('les-gk'), data = val('les-data');
  if (!gkId) { toast('Selecione o(a) goleiro(a).', 'error'); return; }
  if (!data) { toast('Informe a data.', 'error'); return; }
  const list = DB.lesoes;
  list.unshift({ id: _uid(), gkId, tipo: val('les-tipo'), regiao: val('les-regiao'), data,
    gravidade: val('les-grav'), previsto: parseInt(val('les-previsto'), 10) || 0,
    status: val('les-status'), diagnostico: val('les-diag'), criadoEm: Date.now() });
  DB.saveLesoes(list);
  const gk = DB.goleiras.find(g => g.id === gkId);
  logAudit('Lesões', 'Registrou lesão de ' + (gk ? gk.nome : gkId) + ' (' + val('les-regiao') + ')');
  pushNotif('alert', 'Nova lesão registrada', (gk ? gk.nome : '') + ' — ' + val('les-regiao'));
  closeModal('lesao-modal');
  toast('Lesão registrada.', 'success');
  renderLesoes();
}
function updateLesaoStatus(id, status) {
  const list = DB.lesoes; const l = list.find(x => x.id === id); if (!l) return;
  l.status = status; DB.saveLesoes(list);
  if (status === 'liberada_jogo') pushNotif('goal', 'Retorno liberado', 'Goleiro(a) liberada para jogos.');
  renderLesoes();
}
function deleteLesao(id) { if (!confirm('Excluir este registro de lesão?')) return; DB.saveLesoes(DB.lesoes.filter(x => x.id !== id)); logAudit('Lesões', 'Excluiu um registro de lesão'); renderLesoes(); }
function _daysBetween(a, b) { return Math.round((new Date(b) - new Date(a)) / 864e5); }
function renderLesoes() {
  const list = DB.lesoes;
  const gkName = (id) => { const g = DB.goleiras.find(x => x.id === id); return g ? g.nome : '—'; };
  const today = new Date().toISOString().slice(0, 10);
  const afastadas = list.filter(l => l.status === 'afastada' || l.status === 'recuperacao');
  const totalDias = list.reduce((s, l) => s + (l.status === 'liberada_jogo' ? (l.previsto || 0) : Math.max(0, _daysBetween(l.data, today))), 0);
  const recTimes = list.filter(l => l.previsto).map(l => l.previsto);
  const kpis = [
    ['Total de lesões', list.length, 'stat-cyan'],
    ['Afastadas agora', afastadas.length, 'stat-red'],
    ['Dias perdidos', totalDias, 'stat-yellow'],
    ['Tempo médio (dias)', recTimes.length ? Math.round(recTimes.reduce((a, b) => a + b, 0) / recTimes.length) : 0, 'stat-green'],
  ];
  const kEl = document.getElementById('lesao-kpis');
  if (kEl) kEl.innerHTML = kpis.map(([l, v, c]) => `<div class="stat-card"><div class="stat-label">${l}</div><div class="stat-value ${c}" style="font-size:30px;">${v}</div></div>`).join('');

  // Region chart
  const byRegion = {};
  list.forEach(l => { byRegion[l.regiao || 'Outra'] = (byRegion[l.regiao || 'Outra'] || 0) + 1; });
  const canvas = document.getElementById('lesao-chart');
  if (canvas && typeof Chart !== 'undefined') {
    if (lesaoChart) lesaoChart.destroy();
    const labels = Object.keys(byRegion);
    if (labels.length) lesaoChart = new Chart(canvas, { type: 'bar', data: { labels, datasets: [{ data: labels.map(k => byRegion[k]), backgroundColor: 'rgba(239,68,68,.55)', borderRadius: 4 }] }, options: { plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } } });
    else { const ctx = canvas.getContext('2d'); ctx.clearRect(0, 0, canvas.width, canvas.height); }
  }

  // Alerts: recorrência (mesma região ≥2) + afastamento longo (> previsto)
  const aEl = document.getElementById('lesao-alerts');
  if (aEl) {
    const alerts = [];
    const perGkRegion = {};
    list.forEach(l => { const k = l.gkId + '|' + l.regiao; perGkRegion[k] = (perGkRegion[k] || 0) + 1; });
    Object.keys(perGkRegion).forEach(k => { if (perGkRegion[k] >= 2) { const [gid, reg] = k.split('|'); alerts.push('🔁 Dor recorrente: ' + gkName(gid) + ' — ' + reg); } });
    afastadas.forEach(l => { const dias = Math.max(0, _daysBetween(l.data, today)); if (l.previsto && dias > l.previsto) alerts.push('⏳ Afastamento longo: ' + gkName(l.gkId) + ' (' + dias + 'd / previsto ' + l.previsto + 'd)'); });
    aEl.innerHTML = alerts.length ? alerts.map(a => `<div style="font-size:13px;padding:8px 0;border-bottom:1px solid var(--border);color:var(--warning);">${_esc(a)}</div>`).join('') : '<div class="empty-state" style="padding:24px;"><p>Nenhum alerta. 🟢</p></div>';
  }

  // List
  const q = (document.getElementById('lesao-search')?.value || '').trim().toLowerCase();
  let rows = list;
  if (q) rows = rows.filter(l => gkName(l.gkId).toLowerCase().includes(q) || (l.tipo || '').toLowerCase().includes(q) || (l.regiao || '').toLowerCase().includes(q));
  const el = document.getElementById('lesao-list');
  if (el) el.innerHTML = rows.length ? `<div class="table-wrap"><table>
    <thead><tr><th>Goleiro(a)</th><th>Região</th><th>Tipo</th><th>Data</th><th>Gravidade</th><th>Situação</th><th>Ações</th></tr></thead>
    <tbody>${rows.map(l => `<tr>
      <td><strong>${_esc(gkName(l.gkId))}</strong></td><td>${_esc(l.regiao || '—')}</td><td>${_esc(l.tipo || '—')}</td>
      <td>${formatDate(l.data)}</td><td>${_esc(l.gravidade || '—')}</td>
      <td><select class="form-select" aria-label="Situação da lesão" style="padding:4px 8px;font-size:12px;color:${LESAO_STATUS_COLOR[l.status] || 'var(--text)'};" onchange="updateLesaoStatus('${l.id}',this.value)">${Object.keys(LESAO_STATUS).map(s => `<option value="${s}"${s === l.status ? ' selected' : ''}>${LESAO_STATUS[s]}</option>`).join('')}</select></td>
      <td><button class="btn btn-ghost btn-sm" style="color:#ef4444;" onclick="deleteLesao('${l.id}')">✕</button></td>
    </tr>`).join('')}</tbody></table></div>` : '<div class="empty-state"><p>Nenhuma lesão registrada. Use "Registrar lesão".</p></div>';
}

/* ═══════════════════════════════════════════════════════════
   PID — Plano Individual de Desenvolvimento
   ═══════════════════════════════════════════════════════════ */
const PID_AREAS = {
  tecnica: { label: 'Técnica', topics: ['Bola aérea', 'Reflexo', 'Posicionamento', '1x1', 'Distribuição'] },
  fisica:  { label: 'Física', topics: ['Agilidade', 'Explosão', 'Resistência', 'Velocidade'] },
  mental:  { label: 'Mental', topics: ['Comunicação', 'Liderança', 'Confiança', 'Concentração'] },
};
const PID_STATUS = { andamento: 'Em andamento', concluido: 'Concluído', pausado: 'Pausado' };
let _pidGkId = null;

function _pidPopulateSelect() {
  const sel = document.getElementById('pid-gk-select');
  if (!sel) return;
  const cur = sel.value || _pidGkId;
  sel.innerHTML = '<option value="">Selecionar…</option>' + DB.goleiras.map(g => `<option value="${g.id}">${_esc(g.nome)}</option>`).join('');
  if (cur) sel.value = cur;
}
function openPidForm() {
  const gkId = document.getElementById('pid-gk-select')?.value;
  if (!gkId) { toast('Selecione um(a) goleiro(a) primeiro.', 'info'); return; }
  let modal = document.getElementById('pid-modal');
  if (!modal) { modal = document.createElement('div'); modal.id = 'pid-modal'; modal.className = 'modal-backdrop'; document.body.appendChild(modal); }
  const areaOpts = Object.keys(PID_AREAS).map(k => `<option value="${k}">${PID_AREAS[k].label}</option>`).join('');
  const topicOpts = PID_AREAS.tecnica.topics.map(t => `<option>${t}</option>`).join('');
  modal.innerHTML = `
    <div class="modal" style="max-width:520px;">
      <div class="modal-header"><span class="modal-title">Novo objetivo (PID)</span><button class="modal-close" onclick="closeModal('pid-modal')">&times;</button></div>
      <div class="modal-body">
        <div class="form-grid">
          <div class="form-group"><label class="form-label">Área</label><select class="form-select" id="pid-area" onchange="_pidSyncTopics()">${areaOpts}</select></div>
          <div class="form-group"><label class="form-label">Fundamento</label><select class="form-select" id="pid-topic">${topicOpts}</select></div>
          <div class="form-group full"><label class="form-label">Descrição *</label><input class="form-input" id="pid-desc" placeholder="Ex.: Melhorar saída em cruzamentos"></div>
          <div class="form-group"><label class="form-label">Responsável</label><input class="form-input" id="pid-resp" placeholder="Treinador"></div>
          <div class="form-group"><label class="form-label">Prioridade</label><select class="form-select" id="pid-prio"><option>Alta</option><option selected>Média</option><option>Baixa</option></select></div>
          <div class="form-group"><label class="form-label">Início</label><input type="date" class="form-input" id="pid-inicio"></div>
          <div class="form-group"><label class="form-label">Prazo</label><input type="date" class="form-input" id="pid-prazo"></div>
          <div class="form-group full"><label class="form-label">Critério de sucesso</label><input class="form-input" id="pid-criterio" placeholder="Como saber que foi atingido"></div>
        </div>
      </div>
      <div class="modal-footer"><button class="btn btn-secondary" onclick="closeModal('pid-modal')">Cancelar</button><button class="btn btn-primary" onclick="savePid()">Salvar</button></div>
    </div>`;
  openModal('pid-modal');
}
function _pidSyncTopics() {
  const area = document.getElementById('pid-area')?.value;
  const sel = document.getElementById('pid-topic');
  if (area && sel && PID_AREAS[area]) sel.innerHTML = PID_AREAS[area].topics.map(t => `<option>${t}</option>`).join('');
}
function savePid() {
  const gkId = document.getElementById('pid-gk-select')?.value;
  const val = (id) => (document.getElementById(id)?.value || '').trim();
  const desc = val('pid-desc');
  if (!desc) { toast('Informe a descrição.', 'error'); return; }
  const list = DB.pid;
  list.unshift({ id: _uid(), gkId, area: val('pid-area'), topic: val('pid-topic'), descricao: desc,
    responsavel: val('pid-resp'), prioridade: val('pid-prio'), inicio: val('pid-inicio'), prazo: val('pid-prazo'),
    criterio: val('pid-criterio'), status: 'andamento', progresso: 0, criadoEm: Date.now() });
  DB.savePID(list);
  const gk = DB.goleiras.find(g => g.id === gkId);
  logAudit('PID', 'Criou objetivo para ' + (gk ? gk.nome : gkId) + ': ' + desc);
  closeModal('pid-modal');
  toast('Objetivo criado!', 'success');
  renderPID();
}
function pidProgress(id, delta) {
  const list = DB.pid; const o = list.find(x => x.id === id); if (!o) return;
  o.progresso = Math.max(0, Math.min(100, (o.progresso || 0) + delta));
  if (o.progresso >= 100) { o.status = 'concluido'; pushNotif('goal', 'Objetivo concluído', o.descricao); logAudit('PID', 'Concluiu objetivo: ' + o.descricao); }
  else if (o.status === 'concluido') o.status = 'andamento';
  DB.savePID(list); renderPID(); if (typeof renderPerfil === 'function' && _pidGkId) {}
}
function pidDelete(id) { if (!confirm('Excluir este objetivo?')) return; DB.savePID(DB.pid.filter(x => x.id !== id)); renderPID(); }
function renderPID() {
  _pidPopulateSelect();
  const gkId = document.getElementById('pid-gk-select')?.value || '';
  _pidGkId = gkId;
  const kEl = document.getElementById('pid-kpis');
  const cEl = document.getElementById('pid-content');
  if (!gkId) { if (kEl) kEl.innerHTML = ''; if (cEl) cEl.innerHTML = '<div class="empty-state"><p>Selecione um(a) goleiro(a) para ver o plano.</p></div>'; return; }
  const objs = DB.pid.filter(o => o.gkId === gkId);
  const done = objs.filter(o => o.status === 'concluido').length;
  const prog = objs.length ? Math.round(objs.reduce((s, o) => s + (o.progresso || 0), 0) / objs.length) : 0;
  const today = new Date().toISOString().slice(0, 10);
  const proximos = objs.filter(o => o.prazo && o.prazo >= today && o.status !== 'concluido').sort((a, b) => a.prazo.localeCompare(b.prazo)).length;
  if (kEl) kEl.innerHTML = [
    ['Objetivos', objs.length, 'stat-cyan'], ['Concluídos', done, 'stat-green'],
    ['Progresso médio', prog + '%', 'stat-yellow'], ['Prazos futuros', proximos, ''],
  ].map(([l, v, c]) => `<div class="stat-card"><div class="stat-label">${l}</div><div class="stat-value ${c}" style="font-size:30px;">${v}</div></div>`).join('');

  const igd = computeIGD(gkId);
  if (cEl) cEl.innerHTML = Object.keys(PID_AREAS).map(area => {
    const areaObjs = objs.filter(o => o.area === area);
    const dimScore = igd.dims[area] != null ? ` · IGD ${IGD_DIM_LABEL[area]}: <strong style="color:${igdColor(igd.dims[area])};">${igd.dims[area]}</strong>` : '';
    return `<div class="card" style="margin-bottom:16px;">
      <div class="card-header"><span class="card-title">${PID_AREAS[area].label}</span><span style="font-size:12px;color:var(--muted);">${areaObjs.length} objetivo(s)${dimScore}</span></div>
      ${areaObjs.length ? areaObjs.map(o => _pidObjHtml(o)).join('') : '<div style="color:var(--muted);font-size:13px;">Nenhum objetivo nesta área.</div>'}
    </div>`;
  }).join('');
}
function _pidObjHtml(o) {
  const prioColor = { Alta: 'var(--error)', Média: 'var(--warning)', Baixa: 'var(--muted)' }[o.prioridade] || 'var(--muted)';
  const done = o.status === 'concluido';
  return `<div style="padding:12px 0;border-bottom:1px solid var(--border);">
    <div style="display:flex;justify-content:space-between;gap:8px;align-items:start;">
      <div>
        <div style="font-weight:700;font-size:14px;${done ? 'text-decoration:line-through;opacity:.6;' : ''}">${_esc(o.descricao)}</div>
        <div style="font-size:11px;color:var(--muted);margin-top:2px;">${_esc(o.topic || '')}${o.responsavel ? ' · ' + _esc(o.responsavel) : ''}${o.prazo ? ' · prazo ' + formatDate(o.prazo) : ''} · <span style="color:${prioColor};">${_esc(o.prioridade || '')}</span></div>
        ${o.criterio ? `<div style="font-size:11px;color:var(--muted);margin-top:2px;"><svg class=ic><use href=#i-target></use></svg> ${_esc(o.criterio)}</div>` : ''}
      </div>
      <div style="display:flex;gap:4px;flex-shrink:0;">
        <button class="btn btn-ghost btn-sm" style="padding:2px 8px;" onclick="pidProgress('${o.id}',25)" title="+25%">+</button>
        <button class="btn btn-ghost btn-sm" style="padding:2px 8px;" onclick="pidProgress('${o.id}',-25)" title="-25%">−</button>
        <button class="btn btn-ghost btn-sm" style="padding:2px 6px;color:#ef4444;" onclick="pidDelete('${o.id}')">✕</button>
      </div>
    </div>
    <div style="height:7px;background:rgba(255,255,255,.08);border-radius:4px;margin-top:8px;overflow:hidden;"><div style="height:100%;width:${o.progresso || 0}%;background:${done ? 'var(--success)' : 'var(--primary)'};border-radius:4px;transition:width .5s;"></div></div>
    <div style="font-size:11px;color:var(--muted);margin-top:2px;">${o.progresso || 0}% · ${PID_STATUS[o.status] || o.status}</div>
  </div>`;
}

let editingId = { goleira: null, partida: null, scout: null };
let dashFilterFrom = '';
let dashFilterTo   = '';
let dashFilterComp = '';   // filtro de competição do dashboard ('' = todas)
let chartPerf = null, chartEvolucao = null;

// ═══════════════════════════════════════════════════════════
// SIDEBAR COLLAPSE
// ═══════════════════════════════════════════════════════════
function toggleSidebar() {
  document.body.classList.toggle('sidebar-collapsed');
  localStorage.setItem('gkhub_sidebar_collapsed', document.body.classList.contains('sidebar-collapsed') ? '1' : '0');
}
(function initSidebar() {
  if (localStorage.getItem('gkhub_sidebar_collapsed') === '1') {
    document.body.classList.add('sidebar-collapsed');
  }
})();

// ═══════════════════════════════════════════════════════════
// COUNT-UP ANIMATION
// ═══════════════════════════════════════════════════════════
function animateCount(el, target, suffix = '') {
  const isFloat = target % 1 !== 0;
  const duration = 600;
  const start = performance.now();
  function tick(now) {
    const t = Math.min(1, (now - start) / duration);
    const ease = 1 - Math.pow(1 - t, 3);
    const val = target * ease;
    el.textContent = isFloat ? val.toFixed(1) + suffix : Math.round(val) + suffix;
    if (t < 1) requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

// ═══════════════════════════════════════════════════════════
// NAVIGATION
// ═══════════════════════════════════════════════════════════
// Títulos da barra de cima. Curtos, para NÃO cortar — a barra já é disputada
// pelo seletor de clube, busca e status; nomes longos viravam "Scout de ..."
// e "Perfil do(...", o que parecia defeito. Casam com os rótulos da lateral.
const pageTitles = {
  dashboard: 'Dashboard', executivo: 'Executivo', goleiras: 'Goleiros(as)',
  perfil: 'Perfil', comparacao: 'Comparação',
  matchcenter: 'Match Center',
  partidas: 'Partidas', scout: 'Scout',
  performance: 'Performance',
  treinos: 'Treinos',
  usuario: 'Meu Perfil',
  heatmap: 'Heatmap', relatorios: 'Relatórios', config: 'Nuvem',
  notificacoes: 'Notificações', 'central-relatorios': 'Central de Relatórios', auditoria: 'Auditoria',
  clube: 'Clube', lesoes: 'Lesões', pid: 'Plano Individual',
  penaltis: 'Pênaltis',
  periodizacao: 'Planejamento'
};

function navigate(page) {
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  document.getElementById('page-'+page).classList.add('active');
  document.querySelector(`[data-page="${page}"]`)?.classList.add('active');
  document.getElementById('topbar-title').textContent = pageTitles[page] || page;
  document.getElementById('sidebar').classList.remove('open');
  _navGruposSincronizar(page);
  // Sair do Match Center com a pergunta "onde entrou?" aberta deixaria o
  // botão flutuante escondido no app inteiro. Fecha a pergunta e devolve.
  const _zc = document.getElementById('mc-zona-gol-card');
  if (_zc && _zc.style.display !== 'none') { _zc.style.display = 'none'; _mcFabVisivel(true); }
  if (page === 'dashboard') refreshDashboard();
  if (page === 'executivo') renderExecutivo();
  if (page === 'goleiras') renderGoleiras();
  if (page === 'perfil') { updateGoleiraSelects(); renderPerfil(); }
  if (page === 'comparacao') { updateGoleiraSelects(); renderComparacao(); }
  if (page === 'matchcenter') { mcPopulateSelects(); }
  if (page === 'partidas') renderPartidas();
  if (page === 'scout') renderScouts();
  if (page === 'performance') renderPerformance();
  if (page === 'treinos') renderTreinos();
  if (page === 'heatmap') renderHeatmap();
  if (page === 'penaltis') renderPenaltis();
  if (page === 'periodizacao') renderPeriodizacao();
  if (page === 'relatorios') { updatePdfSelects(); updateCompSelect(); }
  if (page === 'config') { renderConfigStatus(); renderBackendCard(); loadClubMembers(); renderBackupHistory(); renderAdminPanel(); _syncRenderEstado(); }
  if (page === 'usuario') { loadUserPage(); }
  if (page === 'notificacoes') renderNotificacoes();
  if (page === 'central-relatorios') renderCentralRelatorios();
  if (page === 'auditoria') renderAuditoria();
  if (page === 'clube') { renderClube(); _lgpdPopulate(); _renderClubKey(); _bkRenderStatus(); }
  if (page === 'lesoes') renderLesoes();
  if (page === 'pid') renderPID();
  // Recompute scroll-helper visibility after the page renders (charts/data
  // change the height); a couple of delayed passes catch async chart layout.
  if (typeof _updateScrollUI === 'function') { setTimeout(_updateScrollUI, 120); setTimeout(_updateScrollUI, 600); }
  // Mesma janela de tempo: só dá para saber se a tabela transborda depois que
  // ela foi desenhada.
  setTimeout(() => _tabelasRolaveisAcessiveis(document.getElementById('page-' + page)), 140);
  setTimeout(() => _tabelasRolaveisAcessiveis(document.getElementById('page-' + page)), 620);
}

// ═══════════════════════════════════════════════════════════
// TOAST
// ═══════════════════════════════════════════════════════════
function toast(msg, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  // Erro interrompe a leitura; o resto espera a vez. Sem isso, quem usa
  // leitor de tela não fica sabendo que o scout salvou nem que a
  // sincronização falhou — o aviso é só visual.
  if (type === 'error') { el.setAttribute('role', 'alert'); }
  el.textContent = msg;
  document.getElementById('toasts').appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

// ═══════════════════════════════════════════════════════════
// MODAL
// ═══════════════════════════════════════════════════════════
function openModal(id) {
  document.getElementById(id).classList.add('open');
}
function closeModal(id) {
  document.getElementById(id).classList.remove('open');
  if (id === 'modal-mc-relatorio') {
    // Restore save button and clear historical report context
    const saveBtn = document.querySelector('#modal-mc-relatorio [onclick="mcSalvarEFechar()"]');
    if (saveBtn) saveBtn.style.display = '';
    // If closed without saving (historical view), clear report globals
    if (!mcPendingSegmentos) {
      mcCurrentReportSegs = null;
      mcPendingPId = null;
    }
  }
}
document.querySelectorAll('.modal-backdrop').forEach(m => {
  m.addEventListener('click', e => { if (e.target === m) m.classList.remove('open'); });
});

// ═══════════════════════════════════════════════════════════
// TABS
// ═══════════════════════════════════════════════════════════
function switchTab(btn, tabId) {
  const parent = btn.closest('.modal') || btn.closest('.card') || document;
  parent.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  parent.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
  btn.classList.add('active');
  document.getElementById(tabId).classList.add('active');
}

// ═══════════════════════════════════════════════════════════
// PERFORMANCE CALC
// ═══════════════════════════════════════════════════════════
/* ── Modelo de nota — FUTSAL, ajustado por naipe ───────────────────────────
   Baseado no arcabouço consolidado de indicadores de goleiro(a) (% de defesa,
   gols sofridos, 1x1, precisão de distribuição, saídas/comando de área) e na
   especificidade do futsal, onde a distribuição/progressão de bola é ~41% das
   ações do goleiro em nível de elite — por isso pesa mais que no futebol de
   campo. As referências por naipe são calibráveis (Config. do Clube →
   Metodologia) e são DEFAULTS documentados, não normas fechadas: a literatura
   aponta diferenças qualitativas (mulheres: menor velocidade de chute → mais
   defesas possíveis e ênfase em precisão/posicionamento). */
// Referências por MODALIDADE e naipe (valor que corresponde à nota "Boa" = 7,0).
// Futsal: quadra, distribuição importante (~41% das ações do goleiro).
// Beach soccer: areia, jogo de alto placar (defesas de qualquer zona → % de
// defesa de referência menor) e o goleiro é a "primeira linha de ataque" —
// participa de ~60% dos gols; por isso a DISTRIBUIÇÃO (arremesso longo) pesa
// ainda mais. Defaults documentados e ajustáveis (Config → Metodologia).
const GKHUB_MODALIDADES = { futsal: 'Futsal', beach: 'Beach Soccer' };
const GKHUB_BENCH_DEFAULT = {
  futsal: {
    feminino:  { saveRate: 0.66, dist: 0.72 },
    masculino: { saveRate: 0.62, dist: 0.75 },
    weights: { defesa: 0.60, dist: 0.28, tatico: 0.12 }, // revisão científica 2026: distribuição/participação relevantes
  },
  beach: {
    feminino:  { saveRate: 0.55, dist: 0.72 },
    masculino: { saveRate: 0.52, dist: 0.74 },
    weights: { defesa: 0.45, dist: 0.42, tatico: 0.13 }, // beach: goleiro ofensivo central (arremesso é a arma)
  },
};
function _modalidadeOf(gkId) { const g = DB.goleiras.find(x => x.id === gkId); return (g && g.modalidade === 'beach') ? 'beach' : 'futsal'; }
function gkBench(mod) {
  mod = (mod === 'beach') ? 'beach' : 'futsal';
  const d = GKHUB_BENCH_DEFAULT[mod];
  try {
    const all = JSON.parse(localStorage.getItem('gkhub_bench') || '{}');
    const s = (all && all[mod]) ? all[mod] : (mod === 'futsal' ? all : {}); // compat: bench antigo (plano) = futsal
    return {
      feminino: { ...d.feminino, ...((s && s.feminino) || {}) },
      masculino: { ...d.masculino, ...((s && s.masculino) || {}) },
      weights: { ...d.weights, ...((s && s.weights) || {}) },
    };
  } catch (e) { return JSON.parse(JSON.stringify(d)); }
}
function _naipeOf(gkId) { const g = DB.goleiras.find(x => x.id === gkId); return (g && g.naipe === 'masculino') ? 'masculino' : 'feminino'; }
function _anchorScore(v, ref) { // ref→7.0, 1.0→10, 0→0 (linear por trechos)
  if (!(ref > 0) || ref >= 1) ref = 0.65;
  if (v <= 0) return 0;
  if (v >= 1) return 10;
  return v <= ref ? (v / ref) * 7 : 7 + ((v - ref) / (1 - ref)) * 3;
}
function calcPerformanceAuto(scout, naipe) {
  const totalDef = (+scout.dad||0) + (+scout.dae||0) + (+scout.dbd||0) + (+scout.dbe||0) + (+scout.dc||0) + (+scout.d1x1||0) + (+scout.esq||0);
  const gols     = (+scout.gda||0) + (+scout.gfa||0) + (+scout.gpe||0) + (+scout.gfl||0);
  if (totalDef + gols === 0) return null;
  const b = gkBench(_modalidadeOf(scout.goalkeeperId));
  const ref = b[naipe || _naipeOf(scout.goalkeeperId)] || b.feminino;
  const w = b.weights;
  // Defesa — eficiência defensiva (% de defesa) vs referência do naipe
  const defesaS = _anchorScore(totalDef / (totalDef + gols), ref.saveRate);
  // Distribuição — precisão da reposição (curta + longa)
  const distCerto = (+scout.dpc||0) + (+scout.dmc||0);
  const distTotal = distCerto + (+scout.dpe||0) + (+scout.dme||0);
  const distS = distTotal > 0 ? _anchorScore(distCerto / distTotal, ref.dist) : 7; // neutro sem dados
  // Núcleo (defesa + distribuição) normalizado → nível de referência = "Boa" (7,0)
  const coreDen = (w.defesa + w.dist) || 1;
  const core = (defesaS * w.defesa + distS * w.dist) / coreDen;
  // Tático (interceptações + saídas / comando de área) entra como BÔNUS, para
  // não penalizar quem tem boa defesa/distribuição mas poucas ações táticas.
  const tatBonus = Math.min(1, ((+scout.int||0) + (+scout.sai||0)) * 0.15) * (w.tatico * 5);
  return Math.round(Math.min(10, core + tatBonus) * 10) / 10;
}

function calcPerformance(scout) {
  const nota = scout.nota ? parseFloat(scout.nota) : null;
  const v = (nota !== null && !isNaN(nota)) ? nota : calcPerformanceAuto(scout);
  // Arredonda p/ 1 casa — evita dízimas de ponto flutuante (ex.: 7.23750001)
  return v === null ? null : Math.round(v * 10) / 10;
}

function classifyPerf(score) {
  if (score === null || score === undefined) return { label: '—', cls: '' };
  if (score >= 9) return { label: 'Elite', cls: 'badge-elite' };
  if (score >= 8) return { label: 'Excelente', cls: 'badge-excelente' };
  if (score >= 7) return { label: 'Boa', cls: 'badge-boa' };
  if (score >= 5) return { label: 'Regular', cls: 'badge-regular' };
  return { label: 'Em Desenvolvimento', cls: 'badge-dev' };
}

function avgPerformance(goalkeeperId) {
  const scouts = _mergeScouts(DB.scouts.filter(s => s.goalkeeperId == goalkeeperId));
  if (!scouts.length) return null;
  const scores = scouts.map(calcPerformance).filter(s => s !== null);
  if (!scores.length) return null;
  return Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10;
}

// ═══════════════════════════════════════════════════════════
// GOLEIRAS
// ═══════════════════════════════════════════════════════════
function uid() { return Date.now() + Math.random().toString(36).slice(2, 7); }

/* O app passou a oferecer só futsal. Uma ficha gravada antes disso pode ter
   outra modalidade; sem esta função o <select> abriria em branco e salvar a
   ficha trocaria a modalidade da atleta sem ninguém pedir. Aqui a opção
   antiga volta à lista, marcada como tal, só enquanto essa ficha está
   aberta. */
function _garantirOpcaoModalidade(valor) {
  const sel = document.getElementById('gk-modalidade');
  if (!sel || !valor || valor === 'futsal') return;
  if ([...sel.options].some(o => o.value === valor)) return;
  const op = document.createElement('option');
  op.value = valor;
  op.textContent = (GKHUB_MODALIDADES[valor] || valor) + ' (cadastro antigo)';
  sel.appendChild(op);
}

function openNovaGoleira() {
  editingId.goleira = null;
  currentFotoBase64 = '';
  document.getElementById('modal-goleira-title').textContent = 'Novo(a) Goleiro(a)';
  ['nome','nasc','num','altura','peso','equipe','obs'].forEach(f => document.getElementById('gk-'+f).value = '');
  ['categoria','pe','mao','naipe'].forEach(f => document.getElementById('gk-'+f).value = '');
  var _m=document.getElementById('gk-modalidade'); if(_m) _m.value='futsal';
  const _c = document.getElementById('gk-consent'); if (_c) _c.checked = false;
  const _cr = document.getElementById('gk-consent-resp'); if (_cr) _cr.value = '';
  clearFoto();
  openModal('modal-goleira');
}

function salvarGoleira() {
  const nome = document.getElementById('gk-nome').value.trim();
  if (!nome) { toast('Informe o nome do(a) goleiro(a)', 'error'); return; }
  const goleiras = DB.goleiras;
  const existente = editingId.goleira ? goleiras.find(g=>g.id===editingId.goleira) : null;
  const obj = {
    id: editingId.goleira || uid(),
    nome, nasc: document.getElementById('gk-nasc').value,
    num: document.getElementById('gk-num').value,
    altura: document.getElementById('gk-altura').value,
    peso: document.getElementById('gk-peso').value,
    equipe: document.getElementById('gk-equipe').value,
    categoria: document.getElementById('gk-categoria').value,
    pe: document.getElementById('gk-pe').value,
    mao: document.getElementById('gk-mao').value,
    naipe: document.getElementById('gk-naipe').value,
    modalidade: document.getElementById('gk-modalidade').value,
    obs: document.getElementById('gk-obs').value,
    consent: document.getElementById('gk-consent').checked,
    consentResp: document.getElementById('gk-consent-resp').value,
    consentData: document.getElementById('gk-consent').checked ? (existente && existente.consentData ? existente.consentData : new Date().toISOString().slice(0, 10)) : '',
    foto: currentFotoBase64 || (existente ? existente.foto : ''),
    criadoEm: editingId.goleira ? undefined : new Date().toISOString(),
  };
  if (editingId.goleira) {
    const idx = goleiras.findIndex(g => g.id === editingId.goleira);
    if (idx !== -1) { goleiras[idx] = { ...goleiras[idx], ...obj }; }
  } else {
    goleiras.push(obj);
  }
  DB.saveGoleiras(goleiras);
  const _savedG = editingId.goleira ? goleiras.find(g=>g.id===editingId.goleira) : obj;
  cloudSet('goleiras', _savedG);
  _pgMirrorGoleira(_savedG);   // espelho Postgres (Fase 1) — best-effort, desligado por padrão
  logAudit('Goleiros(as)', (editingId.goleira ? 'Atualizou' : 'Cadastrou') + ' o(a) goleiro(a) ' + nome);
  if (!editingId.goleira) pushNotif('info', 'Novo(a) goleiro(a)', nome + ' foi cadastrada.');
  closeModal('modal-goleira');
  renderGoleiras();
  updateGoleiraSelects();
  toast(editingId.goleira ? 'Goleiro(a) atualizada!' : 'Goleiro(a) cadastrada!', 'success');
}

function editarGoleira(id) {
  const g = DB.goleiras.find(x => x.id === id);
  if (!g) return;
  editingId.goleira = id;
  document.getElementById('modal-goleira-title').textContent = 'Editar Goleiro(a)';
  document.getElementById('gk-nome').value = g.nome || '';
  document.getElementById('gk-nasc').value = g.nasc || '';
  document.getElementById('gk-num').value = g.num || '';
  document.getElementById('gk-altura').value = g.altura || '';
  document.getElementById('gk-peso').value = g.peso || '';
  document.getElementById('gk-equipe').value = g.equipe || '';
  document.getElementById('gk-categoria').value = g.categoria || '';
  document.getElementById('gk-naipe').value = g.naipe || '';
  _garantirOpcaoModalidade(g.modalidade);
  document.getElementById('gk-modalidade').value = g.modalidade || 'futsal';
  document.getElementById('gk-pe').value = g.pe || '';
  document.getElementById('gk-mao').value = g.mao || '';
  document.getElementById('gk-obs').value = g.obs || '';
  document.getElementById('gk-consent').checked = !!g.consent;
  document.getElementById('gk-consent-resp').value = g.consentResp || '';
  currentFotoBase64 = g.foto || '';
  updateFotoPreview(currentFotoBase64);
  openModal('modal-goleira');
}

function excluirGoleira(id) {
  if (!confirm('Excluir este(a) goleiro(a)? Os scouts e dados associados também serão removidos.')) return;
  const _gk = DB.goleiras.find(g => g.id === id);
  logAudit('Goleiros(as)', 'Excluiu o(a) goleiro(a) ' + (_gk ? _gk.nome : id));
  DB.saveGoleiras(DB.goleiras.filter(g => g.id !== id));
  DB.saveScouts(DB.scouts.filter(s => s.goalkeeperId !== id));
  cloudDelete('goleiras', id);
  renderGoleiras();
  updateGoleiraSelects();
  toast('Goleiro(a) excluída.', 'info');
}

function renderGoleiras() {
  const q = (document.getElementById('search-goleiras')?.value || '').toLowerCase();
  const goleiras = DB.goleiras.filter(g => !q || g.nome.toLowerCase().includes(q) || (g.equipe||'').toLowerCase().includes(q));
  const tbody = document.getElementById('tbody-goleiras');
  if (!goleiras.length) {
    tbody.innerHTML = `<tr><td colspan="10"><div class="empty-state"><p>Nenhuma goleira encontrada.</p></div></td></tr>`;
    return;
  }
  tbody.innerHTML = goleiras.map((g, i) => {
    const avg = avgPerformance(g.id);
    const { label, cls } = classifyPerf(avg);
    return `<tr>
      <td data-label="#">${i + 1}</td>
      <td data-label="Nome"><strong>${_esc(g.nome)}</strong></td>
      <td data-label="Nascimento">${g.nasc ? formatDate(g.nasc) : '—'}</td>
      <td data-label="Altura">${g.altura ? g.altura + ' cm' : '—'}</td>
      <td data-label="Peso">${g.peso ? g.peso + ' kg' : '—'}</td>
      <td data-label="Equipe">${_esc(g.equipe || '—')}</td>
      <td data-label="Categoria">${_esc(g.categoria || '—')}</td>
      <td data-label="Pé Dom.">${_esc(g.pe || '—')}</td>
      <td data-label="Performance">${avg !== null ? `<span class="badge ${cls}">${label} (${avg})</span>` : '<span style="color:var(--muted)">—</span>'}</td>
      <td data-label="Ações">
        <div class="td-actions">
          <button class="btn btn-primary btn-sm" onclick="verPerfil('${g.id}')">Perfil</button>
          <button class="btn btn-secondary btn-sm" onclick="abrirAcessoAtleta('${g.id}')">${g.atletaCodigo ? 'Acesso ✓' : 'Acesso'}</button>
          <button class="btn btn-ghost btn-sm" onclick="editarGoleira('${g.id}')">Editar</button>
          <button class="btn btn-danger btn-sm" onclick="excluirGoleira('${g.id}')">Excluir</button>
        </div>
      </td>
    </tr>`;
  }).join('');
}

// ═══════════════════════════════════════════════════════════
// PARTIDAS
// ═══════════════════════════════════════════════════════════
function toggleSegundaGoleira(forcar) {
  const sec = document.getElementById('secao-gk2');
  const grp = document.getElementById('grupo-periodo1');
  const btn = document.getElementById('btn-add-gk2');
  const lbl = document.getElementById('lbl-gk1');
  const ativo = forcar !== undefined ? forcar : (sec.style.display === 'none');
  sec.style.display = ativo ? 'block' : 'none';
  grp.style.display = ativo ? 'block' : 'none';
  lbl.textContent = ativo ? '1ª Goleiro(a)' : 'Goleiro(a)';
  btn.textContent = ativo ? '✕ Remover 2º(ª) goleiro(a)' : '+ 2ª Goleiro(a)';
  btn.style.color = ativo ? 'var(--error)' : 'var(--muted)';
  if (!ativo) {
    document.getElementById('match-gk2').value = '';
    document.getElementById('match-periodo1').value = '1º Tempo';
    document.getElementById('match-periodo2').value = '2º Tempo';
  }
}

function salvarPartida() {
  const data = document.getElementById('match-data').value;
  const adv = document.getElementById('match-adv').value.trim();
  if (!adv) { toast('Informe o adversário', 'error'); return; }
  if (!data) { toast('Informe a data da partida', 'error'); return; }
  const gkIdCheck = document.getElementById('match-goleira').value;
  if (!gkIdCheck) { toast('Selecione o(a) goleiro(a) da partida', 'error'); return; }
  const partidas = DB.partidas;
  const gk2Id = document.getElementById('match-gk2').value;
  const temGk2 = document.getElementById('secao-gk2').style.display !== 'none' && gk2Id;
  const obj = {
    id: editingId.partida || uid(),
    data, hora: document.getElementById('match-hora').value,
    adversario: adv,
    competicao: document.getElementById('match-comp').value,
    fase: document.getElementById('match-fase').value,
    local: document.getElementById('match-local').value,
    goalkeeperId: document.getElementById('match-goleira').value,
    periodo1: temGk2 ? (document.getElementById('match-periodo1').value || '1º Tempo') : '',
    gk2Id: temGk2 ? gk2Id : '',
    periodo2: temGk2 ? (document.getElementById('match-periodo2').value || '2º Tempo') : '',
    gf: +document.getElementById('match-gf').value || 0,
    gc: +document.getElementById('match-gc').value || 0,
    obs: document.getElementById('match-obs').value,
  };
  if (editingId.partida) {
    const idx = partidas.findIndex(p => p.id === editingId.partida);
    if (idx !== -1) partidas[idx] = { ...partidas[idx], ...obj };
  } else {
    const _as = (typeof _activeSeason === 'function') ? _activeSeason() : null;
    if (_as) obj.seasonId = _as.id;
    const _ac = (typeof _activeCompeticao === 'function') ? _activeCompeticao() : null;
    if (_ac) { obj.competicaoId = _ac.id; if (!obj.competicao) obj.competicao = _ac.nome; }
    partidas.push(obj);
  }
  DB.savePartidas(partidas);
  cloudSet('partidas', editingId.partida ? partidas.find(p=>p.id===editingId.partida) : obj);
  closeModal('modal-partida');
  renderPartidas();
  toast(editingId.partida ? 'Partida atualizada!' : 'Partida cadastrada!', 'success');
  if (loadPreferences().notifPartidas) {
    const adv = document.getElementById('pt-adversario')?.value || obj.adversario || 'adversário';
    _sendNotif('Partida registrada', `Partida contra ${adv} salva com sucesso`, 'partida');
  }
}

function editarPartida(id) {
  const p = DB.partidas.find(x => x.id === id);
  if (!p) return;
  editingId.partida = id;
  document.getElementById('modal-partida-title').textContent = 'Editar Partida';
  document.getElementById('match-data').value = p.data || '';
  document.getElementById('match-hora').value = p.hora || '';
  document.getElementById('match-adv').value = p.adversario || '';
  document.getElementById('match-comp').value = p.competicao || '';
  document.getElementById('match-fase').value = p.fase || '';
  document.getElementById('match-local').value = p.local || '';
  document.getElementById('match-goleira').value = p.goalkeeperId || '';
  document.getElementById('match-gf').value = p.gf ?? 0;
  document.getElementById('match-gc').value = p.gc ?? 0;
  document.getElementById('match-obs').value = p.obs || '';
  // Restaura 2º(ª) goleiro(a)
  toggleSegundaGoleira(false);
  if (p.gk2Id) {
    toggleSegundaGoleira(true);
    document.getElementById('match-gk2').value = p.gk2Id;
    document.getElementById('match-periodo1').value = p.periodo1 || '1º Tempo';
    document.getElementById('match-periodo2').value = p.periodo2 || '2º Tempo';
  }
  openModal('modal-partida');
}

function excluirPartida(id) {
  if (!confirm('Excluir esta partida e todos os scouts vinculados a ela?')) return;
  const _pt = DB.partidas.find(p => p.id === id);
  logAudit('Partidas', 'Excluiu a partida ' + (_pt ? ('vs ' + (_pt.adversario || '—')) : id));
  DB.savePartidas(DB.partidas.filter(p => p.id !== id));
  const scoutsVinculados = DB.scouts.filter(s => s.partidaId === id);
  DB.saveScouts(DB.scouts.filter(s => s.partidaId !== id));
  scoutsVinculados.forEach(s => cloudDelete('scouts', s.id));
  cloudDelete('partidas', id);
  renderPartidas();
  toast('Partida e scouts vinculados excluídos.', 'info');
}

let filtroCompeticao = '';

function renderFiltroCompeticoes() {
  const todas = DB.partidas;
  const comps = [...new Set(todas.map(p => p.competicao || '').filter(Boolean))].sort();
  const container = document.getElementById('filtro-competicoes');
  if (!container) return;
  if (comps.length < 2) { container.style.display = 'none'; return; }
  container.style.display = 'flex';
  const chips = [{ label: 'Todas', value: '' }, ...comps.map(c => ({ label: c, value: c }))];
  container.innerHTML = chips.map(c => {
    const ativo = filtroCompeticao === c.value;
    return `<button onclick="filtroCompeticao='${_escJs(c.value)}';renderFiltroCompeticoes();renderPartidas();"
      style="padding:5px 14px;border-radius:20px;border:1px solid ${ativo ? 'var(--primary)' : 'var(--border)'};
             background:${ativo ? 'rgba(0,212,255,.15)' : 'var(--card)'};
             color:${ativo ? 'var(--primary)' : 'var(--muted)'};
             font-size:12px;font-weight:${ativo ? 600 : 400};cursor:pointer;transition:all .2s;white-space:nowrap;">
      ${_esc(c.label)}${c.value ? ` <span style="font-size:11px;">(${todas.filter(p=>(p.competicao||'')=== c.value).length})</span>` : ''}
    </button>`;
  }).join('');
}

/* Paginação das tabelas longas. Medido: o tempo de abrir Partidas e Scout
   cresce em linha reta com o número de linhas (~1,1ms por linha no celular),
   porque o custo é o navegador DESENHAR a tabela — o JavaScript já é rápido.
   Em vez de encher a tela com 240 linhas que ninguém lê de uma vez, mostra as
   primeiras e deixa o técnico pedir mais. Nada é escondido: o rodapé diz
   quantas existem no total e o filtro continua valendo sobre tudo. */
const _PG_STEP = 50;
let _pgPartidas = _PG_STEP, _pgPartidasKey = null;
let _pgScouts   = _PG_STEP, _pgScoutsKey   = null;
function maisPartidas() { _pgPartidas += _PG_STEP; renderPartidas(); }
function maisScouts()   { _pgScouts   += _PG_STEP; renderScouts(); }
// Rodapé "mostrando X de Y" + botão, dentro do próprio tbody.
function _pgRodape(mostrando, total, colspan, fn) {
  if (total <= mostrando) {
    return total > _PG_STEP
      ? `<tr><td colspan="${colspan}" style="text-align:center;padding:12px;color:var(--muted);font-size:12px;">${total} registro(s) — todos exibidos</td></tr>`
      : '';
  }
  return `<tr><td colspan="${colspan}" style="text-align:center;padding:14px;">
    <button class="btn btn-secondary btn-sm" onclick="${fn}()">Mostrar mais ${Math.min(_PG_STEP, total - mostrando)}</button>
    <div style="font-size:12px;color:var(--muted);margin-top:6px;">Mostrando ${mostrando} de ${total}</div>
  </td></tr>`;
}

function renderPartidas() {
  renderFiltroCompeticoes();
  const q = (document.getElementById('search-partidas')?.value || '').toLowerCase();
  const partidas = DB.partidas.filter(p => {
    const matchQ = !q || (p.adversario||'').toLowerCase().includes(q) || (p.competicao||'').toLowerCase().includes(q);
    const matchComp = !filtroCompeticao || (p.competicao || '') === filtroCompeticao;
    return matchQ && matchComp;
  });
  const goleiras = DB.goleiras;
  const tbody = document.getElementById('tbody-partidas');
  if (!partidas.length) {
    tbody.innerHTML = `<tr><td colspan="8"><div class="empty-state"><p>Nenhuma partida encontrada.</p></div></td></tr>`;
    return;
  }
  // Índices montados UMA vez: sem eles, cada linha varria a lista inteira de
  // scouts e de goleiras (240 partidas × 960 scouts = 230 mil comparações).
  const gkById = new Map(goleiras.map(g => [g.id, g]));
  const defPorPartida = new Map();
  DB.scouts.forEach(s => {
    const k = s.partidaId; if (!k) return;
    defPorPartida.set(k, (defPorPartida.get(k) || 0)
      + (+s.dad||0)+(+s.dae||0)+(+s.dbd||0)+(+s.dbe||0)+(+s.dc||0));
  });
  // Mudou a busca ou o filtro? Volta para a primeira página.
  const pgKey = q + '\u0000' + filtroCompeticao;
  if (pgKey !== _pgPartidasKey) { _pgPartidasKey = pgKey; _pgPartidas = _PG_STEP; }
  const ordenadas = [...partidas].sort((a,b) => (b.data||'').localeCompare(a.data||''));
  const visiveis = ordenadas.slice(0, _pgPartidas);
  tbody.innerHTML = visiveis.map(p => {
    const gk  = gkById.get(p.goalkeeperId);
    const gk2 = p.gk2Id ? gkById.get(p.gk2Id) : null;
    const totalDef = defPorPartida.get(p.id) || 0;
    const res = _resultPill(p.gf, p.gc);
    let gkCell = gk ? _esc(gk.nome) : '—';
    if (gk2) {
      gkCell = `<span style="display:block;line-height:1.6;">
        <span style="font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;">${_esc(p.periodo1||'1º T')}</span><br>
        <strong>${gk ? _esc(gk.nome) : '—'}</strong>
      </span>
      <span style="display:block;line-height:1.6;margin-top:4px;padding-top:4px;border-top:1px solid var(--border);">
        <span style="font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;">${_esc(p.periodo2||'2º T')}</span><br>
        <strong>${_esc(gk2.nome)}</strong>
      </span>`;
    }
    return `<tr>
      <td data-label="Data">${p.data ? formatDate(p.data) : '—'}</td>
      <td data-label="Adversário"><strong>${_esc(p.adversario)}</strong></td>
      <td data-label="Competição">${_esc(p.competicao || '—')}</td>
      <td data-label="Goleiro(a)">${gkCell}</td>
      <td data-label="Resultado">${res}</td>
      <td data-label="Gols Sofridos">${p.gc ?? '—'}</td>
      <td data-label="Defesas">${totalDef || '—'}</td>
      <td data-label="Ações">
        <div class="td-actions">
          <button class="btn btn-ghost btn-sm" onclick="verRelatorioPartida('${p.id}')"><svg class=ic><use href=#i-chart-bar></use></svg> Relatório</button>
          ${p.goalkeeperId ? `<button class="btn btn-ghost btn-sm" onclick="openPostGameCard('${p.goalkeeperId}','${p.id}')"><svg class=ic><use href=#i-device-mobile></use></svg> Card</button>` : ''}
          <button class="btn btn-ghost btn-sm" onclick="editarPartida('${p.id}')">Editar</button>
          <button class="btn btn-danger btn-sm" onclick="excluirPartida('${p.id}')">Excluir</button>
        </div>
      </td>
    </tr>`;
  }).join('') + _pgRodape(visiveis.length, ordenadas.length, 8, 'maisPartidas');
}

function verRelatorioPartida(pId) {
  const partida = DB.partidas.find(p => p.id === pId);
  if (!partida) return;
  const scouts = DB.scouts.filter(s => s.partidaId === pId);
  if (!scouts.length) { toast('Nenhum scout registrado para esta partida', 'info'); return; }

  // Build segments from saved scouts
  const segs = scouts.map(s => ({
    gkId: s.goalkeeperId,
    periodoLabel: s.periodo || '1T',
    data: Object.fromEntries(MC_FIELDS.map(f => [f, +s[f]||0]))
  }));

  // Set MC globals from historical data
  const notaVals = scouts.map(s => parseFloat(s.nota) || calcPerformanceAuto(s) || 7.0);
  mcNotaAtual    = notaVals[notaVals.length - 1] ?? 7.0;
  const _t = partida.mcTiming || {};
  mcMaxNota      = (_t.maxNota != null) ? _t.maxNota : Math.max(...notaVals);
  mcMinNota      = (_t.minNota != null) ? _t.minNota : Math.min(...notaVals);
  // Minutagem/estatísticas salvas na partida (quando gravada por este app).
  mcBestNotaSec  = _t.bestSec || 0; mcWorstNotaSec = _t.worstSec || 0;
  mcMaxStreak    = _t.maxStreak || 0; mcMaxPosStreak = _t.maxPosStreak || 0; mcMaxNegStreak = _t.maxNegStreak || 0;
  mcMaxSemGolSec = _t.maxSemGolSec || 0;
  mcNotaHistory  = Array.isArray(_t.hist) ? _t.hist.slice() : []; // histórico salvo p/ gráfico
  mcLog          = []; // clear any leftover live session log
  mcSeconds      = _t.totalSec || 0;
  mcPendingPId   = pId; // needed for PDF to find partida data

  // Hide "Salvar e Fechar" (only relevant for live MC session)
  const saveBtn = document.querySelector('#modal-mc-relatorio [onclick="mcSalvarEFechar()"]');
  if (saveBtn) saveBtn.style.display = 'none';

  mcMostrarRelatorioFinal(segs, pId);

  // Override subtitle to clarify it's historical
  const subtitleEl = document.getElementById('mc-rel-subtitle');
  if (subtitleEl) {
    const parts = [];
    if (partida.adversario) parts.push(partida.adversario);
    if (partida.data) parts.push(formatDate(partida.data));
    parts.push(`${scouts.length} período(s) · Dados históricos`);
    subtitleEl.textContent = parts.join(' · ');
  }
}

// ═══════════════════════════════════════════════════════════
// SCOUT
// ═══════════════════════════════════════════════════════════
function preencherNotaAuto() {
  const fields = ['dad','dae','dbd','dbe','dc','d1x1','esq','gda','gfa','gpe','gfl','tchmed','tc1x1','tchala','tchst','dpc','dpe','dmc','dme','int','pose','posd','sai'];
  const s = {};
  fields.forEach(f => { s[f] = document.getElementById('s-'+f)?.value || 0; });
  const nota = calcPerformanceAuto(s);
  if (nota === null) { toast('Insira defesas ou gols para calcular a nota', 'error'); return; }
  document.getElementById('s-nota').value = nota;
  atualizarNotaPreview();
  toast(`Nota calculada: ${nota}`, 'success');
}

// Rótulos das defesas/distribuição no scout por modalidade (mesmos campos)
const SCOUT_LABELS = {
  futsal: { dad:'Defesas Altas Dir.', dae:'Defesas Altas Esq.', dbd:'Defesas Baixas Dir.', dbe:'Defesas Baixas Esq.', dc:'Defesa Central', d1x1:'Defesa 1×1', esq:'Esquadros', dmc:'Distribuição Mão Certa', dme:'Distribuição Mão Errada' },
  beach:  { dad:'Defesas Aéreas Dir.', dae:'Defesas Aéreas Esq.', dbd:'Defesas Rasteiras Dir.', dbe:'Defesas Rasteiras Esq.', dc:'Defesa Aérea Central', d1x1:'Defesa 1×1', esq:'Voleio / Bicicleta', dmc:'Arremesso (mão) Certo', dme:'Arremesso (mão) Errado' },
};
// Os rótulos seguem a modalidade da GOLEIRA, não um seletor na tela: o
// seletor saiu quando o app passou a oferecer só futsal, e cadastro antigo
// de beach soccer continua sendo lido corretamente.
function scoutApplyModalidade(mod) {
  const map = SCOUT_LABELS[mod === 'beach' ? 'beach' : 'futsal'];
  Object.keys(map).forEach(f => { const el = document.getElementById('lbl-' + f); if (el) el.textContent = map[f]; });
}
function scoutSyncModalidadeFromGk() {
  const gkId = document.getElementById('scout-goleira')?.value;
  const g = gkId && DB.goleiras.find(x => x.id === gkId);
  scoutApplyModalidade(g && g.modalidade);
}
function atualizarNotaPreview() {
  const fields = ['dad','dae','dbd','dbe','dc','d1x1','esq','gda','gfa','gpe','gfl','tchmed','tc1x1','tchala','tchst','dpc','dpe','dmc','dme','int','pose','posd','sai'];
  const s = {};
  fields.forEach(f => { s[f] = document.getElementById('s-'+f)?.value || 0; });
  const notaManual = document.getElementById('s-nota')?.value;
  if (notaManual && !isNaN(parseFloat(notaManual))) { s.nota = notaManual; }
  const nota = calcPerformance(s);
  const badge = document.getElementById('nota-preview-badge');
  const lbl   = document.getElementById('nota-preview-label');
  const tipo  = document.getElementById('nota-preview-tipo');
  if (!badge) return;
  if (nota === null) {
    badge.textContent = '—'; lbl.textContent = 'Insira dados para calcular'; tipo.textContent = '';
    badge.style.color = 'var(--muted)';
    return;
  }
  const { label, cls } = classifyPerf(nota);
  badge.textContent = nota;
  lbl.textContent = label;
  tipo.textContent = notaManual ? 'nota manual' : 'calculada automaticamente';
  const colors = { 'badge-elite': '#60A5FA', 'badge-excelente': '#34D399', 'badge-boa': '#FCD34D', 'badge-regular': '#FCA5A5', 'badge-dev': '#94A3B8' };
  badge.style.color = colors[cls] || 'var(--primary)';
}

function salvarScout() {
  const goalkeeperId = document.getElementById('scout-goleira').value;
  if (!goalkeeperId) { toast('Selecione o(a) goleiro(a)', 'error'); return; }
  const scouts = DB.scouts;
  const fields = ['dad','dae','dbd','dbe','dc','d1x1','esq','gda','gfa','gpe','gfl','tchmed','tc1x1','tchala','tchst','dpc','dpe','dmc','dme','int','pose','posd','sai','nota'];
  const obj = { id: editingId.scout || uid(), goalkeeperId,
    partidaId: document.getElementById('scout-partida').value };
  fields.forEach(f => { obj[f] = document.getElementById('s-'+f)?.value || 0; });
  // A nota do campo é uma sobreposição MANUAL. Se o usuário não digitou nada,
  // preenchemos com a nota calculada, mas marcamos que NÃO é manual — assim,
  // ao editar, o cálculo volta a se atualizar quando as defesas/gols mudam.
  const _notaManual = !!parseFloat(obj.nota);
  obj.notaManual = _notaManual;
  if (!_notaManual) {
    const autoNota = calcPerformanceAuto(obj);
    if (autoNota !== null) obj.nota = autoNota;
  }
  if (editingId.scout) {
    const idx = scouts.findIndex(s => s.id === editingId.scout);
    if (idx !== -1) scouts[idx] = { ...scouts[idx], ...obj };
  } else {
    scouts.push(obj);
  }
  DB.saveScouts(scouts);
  cloudSet('scouts', editingId.scout ? scouts.find(s=>s.id===editingId.scout) : obj);
  closeModal('modal-scout');
  renderScouts();
  toast('Scout salvo!', 'success');
  if (loadPreferences().notifScouts) {
    const gkN = DB.goleiras.find(g=>g.id===document.getElementById('scout-goleira').value)?.nome || 'Goleiro(a)';
    _sendNotif('Scout registrado', `Scout de ${gkN} salvo com sucesso`, 'scout');
  }
}

function editarScout(id) {
  const s = DB.scouts.find(x => x.id === id);
  if (!s) return;
  editingId.scout = id;
  document.getElementById('modal-scout-title').textContent = 'Editar Scout';
  document.getElementById('scout-goleira').value = s.goalkeeperId || '';
  document.getElementById('scout-partida').value = s.partidaId || '';
  const fields = ['dad','dae','dbd','dbe','dc','d1x1','esq','gda','gfa','gpe','gfl','tchmed','tc1x1','tchala','tchst','dpc','dpe','dmc','dme','int','pose','posd','sai'];
  fields.forEach(f => { const el = document.getElementById('s-'+f); if(el) el.value = s[f] || 0; });
  // A nota só volta ao campo (sobreposição manual) se foi realmente digitada à mão.
  // Notas calculadas automaticamente ficam em branco para recalcular ao salvar.
  const notaEl = document.getElementById('s-nota');
  if (notaEl) notaEl.value = (s.notaManual === false) ? '' : (s.nota || '');
  openModal('modal-scout');
  atualizarNotaPreview();
}

function excluirScout(id) {
  if (!confirm('Excluir este scout?')) return;
  logAudit('Scouts', 'Excluiu um scout');
  DB.saveScouts(DB.scouts.filter(s => s.id !== id));
  cloudDelete('scouts', id);
  renderScouts();
  toast('Scout excluído.', 'info');
}

// Merge scout records with the same goalkeeper + game into one combined entry.
// Numeric stat fields are summed; manual nota is averaged when present.
function _mergeScouts(scouts) {
  const _STAT_FIELDS = ['dad','dae','dbd','dbe','dc','d1x1','esq','gda','gfa','gpe','gfl','int','sai','dpc','dpe','dmc','dme','pose','posd'];
  const map = new Map();
  for (const s of scouts) {
    const key = `${s.goalkeeperId}__${s.partidaId}`;
    if (!map.has(key)) {
      map.set(key, { ...s });
    } else {
      const m = map.get(key);
      for (const f of _STAT_FIELDS) m[f] = (+m[f]||0) + (+s[f]||0);
      // average manual notas when both have one
      if (m.nota && s.nota) m.nota = ((parseFloat(m.nota)||0) + (parseFloat(s.nota)||0)) / 2;
    }
  }
  return [...map.values()];
}

function renderScouts() {
  const goleiras = DB.goleiras;
  const partidas = DB.partidas;
  const scouts = _mergeScouts(DB.scouts);
  const tbody = document.getElementById('tbody-scouts');
  if (!scouts.length) {
    tbody.innerHTML = `<tr><td colspan="11"><div class="empty-state"><p>Nenhum scout registrado.</p></div></td></tr>`;
    return;
  }
  if (_pgScoutsKey !== scouts.length) { _pgScoutsKey = scouts.length; _pgScouts = _PG_STEP; }
  const visiveis = scouts.slice(0, _pgScouts);
  // Índices montados uma vez, no lugar de varrer as listas a cada linha.
  const gkById = new Map(goleiras.map(g => [g.id, g]));
  const ptById = new Map(partidas.map(p => [p.id, p]));
  tbody.innerHTML = visiveis.map(s => {
    const gk = gkById.get(s.goalkeeperId);
    const pt = ptById.get(s.partidaId);
    const totalDef = (+s.dad||0)+(+s.dae||0)+(+s.dbd||0)+(+s.dbe||0)+(+s.dc||0);
    const totalGols = (+s.gda||0)+(+s.gfa||0)+(+s.gpe||0)+(+s.gfl||0);
    const totalDist = (+s.dpc||0)+(+s.dpe||0)+(+s.dmc||0)+(+s.dme||0);
    const pos = (+s.pose||0)+(+s.posd||0);
    const nota = calcPerformance(s);
    const { label, cls } = classifyPerf(nota);
    const isManual = (s.notaManual !== undefined) ? s.notaManual : (s.nota && !isNaN(parseFloat(s.nota)));
    const notaHtml = nota !== null
      ? `<span class="badge ${cls}" title="${isManual ? 'Nota manual' : 'Calculada automaticamente'}">${nota} <small>${label}</small></span>`
      : '<span style="color:var(--muted)">—</span>';
    return `<tr>
      <td data-label="Goleiro(a)"><strong>${gk ? _esc(gk.nome) : '—'}</strong></td>
      <td data-label="Partida">${pt ? `${_esc(pt.adversario)}${pt.data?' ('+formatDate(pt.data)+')':''}` : '—'}</td>
      <td data-label="Def. Altas">${totalDef}</td>
      <td data-label="Def. Baixas">${(+s.dbd||0)+(+s.dbe||0)}</td>
      <td data-label="Def. Central">${s.dc || 0}</td>
      <td data-label="Gols Sofr.">${totalGols}</td>
      <td data-label="Interceptações">${s.int || 0}</td>
      <td data-label="Distribuições">${totalDist}</td>
      <td data-label="Posicionamento">${pos}</td>
      <td data-label="Nota">${notaHtml}</td>
      <td data-label="Ações">
        <div class="td-actions">
          <button class="btn btn-ghost btn-sm" onclick="editarScout('${s.id}')">Editar</button>
          <button class="btn btn-danger btn-sm" onclick="excluirScout('${s.id}')">Excluir</button>
        </div>
      </td>
    </tr>`;
  }).join('') + _pgRodape(visiveis.length, scouts.length, 11, 'maisScouts');
}

// ═══════════════════════════════════════════════════════════
// PERFORMANCE
// ═══════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════
// COMPARAÇÃO DIRETA ENTRE DUAS GOLEIRAS (head-to-head)
// Reaproveita as métricas já calculadas; nenhuma conta nova.
// ═══════════════════════════════════════════════════════════
function _h2hStats(gkId) {
  const gk = DB.goleiras.find(g => g.id === gkId);
  if (!gk) return null;
  const sc = _mergeScouts(DB.scouts.filter(s => s.goalkeeperId === gkId));
  const sum = k => sc.reduce((acc, s) => acc + (+s[k] || 0), 0);
  const def = sum('dad')+sum('dae')+sum('dbd')+sum('dbe')+sum('dc')+sum('d1x1')+sum('esq');
  const gols = sum('gda')+sum('gfa')+sum('gpe')+sum('gfl');
  const distC = sum('dpc')+sum('dmc'), distT = distC + sum('dpe') + sum('dme');
  const safe = (fn, d) => { try { return fn(); } catch(e) { return d; } };
  const rating = safe(() => computeGKRating(gkId, false), { score:null });
  const gsaa = safe(() => computeGSAAFromScouts(gkId), { shots:0 });
  const jogos = [...new Set(sc.map(s => s.partidaId).filter(Boolean))].length || sc.length;
  return {
    gk, jogos,
    nota: avgPerformance(gkId),
    rating: rating.score,
    taxaDef: (def + gols) ? Math.round(def / (def + gols) * 100) : null,
    def, gols,
    dist: distT ? Math.round(distC / distT * 100) : null,
    gsaa: gsaa.shots ? gsaa.gsaa : null,
    umXum: sum('d1x1'),
    cmd: sum('int') + sum('sai'),
  };
}
function _h2hFill() {
  const gks = DB.goleiras;
  const a = document.getElementById('h2h-a'), b = document.getElementById('h2h-b');
  if (!a || !b) return;
  const opts = gks.map(g => '<option value="' + g.id + '">' + _esc(g.nome) + '</option>').join('');
  const keepA = a.value, keepB = b.value;
  a.innerHTML = opts; b.innerHTML = opts;
  a.value = keepA && gks.some(g => g.id === keepA) ? keepA : (gks[0] ? gks[0].id : '');
  b.value = keepB && gks.some(g => g.id === keepB) ? keepB : (gks[1] ? gks[1].id : (gks[0] ? gks[0].id : ''));
}
function renderH2H() {
  const card = document.getElementById('h2h-card');
  const box = document.getElementById('h2h-body');
  if (!card || !box) return;
  if (DB.goleiras.length < 2) { card.style.display = 'none'; return; }
  card.style.display = '';
  _h2hFill();
  const A = _h2hStats(document.getElementById('h2h-a').value);
  const B = _h2hStats(document.getElementById('h2h-b').value);
  if (!A || !B) { box.innerHTML = ''; return; }
  if (A.gk.id === B.gk.id) {
    box.innerHTML = '<div class="empty-state"><p>Selecione duas goleiras diferentes.</p></div>';
    return;
  }

  // maior é melhor em tudo, menos em gols sofridos
  const METRICAS = [
    { k:'nota',    lbl:'Nota média',        fmt:v=>v!=null?v.toFixed(1):'—', melhor:'maior' },
    { k:'rating',  lbl:'GK Rating',         fmt:v=>v!=null?v:'—',            melhor:'maior' },
    { k:'taxaDef', lbl:'% de defesa',       fmt:v=>v!=null?v+'%':'—',        melhor:'maior' },
    { k:'gsaa',    lbl:'Gols evitados',     fmt:v=>v!=null?(v>=0?'+':'')+v:'—', melhor:'maior' },
    { k:'dist',    lbl:'Distribuição',      fmt:v=>v!=null?v+'%':'—',        melhor:'maior' },
    { k:'def',     lbl:'Defesas',           fmt:v=>v,                        melhor:'maior' },
    { k:'gols',    lbl:'Gols sofridos',     fmt:v=>v,                        melhor:'menor' },
    { k:'umXum',   lbl:'Defesas 1×1',       fmt:v=>v,                        melhor:'maior' },
    { k:'cmd',     lbl:'Saídas + intercept.', fmt:v=>v,                      melhor:'maior' },
    { k:'jogos',   lbl:'Partidas com scout', fmt:v=>v,                       melhor:'neutro' },
  ];

  let venceA = 0, venceB = 0;
  const linhas = METRICAS.map(m => {
    const va = A[m.k], vb = B[m.k];
    let lead = null;
    if (m.melhor !== 'neutro' && va != null && vb != null && va !== vb) {
      lead = (m.melhor === 'maior' ? (va > vb) : (va < vb)) ? 'a' : 'b';
      if (lead === 'a') venceA++; else venceB++;
    }
    // barra proporcional ao maior valor absoluto do par
    const max = Math.max(Math.abs(+va || 0), Math.abs(+vb || 0)) || 1;
    const pa = Math.round(Math.abs(+va || 0) / max * 100);
    const pb = Math.round(Math.abs(+vb || 0) / max * 100);
    const cor = l => l ? 'var(--success)' : 'var(--border-h)';
    return '<div style="display:grid;grid-template-columns:1fr auto 1fr;gap:10px;align-items:center;padding:7px 0;border-top:1px solid var(--border);">' +
        '<div style="text-align:right;">' +
          '<div style="font-size:13px;font-weight:' + (lead==='a'?'800':'600') + ';color:' + (lead==='a'?'var(--success)':'var(--text)') + ';font-variant-numeric:tabular-nums;">' + m.fmt(va) + '</div>' +
          '<div style="height:4px;border-radius:3px;background:var(--bg);margin-top:4px;overflow:hidden;display:flex;justify-content:flex-end;">' +
            '<div style="height:100%;width:' + pa + '%;background:' + cor(lead==='a') + ';"></div></div>' +
        '</div>' +
        '<div style="font-size:11px;color:var(--muted);white-space:nowrap;min-width:108px;text-align:center;">' + m.lbl + '</div>' +
        '<div>' +
          '<div style="font-size:13px;font-weight:' + (lead==='b'?'800':'600') + ';color:' + (lead==='b'?'var(--success)':'var(--text)') + ';font-variant-numeric:tabular-nums;">' + m.fmt(vb) + '</div>' +
          '<div style="height:4px;border-radius:3px;background:var(--bg);margin-top:4px;overflow:hidden;">' +
            '<div style="height:100%;width:' + pb + '%;background:' + cor(lead==='b') + ';"></div></div>' +
        '</div>' +
      '</div>';
  }).join('');

  const chip = (n, v, destaque) =>
    '<div style="flex:1;min-width:0;text-align:center;padding:10px 6px;border-radius:10px;background:' +
      (destaque ? 'rgba(16,185,129,.10)' : 'var(--card-2)') + ';border:1px solid ' + (destaque ? 'rgba(16,185,129,.35)' : 'var(--border)') + ';">' +
      '<div style="font-size:13px;font-weight:800;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + _esc(n) + '</div>' +
      '<div style="font-size:11px;color:var(--muted);margin-top:2px;">' + v + ' indicador(es) à frente</div></div>';

  box.innerHTML =
    '<div style="display:flex;gap:10px;margin-bottom:12px;">' +
      chip(A.gk.nome, venceA, venceA > venceB) +
      chip(B.gk.nome, venceB, venceB > venceA) +
    '</div>' + linhas +
    '<div style="font-size:11px;color:var(--muted);margin-top:12px;line-height:1.5;">' +
      'Verde marca quem lidera cada indicador. Em <b>gols sofridos</b>, menor é melhor. ' +
      'As barras são proporcionais ao maior valor do par — servem para comparar, não como escala absoluta.' +
    '</div>';
}

function renderPerformance() {
  try { renderH2H(); } catch (e) {}
  const goleiras = DB.goleiras;
  const listEl = document.getElementById('perf-gk-list');
  if (!goleiras.length) {
    listEl.innerHTML = `<div class="empty-state"><p>Nenhuma goleira cadastrada.</p></div>`;
    return;
  }
  listEl.innerHTML = goleiras.map(g => {
    const avg = avgPerformance(g.id);
    const { label, cls } = classifyPerf(avg);
    return `<div onclick="showPerfDetail('${g.id}')" style="cursor:pointer;padding:10px 12px;border-radius:8px;border:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;transition:background .2s;" onmouseover="this.style.background='rgba(255,255,255,.04)'" onmouseout="this.style.background=''">
      <span style="font-weight:500;font-size:13px;">${_esc(g.nome)}</span>
      ${avg !== null ? `<span class="badge ${cls}">${avg}</span>` : '<span style="color:var(--muted);font-size:12px;">sem dados</span>'}
    </div>`;
  }).join('');
}

function showPerfDetail(gkId) {
  const gk = DB.goleiras.find(g => g.id === gkId);
  if (!gk) return;
  const scouts = _mergeScouts(DB.scouts.filter(s => s.goalkeeperId === gkId));
  const el = document.getElementById('perf-detail');
  if (!scouts.length) {
    el.innerHTML = `<div class="card-title" style="margin-bottom:12px;">${_esc(gk.nome)}</div><div class="empty-state"><p>Nenhum scout registrado para este(a) goleiro(a).</p></div>`;
    return;
  }
  const totalDef = scouts.reduce((a,s) => a+(+s.dad||0)+(+s.dae||0)+(+s.dbd||0)+(+s.dbe||0)+(+s.dc||0), 0);
  const totalGols = scouts.reduce((a,s) => a+(+s.gda||0)+(+s.gfa||0)+(+s.gpe||0)+(+s.gfl||0), 0);
  const totalInt = scouts.reduce((a,s) => a+(+s.int||0), 0);
  const totalDist = scouts.reduce((a,s) => a+(+s.dpc||0)+(+s.dmc||0), 0);
  const avgNota = avgPerformance(gkId);
  const { label, cls } = classifyPerf(avgNota);
  const dims = [
    { label: 'Defesa Alta', val: Math.min(10, (scouts.reduce((a,s)=>a+(+s.dad||0)+(+s.dae||0),0)/scouts.length)) },
    { label: 'Defesa Baixa', val: Math.min(10, (scouts.reduce((a,s)=>a+(+s.dbd||0)+(+s.dbe||0),0)/scouts.length)) },
    { label: 'Defesa Central', val: Math.min(10, (scouts.reduce((a,s)=>a+(+s.dc||0),0)/scouts.length)) },
    { label: 'Interceptações', val: Math.min(10, (totalInt/scouts.length)) },
    { label: 'Distribuição', val: Math.min(10, (totalDist/scouts.length)) },
    { label: 'Esquadros', val: Math.min(10, (scouts.reduce((a,s)=>a+(+s.esq||0),0)/scouts.length)) },
  ];
  el.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">
      <div>
        <div style="font-size:16px;font-weight:700;">${_esc(gk.nome)}</div>
        <div style="color:var(--muted);font-size:12px;">${_esc(gk.equipe||'')} ${gk.categoria?'• '+_esc(gk.categoria):''}</div>
      </div>
      ${avgNota !== null ? `<span class="badge ${cls}" style="font-size:14px;padding:6px 14px;">${label} — ${avgNota}</span>` : ''}
    </div>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:16px;">
      <div style="text-align:center;"><div style="font-size:22px;font-weight:700;color:var(--primary-text);">${totalDef}</div><div style="font-size:11px;color:var(--muted);">Defesas</div></div>
      <div style="text-align:center;"><div style="font-size:22px;font-weight:700;color:var(--error);">${totalGols}</div><div style="font-size:11px;color:var(--muted);">Gols Sofridos</div></div>
      <div style="text-align:center;"><div style="font-size:22px;font-weight:700;color:var(--success);">${scouts.length}</div><div style="font-size:11px;color:var(--muted);">Partidas</div></div>
    </div>
    <div>${dims.map(d => {
      const pct = Math.min(100, (d.val / 10) * 100);
      return `<div class="perf-bar-row">
        <div class="perf-bar-label">${d.label}</div>
        <div class="perf-bar-track"><div class="perf-bar-fill" style="width:${pct}%"></div></div>
        <div class="perf-bar-val">${d.val.toFixed(1)}</div>
      </div>`;
    }).join('')}</div>
  `;
  // Evolution chart
  const labels = scouts.map((_, i) => `P${i+1}`);
  const scores = scouts.map(calcPerformance);
  renderEvolucaoChart(labels, scores);
}

function renderEvolucaoChart(labels, data) {
  if (chartEvolucao) chartEvolucao.destroy();
  chartEvolucao = new Chart(document.getElementById('chart-evolucao'), {
    type: 'line',
    data: {
      labels,
      datasets: [{ label: 'Performance', data, borderColor: '#3B82F6', backgroundColor: 'rgba(59,130,246,.1)', tension: 0.4, fill: true, pointBackgroundColor: '#3B82F6' }]
    },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } },
      scales: { x: { grid: { color: '#1E1E3A' }, ticks: { color: '#5A5A7A' } },
        y: { grid: { color: '#1E1E3A' }, ticks: { color: '#5A5A7A' }, min: 0, max: 10 } } }
  });
}

// ═══════════════════════════════════════════════════════════
// DASHBOARD
// ═══════════════════════════════════════════════════════════
/* ═══════════════════════════════════════════════════════════
   AÇÕES RÁPIDAS (FAB) — reuse existing "+ new" openers
   ═══════════════════════════════════════════════════════════ */
function toggleFab() { document.body.classList.toggle('fab-open'); }
function _closeFab() { document.body.classList.remove('fab-open'); }
function fabAction(kind) {
  _closeFab();
  const clickBtn = (sel) => { const b = document.querySelector(sel); if (b) b.click(); };
  switch (kind) {
    case 'goleira': clickBtn('[onclick="openModal(\'modal-goleira\')"]'); break;
    case 'partida': clickBtn('[onclick="openModal(\'modal-partida\')"]'); break;
    case 'scout':   clickBtn('[onclick="openModal(\'modal-scout\')"]'); break;
    case 'treino':    navigate('treinos'); setTimeout(() => { if (typeof openTpSessionForm === 'function') openTpSessionForm(); }, 80); break;
    case 'exercicio': navigate('treinos'); setTimeout(() => { if (typeof openTpExerciseForm === 'function') openTpExerciseForm(); }, 80); break;
    case 'meta':    navigate('perfil'); toast('Selecione o(a) goleiro(a) e clique em “+ Meta”.', 'info'); break;
    case 'pdf':     navigate('relatorios'); break;
  }
}
/* ── Botão de rolagem — funciona seja o scroller a janela, .main ou .content ── */
function _scroller() {
  const cands = [document.scrollingElement, document.querySelector('.main'), document.querySelector('.content')];
  for (const el of cands) { if (el && el.scrollHeight > el.clientHeight + 4) return el; }
  return document.scrollingElement || document.documentElement;
}
function scrollHelperClick() {
  const el = _scroller();
  const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 8;
  if (atBottom) el.scrollTo({ top: 0, behavior: 'smooth' });
  else el.scrollBy({ top: Math.round(el.clientHeight * 0.85), behavior: 'smooth' });
}
function _updateScrollHelper() {
  const btn = document.getElementById('scroll-helper');
  if (!btn) return;
  btn.style.display = 'flex'; // sempre visível (independe da escala/tamanho da tela)
  const el = _scroller();
  const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 8;
  const icon = document.getElementById('scroll-helper-icon');
  if (icon) icon.style.transform = atBottom ? 'rotate(180deg)' : '';
  btn.title = atBottom ? 'Voltar ao topo' : 'Rolar para baixo';
}
// Botão de rolagem do MENU lateral (alcança as opções de baixo)
function _menuNav() { return document.querySelector('.sidebar-nav'); }
function menuScroll() {
  const el = _menuNav(); if (!el) return;
  const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 6;
  if (atBottom) el.scrollTo({ top: 0, behavior: 'smooth' });
  else el.scrollBy({ top: Math.round(el.clientHeight * 0.7), behavior: 'smooth' });
}
function _updateMenuScroll() {
  const btn = document.getElementById('menu-scroll'); const el = _menuNav();
  if (!btn || !el) return;
  const scrollable = el.scrollHeight > el.clientHeight + 4;
  btn.style.display = scrollable ? 'flex' : 'none';
  if (!scrollable) return;
  const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 6;
  const icon = document.getElementById('menu-scroll-icon');
  if (icon) icon.style.transform = atBottom ? 'rotate(180deg)' : '';
}
function _updateScrollUI() { _updateScrollHelper(); _updateMenuScroll(); }
document.addEventListener('scroll', _updateScrollUI, true);
window.addEventListener('resize', _updateScrollUI);

document.addEventListener('keydown', (e) => { if (e.key === 'Escape') _closeFab(); });
document.addEventListener('click', (e) => {
  if (!document.body.classList.contains('fab-open')) return;
  const fab = document.getElementById('fab-btn'), menu = document.getElementById('fab-menu');
  if (fab && menu && !fab.contains(e.target) && !menu.contains(e.target)) _closeFab();
}, true);

/* ═══════════════════════════════════════════════════════════
   CENTRAL DE INTELIGÊNCIA — cross-module insight engine
   Reads existing data (goleiras + partidas + scouts) and derives
   automatic insights. Pure/derived — no writes, no new endpoints.
   ═══════════════════════════════════════════════════════════ */

// Chronological per-goalkeeper match line: [{ id, date, nota, gc }]
function _gkMatchTimeline(gkId, partidas, scouts) {
  const byMatch = {};
  scouts.filter(s => s.goalkeeperId === gkId && s.partidaId).forEach(s => {
    (byMatch[s.partidaId] = byMatch[s.partidaId] || []).push(s);
  });
  const rows = Object.keys(byMatch).map(pid => {
    const merged = (typeof _mergeScouts === 'function') ? (_mergeScouts(byMatch[pid])[0] || byMatch[pid][0]) : byMatch[pid][0];
    const p = partidas.find(x => x.id === pid);
    const gc = ['gda', 'gfa', 'gpe', 'gfl'].reduce((a, k) => a + (+merged[k] || 0), 0);
    return { id: pid, date: (p && p.data) || '', nota: (typeof calcPerformance === 'function' ? calcPerformance(merged) : null), gc };
  });
  return rows.filter(r => r.nota != null).sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

// Returns insight objects for one goalkeeper (most relevant first).
// Devolve o markup de um ícone do sprite. Usado onde um emoji era colocado
// como ícone de interface: mantém a linguagem de traço do resto do app, em
// vez de um emoji que muda de desenho a cada aparelho.
function _ico(id) { return '<svg class=ic><use href="#' + id + '"></use></svg>'; }

function gkIntelligence(gkId, partidas, scouts) {
  const line = _gkMatchTimeline(gkId, partidas, scouts);
  const out = [];
  const avg = (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
  const notas = line.map(r => r.nota);

  // Trend: recent half vs first half
  if (line.length >= 4) {
    const half = Math.ceil(line.length / 2);
    const delta = +(avg(notas.slice(-half)) - avg(notas.slice(0, half))).toFixed(1);
    if (delta >= 0.5) out.push({ icon: _ico('i-trend-up'), level: 'good', title: 'Em evolução', text: `Média subiu ${delta > 0 ? '+' : ''}${delta} pts nas partidas recentes.` });
    else if (delta <= -0.5) out.push({ icon: _ico('i-trend-down'), level: 'warn', title: 'Queda de rendimento', text: `Média caiu ${delta} pts. Vale acompanhamento.` });
  }

  // Recent slump: last 3 vs previous 3
  if (line.length >= 6) {
    const d = +(avg(notas.slice(-3)) - avg(notas.slice(-6, -3))).toFixed(1);
    if (d <= -1) out.push({ icon: _ico('i-warning'), level: 'warn', title: 'Alerta de forma', text: `Queda de ${d} pts nos últimos 3 jogos.` });
  }

  // Best streak of strong games (nota >= 7)
  let best = 0, cur = 0;
  notas.forEach(n => { if (n >= 7) { cur++; best = Math.max(best, cur); } else cur = 0; });
  if (best >= 3) out.push({ icon: _ico('i-fire'), level: 'good', title: 'Boa sequência', text: `${best} jogos seguidos com nota ≥ 7.` });

  // Trailing clean-sheet streak
  let cs = 0;
  for (let i = line.length - 1; i >= 0; i--) { if (line[i].gc === 0) cs++; else break; }
  if (cs >= 2) out.push({ icon: _ico('i-lock'), level: 'good', title: 'Sem sofrer gols', text: `${cs} jogos seguidos sem levar gol.` });

  // Peak of the season
  if (notas.length) {
    const peak = Math.max(...notas);
    if (peak >= 8.5) out.push({ icon: _ico('i-star'), level: 'good', title: 'Pico da temporada', text: `Melhor nota registrada: ${peak}.` });
  }

  // Too few games → follow-up
  if (line.length > 0 && line.length < 2) out.push({ icon: _ico('i-magnifying-glass'), level: 'info', title: 'Poucos dados', text: 'Apenas 1 partida analisada. Registre mais scouts.' });

  return out.map(o => ({ ...o, gkId }));
}

let _perfilGkId = null;
function renderPerfilPID(gkId) {
  const card = document.getElementById('perfil-pid-card');
  const el = document.getElementById('perfil-pid');
  if (!card || !el) return;
  const objs = DB.pid.filter(o => o.gkId === gkId);
  if (!objs.length) { card.style.display = 'none'; return; }
  card.style.display = 'block';
  const done = objs.filter(o => o.status === 'concluido').length;
  const prog = Math.round(objs.reduce((s, o) => s + (o.progresso || 0), 0) / objs.length);
  const active = objs.filter(o => o.status !== 'concluido').slice(0, 4);
  el.innerHTML = `
    <div style="display:flex;gap:20px;margin-bottom:12px;font-size:13px;">
      <div><b style="font-size:20px;">${objs.length}</b> <span style="color:var(--muted);">objetivos</span></div>
      <div><b style="font-size:20px;color:var(--success);">${done}</b> <span style="color:var(--muted);">concluídos</span></div>
      <div><b style="font-size:20px;color:var(--primary-text);">${prog}%</b> <span style="color:var(--muted);">progresso</span></div>
    </div>
    ${active.map(o => `<div style="margin-bottom:8px;">
      <div style="display:flex;justify-content:space-between;font-size:12px;"><span>${_esc(o.descricao)}</span><span style="color:var(--muted);">${o.progresso || 0}%</span></div>
      <div style="height:5px;background:rgba(255,255,255,.08);border-radius:3px;margin-top:3px;overflow:hidden;"><div style="height:100%;width:${o.progresso || 0}%;background:var(--primary);"></div></div>
    </div>`).join('')}`;
}

function renderPerfilTimeline(gkId) {
  const card = document.getElementById('perfil-timeline-card');
  const el = document.getElementById('perfil-timeline');
  if (!card || !el) return;
  const line = _gkMatchTimeline(gkId, DB.partidas, DB.scouts);
  const events = [];
  const matchLabel = (r) => { const p = DB.partidas.find(x => x.id === r.id); return p ? ('vs ' + (p.adversario || '—')) : ''; };
  if (line.length) {
    const first = line[0];
    events.push({ date: first.date, icon: '🎬', title: 'Primeira partida analisada', detail: `${matchLabel(first)} · nota ${first.nota}` });
    const cs = line.find(r => r.gc === 0);
    if (cs) events.push({ date: cs.date, icon: '🔒', title: 'Primeiro jogo sem sofrer gol', detail: matchLabel(cs) });
    const peak = line.reduce((m, r) => (r.nota > m.nota ? r : m), line[0]);
    events.push({ date: peak.date, icon: '⭐', title: 'Maior nota da temporada', detail: `${matchLabel(peak)} · nota ${peak.nota}` });
    const last = line[line.length - 1];
    if (last.id !== first.id) events.push({ date: last.date, icon: '📍', title: 'Última partida', detail: `${matchLabel(last)} · nota ${last.nota}` });
  }
  if (!events.length) { card.style.display = 'none'; return; }
  events.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  card.style.display = 'block';
  el.innerHTML = events.map(ev => `
    <div class="tl-item">
      <span class="tl-dot"></span>
      <div style="display:flex;align-items:center;gap:8px;"><span>${ev.icon}</span><span style="font-weight:700;font-size:13px;">${_esc(ev.title)}</span>
        <span style="margin-left:auto;font-size:11px;color:var(--muted);">${ev.date ? formatDate(ev.date) : '—'}</span></div>
      <div style="font-size:12px;color:var(--muted);margin-top:2px;">${_esc(ev.detail)}</div>
    </div>`).join('');
}

/* ── Análise por IA (Gemini via backend) ───────────────────── */
// Mostra a última análise salva (se houver) ao abrir o perfil
function renderPerfilIA(gkId) {
  const body = document.getElementById('perfil-ia-body');
  if (!body) return;
  const last = _latestAIAnalysis(gkId, ['perfil', 'partida']);
  if (last && last.analysis) {
    _aiRenderResult(last.analysis, body, 'Nota geral da IA', { gkId, savedAt: formatDate(new Date(last.ts).toISOString().slice(0, 10)) });
  } else {
    body.innerHTML = '<div style="color:var(--muted);font-size:13px;">Clique em "Gerar análise" para uma avaliação técnica automática deste(a) goleiro(a) com base em todos os dados registrados.</div>';
  }
}
async function _aiPost(context) {
  try { const r = await api.post('/ai-analysis/insights', { context }); const d = r && (r.data !== undefined ? r.data : r); return (d && d.analysis) || null; }
  catch (e) { return null; }
}
// Skeleton (shimmer) enquanto a IA gera a resposta — dá sensação de progresso
// no lugar de um texto estático "Analisando…". `label` é a linha de status.
function _aiSkeleton(label) {
  return '<div class="ai-skel">'
    + '<div class="ai-skel-status">' + (label || '<svg class=ic><use href=#i-robot></use></svg> Analisando com IA…') + '</div>'
    + '<div class="skeleton ai-skel-score"></div>'
    + '<div class="skeleton skeleton-line" style="width:92%"></div>'
    + '<div class="skeleton skeleton-line" style="width:78%"></div>'
    + '<div class="skeleton skeleton-line" style="width:85%"></div>'
    + '<div class="skeleton skeleton-line" style="width:60%"></div>'
    + '</div>';
}
// Linhas de skeleton genéricas para listas que buscam dados da nuvem.
function _skelLines(n, widths) {
  n = n || 3;
  let h = '';
  for (let i = 0; i < n; i++) {
    const w = (widths && widths[i]) || (70 + (i % 3) * 10) + '%';
    h += '<div class="skeleton skeleton-line" style="width:' + w + '"></div>';
  }
  return h;
}
function _aiRenderResult(a, bodyEl, scoreLabel, opts) {
  opts = opts || {};
  // Tolera resposta em texto puro (versões antigas do worker): embrulha num objeto.
  if (typeof a === 'string') a = { attentionPoints: [a], strengths: [], trainingSuggestions: [] };
  a = a || {};
  const gkId = opts.gkId;
  const list = (arr) => (arr && arr.length) ? arr.map(x => `<li style="margin-bottom:4px;">${_esc(x)}</li>`).join('') : '<li style="color:var(--muted);">—</li>';
  const sec = (icon, title, arr, color) => `<div style="margin-bottom:12px;"><div style="font-weight:700;font-size:13px;color:${color};margin-bottom:4px;">${icon} ${title}</div><ul style="margin:0 0 0 18px;font-size:13px;line-height:1.5;">${list(arr)}</ul></div>`;
  // Sugestões de treino com botão "+ PID" quando há uma goleira associada
  let trainHtml;
  if (gkId && a.trainingSuggestions && a.trainingSuggestions.length) {
    _AI_SUGG_CACHE = a.trainingSuggestions.slice();
    trainHtml = `<div style="margin-bottom:12px;"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
        <div style="font-weight:700;font-size:13px;"><svg class=ic><use href=#i-barbell></use></svg> Sugestões de treino</div>
        <button class="btn btn-secondary btn-sm" onclick="pidFromAI('${_esc(gkId)}')"><svg class=ic><use href=#i-plus></use></svg> Adicionar todas ao PID</button></div>
      <div>${a.trainingSuggestions.map((x, i) => `<div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;padding:4px 0;border-bottom:1px solid var(--border);font-size:13px;">
        <span>${_esc(x)}</span><button class="btn btn-ghost btn-sm" style="flex-shrink:0;padding:2px 8px;" onclick="pidFromAIOne('${_esc(gkId)}',${i})">+ PID</button></div>`).join('')}</div></div>`;
  } else {
    trainHtml = sec('🏋️', 'Sugestões de treino', a.trainingSuggestions, 'var(--text)');
  }
  bodyEl.innerHTML = `
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:14px;">
      <div style="font-size:12px;color:var(--muted);">${scoreLabel || 'Nota geral da IA'}</div>
      ${_iaNotaHTML(a.overallScore)}
    </div>
    ${sec('💪', 'Pontos fortes', a.strengths, 'var(--success)')}
    ${sec('🎯', 'Pontos de atenção', a.attentionPoints, 'var(--warning)')}
    ${(a.evolutionNotes && a.evolutionNotes.length) ? sec('📈', 'Evolução', a.evolutionNotes, 'var(--primary)') : ''}
    ${trainHtml}
    <div style="font-size:11px;color:var(--muted);margin-top:8px;border-top:1px solid var(--border);padding-top:8px;">${opts.savedAt ? 'Gerado em ' + opts.savedAt + ' · ' : ''}IA (Gemini). Use como apoio à decisão técnica.</div>`;
}
/* A nota da IA é OPINIÃO do modelo, não medida — mas tem de chegar na
   escala que a tela promete. Chegou "81" numa tela que escreve "/10", e
   o app imprimiu "81/10": o prompt pedia um número sem dizer a escala e
   o IGD (que vai até 100) estava no contexto logo ao lado, então o
   modelo copiou aquela escala.

   O conserto de raiz está no prompt do worker, mas o app não pode
   depender disso: o worker é publicado à mão e pode estar numa versão
   antiga a qualquer momento. Então a tela confere o que recebe.

   0 a 10 passa. Entre 10 e 100 é claramente a escala do IGD e vira
   nota sobre 10 (81 → 8,1). Qualquer outra coisa não é nota e não
   vira número nenhum: melhor um traço do que um número inventado. */
function _iaNota(v) {
  // Number(null) é 0, e Number('') também. Sem esta linha, "a IA não
  // mandou nota" virava "0,0/10" na tela — um zero inventado, que é
  // justamente o que o app não faz em lugar nenhum.
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null;
  const n = Number(v);
  if (!isFinite(n) || n < 0) return null;
  if (n <= 10) return Math.round(n * 10) / 10;
  if (n <= 100) return Math.round(n) / 10;
  return null;
}
function _iaNotaHTML(v) {
  const n = _iaNota(v);
  if (n === null) {
    return '<div style="font-size:13px;color:var(--muted);" title="A IA não devolveu uma nota numa escala válida.">sem nota</div>';
  }
  return '<div style="font-size:22px;font-weight:800;color:' + igdColor(n * 10) + ';">'
       + String(n.toFixed(1)).replace('.', ',')
       + '<span style="font-size:13px;color:var(--muted);">/10</span></div>';
}

let _AI_SUGG_CACHE = [];
// Histórico de análises IA (local + Central de Relatórios)
function _saveAIAnalysis(scope, gkId, analysis, label) {
  try {
    const list = DB.aianalyses;
    list.unshift({ id: _uid(), ts: Date.now(), scope, gkId: gkId || null, label: label || scope, analysis });
    DB.saveAianalyses(list.slice(0, 100));
    const gk = gkId ? DB.goleiras.find(g => g.id === gkId) : null;
    logReport({ type: 'ia', title: 'Análise IA — ' + (label || scope), athlete: gk ? gk.nome : undefined, athleteId: gkId || undefined });
  } catch (e) {}
}
function _latestAIAnalysis(gkId, scopes) {
  return DB.aianalyses.find(x => x.gkId === gkId && (!scopes || scopes.includes(x.scope))) || null;
}
// PID a partir das sugestões da IA
const _PID_AREA_KEYWORDS = {
  tecnica: ['aér', 'aer', 'reflex', 'posicion', '1x1', '1 x 1', 'distribu', 'reposi', 'saída', 'saida', 'esquadro', 'defes', 'chute', 'finaliz'],
  fisica: ['agilidade', 'explos', 'resist', 'velocidad', 'força', 'forca', 'físic', 'fisic', 'condicion', 'potênc', 'potenc'],
  mental: ['comunica', 'lideran', 'confian', 'concentr', 'menta', 'psicol', 'decis'],
};
function _pidAreaFor(text) {
  const t = (text || '').toLowerCase();
  for (const area of ['fisica', 'mental', 'tecnica']) { if (_PID_AREA_KEYWORDS[area].some(k => t.includes(k))) return area; }
  return 'tecnica';
}
function _addPidObjective(gkId, text) {
  const list = DB.pid;
  list.unshift({ id: _uid(), gkId, area: _pidAreaFor(text), topic: '', descricao: text, responsavel: 'IA', prioridade: 'Média', inicio: '', prazo: '', criterio: 'Sugestão gerada por IA', status: 'andamento', progresso: 0, criadoEm: Date.now() });
  DB.savePID(list);
}
function pidFromAIOne(gkId, idx) {
  const text = _AI_SUGG_CACHE[idx];
  if (!text) return;
  _addPidObjective(gkId, text);
  const gk = DB.goleiras.find(g => g.id === gkId);
  logAudit('PID', 'Objetivo criado por IA para ' + (gk ? gk.nome : gkId));
  toast('Objetivo adicionado ao PID.', 'success');
}
function pidFromAI(gkId) {
  if (!_AI_SUGG_CACHE.length) return;
  _AI_SUGG_CACHE.forEach(t => _addPidObjective(gkId, t));
  const gk = DB.goleiras.find(g => g.id === gkId);
  logAudit('PID', _AI_SUGG_CACHE.length + ' objetivos criados por IA para ' + (gk ? gk.nome : gkId));
  toast(_AI_SUGG_CACHE.length + ' objetivos adicionados ao PID.', 'success');
  if (typeof renderPerfilPID === 'function') renderPerfilPID(gkId);
}

// Match Center — análise da partida ao vivo
// Análise local (heurística) da partida, no formato do _aiRenderResult.
// Usada como reserva quando a IA (Gemini) não está disponível.
function _mcLocalAnalysis() {
  const d = (typeof mcData !== 'undefined' && mcData) ? mcData : {};
  const s = k => +(d[k] || 0);
  const def = s('dad') + s('dae') + s('dbd') + s('dbe') + s('dc') + s('d1x1') + s('esq');
  const gol = s('gda') + s('gfa') + s('gpe') + s('gfl');
  const taxa = (def + gol) > 0 ? Math.round(def / (def + gol) * 100) : null;
  const streak = (typeof mcMaxStreak !== 'undefined') ? mcMaxStreak : 0;
  const strengths = [], attention = [], training = [];
  if (taxa != null && taxa >= 80) strengths.push('Taxa de defesa de ' + taxa + '% — excelente aproveitamento.');
  if (streak >= 4) strengths.push('Sequência de ' + streak + ' defesas consecutivas — consistência.');
  if (s('int') >= 2) strengths.push(s('int') + ' interceptações — boa leitura de jogo.');
  if (s('esq') > 0) strengths.push(s('esq') + ' esquadro(s) — reações de alto nível.');
  if (taxa != null && taxa < 65) { attention.push('Taxa de defesa de ' + taxa + '% — trabalhar posicionamento.'); training.push('Treino de posicionamento de gol com finalizações variadas.'); }
  if (s('gpe') > 0) { attention.push(s('gpe') + ' gol(is) de pênalti sofrido(s).'); training.push('Estudo de cobranças de pênalti (lateralidade do adversário).'); }
  if ((s('dme') + s('dpe')) > (s('dmc') + s('dpc'))) { attention.push('Mais distribuições erradas que certas.'); training.push('Sessão de distribuição: alvos a 10m e 15m.'); }
  training.push('Revisão em vídeo dos lances da partida com a comissão.');
  return {
    overallScore: +(((typeof mcNotaAtual !== 'undefined') ? mcNotaAtual : 7) || 7).toFixed(1),
    strengths: strengths.length ? strengths : ['Manter o nível e continuar evoluindo.'],
    attentionPoints: attention.length ? attention : ['Continuar acumulando dados para análise.'],
    evolutionNotes: [],
    trainingSuggestions: training,
  };
}

async function mcAnaliseIA() {
  const wrap = document.getElementById('mc-ai-wrap');
  const bodyEl = document.getElementById('mc-ai-body');
  const btn = document.getElementById('mc-ai-btn');
  if (!wrap || !bodyEl) return;
  wrap.style.display = 'block';
  bodyEl.innerHTML = _aiSkeleton('<svg class=ic><use href=#i-robot></use></svg> Analisando a partida com IA…');
  if (btn) { btn.disabled = true; btn.classList.add('is-loading'); }
  const p = (typeof mcPendingPId !== 'undefined' && mcPendingPId) ? DB.partidas.find(x => x.id === mcPendingPId) : null;
  const gk = p ? DB.goleiras.find(g => g.id === p.goalkeeperId) : null;
  const ctx = {
    contexto: 'analise_de_partida_de_futsal',
    naipe: (gk && gk.naipe) || 'feminino',
    adversario: p ? p.adversario : undefined,
    placar: { nos: mcPlacar.nos, adversario: mcPlacar.adv },
    notaAoVivoFinal: mcNotaAtual, maiorNota: mcMaxNota, menorNota: mcMinNota,
    maiorSequenciaSemSofrerGol_segundos: mcMaxSemGolSec,
    scoutDaPartida: mcData,
  };
  const a = await _aiPost(ctx);
  if (btn) { btn.disabled = false; btn.classList.remove('is-loading'); }
  if (!a) {
    // Sem IA no momento → mostra uma análise local (heurística) da partida.
    const local = _mcLocalAnalysis();
    bodyEl.innerHTML = '<div style="font-size:12px;color:var(--warning);margin-bottom:10px;"><svg class=ic><use href=#i-warning></use></svg> IA (Gemini) indisponível agora — mostrando análise automática local da partida:</div>';
    const box = document.createElement('div'); bodyEl.appendChild(box);
    _aiRenderResult(local, box, 'Nota da partida (local)', {});
    return;
  }
  if (gk) _saveAIAnalysis('partida', gk.id, a, (gk.nome || '') + (p ? ' vs ' + p.adversario : ''));
  _aiRenderResult(a, bodyEl, 'Nota da partida (IA)', { gkId: gk ? gk.id : null });
  try { logAudit('IA', 'Gerou análise IA da partida' + (p ? ' vs ' + p.adversario : '')); } catch (e) {}
}

// Treinos — sugestão de próximo treino
async function tpAnaliseIA() {
  const wrap = document.getElementById('tp-ai-wrap');
  const bodyEl = document.getElementById('tp-ai-body');
  const btn = document.getElementById('tp-ai-btn');
  if (!wrap || !bodyEl) return;
  wrap.style.display = 'block';
  bodyEl.innerHTML = _aiSkeleton('<svg class=ic><use href=#i-robot></use></svg> Gerando sugestão de treino com IA…');
  if (btn) { btn.disabled = true; btn.classList.add('is-loading'); }
  const dash = _tpDashCache || {};
  // fraquezas agregadas do elenco (dimensões IGD mais baixas)
  const dimSums = {}, dimN = {};
  DB.goleiras.forEach(g => { const d = computeIGD(g.id).dims; Object.keys(d).forEach(k => { if (d[k] != null) { dimSums[k] = (dimSums[k] || 0) + d[k]; dimN[k] = (dimN[k] || 0) + 1; } }); });
  const mediasDim = {}; Object.keys(dimSums).forEach(k => mediasDim[k] = Math.round(dimSums[k] / dimN[k]));
  const ctx = {
    contexto: 'planejamento_do_proximo_treino_de_futsal',
    objetivo: 'Sugerir o foco e exercícios do próximo treino com base nos indicadores da equipe.',
    totalSessoes: dash.totalSessions, presencaMediaPct: dash.attendanceRate,
    avaliacaoMedia: dash.avgEvaluation, pseMedia: dash.avgRpe, cargaSemanal: dash.weeklyWorkload,
    mediasPorDimensaoIGD: mediasDim, atletas: DB.goleiras.length,
  };
  const a = await _aiPost(ctx);
  if (btn) { btn.disabled = false; btn.classList.remove('is-loading'); }
  if (!a) { bodyEl.innerHTML = '<div style="color:var(--warning);font-size:13px;"><svg class=ic><use href=#i-warning></use></svg> IA (Gemini) indisponível no momento. Tente novamente em instantes.</div>'; return; }
  _saveAIAnalysis('treino', null, a, 'Equipe');
  _aiRenderResult(a, bodyEl, 'Prontidão da equipe (IA)');
  try { logAudit('IA', 'Gerou sugestão de treino por IA'); } catch (e) {}
}

function _gkAIContext(gkId) {
  const g = DB.goleiras.find(x => x.id === gkId) || {};
  const scouts = _mergeScouts(DB.scouts.filter(s => s.goalkeeperId === gkId));
  const sum = (k) => scouts.reduce((a, s) => a + (+s[k] || 0), 0);
  const def = sum('dad') + sum('dae') + sum('dbd') + sum('dbe') + sum('dc') + sum('d1x1') + sum('esq');
  const gols = sum('gda') + sum('gfa') + sum('gpe') + sum('gfl');
  const distC = sum('dpc') + sum('dmc'), distT = distC + sum('dpe') + sum('dme');
  const igd = computeIGD(gkId);
  const line = _gkMatchTimeline(gkId, DB.partidas, DB.scouts);
  const ctx = {
    nome: g.nome, modalidade: g.modalidade === 'beach' ? 'beach soccer' : 'futsal', naipe: g.naipe || 'feminino', categoria: g.categoria || null, equipe: g.equipe || null,
    idade: (typeof calcIdade === 'function') ? calcIdade(g.nasc) : null,
    partidasAnalisadas: scouts.length,
    igd: igd.score, dimensoesIGD: igd.dims,
    performanceMedia: avgPerformance(gkId),
    taxaDefesaPct: (def + gols) ? +(def / (def + gols) * 100).toFixed(1) : null,
    precisaoDistribuicaoPct: distT ? +(distC / distT * 100).toFixed(1) : null,
    totalDefesas: def, golsSofridos: gols, interceptacoes: sum('int'), saidasDoGol: sum('sai'),
    ultimasNotas: line.slice(-6).map(r => r.nota),
    // Defesas por zona da baliza (onde é mais/menos exigida e onde falha)
    defesasPorZona: { altaEsq: sum('dae'), altaDir: sum('dad'), baixaEsq: sum('dbe'), baixaDir: sum('dbd'), central: sum('dc') },
    golsPorOrigem: { dentroArea: sum('gda'), foraArea: sum('gfa'), penalti: sum('gpe'), falta: sum('gfl') },
  };
  // GK Rating (forma atual 0–100) + tendência + projeção
  try {
    if (typeof computeGKRating === 'function') {
      const r = computeGKRating(gkId, false);
      if (r && r.score != null) {
        ctx.gkRating = r.score;
        ctx.nivelForma = r.tier ? r.tier.label : null;
        ctx.tendencia = r.trend ? r.trend.status : null;
        if (r.projection) ctx.projecao6Semanas = r.projection.value;
      }
    }
  } catch (e) {}
  // GSAA — gols evitados (estimado) a partir do mapa de defesas
  try {
    if (typeof computeGSAA === 'function') {
      const gs = computeGSAA(gkId);
      if (gs && gs.shots) { ctx.golsEvitados = gs.gsaa; ctx.golsEsperados = gs.xg; ctx.finalizacoesMapeadas = gs.shots; }
    }
  } catch (e) {}
  // Treino de reação (tempo em ms por modo, se houver)
  try {
    const rec = DB.reacao.filter(r => r.gkId === gkId);
    if (rec.length) ctx.tempoReacaoMs = rec.reduce((o, r) => { o[r.mode] = r.bestAvg; return o; }, {});
  } catch (e) {}
  return ctx;
}
async function gerarAnaliseIA() {
  const gkId = _perfilGkId;
  const body = document.getElementById('perfil-ia-body');
  const btn = document.getElementById('perfil-ia-btn');
  if (!gkId || !body) return;
  const ctx = _gkAIContext(gkId);
  if (!ctx.partidasAnalisadas) { body.innerHTML = '<div style="color:var(--muted);font-size:13px;">Registre ao menos um scout deste(a) goleiro(a) para gerar a análise.</div>'; return; }
  body.innerHTML = _aiSkeleton('<svg class=ic><use href=#i-robot></use></svg> Analisando com IA…');
  if (btn) { btn.disabled = true; btn.classList.add('is-loading'); }
  let res = null, errMsg = '';
  try { res = await api.post('/ai-analysis/insights', { context: ctx }); } catch (e) { res = null; errMsg = String(e && e.message || e); }
  if (btn) { btn.disabled = false; btn.classList.remove('is-loading'); }
  const data = res && (res.data !== undefined ? res.data : res);
  const a = data && data.analysis;
  if (!a) {
    // Motivo técnico (para diagnóstico) — vem do Worker ou da falha de rede.
    let diag = errMsg;
    if (!diag && data && data.error) diag = data.error + (data.detail ? ' — ' + (typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail)) : '');
    const diagHtml = diag ? `<div style="font-size:11px;color:var(--muted);margin-top:8px;">Detalhe técnico: <code>${_esc(diag).slice(0,180)}</code></div>` : '';
    // Fallback: insights locais (heurística) quando a IA não está disponível
    const local = gkIntelligence(gkId, DB.partidas, DB.scouts);
    body.innerHTML = `<div style="font-size:12px;color:var(--warning);margin-bottom:10px;"><svg class=ic><use href=#i-warning></use></svg> IA (Gemini) indisponível agora. Mostrando insights automáticos locais:</div>`
      + (local.length ? local.map(i => `<div style="font-size:13px;padding:4px 0;">${i.icon} ${_esc(i.text)}</div>`).join('') : '<div style="color:var(--muted);font-size:13px;">Sem insights suficientes.</div>')
      + diagHtml;
    return;
  }
  _saveAIAnalysis('perfil', gkId, a, ctx.nome || 'Goleiro(a)');
  _aiRenderResult(a, body, 'Nota geral da IA', { gkId });
  try { logAudit('IA', 'Gerou análise por IA de ' + (ctx.nome || gkId)); } catch (e) {}
}

function renderPerfilInsights(gkId) {
  const card = document.getElementById('perfil-insights-card');
  const el = document.getElementById('perfil-insights');
  if (!card || !el) return;
  const ins = gkIntelligence(gkId, DB.partidas, DB.scouts);
  if (!ins.length) { card.style.display = 'none'; return; }
  const colors = { good: 'var(--success)', warn: 'var(--warning)', info: 'var(--muted)' };
  card.style.display = 'block';
  el.innerHTML = ins.map(i => `
    <div style="border:1px solid var(--border);border-left:3px solid ${colors[i.level]};border-radius:var(--radius);padding:12px 14px;background:rgba(255,255,255,.02);">
      <div style="display:flex;align-items:center;gap:8px;"><span style="font-size:18px;">${i.icon}</span><div style="font-weight:700;font-size:13px;">${_esc(i.title)}</div></div>
      <div style="font-size:12px;color:var(--muted);margin-top:6px;line-height:1.4;">${_esc(i.text)}</div>
    </div>`).join('');
}

function renderDashIntelligence(goleiras, partidas, scouts) {
  const wrap = document.getElementById('dash-intelligence');
  const grid = document.getElementById('dash-intel-grid');
  const summary = document.getElementById('dash-intel-summary');
  if (!wrap || !grid) return;

  const all = [];
  let evolving = 0, alert = 0;
  goleiras.forEach(g => {
    const ins = gkIntelligence(g.id, partidas, scouts);
    if (ins.some(i => i.title === 'Em evolução')) evolving++;
    if (ins.some(i => i.level === 'warn')) alert++;
    ins.forEach(i => all.push({ ...i, gk: g }));
  });

  if (!all.length) { wrap.style.display = 'none'; return; }
  wrap.style.display = 'block';

  // Warnings first, then positives; cap to keep the panel focused.
  const rank = { warn: 0, good: 1, info: 2 };
  all.sort((a, b) => (rank[a.level] - rank[b.level]));
  const shown = all.slice(0, 9);

  if (summary) summary.textContent = `${goleiras.length} atletas · ${evolving} em evolução · ${alert} em alerta`;

  const colors = { good: 'var(--success)', warn: 'var(--warning)', info: 'var(--muted)' };
  grid.innerHTML = shown.map(i => {
    const first = (i.gk.nome || '').split(' ')[0];
    return `<div onclick="verPerfil('${_esc(i.gk.id)}')" title="Abrir perfil de ${_esc(i.gk.nome)}"
      style="cursor:pointer;border:1px solid var(--border);border-left:3px solid ${colors[i.level]};border-radius:var(--radius);padding:12px 14px;transition:border-color .18s,transform .18s;background:rgba(255,255,255,.02);"
      onmouseover="this.style.transform='translateY(-2px)';this.style.borderColor='var(--border-h)';this.style.borderLeftColor='${colors[i.level]}';"
      onmouseout="this.style.transform='';this.style.borderColor='var(--border)';this.style.borderLeftColor='${colors[i.level]}';">
      <div style="display:flex;align-items:center;gap:8px;">
        <span style="font-size:18px;">${i.icon}</span>
        <div style="font-weight:700;font-size:13px;">${_esc(i.title)}</div>
        <div style="margin-left:auto;font-size:11px;color:var(--muted);font-weight:600;">${_esc(first)}</div>
      </div>
      <div style="font-size:12px;color:var(--muted);margin-top:6px;line-height:1.4;">${_esc(i.text)}</div>
    </div>`;
  }).join('');
}

/* ═══════════════════════════════════════════════════════════
   IGD — Índice Global de Desenvolvimento (0–100)
   Composto por 6 dimensões com pesos configuráveis. Usa dados
   locais (partidas/scouts) + resumo de treino quando disponível.
   ═══════════════════════════════════════════════════════════ */
const IGD_DEFAULT_WEIGHTS = { tecnica: 25, fisica: 15, mental: 15, participacao: 15, evolucao: 15, consistencia: 15 };
const IGD_DIM_LABEL = { tecnica: 'Técnica', fisica: 'Física', mental: 'Mental', participacao: 'Participação', evolucao: 'Evolução', consistencia: 'Consistência' };
function igdWeights() {
  try { return { ...IGD_DEFAULT_WEIGHTS, ...(JSON.parse(localStorage.getItem('gkhub_igd_weights') || '{}')) }; }
  catch (e) { return { ...IGD_DEFAULT_WEIGHTS }; }
}
function _igdClamp(v) { return Math.max(0, Math.min(100, v)); }

// summary = training-plus goalkeeper summary (optional). Returns {score, dims, weights}.
function computeIGD(gkId, summary) {
  const line = _gkMatchTimeline(gkId, DB.partidas, DB.scouts);
  const notas = line.map(r => r.nota);
  const avg = (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
  const dims = {};

  // Técnica — blend of match performance + training technical evaluation
  const perf = avgPerformance(gkId);
  const tech = [];
  if (perf != null) tech.push(perf * 10);
  if (summary && summary.avgTechnical) tech.push(summary.avgTechnical * 10);
  dims.tecnica = tech.length ? +avg(tech).toFixed(0) : null;

  // Física / Mental — from training evaluations
  dims.fisica = (summary && summary.avgPhysical) ? Math.round(summary.avgPhysical * 10) : null;
  dims.mental = (summary && summary.avgMental) ? Math.round(summary.avgMental * 10) : null;

  // Participação — attendance if trained, else games played (8 = 100)
  if (summary && summary.attendanceRate != null && summary.trainings > 0) dims.participacao = Math.round(summary.attendanceRate);
  else if (line.length) dims.participacao = Math.round(Math.min(100, line.length * 12.5));
  else dims.participacao = null;

  // Evolução — recent vs first half trend
  if (line.length >= 4) {
    const half = Math.ceil(line.length / 2);
    dims.evolucao = Math.round(_igdClamp(50 + (avg(notas.slice(-half)) - avg(notas.slice(0, half))) * 12));
  } else dims.evolucao = null;

  // Consistência — inverse of nota variability
  if (notas.length >= 3) {
    const m = avg(notas), sd = Math.sqrt(avg(notas.map(n => (n - m) ** 2)));
    dims.consistencia = Math.round(_igdClamp(100 - sd * 22));
  } else dims.consistencia = null;

  const w = igdWeights();
  let sum = 0, wsum = 0;
  Object.keys(w).forEach(k => { if (dims[k] != null) { sum += dims[k] * w[k]; wsum += w[k]; } });
  return { score: wsum ? Math.round(sum / wsum) : null, dims, weights: w };
}

// Daily-deduped IGD history per goalkeeper → weekly/monthly deltas
function _igdRecord(gkId, score) {
  if (score == null) return;
  try {
    const all = JSON.parse(localStorage.getItem('gkhub_igd_history') || '{}');
    const arr = all[gkId] || [];
    const today = new Date().toISOString().slice(0, 10);
    if (!arr.length || arr[arr.length - 1].d !== today) arr.push({ d: today, s: score, t: Date.now() });
    else arr[arr.length - 1].s = score;
    all[gkId] = arr.slice(-180);
    localStorage.setItem('gkhub_igd_history', JSON.stringify(all));
  } catch (e) {}
}
function _igdDelta(gkId, days) {
  try {
    const all = JSON.parse(localStorage.getItem('gkhub_igd_history') || '{}');
    const arr = all[gkId] || [];
    if (arr.length < 2) return null;
    const cutoff = Date.now() - days * 864e5;
    const past = [...arr].reverse().find(x => x.t <= cutoff) || arr[0];
    const cur = arr[arr.length - 1];
    return past ? cur.s - past.s : null;
  } catch (e) { return null; }
}

function igdInsights(gkId, igd, summary) {
  const out = [];
  if (!igd || igd.score == null) return out;
  const dm = _igdDelta(gkId, 30), dw = _igdDelta(gkId, 7);
  if (dm != null && dm !== 0) out.push({ level: dm > 0 ? 'good' : 'warn', text: `Seu IGD ${dm > 0 ? 'subiu' : 'caiu'} ${Math.abs(dm)} ponto(s) no último mês.` });
  if (dw != null && dw > 0) out.push({ level: 'good', text: `+${dw} ponto(s) na última semana.` });
  const present = Object.keys(igd.dims).filter(k => igd.dims[k] != null);
  if (present.length) {
    const strong = present.reduce((a, b) => (igd.dims[b] > igd.dims[a] ? b : a));
    const weak = present.reduce((a, b) => (igd.dims[b] < igd.dims[a] ? b : a));
    out.push({ level: 'good', text: `Ponto forte: ${IGD_DIM_LABEL[strong]} (${igd.dims[strong]}).` });
    if (igd.dims[weak] < 60) out.push({ level: 'warn', text: `A desenvolver: ${IGD_DIM_LABEL[weak]} (${igd.dims[weak]}).` });
  }
  if (igd.dims.participacao != null && igd.dims.participacao < 70) out.push({ level: 'warn', text: `Frequência abaixo da meta reduziu o índice.` });

  // Comparação com equipe e categoria (base local, comparável)
  const me = DB.goleiras.find(g => g.id === gkId);
  const sameNaipe = (g) => !me || !me.naipe || !g.naipe || g.naipe === me.naipe; // compara like-with-like
  const scoreOf = (g) => { const s = computeIGD(g.id).score; return s == null ? null : s; };
  const teamScores = DB.goleiras.filter(g => g.equipe && me && g.equipe === me.equipe && sameNaipe(g)).map(scoreOf).filter(v => v != null);
  const catScores = DB.goleiras.filter(g => g.categoria && me && g.categoria === me.categoria && sameNaipe(g)).map(scoreOf).filter(v => v != null);
  const mean = (a) => Math.round(a.reduce((x, y) => x + y, 0) / a.length);
  if (teamScores.length >= 2) { const m = mean(teamScores); const d = igd.score - m; out.push({ level: d >= 0 ? 'good' : 'info', text: `Equipe: ${igd.score} vs média ${m} (${d >= 0 ? '+' : ''}${d}).` }); }
  if (catScores.length >= 2) { const m = mean(catScores); const d = igd.score - m; out.push({ level: d >= 0 ? 'good' : 'info', text: `Categoria: ${igd.score} vs média ${m} (${d >= 0 ? '+' : ''}${d}).` }); }
  return out;
}

function igdColor(score) {
  if (score == null) return 'var(--muted)';
  if (score >= 80) return 'var(--success)';
  if (score >= 60) return 'var(--primary)';
  if (score >= 40) return 'var(--warning)';
  return 'var(--error)';
}

// Renders the IGD card in the goalkeeper profile (summary optional).
function renderPerfilIGD(gkId, summary) {
  const card = document.getElementById('perfil-igd-card');
  const el = document.getElementById('perfil-igd');
  if (!card || !el) return;
  const igd = computeIGD(gkId, summary);
  if (igd.score == null) { card.style.display = 'none'; return; }
  _igdRecord(gkId, igd.score);
  card.style.display = 'block';
  const col = igdColor(igd.score);
  const dm = _igdDelta(gkId, 30), dw = _igdDelta(gkId, 7);
  const deltaChip = (d, lbl) => d == null ? '' : `<span style="font-size:11px;color:${d > 0 ? 'var(--success)' : d < 0 ? 'var(--error)' : 'var(--muted)'};font-weight:600;">${d > 0 ? '▲' : d < 0 ? '▼' : '='} ${Math.abs(d)} ${lbl}</span>`;
  const dims = Object.keys(IGD_DIM_LABEL).filter(k => igd.dims[k] != null);
  const bars = dims.map(k => `
    <div style="margin-bottom:8px;">
      <div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:3px;"><span style="color:var(--muted);">${IGD_DIM_LABEL[k]}</span><span style="font-weight:700;">${igd.dims[k]}</span></div>
      <div style="height:6px;background:rgba(255,255,255,.08);border-radius:4px;overflow:hidden;"><div style="height:100%;width:${igd.dims[k]}%;background:${igdColor(igd.dims[k])};border-radius:4px;transition:width .7s;"></div></div>
    </div>`).join('');
  const insights = igdInsights(gkId, igd, summary);
  el.innerHTML = `
    <div style="display:grid;grid-template-columns:auto 1fr;gap:24px;align-items:center;">
      <div style="text-align:center;">
        <div style="width:120px;height:120px;border-radius:50%;background:conic-gradient(${col} ${igd.score * 3.6}deg, rgba(255,255,255,.08) 0);display:flex;align-items:center;justify-content:center;">
          <div style="width:92px;height:92px;border-radius:50%;background:var(--card);display:flex;flex-direction:column;align-items:center;justify-content:center;">
            <div style="font-size:32px;font-weight:800;color:${col};line-height:1;">${igd.score}</div>
            <div style="font-size:11px;color:var(--muted);letter-spacing:1px;margin-top:2px;">IGD</div>
          </div>
        </div>
        <div style="margin-top:8px;display:flex;flex-direction:column;gap:2px;">${deltaChip(dw, 'sem')}${deltaChip(dm, 'mês')}</div>
      </div>
      <div>${bars}</div>
    </div>
    ${insights.length ? `<div style="margin-top:14px;border-top:1px solid var(--border);padding-top:12px;display:flex;flex-direction:column;gap:6px;">${insights.map(i => `<div style="font-size:12px;color:${i.level === 'good' ? 'var(--success)' : i.level === 'warn' ? 'var(--warning)' : 'var(--muted)'};">${i.level === 'good' ? '<svg class=ic><use href=#i-trend-up></use></svg>' : i.level === 'warn' ? '<svg class=ic><use href=#i-warning></use></svg>' : 'ℹ️'} ${_esc(i.text)}</div>`).join('')}</div>` : ''}`;
}

/* ═══════════════════════════════════════════════════════════
   DASHBOARD EXECUTIVO — coordinator view (local + training API)
   ═══════════════════════════════════════════════════════════ */
function _evolDelta(gkId) {
  const line = _gkMatchTimeline(gkId, DB.partidas, DB.scouts).map(r => r.nota);
  if (line.length < 4) return null;
  const half = Math.ceil(line.length / 2);
  const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  return +(avg(line.slice(-half)) - avg(line.slice(0, half))).toFixed(1);
}

async function renderExecutivo() {
  const goleiras = DB.goleiras, partidas = DB.partidas, scouts = DB.scouts;
  const teamId = _tpTeamId();
  const q = teamId ? ('?teamId=' + encodeURIComponent(teamId)) : '';

  let dash = {}, sessions = [];
  try { dash = _tpUnwrap(await api.get('/training-plus/dashboard' + q), {}) || {}; } catch (e) { dash = {}; }
  try { sessions = _tpUnwrap(await api.get('/training-plus/sessions' + q), []) || []; } catch (e) { sessions = []; }

  const scores = goleiras.map(g => avgPerformance(g.id)).filter(v => v != null);
  const teamAvg = scores.length ? +(scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1) : null;

  const kpis = [
    { label: 'Atletas', value: goleiras.length, cls: 'stat-cyan' },
    { label: 'Treinos', value: dash.totalSessions ?? 0, cls: 'stat-green' },
    { label: 'Partidas', value: partidas.length, cls: 'stat-yellow' },
    { label: 'Presença média', value: dash.attendanceRate != null ? dash.attendanceRate + '%' : '—', cls: 'stat-green' },
    { label: 'Carga semanal', value: dash.weeklyWorkload ?? 0, cls: 'stat-cyan' },
    { label: 'Performance média', value: teamAvg ?? '—', cls: '' },
  ];
  const kEl = document.getElementById('exec-kpis');
  if (kEl) kEl.innerHTML = kpis.map(k => `
    <div class="stat-card">
      <div class="stat-label">${k.label}</div>
      <div class="stat-value ${k.cls}" style="font-size:32px;">${_esc(String(k.value))}</div>
    </div>`).join('');

  // Highlights
  const withScore = goleiras.filter(g => avgPerformance(g.id) != null);
  const best = [...withScore].sort((a, b) => (avgPerformance(b.id) || 0) - (avgPerformance(a.id) || 0))[0];
  const evol = goleiras.map(g => ({ g, d: _evolDelta(g.id) })).filter(x => x.d != null).sort((a, b) => b.d - a.d)[0];
  const hEl = document.getElementById('exec-highlights');
  const gkLink = (g, extra) => `<div onclick="verPerfil('${_esc(g.id)}')" style="cursor:pointer;display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border);">
    <span style="font-weight:600;font-size:13px;">${_esc(g.nome)}</span><span style="color:var(--primary-text);font-weight:700;font-size:13px;">${extra}</span></div>`;
  if (hEl) {
    let h = '';
    if (best) h += `<div style="font-size:11px;color:var(--muted);margin-bottom:2px;">Melhor atleta</div>` + gkLink(best, (avgPerformance(best.id) || 0) + ' pts');
    if (evol) h += `<div style="font-size:11px;color:var(--muted);margin:10px 0 2px;">Maior evolução</div>` + gkLink(evol.g, (evol.d > 0 ? '+' : '') + evol.d + ' pts');
    hEl.innerHTML = h || '<div class="empty-state" style="padding:24px;"><p>Sem dados suficientes.</p></div>';
  }

  // Alerts (warn-level insights)
  const aEl = document.getElementById('exec-alerts');
  if (aEl) {
    const alerts = [];
    goleiras.forEach(g => {
      const warn = gkIntelligence(g.id, partidas, scouts).find(i => i.level === 'warn');
      if (warn) alerts.push({ g, warn });
    });
    aEl.innerHTML = alerts.length ? alerts.slice(0, 6).map(a => `
      <div onclick="verPerfil('${_esc(a.g.id)}')" style="cursor:pointer;display:flex;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid var(--border);">
        <span>${a.warn.icon}</span>
        <div><div style="font-weight:600;font-size:13px;">${_esc(a.g.nome)}</div>
        <div style="font-size:11px;color:var(--muted);">${_esc(a.warn.text)}</div></div>
      </div>`).join('') : '<div class="empty-state" style="padding:24px;"><p>Nenhum alerta. Elenco saudável. 🟢</p></div>';
  }

  const today = new Date().toISOString().slice(0, 10);

  // Próximos treinos
  const ntEl = document.getElementById('exec-next-trainings');
  if (ntEl) {
    const next = [...sessions].filter(s => s.date && String(s.date).slice(0, 10) >= today && s.status !== 'cancelled')
      .sort((a, b) => String(a.date).localeCompare(String(b.date))).slice(0, 5);
    ntEl.innerHTML = next.length ? next.map(s => `
      <div onclick="navigate('treinos')" style="cursor:pointer;display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border);">
        <span style="font-weight:600;font-size:13px;">${_esc(s.title || 'Treino')}</span>
        <span style="color:var(--muted);font-size:12px;">${formatDate(String(s.date).slice(0, 10))}${s.time ? ' · ' + _esc(s.time) : ''}</span>
      </div>`).join('') : '<div class="empty-state" style="padding:24px;"><p>Nenhum treino agendado.</p></div>';
  }

  // Próximas partidas
  const nmEl = document.getElementById('exec-next-matches');
  if (nmEl) {
    const next = [...partidas].filter(p => p.data && p.data >= today)
      .sort((a, b) => a.data.localeCompare(b.data)).slice(0, 5);
    nmEl.innerHTML = next.length ? next.map(p => `
      <div onclick="navigate('partidas')" style="cursor:pointer;display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border);">
        <span style="font-weight:600;font-size:13px;">vs ${_esc(p.adversario || '—')}</span>
        <span style="color:var(--muted);font-size:12px;">${formatDate(p.data)}${p.hora ? ' · ' + _esc(p.hora) : ''}</span>
      </div>`).join('') : '<div class="empty-state" style="padding:24px;"><p>Nenhuma partida futura cadastrada.</p></div>';
  }
}

function renderDashHero(goleiras, partidas, scouts) {
  const el = document.getElementById('dash-hero');
  if (!el) return;
  const clube = _clubName();
  const logo = _clubLogo();
  const hora = new Date().getHours();
  const saud = hora < 12 ? 'Bom dia' : hora < 18 ? 'Boa tarde' : 'Boa noite';
  const season = (typeof _activeSeason === 'function') ? _activeSeason() : null;
  // Melhor goleira (por GK Rating quando houver; senão média)
  const comScout = goleiras.filter(g => scouts.some(s => s.goalkeeperId === g.id));
  let top = null, topScore = -1;
  comScout.forEach(g => {
    const r = (typeof computeGKRating === 'function') ? (computeGKRating(g.id, false).score) : null;
    const sc = r != null ? r : (avgPerformance(g.id) || 0) * 10;
    if (sc > topScore) { topScore = sc; top = g; }
  });
  const chip = season
    ? `<span class="dash-hero-chip">🗓️ ${_esc(season.nome)}</span>`
    : `<span class="dash-hero-chip" style="cursor:pointer;" onclick="renderSeasonManager()">🗓️ Iniciar temporada</span>`;
  const topHtml = top
    ? `<div class="dash-hero-top">
        <div class="rank">${Math.round(topScore)}</div>
        <div><div style="font-size:10px;color:var(--muted);text-transform:uppercase;letter-spacing:.4px;"><svg class=ic><use href=#i-trophy></use></svg> Destaque</div>
        <div style="font-weight:800;font-size:15px;">${_esc(top.nome)}</div></div>
      </div>`
    : '';
  // Marca do clube sempre presente: escudo se houver, senão as iniciais do
  // clube no círculo, tingidas pela cor do time — âncora visual da identidade.
  const brandInner = logo
    ? `<img src="${_imgSrc(logo)}" style="width:100%;height:100%;object-fit:cover;">`
    : `<span class="avatar-initials" style="font-size:24px;color:var(--team, var(--primary-text));">${_esc(_gkInitials(clube))}</span>`;
  const logoHtml = `<div class="dash-hero-brand">${brandInner}</div>`;
  el.innerHTML = `
    ${logoHtml}
    <div class="dash-hero-main">
      <div class="dash-hero-greet">${saud}, treinador <svg class=ic><use href=#i-hand-waving></use></svg></div>
      <div class="dash-hero-title">${_esc(clube)}</div>
      ${chip}
    </div>
    <div class="dash-hero-stats">
      <div class="dash-hero-stat"><div class="v" style="color:var(--primary-text);">${goleiras.length}</div><div class="l">Goleiros(as)</div></div>
      <div class="dash-hero-stat"><div class="v" style="color:#34D399;">${partidas.length}</div><div class="l">Partidas</div></div>
      <div class="dash-hero-stat"><div class="v" style="color:#F59E0B;">${scouts.length}</div><div class="l">Scouts</div></div>
    </div>
    ${topHtml}`;
}

/* ── PRIMEIROS PASSOS ─────────────────────────────────────────────────
   Um clube recém-criado abre o painel e vê filtros que não filtram nada e
   cartões de métrica zerados — parece defeito, não sistema novo. Enquanto
   faltar algum dos três passos que destravam o resto, o painel troca esse
   vazio por um guia com o que fazer e o botão que faz.                  */
function _dashPrimeirosPassos() {
  const alvo = document.getElementById('dash-primeiros-passos');
  if (!alvo) return false;
  const temGk = DB.goleiras.length > 0;
  const temPartida = DB.partidas.length > 0;
  const temScout = DB.scouts.length > 0;
  const faltam = !temGk || !temPartida || !temScout;
  const filtros = document.getElementById('dash-filtros');

  if (!faltam) {                       // clube em uso: nada disso aparece
    alvo.innerHTML = '';
    if (filtros) filtros.style.display = '';
    return false;
  }
  // Sem nenhuma partida não há o que filtrar: o filtro só distrai.
  if (filtros) filtros.style.display = temPartida ? '' : 'none';

  const passo = (ok, n, titulo, desc, rotulo, acao) => `
    <div style="display:flex;align-items:flex-start;gap:12px;padding:12px 0;${n < 3 ? 'border-bottom:1px solid var(--border);' : ''}">
      <div aria-hidden="true" style="flex-shrink:0;width:26px;height:26px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:800;
        ${ok ? 'background:rgba(16,185,129,.18);color:#34D399;' : 'background:var(--card-2);color:var(--muted);border:1px solid var(--border);'}">${ok ? '✓' : n}</div>
      <div style="flex:1;min-width:0;">
        <div style="font-size:14px;font-weight:700;${ok ? 'color:var(--muted);text-decoration:line-through;' : ''}">${titulo}</div>
        ${ok ? '' : `<div style="font-size:12px;color:var(--muted);line-height:1.5;margin-top:2px;">${desc}</div>`}
      </div>
      ${ok ? '<span style="font-size:11px;color:#34D399;font-weight:700;flex-shrink:0;">feito</span>'
           : `<button class="btn btn-primary btn-sm" style="flex-shrink:0;" onclick="${acao}">${rotulo}</button>`}
    </div>`;

  const feitos = [temGk, temPartida, temScout].filter(Boolean).length;
  alvo.innerHTML = `
    <div class="card" style="margin-bottom:20px;border:1px solid var(--primary);background:linear-gradient(145deg,rgba(79,141,247,.07),transparent);">
      <div class="card-header" style="margin-bottom:4px;">
        <span class="card-title"><svg class=ic><use href=#i-rocket-launch></use></svg> Primeiros passos</span>
        <span style="font-size:12px;color:var(--muted);font-weight:600;">${feitos} de 3</span>
      </div>
      <p style="color:var(--muted);font-size:13px;line-height:1.6;margin-bottom:6px;">
        Três passos e o painel começa a mostrar os números do seu elenco.
        Este guia some sozinho quando terminar.
      </p>
      ${passo(temGk, 1, 'Cadastre um(a) goleiro(a)',
        'Nome e categoria já bastam para começar — o resto dá para completar depois.',
        'Cadastrar', "navigate('goleiras');setTimeout(()=>{try{openModal('modal-goleira')}catch(e){}},250)")}
      ${passo(temPartida, 2, 'Registre uma partida',
        'Adversário, data e quem foi a gol. É o que dá contexto a todo o resto.',
        'Registrar', "navigate('partidas')")}
      ${passo(temScout, 3, 'Lance o primeiro scout',
        'Defesas, gols sofridos e distribuição da partida. A partir daqui o sistema calcula nota, aproveitamento e os gráficos.',
        'Lançar', "navigate('scout')")}
      <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border);display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
        <div style="flex:1;min-width:180px;font-size:12px;color:var(--muted);line-height:1.6;">
          Prefere ver o sistema funcionando antes de digitar o seu elenco?
          Os dados de exemplo entram marcados como <b>(exemplo)</b> e podem ser apagados depois.
        </div>
        <button class="btn btn-secondary btn-sm" style="flex-shrink:0;" onclick="loadSampleData()">
          <svg class=ic><use href=#i-sparkle></use></svg> Carregar exemplo
        </button>
      </div>
    </div>`;
  return true;
}

function refreshDashboard() {
  const goleiras = DB.goleiras;
  try { _dashPrimeirosPassos(); } catch (e) {}
  _populateDashComp();
  const partidas = DB.partidas.filter(p => {
    if (dashFilterComp && (p.competicao || '') !== dashFilterComp) return false;
    if (!p.data) return true;
    if (dashFilterFrom && p.data < dashFilterFrom) return false;
    if (dashFilterTo   && p.data > dashFilterTo)   return false;
    return true;
  });
  const filteredPtIds = new Set(partidas.map(p => p.id));
  const scouts = DB.scouts.filter(s => !s.partidaId || filteredPtIds.has(s.partidaId));
  // Cards agregados (antes duplicavam os números do hero): aproveitamento,
  // gols sofridos/jogo e clean sheets — calculados sobre partidas com placar.
  const comPlacar = partidas.filter(p => p.gf != null && p.gc != null);
  const elWin = document.getElementById('stat-winrate');
  const elGa  = document.getElementById('stat-ga-per-game');
  const elCs  = document.getElementById('stat-clean-sheets');
  if (comPlacar.length) {
    const vit = comPlacar.filter(p => p.gf > p.gc).length;
    const emp = comPlacar.filter(p => p.gf === p.gc).length;
    const aproveit = Math.round(((vit * 3 + emp) / (comPlacar.length * 3)) * 100);
    const gaMed = comPlacar.reduce((a, p) => a + (+p.gc || 0), 0) / comPlacar.length;
    const cs = comPlacar.filter(p => (+p.gc || 0) === 0).length;
    if (elWin) elWin.textContent = aproveit + '%';
    if (elGa)  elGa.textContent = gaMed.toFixed(1);
    if (elCs)  animateCount(elCs, cs);
  } else {
    if (elWin) elWin.textContent = '—';
    if (elGa)  elGa.textContent = '—';
    if (elCs)  elCs.textContent = '0';
  }
  const allScores = goleiras.map(g => avgPerformance(g.id)).filter(s => s !== null);
  const elAvg = document.getElementById('stat-avg-perf');
  if (allScores.length) {
    const avg = allScores.reduce((a,b)=>a+b,0)/allScores.length;
    animateCount(elAvg, avg);
  } else {
    elAvg.textContent = '—';
  }

  // ── Hero ──
  try { renderDashHero(goleiras, partidas, scouts); } catch (e) {}

  // ── Central de Inteligência (cross-module insights) ──
  renderDashIntelligence(goleiras, partidas, scouts);
  syncIntelligenceNotifications();

  // ── Destaques do Treinador ──
  function gkScoutSum(gkId, keys) {
    return scouts.filter(s=>s.goalkeeperId===gkId).reduce((a,s)=>a+keys.reduce((b,k)=>b+(+s[k]||0),0),0);
  }
  const gksComScout = goleiras.filter(g => scouts.some(s=>s.goalkeeperId===g.id));
  const destaquesEl = document.getElementById('dash-destaques');
  const destaquesGrid = document.getElementById('dash-destaques-grid');
  if (gksComScout.length >= 1 && destaquesEl && destaquesGrid) {
    // 1. Melhor da temporada
    const melhorTemporada = [...gksComScout].sort((a,b)=>(avgPerformance(b.id)||0)-(avgPerformance(a.id)||0))[0];
    // 2. Mais defesas
    const maisDefesas = [...gksComScout].sort((a,b)=>
      gkScoutSum(b.id,['dad','dae','dbd','dbe','dc'])-gkScoutSum(a.id,['dad','dae','dbd','dbe','dc']))[0];
    // 3. Menos gols sofridos (apenas quem tem pelo menos 1 partida)
    const menosGols = [...gksComScout].sort((a,b)=>
      gkScoutSum(a.id,['gda','gfa','gpe','gfl'])-gkScoutSum(b.id,['gda','gfa','gpe','gfl']))[0];
    // 4. Melhor distribuição
    const melhorDist = [...gksComScout].sort((a,b)=>{
      function acc(id){ const c=gkScoutSum(id,['dpc','dmc']); const t=c+gkScoutSum(id,['dpe','dme']); return t>0?c/t:0; }
      return acc(b.id)-acc(a.id);
    })[0];
    // 5. Melhor evolução (diferença entre média das últimas 3 vs primeiras 3 partidas)
    const melhorEvolucao = [...gksComScout].sort((a,b)=>{
      function evol(id){
        const sc=[...scouts.filter(s=>s.goalkeeperId===id)].sort((x,y)=>{
          const px=partidas.find(p=>p.id===x.partidaId), py=partidas.find(p=>p.id===y.partidaId);
          return (px?.data||'').localeCompare(py?.data||'');
        });
        if(sc.length<2) return 0;
        const half=Math.ceil(sc.length/2);
        const primeiros=sc.slice(0,half).map(calcPerformance).filter(n=>n!==null);
        const ultimos=sc.slice(-half).map(calcPerformance).filter(n=>n!==null);
        if(!primeiros.length||!ultimos.length) return 0;
        return (ultimos.reduce((a,b)=>a+b,0)/ultimos.length)-(primeiros.reduce((a,b)=>a+b,0)/primeiros.length);
      }
      return evol(b.id)-evol(a.id);
    })[0];

    const destaques = [
      { icon:'i-trophy', titulo:'Melhor da Temporada', gk:melhorTemporada,
        valor: avgPerformance(melhorTemporada?.id), unidade:'pts', color:'var(--warning)' },
      { icon:'i-shield-check', titulo:'Mais Defesas', gk:maisDefesas,
        valor: gkScoutSum(maisDefesas?.id,['dad','dae','dbd','dbe','dc']), unidade:'def', color:'var(--primary)' },
      { icon:'i-lock', titulo:'Menos Gols Sofr.', gk:menosGols,
        valor: gkScoutSum(menosGols?.id,['gda','gfa','gpe','gfl']), unidade:'gols', color:'var(--success)' },
      { icon:'i-target', titulo:'Melhor Distribuição', gk:melhorDist,
        valor: (()=>{ const c=gkScoutSum(melhorDist?.id,['dpc','dmc']); const t=c+gkScoutSum(melhorDist?.id,['dpe','dme']); return t>0?Math.round(c/t*100)+'%':'—'; })(),
        unidade:'precisão', color:'var(--gold)' },
      (()=>{
        // Evolução: delta entre média das últimas vs primeiras partidas.
        // Cor e rótulo seguem o SINAL — evitar "+verde" para uma queda.
        let delta = null;
        if (melhorEvolucao) {
          const sc=[...scouts.filter(s=>s.goalkeeperId===melhorEvolucao.id)].sort((x,y)=>{
            const px=partidas.find(p=>p.id===x.partidaId), py=partidas.find(p=>p.id===y.partidaId);
            return (px?.data||'').localeCompare(py?.data||'');
          });
          if(sc.length>=2){
            const half=Math.ceil(sc.length/2);
            const primeiros=sc.slice(0,half).map(calcPerformance).filter(n=>n!==null);
            const ultimos=sc.slice(-half).map(calcPerformance).filter(n=>n!==null);
            if(primeiros.length&&ultimos.length){
              delta=(ultimos.reduce((a,b)=>a+b,0)/ultimos.length)-(primeiros.reduce((a,b)=>a+b,0)/primeiros.length);
            }
          }
        }
        // melhorEvolucao é sempre o de MAIOR delta (melhor evolução do elenco).
        // Se até o melhor caiu, mostramos honestamente em vermelho — mas o
        // título continua "Melhor Evolução" (não é "a maior queda").
        const subiu = delta !== null && delta >= 0;
        return {
          icon: subiu ? 'i-trend-up' : 'i-trend-down',
          titulo: 'Melhor Evolução',
          gk: melhorEvolucao,
          valor: delta === null ? '—' : (delta>=0?'+':'') + delta.toFixed(1),
          unidade: 'evolução',
          color: delta === null ? 'var(--muted)' : (subiu ? 'var(--success)' : 'var(--error)'),
        };
      })(),
    ];

    destaquesGrid.innerHTML = destaques.map((d,i) => {
      if (!d.gk) return '';
      const foto = _gkAvatarInner(d.gk, d.color);
      return `<div class="destaque-card" onclick="verPerfil('${d.gk.id}')"
        style="--accent:${d.color};--accent-color:${d.color};animation-delay:${i*50}ms;">
        <span class="destaque-icon" style="color:${d.color};"><svg class=ic><use href="#${d.icon}"></use></svg></span>
        <div class="destaque-label">${d.titulo}</div>
        <div class="destaque-avatar" style="border-color:${d.color};">${foto}</div>
        <div class="destaque-name">${_esc(d.gk.nome.split(' ')[0])}</div>
        <div class="destaque-value" style="color:${d.color};">${d.valor}</div>
        <div class="destaque-unit">${d.unidade}</div>
      </div>`;
    }).join('');
    destaquesEl.style.display = 'block';
  } else if (destaquesEl) {
    destaquesEl.style.display = 'none';
  }

  // Recent GKs
  const recGk = document.getElementById('dash-recent-gk');
  if (!goleiras.length) {
    recGk.innerHTML = `<div class="empty-state"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/></svg><p>Nenhuma goleira cadastrada</p></div>`;
  } else {
    recGk.innerHTML = `<div class="table-wrap"><table><thead><tr><th>Nome</th><th>Equipe</th><th>Performance</th></tr></thead><tbody>
      ${goleiras.slice(0,5).map(g => {
        const avg = avgPerformance(g.id);
        const { label, cls } = classifyPerf(avg);
        return `<tr><td><strong>${_esc(g.nome)}</strong></td><td>${_esc(g.equipe||'—')}</td><td>${avg!==null?`<span class="badge ${cls}">${avg}</span>`:'—'}</td></tr>`;
      }).join('')}
    </tbody></table></div>`;
  }

  // Recent Matches
  const recM = document.getElementById('dash-recent-matches');
  if (!partidas.length) {
    recM.innerHTML = `<div class="empty-state"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="10"/></svg><p>Nenhuma partida registrada</p></div>`;
  } else {
    const sorted = [...partidas].sort((a,b)=>(b.data||'').localeCompare(a.data||'')).slice(0,5);
    recM.innerHTML = `<div class="table-wrap"><table><thead><tr><th>Data</th><th>Adversário</th><th>Competição</th><th>Resultado</th></tr></thead><tbody>
      ${sorted.map(p => {
        const res = _resultPill(p.gf, p.gc);
        return `<tr><td>${p.data?formatDate(p.data):'—'}</td><td>${_esc(p.adversario)}</td><td>${_esc(p.competicao||'—')}</td><td>${res}</td></tr>`;
      }).join('')}
    </tbody></table></div>`;
  }

  // Perf chart
  if (chartPerf) chartPerf.destroy();
  const perfData = goleiras.map(g => ({ nome: g.nome.split(' ')[0], score: avgPerformance(g.id) })).filter(d => d.score !== null);
  const perfEmpty = document.getElementById('chart-perf-empty');
  const perfCanvas = document.getElementById('chart-perf');
  if (perfEmpty) perfEmpty.hidden = perfData.length > 0;
  if (perfCanvas) perfCanvas.style.visibility = perfData.length ? 'visible' : 'hidden';
  if (perfData.length) {
    const avgScore = perfData.length ? perfData.reduce((a,d)=>a+d.score,0)/perfData.length : 0;
    chartPerf = new Chart(document.getElementById('chart-perf'), {
      type: 'bar',
      data: {
        labels: perfData.map(d => d.nome),
        datasets: [
          {
            label: 'Performance',
            data: perfData.map(d => d.score),
            backgroundColor: perfData.map(d => d.score >= 8 ? 'rgba(16,185,129,.75)' : d.score >= 6 ? 'rgba(59,130,246,.75)' : 'rgba(245,158,11,.75)'),
            borderColor: perfData.map(d => d.score >= 8 ? '#10B981' : d.score >= 6 ? '#3B82F6' : '#F59E0B'),
            borderWidth: 2, borderRadius: 8, borderSkipped: false,
            hoverBackgroundColor: perfData.map(d => d.score >= 8 ? 'rgba(16,185,129,.95)' : d.score >= 6 ? 'rgba(59,130,246,.95)' : 'rgba(245,158,11,.95)'),
          },
          {
            label: 'Média',
            data: perfData.map(() => avgScore),
            type: 'line',
            borderColor: '#F59E0B',
            borderWidth: 2,
            borderDash: [6, 4],
            pointRadius: 0,
            fill: false,
            tension: 0,
          }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        animation: { duration: 800, easing: 'easeOutQuart' },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: 'rgba(15,23,42,.95)',
            borderColor: 'rgba(255,255,255,.1)',
            borderWidth: 1,
            padding: 12,
            titleColor: '#F8FAFC',
            bodyColor: '#94A3B8',
            callbacks: {
              label: ctx => ctx.dataset.label === 'Média'
                ? ` Média: ${avgScore.toFixed(1)}`
                : ` Performance: ${ctx.parsed.y}`
            }
          }
        },
        scales: {
          x: { grid: { display: false }, ticks: { color: '#64748B', font: { size: 12 } } },
          y: {
            grid: { color: 'rgba(255,255,255,.04)', drawBorder: false },
            ticks: { color: '#64748B', font: { size: 11 } },
            min: 0, max: 10,
            border: { display: false }
          }
        }
      }
    });
  } else {
    const ctx = document.getElementById('chart-perf').getContext('2d');
    ctx.clearRect(0,0,1000,1000);
  }
}

// ═══════════════════════════════════════════════════════════
// SELECT HELPERS
// ═══════════════════════════════════════════════════════════
function updateGoleiraSelects() {
  const goleiras = DB.goleiras;
  const opts = `<option value="">Selecionar…</option>` + goleiras.map(g => `<option value="${g.id}">${_esc(g.nome)}</option>`).join('');
  ['match-goleira','match-gk2','scout-goleira','comp-gk1','comp-gk2'].forEach(id => {
    const el = document.getElementById(id);
    if (el) { const v = el.value; el.innerHTML = opts; el.value = v; }
  });
  const perfilEl = document.getElementById('perfil-gk-select');
  if (perfilEl) { const v = perfilEl.value; perfilEl.innerHTML = `<option value="">Selecione o(a) goleiro(a)…</option>` + goleiras.map(g=>`<option value="${g.id}">${_esc(g.nome)}</option>`).join(''); perfilEl.value = v; }
  const hmEl = document.getElementById('heatmap-gk');
  if (hmEl) { const v = hmEl.value; hmEl.innerHTML = `<option value="">Todas as goleiras</option>` + goleiras.map(g => `<option value="${g.id}">${_esc(g.nome)}</option>`).join(''); hmEl.value = v; }
  const pdfEl = document.getElementById('pdf-gk-select');
  if (pdfEl) pdfEl.innerHTML = `<option value="">Selecione o(a) goleiro(a)…</option>` + goleiras.map(g => `<option value="${g.id}">${_esc(g.nome)}</option>`).join('');
  const partidas = DB.partidas;
  const popts = `<option value="">Selecionar…</option>` + partidas.map(p => `<option value="${p.id}">${_esc(p.adversario)}${p.data?' ('+formatDate(p.data)+')':''}</option>`).join('');
  const spt = document.getElementById('scout-partida');
  if (spt) spt.innerHTML = popts;
}
const updateSelects = updateGoleiraSelects;

// ═══════════════════════════════════════════════════════════
// EXCEL IMPORT
// ═══════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════
// UTILS
// ═══════════════════════════════════════════════════════════
function formatDate(d) {
  if (!d) return '—';
  try { const dt = new Date(d+'T00:00:00'); return dt.toLocaleDateString('pt-BR'); } catch { return d; }
}

// ═══════════════════════════════════════════════════════════
// OPEN MODAL OVERRIDES (reset state)
// ═══════════════════════════════════════════════════════════
const origOpenModal = openModal;
document.querySelector('[onclick="openModal(\'modal-goleira\')"]')?.addEventListener('click', () => {
  editingId.goleira = null;
  document.getElementById('modal-goleira-title').textContent = 'Novo(a) Goleiro(a)';
  ['nome','nasc','num','altura','peso','equipe','obs'].forEach(f => document.getElementById('gk-'+f).value='');
  ['categoria','pe','mao','naipe'].forEach(f => document.getElementById('gk-'+f).value='');
  var _m=document.getElementById('gk-modalidade'); if(_m) _m.value='futsal';
  var _c=document.getElementById('gk-consent'); if(_c) _c.checked=false;
  var _cr=document.getElementById('gk-consent-resp'); if(_cr) _cr.value='';
  if (typeof clearFoto === 'function') clearFoto();
});
document.querySelector('[onclick="openModal(\'modal-partida\')"]')?.addEventListener('click', () => {
  editingId.partida = null;
  document.getElementById('modal-partida-title').textContent = 'Nova Partida';
  ['data','hora','adv','comp','fase','local','obs'].forEach(f => document.getElementById('match-'+f).value='');
  document.getElementById('match-goleira').value='';
  document.getElementById('match-gf').value=0; document.getElementById('match-gc').value=0;
  toggleSegundaGoleira(false);
});
document.querySelector('[onclick="openModal(\'modal-scout\')"]')?.addEventListener('click', () => {
  editingId.scout = null;
  document.getElementById('modal-scout-title').textContent = 'Novo Scout';
  document.getElementById('scout-goleira').value='';
  document.getElementById('scout-partida').value='';
  const fields = ['dad','dae','dbd','dbe','dc','d1x1','esq','gda','gfa','gpe','gfl','tchmed','tc1x1','tchala','tchst','dpc','dpe','dmc','dme','int','pose','posd','sai'];
  fields.forEach(f => { const el=document.getElementById('s-'+f); if(el) el.value=0; });
  document.getElementById('s-nota').value='';
  atualizarNotaPreview();
});

// Responsive menu button
if (window.innerWidth <= 768) document.getElementById('menu-btn').style.display='flex';
window.addEventListener('resize', () => {
  document.getElementById('menu-btn').style.display = window.innerWidth<=768?'flex':'none';
});

// ═══════════════════════════════════════════════════════════
// HEATMAP
// ═══════════════════════════════════════════════════════════
function aggScouts(gkId) {
  let scouts = DB.scouts;
  if (gkId) scouts = scouts.filter(s => s.goalkeeperId === gkId);
  return scouts;
}
// ═══════════════════════════════════════════════════════════
// FOTO DA GOLEIRA
// ═══════════════════════════════════════════════════════════
let currentFotoBase64 = '';
let cropOriginalSrc = '';     // raw upload for re-crop
let cropTarget = 'modal';    // 'modal' or 'perfil'
let cropGkId = null;          // for perfil direct save

// ── Crop state ────────────────────────────────────────────
const cropState = {
  x: 0, y: 0, scale: 1,
  isDragging: false,
  startX: 0, startY: 0,
  startImgX: 0, startImgY: 0,
  size: 260
};

function openCropModal(src, target = 'modal', gkId = null) {
  cropOriginalSrc = src;
  cropTarget = target;
  cropGkId = gkId;
  const img = document.getElementById('crop-img');
  const zoom = document.getElementById('crop-zoom');
  img.onload = () => {
    // Auto-fit to fill circle
    const fitScale = Math.max(cropState.size / img.naturalWidth, cropState.size / img.naturalHeight);
    cropState.scale = fitScale;
    cropState.x = (cropState.size - img.naturalWidth * fitScale) / 2;
    cropState.y = (cropState.size - img.naturalHeight * fitScale) / 2;
    if (zoom) { zoom.min = fitScale; zoom.max = fitScale * 4; zoom.step = fitScale * 0.01; zoom.value = fitScale; }
    updateCropTransform();
  };
  img.src = src;
  openModal('modal-crop');
}

function updateCropTransform() {
  const img = document.getElementById('crop-img');
  if (!img || !img.naturalWidth) return;
  img.style.left = cropState.x + 'px';
  img.style.top  = cropState.y + 'px';
  img.style.width  = (img.naturalWidth  * cropState.scale) + 'px';
  img.style.height = (img.naturalHeight * cropState.scale) + 'px';
}

function applyCrop() {
  const img = document.getElementById('crop-img');
  if (!img || !img.naturalWidth) return;
  const out = 240;
  const ratio = out / cropState.size;
  const canvas = document.createElement('canvas');
  canvas.width = out; canvas.height = out;
  const ctx = canvas.getContext('2d');
  // Batedor/escudo: recorte quadrado (preenche card/PDF/menu). Demais: círculo.
  const squareTargets = (cropTarget === 'penbat' || cropTarget === 'escudo' || cropTarget === 'onbescudo');
  if (!squareTargets) {
    ctx.beginPath();
    ctx.arc(out/2, out/2, out/2, 0, Math.PI*2);
    ctx.clip();
  } else {
    ctx.fillStyle = '#0d2c40'; ctx.fillRect(0, 0, out, out);
  }
  ctx.drawImage(img, cropState.x*ratio, cropState.y*ratio,
    img.naturalWidth*cropState.scale*ratio, img.naturalHeight*cropState.scale*ratio);
  const result = canvas.toDataURL('image/jpeg', 0.85);

  if (cropTarget === 'penbat') {
    _penSaveFoto(result);
    closeModal('modal-crop');
    return;
  }
  if (cropTarget === 'escudo') {
    _clbSetEscudo(result);
    closeModal('modal-crop');
    return;
  }
  if (cropTarget === 'onbescudo') {
    _onb.escudo = result;
    closeModal('modal-crop');
    try { renderOnb(); } catch (e) {}
    return;
  }
  if (cropTarget === 'perfil' && cropGkId) {
    // Save directly to the goalkeeper
    const goleiras = DB.goleiras;
    const idx = goleiras.findIndex(g => g.id === cropGkId);
    if (idx !== -1) {
      goleiras[idx].foto = result;
      DB.saveGoleiras(goleiras);
      cloudSet('goleiras', goleiras[idx]);
      renderPerfil();
      toast('Foto atualizada!', 'success');
    }
  } else {
    // Save to modal form
    currentFotoBase64 = result;
    updateFotoPreview(result);
    const ajBtn = document.getElementById('btn-ajustar-foto');
    if (ajBtn) ajBtn.style.display = 'inline-flex';
  }
  closeModal('modal-crop');
}

function reabrirCrop() {
  if (cropOriginalSrc) openCropModal(cropOriginalSrc, 'modal');
}

// Init drag on crop container (called once on load)
function initCropDrag() {
  const c = document.getElementById('crop-container');
  if (!c) return;
  const move = (dx, dy) => {
    cropState.x = cropState.startImgX + dx;
    cropState.y = cropState.startImgY + dy;
    updateCropTransform();
  };
  // Mouse
  c.addEventListener('mousedown', e => {
    cropState.isDragging = true; c.style.cursor = 'grabbing';
    cropState.startX = e.clientX; cropState.startY = e.clientY;
    cropState.startImgX = cropState.x; cropState.startImgY = cropState.y;
    e.preventDefault();
  });
  document.addEventListener('mousemove', e => {
    if (!cropState.isDragging) return;
    move(e.clientX - cropState.startX, e.clientY - cropState.startY);
  });
  document.addEventListener('mouseup', () => { cropState.isDragging = false; c.style.cursor = 'grab'; });
  // Touch
  c.addEventListener('touchstart', e => {
    const t = e.touches[0];
    cropState.isDragging = true;
    cropState.startX = t.clientX; cropState.startY = t.clientY;
    cropState.startImgX = cropState.x; cropState.startImgY = cropState.y;
  }, { passive: true });
  document.addEventListener('touchmove', e => {
    if (!cropState.isDragging) return;
    const t = e.touches[0];
    move(t.clientX - cropState.startX, t.clientY - cropState.startY);
  }, { passive: true });
  document.addEventListener('touchend', () => { cropState.isDragging = false; });
  // Zoom
  const zoom = document.getElementById('crop-zoom');
  if (zoom) zoom.addEventListener('input', () => {
    const img = document.getElementById('crop-img');
    if (!img) return;
    const newScale = parseFloat(zoom.value);
    const cx = cropState.size / 2;
    const cy = cropState.size / 2;
    cropState.x = cx - (cx - cropState.x) * (newScale / cropState.scale);
    cropState.y = cy - (cy - cropState.y) * (newScale / cropState.scale);
    cropState.scale = newScale;
    updateCropTransform();
  });
}
initCropDrag();

// Botões − / + do recorte: aumenta/diminui a imagem em passos.
function cropZoomStep(dir) {
  const zoom = document.getElementById('crop-zoom');
  if (!zoom) return;
  const min = parseFloat(zoom.min) || 1, max = parseFloat(zoom.max) || 3;
  const step = (max - min) / 12 || 0.1;
  zoom.value = Math.max(min, Math.min(max, (parseFloat(zoom.value) || min) + dir * step));
  zoom.dispatchEvent(new Event('input'));
}

function handleFotoUpload(input) {
  const file = input.files[0];
  if (!_fileGuard(file)) { input.value = ''; return; }
  const reader = new FileReader();
  reader.onload = e => openCropModal(e.target.result, 'modal');
  reader.readAsDataURL(file);
}

// Perfil page: click avatar to edit photo
function perfilEditarFoto() {
  document.getElementById('perfil-foto-input').click();
}
function handlePerfilFotoUpload(input) {
  const file = input.files[0];
  if (!_fileGuard(file)) { input.value = ''; return; }
  const gkId = document.getElementById('perfil-select')?.value;
  if (!gkId) { toast('Selecione um(a) goleiro(a) primeiro', 'error'); return; }
  const reader = new FileReader();
  reader.onload = e => openCropModal(e.target.result, 'perfil', gkId);
  reader.readAsDataURL(file);
  input.value = '';
}

function updateFotoPreview(src) {
  const el = document.getElementById('gk-foto-preview');
  if (!el) return;
  el.innerHTML = src
    ? `<img src="${_imgSrc(src)}" style="width:100%;height:100%;object-fit:cover;">`
    : `<svg viewBox="0 0 24 24" fill="none" stroke="var(--muted)" stroke-width="1.5" style="width:36px;height:36px;"><circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 0 0-16 0"/></svg>`;
}
function clearFoto() {
  currentFotoBase64 = '';
  cropOriginalSrc = '';
  updateFotoPreview('');
  const ajBtn = document.getElementById('btn-ajustar-foto');
  if (ajBtn) ajBtn.style.display = 'none';
  const inp = document.getElementById('gk-foto-input');
  if (inp) inp.value = '';
}

// ═══════════════════════════════════════════════════════════
// PERFIL DA GOLEIRA
// ═══════════════════════════════════════════════════════════
let perfilChart = null;
function verPerfil(gkId) {
  navigate('perfil');
  const sel = document.getElementById('perfil-gk-select');
  if (sel) { sel.value = gkId; renderPerfil(); }
}
function calcIdade(nasc) {
  if (!nasc) return null;
  const diff = new Date() - new Date(nasc);
  return Math.floor(diff / (1000*60*60*24*365.25));
}
// #4 Tendência de rendimento: compara a média das últimas notas com as anteriores.
function _gkTrend(gkId) {
  const line = _gkMatchTimeline(gkId, DB.partidas, DB.scouts).map(r => r.nota).filter(n => n != null);
  if (line.length < 4) return { status: 'insuficiente' };
  const n = Math.min(3, Math.floor(line.length / 2));
  const recent = line.slice(-n);
  const prev = line.slice(-2 * n, -n);
  const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
  const delta = +(avg(recent) - avg(prev)).toFixed(1);
  let status, color, icon;
  if (delta >= 0.5) { status = 'Em alta'; color = '#10B981'; icon = '📈'; }
  else if (delta <= -0.5) { status = 'Em queda'; color = '#EF4444'; icon = '📉'; }
  else { status = 'Estável'; color = '#94A3B8'; icon = '➡️'; }
  return { status, color, icon, delta, recent: +avg(recent).toFixed(1), prev: +avg(prev).toFixed(1), n };
}

// #5 Conquistas: distintivos automáticos a partir dos dados do goleiro.
function _gkAchievements(gkId) {
  const scouts = _mergeScouts(DB.scouts.filter(s => s.goalkeeperId === gkId));
  const line = _gkMatchTimeline(gkId, DB.partidas, DB.scouts);
  const sum = k => scouts.reduce((a, s) => a + (+s[k] || 0), 0);
  const def = sum('dad') + sum('dae') + sum('dbd') + sum('dbe') + sum('dc') + sum('d1x1') + sum('esq');
  const gols = sum('gda') + sum('gfa') + sum('gpe') + sum('gfl');
  const distC = sum('dpc') + sum('dmc'), distT = distC + sum('dpe') + sum('dme');
  const taxaDef = (def + gols) > 0 ? def / (def + gols) : 0;
  const taxaDist = distT > 0 ? distC / distT : 0;
  const cleanSheets = line.filter(r => r.gc === 0).length;
  const bestNota = line.reduce((m, r) => Math.max(m, r.nota || 0), 0);
  const igd = (typeof computeIGD === 'function') ? (computeIGD(gkId).score || 0) : 0;
  const golgk = sum('golgk');
  const A = [];
  const add = (cond, icon, title, desc) => { if (cond) A.push({ icon, title, desc, earned: true }); else A.push({ icon, title, desc, earned: false }); };
  add(line.length >= 1, '🎬', 'Estreia', 'Primeiro jogo analisado');
  add(line.length >= 10, '📊', 'Veterana', '10 jogos analisados');
  add(cleanSheets >= 1, '🧤', 'Sem sofrer gol', 'Um jogo sem levar gol');
  add(cleanSheets >= 5, '🛡️', 'Muralha', '5 jogos sem sofrer gol');
  add(bestNota >= 9, '⭐', 'Nota de craque', 'Nota 9+ em um jogo');
  add(taxaDef >= 0.85 && (def + gols) >= 10, '🔥', 'Paredão', 'Taxa de defesa 85%+');
  add(taxaDist >= 0.8 && distT >= 10, '🎯', 'Boa de bola', 'Distribuição 80%+ de acerto');
  add(sum('esq') >= 1, '🤸', 'Esquadro', 'Fez um esquadro (defesa de elite)');
  add(golgk >= 1, '🥅', 'Goleira artilheira', 'Marcou um gol');
  add(igd >= 75, '👑', 'Elite', 'Índice de desenvolvimento (IGD) 75+');
  return A;
}

function renderPerfilExtras(gkId) {
  const card = document.getElementById('perfil-extras-card');
  const trendEl = document.getElementById('perfil-trend');
  const achEl = document.getElementById('perfil-achievements');
  if (!card || !trendEl || !achEl) return;
  card.style.display = 'block';
  // Tendência
  const t = _gkTrend(gkId);
  if (t.status === 'insuficiente') {
    trendEl.innerHTML = '<div style="font-size:12px;color:var(--muted);">Tendência: registre ao menos 4 jogos para calcular.</div>';
  } else {
    trendEl.innerHTML =
      '<div style="display:flex;align-items:center;gap:12px;padding:12px 14px;background:var(--bg);border-left:4px solid ' + t.color + ';border-radius:10px;">' +
        '<div style="font-size:26px;">' + t.icon + '</div>' +
        '<div><div style="font-weight:700;color:' + t.color + ';">Rendimento ' + t.status + ' (' + (t.delta > 0 ? '+' : '') + t.delta + ')</div>' +
        '<div style="font-size:11px;color:var(--muted);">Últimos ' + t.n + ' jogos: ' + t.recent + ' · anteriores: ' + t.prev + '</div></div>' +
      '</div>';
  }
  // Conquistas
  const ach = _gkAchievements(gkId);
  const earned = ach.filter(a => a.earned).length;
  achEl.innerHTML =
    '<div style="font-size:12px;color:var(--muted);margin-bottom:8px;"><svg class=ic><use href=#i-medal></use></svg> ' + earned + ' de ' + ach.length + ' conquistas</div>' +
    '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;">' +
    ach.map(a =>
      '<div title="' + _esc(a.desc) + '" style="display:flex;align-items:center;gap:8px;padding:8px 10px;border:1px solid var(--border);border-radius:10px;' + (a.earned ? '' : 'opacity:.35;filter:grayscale(1);') + '">' +
        '<span style="font-size:20px;">' + a.icon + '</span>' +
        '<div><div style="font-size:12px;font-weight:700;">' + _esc(a.title) + '</div><div style="font-size:11px;color:var(--muted);">' + _esc(a.desc) + '</div></div>' +
      '</div>').join('') +
    '</div>';
}

// ═══════════════════════════════════════════════════════════
// GK RATING — nota única de forma (0–100), estilo "score".
// Fusão: média de desempenho por jogo (recência ponderada) + taxa de
// defesa + consistência + forma recente. Guarda histórico p/ projeção.
// ═══════════════════════════════════════════════════════════
function _ratingTier(s) {
  if (s == null)      return { label: '—',              color: '#94A3B8' };
  if (s >= 90)        return { label: 'Elite',          color: '#F5C542' };
  if (s >= 80)        return { label: 'Excelente',      color: '#10B981' };
  if (s >= 70)        return { label: 'Muito bom',      color: '#3B82F6' };
  if (s >= 55)        return { label: 'Bom',            color: '#60A5FA' };
  if (s >= 40)        return { label: 'Em evolução',    color: '#F59E0B' };
  return                     { label: 'Início',         color: '#EF4444' };
}

// Regressão linear simples: retorna a inclinação por índice.
function _linRegSlope(ys) {
  const n = ys.length; if (n < 2) return 0;
  let sx = 0, sy = 0, sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sx += i; sy += ys[i]; sxy += i * ys[i]; sxx += i * i; }
  const d = n * sxx - sx * sx; if (!d) return 0;
  return (n * sxy - sx * sy) / d;
}

function computeGKRating(gkId, persist = true) {
  const line = _gkMatchTimeline(gkId, DB.partidas, DB.scouts);
  if (!line.length) return { score: null };
  const notas = line.map(r => r.nota);
  const n = notas.length;

  // Base: média com recência ponderada (últimos até 8 jogos pesam mais).
  const window = notas.slice(-8);
  let wsum = 0, num = 0;
  window.forEach((v, i) => { const w = i + 1; num += v * w; wsum += w; });
  const wavg = num / wsum;              // 0–10
  const baseScore = wavg * 10;         // 0–100
  let score = baseScore;

  // Modificador de taxa de defesa (± até ~5 pts).
  const scouts = _mergeScouts(DB.scouts.filter(s => s.goalkeeperId === gkId));
  const sum = k => scouts.reduce((a, s) => a + (+s[k] || 0), 0);
  const def = sum('dad') + sum('dae') + sum('dbd') + sum('dbe') + sum('dc') + sum('d1x1') + sum('esq');
  const gols = sum('gda') + sum('gfa') + sum('gpe') + sum('gfl');
  let defMod = 0;
  if (def + gols >= 8) {
    const taxa = def / (def + gols);   // 0–1
    defMod = (taxa - 0.7) * 16;        // 70% de defesa = neutro
    score += defMod;
  }

  // Modificador de consistência (± até 4 pts): menor variação = mais confiável.
  let consistMod = 0;
  if (n >= 3) {
    const m = notas.reduce((a, b) => a + b, 0) / n;
    const sd = Math.sqrt(notas.reduce((a, v) => a + (v - m) ** 2, 0) / n);
    consistMod = Math.max(-4, Math.min(4, (1.2 - sd) * 3));
    score += consistMod;
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  // Composição da nota (para explicabilidade). As parcelas somam a nota
  // exatamente: a base absorve o arredondamento dos ajustes.
  const defR = Math.round(defMod), consR = Math.round(consistMod);
  const breakdown = [
    { label: 'Base — média recente', value: score - defR - consR, kind: 'base' },
    { label: 'Ajuste de taxa de defesa', value: defR, kind: 'mod', hint: def + gols >= 8 ? null : 'precisa de 8+ finalizações' },
    { label: 'Ajuste de consistência', value: consR, kind: 'mod', hint: n >= 3 ? null : 'precisa de 3+ jogos' },
  ];

  // Tendência (reaproveita _gkTrend em pontos de nota → pontos de rating).
  const t = _gkTrend(gkId);
  const trend = (t && t.status !== 'insuficiente')
    ? { status: t.status, color: t.color, icon: t.icon, delta: Math.round(t.delta * 10) }
    : null;

  // Projeção 6 semanas: inclinação recente por jogo × ~6 jogos, honesta.
  let projection = null;
  if (n >= 4) {
    const slope = _linRegSlope(notas.slice(-Math.min(8, n))); // por jogo, em nota
    // horizonte ~6 jogos, com variação limitada a ±15 pts para manter a estimativa honesta
    const rawDiff = Math.max(-15, Math.min(15, Math.round(slope * 10 * 6)));
    const proj = Math.max(0, Math.min(100, score + rawDiff));
    projection = { value: proj, diff: proj - score };
  }

  // Confiança pela quantidade de jogos.
  const confidence = n >= 6 ? 'alta' : n >= 3 ? 'média' : 'baixa';

  // Fatores (para o "porquê").
  const factors = [
    { label: 'Desempenho médio', pct: Math.round(wavg * 10) },
    { label: 'Taxa de defesa', pct: (def + gols) ? Math.round(def / (def + gols) * 100) : null },
  ];

  // Guarda histórico (deduplicado por dia) para evolução futura.
  // Só persiste para o goleiro efetivamente em foco — chamadas auxiliares
  // (ex.: atributos de pares no radar) passam persist=false p/ não poluir.
  if (persist) try {
    const all = JSON.parse(localStorage.getItem('gkhub_rating_history') || '{}');
    const arr = all[gkId] || [];
    const today = new Date().toISOString().slice(0, 10);
    if (!arr.length || arr[arr.length - 1].d !== today) arr.push({ d: today, s: score });
    else arr[arr.length - 1].s = score;
    all[gkId] = arr.slice(-180);
    localStorage.setItem('gkhub_rating_history', JSON.stringify(all));
  } catch (e) {}

  return { score, tier: _ratingTier(score), trend, projection, confidence, factors, breakdown, games: n, notas };
}

// Sparkline SVG leve das últimas notas.
function _sparkline(vals, color) {
  const v = vals.slice(-12);
  if (v.length < 2) return '';
  const w = 120, h = 30, pad = 3;
  const min = Math.min(...v), max = Math.max(...v), rng = (max - min) || 1;
  const pts = v.map((y, i) => {
    const x = pad + (i / (v.length - 1)) * (w - 2 * pad);
    const yy = h - pad - ((y - min) / rng) * (h - 2 * pad);
    return x.toFixed(1) + ',' + yy.toFixed(1);
  }).join(' ');
  return '<svg viewBox="0 0 ' + w + ' ' + h + '" width="' + w + '" height="' + h + '" style="overflow:visible;">' +
    '<polyline points="' + pts + '" fill="none" stroke="' + color + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
    '</svg>';
}

function renderGKRating(gkId) {
  const card = document.getElementById('perfil-rating-card');
  const el = document.getElementById('perfil-rating');
  if (!card || !el) return;
  const r = computeGKRating(gkId);
  if (r.score == null) { card.style.display = 'none'; return; }
  card.style.display = 'block';
  const c = r.tier.color;
  const circ = 2 * Math.PI * 52;
  const dash = (r.score / 100) * circ;

  const trendChip = r.trend
    ? '<span style="display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:700;color:' + r.trend.color + ';background:' + r.trend.color + '18;border-radius:20px;padding:4px 10px;">' +
        r.trend.icon + ' ' + r.trend.status + (r.trend.delta ? ' (' + (r.trend.delta > 0 ? '+' : '') + r.trend.delta + ')' : '') + '</span>'
    : '<span style="font-size:12px;color:var(--muted);">Tendência: registre 4+ jogos</span>';

  const projLine = r.projection
    ? '<div style="display:flex;align-items:center;gap:8px;margin-top:10px;font-size:13px;">' +
        '<span style="font-size:16px;"><svg class=ic><use href=#i-target></use></svg></span>' +
        '<span>Projeção 6 semanas: <b style="color:' + _ratingTier(r.projection.value).color + ';">' + r.projection.value + '</b> ' +
        '<span style="color:var(--muted);">(' + (r.projection.diff >= 0 ? '+' : '') + r.projection.diff + ' no ritmo atual)</span></span>' +
      '</div>'
    : '';

  const factorsHtml = r.factors.filter(f => f.pct != null).map(f =>
    '<div style="flex:1;min-width:120px;">' +
      '<div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:3px;"><span style="color:var(--muted);">' + f.label + '</span><b>' + f.pct + '</b></div>' +
      '<div style="height:6px;border-radius:4px;background:var(--bg);overflow:hidden;"><div style="height:100%;width:' + Math.min(100, f.pct) + '%;background:' + c + ';border-radius:4px;"></div></div>' +
    '</div>').join('');

  // #3 Explicabilidade: como a nota é formada (base + ajustes = nota).
  const bdRow = (b) => {
    const isBase = b.kind === 'base';
    const val = isBase ? b.value : (b.value > 0 ? '+' + b.value : (b.value < 0 ? b.value : '0'));
    const col = isBase ? 'var(--text)' : (b.value > 0 ? 'var(--success)' : b.value < 0 ? 'var(--error)' : 'var(--muted)');
    return '<div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;padding:4px 0;">' +
      '<span style="color:var(--muted);">' + b.label + (b.hint ? ' <span style="opacity:.7;">(' + b.hint + ')</span>' : '') + '</span>' +
      '<b style="color:' + col + ';font-variant-numeric:tabular-nums;">' + val + '</b></div>';
  };
  const breakdownHtml = r.breakdown
    ? '<details style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border);">' +
        '<summary style="cursor:pointer;font-size:12px;font-weight:700;color:var(--muted);list-style:none;">🧮 Como a nota é formada</summary>' +
        '<div style="margin-top:8px;">' + r.breakdown.map(bdRow).join('') +
          '<div style="display:flex;justify-content:space-between;align-items:center;font-size:13px;padding:8px 0 2px;margin-top:4px;border-top:1px dashed var(--border);">' +
            '<span style="font-weight:700;">GK Rating</span><b style="color:' + c + ';font-size:16px;">' + r.score + '</b></div>' +
        '</div>' +
      '</details>'
    : '';

  el.innerHTML =
    '<div style="display:flex;gap:20px;align-items:center;flex-wrap:wrap;">' +
      // anel com a nota
      '<div style="position:relative;width:130px;height:130px;flex-shrink:0;">' +
        '<svg viewBox="0 0 120 120" style="width:130px;height:130px;transform:rotate(-90deg);">' +
          '<circle cx="60" cy="60" r="52" fill="none" stroke="var(--border)" stroke-width="10"/>' +
          '<circle cx="60" cy="60" r="52" fill="none" stroke="' + c + '" stroke-width="10" stroke-linecap="round" ' +
            'stroke-dasharray="' + dash.toFixed(1) + ' ' + circ.toFixed(1) + '"/>' +
        '</svg>' +
        '<div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;">' +
          '<div style="font-size:40px;font-weight:800;line-height:1;color:' + c + ';">' + r.score + '</div>' +
          '<div style="font-size:10px;color:var(--muted);letter-spacing:.5px;">GK RATING</div>' +
        '</div>' +
      '</div>' +
      // texto ao lado
      '<div style="flex:1;min-width:200px;">' +
        '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px;">' +
          '<span style="font-size:20px;font-weight:800;color:' + c + ';">' + r.tier.label + '</span>' +
          trendChip +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">' +
          _sparkline(r.notas, c) +
          '<span style="font-size:11px;color:var(--muted);">' + r.games + ' jogos · confiança ' + r.confidence + '</span>' +
        '</div>' +
        projLine +
      '</div>' +
    '</div>' +
    '<div style="display:flex;gap:16px;flex-wrap:wrap;margin-top:16px;padding-top:14px;border-top:1px solid var(--border);">' + factorsHtml + '</div>' +
    breakdownHtml +
    (r.confidence === 'baixa' ? '<div style="font-size:11px;color:var(--muted);margin-top:10px;">ℹ️ Poucos jogos — a nota fica mais precisa a cada partida registrada.</div>' : '');
}

// ═══════════════════════════════════════════════════════════
// GOLS EVITADOS (GSAA) — estima a dificuldade de cada chute (xG pós-chute)
// a partir do Mapa de Defesas e compara com os gols realmente sofridos.
// GSAA > 0 = a goleira evitou mais gols do que o esperado.
// ═══════════════════════════════════════════════════════════
function _shotXG(l) {
  // Probabilidade de gol pela COLOCAÇÃO (canto é mais difícil de defender)
  const cornerX = Math.min(l.gx, 1 - l.gx);   // 0 = na trave, .5 = centro
  const cornerY = Math.min(l.gy, 1 - l.gy);   // 0 = travessão/chão, .5 = meio
  const corner = 1 - Math.min(1, cornerX * 1.3 + cornerY * 0.9); // 1 = canto perfeito
  let p = 0.22 + corner * 0.6;                 // 0.22 (centro) .. 0.82 (canto)
  // Distância da origem (gol no centro-baixo da meia-quadra: 0.5, 1.0)
  if (l.ox != null && l.oy != null) {
    const d = Math.hypot(l.ox - 0.5, l.oy - 1);   // 0 = coladinho, ~1 = longe
    p *= Math.max(0.55, Math.min(1.3, 1.28 - d)); // perto aumenta, longe reduz
  }
  return Math.max(0.03, Math.min(0.96, p));
}
function computeGSAA(gkId) {
  const shots = DB.def_lances.filter(l => l.gkId === gkId && l.gx != null);
  if (!shots.length) return { shots: 0 };
  let xg = 0, goals = 0;
  shots.forEach(l => { xg += _shotXG(l); if (l.result === 'gol') goals++; });
  const gsaa = xg - goals;                       // + = evitou mais que o esperado
  return { shots: shots.length, xg: +xg.toFixed(1), goals, gsaa: +gsaa.toFixed(1),
           saved: shots.length - goals, per: +(gsaa / shots.length * 10).toFixed(1) };
}
// Fallback do Gols Evitados quando NÃO há lances mapeados por coordenada:
// usa os contadores do scout (defesas por colocação + gols por origem),
// atribuindo a cada categoria uma probabilidade-base de gol (xG "lite").
// Assim a métrica-carro-chefe funciona para todo mundo, não só quem mapeia.
const _GSAA_SCOUT_DANGER = {
  // Defesas (colocação): quão provável aquele chute é de virar gol num goleiro médio
  saves: { dad: 0.42, dae: 0.42, dbd: 0.32, dbe: 0.32, dc: 0.10, d1x1: 0.50, esq: 0.55 },
  // Gols (origem): probabilidade-base daquele tipo de finalização
  goals: { gda: 0.40, gfa: 0.10, gpe: 0.75, gfl: 0.15 },
};
function computeGSAAFromScouts(gkId) {
  const scouts = _mergeScouts(DB.scouts.filter(s => s.goalkeeperId === gkId));
  if (!scouts.length) return { shots: 0 };
  let xg = 0, goals = 0, shots = 0;
  scouts.forEach(s => {
    for (const k in _GSAA_SCOUT_DANGER.saves) { const n = +s[k] || 0; xg += n * _GSAA_SCOUT_DANGER.saves[k]; shots += n; }
    for (const k in _GSAA_SCOUT_DANGER.goals) { const n = +s[k] || 0; xg += n * _GSAA_SCOUT_DANGER.goals[k]; goals += n; shots += n; }
  });
  if (!shots) return { shots: 0 };
  const gsaa = xg - goals;
  return { shots, xg: +xg.toFixed(1), goals, gsaa: +gsaa.toFixed(1), saved: shots - goals,
           per: +(gsaa / shots * 10).toFixed(1), source: 'scout' };
}
function renderPerfilGSAA(gkId) {
  const card = document.getElementById('perfil-gsaa-card');
  const el = document.getElementById('perfil-gsaa');
  if (!card || !el) return;
  // Prefere o modelo por coordenadas (mais preciso); senão, estima pelo scout.
  let g = computeGSAA(gkId);
  let source = 'mapa';
  if (!g.shots) { g = computeGSAAFromScouts(gkId); source = 'scout'; }
  if (!g.shots) { card.style.display = 'none'; return; }
  card.style.display = 'block';
  const pos = g.gsaa >= 0;
  const col = g.gsaa >= 1 ? '#10B981' : g.gsaa <= -1 ? '#EF4444' : '#94A3B8';
  const txt = pos
    ? `Evitou <b>${g.gsaa}</b> gol(s) além do esperado — desempenho acima da média.`
    : `Sofreu <b>${Math.abs(g.gsaa)}</b> gol(s) a mais que o esperado — abaixo da média nesses lances.`;
  el.innerHTML =
    '<div class="card-header"><span class="card-title">🧤 Gols Evitados (GSAA)</span><span style="font-size:11px;color:var(--muted);">' + (source === 'mapa' ? 'via mapa de defesas' : 'estimado via scout') + '</span></div>' +
    '<div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap;">' +
      '<div style="text-align:center;min-width:96px;">' +
        '<div style="font-size:40px;font-weight:800;line-height:1;color:' + col + ';">' + (pos ? '+' : '') + g.gsaa + '</div>' +
        '<div style="font-size:10px;color:var(--muted);letter-spacing:.5px;">GOLS EVITADOS</div>' +
      '</div>' +
      '<div style="flex:1;min-width:180px;font-size:13px;line-height:1.6;">' + txt +
        '<div style="font-size:11px;color:var(--muted);margin-top:6px;">Baseado em ' + g.shots + ' finalização(ões) ' + (source === 'mapa' ? 'mapeada(s)' : 'do scout') + ' · gols esperados ' + g.xg + ' · sofridos ' + g.goals + '</div>' +
      '</div>' +
    '</div>' +
    '<div style="font-size:11px;color:var(--muted);margin-top:10px;">' +
      (source === 'mapa'
        ? 'A dificuldade de cada chute é estimada pela colocação e distância. Quanto mais lances você mapear (aba Mapa de Defesas), mais preciso fica.'
        : 'Estimado a partir dos contadores do scout (defesas por colocação e gols por origem). Para maior precisão, mapeie os lances na aba Mapa de Defesas.') +
    '</div>';
}

// ═══════════════════════════════════════════════════════════
// #2 RADAR DE PERCENTIS — perfil do goleiro (6 atributos) comparado
// com a MÉDIA do grupo de pares (mesmo naipe e modalidade do clube).
// ═══════════════════════════════════════════════════════════
let perfilRadarChart = null;
function renderPerfilPercentis(gkId) {
  const card = document.getElementById('perfil-percentis-card');
  const canvas = document.getElementById('chart-percentis');
  const sub = document.getElementById('perfil-percentis-sub');
  if (!card || !canvas) return;
  const attrs = _gkCardAttrs(gkId);
  // Sem dados ou sem Chart: destrói o gráfico antigo e esconde o card
  // (evita mostrar o radar do goleiro anterior).
  if (attrs._semDados || typeof Chart === 'undefined') {
    if (perfilRadarChart) { perfilRadarChart.destroy(); perfilRadarChart = null; }
    card.style.display = 'none';
    return;
  }
  const keys = ['DEF', 'REP', 'REF', '1X1', 'CMD', 'MEN'];
  const labels = keys.map(k => _GK_CARD_LABELS[k] || k);
  const gkVals = keys.map(k => attrs[k]);
  // Grupo de pares: mesmo naipe + modalidade, com dados suficientes.
  const mod = _modalidadeOf(gkId), naipe = _naipeOf(gkId);
  const pares = DB.goleiras.filter(g => g.id !== gkId && _modalidadeOf(g.id) === mod && _naipeOf(g.id) === naipe)
    .map(g => _gkCardAttrs(g.id)).filter(a => a && !a._semDados);
  let mediaVals = null;
  if (pares.length) mediaVals = keys.map(k => Math.round(pares.reduce((a, p) => a + p[k], 0) / pares.length));
  if (sub) sub.textContent = pares.length ? ('vs média de ' + pares.length + ' par(es) · ' + (mod === 'beach' ? 'Beach' : 'Futsal') + ' ' + naipe) : 'sem pares com dados p/ comparar';

  const datasets = [{
    label: 'Goleiro(a)', data: gkVals,
    backgroundColor: 'rgba(79,141,247,.22)', borderColor: '#4F8DF7', borderWidth: 2,
    pointBackgroundColor: '#4F8DF7', pointRadius: 3,
  }];
  if (mediaVals) datasets.push({
    label: 'Média do grupo', data: mediaVals,
    backgroundColor: 'rgba(148,163,184,.10)', borderColor: '#94A3B8', borderWidth: 1.5,
    borderDash: [5, 4], pointRadius: 2, pointBackgroundColor: '#94A3B8',
  });
  card.style.display = 'block';
  if (perfilRadarChart) perfilRadarChart.destroy();
  const grid = 'rgba(148,163,184,.18)';
  perfilRadarChart = new Chart(canvas, {
    type: 'radar',
    data: { labels, datasets },
    options: {
      responsive: true, maintainAspectRatio: false,
      scales: { r: {
        min: 40, max: 100, ticks: { stepSize: 15, color: '#94A3B8', backdropColor: 'transparent', font: { size: 9 } },
        grid: { color: grid }, angleLines: { color: grid },
        pointLabels: { color: '#CBD5E1', font: { size: 12, weight: '600' } },
      } },
      plugins: { legend: { labels: { color: '#CBD5E1', boxWidth: 12, font: { size: 11 } }, position: 'bottom' } },
    },
  });
}

// ═══════════════════════════════════════════════════════════
// #4 PLANO DE EVOLUÇÃO — detecta a(s) dimensão(ões) mais fraca(s),
// sugere treinos e mostra o "reteste" (evolução da dimensão no tempo).
// ═══════════════════════════════════════════════════════════
const _GK_DRILLS = {
  DEF: ['Blocagem em série (chutes alternados de média distância)', 'Defesa com deslocamento lateral + recuperação'],
  REP: ['Reposição sob pressão com alvos pontuados', 'Saída de bola curta e longa cronometrada'],
  REF: ['Reação a rebote em parede/prancha', 'Estímulo visual (luz/cor) → defesa rápida'],
  '1X1': ['Redução de ângulo no 1×1', 'Timing de saída aos pés do atacante'],
  CMD: ['Comando de área em bolas altas/cruzamentos', 'Organização de barreira e comunicação'],
  MEN: ['Rotina pré-jogo e gatilhos de foco', 'Simulação de pressão (placar adverso / público)'],
};
// Métrica bruta por scout para uma dimensão (0–1), para medir o "reteste".
function _gkDimSeries(gkId, dim) {
  const scouts = _mergeScouts(DB.scouts.filter(s => s.goalkeeperId === gkId));
  const ordered = [...scouts].sort((a, b) => {
    const pa = DB.partidas.find(p => p.id === a.partidaId), pb = DB.partidas.find(p => p.id === b.partidaId);
    return (pa?.data || '').localeCompare(pb?.data || '');
  });
  const val = (s) => {
    const def = (+s.dad||0)+(+s.dae||0)+(+s.dbd||0)+(+s.dbe||0)+(+s.dc||0)+(+s.d1x1||0)+(+s.esq||0);
    const gols = (+s.gda||0)+(+s.gfa||0)+(+s.gpe||0)+(+s.gfl||0);
    const distC = (+s.dpc||0)+(+s.dmc||0), distT = distC+(+s.dpe||0)+(+s.dme||0);
    switch (dim) {
      case 'DEF': return (def+gols) ? def/(def+gols) : null;
      case 'REP': return distT ? distC/distT : null;
      case 'REF': return def ? ((+s.dad||0)+(+s.dae||0)+(+s.esq||0))/def : null;
      case '1X1': return def ? (+s.d1x1||0)/def : null;
      case 'CMD': return def ? ((+s.int||0)+(+s.sai||0))/def : null;
      case 'MEN': { const nt = calcPerformance(s); return nt != null ? nt/10 : null; }
    }
    return null;
  };
  return ordered.map(val).filter(v => v != null);
}
function _dimReteste(gkId, dim) {
  const s = _gkDimSeries(gkId, dim);
  if (s.length < 2) return null;
  const half = Math.ceil(s.length / 2);
  const ini = s.slice(0, half), fim = s.slice(-half);
  const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
  return (avg(fim) - avg(ini)) * 100; // pontos percentuais
}
function renderPerfilPlano(gkId) {
  const card = document.getElementById('perfil-plano-card');
  const el = document.getElementById('perfil-plano');
  if (!card || !el) return;
  const attrs = _gkCardAttrs(gkId);
  if (attrs._semDados) { card.style.display = 'none'; return; }
  const keys = ['DEF', 'REP', 'REF', '1X1', 'CMD', 'MEN'];
  const fracos = keys.map(k => ({ k, v: attrs[k] })).sort((a, b) => a.v - b.v).slice(0, 2);
  card.style.display = 'block';
  const blocos = fracos.map(f => {
    const nome = _GK_CARD_LABELS[f.k] || f.k;
    const drills = (_GK_DRILLS[f.k] || []).map(d => '<li style="margin:2px 0;">' + _esc(d) + '</li>').join('');
    const rt = _dimReteste(gkId, f.k);
    let reteste;
    if (rt == null) reteste = '<span style="color:var(--muted);">reteste: registre 2+ scouts</span>';
    else {
      const up = rt >= 0.5, down = rt <= -0.5;
      const col = up ? 'var(--success)' : down ? 'var(--error)' : 'var(--muted)';
      const ic = up ? '▲' : down ? '▼' : '▬';
      reteste = '<span style="color:' + col + ';font-weight:700;">' + ic + ' reteste ' + (rt >= 0 ? '+' : '') + rt.toFixed(0) + ' p.p.</span>';
    }
    return '<div style="padding:12px 0;border-top:1px solid var(--border);">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:6px;">' +
        '<span style="font-weight:700;">' + nome + ' <span style="color:var(--muted);font-weight:400;">(' + f.v + ')</span></span>' + reteste +
      '</div>' +
      '<div style="font-size:12px;color:var(--muted);margin-bottom:4px;">Treinos sugeridos:</div>' +
      '<ul style="font-size:13px;margin:0 0 0 18px;padding:0;">' + drills + '</ul>' +
    '</div>';
  }).join('');
  el.innerHTML =
    '<div class="card-header"><span class="card-title"><svg class=ic><use href=#i-target></use></svg> Plano de evolução</span><span style="font-size:11px;color:var(--muted);">pontos a desenvolver</span></div>' +
    '<div style="font-size:12px;color:var(--muted);margin-bottom:2px;">As 2 dimensões mais baixas do perfil, com treinos e o reteste (evolução ao longo dos scouts).</div>' +
    blocos;
}

// ═══════════════════════════════════════════════════════════
// VÍDEO POR EVENTO — clipes (link + minuto + tipo) por goleiro(a),
// para revisar defesas/gols/lances. Guardado localmente (gkhub_clips).
// ═══════════════════════════════════════════════════════════
function _clipsAll() { try { return JSON.parse(localStorage.getItem('gkhub_clips') || '{}'); } catch (e) { return {}; } }
function _clipsSave(o) { try { localStorage.setItem('gkhub_clips', JSON.stringify(o)); } catch (e) {} }
// Acrescenta o timestamp ao link quando é YouTube (abre já no minuto).
function _clipUrlWithTime(url, min) {
  const secs = Math.max(0, Math.round((+min || 0) * 60));
  if (!secs) return url;
  if (/youtu\.be\/|youtube\.com\//i.test(url)) {
    return url + (url.includes('?') ? '&' : '?') + 't=' + secs + 's';
  }
  return url;
}
const _CLIP_TAG_COLOR = { 'Defesa': 'var(--success)', 'Gol sofrido': 'var(--error)', '1×1': 'var(--warning)', 'Reposição': 'var(--primary)', 'Saída': '#8B5CF6', 'Pênalti': '#EC4899', 'Outro': 'var(--muted)' };
function addPerfilClip(gkId) {
  gkId = gkId || _perfilGkId;
  if (!gkId) return;
  const urlEl = document.getElementById('clip-url');
  const minEl = document.getElementById('clip-min');
  const tagEl = document.getElementById('clip-tag');
  const url = (urlEl?.value || '').trim();
  if (!url || !/^https?:\/\//i.test(url)) { toast('Cole um link de vídeo válido (https://…).', 'error'); return; }
  const all = _clipsAll();
  const arr = all[gkId] || [];
  arr.unshift({ id: 'c' + Date.now(), url, min: +minEl?.value || 0, tag: tagEl?.value || 'Outro', ts: Date.now() });
  all[gkId] = arr; _clipsSave(all);
  if (urlEl) urlEl.value = ''; if (minEl) minEl.value = '';
  renderPerfilClips(gkId);
  toast('Clipe adicionado.', 'success');
}
function removePerfilClip(gkId, id) {
  const all = _clipsAll();
  all[gkId] = (all[gkId] || []).filter(c => c.id !== id);
  _clipsSave(all);
  renderPerfilClips(gkId);
}
function renderPerfilClips(gkId) {
  const card = document.getElementById('perfil-clips-card');
  const list = document.getElementById('perfil-clips-list');
  if (!card || !list) return;
  card.style.display = 'block';
  const clips = (_clipsAll()[gkId] || []);
  if (!clips.length) {
    list.innerHTML = '<div style="font-size:12px;color:var(--muted);padding:6px 2px;">Nenhum clipe ainda. Cole um link de vídeo, marque o minuto e o tipo do lance.</div>';
    return;
  }
  list.innerHTML = clips.map(c => {
    const col = _CLIP_TAG_COLOR[c.tag] || 'var(--muted)';
    const mm = c.min ? (Math.floor(c.min) + '′') : '';
    return '<div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--border);">' +
      '<span style="font-size:11px;font-weight:700;color:' + col + ';background:' + col + '1f;border:1px solid ' + col + '55;border-radius:20px;padding:3px 9px;white-space:nowrap;">' + _esc(c.tag) + '</span>' +
      '<a href="' + _esc(_clipUrlWithTime(c.url, c.min)) + '" target="_blank" rel="noopener" style="flex:1;min-width:0;color:var(--primary-text);font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">▶ ' + _esc(c.url) + '</a>' +
      (mm ? '<span style="font-size:12px;color:var(--muted);white-space:nowrap;">' + mm + '</span>' : '') +
      '<button class="btn btn-ghost btn-sm" style="padding:4px 8px;" title="Remover" onclick="removePerfilClip(\'' + _esc(gkId) + '\',\'' + c.id + '\')">✕</button>' +
    '</div>';
  }).join('');
}

// ═══════════════════════════════════════════════════════════
// TREINO DE REAÇÃO — mini-jogo: a bola acende num canto do gol e a
// goleira toca o mais rápido possível. Mede o tempo de reação (ms).
// ═══════════════════════════════════════════════════════════
// Modos baseados na literatura de tempo de reação no esporte e automobilismo (F1):
// SRT (reação simples), largada de F1 (antecipação), Go/No-Go (inibição),
// escolha (Lei de Hick) e visão periférica.
const REACAO_MODES = {
  reflexo:    { label: 'Reflexo', icon: '⚡', rounds: 6, ref: 220, desc: 'Reação simples (SRT): toque no ⚽ assim que ele acender. Referência de elite: ~200 ms; média adulta ~250 ms.' },
  largada:    { label: 'Largada F1', icon: '🏁', rounds: 4, ref: 300, desc: 'As 5 luzes acendem; toque quando APAGAREM. Tocar antes = queima de largada. Pilotos de F1 reagem em ~0,2 s.' },
  gonogo:     { label: 'Vai / Não-vai', icon: '🚦', rounds: 8, ref: 400, acc: true, desc: 'Toque no VERDE (vai) e NÃO toque no VERMELHO (segure). Treina inibição e tomada de decisão.' },
  escolha:    { label: 'Escolha', icon: '🔀', rounds: 6, ref: 430, acc: true, desc: 'A bola tem cor: 🔵 AZUL toque à ESQUERDA, 🔴 VERMELHA à DIREITA (Lei de Hick — decidir custa tempo).' },
  periferico: { label: 'Periférica', icon: '👁️', rounds: 6, ref: 320, desc: 'Olhe no ponto central e toque o alvo que piscar na borda. Treina a visão periférica.' },
  // ── Modos de quadra: o estímulo é para o CORPO, não para o dedo ─────
  cantos:    { label: "Cantos do gol", icon: "🥅", rounds: 8, ref: 700, acc: true, quadra: true,
    zonas: true,
    desc: 'Acende um canto da baliza (as mesmas 5 zonas do heatmap) e ela cai naquele canto. Com o corpo, o tempo inclui o deslocamento — por isso a referência é bem maior que a de um toque de dedo.' },
  audio:     { label: "Comando por áudio", icon: "🔊", rounds: 8, ref: 420, acc: true, quadra: true,
    audio: true, zonas: true,
    desc: 'O comando vem falado ("esquerda alta", "baixa direita"). Dá para treinar de costas para a tela, ou somar carga quando ela já está olhando a bola.' },
  sequencia: { label: "Sequência", icon: "🔢", rounds: 5, ref: 2200, acc: true, quadra: true,
    zonas: true, seq: true,
    desc: 'Dois ou três cantos em ordem; ela repete na mesma ordem. Treina memória de trabalho sob pressão, não só reflexo.' },
  engano:    { label: "Estímulo com engano", icon: "🔁", rounds: 8, ref: 820, acc: true, quadra: true,
    zonas: true, engana: true,
    desc: 'Acende um canto e troca no último instante. Treina parar e corrigir — o que acontece em desvio e rebote.' },
};

/* ── Como o tempo é medido ─────────────────────────────────────────────
   Isto NÃO é detalhe de interface: um tempo medido pelo dedo da goleira na
   tela e um tempo medido pelo técnico encerrando o lance são grandezas
   diferentes — o segundo carrega a reação do próprio técnico e o
   deslocamento dela. Misturar os dois num mesmo recorde faria a atleta
   "piorar" ao trocar de método. Por isso a medição entra na CHAVE do
   recorde e no histórico, e os rankings nunca cruzam as duas.          */
const REACAO_MEDICAO = {
  toque:    { rot: 'Ela toca na tela',   desc: 'Reação pura, sentada ou de pé junto ao aparelho.' },
  tecnico:  { rot: 'Você encerra',       desc: 'Toque em qualquer lugar quando ela completar o movimento. Inclui o deslocamento dela e a sua própria reação.' },
  estimulo: { rot: 'Só estímulo',        desc: 'Sem cronômetro: a ferramenta comanda a série e conta as repetições.' },
};
// As zonas do canto espelham as do heatmap, de propósito: o que ela treina
// e o que o relatório mede passam a falar a mesma língua.
const REACAO_ZONAS = [
  { k:'ae', rot:'ALTA<br>ESQUERDA', fala:'alta esquerda', col:0, row:0 },
  { k:'c',  rot:'CENTRAL',          fala:'central',       col:1, row:0 },
  { k:'ad', rot:'ALTA<br>DIREITA',  fala:'alta direita',  col:2, row:0 },
  { k:'be', rot:'BAIXA<br>ESQUERDA',fala:'baixa esquerda',col:0, row:1 },
  { k:'bd', rot:'BAIXA<br>DIREITA', fala:'baixa direita', col:2, row:1 },
];
let _reac = { gkId: '', mode: 'reflexo', round: 0, times: [], errors: 0, running: false, waiting: false, target: -1, color: '', isGo: true, startTs: 0, lights: 0, phase: '', timers: [],
  medicao: 'toque', quadra: false, zona: '', seq: [], seqIdx: 0, reps: 0, intervalo: [1200, 3200] };
// Estado preservado entre aberturas do modal: o técnico configura uma vez e
// repete a série várias vezes no mesmo treino.
let _reacPrefs = { medicao: null, quadra: null, intervalo: null, rounds: {} };

function _reacCfg() { return REACAO_MODES[_reac.mode] || REACAO_MODES.reflexo; }
// Modo de quadra começa em "você encerra": é o uso real, com a goleira longe
// do aparelho. Modo clássico começa no dedo dela, que é como sempre foi.
function _reacMedicaoPadrao(modo) { return (REACAO_MODES[modo] || {}).quadra ? 'tecnico' : 'toque'; }
function _reacZonaSorteia(exceto) {
  const op = REACAO_ZONAS.filter(z => z.k !== exceto);
  return op[Math.floor(Math.random() * op.length)];
}
function _reacZona(k) { return REACAO_ZONAS.find(z => z.k === k); }
function _reacEspera() {
  const [a, b] = _reac.intervalo;
  return a + Math.random() * Math.max(1, b - a);
}

/* ── Som ───────────────────────────────────────────────────────────────
   Bipe por Web Audio (toca na hora, sem baixar arquivo) e, quando o
   aparelho tem voz em português, o comando falado. Sem voz, o bipe cobre:
   melhor um sinal que todos ouvem do que um recurso que falha em metade
   dos celulares no meio do treino.                                     */
let _reacAudioCtx = null;
function _reacBipe(freq, ms) {
  try {
    _reacAudioCtx = _reacAudioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (_reacAudioCtx.state === 'suspended') _reacAudioCtx.resume();
    const o = _reacAudioCtx.createOscillator(), g = _reacAudioCtx.createGain();
    o.type = 'sine'; o.frequency.value = freq || 880;
    g.gain.setValueAtTime(0.0001, _reacAudioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.35, _reacAudioCtx.currentTime + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, _reacAudioCtx.currentTime + (ms || 120) / 1000);
    o.connect(g); g.connect(_reacAudioCtx.destination);
    o.start(); o.stop(_reacAudioCtx.currentTime + (ms || 120) / 1000 + 0.02);
  } catch (e) {}
}
function _reacVozDisponivel() {
  try {
    return !!(window.speechSynthesis && speechSynthesis.getVoices().some(v => /^pt/i.test(v.lang)));
  } catch (e) { return false; }
}
function _reacFala(texto) {
  if (!_reacVozDisponivel()) { _reacBipe(880, 120); return false; }
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(texto);
    u.lang = 'pt-BR'; u.rate = 1.15; u.volume = 1;
    const v = speechSynthesis.getVoices().find(x => /^pt/i.test(x.lang));
    if (v) u.voice = v;
    speechSynthesis.speak(u);
    return true;
  } catch (e) { _reacBipe(880, 120); return false; }
}

/* ── Tela cheia e tela acesa ───────────────────────────────────────────
   Numa série de oito repetições com intervalo sorteado, o celular apagaria
   sozinho no meio. O Wake Lock evita isso; onde não existe, a série ainda
   roda — só exige que o aparelho esteja com o tempo de tela alto.      */
let _reacWakeLock = null;
async function _reacManterAcesa(ligar) {
  try {
    if (ligar) {
      if ('wakeLock' in navigator && !_reacWakeLock) _reacWakeLock = await navigator.wakeLock.request('screen');
    } else if (_reacWakeLock) { await _reacWakeLock.release(); _reacWakeLock = null; }
  } catch (e) { _reacWakeLock = null; }
}
async function _reacTelaCheia(ligar) {
  const el = document.getElementById('reacao-quadra');
  try {
    if (ligar && el && el.requestFullscreen) await el.requestFullscreen();
    else if (!ligar && document.fullscreenElement) await document.exitFullscreen();
  } catch (e) { /* sem tela cheia o modo ainda funciona, só menor */ }
}

function _reacClear() { (_reac.timers || []).forEach(t => clearTimeout(t)); _reac.timers = []; }
// Todo caminho de saída passa por aqui — inclusive o X do modal. Devolver
// a tela ao normal aqui evita o app ficar sem os botões flutuantes, ou
// preso em tela cheia, porque alguém fechou por um caminho que eu esqueci.
function reacaoStop() {
  _reacClear(); _reac.running = false;
  _mcFabVisivel(true);
  _reacTelaCheia(false); _reacManterAcesa(false);
  try { if (window.speechSynthesis) speechSynthesis.cancel(); } catch (e) {}
}
function _reacaoSetGk(v) { _reac.gkId = v; renderReacao(); }
function reacaoMode(m) { if (_reac.running) return; _reac.mode = m; _reac.times = []; _reac.errors = 0; renderReacao(); }

function openReacao() {
  _reacClear();
  const _modo = _reac.mode || 'reflexo';
  _reac = { gkId: _reac.gkId || (DB.goleiras[0] && DB.goleiras[0].id) || '', mode: _modo, round: 0, times: [], errors: 0, running: false, waiting: false, target: -1, color: '', isGo: true, startTs: 0, lights: 0, phase: '', timers: [],
    medicao: _reacPrefs.medicao || _reacMedicaoPadrao(_modo),
    quadra: _reacPrefs.quadra !== null ? _reacPrefs.quadra : !!(REACAO_MODES[_modo] || {}).quadra,
    zona: '', seq: [], seqIdx: 0, reps: 0,
    intervalo: _reacPrefs.intervalo || [1200, 3200] };
  let modal = document.getElementById('reacao-modal');
  if (!modal) { modal = document.createElement('div'); modal.id = 'reacao-modal'; modal.className = 'modal-backdrop'; document.body.appendChild(modal); }
  modal.innerHTML = `
    <div class="modal" style="max-width:460px;">
      <div class="modal-header"><span class="modal-title"><svg class=ic><use href=#i-lightning></use></svg> Treino de Reação</span><button class="modal-close" onclick="reacaoStop();closeModal('reacao-modal')">&times;</button></div>
      <div class="modal-body" id="reacao-body"></div>
    </div>`;
  openModal('reacao-modal');
  renderReacao();
}

async function reacaoStart() {
  if (!_reac.gkId) { toast('Selecione a goleira.', 'error'); return; }
  _reacClear();
  _reac.round = 0; _reac.times = []; _reac.errors = 0; _reac.reps = 0;
  _reac.zona = ''; _reac.seq = []; _reac.seqIdx = 0;
  _reac.running = true;
  if (_reacCfg().zonas) {
    // O som precisa ser destravado por um gesto do usuário; este clique é
    // esse gesto. Sem o toque mudo aqui, o primeiro bipe da série sairia
    // engasgado ou não sairia — e é justamente o primeiro que importa.
    _reacBipe(440, 25);
    // Os botões flutuantes moram no canto inferior direito — exatamente
    // sobre o "Baixa direita". Com a atleta caindo, um toque errado ali
    // abre um menu no meio do treino.
    _mcFabVisivel(false);
    renderReacao();
    await _reacTelaCheia(true);
    await _reacManterAcesa(true);
  }
  // Contagem antes de começar: o técnico precisa de tempo para largar o
  // aparelho e a goleira para se posicionar.
  if (_reacCfg().zonas) {
    _reac.phase = 'wait'; renderReacao();
    for (let i = 3; i >= 1; i--) {
      _reac.timers.push(setTimeout(() => { _reacBipe(520, 80); }, (3 - i) * 800));
    }
    _reac.timers.push(setTimeout(() => { _reacBipe(900, 180); _reacNext(); }, 2400));
    return;
  }
  _reacNext();
}
function _reacRounds() { return REACAO_MODES[_reac.mode].rounds; }
function _reacNext() {
  if (_reac.round >= _reacRounds()) { _reacFinish(); return; }
  _reac.round++;
  _reac.waiting = true; _reac.target = -1; _reac.color = ''; _reac.startTs = 0; _reac.lights = 0; _reac.phase = 'wait';
  renderReacao();
  const m = _reac.mode;
  if (m === 'largada') {
    // Sequência das 5 luzes, depois apaga num momento aleatório
    for (let i = 1; i <= 5; i++) _reac.timers.push(setTimeout(() => { _reac.lights = i; renderReacao(); }, i * 700));
    const off = 5 * 700 + 300 + Math.random() * 2600;
    _reac.timers.push(setTimeout(() => { _reac.lights = 0; _reac.phase = 'go'; _reac.waiting = false; _reac.startTs = performance.now(); renderReacao(); }, off));
    return;
  }
  /* ── Modos de quadra ────────────────────────────────────────────────
     Aqui o estímulo é para o corpo. O intervalo é sorteado dentro da
     faixa que o técnico escolheu — intervalo fixo vira ritmo, e ritmo a
     goleira antecipa: ela passa a sair antes do sinal e o número deixa de
     medir reação.                                                       */
  if (_reacCfg().zonas) {
    const esperaQ = _reacEspera();
    _reac.timers.push(setTimeout(() => {
      _reac.waiting = false; _reac.phase = 'go';
      if (m === 'sequencia') { _reacMostraSequencia(); return; }
      const z = _reacZonaSorteia();
      _reac.zona = z.k; _reac.startTs = performance.now();
      if (_reacCfg().audio) _reacFala(z.fala); else _reacBipe(760, 90);
      renderReacao();
      // Engano: o canto troca no último instante, e o alvo que vale é o
      // SEGUNDO. É o lance de desvio e rebote, treinado de propósito.
      if (m === 'engano') {
        const trocaEm = 240 + Math.random() * 260;
        _reac.timers.push(setTimeout(() => {
          const z2 = _reacZonaSorteia(z.k);
          _reac.zona = z2.k; _reac.startTs = performance.now();
          if (_reacCfg().audio) _reacFala(z2.fala); else _reacBipe(1080, 110);
          renderReacao();
          _reacAgendaFimDaRodada();
        }, trocaEm));
      } else {
        _reacAgendaFimDaRodada();
      }
    }, esperaQ));
    return;
  }

  const delay = 700 + Math.random() * 1900;
  _reac.timers.push(setTimeout(() => {
    _reac.waiting = false; _reac.phase = 'go'; _reac.startTs = performance.now();
    if (m === 'reflexo') { _reac.target = Math.floor(Math.random() * 9); }
    else if (m === 'periferico') { const outer = [0,1,2,3,5,6,7,8]; _reac.target = outer[Math.floor(Math.random() * outer.length)]; }
    else if (m === 'gonogo') { _reac.isGo = Math.random() < 0.68; _reac.target = Math.floor(Math.random() * 9); _reac.color = _reac.isGo ? 'go' : 'nogo';
      if (!_reac.isGo) _reac.timers.push(setTimeout(() => { _reac.times.push(-1); _reac.target = -1; _reac.phase = 'wait'; setTimeout(_reacNext, 250); }, 1100)); // inibiu com sucesso
      else _reac.timers.push(setTimeout(() => { _reac.errors++; _reac.target = -1; setTimeout(_reacNext, 250); }, 1500)); }
    else if (m === 'escolha') { _reac.color = Math.random() < 0.5 ? 'azul' : 'verm'; }
    renderReacao();
  }, delay));
}
function _reacRecord(ms) { _reac.times.push(ms); _reac.reps++; _reac.target = -1; _reac.zona = ''; _reac.phase = 'wait'; renderReacao(); setTimeout(_reacNext, 320); }
function _reacFalseStart(msg) { _reacClear(); _reac.errors++; toast(msg || 'Cedo demais!', 'error'); _reac.round--; _reac.phase = 'wait'; renderReacao(); setTimeout(_reacNext, 500); }

// Toque genérico: kind = 'cell'|'side'|'go'
/* ── Controles da série ────────────────────────────────────────────── */
function _reacSetMedicao(v) { _reac.medicao = v; _reacPrefs.medicao = v; _reac.times = []; _reac.errors = 0; _reac.reps = 0; renderReacao(); }
function _reacSetIntervalo(i, v) {
  const n = Math.max(300, Math.min(9000, parseInt(v, 10) || 0));
  _reac.intervalo[i] = n;
  if (_reac.intervalo[0] > _reac.intervalo[1]) _reac.intervalo[1] = _reac.intervalo[0] + 200;
  _reacPrefs.intervalo = _reac.intervalo.slice();
  renderReacao();
}
function _reacControlesHTML() {
  if (_reac.running) return '';
  const cfg = _reacCfg();
  const op = (k) => '<option value="' + k + '"' + (_reac.medicao === k ? ' selected' : '') + '>' +
    REACAO_MEDICAO[k].rot + '</option>';
  return '<div style="border:1px solid var(--border);border-radius:10px;padding:10px;margin-bottom:10px;">' +
    '<div style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.6px;margin-bottom:6px;">Como medir</div>' +
    '<select class="form-select" style="width:100%;" onchange="_reacSetMedicao(this.value)">' +
      op('toque') + op('tecnico') + op('estimulo') + '</select>' +
    '<div style="font-size:11px;color:var(--muted);margin-top:6px;">' + REACAO_MEDICAO[_reac.medicao].desc + '</div>' +
    (cfg.zonas
      ? '<div style="display:flex;gap:8px;align-items:end;margin-top:10px;">' +
          '<div style="flex:1;"><label class="form-label" style="font-size:10px;" for="reac-int-min">Intervalo mín. (ms)</label>' +
            '<input class="form-input" id="reac-int-min" type="number" min="300" max="9000" step="100" value="' + _reac.intervalo[0] + '" onchange="_reacSetIntervalo(0,this.value)"></div>' +
          '<div style="flex:1;"><label class="form-label" style="font-size:10px;" for="reac-int-max">máx. (ms)</label>' +
            '<input class="form-input" id="reac-int-max" type="number" min="300" max="9000" step="100" value="' + _reac.intervalo[1] + '" onchange="_reacSetIntervalo(1,this.value)"></div>' +
        '</div>' +
        '<div style="font-size:11px;color:var(--muted);margin-top:6px;">O intervalo é sorteado dentro da faixa. Faixa estreita vira ritmo, e ritmo ela antecipa — sai antes do sinal e o número deixa de medir reação.</div>'
      : '') +
    (cfg.audio && !_reacVozDisponivel()
      ? '<div style="font-size:11px;color:var(--warning);margin-top:8px;">Este aparelho não tem voz em português instalada: o comando sai como bipe, sem dizer o canto. Para o modo falado, use outro aparelho.</div>'
      : '') +
  '</div>';
}

/* ── A tela de quadra ──────────────────────────────────────────────────
   Aparelho apoiado no chão ou na trave, goleira a metros de distância. O
   que vale aqui é o oposto do resto do app: nada de informação, tudo de
   contraste e tamanho. O canto aceso ocupa um terço da tela e o resto
   some, porque ela vai ler isso de relance, caindo.                    */
function _reacQuadraHTML() {
  const cfg = _reacCfg();
  const ativo = _reac.zona;
  const mostrando = _reac.phase === 'mostrando';
  const vale = _reac.phase === 'go';
  const cor = mostrando ? '245,197,66' : '16,185,129';

  const cel = (z) => {
    const on = ativo === z.k;
    const clicavel = _reac.medicao === 'toque' && cfg.zonas;
    return '<button ' + (clicavel ? 'onclick="reacaoQuadraTap(\'' + z.k + '\')"' : 'tabindex="-1"') +
      ' style="border:2px solid ' + (on ? 'rgba(' + cor + ',.9)' : 'rgba(255,255,255,.10)') + ';' +
      'background:' + (on ? 'radial-gradient(circle,rgba(' + cor + ',1),rgba(' + cor + ',.55))' : 'rgba(255,255,255,.03)') + ';' +
      'border-radius:14px;color:' + (on ? '#04121b' : 'rgba(255,255,255,.22)') + ';' +
      'font-weight:900;font-size:clamp(13px,3.4vw,26px);line-height:1.05;cursor:' + (clicavel ? 'pointer' : 'default') + ';' +
      'font-family:var(--font);display:flex;align-items:center;justify-content:center;text-align:center;padding:4px;' +
      'transition:background .04s,border-color .04s;">' + z.rot + '</button>';
  };
  const vazio = '<div style="border-radius:14px;border:2px dashed rgba(255,255,255,.07);"></div>';

  // Em "você encerra", a tela inteira é o botão de parar o cronômetro:
  // o técnico não deve precisar mirar em nada com a atleta caindo.
  const capaClique = (_reac.medicao === 'tecnico' && vale)
    ? '<button onclick="reacaoQuadraTap()" aria-label="Encerrar a repetição" style="position:absolute;inset:0;background:transparent;border:none;cursor:pointer;z-index:5;"></button>' : '';

  let aviso = '';
  if (_reac.phase === 'wait') aviso = 'prepare-se…';
  else if (mostrando) aviso = 'DECORE A ORDEM';
  else if (_reac.mode === 'sequencia') aviso = 'REPITA — ' + (_reac.seqIdx + 1) + 'º de ' + _reac.seq.length;
  else if (_reac.medicao === 'tecnico') aviso = 'toque em QUALQUER lugar quando ela completar';
  else if (_reac.medicao === 'estimulo') aviso = 'repetição ' + _reac.reps;
  else aviso = 'toque no canto aceso';

  // Rodando, a tela de quadra SAI do modal e toma o aparelho inteiro.
  // Dentro do modal ela nasceu espremida e cortada — num celular deitado,
  // apoiado na trave, o estímulo ficava do tamanho de um botão. Parada,
  // fica embutida como prévia, para o técnico conferir antes de largar o
  // aparelho no chão.
  const caixa = _reac.running
    ? 'position:fixed;inset:0;z-index:9999;border-radius:0;padding:12px;'
    : 'position:relative;border-radius:14px;padding:10px;min-height:46vh;';
  return '<div id="reacao-quadra" style="' + caixa + 'background:#05070d;' +
      'display:flex;flex-direction:column;gap:8px;">' +
    capaClique +
    '<div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;color:rgba(255,255,255,.55);">' +
      '<span>' + cfg.icon + ' ' + cfg.label + ' · ' + _reac.round + '/' + _reacRounds() + '</span>' +
      '<button onclick="reacaoEncerrarQuadra()" style="z-index:6;background:rgba(239,68,68,.18);border:1px solid rgba(239,68,68,.5);color:#FCA5A5;border-radius:8px;padding:6px 12px;font-size:12px;font-weight:700;cursor:pointer;font-family:var(--font);">Parar</button>' +
    '</div>' +
    '<div style="flex:1;display:grid;grid-template-columns:1fr 1fr 1fr;grid-template-rows:1fr 1fr;gap:8px;">' +
      cel(REACAO_ZONAS[0]) + cel(REACAO_ZONAS[1]) + cel(REACAO_ZONAS[2]) +
      cel(REACAO_ZONAS[3]) + vazio + cel(REACAO_ZONAS[4]) +
    '</div>' +
    // A baliza embaixo deixa claro que a grade é a boca do gol vista de
    // frente, e não uma grade qualquer de botões.
    '<div style="height:8px;border-radius:4px;background:rgba(255,255,255,.14);"></div>' +
    '<div style="text-align:center;font-size:clamp(11px,2.6vw,15px);font-weight:700;color:' +
      (vale ? 'rgba(255,255,255,.8)' : 'rgba(255,255,255,.4)') + ';">' + aviso + '</div>' +
  '</div>';
}

async function reacaoEncerrarQuadra() {
  reacaoStop();
  await _reacTelaCheia(false);
  await _reacManterAcesa(false);
  _mcFabVisivel(true);
  renderReacao();
}

/* ── Sequência: mostra 2 ou 3 cantos, depois ela repete na ordem ─────── */
function _reacMostraSequencia() {
  const n = 2 + (_reac.round > 2 ? 1 : 0);      // aumenta a carga no meio da série
  _reac.seq = []; _reac.seqIdx = 0;
  let ant = null;
  for (let i = 0; i < n; i++) { const z = _reacZonaSorteia(ant); _reac.seq.push(z.k); ant = z.k; }
  _reac.phase = 'mostrando';
  _reac.seq.forEach((k, i) => {
    _reac.timers.push(setTimeout(() => {
      _reac.zona = k;
      if (_reacCfg().audio) _reacFala(_reacZona(k).fala); else _reacBipe(700 + i * 120, 110);
      renderReacao();
      _reac.timers.push(setTimeout(() => { _reac.zona = ''; renderReacao(); }, 480));
    }, i * 760));
  });
  // Terminada a demonstração, começa a valer o tempo dela.
  _reac.timers.push(setTimeout(() => {
    _reac.phase = 'go'; _reac.seqIdx = 0; _reac.zona = ''; _reac.startTs = performance.now();
    _reacBipe(1200, 150);
    renderReacao();
    _reacAgendaFimDaRodada();
  }, _reac.seq.length * 760 + 260));
}

/* Sem cronômetro, ninguém encerra a repetição: a própria série anda.
   Com cronômetro, há um teto — se ninguém responder, a rodada expira em
   vez de travar o treino com o aparelho no chão.                       */
function _reacAgendaFimDaRodada() {
  if (_reac.medicao === 'estimulo') {
    _reac.timers.push(setTimeout(() => {
      _reac.reps++; _reac.zona = ''; _reac.phase = 'wait'; renderReacao();
      _reac.timers.push(setTimeout(_reacNext, 300));
    }, 1100));
  } else {
    _reac.timers.push(setTimeout(() => {
      if (!_reac.running || _reac.phase !== 'go') return;
      _reac.errors++; _reac.zona = ''; _reac.phase = 'wait';
      toast('Sem resposta nesta repetição.', 'info');
      renderReacao();
      _reac.timers.push(setTimeout(_reacNext, 300));
    }, 6000));
  }
}

// Toque em qualquer lugar da tela de quadra: encerra a repetição.
function reacaoQuadraTap(zonaK) {
  if (!_reac.running || _reac.phase !== 'go') return;
  const ms = Math.round(performance.now() - _reac.startTs);
  const cfg = _reacCfg();

  if (_reac.mode === 'sequencia' && _reac.medicao === 'toque') {
    const esperada = _reac.seq[_reac.seqIdx];
    if (zonaK !== esperada) { _reacClear(); _reac.errors++; toast('Fora de ordem.', 'error');
      _reac.phase = 'wait'; renderReacao(); _reac.timers.push(setTimeout(_reacNext, 400)); return; }
    _reac.seqIdx++;
    if (_reac.seqIdx < _reac.seq.length) { renderReacao(); return; }   // ainda faltam cantos
    _reacClear(); _reacRecord(ms); return;
  }
  // Com o técnico encerrando, o toque é só o cronômetro: não há zona a
  // conferir, porque quem tocou não foi ela.
  if (_reac.medicao === 'toque' && cfg.zonas && zonaK && zonaK !== _reac.zona) {
    _reac.errors++; toast('Canto errado.', 'error'); return;
  }
  _reacClear();
  _reacRecord(ms);
}

function reacaoTap(kind, val) {
  if (!_reac.running) return;
  const m = _reac.mode;
  if (_reac.waiting && m !== 'gonogo') { _reacFalseStart('Cedo demais! Espere o sinal.'); return; }
  if (m === 'largada') { if (_reac.phase !== 'go') return; _reacRecord(Math.round(performance.now() - _reac.startTs)); return; }
  if (m === 'reflexo' || m === 'periferico') {
    if (_reac.target < 0) return;
    if (kind === 'cell' && val === _reac.target) _reacRecord(Math.round(performance.now() - _reac.startTs));
    else { _reac.errors++; toast('Alvo errado!', 'error'); }
    return;
  }
  if (m === 'gonogo') {
    if (_reac.target < 0) return;
    if (_reac.isGo) { if (kind === 'cell' && val === _reac.target) { _reacClear(); _reacRecord(Math.round(performance.now() - _reac.startTs)); } else { _reac.errors++; toast('Célula errada!', 'error'); } }
    else { _reacClear(); _reac.errors++; toast('Era VERMELHO — não devia tocar!', 'error'); _reac.target = -1; _reac.phase = 'wait'; renderReacao(); setTimeout(_reacNext, 300); }
    return;
  }
  if (m === 'escolha') {
    if (!_reac.color) return;
    const correct = (_reac.color === 'azul' && val === 'esq') || (_reac.color === 'verm' && val === 'dir');
    if (kind === 'side' && correct) _reacRecord(Math.round(performance.now() - _reac.startTs));
    else { _reac.errors++; toast('Lado errado!', 'error'); }
    return;
  }
}

function _reacLevel(avg, ref) {
  if (avg <= ref) return { t: 'Elite', c: '#F5C542' };
  if (avg <= ref * 1.15) return { t: 'Muito bom', c: '#10B981' };
  if (avg <= ref * 1.35) return { t: 'Bom', c: '#3B82F6' };
  return { t: 'Treine mais', c: '#94A3B8' };
}
function _reacFinish() {
  _reacClear(); _reac.running = false;
  _reacTelaCheia(false); _reacManterAcesa(false);
  _mcFabVisivel(true);
  _reacBipe(640, 90);
  _reac.timers.push(setTimeout(() => _reacBipe(880, 220), 130));
  // Sem cronômetro não há tempo para guardar. Gravar um zero, ou tratar a
  // série como se tivesse medido algo, poluiria o recorde dela com um
  // número que ninguém mediu.
  if (_reac.medicao === 'estimulo') {
    toast('Série concluída: ' + _reac.reps + ' repetição(ões).', 'success');
    renderReacao();
    return;
  }
  const valid = _reac.times.filter(t => t > 0);
  const avg = valid.length ? Math.round(valid.reduce((a, b) => a + b, 0) / valid.length) : 0;
  const cfg = REACAO_MODES[_reac.mode];
  const totalTries = _reacRounds();
  const acc = Math.round(((_reac.times.filter(t => t !== 0).length - _reac.errors) / totalTries) * 100);
  if (avg > 0) {
    const gk = DB.goleiras.find(g => g.id === _reac.gkId);
    // Histórico (evolução ao longo do tempo)
    try {
      const h = DB.reacao_hist;
      // `medicao` viaja com o número. Um tempo medido pelo dedo dela e um
      // medido pelo técnico encerrando o lance não são a mesma grandeza —
      // o segundo carrega a reação do técnico e o deslocamento dela. Sem
      // esta marca, trocar de método faria a atleta "piorar" no gráfico
      // sem ter piorado em nada.
      const hrec = { id: _uid(), gkId: _reac.gkId, mode: _reac.mode, medicao: _reac.medicao,
                     quadra: !!_reac.quadra, avg, acc: Math.max(0, acc), ts: Date.now() };
      h.push(hrec); DB.saveReacaoHist(h.slice(-300));
      cloudSet('reacao_hist', hrec);
    } catch (e) {}
    // A medição entra na CHAVE do recorde: cada método tem o seu, e eles
    // nunca disputam entre si.
    const id = _reac.gkId + '_' + _reac.mode + '_' + _reac.medicao;
    const list = DB.reacao; const i = list.findIndex(x => x.id === id);
    const prev = i >= 0 ? list[i] : null;
    if (!prev || avg < prev.bestAvg) {
      const rec = { id, gkId: _reac.gkId, mode: _reac.mode, medicao: _reac.medicao,
                    nome: gk ? gk.nome : '—', bestAvg: avg, acc: Math.max(0, acc), ts: Date.now() };
      if (i >= 0) list[i] = rec; else list.push(rec);
      DB.saveReacao(list);
      try { cloudSet('reacao', rec); } catch (e) {}
      if (prev) toast('🏆 Novo recorde em ' + cfg.label + ': ' + avg + ' ms!', 'success');
    }
  }
  renderReacao();
}

function renderReacao() {
  const body = document.getElementById('reacao-body');
  if (!body) return;
  const cfg = REACAO_MODES[_reac.mode];
  const gkOpts = DB.goleiras.map(g => `<option value="${g.id}" ${g.id === _reac.gkId ? 'selected' : ''}>${_esc(g.nome)}</option>`).join('');
  const modeSel = `<select class="form-select" style="width:100%;margin-bottom:8px;" onchange="reacaoMode(this.value)" ${_reac.running ? 'disabled' : ''}>` +
    // Modo sem motor não aparece no seletor: melhor ausente do que presente
    // e quebrado na mão de quem está treinando.
    Object.keys(REACAO_MODES).filter(k => REACAO_MODES[k].pronto !== false).map(k => `<option value="${k}" ${_reac.mode === k ? 'selected' : ''}>${REACAO_MODES[k].icon} ${REACAO_MODES[k].label}</option>`).join('') +
    `</select>`;

  // Área de jogo por modo
  let play = '';
  if (cfg.zonas) { play = _reacQuadraHTML(); }
  else if (_reac.mode === 'largada') {
    const lightRow = Array.from({ length: 5 }, (_, i) =>
      `<div style="width:34px;height:34px;border-radius:50%;background:${_reac.lights > i ? '#EF4444' : 'rgba(255,255,255,.08)'};box-shadow:${_reac.lights > i ? '0 0 12px #EF4444' : 'none'};"></div>`
    ).join('');
    const go = _reac.phase === 'go';
    play = `<div style="text-align:center;">
      <div style="display:flex;gap:10px;justify-content:center;margin-bottom:14px;">${lightRow}</div>
      <div onclick="reacaoTap('go')" style="height:150px;border-radius:12px;cursor:pointer;display:flex;align-items:center;justify-content:center;font-size:22px;font-weight:800;background:${go ? 'radial-gradient(circle,#10B981,#0a7a4f)' : 'var(--card-2)'};color:#fff;">${go ? 'TOQUE!' : (_reac.running ? 'aguarde apagar…' : 'toque quando apagar')}</div>
    </div>`;
  } else if (_reac.mode === 'escolha') {
    const ball = _reac.color === 'azul' ? '🔵' : _reac.color === 'verm' ? '🔴' : '';
    play = `<div style="text-align:center;">
      <div style="height:110px;display:flex;align-items:center;justify-content:center;font-size:60px;background:var(--card-2);border-radius:12px;margin-bottom:10px;">${ball}</div>
      <div style="display:flex;gap:10px;">
        <button onclick="reacaoTap('side','esq')" style="flex:1;padding:18px;border-radius:12px;border:2px solid #3B82F6;background:rgba(59,130,246,.15);color:#93C5FD;font-weight:800;font-size:15px;cursor:pointer;font-family:var(--font);">◀ ESQUERDA (azul)</button>
        <button onclick="reacaoTap('side','dir')" style="flex:1;padding:18px;border-radius:12px;border:2px solid #EF4444;background:rgba(239,68,68,.15);color:#FCA5A5;font-weight:800;font-size:15px;cursor:pointer;font-family:var(--font);">DIREITA (verm) ▶</button>
      </div></div>`;
  } else {
    // Grades 3x3 (reflexo / gonogo / periferico)
    const center = _reac.mode === 'periferico';
    const cellBg = i => {
      if (i === _reac.target) {
        if (_reac.mode === 'gonogo') return _reac.isGo ? 'radial-gradient(circle,#10B981,#0a7a4f)' : 'radial-gradient(circle,#EF4444,#8f1d1d)';
        return 'radial-gradient(circle,#F5C542,#E0A000)';
      }
      return 'var(--card-2)';
    };
    const cellContent = i => {
      if (i === _reac.target) return _reac.mode === 'gonogo' ? (_reac.isGo ? '⚽' : '🛑') : '⚽';
      if (center && i === 4) return '<span style="color:var(--muted);font-size:14px;">+</span>';
      return '';
    };
    play = '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;max-width:340px;margin:0 auto;background:var(--border-h);padding:6px;border-radius:10px;border:3px solid var(--border-h);">' +
      Array.from({ length: 9 }, (_, i) =>
        `<div onclick="reacaoTap('cell',${i})" style="aspect-ratio:1;border-radius:8px;background:${cellBg(i)};cursor:pointer;display:flex;align-items:center;justify-content:center;font-size:26px;transition:background .05s;">${cellContent(i)}</div>`
      ).join('') + '</div>';
  }

  // Status
  const valid = _reac.times.filter(t => t > 0);
  const avg = valid.length ? Math.round(valid.reduce((a, b) => a + b, 0) / valid.length) : 0;
  let status;
  if (_reac.running) {
    status = `<div style="text-align:center;font-size:13px;margin:8px 0;color:var(--muted);">Rodada ${_reac.round}/${_reacRounds()}${_reac.waiting ? ' · prepare-se…' : ''}</div>`;
  } else if (avg) {
    const lvl = _reacLevel(avg, cfg.ref);
    status = `<div style="text-align:center;margin:8px 0;"><span style="font-size:22px;font-weight:800;color:${lvl.c};">${avg} ms</span> <span style="font-size:12px;color:${lvl.c};font-weight:700;">${lvl.t}</span>${cfg.acc ? `<div style="font-size:11px;color:var(--muted);">precisão ${Math.max(0, Math.round(((_reacRounds() - _reac.errors) / _reacRounds()) * 100))}%</div>` : ''}<div style="font-size:11px;color:var(--muted);">referência do modo: ${cfg.ref} ms</div></div>`;
  } else {
    status = `<div style="font-size:12px;color:var(--muted);margin:8px 0;text-align:center;">${cfg.desc}</div>`;
  }

  // Registros antigos não têm `medicao`: nasceram do dedo da goleira na
  // tela, que era o único jeito. Tratá-los como 'toque' mantém o histórico
  // dela íntegro em vez de somi-lo ou de misturá-lo com o método novo.
  const _med = r => r.medicao || 'toque';
  const ranking = DB.reacao.filter(r => r.mode === _reac.mode && _med(r) === _reac.medicao)
    .sort((a, b) => a.bestAvg - b.bestAvg).slice(0, 5);
  const hist = DB.reacao_hist.filter(h => h.gkId === _reac.gkId && h.mode === _reac.mode && _med(h) === _reac.medicao)
    .sort((a, b) => a.ts - b.ts);

  body.innerHTML =
    `<select class="form-select" style="width:100%;margin-bottom:10px;" onchange="_reacaoSetGk(this.value)" ${_reac.running ? 'disabled' : ''}><option value="">— goleira —</option>${gkOpts}</select>` +
    `<div style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.6px;margin-bottom:4px;">Estilo de exercício</div>` +
    modeSel + _reacControlesHTML() +
    status + play +
    `<button class="btn btn-primary" style="width:100%;margin-top:14px;" onclick="reacaoStart()" ${_reac.running ? 'disabled' : ''}>${avg && !_reac.running ? '↻ Repetir' : '▶ Começar'}</button>` +
    (hist.length >= 2 && !_reac.running ? `<div style="margin-top:16px;"><div style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.6px;margin-bottom:6px;"><svg class=ic><use href=#i-trend-up></use></svg> Evolução (${cfg.label})</div><div style="height:130px;"><canvas id="reac-evol"></canvas></div></div>` : '') +
    (ranking.length ? `<div style="margin-top:16px;"><div style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.6px;margin-bottom:6px;"><svg class=ic><use href=#i-trophy></use></svg> Recordes — ${cfg.label}` +
      // O rótulo da medição no título não é enfeite: sem ele, dois rankings
      // de grandezas diferentes parecem o mesmo ranking.
      `<span style="font-weight:600;text-transform:none;letter-spacing:0;"> · ${REACAO_MEDICAO[_reac.medicao].rot.toLowerCase()}</span></div>` +
      ranking.map((r, i) => `<div style="display:flex;gap:8px;font-size:13px;padding:4px 0;border-bottom:1px solid rgba(255,255,255,.05);"><span style="width:20px;color:var(--muted);">${i + 1}º</span><span style="flex:1;">${_esc(r.nome)}</span><b>${r.bestAvg} ms</b></div>`).join('') + '</div>' : '');

  // Gráfico de evolução (após o HTML estar no DOM)
  if (hist.length >= 2 && !_reac.running) {
    try {
      if (_reacChart) { _reacChart.destroy(); _reacChart = null; }
      const cv = document.getElementById('reac-evol');
      if (cv && typeof Chart !== 'undefined') {
        const last = hist.slice(-15);
        const ctx = cv.getContext('2d');
        const grad = ctx.createLinearGradient(0, 0, 0, 130);
        grad.addColorStop(0, 'rgba(59,130,246,.35)'); grad.addColorStop(1, 'rgba(59,130,246,0)');
        _reacChart = new Chart(ctx, {
          type: 'line',
          data: { labels: last.map(h => new Date(h.ts).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })),
            datasets: [{ data: last.map(h => h.avg), borderColor: '#3B82F6', backgroundColor: grad, fill: true, tension: .35, pointRadius: 2, borderWidth: 2 },
              { data: last.map(() => cfg.ref), borderColor: 'rgba(245,197,66,.7)', borderDash: [4, 4], pointRadius: 0, borderWidth: 1.5, fill: false }] },
          options: { responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false }, tooltip: { callbacks: { label: it => it.datasetIndex === 1 ? 'Referência ' + cfg.ref + ' ms' : it.formattedValue + ' ms' } } },
            scales: { y: { ticks: { color: 'rgba(148,163,184,.8)', font: { size: 9 } }, grid: { color: 'rgba(148,163,184,.12)' } }, x: { ticks: { color: 'rgba(148,163,184,.8)', font: { size: 8 }, maxTicksLimit: 6 }, grid: { display: false } } } }
        });
      }
    } catch (e) {}
  }
}
let _reacChart = null;

// ═══════════════════════════════════════════════════════════
// CARD DIGITAL DO GOLEIRO — cartão estilo FIFA (foto + nota + atributos)
// com QR, exportável como imagem para compartilhar/imprimir.
// ═══════════════════════════════════════════════════════════
function _gkCardAttrs(gkId) {
  const scouts = _mergeScouts(DB.scouts.filter(s => s.goalkeeperId === gkId));
  const sum = k => scouts.reduce((a, s) => a + (+s[k] || 0), 0);
  const def = sum('dad') + sum('dae') + sum('dbd') + sum('dbe') + sum('dc') + sum('d1x1') + sum('esq');
  const gols = sum('gda') + sum('gfa') + sum('gpe') + sum('gfl');
  const distC = sum('dpc') + sum('dmc'), distT = distC + sum('dpe') + sum('dme');
  const scale = r => Math.max(45, Math.min(99, Math.round(45 + Math.max(0, Math.min(1, r)) * 54)));
  const taxaDef = (def + gols) > 0 ? def / (def + gols) : 0.7;
  const taxaDist = distT > 0 ? distC / distT : 0.6;
  // Sem nenhuma ação registrada não há base p/ atributos — não inventar números.
  const semDados = scouts.length === 0 || (def + gols + distT) === 0;
  return {
    _semDados: semDados,
    DEF: scale(taxaDef),
    REP: scale(taxaDist),
    REF: scale((sum('dad') + sum('dae') + sum('esq')) / Math.max(1, def)),
    '1X1': scale(sum('d1x1') / Math.max(1, def) * 1.6),
    CMD: scale((sum('int') + sum('sai')) / Math.max(6, def)),
    MEN: scale(0.55 + ((typeof computeGKRating === 'function' ? (computeGKRating(gkId, false).score ?? 60) : 60) / 100) * 0.45),
  };
}
// Rótulos legíveis dos atributos do card (evita siglas crípticas).
const _GK_CARD_LABELS = { DEF: 'Defesa', REP: 'Reposição', REF: 'Reflexo', '1X1': '1×1', CMD: 'Comando', MEN: 'Mental' };
function openGkCard(gkId) {
  gkId = gkId || _perfilGkId;
  const gk = DB.goleiras.find(g => g.id === gkId);
  if (!gk) { toast('Selecione uma goleira.', 'error'); return; }
  const rating = (typeof computeGKRating === 'function') ? computeGKRating(gkId, false) : { score: null };
  const attrs = _gkCardAttrs(gkId);
  const semDados = attrs._semDados;
  let overall = rating.score != null ? rating.score : Math.round(Object.values(attrs).filter(v => typeof v === 'number').reduce((a, b) => a + b, 0) / 6);
  overall = Math.min(99, Math.round(overall)); // escala 0–99, igual aos atributos
  const idade = (typeof calcIdade === 'function') ? calcIdade(gk.nasc) : '';
  let modal = document.getElementById('gkcard-modal');
  if (!modal) { modal = document.createElement('div'); modal.id = 'gkcard-modal'; modal.className = 'modal-backdrop'; document.body.appendChild(modal); }
  const foto = (gk.foto && String(gk.foto).startsWith('data:image/')) ? gk.foto : '';
  // Fallback sem foto: iniciais grandes (consistente com o resto do app), não boneco.
  const heroFallback = `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;">
    <span style="font-size:96px;font-weight:800;letter-spacing:2px;color:rgba(255,255,255,.9);">${_esc(_gkInitials(gk.nome))}</span></div>`;
  // Atributos: valores reais quando há dados; senão "—" + aviso claro.
  const attrHtml = Object.keys(attrs).filter(k => k !== '_semDados').map(k =>
    `<div style="display:flex;justify-content:space-between;font-size:13px;padding:2px 0;"><span style="opacity:.85;">${_GK_CARD_LABELS[k] || k}</span><b>${semDados ? '—' : attrs[k]}</b></div>`
  ).join('');
  modal.innerHTML = `
    <div class="modal" style="max-width:380px;background:transparent;box-shadow:none;padding:0;">
      <div style="display:flex;justify-content:flex-end;margin-bottom:8px;"><button class="modal-close" style="color:#fff;" onclick="closeModal('gkcard-modal')">&times;</button></div>
      <div id="gkcard-el" style="width:320px;margin:0 auto;border-radius:18px;overflow:hidden;background:linear-gradient(160deg,#22456b 0%,#12294080 40%,#0a1826 100%);border:2px solid #F5C542;color:#fff;font-family:var(--font);position:relative;">
        <!-- Hero: foto grande -->
        <div style="position:relative;height:230px;background:radial-gradient(circle at 50% 25%,#2c5580,#0d2136);overflow:hidden;">
          ${foto
            ? `<img id="gkcard-photo" src="${_imgSrc(foto)}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:top center;">`
            : heroFallback}
          <div style="position:absolute;inset:0;background:linear-gradient(180deg,rgba(10,24,38,0) 55%,rgba(10,24,38,.95) 100%);"></div>
          <!-- Nota + posição -->
          <div style="position:absolute;top:12px;left:14px;text-shadow:0 2px 6px rgba(0,0,0,.6);">
            <div style="font-size:52px;font-weight:900;line-height:.85;color:#F5C542;">${semDados ? '—' : overall}</div>
            <div style="font-size:15px;font-weight:800;letter-spacing:2px;">GOL</div>
            ${idade ? `<div style="font-size:11px;opacity:.85;margin-top:2px;">${idade} anos</div>` : ''}
          </div>
        </div>
        <!-- Nome -->
        <div style="text-align:center;font-size:20px;font-weight:800;letter-spacing:.5px;padding:0 12px 6px;">${_esc((gk.nome || '').toUpperCase())}</div>
        <div style="text-align:center;font-size:11px;opacity:.8;padding-bottom:8px;border-bottom:1px solid rgba(245,197,66,.35);margin:0 16px;">${_esc(gk.equipe || _clubName())}${gk.modalidade === 'beach' ? ' · Beach' : ' · Futsal'}</div>
        <!-- Atributos + QR -->
        <div style="display:flex;gap:14px;padding:10px 18px 16px;">
          <div style="flex:1;">${attrHtml}</div>
          <div style="display:flex;flex-direction:column;align-items:center;justify-content:flex-end;">
            <div id="gkcard-qr" style="background:#fff;padding:5px;border-radius:6px;line-height:0;"></div>
            <div style="font-size:8px;opacity:.7;margin-top:4px;">GK HUB</div>
          </div>
        </div>
        ${semDados ? `<div style="text-align:center;font-size:11px;color:#F5C542;background:rgba(245,197,66,.12);padding:7px 12px;"><svg class=ic><use href=#i-warning></use></svg> Dados insuficientes — registre scouts para calcular os atributos.</div>` : ''}
      </div>
      <div style="display:flex;gap:8px;max-width:320px;margin:12px auto 0;">
        <button class="btn btn-ghost" id="gkcard-share-btn" style="flex:1;" onclick="compartilharGkCard('${_esc(gk.nome)}')"><svg class=ic><use href=#i-share-network></use></svg> Compartilhar</button>
        <button class="btn btn-primary" style="flex:1;" onclick="baixarGkCard('${_esc(gk.nome)}')"><svg class=ic><use href=#i-download-simple></use></svg> Baixar</button>
      </div>
    </div>`;
  openModal('gkcard-modal');
  // Some com "Compartilhar" onde não há Web Share de arquivos (ex.: desktop) → sobra "Baixar".
  try {
    const canShareFiles = !!(navigator.canShare && navigator.canShare({ files: [new File([new Blob()], 'x.png', { type: 'image/png' })] }));
    const sb = document.getElementById('gkcard-share-btn');
    if (sb && !canShareFiles) sb.style.display = 'none';
  } catch (e) { const sb = document.getElementById('gkcard-share-btn'); if (sb) sb.style.display = 'none'; }
  // QR (link do app) — se a lib carregou
  try {
    const qrEl = document.getElementById('gkcard-qr');
    if (qrEl && typeof QRCode !== 'undefined') {
      qrEl.innerHTML = '';
      new QRCode(qrEl, { text: (location.origin + location.pathname), width: 56, height: 56, correctLevel: QRCode.CorrectLevel.M });
    } else if (qrEl) { qrEl.style.display = 'none'; }
  } catch (e) {}
}
// Gera o PNG do card e entrega o canvas ao callback (aguarda a foto carregar).
function _gkCardCanvas(cb) {
  const el = document.getElementById('gkcard-el');
  if (!el || typeof html2canvas === 'undefined') { toast('Recurso de imagem indisponível offline. Tente online.', 'error'); return; }
  const doCapture = () => {
    html2canvas(el, { backgroundColor: null, scale: 2, useCORS: true, allowTaint: true })
      .then(cb)
      .catch(() => toast('Não foi possível gerar a imagem.', 'error'));
  };
  const img = document.getElementById('gkcard-photo');
  if (img && !img.complete) { img.onload = doCapture; img.onerror = doCapture; }
  else doCapture();
}
function baixarGkCard(nome) {
  toast('Gerando imagem…', 'info');
  _gkCardCanvas(canvas => {
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = 'card_' + String(nome || 'goleira').replace(/\s+/g, '_') + '.png';
    document.body.appendChild(a); a.click(); a.remove();
  });
}
// Compartilha o card via folha nativa do sistema (Web Share API com arquivo);
// se não houver suporte, cai para o download.
function compartilharGkCard(nome) {
  const fname = 'card_' + String(nome || 'goleira').replace(/\s+/g, '_') + '.png';
  toast('Gerando imagem…', 'info');
  _gkCardCanvas(canvas => {
    canvas.toBlob(async (blob) => {
      if (!blob) { return baixarGkCard(nome); }
      const file = new File([blob], fname, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: 'Card — ' + (nome || 'Goleiro(a)'), text: 'Card de desempenho · GK Hub' });
        } catch (e) { /* usuário cancelou: sem erro */ }
      } else {
        // sem suporte a compartilhar arquivo → baixa
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = fname;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      }
    }, 'image/png');
  });
}

// ═══════════════════════════════════════════════════════════
// CARD DE PÓS-JOGO (estilo Sofascore) — imagem pra redes com os
// números do goleiro naquela partida. Exportável / compartilhável.
// ═══════════════════════════════════════════════════════════
function _pgNotaColor(n) {
  if (n == null) return '#94A3B8';
  if (n >= 9) return '#F5C542';
  if (n >= 8) return '#10B981';
  if (n >= 7) return 'var(--info)';
  if (n >= 5) return '#F59E0B';
  return '#EF4444';
}
function _pgStats(gkId, partidaId) {
  const scouts = _mergeScouts(DB.scouts.filter(s => s.goalkeeperId === gkId && (partidaId ? s.partidaId === partidaId : true)));
  const sum = k => scouts.reduce((a, s) => a + (+s[k] || 0), 0);
  const def = sum('dad') + sum('dae') + sum('dbd') + sum('dbe') + sum('dc') + sum('d1x1') + sum('esq');
  const gols = sum('gda') + sum('gfa') + sum('gpe') + sum('gfl');
  const distC = sum('dpc') + sum('dmc'), distT = distC + sum('dpe') + sum('dme');
  let xg = 0; scouts.forEach(s => { for (const k in _GSAA_SCOUT_DANGER.saves) xg += (+s[k] || 0) * _GSAA_SCOUT_DANGER.saves[k]; for (const k in _GSAA_SCOUT_DANGER.goals) xg += (+s[k] || 0) * _GSAA_SCOUT_DANGER.goals[k]; });
  const notas = scouts.map(calcPerformance).filter(n => n != null);
  const nota = notas.length ? Math.round((notas.reduce((a, b) => a + b, 0) / notas.length) * 10) / 10 : null;
  return {
    def, gols,
    taxaDef: (def + gols) ? Math.round(def / (def + gols) * 100) : null,
    distPct: distT ? Math.round(distC / distT * 100) : null,
    umXum: sum('d1x1'), cmd: sum('int') + sum('sai'),
    gsaa: (def + gols) ? Math.round((xg - gols) * 10) / 10 : null,
    nota,
    zonas: { dae: sum('dae'), dc: sum('dc'), dad: sum('dad'), dbe: sum('dbe'), d1x1: sum('d1x1'), dbd: sum('dbd') },
  };
}
function _pgZoneGrid(z) {
  const cells = [['dae', 'Alta E'], ['dc', 'Central'], ['dad', 'Alta D'], ['dbe', 'Baixa E'], ['d1x1', '1×1'], ['dbd', 'Baixa D']];
  const max = Math.max(1, ...Object.values(z));
  const inner = cells.map(([k, lbl]) => {
    const v = z[k] || 0; const a = 0.12 + (v / max) * 0.78;
    return '<div style="background:rgba(34,211,238,' + a.toFixed(2) + ');border:1px solid rgba(255,255,255,.06);border-radius:6px;padding:8px 4px;text-align:center;">' +
      '<div style="font-size:18px;font-weight:800;line-height:1;">' + v + '</div>' +
      '<div style="font-size:8px;opacity:.7;letter-spacing:.3px;margin-top:2px;">' + lbl + '</div></div>';
  }).join('');
  return '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:5px;">' + inner + '</div>';
}
function openPostGameCard(gkId, partidaId) {
  const gk = DB.goleiras.find(g => g.id === gkId);
  if (!gk) { toast('Selecione o(a) goleiro(a).', 'error'); return; }
  const p = partidaId ? DB.partidas.find(x => x.id === partidaId) : null;
  const st = _pgStats(gkId, partidaId);
  if (st.def + st.gols === 0 && st.nota == null) { toast('Sem scout desta partida para gerar o card.', 'info'); return; }
  const nCol = _pgNotaColor(st.nota);
  const comp = (p && p.competicao) || _clubName() || 'GK Hub';
  const dataStr = (p && p.data) ? formatDate(p.data) : '';
  const adv = p ? p.adversario : '';
  let placar = '';
  if (p && p.gf != null && p.gc != null) {
    const r = p.gf > p.gc ? 'V' : p.gf < p.gc ? 'D' : 'E';
    const rc = r === 'V' ? '#10B981' : r === 'D' ? '#EF4444' : '#F59E0B';
    placar = '<span style="color:' + rc + ';font-weight:800;">' + r + ' ' + p.gf + '×' + p.gc + '</span>';
  } else placar = '—';
  const rows = [
    ['RESULTADO' + (adv ? ' · ' + _esc(adv) : ''), placar],
    ['DEFESAS', st.def],
    ['GOLS SOFRIDOS', st.gols],
    ['% DE DEFESA', st.taxaDef != null ? st.taxaDef + '%' : '—'],
    ['DISTRIBUIÇÃO', st.distPct != null ? st.distPct + '%' : '—'],
    ['DEFESAS 1×1', st.umXum],
    ['SAÍDAS / INTERCEPT.', st.cmd],
    ['GOLS EVITADOS', st.gsaa != null ? (st.gsaa >= 0 ? '+' : '') + st.gsaa : '—'],
  ];
  const rowsHtml = rows.map(([l, v], i) =>
    '<div style="display:flex;justify-content:space-between;align-items:center;padding:9px 0;' + (i ? 'border-top:1px solid rgba(255,255,255,.10);' : '') + '">' +
      '<span style="font-size:12px;letter-spacing:.6px;opacity:.85;">' + l + '</span>' +
      '<b style="font-size:15px;font-variant-numeric:tabular-nums;">' + v + '</b></div>').join('');
  const logo = _clubLogo();
  let modal = document.getElementById('pgcard-modal');
  if (!modal) { modal = document.createElement('div'); modal.id = 'pgcard-modal'; modal.className = 'modal-backdrop'; document.body.appendChild(modal); }
  modal.innerHTML =
    '<div class="modal" style="max-width:400px;background:transparent;box-shadow:none;padding:0;">' +
      '<div style="display:flex;justify-content:flex-end;margin-bottom:8px;"><button class="modal-close" style="color:#fff;" onclick="closeModal(\'pgcard-modal\')">&times;</button></div>' +
      '<div id="pgcard-el" style="width:360px;margin:0 auto;border-radius:16px;overflow:hidden;background:#0B1120;color:#fff;font-family:var(--font);padding:20px;position:relative;">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;font-size:10px;letter-spacing:1px;opacity:.75;text-transform:uppercase;">' +
          '<span>' + _esc(comp) + (dataStr ? ' · ' + dataStr : '') + '</span><span style="color:' + nCol + ';">▸▸▸ pós-jogo</span>' +
        '</div>' +
        '<div style="display:flex;justify-content:space-between;align-items:flex-end;margin:10px 0 14px;gap:10px;">' +
          '<div style="font-size:30px;font-weight:800;line-height:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + _esc(gk.nome) + '</div>' +
          '<div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">' +
            '<span style="width:22px;height:22px;border-radius:5px;background:' + nCol + ';display:inline-block;"></span>' +
            '<span style="font-size:34px;font-weight:900;line-height:1;color:' + nCol + ';">' + (st.nota != null ? st.nota.toFixed(1) : '—') + '</span>' +
          '</div>' +
        '</div>' +
        '<div style="font-size:9px;letter-spacing:.5px;opacity:.6;text-transform:uppercase;margin-bottom:6px;">Defesas por zona</div>' +
        _pgZoneGrid(st.zonas) +
        '<div style="margin-top:14px;">' + rowsHtml + '</div>' +
        '<div style="display:flex;align-items:center;gap:8px;margin-top:16px;padding-top:12px;border-top:1px solid rgba(255,255,255,.12);">' +
          (logo ? '<img src="' + logo + '" style="width:20px;height:20px;border-radius:4px;object-fit:cover;">' : '') +
          '<span style="font-size:11px;font-weight:800;letter-spacing:.5px;">GK HUB</span>' +
          '<span style="font-size:10px;opacity:.6;margin-left:auto;">' + _esc(_clubName() || '') + '</span>' +
        '</div>' +
      '</div>' +
      '<div style="display:flex;gap:8px;max-width:360px;margin:12px auto 0;">' +
        '<button class="btn btn-ghost" id="pgcard-share-btn" style="flex:1;" onclick="compartilharPostGameCard(\'' + _esc(gk.nome) + '\')"><svg class=ic><use href=#i-share-network></use></svg> Compartilhar</button>' +
        '<button class="btn btn-primary" style="flex:1;" onclick="baixarPostGameCard(\'' + _esc(gk.nome) + '\')"><svg class=ic><use href=#i-download-simple></use></svg> Baixar</button>' +
      '</div>' +
    '</div>';
  openModal('pgcard-modal');
  try {
    const canShareFiles = !!(navigator.canShare && navigator.canShare({ files: [new File([new Blob()], 'x.png', { type: 'image/png' })] }));
    const sb = document.getElementById('pgcard-share-btn'); if (sb && !canShareFiles) sb.style.display = 'none';
  } catch (e) { const sb = document.getElementById('pgcard-share-btn'); if (sb) sb.style.display = 'none'; }
}
function _pgCardCanvas(cb) {
  const el = document.getElementById('pgcard-el');
  if (!el || typeof html2canvas === 'undefined') { toast('Recurso de imagem indisponível offline. Tente online.', 'error'); return; }
  html2canvas(el, { backgroundColor: '#0B1120', scale: 2, useCORS: true, allowTaint: true }).then(cb).catch(() => toast('Não foi possível gerar a imagem.', 'error'));
}
function baixarPostGameCard(nome) {
  toast('Gerando imagem…', 'info');
  _pgCardCanvas(canvas => { const a = document.createElement('a'); a.href = canvas.toDataURL('image/png'); a.download = 'posjogo_' + String(nome || 'goleira').replace(/\s+/g, '_') + '.png'; document.body.appendChild(a); a.click(); a.remove(); });
}
function compartilharPostGameCard(nome) {
  const fname = 'posjogo_' + String(nome || 'goleira').replace(/\s+/g, '_') + '.png';
  toast('Gerando imagem…', 'info');
  _pgCardCanvas(canvas => {
    canvas.toBlob(async (blob) => {
      if (!blob) return baixarPostGameCard(nome);
      const file = new File([blob], fname, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: 'Pós-jogo — ' + (nome || ''), text: 'Desempenho na partida · GK Hub' }); } catch (e) {}
      } else { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fname; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
    }, 'image/png');
  });
}
function renderPerfilGoalMap(gkId) {
  const card = document.getElementById('perfil-goalmap-card');
  const el = document.getElementById('perfil-goalmap');
  if (!card || !el) return;
  const gk = DB.goleiras.find(g => g.id === gkId) || {};
  const mod = gk.modalidade === 'beach' ? 'beach' : 'futsal';
  const L = (SCOUT_LABELS && SCOUT_LABELS[mod]) ? SCOUT_LABELS[mod] : SCOUT_LABELS.futsal;
  const scouts = _mergeScouts(DB.scouts.filter(s => s.goalkeeperId === gkId));
  const sum = k => scouts.reduce((a, s) => a + (+s[k] || 0), 0);
  const zones = { dae: sum('dae'), dc: sum('dc'), dad: sum('dad'), dbe: sum('dbe'), dbd: sum('dbd') };
  const totalDef = Object.values(zones).reduce((a, b) => a + b, 0) + sum('d1x1') + sum('esq');
  const gols = { gda: sum('gda'), gfa: sum('gfa'), gpe: sum('gpe'), gfl: sum('gfl') };
  const totalGol = Object.values(gols).reduce((a, b) => a + b, 0);
  if (totalDef === 0 && totalGol === 0) { card.style.display = 'none'; return; }
  card.style.display = 'block';
  const max = Math.max(1, ...Object.values(zones));
  const cell = (key) => {
    const v = zones[key] || 0;
    const alpha = (0.10 + 0.80 * (v / max)).toFixed(2);
    const pct = totalDef ? Math.round((v / totalDef) * 100) : 0;
    return `<div style="background:rgba(16,185,129,${alpha});border:1px solid var(--border);border-radius:8px;padding:10px 6px;text-align:center;">
      <div style="font-size:20px;font-weight:800;">${v}</div>
      <div style="font-size:11px;color:var(--text);opacity:.85;">${_esc(L[key] || key)}</div>
      <div style="font-size:11px;color:var(--muted);">${pct}%</div>
    </div>`;
  };
  const bar = (label, v) => {
    const p = totalGol ? Math.round((v / totalGol) * 100) : 0;
    return `<div style="margin-bottom:6px;">
      <div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:2px;"><span>${_esc(label)}</span><span style="color:var(--muted);">${v} (${p}%)</span></div>
      <div style="height:6px;background:var(--bg);border-radius:4px;overflow:hidden;"><div style="height:100%;width:${p}%;background:var(--error);"></div></div>
    </div>`;
  };
  el.innerHTML =
    '<div style="max-width:420px;margin:0 auto;">' +
      // trave superior do gol
      '<div style="height:8px;background:linear-gradient(var(--border),transparent);border:2px solid var(--border-h);border-bottom:none;border-radius:6px 6px 0 0;"></div>' +
      '<div style="border:2px solid var(--border-h);border-top:none;padding:8px;background:repeating-linear-gradient(90deg,transparent,transparent 22px,rgba(255,255,255,.03) 22px,rgba(255,255,255,.03) 23px);">' +
        '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;">' +
          cell('dae') + cell('dc') + cell('dad') +
          cell('dbe') + '<div style="border-radius:8px;border:1px dashed var(--border);display:flex;align-items:center;justify-content:center;font-size:11px;color:var(--muted);">meio</div>' + cell('dbd') +
        '</div>' +
      '</div>' +
      '<div style="font-size:11px;color:var(--muted);text-align:center;margin-top:6px;">Distribuição das defesas por zona (' + totalDef + ' defesas). Verde mais forte = mais defesas ali.</div>' +
      '<div style="display:flex;gap:8px;justify-content:center;margin-top:10px;flex-wrap:wrap;">' +
        '<span style="font-size:11px;background:var(--card-2);border:1px solid var(--border);border-radius:20px;padding:4px 10px;">🤾 ' + _esc(L.d1x1 || '1×1') + ': <b>' + sum('d1x1') + '</b></span>' +
        '<span style="font-size:11px;background:var(--card-2);border:1px solid var(--border);border-radius:20px;padding:4px 10px;">🤸 ' + _esc(L.esq || 'Esquadro') + ': <b>' + sum('esq') + '</b></span>' +
      '</div>' +
      (totalGol ? '<div style="margin-top:14px;"><div style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px;">Gols sofridos por origem (' + totalGol + ')</div>' +
        bar('Dentro da área', gols.gda) + bar('Fora da área', gols.gfa) + bar('Pênalti', gols.gpe) + bar('Falta', gols.gfl) + '</div>'
        : '<div style="font-size:11px;color:var(--success);text-align:center;margin-top:12px;">Nenhum gol sofrido registrado 🧤</div>') +
    '</div>';
}

function renderPerfil() {
  const gkId = document.getElementById('perfil-gk-select')?.value;
  const content = document.getElementById('perfil-content');
  const empty   = document.getElementById('perfil-empty');
  if (!gkId) { content.style.display='none'; empty.style.display='block'; return; }
  const gk = DB.goleiras.find(g => g.id === gkId);
  if (!gk) return;
  content.style.display='block'; empty.style.display='none';
  _perfilGkId = gkId;
  renderGKRating(gkId);
  renderPerfilGSAA(gkId);
  renderPerfilPercentis(gkId);
  renderPerfilPlano(gkId);
  renderPerfilClips(gkId);
  renderPerfilTreinos(gkId);
  renderPerfilExtras(gkId);
  renderPerfilGoalMap(gkId);
  renderPerfilInsights(gkId);
  renderPerfilTimeline(gkId);
  renderPerfilPID(gkId);
  renderPerfilIA(gkId);

  // Foto + nome
  const fotoEl = document.getElementById('perfil-foto');
  fotoEl.innerHTML = (gk.foto && String(gk.foto).startsWith('data:image/'))
    ? `<img src="${_imgSrc(gk.foto)}" style="width:100%;height:100%;object-fit:cover;">`
    : `<span class="avatar-initials" style="font-size:28px;">${_esc(_gkInitials(gk.nome))}</span>`;
  document.getElementById('perfil-nome').textContent = gk.nome;
  const idade = calcIdade(gk.nasc);
  const sub = [gk.equipe, gk.categoria, idade ? idade+' anos' : null].filter(Boolean).join(' • ');
  document.getElementById('perfil-sub').textContent = sub || '—';

  // Badge de performance
  const avg = avgPerformance(gkId);
  const { label, cls } = classifyPerf(avg);
  document.getElementById('perfil-badge').innerHTML = avg !== null
    ? `<span class="badge ${cls}" style="font-size:13px;padding:5px 12px;">${label} — ${avg}</span>`
    : '<span style="color:var(--muted);font-size:12px;">Sem dados de performance</span>';

  // Info grid
  const infoItems = [
    ['Nascimento', gk.nasc ? formatDate(gk.nasc) : '—'],
    ['Idade', idade ? idade+' anos' : '—'],
    ['Altura', gk.altura ? gk.altura+' cm' : '—'],
    ['Peso', gk.peso ? gk.peso+' kg' : '—'],
    ['Pé dominante', gk.pe || '—'],
    ['Mão dominante', gk.mao || '—'],
    ['Modalidade', gk.modalidade === 'beach' ? 'Beach Soccer' : 'Futsal'],
    ['Naipe', gk.naipe ? (gk.naipe === 'masculino' ? 'Masculino' : 'Feminino') : '—'],
    ['Nº camisa', gk.num || '—'],
    ['Equipe', gk.equipe || '—'],
  ];
  document.getElementById('perfil-info-grid').innerHTML = infoItems.map(([k,v])=>`
    <div><div style="font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;">${k}</div>
    <div style="font-weight:600;font-size:13px;margin-top:2px;">${v}</div></div>`).join('');

  // Ranking interno
  const allGks = DB.goleiras;
  const ranking = [...allGks]
    .map(g => ({ id: g.id, nome: g.nome, avg: avgPerformance(g.id) }))
    .filter(g => g.avg !== null)
    .sort((a,b) => b.avg - a.avg);
  const pos = ranking.findIndex(r => r.id === gkId) + 1;
  document.getElementById('perfil-ranking').innerHTML = `
    <div class="card-header"><span class="card-title">Ranking Interno</span></div>
    <div style="text-align:center;padding:12px 0;">
      <div style="font-size:48px;font-weight:800;color:var(--primary-text);">${pos > 0 ? '#'+pos : '—'}</div>
      <div style="font-size:12px;color:var(--muted);margin-top:4px;">de ${allGks.length} goleiras cadastradas</div>
    </div>
    <div style="font-size:12px;color:var(--muted);">
      ${ranking.slice(0,5).map((r,i)=>`
        <div style="display:flex;justify-content:space-between;padding:5px 0;border-bottom:1px solid var(--border);${r.id===gkId?'color:var(--primary-text);font-weight:700;':''}">
          <span>#${i+1} ${_esc(r.nome)}</span><span>${r.avg}</span>
        </div>`).join('')}
    </div>`;

  // Stats acumulados (scouts merged por jogo)
  const scouts = _mergeScouts(DB.scouts.filter(s => s.goalkeeperId === gkId));
  const sum = k => scouts.reduce((a,s)=>a+(+s[k]||0),0);
  const totalDef = sum('dad')+sum('dae')+sum('dbd')+sum('dbe')+sum('dc')+sum('d1x1');
  const totalGols = sum('gda')+sum('gfa')+sum('gpe')+sum('gfl');
  const distAcc = (sum('dpc')+sum('dmc')) / Math.max(sum('dpc')+sum('dmc')+sum('dpe')+sum('dme'), 1);
  document.getElementById('perfil-stats').innerHTML = `
    <div class="card-header"><span class="card-title">Estatísticas</span></div>
    <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:12px;padding:8px 0;">
      ${[['Partidas', scouts.length],['Defesas', totalDef],['Gols sofridos', totalGols],['Interceptações', sum('int')],
         ['Esquadros', sum('esq')],['Precisão dist.', Math.round(distAcc*100)+'%']
        ].map(([k,v])=>`<div style="text-align:center;padding:10px;background:var(--bg);border-radius:8px;">
          <div style="font-size:20px;font-weight:800;color:var(--primary-text);">${v}</div>
          <div style="font-size:11px;color:var(--muted);margin-top:2px;">${k}</div></div>`).join('')}
    </div>`;

  // Evolução técnica
  const sorted = [...scouts].sort((a,b) => {
    const pa = DB.partidas.find(p=>p.id===a.partidaId);
    const pb = DB.partidas.find(p=>p.id===b.partidaId);
    return (pa?.data||'').localeCompare(pb?.data||'');
  });
  const labels = sorted.map((s,i) => {
    const p = DB.partidas.find(pt=>pt.id===s.partidaId);
    return p ? p.adversario.slice(0,8) : 'J'+(i+1);
  });
  const scores = sorted.map(calcPerformance);
  document.getElementById('perfil-evol-label').textContent = scouts.length ? `${scouts.length} partidas` : '';
  if (perfilChart) perfilChart.destroy();
  perfilChart = new Chart(document.getElementById('chart-perfil-evol'), {
    type: 'line',
    data: { labels, datasets: [{ label: 'Nota', data: scores, borderColor:'#3B82F6', backgroundColor:'rgba(59,130,246,.1)', tension:.4, fill:true, pointBackgroundColor:'#3B82F6', pointRadius:5 }] },
    options: { responsive:true, maintainAspectRatio:false, plugins:{ legend:{display:false} },
      scales:{ x:{grid:{color:'#1E1E3A'},ticks:{color:'#5A5A7A'}}, y:{grid:{color:'#1E1E3A'},ticks:{color:'#5A5A7A'},min:0,max:10} } }
  });

  // Histórico de partidas
  const tbody = document.getElementById('perfil-historico-tbody');
  if (!sorted.length) { tbody.innerHTML='<tr><td colspan="7"><div class="empty-state"><p>Nenhum scout registrado.</p></div></td></tr>'; return; }
  tbody.innerHTML = sorted.reverse().map(s => {
    const p = DB.partidas.find(pt=>pt.id===s.partidaId);
    const def = (+s.dad||0)+(+s.dae||0)+(+s.dbd||0)+(+s.dbe||0)+(+s.dc||0);
    const gc  = (+s.gda||0)+(+s.gfa||0)+(+s.gpe||0)+(+s.gfl||0);
    const nota = calcPerformance(s);
    const { label:lb, cls } = classifyPerf(nota);
    const res = p ? _resultPill(p.gf, p.gc) : '—';
    return `<tr>
      <td data-label="Data">${p?.data ? formatDate(p.data) : '—'}</td>
      <td data-label="Adversário"><strong>${_esc(p?.adversario || '—')}</strong></td>
      <td data-label="Competição">${_esc(p?.competicao || '—')}</td>
      <td data-label="Resultado">${res}</td>
      <td data-label="Defesas">${def}</td><td data-label="G. Sofr.">${gc}</td>
      <td data-label="Nota">${nota !== null ? `<span class="badge ${cls}">${nota}</span>` : '—'}</td>
    </tr>`;
  }).join('');
}

// ═══════════════════════════════════════════════════════════
// ANÁLISE DE DESEMPENHO
// ═══════════════════════════════════════════════════════════
let analiseGkId = null;

function abrirAnalise() {
  const sel = document.getElementById('perfil-gk-select');
  const gkId = sel?.value || analiseGkId;
  if (!gkId) { toast('Selecione um(a) goleiro(a) no Perfil primeiro', 'error'); return; }
  gerarAnalise(gkId);
}

function gerarAnalise(gkId) {
  analiseGkId = gkId;
  const gk      = DB.goleiras.find(g => g.id === gkId);
  const scouts   = _mergeScouts(DB.scouts.filter(s => s.goalkeeperId === gkId));
  const partidas = DB.partidas;
  if (!gk) return;
  if (scouts.length < 1) { toast('Sem scouts registrados para análise', 'error'); return; }

  // ── Aggregate raw stats ─────────────────────────────────
  const sum = k => scouts.reduce((a,s) => a + (+s[k]||0), 0);
  const totalDef   = sum('dad')+sum('dae')+sum('dbd')+sum('dbe')+sum('dc');
  const totalEsq   = sum('esq');
  const totalGols  = sum('gda')+sum('gfa')+sum('gpe')+sum('gfl');
  const golArea    = sum('gda');
  const golFora    = sum('gfa');
  const golPen     = sum('gpe');
  const golFalt    = sum('gfl');
  const defAlta    = sum('dad')+sum('dae');
  const defBaixa   = sum('dbd')+sum('dbe');
  const defCentral = sum('dc');
  const distPeCert = sum('dpc'); const distPeErr = sum('dpe');
  const distMaoCert= sum('dmc'); const distMaoErr= sum('dme');
  const distCertas = distPeCert + distMaoCert;
  const distTotal  = distCertas + distPeErr + distMaoErr;
  const totalInt   = sum('int');
  const totalSai   = sum('sai');
  const totalPos   = sum('pose') + sum('posd');
  const nPartidas  = Math.max(1, [...new Set(scouts.map(s=>s.partidaId).filter(Boolean))].length || scouts.length);
  const avgNota    = avgPerformance(gkId);

  // ── Derived metrics ─────────────────────────────────────
  const taxaDef   = (totalDef + totalGols) > 0 ? totalDef / (totalDef + totalGols) : null;
  const taxaDist  = distTotal > 0 ? distCertas / distTotal : null;
  const taxaDistPe= (distPeCert+distPeErr) > 0 ? distPeCert/(distPeCert+distPeErr) : null;
  const taxaDistMao=(distMaoCert+distMaoErr)>0 ? distMaoCert/(distMaoCert+distMaoErr) : null;
  const gkPerGame = v => (v / nPartidas).toFixed(1);

  // ── Evolution trend ──────────────────────────────────────
  const sorted = [...scouts].sort((a,b)=>{
    const pa=partidas.find(p=>p.id===a.partidaId), pb=partidas.find(p=>p.id===b.partidaId);
    return (pa?.data||'').localeCompare(pb?.data||'');
  });
  let tendencia = 'estável', tendenciaDelta = 0, tendenciaClasse = '→';
  if (sorted.length >= 3) {
    const half = Math.ceil(sorted.length / 2);
    const prim = sorted.slice(0,half).map(calcPerformance).filter(n=>n!==null);
    const ult  = sorted.slice(-half).map(calcPerformance).filter(n=>n!==null);
    if (prim.length && ult.length) {
      const avgP = prim.reduce((a,b)=>a+b,0)/prim.length;
      const avgU = ult.reduce((a,b)=>a+b,0)/ult.length;
      tendenciaDelta = +(avgU - avgP).toFixed(2);
      if (tendenciaDelta >= 1.0)       { tendencia='excelente'; tendenciaClasse='↑↑'; }
      else if (tendenciaDelta >= 0.3)  { tendencia='crescente'; tendenciaClasse='↑'; }
      else if (tendenciaDelta <= -1.0) { tendencia='queda acentuada'; tendenciaClasse='↓↓'; }
      else if (tendenciaDelta < -0.3)  { tendencia='queda'; tendenciaClasse='↓'; }
    }
  }

  // ── Consistency (std deviation of scores) ───────────────
  const notas = scouts.map(calcPerformance).filter(n=>n!==null);
  let consistencia = null;
  if (notas.length >= 2) {
    const avg = notas.reduce((a,b)=>a+b,0)/notas.length;
    const std = Math.sqrt(notas.reduce((a,n)=>a+(n-avg)**2,0)/notas.length);
    consistencia = Math.max(0, Math.min(10, 10 - std * 2));
  }

  // ── Classify each dimension ──────────────────────────────
  function classifyRate(rate, excelente=.85, bom=.70, regular=.55) {
    if (rate === null) return { label:'Sem dados', color:'var(--muted)', score: null };
    if (rate >= excelente) return { label:'Excelente', color:'var(--success)', score: rate*10 };
    if (rate >= bom)       return { label:'Boa',       color:'var(--primary)', score: rate*10 };
    if (rate >= regular)   return { label:'Regular',   color:'var(--warning)', score: rate*10 };
    return                        { label:'A melhorar', color:'var(--error)',  score: rate*10 };
  }
  const clDef  = classifyRate(taxaDef, .85, .70, .55);
  const clDist = classifyRate(taxaDist, .80, .65, .50);
  const clNota = avgNota !== null
    ? (avgNota>=8.5?{label:'Elite',color:'var(--gold)'}:avgNota>=7?{label:'Excelente',color:'var(--success)'}:avgNota>=5.5?{label:'Boa',color:'var(--primary)'}:avgNota>=4?{label:'Regular',color:'var(--warning)'}:{label:'Em Desenvolvimento',color:'var(--error)'})
    : {label:'Sem dados',color:'var(--muted)'};

  // ── Pontos fortes ────────────────────────────────────────
  const forcas = [];
  if (taxaDef !== null && taxaDef >= .80) forcas.push({ icon:'🛡️', texto:`Alta taxa de defesa (${(taxaDef*100).toFixed(0)}%) — intercepta a maioria dos chutes recebidos` });
  if (taxaDist !== null && taxaDist >= .75) forcas.push({ icon:'🎯', texto:`Distribuição precisa (${(taxaDist*100).toFixed(0)}% de acerto) — controla bem a bola com pé e mão` });
  if (totalInt / nPartidas >= 1.5) forcas.push({ icon:'✊', texto:`Alta frequência de interceptações (${gkPerGame(totalInt)}/jogo) — antecipa bem as jogadas` });
  if (totalSai / nPartidas >= 1.0) forcas.push({ icon:'🚀', texto:`Ativa nas saídas (${gkPerGame(totalSai)}/jogo) — reduz o espaço para o atacante` });
  if (defBaixa > defAlta && totalDef > 3) forcas.push({ icon:'🔽', texto:'Mais eficiente em defesas baixas — boa cobertura de solo e ângulos fechados' });
  if (defAlta > defBaixa && totalDef > 3) forcas.push({ icon:'⬆️', texto:'Destaque em defesas altas — boa envergadura e leitura de trajetórias aéreas' });
  if (tendencia === 'crescente' || tendencia === 'excelente') forcas.push({ icon:'📈', texto:`Evolução técnica ${tendencia} (${tendenciaDelta>0?'+':''}${tendenciaDelta} pts) — consistente progresso` });
  if (consistencia !== null && consistencia >= 7.5) forcas.push({ icon:'🎖️', texto:`Alta consistência (${consistencia.toFixed(1)}/10) — desempenho equilibrado entre as partidas` });
  if (totalEsq > 0 && totalDef > 0) forcas.push({ icon:'🏹', texto:`${totalEsq} esquadro(s) registrado(s) — reações de alto nível demonstradas` });

  // ── Pontos de melhoria ───────────────────────────────────
  const melhorias = [];
  if (taxaDef !== null && taxaDef < .70) melhorias.push({ icon:'🎯', texto:`Taxa de defesa de ${(taxaDef*100).toFixed(0)}% — foco em leitura de trajetória e posicionamento no gol` });
  if (taxaDistPe !== null && taxaDistPe < .65) melhorias.push({ icon:'🦵', texto:`Distribuição de pé com ${(taxaDistPe*100).toFixed(0)}% de precisão — priorizar treino de lançamentos curtos e médios` });
  if (taxaDistMao !== null && taxaDistMao < .65) melhorias.push({ icon:'🤲', texto:`Distribuição de mão com ${(taxaDistMao*100).toFixed(0)}% de precisão — trabalhar arremessos e controle de potência` });
  if (golPen > 0 && totalGols > 0 && golPen/totalGols > .30) melhorias.push({ icon:'⚠️', texto:`${golPen} gol(is) de pênalti sofrido(s) — desenvolver leitura de cobranças e trabalho psicológico` });
  if (totalInt / nPartidas < 0.5 && nPartidas >= 3) melhorias.push({ icon:'👀', texto:'Poucas interceptações por jogo — trabalhar antecipação e saída de linha' });
  if (tendencia === 'queda' || tendencia === 'queda acentuada') melhorias.push({ icon:'📉', texto:`Tendência de ${tendencia} recente (${tendenciaDelta} pts) — revisar carga de treino e aspectos técnicos` });
  if (consistencia !== null && consistencia < 5) melhorias.push({ icon:'📊', texto:`Inconsistência de desempenho (${consistencia.toFixed(1)}/10) — criar rotina pré-jogo e trabalho mental` });
  if (golArea / Math.max(1,totalGols) > .60 && totalGols >= 2) melhorias.push({ icon:'📍', texto:`${((golArea/totalGols)*100).toFixed(0)}% dos gols sofridos dentro da área — melhorar posicionamento e fechamento de ângulo` });

  // ── Recomendações técnicas ───────────────────────────────
  const recs = [];
  if (taxaDef !== null && taxaDef < .75) recs.push('Treino específico de posicionamento: cone de gol e exercícios de ângulo com chutes de longa e curta distância');
  if (taxaDistPe !== null && taxaDistPe < .70) recs.push('Circuito de distribuição de pé: lançamentos para alvo fixo em 3 distâncias (5m, 10m, 15m), meta de 75% de precisão');
  if (taxaDistMao !== null && taxaDistMao < .70) recs.push('Série de arremessos guiados: trabalho com parceiro ou tela de alvo, enfatizando precisão antes de potência');
  if (totalSai / nPartidas < 0.8) recs.push('Exercícios de saída de gol: 1v1 com atacante, decisão de quando sair ou ficar no gol — pelo menos 2× por semana');
  if (tendenciaDelta < 0) recs.push('Revisão de vídeo das últimas partidas em conjunto com o treinador para identificar padrões de erro');
  if (golPen > 2) recs.push('Treino de pênaltis: estudo de cobradores (lateralidade, posição do pé), 20 min no final de cada sessão');
  recs.push('Registro de feedback pós-treino: diário técnico semanal para acompanhar evolução qualitativa');
  if (consistencia !== null && consistencia < 6) recs.push('Implantação de rotina de aquecimento mental (respiração + visualização) nos 30min pré-partida');
  if (totalInt / nPartidas < 1) recs.push('Jogo de antecipação: exercícios de leitura de passes e saída antecipada para cruzamentos e bolas na área');

  // ── Resumo executivo ─────────────────────────────────────
  const nivel = clNota.label;
  const defStr = taxaDef !== null ? `taxa de defesa de ${(taxaDef*100).toFixed(0)}%` : 'dados de defesa em coleta';
  const distStr = taxaDist !== null ? `precisão de distribuição de ${(taxaDist*100).toFixed(0)}%` : 'distribuição em desenvolvimento';
  const resumo = `${_esc(gk.nome)} apresenta nível de desempenho classificado como <strong>${nivel}</strong>, com nota média de <strong>${avgNota !== null ? avgNota.toFixed(1) : '—'}/10</strong> ao longo de <strong>${nPartidas} partida(s)</strong> analisada(s). `
    + `A goleira registra ${defStr}, ${distStr} e média de <strong>${gkPerGame(totalDef)} defesas por jogo</strong>. `
    + `A tendência de evolução é <strong>${tendencia}</strong>${Math.abs(tendenciaDelta) > 0.1 ? ` (${tendenciaDelta > 0 ? '+' : ''}${tendenciaDelta} pts)` : ''}.`
    + (forcas.length ? ` Seus principais pontos fortes são ${forcas.slice(0,2).map(f=>f.texto.split('—')[0].toLowerCase()).join(' e ')}.` : '');

  // ── Build HTML report ────────────────────────────────────
  const tendCorColor = tendencia.includes('crescente')||tendencia==='excelente' ? 'var(--success)' : tendencia.includes('queda') ? 'var(--error)' : 'var(--warning)';

  const html = `
  <div id="analise-pdf-content">
    <!-- Header: Nota geral + Classificação -->
    <div style="display:grid;grid-template-columns:auto 1fr auto;gap:20px;align-items:center;margin-bottom:24px;padding:20px;background:linear-gradient(135deg,rgba(0,212,255,.06),rgba(123,47,190,.06));border:1px solid rgba(0,212,255,.15);border-radius:14px;">
      <div style="text-align:center;">
        <div style="font-size:52px;font-weight:900;line-height:1;color:${clNota.color};text-shadow:0 0 30px ${clNota.color}40;">${avgNota !== null ? avgNota.toFixed(1) : '—'}</div>
        <div style="font-size:11px;font-weight:600;color:var(--muted);letter-spacing:1px;margin-top:4px;">NOTA GERAL</div>
      </div>
      <div>
        <div style="font-size:11px;font-weight:600;color:var(--muted);letter-spacing:.8px;text-transform:uppercase;margin-bottom:4px;">Nível de Desempenho</div>
        <div style="font-size:22px;font-weight:800;color:${clNota.color};">${nivel}</div>
        <div style="font-size:12px;color:var(--muted);margin-top:4px;">${nPartidas} partida(s) · ${scouts.length} scout(s) · Gerado em ${new Date().toLocaleDateString('pt-BR')}</div>
      </div>
      <div style="text-align:center;padding:12px 20px;background:rgba(0,0,0,.2);border-radius:10px;">
        <div style="font-size:28px;font-weight:800;color:${tendCorColor};">${tendenciaClasse}</div>
        <div style="font-size:11px;color:var(--muted);letter-spacing:.5px;margin-top:2px;">EVOLUÇÃO</div>
        <div style="font-size:11px;font-weight:600;color:${tendCorColor};margin-top:2px;">${tendencia}</div>
      </div>
    </div>

    <!-- Resumo executivo -->
    <div style="background:rgba(255,255,255,.03);border-left:3px solid var(--primary);border-radius:0 8px 8px 0;padding:14px 16px;margin-bottom:20px;font-size:13px;line-height:1.7;color:var(--text);">${resumo}</div>

    <!-- Métricas principais: 4 cards -->
    <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:20px;">
      ${[
        { label:'Taxa de Defesa', val: taxaDef !== null ? (taxaDef*100).toFixed(0)+'%' : '—', sub: totalDef+' defesas / '+(totalGols)+' gols', color: clDef.color },
        { label:'Precisão Distrib.', val: taxaDist !== null ? (taxaDist*100).toFixed(0)+'%' : '—', sub: distCertas+' certas / '+distTotal+' total', color: clDist.color },
        { label:'Def. por Jogo', val: gkPerGame(totalDef), sub: totalEsq+' esquadro(s)', color:'var(--primary)' },
        { label:'Consistência', val: consistencia !== null ? consistencia.toFixed(1)+'/10' : '—', sub: notas.length+' notas registradas', color: consistencia !== null && consistencia >= 7 ? 'var(--success)' : 'var(--warning)' },
      ].map(m=>`
        <div style="background:var(--card-2);border:1px solid var(--border);border-radius:12px;padding:14px;text-align:center;">
          <div style="font-size:11px;font-weight:700;color:var(--muted);letter-spacing:.8px;text-transform:uppercase;margin-bottom:6px;">${m.label}</div>
          <div style="font-size:26px;font-weight:800;color:${m.color};line-height:1;">${m.val}</div>
          <div style="font-size:11px;color:var(--muted);margin-top:4px;">${m.sub}</div>
        </div>`).join('')}
    </div>

    <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:20px;">
      <!-- Pontos Fortes -->
      <div style="background:rgba(0,230,118,.04);border:1px solid rgba(0,230,118,.2);border-radius:12px;padding:16px;">
        <div style="font-size:11px;font-weight:700;color:var(--success);letter-spacing:.8px;text-transform:uppercase;margin-bottom:12px;"><svg class=ic><use href=#i-check-circle></use></svg> Pontos Fortes</div>
        ${(forcas.length ? forcas.slice(0,4) : [{icon:'➕',texto:'Continue acumulando partidas para identificar padrões de força'}]).map(f=>`
          <div style="display:flex;gap:8px;margin-bottom:9px;font-size:12px;line-height:1.5;">
            <span style="flex-shrink:0;">${f.icon}</span>
            <span style="color:var(--text);">${f.texto}</span>
          </div>`).join('')}
      </div>
      <!-- Pontos de Melhoria -->
      <div style="background:rgba(255,179,0,.04);border:1px solid rgba(255,179,0,.2);border-radius:12px;padding:16px;">
        <div style="font-size:11px;font-weight:700;color:var(--warning);letter-spacing:.8px;text-transform:uppercase;margin-bottom:12px;"><svg class=ic><use href=#i-warning></use></svg> A Desenvolver</div>
        ${(melhorias.length ? melhorias.slice(0,4) : [{icon:'💪',texto:'Manter o ritmo atual e continuar evoluindo nas métricas já consolidadas'}]).map(m=>`
          <div style="display:flex;gap:8px;margin-bottom:9px;font-size:12px;line-height:1.5;">
            <span style="flex-shrink:0;">${m.icon}</span>
            <span style="color:var(--text);">${m.texto}</span>
          </div>`).join('')}
      </div>
    </div>

    <!-- Análise por zona de defesa -->
    <div style="background:var(--card-2);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:20px;">
      <div style="font-size:11px;font-weight:700;color:var(--muted);letter-spacing:.8px;text-transform:uppercase;margin-bottom:14px;"><svg class=ic><use href=#i-map-trifold></use></svg> Distribuição por Zona</div>
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px;">
        ${[
          { zona:'Altas', val:defAlta, pct: totalDef>0?(defAlta/totalDef*100).toFixed(0):0, color:'#3B82F6' },
          { zona:'Centrais', val:defCentral, pct: totalDef>0?(defCentral/totalDef*100).toFixed(0):0, color:'#7B2FBE' },
          { zona:'Baixas', val:defBaixa, pct: totalDef>0?(defBaixa/totalDef*100).toFixed(0):0, color:'#00E676' },
        ].map(z=>`
          <div style="text-align:center;">
            <div style="font-size:11px;font-weight:600;color:var(--muted);letter-spacing:.5px;margin-bottom:6px;">${z.zona.toUpperCase()}</div>
            <div style="height:6px;background:var(--border);border-radius:3px;overflow:hidden;margin-bottom:6px;">
              <div style="height:100%;width:${z.pct}%;background:${z.color};border-radius:3px;transition:width .6s;"></div>
            </div>
            <div style="font-size:18px;font-weight:800;color:${z.color};">${z.val}</div>
            <div style="font-size:11px;color:var(--muted);">${z.pct}% das defesas</div>
          </div>`).join('')}
      </div>
      ${totalGols > 0 ? `<div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border);font-size:11px;color:var(--muted);">
        <span style="font-weight:600;color:var(--text);">Gols sofridos por tipo: </span>
        Dentro da área: <strong>${golArea}</strong> · Fora: <strong>${golFora}</strong> · Pênalti: <strong>${golPen}</strong> · Falta: <strong>${golFalt}</strong>
      </div>` : ''}
    </div>

    <!-- Recomendações técnicas -->
    <div style="background:rgba(0,212,255,.04);border:1px solid rgba(0,212,255,.15);border-radius:12px;padding:16px;">
      <div style="font-size:11px;font-weight:700;color:var(--primary-text);letter-spacing:.8px;text-transform:uppercase;margin-bottom:12px;"><svg class=ic><use href=#i-clipboard-text></use></svg> Recomendações Técnicas</div>
      ${recs.slice(0,5).map((r,i)=>`
        <div style="display:flex;gap:10px;margin-bottom:10px;font-size:12px;line-height:1.5;">
          <span style="width:20px;height:20px;border-radius:50%;background:var(--primary);color:#000;font-size:11px;font-weight:800;display:flex;align-items:center;justify-content:center;flex-shrink:0;margin-top:1px;">${i+1}</span>
          <span style="color:var(--text);">${r}</span>
        </div>`).join('')}
    </div>
  </div>`;

  document.getElementById('analise-title').textContent = `Análise — ${gk.nome}`;
  document.getElementById('analise-subtitle').textContent = `${gk.equipe||'Equipe não informada'} · ${gk.categoria||'Categoria não informada'}`;
  document.getElementById('analise-body').innerHTML = html;
  openModal('modal-analise');
}

// Carimbo de marca do clube nos PDFs: escudo no canto + nome (opcional).
function _pdfStampBrand(doc, PW, opts) {
  try {
    const o = opts || {};
    const c = clubSettings();
    if (c.escudo) { try { doc.addImage(c.escudo, 'JPEG', PW - (o.right || 24), o.top || 8, o.size || 14, o.size || 14); } catch (e) {} }
    if (o.name !== false) {
      const name = (typeof _clubName === 'function') ? _clubName() : (c.nome || '');
      if (name && name !== 'GK Hub') {
        doc.setFontSize(8); doc.setFont(undefined, 'bold');
        const col = o.color || [255, 255, 255];
        doc.setTextColor(col[0], col[1], col[2]);
        doc.text(name, PW - (o.right || 24) + (o.size || 14) / 2, (o.top || 8) + (o.size || 14) + 3.5, { align: 'center' });
      }
    }
  } catch (e) {}
}

function exportarAnalisePDF() {
  if (!window.jspdf) { toast('Biblioteca PDF não carregada','error'); return; }
  const gkId = analiseGkId;
  const gk = gkId ? DB.goleiras.find(g=>g.id===gkId) : null;

  const scouts = gkId ? DB.scouts.filter(s=>s.goalkeeperId===gkId) : [];
  const sum = k => scouts.reduce((a,s)=>a+(+s[k]||0),0);
  const avgNota = gkId ? avgPerformance(gkId) : null;
  const totalDef = sum('dad')+sum('dae')+sum('dbd')+sum('dbe')+sum('dc')+sum('d1x1');
  const totalGols= sum('gda')+sum('gfa')+sum('gpe')+sum('gfl');
  const distCertas=sum('dpc')+sum('dmc'); const distTotal=distCertas+sum('dpe')+sum('dme');
  const taxaDef = (totalDef+totalGols)>0 ? totalDef/(totalDef+totalGols) : null;
  const taxaDist = distTotal>0 ? distCertas/distTotal : null;
  const nP = [...new Set(scouts.map(s=>s.partidaId).filter(Boolean))].length || scouts.length;
  const porJogo = (n) => nP ? (n/nP).toFixed(1) + '/jogo' : '—';

  // Mesmo sistema de todos os relatórios: papel branco, acento do clube.
  const R = _pdfReport('Análise de Desempenho',
    gk ? [gk.equipe, gk.categoria].filter(Boolean).join(' · ') : '');
  R.athleteHero(gk, gk ? [gk.equipe, gk.categoria, gk.modalidade === 'beach' ? 'Beach Soccer' : 'Futsal']
    .filter(Boolean).join(' · ') : '');

  R.kpiRow([
    { label:'Nota geral', value: avgNota !== null ? avgNota.toFixed(1) : '—',
      sub: nP ? nP + ' jogo(s)' : 'sem jogo', color: R.acento },
    { label:'Taxa de defesa', value: taxaDef !== null ? Math.round(taxaDef*100)+'%' : '—',
      sub: (totalDef+totalGols) ? (totalDef+totalGols)+' finalizações' : 'sem finalização' },
    { label:'Precisão de saída', value: taxaDist !== null ? Math.round(taxaDist*100)+'%' : '—',
      sub: distTotal ? distTotal+' tentativas' : 'sem tentativa' },
  ]);

  // Sem scout, uma tabela de zeros e traços parece resultado. Diz o que falta.
  if (!scouts.length) {
    R.section('Sem dados para analisar');
    R.paragraph('Nenhum scout foi registrado para esta goleira. Os números de uma análise ' +
      'saem dos lances marcados no Match Center ou no formulário de scout — sem eles não há ' +
      'o que medir, e um relatório de zeros diria o contrário.', R.c.ink2);
    R.finish('analise_' + ((gk && gk.nome) || 'goleira').replace(/\s+/g,'_') + '_' + _rptDate() + '.pdf');
    logReport({ type: 'analise', title: 'Análise de Desempenho — ' + ((gk && gk.nome) || 'goleira'),
                athlete: gk && gk.nome, athleteId: gk && gk.id });
    return;
  }

  const nivel = (v, faixas) => { if (v === null) return '—';
    for (const [lim, rot] of faixas) if (v >= lim) return rot; return faixas[faixas.length-1][1]; };

  R.section('Indicadores');
  R.table({ head:[['Métrica','Valor','Leitura']], body:[
    ['Nota geral', avgNota !== null ? avgNota.toFixed(1)+'/10' : '—',
      nivel(avgNota, [[8.5,'Elite'],[7,'Excelente'],[5.5,'Boa'],[4,'Regular'],[0,'Em desenvolvimento']])],
    ['Taxa de defesa', taxaDef !== null ? Math.round(taxaDef*100)+'%' : '—',
      nivel(taxaDef, [[.85,'Excelente'],[.70,'Boa'],[.55,'Regular'],[0,'A melhorar']])],
    ['Precisão de distribuição', taxaDist !== null ? Math.round(taxaDist*100)+'%' : '—',
      nivel(taxaDist, [[.80,'Excelente'],[.65,'Boa'],[0,'A melhorar']])],
  ]});
  R.nota('As faixas de leitura são referência de trabalho, não norma de federação.');

  R.section('Volume');
  R.table({ head:[['Item','Total','Por jogo']], body:[
    ['Defesas', totalDef, porJogo(totalDef)],
    ['Gols sofridos', totalGols, porJogo(totalGols)],
    ['Interceptações', sum('int'), porJogo(sum('int'))],
    ['Saídas do gol', sum('sai'), porJogo(sum('sai'))],
    ['Distribuições certas', distCertas, porJogo(distCertas)],
  ]});
  R.nota(nP + ' partida(s) analisada(s), a partir de ' + scouts.length + ' scout(s).');

  R.section('Defesas por zona da baliza');
  const zonas = [['Alta esquerda', sum('dae')], ['Central', sum('dc')], ['Alta direita', sum('dad')],
                 ['Baixa esquerda', sum('dbe')], ['Baixa direita', sum('dbd')], ['1x1', sum('d1x1')]];
  R.table({ head:[['Zona','Defesas','% do total']],
    body: zonas.map(([k,n]) => [k, n, totalDef ? Math.round(n/totalDef*100)+'%' : '—'])
      .sort((a,b) => b[1]-a[1]) });
  R.nota('Total de defesas: ' + totalDef + '.');

  R.finish('analise_' + ((gk && gk.nome) || 'goleira').replace(/\s+/g,'_') + '_' + _rptDate() + '.pdf');
  logReport({ type: 'analise', title: 'Análise de Desempenho — ' + (gk?.nome || 'goleira'), athlete: gk?.nome, athleteId: gk?.id });
  toast('PDF exportado!','success');
}

// ═══════════════════════════════════════════════════════════
// COMPARAÇÃO ENTRE GOLEIRAS
// ═══════════════════════════════════════════════════════════
let compChart = null;
function renderComparacao() {
  const idA = document.getElementById('comp-gk1')?.value;
  const idB = document.getElementById('comp-gk2')?.value;
  const result = document.getElementById('comp-result');
  const empty  = document.getElementById('comp-empty');
  if (!idA || !idB || idA === idB) { result.style.display='none'; empty.style.display='block'; return; }
  const gkA = DB.goleiras.find(g=>g.id===idA);
  const gkB = DB.goleiras.find(g=>g.id===idB);
  if (!gkA || !gkB) return;
  result.style.display='block'; empty.style.display='none';
  document.getElementById('comp-nome-a').textContent = gkA.nome;
  document.getElementById('comp-nome-b').textContent = gkB.nome;

  function gkStats(gkId) {
    const sc = DB.scouts.filter(s=>s.goalkeeperId===gkId);
    if (!sc.length) return null;
    const sum = k => sc.reduce((a,s)=>a+(+s[k]||0),0);
    const totalDef = sum('dad')+sum('dae')+sum('dbd')+sum('dbe')+sum('dc')+sum('d1x1');
    const totalGols = sum('gda')+sum('gfa')+sum('gpe')+sum('gfl');
    const distCerto = sum('dpc')+sum('dmc');
    const distTotal = distCerto+sum('dpe')+sum('dme');
    return {
      notaMedia: avgPerformance(gkId) ?? 0,
      taxaDefesa: totalDef+totalGols>0 ? Math.round(totalDef/(totalDef+totalGols)*100)/10 : 0,
      distAcc: distTotal>0 ? Math.round(distCerto/distTotal*100)/10 : 0,
      intPJ: sc.length>0 ? Math.round(sum('int')/sc.length*10)/10 : 0,
      esquPJ: sc.length>0 ? Math.round(sum('esq')/sc.length*10)/10 : 0,
      partidas: sc.length,
    };
  }
  const sA = gkStats(idA) || { notaMedia:0, taxaDefesa:0, distAcc:0, intPJ:0, esquPJ:0, partidas:0 };
  const sB = gkStats(idB) || { notaMedia:0, taxaDefesa:0, distAcc:0, intPJ:0, esquPJ:0, partidas:0 };

  const dims = [
    { label:'Nota Média', a:sA.notaMedia, b:sB.notaMedia, max:10 },
    { label:'Taxa Defesa (%×0.1)', a:sA.taxaDefesa, b:sB.taxaDefesa, max:10 },
    { label:'Precisão Dist. (%×0.1)', a:sA.distAcc, b:sB.distAcc, max:10 },
    { label:'Intercep./Jogo', a:sA.intPJ, b:sB.intPJ, max:Math.max(sA.intPJ,sB.intPJ,1)*1.2 },
    { label:'Esquadros/Jogo', a:sA.esquPJ, b:sB.esquPJ, max:Math.max(sA.esquPJ,sB.esquPJ,1)*1.2 },
    { label:'Partidas', a:sA.partidas, b:sB.partidas, max:Math.max(sA.partidas,sB.partidas,1)*1.2 },
  ];

  // Radar chart
  if (compChart) compChart.destroy();
  compChart = new Chart(document.getElementById('chart-comp-radar'), {
    type: 'radar',
    data: {
      labels: dims.map(d=>d.label),
      datasets: [
        { label:gkA.nome, data:dims.map(d=>d.a), borderColor:'#3B82F6', backgroundColor:'rgba(59,130,246,.15)', pointBackgroundColor:'#3B82F6' },
        { label:gkB.nome, data:dims.map(d=>d.b), borderColor:'#FFB300', backgroundColor:'rgba(255,179,0,.15)', pointBackgroundColor:'#FFB300' },
      ]
    },
    options: { responsive:true, maintainAspectRatio:false,
      scales:{ r:{ grid:{color:'#1E1E3A'}, ticks:{color:'#5A5A7A',backdropColor:'transparent'}, pointLabels:{color:'#5A5A7A',font:{size:10}} } },
      plugins:{ legend:{ labels:{color:'#E8E8F0',font:{size:11}} } } }
  });

  // Barras comparativas
  document.getElementById('comp-bars').innerHTML = dims.map(d => {
    const pctA = Math.round(d.a/d.max*100);
    const pctB = Math.round(d.b/d.max*100);
    const winner = d.a > d.b ? 'a' : d.b > d.a ? 'b' : '';
    return `<div style="margin-bottom:14px;">
      <div style="font-size:11px;color:var(--muted);text-align:center;margin-bottom:4px;">${d.label}</div>
      <div class="comp-row">
        <div>
          <div style="text-align:right;font-weight:${winner==='a'?700:400};color:${winner==='a'?'var(--primary)':'var(--text)'};">${d.a}</div>
          <div style="display:flex;justify-content:flex-end;margin-top:3px;">
            <div style="width:${pctA}%;max-width:100%;height:6px;border-radius:4px;background:var(--primary);"></div>
          </div>
        </div>
        <div style="text-align:center;font-size:11px;color:var(--muted);">vs</div>
        <div>
          <div style="font-weight:${winner==='b'?700:400};color:${winner==='b'?'var(--warning)':'var(--text)'};">${d.b}</div>
          <div style="margin-top:3px;">
            <div style="width:${pctB}%;max-width:100%;height:6px;border-radius:4px;background:var(--warning);"></div>
          </div>
        </div>
      </div>
    </div>`;
  }).join('');

  // Tabela detalhada
  const rows = [
    ['Partidas com scout', sA.partidas, sB.partidas],
    ['Nota média', sA.notaMedia, sB.notaMedia],
    ['Taxa de defesa', sA.taxaDefesa+'%', sB.taxaDefesa+'%'],
    ['Precisão distribuição', sA.distAcc+'%', sB.distAcc+'%'],
    ['Interceptações/jogo', sA.intPJ, sB.intPJ],
    ['Esquadros/jogo', sA.esquPJ, sB.esquPJ],
  ];
  document.getElementById('comp-table-detail').innerHTML = `
    <thead><tr><th>Métrica</th><th style="color:var(--primary-text);">${_esc(gkA.nome)}</th><th style="color:var(--warning);">${_esc(gkB.nome)}</th></tr></thead>
    <tbody>${rows.map(([m,a,b])=>{
      const aw=typeof a==='number'&&typeof b==='number'&&a>b;
      const bw=typeof a==='number'&&typeof b==='number'&&b>a;
      return `<tr><td>${m}</td><td style="font-weight:${aw?700:400};color:${aw?'var(--primary)':''};">${a}</td><td style="font-weight:${bw?700:400};color:${bw?'var(--warning)':''};">${b}</td></tr>`;
    }).join('')}</tbody>`;
}

// ═══════════════════════════════════════════════════════════
// HEATMAP INTELIGENTE
// ═══════════════════════════════════════════════════════════
function switchHmTab(btn, tabId) {
  document.querySelectorAll('.hm-tab').forEach(t=>t.classList.remove('active'));
  document.querySelectorAll('#page-heatmap .tab-btn').forEach(b=>b.classList.remove('active'));
  document.getElementById(tabId).classList.add('active');
  btn.classList.add('active');
  if (tabId === 'hm-distrib') renderDistribChart();
}

// ── Heatmap filter state ──────────────────────────────────
let hmPeriodo = 'all';

function populateHmFilters() {
  const partidas = DB.partidas;
  const gkId = document.getElementById('heatmap-gk')?.value || '';

  // Temporadas (anos distintos)
  const anos = [...new Set(partidas.map(p => (p.data||'').slice(0,4)).filter(Boolean))].sort((a,b)=>b-a);
  const selTemp = document.getElementById('hm-filter-temporada');
  const curTemp = selTemp?.value;
  if (selTemp) { selTemp.innerHTML = '<option value="">Todas</option>' + anos.map(a=>`<option value="${a}"${a===curTemp?' selected':''}>${a}</option>`).join(''); }

  // Competições
  const comps = [...new Set(partidas.map(p=>p.competicao).filter(Boolean))].sort();
  const selComp = document.getElementById('hm-filter-comp');
  const curComp = selComp?.value;
  if (selComp) { selComp.innerHTML = '<option value="">Todas</option>' + comps.map(c=>`<option value="${c}"${c===curComp?' selected':''}>${c}</option>`).join(''); }

  // Adversários (filtrados pela GK atual para relevância)
  let scouts = DB.scouts;
  if (gkId) scouts = scouts.filter(s=>s.goalkeeperId===gkId);
  const pIds = new Set(scouts.map(s=>s.partidaId).filter(Boolean));
  const advPartidas = partidas.filter(p=>pIds.size===0||pIds.has(p.id));
  const advs = [...new Set(advPartidas.map(p=>p.adversario).filter(Boolean))].sort();
  const selAdv = document.getElementById('hm-filter-adv');
  const curAdv = selAdv?.value;
  if (selAdv) { selAdv.innerHTML = '<option value="">Todos</option>' + advs.map(a=>`<option value="${a}"${a===curAdv?' selected':''}>${a}</option>`).join(''); }
}

function setHmPeriodo(val) {
  hmPeriodo = val;
  ['all','10','5'].forEach(v => {
    const btn = document.getElementById('hm-per-'+v);
    if (!btn) return;
    if (v === val) { btn.style.background='var(--card)'; btn.style.color='var(--text)'; }
    else           { btn.style.background='none';       btn.style.color='var(--muted)'; }
  });
  renderHeatmap();
}

function hmFilterChange() {
  populateHmFilters(); // re-populate adversários when GK changes
  renderHeatmap();
}

function limparFiltrosHm() {
  const ids = ['heatmap-gk','hm-filter-temporada','hm-filter-comp','hm-filter-adv'];
  ids.forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
  setHmPeriodo('all');
}

function aggScoutsHeatmap() {
  const gkId    = document.getElementById('heatmap-gk')?.value || '';
  const temp    = document.getElementById('hm-filter-temporada')?.value || '';
  const comp    = document.getElementById('hm-filter-comp')?.value || '';
  const adv     = document.getElementById('hm-filter-adv')?.value || '';
  const partidas = DB.partidas;

  // Build filtered partida ID set
  let filteredPartidas = partidas;
  if (temp) filteredPartidas = filteredPartidas.filter(p=>(p.data||'').startsWith(temp));
  if (comp) filteredPartidas = filteredPartidas.filter(p=>p.competicao===comp);
  if (adv)  filteredPartidas = filteredPartidas.filter(p=>p.adversario===adv);

  // Apply período (últimos N) — sort by date desc and take first N
  if (hmPeriodo !== 'all') {
    const n = +hmPeriodo;
    filteredPartidas = [...filteredPartidas].sort((a,b)=>(b.data||'').localeCompare(a.data||'')).slice(0,n);
  }
  const pIds = new Set(filteredPartidas.map(p=>p.id));

  let scouts = DB.scouts;
  if (gkId) scouts = scouts.filter(s=>s.goalkeeperId===gkId);
  // Apply partida filters only if any active
  if (temp||comp||adv||hmPeriodo!=='all') {
    scouts = scouts.filter(s=>!s.partidaId||pIds.has(s.partidaId));
  }

  // Update summary badge
  const summary = document.getElementById('hm-filter-summary');
  if (summary) {
    const active = [];
    if (gkId) { const g=DB.goleiras.find(g=>g.id===gkId); if(g) active.push(`Goleiro(a): <strong>${_esc(g.nome)}</strong>`); }
    if (temp) active.push(`Temporada: <strong>${_esc(temp)}</strong>`);
    if (comp) active.push(`Competição: <strong>${_esc(comp)}</strong>`);
    if (adv)  active.push(`Adversário: <strong>${_esc(adv)}</strong>`);
    if (hmPeriodo!=='all') active.push(`Período: <strong>últimos ${hmPeriodo} jogos</strong>`);
    if (active.length) {
      summary.innerHTML = `<span style="color:var(--primary-text);font-weight:600;margin-right:6px;">Filtros ativos:</span>${active.join(' · ')} <span style="color:var(--muted);margin-left:4px;">(${scouts.length} scout${scouts.length!==1?'s':''})</span>`;
      summary.style.display = 'block';
    } else {
      summary.style.display = 'none';
    }
  }

  return scouts;
}

// Faixa de orientação no topo do Heatmap quando não há scout para desenhar.
function _vazioHeatmap(vazio) {
  const pag = document.getElementById('page-heatmap');
  if (!pag) return;
  document.getElementById('hm-vazio')?.remove();
  if (!vazio) return;
  const temGk = DB.goleiras.length > 0;
  const el = document.createElement('div');
  el.id = 'hm-vazio';
  el.className = 'card';
  el.style.cssText = 'margin-bottom:16px;border:1px solid var(--primary);background:linear-gradient(145deg,rgba(79,141,247,.07),transparent);';
  el.innerHTML = '<div style="font-size:14px;font-weight:700;margin-bottom:4px;">Ainda não há dados para o mapa</div>'
    + '<div style="font-size:13px;color:var(--muted);line-height:1.6;margin-bottom:12px;">'
    + 'O heatmap mostra <b>de onde vêm os chutes</b> e <b>em que zonas do gol</b> o(a) goleiro(a) defende ou sofre. '
    + 'Ele se monta a partir dos scouts: ' + (temGk ? 'lance o primeiro e o mapa aparece aqui.'
        : 'cadastre um(a) goleiro(a) e lance um scout para começar.') + '</div>'
    + '<button class="btn btn-primary btn-sm" onclick="navigate(\'' + (temGk ? 'scout' : 'goleiras') + '\')">'
    + (temGk ? 'Lançar scout' : 'Cadastrar goleiro(a)') + '</button>';
  pag.prepend(el);
}

function renderHeatmap() {
  populateHmFilters();
  const scouts = aggScoutsHeatmap();
  const sum = k => scouts.reduce((a,s)=>a+(+s[k]||0),0);
  // Sem scout nenhum, o heatmap desenha três quadras zeradas e um monte de
  // "—": parece defeito. Diz o que falta e leva até lá.
  _vazioHeatmap(scouts.length === 0);

  const beach = _hmModalidade() === 'beach';
  const camada = HM_CAMADAS[_hmCamada] ? _hmCamada : 'gols';
  const cor = HM_CAMADAS[camada].rgb;
  const pctModo = camada === 'aproveitamento';
  const porChave = (o, f) => { const r = {}; Object.keys(o).forEach(k => r[k] = f(o[k], k)); return r; };

  // ── Mapa do gol: as 5 zonas que o app realmente mede ────────────────
  const defZ = { ae:sum('dae'), c:sum('dc'), ad:sum('dad'), be:sum('dbe'), bd:sum('dbd') };
  const golZ = { ae:sum('gzae'), c:sum('gzc'), ad:sum('gzad'), be:sum('gzbe'), bd:sum('gzbd') };
  let zonas;
  if (camada === 'defesas')      zonas = defZ;
  else if (camada === 'gols')    zonas = golZ;
  else if (camada === 'total')   zonas = porChave(defZ, (v,k) => v + golZ[k]);
  else /* aproveitamento */      zonas = porChave(defZ, (v,k) => {
    const t = v + golZ[k];
    return t > 0 ? Math.round((v / t) * 100) : null;   // sem finalização, nada a aproveitar
  });
  drawMapaGol('mapa-gol', zonas, cor, pctModo);

  // ── Mapa da quadra: de onde saiu ────────────────────────────────────
  // A defesa segue com um toque só — decisão de quem está na beira da
  // quadra — então das defesas apenas o 1x1 tem origem registrada. As
  // outras faixas dizem "não medido" em vez de fingir zero.
  const golOrig = { um:sum('go1x1'), cur:sum('gocur'), med:sum('gomed'), lon:sum('golon') };
  const defOrig = { um:sum('d1x1'),  cur:null,         med:null,         lon:null };
  const faixa = (k, rot, obs) => {
    let v;
    if (camada === 'defesas')    v = defOrig[k];
    else if (camada === 'gols')  v = golOrig[k];
    else if (camada === 'total') v = (defOrig[k] === null) ? null : defOrig[k] + golOrig[k];
    else {
      if (defOrig[k] === null) v = null;
      else { const t = defOrig[k] + golOrig[k]; v = t > 0 ? Math.round((defOrig[k] / t) * 100) : null; }
    }
    return { k, rot, v, obs };
  };
  const faixas = [
    faixa('lon', 'Longa distância', 'chute de longe'),
    faixa('med', 'Média distância', 'fora da área'),
    faixa('cur', 'Curta distância', 'dentro da área'),
    faixa('um',  '1x1',             'mano a mano'),
  ];
  // Bola parada e o histórico antigo entram à parte: não são distância, e
  // misturá-los com as faixas distorceria a leitura.
  const bolaParada = sum('gpe') + sum('gfl');
  const semDetalhe = sum('gfa') - (golOrig.med + golOrig.lon);
  if (camada === 'gols' || camada === 'total') {
    // posicional:false mantém estes FORA do desenho da quadra: pênalti e
    // falta saem de marca fixa, e o histórico antigo não tem posição
    // nenhuma. Pintá-los no piso seria inventar lugar.
    if (bolaParada > 0) faixas.push({ k:'bp', rot:'Bola parada', v:bolaParada,
                                      obs:'pênalti e falta', posicional:false });
    if (semDetalhe > 0) faixas.push({ k:'sd', rot:'Fora da área (sem detalhe)', v:semDetalhe,
                                      obs:'gols registrados antes desta versão', posicional:false });
  }
  drawMapaQuadra('mapa-quadra', faixas, cor, pctModo);
  renderDistribChart(scouts);

  // Resumo — especializado por modalidade
  const chutes = sum('dad')+sum('dae')+sum('dbd')+sum('dbe')+sum('dc')+sum('d1x1')+sum('gda')+sum('gfa')+sum('gpe')+sum('gfl');
  const aereas = sum('dad')+sum('dae'), maoC = sum('dmc'), maoT = maoC+sum('dme'), peC = sum('dpc'), peT = peC+sum('dpe');
  const pct = (n,d) => d>0 ? Math.round(n/d*100)+'%' : '—';
  let stats;
  if (beach) {
    // Beach: jogo aéreo + o goleiro é a "primeira linha de ataque" (arremesso/mão)
    stats = [
      ['Chutes recebidos', chutes],
      ['Defesas aéreas (topo)', aereas],
      ['% chutes na faixa aérea', pct(aereas + sum('gfa'), chutes)],
      ['Gols de fora / longa distância', sum('gfa')],
      ['Distribuição por ARREMESSO (mão) — volume', maoT],
      ['Distribuição por arremesso — precisão', pct(maoC, maoT)],
      ['Distribuição por pé — precisão', pct(peC, peT)],
      ['Interceptações / saídas', sum('int')+sum('sai')],
    ];
  } else {
    stats = [
      ['Chutes Recebidos', chutes],
      ['Defesas Altas', aereas],
      ['Defesas Baixas', sum('dbd')+sum('dbe')],
      ['Defesa Central', sum('dc')],
      ['Interceptações', sum('int')],
      ['Esquadros', sum('esq')],
      ['Gols Dentro da Área', sum('gda')],
      ['Gols Fora da Área', sum('gfa')],
      ['Distribuição por pé — precisão', pct(peC, peT)],
      ['Distribuição por mão — precisão', pct(maoC, maoT)],
    ];
  }
  document.getElementById('heatmap-summary').innerHTML =
    (beach ? '<div style="font-size:11px;color:var(--warning);margin-bottom:8px;"><svg class=ic><use href=#i-umbrella></use></svg> Beach soccer: destaque para o jogo aéreo/voleio e a distribuição por arremesso (o goleiro é a 1ª linha de ataque).</div>' : '')
    + `<table><thead><tr><th>Métrica</th><th>Total</th></tr></thead><tbody>${stats.map(([k,v])=>`<tr><td>${k}</td><td><strong>${v}</strong></td></tr>`).join('')}</tbody></table>`;
}

function renderDistribChart(scouts) {
  const sc = scouts || aggScoutsHeatmap();
  const sum = k => sc.reduce((a,s)=>a+(+s[k]||0),0);
  const dpc=sum('dpc'), dpe=sum('dpe'), dmc=sum('dmc'), dme=sum('dme');
  const totalPe=dpc+dpe, totalMao=dmc+dme;
  const detail = document.getElementById('distrib-detail');
  if (!detail) return;
  if (dpc+dpe+dmc+dme === 0) {
    detail.innerHTML = '<p style="color:var(--muted);font-size:13px;padding:8px 0;">Sem dados de distribuição.</p>';
    return;
  }
  const beach = _hmModalidade() === 'beach';
  const pe = { title:'Pé', certo:dpc, errado:dpe, total:totalPe };
  const mao = { title: beach ? 'Mão (arremesso)' : 'Mão', certo:dmc, errado:dme, total:totalMao };
  // Beach soccer: o arremesso (mão) é a principal arma de ataque → vem primeiro
  const sections = beach ? [mao, pe] : [pe, mao];
  const note = beach ? '<div style="font-size:11px;color:var(--warning);margin-bottom:12px;"><svg class=ic><use href=#i-umbrella></use></svg> No beach soccer o arremesso longo (mão) é a principal forma de iniciar o ataque — priorize alcance e precisão.</div>' : '';
  detail.innerHTML = note + sections.map(s => {
    const acc = s.total > 0 ? Math.round(s.certo/s.total*100) : 0;
    const color = acc >= 70 ? 'var(--success)' : acc >= 50 ? 'var(--warning)' : 'var(--error)';
    return `<div style="margin-bottom:20px;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
        <span style="font-weight:600;font-size:14px;">${s.title}</span>
        <span style="font-size:18px;font-weight:800;color:${color};">${acc}% <small style="font-size:12px;font-weight:400;color:var(--muted);">precisão</small></span>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
        <div style="background:rgba(0,200,83,.1);border:1px solid rgba(0,200,83,.3);border-radius:8px;padding:12px;text-align:center;">
          <div style="font-size:24px;font-weight:800;color:var(--success);">${s.certo}</div>
          <div style="font-size:11px;color:var(--muted);margin-top:2px;">Certas</div>
        </div>
        <div style="background:rgba(255,61,87,.1);border:1px solid rgba(255,61,87,.3);border-radius:8px;padding:12px;text-align:center;">
          <div style="font-size:24px;font-weight:800;color:var(--error);">${s.errado}</div>
          <div style="font-size:11px;color:var(--muted);margin-top:2px;">Erradas</div>
        </div>
      </div>
      <div style="margin-top:8px;height:8px;border-radius:4px;background:var(--border);overflow:hidden;">
        <div style="width:${acc}%;height:100%;background:${color};border-radius:4px;transition:width .4s;"></div>
      </div>
    </div>`;
  }).join('<hr style="border-color:var(--border);margin:4px 0 16px;">');
}
// Sem seletor na tela: a modalidade vem da ficha da goleira escolhida. Só
// cadastro antigo pode devolver 'beach' — novo cadastro é sempre futsal.
function _hmModalidade() {
  const id = document.getElementById('heatmap-gk')?.value;
  const g = id ? DB.goleiras.find(x => x.id === id) : null;
  return (g && g.modalidade === 'beach') ? 'beach' : 'futsal';
}
function hmGkChange() { hmFilterChange(); }
function drawCourt(id, grid, rgb, bands) {
  const court = document.getElementById(id);
  if (!court) return;
  const beach = _hmModalidade() === 'beach';
  court.classList.toggle('hm-beach', beach);
  const max = Math.max(1, ...grid.flat());
  let html = `<div class="hm-goal left"></div><div class="hm-goal right"></div><div class="hm-grid">`;
  for (let r=0;r<3;r++) for (let c=0;c<3;c++) {
    const v = grid[r][c];
    const intensity = v/max;
    let bg = v>0 ? `rgba(${rgb},${0.15+intensity*0.7})` : 'transparent';
    // Beach soccer: realça a faixa aérea (topo), onde vive o voleio/bicicleta
    if (beach && r === 0 && v === 0) bg = 'rgba(245,200,110,.07)';
    const lbl = (bands && c === 1) ? `<span class="lbl">${bands[r]}</span>` : '';
    html += `<div class="hm-cell" style="background:${bg};">${v>0?v:''}${lbl}</div>`;
  }
  html += `</div>`;
  court.innerHTML = html;
}

// Desenha a área de DEFESAS como uma TRAVE (gol), não uma quadra.
// zones = { dae, dad, dbe, dbd, dc }  (defesas por zona da baliza)
function drawGoal(id, zones, rgb) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.add('hm-asgoal');
  el.classList.remove('hm-beach');
  const beach = _hmModalidade() === 'beach';
  const lbl = beach
    ? { dae:'Aérea esq.', dad:'Aérea dir.', dc:'Central', dbe:'Rasteira esq.', dbd:'Rasteira dir.' }
    : { dae:'Alta esq.',  dad:'Alta dir.',  dc:'Central', dbe:'Baixa esq.',    dbd:'Baixa dir.' };
  const total = (zones.dae||0)+(zones.dad||0)+(zones.dbe||0)+(zones.dbd||0)+(zones.dc||0);
  const max = Math.max(1, zones.dae||0, zones.dad||0, zones.dbe||0, zones.dbd||0, zones.dc||0);
  const cell = (key) => {
    const v = zones[key] || 0;
    const alpha = (0.10 + 0.78 * (v / max)).toFixed(2);
    const pct = total ? Math.round((v / total) * 100) : 0;
    const bg = v > 0 ? `rgba(${rgb},${alpha})` : 'transparent';
    return `<div style="background:${bg};border:1px solid var(--border);border-radius:8px;padding:12px 6px;text-align:center;min-height:64px;display:flex;flex-direction:column;justify-content:center;">
      <div style="font-size:20px;font-weight:800;">${v}</div>
      <div style="font-size:11px;color:var(--text);opacity:.85;">${lbl[key]}</div>
      <div style="font-size:11px;color:var(--muted);">${v>0?pct+'%':''}</div>
    </div>`;
  };
  el.innerHTML =
    '<div style="max-width:440px;margin:0 auto;">' +
      // trave superior (crossbar)
      '<div style="height:9px;background:linear-gradient(var(--border-h),var(--border));border:2px solid var(--border-h);border-bottom:none;border-radius:6px 6px 0 0;"></div>' +
      // baliza com rede (net) + zonas
      '<div style="border:2px solid var(--border-h);border-top:none;padding:8px;background:repeating-linear-gradient(90deg,transparent,transparent 22px,rgba(255,255,255,.03) 22px,rgba(255,255,255,.03) 23px),repeating-linear-gradient(0deg,transparent,transparent 22px,rgba(255,255,255,.03) 22px,rgba(255,255,255,.03) 23px);">' +
        '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;">' +
          cell('dae') + cell('dc') + cell('dad') +
          cell('dbe') +
          '<div style="border-radius:8px;border:1px dashed var(--border);display:flex;align-items:center;justify-content:center;font-size:11px;color:var(--muted);">meio</div>' +
          cell('dbd') +
        '</div>' +
      '</div>' +
    '</div>';
}

/* ═══════════════════════════════════════════════════════════════════════
   OS DOIS MAPAS

   Antes havia três "quadras" na tela, e duas delas mostravam dado de GOL
   desenhado como quadra — alto/médio/rasteiro são alturas da baliza, não
   lugares do piso. Pior: o mapa de gols multiplicava gols-dentro-da-área
   por 0,4 e 0,5 e espalhava pelas células. Aquelas posições nunca foram
   medidas; era palpite com cara de dado.

   Agora são dois mapas que respondem a perguntas diferentes:
     ONDE ENTROU  → desenhado na baliza, com as 5 zonas que o app mede
     DE ONDE SAIU → desenhado na quadra, por faixa de distância

   Onde não há medição, escreve-se "não medido". Célula vazia e célula sem
   dado não são a mesma coisa, e confundir as duas é o que fazia o mapa
   antigo parecer informativo.
   ═══════════════════════════════════════════════════════════════════════ */

const HM_CAMADAS = {
  gols:          { rot: 'Gols sofridos', rgb: '239,68,68'  },
  defesas:       { rot: 'Defesas',       rgb: '59,130,246' },
  total:         { rot: 'Finalizações',  rgb: '139,92,246' },
  aproveitamento:{ rot: 'Aproveitamento',rgb: '16,185,129' },
};
let _hmCamada = 'gols';
function hmSetCamada(c) {
  if (!HM_CAMADAS[c]) return;
  _hmCamada = c;
  document.querySelectorAll('#page-heatmap .hm-camada-btn').forEach(b =>
    b.classList.toggle('active', b.dataset.camada === c));
  renderHeatmap();
}

// Célula comum aos dois mapas. `v` null = não medido (≠ zero medido).
function _hmCelula(v, rotulo, max, rgb, pct, sufixo) {
  const naoMedido = (v === null || v === undefined);
  const alpha = naoMedido ? 0 : (0.10 + 0.78 * (max > 0 ? v / max : 0));
  const bg = (!naoMedido && v > 0) ? `rgba(${rgb},${alpha.toFixed(2)})` : 'transparent';
  const borda = naoMedido ? '1px dashed var(--border)' : '1px solid var(--border)';
  const valor = naoMedido
    ? '<div style="font-size:12px;color:var(--muted);">não medido</div>'
    : '<div style="font-size:20px;font-weight:800;">' + v + (sufixo || '') + '</div>';
  const linha2 = (!naoMedido && pct !== null && pct !== undefined && v > 0)
    ? '<div style="font-size:11px;color:var(--muted);">' + pct + '%</div>' : '';
  return '<div style="background:' + bg + ';border:' + borda + ';border-radius:8px;padding:12px 6px;' +
    'text-align:center;min-height:64px;display:flex;flex-direction:column;justify-content:center;">' +
    valor + '<div style="font-size:11px;color:var(--text);opacity:.85;">' + rotulo + '</div>' + linha2 + '</div>';
}

// ── Mapa 1: a baliza. ONDE a bola entrou / foi defendida. ──────────────
// zonas = { ae, c, ad, be, bd } com números, ou null para não medido.
function drawMapaGol(id, zonas, rgb, modoPercentual) {
  const el = document.getElementById(id);
  if (!el) return;
  const beach = _hmModalidade() === 'beach';
  const rot = beach
    ? { ae:'Aérea esq.', ad:'Aérea dir.', c:'Central', be:'Rasteira esq.', bd:'Rasteira dir.' }
    : { ae:'Alta esq.',  ad:'Alta dir.',  c:'Central', be:'Baixa esq.',    bd:'Baixa dir.' };
  const nums = Object.values(zonas).filter(v => typeof v === 'number');
  const total = nums.reduce((a, b) => a + b, 0);
  const max = Math.max(1, ...nums);
  const cel = (k) => _hmCelula(zonas[k], rot[k], max, rgb,
    modoPercentual ? null : (total ? Math.round((zonas[k] / total) * 100) : 0),
    modoPercentual ? '%' : '');
  el.innerHTML =
    '<div style="max-width:440px;margin:0 auto;">' +
      '<div style="height:9px;background:linear-gradient(var(--border-h),var(--border));border:2px solid var(--border-h);border-bottom:none;border-radius:6px 6px 0 0;"></div>' +
      '<div style="border:2px solid var(--border-h);border-top:none;padding:8px;background:repeating-linear-gradient(90deg,transparent,transparent 22px,rgba(255,255,255,.03) 22px,rgba(255,255,255,.03) 23px),repeating-linear-gradient(0deg,transparent,transparent 22px,rgba(255,255,255,.03) 22px,rgba(255,255,255,.03) 23px);">' +
        '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;">' +
          cel('ae') + cel('c') + cel('ad') +
          cel('be') +
          '<div style="border-radius:8px;border:1px dashed var(--border);display:flex;align-items:center;justify-content:center;font-size:11px;color:var(--muted);">meio</div>' +
          cel('bd') +
        '</div>' +
      '</div>' +
      '<div style="text-align:center;font-size:11px;color:var(--muted);margin-top:6px;">visto de frente, como quem chuta</div>' +
    '</div>';
}

// ── Mapa 2: a quadra. DE ONDE saiu a finalização. ──────────────────────
// faixas = [{ rot, v, obs }] da mais longe para a mais perto do gol.
function drawMapaQuadra(id, faixas, rgb, modoPercentual) {
  const el = document.getElementById(id);
  if (!el) return;
  // Uma QUADRA desenhada, não uma lista: o lugar de onde a bola saiu tem
  // posição no piso, e ler isso numa pilha de barras obriga a traduzir na
  // cabeça o que o desenho já diz sozinho. Meia quadra, gol embaixo,
  // zonas com a forma e a distância que elas têm de verdade.
  const porFaixa = {};
  faixas.forEach(f => { porFaixa[f.k] = f; });
  const nums = faixas.filter(f => f.posicional !== false).map(f => f.v).filter(v => typeof v === 'number');
  const max = Math.max(1, ...nums);
  const total = nums.reduce((a, b) => a + b, 0);

  const pinta = (k) => {
    const f = porFaixa[k];
    if (!f || f.v === null || f.v === undefined) return 'url(#hachura-' + id + ')';
    if (!f.v) return 'rgba(255,255,255,.03)';
    return 'rgba(' + rgb + ',' + (0.12 + 0.74 * (f.v / max)).toFixed(2) + ')';
  };
  // `compacto` serve a zona do 1x1: ela é pequena de propósito (é a boca do
  // gol), então ali o número e o nome vão na mesma linha. Empilhar três
  // linhas numa faixa de 30px faz o texto invadir a baliza.
  const texto = (k, x, y, rot, compacto) => {
    const f = porFaixa[k];
    const semDado = !f || f.v === null || f.v === undefined;
    const val = semDado ? 'não medido' : (f.v + (modoPercentual ? '%' : ''));
    const pct = (!semDado && total && !modoPercentual && f.v > 0)
      ? Math.round((f.v / total) * 100) + '%' : '';
    const traco = 'style="paint-order:stroke;stroke:rgba(0,0,0,.6);stroke-width:3px;"';
    if (compacto) {
      return '<text x="' + x + '" y="' + y + '" text-anchor="middle" fill="#fff" font-weight="800" ' + traco + '>' +
        '<tspan font-size="' + (semDado ? 7 : 13) + '">' + val + '</tspan>' +
        '<tspan font-size="7.5" dx="4" fill-opacity=".85">' + rot + (pct ? ' · ' + pct : '') + '</tspan></text>';
    }
    return '<text x="' + x + '" y="' + y + '" text-anchor="middle" fill="#fff" ' +
             'font-size="' + (semDado ? 8 : 16) + '" font-weight="800" ' + traco + '>' + val + '</text>' +
           '<text x="' + x + '" y="' + (y + 11) + '" text-anchor="middle" fill="#fff" fill-opacity=".85" ' +
             'font-size="7.5" font-weight="700" ' + traco + '>' + rot + '</text>' +
           (pct ? '<text x="' + x + '" y="' + (y + 21) + '" text-anchor="middle" fill="#fff" fill-opacity=".6" ' +
             'font-size="7" ' + traco + '>' + pct + '</text>' : '');
  };

  // Meia quadra em pe: gol embaixo, meio de campo em cima.
  // A área do futsal é o "D" — dois quartos de círculo ligados —, não um
  // retângulo; desenhar retângulo faria a zona "dentro da área" cobrir
  // canto que, na quadra real, está fora dela.
  const areaPath = 'M 20,250 A 62,62 0 0 1 82,188 L 118,188 A 62,62 0 0 1 180,250 Z';
  const umPath   = 'M 66,250 A 34,34 0 0 1 134,250 Z';

  el.innerHTML =
    '<svg viewBox="0 0 200 280" style="width:100%;max-width:420px;display:block;margin:0 auto;" role="img" ' +
      'aria-label="Mapa da quadra: de onde saíram as finalizações">' +
      '<defs><pattern id="hachura-' + id + '" width="7" height="7" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">' +
        '<line x1="0" y1="0" x2="0" y2="7" stroke="rgba(255,255,255,.14)" stroke-width="2"/></pattern></defs>' +
      // piso
      '<rect x="10" y="10" width="180" height="240" fill="rgba(255,255,255,.02)" stroke="rgba(255,255,255,.22)" stroke-width="1.5"/>' +
      // zonas, das mais longe para as mais perto (cada uma cobre a anterior)
      '<rect x="10" y="10" width="180" height="110" fill="' + pinta('lon') + '"/>' +
      '<rect x="10" y="120" width="180" height="130" fill="' + pinta('med') + '"/>' +
      '<path d="' + areaPath + '" fill="' + pinta('cur') + '"/>' +
      '<path d="' + umPath + '" fill="' + pinta('um') + '"/>' +
      // linhas da quadra por cima das zonas
      '<line x1="10" y1="120" x2="190" y2="120" stroke="rgba(255,255,255,.28)" stroke-width="1.5" stroke-dasharray="5 4"/>' +
      '<path d="' + areaPath + '" fill="none" stroke="rgba(255,255,255,.38)" stroke-width="1.5"/>' +
      '<path d="' + umPath + '" fill="none" stroke="rgba(255,255,255,.28)" stroke-width="1.2"/>' +
      '<circle cx="100" cy="188" r="2" fill="rgba(255,255,255,.45)"/>' +   // marca do penalti
      // baliza
      '<rect x="78" y="250" width="44" height="9" fill="rgba(255,255,255,.14)" stroke="rgba(255,255,255,.6)" stroke-width="2"/>' +
      '<text x="100" y="272" text-anchor="middle" fill="rgba(148,163,184,.95)" font-size="8">o gol fica aqui</text>' +
      // números: cada um dentro da própria zona, sem invadir a vizinha
      texto('lon', 100, 58, 'LONGA DISTÂNCIA') +
      texto('med', 100, 148, 'MÉDIA DISTÂNCIA') +
      texto('cur', 100, 205, 'CURTA · DENTRO DA ÁREA') +
      texto('um', 100, 243, '1x1', true) +
    '</svg>';

  // Bola parada e histórico sem detalhe não têm lugar no piso: entram como
  // legenda, não como zona. Fingir posição para eles seria repetir o erro
  // que este mapa veio consertar.
  const extras = faixas.filter(f => f.posicional === false && typeof f.v === 'number' && f.v > 0);
  if (extras.length) {
    el.innerHTML += '<div style="max-width:420px;margin:10px auto 0;display:flex;flex-direction:column;gap:6px;">' +
      extras.map(f => '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;' +
        'border:1px dashed var(--border);border-radius:8px;padding:8px 12px;">' +
        '<div><div style="font-size:12px;font-weight:700;">' + f.rot + '</div>' +
        (f.obs ? '<div style="font-size:10px;color:var(--muted);">' + f.obs + '</div>' : '') + '</div>' +
        '<b style="font-size:16px;">' + f.v + '</b></div>').join('') +
      '<div style="font-size:10px;color:var(--muted);text-align:center;">sem posição no piso — por isso fora do desenho</div></div>';
  }
}

// ═══════════════════════════════════════════════════════════
// PDF REPORTS
// ═══════════════════════════════════════════════════════════
function pdfHeader(doc, title) {
  const _clb = (function(){ try { return JSON.parse(localStorage.getItem('gkhub_club_settings')||'{}'); } catch(e){ return {}; } })();
  doc.setFillColor(13,13,26);
  doc.rect(0,0,210,28,'F');
  doc.setTextColor(0,212,255);
  doc.setFontSize(20); doc.setFont(undefined,'bold');
  doc.text(_clb.display || _clb.nome || 'GK Hub', 14, 14);
  doc.setTextColor(180,180,200);
  doc.setFontSize(9); doc.setFont(undefined,'normal');
  doc.text([_clb.cidade, _clb.estado].filter(Boolean).join(' / ') || 'Análise de goleiros(as)', 14, 21);
  doc.setTextColor(40,40,40);
  doc.setFontSize(14); doc.setFont(undefined,'bold');
  doc.text(title, 14, 40);
  doc.setFontSize(9); doc.setFont(undefined,'normal'); doc.setTextColor(120,120,120);
  doc.text('Gerado em ' + new Date().toLocaleString('pt-BR'), 14, 46);
}
// ═══════════════════════════════════════════════════════════
// RELATÓRIOS PDF — framework visual unificado (tema escuro premium)
// Mesma linguagem do relatório do Match Center: fundo escuro, barra de
// acento nas seções, tabelas em cards, rodapé com nº de página em todas.
// ═══════════════════════════════════════════════════════════
/* ═══════════════════════════════════════════════════════════════════════
   SISTEMA DE RELATÓRIOS

   Estes documentos são IMPRESSOS e entregues à comissão. Isso decide quase
   tudo: papel branco, tinta escura, régua fina. O tema escuro anterior era
   pensado para tela — no papel gastava toner e o cinza do fundo comia a
   legibilidade do texto pequeno.

   A identidade é do CLUBE, não da ferramenta. O nome do clube abre o
   documento, a cor dele é o único acento, e o GK Hub assina pequeno no
   rodapé — como gráfica assina livro.

   Hierarquia por tipografia, não por caixa colorida: tamanho, peso e
   espacejamento fazem o trabalho que cartões coloridos faziam mal. Fundo
   chapado só onde ele informa (nunca como enfeite), e número sempre
   alinhado à direita, para a coluna ser lida de cima a baixo.
   ═══════════════════════════════════════════════════════════════════════ */

const _RPT = {
  // Papel e tinta
  bg:[255,255,255], paper:[255,255,255],
  ink:[26,26,28], txt:[26,26,28], ink2:[92,96,104], mut:[128,132,140],
  rule:[214,217,223], ruleHard:[38,40,46], zebra:[247,248,250],
  panel:[250,250,252], panel2:[247,248,250], head:[255,255,255], line:[214,217,223],
  // Acento (substituído pela cor do clube quando houver)
  blue:[22,48,98], blueLt:[22,48,98],
  // Cores semânticas: só para DADO, nunca para decoração
  green:[20,110,74], red:[168,32,38], amber:[150,100,8], cyan:[20,88,120],
};

// Cor do clube → acento do documento. Sem cor definida, um azul-marinho
// sóbrio: neutro o bastante para não brigar com escudo nenhum.
function _rptAcento(clb) {
  const hex = String((clb && clb.cor1) || '').trim();
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return [22, 48, 98];
  const n = parseInt(m[1], 16);
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  // Cor clara demais vira ilegível como texto; escurece até dar contraste.
  const lum = (0.2126*rgb[0] + 0.7152*rgb[1] + 0.0722*rgb[2]) / 255;
  if (lum > 0.55) return rgb.map(v => Math.round(v * (0.45 / lum)));
  return rgb;
}

/* As fontes padrão do jsPDF (Helvetica em WinAnsi) não têm glifo para
   seta, triângulo ou check. Pedir "7,1 → 6,0" devolve "7,1 !' 6,0" no
   papel: lixo visível num documento que o clube pode imprimir e levar
   para uma reunião. Acento português passa (está em Latin-1); o que não
   passa é trocado por equivalente legível, e o que sobra é removido em
   vez de virar caractere aleatório. */
const _PDF_GLIFO = {
  '→': '->', '←': '<-', '⇒': '=>', '↑': '+', '↓': '-',
  '▲': '^', '▼': 'v', '●': '*', '■': '-',
  '✓': 'OK', '✔': 'OK', '✕': 'x', '✗': 'x',
  '≥': '>=', '≤': '<=', '≠': '!=', '≈': '~',
};
/* O que o jsPDF DESENHA além do Latin-1: a faixa 0x80–0x9F do
   Windows-1252, que traz travessão, aspas curvas, reticências e bullet.
   Sem esta lista a primeira versão desta função apagou todo travessão do
   documento — inclusive o "—" que significa "sem registro" numa tabela,
   deixando a célula VAZIA. Vazio e "sem registro" não são a mesma coisa
   para quem lê, e era justamente a confusão que o relatório evita. */
const _PDF_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
const _PDF_FORA = new RegExp('[^\\u0000-\\u00FF' + _PDF_EXTRA + ']', 'g');
function _pdfTexto(v) {
  if (v == null) return v;
  let s = String(v);
  Object.keys(_PDF_GLIFO).forEach(k => { if (s.indexOf(k) >= 0) s = s.split(k).join(_PDF_GLIFO[k]); });
  // Sobrou algo que a fonte não desenha? Sai. Melhor uma palavra a menos
  // que um símbolo trocado no meio de um número.
  return s.replace(_PDF_FORA, '');
}

function _pdfReport(title, subtitle) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation:'portrait', unit:'mm', format:'a4' });
  // Tudo que for escrito passa pelo saneador — inclusive o que vier de
  // código futuro que não souber desta limitação.
  const _textoOriginal = doc.text.bind(doc);
  doc.text = function (t) {
    const args = [].slice.call(arguments);
    args[0] = Array.isArray(t) ? t.map(_pdfTexto) : _pdfTexto(t);
    return _textoOriginal.apply(null, args);
  };
  const W=210, H=297, M=18, FTR=14;          // margem maior: documento respira
  const sF=c=>doc.setFillColor(c[0],c[1],c[2]);
  const sT=c=>doc.setTextColor(c[0],c[1],c[2]);
  const sD=c=>doc.setDrawColor(c[0],c[1],c[2]);
  const clb=(()=>{ try { return JSON.parse(localStorage.getItem('gkhub_club_settings')||'{}'); } catch(e){ return {}; } })();
  const logo=(typeof _clubLogo==='function')?_clubLogo():'';
  const AC = _rptAcento(clb);
  _RPT.blue = AC; _RPT.blueLt = AC;           // relatórios antigos herdam o acento
  const clube = String(clb.display || clb.nome || 'GK Hub');
  const local = [clb.cidade, clb.estado].filter(Boolean).join(' / ');

  // Maiúscula espaçada: o recurso que dá ar de documento sem pedir cor.
  const rotulo = (txt, x, y, size, cor, align) => {
    doc.setFont('helvetica','bold'); doc.setFontSize(size||7.5); sT(cor||_RPT.ink2);
    doc.setCharSpace(0.7);
    doc.text(String(txt).toUpperCase(), x, y, align ? {align} : undefined);
    doc.setCharSpace(0);
  };

  // Capa: o clube abre o documento. Uma régua de acento no topo e uma
  // hairline fechando o bloco — nada mais.
  const capa = () => {
    sF(AC); doc.rect(0, 0, W, 2.2, 'F');
    let y = 26;
    if (logo) { try { doc.addImage(logo,'JPEG', W-M-16, y-11, 16, 16, undefined, 'FAST'); } catch(e){} }
    doc.setFont('helvetica','bold'); doc.setFontSize(19); sT(_RPT.ink);
    doc.text(clube.slice(0,34), M, y);
    if (local) { doc.setFont('helvetica','normal'); doc.setFontSize(8); sT(_RPT.mut);
      doc.text(local.slice(0,40), M, y+5.5); }
    y += local ? 14 : 11;
    rotulo(String(title).slice(0,52), M, y, 10, AC);
    if (subtitle) { doc.setFont('helvetica','normal'); doc.setFontSize(9.5); sT(_RPT.ink2);
      doc.text(String(subtitle).slice(0,64), M, y+6); y += 6; }
    y += 5;
    doc.setFont('helvetica','normal'); doc.setFontSize(7); sT(_RPT.mut);
    doc.text('Emitido em ' + new Date().toLocaleDateString('pt-BR'), W-M, y, {align:'right'});
    sD(_RPT.rule); doc.setLineWidth(0.25); doc.line(M, y+2.5, W-M, y+2.5);
    return y + 11;
  };
  // Cabeçalho corrido das páginas seguintes: discreto, só para orientar
  // quem folheia o documento impresso.
  const corrido = () => {
    sF(AC); doc.rect(0, 0, W, 1.2, 'F');
    doc.setFont('helvetica','normal'); doc.setFontSize(6.5); sT(_RPT.mut);
    doc.text(clube.slice(0,36), M, 9);
    doc.text(String(title).slice(0,46), W-M, 9, {align:'right'});
    sD(_RPT.rule); doc.setLineWidth(0.2); doc.line(M, 11.5, W-M, 11.5);
    return 19;
  };

  let _y = capa();
  return {
    doc, W, H, M, sF, sT, sD, c:_RPT, acento:AC,
    get y(){ return _y; }, set y(v){ _y=v; },
    ensure(need){ if (_y+need > H-FTR-4){ doc.addPage(); _y=corrido(); } return _y; },

    // Seção: etiqueta espaçada + régua de acento. Sem caixa.
    section(lbl, color){
      const col = color || AC;
      this.ensure(14);
      _y += 3;
      rotulo(lbl, M, _y, 8.5, col);
      sD(col); doc.setLineWidth(0.5); doc.line(M, _y+1.8, W-M, _y+1.8);
      _y += 7.5;
      return _y;
    },

    table(opts){
      opts = opts || {};
      // autoTable desenha por conta própria, sem passar pelo doc.text
      // saneado acima — então as células são limpas aqui.
      const limpar = (linhas) => (linhas || []).map(l => (l || []).map(c => (
        (c && typeof c === 'object' && c.content != null)
          ? Object.assign({}, c, { content: _pdfTexto(c.content) })
          : _pdfTexto(c)
      )));
      if (opts.head) opts.head = limpar(opts.head);
      if (opts.body) opts.body = limpar(opts.body);
      // Número alinha à direita sozinho: coluna de dado se lê na vertical,
      // e desalinhada obriga o olho a procurar a vírgula em cada linha.
      const corpo = opts.body || [];
      const nCols = (opts.head && opts.head[0] ? opts.head[0].length : (corpo[0] ? corpo[0].length : 0));
      const colStyles = Object.assign({}, opts.columnStyles);
      for (let i = 1; i < nCols; i++) {
        const numerica = corpo.length && corpo.every(l => {
          const v = String(l[i] == null ? '' : (l[i].content != null ? l[i].content : l[i])).trim();
          return v === '' || v === '—' || /^[+-]?[\d.,]+\s*%?$/.test(v) || /^\d+\s*\(/.test(v);
        });
        if (numerica && !colStyles[i]) colStyles[i] = { halign: 'right' };
      }
      // O cabeçalho tem de seguir a coluna. No autoTable o headStyles vence
      // o columnStyles, então o título ficava à esquerda sobre números à
      // direita — e uma tabela com cabeçalho desalinhado do próprio dado
      // denuncia desleixo antes de qualquer outra coisa.
      const alinharCabecalho = (d) => {
        if (d.section === 'head' && colStyles[d.column.index] &&
            colStyles[d.column.index].halign) {
          d.cell.styles.halign = colStyles[d.column.index].halign;
        }
      };
      const zebra = corpo.length > 8;
      const base = {
        startY:_y, margin:{left:M,right:M,top:19,bottom:FTR+3}, theme:'plain',
        styles:{ fontSize:8.5, cellPadding:{top:2.1,bottom:2.1,left:2,right:2},
                 textColor:_RPT.ink, lineColor:_RPT.rule, lineWidth:0 },
        headStyles:{ fillColor:false, textColor:_RPT.ink2, fontStyle:'bold', fontSize:7,
                     cellPadding:{top:1,bottom:2.6,left:2,right:2},
                     lineWidth:{bottom:0.4}, lineColor:_RPT.ruleHard },
        bodyStyles:{ lineWidth:{bottom:0.1}, lineColor:_RPT.rule },
        alternateRowStyles: zebra ? { fillColor:_RPT.zebra } : {},
        columnStyles: colStyles,
        didParseCell: alinharCabecalho,
        willDrawPage:d=>{ if (d.pageNumber>1 && d.cursor && d.cursor.y < 15){ corrido(); } },
      };
      const merged = Object.assign({}, base, opts);
      merged.styles = Object.assign({}, base.styles, opts.styles);
      merged.headStyles = Object.assign({}, base.headStyles, opts.headStyles);
      merged.bodyStyles = Object.assign({}, base.bodyStyles, opts.bodyStyles);
      merged.alternateRowStyles = Object.assign({}, base.alternateRowStyles, opts.alternateRowStyles);
      merged.columnStyles = colStyles;
      // Quem chamou pode querer o próprio didParseCell: os dois rodam.
      if (opts.didParseCell) {
        merged.didParseCell = (d) => { alinharCabecalho(d); opts.didParseCell(d); };
      }
      doc.autoTable(merged);
      _y = doc.lastAutoTable.finalY + 8;
      return _y;
    },

    // Legenda de tabela: de onde o número saiu. Pequena, cinza, logo abaixo.
    nota(txt){
      if (!txt) return _y;
      doc.setFont('helvetica','italic'); doc.setFontSize(7); sT(_RPT.mut);
      const l = doc.splitTextToSize(String(txt), W-2*M);
      this.ensure(l.length*3.4 + 3);
      _y -= 4;
      doc.text(l, M, _y);
      doc.setFont('helvetica','normal');
      _y += l.length*3.4 + 6;
      return _y;
    },

    athleteHero(gk, sub){
      // Sem atleta não há faixa: uma régua de acento ao lado de espaço
      // vazio parece defeito de impressão, não desenho.
      if (!gk || !gk.nome) return _y;
      this.ensure(26);
      const py = _y;
      sF(AC); doc.rect(M, py, 1.6, 17, 'F');
      let tx = M + 6;
      if (gk && gk.foto) { try { doc.addImage(gk.foto, 'JPEG', M+6, py, 17, 17, undefined, 'FAST'); tx = M + 28; } catch(e){} }
      doc.setFont('helvetica','bold'); doc.setFontSize(15); sT(_RPT.ink);
      doc.text(String((gk && gk.nome) || '').slice(0,34), tx, py+8);
      if (sub) { doc.setFont('helvetica','normal'); doc.setFontSize(8); sT(_RPT.ink2);
        doc.text(String(sub).slice(0,72), tx, py+14); }
      _y = py + 24;
      return _y;
    },

    // Indicadores: numeral grande, etiqueta pequena, separados por hairline.
    // Sem cartão colorido — a cor fica reservada para o que ela significa.
    kpiRow(items){
      const list = (items||[]).filter(Boolean); const n = list.length;
      if (!n) return _y;
      const w = (W - 2*M) / n, h = 22;
      this.ensure(h + 6);
      const py = _y;
      sD(_RPT.rule); doc.setLineWidth(0.2);
      doc.line(M, py, W-M, py);
      list.forEach((it, i) => {
        const x = M + i*w;
        if (i) { sD(_RPT.rule); doc.setLineWidth(0.2); doc.line(x, py+2, x, py+h-2); }
        rotulo(String(it.label).slice(0,24), x+3, py+6, 5.8, _RPT.mut);
        doc.setFont('helvetica','bold'); doc.setFontSize(16); sT(it.color || _RPT.ink);
        doc.text(String(it.value), x+3, py+15);
        if (it.sub) { doc.setFont('helvetica','normal'); doc.setFontSize(6); sT(_RPT.mut);
          doc.text(String(it.sub).slice(0,30), x+3, py+19.5); }
      });
      doc.line(M, py+h, W-M, py+h);
      _y = py + h + 8;
      return _y;
    },

    // Texto corrido: sem caixa. Uma régua de acento à esquerda marca que é
    // parecer, não dado.
    paragraph(text, color){
      const w = W - 2*M - 6;
      doc.setFont('helvetica','normal'); doc.setFontSize(9);
      const lines = doc.splitTextToSize(String(text||''), w);
      const h = lines.length * 4.4;
      this.ensure(h + 8);
      sF(AC); doc.rect(M, _y-3.2, 1.2, h+1.5, 'F');
      sT(color || _RPT.ink);
      doc.text(lines, M+6, _y);
      _y += h + 7;
      return _y;
    },

    bullets(items, color){
      const w = W - 2*M - 7; const col = color || AC;
      (items||[]).filter(Boolean).forEach(t => {
        doc.setFont('helvetica','normal'); doc.setFontSize(9);
        const lines = doc.splitTextToSize(String(t), w);
        this.ensure(lines.length * 4.4 + 2);
        sF(col); doc.rect(M+0.5, _y-1.9, 1.8, 1.8, 'F');
        sT(_RPT.ink); doc.text(lines, M+6, _y);
        _y += lines.length * 4.4 + 2.2;
      });
      _y += 4;
      return _y;
    },

    chartFull(label, color, cv, maxH){
      if (!cv) return _y;
      const w = W - 2*M;
      const h = Math.min(maxH || 999, Math.round(w * (cv.height/cv.width)));
      this.ensure(h + 11);
      const py = _y;
      rotulo(label, M, py+3, 7, color || _RPT.ink2);
      sD(_RPT.rule); doc.setLineWidth(0.2); doc.line(M, py+5, W-M, py+5);
      try { doc.addImage(cv.toDataURL('image/png'), 'PNG', M, py+8, w, h, undefined, 'FAST'); } catch(e){}
      _y = py + h + 14;
      return _y;
    },

    chartPair(a, b){
      const colW = (W - 2*M - 8) / 2;
      const hOf = cv => cv ? Math.round(colW * (cv.height/cv.width)) : 0;
      const h = Math.max(hOf(a && a.cv), hOf(b && b.cv));
      if (!h) return _y;
      this.ensure(h + 13);
      const py = _y, x2 = M + colW + 8;
      [[M, a], [x2, b]].forEach(([x, it]) => {
        if (!it || !it.cv) return;
        rotulo(it.label, x, py+3, 6.5, it.color || _RPT.ink2);
        sD(_RPT.rule); doc.setLineWidth(0.2); doc.line(x, py+5, x+colW, py+5);
        try { doc.addImage(it.cv.toDataURL('image/png'), 'PNG', x, py+8, colW, hOf(it.cv), undefined, 'FAST'); } catch(e){}
      });
      _y = py + h + 14;
      return _y;
    },

    finish(filename){
      const pages=doc.internal.getNumberOfPages();
      for(let pi=1;pi<=pages;pi++){
        doc.setPage(pi);
        sD(_RPT.rule); doc.setLineWidth(0.2); doc.line(M, H-FTR+3, W-M, H-FTR+3);
        doc.setFont('helvetica','normal'); doc.setFontSize(6.5); sT(_RPT.mut);
        doc.text(clube.slice(0,40), M, H-FTR+7.5);
        doc.text(String(pi)+' / '+pages, W/2, H-FTR+7.5, {align:'center'});
        doc.text('GK Hub', W-M, H-FTR+7.5, {align:'right'});
      }
      doc.save(filename);
    }
  };
}
function _rptDate(){ return new Date().toISOString().slice(0,10); }

/* ── Ficha completa de uma goleira, para o Relatório Geral ────────────
   Junta num lugar só o que estava espalhado: scout, treino e lesão.

   Duas regras valem em tudo que sai daqui:
   1. Percentual e média NUNCA aparecem sem o denominador ao lado. "72%"
      sozinho tanto pode ser 18 de 25 quanto 2 de 3, e no segundo caso
      não quer dizer nada.
   2. Falta de registro não vira zero. Zero é uma medida ("não sofreu
      gol nenhum"); sem registro é ausência de medida. O relatório diz
      "sem registro" e lista as lacunas no fim.                        */
function _fichaGoleira(g) {
  const scouts = DB.scouts.filter(s => s.goalkeeperId === g.id);
  const soma = (k) => scouts.reduce((a, s) => a + (+s[k] || 0), 0);
  const notas = scouts.map(calcPerformance).filter(n => n !== null);

  const defTipos = { dad: 'Alta direita', dae: 'Alta esquerda', dbd: 'Baixa direita',
                     dbe: 'Baixa esquerda', dc: 'Central', d1x1: '1×1', esq: 'Esquadro' };
  const defesas = Object.keys(defTipos).reduce((a, k) => a + soma(k), 0);
  const golTipos = { gda: 'Dentro da área', gfa: 'Fora da área', gpe: 'Pênalti', gfl: 'Falta' };
  const gols = Object.keys(golTipos).reduce((a, k) => a + soma(k), 0);

  const zonas   = { gzae: 'Alta esquerda', gzc: 'Central', gzad: 'Alta direita',
                    gzbe: 'Baixa esquerda', gzbd: 'Baixa direita' };
  const origens = { go1x1: '1×1', gocur: 'Curta (na área)', gomed: 'Média distância', golon: 'Longa distância' };
  const zTot = Object.keys(zonas).reduce((a, k) => a + soma(k), 0);
  const oTot = Object.keys(origens).reduce((a, k) => a + soma(k), 0);

  const maoC = soma('dmc'), maoT = maoC + soma('dme');
  const peC  = soma('dpc'), peT  = peC + soma('dpe');

  // Evolução: primeira metade contra segunda. Com menos de 4 jogos a
  // diferença entre as metades é ruído, não tendência — então não sai.
  let evolucao = null;
  if (notas.length >= 4) {
    const meio = Math.ceil(notas.length / 2);
    const m = (a) => Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 10) / 10;
    const ini = m(notas.slice(0, meio)), fim = m(notas.slice(-meio));
    evolucao = { ini, fim, delta: Math.round((fim - ini) * 10) / 10, jogos: notas.length };
  }

  // Treino
  const sess = DB.load('tp_sessions') || [];
  const tr = { presencas: 0, faltas: 0, rpeSoma: 0, rpeN: 0, carga: 0 };
  sess.forEach(t => {
    (t.attendance || []).forEach(a => {
      if (a.goalkeeperId !== g.id) return;
      if (a.status === 'present' || a.status === 'presente') tr.presencas++; else tr.faltas++;
    });
    (t.rpe || []).forEach(r => {
      if (r.goalkeeperId !== g.id) return;
      tr.carga += (+r.workload || 0);
      if (r.value != null) { tr.rpeSoma += (+r.value || 0); tr.rpeN++; }
    });
  });
  tr.chamadas = tr.presencas + tr.faltas;
  tr.carga = Math.round(tr.carga);

  const lesoes = (DB.lesoes || []).filter(l => l.gkId === g.id);
  const metas  = (DB.pid || []).filter(p => p.gkId === g.id);

  // Lacunas: o que o relatório NÃO pôde dizer, e por quê.
  const lacunas = [];
  if (!scouts.length) lacunas.push('nenhum scout registrado — todos os números de jogo ficam em branco');
  if (scouts.length && !notas.length) lacunas.push('há scout, mas nenhum com dado suficiente para gerar nota');
  if (scouts.length && zTot === 0) lacunas.push('nenhum gol com a zona do gol marcada — o mapa do gol fica vazio');
  if (scouts.length && oTot === 0) lacunas.push('nenhum gol com a origem marcada — não dá para separar 1×1 de chute longo');
  if (!tr.chamadas) lacunas.push('nenhuma chamada de treino registrada');
  else if (!tr.rpeN) lacunas.push('presença registrada, mas nenhuma PSE — não há leitura de carga');

  return {
    g, scouts, notas, soma,
    jogos: scouts.length,
    defTipos, defesas, golTipos, gols, zonas, origens, zTot, oTot,
    finalizacoes: defesas + gols,
    maoC, maoT, peC, peT,
    media: notas.length ? Math.round((notas.reduce((a, b) => a + b, 0) / notas.length) * 10) / 10 : null,
    melhor: notas.length ? Math.max(...notas) : null,
    pior: notas.length ? Math.min(...notas) : null,
    evolucao, treino: tr, lesoes, metas, lacunas,
  };
}

// Percentual com o denominador colado. Sem amostra, devolve o motivo.
function _pctCom(parte, total, unidade) {
  if (!total) return '— (sem registro)';
  return Math.round((parte / total) * 100) + '% (' + parte + ' de ' + total + (unidade ? ' ' + unidade : '') + ')';
}

function pdfGeral() {
  if (!window.jspdf) { toast('Biblioteca PDF não carregada','error'); return; }
  const goleiras = DB.goleiras;
  if (!goleiras.length) { toast('Nenhuma goleira cadastrada','error'); return; }
  const R = _pdfReport('Relatório Geral', 'Elenco e ficha de cada goleiro(a)');
  const fichas = goleiras.map(_fichaGoleira);
  const rows = fichas.map(f => {
    const avg = avgPerformance(f.g.id); const { label } = classifyPerf(avg);
    return [
      f.g.nome,
      f.g.equipe || '—',
      f.g.categoria || '—',
      f.jogos || '—',
      avg !== null ? String(avg).replace('.', ',') : '—',
      f.defesas || '—',
      f.gols || '—',
      f.finalizacoes ? Math.round((f.defesas / f.finalizacoes) * 100) + '%' : '—',
      avg !== null ? label : '—',
    ];
  });
  R.section('Elenco — Performance');
  R.table({ head: [['Goleiro(a)','Equipe','Categoria','Jogos','Nota','Defesas','Gols','% def.','Classificação']], body: rows });
  R.nota('"Jogos" é o número de scouts registrados, não de partidas do clube. '
       + '"% def." é defesas ÷ (defesas + gols sofridos) — compare só entre linhas com número de jogos parecido. '
       + 'Traço significa sem registro, não zero.');
  // ── Gráficos: comparativo do elenco ──
  const comp = goleiras.map(g => {
    const sc = _mergeScouts(DB.scouts.filter(s => s.goalkeeperId === g.id));
    const sum = k => sc.reduce((a,s) => a + (+s[k]||0), 0);
    return { nome: g.nome, avg: avgPerformance(g.id),
      def: sum('dad')+sum('dae')+sum('dbd')+sum('dbe')+sum('dc')+sum('d1x1')+sum('esq'),
      gols: sum('gda')+sum('gfa')+sum('gpe')+sum('gfl') };
  }).filter(x => x.avg != null || x.def > 0);
  if (comp.length) {
    const PAL = ['#3B82F6','#10B981','#F59E0B','#22D3EE','#EC4899','#6366F1'];
    const top = comp.slice(0, 6);
    R.section('Comparativo do Elenco', _RPT.cyan);
    R.chartPair(
      { label:'NOTA MÉDIA', color:_RPT.blueLt, cv:_pdfBarChart(
          top.map(x => x.nome.split(' ')[0].slice(0,7)),
          top.map(x => x.avg != null ? +x.avg.toFixed(1) : 0),
          top.map((_, i) => PAL[i % PAL.length])) },
      { label:'DEFESAS NO TOTAL', color:_RPT.green, cv:_pdfBarChart(
          top.map(x => x.nome.split(' ')[0].slice(0,7)),
          top.map(x => x.def),
          top.map((_, i) => PAL[i % PAL.length])) }
    );
  }
  R.section('Resumo', _RPT.green);
  R.table({ body: [['Total de goleiras', goleiras.length],['Partidas', DB.partidas.length],['Scouts', DB.scouts.length]],
    columnStyles: { 0: { fontStyle:'bold', textColor:_RPT.blueLt } } });

  // ── Uma ficha por goleira ──────────────────────────────────────────
  // Cada uma começa em página nova: a ficha é o que o técnico destaca
  // para conversar com a atleta, e meia ficha no pé da página anterior
  // não serve para isso.
  fichas.forEach((f) => {
    const g = f.g;
    R.doc.addPage();
    R.y = 24;

    const idade = g.nasc ? (() => {
      const n = new Date(g.nasc), h = new Date();
      let a = h.getFullYear() - n.getFullYear();
      const m = h.getMonth() - n.getMonth();
      if (m < 0 || (m === 0 && h.getDate() < n.getDate())) a--;
      return a >= 0 && a < 120 ? a + ' anos' : null;
    })() : null;
    const sub = [g.equipe, g.categoria, g.naipe, idade,
                 g.num ? 'camisa ' + g.num : null].filter(Boolean).join(' · ');
    R.athleteHero(g, sub || 'Sem dados de ficha');

    R.kpiRow([
      { label: 'Jogos com scout', value: f.jogos || '—' },
      { label: 'Nota média', value: f.media != null ? String(f.media).replace('.', ',') : '—',
        sub: f.notas.length ? 'de ' + f.notas.length + ' jogo(s)' : 'sem nota' },
      { label: '% de defesa', value: f.finalizacoes ? Math.round((f.defesas / f.finalizacoes) * 100) + '%' : '—',
        sub: f.finalizacoes ? f.defesas + ' de ' + f.finalizacoes + ' finalizações' : 'sem registro' },
      { label: 'Gols sofridos', value: f.jogos ? f.gols : '—' },
    ]);

    // Nada registrado: diz isso e passa para a próxima. Tabelas de zeros
    // fariam a ficha parecer cheia de informação que não existe.
    if (!f.jogos) {
      R.paragraph('Sem scout registrado para ' + g.nome + '. Os blocos de jogo desta ficha '
        + 'só aparecem depois do primeiro scout salvo.');
      if (f.treino.chamadas) {
        R.section('Treino', _RPT.green);
        R.table({ body: [
          ['Presença', _pctCom(f.treino.presencas, f.treino.chamadas, 'chamadas')],
          ['PSE média', f.treino.rpeN ? (Math.round((f.treino.rpeSoma / f.treino.rpeN) * 10) / 10 + ' (de ' + f.treino.rpeN + ' registro(s))') : '— (sem registro)'],
          ['Carga acumulada', f.treino.carga ? f.treino.carga + ' UA' : '— (sem registro)'],
        ], columnStyles: { 0: { fontStyle: 'bold' } } });
      }
      if (f.lacunas.length) { R.section('O que falta registrar', _RPT.amber); R.bullets(f.lacunas); }
      return;
    }

    // ── Defesas por tipo ──
    R.section('Defesas — por tipo');
    R.table({
      head: [['Tipo', 'Nº', 'Do total de defesas']],
      body: Object.keys(f.defTipos).map(k => [
        f.defTipos[k], f.soma(k),
        f.defesas ? Math.round((f.soma(k) / f.defesas) * 100) + '%' : '—',
      ]).concat([[{ content: 'Total', styles: { fontStyle: 'bold' } },
                  { content: f.defesas, styles: { fontStyle: 'bold' } }, '100%']]),
    });

    // ── Gols sofridos ──
    R.section('Gols sofridos', _RPT.red || _RPT.ink);
    R.table({
      head: [['Como veio', 'Nº']],
      body: Object.keys(f.golTipos).map(k => [f.golTipos[k], f.soma(k)])
        .concat([[{ content: 'Total', styles: { fontStyle: 'bold' } },
                  { content: f.gols, styles: { fontStyle: 'bold' } }]]),
    });

    if (f.zTot || f.oTot) {
      R.table({
        head: [['Onde entrou (gol)', 'Nº', 'De onde saiu (quadra)', 'Nº']],
        body: (() => {
          const z = Object.keys(f.zonas), o = Object.keys(f.origens);
          const n = Math.max(z.length, o.length);
          const linhas = [];
          for (let i = 0; i < n; i++) {
            linhas.push([
              z[i] ? f.zonas[z[i]] : '', z[i] ? f.soma(z[i]) : '',
              o[i] ? f.origens[o[i]] : '', o[i] ? f.soma(o[i]) : '',
            ]);
          }
          return linhas;
        })(),
      });
      R.nota('Zona e origem são marcadas gol a gol no Match Center. '
           + 'Marcados: ' + f.zTot + ' de ' + f.gols + ' na zona, ' + f.oTot + ' de ' + f.gols + ' na origem. '
           + 'O que não foi marcado não entra aqui — e por isso as colunas podem somar menos que o total.');
    } else if (f.gols) {
      R.nota('Nenhum destes ' + f.gols + ' gols teve zona ou origem marcada, então não há mapa para esta goleira.');
    }

    // ── Com a bola ──
    R.section('Com a bola', _RPT.cyan);
    R.table({
      body: [
        ['Distribuição de mão', _pctCom(f.maoC, f.maoT, 'tentativas')],
        ['Distribuição de pé', _pctCom(f.peC, f.peT, 'tentativas')],
        ['Interceptações', f.soma('int')],
        ['Saídas do gol', f.soma('sai')],
        ['Posicionamento (esq. / dir.)', f.soma('pose') + ' / ' + f.soma('posd')],
      ],
      columnStyles: { 0: { fontStyle: 'bold' } },
    });

    // ── Chutes sofridos por tipo ──
    const tc = { tchmed: 'Chute de média', tc1x1: '1×1', tchala: 'Chute de ala', tchst: 'Segunda trave' };
    const tcTot = Object.keys(tc).reduce((a, k) => a + f.soma(k), 0);
    if (tcTot) {
      R.section('Finalizações enfrentadas');
      R.table({ head: [['Tipo', 'Nº']], body: Object.keys(tc).map(k => [tc[k], f.soma(k)]) });
    }

    // ── Nota e evolução ──
    if (f.notas.length) {
      R.section('Nota', _RPT.green);
      R.table({
        body: [
          ['Média', String(f.media).replace('.', ',') + ' (de ' + f.notas.length + ' jogo(s))'],
          ['Melhor', String(f.melhor).replace('.', ',')],
          ['Pior', String(f.pior).replace('.', ',')],
          ['Evolução', f.evolucao
            // Uma casa decimal sempre: "7,1 -> 6" e "7,1 -> 6,0" são o
            // mesmo número, mas o primeiro parece dado truncado.
            ? (f.evolucao.ini.toFixed(1).replace('.', ',') + ' → ' + f.evolucao.fim.toFixed(1).replace('.', ',')
               + ' (' + (f.evolucao.delta >= 0 ? '+' : '') + f.evolucao.delta.toFixed(1).replace('.', ',') + ')'
               + ' · 1ª contra 2ª metade de ' + f.evolucao.jogos + ' jogos')
            : '— precisa de 4 jogos; com menos, a diferença é ruído'],
        ],
        columnStyles: { 0: { fontStyle: 'bold' } },
      });
      if (f.notas.length >= 2) {
        try {
          // Uma barra por jogo, na ordem em que foram registrados. Verde
          // acima da média da goleira, cinza abaixo: a comparação é com
          // ela mesma, não com um alvo inventado.
          R.chartFull('NOTA JOGO A JOGO', R.acento, _pdfBarChart(
            f.notas.map((_, i) => String(i + 1)),
            f.notas.map(n => Math.round(n * 10) / 10),
            f.notas.map(n => (n >= f.media ? '#146E4A' : '#9AA0AA'))), 46);
          R.nota('Cada barra é um jogo, na ordem de registro. Verde = acima da média dela ('
               + String(f.media).replace('.', ',') + '), cinza = abaixo.');
        } catch (e) { /* gráfico é acessório: a tabela acima já diz tudo */ }
      }
    }

    // ── Treino ──
    if (f.treino.chamadas || f.treino.rpeN) {
      R.section('Treino', _RPT.green);
      R.table({
        body: [
          ['Presença', _pctCom(f.treino.presencas, f.treino.chamadas, 'chamadas')],
          ['Faltas', f.treino.chamadas ? f.treino.faltas : '— (sem registro)'],
          ['PSE média', f.treino.rpeN
            ? (Math.round((f.treino.rpeSoma / f.treino.rpeN) * 10) / 10 + ' (de ' + f.treino.rpeN + ' registro(s))')
            : '— (sem registro)'],
          ['Carga acumulada', f.treino.carga ? f.treino.carga + ' UA' : '— (sem registro)'],
        ],
        columnStyles: { 0: { fontStyle: 'bold' } },
      });
    }

    // ── Lesões e metas ──
    if (f.lesoes.length) {
      R.section('Lesões', _RPT.amber);
      R.table({
        head: [['Data', 'Tipo / região', 'Situação']],
        body: f.lesoes.slice(0, 12).map(l => [
          l.data || '—',
          [l.tipo, l.regiao].filter(Boolean).join(' · ') || '—',
          [l.status, l.gravidade].filter(Boolean).join(' · ') || '—',
        ]),
      });
    }
    if (f.metas.length) {
      R.section('Plano individual (PID)');
      R.table({
        head: [['Objetivo', 'Área', 'Situação', 'Progresso']],
        body: f.metas.slice(0, 12).map(m => [
          String(m.descricao || '—').slice(0, 60),
          m.area || '—',
          m.status || '—',
          m.progresso != null ? m.progresso + '%' : '—',
        ]),
      });
    }

    if (f.lacunas.length) {
      R.section('O que falta registrar', _RPT.amber);
      R.bullets(f.lacunas);
      R.nota('Isto não é defeito do relatório: é o que ainda não foi medido. '
           + 'Cada item aqui é um número que a ficha poderia ter na próxima vez.');
    }
  });

  R.finish('gkhub_relatorio_geral_'+_rptDate()+'.pdf');
  logReport({ type: 'geral', title: 'Relatório Geral do Elenco' });
  toast('PDF gerado!','success');
  if (loadPreferences().notifPdf) _sendNotif('PDF gerado', 'Relatório Geral exportado', 'pdf');
}
function pdfIndividual() {
  const gkId = document.getElementById('pdf-gk-select').value;
  if (!gkId) { toast('Selecione um(a) goleiro(a)','error'); return; }
  const gk = DB.goleiras.find(g=>g.id===gkId);
  if (!window.jspdf) { toast('Biblioteca PDF não carregada','error'); return; }
  const R = _pdfReport('Relatório Individual', gk.nome);

  const scouts = _mergeScouts(DB.scouts.filter(s=>s.goalkeeperId===gkId));
  const sum = k => scouts.reduce((acc,s)=>acc+(+s[k]||0),0);
  const avg = avgPerformance(gkId); const cls = classifyPerf(avg);
  const def  = sum('dad')+sum('dae')+sum('dbd')+sum('dbe')+sum('dc')+sum('d1x1')+sum('esq');
  const gols = sum('gda')+sum('gfa')+sum('gpe')+sum('gfl');
  const distC = sum('dpc')+sum('dmc'), distE = sum('dpe')+sum('dme'), distT = distC+distE;
  const taxaDef  = (def+gols) ? def/(def+gols) : null;
  const taxaDist = distT ? distC/distT : null;

  const safe = (fn, dflt) => { try { return fn(); } catch(e) { return dflt; } };
  const rating = safe(()=>computeGKRating(gkId, false), { score:null });
  const gsaa   = safe(()=>computeGSAAFromScouts(gkId), { shots:0 });
  const igd    = safe(()=>computeIGD(gkId), { score:null });
  const acwr   = safe(()=>_tpACWR(gkId), { ratio:null });
  const mod    = gk.modalidade === 'beach' ? 'beach' : 'futsal';
  const naipe  = gk.naipe === 'masculino' ? 'masculino' : 'feminino';
  const ref    = safe(()=>gkBench(mod)[naipe], { saveRate:null, dist:null });

  // ── Capa da atleta + indicadores ──
  R.athleteHero(gk, [gk.equipe, gk.categoria, mod==='beach'?'Beach Soccer':'Futsal'].filter(Boolean).join(' · '));
  R.kpiRow([
    { label:'Nota média', value: avg!=null ? avg.toFixed(1) : '—', sub: avg!=null ? cls.label : 'sem dados', color:_RPT.blueLt },
    { label:'GK Rating', value: rating.score!=null ? rating.score : '—', sub: rating.score!=null ? (rating.tier||'')+' · '+(rating.games||0)+' jogos' : 'sem dados', color:_RPT.green },
    { label:'% de defesa', value: taxaDef!=null ? Math.round(taxaDef*100)+'%' : '—', sub: ref.saveRate!=null ? 'ref. '+Math.round(ref.saveRate*100)+'%' : '', color:_RPT.cyan },
    { label:'Gols evitados', value: gsaa.shots ? (gsaa.gsaa>=0?'+':'')+gsaa.gsaa : '—', sub: gsaa.shots ? gsaa.shots+' finalizações' : 'sem dados', color: (gsaa.gsaa||0)>=0 ? _RPT.green : _RPT.red },
  ]);

  // ── Resumo executivo ──
  const bul = [];
  if (scouts.length) bul.push(scouts.length + ' partida(s) com scout' + (avg!=null ? ', nota média ' + avg.toFixed(1) + ' (' + cls.label.toLowerCase() + ')' : '') + '.');
  if (taxaDef != null && ref.saveRate != null) {
    const dif = Math.round((taxaDef - ref.saveRate) * 100);
    bul.push('Taxa de defesa de ' + Math.round(taxaDef*100) + '%, ' +
      (dif >= 0 ? dif + ' pontos ACIMA' : Math.abs(dif) + ' pontos abaixo') +
      ' da referência para ' + naipe + ' no ' + (mod==='beach'?'beach soccer':'futsal') + ' (' + Math.round(ref.saveRate*100) + '%).');
  }
  if (gsaa.shots) bul.push('Gols evitados: ' + (gsaa.gsaa>=0?'+':'') + gsaa.gsaa + ' em relação ao esperado — sofreu ' + gsaa.goals + ' em ' + gsaa.shots + ' finalizações enfrentadas.');
  if (taxaDist != null && ref.dist != null) {
    const dd = Math.round((taxaDist - ref.dist) * 100);
    bul.push('Precisão de distribuição de ' + Math.round(taxaDist*100) + '% (' + (dd>=0? '+'+dd : dd) + ' vs. referência).');
  }
  const zonas = { 'alta esquerda':sum('dae'), 'alta direita':sum('dad'), 'baixa esquerda':sum('dbe'), 'baixa direita':sum('dbd'), 'central':sum('dc') };
  const zTop = Object.entries(zonas).sort((x,y)=>y[1]-x[1])[0];
  if (zTop && zTop[1] > 0) bul.push('Zona de maior volume de defesas: ' + zTop[0] + ' (' + zTop[1] + ').');
  if (acwr.ratio != null) bul.push('Carga de treino (ACWR) em ' + acwr.ratio + ' — ' + acwr.status + '.');
  if (bul.length) { R.section('Resumo Executivo', _RPT.blueLt); R.bullets(bul); }

  // ── Ficha ──
  R.section('Ficha da Atleta');
  R.table({ head: [['Dado','Valor']], body: [
    ['Nome', gk.nome],['Equipe', gk.equipe||'—'],['Categoria', gk.categoria||'—'],
    ['Modalidade', mod==='beach'?'Beach Soccer':'Futsal'],
    ['Naipe', gk.naipe ? (gk.naipe==='masculino'?'Masculino':'Feminino') : '—'],
    ['Altura', gk.altura?gk.altura+' cm':'—'],['Peso', gk.peso?gk.peso+' kg':'—'],
    ['Pé dominante', gk.pe||'—'],['Performance média', avg!==null?avg+' ('+cls.label+')':'sem dados'],
    ['IGD — Índice Global', igd.score!=null ? igd.score+' / 100' : 'sem dados'],
    ['Partidas com scout', scouts.length],
  ], columnStyles: { 0: { fontStyle:'bold', textColor:_RPT.blueLt, cellWidth:60 } } });

  // ── GK Rating explicado ──
  if (rating.score != null && Array.isArray(rating.breakdown) && rating.breakdown.length) {
    R.section('GK Rating — Como foi calculado', _RPT.green);
    R.table({ head: [['Componente','Efeito']], body: rating.breakdown.map(b => [
      b.label + (b.hint ? ' (' + b.hint + ')' : ''),
      (typeof b.value === 'number' ? (b.kind==='mod' && b.value>=0 ? '+' : '') + Math.round(b.value*10)/10 : String(b.value)),
    ]).concat([['GK Rating final', rating.score + ' / 100' + (rating.tier ? ' — ' + rating.tier : '')]]),
      columnStyles: { 0:{ textColor:_RPT.txt }, 1:{ halign:'right', fontStyle:'bold', textColor:_RPT.blueLt } } });
  }

  if (scouts.length) {
    // ── Estatísticas ──
    R.section('Estatísticas Acumuladas', _RPT.green);
    R.table({ head: [['Métrica','Total']], body: [
      ['Defesas Alta E', sum('dae')],['Defesas Alta D', sum('dad')],
      ['Defesas Baixa E', sum('dbe')],['Defesas Baixa D', sum('dbd')],
      ['Defesa Central', sum('dc')],['Defesa 1×1', sum('d1x1')],['Esquadros', sum('esq')],
      ['Saídas do gol', sum('sai')],['Interceptações', sum('int')],
      ['Gols sofridos', gols],
    ], columnStyles: { 0: { fontStyle:'bold', textColor:_RPT.blueLt } } });

    // ── Gráficos ──
    const pts = scouts.map(s => {
      const p = DB.partidas.find(x => x.id === s.partidaId);
      return { p, nota: calcPerformance(s) };
    }).filter(x => x.p && x.nota != null)
      .sort((x,y) => String(x.p.data||'').localeCompare(String(y.p.data||'')))
      .map(x => ({ label: (x.p.adversario||'—').slice(0,9), value: x.nota }));

    if (pts.length >= 2 || def + gols > 0) R.section('Gráficos', _RPT.cyan);
    if (pts.length >= 2) {
      R.chartFull('EVOLUÇÃO DA NOTA POR PARTIDA', _RPT.blueLt,
        _pdfTrendChart(pts, { color:'#3B82F6', floor:0, decimals:1 }), 56);
    }
    if (def + gols > 0) {
      R.chartPair(
        { label:'DEFESAS POR TIPO', color:_RPT.cyan, cv:_pdfBarChart(
            ['Alta E','Alta D','Baixa E','Baixa D','Central','1×1'],
            [sum('dae'),sum('dad'),sum('dbe'),sum('dbd'),sum('dc'),sum('d1x1')],
            ['#6366F1','#3B82F6','#22D3EE','#10B981','#F59E0B','#EC4899']) },
        { label:'DISTRIBUIÇÃO (PASSES)', color:_RPT.amber, cv:_pdfDonut(distC, distE, taxaDist) }
      );
      R.chartPair(
        { label:'MAPA DE DEFESAS (ZONAS DO GOL)', color:_RPT.cyan, cv:_pdfHeatmap(
            [[sum('dae'),sum('dc'),sum('dad')],[0,sum('d1x1'),0],[sum('dbe'),sum('esq'),sum('dbd')]], def, gols) },
        gols > 0 ? { label:'GOLS SOFRIDOS POR TIPO', color:_RPT.red, cv:_pdfPie([
            { label:'Dentro da área', value:sum('gda'), color:'#EF4444' },
            { label:'Fora da área',   value:sum('gfa'), color:'#F59E0B' },
            { label:'Pênalti',        value:sum('gpe'), color:'#8B5CF6' },
            { label:'Falta',          value:sum('gfl'), color:'#22D3EE' },
          ], gols, 'sofridos') } : null
      );
    }

    // ── Parecer técnico ──
    const parecer = safe(()=>_gerarParecer(avg||0, taxaDef, taxaDist, def, gols, sum('d1x1'), sum('int'), 0, 0), null);
    if (parecer) { R.section('Parecer Técnico', _RPT.amber); R.paragraph(parecer); }
  }

  // ── Carga de treino ──
  if (acwr.ratio != null) {
    R.section('Carga de Treino', _RPT.cyan);
    R.table({ body: [
      ['Carga aguda (7 dias)', acwr.acute],
      ['Carga crônica (28 dias)', acwr.chronic],
      ['ACWR (aguda / crônica)', acwr.ratio],
      ['Leitura', acwr.status],
    ], columnStyles: { 0:{ fontStyle:'bold', textColor:_RPT.blueLt } } });
  }

  // ── Lesões ──
  const les = safe(()=>DB.lesoes.filter(l=>l.goalkeeperId===gkId), []);
  if (les.length) {
    R.section('Histórico de Lesões', _RPT.red);
    R.table({ head:[['Data','Tipo','Local','Status']],
      body: les.slice(0,12).map(l=>[ l.data?formatDate(l.data):'—', l.tipo||'—', l.local||l.regiao||'—', l.status||'—' ]) });
  }

  // ── Plano individual ──
  const pid = safe(()=>DB.pid.filter(p=>p.goalkeeperId===gkId), []);
  if (pid.length) {
    R.section('Plano Individual de Desenvolvimento', _RPT.green);
    R.table({ head:[['Objetivo','Prazo','Status']],
      body: pid.slice(0,12).map(p=>[ p.objetivo||p.titulo||'—', p.prazo?formatDate(p.prazo):'—', p.status||'—' ]),
      columnStyles:{ 0:{ cellWidth:95 } } });
  }

  R.finish('gkhub_'+gk.nome.replace(/\s/g,'_')+'_'+_rptDate()+'.pdf');
  logReport({ type: 'individual', title: 'Relatório Individual — ' + gk.nome, athlete: gk.nome, athleteId: gk.id });
  toast('PDF gerado!','success');
  if (loadPreferences().notifPdf) _sendNotif('PDF gerado', `Relatório de ${gk.nome} exportado`, 'pdf');
}
function pdfPartidas() {
  const partidas = DB.partidas;
  if (!partidas.length) { toast('Nenhuma partida registrada','error'); return; }
  if (!window.jspdf) { toast('Biblioteca PDF não carregada','error'); return; }
  const R = _pdfReport('Relatório de Partidas');
  const gkMap = Object.fromEntries(DB.goleiras.map(g=>[g.id,g.nome]));
  const rows = [...partidas].sort((a,b)=>(b.data||'').localeCompare(a.data||'')).map(p => {
    const hasScore = p.gf != null && p.gc != null;
    const r = hasScore ? (p.gf>p.gc?'V':p.gf<p.gc?'D':'E') : '—';
    const score = hasScore ? `${r} ${p.gf}×${p.gc}` : '—';
    return [p.data?formatDate(p.data):'—', p.adversario, p.competicao||'—', gkMap[p.goalkeeperId]||'—', score];
  });
  // ── Gráficos: aproveitamento e gols sofridos ──
  const comPlacar = partidas.filter(p => p.gf != null && p.gc != null);
  if (comPlacar.length) {
    const v = comPlacar.filter(p => p.gf > p.gc).length;
    const e = comPlacar.filter(p => p.gf === p.gc).length;
    const d = comPlacar.filter(p => p.gf < p.gc).length;
    const aprov = Math.round(((v + e*0.5) / comPlacar.length) * 100);
    const cron = [...comPlacar].sort((a,b) => String(a.data||'').localeCompare(String(b.data||'')));
    R.section('Panorama', _RPT.cyan);
    R.chartPair(
      { label:'RESULTADOS', color:_RPT.green, cv:_pdfPie([
          { label:'Vitórias', value:v, color:'#10B981' },
          { label:'Empates',  value:e, color:'#F59E0B' },
          { label:'Derrotas', value:d, color:'#EF4444' },
        ], aprov + '%', 'aproveitamento') },
      { label:'SALDO DE GOLS POR PARTIDA', color:_RPT.blueLt, cv: cron.length >= 2
          ? _pdfTrendChart(cron.slice(-12).map(p => ({ label:(p.adversario||'—').slice(0,8), value:(p.gf - p.gc) })),
              { color:'#22D3EE', decimals:0 })
          : null }
    );
  }
  R.section('Partidas Registradas');
  R.table({ head: [['Data','Adversário','Competição','Goleiro(a)','Resultado']], body: rows,
    columnStyles: { 4: { fontStyle:'bold', halign:'center' } } });
  R.finish('gkhub_partidas_'+_rptDate()+'.pdf');
  logReport({ type: 'partidas', title: 'Relatório de Partidas' });
  toast('PDF gerado!','success');
  if (loadPreferences().notifPdf) _sendNotif('PDF gerado', 'Relatório de Partidas exportado', 'pdf');
}

function updateCompSelect() {
  const comps = [...new Set(DB.partidas.map(p => p.competicao || '').filter(Boolean))].sort();
  const el = document.getElementById('pdf-comp-select');
  if (!el) return;
  el.innerHTML = '<option value="">Selecione a competição…</option>' +
    comps.map(c => `<option value="${c}">${c}</option>`).join('');
}

function updatePdfSelects() {
  const el = document.getElementById('pdf-gk-select');
  if (!el) return;
  el.innerHTML = '<option value="">Selecione o(a) goleiro(a)…</option>' +
    DB.goleiras.map(g => `<option value="${g.id}">${_esc(g.nome)}</option>`).join('');
}

function pdfCompeticao() {
  const comp = document.getElementById('pdf-comp-select').value;
  if (!comp) { toast('Selecione uma competição', 'error'); return; }
  const partidas = DB.partidas.filter(p => (p.competicao || '') === comp);
  if (!partidas.length) { toast('Nenhuma partida nesta competição', 'error'); return; }
  if (!window.jspdf) { toast('Biblioteca PDF não carregada','error'); return; }
  const R = _pdfReport('Relatório de Competição', comp);
  const doc = R.doc, M = R.M;
  const goleiras = DB.goleiras;
  const gkMap = Object.fromEntries(goleiras.map(g => [g.id, g.nome]));
  const scouts = DB.scouts;

  // ── Tabela de partidas ──
  R.section('Partidas');
  const rowsP = [...partidas].sort((a,b) => (a.data||'').localeCompare(b.data||'')).map(p => {
    const gkNome = gkMap[p.goalkeeperId] || '—';
    const gk2Nome = p.gk2Id ? (gkMap[p.gk2Id] || '—') : '';
    const gkCell = gk2Nome ? `${gkNome} (${p.periodo1||'1ºT'}) / ${gk2Nome} (${p.periodo2||'2ºT'})` : gkNome;
    const hasScore = p.gf != null && p.gc != null;
    const r = hasScore ? (p.gf > p.gc ? 'V' : p.gf < p.gc ? 'D' : 'E') : '';
    const ptScouts = scouts.filter(s => s.partidaId === p.id);
    const def = ptScouts.reduce((a,s) => a+(+s.dad||0)+(+s.dae||0)+(+s.dbd||0)+(+s.dbe||0)+(+s.dc||0), 0);
    return [p.data ? formatDate(p.data) : '—', p.adversario, gkCell, hasScore ? `${r} ${p.gf}×${p.gc}` : '—', def || '—', p.gc ?? '—'];
  });
  R.table({
    head: [['Data','Adversário','Goleiro(a)(s)','Resultado','Defesas','G. Sofr.']],
    body: rowsP, styles: { fontSize: 8, cellPadding: 2.2 },
    columnStyles: { 2: { cellWidth: 58 }, 3: { halign:'center', fontStyle:'bold' }, 4: { halign:'center' }, 5: { halign:'center' } }
  });

  // ── Performance das goleiras nesta competição ──
  const gkIds = [...new Set([
    ...partidas.map(p => p.goalkeeperId).filter(Boolean),
    ...partidas.map(p => p.gk2Id).filter(Boolean)
  ])];
  const rowsGK = gkIds.map(gkId => {
    const gk = goleiras.find(g => g.id === gkId);
    if (!gk) return null;
    const ptIds = partidas.filter(p => p.goalkeeperId === gkId || p.gk2Id === gkId).map(p => p.id);
    const sc = _mergeScouts(scouts.filter(s => s.goalkeeperId === gkId && ptIds.includes(s.partidaId)));
    const notas = sc.map(calcPerformance).filter(n => n !== null);
    const avg = notas.length ? Math.round((notas.reduce((a,b)=>a+b,0)/notas.length)*10)/10 : null;
    const { label } = classifyPerf(avg);
    const totalDef = sc.reduce((a,s)=>a+(+s.dad||0)+(+s.dae||0)+(+s.dbd||0)+(+s.dbe||0)+(+s.dc||0),0);
    const totalGols = sc.reduce((a,s)=>a+(+s.gda||0)+(+s.gfa||0)+(+s.gpe||0)+(+s.gfl||0),0);
    return [gk.nome, ptIds.length, sc.length, totalDef, totalGols, avg ?? '—', avg ? label : '—'];
  }).filter(Boolean);

  if (rowsGK.length) {
    R.section('Performance dos(as) Goleiros(as)', _RPT.green);
    R.table({
      head: [['Goleiro(a)','Partidas','Scouts','Defesas','G. Sofr.','Nota Média','Classificação']],
      body: rowsGK, styles: { fontSize: 8 },
      columnStyles: { 1:{halign:'center'}, 2:{halign:'center'}, 3:{halign:'center'}, 4:{halign:'center'}, 5:{halign:'center',fontStyle:'bold'} }
    });
  }

  // ── Resumo ──
  const totalJogos = partidas.length;
  const comPlacar = partidas.filter(p => p.gf != null && p.gc != null);
  const vitorias = comPlacar.filter(p => p.gf > p.gc).length;
  const derrotas = comPlacar.filter(p => p.gf < p.gc).length;
  const empates  = comPlacar.filter(p => p.gf === p.gc).length;
  R.section('Resumo da Competição', _RPT.amber);
  R.table({
    body: [
      ['Partidas disputadas', totalJogos],
      ['Vitórias', vitorias], ['Empates', empates], ['Derrotas', derrotas],
      ['Aproveitamento', comPlacar.length ? Math.round(((vitorias + empates*0.5)/comPlacar.length)*100)+'%' : '—'],
    ],
    columnStyles: { 0: { fontStyle: 'bold', textColor: _RPT.blueLt } }
  });

  // ── Gráficos por goleira (painéis do framework: a altura sai da
  //    proporção do canvas, então mudar um gráfico não distorce o PDF) ──
  let firstChart = true;
  gkIds.forEach(gkId => {
    const gk = goleiras.find(g => g.id === gkId);
    if (!gk) return;
    const ptIds = partidas.filter(p => p.goalkeeperId === gkId || p.gk2Id === gkId).map(p => p.id);
    const sc = _mergeScouts(scouts.filter(s => s.goalkeeperId === gkId && ptIds.includes(s.partidaId)));
    if (!sc.length) return;
    const sum = k => sc.reduce((a, s) => a + (+s[k] || 0), 0);
    const def = sum('dad') + sum('dae') + sum('dbd') + sum('dbe') + sum('dc') + sum('d1x1') + sum('esq');
    const gol = sum('gda') + sum('gfa') + sum('gpe') + sum('gfl');
    const distC = sum('dpc') + sum('dmc'), distE = sum('dpe') + sum('dme');
    const distT = distC + distE, taxaDist = distT > 0 ? distC / distT : null;
    if (def + gol + distT === 0) return;

    if (firstChart) { R.section('Gráficos da Competição', _RPT.cyan); firstChart = false; }

    R.ensure(14);
    doc.setFont('helvetica','bold'); doc.setFontSize(10.5); R.sT(_RPT.blueLt);
    doc.text(gk.nome, M, R.y); R.y += 4;

    R.chartPair(
      { label:'DEFESAS POR TIPO', color:_RPT.cyan, cv:_pdfBarChart(
          ['Alta E', 'Alta D', 'Baixa E', 'Baixa D', 'Central', '1×1'],
          [sum('dae'), sum('dad'), sum('dbe'), sum('dbd'), sum('dc'), sum('d1x1')],
          ['#6366F1', '#3B82F6', '#22D3EE', '#10B981', '#F59E0B', '#EC4899']) },
      { label:'DISTRIBUIÇÃO (PASSES)', color:_RPT.amber, cv:_pdfDonut(distC, distE, taxaDist) }
    );
    R.chartPair(
      { label:'MAPA DE DEFESAS (ZONAS DO GOL)', color:_RPT.cyan, cv:_pdfHeatmap(
          [[sum('dae'), sum('dc'), sum('dad')], [0, sum('d1x1'), 0], [sum('dbe'), sum('esq'), sum('dbd')]], def, gol) },
      gol > 0 ? { label:'GOLS SOFRIDOS POR TIPO', color:_RPT.red, cv:_pdfPie([
          { label:'Dentro da área', value:sum('gda'), color:'#EF4444' },
          { label:'Fora da área',   value:sum('gfa'), color:'#F59E0B' },
          { label:'Pênalti',        value:sum('gpe'), color:'#8B5CF6' },
          { label:'Falta',          value:sum('gfl'), color:'#22D3EE' },
        ], gol, 'sofridos') } : null
    );
    R.y += 6;
  });

  R.finish('gkhub_' + comp.replace(/\s+/g,'_') + '_' + _rptDate() + '.pdf');
  logReport({ type: 'competicao', title: 'Relatório — ' + comp, competition: comp });
  toast('PDF gerado!','success');
  if (loadPreferences().notifPdf) _sendNotif('PDF gerado', `Relatório de ${comp} exportado`, 'pdf');
}

// ═══════════════════════════════════════════════════════════
// MATCH CENTER — Central de Análise Profissional
// ═══════════════════════════════════════════════════════════
// Os nove últimos campos são DETALHAMENTO do gol, não contadores de gol.
// Distinção que não dá para errar: o total de gols segue saindo de
// gda+gfa+gpe+gfl, somado em 35 lugares do app (nota, clean sheets, painel,
// PDF). Se a origem e a zona virassem contadores próprios, cada um desses
// lugares passaria a contar a menos — em silêncio. Então um toque na origem
// incrementa o contador antigo E o detalhe novo; os totais não mudam.
//   go* = de ONDE saiu   (1x1, curta/dentro da área, média, longa)
//   gz* = ONDE entrou no gol (alta esq/dir, central, baixa esq/dir)
const MC_GOL_ORIGEM = ['go1x1','gocur','gomed','golon'];
const MC_GOL_ZONA   = ['gzae','gzad','gzc','gzbe','gzbd'];
const MC_FIELDS = ['dad','dae','dbd','dbe','dc','d1x1','esq','gda','gfa','gpe','gfl','dpc','dpe','dmc','dme','int','pose','posd','sai','golgk','ca','cv',
  ...MC_GOL_ORIGEM, ...MC_GOL_ZONA];

// Botões de defesa/distribuição/outros por MODALIDADE. Mesmos CAMPOS de dados
// (para não quebrar notas/heatmap) — muda só rótulo/ordem/ênfase. Beach: jogo
// aéreo/voleio e distribuição por arremesso (mão) primeiro.
let _mcMod = 'futsal';
const MC_BUTTONS = {
  futsal: {
    def: [['dad','Alta<br>Direita','Alta Dir.'],['dae','Alta<br>Esquerda','Alta Esq.'],['dc','Central','Central'],['dbd','Baixa<br>Direita','Baixa Dir.'],['dbe','Baixa<br>Esquerda','Baixa Esq.'],['esq','Esquadro','Esquadro']],
    dist: [['dpc','Pé<br>Certo','Pé Certo'],['dpe','Pé<br>Errado','Pé Errado'],['dmc','Mão<br>Certa','Mão Certa'],['dme','Mão<br>Errada','Mão Errada']],
    out: [['int','Interceptação','Interceptação'],['sai','Saída<br>do Gol','Saída'],['pose','Posic.<br>Esq.','Pos. Esq.'],['posd','Posic.<br>Dir.','Pos. Dir.']],
    distTitle: '🟡 Distribuição',
  },
  beach: {
    def: [['dad','Aérea<br>Direita','Aérea Dir.'],['dae','Aérea<br>Esquerda','Aérea Esq.'],['dc','Aérea<br>Central','Aérea Central'],['dbd','Rasteira<br>Direita','Rasteira Dir.'],['dbe','Rasteira<br>Esquerda','Rasteira Esq.'],['esq','Voleio/<br>Bicicleta','Voleio/Bicicleta']],
    dist: [['dmc','Arremesso<br>Certo','Arremesso Certo'],['dme','Arremesso<br>Errado','Arremesso Errado'],['dpc','Pé<br>Certo','Pé Certo'],['dpe','Pé<br>Errado','Pé Errado']],
    out: [['int','Interceptação','Interceptação'],['sai','Saída/<br>Soco','Saída/Soco'],['pose','Posic.<br>Esq.','Pos. Esq.'],['posd','Posic.<br>Dir.','Pos. Dir.']],
    distTitle: '🟡 Distribuição (arremesso)',
  },
};
function _mcEsc(s) { return String(s).replace(/'/g, "\\'"); }
function mcRenderButtons() {
  const cfg = MC_BUTTONS[_mcMod] || MC_BUTTONS.futsal;
  const build = (arr, cls) => arr.map(([f, html, label]) => {
    const tipo = cls === 'mc-btn-def' ? 'def' : cls === 'mc-btn-dist' ? 'dist' : 'out';
    // "Gol da goleira" tem ação própria (soma ao placar) e destaque visual.
    if (f === 'golgk') return `<button class="mc-btn ${cls}" style="border-color:rgba(16,185,129,.5);color:#10B981;font-weight:700;" onclick="mcGolGoleira()">${html}</button>`;
    return `<button class="mc-btn ${cls}" onclick="mcEvento('${f}','${_mcEsc(label)}','${tipo}')">${html}</button>`;
  }).join('');
  const dg = document.getElementById('mc-def-grid'); if (dg) dg.innerHTML = build(cfg.def, 'mc-btn-def');
  const sg = document.getElementById('mc-dist-grid'); if (sg) sg.innerHTML = build(cfg.dist, 'mc-btn-dist');
  const og = document.getElementById('mc-out-grid'); if (og) og.innerHTML = build(cfg.out, 'mc-btn-out');
  const dt = document.getElementById('mc-dist-title'); if (dt) dt.textContent = cfg.distTitle;
}
// Não há mais seletor de modalidade no Match Center: a modalidade vem da
// ficha da goleira (ver mcIniciar). O código de beach soccer continua aqui
// só para ler cadastro antigo — não dá para criar um novo.

// Regras de tempo por modalidade: Futsal = 2 tempos de 20 min; Beach = 3 períodos de 12 min
function _mcPeriods() { return _mcMod === 'beach' ? { n: 3, sec: 720, lbl: 'Período' } : { n: 2, sec: 1200, lbl: 'Tempo' }; }
const _MC_ORD = ['', '1º', '2º', '3º', '4º'];
function _mcRefreshPeriodUI() {
  const info = _mcPeriods();
  const badge = document.getElementById('mc-periodo-badge');
  if (badge) {
    badge.textContent = (_MC_ORD[mcPeriodo] || '1º') + ' ' + info.lbl.toUpperCase() + ' · ' + (info.sec / 60) + ' min';
    const p1 = mcPeriodo <= 1;
    badge.style.background = p1 ? 'rgba(59,130,246,.1)' : 'rgba(245,158,11,.1)';
    badge.style.color = p1 ? 'var(--primary)' : 'var(--warning)';
    badge.style.borderColor = p1 ? 'rgba(59,130,246,.3)' : 'rgba(245,158,11,.3)';
  }
  const btn = document.getElementById('mc-btn-2t');
  if (btn) {
    if (mcPeriodo >= info.n) btn.style.display = 'none';
    else btn.textContent = '⏩ ' + _MC_ORD[mcPeriodo + 1] + ' ' + info.lbl;
  }
}

let mcData = {};
let mcLog = [];
let mcTimerInterval = null;
let mcSeconds = 0;
let mcRunning = false;
let mcTimerEverRan = false;   // cronômetro já foi iniciado alguma vez nesta partida?
let mcRelChart = null;        // instância do gráfico de momento da nota (relatório)
let mcRelChartAprov = null;   // gráfico de aproveitamento (defesas x gols)
let mcRelChartDist = null;    // gráfico de distribuição (pé/mão certo x errado)
let mcPeriodo = 1;
let mcPlacar = { nos: 0, adv: 0 };
let mcGkSegmentos = [];
// Enhanced state
let mcNotaAtual = 7.0;
let mcNotaHistory = [];   // [{sec, nota}]
let mcStreak = 0;
let mcMaxStreak = 0;
let mcMaxNota = 7.0;
let mcMinNota = 7.0;
let mcLastGolSec = null;
let mcMaxSemGolSec = 0;
let mcMapMode = 'def';
let mcMomentumChart = null;
let mcMomentumOpen = false;
let mcCurrentReportSegs = null;
// Timeline de Desempenho
let mcTimelineChart = null;
let mcTimelineOpen = false;
let mcPosStreak = 0;
let mcNegStreak = 0;
let mcMaxPosStreak = 0;
let mcMaxNegStreak = 0;
let mcBestNotaSec = 0;
let mcWorstNotaSec = 0;
// Pending data for post-game modal
let mcPendingSegmentos = null;
let mcPendingPId = null;
// Tempo Técnico
let mcTTInterval = null;
let mcTTSeconds = 0;
let mcTTWasRunning = false;

const MC_NOTA_PESOS = {
  dad:+0.20, dae:+0.20,            // defesa difícil
  dbd:+0.05, dbe:+0.05, dc:+0.05,  // defesa simples
  d1x1:+0.25,                       // defesa 1x1
  esq:+0.25,                        // esquadro
  dpc:+0.05, dmc:+0.05,             // distribuição correta
  dpe:-0.10, dme:-0.10,             // distribuição errada
  gda:-0.20, gfa:-0.20, gpe:-0.20, gfl:-0.20, // gol sofrido
  int:+0.10, sai:+0.10,             // interceptação / saída correta
  pose:+0.05, posd:+0.05,           // posicionamento
  golgk:+0.40,                      // gol marcado pela goleira (grande positivo)
  ca:-0.15, cv:-0.35                // cartão amarelo / vermelho (disciplina)
};

const MC_ICONS = {
  def:'🧤', gol:'⚽', dist:'🎯', out:'🛡️',
  sub:'🔄', periodo:'─', 'placar-nos':'⚽', 'placar-adv':'⚽', tt:'⏱', golgk:'🧤', card:'🟨'
};

const MC_TIPO_ICONS = {
  dad:'🧤', dae:'🧤', dbd:'🧤', dbe:'🧤', dc:'🧤', d1x1:'🥊', esq:'💥',
  gda:'⚽', gfa:'⚽', gpe:'⚽', gfl:'⚽',
  dpc:'🎯', dpe:'❌', dmc:'🎯', dme:'❌',
  int:'🛡️', sai:'🏃', pose:'📍', posd:'📍', ca:'🟨', cv:'🟥'
};

// Liga/desliga o badge "AO VIVO" da barra lateral conforme há ou não uma
// partida em andamento (começou e ainda não foi encerrada/resetada).
function _mcLiveBadge() {
  const el = document.getElementById('mc-live-badge');
  if (el) el.style.display = (typeof mcTimerEverRan !== 'undefined' && mcTimerEverRan) ? '' : 'none';
}

function mcReset() {
  MC_FIELDS.forEach(f => mcData[f] = 0);
  mcLog = []; mcSeconds = 0; mcRunning = false; mcTimerEverRan = false;
  try { _mcLiveBadge(); } catch (e) {}
  mcPeriodo = 1; mcPlacar = { nos:0, adv:0 };
  mcGkSegmentos = [];
  mcNotaAtual = 7.0; mcNotaHistory = [];
  mcStreak = 0; mcMaxStreak = 0;
  mcMaxNota = 7.0; mcMinNota = 7.0;
  mcLastGolSec = null; mcMaxSemGolSec = 0;
  mcMapMode = 'def';
  mcMomentumOpen = false;
  mcTimelineOpen = false;
  mcPosStreak = 0; mcNegStreak = 0; mcMaxPosStreak = 0; mcMaxNegStreak = 0;
  mcBestNotaSec = 0; mcWorstNotaSec = 0;
  mcCurrentReportSegs = null; mcPendingSegmentos = null; mcPendingPId = null;
  mcTTSeconds = 0; mcTTWasRunning = false;
  if (mcTimerInterval) { clearInterval(mcTimerInterval); mcTimerInterval = null; }
  if (mcTTInterval) { clearInterval(mcTTInterval); mcTTInterval = null; }
  if (mcMomentumChart) { mcMomentumChart.destroy(); mcMomentumChart = null; }
  if (mcTimelineChart) { mcTimelineChart.destroy(); mcTimelineChart = null; }
  const _sb = document.getElementById('mc-sticky-bar'); if (_sb) _sb.classList.remove('live');
}
mcReset();

function mcPopulateSelects() {
  const goleiras = DB.goleiras;
  const partidas = DB.partidas;
  const opts = `<option value="">Selecionar…</option>` + goleiras.map(g=>`<option value="${g.id}">${_esc(g.nome)}</option>`).join('');
  ['mc-goleira'].forEach(id => { const el=document.getElementById(id); if(el){el.innerHTML=opts;} });
  const pEl = document.getElementById('mc-partida');
  if (pEl) pEl.innerHTML = `<option value="">Selecionar…</option>` +
    [...partidas].sort((a,b)=>(b.data||'').localeCompare(a.data||'')).map(p =>
      `<option value="${p.id}">${_esc(p.adversario)}${p.data?' ('+formatDate(p.data)+')':''}</option>`).join('');
  mcSyncModalidadeFromGk();
}
// Segue a modalidade da goleira selecionada no Match Center
function mcSyncModalidadeFromGk() {
  const gkId = document.getElementById('mc-goleira')?.value;
  const g = gkId && DB.goleiras.find(x => x.id === gkId);
  _mcMod = (g && g.modalidade === 'beach') ? 'beach' : 'futsal';
  mcRenderButtons();
  _mcRefreshPeriodUI();
}

function mcOnPartidaChange() {
  const pId = document.getElementById('mc-partida')?.value;
  const p = DB.partidas.find(x=>x.id===pId);
  const advLbl = document.getElementById('mc-adv-label');
  if (p) {
    if (advLbl) advLbl.textContent = p.adversario;
    mcPlacar.nos = p.gf ?? 0; mcPlacar.adv = p.gc ?? 0;
    const el = id => document.getElementById(id);
    if (el('mc-score-nos')) el('mc-score-nos').textContent = mcPlacar.nos;
    if (el('mc-score-adv')) el('mc-score-adv').textContent = mcPlacar.adv;
    if (p.goalkeeperId) { const sel=document.getElementById('mc-goleira'); if(sel) sel.value=p.goalkeeperId; }
    mcSyncModalidadeFromGk();
  } else { if (advLbl) advLbl.textContent = 'Adversário'; }
}

function mcFormatTime(sec) {
  const m=String(Math.floor(sec/60)).padStart(2,'0');
  const s=String(sec%60).padStart(2,'0');
  return m+':'+s;
}

function mcToggleTimer() {
  const btn=document.getElementById('mc-btn-timer');
  const dot=document.getElementById('mc-status-dot');
  const btn2t=document.getElementById('mc-btn-2t');
  if (mcRunning) {
    clearInterval(mcTimerInterval); mcTimerInterval=null; mcRunning=false;
    if (btn) btn.innerHTML='▶ Continuar';
    if (dot) { dot.style.background='var(--warning)'; dot.style.animation=''; }
    if (btn2t && mcPeriodo < _mcPeriods().n) { btn2t.textContent = '⏩ ' + _MC_ORD[mcPeriodo + 1] + ' ' + _mcPeriods().lbl; btn2t.style.display = 'inline-flex'; }
  } else {
    mcRunning=true;
    mcTimerEverRan=true;
    try { _mcLiveBadge(); } catch (e) {}
    if (btn) btn.innerHTML='⏸ Pausar';
    if (dot) { dot.style.background='var(--error)'; dot.style.animation='none'; }
    if (btn2t) btn2t.style.display='none';
    mcTimerInterval=setInterval(()=>{
      mcSeconds++;
      const el=document.getElementById('mc-timer');
      if(el) el.textContent=mcFormatTime(mcSeconds);
      mcSyncSticky();
      // Track sem gol time
      if (mcLastGolSec !== null) {
        const delta = mcSeconds - mcLastGolSec;
        if (delta > mcMaxSemGolSec) mcMaxSemGolSec = delta;
      }
    },1000);
  }
}

function mcEvento(key, label, tipo, extra) {
  // Inicia o cronômetro automaticamente no 1º evento (captura a minutagem
  // mesmo se o técnico esquecer de apertar "play").
  if (!mcTimerEverRan) mcToggleTimer();
  mcData[key] = (mcData[key]||0)+1;
  // `extra` leva o detalhamento do gol (origem, e depois a zona). Fica no
  // MESMO evento do log para que desfazer tire tudo junto: um gol com a
  // origem anotada, ou uma origem sem o gol, seriam dois jeitos de mentir
  // no relatório.
  const extras = [];
  if (extra) { mcData[extra] = (mcData[extra]||0)+1; extras.push(extra); }
  const timeStr = mcFormatTime(mcSeconds);
  mcLog.unshift({ key, label, tipo, extras, time:timeStr, periodo:mcPeriodo, sec:mcSeconds });
  mcUpdateCounters();
  mcUpdateLog();
  mcUpdateNota(key);
  mcUpdateStreak(key, tipo);
  mcUpdateHighlights();
  mcCheckAlerts();
  mcUpdateEventMap();
  mcUpdatePeriodStats();
  // Button flash
  const undoBtn=document.getElementById('mc-btn-undo');
  if (undoBtn) { undoBtn.disabled=false; undoBtn.style.opacity='1'; }
}

/* ── Gol sofrido em dois toques: origem → zona ──────────────────────────
   O primeiro toque já registra o gol por inteiro (contador antigo + origem).
   Se o técnico não vir onde a bola entrou, ou se o jogo recomeçar antes
   dele responder, o gol NÃO se perde: fica sem zona, e os mapas mostram
   isso como "sem detalhe" em vez de inventar uma posição.            */
const MC_GOL_ORIGENS = [
  { k: 'go1x1', legado: 'gda', rot: '1x1',            desc: 'Saiu no mano a mano' },
  { k: 'gocur', legado: 'gda', rot: 'Curta<br>(área)', desc: 'Finalização dentro da área' },
  { k: 'gomed', legado: 'gfa', rot: 'Média',          desc: 'Fora da área, meia distância' },
  { k: 'golon', legado: 'gfa', rot: 'Longa',          desc: 'De longe' },
];
const MC_GOL_ZONAS = [
  { k: 'gzae', rot: 'Alta<br>esquerda' }, { k: 'gzc',  rot: 'Central' }, { k: 'gzad', rot: 'Alta<br>direita' },
  { k: 'gzbe', rot: 'Baixa<br>esquerda' }, { k: null, rot: 'Não vi' },   { k: 'gzbd', rot: 'Baixa<br>direita' },
];

// 1º toque: registra o gol e pergunta a zona.
function mcGolOrigem(origemKey) {
  const o = MC_GOL_ORIGENS.find(x => x.k === origemKey);
  if (!o) return;
  const rotulo = o.rot.replace(/<br>/g, ' ');
  mcEvento(o.legado, 'Gol · ' + rotulo, 'gol', o.k);
  mcPerguntarZonaGol(rotulo);
}

function mcPerguntarZonaGol(origemRotulo) {
  const painel = document.getElementById('mc-zona-gol');
  if (!painel) return;
  const lbl = document.getElementById('mc-zona-gol-origem');
  if (lbl) lbl.textContent = origemRotulo;
  painel.innerHTML = '';
  const grade = document.createElement('div');
  grade.style.cssText = 'display:grid;grid-template-columns:repeat(3,1fr);gap:8px;';
  MC_GOL_ZONAS.forEach(z => {
    const b = document.createElement('button');
    b.className = 'mc-btn ' + (z.k ? 'mc-btn-gol' : 'mc-btn-out');
    b.innerHTML = z.rot;
    b.onclick = () => mcZonaGol(z.k);
    grade.appendChild(b);
  });
  painel.appendChild(grade);
  const caixa = document.getElementById('mc-zona-gol-card');
  if (caixa) caixa.style.display = 'block';
  // O botão flutuante cobre o canto do "Baixa direita". O centro do botão
  // ainda responde, mas o polegar não mira no centro com o jogo correndo —
  // some com ele enquanto a pergunta está na tela.
  _mcFabVisivel(false);
}

// Esconde os botões que flutuam sobre tudo (ação rápida e rolagem). Eles
// moram no canto inferior direito, que é exatamente onde cai o polegar —
// e onde ficam o "Baixa direita" do Match Center e o da tela de quadra.
function _mcFabVisivel(v) {
  ['fab-btn', 'scroll-helper'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = v ? '' : 'none';
  });
}

// 2º toque: anexa a zona AO MESMO lance, para desfazer levar tudo junto.
function mcZonaGol(zonaKey) {
  const caixa = document.getElementById('mc-zona-gol-card');
  if (caixa) caixa.style.display = 'none';
  _mcFabVisivel(true);
  if (!zonaKey) return;                 // "Não vi": o gol fica sem zona.
  mcData[zonaKey] = (mcData[zonaKey] || 0) + 1;
  const ultimo = mcLog[0];
  if (ultimo && ultimo.tipo === 'gol') {
    (ultimo.extras = ultimo.extras || []).push(zonaKey);
    const z = MC_GOL_ZONAS.find(x => x.k === zonaKey);
    if (z) ultimo.label += ' → ' + z.rot.replace(/<br>/g, ' ');
    mcUpdateLog();
  }
  mcUpdateCounters();
  mcUpdateEventMap();
}

// Gol marcado PELA goleira: conta como gol do time (placar) + estatística + nota.
function mcGolGoleira() {
  if (!mcTimerEverRan) mcToggleTimer();
  mcData.golgk = (mcData.golgk || 0) + 1;
  mcPlacar.nos = (mcPlacar.nos || 0) + 1;
  const elNos = document.getElementById('mc-score-nos');
  if (elNos) elNos.textContent = mcPlacar.nos;
  const timeStr = mcFormatTime(mcSeconds);
  mcLog.unshift({ key: 'golgk', label: '🧤⚽ Gol da Goleira!', tipo: 'golgk', time: timeStr, periodo: mcPeriodo, sec: mcSeconds });
  mcUpdateCounters();
  mcUpdateLog();
  mcUpdateNota('golgk');
  mcUpdateHighlights();
  try { mcUpdateEventMap(); } catch (e) {}
  try { mcUpdatePeriodStats(); } catch (e) {}
  const undoBtn = document.getElementById('mc-btn-undo');
  if (undoBtn) { undoBtn.disabled = false; undoBtn.style.opacity = '1'; }
  toast('🧤 Gol da goleira registrado! (+1 no placar)', 'success');
}

function mcDesfazer() {
  if (!mcLog.length) return;
  const last=mcLog.shift();
  // Desfazer um gol da goleira também remove +1 do placar.
  if (last.key === 'golgk') {
    mcPlacar.nos = Math.max(0, (mcPlacar.nos || 0) - 1);
    const elNos = document.getElementById('mc-score-nos');
    if (elNos) elNos.textContent = mcPlacar.nos;
  }
  if (mcData[last.key] > 0) mcData[last.key]--;
  // O detalhamento sai junto com o lance que o gerou.
  (last.extras || []).forEach(k => { if (mcData[k] > 0) mcData[k]--; });
  mcUpdateCounters();
  mcUpdateLog();
  // Recalc nota from scratch
  mcNotaAtual = mcCalcNota();
  mcUpdateNotaUI();
  mcUpdateStreak(null, null);
  mcUpdateHighlights();
  mcUpdateEventMap();
  mcUpdatePeriodStats();
  toast(`Desfeito: ${last.label}`,'info');
  const undoBtn=document.getElementById('mc-btn-undo');
  if (undoBtn && !mcLog.length) { undoBtn.disabled=true; undoBtn.style.opacity='.5'; }
}

function mcUpdateCounters() {
  const def=(mcData.dad||0)+(mcData.dae||0)+(mcData.dbd||0)+(mcData.dbe||0)+(mcData.dc||0)+(mcData.d1x1||0)+(mcData.esq||0);
  const gol=(mcData.gda||0)+(mcData.gfa||0)+(mcData.gpe||0)+(mcData.gfl||0);
  const dist=(mcData.dpc||0)+(mcData.dpe||0)+(mcData.dmc||0)+(mcData.dme||0);
  const int_=mcData.int||0;
  const el=id=>document.getElementById(id);
  if(el('mc-c-def'))    el('mc-c-def').textContent=def;
  if(el('mc-c-gol'))    el('mc-c-gol').textContent=gol;
  if(el('mc-c-dist'))   el('mc-c-dist').textContent=dist;
  if(el('mc-c-int'))    el('mc-c-int').textContent=int_;
  if(el('mc-c-streak')) el('mc-c-streak').textContent=mcStreak;
  mcSyncSticky();
}

// #2 Espelha tempo · placar · nota na barra fixa (mobile) e mostra/oculta
// conforme o jogo esteja em andamento. Lê os elementos já existentes.
function mcSyncSticky() {
  const bar = document.getElementById('mc-sticky-bar');
  if (!bar) return;
  const g = id => document.getElementById(id);
  const t = g('mc-timer')?.textContent || '00:00';
  const ns = g('mc-score-nos')?.textContent || '0';
  const av = g('mc-score-adv')?.textContent || '0';
  const nt = g('mc-nota-val')?.textContent || '7.0';
  if (g('mcsb-timer')) g('mcsb-timer').textContent = t;
  if (g('mcsb-score')) g('mcsb-score').textContent = ns + ' × ' + av;
  if (g('mcsb-nota'))  g('mcsb-nota').textContent = nt;
  const evTotal = (typeof MC_FIELDS !== 'undefined') ? MC_FIELDS.reduce((a,f)=>a+(mcData[f]||0),0) : 0;
  const ativo = (typeof mcTimerEverRan !== 'undefined' && mcTimerEverRan) || evTotal > 0;
  bar.classList.toggle('live', !!ativo);
}

function mcUpdateLog() {
  const el=document.getElementById('mc-log');
  if (!el) return;
  const countEl=document.getElementById('mc-event-count');
  const realEvents=mcLog.filter(e=>e.tipo!=='periodo');
  if(countEl) countEl.textContent=`${realEvents.length} evento${realEvents.length!==1?'s':''}`;
  if (!mcLog.length) {
    el.innerHTML='<div style="color:var(--muted);text-align:center;padding:20px 0;font-size:13px;">Nenhum evento registrado</div>';
    return;
  }
  const typeColors={def:'rgba(59,130,246,.15)',gol:'rgba(239,68,68,.15)',dist:'rgba(245,158,11,.15)',out:'rgba(16,185,129,.15)',sub:'rgba(245,158,11,.15)','placar-nos':'rgba(16,185,129,.15)','placar-adv':'rgba(239,68,68,.15)',tt:'rgba(167,139,250,.15)',golgk:'rgba(16,185,129,.2)',card:'rgba(245,197,66,.18)'};
  const borderColors={def:'rgba(59,130,246,.4)',gol:'rgba(239,68,68,.4)',dist:'rgba(245,158,11,.4)',out:'rgba(16,185,129,.4)',sub:'rgba(245,158,11,.4)','placar-nos':'rgba(16,185,129,.4)','placar-adv':'rgba(239,68,68,.4)',tt:'rgba(167,139,250,.4)',golgk:'rgba(16,185,129,.6)',card:'rgba(245,197,66,.5)'};
  el.innerHTML=mcLog.slice(0,60).map((e,i)=>{
    // Os rótulos são quase todos literais do próprio app, MAS a substituição
    // de goleiro(a) grava "Entra: <nome>" — nome é texto do usuário. Escapar
    // aqui, na renderização, cobre essa origem e qualquer outra que venha a
    // existir, em vez de depender de cada ponto que escreve no log.
    const lab = _esc(e.label == null ? '' : e.label);
    if (e.tipo==='periodo') return `<div style="text-align:center;padding:6px 0;font-size:11px;font-weight:700;color:var(--muted);letter-spacing:1px;">${lab}</div>`;
    const icon=MC_TIPO_ICONS[e.key]||MC_ICONS[e.tipo]||'●';
    const bg=typeColors[e.tipo]||'rgba(255,255,255,.05)';
    const bc=borderColors[e.tipo]||'var(--border)';
    const ptBadge=e.periodo?`<span style="font-size:11px;font-weight:700;background:${e.periodo===1?'rgba(59,130,246,.12)':'rgba(245,158,11,.12)'};color:${e.periodo===1?'var(--primary)':'var(--warning)'};border-radius:3px;padding:1px 4px;">${e.periodo}T</span>`:'';
    return `<div class="mc-timeline-item" title="${lab} @ ${_esc(e.time||'')}" style="opacity:${i===0?1:Math.max(0.45,1-i*0.04)}">
      <div class="mc-timeline-icon" style="background:${bg};border:1px solid ${bc};">${icon}</div>
      <div style="flex:1;min-width:0;">
        <div style="font-weight:${i===0?700:500};font-size:12px;line-height:1.3;">${lab}</div>
        <div style="display:flex;gap:6px;align-items:center;margin-top:2px;">
          <span style="color:var(--muted);font-size:11px;font-variant-numeric:tabular-nums;">${e.time}</span>
          ${ptBadge}
        </div>
      </div>
    </div>`;
  }).join('');
}

// ── Nota ao Vivo ────────────────────────────────────────────
function mcCalcNota() {
  let nota = 7.0;
  // Process events in chronological order (log is reversed)
  [...mcLog].reverse().forEach(e => {
    const peso = MC_NOTA_PESOS[e.key];
    if (peso !== undefined) nota += peso;
  });
  return Math.max(0, Math.min(10, nota));
}

function mcUpdateNota(key) {
  if (key && MC_NOTA_PESOS[key] !== undefined) {
    mcNotaAtual = Math.max(0, Math.min(10, mcNotaAtual + MC_NOTA_PESOS[key]));
    const peso = MC_NOTA_PESOS[key];
    if (peso > 0) {
      mcPosStreak++; mcNegStreak = 0;
      if (mcPosStreak > mcMaxPosStreak) mcMaxPosStreak = mcPosStreak;
    } else if (peso < 0) {
      mcNegStreak++; mcPosStreak = 0;
      if (mcNegStreak > mcMaxNegStreak) mcMaxNegStreak = mcNegStreak;
    }
  } else {
    mcNotaAtual = mcCalcNota();
  }
  if (mcNotaAtual > mcMaxNota) { mcMaxNota = mcNotaAtual; mcBestNotaSec = mcSeconds; }
  if (mcNotaAtual < mcMinNota) { mcMinNota = mcNotaAtual; mcWorstNotaSec = mcSeconds; }
  mcNotaHistory.push({ sec:mcSeconds, nota:mcNotaAtual });
  mcUpdateNotaUI();
  if (mcMomentumOpen) mcRenderMomentum();
  if (mcTimelineOpen) mcRenderTimeline();
}

function mcUpdateNotaUI() {
  const valEl=document.getElementById('mc-nota-val');
  const ringEl=document.getElementById('mc-nota-ring');
  const trendEl=document.getElementById('mc-nota-trend');
  if (!valEl) return;
  valEl.textContent=mcNotaAtual.toFixed(1);
  const color=mcNotaAtual>=8.5?'#34D399':mcNotaAtual>=7?'var(--primary)':mcNotaAtual>=5?'var(--warning)':'var(--error)';
  if(valEl) valEl.style.color=color;
  if(ringEl) { ringEl.style.borderColor=color; ringEl.style.color=color; }
  // Trend: sum of last 3 event weights
  const recentPesos=mcLog.slice(0,4).map(e=>MC_NOTA_PESOS[e.key]||0).reduce((a,b)=>a+b,0);
  const trendText=recentPesos>=0.15?'↗ Crescendo':recentPesos<=-0.15?'↘ Em queda':'→ Estável';
  const trendColor=recentPesos>=0.15?'#34D399':recentPesos<=-0.15?'var(--error)':'var(--muted)';
  if(trendEl) { trendEl.textContent=trendText; trendEl.style.color=trendColor; }
  mcSyncSticky();
}

// ── Streak tracking ─────────────────────────────────────────
function mcUpdateStreak(key, tipo) {
  if (tipo==='def') {
    mcStreak++;
    if (mcStreak>mcMaxStreak) mcMaxStreak=mcStreak;
  } else if (tipo==='gol') {
    mcStreak=0;
    mcLastGolSec=mcSeconds;
  } else if (!key) {
    // Recalc streak from log
    mcStreak=0;
    for (const e of mcLog) {
      if (e.tipo==='def') mcStreak++;
      else if (e.tipo==='gol') break;
    }
  }
  const el=document.getElementById('mc-c-streak');
  if(el) el.textContent=mcStreak;
}

// ── Highlights Panel ─────────────────────────────────────────
function mcUpdateHighlights() {
  const el=document.getElementById('mc-highlights');
  if (!el || !mcLog.filter(e=>e.tipo!=='periodo').length) return;
  const semGolDisplay=mcLastGolSec!==null?mcFormatTime(mcSeconds-mcLastGolSec):mcFormatTime(mcSeconds);
  el.innerHTML=`
    <div class="mc-highlight-row">
      <span style="color:var(--muted);"><svg class=ic><use href=#i-star></use></svg> Nota Máx.</span>
      <span class="mc-highlight-val" style="color:#34D399;">${mcMaxNota.toFixed(1)}</span>
    </div>
    <div class="mc-highlight-row">
      <span style="color:var(--muted);"><svg class=ic><use href=#i-trend-down></use></svg> Nota Mín.</span>
      <span class="mc-highlight-val" style="color:var(--warning);">${mcMinNota.toFixed(1)}</span>
    </div>
    <div class="mc-highlight-row">
      <span style="color:var(--muted);"><svg class=ic><use href=#i-fire></use></svg> Maior Sequência</span>
      <span class="mc-highlight-val" style="color:var(--primary-text);">${mcMaxStreak} def.</span>
    </div>
    <div class="mc-highlight-row">
      <span style="color:var(--muted);"><svg class=ic><use href=#i-timer></use></svg> Seq. Atual</span>
      <span class="mc-highlight-val">${mcStreak} def.</span>
    </div>
    <div class="mc-highlight-row" style="border:none;">
      <span style="color:var(--muted);">🧱 Sem Gol há</span>
      <span class="mc-highlight-val">${semGolDisplay}</span>
    </div>`;
}

// ── Alerts System ────────────────────────────────────────────
function mcCheckAlerts() {
  const bar=document.getElementById('mc-alerts-bar');
  if (!bar) return;
  const alerts=[];
  const recent5=mcLog.slice(0,5);
  const recentGols=recent5.filter(e=>['gda','gfa','gpe','gfl'].includes(e.key));
  const recentDistErr=recent5.filter(e=>['dpe','dme'].includes(e.key));
  if (recentGols.length>=2) alerts.push({type:'error',msg:'⚠ Alta pressão — 2 ou mais gols sofridos recentemente'});
  if (recentDistErr.length>=3) alerts.push({type:'warning',msg:'⚠ Distribuição inconsistente — muitos erros seguidos'});
  if (mcNotaAtual<5.0) alerts.push({type:'error',msg:'⚠ Queda de rendimento — nota abaixo de 5.0'});
  if (mcStreak>=5) alerts.push({type:'success',msg:`★ Sequência de ${mcStreak} defesas consecutivas!`});
  if (mcNotaAtual>=9.0) alerts.push({type:'success',msg:`★ Desempenho excepcional — Nota ${mcNotaAtual.toFixed(1)}`});
  if (!alerts.length) { bar.style.display='none'; return; }
  bar.style.display='flex';
  bar.style.flexDirection='column';
  bar.style.gap='6px';
  bar.innerHTML=alerts.map(a=>`<div class="mc-alert-item mc-alert-${a.type}">${a.msg}</div>`).join('');
}

// ── Event Map ────────────────────────────────────────────────
function mcSetMapMode(mode) {
  mcMapMode=mode;
  ['def','gol','dist'].forEach(m=>{
    const btn=document.getElementById('mc-map-'+m);
    if(!btn) return;
    if(m===mode) {
      const colors={def:'rgba(59,130,246,.15)',gol:'rgba(239,68,68,.15)',dist:'rgba(245,158,11,.15)'};
      const borders={def:'rgba(59,130,246,.4)',gol:'rgba(239,68,68,.4)',dist:'rgba(245,158,11,.4)'};
      const texts={def:'#93C5FD',gol:'#FCA5A5',dist:'#FCD34D'};
      btn.style.background=colors[m]; btn.style.borderColor=borders[m]; btn.style.color=texts[m];
    } else {
      btn.style.background='none'; btn.style.borderColor='var(--border)'; btn.style.color='var(--muted)';
    }
  });
  mcUpdateEventMap();
}

function mcUpdateEventMap() {
  const el=document.getElementById('mc-event-map');
  if (!el) return;
  let grid, rgb;
  // Os dois mapas abaixo usam as MESMAS cinco zonas da baliza, e só elas.
  // Antes, "def" repetia mcData.dc em duas células — 4 defesas centrais
  // apareciam como 4 em dois lugares, com cara de 8 — e punha o esquadro
  // no meio, que é tipo de chute, não zona. E "gol" não media nada:
  // espalhava os gols de fora da área em 30/40/30 e os de dentro em 25%
  // por célula. Nenhuma daquelas posições foi observada em jogo.
  if (mcMapMode==='def') {
    grid=[[mcData.dae||0, 0, mcData.dad||0],
          [0, mcData.dc||0, 0],
          [mcData.dbe||0, 0, mcData.dbd||0]];
    rgb='59,130,246';
  } else if (mcMapMode==='gol') {
    // Agora há zona de verdade: vem do 2º toque ao marcar o gol.
    grid=[[mcData.gzae||0, 0, mcData.gzad||0],
          [0, mcData.gzc||0, 0],
          [mcData.gzbe||0, 0, mcData.gzbd||0]];
    rgb='239,68,68';
  } else {
    grid=[[mcData.dpc||0,mcData.dmc||0,0],[mcData.dpe||0,mcData.dme||0,0],[0,0,0]];
    rgb='245,158,11';
  }
  const max=Math.max(1,...grid.flat());
  let html='';
  for(let r=0;r<3;r++) for(let c=0;c<3;c++){
    const v=grid[r][c];
    const intens=v/max;
    const bg=v>0?`rgba(${rgb},${0.12+intens*0.7})`:'rgba(255,255,255,.02)';
    html+=`<div class="mc-field-cell" style="background:${bg};">${v>0?`<span>${v}</span>`:''}</div>`;
  }
  el.innerHTML=html;
}

// ── Stats por Período ─────────────────────────────────────────
function mcUpdatePeriodStats() {
  const el=document.getElementById('mc-period-stats');
  if (!el) return;
  const curDef=(mcData.dad||0)+(mcData.dae||0)+(mcData.dbd||0)+(mcData.dbe||0)+(mcData.dc||0)+(mcData.d1x1||0)+(mcData.esq||0);
  const curGol=(mcData.gda||0)+(mcData.gfa||0)+(mcData.gpe||0)+(mcData.gfl||0);
  const curInt=mcData.int||0;
  const curDistC=(mcData.dpc||0)+(mcData.dmc||0);
  const curDistE=(mcData.dpe||0)+(mcData.dme||0);
  const curDistT=curDistC+curDistE;
  const curAp=curDistT>0?Math.round(curDistC/curDistT*100):0;
  const segs=mcGkSegmentos;
  const priColor=mcPeriodo===1?'var(--primary)':'var(--warning)';
  let html=`
    <div style="font-size:11px;font-weight:700;color:${priColor};letter-spacing:.6px;text-transform:uppercase;margin-bottom:6px;">${mcPeriodo===1?'1º Tempo (atual)':'2º Tempo (atual)'}</div>
    <div class="mc-period-grid" style="margin-bottom:10px;">
      <div class="mc-period-cell"><div class="pv" style="color:var(--primary-text);">${curDef}</div><div class="pl">Defesas</div></div>
      <div class="mc-period-cell"><div class="pv" style="color:var(--error);">${curGol}</div><div class="pl">Gols</div></div>
      <div class="mc-period-cell"><div class="pv" style="color:#6EE7B7;">${curInt}</div><div class="pl">Interceptações</div></div>
      <div class="mc-period-cell"><div class="pv" style="color:var(--warning);">${curAp}%</div><div class="pl">Aproveit. Dist.</div></div>
    </div>`;
  if (segs.length) {
    segs.forEach(seg=>{
      const d=seg.data;
      const def=(d.dad||0)+(d.dae||0)+(d.dbd||0)+(d.dbe||0)+(d.dc||0)+(d.esq||0);
      const gol=(d.gda||0)+(d.gfa||0)+(d.gpe||0)+(d.gfl||0);
      const dC=(d.dpc||0)+(d.dmc||0), dE=(d.dpe||0)+(d.dme||0);
      const ap=(dC+dE)>0?Math.round(dC/(dC+dE)*100):0;
      const gk=DB.goleiras.find(g=>g.id===seg.gkId);
      html+=`
        <div style="font-size:11px;font-weight:700;color:var(--muted);letter-spacing:.6px;text-transform:uppercase;margin-bottom:6px;">${seg.periodoLabel} — ${gk?.nome||'—'}</div>
        <div class="mc-period-grid" style="margin-bottom:10px;">
          <div class="mc-period-cell"><div class="pv" style="color:var(--primary-text);">${def}</div><div class="pl">Defesas</div></div>
          <div class="mc-period-cell"><div class="pv" style="color:var(--error);">${gol}</div><div class="pl">Gols</div></div>
          <div class="mc-period-cell"><div class="pv" style="color:#6EE7B7;">${d.int||0}</div><div class="pl">Intercep.</div></div>
          <div class="mc-period-cell"><div class="pv" style="color:var(--warning);">${ap}%</div><div class="pl">Aproveit.</div></div>
        </div>`;
    });
    const uniqueGks=[...new Set(segs.map(s=>s.gkId))];
    if (uniqueGks.length>=2) mcUpdateGkComp(segs);
  }
  el.innerHTML=html;
}

function mcUpdateGkComp(segs) {
  const card=document.getElementById('mc-gk-comp-card');
  const el=document.getElementById('mc-gk-comp');
  if (!card||!el) return;
  card.style.display='block';
  const groups={};
  segs.forEach(s=>{
    if (!groups[s.gkId]) groups[s.gkId]={gkId:s.gkId,data:{}};
    MC_FIELDS.forEach(f=>{ groups[s.gkId].data[f]=(groups[s.gkId].data[f]||0)+(s.data[f]||0); });
  });
  const gkArr=Object.values(groups).slice(0,2);
  if (gkArr.length<2) return;
  const [a,b]=gkArr;
  const gkA=DB.goleiras.find(g=>g.id===a.gkId);
  const gkB=DB.goleiras.find(g=>g.id===b.gkId);
  const metrics=[
    { label:'Defesas', va:(a.data.dad||0)+(a.data.dae||0)+(a.data.dbd||0)+(a.data.dbe||0)+(a.data.dc||0), vb:(b.data.dad||0)+(b.data.dae||0)+(b.data.dbd||0)+(b.data.dbe||0)+(b.data.dc||0) },
    { label:'Gols Sofridos', va:(a.data.gda||0)+(a.data.gfa||0)+(a.data.gpe||0)+(a.data.gfl||0), vb:(b.data.gda||0)+(b.data.gfa||0)+(b.data.gpe||0)+(b.data.gfl||0) },
    { label:'Interceptações', va:a.data.int||0, vb:b.data.int||0 },
  ];
  const mxDef=Math.max(1,...metrics.map(m=>Math.max(m.va,m.vb)));
  el.innerHTML=`
    <div style="display:grid;grid-template-columns:1fr 60px 1fr;gap:4px;margin-bottom:8px;">
      <div style="font-size:11px;font-weight:700;color:var(--primary-text);text-align:right;">${_esc(gkA?.nome||'GK A')}</div>
      <div></div>
      <div style="font-size:11px;font-weight:700;color:var(--warning);">${_esc(gkB?.nome||'GK B')}</div>
    </div>
    ${metrics.map(m=>`
    <div class="comp-row" style="grid-template-columns:1fr 80px 1fr;">
      <div>
        <div style="text-align:right;font-weight:700;font-size:13px;color:var(--primary-text);">${m.va}</div>
        <div class="comp-bar-wrap"><div class="comp-bar-a" style="width:${Math.round(m.va/mxDef*100)}%;"></div></div>
      </div>
      <div class="comp-label">${m.label}</div>
      <div>
        <div style="font-weight:700;font-size:13px;color:var(--warning);">${m.vb}</div>
        <div class="comp-bar-wrap"><div class="comp-bar-b" style="width:${Math.round(m.vb/mxDef*100)}%;"></div></div>
      </div>
    </div>`).join('')}`;
}

// ── Momentum Chart ────────────────────────────────────────────
function mcToggleMomentum() {
  mcToggleTimeline();
}

function mcToggleTimeline() {
  mcTimelineOpen=!mcTimelineOpen;
  const wrap=document.getElementById('mc-timeline-wrap');
  const tog=document.getElementById('mc-timeline-toggle');
  if (wrap) wrap.style.display=mcTimelineOpen?'block':'none';
  if (tog) tog.textContent=mcTimelineOpen?'▲ Ocultar':'▼ Mostrar';
  if (mcTimelineOpen) mcRenderTimeline();
}

function mcDetectFases() {
  const h=mcNotaHistory;
  if (h.length<4) return [];
  const phases=[];
  let runStart=0, runDir=null;
  const getDir=(a,b)=>{ const d=b-a; return d>0.08?1:d<-0.08?-1:0; };
  for (let i=1;i<=h.length;i++) {
    const dir=i<h.length?getDir(h[i-1].nota,h[i]?.nota??h[i-1].nota):0;
    if (runDir===null){runDir=dir;continue;}
    const switchDir=(dir!==runDir&&dir!==0)||i===h.length;
    if (switchDir) {
      const endIdx=i-1;
      const totalDelta=h[endIdx].nota-h[runStart].nota;
      const eventCount=endIdx-runStart;
      const timeDelta=h[endIdx].sec-h[runStart].sec;
      if (eventCount>=2&&Math.abs(totalDelta)>=0.35&&timeDelta>=45) {
        const isPrevQueda=phases.length>0&&phases[phases.length-1].tipo==='queda';
        let tipo,emoji,label;
        if (totalDelta>0) {
          tipo=isPrevQueda?'recuperacao':'alta';
          emoji=isPrevQueda?'📈':'🔥';
          label=isPrevQueda?'Recuperação':'Momento de Destaque';
        } else {
          tipo='queda'; emoji='⚠'; label='Queda de Rendimento';
        }
        phases.push({tipo,emoji,label,startSec:h[runStart].sec,endSec:h[endIdx].sec,startNota:h[runStart].nota,endNota:h[endIdx].nota,delta:totalDelta});
      }
      if (i<h.length){runStart=i-1;runDir=dir;}
    }
  }
  return phases;
}

function mcRenderTimeline() {
  const canvas=document.getElementById('mc-timeline-chart');
  if (!canvas) return;
  const data=mcNotaHistory;
  if (!data.length){return;}
  const labels=data.map(p=>mcFormatTime(p.sec));
  const values=data.map(p=>p.nota);
  // Point colors: green>=8, blue>=6.5, yellow>=5, red<5
  const ptColors=values.map(v=>v>=8?'#34D399':v>=6.5?'#3B82F6':v>=5?'#F59E0B':'#EF4444');
  if (mcTimelineChart){mcTimelineChart.destroy();mcTimelineChart=null;}
  mcTimelineChart=new Chart(canvas,{
    type:'line',
    data:{labels,datasets:[{
      label:'Desempenho',data:values,
      borderColor:'#3B82F6',
      backgroundColor:(ctx)=>{
        const g=ctx.chart.ctx.createLinearGradient(0,0,0,180);
        g.addColorStop(0,'rgba(59,130,246,.25)');g.addColorStop(1,'rgba(59,130,246,.02)');return g;
      },
      tension:.4,fill:true,
      pointRadius:values.map((v,i)=>{
        // Larger points for best/worst
        if (i===values.indexOf(Math.max(...values))||i===values.indexOf(Math.min(...values))) return 6;
        return 3;
      }),
      pointBackgroundColor:ptColors,
      pointBorderColor:ptColors,
      borderWidth:2
    }]},
    options:{
      responsive:true,maintainAspectRatio:false,
      animation:{duration:300},
      plugins:{
        legend:{display:false},
        tooltip:{
          backgroundColor:'rgba(15,23,42,.95)',
          titleColor:'#94A3B8',bodyColor:'#F8FAFC',
          callbacks:{
            title:items=>'⏱ '+items[0].label,
            label:item=>'Nota: '+item.raw.toFixed(2)
          }
        }
      },
      scales:{
        x:{ticks:{color:'#94A3B8',font:{size:9},maxTicksLimit:8},grid:{color:'rgba(255,255,255,.04)'}},
        y:{min:0,max:10,ticks:{color:'#94A3B8',font:{size:9},stepSize:2},grid:{color:'rgba(255,255,255,.06)'},
          afterFit:s=>{s.width=28;}}
      }
    }
  });
  // Render phase bar
  mcRenderFasesBar();
  // Render smart log
  mcRenderSmartLog();
}

function mcRenderFasesBar() {
  const el=document.getElementById('mc-fases-bar');
  if (!el) return;
  const fases=mcDetectFases();
  if (!fases.length){el.innerHTML='';return;}
  const faseColors={alta:'rgba(52,211,153,.15)',queda:'rgba(239,68,68,.12)',recuperacao:'rgba(59,130,246,.15)',estavel:'rgba(148,163,184,.06)'};
  const faseBorder={alta:'rgba(52,211,153,.5)',queda:'rgba(239,68,68,.4)',recuperacao:'rgba(59,130,246,.4)',estavel:'rgba(148,163,184,.2)'};
  el.innerHTML=`
    <div style="font-size:11px;font-weight:700;color:var(--muted);letter-spacing:.8px;text-transform:uppercase;margin-bottom:6px;">Fases Detectadas</div>
    <div style="display:flex;flex-direction:column;gap:4px;">
      ${fases.map(f=>`
        <div style="display:flex;align-items:center;gap:8px;padding:6px 10px;background:${faseColors[f.tipo]};border:1px solid ${faseBorder[f.tipo]};border-radius:8px;">
          <span style="font-size:14px;">${f.emoji}</span>
          <div style="flex:1;">
            <span style="font-size:11px;font-weight:700;color:var(--text);">${f.label}</span>
            <span style="font-size:11px;color:var(--muted);margin-left:6px;">${mcFormatTime(f.startSec)} → ${mcFormatTime(f.endSec)}</span>
          </div>
          <span style="font-size:11px;font-weight:700;color:${f.delta>0?'#34D399':'#EF4444'};">${f.delta>0?'+':''}${f.delta.toFixed(1)}</span>
        </div>`).join('')}
    </div>`;
}

function mcRenderSmartLog() {
  const el=document.getElementById('mc-smart-log');
  if (!el) return;
  const events=mcLog.filter(e=>e.tipo!=='periodo').slice().reverse();
  if (!events.length){el.innerHTML='';return;}
  const fases=mcDetectFases();
  const typeColors={def:'#3B82F6',gol:'#EF4444',dist:'#F59E0B',out:'#10B981',sub:'#8B5CF6','placar-nos':'#10B981','placar-adv':'#EF4444',golgk:'#10B981',card:'#F5C542'};
  let html='<div style="font-size:11px;font-weight:700;color:var(--muted);letter-spacing:.8px;text-transform:uppercase;margin-bottom:6px;">Linha do Tempo</div>';
  let lastFaseIdx=-1;
  for (const ev of events) {
    // Check if a phase starts around this event
    for (let fi=lastFaseIdx+1;fi<fases.length;fi++) {
      const f=fases[fi];
      if (ev.sec>=f.startSec&&ev.sec<=f.endSec&&fi>lastFaseIdx) {
        lastFaseIdx=fi;
        const faseColors2={alta:'rgba(52,211,153,.12)',queda:'rgba(239,68,68,.1)',recuperacao:'rgba(59,130,246,.12)'};
        const faseBorder2={alta:'rgba(52,211,153,.4)',queda:'rgba(239,68,68,.35)',recuperacao:'rgba(59,130,246,.35)'};
        html+=`<div style="display:flex;align-items:center;gap:6px;padding:5px 8px;margin:4px 0;background:${faseColors2[f.tipo]||'rgba(148,163,184,.08)'};border-left:2px solid ${faseBorder2[f.tipo]||'var(--border)'};border-radius:0 6px 6px 0;font-size:11px;font-weight:700;color:var(--muted);">${f.emoji} ${f.label} · ${mcFormatTime(f.startSec)}</div>`;
        break;
      }
    }
    const icon=MC_TIPO_ICONS[ev.key]||MC_ICONS[ev.tipo]||'•';
    html+=`<div style="display:flex;align-items:center;gap:8px;padding:4px 0;border-bottom:1px solid rgba(255,255,255,.04);font-size:12px;">
      <span style="color:var(--muted);font-variant-numeric:tabular-nums;width:38px;flex-shrink:0;font-size:11px;">${ev.time}</span>
      <span style="font-size:13px;">${icon}</span>
      <span style="flex:1;color:var(--text);">${ev.label}</span>
      <span style="width:7px;height:7px;border-radius:50%;background:${typeColors[ev.tipo]||'var(--muted)'};flex-shrink:0;"></span>
    </div>`;
  }
  el.innerHTML=html;
}

function mcRenderMomentum() { mcRenderTimeline(); }

// ── Placar ao vivo ───────────────────────────────────────────
function mcAjustarPlacar(team, delta) {
  mcPlacar[team]=Math.max(0,(mcPlacar[team]||0)+delta);
  const elNos=document.getElementById('mc-score-nos');
  const elAdv=document.getElementById('mc-score-adv');
  if(elNos) elNos.textContent=mcPlacar.nos;
  if(elAdv) elAdv.textContent=mcPlacar.adv;
  const timeStr=mcFormatTime(mcSeconds);
  const lbl=team==='nos'?(delta>0?'⚽ Gol Nosso':'↩ Gol Nosso Anulado'):(delta>0?'⚽ Gol Adversário':'↩ Gol Adversário Anulado');
  mcLog.unshift({key:'_placar',label:lbl,tipo:team==='nos'?'placar-nos':'placar-adv',time:timeStr,periodo:mcPeriodo,sec:mcSeconds});
  mcUpdateLog();
  mcSyncSticky();
}

// ── Segundo Tempo ────────────────────────────────────────────
function mcIniciarSegundoTempo() {
  const info = _mcPeriods();
  if (mcPeriodo >= info.n) return;
  const nextP = mcPeriodo + 1;
  const ord = _MC_ORD[nextP];
  if (!confirm('Iniciar ' + ord + ' ' + info.lbl + '?\nO cronômetro será zerado e os eventos do período atual serão salvos.')) return;
  mcSnapshotGkSegmento(mcPeriodo + 'T');
  mcPeriodo = nextP;
  if (mcRunning) mcToggleTimer();
  mcSeconds = 0;
  const tel = document.getElementById('mc-timer'); if (tel) tel.textContent = '00:00';
  MC_FIELDS.forEach(f => mcData[f] = 0);
  mcUpdateCounters();
  _mcRefreshPeriodUI();
  document.getElementById('mc-btn-2t').style.display = 'none';
  mcLog.unshift({ key: '_periodo', label: '─── ' + ord + ' ' + info.lbl + ' ───', tipo: 'periodo', time: '00:00', periodo: nextP, sec: 0 });
  mcUpdateLog();
  mcUpdatePeriodStats();
  toast(ord + ' ' + info.lbl + ' iniciado — cronômetro zerado!', 'info');
}

// ── Tempo Técnico ─────────────────────────────────────────────
function mcTempoTecnico() {
  // If TT already running, cancel it
  if (mcTTInterval) {
    clearInterval(mcTTInterval); mcTTInterval = null;
    const badge = document.getElementById('mc-tt-badge');
    const btn = document.getElementById('mc-btn-tt');
    if (badge) badge.style.display = 'none';
    if (btn) { btn.textContent = '⏱ T. Técnico'; btn.style.color = '#a78bfa'; }
    // Resume timer if it was running before TT
    if (mcTTWasRunning) mcToggleTimer();
    mcTTWasRunning = false;
    toast('Tempo Técnico cancelado', 'info');
    return;
  }
  // Pause main timer if running
  mcTTWasRunning = mcRunning;
  if (mcRunning) mcToggleTimer();

  mcTTSeconds = 60;
  const timeStr = mcFormatTime(mcSeconds);
  mcLog.unshift({ key: '_tt', label: '⏱ Tempo Técnico', tipo: 'tt', time: timeStr, periodo: mcPeriodo, sec: mcSeconds });
  mcUpdateLog();

  const badge = document.getElementById('mc-tt-badge');
  const countEl = document.getElementById('mc-tt-count');
  const btn = document.getElementById('mc-btn-tt');
  if (badge) badge.style.display = 'block';
  if (countEl) countEl.textContent = mcTTSeconds;
  if (btn) { btn.textContent = '✕ Cancelar TT'; btn.style.color = 'var(--error)'; }

  toast('⏱ Tempo Técnico — 60 segundos', 'info');

  mcTTInterval = setInterval(() => {
    mcTTSeconds--;
    if (countEl) countEl.textContent = mcTTSeconds;
    if (mcTTSeconds <= 0) {
      clearInterval(mcTTInterval); mcTTInterval = null;
      if (badge) badge.style.display = 'none';
      if (btn) { btn.textContent = '⏱ T. Técnico'; btn.style.color = '#a78bfa'; }
      toast('⏱ Tempo Técnico encerrado!', 'success');
      // Auto-resume if timer was running before
      if (mcTTWasRunning) mcToggleTimer();
      mcTTWasRunning = false;
    }
  }, 1000);
}

// ── Troca de Goleiro(a) ─────────────────────────────────────────
function mcSnapshotGkSegmento(periodoLabel) {
  const gkId=document.getElementById('mc-goleira')?.value;
  if (!gkId) return;
  const segData={};
  MC_FIELDS.forEach(f=>segData[f]=mcData[f]||0);
  // Segmento sem NENHUM lance não vira scout. Trocar a goleira perto do fim
  // do 1º tempo e em seguida iniciar o 2º fazia dois snapshots: o da que
  // saiu (com dados) e o da que entrou, ainda zerado. O zerado virava um
  // scout fantasma — contava como partida disputada, sem nada dentro, e
  // puxava a média dela. Era a sequência mais banal do jogo.
  const totalSeg = MC_FIELDS.reduce((a,f)=>a+(segData[f]||0),0);
  if (totalSeg === 0) return;
  mcGkSegmentos.push({gkId,periodoLabel:periodoLabel||`${mcPeriodo}T`,data:segData});
  mcUpdateGkInfo();
}

function mcUpdateGkInfo() {
  if (!mcGkSegmentos.length) return;
  const infoEl=document.getElementById('mc-gk-info');
  const listEl=document.getElementById('mc-gk-info-list');
  if(!infoEl||!listEl) return;
  listEl.textContent=mcGkSegmentos.map(s=>{
    const gk=DB.goleiras.find(g=>g.id===s.gkId);
    return `${gk?.nome||'—'} (${s.periodoLabel})`;
  }).join(' → ');
  infoEl.style.display='block';
}

function mcTrocarGoleira() {
  const goleiras=DB.goleiras;
  const atualId=document.getElementById('mc-goleira')?.value;
  const outras=goleiras.filter(g=>g.id!==atualId);
  if (!outras.length){toast('Não há outras goleiras cadastradas','error');return;}
  const sel=document.getElementById('mc-nova-goleira');
  if(sel) sel.innerHTML=outras.map(g=>`<option value="${g.id}">${_esc(g.nome)}</option>`).join('');
  document.getElementById('mc-trocar-painel').style.display='block';
}

function mcConfirmarTroca() {
  const novaId=document.getElementById('mc-nova-goleira')?.value;
  if (!novaId) return;
  const novaGk=DB.goleiras.find(g=>g.id===novaId);
  mcSnapshotGkSegmento(`${mcPeriodo}T`);
  MC_FIELDS.forEach(f=>mcData[f]=0);
  mcUpdateCounters();
  const sel=document.getElementById('mc-goleira');
  if(sel) sel.value=novaId;
  const timeStr=mcFormatTime(mcSeconds);
  mcLog.unshift({key:'_sub',label:`🔄 Entra: ${novaGk?.nome||'Nova GK'}`,tipo:'sub',time:timeStr,periodo:mcPeriodo,sec:mcSeconds});
  mcUpdateLog();
  mcUpdatePeriodStats();
  document.getElementById('mc-trocar-painel').style.display='none';
  toast(`Goleiro(a) alterada para ${novaGk?.nome||'—'}!`,'success');
}

// ── Encerrar Partida ─────────────────────────────────────────
function mcEncerrar() {
  const gkId=document.getElementById('mc-goleira')?.value;
  const pId=document.getElementById('mc-partida')?.value;
  if (!gkId){toast('Selecione o(a) goleiro(a) antes de encerrar','error');return;}
  // Confirma se há jogo em andamento (evita encerrar por toque acidental).
  const _evTotal = MC_FIELDS.reduce((a,f)=>a+(mcData[f]||0),0);
  if ((mcTimerEverRan || _evTotal > 0) && !confirm('Encerrar o jogo e salvar o scout? O registro ao vivo será finalizado.')) return;
  if (!pId && !confirm('Nenhuma partida selecionada. Os scouts serão salvos sem vínculo com uma partida. Continuar?')) return;
  const finalSegmentos=[...mcGkSegmentos];
  const totalCurrentEvents=MC_FIELDS.reduce((a,f)=>a+(mcData[f]||0),0);
  if (totalCurrentEvents>0||finalSegmentos.length===0){
    const curData={};
    MC_FIELDS.forEach(f=>curData[f]=mcData[f]||0);
    finalSegmentos.push({gkId,periodoLabel:`${mcPeriodo}T`,data:curData,notaFinal:mcNotaAtual});
  }
  const totalAll=finalSegmentos.reduce((a,s)=>a+MC_FIELDS.reduce((b,f)=>b+(s.data[f]||0),0),0);
  // Nada registrado é nada registrado, mesmo com um segmento na lista: a
  // condição antiga exigia a lista VAZIA também, e a linha acima acabara de
  // colocar um segmento zerado nela, então encerrar sem marcar nenhum lance
  // salvava um scout em branco em vez de avisar.
  if (totalAll===0){toast('Nenhum evento registrado','error');return;}
  if (!confirm(`Encerrar o jogo e salvar ${finalSegmentos.length} scout(s)?`)) return;
  if (mcRunning) mcToggleTimer();
  // Store pending for post-game modal
  mcPendingSegmentos=finalSegmentos;
  mcPendingPId=pId;
  // Show post-game report first
  mcMostrarRelatorioFinal(finalSegmentos, pId);
}

function mcSalvarEFechar() {
  const finalSegmentos=mcPendingSegmentos;
  const pId=mcPendingPId;
  if (!finalSegmentos) { closeModal('modal-mc-relatorio'); return; }
  const scouts=DB.scouts;
  finalSegmentos.forEach(seg=>{
    const obj={id:uid(),goalkeeperId:seg.gkId,partidaId:pId||'',periodo:seg.periodoLabel};
    MC_FIELDS.forEach(f=>{obj[f]=seg.data[f]||0;});
    // Salva nota ao vivo calculada pelo MC; se não disponível, calcula pela fórmula
    const notaMC = seg.notaFinal ?? mcNotaAtual;
    const notaCalc = calcPerformanceAuto(obj);
    obj.nota = (notaMC !== 7.0 || notaCalc === null) ? parseFloat(notaMC.toFixed(1)) : notaCalc;
    scouts.push(obj);
    cloudSet('scouts',obj);
  });
  DB.saveScouts(scouts);
  if (pId){
    const partidas=DB.partidas;
    const pIdx=partidas.findIndex(p=>p.id===pId);
    if(pIdx!==-1){
      partidas[pIdx].gf=mcPlacar.nos;
      partidas[pIdx].gc=mcPlacar.adv;
      // Salva a minutagem/estatísticas do jogo para o relatório continuar
      // completo ao ser reaberto (o tempo por evento não fica nos scouts).
      partidas[pIdx].mcTiming = {
        totalSec: mcSeconds, bestSec: mcBestNotaSec, worstSec: mcWorstNotaSec,
        maxNota: mcMaxNota, minNota: mcMinNota,
        maxStreak: mcMaxStreak, maxPosStreak: mcMaxPosStreak, maxNegStreak: mcMaxNegStreak,
        maxSemGolSec: mcMaxSemGolSec,
        hist: _downsampleHist(mcNotaHistory, 48)   // histórico da nota (compacto) p/ gráfico ao reabrir
      };
      DB.savePartidas(partidas);
      cloudSet('partidas',partidas[pIdx]);
    }
  }
  toast(`${finalSegmentos.length} scout(s) salvos.`,'success');
  // O jogo que acabou de ser salvo é o dado mais novo do dia, e o snapshot
  // da manhã é anterior a ele. Novo snapshot agora, para que uma pane no
  // aparelho esta noite não custe a partida inteira.
  _bkAposJogo();
  closeModal('modal-mc-relatorio');
  mcPendingSegmentos=null; mcPendingPId=null;
  // Reset UI
  mcReset(); mcUpdateCounters(); mcUpdateLog();
  document.getElementById('mc-timer').textContent='00:00';
  document.getElementById('mc-btn-timer').innerHTML='▶ Iniciar';
  document.getElementById('mc-status-dot').style.background='var(--muted)';
  document.getElementById('mc-score-nos').textContent='0';
  document.getElementById('mc-score-adv').textContent='0';
  document.getElementById('mc-btn-2t').style.display='none';
  document.getElementById('mc-trocar-painel').style.display='none';
  document.getElementById('mc-gk-info').style.display='none';
  document.getElementById('mc-gk-comp-card').style.display='none';
  document.getElementById('mc-alerts-bar').style.display='none';
  document.getElementById('mc-highlights').innerHTML='<div style="color:var(--muted);font-size:12px;text-align:center;padding:8px 0;">Registre eventos para ver destaques</div>';
  document.getElementById('mc-event-count').textContent='0 eventos';
  mcUpdateNotaUI();
  _mcRefreshPeriodUI();
  const undoBtn=document.getElementById('mc-btn-undo');
  if(undoBtn){undoBtn.disabled=true;undoBtn.style.opacity='.5';}
  navigate('scout');
}

// ── Relatório Pós-Jogo ───────────────────────────────────────
// Vídeo do jogo ligado aos lances: monta um link que abre no segundo do evento.
let mcVideoUrl = '';
let mcReportPId = null;
function _videoAtTime(url, sec) {
  url = String(url || '').trim();
  if (!url) return '#';
  sec = Math.max(0, Math.floor(sec || 0));
  try {
    if (/youtu\.be\//.test(url) || /youtube\.com/.test(url)) {
      const clean = url.replace(/([?&])t=\d+s?/,'$1').replace(/[?&]$/,'');
      return clean + (clean.includes('?') ? '&' : '?') + 't=' + sec + 's';
    }
    return url.split('#')[0] + '#t=' + sec;
  } catch (e) { return url; }
}
function mcSetVideoUrl(v) {
  mcVideoUrl = String(v || '').trim();
  if (mcReportPId) {
    const ps = DB.partidas; const i = ps.findIndex(p => p.id === mcReportPId);
    if (i >= 0) { ps[i].videoUrl = mcVideoUrl; DB.savePartidas(ps); try { cloudSet('partidas', ps[i]); } catch (e) {} }
  }
  mcMostrarRelatorioFinal(mcCurrentReportSegs, mcReportPId);
}

// Reduz o histórico da nota para no máx. N pontos (mantém 1º e último).
function _downsampleHist(hist, n) {
  if (!Array.isArray(hist) || hist.length <= n) return (hist || []).map(h => ({ sec: h.sec, nota: +(+h.nota).toFixed(2) }));
  const out = []; const step = (hist.length - 1) / (n - 1);
  for (let i = 0; i < n; i++) { const h = hist[Math.round(i * step)]; out.push({ sec: h.sec, nota: +(+h.nota).toFixed(2) }); }
  return out;
}

// Trave (gol) com defesas por zona — HTML autocontido para o relatório.
function _mcGoalHTML(zones, mod) {
  const beach = mod === 'beach';
  const lbl = beach
    ? { dae:'Aérea esq.', dad:'Aérea dir.', dc:'Central', dbe:'Rasteira esq.', dbd:'Rasteira dir.' }
    : { dae:'Alta esq.',  dad:'Alta dir.',  dc:'Central', dbe:'Baixa esq.',    dbd:'Baixa dir.' };
  const rgb = '59,130,246';
  const total = (zones.dae||0)+(zones.dad||0)+(zones.dbe||0)+(zones.dbd||0)+(zones.dc||0);
  if (total === 0) return '';
  const max = Math.max(1, zones.dae||0, zones.dad||0, zones.dbe||0, zones.dbd||0, zones.dc||0);
  const cell = (key) => {
    const v = zones[key] || 0;
    const alpha = (0.10 + 0.78 * (v / max)).toFixed(2);
    const pct = total ? Math.round((v / total) * 100) : 0;
    const bg = v > 0 ? `rgba(${rgb},${alpha})` : 'transparent';
    return `<div style="background:${bg};border:1px solid var(--border);border-radius:8px;padding:10px 4px;text-align:center;min-height:56px;display:flex;flex-direction:column;justify-content:center;">
      <div style="font-size:18px;font-weight:800;">${v}</div>
      <div style="font-size:10px;color:var(--text);opacity:.85;">${lbl[key]}</div>
      <div style="font-size:10px;color:var(--muted);">${v>0?pct+'%':''}</div>
    </div>`;
  };
  return `<div style="background:var(--card-2);border:1px solid var(--border);border-radius:12px;padding:14px;margin-bottom:16px;">
    <div style="font-size:11px;font-weight:700;color:var(--muted);letter-spacing:.8px;text-transform:uppercase;margin-bottom:12px;">🥅 Defesas por Zona da Baliza</div>
    <div style="max-width:400px;margin:0 auto;">
      <div style="height:8px;background:linear-gradient(var(--border-h),var(--border));border:2px solid var(--border-h);border-bottom:none;border-radius:6px 6px 0 0;"></div>
      <div style="border:2px solid var(--border-h);border-top:none;padding:7px;background:repeating-linear-gradient(90deg,transparent,transparent 20px,rgba(255,255,255,.03) 20px,rgba(255,255,255,.03) 21px),repeating-linear-gradient(0deg,transparent,transparent 20px,rgba(255,255,255,.03) 20px,rgba(255,255,255,.03) 21px);">
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:5px;">
          ${cell('dae')}${cell('dc')}${cell('dad')}
          ${cell('dbe')}<div style="border-radius:8px;border:1px dashed var(--border);display:flex;align-items:center;justify-content:center;font-size:10px;color:var(--muted);">meio</div>${cell('dbd')}
        </div>
      </div>
    </div>
    <div style="font-size:11px;color:var(--muted);text-align:center;margin-top:8px;">Azul mais forte = mais defesas naquela zona do gol (${total} defesas).</div>
  </div>`;
}

// Cria o gráfico de linha do "momento da nota" (após o HTML estar no DOM).
function _mcRenderMomentumChart() {
  try {
    if (mcRelChart) { mcRelChart.destroy(); mcRelChart = null; }
    const cv = document.getElementById('mc-chart-momentum');
    if (!cv || typeof Chart === 'undefined') return;
    const hist = (mcNotaHistory || []).filter(h => h && isFinite(h.nota));
    if (hist.length < 2) return;
    const labels = hist.map(h => mcFormatTime(h.sec || 0));
    const data = hist.map(h => +(+h.nota).toFixed(2));
    const ctx = cv.getContext('2d');
    const grad = ctx.createLinearGradient(0, 0, 0, 160);
    grad.addColorStop(0, 'rgba(59,130,246,.35)');
    grad.addColorStop(1, 'rgba(59,130,246,0)');
    mcRelChart = new Chart(ctx, {
      type: 'line',
      data: { labels, datasets: [{ label: 'Nota', data, borderColor: '#3B82F6', backgroundColor: grad,
        fill: true, tension: 0.35, pointRadius: 0, pointHoverRadius: 4, borderWidth: 2 }] },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false },
          tooltip: { callbacks: { title: items => 'Tempo ' + (items[0]?.label || ''), label: it => 'Nota ' + it.formattedValue } } },
        scales: {
          y: { min: 0, max: 10, ticks: { stepSize: 2, color: 'rgba(148,163,184,.8)', font: { size: 10 } }, grid: { color: 'rgba(148,163,184,.12)' } },
          x: { ticks: { color: 'rgba(148,163,184,.8)', font: { size: 9 }, maxTicksLimit: 6 }, grid: { display: false } }
        }
      }
    });
  } catch (e) {}
}

function mcMostrarRelatorioFinal(segs, pId) {
  mcCurrentReportSegs = segs;
  const partida=DB.partidas.find(p=>p.id===pId);
  mcReportPId = pId;
  mcVideoUrl = (partida && partida.videoUrl) || '';
  const gkIds=[...new Set(segs.map(s=>s.gkId))];
  const subtitleParts=[];
  if(partida) subtitleParts.push(`${partida.adversario} · ${formatDate(partida.data||'')}`);
  subtitleParts.push(`${mcFormatTime(mcSeconds)} jogados · ${segs.length} período(s)`);
  const subtitleEl=document.getElementById('mc-rel-subtitle');
  if(subtitleEl) subtitleEl.textContent=subtitleParts.join(' · ');

  let html='<div id="mc-rel-content">';
  // Abas do relatório: Resumo · Gráficos · Timeline
  html += `<div class="mc-rel-tabs" style="display:flex;gap:6px;margin-bottom:16px;position:sticky;top:0;z-index:2;background:var(--card);padding:2px 0;">
    <button class="btn btn-sm btn-primary mc-rel-tab" data-tab="resumo" onclick="mcRelTab('resumo')"><svg class=ic><use href=#i-chart-bar></use></svg> Resumo</button>
    <button class="btn btn-sm btn-secondary mc-rel-tab" data-tab="graficos" onclick="mcRelTab('graficos')"><svg class=ic><use href=#i-trend-up></use></svg> Gráficos</button>
    <button class="btn btn-sm btn-secondary mc-rel-tab" data-tab="timeline" onclick="mcRelTab('timeline')"><svg class=ic><use href=#i-calendar-blank></use></svg> Timeline</button>
  </div>`;
  html += '<div class="mc-rel-pane" data-pane="resumo">';

  gkIds.forEach(gkId=>{
    const gk=DB.goleiras.find(g=>g.id===gkId);
    const gkSegs=segs.filter(s=>s.gkId===gkId);
    const sum=f=>gkSegs.reduce((a,s)=>a+(s.data[f]||0),0);
    const def=sum('dad')+sum('dae')+sum('dbd')+sum('dbe')+sum('dc')+sum('d1x1')+sum('esq');
    const gol=sum('gda')+sum('gfa')+sum('gpe')+sum('gfl');
    const distC=sum('dpc')+sum('dmc'), distE=sum('dpe')+sum('dme');
    const distT=distC+distE;
    const taxaDef=(def+gol)>0?def/(def+gol):null;
    const taxaDist=distT>0?distC/distT:null;
    const nota=mcNotaAtual;
    const nivel=nota>=9?'Elite':nota>=7.5?'Destaque':nota>=6?'Competitiva':nota>=4.5?'Em Desenvolvimento':'Necessita Evolução';
    const nivelColor=nota>=9?'#34D399':nota>=7.5?'#3B82F6':nota>=6?'#F59E0B':nota>=4.5?'#94A3B8':'#EF4444';

    const forcas=[];
    if(taxaDef!==null&&taxaDef>=.80) forcas.push(`Taxa de defesa de ${(taxaDef*100).toFixed(0)}% — excelente`);
    if(taxaDist!==null&&taxaDist>=.75) forcas.push(`Distribuição ${(taxaDist*100).toFixed(0)}% de precisão`);
    if(mcMaxStreak>=4) forcas.push(`Sequência de ${mcMaxStreak} defesas consecutivas`);
    if(sum('int')>=2) forcas.push(`${sum('int')} interceptações — boa leitura de jogo`);
    if(sum('esq')>0) forcas.push(`${sum('esq')} esquadro(s) — reações de alto nível`);

    const mels=[];
    if(taxaDef!==null&&taxaDef<.65) mels.push(`Taxa de defesa de ${(taxaDef*100).toFixed(0)}% — trabalhar posicionamento`);
    if(taxaDist!==null&&taxaDist<.60) mels.push(`Distribuição com apenas ${(taxaDist*100).toFixed(0)}% — foco na precisão`);
    if(sum('gpe')>0) mels.push(`${sum('gpe')} gol(is) de pênalti — desenvolver leitura de cobranças`);
    if(distE>distC) mels.push('Mais distribuições erradas que certas — prioridade no treino');

    const recs=[];
    if(taxaDef!==null&&taxaDef<.75) recs.push('Treino de posicionamento de gol com cones e finalizações variadas');
    if(taxaDist!==null&&taxaDist<.70) recs.push('Sessão de distribuição: 20 min por treino, alvo a 10m e 15m');
    if(sum('gpe')>1) recs.push('Análise de cobranças de pênalti — padrão de lateralidade dos adversários');
    recs.push('Revisão em vídeo dos eventos da partida com a comissão técnica');

    html+=`
      <div style="margin-bottom:20px;">
        <div style="display:flex;align-items:center;gap:16px;padding:16px;background:linear-gradient(145deg,rgba(59,130,246,.08),rgba(34,211,238,92,246,.06));border:1px solid rgba(59,130,246,.15);border-radius:14px;margin-bottom:16px;">
          <div style="text-align:center;flex-shrink:0;">
            <div style="font-size:44px;font-weight:900;color:${nivelColor};line-height:1;">${nota.toFixed(1)}</div>
            <div style="font-size:11px;color:var(--muted);letter-spacing:1px;font-weight:600;">NOTA FINAL</div>
          </div>
          <div style="flex:1;">
            <div style="font-size:18px;font-weight:800;">${_esc(gk?.nome||'—')}</div>
            <div style="font-size:22px;font-weight:800;color:${nivelColor};margin-top:2px;">${nivel}</div>
            <div style="font-size:11px;color:var(--muted);margin-top:4px;">${gkSegs.map(s=>s.periodoLabel).join(' + ')} · Sequência máx: ${mcMaxStreak} def.</div>
            ${(sum('ca')||sum('cv'))?`<div style="font-size:11px;margin-top:4px;">${sum('ca')?`<span style="color:#F5C542;font-weight:700;">🟨 ${sum('ca')}</span>`:''} ${sum('cv')?`<span style="color:#F87171;font-weight:700;margin-left:6px;">🟥 ${sum('cv')} (expulsão)</span>`:''}</div>`:''}
          </div>
        </div>

        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:16px;">
          ${[
            {l:'Defesas',v:def,c:'var(--primary)'},
            {l:'Gols Sofr.',v:gol,c:'var(--error)'},
            {l:'Interceções',v:sum('int'),c:'#6EE7B7'},
            {l:'Precis. Dist.',v:taxaDist!==null?(taxaDist*100).toFixed(0)+'%':'—',c:'var(--warning)'}
          ].map(m=>`<div style="background:var(--card-2);border:1px solid var(--border);border-radius:12px;padding:12px;text-align:center;"><div style="font-size:11px;color:var(--muted);letter-spacing:.8px;font-weight:700;text-transform:uppercase;margin-bottom:6px;">${m.l}</div><div style="font-size:24px;font-weight:800;color:${m.c};">${m.v}</div></div>`).join('')}
        </div>

        ${_mcGoalHTML({dae:sum('dae'),dad:sum('dad'),dbe:sum('dbe'),dbd:sum('dbd'),dc:sum('dc')}, gk?.modalidade==='beach'?'beach':'futsal')}

        <div style="background:rgba(255,255,255,.03);border-left:3px solid var(--primary);border-radius:0 8px 8px 0;padding:12px 14px;margin-bottom:16px;font-size:13px;line-height:1.7;color:var(--text);">
          ${_esc(gk?.nome||'A goleira')} encerrou a partida com classificação <strong>${nivel}</strong> e nota <strong>${nota.toFixed(1)}/10</strong>.
          ${taxaDef!==null?`Taxa de defesa de <strong>${(taxaDef*100).toFixed(0)}%</strong>.`:''}
          ${mcMaxStreak>=3?`Melhor sequência defensiva de <strong>${mcMaxStreak} defesas consecutivas</strong>.`:''}
          ${mcMaxSemGolSec>60?`Ficou <strong>${mcFormatTime(mcMaxSemGolSec)}</strong> sem sofrer gols.`:''}
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:16px;">
          <div style="background:rgba(16,185,129,.04);border:1px solid rgba(16,185,129,.2);border-radius:12px;padding:14px;">
            <div style="font-size:11px;font-weight:700;color:var(--success);letter-spacing:.8px;text-transform:uppercase;margin-bottom:10px;"><svg class=ic><use href=#i-check-circle></use></svg> Pontos Fortes</div>
            ${(forcas.length?forcas:[`Continue acumulando dados para análise`]).map(f=>`<div style="font-size:12px;line-height:1.5;margin-bottom:7px;display:flex;gap:6px;"><span>▸</span><span>${f}</span></div>`).join('')}
          </div>
          <div style="background:rgba(245,158,11,.04);border:1px solid rgba(245,158,11,.2);border-radius:12px;padding:14px;">
            <div style="font-size:11px;font-weight:700;color:var(--warning);letter-spacing:.8px;text-transform:uppercase;margin-bottom:10px;"><svg class=ic><use href=#i-warning></use></svg> A Desenvolver</div>
            ${(mels.length?mels:[`Manter o nível atual e continuar evoluindo`]).map(m=>`<div style="font-size:12px;line-height:1.5;margin-bottom:7px;display:flex;gap:6px;"><span>▸</span><span>${m}</span></div>`).join('')}
          </div>
        </div>

        <div style="background:rgba(59,130,246,.04);border:1px solid rgba(59,130,246,.15);border-radius:12px;padding:14px;">
          <div style="font-size:11px;font-weight:700;color:var(--primary-text);letter-spacing:.8px;text-transform:uppercase;margin-bottom:10px;"><svg class=ic><use href=#i-clipboard-text></use></svg> Recomendações de Treino</div>
          ${recs.map((r,i)=>`<div style="display:flex;gap:8px;margin-bottom:8px;font-size:12px;line-height:1.5;"><span style="width:18px;height:18px;border-radius:50%;background:var(--primary);color:#fff;font-size:11px;font-weight:800;display:flex;align-items:center;justify-content:center;flex-shrink:0;margin-top:1px;">${i+1}</span><span>${r}</span></div>`).join('')}
        </div>
      </div>`;
  });

  // ── Resumo da Timeline de Desempenho ──
  const fases=mcDetectFases();
  const recentPesos=mcLog.slice(0,5).map(e=>MC_NOTA_PESOS[e.key]||0).reduce((a,b)=>a+b,0);
  const tendencia=recentPesos>=0.25?{icon:'📈',label:'Crescimento',color:'#34D399'}:recentPesos<=-0.25?{icon:'📉',label:'Queda',color:'#EF4444'}:{icon:'➡',label:'Estável',color:'#94A3B8'};
  html+=`<div style="background:var(--card-2);border:1px solid var(--border);border-radius:12px;padding:14px;margin-bottom:16px;">
    <div style="font-size:11px;font-weight:700;color:var(--muted);letter-spacing:.8px;text-transform:uppercase;margin-bottom:12px;"><svg class=ic><use href=#i-chart-bar></use></svg> Resumo da Partida</div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px;">
      <div style="background:rgba(52,211,153,.06);border:1px solid rgba(52,211,153,.2);border-radius:10px;padding:10px;">
        <div style="font-size:11px;color:var(--muted);letter-spacing:.8px;font-weight:700;text-transform:uppercase;margin-bottom:4px;"><svg class=ic><use href=#i-fire></use></svg> Melhor Momento</div>
        <div style="font-size:18px;font-weight:800;color:#34D399;">${mcMaxNota.toFixed(1)}</div>
        ${mcBestNotaSec>0?`<div style="font-size:11px;color:var(--muted);"><svg class=ic><use href=#i-timer></use></svg> ${mcFormatTime(mcBestNotaSec)}</div>`:''}
      </div>
      <div style="background:rgba(239,68,68,.06);border:1px solid rgba(239,68,68,.2);border-radius:10px;padding:10px;">
        <div style="font-size:11px;color:var(--muted);letter-spacing:.8px;font-weight:700;text-transform:uppercase;margin-bottom:4px;"><svg class=ic><use href=#i-trend-down></use></svg> Pior Momento</div>
        <div style="font-size:18px;font-weight:800;color:#EF4444;">${mcMinNota.toFixed(1)}</div>
        ${mcWorstNotaSec>0?`<div style="font-size:11px;color:var(--muted);"><svg class=ic><use href=#i-timer></use></svg> ${mcFormatTime(mcWorstNotaSec)}</div>`:''}
      </div>
      <div style="background:rgba(59,130,246,.06);border:1px solid rgba(59,130,246,.2);border-radius:10px;padding:10px;">
        <div style="font-size:11px;color:var(--muted);letter-spacing:.8px;font-weight:700;text-transform:uppercase;margin-bottom:4px;"><svg class=ic><use href=#i-check-circle></use></svg> Seq. Positiva Máx.</div>
        <div style="font-size:18px;font-weight:800;color:#3B82F6;">${mcMaxPosStreak}</div>
        <div style="font-size:11px;color:var(--muted);">ações consecutivas</div>
      </div>
      <div style="background:rgba(245,158,11,.06);border:1px solid rgba(245,158,11,.2);border-radius:10px;padding:10px;">
        <div style="font-size:11px;color:var(--muted);letter-spacing:.8px;font-weight:700;text-transform:uppercase;margin-bottom:4px;"><svg class=ic><use href=#i-warning></use></svg> Seq. Negativa Máx.</div>
        <div style="font-size:18px;font-weight:800;color:#F59E0B;">${mcMaxNegStreak}</div>
        <div style="font-size:11px;color:var(--muted);">eventos negativos</div>
      </div>
    </div>
    <div style="display:flex;align-items:center;gap:10px;padding:10px 12px;background:rgba(148,163,184,.06);border:1px solid var(--border);border-radius:10px;margin-bottom:${fases.length?'12px':'0'};">
      <span style="font-size:20px;">${tendencia.icon}</span>
      <div>
        <div style="font-size:11px;font-weight:700;color:${tendencia.color};">Tendência Final: ${tendencia.label}</div>
        <div style="font-size:11px;color:var(--muted);">Baseado nos últimos eventos da partida</div>
      </div>
    </div>
    ${fases.length?`
    <div style="font-size:11px;color:var(--muted);letter-spacing:.8px;font-weight:700;text-transform:uppercase;margin-bottom:6px;">Fases da Partida</div>
    ${fases.map(f=>{
      const fc={alta:'rgba(52,211,153,.1)',queda:'rgba(239,68,68,.08)',recuperacao:'rgba(59,130,246,.1)'};
      const fb={alta:'rgba(52,211,153,.35)',queda:'rgba(239,68,68,.3)',recuperacao:'rgba(59,130,246,.3)'};
      return `<div style="display:flex;align-items:center;gap:8px;padding:6px 8px;background:${fc[f.tipo]||'rgba(148,163,184,.06)'};border:1px solid ${fb[f.tipo]||'var(--border)'};border-radius:7px;margin-bottom:4px;font-size:11px;">
        <span>${f.emoji}</span>
        <span style="font-weight:600;flex:1;">${f.label}</span>
        <span style="color:var(--muted);">${mcFormatTime(f.startSec)} → ${mcFormatTime(f.endSec)}</span>
        <span style="font-weight:700;color:${f.delta>0?'#34D399':'#EF4444'};">${f.delta>0?'+':''}${f.delta.toFixed(1)}</span>
      </div>`;
    }).join('')}`:''}
  </div>`;

  // Fecha a aba RESUMO e abre a aba GRÁFICOS
  html += '</div><div class="mc-rel-pane" data-pane="graficos" style="display:none;">';

  // Totais da partida (todas as goleiras) para os gráficos agregados
  const tsum = f => segs.reduce((a,s)=>a+((s.data&&s.data[f])||0),0);
  const tDef = tsum('dad')+tsum('dae')+tsum('dbd')+tsum('dbe')+tsum('dc')+tsum('d1x1')+tsum('esq');
  const tGol = tsum('gda')+tsum('gfa')+tsum('gpe')+tsum('gfl');
  const tDist = tsum('dpc')+tsum('dpe')+tsum('dmc')+tsum('dme');
  const hasHist = (mcNotaHistory || []).filter(h => h && isFinite(h.nota)).length >= 2;

  if (hasHist) {
    html += `<div style="background:var(--card-2);border:1px solid var(--border);border-radius:12px;padding:14px;margin-bottom:16px;">
      <div style="font-size:11px;font-weight:700;color:var(--muted);letter-spacing:.8px;text-transform:uppercase;margin-bottom:12px;"><svg class=ic><use href=#i-trend-up></use></svg> Momento da Nota</div>
      <div style="height:170px;"><canvas id="mc-chart-momentum"></canvas></div>
      <div style="font-size:11px;color:var(--muted);text-align:center;margin-top:8px;">Como a nota da goleira evoluiu durante a partida.</div>
    </div>`;
  }
  if (tDef + tGol > 0) {
    html += `<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:16px;">
      <div style="background:var(--card-2);border:1px solid var(--border);border-radius:12px;padding:14px;">
        <div style="font-size:11px;font-weight:700;color:var(--muted);letter-spacing:.8px;text-transform:uppercase;margin-bottom:12px;"><svg class=ic><use href=#i-target></use></svg> Aproveitamento</div>
        <div style="height:150px;"><canvas id="mc-chart-aprov"></canvas></div>
      </div>
      <div style="background:var(--card-2);border:1px solid var(--border);border-radius:12px;padding:14px;">
        <div style="font-size:11px;font-weight:700;color:var(--muted);letter-spacing:.8px;text-transform:uppercase;margin-bottom:12px;">🖐️ Distribuição</div>
        ${tDist>0?'<div style="height:150px;"><canvas id="mc-chart-dist"></canvas></div>':'<div style="font-size:12px;color:var(--muted);padding:24px 0;text-align:center;">Sem dados de distribuição.</div>'}
      </div>
    </div>`;
  }
  if (!hasHist && tDef + tGol === 0) {
    html += '<div style="color:var(--muted);font-size:13px;padding:16px 0;text-align:center;">Sem dados suficientes para gráficos nesta partida.</div>';
  }

  // Fecha a aba GRÁFICOS e abre a aba TIMELINE
  html += '</div><div class="mc-rel-pane" data-pane="timeline" style="display:none;">';

  // 🎥 Vídeo do jogo — cole o link e os lances viram clicáveis (abrem no tempo do lance)
  html+=`<div style="background:var(--card-2);border:1px solid var(--border);border-radius:12px;padding:14px;margin-bottom:16px;">
    <div style="font-size:11px;font-weight:700;color:var(--muted);letter-spacing:.8px;text-transform:uppercase;margin-bottom:8px;"><svg class=ic><use href=#i-video-camera></use></svg> Vídeo do jogo</div>
    <input id="mc-video-url" class="form-input" style="font-size:12px;padding:8px;width:100%;" placeholder="Cole o link do vídeo (YouTube, Drive, Vimeo…)" value="${_esc(mcVideoUrl)}" onchange="mcSetVideoUrl(this.value)">
    ${mcVideoUrl?'<div style="font-size:11px;color:var(--success);margin-top:6px;"><svg class=ic><use href=#i-check-circle></use></svg> Clique no horário de cada lance (abaixo) para abrir o vídeo naquele momento.</div>':'<div style="font-size:11px;color:var(--muted);margin-top:6px;">Com o link colado, cada lance da timeline abre o vídeo no segundo exato.</div>'}
    <button class="btn btn-secondary btn-sm" style="width:100%;margin-top:10px;" onclick="openDefMap('${gkIds[0]||''}','${pId||''}', mcVideoUrl)"><svg class=ic><use href=#i-target></use></svg> Mapa de Defesas (marcar lances do vídeo)</button>
  </div>`;

  const timelineEvents=mcLog.filter(e=>e.tipo!=='periodo').slice(0,20);
  if (timelineEvents.length) {
    const typeColors2={def:'#3B82F6',gol:'#EF4444',dist:'#F59E0B',out:'#10B981',sub:'#F59E0B','placar-nos':'#10B981','placar-adv':'#EF4444',golgk:'#10B981',card:'#F5C542'};
    html+=`<div style="background:var(--card-2);border:1px solid var(--border);border-radius:12px;padding:14px;margin-bottom:16px;">
      <div style="font-size:11px;font-weight:700;color:var(--muted);letter-spacing:.8px;text-transform:uppercase;margin-bottom:12px;"><svg class=ic><use href=#i-calendar-blank></use></svg> Timeline do Jogo</div>
      ${timelineEvents.map(e=>{
        const tempo = mcVideoUrl
          ? `<a href="${_esc(_videoAtTime(mcVideoUrl,e.sec))}" target="_blank" rel="noopener" style="color:var(--primary-text);text-decoration:underline;font-variant-numeric:tabular-nums;">${e.time}</a>`
          : `<span style="color:var(--muted);font-variant-numeric:tabular-nums;">${e.time}</span>`;
        return `
        <div style="display:flex;align-items:center;gap:8px;padding:5px 0;border-bottom:1px solid rgba(255,255,255,.04);font-size:12px;">
          <span style="width:40px;flex-shrink:0;">${tempo}</span>
          <span style="width:8px;height:8px;border-radius:50%;background:${typeColors2[e.tipo]||'var(--muted)'};flex-shrink:0;"></span>
          <span style="flex:1;">${_esc(e.label == null ? '' : e.label)}</span>
          <span style="font-size:11px;background:${e.periodo===1?'rgba(59,130,246,.12)':'rgba(245,158,11,.12)'};color:${e.periodo===1?'var(--primary)':'var(--warning)'};border-radius:3px;padding:1px 4px;font-weight:700;">${e.periodo}T</span>
        </div>`;}).join('')}
    </div>`;
  }

  html+='</div>';   // fecha a aba TIMELINE
  html+='</div>';   // fecha #mc-rel-content
  const bodyEl=document.getElementById('mc-rel-body');
  if(bodyEl) bodyEl.innerHTML=html;
  const _aiw = document.getElementById('mc-ai-wrap'); if (_aiw) _aiw.style.display = 'none';
  openModal('modal-mc-relatorio');
  mcRelActiveTab = 'resumo';   // sempre abre no Resumo
}

let mcRelActiveTab = 'resumo';
function mcRelTab(name) {
  mcRelActiveTab = name;
  document.querySelectorAll('#mc-rel-content .mc-rel-pane').forEach(p => { p.style.display = (p.dataset.pane === name) ? '' : 'none'; });
  document.querySelectorAll('#mc-rel-content .mc-rel-tab').forEach(t => {
    const on = t.dataset.tab === name;
    t.classList.toggle('btn-primary', on);
    t.classList.toggle('btn-secondary', !on);
  });
  if (name === 'graficos') _mcRenderReportCharts();
}

// Renderiza todos os gráficos do relatório (momento da nota, aproveitamento,
// distribuição). Só desenha se o Chart.js e os dados existirem.
function _mcRenderReportCharts() {
  try {
    [mcRelChart, mcRelChartAprov, mcRelChartDist].forEach(c => { if (c) { try { c.destroy(); } catch (e) {} } });
    mcRelChart = mcRelChartAprov = mcRelChartDist = null;
    if (typeof Chart === 'undefined') return;
    _mcRenderMomentumChart();
    const segs = mcCurrentReportSegs || [];
    const sum = f => segs.reduce((a, s) => a + ((s.data && s.data[f]) || 0), 0);
    const def = sum('dad')+sum('dae')+sum('dbd')+sum('dbe')+sum('dc')+sum('d1x1')+sum('esq');
    const gol = sum('gda')+sum('gfa')+sum('gpe')+sum('gfl');
    const cvA = document.getElementById('mc-chart-aprov');
    if (cvA && (def + gol) > 0) {
      mcRelChartAprov = new Chart(cvA.getContext('2d'), {
        type: 'doughnut',
        data: { labels: ['Defesas', 'Gols sofridos'], datasets: [{ data: [def, gol], backgroundColor: ['#3B82F6', '#EF4444'], borderWidth: 0 }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '62%',
          plugins: { legend: { position: 'bottom', labels: { color: 'rgba(148,163,184,.9)', font: { size: 11 }, padding: 10 } },
            tooltip: { callbacks: { label: it => it.label + ': ' + it.formattedValue + (def+gol ? ' (' + Math.round(it.parsed/(def+gol)*100) + '%)' : '') } } } }
      });
    }
    const dpc = sum('dpc'), dpe = sum('dpe'), dmc = sum('dmc'), dme = sum('dme');
    const cvD = document.getElementById('mc-chart-dist');
    if (cvD && (dpc + dpe + dmc + dme) > 0) {
      mcRelChartDist = new Chart(cvD.getContext('2d'), {
        type: 'bar',
        data: { labels: ['Pé', 'Mão'], datasets: [
          { label: 'Certas', data: [dpc, dmc], backgroundColor: '#34D399', borderRadius: 6 },
          { label: 'Erradas', data: [dpe, dme], backgroundColor: '#EF4444', borderRadius: 6 } ] },
        options: { responsive: true, maintainAspectRatio: false,
          plugins: { legend: { position: 'bottom', labels: { color: 'rgba(148,163,184,.9)', font: { size: 11 } } } },
          scales: { x: { stacked: true, grid: { display: false }, ticks: { color: 'rgba(148,163,184,.8)' } },
            y: { stacked: true, beginAtZero: true, grid: { color: 'rgba(148,163,184,.12)' }, ticks: { color: 'rgba(148,163,184,.8)', precision: 0 } } } }
      });
    }
  } catch (e) {}
}

// ═══════════════════════════════════════════════════════════
// MAPA DE DEFESAS (assistido, a partir do vídeo) — o técnico pausa
// o lance no vídeo e marca na quadra de ONDE veio o chute e ONDE ele
// foi no gol. Gera um mapa espacial de defesas + estatísticas.
// Sem IA: confiável, offline, e cada lance abre o vídeo no tempo certo.
// ═══════════════════════════════════════════════════════════
let _defCtx = { gkId: '', pId: '', videoUrl: '' };
let _defPending = { origin: null, target: null, result: 'def' };

function openDefMap(gkId, pId, videoUrl) {
  _defCtx = { gkId: gkId || '', pId: pId || '', videoUrl: videoUrl || '' };
  _defPending = { origin: null, target: null, result: 'def' };
  let modal = document.getElementById('defmap-modal');
  if (!modal) { modal = document.createElement('div'); modal.id = 'defmap-modal'; modal.className = 'modal-backdrop'; document.body.appendChild(modal); }
  const gkOpts = DB.goleiras.map(g => `<option value="${g.id}" ${g.id === _defCtx.gkId ? 'selected' : ''}>${_esc(g.nome)}</option>`).join('');
  modal.innerHTML = `
    <div class="modal" style="max-width:640px;">
      <div class="modal-header"><span class="modal-title"><svg class=ic><use href=#i-target></use></svg> Mapa de Defesas (vídeo)</span><button class="modal-close" onclick="closeModal('defmap-modal')">&times;</button></div>
      <div class="modal-body" id="defmap-body"></div>
    </div>`;
  openModal('defmap-modal');
  renderDefMap();
}

function _defSetGk(v) { _defCtx.gkId = v; renderDefMap(); }
function _defSetVideo(v) { _defCtx.videoUrl = String(v || '').trim(); renderDefMap(); }
function _defSetResult(r) { _defPending.result = r; renderDefMap(); }

// Captura o toque na quadra/gol e guarda a coordenada normalizada (0..1).
function _defTap(evt, kind) {
  const svg = evt.currentTarget;
  const r = svg.getBoundingClientRect();
  const px = (evt.touches ? evt.touches[0].clientX : evt.clientX) - r.left;
  const py = (evt.touches ? evt.touches[0].clientY : evt.clientY) - r.top;
  const x = Math.max(0, Math.min(1, px / r.width));
  const y = Math.max(0, Math.min(1, py / r.height));
  _defPending[kind] = { x, y };
  renderDefMap();
}

function defAddLance() {
  if (!_defCtx.gkId) { toast('Selecione o(a) goleiro(a).', 'error'); return; }
  if (!_defPending.origin) { toast('Toque na quadra de onde veio o chute.', 'error'); return; }
  const tRaw = (document.getElementById('def-time')?.value || '').trim();
  let t = 0;
  if (tRaw.includes(':')) { const [m, s] = tRaw.split(':'); t = (parseInt(m) || 0) * 60 + (parseInt(s) || 0); }
  else t = parseInt(tRaw) || 0;
  const lance = {
    id: uid(), gkId: _defCtx.gkId, partidaId: _defCtx.pId || '',
    seasonId: (typeof _activeSeason === 'function' ? (_activeSeason() || {}).id : '') || '',
    t, ox: _defPending.origin.x, oy: _defPending.origin.y,
    gx: _defPending.target ? _defPending.target.x : null, gy: _defPending.target ? _defPending.target.y : null,
    result: _defPending.result, videoUrl: _defCtx.videoUrl || '', ts: Date.now()
  };
  const list = DB.def_lances; list.push(lance); DB.saveDeflances(list);
  try { cloudSet('def_lances', lance); } catch (e) {}
  try { logAudit('Defesas', 'Mapeou 1 lance (' + (lance.result === 'gol' ? 'gol' : 'defesa') + ')'); } catch (e) {}
  _defPending = { origin: null, target: null, result: _defPending.result };
  renderDefMap();
  toast(lance.result === 'gol' ? 'Gol mapeado.' : 'Defesa mapeada! 🧤', 'success');
}

function defDelLance(id) {
  DB.saveDeflances(DB.def_lances.filter(l => l.id !== id));
  renderDefMap();
}

function _defLancesFor() {
  return DB.def_lances.filter(l => l.gkId === _defCtx.gkId && (!_defCtx.pId || l.partidaId === _defCtx.pId));
}

// SVG da meia-quadra de futsal (gol embaixo). Marcadores em coords 0..1.
function _defCourtSVG(lances) {
  const W = 300, H = 300;
  const pt = (p) => ({ x: (p.x * W).toFixed(1), y: (p.y * H).toFixed(1) });
  const goalX = 0.5 * W, goalY = H; // centro do gol (embaixo)
  let marks = '';
  lances.forEach(l => {
    const o = pt({ x: l.ox, y: l.oy });
    const col = l.result === 'gol' ? '#EF4444' : '#3B82F6';
    marks += `<line x1="${o.x}" y1="${o.y}" x2="${goalX}" y2="${goalY - 4}" stroke="${col}" stroke-width="1.4" opacity="0.5"/>`;
    marks += `<circle cx="${o.x}" cy="${o.y}" r="5" fill="${col}" opacity="0.9"/>`;
  });
  let pend = '';
  if (_defPending.origin) { const o = pt(_defPending.origin); pend = `<circle cx="${o.x}" cy="${o.y}" r="7" fill="none" stroke="#F5C542" stroke-width="2.5"/><circle cx="${o.x}" cy="${o.y}" r="3" fill="#F5C542"/>`; }
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;max-width:300px;touch-action:none;cursor:crosshair;background:linear-gradient(180deg,#123a52,#0d2c40);border:1px solid rgba(96,165,250,.3);border-radius:10px;" onclick="_defTap(event,'origin')">
    <rect x="8" y="8" width="284" height="284" fill="none" stroke="rgba(255,255,255,.25)" stroke-width="1.5"/>
    <line x1="8" y1="12" x2="292" y2="12" stroke="rgba(255,255,255,.18)" stroke-width="1"/>
    <path d="M120,292 Q150,205 180,292" fill="none" stroke="rgba(255,255,255,.28)" stroke-width="1.5"/>
    <circle cx="150" cy="222" r="2.5" fill="rgba(255,255,255,.5)"/>
    <rect x="128" y="289" width="44" height="5" fill="rgba(245,197,66,.9)"/>
    <text x="150" y="26" fill="rgba(255,255,255,.35)" font-size="9" text-anchor="middle">meio-campo</text>
    ${marks}${pend}
  </svg>`;
}

// SVG do gol (frente) para marcar onde a bola foi.
function _defGoalSVG(lances) {
  const W = 300, H = 130;
  const pt = (p) => ({ x: (p.x * W).toFixed(1), y: (p.y * H).toFixed(1) });
  let marks = '';
  lances.forEach(l => {
    if (l.gx == null) return;
    const g = pt({ x: l.gx, y: l.gy });
    const col = l.result === 'gol' ? '#EF4444' : '#3B82F6';
    marks += `<circle cx="${g.x}" cy="${g.y}" r="5" fill="${col}" opacity="0.9"/>`;
  });
  let pend = '';
  if (_defPending.target) { const g = pt(_defPending.target); pend = `<circle cx="${g.x}" cy="${g.y}" r="7" fill="none" stroke="#F5C542" stroke-width="2.5"/><circle cx="${g.x}" cy="${g.y}" r="3" fill="#F5C542"/>`; }
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;max-width:300px;touch-action:none;cursor:crosshair;border-radius:8px;" onclick="_defTap(event,'target')">
    <rect x="4" y="4" width="292" height="118" fill="rgba(255,255,255,.02)"/>
    <line x1="20" y1="14" x2="280" y2="14" stroke="var(--border-h)" stroke-width="5"/>
    <line x1="20" y1="14" x2="20" y2="120" stroke="var(--border-h)" stroke-width="5"/>
    <line x1="280" y1="14" x2="280" y2="120" stroke="var(--border-h)" stroke-width="5"/>
    ${[86,150,214].map(x=>`<line x1="${x}" y1="16" x2="${x}" y2="118" stroke="rgba(255,255,255,.06)" stroke-width="1"/>`).join('')}
    ${[48,82].map(y=>`<line x1="22" y1="${y}" x2="278" y2="${y}" stroke="rgba(255,255,255,.06)" stroke-width="1"/>`).join('')}
    ${marks}${pend}
  </svg>`;
}

function renderDefMap() {
  const body = document.getElementById('defmap-body');
  if (!body) return;
  const lances = _defLancesFor();
  const def = lances.filter(l => l.result === 'def').length;
  const gol = lances.filter(l => l.result === 'gol').length;
  const total = def + gol;
  const taxa = total ? Math.round(def / total * 100) : 0;
  const gkOpts = DB.goleiras.map(g => `<option value="${g.id}" ${g.id === _defCtx.gkId ? 'selected' : ''}>${_esc(g.nome)}</option>`).join('');
  const rBtn = (r, lbl, col) => `<button class="btn btn-sm ${_defPending.result === r ? 'btn-primary' : 'btn-secondary'}" onclick="_defSetResult('${r}')">${lbl}</button>`;
  const listHtml = lances.slice().sort((a, b) => (a.t || 0) - (b.t || 0)).map(l => {
    const tempo = _defCtx.videoUrl
      ? `<a href="${_esc(_videoAtTime(_defCtx.videoUrl, l.t))}" target="_blank" rel="noopener" style="color:var(--primary-text);text-decoration:underline;font-variant-numeric:tabular-nums;">${mcFormatTime(l.t || 0)}</a>`
      : `<span style="color:var(--muted);font-variant-numeric:tabular-nums;">${mcFormatTime(l.t || 0)}</span>`;
    return `<div style="display:flex;align-items:center;gap:8px;padding:5px 0;border-bottom:1px solid rgba(255,255,255,.05);font-size:12px;">
      <span style="width:44px;flex-shrink:0;">${tempo}</span>
      <span style="width:9px;height:9px;border-radius:50%;background:${l.result === 'gol' ? '#EF4444' : '#3B82F6'};flex-shrink:0;"></span>
      <span style="flex:1;">${l.result === 'gol' ? 'Gol sofrido' : 'Defesa'}</span>
      <button class="btn btn-ghost btn-sm" onclick="defDelLance('${l.id}')" style="color:var(--error);padding:2px 8px;">×</button>
    </div>`;
  }).join('');

  body.innerHTML = `
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
      <select class="form-select" style="flex:1;min-width:150px;" onchange="_defSetGk(this.value)"><option value="">— goleiro(a) —</option>${gkOpts}</select>
    </div>
    <input class="form-input" style="width:100%;font-size:12px;padding:8px;margin-bottom:12px;" placeholder="Link do vídeo (YouTube/transmissão)" value="${_esc(_defCtx.videoUrl)}" onchange="_defSetVideo(this.value)">
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-bottom:12px;">
      <div>
        <div style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.6px;margin-bottom:6px;">1) De onde veio o chute</div>
        ${_defCourtSVG(lances)}
      </div>
      <div>
        <div style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.6px;margin-bottom:6px;">2) Onde foi no gol</div>
        ${_defGoalSVG(lances)}
      </div>
    </div>
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:14px;">
      <input id="def-time" class="form-input" style="width:110px;font-size:12px;padding:8px;" placeholder="mm:ss do vídeo">
      <div style="display:flex;gap:6px;">${rBtn('def', '🧤 Defesa')}${rBtn('gol', '<svg class=ic><use href=#i-soccer-ball></use></svg> Gol')}</div>
      <button class="btn btn-primary btn-sm" style="margin-left:auto;" onclick="defAddLance()">+ Adicionar lance</button>
    </div>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:14px;">
      <div style="background:var(--card-2);border:1px solid var(--border);border-radius:10px;padding:10px;text-align:center;"><div style="font-size:20px;font-weight:800;color:#3B82F6;">${def}</div><div style="font-size:10px;color:var(--muted);">Defesas</div></div>
      <div style="background:var(--card-2);border:1px solid var(--border);border-radius:10px;padding:10px;text-align:center;"><div style="font-size:20px;font-weight:800;color:#EF4444;">${gol}</div><div style="font-size:10px;color:var(--muted);">Gols</div></div>
      <div style="background:var(--card-2);border:1px solid var(--border);border-radius:10px;padding:10px;text-align:center;"><div style="font-size:20px;font-weight:800;color:#34D399;">${taxa}%</div><div style="font-size:10px;color:var(--muted);">Aproveit.</div></div>
    </div>
    ${listHtml ? `<div style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.6px;margin-bottom:6px;">Lances (${total})</div>${listHtml}` : '<div style="font-size:12px;color:var(--muted);text-align:center;padding:8px 0;">Nenhum lance mapeado ainda. Pause o vídeo na defesa, toque na quadra e no gol, e adicione.</div>'}
    <div style="font-size:11px;color:var(--muted);margin-top:12px;line-height:1.5;">Azul = defesa · Vermelho = gol. Toque no tempo de cada lance para abrir o vídeo naquele momento.</div>`;
}

// ═══════════════════════════════════════════════════════════
// PÊNALTIS — Scouting do adversário (jogos decisivos)
// Batedores: onde costumam bater. Goleira adversária: para que lado cai.
// Gera recomendações para a disputa. Sincroniza na nuvem.
// ═══════════════════════════════════════════════════════════
let _penTab = 'batedores';
let _penEquipe = '';
let _penPend = { gx: null, gy: null };
let _penBatResult = 'gol';
let _penGkLado = 'esq';
let _penGkResult = 'defendeu';
// Estado do formulário — preserva o que foi digitado entre redesenhos.
let _penForm = {};
// Preserva o que já foi digitado antes de redesenhar. A exceção existe
// porque quem PREENCHE o formulário por código (nova cobrança da mesma
// jogadora) seria desfeito por esta função: ela leria os campos ainda
// vazios do DOM por cima dos valores recém-colocados.
let _penIgnorarCaptura = false;
function _penCaptureForm() {
  if (_penIgnorarCaptura) { _penIgnorarCaptura = false; return; }
  const g = id => { const e = document.getElementById(id); return e ? e.value : undefined; };
  ['pen-bat-equipe', 'pen-bat-jogador', 'pen-bat-num', 'pen-bat-pe', 'pen-bat-pais', 'pen-bat-obs',
   'pen-gk-equipe', 'pen-gk-nome', 'pen-gk-momento', 'pen-gk-obs',
   'pen-nossa-equipe', 'pen-nossa-batedor', 'pen-nossa-obs'].forEach(id => {
    const v = g(id); if (v !== undefined) _penForm[id] = v;
  });
}
function _pf(id, fallback) { return _penForm[id] !== undefined ? _penForm[id] : (fallback || ''); }

function _penEquipes() {
  return [...new Set(DB.penaltis.map(p => (p.equipe || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}
// País → bandeira (emoji) para os cards de batedor
const _PEN_PAISES = {
  'Brasil':'🇧🇷','Argentina':'🇦🇷','Uruguai':'🇺🇾','Paraguai':'🇵🇾','Chile':'🇨🇱',
  'Colômbia':'🇨🇴','Peru':'🇵🇪','Venezuela':'🇻🇪','Bolívia':'🇧🇴','Equador':'🇪🇨',
  'Espanha':'🇪🇸','Portugal':'🇵🇹','Itália':'🇮🇹','França':'🇫🇷','Estados Unidos':'🇺🇸','Outro':'🏳️'
};
function _penFlag(pais) { return _PEN_PAISES[pais] || ''; }
function _penCol(gx) { return gx < 0.4 ? 'esq' : gx > 0.6 ? 'dir' : 'centro'; }
// Agrega colocações em colunas (lado), linhas (altura) e células (canto exato).
function _penZones(arr) {
  const cols = { esq: 0, centro: 0, dir: 0 }, rows = { alto: 0, meio: 0, rasteiro: 0 }, cells = {};
  arr.forEach(p => {
    if (p.gx == null) return;
    const c = _penCol(p.gx), r = _penRow(p.gy);
    cols[c]++; rows[r]++; const k = c + '|' + r; cells[k] = (cells[k] || 0) + 1;
  });
  const tot = arr.filter(p => p.gx != null).length;
  const domCol = Object.keys(cols).sort((a, b) => cols[b] - cols[a])[0];
  const domRow = Object.keys(rows).sort((a, b) => rows[b] - rows[a])[0];
  let domCell = null, domCellN = 0;
  Object.keys(cells).forEach(k => { if (cells[k] > domCellN) { domCellN = cells[k]; domCell = k; } });
  return { cols, rows, cells, tot, domCol, domRow, domCell, domCellN };
}
function _penRowLabel(r) { return r === 'alto' ? 'alto' : r === 'rasteiro' ? 'rasteiro' : 'meia altura'; }
// #4 Confiança pela quantidade de cobranças observadas.
function _penConf(tot) {
  if (tot >= 5) return { label: 'tendência forte', color: '#34D399' };
  if (tot >= 3) return { label: 'tendência moderada', color: '#F59E0B' };
  if (tot >= 1) return { label: 'amostra pequena', color: '#94A3B8' };
  return { label: 'sem dados', color: '#94A3B8' };
}
function _penConfBadge(tot) {
  const c = _penConf(tot);
  return `<span style="font-size:10px;font-weight:700;color:${c.color};background:${c.color}22;border-radius:20px;padding:2px 8px;">${c.label}</span>`;
}
function _penColLabel(c) { return c === 'esq' ? 'esquerda' : c === 'dir' ? 'direita' : 'meio'; }

/* ── A mesma língua do resto do app ────────────────────────────────────
   Aqui a colocação é guardada como COORDENADA (gx, gy), que é mais rico
   que zona — e continua sendo. O que faltava era traduzir essa coordenada
   para as cinco zonas que o heatmap e o treino de reação usam: a ficha
   dizia "meia altura esquerda" e o treino dizia "alta esquerda", sobre o
   mesmo gol. O técnico tinha de fazer a conversão de cabeça, e é
   exatamente aí que a preparação se perde.

   O detalhe fino não some: ele aparece junto. Rebaixar a coordenada para
   cinco gavetas seria jogar fora a melhor medição que o app tem.      */
function _penZona5(gx, gy) {
  if (gx == null || gy == null) return null;
  const c = _penCol(gx), r = _penRow(gy);
  if (c === 'centro' || r === 'meio') return 'c';     // miolo da baliza
  if (r === 'alto') return c === 'esq' ? 'ae' : 'ad';
  return c === 'esq' ? 'be' : 'bd';
}
const _PEN_Z5_ROT = { ae: 'alta esquerda', ad: 'alta direita', c: 'central',
                      be: 'baixa esquerda', bd: 'baixa direita' };
function _penZona5Label(gx, gy) {
  const k = _penZona5(gx, gy);
  return k ? _PEN_Z5_ROT[k] : '—';
}
// Distribuição nas 5 zonas, para falar o mesmo idioma do heatmap.
function _penZonas5(arr) {
  const z = { ae: 0, c: 0, ad: 0, be: 0, bd: 0 };
  let tot = 0;
  arr.forEach(p => { const k = _penZona5(p.gx, p.gy); if (k) { z[k]++; tot++; } });
  let dom = null, domN = 0;
  Object.keys(z).forEach(k => { if (z[k] > domN) { domN = z[k]; dom = k; } });
  return { z, tot, dom, domN, domRot: dom ? _PEN_Z5_ROT[dom] : '—' };
}
function _penRow(gy) { return gy < 0.4 ? 'alto' : gy > 0.66 ? 'rasteiro' : 'meio'; }

function _penGoalTap(evt) {
  const svg = evt.currentTarget;
  const r = svg.getBoundingClientRect();
  const px = (evt.touches ? evt.touches[0].clientX : evt.clientX) - r.left;
  const py = (evt.touches ? evt.touches[0].clientY : evt.clientY) - r.top;
  _penPend = { gx: Math.max(0, Math.min(1, px / r.width)), gy: Math.max(0, Math.min(1, py / r.height)) };
  renderPenaltis();
}

// SVG do gol com os pontos de colocação. tappable liga o toque.
function _penGoalSVG(placements, tappable) {
  // Gol de futsal = 3m x 2m (proporção 3:2). viewBox 300x200 mantém a proporção.
  const W = 300, H = 200;
  const colOf = res => res === 'gol' ? '#EF4444' : res === 'defendido' ? '#3B82F6' : '#94A3B8';
  let marks = (placements || []).map(p => {
    if (p.gx == null) return '';
    return `<circle cx="${(p.gx * W).toFixed(1)}" cy="${(p.gy * H).toFixed(1)}" r="6" fill="${colOf(p.resultado)}" opacity="0.9"/>`;
  }).join('');
  let pend = '';
  if (tappable && _penPend.gx != null) pend = `<circle cx="${(_penPend.gx * W).toFixed(1)}" cy="${(_penPend.gy * H).toFixed(1)}" r="8" fill="none" stroke="#F5C542" stroke-width="3"/><circle cx="${(_penPend.gx * W).toFixed(1)}" cy="${(_penPend.gy * H).toFixed(1)}" r="3.5" fill="#F5C542"/>`;
  // Abertura do gol: x 16..284 (268 largura) · y 16..184 (168 altura) ≈ 3:2
  // O gol de MARCAR cresce até 460px; o de só olhar fica em 300. A 300 de
  // largura cada terço dava ~100×67 — serve sentado, não serve com o dedo
  // à beira da quadra, que é onde a disputa de pênaltis é preparada. E a
  // precisão aqui não é detalhe: o valor desta aba inteira é a coordenada.
  const larguraMax = tappable ? 460 : 300;
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;max-width:${larguraMax}px;${tappable ? 'touch-action:none;cursor:crosshair;' : ''}border-radius:8px;background:rgba(255,255,255,.02);" ${tappable ? "onclick=\"_penGoalTap(event)\" role=\"application\" aria-label=\"Gol: toque onde a bola foi\"" : ''}>
    <line x1="16" y1="16" x2="284" y2="16" stroke="var(--border-h)" stroke-width="6"/>
    <line x1="16" y1="16" x2="16" y2="184" stroke="var(--border-h)" stroke-width="6"/>
    <line x1="284" y1="16" x2="284" y2="184" stroke="var(--border-h)" stroke-width="6"/>
    <line x1="6" y1="190" x2="294" y2="190" stroke="rgba(255,255,255,.15)" stroke-width="2"/>
    ${[105,195].map(x=>`<line x1="${x}" y1="18" x2="${x}" y2="184" stroke="rgba(255,255,255,.06)" stroke-width="1"/>`).join('')}
    ${[72,128].map(y=>`<line x1="18" y1="${y}" x2="282" y2="${y}" stroke="rgba(255,255,255,.06)" stroke-width="1"/>`).join('')}
    ${marks}${pend}
  </svg>`;
}

function penTab(t) { _penTab = t; renderPenaltis(); }
function _penSetEquipe(v) { _penEquipe = v; renderPenaltis(); }
function _penSetBatResult(r) { _penBatResult = r; renderPenaltis(); }
function _penSetGkLado(l) { _penGkLado = l; renderPenaltis(); }
function _penSetGkResult(r) { _penGkResult = r; renderPenaltis(); }

function penAddBatedor() {
  const equipe = (document.getElementById('pen-bat-equipe')?.value || '').trim();
  const jogador = (document.getElementById('pen-bat-jogador')?.value || '').trim();
  if (!equipe) { toast('Informe a equipe adversária.', 'error'); return; }
  if (!jogador) { toast('Informe o nome/número do batedor.', 'error'); return; }
  if (_penPend.gx == null) { toast('Toque no gol para marcar a colocação.', 'error'); return; }
  const rec = {
    id: uid(), type: 'batedor', equipe, jogador,
    numero: (document.getElementById('pen-bat-num')?.value || '').trim(),
    pe: document.getElementById('pen-bat-pe')?.value || '',
    pais: document.getElementById('pen-bat-pais')?.value || '',
    gx: _penPend.gx, gy: _penPend.gy, resultado: _penBatResult,
    obs: (document.getElementById('pen-bat-obs')?.value || '').trim(),
    seasonId: (typeof _activeSeason === 'function' ? (_activeSeason() || {}).id : '') || '', ts: Date.now()
  };
  const list = DB.penaltis; list.push(rec); DB.savePenaltis(list);
  try { cloudSet('penaltis', rec); } catch (e) {}
  try { logAudit('Pênaltis', 'Batedor ' + jogador + ' (' + equipe + ')'); } catch (e) {}
  _penPend = { gx: null, gy: null };
  // Limpa os campos do jogador (mantém a equipe para o próximo batedor)
  ['pen-bat-jogador', 'pen-bat-num', 'pen-bat-pe', 'pen-bat-pais', 'pen-bat-obs'].forEach(k => { _penForm[k] = ''; });
  _penForm['pen-bat-equipe'] = equipe;
  _penEquipe = _penEquipe || equipe;
  renderPenaltis();
  toast('Cobrança registrada.', 'success');
}

function penAddGoleira() {
  const equipe = (document.getElementById('pen-gk-equipe')?.value || '').trim();
  const goleira = (document.getElementById('pen-gk-nome')?.value || '').trim();
  if (!equipe) { toast('Informe a equipe adversária.', 'error'); return; }
  if (!goleira) { toast('Informe a goleira adversária.', 'error'); return; }
  const rec = {
    id: uid(), type: 'goleira', equipe, goleira,
    lado: _penGkLado, momento: document.getElementById('pen-gk-momento')?.value || '',
    resultado: _penGkResult, obs: (document.getElementById('pen-gk-obs')?.value || '').trim(),
    seasonId: (typeof _activeSeason === 'function' ? (_activeSeason() || {}).id : '') || '', ts: Date.now()
  };
  const list = DB.penaltis; list.push(rec); DB.savePenaltis(list);
  try { cloudSet('penaltis', rec); } catch (e) {}
  try { logAudit('Pênaltis', 'Goleira ' + goleira + ' (' + equipe + ')'); } catch (e) {}
  ['pen-gk-nome', 'pen-gk-momento', 'pen-gk-obs'].forEach(k => { _penForm[k] = ''; });
  _penForm['pen-gk-equipe'] = equipe;
  _penEquipe = _penEquipe || equipe;
  renderPenaltis();
  toast('Observação registrada.', 'success');
}

/* ── A NOSSA goleira nas cobranças ─────────────────────────────────────
   A aba só olhava para fora: como o adversário bate e como a goleira
   DELES cai. Faltava o espelho — para que lado a nossa cai, e por onde
   ela é vencida. Sem isso, dá para preparar a disputa contra o outro time
   e não saber nada sobre o próprio lado dela.

   Guarda a coordenada do chute (igual ao batedor) e o lado para onde ela
   foi. O cruzamento dos dois é o que ensina: cair cedo para o lado certo
   e ainda assim sofrer no alto é um problema diferente de cair para o
   lado errado.                                                         */
let _penNossaLado = 'esq';
let _penNossaResult = 'defendeu';
function _penSetNossaLado(l) { _penNossaLado = l; renderPenaltis(); }
function _penSetNossaResult(r) { _penNossaResult = r; renderPenaltis(); }

function penAddNossa() {
  const gkId = document.getElementById('pen-nossa-gk')?.value || '';
  if (!gkId) { toast('Selecione a goleira.', 'error'); return; }
  if (_penPend.gx == null) { toast('Toque no gol para marcar onde a bola foi.', 'error'); return; }
  const gk = DB.goleiras.find(g => g.id === gkId);
  const rec = {
    id: uid(), type: 'nossa', gkId, goleira: gk ? gk.nome : '—',
    equipe: (document.getElementById('pen-nossa-equipe')?.value || '').trim(),
    batedor: (document.getElementById('pen-nossa-batedor')?.value || '').trim(),
    gx: _penPend.gx, gy: _penPend.gy,
    lado: _penNossaLado, resultado: _penNossaResult,
    obs: (document.getElementById('pen-nossa-obs')?.value || '').trim(),
    seasonId: (typeof _activeSeason === 'function' ? (_activeSeason() || {}).id : '') || '', ts: Date.now()
  };
  const list = DB.penaltis; list.push(rec); DB.savePenaltis(list);
  try { cloudSet('penaltis', rec); } catch (e) {}
  try { logAudit('Pênaltis', 'Cobrança sofrida por ' + rec.goleira); } catch (e) {}
  _penPend = { gx: null, gy: null };
  ['pen-nossa-batedor', 'pen-nossa-obs'].forEach(k => { _penForm[k] = ''; });
  renderPenaltis();
  toast('Cobrança registrada.', 'success');
}

function _penRenderNossa() {
  const all = DB.penaltis.filter(p => p.type === 'nossa');
  const gkOpts = DB.goleiras.map(g => `<option value="${g.id}">${_esc(g.nome)}</option>`).join('');
  const lBtn = (l, lbl) => `<button class="btn btn-sm ${_penNossaLado === l ? 'btn-primary' : 'btn-secondary'}" onclick="_penSetNossaLado('${l}')">${lbl}</button>`;
  const rBtn = (r, lbl) => `<button class="btn btn-sm ${_penNossaResult === r ? 'btn-primary' : 'btn-secondary'}" onclick="_penSetNossaResult('${r}')">${lbl}</button>`;

  const form = `<div class="card" style="margin-bottom:12px;">
    <div style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.6px;margin-bottom:10px;">+ Registrar cobrança sofrida</div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;">
      <select class="form-select" id="pen-nossa-gk" aria-label="Goleira">${gkOpts || '<option value="">— cadastre uma goleira —</option>'}</select>
      <input class="form-input" id="pen-nossa-equipe" placeholder="Equipe adversária" value="${_esc(_pf('pen-nossa-equipe'))}" oninput="_penForm['pen-nossa-equipe']=this.value">
    </div>
    <input class="form-input" id="pen-nossa-batedor" placeholder="Batedor (opcional)" style="margin-bottom:8px;" value="${_esc(_pf('pen-nossa-batedor'))}" oninput="_penForm['pen-nossa-batedor']=this.value">
    <div style="font-size:11px;color:var(--muted);margin-bottom:6px;">Toque no gol onde a bola foi:${
      _penPend.gx != null
        ? ` <b style="color:var(--primary-text);">${_penZona5Label(_penPend.gx, _penPend.gy)}</b>`
        : ''}</div>
    ${_penGoalSVG([], true)}
    <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:10px;">
      <span style="font-size:12px;color:var(--muted);">Ela caiu para:</span>
      ${lBtn('esq', '◀ Esquerda')}${lBtn('centro', 'Ficou no meio')}${lBtn('dir', 'Direita ▶')}
    </div>
    <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:8px;">
      <span style="font-size:12px;color:var(--muted);">Resultado:</span>
      ${rBtn('defendeu', '🧤 Defendeu')}${rBtn('gol', '⚽ Gol')}${rBtn('fora', '✖ Fora/trave')}
    </div>
    <input class="form-input" id="pen-nossa-obs" placeholder="Observação (opcional)" style="margin-top:8px;" value="${_esc(_pf('pen-nossa-obs'))}" oninput="_penForm['pen-nossa-obs']=this.value">
    <button class="btn btn-primary" style="width:100%;margin-top:10px;" onclick="penAddNossa()">Registrar</button>
  </div>`;

  if (!all.length) {
    return form + `<div class="card"><div class="empty-state"><p>Nenhuma cobrança sofrida registrada ainda.</p>
      <p style="font-size:12px;color:var(--muted);">Registre as cobranças que ela enfrentou para descobrir o padrão dela: para que lado cai, e por onde é vencida.</p></div></div>`;
  }

  // Um cartão por goleira.
  const porGk = {};
  all.forEach(p => { (porGk[p.gkId || p.goleira] = porGk[p.gkId || p.goleira] || []).push(p); });
  const cards = Object.keys(porGk).map(k => {
    const arr = porGk[k];
    const nome = arr[0].goleira;
    const def = arr.filter(p => p.resultado === 'defendeu').length;
    const fora = arr.filter(p => p.resultado === 'fora').length;
    const tot = arr.length;
    // Fora/trave não é defesa dela: separado do aproveitamento, porque
    // somá-lo inflaria o número com mérito do batedor.
    const comFinalizacao = tot - fora;
    const aprov = comFinalizacao ? Math.round(def / comFinalizacao * 100) : 0;
    const lados = { esq: 0, centro: 0, dir: 0 };
    arr.forEach(p => { if (lados[p.lado] != null) lados[p.lado]++; });
    const domLado = Object.keys(lados).sort((a, b) => lados[b] - lados[a])[0];
    const z5 = _penZonas5(arr.filter(p => p.resultado === 'gol'));
    const barra = (l, lbl) => {
      const pct = tot ? Math.round(lados[l] / tot * 100) : 0;
      return `<div style="margin-bottom:6px;"><div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:2px;"><span>${lbl}</span><span style="color:var(--muted);">${lados[l]} (${pct}%)</span></div>
        <div style="height:8px;background:var(--bg);border-radius:4px;overflow:hidden;"><div style="height:100%;width:${pct}%;background:${l === domLado ? 'var(--warning)' : 'var(--primary)'};"></div></div></div>`;
    };
    return `<div class="card" style="margin-bottom:12px;">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
        <span style="font-weight:800;font-size:15px;">🧤 ${_esc(nome)}</span>
        ${_penConfBadge(tot)}
        <span style="margin-left:auto;font-size:12px;color:var(--muted);">${def}/${comFinalizacao} defendidas${fora ? ` · ${fora} fora/trave` : ''}</span>
      </div>
      <div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-bottom:10px;">
        <div style="text-align:center;min-width:76px;">
          <div style="font-size:30px;font-weight:800;color:${aprov >= 30 ? 'var(--success)' : 'var(--text)'};">${aprov}%</div>
          <div style="font-size:10px;color:var(--muted);">APROVEITAMENTO</div>
        </div>
        <div style="flex:1;min-width:170px;">${barra('esq', 'Caiu à esquerda')}${barra('centro', 'Ficou no meio')}${barra('dir', 'Caiu à direita')}</div>
      </div>
      ${_penGoalSVG(arr, false)}
      <div style="font-size:12px;color:var(--muted);margin-top:8px;">
        ${z5.tot
          ? `Os gols entram mais em <b style="color:var(--error);">${z5.domRot}</b> (${z5.domN} de ${z5.tot}). ` +
            `Esse é o canto para treinar — é o mesmo nome que aparece no Heatmap e no Treino de Reação.`
          : 'Ainda sem gol sofrido registrado nestas cobranças.'}
      </div>
      <div style="margin-top:8px;">${arr.slice(-6).reverse().map(p =>
        `<div style="display:flex;gap:8px;font-size:12px;padding:4px 0;border-bottom:1px solid rgba(255,255,255,.05);">
          <span style="flex:1;">${_esc(p.batedor || p.equipe || '—')}</span>
          <span style="color:var(--muted);">${_penZona5Label(p.gx, p.gy)}</span>
          <span style="color:${p.resultado === 'defendeu' ? 'var(--success)' : p.resultado === 'gol' ? 'var(--error)' : 'var(--muted)'};">${p.resultado}</span>
          <button class="btn btn-ghost btn-sm" style="padding:0 6px;" onclick="penDel('${_escJs(p.id)}')" aria-label="Remover">×</button>
        </div>`).join('')}</div>
    </div>`;
  }).join('');
  return form + cards;
}

/* Prepara o formulário para mais uma cobrança de quem já está registrado.
   Copia equipe, número, pé e país do registro anterior — esses dados são
   da jogadora, não da cobrança, e não mudam entre uma e outra. O que fica
   em branco é o que de fato muda: a colocação, o resultado e a
   observação. */
function penNovaCobranca(equipe, jogador) {
  const ant = DB.penaltis.filter(p => p.type === 'batedor' && p.equipe === equipe && p.jogador === jogador)
    .sort((a, b) => (b.ts || 0) - (a.ts || 0))[0];
  if (!ant) { toast('Não encontrei essa jogadora.', 'error'); return; }
  _penForm['pen-bat-equipe']  = ant.equipe || '';
  _penForm['pen-bat-jogador'] = ant.jogador || '';
  _penForm['pen-bat-num']     = ant.numero || '';
  _penForm['pen-bat-pe']      = ant.pe || '';
  _penForm['pen-bat-pais']    = ant.pais || '';
  _penForm['pen-bat-obs']     = '';
  _penPend = { gx: null, gy: null };     // a colocação é o que muda
  _penBatResult = 'gol';
  _penTab = 'batedores';
  _penIgnorarCaptura = true;   // senão o render apaga o que acabei de preencher
  renderPenaltis();
  // Leva o técnico até o gol para marcar: sem isso o formulário preenchido
  // fica no topo da página e ele não vê que algo aconteceu.
  setTimeout(() => {
    const alvo = document.querySelector('#penaltis-content svg[onclick]');
    if (alvo) alvo.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, 60);
  toast('Formulário pronto para ' + jogador + '. Marque onde a bola foi.', 'info');
}

function penDel(id) {
  DB.savePenaltis(DB.penaltis.filter(p => p.id !== id));
  renderPenaltis();
}

// ── Foto do batedor (por equipe|jogador) ─────────────────────
let _penFotoTarget = { eq: '', jog: '' };
function _penFotoKey(eq, jog) { return (eq || '') + '|' + (jog || ''); }
function _penFoto(eq, jog) { const r = DB.pen_fotos.find(x => x.id === _penFotoKey(eq, jog)); return r ? r.foto : ''; }
function penFotoClick(eq, jog) { _penFotoTarget = { eq, jog }; const i = document.getElementById('pen-foto-input'); if (i) i.click(); }
function _penResize(file, cb) {
  const reader = new FileReader();
  reader.onload = e => {
    const img = new Image();
    img.onload = () => {
      const S = 200, c = document.createElement('canvas'); c.width = S; c.height = S;
      const ctx = c.getContext('2d');
      const scale = Math.max(S / img.width, S / img.height);
      const w = img.width * scale, h = img.height * scale;
      ctx.drawImage(img, (S - w) / 2, (S - h) / 2, w, h);
      cb(c.toDataURL('image/jpeg', 0.82));
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}
function penFotoUpload(input) {
  const f = input.files && input.files[0];
  if (!_fileGuard(f)) { input.value = ''; return; }
  // Abre o recortador (arrastar + zoom) para ajustar o enquadramento.
  const reader = new FileReader();
  reader.onload = e => { if (typeof openCropModal === 'function') openCropModal(e.target.result, 'penbat'); };
  reader.readAsDataURL(f);
  input.value = '';
}
function _penSaveFoto(dataUrl) {
  const list = DB.pen_fotos; const k = _penFotoKey(_penFotoTarget.eq, _penFotoTarget.jog);
  const rec = { id: k, foto: dataUrl, ts: Date.now() };
  const i = list.findIndex(x => x.id === k);
  if (i >= 0) list[i] = rec; else list.push(rec);
  DB.savePenfotos(list);
  try { cloudSet('pen_fotos', rec); } catch (e) {}
  renderPenaltis();
  toast('Foto ajustada.', 'success');
}

// Gera a "colinha" de pênaltis em PDF — um card por batedor (nº, pé, mapa de
// onde bate) + resumo da goleira adversária. Estilo ficha de goleiro.
function gerarFichaPenaltis() {
  if (!window.jspdf) { toast('Biblioteca PDF não carregada.', 'error'); return; }
  const { jsPDF } = window.jspdf;
  const equipe = _penEquipe;
  const bat = DB.penaltis.filter(p => p.type === 'batedor' && (!equipe || p.equipe === equipe));
  const gks = DB.penaltis.filter(p => p.type === 'goleira' && (!equipe || p.equipe === equipe));
  if (!bat.length && !gks.length) { toast('Sem dados para gerar a ficha. Registre batedores primeiro.', 'info'); return; }

  // Agrupa batedores por jogador
  const groups = {};
  bat.forEach(p => { const k = p.equipe + '|' + p.jogador; (groups[k] = groups[k] || []).push(p); });
  const jogadores = Object.keys(groups).map(k => {
    const arr = groups[k];
    const z = _penZones(arr);
    return { nome: arr[0].jogador, num: arr[0].numero, pe: arr[0].pe, pais: arr[0].pais, eq: arr[0].equipe, foto: _penFoto(arr[0].equipe, arr[0].jogador), placements: arr, dom: z.domCol, domRow: z.domRow, cols: z.cols, tot: z.tot };
  });

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const PW = 210, PH = 297, M = 10;
  const clube = (typeof _clubName === 'function') ? _clubName() : (localStorage.getItem('gkhub_club_name') || 'GK Hub');
  const escudo = (typeof _clubLogo === 'function') ? _clubLogo() : '';
  let page = 0;
  // Mesma abertura dos relatórios: régua de acento, clube na frente, tipo
  // do documento em maiúscula espaçada. A ficha vai para a quadra e os
  // relatórios para a mesa, mas saem do mesmo clube — e devem parecer.
  const _clbCfg = (() => { try { return JSON.parse(localStorage.getItem('gkhub_club_settings') || '{}'); } catch (e) { return {}; } })();
  const _acc = (typeof _rptAcento === 'function') ? _rptAcento(_clbCfg) : [22, 48, 98];
  const header = () => {
    page++;
    doc.setFillColor(_acc[0], _acc[1], _acc[2]); doc.rect(0, 0, PW, 2.2, 'F');
    if (escudo) { try { doc.addImage(escudo, 'JPEG', PW - M - 14, 8, 14, 14); } catch (e) {} }
    doc.setTextColor(26, 26, 28); doc.setFont('helvetica', 'bold'); doc.setFontSize(15);
    doc.text(String(clube).slice(0, 34), M, 16);
    doc.setTextColor(_acc[0], _acc[1], _acc[2]);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setCharSpace(0.7);
    doc.text('FICHA DE PÊNALTIS', M, 22.5);
    doc.setCharSpace(0);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(128, 132, 140);
    doc.text((equipe || 'Todas as equipes') + '  ·  ' + new Date().toLocaleDateString('pt-BR'), M, 27.5);
    doc.setDrawColor(214, 217, 223); doc.setLineWidth(0.25);
    doc.line(M, 30.5, PW - M, 30.5);
  };

  // Desenha um mini-gol com os pontos de colocação (0..1).
  // Desenha o gol (proporção 3:2, como no sistema): trave + postes + rede + zonas.
  const drawGoal = (gx0, gy0, gw, gh, placements, dom) => {
    // Realça a coluna dominante (fundo)
    if (dom && placements.length) {
      doc.setFillColor(239, 68, 68); doc.setGState && doc.setGState(new doc.GState({ opacity: 0.10 }));
      const zx = dom === 'esq' ? gx0 : dom === 'dir' ? gx0 + 2 * gw / 3 : gx0 + gw / 3;
      doc.rect(zx, gy0, gw / 3, gh, 'F');
      doc.setGState && doc.setGState(new doc.GState({ opacity: 1 }));
    }
    // Grade de zonas (linhas finas)
    doc.setLineWidth(0.15); doc.setDrawColor(205);
    doc.line(gx0 + gw / 3, gy0, gx0 + gw / 3, gy0 + gh);
    doc.line(gx0 + 2 * gw / 3, gy0, gx0 + 2 * gw / 3, gy0 + gh);
    doc.line(gx0, gy0 + gh / 3, gx0 + gw, gy0 + gh / 3);
    doc.line(gx0, gy0 + 2 * gh / 3, gx0 + gw, gy0 + 2 * gh / 3);
    // Trave + postes (grosso) e linha do chão
    doc.setDrawColor(70); doc.setLineWidth(1.1);
    doc.line(gx0, gy0, gx0 + gw, gy0);          // travessão
    doc.line(gx0, gy0, gx0, gy0 + gh);          // poste esq.
    doc.line(gx0 + gw, gy0, gx0 + gw, gy0 + gh);// poste dir.
    doc.setLineWidth(0.3); doc.setDrawColor(150);
    doc.line(gx0 - 1.5, gy0 + gh, gx0 + gw + 1.5, gy0 + gh); // chão
    // Colocações
    placements.forEach(p => {
      if (p.gx == null) return;
      const c = p.resultado === 'gol' ? [239, 68, 68] : p.resultado === 'defendido' ? [59, 130, 246] : [148, 163, 184];
      doc.setFillColor(c[0], c[1], c[2]);
      doc.circle(gx0 + p.gx * gw, gy0 + p.gy * gh, 1.4, 'F');
    });
  };

  const cardW = (PW - 2 * M - 6) / 2, cardH = 46;
  // 36, não 30: o cabeçalho novo termina na régua dos 30,5 mm.
  let col = 0, y = 36;
  header();
  const card = (j) => {
    if (y + cardH > PH - 12) { doc.addPage(); y = 36; col = 0; header(); }
    const x = M + col * (cardW + 6);
    doc.setDrawColor(180); doc.setLineWidth(0.4); doc.setFillColor(255);
    doc.roundedRect(x, y, cardW, cardH, 2, 2, 'S');
    // Badge número
    doc.setFillColor(20); doc.roundedRect(x + 3, y + 3, 12, 8, 1, 1, 'F');
    doc.setTextColor(255); doc.setFont(undefined, 'bold'); doc.setFontSize(11);
    doc.text(j.num ? String(j.num) : '–', x + 9, y + 8.8, { align: 'center' });
    // Foto (canto superior direito)
    if (j.foto) { try { doc.addImage(j.foto, 'JPEG', x + cardW - 16, y + 3, 13, 13); } catch (e) {} }
    // Nome
    doc.setTextColor(20); doc.setFontSize(11);
    doc.text(String(j.nome).toUpperCase().slice(0, j.foto ? 18 : 22), x + 17, y + 8.5);
    // Pé
    doc.setFont(undefined, 'normal'); doc.setFontSize(8); doc.setTextColor(90);
    doc.text((j.pe ? ('Pé: ' + (j.pe === 'E' ? 'Canhoto' : 'Destro')) : 'Pé: —') + (j.pais ? '  ·  ' + j.pais : ''), x + 17, y + 13.5);
    // Mini gol — proporção 3:2, centralizado
    const gH = 24, gW = gH * 1.5;
    drawGoal(x + (cardW - gW) / 2, y + 16, gW, gH, j.placements, j.dom);
    // Tendência (lado + altura) e confiança
    const sideTxt = j.dom === 'esq' ? 'ESQ' : j.dom === 'dir' ? 'DIR' : 'MEIO';
    const rowTxt = j.domRow === 'alto' ? 'ALTO' : j.domRow === 'rasteiro' ? 'RASTEIRO' : 'MEIA ALT.';
    doc.setFontSize(8); doc.setTextColor(20); doc.setFont(undefined, 'bold');
    doc.text(j.tot ? ('Cai: ' + sideTxt + ' ' + rowTxt + '  (' + j.cols[j.dom] + '/' + j.tot + ')') : 'Sem dados', x + 3, y + cardH - 2.5);
    if (j.tot) {
      const cf = _penConf(j.tot); const rgb = cf.color === '#34D399' ? [16,150,90] : cf.color === '#F59E0B' ? [180,120,10] : [130,140,150];
      doc.setFont(undefined, 'normal'); doc.setFontSize(6.5); doc.setTextColor(rgb[0], rgb[1], rgb[2]);
      doc.text(cf.label, x + cardW - 3, y + cardH - 2.5, { align: 'right' });
    }
    col++; if (col >= 2) { col = 0; y += cardH + 4; }
  };
  jogadores.forEach(card);

  // Goleira adversária
  if (gks.length) {
    if (col !== 0) { col = 0; y += cardH + 4; }
    if (y + 34 > PH - 12) { doc.addPage(); y = 30; header(); }
    const gg = {};
    gks.forEach(p => { const k = p.equipe + '|' + p.goleira; (gg[k] = gg[k] || []).push(p); });
    Object.keys(gg).forEach(k => {
      const arr = gg[k]; const lados = { esq: 0, centro: 0, dir: 0 };
      arr.forEach(p => { if (lados[p.lado] != null) lados[p.lado]++; });
      const tot = arr.length; const dom = Object.keys(lados).sort((a, b) => lados[b] - lados[a])[0];
      const oposto = dom === 'esq' ? 'DIREITA' : dom === 'dir' ? 'ESQUERDA' : 'NOS CANTOS';
      if (y + 26 > PH - 12) { doc.addPage(); y = 30; header(); }
      doc.setFillColor(16, 185, 129); doc.setGState && doc.setGState(new doc.GState({ opacity: 0.08 }));
      doc.roundedRect(M, y, PW - 2 * M, 22, 2, 2, 'F');
      doc.setGState && doc.setGState(new doc.GState({ opacity: 1 }));
      doc.setDrawColor(16, 185, 129); doc.roundedRect(M, y, PW - 2 * M, 22, 2, 2, 'S');
      doc.setTextColor(20); doc.setFont(undefined, 'bold'); doc.setFontSize(11);
      doc.text('GOLEIRA: ' + String(arr[0].goleira).toUpperCase(), M + 4, y + 7);
      doc.setFont(undefined, 'normal'); doc.setFontSize(9); doc.setTextColor(60);
      const pct = l => tot ? Math.round(lados[l] / tot * 100) : 0;
      doc.text(`Esq ${pct('esq')}%  ·  Meio ${pct('centro')}%  ·  Dir ${pct('dir')}%   (${tot} cobranças)`, M + 4, y + 13);
      doc.setFont(undefined, 'bold'); doc.setTextColor(16, 120, 90);
      doc.text('BATER: ' + oposto, M + 4, y + 19);
      y += 26;
    });
  }

  // Legenda no rodapé
  doc.setFontSize(8); doc.setTextColor(120);
  doc.text('Vermelho = gol  ·  Azul = defendido  ·  Cinza = fora.  Visão de frente para o gol.', M, PH - 6);

  doc.save('ficha_penaltis_' + (equipe || 'geral').replace(/\s+/g, '_') + '.pdf');
  try { logAudit('Pênaltis', 'Gerou ficha PDF (' + (equipe || 'geral') + ')'); } catch (e) {}
}

function renderPenaltis() {
  const el = document.getElementById('penaltis-content');
  if (!el) return;
  _penCaptureForm();   // preserva o que já foi digitado antes de redesenhar
  const equipes = _penEquipes();
  const eqOpts = '<option value="">Todas as equipes</option>' + equipes.map(e => `<option value="${_esc(e)}" ${e === _penEquipe ? 'selected' : ''}>${_esc(e)}</option>`).join('');
  const tabBtn = (t, lbl) => `<button class="btn btn-sm ${_penTab === t ? 'btn-primary' : 'btn-secondary'}" onclick="penTab('${t}')">${lbl}</button>`;

  let body = '';
  if (_penTab === 'batedores') body = _penRenderBatedores();
  else if (_penTab === 'nossa') body = _penRenderNossa();
  else body = _penRenderGoleira();

  el.innerHTML = `
    <div class="card" style="margin-bottom:16px;">
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
        <span class="card-title" style="flex-shrink:0;">🥅 Pênaltis</span>
        <select class="form-select" aria-label="Equipe adversária" style="min-width:160px;margin-left:auto;" onchange="_penSetEquipe(this.value)">${eqOpts}</select>
        <button class="btn btn-secondary btn-sm" onclick="gerarFichaPenaltis()"><svg class=ic><use href=#i-printer></use></svg> Ficha (PDF)</button>
      </div>
      <div style="font-size:12px;color:var(--muted);margin-top:8px;">Prepare a disputa dos dois lados: como os adversários batem, como a goleira deles cai — e como a sua se comporta. Visão de frente para o gol.</div>
      <div style="display:flex;gap:6px;margin-top:12px;flex-wrap:wrap;">${tabBtn('batedores', '👟 Batedores')}${tabBtn('goleira', '🧤 Goleira adversária')}${tabBtn('nossa', '🛡️ A nossa goleira')}</div>
    </div>
    ${body}`;
}

function _penRenderBatedores() {
  const all = DB.penaltis.filter(p => p.type === 'batedor' && (!_penEquipe || p.equipe === _penEquipe));
  const rBtn = (r, lbl) => `<button class="btn btn-sm ${_penBatResult === r ? 'btn-primary' : 'btn-secondary'}" onclick="_penSetBatResult('${r}')">${lbl}</button>`;
  // Agrupa por jogador (+equipe)
  const groups = {};
  all.forEach(p => { const k = p.equipe + '|' + p.jogador; (groups[k] = groups[k] || []).push(p); });
  const cards = Object.keys(groups).map(k => {
    const arr = groups[k];
    const nome = arr[0].jogador, eq = arr[0].equipe, num = arr[0].numero, pe = arr[0].pe, pais = arr[0].pais;
    const z = _penZones(arr);
    const tot = z.tot;
    const domN = z.cols[z.domCol];
    const gols = arr.filter(p => p.resultado === 'gol').length;
    const rec = tot
      ? `Nossa goleira deve cair à <b>${_penColLabel(z.domCol)}</b> — a bola costuma vir <b>${_penRowLabel(z.domRow)}</b> (${domN}/${tot} à ${_penColLabel(z.domCol)}).`
      : '';
    const foto = _penFoto(eq, nome);
    const avatar = `<div onclick="penFotoClick('${_esc(eq)}','${_esc(nome)}')" title="Adicionar/alterar foto" style="width:44px;height:44px;border-radius:8px;overflow:hidden;flex-shrink:0;cursor:pointer;background:var(--bg);border:1px solid var(--border);display:flex;align-items:center;justify-content:center;font-size:18px;">${foto ? `<img src="${_imgSrc(foto)}" style="width:100%;height:100%;object-fit:cover;">` : '<svg class=ic><use href=#i-camera></use></svg>'}</div>`;
    return `<div class="card" style="margin-bottom:12px;">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px;">
        ${avatar}
        <div style="flex:1;min-width:120px;">
          <div style="font-weight:800;font-size:15px;">${pais ? _penFlag(pais) + ' ' : ''}${num ? '#' + _esc(num) + ' ' : ''}${_esc(nome)}</div>
          <div style="font-size:11px;color:var(--muted);">${_esc(eq)}${pe ? ' · pé ' + (pe === 'E' ? 'esquerdo' : 'direito') : ''}${pais ? ' · ' + _esc(pais) : ''}</div>
        </div>
        <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;">
          <span style="font-size:11px;color:var(--muted);">${arr.length} cobrança(s) · ${gols} gol(s)</span>
          ${_penConfBadge(tot)}
        </div>
      </div>
      <!-- Mais cobranças da MESMA jogadora é o caso comum: a leitura dela
           só fica confiável com repetição, e o selo de confiança acima diz
           isso na cara. Obrigar a redigitar equipe, número, pé e país a
           cada cobrança é o que faz o técnico parar de registrar. -->
      <button class="btn btn-secondary btn-sm" style="width:100%;margin-bottom:8px;"
        onclick="penNovaCobranca('${_escJs(eq)}','${_escJs(nome)}')">
        + Nova cobrança de ${_esc(nome.split(' ')[0])}</button>
      <div style="max-width:280px;margin:0 auto 8px;">${_penGoalSVG(arr, false)}</div>
      ${rec ? `<div style="font-size:12px;background:rgba(59,130,246,.08);border:1px solid rgba(59,130,246,.25);border-radius:8px;padding:8px 10px;"><svg class=ic><use href=#i-target></use></svg> ${rec}</div>` : ''}
      ${arr.some(p => p.obs) ? `<div style="font-size:11px;color:var(--muted);margin-top:6px;">${arr.filter(p => p.obs).map(p => '• ' + _esc(p.obs)).join('<br>')}</div>` : ''}
      <div style="margin-top:8px;display:flex;flex-wrap:wrap;gap:4px;">${arr.map(p => `<button class="btn btn-ghost btn-sm" onclick="penDel('${p.id}')" style="font-size:10px;color:var(--error);padding:2px 6px;">× ${_penColLabel(_penCol(p.gx))} ${_penRow(p.gy)}</button>`).join('')}</div>
    </div>`;
  }).join('');

  return `
    <div class="card" style="margin-bottom:16px;">
      <div style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.6px;margin-bottom:10px;">+ Registrar cobrança</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;">
        <input id="pen-bat-equipe" class="form-input" placeholder="Equipe adversária" value="${_esc(_pf('pen-bat-equipe', _penEquipe))}" oninput="_penForm['pen-bat-equipe']=this.value">
        <input id="pen-bat-jogador" class="form-input" placeholder="Batedor (nome)" value="${_esc(_pf('pen-bat-jogador'))}" oninput="_penForm['pen-bat-jogador']=this.value">
        <input id="pen-bat-num" class="form-input" placeholder="Nº (opcional)" value="${_esc(_pf('pen-bat-num'))}" oninput="_penForm['pen-bat-num']=this.value">
        <select id="pen-bat-pe" class="form-select" aria-label="Pé dominante do batedor" onchange="_penForm['pen-bat-pe']=this.value"><option value="">Pé —</option><option value="D" ${_pf('pen-bat-pe')==='D'?'selected':''}>Destro</option><option value="E" ${_pf('pen-bat-pe')==='E'?'selected':''}>Canhoto</option></select>
        <select id="pen-bat-pais" class="form-select" aria-label="País do batedor" style="grid-column:1/-1;" onchange="_penForm['pen-bat-pais']=this.value"><option value="">País —</option>${Object.keys(_PEN_PAISES).map(pz => `<option value="${pz}" ${_pf('pen-bat-pais')===pz?'selected':''}>${_PEN_PAISES[pz]} ${pz}</option>`).join('')}</select>
      </div>
      <div style="font-size:11px;color:var(--muted);margin-bottom:6px;">Toque no gol onde ele costuma bater:${
        _penPend.gx != null
          ? ` <b style="color:var(--primary-text);">${_penZona5Label(_penPend.gx, _penPend.gy)}</b>` +
            `<span style="opacity:.7;"> · ${_penRowLabel(_penRow(_penPend.gy))} ${_penColLabel(_penCol(_penPend.gx))}</span>`
          : ''}</div>
      <div style="max-width:460px;margin:0 auto 8px;">${_penGoalSVG([], true)}</div>
      <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-bottom:8px;">
        <span style="font-size:11px;color:var(--muted);">Resultado:</span>
        ${rBtn('gol', '⚽ Gol')}${rBtn('defendido', '🧤 Defendido')}${rBtn('fora', '❌ Fora')}
      </div>
      <input id="pen-bat-obs" class="form-input" placeholder="Observação (ex.: espera a goleira cair)" style="margin-bottom:10px;" value="${_esc(_pf('pen-bat-obs'))}" oninput="_penForm['pen-bat-obs']=this.value">
      <button class="btn btn-primary" style="width:100%;" onclick="penAddBatedor()">+ Adicionar cobrança</button>
      <div style="font-size:11px;color:var(--muted);margin-top:8px;">🔴 Gol · 🔵 Defendido · ⚪ Fora</div>
    </div>
    ${cards || '<div class="card" style="color:var(--muted);font-size:13px;text-align:center;">Nenhum batedor registrado ainda.</div>'}`;
}

function _penRenderGoleira() {
  const all = DB.penaltis.filter(p => p.type === 'goleira' && (!_penEquipe || p.equipe === _penEquipe));
  const lBtn = (l, lbl) => `<button class="btn btn-sm ${_penGkLado === l ? 'btn-primary' : 'btn-secondary'}" onclick="_penSetGkLado('${l}')">${lbl}</button>`;
  const rBtn = (r, lbl) => `<button class="btn btn-sm ${_penGkResult === r ? 'btn-primary' : 'btn-secondary'}" onclick="_penSetGkResult('${r}')">${lbl}</button>`;
  const groups = {};
  all.forEach(p => { const k = p.equipe + '|' + p.goleira; (groups[k] = groups[k] || []).push(p); });
  const cards = Object.keys(groups).map(k => {
    const arr = groups[k];
    const nome = arr[0].goleira, eq = arr[0].equipe;
    const lados = { esq: 0, centro: 0, dir: 0 };
    arr.forEach(p => { if (lados[p.lado] != null) lados[p.lado]++; });
    const tot = arr.length;
    const dom = Object.keys(lados).sort((a, b) => lados[b] - lados[a])[0];
    const pct = l => tot ? Math.round(lados[l] / tot * 100) : 0;
    const defendeu = arr.filter(p => p.resultado === 'defendeu').length;
    const oposto = dom === 'esq' ? 'direita' : dom === 'dir' ? 'esquerda' : 'nos cantos (ela fica no meio)';
    const bar = (l, lbl) => `<div style="margin-bottom:6px;"><div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:2px;"><span>${lbl}</span><span style="color:var(--muted);">${lados[l]} (${pct(l)}%)</span></div><div style="height:8px;background:var(--bg);border-radius:4px;overflow:hidden;"><div style="height:100%;width:${pct(l)}%;background:${l === dom ? '#EF4444' : 'var(--primary)'};"></div></div></div>`;
    return `<div class="card" style="margin-bottom:12px;">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
        <span style="font-weight:800;font-size:15px;">🧤 ${_esc(nome)}</span>
        <span style="font-size:11px;color:var(--muted);">${_esc(eq)}</span>
        <span style="font-size:11px;color:var(--muted);margin-left:auto;">${tot} cobrança(s) · ${defendeu} defesa(s)</span>
        ${_penConfBadge(tot)}
      </div>
      ${bar('esq', '↙ Cai para a esquerda')}${bar('centro', '⬆ Fica no meio')}${bar('dir', '↘ Cai para a direita')}
      ${tot ? `<div style="font-size:12px;background:rgba(16,185,129,.08);border:1px solid rgba(16,185,129,.25);border-radius:8px;padding:8px 10px;margin-top:8px;"><svg class=ic><use href=#i-target></use></svg> Ela tende a ${dom === 'centro' ? 'ficar no meio' : 'cair para a ' + _penColLabel(dom)}. <b>Recomendação:</b> bater ${dom === 'centro' ? 'nos cantos' : 'à ' + oposto}.</div>` : ''}
      ${arr.some(p => p.obs) ? `<div style="font-size:11px;color:var(--muted);margin-top:6px;">${arr.filter(p => p.obs).map(p => '• ' + _esc(p.obs)).join('<br>')}</div>` : ''}
      <div style="margin-top:8px;display:flex;flex-wrap:wrap;gap:4px;">${arr.map(p => `<button class="btn btn-ghost btn-sm" onclick="penDel('${p.id}')" style="font-size:10px;color:var(--error);padding:2px 6px;">× ${p.lado === 'esq' ? 'esq' : p.lado === 'dir' ? 'dir' : 'meio'}${p.resultado === 'defendeu' ? ' 🧤' : ''}</button>`).join('')}</div>
    </div>`;
  }).join('');

  return `
    <div class="card" style="margin-bottom:16px;">
      <div style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.6px;margin-bottom:10px;">+ Registrar observação da goleira</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;">
        <input id="pen-gk-equipe" class="form-input" placeholder="Equipe adversária" value="${_esc(_pf('pen-gk-equipe', _penEquipe))}" oninput="_penForm['pen-gk-equipe']=this.value">
        <input id="pen-gk-nome" class="form-input" placeholder="Goleira adversária (nome)" value="${_esc(_pf('pen-gk-nome'))}" oninput="_penForm['pen-gk-nome']=this.value">
      </div>
      <div style="font-size:11px;color:var(--muted);margin-bottom:6px;">Para que lado ela caiu?</div>
      <div style="display:flex;gap:6px;margin-bottom:8px;flex-wrap:wrap;">${lBtn('esq', '↙ Esquerda')}${lBtn('centro', '⬆ Meio')}${lBtn('dir', '↘ Direita')}</div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px;">
        <select id="pen-gk-momento" class="form-select" style="flex:1;min-width:140px;" onchange="_penForm['pen-gk-momento']=this.value"><option value="">Momento —</option><option value="antecipa" ${_pf('pen-gk-momento')==='antecipa'?'selected':''}>Antecipa (cai antes)</option><option value="espera" ${_pf('pen-gk-momento')==='espera'?'selected':''}>Espera a batida</option></select>
        <div style="display:flex;gap:6px;">${rBtn('defendeu', '🧤 Defendeu')}${rBtn('gol', '<svg class=ic><use href=#i-soccer-ball></use></svg> Levou gol')}</div>
      </div>
      <input id="pen-gk-obs" class="form-input" placeholder="Observação (ex.: sai muito cedo)" style="margin-bottom:10px;" value="${_esc(_pf('pen-gk-obs'))}" oninput="_penForm['pen-gk-obs']=this.value">
      <button class="btn btn-primary" style="width:100%;" onclick="penAddGoleira()">+ Adicionar observação</button>
    </div>
    ${cards || '<div class="card" style="color:var(--muted);font-size:13px;text-align:center;">Nenhuma goleira adversária registrada ainda.</div>'}`;
}

// ── PDF canvas helpers ───────────────────────────────────────
// Gráficos do PDF: o canvas é desenhado em coordenadas lógicas mas
// rasterizado em 3x, senão 260px a 90mm dão ~73 DPI (borra na impressão).
// Com 3x vai a ~220 DPI, que é padrão de impressão.
const _PDF_CHART_SCALE = 3;

// Tendência por categoria (ex.: nota por partida). Diferente de
// _pdfLineChart, que é por tempo decorrido dentro de um jogo.
function _pdfTrendChart(points, opts) {
  if (!points || points.length < 2) return null;
  const o = opts || {};
  const col = o.color || '#3B82F6';
  const W = 540, H = 170, pad = { t: 20, r: 38, b: 34, l: 42 };
  const cW = W - pad.l - pad.r, cH = H - pad.t - pad.b;
  const S = _PDF_CHART_SCALE;
  const cv = document.createElement('canvas'); cv.width = W * S; cv.height = H * S;
  const c = cv.getContext('2d'); c.scale(S, S);
  c.fillStyle = _PDF_CV.papel; c.fillRect(0, 0, W, H);

  const vals = points.map(p => +p.value || 0);
  let min = o.min != null ? o.min : Math.min(...vals);
  let max = o.max != null ? o.max : Math.max(...vals);
  if (max === min) { max = min + 1; min = Math.max(0, min - 1); }
  const pad2 = (max - min) * 0.15; min = Math.max(o.floor != null ? o.floor : -Infinity, min - pad2); max = max + pad2;
  const rng = max - min || 1;
  const tx = i => pad.l + (points.length === 1 ? cW / 2 : (i / (points.length - 1)) * cW);
  const ty = v => pad.t + cH - ((v - min) / rng) * cH;

  // grade + eixo Y
  for (let i = 0; i <= 4; i++) {
    const v = min + rng * i / 4, gy = ty(v);
    c.strokeStyle = _PDF_CV.grade; c.lineWidth = 0.8;
    c.beginPath(); c.moveTo(pad.l, gy); c.lineTo(W - pad.r, gy); c.stroke();
    c.fillStyle = _PDF_CV.fraco; c.font = '11px Arial'; c.textAlign = 'right'; c.textBaseline = 'middle';
    c.fillText(v.toFixed(o.decimals != null ? o.decimals : 1), pad.l - 5, gy);
  }
  // área
  const g = c.createLinearGradient(0, pad.t, 0, pad.t + cH);
  g.addColorStop(0, col + '55'); g.addColorStop(1, col + '05');
  c.beginPath(); c.moveTo(tx(0), ty(vals[0]));
  vals.forEach((v, i) => c.lineTo(tx(i), ty(v)));
  c.lineTo(tx(vals.length - 1), pad.t + cH); c.lineTo(tx(0), pad.t + cH);
  c.closePath(); c.fillStyle = g; c.fill();
  // linha
  c.beginPath(); vals.forEach((v, i) => i ? c.lineTo(tx(i), ty(v)) : c.moveTo(tx(i), ty(v)));
  c.strokeStyle = col; c.lineWidth = 2.4; c.lineJoin = 'round'; c.stroke();
  // pontos + rótulos do eixo X
  const maxI = vals.indexOf(Math.max(...vals)), minI = vals.indexOf(Math.min(...vals));
  points.forEach((p, i) => {
    const x = tx(i), y = ty(vals[i]);
    c.beginPath(); c.arc(x, y, i === maxI ? 4.5 : i === minI ? 4.5 : 3, 0, Math.PI * 2);
    c.fillStyle = i === maxI ? '#146E4A' : i === minI ? '#A82026' : col; c.fill();
    c.strokeStyle = _PDF_CV.papel; c.lineWidth = 1.5; c.stroke();
    c.fillStyle = _PDF_CV.fraco; c.font = '10px Arial'; c.textAlign = 'center'; c.textBaseline = 'top';
    c.fillText(String(p.label || '').slice(0, 9), Math.max(30, Math.min(W - 30, x)), H - 20);
    if (i === maxI || i === minI) {
      c.fillStyle = i === maxI ? '#146E4A' : '#A82026'; c.font = 'bold 11px Arial'; c.textBaseline = 'bottom';
      c.fillText(vals[i].toFixed(o.decimals != null ? o.decimals : 1), x, y - 7);
    }
  });
  return cv;
}

// Rosca genérica com legenda — para distribuições categóricas
// (resultados, tipos de gol). _pdfDonut é fixo em certo/errado.
function _pdfPie(segments, centerLabel, centerSub) {
  const segs = (segments || []).filter(s => (+s.value || 0) > 0);
  const W = 260, H = 130, cx = 66, cy = 65, r = 50;
  const S = _PDF_CHART_SCALE;
  const cv = document.createElement('canvas'); cv.width = W * S; cv.height = H * S;
  const c = cv.getContext('2d'); c.scale(S, S);
  c.fillStyle = _PDF_CV.papel; c.fillRect(0, 0, W, H);
  const total = segs.reduce((a2, s) => a2 + (+s.value || 0), 0);
  if (total > 0) {
    let ang = -Math.PI / 2;
    segs.forEach(s => {
      const sw = ((+s.value || 0) / total) * Math.PI * 2;
      c.beginPath(); c.moveTo(cx, cy); c.arc(cx, cy, r, ang, ang + sw); c.closePath();
      c.fillStyle = s.color; c.fill();
      c.strokeStyle = _PDF_CV.papel; c.lineWidth = 1.5; c.stroke();
      ang += sw;
    });
  } else {
    c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fillStyle = _PDF_CV.grade; c.fill();
  }
  c.beginPath(); c.arc(cx, cy, r * 0.64, 0, Math.PI * 2); c.fillStyle = _PDF_CV.papel; c.fill();
  c.fillStyle = _PDF_CV.tinta; c.font = 'bold 19px Arial'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText(String(centerLabel == null ? total : centerLabel), cx, cy - 4);
  if (centerSub) { c.fillStyle = _PDF_CV.fraco; c.font = '7.5px Arial'; c.fillText(centerSub, cx, cy + 13); }
  // legenda
  const lx = 132;
  segs.slice(0, 4).forEach((s, i) => {
    const ly = 24 + i * 24;
    c.fillStyle = s.color; c.beginPath(); c.arc(lx, ly + 4, 5, 0, Math.PI * 2); c.fill();
    c.fillStyle = _PDF_CV.fraco; c.font = '10px Arial'; c.textAlign = 'left'; c.textBaseline = 'middle';
    c.fillText(String(s.label).slice(0, 14), lx + 11, ly + 1);
    c.fillStyle = _PDF_CV.tinta; c.font = 'bold 12px Arial';
    c.fillText(String(s.value) + (total ? '  (' + Math.round(s.value / total * 100) + '%)' : ''), lx + 11, ly + 13);
  });
  return cv;
}
function _pdfLineChart(history) {
  if (!history||history.length<2) return null;
  const W=540,H=140,pad={t:22,r:16,b:28,l:44};
  const cW=W-pad.l-pad.r, cH=H-pad.t-pad.b;
  const S=_PDF_CHART_SCALE;
  const cv=document.createElement('canvas'); cv.width=W*S; cv.height=H*S;
  const c=cv.getContext('2d'); c.scale(S,S);
  c.fillStyle=_PDF_CV.papel; c.fillRect(0,0,W,H);
  const notaVals=history.map(p=>p.nota);
  const minN=Math.max(0,Math.min(...notaVals)-0.5), maxN=Math.min(10,Math.max(...notaVals)+0.5);
  const rng=maxN-minN||1, maxSec=history[history.length-1].sec||1;
  const tx=s=>pad.l+(s/maxSec)*cW, ty=n=>pad.t+cH-((n-minN)/rng)*cH;
  // Grid
  for(let i=0;i<=4;i++){
    const n=minN+rng*i/4, gy=ty(n);
    c.strokeStyle=_PDF_CV.grade; c.lineWidth=0.8;
    c.beginPath();c.moveTo(pad.l,gy);c.lineTo(W-pad.r,gy);c.stroke();
    c.fillStyle=_PDF_CV.fraco;c.font='11px Arial';c.textAlign='right';
    c.fillText(n.toFixed(1),pad.l-4,gy+4);
  }
  for(let i=0;i<=6;i++){
    const sec=maxSec*i/6, lx=tx(sec);
    c.strokeStyle='#EFF1F4';c.lineWidth=0.5;
    c.beginPath();c.moveTo(lx,pad.t);c.lineTo(lx,pad.t+cH);c.stroke();
    const m=Math.floor(sec/60),s=Math.floor(sec%60);
    c.fillStyle=_PDF_CV.fraco;c.font='10px Arial';c.textAlign='center';
    c.fillText(`${m}:${String(s).padStart(2,'0')}`,lx,H-3);
  }
  // Area fill
  const g=c.createLinearGradient(0,pad.t,0,pad.t+cH);
  g.addColorStop(0,'rgba(29,79,215,.22)');g.addColorStop(1,'rgba(29,79,215,.02)');
  c.beginPath();c.moveTo(tx(history[0].sec),ty(history[0].nota));
  history.forEach(p=>c.lineTo(tx(p.sec),ty(p.nota)));
  c.lineTo(tx(history[history.length-1].sec),pad.t+cH);c.lineTo(tx(history[0].sec),pad.t+cH);
  c.closePath();c.fillStyle=g;c.fill();
  // Line
  c.beginPath();history.forEach((p,i)=>i===0?c.moveTo(tx(p.sec),ty(p.nota)):c.lineTo(tx(p.sec),ty(p.nota)));
  c.strokeStyle='#1D4FD7';c.lineWidth=2.5;c.lineJoin='round';c.stroke();
  // Best / worst markers
  const maxP=history.reduce((a,b)=>b.nota>a.nota?b:a);
  const minP=history.reduce((a,b)=>b.nota<a.nota?b:a);
  [[maxP,'#146E4A',true],[minP,'#A82026',false]].forEach(([p,col,isMax])=>{
    c.beginPath();c.arc(tx(p.sec),ty(p.nota),5,0,Math.PI*2);c.fillStyle=col;c.fill();
    c.fillStyle=col;c.font='bold 11px Arial';c.textAlign='center';
    c.fillText(`${isMax?'▲':'▼'} ${p.nota.toFixed(1)}`,tx(p.sec),ty(p.nota)+(isMax?-9:17));
  });
  return cv;
}

/* Gráficos do PDF em PAPEL, não em tela.
   Eles nasceram com fundo #0F172A, do tempo em que o relatório inteiro
   era escuro. Depois o documento virou papel branco com tinta quase
   preta e os gráficos ficaram para trás: cada página saía com um
   retângulo preto no meio, que além de feio gasta tinta e some no
   fotocópia. Aqui eles passam a usar a mesma paleta do texto. */
const _PDF_CV = { papel:'#FFFFFF', grade:'#E2E5EB', tinta:'#1A1A1C', fraco:'#6C7078' };

function _pdfBarChart(labels,values,colors) {
  const W=260,H=130,pad={t:14,r:8,b:24,l:8};
  const cW=W-pad.l-pad.r,cH=H-pad.t-pad.b;
  const S=_PDF_CHART_SCALE;
  const cv=document.createElement('canvas'); cv.width=W*S; cv.height=H*S;
  const c=cv.getContext('2d'); c.scale(S,S);
  c.fillStyle=_PDF_CV.papel;c.fillRect(0,0,W,H);
  const maxV=Math.max(...values,1);
  const bw=cW/values.length;
  for(let i=0;i<=3;i++){
    const gy=pad.t+cH-cH*i/3;
    c.strokeStyle=_PDF_CV.grade;c.lineWidth=0.5;
    c.beginPath();c.moveTo(pad.l,gy);c.lineTo(W-pad.r,gy);c.stroke();
  }
  values.forEach((v,i)=>{
    const bh=(v/maxV)*cH, bx=pad.l+i*bw+bw*.15, bW2=bw*.7, by=pad.t+cH-bh;
    c.fillStyle=colors[i]||'#1D4FD7';
    c.fillRect(bx,by,bW2,bh);
    // Decimal com vírgula: o documento é em português, e "8.3" num
    // relatório que diz "8,3" na tabela ao lado parece outro número.
    if(v>0){c.fillStyle=_PDF_CV.tinta;c.font='bold 10px Arial';c.textAlign='center';
            c.fillText(String(v).replace('.', ','),bx+bW2/2,by-3);}
    c.fillStyle=_PDF_CV.fraco;c.font='8px Arial';c.textAlign='center';c.fillText(labels[i],bx+bW2/2,H-4);
  });
  return cv;
}

function _pdfDonut(distC,distE,taxaDist) {
  // Wide canvas (same aspect as bar chart 260×130) so it displays without distortion
  const W=260,H=130,cx=75,cy=65,r=52;
  const S=_PDF_CHART_SCALE;
  const cv=document.createElement('canvas'); cv.width=W*S; cv.height=H*S;
  const c=cv.getContext('2d'); c.scale(S,S);
  c.fillStyle=_PDF_CV.papel;c.fillRect(0,0,W,H);
  const total=distC+distE;
  // Verde e vermelho de impressão (os mesmos de _RPT): no papel, o
  // #34D399 de tela some e o #EF4444 esmaece.
  const VERDE='#146E4A', VERM='#A82026';
  if(total>0){
    const slices=[[distC,VERDE],[distE,VERM]];
    let ang=-Math.PI/2;
    slices.forEach(function(sl){
      const sw=(sl[0]/total)*Math.PI*2;
      c.beginPath();c.moveTo(cx,cy);c.arc(cx,cy,r,ang,ang+sw);c.closePath();
      c.fillStyle=sl[1];c.fill();ang+=sw;
    });
  } else {
    c.beginPath();c.arc(cx,cy,r,0,Math.PI*2);c.fillStyle=_PDF_CV.grade;c.fill();
  }
  c.beginPath();c.arc(cx,cy,r*.56,0,Math.PI*2);c.fillStyle=_PDF_CV.papel;c.fill();
  c.fillStyle=_PDF_CV.tinta;c.font='bold 18px Arial';c.textAlign='center';c.textBaseline='middle';
  c.fillText(taxaDist!==null?(taxaDist*100).toFixed(0)+'%':'—',cx,cy-5);
  c.fillStyle=_PDF_CV.fraco;c.font='10px Arial';c.fillText('precisão',cx,cy+13);
  // Legenda à direita. O número ao lado do rótulo é o denominador da
  // porcentagem no meio da rosca — sem ele, "90%" não se lê.
  [['Certas',distC,VERDE],['Erradas',distE,VERM]].forEach(([l,v,col],i)=>{
    const ly=28+i*38;
    c.fillStyle=col;c.beginPath();c.arc(162,ly+5,6,0,Math.PI*2);c.fill();
    c.fillStyle=_PDF_CV.fraco;c.font='11px Arial';c.textAlign='left';c.fillText(l,174,ly+9);
    c.fillStyle=_PDF_CV.tinta;c.font='bold 20px Arial';c.fillText(String(v),174,ly+30);
  });
  return cv;
}

function _pdfHeatmap(data,totalDef,totalGol) {
  const W=256,H=148,ox=10,oy=18,fw=172,fh=108;
  const S=_PDF_CHART_SCALE;
  const cv=document.createElement('canvas'); cv.width=W*S; cv.height=H*S;
  const c=cv.getContext('2d'); c.scale(S,S);
  c.fillStyle=_PDF_CV.papel;c.fillRect(0,0,W,H);
  // Fundo do campo
  c.fillStyle='#F7F8FA';c.fillRect(ox,oy,fw,fh);
  const cw=fw/3,ch=fh/3;
  const flat=data.flat(),maxV=Math.max(...flat,1);
  data.forEach((row,ri)=>row.forEach((v,ci)=>{
    const bx=ox+ci*cw,by=oy+ri*ch,int2=v/maxV;
    // No papel a escala vai do claro ao vermelho escuro: em fundo branco
    // o azul-para-vermelho de tela não se lê como intensidade.
    c.fillStyle=`rgba(168,32,38,${.06+int2*.72})`;
    c.fillRect(bx+1,by+1,cw-2,ch-2);
    if(v>0){
      // Tinta clara sobre célula forte, escura sobre célula fraca.
      c.fillStyle = int2 > 0.55 ? '#FFFFFF' : _PDF_CV.tinta;
      c.font=`bold ${v>9?14:18}px Arial`;c.textAlign='center';c.textBaseline='middle';
      c.fillText(v,bx+cw/2,by+ch/2);
    }
  }));
  // Grade
  c.strokeStyle=_PDF_CV.grade;c.lineWidth=0.8;
  for(let i=1;i<3;i++){
    c.beginPath();c.moveTo(ox+i*cw,oy);c.lineTo(ox+i*cw,oy+fh);c.stroke();
    c.beginPath();c.moveTo(ox,oy+i*ch);c.lineTo(ox+fw,oy+i*ch);c.stroke();
  }
  c.strokeStyle='#C9CDD4';c.lineWidth=1.5;c.strokeRect(ox,oy,fw,fh);
  c.fillStyle=_PDF_CV.fraco;c.font='9px Arial';c.textBaseline='top';
  c.textAlign='left';c.fillText('Esq.',ox,4);c.textAlign='right';c.fillText('Dir.',ox+fw,4);
  // Legenda à direita
  const lx=ox+fw+8;
  c.fillStyle=_PDF_CV.fraco;c.font='bold 8px Arial';c.textAlign='left';c.fillText('RESUMO',lx,oy+2);
  [[`Def: ${totalDef}`,'#1D4FD7'],[`Gols: ${totalGol}`,'#A82026'],
   [`Taxa: ${totalDef+totalGol>0?(totalDef/(totalDef+totalGol)*100).toFixed(0)+'% ('+totalDef+'/'+(totalDef+totalGol)+')':'—'}`,'#146E4A']].forEach(([t,col],i)=>{
    c.fillStyle=col;c.font='9px Arial';c.fillText(t,lx,oy+16+i*14);
  });
  return cv;
}

// ── Compartilhar relatório pós-jogo (imagem + WhatsApp) ──────
// Reúne os números-chave da partida atual (mesma base do relatório em tela).
function _mcShareData() {
  const segs = mcCurrentReportSegs || mcPendingSegmentos || [];
  if (!segs.length) return null;
  const partida = DB.partidas.find(p => p.id === (mcPendingPId || segs[0]?.partidaId));
  const gkIds = [...new Set(segs.map(s => s.gkId))];
  const clb = (function(){ try { return JSON.parse(localStorage.getItem('gkhub_club_settings')||'{}'); } catch(e){ return {}; } })();
  const gks = gkIds.map(gkId => {
    const gk = DB.goleiras.find(g => g.id === gkId);
    const gkSegs = segs.filter(s => s.gkId === gkId);
    const sum = f => gkSegs.reduce((a,s) => a + (+s.data[f]||0), 0);
    const def = sum('dad')+sum('dae')+sum('dbd')+sum('dbe')+sum('dc')+sum('d1x1')+sum('esq');
    const gol = sum('gda')+sum('gfa')+sum('gpe')+sum('gfl');
    const distC = sum('dpc')+sum('dmc'), distE = sum('dpe')+sum('dme');
    const distT = distC + distE;
    const taxaDist = distT > 0 ? distC/distT : null;
    const nota = mcNotaAtual;
    const nivel = nota>=9?'Elite':nota>=7.5?'Destaque':nota>=6?'Competitiva':nota>=4.5?'Em Desenvolvimento':'Necessita Evolução';
    const cor = nota>=9?'#34D399':nota>=7.5?'#3B82F6':nota>=6?'#F59E0B':nota>=4.5?'#94A3B8':'#EF4444';
    return { nome: gk?.nome || 'Goleiro(a)', nota, nivel, cor, def, gol, intercep: sum('int'),
             taxaDist: taxaDist!==null ? Math.round(taxaDist*100)+'%' : '—', streak: mcMaxStreak };
  });
  const hasResult = partida && partida.gf != null && partida.gc != null;
  return {
    clube: clb.display || clb.nome || 'GK Hub',
    adversario: partida?.adversario || '',
    data: partida?.data ? formatDate(partida.data) : '',
    tempo: mcFormatTime(mcSeconds),
    periodos: segs.length,
    placar: hasResult ? `${partida.gf}×${partida.gc}` : '',
    resultado: hasResult ? (partida.gf>partida.gc?'Vitória':partida.gf<partida.gc?'Derrota':'Empate') : '',
    gks
  };
}

function _mcShareText(d) {
  const linhas = [];
  linhas.push(`🧤 Relatório Pós-Jogo — ${d.clube}`);
  if (d.adversario) linhas.push(`🆚 ${d.adversario}${d.data?' · '+d.data:''}${d.placar?' · '+d.placar+(d.resultado?' ('+d.resultado+')':''):''}`);
  linhas.push(`⏱ ${d.tempo} jogados · ${d.periodos} período(s)`);
  d.gks.forEach(g => {
    linhas.push('');
    linhas.push(`👤 ${g.nome} — Nota ${g.nota.toFixed(1)}/10 (${g.nivel})`);
    linhas.push(`🧤 Defesas: ${g.def} · 🥅 Gols sofridos: ${g.gol}`);
    linhas.push(`🎯 Precisão distribuição: ${g.taxaDist} · 🔥 Maior sequência: ${g.streak} def.`);
  });
  linhas.push('');
  linhas.push('Gerado no GK Hub');
  return linhas.join('\n');
}

// Desenha o card-resumo num canvas e devolve um Blob PNG (sem dependências externas).
function _mcShareCanvas(d) {
  const SC = 2; // densidade para nitidez
  const W = 540;
  const headerH = 132, matchH = d.adversario ? 44 : 0;
  const gkH = 196;
  const H = 40 + headerH + matchH + d.gks.length * (gkH + 14) + 44;
  const cv = document.createElement('canvas');
  cv.width = W * SC; cv.height = H * SC;
  const ctx = cv.getContext('2d');
  ctx.scale(SC, SC);
  const rrect = (x,y,w,h,r) => { ctx.beginPath(); ctx.moveTo(x+r,y); ctx.arcTo(x+w,y,x+w,y+h,r); ctx.arcTo(x+w,y+h,x,y+h,r); ctx.arcTo(x,y+h,x,y,r); ctx.arcTo(x,y,x+w,y,r); ctx.closePath(); };
  // fundo
  ctx.fillStyle = '#0d0d1a'; ctx.fillRect(0,0,W,H);
  ctx.fillStyle = '#3b82f6'; ctx.fillRect(0,0,W,4);
  let y = 26;
  // cabeçalho
  ctx.textAlign = 'left';
  ctx.fillStyle = '#00d4ff'; ctx.font = '800 26px Inter, Arial, sans-serif';
  ctx.fillText(d.clube, 24, y+8);
  ctx.fillStyle = '#b4b4c8'; ctx.font = '600 13px Inter, Arial, sans-serif';
  ctx.fillText('RELATÓRIO PÓS-JOGO', 24, y+30);
  ctx.fillStyle = '#6b7280'; ctx.font = '500 12px Inter, Arial, sans-serif';
  ctx.fillText(`⏱ ${d.tempo} jogados · ${d.periodos} período(s)`, 24, y+50);
  y += headerH - 46;
  // faixa da partida
  if (d.adversario) {
    rrect(24, y, W-48, 32, 10); ctx.fillStyle = 'rgba(59,130,246,0.10)'; ctx.fill();
    ctx.fillStyle = '#e8e8f4'; ctx.font = '700 14px Inter, Arial, sans-serif';
    ctx.fillText(`🆚 ${d.adversario}${d.data?'  ·  '+d.data:''}`, 36, y+21);
    if (d.placar) {
      ctx.textAlign = 'right';
      ctx.fillStyle = d.resultado==='Vitória'?'#34D399':d.resultado==='Derrota'?'#EF4444':'#F59E0B';
      ctx.font = '800 15px Inter, Arial, sans-serif';
      ctx.fillText(`${d.placar}  ${d.resultado}`, W-36, y+21);
      ctx.textAlign = 'left';
    }
    y += 44;
  }
  // blocos por goleiro(a)
  d.gks.forEach(g => {
    rrect(24, y, W-48, gkH, 14); ctx.fillStyle = '#131324'; ctx.fill();
    ctx.strokeStyle = 'rgba(59,130,246,0.18)'; ctx.lineWidth = 1; ctx.stroke();
    // nota grande
    ctx.textAlign = 'center';
    ctx.fillStyle = g.cor; ctx.font = '900 46px Inter, Arial, sans-serif';
    ctx.fillText(g.nota.toFixed(1), 92, y+56);
    ctx.fillStyle = '#6b7280'; ctx.font = '700 9px Inter, Arial, sans-serif';
    ctx.fillText('NOTA FINAL', 92, y+74);
    // nome + nível
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff'; ctx.font = '800 20px Inter, Arial, sans-serif';
    ctx.fillText(g.nome, 168, y+38);
    ctx.fillStyle = g.cor; ctx.font = '800 18px Inter, Arial, sans-serif';
    ctx.fillText(g.nivel, 168, y+62);
    ctx.fillStyle = '#94a3b8'; ctx.font = '500 12px Inter, Arial, sans-serif';
    ctx.fillText(`🔥 Maior sequência: ${g.streak} defesas`, 168, y+84);
    // tiles
    const tiles = [
      { l:'DEFESAS', v:String(g.def), c:'#3B82F6' },
      { l:'GOLS SOFR.', v:String(g.gol), c:'#EF4444' },
      { l:'INTERCEP.', v:String(g.intercep), c:'#6EE7B7' },
      { l:'PREC. DIST.', v:g.taxaDist, c:'#F59E0B' },
    ];
    const tW = (W-48-16-3*8)/4, tY = y+104, tH = 68;
    tiles.forEach((t,i) => {
      const tX = 32 + i*(tW+8);
      rrect(tX, tY, tW, tH, 10); ctx.fillStyle = '#1a1a30'; ctx.fill();
      ctx.textAlign = 'center';
      ctx.fillStyle = '#6b7280'; ctx.font = '700 8px Inter, Arial, sans-serif';
      ctx.fillText(t.l, tX+tW/2, tY+20);
      ctx.fillStyle = t.c; ctx.font = '800 26px Inter, Arial, sans-serif';
      ctx.fillText(t.v, tX+tW/2, tY+50);
    });
    ctx.textAlign = 'left';
    y += gkH + 14;
  });
  // rodapé
  ctx.textAlign = 'center';
  ctx.fillStyle = '#4b5563'; ctx.font = '600 11px Inter, Arial, sans-serif';
  ctx.fillText('Gerado no GK Hub · Plataforma de Desenvolvimento de Goleiros(as)', W/2, H-18);
  return new Promise(res => cv.toBlob(b => res(b), 'image/png', 0.95));
}

async function mcCompartilharRelatorio() {
  const d = _mcShareData();
  if (!d) { toast('Nenhum dado para compartilhar', 'error'); return; }
  const texto = _mcShareText(d);
  let blob = null;
  try { blob = await _mcShareCanvas(d); } catch(e) { blob = null; }
  // 1) Web Share API com imagem (ideal no celular: WhatsApp, etc.)
  if (blob && navigator.canShare) {
    const file = new File([blob], 'relatorio-pos-jogo.png', { type: 'image/png' });
    if (navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: 'Relatório Pós-Jogo', text: texto });
        return;
      } catch(e) { if (e && e.name === 'AbortError') return; /* segue para fallback */ }
    }
  }
  // 2) Web Share só de texto (se suportado)
  if (navigator.share) {
    try { await navigator.share({ title: 'Relatório Pós-Jogo', text: texto }); return; }
    catch(e) { if (e && e.name === 'AbortError') return; }
  }
  // 3) Fallback desktop: baixa a imagem e abre o WhatsApp Web com o texto
  if (blob) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = 'relatorio-pos-jogo.png'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  window.open('https://wa.me/?text=' + encodeURIComponent(texto), '_blank');
  toast('Imagem baixada e WhatsApp aberto com o resumo', 'success');
}

// ── PDF Profissional ─────────────────────────────────────────
function mcExportarRelatorioPDF() {
  // O detalhe técnico fica no console (diagnóstico); ao usuário vai uma
  // mensagem útil — expor e.message não ajuda o técnico e revela interno.
  try { _mcExportarRelatorioPDFImpl(); } catch(e) { console.error('PDF error:',e); toast('Não foi possível gerar o PDF. Tente de novo; se persistir, exporte um backup e avise o suporte.','error'); }
}
function _mcExportarRelatorioPDFImpl() {
  const { jsPDF }=window.jspdf;
  const segs=mcCurrentReportSegs||mcPendingSegmentos||[];
  if(!segs.length){toast('Nenhum dado para exportar','error');return;}

  // ── Data preparation ───────────────────────────────────────
  const partida=DB.partidas.find(p=>p.id===(mcPendingPId||segs[0]?.partidaId));
  const gkId=[...new Set(segs.map(s=>s.gkId))][0];
  const gk=DB.goleiras.find(g=>g.id===gkId);
  const gkSegs=segs.filter(s=>s.gkId===gkId);
  const sum=f=>gkSegs.reduce((a,s)=>a+(+s.data[f]||0),0);

  const defDif=sum('dad')+sum('dae');
  const defSim=sum('dbd')+sum('dbe')+sum('dc');
  const def1x1=sum('d1x1');
  const defEsq=sum('esq');
  const def=defDif+defSim+def1x1+defEsq;
  const gol=sum('gda')+sum('gfa')+sum('gpe')+sum('gfl');
  const distC=sum('dpc')+sum('dmc'), distE=sum('dpe')+sum('dme');
  const intercep=sum('int');
  const taxaDef=(def+gol)>0?def/(def+gol):null;
  const taxaDist=(distC+distE)>0?distC/(distC+distE):null;
  const nota=mcNotaAtual;
  const nivel=nota>=9?'ELITE':nota>=7.5?'DESTAQUE':nota>=6?'COMPETITIVA':nota>=4.5?'EM DESENVOLVIMENTO':'NECESSITA EVOLUÇÃO';
  const nRGB=nota>=9?[52,211,153]:nota>=7.5?[59,130,246]:nota>=6?[245,158,11]:nota>=4.5?[148,163,184]:[239,68,68];

  // Season stats
  const allSc=DB.scouts.filter(s=>s.goalkeeperId===gkId);
  const sAvg=fn=>allSc.length?allSc.reduce((a,s)=>a+fn(s),0)/allSc.length:null;
  const seasonNota=sAvg(s=>parseFloat(s.nota)||calcPerformanceAuto(s)||7);
  const seasonDef=sAvg(s=>(+s.dad||0)+(+s.dae||0)+(+s.dbd||0)+(+s.dbe||0)+(+s.dc||0)+(+s.d1x1||0)+(+s.esq||0));
  const seasonGol=sAvg(s=>(+s.gda||0)+(+s.gfa||0)+(+s.gpe||0)+(+s.gfl||0));
  const seasonTaxaDef=sAvg(s=>{const d=(+s.dad||0)+(+s.dae||0)+(+s.dbd||0)+(+s.dbe||0)+(+s.dc||0)+(+s.d1x1||0)+(+s.esq||0),g=(+s.gda||0)+(+s.gfa||0)+(+s.gpe||0)+(+s.gfl||0);return(d+g)>0?d/(d+g):0;});
  const sDistC=sAvg(s=>(+s.dpc||0)+(+s.dmc||0));
  const sDistE=sAvg(s=>(+s.dpe||0)+(+s.dme||0));
  const seasonTaxaDist=(sDistC&&sDistE&&(sDistC+sDistE)>0)?sDistC/(sDistC+sDistE):null;
  const seasonIntercep=sAvg(s=>(+s.int||0));

  const hasResult=partida?.gf!==undefined&&partida?.gc!==undefined;
  const resLabel=hasResult?(partida.gf>partida.gc?'VITÓRIA':partida.gf<partida.gc?'DERROTA':'EMPATE'):'';
  const resRGB=hasResult?(partida.gf>partida.gc?[16,185,129]:partida.gf<partida.gc?[239,68,68]:[245,158,11]):[100,116,139];

  const doc=new jsPDF({orientation:'portrait',unit:'mm',format:'a4'});
  const W=210,H=297;
  const sF=(r,g,b)=>doc.setFillColor(r,g,b);
  const sT=(r,g,b)=>doc.setTextColor(r,g,b);
  const sD=(r,g,b)=>doc.setDrawColor(r,g,b);
  const rr=(x,y,w,h,_,style)=>doc.rect(x,y,w,h,style||'F');

  // Indicator colour: green = good, yellow = near, red = bad
  const indColor=(val,ref,hiGood=true)=>{
    if(ref===null||ref===undefined||val===null)return[100,116,139];
    return(hiGood?val>=ref*0.93:val<=ref*1.07)?[52,211,153]:(hiGood?val>=ref*0.78:val<=ref*1.22)?[245,158,11]:[239,68,68];
  };

  // Page header bar (reused each page)
  const pageHeader=(title)=>{
    sF(8,12,22);rr(0,0,W,H);
    sF(59,130,246);rr(0,0,W,1.5);
    sF(14,22,46);rr(0,2,W,14);
    const _cn = (typeof _clubName === 'function') ? _clubName() : 'GK HUB';
    const _cl = (typeof _clubLogo === 'function') ? _clubLogo() : '';
    if (_cl) { try { doc.addImage(_cl, 'JPEG', 11, 3, 10, 10); } catch (e) {} }
    doc.setFontSize(6.5);doc.setFont('helvetica','bold');sT(150,160,180);doc.text((_cn||'GK HUB').slice(0,22),_cl?24:15,11);
    doc.setFontSize(9);doc.setFont('helvetica','bold');sT(248,250,252);doc.text(title,W/2,11,{align:'center'});
    doc.setFontSize(6.5);doc.setFont('helvetica','normal');sT(100,116,139);doc.text(gk?.nome||'',W-15,11,{align:'right'});
    sF(30,50,100);rr(0,16,W,0.5);
  };

  // Section header with optional x-offset for right column
  const sh=(lbl,yy,rgb=[59,130,246],xx=15)=>{
    sF(...rgb);rr(xx,yy,3,5);
    doc.setFontSize(8);doc.setFont('helvetica','bold');sT(...rgb);doc.text(lbl,xx+5,yy+3.8);
    sD(...rgb.map(v=>Math.round(v*0.35)));doc.setLineWidth(0.2);
    return yy+9;
  };

  // ═══════════════════════════════════════════════════════════
  // PAGE 1 — CAPA PROFISSIONAL
  // ═══════════════════════════════════════════════════════════
  // Background layers
  sF(6,10,20);rr(0,0,W,H);
  sF(10,16,34);rr(0,0,W,160);
  sF(16,24,50);rr(0,0,W,90);

  // Accent lines
  sF(59,130,246);rr(0,0,W,2.5);
  sF(30,58,138);rr(0,2.5,W,1);

  // Decorative geometric shapes
  sD(30,50,110);doc.setLineWidth(0.4);
  doc.circle(W-20,50,80,'S');
  doc.circle(W-10,35,55,'S');
  sD(20,38,85);doc.setLineWidth(0.25);
  doc.circle(25,H-35,55,'S');
  sD(15,28,65);
  doc.circle(W+10,H/2,70,'S');

  // Logo block
  sF(59,130,246);rr(15,13,9,9);
  sF(30,58,138);rr(15,13,9,4);
  doc.setFontSize(11);doc.setFont('helvetica','bold');sT(248,250,252);doc.text('GK HUB',27,20);
  doc.setFontSize(6.5);doc.setFont('helvetica','normal');sT(100,116,139);
  doc.text('Plataforma de Análise de Goleiros(as) de Futsal',27,25.5);

  // Report type tag
  sF(20,40,90);rr(15,32,90,8);
  sF(59,130,246);rr(15,32,3,8);
  doc.setFontSize(8);doc.setFont('helvetica','bold');sT(147,197,253);doc.text('RELATÓRIO INDIVIDUAL DE DESEMPENHO',19,37.5);

  // Match pill row
  const mpParts=[];
  if(partida?.adversario)mpParts.push('vs. '+partida.adversario);
  if(partida?.competicao)mpParts.push(partida.competicao);
  if(partida?.data)mpParts.push(formatDate(partida.data));
  if(mpParts.length){
    doc.setFontSize(8);doc.setFont('helvetica','normal');sT(148,163,184);
    doc.text(mpParts.join('   ·   '),15,47);
  }

  // GK Name — large hero text
  doc.setFontSize(34);doc.setFont('helvetica','bold');sT(248,250,252);
  doc.text(gk?.nome||'Goleiro(a)',15,70,{maxWidth:135});
  sF(59,130,246);rr(15,74,55,1.5);

  // Classification badge
  const clBg=nRGB.map(v=>Math.round(v*0.12));
  sF(...clBg);rr(15,80,95,24);
  sF(...nRGB);rr(15,80,3,24);
  doc.setFontSize(18);doc.setFont('helvetica','bold');sT(...nRGB);doc.text(nivel,22,92);
  doc.setFontSize(7);doc.setFont('helvetica','normal');sT(148,163,184);doc.text('CLASSIFICAÇÃO DE DESEMPENHO',22,99);

  // Result pill
  if(hasResult){
    sF(...resRGB);rr(15,110,40,14);
    doc.setFontSize(13);doc.setFont('helvetica','bold');sT(255,255,255);doc.text(`${partida.gf}×${partida.gc}`,35,120,{align:'center'});
    doc.setFontSize(6.5);doc.setFont('helvetica','bold');sT(255,255,255);doc.text(resLabel,35,126,{align:'center'});
    sF(...resRGB.map(v=>Math.round(v*0.5)));rr(15,110,3,14);
  }

  // Nota final card (right side)
  sF(10,16,34);rr(W-78,12,63,115);
  sF(59,130,246);rr(W-78,12,63,3);
  sF(20,35,72);rr(W-78,15,63,8);
  doc.setFontSize(7);doc.setFont('helvetica','bold');sT(147,197,253);doc.text('NOTA FINAL',W-46.5,21,{align:'center'});

  // Score ring
  sD(...nRGB);doc.setLineWidth(3);doc.circle(W-46.5,60,20,'S');
  sD(20,35,70);doc.setLineWidth(1.5);doc.circle(W-46.5,60,22,'S');
  doc.setFontSize(30);doc.setFont('helvetica','bold');sT(...nRGB);doc.text(nota.toFixed(1),W-46.5,65,{align:'center'});
  doc.setFontSize(7);doc.setFont('helvetica','normal');sT(100,116,139);doc.text('/ 10.0',W-46.5,73,{align:'center'});
  doc.setFontSize(8.5);doc.setFont('helvetica','bold');sT(...nRGB);doc.text(nivel,W-46.5,82,{align:'center'});

  // Match data items
  const mInfo=[];
  if(partida?.adversario)mInfo.push(['ADVERSÁRIO',partida.adversario]);
  if(partida?.data)mInfo.push(['DATA',formatDate(partida.data)]);
  if(partida?.competicao)mInfo.push(['COMPETIÇÃO',partida.competicao]);
  mInfo.slice(0,3).forEach((it,i)=>{
    const iy=92+i*13;
    sD(30,50,90);doc.setLineWidth(0.25);doc.line(W-76,iy,W-17,iy);
    doc.setFontSize(5.5);doc.setFont('helvetica','bold');sT(100,116,139);doc.text(it[0],W-76,iy+4.5);
    doc.setFontSize(7.5);doc.setFont('helvetica','bold');sT(220,228,240);doc.text(String(it[1]),W-76,iy+10,{maxWidth:56});
  });

  // 6 mini-KPI strip at bottom of page 1
  sF(12,18,38);rr(0,145,W,55);
  sF(59,130,246);rr(0,145,W,1);
  doc.setFontSize(7);doc.setFont('helvetica','bold');sT(147,197,253);doc.text('RESUMO ESTATÍSTICO',W/2,153,{align:'center'});

  const kpis1=[
    {l:'DEFESAS',v:String(def),c:[59,130,246]},
    {l:'GOLS SOFR.',v:String(gol),c:[239,68,68]},
    {l:'APROVEIT.',v:taxaDef!==null?(taxaDef*100).toFixed(0)+'%':'—',c:[52,211,153]},
    {l:'DIST. PREC.',v:taxaDist!==null?(taxaDist*100).toFixed(0)+'%':'—',c:[245,158,11]},
    {l:'INTERCEP.',v:String(intercep),c:[139,92,246]},
    {l:'SEQ. MÁX.',v:mcMaxStreak>0?mcMaxStreak+'x':'—',c:[248,250,252]},
  ];
  const kw1=(W-30)/6;
  kpis1.forEach((k,i)=>{
    const kx=15+i*kw1;
    sF(...k.c.map(v=>Math.round(v*0.12)));rr(kx,157,kw1-2,33);
    sF(...k.c);rr(kx,157,kw1-2,2.5);
    doc.setFontSize(5.5);doc.setFont('helvetica','bold');sT(100,116,139);doc.text(k.l,kx+(kw1-2)/2,163,{align:'center'});
    doc.setFontSize(14);doc.setFont('helvetica','bold');sT(...k.c);doc.text(k.v,kx+(kw1-2)/2,178,{align:'center'});
  });

  // Page 1 bottom
  sF(8,12,22);rr(0,202,W,H-202);
  sF(30,50,100);rr(0,202,W,0.5);
  doc.setFontSize(7);doc.setFont('helvetica','normal');sT(100,116,139);
  doc.text(`Gerado em ${new Date().toLocaleString('pt-BR')} · GK Hub`,W/2,215,{align:'center'});
  doc.text(`${gkSegs.length} período(s) analisado(s) · ${allSc.length} partida(s) na temporada`,W/2,222,{align:'center'});

  // ═══════════════════════════════════════════════════════════
  // PAGE 2 — RESUMO EXECUTIVO + TIMELINE
  // ═══════════════════════════════════════════════════════════
  doc.addPage();
  pageHeader('RESUMO EXECUTIVO');
  let y=24;

  // KPI cards (2 rows × 3)
  y=sh('INDICADORES CHAVE DA PARTIDA',y);
  const kpis2=[
    {l:'NOTA FINAL',v:nota.toFixed(1),sub:seasonNota?`μ ${seasonNota.toFixed(1)}`:'',c:nRGB,ind:indColor(nota,seasonNota)},
    {l:'DEFESAS',v:String(def),sub:seasonDef?`μ ${seasonDef.toFixed(1)}`:'',c:[59,130,246],ind:indColor(def,seasonDef)},
    {l:'GOLS SOFR.',v:String(gol),sub:seasonGol?`μ ${seasonGol.toFixed(1)}`:'',c:[239,68,68],ind:indColor(gol,seasonGol,false)},
    {l:'APROVEITAMENTO',v:taxaDef!==null?(taxaDef*100).toFixed(0)+'%':'—',sub:seasonTaxaDef?`μ ${(seasonTaxaDef*100).toFixed(0)}%`:'',c:[52,211,153],ind:taxaDef!==null?indColor(taxaDef,seasonTaxaDef):null},
    {l:'DIST. PRECISÃO',v:taxaDist!==null?(taxaDist*100).toFixed(0)+'%':'—',sub:seasonTaxaDist?`μ ${(seasonTaxaDist*100).toFixed(0)}%`:'',c:[245,158,11],ind:taxaDist!==null?indColor(taxaDist,seasonTaxaDist):null},
    {l:'INTERCEPTAÇÕES',v:String(intercep),sub:seasonIntercep?`μ ${seasonIntercep.toFixed(1)}`:'',c:[139,92,246],ind:indColor(intercep,seasonIntercep)},
  ];
  const cardW=(W-34)/3, cardH=30;
  kpis2.forEach((k,i)=>{
    const cx=15+(i%3)*(cardW+2), cy=y+Math.floor(i/3)*(cardH+3);
    sF(14,20,42);rr(cx,cy,cardW,cardH);
    sF(...k.c);rr(cx,cy,cardW,2.5);
    doc.setFontSize(5.5);doc.setFont('helvetica','bold');sT(100,116,139);doc.text(k.l,cx+4,cy+8);
    doc.setFontSize(17);doc.setFont('helvetica','bold');sT(...k.c);doc.text(k.v,cx+cardW/2,cy+21,{align:'center'});
    if(k.sub){doc.setFontSize(5.5);doc.setFont('helvetica','normal');sT(100,116,139);doc.text(k.sub,cx+cardW/2,cy+27,{align:'center'});}
    if(k.ind){sF(...k.ind);doc.circle(cx+cardW-5,cy+7,2.2,'F');}
  });
  y+=cardH*2+3+3+8;

  // Legend
  [[52,211,153,'Acima da média'],[245,158,11,'Na média'],[239,68,68,'Abaixo da média']].forEach(([r,g,b,l],i)=>{
    sF(r,g,b);doc.circle(15+i*45,y+2,1.5,'F');
    doc.setFontSize(6);doc.setFont('helvetica','normal');sT(100,116,139);doc.text(l,19+i*45,y+3.2);
  });
  y+=9;

  // Performance timeline
  y=sh('EVOLUÇÃO DO DESEMPENHO NA PARTIDA',y);
  const tlCV=_pdfLineChart(mcNotaHistory);
  if(tlCV){
    doc.addImage(tlCV.toDataURL('image/png'),'PNG',15,y,W-30,48, undefined, 'FAST');
    y+=52;
    // Phase tags
    const fases=mcDetectFases();
    if(fases.length){
      const fRGB={alta:[52,211,153],queda:[239,68,68],recuperacao:[59,130,246]};
      const fIcon={alta:'ALTA PERF.',queda:'QUEDA',recuperacao:'RECUPER.'};
      fases.slice(0,4).forEach((f,i)=>{
        const fc=fRGB[f.tipo]||[100,116,139];
        sF(...fc.map(v=>Math.round(v*0.13)));rr(15+i*47,y,44,10);
        sF(...fc);rr(15+i*47,y,3,10);
        doc.setFontSize(6.5);doc.setFont('helvetica','bold');sT(...fc);doc.text(fIcon[f.tipo]||f.tipo.toUpperCase(),22+i*47,y+4.5);
        doc.setFontSize(5.5);doc.setFont('helvetica','normal');sT(148,163,184);
        doc.text(mcFormatTime(f.inicio)+' – '+mcFormatTime(f.fim),22+i*47,y+8.5);
      });
      y+=14;
    }
  } else {
    sF(14,20,42);rr(15,y,W-30,22);
    sT(100,116,139);doc.setFontSize(8);doc.text('Timeline disponível ao usar o Match Center ao vivo',W/2,y+13,{align:'center'});
    y+=26;
  }

  // Comparison table
  y=sh('COMPARAÇÃO COM A TEMPORADA',y,[52,211,153]);
  const cW3=(W-30)/3;
  sF(20,35,72);rr(15,y,W-30,8);
  ['MÉTRICA','ESTA PARTIDA','TEMPORADA (μ)'].forEach((h,i)=>{
    doc.setFontSize(6.5);doc.setFont('helvetica','bold');sT(147,197,253);
    doc.text(h,15+i*cW3+cW3/2,y+5.5,{align:'center'});
  });
  y+=8;
  const cmpR=[
    {l:'Nota Final',p:nota.toFixed(1),t:seasonNota?.toFixed(1)||'—',cur:nota,ref:seasonNota,hi:true},
    {l:'Defesas',p:String(def),t:seasonDef?.toFixed(1)||'—',cur:def,ref:seasonDef,hi:true},
    {l:'Gols Sofridos',p:String(gol),t:seasonGol?.toFixed(1)||'—',cur:gol,ref:seasonGol,hi:false},
    {l:'Aproveitamento',p:taxaDef!==null?(taxaDef*100).toFixed(0)+'%':'—',t:seasonTaxaDef?(seasonTaxaDef*100).toFixed(0)+'%':'—',cur:taxaDef,ref:seasonTaxaDef,hi:true},
    {l:'Distribuição',p:taxaDist!==null?(taxaDist*100).toFixed(0)+'%':'—',t:seasonTaxaDist?(seasonTaxaDist*100).toFixed(0)+'%':'—',cur:taxaDist,ref:seasonTaxaDist,hi:true},
  ];
  cmpR.forEach((row,i)=>{
    sF(i%2===0?14:12,i%2===0?22:18,i%2===0?42:36);rr(15,y,W-30,9);
    doc.setFontSize(7.5);doc.setFont('helvetica','normal');sT(180,195,215);doc.text(row.l,21,y+6.2);
    const col=row.ref!==null?indColor(row.cur,row.ref,row.hi):[100,116,139];
    doc.setFont('helvetica','bold');sT(...col);doc.text(row.p,15+cW3+cW3/2,y+6.2,{align:'center'});
    doc.setFont('helvetica','normal');sT(148,163,184);doc.text(row.t,15+2*cW3+cW3/2,y+6.2,{align:'center'});
    y+=9;
  });
  y+=5;

  // ═══════════════════════════════════════════════════════════
  // PAGE 3 — ANÁLISE TÉCNICA
  // ═══════════════════════════════════════════════════════════
  doc.addPage();
  pageHeader('ANÁLISE TÉCNICA');
  y=24;

  const hW=(W-35)/2, lX=15, rX=15+hW+5;
  const chartH=Math.round(hW*130/260);
  const hmH=Math.round(hW*148/230);

  // Defense breakdown bar
  y=sh('DEFESAS POR TIPO',y);
  sh('DISTRIBUIÇÃO DE PASSES',y-9,[245,158,11],rX);
  const defCV=_pdfBarChart(
    ['Dif.D','Dif.E','1×1','Simp.','Centr.','Esq.'],
    [sum('dad'),sum('dae'),sum('d1x1'),sum('dbd')+sum('dbe'),sum('dc'),sum('esq')],
    ['#3B82F6','#6366F1','#EC4899','#10B981','#F59E0B','#EF4444']
  );
  if(defCV)doc.addImage(defCV.toDataURL('image/png'),'PNG',lX,y,hW,chartH, undefined, 'FAST');
  const dstCV=_pdfDonut(distC,distE,taxaDist);
  if(dstCV)doc.addImage(dstCV.toDataURL('image/png'),'PNG',rX,y,hW,chartH, undefined, 'FAST');
  y+=chartH+5;

  // Heatmap + season bars
  y=sh('MAPA DE CHUTES / DEFESAS',y);
  sh('VS. MÉDIA DA TEMPORADA',y-9,[52,211,153],rX);
  const hmCV=_pdfHeatmap([[sum('dae'),0,sum('dad')],[sum('dc'),sum('esq'),sum('dc')],[sum('dbe'),0,sum('dbd')]],def,gol);
  if(hmCV)doc.addImage(hmCV.toDataURL('image/png'),'PNG',lX,y,hW,hmH, undefined, 'FAST');

  // Heatmap analysis text
  const hmTotal=def+gol;
  const hmTexts=[];
  if(hmTotal>0){
    const pctDireito=hmTotal>0?Math.round((sum('dad')+sum('dbd'))/hmTotal*100):0;
    const pctEsq=hmTotal>0?Math.round((sum('dae')+sum('dbe'))/hmTotal*100):0;
    const pctCentro=hmTotal>0?Math.round((sum('dc')+sum('esq'))/hmTotal*100):0;
    if(pctDireito>40)hmTexts.push(`${pctDireito}% das ações pelo lado direito`);
    if(pctEsq>40)hmTexts.push(`${pctEsq}% das ações pelo lado esquerdo`);
    if(pctCentro>35)hmTexts.push(`Concentração central: ${pctCentro}% das ações`);
    if(defEsq>0)hmTexts.push(`${defEsq} defesa(s) em esquadro — alto grau de dificuldade`);
  }
  if(hmTexts.length){
    hmTexts.slice(0,3).forEach((t,i)=>{
      sF(14,22,46);rr(lX,y+hmH+3+i*8,hW,7);
      doc.setFontSize(6.5);doc.setFont('helvetica','normal');sT(180,195,215);doc.text('▸ '+t,lX+3,y+hmH+7.5+i*8,{maxWidth:hW-5});
    });
  }

  // Season comparison bars (right side)
  let cy2=y;
  const cmpBars=[
    {l:'Nota Final',cur:nota,ref:seasonNota,fmt:v=>v.toFixed(1),hi:true},
    {l:'Defesas',cur:def,ref:seasonDef,fmt:v=>String(Math.round(v)),hi:true},
    {l:'Gols Sofr.',cur:gol,ref:seasonGol,fmt:v=>String(Math.round(v)),hi:false},
    {l:'Aproveit.',cur:taxaDef!==null?taxaDef*100:null,ref:seasonTaxaDef!==null?seasonTaxaDef*100:null,fmt:v=>v.toFixed(0)+'%',hi:true},
  ];
  cmpBars.forEach(it=>{
    if(it.cur===null)return;
    sF(14,22,44);rr(rX,cy2,hW-2,14);
    const col=indColor(it.cur,it.ref,it.hi);
    doc.setFontSize(6.5);doc.setFont('helvetica','normal');sT(148,163,184);doc.text(it.l,rX+3,cy2+5.5);
    doc.setFontSize(9.5);doc.setFont('helvetica','bold');sT(...col);doc.text(String(it.fmt(it.cur)),rX+hW-5,cy2+5.5,{align:'right'});
    if(it.ref!==null&&it.ref!==undefined){doc.setFontSize(6);doc.setFont('helvetica','normal');sT(100,116,139);doc.text(`μ ${it.fmt(it.ref)}`,rX+hW-5,cy2+11,{align:'right'});}
    const ratio=it.ref?Math.min(1,it.cur/(it.ref*1.4)):0.6;
    sF(22,32,55);rr(rX+2,cy2+9,hW-7,3);
    sF(...col);rr(rX+2,cy2+9,Math.max(2,(hW-7)*ratio),3);
    cy2+=17;
  });
  y=Math.max(y+hmH+28,cy2)+6;

  // Highlights block
  if(y<230){
    y=sh('DESTAQUES DA PARTIDA',y);
    const hlItems=[
      {l:'MELHOR MOMENTO',v:`${mcMaxNota.toFixed(1)} pts`,sub:mcFormatTime(mcBestNotaSec),c:[52,211,153]},
      {l:'MAIOR PRESSÃO',v:`${mcMinNota.toFixed(1)} pts`,sub:mcFormatTime(mcWorstNotaSec),c:[239,68,68]},
      {l:'DEF. DESTAQUE',v:def1x1>0?`${def1x1} x 1×1`:defEsq>0?`${defEsq} esq.`:`${def} total`,sub:'tipo defensivo',c:[59,130,246]},
      {l:'TENDÊNCIA',v:mcMaxPosStreak>mcMaxNegStreak?'Crescimento':mcMaxNegStreak>mcMaxPosStreak?'Em Queda':'Estável',sub:`seq. +${mcMaxPosStreak} / -${mcMaxNegStreak}`,c:[139,92,246]},
    ];
    const hlW=(W-30-9)/4;
    hlItems.forEach((h,i)=>{
      const hx=15+i*(hlW+3);
      sF(...h.c.map(v=>Math.round(v*0.1)));rr(hx,y,hlW,21);
      sF(...h.c);rr(hx,y,hlW,4);
      doc.setFontSize(5);doc.setFont('helvetica','bold');sT(255,255,255);doc.text(h.l,hx+hlW/2,y+2.9,{align:'center'});
      doc.setFontSize(10);doc.setFont('helvetica','bold');sT(...h.c);doc.text(h.v,hx+hlW/2,y+13,{align:'center',maxWidth:hlW-2});
      doc.setFontSize(5.5);doc.setFont('helvetica','normal');sT(148,163,184);doc.text(h.sub,hx+hlW/2,y+19,{align:'center'});
    });
    y+=25;
  }

  // ═══════════════════════════════════════════════════════════
  // PAGE 4 — ANÁLISE + RECOMENDAÇÕES
  // ═══════════════════════════════════════════════════════════
  doc.addPage();
  pageHeader('ANÁLISE E RECOMENDAÇÕES');
  y=24;

  // Build analysis
  const forcas=[];
  if(taxaDef!==null&&taxaDef>=0.85)forcas.push(`Taxa de defesa excepcional: ${(taxaDef*100).toFixed(0)}%`);
  else if(taxaDef!==null&&taxaDef>=0.75)forcas.push(`Bom aproveitamento defensivo: ${(taxaDef*100).toFixed(0)}%`);
  if(taxaDist!==null&&taxaDist>=0.80)forcas.push(`Distribuição precisa: ${(taxaDist*100).toFixed(0)}% de acerto`);
  else if(taxaDist!==null&&taxaDist>=0.65)forcas.push(`Distribuição dentro da média: ${(taxaDist*100).toFixed(0)}%`);
  if(mcMaxStreak>=4)forcas.push(`Sequência positiva de ${mcMaxStreak} ações sem gol`);
  if(intercep>=2)forcas.push(`${intercep} interceptações — excelente leitura de jogo`);
  if(def1x1>=2)forcas.push(`${def1x1} defesa(s) 1×1 — capacidade de resposta ao drible`);
  if(defDif>=3)forcas.push(`${defDif} defesas difíceis — alto nível técnico`);
  if(!forcas.length)forcas.push('Dados insuficientes para análise completa — continue registrando partidas');

  const mels=[];
  if(taxaDef!==null&&taxaDef<0.65)mels.push(`Aproveitamento abaixo de 65% — foco em posicionamento`);
  if(taxaDist!==null&&taxaDist<0.55)mels.push(`Distribuição imprecisa: ${(taxaDist*100).toFixed(0)}% — trabalhar precisão`);
  if(sum('gpe')>=1)mels.push(`${sum('gpe')} gol(is) de pênalti — estudar padrão dos cobradores`);
  if(sum('gfl')>=1)mels.push(`${sum('gfl')} gol(is) de falta — ajustar posicionamento na barreira`);
  if(distE>distC)mels.push('Mais erros que acertos na distribuição — prioridade no treino');
  if(mcMaxNegStreak>=4)mels.push(`Sequência negativa de ${mcMaxNegStreak} — treinar resistência psicológica`);
  if(!mels.length)mels.push('Manter o nível e continuar evoluindo nos pontos de destaque');

  // Strengths + improvements cards
  y=sh('ANÁLISE DA ATUAÇÃO',y);
  const aH=Math.max(forcas.length,mels.length)*7+12;
  sF(6,18,12);rr(lX,y,hW,aH);
  sF(16,185,129);rr(lX,y,hW,5.5);
  doc.setFontSize(7.5);doc.setFont('helvetica','bold');sT(255,255,255);doc.text('PONTOS FORTES',lX+hW/2,y+4,{align:'center'});
  forcas.forEach((f,i)=>{
    sF(52,211,153);doc.circle(lX+4,y+11+i*7,1.5,'F');
    doc.setFontSize(7);doc.setFont('helvetica','normal');sT(180,240,200);doc.text(f,lX+8,y+12+i*7,{maxWidth:hW-10});
  });
  sF(22,12,6);rr(rX,y,hW,aH);
  sF(245,158,11);rr(rX,y,hW,5.5);
  doc.setFontSize(7.5);doc.setFont('helvetica','bold');sT(255,255,255);doc.text('A DESENVOLVER',rX+hW/2,y+4,{align:'center'});
  mels.forEach((m,i)=>{
    sF(245,158,11);doc.circle(rX+4,y+11+i*7,1.5,'F');
    doc.setFontSize(7);doc.setFont('helvetica','normal');sT(255,235,180);doc.text(m,rX+8,y+12+i*7,{maxWidth:hW-10});
  });
  y+=aH+6;

  // Recommendations
  y=sh('RECOMENDAÇÕES DE TREINO',y,[59,130,246]);
  const recs=[];
  if(taxaDef!==null&&taxaDef<0.75)recs.push('Trabalho de posicionamento com cones e séries de finalização variada');
  if(taxaDist!==null&&taxaDist<0.70)recs.push('Sessão de distribuição: 20 min/treino com alvos a 10m e 18m');
  if(sum('gpe')>=1)recs.push('Estudo de vídeo das cobranças de pênalti — mapeamento de lateralidade');
  if(def1x1<2&&def>=3)recs.push('Treino de saída em 1×1 — tempo de reação e leitura do finalizador');
  recs.push('Revisão em vídeo dos momentos-chave com comissão técnica');
  recs.push('Hidratação e recuperação: 48h de descanso antes do próximo treino intenso');
  recs.forEach((r,i)=>{
    if(y>262){doc.addPage();pageHeader('ANÁLISE E RECOMENDAÇÕES');y=24;}
    sF(59,130,246);rr(lX,y,7,7);
    doc.setFontSize(7.5);doc.setFont('helvetica','bold');sT(255,255,255);doc.text(String(i+1),lX+3.5,y+5,{align:'center'});
    doc.setFontSize(8);doc.setFont('helvetica','normal');sT(200,212,232);doc.text(r,lX+10,y+5,{maxWidth:W-lX-12-5});
    y+=9.5;
  });
  y+=4;

  // Technical assessment paragraph
  if(y<250){
    y=sh('PARECER TÉCNICO FINAL',y,[139,92,246]);
    const parecer=_gerarParecer(nota,taxaDef,taxaDist,def,gol,def1x1,intercep,mcMaxPosStreak,mcMaxNegStreak);
    sF(16,12,32);rr(lX,y,W-30,32);
    sF(139,92,246);rr(lX,y,3,32);
    doc.setFontSize(8);doc.setFont('helvetica','italic');sT(210,195,240);
    doc.text(parecer,lX+6,y+6,{maxWidth:W-35,lineHeightFactor:1.55});
    y+=36;
  }

  // ── EVENT TIMELINE TABLE ───────────────────────────────────
  const evts=mcLog.filter(e=>e.tipo!=='periodo'&&e.key&&MC_NOTA_PESOS[e.key]!==undefined).slice(0,30);
  if(evts.length){
    if(y>230){doc.addPage();pageHeader('LINHA DO TEMPO');y=24;}
    y=sh('LINHA DO TEMPO DA PARTIDA',y,[245,158,11]);
    doc.autoTable({
      startY:y,
      head:[['TEMPO','EVENTO','PERÍODO','PESO']],
      body:evts.map(e=>{const p=MC_NOTA_PESOS[e.key];const ps=p!==undefined?(p>=0?`+${p.toFixed(2)}`:p.toFixed(2)):'—';return[e.time||'—',e.label||'—',(e.periodo||'1')+'T',ps];}),
      styles:{textColor:[200,210,230],fillColor:[14,20,40],lineColor:[25,38,65],fontSize:7.5,cellPadding:2.5},
      headStyles:{fillColor:[20,38,80],textColor:[147,197,253],fontStyle:'bold',fontSize:7},
      alternateRowStyles:{fillColor:[18,26,50]},
      columnStyles:{0:{cellWidth:20},1:{cellWidth:'auto'},2:{cellWidth:18},3:{cellWidth:18,halign:'center'}},
      theme:'grid',margin:{left:15,right:15}
    });
    y=doc.lastAutoTable.finalY+5;
  }

  // ── FOOTER ALL PAGES ───────────────────────────────────────
  const pages=doc.internal.getNumberOfPages();
  for(let pi=1;pi<=pages;pi++){
    doc.setPage(pi);
    sF(10,15,32);rr(0,H-10,W,10);
    sD(30,50,100);doc.setLineWidth(0.3);doc.line(0,H-10,W,H-10);
    doc.setFontSize(6);doc.setFont('helvetica','normal');sT(100,116,139);
    doc.text('GK Hub — Plataforma de Análise de Goleiros(as) de Futsal',15,H-3);
    doc.text(`${pi} / ${pages}`,W-15,H-3,{align:'right'});
    doc.text(new Date().toLocaleDateString('pt-BR'),W/2,H-3,{align:'center'});
  }

  doc.save(`GKHub_${(gk?.nome||'goleira').replace(/\s+/g,'_')}_${new Date().toISOString().slice(0,10)}.pdf`);
  logReport({ type: 'individual', title: 'Relatório Completo — ' + (gk?.nome || 'goleira'), athlete: gk?.nome, athleteId: gk?.id });
  toast('Relatório exportado com sucesso!','success');
}

function _gerarParecer(nota,taxaDef,taxaDist,def,gol,def1x1,intercep,posStreak,negStreak){
  const nivel=nota>=9?'excepcional':nota>=7.5?'consistente e de alta qualidade':nota>=6?'dentro do esperado para o nível competitivo':'abaixo do potencial esperado';
  let texto=`A goleira apresentou atuação ${nivel} nesta partida`;
  if(taxaDef!==null){
    texto+=`, com aproveitamento defensivo de ${(taxaDef*100).toFixed(0)}%`;
    if(taxaDef>=0.80)texto+=' — índice que coloca a atleta entre as melhores da categoria';
    else if(taxaDef<0.60)texto+=' — número que requer atenção imediata na fase de treinos';
  }
  texto+='.';
  if(def1x1>=2)texto+=` Destacou-se nas ações de 1×1, demonstrando leitura de jogo e tempo de reação elevados.`;
  if(intercep>=2)texto+=` As ${intercep} interceptações revelam excelente antecipação e participação na construção ofensiva.`;
  if(taxaDist!==null&&taxaDist>=0.70)texto+=` A distribuição precisa (${(taxaDist*100).toFixed(0)}%) contribuiu para a posse de bola da equipe.`;
  else if(taxaDist!==null&&taxaDist<0.55)texto+=` A distribuição imprecisa (${(taxaDist*100).toFixed(0)}%) foi o ponto mais crítico da atuação.`;
  if(posStreak>=4)texto+=` A sequência positiva de ${posStreak} ações evidencia capacidade de manter alto rendimento sob pressão.`;
  texto+=` Recomenda-se continuidade no monitoramento estatístico e revisão em vídeo dos momentos críticos para potencializar a evolução individual.`;
  return texto;
}

// ═══════════════════════════════════════════════════════════
// GOOGLE AUTH via Firebase Authentication
// ═══════════════════════════════════════════════════════════
let   _firebaseApp   = null;
let   _firebaseAuth  = null;

const _FB_DEFAULT_CONFIG = {
  apiKey: "AIzaSyCtqk0eP9a3ZlLF__OaWS2jUJuN2KgH10o",
  authDomain: "gkhub-4717d.firebaseapp.com",
  databaseURL: "https://gkhub-4717d-default-rtdb.firebaseio.com",
  projectId: "gkhub-4717d",
  storageBucket: "gkhub-4717d.firebasestorage.app",
  messagingSenderId: "338475414522",
  appId: "1:338475414522:web:d9f5e20ea1f583dd392a43"
};

function _initFirebaseAuth() {
  try {
    const cfg = _FB_DEFAULT_CONFIG;
    if (!_firebaseAuth) {
      // Evita "app already exists" em re-inicializações
      _firebaseApp  = firebase.apps.length ? firebase.app() : firebase.initializeApp(cfg);
      _firebaseAuth = firebase.auth(_firebaseApp);
      _firebaseAuth.setPersistence(firebase.auth.Auth.Persistence.LOCAL).catch(()=>{});
      // Resultado de redirect (iOS usa signInWithRedirect)
      _firebaseAuth.getRedirectResult().then(result => {
        localStorage.removeItem('gkhub_google_redirect');
        if (result?.user) _googleLoginSuccess(result.user);
      }).catch(() => { localStorage.removeItem('gkhub_google_redirect'); });
      // Observer: usuário já logado (restaura sessão Firebase ao reabrir o app)
      _firebaseAuth.onAuthStateChanged(user => {
        if (user && !_loggedUser && !_googleLoginInProgress) _googleLoginSuccess(user);
      });
      // Init FCM após auth estar pronto
      setTimeout(_initFCM, 500);
    }
    return true;
  } catch(e) { console.error('Firebase init error:', e); return false; }
}

let _googleLoginInProgress = false;
async function _googleLoginSuccess(user) {
  // Guard: prevent double-call from popup result + onAuthStateChanged racing
  if (_googleLoginInProgress) return;
  _googleLoginInProgress = true;
  try {
    _loggedUser   = user.displayName || user.email;
    _sessionToken = _randToken();
    localStorage.setItem(_AUTH_SESSION, JSON.stringify({
      user: _loggedUser, token: _sessionToken,
      expiresAt: Date.now() + 86400000,
    }));
    const overlay = document.getElementById('auth-overlay');
    if (overlay) overlay.classList.add('hidden');
    _updateSidebarUser();
    // App agora é local + Firebase (sem backend central): vai direto ao painel.
    navigate('dashboard');
    // Auth confirmada → baixa os dados do clube da nuvem (Firebase).
    try { cloudPullCore(false); cloudPullNew(true); } catch (e) {}
    try { setTimeout(_maybeShowWelcome, 1500); } catch (e) {}
  } catch(e) {
    console.error('[GKHub] _googleLoginSuccess error:', e);
    // Force navigation even if something fails
    const overlay = document.getElementById('auth-overlay');
    if (overlay) overlay.classList.add('hidden');
    navigate('dashboard');
  } finally {
    // Allow future logins (e.g. after logout + re-login)
    setTimeout(() => { _googleLoginInProgress = false; }, 2000);
  }
}

async function authGoogle() {
  const errEl  = document.getElementById('auth-err');
  const btn    = document.querySelector('.btn-google');
  const _setBtnText = t => { if (btn) btn.innerHTML = t; };

  _setBtnText('Carregando…');
  if (errEl) errEl.style.display = 'none';

  if (typeof firebase === 'undefined') {
    _setBtnText('<svg width="20" height="20" viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/></svg> Entrar com Google');
    if (errEl) { errEl.textContent = 'Firebase não carregado. Faça Ctrl+Shift+R e tente novamente.'; errEl.style.display = 'block'; }
    return;
  }

  const ready = _initFirebaseAuth();
  if (!ready) {
    _setBtnText('Entrar com Google');
    if (errEl) { errEl.textContent = 'Erro ao inicializar Firebase. Verifique o console (F12).'; errEl.style.display = 'block'; }
    return;
  }

  const _googleBtnHtml = `<svg width="20" height="20" viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/></svg> Entrar com Google`;
  try {
    const provider = new firebase.auth.GoogleAuthProvider();
    provider.addScope('email');
    provider.setCustomParameters({ prompt: 'select_account' });
    _setBtnText('Abrindo Google…');
    try {
      const result = await _firebaseAuth.signInWithPopup(provider);
      if (result?.user) await _googleLoginSuccess(result.user);
    } catch(popupErr) {
      console.warn('[GKHub] popup error:', popupErr.code, popupErr.message);
      if (popupErr.code === 'auth/popup-blocked' ||
          popupErr.code === 'auth/cancelled-popup-request' ||
          popupErr.code === 'auth/popup-closed-by-user') {
        if (popupErr.code !== 'auth/popup-closed-by-user') {
          // Fallback para redirect quando popup é bloqueado
          _setBtnText('Redirecionando…');
          localStorage.setItem('gkhub_google_redirect', '1');
          await _firebaseAuth.signInWithRedirect(provider);
        } else {
          if (errEl) { errEl.textContent = 'Login cancelado. Tente novamente.'; errEl.style.display = 'block'; }
        }
      } else {
        throw popupErr;
      }
    }
  } catch(e) {
    console.error('[GKHub] authGoogle error:', e.code, e.message);
    const msg = e.code === 'auth/unauthorized-domain'
              ? `Domínio não autorizado no Firebase. Acesse o Firebase Console → Authentication → Authorized domains e adicione: pedro03376-droid.github.io`
              : e.code === 'auth/internal-error'
              ? 'Erro interno do Firebase. Verifique se o domínio está autorizado no Firebase Console.'
              : e.code === 'auth/network-request-failed'
              ? 'Sem conexão com a internet. Verifique sua rede e tente novamente.'
              : `Erro: ${e.message || e.code}`;
    if (errEl) { errEl.textContent = msg; errEl.style.display = 'block'; }
  } finally {
    _setBtnText(_googleBtnHtml);
  }
}

function _checkGoogleConfigured() {
  return true; // config embutida no código
}

// ═══════════════════════════════════════════════════════════
// AUTH — Sessão
// ═══════════════════════════════════════════════════════════
const _AUTH_SESSION = 'gkhub_session';

let _loggedUser     = null;
let _sessionToken   = null;

function _randToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(24))).map(b => b.toString(16).padStart(2,'0')).join('');
}

function _esc(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}
// Fonte segura para <img src>. Escudo e foto são injetados via innerHTML e
// SINCRONIZAM entre os aparelhos do clube; as regras do Firebase só garantem
// que são "string de até 400k", não que são imagem. Um membro aprovado pode
// gravar na nuvem um valor como  x" onerror="..."  que escapa do atributo e
// executa na tela de qualquer outro membro ao carregar. Aqui só passam imagem
// embutida (data:image/...) ou https; o resto vira vazio. O resultado ainda é
// escapado por _esc no ponto de uso, como cinto e suspensório.
function _imgSrc(v) {
  const s = String(v == null ? '' : v);
  if (/^data:image\/(png|jpe?g|webp|gif|avif)[;,]/i.test(s) && s.indexOf('"') < 0) return s;
  if (/^https:\/\/[^"'<>\s]+$/i.test(s)) return s;
  return '';
}
// Tabela que rola na horizontal só é rolável com mouse ou dedo: quem navega
// pelo teclado não alcança as colunas escondidas. Dar tabindex="0" à caixa
// que rola resolve (vira parada de tabulação e aceita as setas). Só nas que
// REALMENTE transbordam, para não encher a navegação de paradas inúteis.
function _tabelasRolaveisAcessiveis(raiz) {
  try {
    (raiz || document).querySelectorAll('.table-wrap').forEach(el => {
      const rola = el.scrollWidth > el.clientWidth + 1;
      // Só tabindex: pôr role="region" criaria vários marcos com o mesmo
      // nome na mesma página, o que atrapalha mais do que ajuda quem usa
      // leitor de tela (foi o que a própria auditoria apontou na 1ª tentativa).
      if (rola && !el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
      else if (!rola && el.getAttribute('tabindex') === '0') el.removeAttribute('tabindex');
    });
  } catch (e) {}
}
// Escapa um texto que vai DENTRO de uma string JS em atributo (onclick="f('…')").
function _escJs(s) {
  return String(s).replace(/\\/g,'\\\\').replace(/'/g,"\\'").replace(/"/g,'&quot;')
                  .replace(/</g,'\\x3C').replace(/>/g,'\\x3E').replace(/[\r\n]/g,'');
}
// Porteiro de upload: o accept="image/*" é só dica visual — o usuário pode
// escolher qualquer arquivo. Checa tipo e tamanho ANTES de ler, para não
// travar o celular com um arquivo de dezenas de MB.
const _UPLOAD_MAX_MB = 12;
function _fileGuard(f, opts) {
  const o = opts || {};
  if (!f) return false;
  const maxMB = o.maxMB || _UPLOAD_MAX_MB;
  if (f.size > maxMB * 1024 * 1024) {
    toast('Arquivo muito grande (' + (f.size / 1048576).toFixed(1) + ' MB). O limite é ' + maxMB + ' MB.', 'error');
    return false;
  }
  if (o.image !== false) {
    const t = String(f.type || '').toLowerCase();
    if (!t.startsWith('image/') || /svg/.test(t)) {
      toast('Envie uma imagem (JPG, PNG ou WebP).', 'error');
      return false;
    }
  }
  return true;
}
// Iniciais de um nome (ex.: "Ana Souza" → "AS") — usadas quando não há foto.
function _gkInitials(nome) {
  const parts = String(nome || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const first = parts[0][0] || '';
  const last = parts.length > 1 ? (parts[parts.length - 1][0] || '') : '';
  return (first + last).toUpperCase();
}
// Pílula colorida de resultado (V/D/E) — mais legível que texto colorido.
// Recebe gf/gc; retorna '—' quando o placar não está definido.
function _resultPill(gf, gc) {
  if (gf === undefined || gf === null || gc === undefined || gc === null) return '—';
  const r = gf > gc ? 'V' : gf < gc ? 'D' : 'E';
  const c = r === 'V' ? 'var(--success)' : r === 'D' ? 'var(--error)' : 'var(--warning)';
  return `<span class="result-pill" style="--pill:${c};">${r} ${gf}×${gc}</span>`;
}
// Conteúdo do avatar do goleiro(a): foto se houver, senão iniciais coloridas.
// `color` tinge as iniciais; a foto ocupa 100% do círculo.
function _gkAvatarInner(gk, color) {
  gk = gk || {};
  if (gk.foto && String(gk.foto).startsWith('data:image/')) {
    return `<img src="${_imgSrc(gk.foto)}" style="width:100%;height:100%;object-fit:cover;">`;
  }
  // A cor entra como variável, não como `color` direto: no tema escuro ela
  // precisa clarear para ser legível sobre o círculo (o vermelho puro dava
  // 4,08:1, abaixo do mínimo — e é justo o cartão de quem CAIU de nível,
  // o que o treinador mais precisa ler). Quem faz o ajuste é o CSS, que
  // sabe em qual tema está.
  return `<span class="avatar-initials" style="--ini:${color || 'var(--text)'};">${_esc(_gkInitials(gk.nome))}</span>`;
}

/* ═══════════════════════════════════════════════════════════
   AUTENTICAÇÃO DE 2 FATORES (TOTP — app autenticador)
   Verificação por app (Google Authenticator/Authy) na abertura.
   Segundo fator no dispositivo (segredo no navegador) + códigos
   de recuperação. Padrão TOTP RFC 6238, verificado localmente.
   ═══════════════════════════════════════════════════════════ */
function gk2fa() { try { return JSON.parse(localStorage.getItem('gkhub_2fa') || '{}'); } catch (e) { return {}; } }
function gk2faEnabled() { return !!gk2fa().enabled; }
const _B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function _b32encode(bytes) { let bits = 0, val = 0, out = ''; for (const b of bytes) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += _B32[(val >>> (bits - 5)) & 31]; bits -= 5; } } if (bits > 0) out += _B32[(val << (5 - bits)) & 31]; return out; }
function _b32decode(s) { s = (s || '').toUpperCase().replace(/[^A-Z2-7]/g, ''); let bits = 0, val = 0; const out = []; for (const c of s) { const i = _B32.indexOf(c); if (i < 0) continue; val = (val << 5) | i; bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 0xff); bits -= 8; } } return new Uint8Array(out); }
async function _hotp(keyBytes, counter) {
  const buf = new ArrayBuffer(8), dv = new DataView(buf);
  dv.setUint32(0, Math.floor(counter / 0x100000000)); dv.setUint32(4, counter >>> 0);
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, buf));
  const off = sig[19] & 0xf;
  const code = ((sig[off] & 0x7f) << 24) | (sig[off + 1] << 16) | (sig[off + 2] << 8) | sig[off + 3];
  return (code % 1000000).toString().padStart(6, '0');
}
async function _totpNow(secretB32, skew) { return _hotp(_b32decode(secretB32), Math.floor(Date.now() / 30000) + (skew || 0)); }
async function _totpVerify(secretB32, code) {
  code = (code || '').replace(/\D/g, '');
  if (code.length !== 6) return false;
  for (const s of [-1, 0, 1]) { if (await _totpNow(secretB32, s) === code) return true; }
  return false;
}
function _gen2FASecret() { const b = new Uint8Array(20); crypto.getRandomValues(b); return _b32encode(b); }
function _genRecovery() { const out = []; for (let i = 0; i < 5; i++) { const b = new Uint8Array(5); crypto.getRandomValues(b); out.push(_b32encode(b).slice(0, 8)); } return out; }

let _pending2FASecret = null;
function openTwoFactorSetup() {
  let modal = document.getElementById('twofa-modal');
  if (!modal) { modal = document.createElement('div'); modal.id = 'twofa-modal'; modal.className = 'modal-backdrop'; document.body.appendChild(modal); }
  if (gk2faEnabled()) {
    modal.innerHTML = `
      <div class="modal" style="max-width:440px;">
        <div class="modal-header"><span class="modal-title"><svg class=ic><use href=#i-lock></use></svg> 2FA ativado</span><button class="modal-close" onclick="closeModal('twofa-modal')">&times;</button></div>
        <div class="modal-body" style="font-size:13px;line-height:1.6;">
          <p>A verificação em duas etapas está <b style="color:var(--success);">ativa</b>. Ao abrir o app, será pedido o código do seu app autenticador.</p>
          <p style="color:var(--muted);margin-top:8px;">Para desativar, informe um código atual:</p>
          <input id="twofa-off-code" class="form-input" inputmode="numeric" maxlength="6" placeholder="Código de 6 dígitos" style="margin-top:6px;">
          <div id="twofa-off-err" style="color:var(--error);font-size:12px;margin-top:6px;"></div>
        </div>
        <div class="modal-footer"><button class="btn btn-secondary" onclick="closeModal('twofa-modal')">Fechar</button><button class="btn btn-danger" onclick="disable2FA()">Desativar 2FA</button></div>
      </div>`;
    openModal('twofa-modal');
    return;
  }
  _pending2FASecret = _gen2FASecret();
  const user = (typeof _loggedUser === 'string' && _loggedUser) || 'goleiro';
  const otpauth = `otpauth://totp/GK%20Hub:${encodeURIComponent(user)}?secret=${_pending2FASecret}&issuer=GK%20Hub&period=30&digits=6`;
  modal.innerHTML = `
    <div class="modal" style="max-width:460px;">
      <div class="modal-header"><span class="modal-title"><svg class=ic><use href=#i-lock></use></svg> Ativar 2FA</span><button class="modal-close" onclick="closeModal('twofa-modal')">&times;</button></div>
      <div class="modal-body" style="font-size:13px;line-height:1.6;">
        <p>1. Abra seu app autenticador (Google Authenticator, Authy, Microsoft Authenticator…) e adicione uma conta com <b>"inserir chave de configuração"</b>.</p>
        <p style="margin-top:8px;">2. Nome: <b>GK Hub</b> · Tipo: <b>Baseado em tempo</b> · Chave:</p>
        <div style="display:flex;gap:8px;align-items:center;margin:8px 0;">
          <code style="flex:1;background:var(--bg);padding:10px;border-radius:8px;font-size:15px;letter-spacing:2px;word-break:break-all;">${_pending2FASecret}</code>
          <button class="btn btn-secondary btn-sm" onclick="navigator.clipboard&&navigator.clipboard.writeText('${_pending2FASecret}');toast('Chave copiada.','success')">Copiar</button>
        </div>
        <details style="margin:6px 0;"><summary style="cursor:pointer;color:var(--muted);font-size:12px;">Link otpauth (avançado)</summary><code style="font-size:11px;word-break:break-all;color:var(--muted);">${_esc(otpauth)}</code></details>
        <p style="margin-top:10px;">3. Digite o código de 6 dígitos que aparecer no app para confirmar:</p>
        <input id="twofa-confirm" class="form-input" inputmode="numeric" maxlength="6" placeholder="000000" style="margin-top:6px;font-size:18px;letter-spacing:4px;text-align:center;">
        <div id="twofa-confirm-err" style="color:var(--error);font-size:12px;margin-top:6px;"></div>
      </div>
      <div class="modal-footer"><button class="btn btn-secondary" onclick="closeModal('twofa-modal')">Cancelar</button><button class="btn btn-primary" onclick="confirm2FA()">Ativar</button></div>
    </div>`;
  openModal('twofa-modal');
}
async function confirm2FA() {
  const code = (document.getElementById('twofa-confirm')?.value || '').trim();
  const err = document.getElementById('twofa-confirm-err');
  if (!_pending2FASecret) return;
  if (!(await _totpVerify(_pending2FASecret, code))) { if (err) err.textContent = 'Código incorreto. Verifique a hora do celular e tente de novo.'; return; }
  const recovery = _genRecovery();
  localStorage.setItem('gkhub_2fa', JSON.stringify({ enabled: true, secret: _pending2FASecret, recovery }));
  sessionStorage.setItem('gkhub_2fa_ok', '1');
  _pending2FASecret = null;
  logAudit('Segurança', 'Ativou a autenticação de 2 fatores');
  const modal = document.getElementById('twofa-modal');
  modal.innerHTML = `
    <div class="modal" style="max-width:440px;">
      <div class="modal-header"><span class="modal-title"><svg class=ic><use href=#i-check-circle></use></svg> 2FA ativado</span><button class="modal-close" onclick="closeModal('twofa-modal')">&times;</button></div>
      <div class="modal-body" style="font-size:13px;line-height:1.6;">
        <p style="color:var(--warning);"><b>Guarde estes códigos de recuperação</b> em local seguro. Cada um funciona uma vez, caso você perca o celular:</p>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:12px 0;">
          ${recovery.map(c => `<code style="background:var(--bg);padding:8px;border-radius:6px;text-align:center;letter-spacing:2px;">${c}</code>`).join('')}
        </div>
        <p style="color:var(--muted);font-size:12px;">A partir de agora, ao abrir o app será pedido o código do autenticador.</p>
      </div>
      <div class="modal-footer"><button class="btn btn-primary" onclick="closeModal('twofa-modal')">Concluir</button></div>
    </div>`;
}
async function disable2FA() {
  const code = (document.getElementById('twofa-off-code')?.value || '').trim();
  const err = document.getElementById('twofa-off-err');
  const cfg = gk2fa();
  const ok = await _totpVerify(cfg.secret, code) || (cfg.recovery || []).includes(code.toUpperCase());
  if (!ok) { if (err) err.textContent = 'Código inválido.'; return; }
  localStorage.removeItem('gkhub_2fa'); sessionStorage.removeItem('gkhub_2fa_ok');
  logAudit('Segurança', 'Desativou a autenticação de 2 fatores');
  closeModal('twofa-modal'); toast('2FA desativado.', 'info');
}

// Bloqueio na abertura — mostrado quando o app é revelado (via observer)
function _maybeShow2FA() {
  if (!gk2faEnabled() || sessionStorage.getItem('gkhub_2fa_ok')) return;
  if (document.getElementById('twofa-lock')) return;
  const lock = document.createElement('div');
  lock.id = 'twofa-lock';
  lock.style.cssText = 'position:fixed;inset:0;z-index:9000;background:var(--bg);display:flex;align-items:center;justify-content:center;padding:20px;';
  lock.innerHTML = `
    <div style="max-width:340px;width:100%;text-align:center;">
      <div style="font-size:40px;"><svg class=ic><use href=#i-lock></use></svg></div>
      <h2 style="font-size:20px;font-weight:800;margin:10px 0 4px;">Verificação em 2 etapas</h2>
      <p style="color:var(--muted);font-size:13px;margin-bottom:18px;">Digite o código do seu app autenticador.</p>
      <input id="twofa-code" class="form-input" inputmode="numeric" maxlength="6" placeholder="000000" style="font-size:22px;letter-spacing:6px;text-align:center;" onkeydown="if(event.key==='Enter')_verify2FALogin()">
      <div id="twofa-err" style="color:var(--error);font-size:12px;margin-top:8px;min-height:16px;"></div>
      <button class="btn btn-primary" style="width:100%;margin-top:10px;" onclick="_verify2FALogin()">Verificar</button>
      <div style="margin-top:14px;"><a onclick="_use2FARecovery()" style="color:var(--muted);font-size:12px;cursor:pointer;text-decoration:underline;">Usar código de recuperação</a></div>
      <div style="margin-top:8px;"><a onclick="authLogout()" style="color:var(--muted);font-size:12px;cursor:pointer;">Sair</a></div>
    </div>`;
  document.body.appendChild(lock);
  setTimeout(() => document.getElementById('twofa-code')?.focus(), 60);
}
function _use2FARecovery() {
  const p = document.getElementById('twofa-code');
  if (p) { p.maxLength = 8; p.placeholder = 'Código de recuperação'; p.style.letterSpacing = '2px'; p.value = ''; p.focus(); }
  const e = document.getElementById('twofa-err'); if (e) e.textContent = '';
}
async function _verify2FALogin() {
  const code = (document.getElementById('twofa-code')?.value || '').trim();
  const cfg = gk2fa();
  let ok = false;
  if (/^\d{6}$/.test(code)) ok = await _totpVerify(cfg.secret, code);
  if (!ok && (cfg.recovery || []).includes(code.toUpperCase())) {
    ok = true; cfg.recovery = cfg.recovery.filter(c => c !== code.toUpperCase());
    localStorage.setItem('gkhub_2fa', JSON.stringify(cfg));
    toast('Código de recuperação usado. Restam ' + cfg.recovery.length + '.', 'info');
  }
  if (ok) { sessionStorage.setItem('gkhub_2fa_ok', '1'); document.getElementById('twofa-lock')?.remove(); }
  else { const e = document.getElementById('twofa-err'); if (e) e.textContent = 'Código inválido. Tente novamente.'; }
}
function _init2FA() {
  const ov = document.getElementById('auth-overlay');
  if (ov && 'MutationObserver' in window) {
    new MutationObserver(() => { if (ov.classList.contains('hidden')) _maybeShow2FA(); }).observe(ov, { attributes: true, attributeFilter: ['class'] });
  }
  if (ov && ov.classList.contains('hidden')) _maybeShow2FA();
}

// Detecta navegadores embutidos (WhatsApp/Instagram/Facebook/etc.), onde o
// login do Google é BLOQUEADO pela política do Google ("navegador não seguro").
function _isInAppBrowser() {
  const ua = navigator.userAgent || '';
  return /FBAN|FBAV|FB_IAB|Instagram|WhatsApp|Line\/|Twitter|Snapchat|TikTok|MicroMessenger|; wv\)/i.test(ua);
}
function copyAppLink() {
  const url = 'https://pedro03376-droid.github.io/Litwinski/';
  try { if (navigator.clipboard) navigator.clipboard.writeText(url); } catch (e) {}
  try { toast('Link copiado! Cole no Chrome ou Safari.', 'success'); } catch (e) {}
}

function initAuth() {
  /* Modo atleta: o app NÃO inicia como app de clube. Nenhuma página do
     clube é montada, nenhuma sincronização começa, nenhum dado de outra
     goleira é tocado — este aparelho só tem a ficha dela. Fica antes de
     tudo de propósito: um return tardio deixaria o app carregar meio
     clube antes de trocar de tela. */
  if (_atletaModo()) {
    if (!rtdbUrl) rtdbUrl = _FB_DEFAULT_CONFIG.databaseURL;
    _atletaAbrir();
    atualizarAtleta();        // busca a versão nova; sem internet, fica a do aparelho
    return;
  }

  // Aviso de navegador embutido (só quando ainda não está logado)
  try {
    const stored0 = JSON.parse(localStorage.getItem(_AUTH_SESSION) || 'null');
    if (_isInAppBrowser() && !(stored0 && stored0.token)) {
      const w = document.getElementById('auth-inapp-warn'); if (w) w.style.display = 'block';
    }
  } catch (e) {}
  // Verifica sessão IMEDIATAMENTE (síncrono) — não bloqueia a UI
  try {
    const stored = JSON.parse(localStorage.getItem(_AUTH_SESSION) || 'null');
    if (stored?.token && stored?.user) {
      if (stored.expiresAt && Date.now() > stored.expiresAt) {
        localStorage.removeItem(_AUTH_SESSION);
      } else {
        _loggedUser   = stored.user;
        _sessionToken = stored.token;
        document.getElementById('auth-overlay').classList.add('hidden');
        _updateSidebarUser();
        navigate('dashboard');
      }
    }
  } catch(e) {
    localStorage.removeItem(_AUTH_SESSION);
  }
  // Inicializa Firebase Auth com config embutida
  _initFirebaseAuth();
  // Mostra botão de biometria se cadastrado
  _initBioButton();

  // Hash routing para atalhos PWA (#matchcenter, #scout, etc.)
  const hash = window.location.hash.replace('#','');
  if (hash && document.getElementById('page-'+hash)) {
    setTimeout(() => navigate(hash), 0);
  }
}


function _updateSidebarUser() {
  const el = document.getElementById('auth-sidebar-user');
  if (el && _loggedUser) el.textContent = _loggedUser;
  // Topbar avatar initial
  const avatar = document.getElementById('topbar-user-avatar');
  if (avatar && _loggedUser) {
    avatar.innerHTML = `<span style="font-size:13px;font-weight:700;">${(_loggedUser[0]||'?').toUpperCase()}</span>`;
  }
  // Topbar date
  const dateEl = document.getElementById('topbar-date');
  if (dateEl) {
    const now = new Date();
    // Compacto: o pt-BR por extenso vira "sáb., 03 de out. de 2026" (24 car.)
    // e empurra a barra. Monta-se "sáb, 03 out 2026" (16 car.).
    const wd = now.toLocaleDateString('pt-BR', { weekday: 'short' }).replace(/\.$/, '');
    const mo = now.toLocaleDateString('pt-BR', { month: 'short' }).replace(/\.$/, '');
    const dd = String(now.getDate()).padStart(2, '0');
    dateEl.textContent = `${wd}, ${dd} ${mo} ${now.getFullYear()}`;
  }
  // Restore active workspace in sidebar
  const saved = localStorage.getItem('gkhub_active_workspace');
  if (saved) {
    try {
      const ws = JSON.parse(saved);
      _activeWorkspaceId = ws.teamId;
      const nameEl = document.getElementById('sidebar-club-name');
      const subEl  = document.getElementById('sidebar-club-sub');
      if (nameEl) nameEl.textContent = ws.teamName;
      if (subEl)  subEl.textContent  = 'GK Hub';
      // Update topbar team name
      const seasonBadge = document.getElementById('topbar-season');
      if (seasonBadge) seasonBadge.textContent = ws.teamName;
    } catch(e) {}
  }
}

// ── WebAuthn / Face ID ─────────────────────────────────────
const _BIO_KEY = 'gkhub_biometric';

function _bioSupported() {
  return !!(window.PublicKeyCredential && navigator.credentials?.create);
}

function _bioStored() {
  try { return JSON.parse(localStorage.getItem(_BIO_KEY) || 'null'); } catch(e) { return null; }
}

function _initBioButton() {
  const sec = document.getElementById('auth-bio-section');
  if (sec) sec.style.display = (_bioSupported() && _bioStored()) ? 'block' : 'none';
}

async function authBiometric() {
  const stored = _bioStored();
  if (!stored) return;
  const errEl = document.getElementById('auth-err');
  try {
    const credIdBytes = Uint8Array.from(atob(stored.credId), c => c.charCodeAt(0));
    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: [{ id: credIdBytes, type: 'public-key' }],
        userVerification: 'required',
        timeout: 60000
      }
    });
    if (assertion) {
      _loggedUser = stored.user;
      _sessionToken = _randToken();
      localStorage.setItem(_AUTH_SESSION, JSON.stringify({ user: _loggedUser, token: _sessionToken, expiresAt: Date.now() + 86400000 }));
      document.getElementById('auth-overlay').classList.add('hidden');
      _updateSidebarUser();
      navigate('dashboard');
      if (errEl) errEl.style.display = 'none';
    }
  } catch(e) {
    if (errEl) { errEl.textContent = 'Biometria cancelada ou não reconhecida.'; errEl.style.display = 'block'; }
  }
}

async function _registerBiometric(userName) {
  if (!_bioSupported()) return false;
  try {
    const userId = crypto.getRandomValues(new Uint8Array(16));
    const credential = await navigator.credentials.create({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        rp: { name: 'GK Hub', id: window.location.hostname },
        user: { id: userId, name: userName, displayName: userName },
        pubKeyCredParams: [{ alg: -7, type: 'public-key' }, { alg: -257, type: 'public-key' }],
        authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
        timeout: 60000
      }
    });
    if (credential) {
      const credId = btoa(String.fromCharCode(...new Uint8Array(credential.rawId)));
      localStorage.setItem(_BIO_KEY, JSON.stringify({ credId, user: userName }));
      return true;
    }
  } catch(e) {}
  return false;
}

async function _offerBiometric(userName) {
  if (!_bioSupported() || _bioStored()) return;
  const ok = confirm('Deseja habilitar o Face ID / biometria para entrar mais rápido na próxima vez?');
  if (!ok) return;
  const registered = await _registerBiometric(userName);
  if (registered) alert('Face ID habilitado! Na próxima vez use o botão de biometria.');
}
// ───────────────────────────────────────────────────────────

let _loginBusy = false;
async function authLogin() {
  if (_loginBusy) return;
  _loginBusy = true;
  const email  = (document.getElementById('auth-email')?.value || '').trim();
  const pass   = (document.getElementById('auth-pass')?.value || '');
  const errEl  = document.getElementById('auth-err');
  const btn    = document.getElementById('auth-login-btn');

  errEl.style.display = 'none';

  // Conta local primeiro: é instantânea e não depende de servidor nenhum.
  // Só cai no backend quando não há conta neste aparelho — e esse caminho
  // está praticamente aposentado.
  if (email && pass && _contaLocal()) {
    try {
      const r = await entrarComContaLocal(email, pass);
      if (r.erro) {
        errEl.textContent = r.erro; errEl.style.display = 'block';
        document.getElementById('auth-pass').value = '';
        _loginBusy = false;
        return;
      }
      _loggedUser = r.conta.nomeClube || r.conta.usuario;
      _sessionToken = _randToken();
      localStorage.setItem(_AUTH_SESSION, JSON.stringify({
        user: _loggedUser, token: _sessionToken,
        expiresAt: Date.now() + 86400000, local: true,
      }));
      document.getElementById('auth-overlay').classList.add('hidden');
      _updateSidebarUser();
      navigate('dashboard');
      toast('Bem-vindo de volta.', 'success');
    } catch (e) {
      errEl.textContent = 'Não foi possível entrar neste navegador.';
      errEl.style.display = 'block';
    } finally { _loginBusy = false; }
    return;
  }

  if (!email || !pass) {
    errEl.textContent = 'Preencha usuário e senha.';
    errEl.style.display = 'block';
    _loginBusy = false;
    return;
  }

  // Não há mais login de servidor. Antes daqui saía uma chamada ao backend
  // que hibernava: o treinador esperava até 75 segundos para, no fim, ler
  // "email ou senha incorretos". Agora o app diz na hora o que fazer.
  errEl.textContent = _contaLocal()
    ? 'Usuário ou senha não conferem.'
    : 'Nenhuma conta criada neste aparelho. Use "Entrar com Google" ou "Cadastrar agora".';
  errEl.style.display = 'block';
  const _pw = document.getElementById('auth-pass'); if (_pw) _pw.value = '';
  _loginBusy = false;
}

function authLogout() {
  _loggedUser   = null;
  _sessionToken = null;
  _activeWorkspaceId = null;
  localStorage.removeItem(_AUTH_SESSION);
  // Restos do antigo servidor central: só são apagados, nunca gravados.
  localStorage.removeItem('gkhub_api_token');
  localStorage.removeItem('gkhub_backend_email');
  localStorage.removeItem('gkhub_active_workspace');
  document.getElementById('auth-overlay').classList.remove('hidden');
  if (document.getElementById('auth-email')) document.getElementById('auth-email').value = '';
  if (document.getElementById('auth-pass'))  document.getElementById('auth-pass').value  = '';
  document.getElementById('auth-err').style.display = 'none';
  document.getElementById('sidebar-club-name').textContent = 'GKHub';
  document.getElementById('sidebar-club-sub').textContent  = 'Análise de goleiros(as)';
}

/* ── Conta local (acesso sem Google) ───────────────────────────────────
   O cadastro antigo fazia POST para o backend, que hiberna no plano
   gratuito: eram ~50 segundos esperando depois de preencher o formulário,
   sem explicação. E o app é local-first — não precisa de servidor para
   abrir um clube.

   O que isto NÃO é: autenticação de servidor. A senha fica neste aparelho,
   e quem tem o aparelho pode limpar os dados do navegador. É uma tranca de
   porta, não um cofre. A tela diz isso. Quem precisa de conta verificada
   usa o Google; quem não tem (ou não quer) Google, entra por aqui.         */
const _CONTA_KEY = 'gkhub_conta_local';
// Só futsal por enquanto. As outras modalidades voltam quando tiverem
// referência própria calibrada — oferecer um rótulo sem referência atrás
// dele só produziria nota automática calculada com o parâmetro errado.
const MODALIDADES = [
  { v: 'futsal', rot: 'Futsal' },
];

// Senha: letras E números, 8+. Checada no mesmo lugar em que é usada, para
// a tela e a gravação nunca discordarem.
function _senhaProblema(pw) {
  if (!pw || pw.length < 8) return 'A senha precisa de pelo menos 8 caracteres.';
  if (!/[a-zA-Z]/.test(pw)) return 'A senha precisa ter pelo menos uma letra.';
  if (!/[0-9]/.test(pw)) return 'A senha precisa ter pelo menos um número.';
  if (/^(.)\1+$/.test(pw)) return 'Essa senha é só um caractere repetido.';
  return null;
}
function _senhaForca(pw) {
  let n = 0;
  if ((pw || '').length >= 8) n++;
  if (/[a-zA-Z]/.test(pw)) n++;
  if (/[0-9]/.test(pw)) n++;
  if ((pw || '').length >= 12) n++;
  if (/[^a-zA-Z0-9]/.test(pw)) n++;
  return Math.min(n, 5);
}

// PBKDF2 com sal próprio: guardar a senha em texto puro seria indefensável
// mesmo numa tranca de porta.
async function _senhaHash(pw, saltB64) {
  const enc = new TextEncoder();
  const salt = saltB64
    ? Uint8Array.from(atob(saltB64), c => c.charCodeAt(0))
    : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 150000, hash: 'SHA-256' }, key, 256);
  const hash = btoa(String.fromCharCode(...new Uint8Array(bits)));
  return { hash, salt: btoa(String.fromCharCode(...salt)) };
}

function _contaLocal() {
  try { return JSON.parse(localStorage.getItem(_CONTA_KEY) || 'null'); } catch (e) { return null; }
}

async function criarContaLocal(nomeClube, usuario, senha, modalidade) {
  const { hash, salt } = await _senhaHash(senha);
  const conta = { usuario: String(usuario).trim().toLowerCase(), nomeClube, modalidade,
                  hash, salt, criadaEm: new Date().toISOString() };
  localStorage.setItem(_CONTA_KEY, JSON.stringify(conta));
  return conta;
}

async function entrarComContaLocal(usuario, senha) {
  const c = _contaLocal();
  if (!c) return { erro: 'Nenhuma conta criada neste aparelho. Use "Criar conta do clube".' };
  if (String(usuario).trim().toLowerCase() !== c.usuario) {
    return { erro: 'Usuário ou senha incorretos.' };
  }
  const { hash } = await _senhaHash(senha, c.salt);
  if (hash !== c.hash) return { erro: 'Usuário ou senha incorretos.' };
  return { conta: c };
}

/* ── Club Registration ───────────────────────────────── */
function openRegister() {
  document.getElementById('register-overlay').classList.remove('hidden');
  _regPopularModalidades();
  _regForcaSenha();
}

// Revela o acesso por usuário e senha e esconde o botão que o revelou.
function mostrarAcessoLocal() {
  const bloco = document.getElementById('auth-local-section');
  if (bloco) bloco.style.display = 'block';
  const btn = document.querySelector('[onclick="mostrarAcessoLocal()"]');
  if (btn) btn.style.display = 'none';
  const u = document.getElementById('auth-email');
  if (u) u.focus();
  // Sem conta neste aparelho, entrar não leva a lugar nenhum: diz isso
  // antes de a pessoa digitar e levar "usuário ou senha incorretos".
  if (!_contaLocal()) {
    const err = document.getElementById('auth-err');
    if (err) {
      err.textContent = 'Nenhuma conta criada neste aparelho ainda. Use "Criar conta do clube" abaixo.';
      err.style.display = 'block';
    }
  }
}
function closeRegister() {
  document.getElementById('register-overlay').classList.add('hidden');
  document.getElementById('register-err').style.display = 'none';
  document.getElementById('register-success').style.display = 'none';
}
function updateSlugPreview() {
  const name = document.getElementById('reg-clubname').value;
  const slug = name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
  document.getElementById('reg-slug').value = slug;
  document.getElementById('slug-preview').textContent = slug ? 'Identificador: ' + slug : '';
}
function sanitizeSlug() {
  const el = document.getElementById('reg-slug');
  el.value = el.value.toLowerCase().replace(/[^a-z0-9-]/g,'');
  document.getElementById('slug-preview').textContent = el.value ? 'Identificador: ' + el.value : '';
}
async function submitRegisterClub() {
  const clubName = document.getElementById('reg-clubname').value.trim();
  const usuario  = document.getElementById('reg-email').value.trim();
  const password = document.getElementById('reg-password').value;
  const sport    = document.getElementById('reg-sport').value || 'futsal';
  const errEl    = document.getElementById('register-err');
  const okEl     = document.getElementById('register-success');
  const btn      = document.getElementById('reg-btn');

  errEl.style.display = 'none';
  okEl.style.display  = 'none';
  const erro = (m) => { errEl.textContent = m; errEl.style.display = 'block'; };

  if (!clubName) return erro('Informe o nome do clube.');
  if (!usuario)  return erro('Informe um e-mail ou nome de usuário para entrar.');
  const probSenha = _senhaProblema(password);
  if (probSenha) return erro(probSenha);

  btn.disabled = true; btn.textContent = 'Criando…';
  try {
    // Tudo local: nada de rede. O cadastro antigo chamava o backend, que
    // hiberna, e o técnico esperava quase um minuto olhando "Criando...".
    await criarContaLocal(clubName, usuario, password, sport);

    // Já deixa o clube montado, para a primeira tela não vir vazia.
    try {
      const cfg = clubSettings();
      cfg.nome = cfg.nome || clubName;
      cfg.display = cfg.display || clubName;
      localStorage.setItem('gkhub_club_settings', JSON.stringify(cfg));
    } catch (e) {}
    try { localStorage.setItem('gkhub_modalidade_padrao', sport); } catch (e) {}

    okEl.innerHTML = '<svg class=ic><use href=#i-check-circle></use></svg> <strong>Conta criada.</strong><br>' +
      'Entre com <b>' + _esc(usuario) + '</b> e a senha que você definiu.';
    okEl.style.display = 'block';
    document.getElementById('reg-password').value = '';
    _regForcaSenha();
    try { logAudit('Conta', 'Criou conta local do clube'); } catch (e) {}
    // Leva de volta ao login já preenchido: o passo seguinte é entrar.
    setTimeout(() => {
      closeRegister();
      const u = document.getElementById('auth-email');
      if (u) u.value = usuario;
      const p = document.getElementById('auth-pass');
      if (p) p.focus();
    }, 1400);
  } catch (e) {
    erro('Não foi possível criar a conta neste navegador.');
  } finally {
    btn.disabled = false; btn.textContent = 'Criar conta do clube';
  }
}

// Medidor de senha: mostra o que falta ENQUANTO digita, em vez de recusar
// depois de enviar.
function _regForcaSenha() {
  const inp = document.getElementById('reg-password');
  const bar = document.getElementById('reg-pw-bar');
  const txt = document.getElementById('reg-pw-txt');
  if (!inp || !bar || !txt) return;
  const pw = inp.value;
  if (!pw) { bar.style.width = '0%'; txt.textContent = 'Use letras e números, mínimo 8 caracteres.';
             txt.style.color = 'var(--muted)'; return; }
  const n = _senhaForca(pw);
  const prob = _senhaProblema(pw);
  const cores = ['var(--error)','var(--error)','var(--warning)','var(--warning)','var(--success)','var(--success)'];
  bar.style.width = (n / 5 * 100) + '%';
  bar.style.background = cores[n];
  txt.textContent = prob || (n >= 4 ? 'Senha forte.' : 'Senha aceitável — mais caracteres deixam melhor.');
  txt.style.color = prob ? 'var(--error)' : (n >= 4 ? 'var(--success)' : 'var(--warning)');
}

// Preenche o seletor de modalidade (antes era campo de texto livre, e
// "futsaw" digitado errado vira uma modalidade nova em silêncio).
function _regPopularModalidades() {
  const sel = document.getElementById('reg-sport');
  if (!sel || sel.tagName !== 'SELECT' || sel.options.length) return;
  MODALIDADES.forEach(m => {
    const o = document.createElement('option');
    o.value = m.v; o.textContent = m.rot;
    sel.appendChild(o);
  });
}

/* ── Clube ativo ─────────────────────────────────────────────────────
   Sobrou do tempo em que um servidor central guardava vários "workspaces"
   por usuário. Hoje o clube é definido pelo CÓDIGO DO CLUBE (ver
   _cloudClubKey) e um aparelho atende um clube de cada vez; a troca de
   clube se faz pelo código, em Config → Acesso ao clube. A variável
   continua aqui só para ler o nome salvo por uma instalação antiga. */
let _activeWorkspaceId = null;


/* ── Club Members ────────────────────────────────────── */
// Liga a aprovação: quem clica vira o DONO do clube na nuvem. É definitivo —
// as regras do Firebase não deixam trocar o dono depois.
async function ativarAprovacaoClube() {
  const u = _me();
  if (!u || !u.uid) { toast('Entre com sua conta Google para ativar a aprovação.', 'error'); return; }
  const seg = _cloudClubSeg();
  if (!confirm('Ativar a aprovação de acesso deste clube?\n\n'
    + '• Você passa a ser o responsável e ninguém mais entra sem a sua liberação.\n'
    + '• Quem JÁ está no clube continua dentro, sem interrupção.\n'
    + '• Isso é permanente: o responsável não pode ser trocado depois.')) return;
  try {
    await rtdbPut('/clubOwners/' + seg, u.uid);
    const dono = await rtdbGet('/clubOwners/' + seg);
    if (dono !== u.uid) { toast('Este clube já tem um responsável definido.', 'error'); _membershipEnsuredFor = null; await loadClubMembers(); return; }
    _clubAccess = { seg, owner: u.uid, isOwner: true, approved: true, pending: false };
    await _putClubPerson(seg, u);
    toast('Aprovação ativada. Novos acessos passam por você.', 'success');
    try { logAudit('Clube', 'Ativou a aprovação de acesso ao clube'); } catch (e) {}
    loadClubMembers();
  } catch (e) { toast('Não foi possível ativar agora. Tente de novo.', 'error'); }
}
async function aprovarMembro(uid) {
  try {
    await rtdbPut('/clubMembers/' + _cloudClubSeg() + '/' + uid, true);
    toast('Acesso liberado.', 'success');
    try { logAudit('Clube', 'Liberou o acesso de um membro'); } catch (e) {}
    loadClubMembers();
  } catch (e) { toast('Não foi possível liberar. Tente de novo.', 'error'); }
}
async function recusarMembro(uid) {
  if (!confirm('Recusar este pedido de acesso?')) return;
  try {
    await rtdbDelete('/clubPeople/' + _cloudClubSeg() + '/' + uid);
    toast('Pedido recusado.', 'info');
    loadClubMembers();
  } catch (e) { toast('Não foi possível recusar. Tente de novo.', 'error'); }
}
async function revogarMembro(uid) {
  const u = _me();
  if (u && uid === u.uid) { toast('Você é o responsável: não dá para remover o próprio acesso.', 'error'); return; }
  if (!confirm('Remover o acesso desta pessoa?\n\nEla deixa de ver e de sincronizar os dados do clube. Os dados que já estão no aparelho dela continuam lá.')) return;
  const seg = _cloudClubSeg();
  try {
    await rtdbDelete('/clubMembers/' + seg + '/' + uid);
    await rtdbDelete('/clubPeople/' + seg + '/' + uid);
    toast('Acesso removido.', 'info');
    try { logAudit('Clube', 'Removeu o acesso de um membro'); } catch (e) {}
    loadClubMembers();
  } catch (e) { toast('Não foi possível remover. Tente de novo.', 'error'); }
}
function _pessoaLinha(uid, p, acoes) {
  const nome = (p && p.nome) || (p && p.email) || 'Conta sem nome';
  const mail = (p && p.email) ? p.email : uid;
  return '<div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--border);flex-wrap:wrap;">'
    + '<div style="flex:1;min-width:0;">'
      + '<div style="font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + _esc(nome) + '</div>'
      + '<div style="font-size:11px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + _esc(mail) + '</div>'
    + '</div>' + acoes + '</div>';
}

async function loadClubMembers() {
  // Multiusuário é pela NUVEM (Firebase), via código do clube. Este cartão
  // mostra o código e, quando a aprovação está ligada, quem entrou e quem
  // está esperando liberação.
  const container = document.getElementById('club-members-list');
  if (!container) return;
  let code = '';
  try { code = (typeof _cloudClubKey === 'function') ? _cloudClubKey() : ''; } catch (e) {}

  const codigoHtml =
    '<div style="font-size:13px;color:var(--muted);line-height:1.6;">' +
      'Para trabalhar em equipe, compartilhe o <strong>código do clube</strong> com a sua comissão. ' +
      'Quem entrar com o mesmo código vê e sincroniza os mesmos dados.' +
    '</div>' +
    (code ?
      '<div style="display:flex;align-items:center;gap:8px;margin-top:10px;flex-wrap:wrap;">' +
        '<code style="font-size:13px;background:var(--bg);padding:6px 10px;border-radius:8px;border:1px solid var(--border);word-break:break-all;">' + _esc(code) + '</code>' +
        '<button class="btn btn-secondary btn-sm" onclick="copyClubKey && copyClubKey()">Copiar código</button>' +
      '</div>' : '');

  const u = _me();
  const seg = (typeof _cloudClubSeg === 'function') ? _cloudClubSeg() : '';
  if (!u || !u.uid || !rtdbUrl) {
    container.innerHTML = codigoHtml +
      '<div style="font-size:11px;color:var(--muted);margin-top:10px;">Entre com a sua conta Google para controlar quem tem acesso ao clube.</div>';
    return;
  }

  let owner = null;
  try { owner = await rtdbGet('/clubOwners/' + seg); } catch (e) {}

  // Aprovação desligada: oferece ligar.
  if (!owner) {
    container.innerHTML = codigoHtml +
      '<div style="margin-top:14px;border-top:1px solid var(--border);padding-top:12px;">' +
        '<div style="font-size:13px;font-weight:700;margin-bottom:4px;">Controle de acesso: <span style="color:var(--warning);">desligado</span></div>' +
        '<div style="font-size:12px;color:var(--muted);line-height:1.6;margin-bottom:10px;">' +
          'Hoje, <b>qualquer pessoa com o código entra sozinha</b> e passa a ver todos os dados do elenco. ' +
          'Ao ligar a aprovação, você vira o responsável e nenhum acesso novo acontece sem a sua liberação. ' +
          'Quem já está dentro continua dentro.' +
        '</div>' +
        '<button class="btn btn-primary btn-sm" onclick="ativarAprovacaoClube()">Exigir aprovação para entrar</button>' +
      '</div>';
    return;
  }

  const souDono = owner === u.uid;
  if (!souDono) {
    const aprovado = _clubAccess.approved;
    container.innerHTML = codigoHtml +
      '<div style="margin-top:14px;border-top:1px solid var(--border);padding-top:12px;font-size:12px;color:var(--muted);line-height:1.6;">' +
        (aprovado
          ? 'Controle de acesso <b>ligado</b>. Seu acesso está liberado. Novos membros precisam ser aprovados pelo responsável do clube.'
          : '<span style="color:var(--warning);"><b>Seu acesso está aguardando aprovação</b> do responsável do clube.</span> Até lá, seus registros ficam só neste aparelho.') +
      '</div>';
    return;
  }

  // Sou o dono: lista pendentes e membros.
  let pessoas = {}, membros = {};
  try { pessoas = (await rtdbGet('/clubPeople/' + seg)) || {}; } catch (e) {}
  try { membros = (await rtdbGet('/clubMembers/' + seg)) || {}; } catch (e) {}
  const uids = Object.keys(pessoas);
  const pendentes = uids.filter(id => membros[id] !== true);
  const ativos    = uids.filter(id => membros[id] === true);
  // Membros antigos que entraram antes de existir o cartão de identificação.
  const semFicha  = Object.keys(membros).filter(id => membros[id] === true && !pessoas[id]);

  container.innerHTML = codigoHtml +
    '<div style="margin-top:14px;border-top:1px solid var(--border);padding-top:12px;">' +
      '<div style="font-size:13px;font-weight:700;margin-bottom:10px;">Controle de acesso: <span style="color:var(--success,#22c55e);">ligado</span> · você é o responsável</div>' +

      (pendentes.length
        ? '<div style="font-size:12px;font-weight:700;color:var(--warning);margin-bottom:2px;">Aguardando sua liberação (' + pendentes.length + ')</div>'
          + pendentes.map(id => _pessoaLinha(id, pessoas[id],
              '<button class="btn btn-primary btn-sm" onclick="aprovarMembro(\'' + _escJs(id) + '\')">Liberar</button>'
            + ' <button class="btn btn-secondary btn-sm" onclick="recusarMembro(\'' + _escJs(id) + '\')">Recusar</button>')).join('')
        : '<div style="font-size:12px;color:var(--muted);">Nenhum pedido de acesso pendente.</div>') +

      '<div style="font-size:12px;font-weight:700;margin-top:14px;margin-bottom:2px;">Com acesso (' + (ativos.length + semFicha.length) + ')</div>' +
      ativos.map(id => _pessoaLinha(id, pessoas[id], id === u.uid
        ? '<span style="font-size:11px;color:var(--muted);">você (responsável)</span>'
        : '<button class="btn btn-secondary btn-sm" style="color:#ef4444;" onclick="revogarMembro(\'' + _escJs(id) + '\')">Remover</button>')).join('') +
      semFicha.map(id => _pessoaLinha(id, null,
        '<button class="btn btn-secondary btn-sm" style="color:#ef4444;" onclick="revogarMembro(\'' + _escJs(id) + '\')">Remover</button>')).join('') +
    '</div>';
}

// Convite de membro por e-mail saiu junto com o servidor central: quem
// libera acesso hoje é o dono do clube, pela nuvem (aprovarMembro /
// revogarMembro, acima), usando o código do clube.




// ═══════════════════════════════════════════════════════════
// FIREBASE REALTIME DATABASE — REST API (sem SDK)
// ═══════════════════════════════════════════════════════════
let rtdbUrl = null;

function setCloudStatus(connected, label) {
  const dot = document.getElementById('cloud-dot');
  const lbl = document.getElementById('cloud-label');
  if (dot) dot.style.background = connected ? 'var(--success)' : 'var(--muted)';
  if (lbl) lbl.textContent = 'Nuvem: ' + (label || (connected ? 'conectada' : 'offline'));
}

/* ═══════════════════════════════════════════════════════════
   ISOLAMENTO POR CLUBE na nuvem. Cada clube tem seu próprio
   espaço (/clubs/<código>/...), então dados de clubes diferentes
   NUNCA se misturam. Membros do mesmo clube usam o MESMO código.
   ═══════════════════════════════════════════════════════════ */
// Código de clube novo. Esta string é a CREDENCIAL que dá acesso aos dados do
// elenco, então usa o gerador criptográfico do navegador — o mesmo já usado
// no segredo do 2FA e no sal do backup. Math.random() não serve aqui: é
// previsível a partir de saídas observadas, e o app espalha saídas dele nos
// ids de goleiras e partidas, que vão para a nuvem.
// São 128 bits em base36 (~25 caracteres), contra os ~31 bits de antes.
// Códigos JÁ existentes não mudam: trocar órfãoria os dados na nuvem.
function _novoCodigoClube() {
  try {
    const b = crypto.getRandomValues(new Uint8Array(16));
    let s = '';
    for (const x of b) s += x.toString(36).padStart(2, '0');
    return 'c' + s;
  } catch (e) {
    // Navegador sem WebCrypto (muito antigo): mantém o comportamento antigo
    // em vez de impedir a pessoa de usar o app.
    return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }
}
function _cloudClubKey() {
  let k = localStorage.getItem('gkhub_club_key');
  if (!k) {
    // O aparelho da atleta não é de clube nenhum. Criar uma chave aqui
    // transformaria o telefone dela num "clube vazio" com espaço próprio
    // na nuvem — lixo que ninguém pediu e que confunde quem for auditar
    // depois quais clubes existem de verdade.
    if (typeof _atletaModo === 'function' && _atletaModo()) return '';
    k = (typeof _activeWorkspaceId !== 'undefined' && _activeWorkspaceId)
      ? ('ws_' + _activeWorkspaceId)
      : _novoCodigoClube();
    localStorage.setItem('gkhub_club_key', k);
  }
  return k;
}
// Segmento seguro do clube (mesma sanitização usada no caminho da nuvem e nas regras).
function _cloudClubSeg() { return String(_cloudClubKey()).replace(/[.#$/\[\]]/g, '_'); }
function _cloudNS() { return 'clubs/' + _cloudClubSeg(); }
function _cp(sub) { return '/' + _cloudNS() + sub; } // caminho na nuvem com o namespace do clube

/* ── CONTROLE DE ACESSO AO CLUBE ──────────────────────────────────────
   Dois estados, e o clube escolhe em qual fica:

   SEM DONO (padrão, como sempre foi): quem tem o código entra sozinho —
   grava /clubMembers/<clube>/<uid> = true e passa a sincronizar.

   COM DONO (o dono clica em "Exigir aprovação"): /clubOwners/<clube>
   guarda o uid do dono e as regras passam a aceitar só a escrita DELE em
   clubMembers. Quem chega fica pendente até ser aprovado.

   Em nenhum dos dois casos o app local para de funcionar: sem aprovação,
   os dados ficam no aparelho e o aviso explica isso.                     */
let _clubAccess = { seg: null, owner: null, isOwner: false, approved: false, pending: false };
function _me() {
  try { return (typeof _firebaseAuth !== 'undefined' && _firebaseAuth) ? _firebaseAuth.currentUser : null; }
  catch (e) { return null; }
}
// Cartão de identificação do usuário no clube (nome e email da conta Google),
// para o dono saber QUEM está pedindo acesso em vez de ver um uid cru.
async function _putClubPerson(seg, u) {
  try {
    await rtdbPut('/clubPeople/' + seg + '/' + u.uid,
      { nome: String(u.displayName || '').slice(0, 120), email: String(u.email || '').slice(0, 200), ts: Date.now() });
  } catch (e) {}
}
let _membershipEnsuredFor = null;
async function _ensureClubMembership() {
  if (!rtdbUrl) return;
  const u = _me();
  if (!u || !u.uid) return;
  const seg = _cloudClubSeg();
  if (_membershipEnsuredFor === seg) return;

  let owner = null;
  try { owner = await rtdbGet('/clubOwners/' + seg); } catch (e) { owner = null; }

  if (!owner) {
    // Clube sem dono: comportamento de sempre — entra direto.
    try {
      await rtdbPut('/clubMembers/' + seg + '/' + u.uid, true);
      _clubAccess = { seg, owner: null, isOwner: false, approved: true, pending: false };
      _membershipEnsuredFor = seg;
      _putClubPerson(seg, u);
    } catch (e) {}
    return;
  }

  if (owner === u.uid) {
    try { await rtdbPut('/clubMembers/' + seg + '/' + u.uid, true); } catch (e) {}
    _clubAccess = { seg, owner, isOwner: true, approved: true, pending: false };
    _membershipEnsuredFor = seg;
    _putClubPerson(seg, u);
    return;
  }

  // Clube com dono e eu não sou ele: só sincronizo se já fui aprovado.
  let aprovado = false;
  try { aprovado = (await rtdbGet('/clubMembers/' + seg + '/' + u.uid)) === true; } catch (e) {}
  _clubAccess = { seg, owner, isOwner: false, approved: aprovado, pending: !aprovado };
  if (aprovado) { _membershipEnsuredFor = seg; _putClubPerson(seg, u); return; }
  // Pendente: deixa o pedido registrado para o dono ver e avisa o usuário.
  await _putClubPerson(seg, u);
  try { _renderAccessBanner(); } catch (e) {}
}
// Faixa de aviso quando o acesso à nuvem ainda não foi liberado.
let _accessToastShown = false;
function _renderAccessBanner() {
  const alvo = document.getElementById('page-clube') || document.querySelector('.page.active');
  if (!alvo) return;
  document.getElementById('club-access-banner')?.remove();
  if (!_clubAccess.pending) return;
  // Avisa na hora: o usuário não deve descobrir que não sincroniza só quando
  // abrir a página do clube.
  if (!_accessToastShown) {
    _accessToastShown = true;
    try { toast('Acesso ao clube aguardando aprovação do responsável. Seus dados ficam neste aparelho até lá.', 'info'); } catch (e) {}
  }
  const el = document.createElement('div');
  el.id = 'club-access-banner';
  el.style.cssText = 'background:rgba(245,197,66,.12);border:1px solid rgba(245,197,66,.35);border-radius:12px;padding:12px 14px;margin-bottom:16px;font-size:13px;line-height:1.6;';
  el.innerHTML = '<strong>Acesso ao clube aguardando aprovação.</strong><br>'
    + 'O responsável pelo clube precisa liberar o seu acesso. Até lá, tudo que você registrar '
    + 'fica salvo <b>neste aparelho</b> e não é enviado para a nuvem — nada se perde.';
  alvo.prepend(el);
}
function _renderClubKey() { const el = document.getElementById('club-key-display'); if (el) el.textContent = _cloudClubKey(); }
function copyClubKey() { const k = _cloudClubKey(); if (navigator.clipboard) navigator.clipboard.writeText(k); toast('Código copiado. Compartilhe só com a sua comissão.', 'success'); }
function joinClubKey() {
  const k = (prompt('Cole o código do clube com quem deseja sincronizar.\n\nATENÇÃO: isso troca o clube da nuvem DESTE aparelho.') || '').trim();
  if (!k) return;
  if (!confirm('Entrar no clube com o código:\n\n' + k + '\n\nSeu clube atual é guardado neste aparelho e você pode voltar depois. Continuar?')) return;
  _clubRegister(k, 'Clube ' + k.slice(-4));
  _switchToClub(k);
}

// ═══════════════════════════════════════════════════════════
// GERENCIADOR DE CLUBES — criar / selecionar / entrar por código.
// Cada clube fica ISOLADO: ao trocar, os dados locais do clube atual são
// guardados (gkhub_clubdata_<key>) e os do clube destino são carregados.
// A nuvem já é separada por código (namespace), então nada se mistura.
// ═══════════════════════════════════════════════════════════
const _CLUB_GLOBAL_SKIP = ['gkhub_session', 'gkhub_google_redirect', 'gkhub_fcm_token', 'gkhub_push_sub', 'gkhub_2fa_ok', 'gkhub_2fa', 'gkhub_2fa_secret', 'gkhub_sidebar_collapsed', 'gkhub_club_key', 'gkhub_clubs', 'gkhub_active_workspace', 'gkhub_onboarded', 'gkhub_welcome_seen', 'gkhub_ai_url', 'gkhub_backend_email', 'gkhub_user_name', 'gkhub_last_autobackup'];
function _isClubScoped(k) { return k && k.startsWith('gkhub_') && !_CLUB_GLOBAL_SKIP.includes(k) && !k.startsWith('gkhub_clubdata_') && !k.startsWith('gkhub_cidades_'); }
function _clubList() { try { return JSON.parse(localStorage.getItem('gkhub_clubs') || '[]'); } catch (e) { return []; } }
function _clubRegister(key, nome) {
  const list = _clubList();
  const i = list.findIndex(c => c.key === key);
  if (i >= 0) { if (nome) list[i].nome = nome; } else list.push({ key, nome: nome || 'Meu Clube' });
  localStorage.setItem('gkhub_clubs', JSON.stringify(list));
}
function _snapshotClub(key) {
  if (!key) return;
  const data = {};
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (_isClubScoped(k)) data[k] = localStorage.getItem(k); }
  try { localStorage.setItem('gkhub_clubdata_' + key, JSON.stringify(data)); } catch (e) {}
}
function _clearClubScoped() {
  const rm = [];
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (_isClubScoped(k)) rm.push(k); }
  rm.forEach(k => localStorage.removeItem(k));
}
function _switchToClub(key) {
  const cur = localStorage.getItem('gkhub_club_key') || '';
  if (cur) _snapshotClub(cur);                     // guarda o clube atual
  _clearClubScoped();                              // limpa dados do atual
  try { const raw = localStorage.getItem('gkhub_clubdata_' + key); if (raw) { const d = JSON.parse(raw); Object.entries(d).forEach(([k, v]) => localStorage.setItem(k, v)); } } catch (e) {}
  localStorage.setItem('gkhub_club_key', key);
  try { logAudit('Clube', 'Trocou de clube'); } catch (e) {}
  toast('Trocando de clube… recarregando.', 'success');
  setTimeout(() => location.reload(), 700);
}
function switchClub(key) {
  if (key === (localStorage.getItem('gkhub_club_key') || '')) { closeModal('clubmgr-modal'); return; }
  if (!confirm('Trocar para este clube? Seu clube atual fica guardado e você pode voltar quando quiser.')) return;
  _switchToClub(key);
}
function criarClube() {
  const nome = (prompt('Nome do novo clube:') || '').trim();
  if (!nome) return;
  const key = _novoCodigoClube();   // mesma credencial forte do clube inicial
  _clubRegister(key, nome);
  const cur = localStorage.getItem('gkhub_club_key') || '';
  if (cur) _snapshotClub(cur);
  _clearClubScoped();                              // novo clube começa vazio
  localStorage.setItem('gkhub_club_key', key);
  localStorage.setItem('gkhub_club_settings', JSON.stringify({ nome, display: nome }));
  localStorage.removeItem('gkhub_onboarded');      // roda o onboarding no novo clube
  try { logAudit('Clube', 'Criou o clube ' + nome); } catch (e) {}
  toast('Clube "' + nome + '" criado! Recarregando…', 'success');
  setTimeout(() => location.reload(), 700);
}
function renomearClube(key) {
  const list = _clubList(); const c = list.find(x => x.key === key); if (!c) return;
  const nome = (prompt('Novo nome do clube:', c.nome) || '').trim(); if (!nome) return;
  c.nome = nome; localStorage.setItem('gkhub_clubs', JSON.stringify(list));
  if (key === (localStorage.getItem('gkhub_club_key') || '')) { const s = clubSettings(); s.nome = nome; s.display = nome; localStorage.setItem('gkhub_club_settings', JSON.stringify(s)); try { applyClubBranding(); } catch (e) {} }
  renderClubManager();
}
function removerClube(key) {
  const cur = localStorage.getItem('gkhub_club_key') || '';
  if (key === cur) { toast('Não dá para remover o clube ativo. Troque para outro primeiro.', 'error'); return; }
  if (!confirm('Remover este clube DESTE aparelho? Os dados na nuvem continuam; você pode voltar pelo código. Continuar?')) return;
  localStorage.setItem('gkhub_clubs', JSON.stringify(_clubList().filter(c => c.key !== key)));
  try { localStorage.removeItem('gkhub_clubdata_' + key); } catch (e) {}
  renderClubManager();
}
function renderClubManager() {
  // Garante que o clube atual esteja no registro
  const cur = localStorage.getItem('gkhub_club_key') || (typeof _cloudClubKey === 'function' ? _cloudClubKey() : '');
  if (cur) _clubRegister(cur, (clubSettings().nome || _clubList().find(c => c.key === cur)?.nome || 'Meu Clube'));
  let m = document.getElementById('clubmgr-modal');
  if (!m) { m = document.createElement('div'); m.id = 'clubmgr-modal'; m.className = 'modal-backdrop'; document.body.appendChild(m); }
  const list = _clubList();
  const rows = list.map(c => {
    const active = c.key === cur;
    return `<div style="display:flex;align-items:center;gap:8px;border:1px solid ${active ? 'var(--primary)' : 'var(--border)'};border-radius:10px;padding:10px 12px;margin-bottom:8px;">
      <span style="width:8px;height:8px;border-radius:50%;background:${active ? 'var(--primary)' : 'var(--muted)'};flex-shrink:0;"></span>
      <div style="flex:1;min-width:0;"><div style="font-weight:700;font-size:14px;">${_esc(c.nome)}</div><div style="font-size:10px;color:var(--muted);word-break:break-all;">${_esc(c.key)}</div></div>
      ${active ? '<span style="font-size:10px;font-weight:800;color:#34D399;">ATUAL</span>'
        : `<button class="btn btn-primary btn-sm" onclick="switchClub('${_esc(c.key)}')">Entrar</button>`}
      <button class="btn btn-ghost btn-sm" onclick="renomearClube('${_esc(c.key)}')" title="Renomear" style="padding:4px 8px;">✎</button>
      ${active ? '' : `<button class="btn btn-ghost btn-sm" onclick="removerClube('${_esc(c.key)}')" title="Remover deste aparelho" style="padding:4px 8px;color:var(--error);">×</button>`}
    </div>`;
  }).join('');
  m.innerHTML = `
    <div class="modal" style="max-width:480px;">
      <div class="modal-header"><span class="modal-title"><svg class=ic><use href=#i-bank></use></svg> Meus Clubes</span><button class="modal-close" onclick="closeModal('clubmgr-modal')">&times;</button></div>
      <div class="modal-body">
        <div style="display:flex;gap:8px;margin-bottom:14px;">
          <button class="btn btn-primary" style="flex:1;" onclick="criarClube()">+ Criar clube</button>
          <button class="btn btn-secondary" style="flex:1;" onclick="joinClubKey()"><svg class=ic><use href=#i-key></use></svg> Entrar por código</button>
        </div>
        ${rows || '<div style="color:var(--muted);font-size:13px;">Nenhum clube ainda.</div>'}
        <div style="font-size:11px;color:var(--muted);margin-top:8px;line-height:1.5;">Cada clube tem seus próprios dados, isolados. Ao trocar, o clube atual fica guardado neste aparelho e sincronizado na nuvem pelo código.</div>
      </div>
    </div>`;
  openModal('clubmgr-modal');
}
// ═══════════════════════════════════════════════════════════
// ONBOARDING — assistente de primeira vez (clube → 1ª goleira)
// ═══════════════════════════════════════════════════════════
let _onb = { step: 1, nome: '', cor: '#E11D2A', escudo: '', gkNome: '', modalidade: 'futsal', naipe: 'feminino' };
function startOnboarding() {
  const c = clubSettings();
  _onb = { step: 1, nome: c.nome || '', cor: c.cor1 || '#E11D2A', escudo: c.escudo || '', gkNome: '', modalidade: 'futsal', naipe: 'feminino' };
  let m = document.getElementById('onb-modal');
  if (!m) { m = document.createElement('div'); m.id = 'onb-modal'; m.className = 'modal-backdrop'; document.body.appendChild(m); }
  renderOnb();
  openModal('onb-modal');
}
function _onbCapture() {
  const g = id => document.getElementById(id);
  if (g('onb-nome')) _onb.nome = g('onb-nome').value.trim();
  if (g('onb-cor')) _onb.cor = g('onb-cor').value;
  if (g('onb-gk-nome')) _onb.gkNome = g('onb-gk-nome').value.trim();
  if (g('onb-mod')) _onb.modalidade = g('onb-mod').value;
  if (g('onb-naipe')) _onb.naipe = g('onb-naipe').value;
}
function onbNext() { _onbCapture(); if (_onb.step === 1 && !_onb.nome) { toast('Informe o nome do clube.', 'error'); return; } _onb.step++; renderOnb(); }
function onbBack() { _onbCapture(); _onb.step--; renderOnb(); }
function onbSkip() { localStorage.setItem('gkhub_onboarded', '1'); closeModal('onb-modal'); }
function onbUploadEscudo(input) {
  const f = input.files && input.files[0];
  if (!_fileGuard(f)) { input.value = ''; return; }
  _onbCapture();
  const r = new FileReader();
  r.onload = () => { if (typeof openCropModal === 'function') openCropModal(r.result, 'onbescudo'); };
  r.readAsDataURL(f); input.value = '';
}
function onbFinish() {
  _onbCapture();
  const c = clubSettings();
  const merged = { ...c, nome: _onb.nome, display: _onb.nome, cor1: _onb.cor, escudo: _onb.escudo || c.escudo || '' };
  localStorage.setItem('gkhub_club_settings', JSON.stringify(merged));
  try { applyClubBranding(); } catch (e) {}
  try { _pushClubInfo(merged); } catch (e) {}
  if (_onb.gkNome) {
    const gk = { id: uid(), nome: _onb.gkNome, modalidade: _onb.modalidade, naipe: _onb.naipe, equipe: _onb.nome };
    const list = DB.goleiras; list.push(gk); DB.saveGoleiras(list);
    try { cloudSet('goleiras', gk); } catch (e) {}
  }
  localStorage.setItem('gkhub_onboarded', '1');
  try { logAudit('Onboarding', 'Concluiu a configuração inicial'); } catch (e) {}
  closeModal('onb-modal');
  try { updateGoleiraSelects(); refreshDashboard(); } catch (e) {}
  toast('Tudo pronto! Bem-vindo(a) ao GK Hub 🧤', 'success');
}
function renderOnb() {
  const m = document.getElementById('onb-modal'); if (!m) return;
  const dots = [1, 2, 3].map(s => `<span style="width:8px;height:8px;border-radius:50%;background:${s === _onb.step ? 'var(--primary)' : 'var(--border-h)'};display:inline-block;"></span>`).join(' ');
  let body = '';
  if (_onb.step === 1) {
    body = `
      <p style="font-size:13px;color:var(--muted);margin-bottom:14px;">Vamos configurar o seu clube. Leva 1 minuto.</p>
      <div class="form-group" style="margin-bottom:12px;"><label class="form-label">Nome do clube *</label><input class="form-input" id="onb-nome" value="${_esc(_onb.nome)}" placeholder="Ex.: Associação Atlética"></div>
      <div style="display:flex;gap:14px;align-items:center;margin-bottom:6px;">
        <div style="width:64px;height:64px;border-radius:14px;overflow:hidden;background:var(--card-2);border:1px solid var(--border);display:flex;align-items:center;justify-content:center;font-size:26px;">${_onb.escudo ? `<img src="${_imgSrc(_onb.escudo)}" style="width:100%;height:100%;object-fit:cover;">` : '<svg class=ic><use href=#i-bank></use></svg>'}</div>
        <div>
          <label class="btn btn-secondary btn-sm" style="cursor:pointer;">Enviar escudo<input type="file" accept="image/*" style="display:none;" onchange="onbUploadEscudo(this)"></label>
          <div style="display:flex;align-items:center;gap:8px;margin-top:10px;"><label class="form-label" style="margin:0;">Cor:</label><input type="color" id="onb-cor" value="${_onb.cor}" style="width:46px;height:32px;border:none;background:none;"></div>
        </div>
      </div>`;
  } else if (_onb.step === 2) {
    body = `
      <p style="font-size:13px;color:var(--muted);margin-bottom:14px;">Cadastre sua primeira goleira (opcional — pode fazer depois).</p>
      <div class="form-group" style="margin-bottom:12px;"><label class="form-label">Nome do(a) goleiro(a)</label><input class="form-input" id="onb-gk-nome" value="${_esc(_onb.gkNome)}" placeholder="Ex.: Maria Silva"></div>
      <div style="display:flex;gap:10px;">
        <div class="form-group" style="flex:1;"><label class="form-label">Modalidade</label><select class="form-select" id="onb-mod"><option value="futsal" ${_onb.modalidade === 'futsal' ? 'selected' : ''}>Futsal</option><option value="beach" ${_onb.modalidade === 'beach' ? 'selected' : ''}>Beach Soccer</option></select></div>
        <div class="form-group" style="flex:1;"><label class="form-label">Naipe</label><select class="form-select" id="onb-naipe"><option value="feminino" ${_onb.naipe === 'feminino' ? 'selected' : ''}>Feminino</option><option value="masculino" ${_onb.naipe === 'masculino' ? 'selected' : ''}>Masculino</option></select></div>
      </div>`;
  } else {
    body = `
      <div style="text-align:center;padding:10px 0;">
        <div style="font-size:44px;"><svg class=ic><use href=#i-confetti></use></svg></div>
        <div style="font-size:16px;font-weight:800;margin:8px 0;">Tudo pronto, ${_esc(_onb.nome || 'treinador')}!</div>
        <p style="font-size:13px;color:var(--muted);line-height:1.6;">Seu clube está configurado. Agora você pode registrar partidas no <b>Match Center</b>, acompanhar o <b>GK Rating</b> e gerar relatórios.</p>
      </div>`;
  }
  const footer = _onb.step < 3
    ? `<button class="btn btn-ghost" onclick="onbSkip()">Pular</button>${_onb.step > 1 ? '<button class="btn btn-secondary" onclick="onbBack()">Voltar</button>' : ''}<button class="btn btn-primary" onclick="onbNext()">Continuar</button>`
    : `${'<button class="btn btn-secondary" onclick="onbBack()">Voltar</button>'}<button class="btn btn-primary" onclick="onbFinish()"><svg class=ic><use href=#i-rocket-launch></use></svg> Começar a usar</button>`;
  m.innerHTML = `
    <div class="modal" style="max-width:440px;">
      <div class="modal-header"><span class="modal-title"><svg class=ic><use href=#i-hand-waving></use></svg> Configuração inicial</span></div>
      <div class="modal-body">${body}<div style="text-align:center;margin-top:16px;">${dots}</div></div>
      <div class="modal-footer" style="display:flex;gap:8px;justify-content:flex-end;">${footer}</div>
    </div>`;
}

// Aviso único: mostra o código do clube e alerta para não usar de outro clube
// Marca que a pessoa já começou a mexer. O modal de boas-vindas é agendado
// para 2,5s depois do boot, então sem isto ele pula na frente de alguém que
// já estava digitando ou navegando — o pior momento possível para interromper.
let _jaInteragiu = false;
['pointerdown', 'keydown'].forEach(ev =>
  window.addEventListener(ev, () => { _jaInteragiu = true; }, { once: true, capture: true }));

function _maybeShowWelcome() {
  // Já começou a usar? Não rouba a tela. O código do clube continua à mão em
  // Clube → Código do clube, e o guia de primeiros passos cobre o resto.
  if (_jaInteragiu && !localStorage.getItem('gkhub_welcome_seen')) {
    try { localStorage.setItem('gkhub_welcome_seen', '1'); } catch (e) {}
    try { toast('Dica: o código do seu clube fica em Clube → Código do clube. Compartilhe só com a sua comissão.', 'info'); } catch (e) {}
    return;
  }
  if (document.getElementById('twofa-lock')) return;              // aguarda 2FA
  const _ov0 = document.getElementById('auth-overlay');
  if (_ov0 && !_ov0.classList.contains('hidden')) return;        // ainda no login
  // LGPD: sem muro de aceite. A Política/Termos fica acessível por link
  // (rodapé do login e card "Privacidade e LGPD" no Clube). O consentimento
  // do responsável continua sendo capturado no cadastro de cada atleta.
  // Assinatura: bloqueio suave quando o acesso expira (não afeta trial/ativo).
  try { if (_subEnforce()) return; } catch (e) {}
  // Primeiro acesso (sem clube e sem goleiras) → assistente de configuração
  if (!localStorage.getItem('gkhub_onboarded') && DB.goleiras.length === 0 && !(clubSettings().nome)) { startOnboarding(); return; }
  if (localStorage.getItem('gkhub_welcome_seen')) return;
  if (document.getElementById('twofa-lock')) return;              // aguarda 2FA
  const ov = document.getElementById('auth-overlay');
  if (ov && !ov.classList.contains('hidden')) return;            // ainda no login
  const key = _cloudClubKey();
  let m = document.getElementById('welcome-modal');
  if (!m) { m = document.createElement('div'); m.id = 'welcome-modal'; m.className = 'modal-backdrop'; document.body.appendChild(m); }
  m.innerHTML = `
    <div class="modal" style="max-width:460px;">
      <div class="modal-header"><span class="modal-title"><svg class=ic><use href=#i-hand-waving></use></svg> Bem-vindo(a) ao GK Hub</span></div>
      <div class="modal-body" style="font-size:13px;line-height:1.6;">
        <p>Este é o <b>código do SEU clube</b> na nuvem:</p>
        <div style="display:flex;gap:8px;align-items:center;margin:10px 0;">
          <code style="flex:1;background:var(--bg);padding:10px;border-radius:8px;font-size:14px;word-break:break-all;">${_esc(key)}</code>
          <button class="btn btn-secondary btn-sm" onclick="copyClubKey()">Copiar</button>
        </div>
        <div style="background:rgba(245,158,11,.10);border:1px solid rgba(245,158,11,.25);border-radius:10px;padding:12px;color:var(--text);">
          <svg class=ic><use href=#i-warning></use></svg> <b>Importante:</b><br>
          • Compartilhe este código <b>apenas com a sua comissão técnica</b>.<br>
          • <b>NÃO</b> insira o código de outro clube — cada clube tem o seu, e os dados <b>nunca se misturam</b>.
        </div>
      </div>
      <div class="modal-footer"><button class="btn btn-primary" onclick="_dismissWelcome()">Entendi</button></div>
    </div>`;
  openModal('welcome-modal');
}
function _dismissWelcome() { localStorage.setItem('gkhub_welcome_seen', '1'); closeModal('welcome-modal'); }

function rtdbPath(path) {
  return rtdbUrl + path + '.json';
}

// ═══════════════════════════════════════════════════════════
// TREINOS (Training Plus module) — Phase 2 dashboard
// ═══════════════════════════════════════════════════════════
let tpWorkloadChart = null;

function _tpUnwrap(x, fallback) {
  if (Array.isArray(x)) return x;
  if (x && typeof x === 'object' && 'data' in x) return x.data;
  return x != null ? x : fallback;
}

function _tpTeamId() {
  return (typeof _activeWorkspaceId !== 'undefined' && _activeWorkspaceId) || '';
}

const TP_STATUS_LABEL = {
  scheduled: 'Agendado', ongoing: 'Em andamento', finished: 'Concluído', cancelled: 'Cancelado',
};
const TP_STATUS_COLOR = {
  scheduled: 'var(--muted)', ongoing: 'var(--warning,#f59e0b)', finished: 'var(--success)', cancelled: '#ef4444',
};
const TP_BLOCK_TYPES = [
  { v: 'warmup', l: 'Aquecimento' }, { v: 'technical', l: 'Parte Técnica' },
  { v: 'physical', l: 'Parte Física' }, { v: 'tactical', l: 'Parte Tática' },
  { v: 'game', l: 'Jogo Aplicado' }, { v: 'stretching', l: 'Alongamento' },
];
const TP_BLOCK_LABEL = TP_BLOCK_TYPES.reduce((m, b) => (m[b.v] = b.l, m), {});

const TP_EX_CATEGORIES = [
  { v: 'reflex', l: 'Reflexo' }, { v: 'aerial', l: 'Bola aérea' },
  { v: 'lateral_dive', l: 'Mergulho lateral' }, { v: 'positioning', l: 'Posicionamento' },
  { v: 'goal_exit', l: 'Saída do gol' }, { v: 'one_v_one', l: '1x1' },
  { v: 'short_distribution', l: 'Reposição curta' }, { v: 'long_distribution', l: 'Reposição longa' },
  { v: 'communication', l: 'Comunicação' }, { v: 'decision_making', l: 'Tomada de decisão' },
  { v: 'coordination', l: 'Coordenação' }, { v: 'agility', l: 'Agilidade' },
  { v: 'explosiveness', l: 'Explosão' }, { v: 'endurance', l: 'Resistência' },
];
const TP_EX_LABEL = TP_EX_CATEGORIES.reduce((m, c) => (m[c.v] = c.l, m), {});

const TP_ATT_STATUS = [
  { v: 'present', l: 'Presente', c: 'var(--success)' },
  { v: 'partial', l: 'Parcial', c: 'var(--warning,#f59e0b)' },
  { v: 'absent', l: 'Ausente', c: '#ef4444' },
  { v: 'injured', l: 'Lesionada', c: '#a855f7' },
];
const TP_EVAL_FUNDAMENTALS = {
  technical: ['Reflexo', 'Saída de gol', 'Jogo de pés', 'Reposição', 'Bola aérea', '1x1'],
  physical: ['Explosão', 'Agilidade', 'Resistência', 'Força'],
  mental: ['Concentração', 'Comunicação', 'Tomada de decisão', 'Confiança'],
};
const TP_EVAL_GROUP_LABEL = { technical: 'Técnico', physical: 'Físico', mental: 'Mental' };

/* ═══════════════════════════════════════════════════════════════════════
   TREINOS+ LOCAL — substitui o backend (NestJS/Postgres) por armazenamento
   no aparelho + Firebase (mesmo padrão do resto do app). As chamadas
   api.*('/training-plus/...') são interceptadas em apiRequest e atendidas
   aqui, devolvendo os mesmos formatos que a tela espera. Funciona offline
   e sincroniza entre aparelhos pela nuvem (coleções em _NEW_SYNC).
   ═══════════════════════════════════════════════════════════════════════ */
function _tpNewId() { return 'tp' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function _tpAll(col) { return DB.load(col) || []; }
function _tpSaveAll(col, arr) { DB.save(col, arr); }

function _tpDashboard(teamId) {
  let s = _tpAll('tp_sessions');
  if (teamId) s = s.filter(x => !x.teamId || x.teamId === teamId);
  const finished = s.filter(x => x.status === 'finished').length;
  let attP = 0, attT = 0;
  s.forEach(x => (x.attendance || []).forEach(a => { attT++; if (a.status === 'present') attP++; else if (a.status === 'partial') attP += 0.5; }));
  let evSum = 0, evN = 0;
  s.forEach(x => (x.evaluations || []).forEach(e => ['technical', 'physical', 'mental'].forEach(g => Object.values(e[g] || {}).forEach(v => { if (typeof v === 'number') { evSum += v; evN++; } }))));
  let rSum = 0, rN = 0;
  s.forEach(x => (x.rpe || []).forEach(r => { if (typeof r.value === 'number') { rSum += r.value; rN++; } }));
  const now = Date.now(), wk = 7 * 864e5;
  let weekly = 0;
  s.forEach(x => {
    const d = x.date ? new Date(x.date + 'T00:00:00').getTime() : 0;
    if (d && (now - d) <= wk && d <= now + 864e5) {
      const rl = (x.rpe || []).reduce((a, r) => a + (r.workload || 0), 0);
      weekly += rl || ((x.durationMinutes || 0) * (x.plannedIntensity || 0));
    }
  });
  const today = new Date().toISOString().slice(0, 10);
  const next = s.filter(x => x.date && x.date >= today && x.status !== 'cancelled' && x.status !== 'finished')
    .sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')))[0] || null;
  return {
    totalSessions: s.length, finishedSessions: finished,
    attendanceRate: attT ? Math.round((attP / attT) * 100) : null,
    avgEvaluation: evN ? +(evSum / evN).toFixed(1) : null,
    avgRpe: rN ? +(rSum / rN).toFixed(1) : null,
    weeklyWorkload: Math.round(weekly), nextSession: next,
  };
}

// ACWR — relação carga aguda (7 dias) / crônica (média semanal de 28 dias).
// Base científica de prevenção de lesão: fora da "zona ideal" = mais risco.
function _tpACWR(gkId) {
  const s = _tpAll('tp_sessions');
  const now = Date.now(), D = 864e5;
  let acute = 0, chronic28 = 0;
  s.forEach(x => {
    if (!x.date) return;
    const d = new Date(x.date + 'T00:00:00').getTime();
    if (isNaN(d) || d > now) return;
    const age = now - d;
    const load = (x.rpe || []).filter(r => r.goalkeeperId === gkId)
      .reduce((a, r) => a + (r.workload || ((x.durationMinutes || 0) * (r.value || 0))), 0);
    if (!load) return;
    if (age <= 7 * D) acute += load;
    if (age <= 28 * D) chronic28 += load;
  });
  const chronic = chronic28 / 4; // média semanal das últimas 4 semanas
  if (!chronic) return { ratio: null, status: 'Sem dados', color: 'var(--muted)', acute: Math.round(acute), chronic: 0 };
  const ratio = +(acute / chronic).toFixed(2);
  let status, color;
  if (ratio < 0.8) { status = 'Subcarga'; color = '#3B82F6'; }
  else if (ratio <= 1.3) { status = 'Ideal'; color = '#10B981'; }
  else if (ratio <= 1.5) { status = 'Atenção'; color = '#F59E0B'; }
  else { status = 'Risco alto'; color = '#EF4444'; }
  return { ratio, status, color, acute: Math.round(acute), chronic: Math.round(chronic) };
}

function _tpGkSummary(gkId) {
  const s = _tpAll('tp_sessions').slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  let presP = 0, presT = 0, rSum = 0, rN = 0, wl = 0;
  const tg = { technical: [], physical: [], mental: [] };
  const recentEvaluations = [];
  s.forEach(x => {
    const att = (x.attendance || []).find(a => a.goalkeeperId === gkId);
    if (att) { presT++; if (att.status === 'present') presP++; else if (att.status === 'partial') presP += 0.5; }
    (x.rpe || []).forEach(r => { if (r.goalkeeperId === gkId && typeof r.value === 'number') { rSum += r.value; rN++; wl += (r.workload || 0); } });
    const ev = (x.evaluations || []).find(e => e.goalkeeperId === gkId);
    if (ev) {
      recentEvaluations.push({ technical: ev.technical || {}, physical: ev.physical || {}, mental: ev.mental || {} });
      ['technical', 'physical', 'mental'].forEach(g => { const vs = Object.values(ev[g] || {}).filter(n => typeof n === 'number'); if (vs.length) tg[g].push(vs.reduce((a, b) => a + b, 0) / vs.length); });
    }
  });
  const avg = arr => arr.length ? +(arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1) : null;
  const trainings = presT;
  const goals = _tpAll('tp_goals').filter(g => g.goalkeeperId === gkId);
  return {
    trainings, attendanceRate: presT ? Math.round((presP / presT) * 100) : 0,
    avgTechnical: avg(tg.technical), avgPhysical: avg(tg.physical), avgMental: avg(tg.mental),
    avgRpe: rN ? +(rSum / rN).toFixed(1) : null, accumulatedWorkload: Math.round(wl),
    recentEvaluations: recentEvaluations.slice(0, 12), goals,
    acwr: _tpACWR(gkId),
  };
}

async function _tpLocalApi(method, path, body) {
  method = (method || 'GET').toUpperCase();
  body = body || {};
  const [rawPath, qs] = String(path).split('?');
  const p = rawPath.replace(/^\/training-plus/, '');
  const q = new URLSearchParams(qs || '');
  let m;

  if (p === '/dashboard') return _tpDashboard(q.get('teamId'));

  if (p === '/sessions' && method === 'GET') {
    let s = _tpAll('tp_sessions');
    const teamId = q.get('teamId'); if (teamId) s = s.filter(x => !x.teamId || x.teamId === teamId);
    const from = q.get('from'), to = q.get('to'), status = q.get('status');
    if (from) s = s.filter(x => x.date && x.date >= from);
    if (to) s = s.filter(x => x.date && x.date <= to);
    if (status) s = s.filter(x => (x.status || 'scheduled') === status);
    return s;
  }
  if (p === '/sessions' && method === 'POST') {
    const arr = _tpAll('tp_sessions');
    const sess = {
      id: _tpNewId(), status: 'scheduled', attendance: [], rpe: [], evaluations: [], blocks: [],
      createdAt: new Date().toISOString(), teamId: body.teamId || undefined,
      title: body.title, date: body.date, time: body.time, location: body.location, category: body.category,
      objective: body.objective, durationMinutes: body.durationMinutes || 0, plannedIntensity: body.plannedIntensity || 0,
    };
    arr.push(sess); _tpSaveAll('tp_sessions', arr); return sess;
  }

  if (p === '/exercises' && method === 'GET') {
    let ex = _tpAll('tp_exercises');
    const teamId = q.get('teamId'); if (teamId) ex = ex.filter(x => !x.teamId || x.teamId === teamId);
    const search = (q.get('search') || '').toLowerCase(); if (search) ex = ex.filter(x => (x.name || '').toLowerCase().includes(search));
    return ex;
  }
  if (p === '/exercises' && method === 'POST') {
    const arr = _tpAll('tp_exercises');
    const ex = { id: _tpNewId(), teamId: body.teamId || undefined, name: body.name, category: body.category, objective: body.objective, materials: body.materials, estimatedMinutes: body.estimatedMinutes, difficulty: body.difficulty };
    arr.push(ex); _tpSaveAll('tp_exercises', arr); return ex;
  }
  if ((m = p.match(/^\/exercises\/(.+)$/)) && method === 'DELETE') {
    _tpSaveAll('tp_exercises', _tpAll('tp_exercises').filter(x => x.id !== m[1])); return { ok: true };
  }

  if ((m = p.match(/^\/goalkeeper\/(.+)\/summary$/)) && method === 'GET') return _tpGkSummary(m[1]);

  if (p === '/goals' && method === 'POST') {
    const arr = _tpAll('tp_goals');
    const g = { id: _tpNewId(), goalkeeperId: body.goalkeeperId, title: body.title, fundamental: body.fundamental, progress: body.progress || 0, status: body.status || 'active' };
    arr.push(g); _tpSaveAll('tp_goals', arr); return g;
  }
  if ((m = p.match(/^\/goals\/(.+)$/)) && method === 'PATCH') {
    const arr = _tpAll('tp_goals'); const i = arr.findIndex(x => x.id === m[1]);
    if (i < 0) throw new Error('TP 404'); arr[i] = { ...arr[i], ...body }; _tpSaveAll('tp_goals', arr); return arr[i];
  }
  if ((m = p.match(/^\/goals\/(.+)$/)) && method === 'DELETE') {
    _tpSaveAll('tp_goals', _tpAll('tp_goals').filter(x => x.id !== m[1])); return { ok: true };
  }

  if ((m = p.match(/^\/sessions\/([^/]+)\/attendance$/)) && method === 'POST') {
    const arr = _tpAll('tp_sessions'); const i = arr.findIndex(x => x.id === m[1]); if (i < 0) throw new Error('TP 404');
    arr[i].attendance = (body.entries || []).map(e => ({ goalkeeperId: e.goalkeeperId, status: e.status }));
    _tpSaveAll('tp_sessions', arr); return arr[i].attendance;
  }
  if ((m = p.match(/^\/sessions\/([^/]+)\/rpe$/)) && method === 'POST') {
    const arr = _tpAll('tp_sessions'); const i = arr.findIndex(x => x.id === m[1]); if (i < 0) throw new Error('TP 404');
    const dur = arr[i].durationMinutes || 0; const rpe = arr[i].rpe || [];
    const j = rpe.findIndex(r => r.goalkeeperId === body.goalkeeperId);
    const rec = { goalkeeperId: body.goalkeeperId, value: body.value, workload: dur * (body.value || 0) };
    if (j >= 0) rpe[j] = rec; else rpe.push(rec);
    arr[i].rpe = rpe; _tpSaveAll('tp_sessions', arr); return rec;
  }
  if ((m = p.match(/^\/sessions\/([^/]+)\/evaluation$/)) && method === 'POST') {
    const arr = _tpAll('tp_sessions'); const i = arr.findIndex(x => x.id === m[1]); if (i < 0) throw new Error('TP 404');
    const evs = arr[i].evaluations || []; const j = evs.findIndex(e => e.goalkeeperId === body.goalkeeperId);
    const rec = { goalkeeperId: body.goalkeeperId, technical: body.technical || {}, physical: body.physical || {}, mental: body.mental || {}, date: arr[i].date };
    if (j >= 0) evs[j] = rec; else evs.push(rec);
    arr[i].evaluations = evs; _tpSaveAll('tp_sessions', arr); return rec;
  }
  if ((m = p.match(/^\/sessions\/([^/]+)\/blocks$/)) && method === 'POST') {
    const arr = _tpAll('tp_sessions'); const i = arr.findIndex(x => x.id === m[1]); if (i < 0) throw new Error('TP 404');
    arr[i].blocks = (body.blocks || []).map((b, k) => ({ type: b.type, plannedMinutes: b.plannedMinutes || 0, objective: b.objective, order: b.order != null ? b.order : k }));
    _tpSaveAll('tp_sessions', arr); return arr[i];
  }
  if ((m = p.match(/^\/sessions\/([^/]+)$/))) {
    const arr = _tpAll('tp_sessions'); const i = arr.findIndex(x => x.id === m[1]);
    if (method === 'GET') { if (i < 0) throw new Error('TP 404'); return arr[i]; }
    if (method === 'PATCH') { if (i < 0) throw new Error('TP 404'); arr[i] = { ...arr[i], ...body }; _tpSaveAll('tp_sessions', arr); return arr[i]; }
    if (method === 'DELETE') { _tpSaveAll('tp_sessions', arr.filter(x => x.id !== m[1])); return { ok: true }; }
  }
  throw new Error('TP local: rota não suportada ' + method + ' ' + p);
}

let _tpExercisesCache = [];

async function renderTpExercises() {
  const el = document.getElementById('tp-exercises');
  if (!el) return;
  const teamId = _tpTeamId();
  const search = (document.getElementById('tp-ex-search')?.value || '').trim();
  const params = [];
  if (teamId) params.push('teamId=' + encodeURIComponent(teamId));
  if (search) params.push('search=' + encodeURIComponent(search));
  const q = params.length ? '?' + params.join('&') : '';
  let list = [];
  try { list = _tpUnwrap(await api.get('/training-plus/exercises' + q), []) || []; } catch (e) { list = []; }
  // Junta exercícios salvos offline (aguardando servidor).
  const _pendEx = _tpPendingList('exercises').map(p => ({ ...p.payload, id: p.localId, _pending: true }));
  list = _pendEx.concat(list);
  _tpExercisesCache = list;
  if (!list.length) {
    el.innerHTML = '<div style="color:var(--muted);font-size:13px;padding:16px 0;">Nenhum exercício cadastrado.</div>';
    return;
  }
  el.innerHTML = '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px;">' +
    list.map(x => `
      <div class="stat-card" style="padding:12px;">
        <div style="display:flex;justify-content:space-between;gap:6px;align-items:start;">
          <div style="font-weight:700;font-size:14px;">${_esc(x.name || 'Exercício')}${(x._pending || _tpIsLocal(x.id)) ? ' <span style="font-size:11px;color:var(--warning);font-weight:600;"><svg class=ic><use href=#i-download-simple></use></svg> no aparelho</span>' : ''}</div>
          <button class="btn btn-ghost btn-sm" style="color:#ef4444;padding:2px 6px;" onclick="tpDeleteExercise('${_esc(x.id)}')">✕</button>
        </div>
        <div style="font-size:11px;color:var(--muted);margin-top:2px;">${_esc(TP_EX_LABEL[x.category] || x.category || '—')}${x.estimatedMinutes ? ' · ' + x.estimatedMinutes + ' min' : ''}${x.difficulty ? ' · dif. ' + x.difficulty : ''}</div>
        ${x.objective ? `<div style="font-size:12px;margin-top:6px;">${_esc(x.objective)}</div>` : ''}
        ${x.materials ? `<div style="font-size:11px;color:var(--muted);margin-top:4px;">🎒 ${_esc(x.materials)}</div>` : ''}
      </div>`).join('') + '</div>';
}

function openTpExerciseForm() {
  let modal = document.getElementById('tp-exercise-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'tp-exercise-modal';
    modal.className = 'modal-backdrop';
    modal.innerHTML = `
      <div class="modal" style="max-width:480px;">
        <div class="modal-header">
          <span class="modal-title">Novo exercício</span>
          <button class="modal-close" onclick="closeModal('tp-exercise-modal')">&times;</button>
        </div>
        <div class="modal-body" style="display:grid;gap:12px;">
          <div><label class="form-label">Nome</label><input id="tp-ex-name" class="form-input"></div>
          <div><label class="form-label">Categoria</label>
            <select id="tp-ex-category" class="form-input">${TP_EX_CATEGORIES.map(c => `<option value="${c.v}">${c.l}</option>`).join('')}</select>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
            <div><label class="form-label">Duração (min)</label><input id="tp-ex-minutes" type="number" min="0" class="form-input" value="10"></div>
            <div><label class="form-label">Dificuldade (1-5)</label><input id="tp-ex-difficulty" type="number" min="1" max="5" class="form-input" value="3"></div>
          </div>
          <div><label class="form-label">Objetivo</label><input id="tp-ex-objective" class="form-input"></div>
          <div><label class="form-label">Materiais</label><input id="tp-ex-materials" class="form-input" placeholder="Ex.: cones, bolas"></div>
          <div><label class="form-label">Descrição</label><textarea id="tp-ex-description" class="form-input" rows="2"></textarea></div>
        </div>
        <div class="modal-footer" style="display:flex;justify-content:flex-end;gap:8px;">
          <button class="btn btn-secondary" onclick="closeModal('tp-exercise-modal')">Cancelar</button>
          <button class="btn btn-primary" onclick="createTpExercise()">Salvar</button>
        </div>
      </div>`;
    document.body.appendChild(modal);
  }
  ['name', 'objective', 'materials', 'description'].forEach(f => { const el = document.getElementById('tp-ex-' + f); if (el) el.value = ''; });
  const _exCat = document.getElementById('tp-ex-category'); if (_exCat) _exCat.selectedIndex = 0;
  const _exMin = document.getElementById('tp-ex-minutes'); if (_exMin) _exMin.value = '10';
  const _exDif = document.getElementById('tp-ex-difficulty'); if (_exDif) _exDif.value = '3';
  openModal('tp-exercise-modal');
}

async function createTpExercise() {
  const val = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
  const name = val('tp-ex-name');
  if (!name) { toast('Informe o nome do exercício.', 'error'); return; }
  const body = {
    teamId: _tpTeamId() || undefined,
    name,
    category: document.getElementById('tp-ex-category')?.value,
    estimatedMinutes: parseInt(val('tp-ex-minutes'), 10) || undefined,
    difficulty: parseInt(val('tp-ex-difficulty'), 10) || undefined,
    objective: val('tp-ex-objective') || undefined,
    materials: val('tp-ex-materials') || undefined,
    description: val('tp-ex-description') || undefined,
  };
  try {
    toast('Salvando exercício…', 'info');
    await api.post('/training-plus/exercises', body);
    closeModal('tp-exercise-modal');
    toast('Exercício criado!', 'success');
    renderTpExercises();
  } catch (e) {
    _tpPendingAdd('exercises', body);
    closeModal('tp-exercise-modal');
    toast('Sem servidor agora — exercício salvo no aparelho. Sincroniza sozinho quando o servidor voltar.', 'info');
    renderTpExercises();
  }
}

async function tpDeleteExercise(id) {
  if (!confirm('Excluir este exercício?')) return;
  if (_tpIsLocal(id)) {   // ainda não sincronizado — remove só da fila local
    _tpPendingRemove('exercises', id);
    toast('Exercício removido do aparelho.', 'success');
    renderTpExercises();
    return;
  }
  try { await api.delete('/training-plus/exercises/' + id); toast('Exercício excluído.', 'success'); renderTpExercises(); }
  catch (e) { toast('Não foi possível excluir.', 'error'); }
}

// Calendar state — sessions cache for the current view + month offset
let _tpSessionsCache = [];
let _tpCalOffset = 0; // months from current

function _tpMonthDate() {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth() + _tpCalOffset, 1);
}

function tpCalMove(delta) {
  _tpCalOffset += delta;
  tpRenderCalendar();
}

function tpRenderCalendar() {
  const title = document.getElementById('tp-cal-title');
  const grid = document.getElementById('tp-calendar');
  if (!grid) return;
  const base = _tpMonthDate();
  const year = base.getFullYear(), month = base.getMonth();
  const MONTHS = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
  if (title) title.textContent = MONTHS[month] + ' ' + year;

  // Merge two event kinds by yyyy-mm-dd: training sessions + matches (jogos).
  const byDay = {};
  const push = (key, ev) => { (byDay[key] = byDay[key] || []).push(ev); };
  _tpSessionsCache.forEach(s => {
    if (!s.date) return;
    push(String(s.date).slice(0, 10), {
      kind: 'training',
      color: TP_STATUS_COLOR[s.status] || 'var(--muted)',
      label: s.title || 'Treino',
      onclick: `tpOpenSession('${_esc(s.id)}')`,
    });
  });
  const partidas = (typeof DB !== 'undefined' && DB.partidas) ? DB.partidas : [];
  partidas.forEach(p => {
    if (!p.data) return;
    const played = (p.gf != null && p.gc != null);
    const label = 'vs ' + (p.adversario || 'Adversário') + (played ? ` (${p.gf}×${p.gc})` : '');
    push(String(p.data).slice(0, 10), {
      kind: 'match',
      color: '#00D4FF',
      label,
      onclick: `tpOpenMatchFromCalendar('${_esc(p.id)}')`,
    });
  });

  const firstDow = new Date(year, month, 1).getDay(); // 0=Sun
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const DOW = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
  const pad = (n) => String(n).padStart(2, '0');

  let cells = DOW.map(d => `<div style="text-align:center;font-size:11px;color:var(--muted);font-weight:600;padding:4px 0;">${d}</div>`).join('');
  for (let i = 0; i < firstDow; i++) cells += '<div></div>';
  for (let day = 1; day <= daysInMonth; day++) {
    const key = `${year}-${pad(month + 1)}-${pad(day)}`;
    const list = byDay[key] || [];
    const chips = list.slice(0, 3).map(ev =>
      `<div onclick="event.stopPropagation();${ev.onclick}" title="${_esc(ev.label)}" style="cursor:pointer;display:flex;align-items:center;gap:4px;font-size:11px;line-height:1.3;padding:1px 3px;border-radius:4px;background:var(--bg);margin-top:2px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;">
        <span style="flex:none;">${ev.kind === 'match' ? '<svg class=ic><use href=#i-soccer-ball></use></svg>' : `<span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${ev.color};"></span>`}</span>
        <span style="overflow:hidden;text-overflow:ellipsis;color:${ev.kind === 'match' ? '#00D4FF' : 'inherit'};">${_esc(ev.label)}</span>
      </div>`).join('');
    cells += `<div style="min-height:56px;border:1px solid var(--border,#2a2a3a);border-radius:8px;padding:4px;">
      <div style="font-size:12px;font-weight:600;">${day}</div>
      ${chips}
      ${list.length > 3 ? `<div style="font-size:11px;color:var(--muted);margin-top:2px;">+${list.length - 3}</div>` : ''}
    </div>`;
  }
  grid.style.display = 'grid';
  grid.style.gridTemplateColumns = 'repeat(7,1fr)';
  grid.style.gap = '4px';
  grid.innerHTML = cells;

  // Legend
  const legend = document.getElementById('tp-cal-legend');
  if (legend) legend.innerHTML = `
    <span style="display:inline-flex;align-items:center;gap:4px;"><span style="width:8px;height:8px;border-radius:50%;background:var(--success);display:inline-block;"></span>Treino concluído</span>
    <span style="display:inline-flex;align-items:center;gap:4px;"><span style="width:8px;height:8px;border-radius:50%;background:var(--muted);display:inline-block;"></span>Treino agendado</span>
    <span style="display:inline-flex;align-items:center;gap:4px;"><svg class=ic><use href=#i-soccer-ball></use></svg> Jogo</span>`;
}

// Open a match from the training calendar: jump to Partidas and open its editor.
function tpOpenMatchFromCalendar(id) {
  if (typeof navigate === 'function') navigate('partidas');
  if (typeof editarPartida === 'function') editarPartida(id);
}

async function renderTreinos() {
  const teamId = _tpTeamId();
  const q = teamId ? ('?teamId=' + encodeURIComponent(teamId)) : '';
  const kpis = document.getElementById('tp-kpis');
  const nextEl = document.getElementById('tp-next');
  const sessEl = document.getElementById('tp-sessions');
  if (kpis) kpis.innerHTML = _skelLines(3, ['100%','88%','76%']);

  // Treinos+ é local (aparelho + Firebase). Absorve qualquer item de fila antiga.
  try { await _tpFlushPending(); } catch (e) {}

  let dash = {}, sessions = [], dashFailed = false;
  try {
    dash = _tpUnwrap(await api.get('/training-plus/dashboard' + q), {}) || {};
  } catch (e) { dashFailed = true; }
  try {
    sessions = _tpUnwrap(await api.get('/training-plus/sessions' + q), []) || [];
  } catch (e) { sessions = []; }
  // Junta as sessões salvas offline (aguardando servidor).
  const _pendSess = _tpPendingList('sessions').map(p => ({ ...p.payload, id: p.localId, _pending: true, status: 'scheduled' }));
  sessions = _pendSess.concat(sessions);
  _tpSessionsCache = sessions;
  _tpDashCache = dash;
  tpRenderCalendar();
  renderTpExercises();
  tpRenderCorrelation(sessions);
  tpRenderInsights(dash, sessions);

  // KPI cards
  const pct = (v) => (v == null ? '—' : Math.round(v) + '%');
  const num = (v) => (v == null ? '—' : (Math.round(v * 10) / 10));
  const cards = [
    { label: 'Sessões totais', value: dash.totalSessions ?? 0 },
    { label: 'Concluídas', value: dash.finishedSessions ?? 0 },
    { label: 'Presença média', value: pct(dash.attendanceRate) },
    { label: 'Avaliação média', value: num(dash.avgEvaluation) },
    { label: 'PSE média', value: num(dash.avgRpe) },
    { label: 'Carga semanal', value: dash.weeklyWorkload ?? 0 },
  ];
  if (kpis) {
    const _pc = _tpPendingCount();
    const _banner = (dashFailed || _pc)
      ? `<div style="grid-column:1/-1;background:rgba(245,158,11,.10);border:1px solid rgba(245,158,11,.3);border-radius:10px;padding:10px 12px;font-size:12px;color:var(--warning);">
           ${_pc ? '📥 ' + _pc + ' item(ns) salvos no aparelho, aguardando o servidor voltar (sincroniza sozinho).' : ''}
           ${dashFailed ? (_pc ? '<br>' : '') + '⚠ Servidor de treinos indisponível no momento — você pode continuar cadastrando; sincroniza depois.' : ''}
         </div>`
      : '';
    kpis.innerHTML = _banner + cards.map(c => `
    <div class="stat-card" style="padding:14px 16px;">
      <div style="font-size:12px;color:var(--muted);font-weight:600;">${_esc(c.label)}</div>
      <div style="font-size:24px;font-weight:800;margin-top:4px;">${_esc(String(c.value))}</div>
    </div>`).join('');
  }

  // Next session card
  if (nextEl) {
    const n = dash.nextSession;
    nextEl.innerHTML = n ? `
      <div style="font-size:15px;font-weight:700;">${_esc(n.title || 'Treino')}</div>
      <div style="color:var(--muted);font-size:13px;margin-top:4px;">${n.date ? formatDate(n.date) : '—'}${n.time ? ' · ' + _esc(n.time) : ''}</div>
      ${n.location ? `<div style="color:var(--muted);font-size:13px;"><svg class=ic><use href=#i-map-pin></use></svg> ${_esc(n.location)}</div>` : ''}
      <button class="btn btn-secondary btn-sm" style="margin-top:10px;" onclick="tpOpenSession('${_esc(n.id)}')">Ver detalhes</button>
    ` : '<div style="color:var(--muted);font-size:13px;">Nenhum treino agendado.</div>';
  }

  // Workload chart (last sessions by workload proxy = duration × intensity)
  const canvas = document.getElementById('tp-chart-workload');
  if (canvas && typeof Chart !== 'undefined') {
    const recent = [...sessions]
      .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')))
      .slice(-10);
    const labels = recent.map(s => s.date ? formatDate(s.date) : '—');
    const values = recent.map(s => (s.durationMinutes || 0) * (s.plannedIntensity || 0));
    if (tpWorkloadChart) tpWorkloadChart.destroy();
    if (recent.length) {
      tpWorkloadChart = new Chart(canvas, {
        type: 'bar',
        data: { labels, datasets: [{ label: 'Carga planejada', data: values, backgroundColor: 'rgba(59,130,246,.55)', borderRadius: 4 }] },
        options: { responsive: true, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } },
      });
    } else {
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  // Sessions list
  if (sessEl) {
    if (!sessions.length) {
      sessEl.innerHTML = '<div style="color:var(--muted);font-size:13px;padding:20px 0;">Nenhuma sessão cadastrada. Clique em “+ Nova sessão” para começar.</div>';
    } else {
      const rows = [...sessions]
        .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
        .map(s => {
          const st = s.status || 'scheduled';
          const pend = s._pending || _tpIsLocal(s.id);
          const click = pend
            ? `onclick="toast('Salvo no aparelho — sincroniza quando o servidor voltar.','info')"`
            : `onclick="tpOpenSession('${_esc(s.id)}')"`;
          const statusCell = pend
            ? `<span style="color:var(--warning);font-weight:600;font-size:12px;"><svg class=ic><use href=#i-download-simple></use></svg> No aparelho</span>`
            : `<span style="color:${TP_STATUS_COLOR[st] || 'var(--muted)'};font-weight:600;font-size:12px;">${TP_STATUS_LABEL[st] || st}</span>`;
          return `<tr style="cursor:pointer;" ${click}>
            <td>${s.date ? formatDate(s.date) : '—'}${s.time ? '<br><span style="color:var(--muted);font-size:12px;">' + _esc(s.time) + '</span>' : ''}</td>
            <td>${_esc(s.title || 'Treino')}${s.category ? '<br><span style="color:var(--muted);font-size:12px;">' + _esc(s.category) + '</span>' : ''}</td>
            <td>${s.location ? _esc(s.location) : '—'}</td>
            <td>${s.durationMinutes ? s.durationMinutes + ' min' : '—'}</td>
            <td>${statusCell}</td>
          </tr>`;
        }).join('');
      sessEl.innerHTML = `<div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:14px;">
        <thead><tr style="text-align:left;color:var(--muted);font-size:12px;">
          <th style="padding:8px 6px;">Data</th><th style="padding:8px 6px;">Título</th>
          <th style="padding:8px 6px;">Local</th><th style="padding:8px 6px;">Duração</th><th style="padding:8px 6px;">Status</th>
        </tr></thead><tbody>${rows}</tbody></table></div>`;
    }
  }
}

function openTpSessionForm() {
  let modal = document.getElementById('tp-session-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'tp-session-modal';
    modal.className = 'modal-backdrop';
    modal.innerHTML = `
      <div class="modal" style="max-width:520px;">
        <div class="modal-header">
          <span class="modal-title">Nova sessão de treino</span>
          <button class="modal-close" onclick="closeModal('tp-session-modal')">&times;</button>
        </div>
        <div class="modal-body" style="display:grid;gap:12px;">
          <div><label class="form-label">Título</label><input id="tp-f-title" class="form-input" placeholder="Ex.: Treino de reflexo"></div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
            <div><label class="form-label">Data</label><input id="tp-f-date" type="date" class="form-input"></div>
            <div><label class="form-label">Horário</label><input id="tp-f-time" type="time" class="form-input"></div>
          </div>
          <div><label class="form-label">Local</label><input id="tp-f-location" class="form-input" placeholder="Ex.: CT / Campo 2"></div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
            <div><label class="form-label">Duração (min)</label><input id="tp-f-duration" type="number" min="0" class="form-input" value="60"></div>
            <div><label class="form-label">Intensidade planejada (0-10)</label><input id="tp-f-intensity" type="number" min="0" max="10" class="form-input" value="5"></div>
          </div>
          <div><label class="form-label">Categoria</label><input id="tp-f-category" class="form-input" placeholder="Ex.: Técnico / Físico"></div>
          <div><label class="form-label">Objetivo</label><textarea id="tp-f-objective" class="form-input" rows="2" placeholder="Objetivo da sessão"></textarea></div>
        </div>
        <div class="modal-footer" style="display:flex;justify-content:flex-end;gap:8px;">
          <button class="btn btn-secondary" onclick="closeModal('tp-session-modal')">Cancelar</button>
          <button class="btn btn-primary" onclick="createTpSession()">Salvar</button>
        </div>
      </div>`;
    document.body.appendChild(modal);
  }
  ['title','date','time','location','category','objective'].forEach(f => { const el = document.getElementById('tp-f-' + f); if (el) el.value = ''; });
  const _dur = document.getElementById('tp-f-duration'); if (_dur) _dur.value = '60';
  const _int = document.getElementById('tp-f-intensity'); if (_int) _int.value = '5';
  openModal('tp-session-modal');
}

// Treinos+ grava no aparelho. Se falhar aqui, o problema é local (espaço
// ou navegador bloqueando gravação), não "o servidor está acordando".
function _tpSaveErr(e, noun) {
  return 'Não foi possível salvar ' + (noun || '') + ' neste aparelho. '
       + 'Pode ser falta de espaço — exporte um backup e tente de novo.';
}

/* ── Treinos+ OFFLINE (fila local + sincronização automática) ─────────
   Quando o servidor está fora do ar ou a sessão do backend expirou, as
   sessões e exercícios são salvos NO APARELHO e sincronizados sozinhos
   assim que o servidor voltar. Assim o cliente nunca fica travado.
   ------------------------------------------------------------------ */
const _TP_PENDING_KEY = 'gkhub_tp_pending';
function _tpPendingLoad() { try { return JSON.parse(localStorage.getItem(_TP_PENDING_KEY) || '{}') || {}; } catch (e) { return {}; } }
function _tpPendingSave(o) { try { localStorage.setItem(_TP_PENDING_KEY, JSON.stringify(o)); } catch (e) {} }
function _tpPendingList(kind) { const o = _tpPendingLoad(); return Array.isArray(o[kind]) ? o[kind] : []; }
function _tpPendingAdd(kind, payload) {
  const o = _tpPendingLoad(); if (!Array.isArray(o[kind])) o[kind] = [];
  const localId = 'local_' + kind + '_' + uid();
  o[kind].push({ localId, payload, createdAt: new Date().toISOString() });
  _tpPendingSave(o); return localId;
}
function _tpPendingRemove(kind, localId) {
  const o = _tpPendingLoad();
  if (Array.isArray(o[kind])) { o[kind] = o[kind].filter(x => x.localId !== localId); _tpPendingSave(o); }
}
function _tpPendingCount() { const o = _tpPendingLoad(); return (Array.isArray(o.sessions) ? o.sessions.length : 0) + (Array.isArray(o.exercises) ? o.exercises.length : 0); }
function _tpIsLocal(id) { return String(id || '').startsWith('local_'); }

let _tpFlushing = false;
async function _tpFlushPending() {
  if (_tpFlushing) return 0;
  // Treinos+ agora é local: api.post roteia para o armazenamento do aparelho,
  // então itens antigos da fila são absorvidos localmente (não precisa de login).
  if (!_tpPendingCount()) return 0;
  _tpFlushing = true;
  let flushed = 0;
  try {
    // Exercícios primeiro (independentes); depois sessões.
    for (const it of _tpPendingList('exercises')) {
      try { await api.post('/training-plus/exercises', it.payload); _tpPendingRemove('exercises', it.localId); flushed++; }
      catch (e) { break; }   // servidor ainda indisponível — mantém na fila e tenta depois
    }
    for (const it of _tpPendingList('sessions')) {
      try { await api.post('/training-plus/sessions', it.payload); _tpPendingRemove('sessions', it.localId); flushed++; }
      catch (e) { break; }
    }
  } finally { _tpFlushing = false; }
  if (flushed) toast(flushed + ' item(ns) de treino sincronizado(s) com o servidor.', 'success');
  return flushed;
}

async function createTpSession() {
  const val = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
  const title = val('tp-f-title');
  const date = val('tp-f-date');
  if (!title) { toast('Informe um título.', 'error'); return; }
  if (!date) { toast('Informe a data.', 'error'); return; }
  const body = {
    teamId: _tpTeamId() || undefined,
    title,
    date,
    time: val('tp-f-time') || undefined,
    location: val('tp-f-location') || undefined,
    category: val('tp-f-category') || undefined,
    objective: val('tp-f-objective') || undefined,
    durationMinutes: parseInt(val('tp-f-duration'), 10) || 0,
    plannedIntensity: parseInt(val('tp-f-intensity'), 10) || 0,
  };
  try {
    toast('Salvando sessão…', 'info');
    await api.post('/training-plus/sessions', body);
    closeModal('tp-session-modal');
    toast('Sessão criada!', 'success');
    renderTreinos();
  } catch (e) {
    // Servidor fora/deslogado → salva no aparelho e sincroniza quando voltar.
    _tpPendingAdd('sessions', body);
    closeModal('tp-session-modal');
    toast('Sem servidor agora — sessão salva no aparelho. Sincroniza sozinho quando o servidor voltar.', 'info');
    renderTreinos();
  }
}

let _tpDetailSession = null;
let _tpPlannerBlocks = [];
let _tpDetailTab = 'plan';

async function tpOpenSession(id) {
  let s;
  try { s = _tpUnwrap(await api.get('/training-plus/sessions/' + id), null); } catch (e) { toast('Não foi possível abrir a sessão.', 'error'); return; }
  if (!s) return;
  _tpDetailSession = s;
  _tpDetailTab = 'plan';
  _tpEvalGkId = null;
  // Seed attendance state from what's already stored so a save keeps everyone.
  Object.keys(_tpAttState).forEach(k => delete _tpAttState[k]);
  (s.attendance || []).forEach(a => { _tpAttState[a.goalkeeperId] = a.status; });
  _tpPlannerBlocks = (s.blocks || []).map(b => ({ type: b.type, plannedMinutes: b.plannedMinutes || 0, objective: b.objective || '' }));
  let modal = document.getElementById('tp-detail-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'tp-detail-modal';
    modal.className = 'modal-backdrop';
    document.body.appendChild(modal);
  }
  tpRenderDetail();
  openModal('tp-detail-modal');
}

function tpSetTab(tab) { _tpDetailTab = tab; tpRenderDetail(); }

// Attendance tab — one status row per goalkeeper
function _tpAttendanceHtml(s) {
  const gks = (typeof DB !== 'undefined' && DB.goleiras) ? DB.goleiras : [];
  if (!gks.length) return '<div style="color:var(--muted);font-size:13px;">Cadastre goleiras primeiro.</div>';
  const existing = {}; (s.attendance || []).forEach(a => existing[a.goalkeeperId] = a.status);
  const rows = gks.map(g => {
    const cur = existing[g.id] || '';
    const btns = TP_ATT_STATUS.map(st =>
      `<button class="btn btn-sm ${cur === st.v ? 'btn-primary' : 'btn-secondary'}" style="${cur === st.v ? 'background:' + st.c + ';border-color:' + st.c + ';' : ''}" onclick="_tpSetAtt('${_esc(g.id)}','${st.v}',this)">${st.l}</button>`
    ).join(' ');
    return `<div data-gk="${_esc(g.id)}" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 0;border-bottom:1px solid var(--border,#2a2a3a);">
      <div style="font-weight:600;font-size:13px;">${_esc(g.nome)}</div>
      <div style="display:flex;gap:4px;flex-wrap:wrap;">${btns}</div>
    </div>`;
  }).join('');
  return `<div>${rows}</div>
    <button class="btn btn-primary btn-sm" style="margin-top:12px;" onclick="tpSaveAttendance('${_esc(s.id)}')">Salvar presença</button>`;
}
const _tpAttState = {};
function _tpSetAtt(gkId, status, btn) {
  _tpAttState[gkId] = status;
  const row = btn.closest('[data-gk]');
  if (row) row.querySelectorAll('button').forEach(b => { b.className = 'btn btn-sm btn-secondary'; b.style.background = ''; b.style.borderColor = ''; });
  const st = TP_ATT_STATUS.find(x => x.v === status);
  btn.className = 'btn btn-sm btn-primary';
  if (st) { btn.style.background = st.c; btn.style.borderColor = st.c; }
}
async function tpSaveAttendance(id) {
  const entries = Object.keys(_tpAttState).map(gk => ({ goalkeeperId: gk, status: _tpAttState[gk] }));
  if (!entries.length) { toast('Marque ao menos uma goleira.', 'info'); return; }
  try {
    toast('Salvando presença…', 'info');
    const updated = _tpUnwrap(await api.post('/training-plus/sessions/' + id + '/attendance', { entries }), null);
    if (updated) _tpDetailSession.attendance = updated;
    toast('Presença salva!', 'success');
    renderTreinos();
  } catch (e) { toast(_tpSaveErr(e, 'a presença'), 'error'); }
}

// PSE/RPE tab — 0-10 per goalkeeper
function _tpRpeHtml(s) {
  const gks = (typeof DB !== 'undefined' && DB.goleiras) ? DB.goleiras : [];
  if (!gks.length) return '<div style="color:var(--muted);font-size:13px;">Cadastre goleiras primeiro.</div>';
  const existing = {}; (s.rpe || []).forEach(r => existing[r.goalkeeperId] = r);
  const dur = s.durationMinutes || 0;
  const rows = gks.map(g => {
    const r = existing[g.id];
    const val = r ? r.value : '';
    const load = r && r.workload != null ? r.workload : (dur && val !== '' ? dur * val : '');
    return `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid var(--border,#2a2a3a);">
      <div style="font-weight:600;font-size:13px;flex:1;">${_esc(g.nome)}</div>
      <input class="form-input" style="width:70px;padding:6px;" type="number" min="0" max="10" placeholder="0-10" value="${val}" data-rpe="${_esc(g.id)}">
      <div style="width:80px;text-align:right;font-size:12px;color:var(--muted);" data-load="${_esc(g.id)}">${load !== '' ? 'Carga ' + load : ''}</div>
    </div>`;
  }).join('');
  return `<div style="font-size:12px;color:var(--muted);margin-bottom:8px;">PSE 0-10 · Carga interna = duração (${dur} min) × PSE</div>
    <div>${rows}</div>
    <button class="btn btn-primary btn-sm" style="margin-top:12px;" onclick="tpSaveRpe('${_esc(s.id)}')">Salvar PSE</button>`;
}
async function tpSaveRpe(id) {
  const inputs = document.querySelectorAll('#tp-detail-modal [data-rpe]');
  const jobs = [];
  inputs.forEach(inp => {
    const v = inp.value.trim();
    if (v !== '') jobs.push({ goalkeeperId: inp.getAttribute('data-rpe'), value: Math.max(0, Math.min(10, parseFloat(v))) });
  });
  if (!jobs.length) { toast('Informe ao menos uma PSE.', 'info'); return; }
  try {
    toast('Salvando PSE…', 'info');
    for (const j of jobs) await api.post('/training-plus/sessions/' + id + '/rpe', j);
    const fresh = _tpUnwrap(await api.get('/training-plus/sessions/' + id), null);
    if (fresh) { _tpDetailSession = fresh; }
    toast('PSE salva!', 'success');
    tpRenderDetail();
    renderTreinos();
  } catch (e) { toast(_tpSaveErr(e, 'a PSE'), 'error'); }
}

// Evaluation tab — pick a goalkeeper, score fundamentals
function _tpEvalHtml(s) {
  const gks = (typeof DB !== 'undefined' && DB.goleiras) ? DB.goleiras : [];
  if (!gks.length) return '<div style="color:var(--muted);font-size:13px;">Cadastre goleiras primeiro.</div>';
  const gkId = _tpEvalGkId || gks[0].id;
  const existing = (s.evaluations || []).find(e => e.goalkeeperId === gkId) || {};
  const groups = Object.keys(TP_EVAL_FUNDAMENTALS).map(grp => {
    const stored = existing[grp] || {};
    const items = TP_EVAL_FUNDAMENTALS[grp].map(f =>
      `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:4px 0;">
        <div style="font-size:13px;">${f}</div>
        <input class="form-input" style="width:64px;padding:5px;" type="number" min="0" max="10" value="${stored[f] != null ? stored[f] : ''}" data-eval-grp="${grp}" data-eval-key="${_esc(f)}">
      </div>`).join('');
    return `<div style="margin-bottom:10px;"><div style="font-weight:700;font-size:13px;margin-bottom:4px;">${TP_EVAL_GROUP_LABEL[grp]}</div>${items}</div>`;
  }).join('');
  const gkOpts = gks.map(g => `<option value="${_esc(g.id)}"${g.id === gkId ? ' selected' : ''}>${_esc(g.nome)}</option>`).join('');
  return `<div style="margin-bottom:10px;"><select class="form-input" onchange="_tpEvalPick(this.value)">${gkOpts}</select></div>
    ${groups}
    <button class="btn btn-primary btn-sm" style="margin-top:8px;" onclick="tpSaveEvaluation('${_esc(s.id)}')">Salvar avaliação</button>`;
}
let _tpEvalGkId = null;
function _tpEvalPick(gkId) { _tpEvalGkId = gkId; tpRenderDetail(); }
async function tpSaveEvaluation(id) {
  const gks = (typeof DB !== 'undefined' && DB.goleiras) ? DB.goleiras : [];
  const gkId = _tpEvalGkId || (gks[0] && gks[0].id);
  if (!gkId) return;
  const payload = { goalkeeperId: gkId, technical: {}, physical: {}, mental: {} };
  document.querySelectorAll('#tp-detail-modal [data-eval-grp]').forEach(inp => {
    const v = inp.value.trim();
    if (v !== '') payload[inp.getAttribute('data-eval-grp')][inp.getAttribute('data-eval-key')] = Math.max(0, Math.min(10, parseFloat(v)));
  });
  try {
    toast('Salvando avaliação…', 'info');
    await api.post('/training-plus/sessions/' + id + '/evaluation', payload);
    const fresh = _tpUnwrap(await api.get('/training-plus/sessions/' + id), null);
    if (fresh) _tpDetailSession = fresh;
    toast('Avaliação salva!', 'success');
    renderTreinos();
  } catch (e) { toast(_tpSaveErr(e, 'a avaliação'), 'error'); }
}

function tpStatusButtons(s) {
  const opts = ['scheduled', 'ongoing', 'finished', 'cancelled'];
  return opts.map(o => {
    const active = (s.status || 'scheduled') === o;
    return `<button class="btn btn-sm ${active ? 'btn-primary' : 'btn-secondary'}" onclick="tpSetStatus('${_esc(s.id)}','${o}')">${TP_STATUS_LABEL[o]}</button>`;
  }).join(' ');
}

function _tpPlannedTotal() {
  return _tpPlannerBlocks.reduce((sum, b) => sum + (parseInt(b.plannedMinutes, 10) || 0), 0);
}

function tpRenderDetail() {
  const s = _tpDetailSession;
  const modal = document.getElementById('tp-detail-modal');
  if (!s || !modal) return;
  const st = s.status || 'scheduled';
  const typeOpts = (sel) => TP_BLOCK_TYPES.map(t => `<option value="${t.v}"${t.v === sel ? ' selected' : ''}>${t.l}</option>`).join('');
  const blockRows = _tpPlannerBlocks.map((b, i) => `
    <div style="display:grid;grid-template-columns:1.2fr 70px 1.6fr 32px;gap:6px;align-items:center;margin-bottom:6px;">
      <select class="form-input" style="padding:6px;" onchange="_tpBlockField(${i},'type',this.value)">${typeOpts(b.type)}</select>
      <input class="form-input" style="padding:6px;" type="number" min="0" value="${b.plannedMinutes}" onchange="_tpBlockField(${i},'plannedMinutes',this.value)" title="minutos">
      <input class="form-input" style="padding:6px;" value="${_esc(b.objective || '')}" placeholder="Objetivo do bloco" onchange="_tpBlockField(${i},'objective',this.value)">
      <button class="btn btn-secondary btn-sm" style="color:#ef4444;padding:6px;" onclick="_tpRemoveBlock(${i})">✕</button>
    </div>`).join('');
  const planHtml = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
      <div style="font-weight:700;">Planejamento (blocos)</div>
      <div style="font-size:12px;color:var(--muted);">Total: ${_tpPlannedTotal()} min${s.durationMinutes ? ' / ' + s.durationMinutes + ' min' : ''}</div>
    </div>
    ${_tpPlannerBlocks.length ? blockRows : '<div style="color:var(--muted);font-size:13px;margin-bottom:8px;">Nenhum bloco. Adicione para estruturar a sessão.</div>'}
    <div style="display:flex;gap:8px;margin-top:6px;">
      <button class="btn btn-secondary btn-sm" onclick="_tpAddBlock()">+ Bloco</button>
      <button class="btn btn-primary btn-sm" onclick="tpSaveBlocks('${_esc(s.id)}')">Salvar blocos</button>
    </div>`;

  const TABS = [['plan', 'Planejamento'], ['attendance', 'Presença'], ['eval', 'Avaliação'], ['rpe', 'PSE']];
  const tabBar = TABS.map(([k, l]) =>
    `<button class="btn btn-sm ${_tpDetailTab === k ? 'btn-primary' : 'btn-secondary'}" onclick="tpSetTab('${k}')">${l}</button>`).join(' ');
  let tabBody = planHtml;
  if (_tpDetailTab === 'attendance') tabBody = _tpAttendanceHtml(s);
  else if (_tpDetailTab === 'eval') tabBody = _tpEvalHtml(s);
  else if (_tpDetailTab === 'rpe') tabBody = _tpRpeHtml(s);

  modal.innerHTML = `
    <div class="modal" style="max-width:600px;">
      <div class="modal-header">
        <span class="modal-title">${_esc(s.title || 'Treino')}</span>
        <button class="modal-close" onclick="closeModal('tp-detail-modal')">&times;</button>
      </div>
      <div class="modal-body" style="display:grid;gap:12px;font-size:14px;">
        <div><b>Data:</b> ${s.date ? formatDate(s.date) : '—'}${s.time ? ' · ' + _esc(s.time) : ''}</div>
        <div><b>Local:</b> ${s.location ? _esc(s.location) : '—'} · <b>Categoria:</b> ${s.category ? _esc(s.category) : '—'}</div>
        <div><b>Duração:</b> ${s.durationMinutes ? s.durationMinutes + ' min' : '—'} · <b>Intensidade:</b> ${s.plannedIntensity ?? '—'}</div>
        ${s.objective ? `<div><b>Objetivo:</b> ${_esc(s.objective)}</div>` : ''}
        <div>
          <div style="font-weight:600;margin-bottom:6px;">Status</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">${tpStatusButtons(s)}</div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;border-top:1px solid var(--border,#2a2a3a);padding-top:12px;">${tabBar}</div>
        <div>${tabBody}</div>
      </div>
      <div class="modal-footer" style="display:flex;justify-content:space-between;gap:8px;">
        <button class="btn btn-secondary" onclick="tpDeleteSession('${_esc(s.id)}')" style="color:#ef4444;">Excluir</button>
        <button class="btn btn-primary" onclick="closeModal('tp-detail-modal')">Fechar</button>
      </div>
    </div>`;
}

function _tpBlockField(i, field, value) {
  // Mutate in place; the total line refreshes on next add/remove/save.
  if (_tpPlannerBlocks[i]) _tpPlannerBlocks[i][field] = value;
}

function _tpAddBlock() {
  _tpPlannerBlocks.push({ type: 'warmup', plannedMinutes: 10, objective: '' });
  tpRenderDetail();
}

function _tpRemoveBlock(i) {
  _tpPlannerBlocks.splice(i, 1);
  tpRenderDetail();
}

async function tpSaveBlocks(id) {
  const blocks = _tpPlannerBlocks.map((b, i) => ({
    type: b.type,
    plannedMinutes: parseInt(b.plannedMinutes, 10) || 0,
    objective: (b.objective || '').trim() || undefined,
    order: i,
  }));
  try {
    toast('Salvando blocos…', 'info');
    const updated = _tpUnwrap(await api.post('/training-plus/sessions/' + id + '/blocks', { blocks }), null);
    if (updated) { _tpDetailSession = updated; _tpPlannerBlocks = (updated.blocks || []).map(b => ({ type: b.type, plannedMinutes: b.plannedMinutes || 0, objective: b.objective || '' })); tpRenderDetail(); }
    toast('Planejamento salvo!', 'success');
  } catch (e) { toast(_tpSaveErr(e, 'os blocos'), 'error'); }
}

async function tpSetStatus(id, status) {
  try {
    const updated = _tpUnwrap(await api.patch('/training-plus/sessions/' + id, { status }), null);
    if (updated) _tpDetailSession = updated;
    else _tpDetailSession.status = status;
    tpRenderDetail();
    toast('Status atualizado.', 'success');
    renderTreinos();
  } catch (e) { toast('Não foi possível atualizar o status.', 'error'); }
}

async function tpDeleteSession(id) {
  if (!confirm('Excluir esta sessão de treino?')) return;
  try {
    await api.delete('/training-plus/sessions/' + id);
    closeModal('tp-detail-modal');
    toast('Sessão excluída.', 'success');
    renderTreinos();
  } catch (e) { toast('Não foi possível excluir.', 'error'); }
}

// ── Treinos: goalkeeper profile tab (Phase 5) ─────────────────
let perfilTpChart = null;
let _tpProfileGkId = null;

async function renderPerfilTreinos(gkId) {
  _tpProfileGkId = gkId;
  const kpis = document.getElementById('perfil-tp-kpis');
  const goalsEl = document.getElementById('perfil-tp-goals');
  const label = document.getElementById('perfil-tp-label');
  if (!kpis) return;
  let sum = null;
  try { sum = _tpUnwrap(await api.get('/training-plus/goalkeeper/' + gkId + '/summary'), null); } catch (e) { sum = null; }
  renderPerfilIGD(gkId, sum);
  if (!sum) {
    kpis.innerHTML = '<div style="color:var(--muted);font-size:13px;">Sem dados de treino (ou servidor indisponível).</div>';
    if (goalsEl) goalsEl.innerHTML = '';
    if (perfilTpChart) { perfilTpChart.destroy(); perfilTpChart = null; }
    return;
  }
  if (label) label.textContent = (sum.trainings || 0) + ' treinos';
  const cards = [
    ['Presença', (sum.attendanceRate ?? 0) + '%'],
    ['Técnico', sum.avgTechnical ?? '—'],
    ['Físico', sum.avgPhysical ?? '—'],
    ['Mental', sum.avgMental ?? '—'],
    ['PSE média', sum.avgRpe ?? '—'],
    ['Carga acum.', sum.accumulatedWorkload ?? 0],
  ];
  kpis.innerHTML = cards.map(([k, v]) => `
    <div style="text-align:center;padding:10px;background:var(--bg);border-radius:8px;">
      <div style="font-size:18px;font-weight:800;color:var(--primary-text);">${_esc(String(v))}</div>
      <div style="font-size:11px;color:var(--muted);margin-top:2px;text-transform:uppercase;letter-spacing:.5px;">${k}</div>
    </div>`).join('');

  // Risco de lesão por carga (ACWR) — só aparece quando há dados suficientes.
  const acwrEl = document.getElementById('perfil-tp-acwr');
  if (acwrEl) {
    const a = sum.acwr;
    if (a && a.ratio != null) {
      acwrEl.style.display = 'block';
      acwrEl.innerHTML =
        '<div style="display:flex;align-items:center;gap:12px;padding:12px 14px;background:var(--bg);border:1px solid ' + a.color + '55;border-left:4px solid ' + a.color + ';border-radius:10px;">' +
          '<div style="text-align:center;min-width:64px;"><div style="font-size:22px;font-weight:900;color:' + a.color + ';line-height:1;">' + a.ratio + '</div><div style="font-size:11px;color:var(--muted);letter-spacing:.5px;">ACWR</div></div>' +
          '<div style="flex:1;">' +
            '<div style="font-weight:700;font-size:14px;color:' + a.color + ';">Risco de lesão: ' + a.status + '</div>' +
            '<div style="font-size:11px;color:var(--muted);margin-top:2px;">Carga aguda (7d): ' + a.acute + ' · crônica (média/sem): ' + a.chronic + ' · zona ideal 0,8–1,3</div>' +
          '</div>' +
        '</div>';
    } else {
      acwrEl.style.display = 'block';
      acwrEl.innerHTML = '<div style="font-size:11px;color:var(--muted);padding:8px 2px;">Risco de lesão (ACWR): registre PSE nos treinos por ~4 semanas para calcular.</div>';
    }
  }

  // Evolution chart per fundamental from recentEvaluations (reverse to chrono)
  const evals = [...(sum.recentEvaluations || [])].reverse();
  const avgMap = (m) => { const v = Object.values(m || {}).filter(n => typeof n === 'number'); return v.length ? +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(2) : null; };
  const canvas = document.getElementById('chart-perfil-tp');
  if (canvas && typeof Chart !== 'undefined') {
    if (perfilTpChart) perfilTpChart.destroy();
    if (evals.length) {
      const labels = evals.map((_, i) => 'A' + (i + 1));
      perfilTpChart = new Chart(canvas, {
        type: 'line',
        data: {
          labels,
          datasets: [
            { label: 'Técnico', data: evals.map(e => avgMap(e.technical)), borderColor: '#3B82F6', tension: .4, spanGaps: true },
            { label: 'Físico', data: evals.map(e => avgMap(e.physical)), borderColor: '#10B981', tension: .4, spanGaps: true },
            { label: 'Mental', data: evals.map(e => avgMap(e.mental)), borderColor: '#A855F7', tension: .4, spanGaps: true },
          ],
        },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom', labels: { color: '#8A8AAA', font: { size: 10 } } } }, scales: { x: { grid: { color: '#1E1E3A' }, ticks: { color: '#5A5A7A' } }, y: { min: 0, max: 10, grid: { color: '#1E1E3A' }, ticks: { color: '#5A5A7A' } } } },
      });
    } else {
      const ctx = canvas.getContext('2d'); ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  // Goals
  if (goalsEl) {
    const goals = sum.goals || [];
    goalsEl.innerHTML = goals.length ? goals.map(g => {
      const prog = g.progress ?? 0;
      const done = g.status === 'achieved';
      return `<div style="padding:8px 0;border-bottom:1px solid var(--border,#2a2a3a);">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
          <div style="font-weight:600;font-size:13px;${done ? 'text-decoration:line-through;opacity:.6;' : ''}">${_esc(g.title || 'Meta')}</div>
          <div style="display:flex;gap:4px;">
            <button class="btn btn-ghost btn-sm" style="padding:2px 6px;" onclick="tpGoalProgress('${_esc(g.id)}',${Math.min(100, prog + 25)})" title="+25%">+</button>
            <button class="btn btn-ghost btn-sm" style="padding:2px 6px;color:#ef4444;" onclick="tpDeleteGoal('${_esc(g.id)}')">✕</button>
          </div>
        </div>
        ${g.fundamental ? `<div style="font-size:11px;color:var(--muted);">${_esc(g.fundamental)}</div>` : ''}
        <div style="height:6px;background:var(--bg);border-radius:4px;margin-top:6px;overflow:hidden;">
          <div style="height:100%;width:${prog}%;background:${done ? 'var(--success)' : 'var(--primary)'};"></div>
        </div>
        <div style="font-size:11px;color:var(--muted);margin-top:2px;">${prog}%</div>
      </div>`;
    }).join('') : '<div style="color:var(--muted);font-size:13px;">Nenhuma meta. Clique em “+ Meta”.</div>';
  }
}

function openTpGoalForm() {
  if (!_tpProfileGkId) { toast('Selecione um(a) goleiro(a).', 'info'); return; }
  const title = (prompt('Título da meta (ex.: Melhorar reposição longa):') || '').trim();
  if (!title) return;
  const fundamental = (prompt('Fundamento relacionado (opcional):') || '').trim();
  api.post('/training-plus/goals', { goalkeeperId: _tpProfileGkId, title, fundamental: fundamental || undefined, progress: 0 })
    .then(() => { toast('Meta criada!', 'success'); renderPerfilTreinos(_tpProfileGkId); })
    .catch(() => toast('Não foi possível criar a meta.', 'error'));
}

function tpGoalProgress(id, progress) {
  const body = { progress };
  if (progress >= 100) body.status = 'achieved';
  api.patch('/training-plus/goals/' + id, body)
    .then(() => renderPerfilTreinos(_tpProfileGkId))
    .catch(() => toast('Não foi possível atualizar.', 'error'));
}

function tpDeleteGoal(id) {
  if (!confirm('Excluir esta meta?')) return;
  api.delete('/training-plus/goals/' + id)
    .then(() => { toast('Meta excluída.', 'success'); renderPerfilTreinos(_tpProfileGkId); })
    .catch(() => toast('Não foi possível excluir.', 'error'));
}

// ── Treinos: correlation, insights, PDF (Phase 6) ─────────────
let _tpDashCache = {};
let tpCorrelationChart = null;

// Plot training load (planned = duration × intensity) in the 7 days before
// each match against that match's goalkeeper rating. Reveals if heavier
// training weeks precede better/worse performances.
function tpRenderCorrelation(sessions) {
  const canvas = document.getElementById('tp-chart-correlation');
  if (!canvas || typeof Chart === 'undefined') return;
  const partidas = (typeof DB !== 'undefined' && DB.partidas) ? DB.partidas : [];
  const points = [];
  partidas.forEach(p => {
    if (!p.data) return;
    const nota = (typeof calcPerformance === 'function' && typeof _mergeScouts === 'function')
      ? (() => { const sc = _mergeScouts(DB.scouts.filter(s => s.partidaId === p.id)); return sc.length ? calcPerformance(sc[0]) : null; })()
      : null;
    if (nota == null) return;
    const matchDay = new Date(p.data + 'T00:00:00').getTime();
    const weekBefore = matchDay - 7 * 864e5;
    const load = sessions.reduce((sum, s) => {
      if (!s.date) return sum;
      const d = new Date(String(s.date).slice(0, 10) + 'T00:00:00').getTime();
      return (d >= weekBefore && d < matchDay) ? sum + (s.durationMinutes || 0) * (s.plannedIntensity || 0) : sum;
    }, 0);
    points.push({ x: load, y: nota });
  });
  if (tpCorrelationChart) tpCorrelationChart.destroy();
  if (!points.length) {
    const ctx = canvas.getContext('2d'); ctx.clearRect(0, 0, canvas.width, canvas.height);
    return;
  }
  tpCorrelationChart = new Chart(canvas, {
    type: 'scatter',
    data: { datasets: [{ label: 'Partidas', data: points, backgroundColor: 'rgba(168,85,247,.7)', pointRadius: 5 }] },
    options: {
      responsive: true, plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `Carga ${c.parsed.x} · Nota ${c.parsed.y}` } } },
      scales: { x: { title: { display: true, text: 'Carga de treino (semana)', color: '#8A8AAA' }, grid: { color: '#1E1E3A' }, ticks: { color: '#5A5A7A' } }, y: { min: 0, max: 10, title: { display: true, text: 'Nota', color: '#8A8AAA' }, grid: { color: '#1E1E3A' }, ticks: { color: '#5A5A7A' } } },
    },
  });
}

// Heuristic insight engine (structured for a future LLM upgrade — same shape
// of {level, text} the AI backend could later return). Rules over dashboard.
function tpBuildInsights(dash, sessions) {
  const out = [];
  const att = dash.attendanceRate;
  if (att != null) {
    if (att >= 90) out.push({ level: 'good', text: `Presença excelente (${att}%). Grupo engajado.` });
    else if (att < 70) out.push({ level: 'warn', text: `Presença baixa (${att}%). Avalie horários/comunicação.` });
  }
  if (dash.avgRpe != null && dash.avgRpe >= 8) out.push({ level: 'warn', text: `PSE média alta (${dash.avgRpe}). Atenção ao risco de sobrecarga.` });
  if (dash.avgRpe != null && dash.avgRpe > 0 && dash.avgRpe <= 3) out.push({ level: 'info', text: `PSE média baixa (${dash.avgRpe}). Há espaço para intensificar.` });
  if (dash.avgEvaluation != null && dash.avgEvaluation > 0) {
    if (dash.avgEvaluation >= 8) out.push({ level: 'good', text: `Avaliação técnica média forte (${dash.avgEvaluation}).` });
    else if (dash.avgEvaluation < 6) out.push({ level: 'warn', text: `Avaliação média abaixo do ideal (${dash.avgEvaluation}). Priorize fundamentos fracos.` });
  }
  // Workload trend: compare last 3 vs previous 3 sessions (planned load)
  const load = [...sessions].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')))
    .map(s => (s.durationMinutes || 0) * (s.plannedIntensity || 0));
  if (load.length >= 4) {
    const recent = load.slice(-3).reduce((a, b) => a + b, 0);
    const prev = load.slice(-6, -3).reduce((a, b) => a + b, 0);
    if (prev > 0) {
      const chg = Math.round((recent - prev) / prev * 100);
      if (chg >= 30) out.push({ level: 'warn', text: `Carga subiu ${chg}% nas últimas sessões. Monitore recuperação.` });
      else if (chg <= -30) out.push({ level: 'info', text: `Carga caiu ${Math.abs(chg)}%. Semana de recuperação?` });
    }
  }
  if (dash.nextSession) out.push({ level: 'info', text: `Próximo treino: ${dash.nextSession.title || 'Treino'} em ${dash.nextSession.date ? formatDate(dash.nextSession.date) : '—'}.` });
  if (!out.length) out.push({ level: 'info', text: 'Registre presença, PSE e avaliações para gerar insights automáticos.' });
  return out;
}

function tpRenderInsights(dash, sessions) {
  const el = document.getElementById('tp-insights');
  if (!el) return;
  const colors = { good: 'var(--success)', warn: 'var(--warning,#f59e0b)', info: 'var(--muted)' };
  const icons = { good: '✅', warn: '⚠️', info: 'ℹ️' };
  el.innerHTML = tpBuildInsights(dash || {}, sessions || []).map(i =>
    `<div style="display:flex;gap:8px;align-items:flex-start;padding:6px 0;border-bottom:1px solid var(--border,#2a2a3a);">
      <span>${icons[i.level] || 'ℹ️'}</span>
      <span style="font-size:13px;color:${colors[i.level] || 'var(--muted)'};">${_esc(i.text)}</span>
    </div>`).join('');
}

async function tpExportPdf() {
  if (!window.jspdf) { toast('Biblioteca PDF não carregada', 'error'); return; }
  const dash = _tpDashCache || {};
  const sessions = _tpSessionsCache || [];
  const num = (v) => (v == null ? '—' : v);

  const R = _pdfReport('Relatório de Treinos');
  R.kpiRow([
    { label:'Sessões', value: num(dash.totalSessions),
      sub: dash.finishedSessions != null ? dash.finishedSessions + ' concluída(s)' : '' },
    { label:'Presença', value: dash.attendanceRate != null ? dash.attendanceRate + '%' : '—',
      sub: dash.attendanceRate == null ? 'não registrada' : '' },
    { label:'PSE média', value: num(dash.avgRpe), sub: dash.avgRpe == null ? 'não coletada' : 'de 0 a 10' },
    { label:'Carga semanal', value: num(dash.weeklyWorkload), sub: 'unidades arbitrárias' },
  ]);

  R.section('Indicadores');
  R.table({ head:[['Indicador','Valor']], body:[
    ['Sessões totais', num(dash.totalSessions)],
    ['Sessões concluídas', num(dash.finishedSessions)],
    ['Presença média', dash.attendanceRate != null ? dash.attendanceRate + '%' : '—'],
    ['Avaliação média', num(dash.avgEvaluation)],
    ['PSE média', num(dash.avgRpe)],
    ['Carga semanal', num(dash.weeklyWorkload)],
    ['Próximo treino', dash.nextSession
      ? ((dash.nextSession.title || 'Treino') + ' · ' + (dash.nextSession.date ? formatDate(dash.nextSession.date) : '—'))
      : '—'],
  ]});
  R.nota('Carga em unidades arbitrárias: duração × PSE. Indicador em "—" significa que o dado não foi registrado, não que vale zero.');

  if (sessions.length) {
    R.section('Sessões');
    const rows = [...sessions].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
      .slice(0, 30).map(s => [
        s.date ? formatDate(s.date) : '—',
        s.title || 'Treino',
        s.location || '—',
        s.durationMinutes ? s.durationMinutes + ' min' : '—',
        TP_STATUS_LABEL[s.status || 'scheduled'] || s.status || '—',
      ]);
    R.table({ head:[['Data','Título','Local','Duração','Status']], body: rows });
    R.nota(sessions.length > 30
      ? 'Mostrando as 30 sessões mais recentes de ' + sessions.length + '.'
      : sessions.length + ' sessão(ões) no período.');
  } else {
    R.section('Sessões');
    R.paragraph('Nenhuma sessão de treino registrada.', R.c.ink2);
  }

  const insights = tpBuildInsights(dash, sessions);
  if (insights.length) {
    R.section('Leitura do período');
    R.bullets(insights.map(i => i.text));
    R.nota('Observações geradas por regras sobre os números acima — são ponto de partida para a conversa, não diagnóstico.');
  }

  R.finish('relatorio-treinos-' + _rptDate() + '.pdf');

  toast('PDF gerado!', 'success');
}

/* ── Onde o app fala com o mundo ───────────────────────────────────────
   Sobraram DUAS coisas, e nenhuma delas é um servidor do GK Hub:

     1. Firebase  — sincronização e backup do clube (ver rtdb*).
     2. IA        — uma mini-função na Cloudflare que chama a Gemini.

   O servidor central (Render) saiu. Ele hibernava, demorava ~50 s para
   acordar e nada essencial dependia dele: os Treinos+ são locais, os
   dados são locais + Firebase. O que ele ainda fazia era atrasar telas e
   produzir erro quando estava fora do ar.

   A IA é OPCIONAL em dois sentidos: dá para desligar no botão (Config →
   Inteligência artificial) e, desligada ou fora do ar, cada tela que a
   usa cai no modo de regras, que é determinístico e não inventa número. */
const _AI_URL_DEFAULT = 'https://snowy-moon-21c7gkhubai.pedro03376.workers.dev';
const _AI_OFF_KEY = 'gkhub_ia_off';

function _aiLigada() {
  if (!_AI_URL_DEFAULT) return false;
  try { return localStorage.getItem(_AI_OFF_KEY) !== '1'; } catch (e) { return true; }
}
function toggleIA() {
  const novo = _aiLigada() ? '1' : '0';
  try { localStorage.setItem(_AI_OFF_KEY, novo); } catch (e) {}
  try { logAudit('Config', 'IA ' + (novo === '1' ? 'desligada' : 'ligada')); } catch (e) {}
  toast(novo === '1' ? 'IA desligada. As análises passam a usar só as regras.' : 'IA ligada.', 'info');
  renderBackendCard();
}

// Cartão único na tela de Config: onde ficam os dados e se a IA está ligada.
async function renderBackendCard() {
  const el = document.getElementById('backend-card-body');
  if (!el) return;
  const ia = _aiLigada();
  el.innerHTML =
    '<div style="display:flex;align-items:center;gap:8px;font-size:14px;font-weight:700;">' +
      '<span style="width:9px;height:9px;border-radius:50%;background:var(--success);display:inline-block;"></span>' +
      'Aparelho + nuvem do clube' +
    '</div>' +
    '<div style="font-size:12px;color:var(--muted);margin-top:6px;line-height:1.6;">' +
      'Tudo é salvo primeiro neste aparelho e sincronizado para a nuvem do clube. ' +
      'Não existe servidor do GK Hub no meio: o app abre e funciona sem internet.' +
    '</div>' +
    '<div style="border-top:1px solid var(--border);margin:14px 0 0;padding-top:12px;' +
         'display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">' +
      '<div>' +
        '<div style="font-size:13px;font-weight:700;display:flex;align-items:center;gap:8px;">' +
          '<span style="width:9px;height:9px;border-radius:50%;background:' + (ia ? 'var(--success)' : 'var(--muted)') + ';display:inline-block;"></span>' +
          'Inteligência artificial: ' + (ia ? 'ligada' : 'desligada') +
        '</div>' +
        '<div style="font-size:12px;color:var(--muted);margin-top:4px;max-width:420px;line-height:1.6;">' +
          (ia
            ? 'Usada para escrever comentários e sugerir objetivos. Os números vêm sempre do scout — a IA não calcula estatística.'
            : 'As análises usam só as regras do app. Nada é enviado para fora.') +
        '</div>' +
      '</div>' +
      '<button class="btn btn-secondary btn-sm" onclick="toggleIA()">' + (ia ? 'Desligar' : 'Ligar') + '</button>' +
    '</div>';
}

async function apiRequest(method, path, body) {
  // Treinos+ agora é 100% local (aparelho + Firebase) — sem backend.
  if (path.indexOf('/training-plus') === 0) return _tpLocalApi(method, path, body);
  // IA: vai para a mini-função (Cloudflare Worker). Desligada ou fora do
  // ar, quem chamou cai no modo de regras.
  if (path.indexOf('/ai-analysis') === 0) {
    if (!_aiLigada()) throw new Error('IA desligada');
    const base = _AI_URL_DEFAULT;
    const res = await fetch(base.replace(/\/+$/, '') + path.replace('/ai-analysis', ''), {
      method, headers: { 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) {
      let extra = ''; try { extra = ' ' + (await res.text()).slice(0, 160); } catch (e) {}
      throw new Error('AI ' + res.status + extra);
    }
    return res.json();
  }
  // Não há mais servidor central. Qualquer outro caminho é código antigo:
  // falha na hora, em vez de abrir uma conexão para um host que hiberna e
  // deixar a tela parada por quase um minuto.
  throw new Error('Sem servidor central: ' + path);
}

const api = {
  get:    (path)       => apiRequest('GET',    path),
  post:   (path, body) => apiRequest('POST',   path, body),
  patch:  (path, body) => apiRequest('PATCH',  path, body),
  delete: (path)       => apiRequest('DELETE', path),
};

/* O espelho em Postgres saiu junto com o servidor central. Ele copiava
   cada goleiro salvo para o backend como "fonte da verdade durável"; esse
   backend não está mais no caminho do app, e um espelho que nunca espelha
   é só código para alguém confiar daqui a um ano. A fonte da verdade é o
   aparelho + Firebase, e a cópia de segurança é a de verdade: Clube →
   Backup. A chamada continua existindo porque salvarGoleira() a invoca. */
function _pgMirrorGoleira() { /* sem servidor central */ }

// O cartão "conectado / desconectado ao backend" saiu: mostrava o estado
// de um servidor que o app não usa mais, e "Desconectado" em vermelho
// assustava sem nada de errado estar acontecendo.


// Anexa o token do Firebase (quando logado via Google) para que regras do
// tipo "auth != null" aceitem as chamadas REST ao Realtime Database.
async function _rtdbToken() {
  try { const u = (typeof _firebaseAuth !== 'undefined' && _firebaseAuth) ? _firebaseAuth.currentUser : null; if (u) return await u.getIdToken(); } catch (e) {}
  return null;
}
async function _rtdbUrl(path) {
  const t = await _rtdbToken();
  return rtdbUrl + path + '.json' + (t ? '?auth=' + encodeURIComponent(t) : '');
}
function _rtdbErr(status) {
  // 401/403 = regras do banco negando (comum quando as regras de teste expiram)
  return new Error((status === 401 || status === 403) ? 'PERMISSAO' : ('HTTP ' + status));
}
async function rtdbGet(path) {
  const res = await fetch(await _rtdbUrl(path));
  if (!res.ok) throw _rtdbErr(res.status);
  return res.json();
}
async function rtdbPut(path, data) {
  const res = await fetch(await _rtdbUrl(path), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  if (!res.ok) throw _rtdbErr(res.status);
}
async function rtdbDelete(path) {
  const res = await fetch(await _rtdbUrl(path), { method: 'DELETE' });
  if (!res.ok) throw _rtdbErr(res.status);
}

/* ═══════════════════════════════════════════════════════════
   BACKUP & DADOS — exportar/importar arquivo + nuvem + exemplos
   Proteção contra perda de dados (tudo local vira 1 snapshot).
   ═══════════════════════════════════════════════════════════ */
// Chaves efêmeras/de dispositivo que NÃO devem ir no backup
const _BACKUP_SKIP = ['gkhub_session', 'gkhub_google_redirect', 'gkhub_fcm_token', 'gkhub_push_sub', 'gkhub_2fa_ok', 'gkhub_2fa', 'gkhub_2fa_secret', 'gkhub_club_key'];
function _gkSnapshot() {
  const data = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith('gkhub_') && !_BACKUP_SKIP.includes(k)) {
      let val = localStorage.getItem(k);
      // Reinsere as fotos (que ficam no IndexedDB) no backup, p/ ficar self-contained.
      const col = k.slice(6);
      if (_PHOTO_FIELD[col]) { try { val = JSON.stringify(_phResolveArr(JSON.parse(val), _PHOTO_FIELD[col])); } catch (e) {} }
      data[k] = val;
    }
  }
  return { _meta: { app: 'GK Hub', v: 38, exportedAt: new Date().toISOString() }, data };
}
function _gkRestore(snapshot) {
  const data = (snapshot && snapshot.data) ? snapshot.data : snapshot;
  if (!data || typeof data !== 'object') throw new Error('formato inválido');
  Object.keys(data).forEach(k => { if (k.startsWith('gkhub_') && !_BACKUP_SKIP.includes(k)) localStorage.setItem(k, data[k]); });
  // A chave do clube só viaja no backup PROTEGIDO (criptografado). Quando
  // presente, restaura para reconectar a nuvem automaticamente.
  if (data.gkhub_club_key) { try { localStorage.setItem('gkhub_club_key', data.gkhub_club_key); } catch (e) {} }
}
// ── Backup protegido por senha (AES-GCM + PBKDF2, 100% no navegador) ──
function _ab2b64(buf) { const b = new Uint8Array(buf); let s = ''; const c = 0x8000; for (let i = 0; i < b.length; i += c) s += String.fromCharCode.apply(null, b.subarray(i, i + c)); return btoa(s); }
function _b642u8(s) { return Uint8Array.from(atob(s), c => c.charCodeAt(0)); }
async function _bkKey(password, salt) {
  const km = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 150000, hash: 'SHA-256' }, km, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function _bkEncrypt(obj, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await _bkKey(password, salt);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj)));
  return { _gkenc: 1, v: 1, salt: _ab2b64(salt), iv: _ab2b64(iv), data: _ab2b64(ct) };
}
async function _bkDecrypt(wrapper, password) {
  const key = await _bkKey(password, _b642u8(wrapper.salt));
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: _b642u8(wrapper.iv) }, key, _b642u8(wrapper.data));
  return JSON.parse(new TextDecoder().decode(pt));
}
// Verificação de integridade: conta registros e mostra o estado do backup.
function verificarDados() {
  const el = document.getElementById('clb-integridade');
  const cols = [
    ['Goleiros(as)', 'goleiras'], ['Partidas', 'partidas'], ['Scouts', 'scouts'],
    ['Temporadas', 'seasons'], ['Pênaltis', 'penaltis'], ['Mapa de defesas', 'def_lances'],
    ['Lesões', 'lesoes'], ['Treinos+', 'tp_sessions'],
  ];
  const rows = cols.map(([lbl, k]) => `<div style="display:flex;justify-content:space-between;font-size:12px;padding:3px 0;"><span style="color:var(--muted);">${lbl}</span><b>${(DB.load(k) || []).length}</b></div>`).join('');
  // Tamanho aproximado dos dados
  let bytes = 0; try { for (let i = 0; i < localStorage.length; i++) { const kk = localStorage.key(i); if (kk && kk.startsWith('gkhub_')) bytes += (localStorage.getItem(kk) || '').length; } } catch (e) {}
  const kb = Math.round(bytes / 1024);
  const lastAuto = +(localStorage.getItem('gkhub_last_autobackup') || 0);
  const bkTxt = lastAuto ? 'último backup automático: ' + new Date(lastAuto).toLocaleString('pt-BR') : 'nenhum backup automático ainda';
  const orfaos = DB.scouts.filter(s => s.goalkeeperId && !DB.goleiras.some(g => g.id === s.goalkeeperId)).length;
  if (el) el.innerHTML =
    `<div style="background:var(--card-2);border:1px solid var(--border);border-radius:10px;padding:12px;">
      <div style="font-weight:700;font-size:12px;margin-bottom:8px;"><svg class=ic><use href=#i-magnifying-glass></use></svg> Integridade dos dados</div>
      ${rows}
      <div style="border-top:1px solid var(--border);margin-top:8px;padding-top:8px;font-size:11px;color:var(--muted);">
        Tamanho: ~${kb} KB · ${bkTxt}${orfaos ? ` · <span style="color:var(--warning);">${orfaos} scout(s) sem goleira vinculada</span>` : ' · <svg class=ic><use href=#i-check-circle></use></svg> sem inconsistências'}
      </div>
    </div>`;
  toast('Verificação concluída.', 'success');
}

function exportBackup() {
  const blob = new Blob([JSON.stringify(_gkSnapshot(), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = 'gkhub_backup_' + new Date().toISOString().slice(0, 10) + '.json'; a.click();
  URL.revokeObjectURL(url);
  try { logAudit('Dados', 'Exportou backup completo'); } catch (e) {}
  toast('Backup exportado. Guarde o arquivo em local seguro.', 'success');
}
async function exportBackupSecure() {
  if (!(window.crypto && crypto.subtle)) { toast('Navegador não suporta backup protegido. Use HTTPS.', 'error'); return; }
  const pw = prompt('Defina uma senha para proteger o backup.\nANOTE a senha — sem ela o arquivo não abre (não há recuperação).');
  if (pw == null) return;
  if (pw.length < 6) { toast('Use uma senha de pelo menos 6 caracteres.', 'error'); return; }
  if (prompt('Confirme a senha:') !== pw) { toast('As senhas não conferem.', 'error'); return; }
  try {
    const snap = _gkSnapshot();
    try { const ck = localStorage.getItem('gkhub_club_key'); if (ck) snap.data.gkhub_club_key = ck; } catch (e) {}   // chave do clube só no arquivo protegido
    const wrapper = await _bkEncrypt(snap, pw);
    const blob = new Blob([JSON.stringify(wrapper)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = 'gkhub_backup_protegido_' + new Date().toISOString().slice(0, 10) + '.gkhub'; a.click();
    URL.revokeObjectURL(url);
    try { logAudit('Dados', 'Exportou backup protegido (criptografado)'); } catch (e) {}
    toast('Backup protegido exportado. Guarde a senha — ela não pode ser recuperada.', 'success');
  } catch (e) { toast('Não foi possível gerar o backup protegido.', 'error'); }
}
function importBackupFile(input) {
  const f = input.files && input.files[0];
  // Backup é JSON: 80 MB já é muito acima de um clube grande com fotos.
  if (!_fileGuard(f, { image: false, maxMB: 80 })) { input.value = ''; return; }
  if (!confirm('Importar vai SOBRESCREVER os dados atuais deste navegador com o backup. Deseja continuar?')) { input.value = ''; return; }
  const r = new FileReader();
  r.onload = async () => {
    try {
      const parsed = JSON.parse(r.result);
      let snap = parsed;
      if (parsed && parsed._gkenc) {   // backup protegido
        const pw = prompt('Este backup é protegido. Digite a senha:');
        if (pw == null) { input.value = ''; return; }
        try { snap = await _bkDecrypt(parsed, pw); }
        catch (e) { toast('Senha incorreta ou arquivo corrompido.', 'error'); input.value = ''; return; }
      }
      _gkRestore(snap);
      try { logAudit('Dados', 'Importou backup'); } catch (e) {}
      toast('Backup restaurado! Recarregando…', 'success');
      setTimeout(() => location.reload(), 900);
    } catch (e) { toast('Arquivo de backup inválido.', 'error'); }
  };
  r.readAsText(f);
}
async function cloudBackup() {
  if (!rtdbUrl) { toast('Conecte o Firebase (aba Nuvem) para usar backup na nuvem.', 'info'); return; }
  try { netSetStatus('syncing'); await rtdbPut(_cp('/backups/latest'), _gkSnapshot()); netMarkSynced(); try { logAudit('Dados', 'Enviou backup para a nuvem'); } catch (e) {} toast('Backup salvo na nuvem.', 'success'); }
  catch (e) { toast(e.message==="PERMISSAO" ? "Sincronização bloqueada pelas regras do Firebase (veja as instruções). Seus dados continuam salvos neste aparelho." : 'Não foi possível enviar o backup.', 'error'); netSetStatus(navigator.onLine ? 'online' : 'offline'); }
}
async function cloudRestore() {
  if (!rtdbUrl) { toast('Conecte o Firebase (aba Nuvem) primeiro.', 'info'); return; }
  if (!confirm('Restaurar da nuvem vai SOBRESCREVER os dados locais. Continuar?')) return;
  try {
    // 'latest' existe só nos clubes antigos; hoje o backup grava apenas o
    // histórico. Tenta os dois, nessa ordem, para não quebrar ninguém.
    let snap = await rtdbGet(_cp('/backups/latest'));
    if (!snap) {
      const keys = await _rtdbShallow(_cp('/backups/history'));
      const dias = keys ? Object.keys(keys).sort() : [];
      if (dias.length) snap = await rtdbGet(_cp('/backups/history/' + dias[dias.length-1]));
    }
    if (!snap) { toast('Nenhum backup na nuvem ainda.', 'info'); return; }
    _gkRestore(snap); toast('Restaurado da nuvem. Recarregando…', 'success'); setTimeout(() => location.reload(), 900);
  }
  catch (e) { toast(e.message==="PERMISSAO" ? "Sincronização bloqueada pelas regras do Firebase (veja as instruções). Seus dados continuam salvos neste aparelho." : 'Não foi possível restaurar da nuvem.', 'error'); }
}
// Lista só as CHAVES de um caminho (shallow) — leve, não baixa o conteúdo.
async function _rtdbShallow(path) {
  const t = await _rtdbToken();
  const res = await fetch(rtdbUrl + path + '.json?shallow=true' + (t ? '&auth=' + encodeURIComponent(t) : ''));
  if (!res.ok) throw _rtdbErr(res.status);
  return res.json();
}

// Backup AUTOMÁTICO diário na nuvem, com histórico (mantém os últimos 10).
/* ── Backup automático ─────────────────────────────────────────────────
   Guarda o ESTADO de cada dia, para dar para voltar atrás. Não confundir
   com a sincronização: ela copia cada alteração na hora, então o dado do
   jogo de hoje já está na nuvem — mas uma exclusão errada também. O
   snapshot é o que permite desfazer isso.

   Falhar em silêncio aqui é pior que não ter backup: o técnico acreditaria
   estar protegido. Toda tentativa deixa rastro, e o estado aparece na tela
   de Clube.                                                             */
const _BK_STATUS_KEY = 'gkhub_backup_status';
function _bkStatus() {
  try { return JSON.parse(localStorage.getItem(_BK_STATUS_KEY) || 'null') || {}; }
  catch (e) { return {}; }
}
function _bkSetStatus(o) {
  try { localStorage.setItem(_BK_STATUS_KEY, JSON.stringify(o)); } catch (e) {}
  try { _bkRenderStatus(); } catch (e) {}
}
function _bkMotivo(e) {
  const m = String((e && e.message) || e || '');
  if (/PERMISSAO/i.test(m)) return 'as regras do Firebase recusaram a gravação';
  if (/quota|QUOTA/i.test(m)) return 'o espaço na nuvem acabou';
  if (/Failed to fetch|NetworkError|network/i.test(m)) return 'sem conexão com a nuvem';
  return m.slice(0, 80) || 'erro desconhecido';
}

async function _autoBackup(forcar) {
  if (!rtdbUrl) {
    _bkSetStatus(Object.assign(_bkStatus(), { ok: false, at: Date.now(),
      erro: 'nuvem não conectada' }));
    return false;
  }
  const last = +(localStorage.getItem('gkhub_last_autobackup') || 0);
  // Diário no uso normal; forçado, no máximo de hora em hora. O limite
  // existe para que salvar cinco scouts seguidos não dispare cinco envios.
  const intervalo = forcar ? 3600e3 : 20 * 3600e3;
  if (Date.now() - last < intervalo) return false;
  try {
    await _ensureClubMembership();
    const day = new Date().toISOString().slice(0, 10);
    const snap = _gkSnapshot();
    // Uma gravação só. Antes o mesmo arquivo ia para 'history' e para
    // 'latest' — metade do tráfego era cópia, e num celular no 4G da
    // quadra isso é dinheiro e tempo. Quem lê 'latest' agora cai no dia
    // mais recente do histórico.
    await rtdbPut(_cp('/backups/history/' + day), snap);
    localStorage.setItem('gkhub_last_autobackup', String(Date.now()));
    _bkSetStatus({ ok: true, at: Date.now(), dia: day,
                   kb: Math.round(JSON.stringify(snap).length / 1024), erro: '' });
    // Mantém os 10 dias mais recentes.
    try {
      const keys = await _rtdbShallow(_cp('/backups/history'));
      if (keys) { const ds = Object.keys(keys).sort(); while (ds.length > 10) { const k = ds.shift(); await rtdbDelete(_cp('/backups/history/' + k)); } }
    } catch (e) {}
    return true;
  } catch (e) {
    const st = _bkStatus();
    _bkSetStatus(Object.assign({}, st, { ok: false, at: Date.now(), erro: _bkMotivo(e) }));
    return false;
  }
}

/* Um backup que falha calado é pior que não ter backup: o técnico acredita
   estar protegido. Mas avisar a cada falha enche a tela de alerta que ele
   aprende a ignorar — e aí volta ao mesmo lugar. O meio: uma vez por
   sessão, e só quando já passou tempo demais de verdade.               */
let _bkJaAvisou = false;
function _bkAvisarSeVelho() {
  if (_bkJaAvisou || !rtdbUrl) return;
  const ultimo = +(localStorage.getItem('gkhub_last_autobackup') || 0);
  const st = _bkStatus();
  const dias = ultimo ? Math.floor((Date.now() - ultimo) / 86400e3) : 999;
  if (dias < 3) return;
  _bkJaAvisou = true;
  const motivo = (st && st.ok === false && st.erro) ? ' (' + st.erro + ')' : '';
  toast(ultimo
    ? 'Seu último backup na nuvem tem ' + dias + ' dias' + motivo + '. Abra Clube → Backup.'
    : 'Nenhum backup na nuvem ainda' + motivo + '. Abra Clube → Backup.', 'error');
}

// Depois de encerrar um jogo o dado mais valioso do dia acabou de nascer.
// O snapshot da manhã é anterior a ele, então vale um novo.
function _bkAposJogo() {
  try { setTimeout(() => { _autoBackup(true); }, 1500); } catch (e) {}
}

// Linha de status onde o técnico olha: diz QUANDO foi o último backup que
// deu certo, e o que houve quando não deu.
function _bkRenderStatus() {
  const el = document.getElementById('backup-status');
  if (!el) return;
  const st = _bkStatus();
  const ultimo = +(localStorage.getItem('gkhub_last_autobackup') || 0);
  const dias = ultimo ? Math.floor((Date.now() - ultimo) / 86400e3) : null;
  let cor = 'var(--success)', icone = 'i-check-circle', txt;
  if (!ultimo) {
    cor = 'var(--muted)'; icone = 'i-package';
    txt = 'Nenhum backup na nuvem ainda.';
  } else if (dias >= 3) {
    cor = 'var(--error)'; icone = 'i-warning';
    txt = 'Último backup há ' + dias + ' dias — ' + new Date(ultimo).toLocaleString('pt-BR') + '.';
  } else {
    txt = 'Último backup: ' + new Date(ultimo).toLocaleString('pt-BR') +
          (st.kb ? ' · ' + st.kb + ' KB' : '');
  }
  const falha = (st && st.ok === false && st.erro)
    ? '<div style="font-size:11px;color:var(--error);margin-top:4px;">A última tentativa falhou: ' +
      _esc(st.erro) + '. Os dados seguem salvos neste aparelho.</div>' : '';
  el.innerHTML =
    '<div style="display:flex;align-items:center;gap:8px;font-size:12px;color:' + cor + ';">' +
      '<svg class=ic><use href=#' + icone + '></use></svg><span>' + _esc(txt) + '</span>' +
    '</div>' + falha;
}

// Botão: backup agora, com resposta imediata.
async function backupAgora() {
  const btn = document.getElementById('bk-agora-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'Enviando…'; }
  localStorage.removeItem('gkhub_last_autobackup');   // ignora o limite de tempo
  const ok = await _autoBackup(true);
  if (btn) { btn.disabled = false; btn.textContent = 'Fazer backup agora'; }
  const st = _bkStatus();
  if (ok) toast('Backup enviado para a nuvem.', 'success');
  else toast('Backup não enviado: ' + (st.erro || 'tente de novo em instantes') + '.', 'error');
  try { renderBackupHistory(); } catch (e) {}
}

// Lista o histórico de backups da nuvem na tela de Config.
async function renderBackupHistory() {
  const el = document.getElementById('backup-history');
  if (!el) return;
  if (!rtdbUrl) { el.innerHTML = '<div style="font-size:12px;color:var(--muted);">Conecte a nuvem para ver o histórico.</div>'; return; }
  el.innerHTML = _skelLines(4, ['90%','80%','85%','70%']);
  try {
    const keys = await _rtdbShallow(_cp('/backups/history'));
    const days = keys ? Object.keys(keys).sort().reverse() : [];
    if (!days.length) { el.innerHTML = '<div style="font-size:12px;color:var(--muted);">Nenhum backup automático ainda (é criado 1x por dia ao abrir o app).</div>'; return; }
    el.innerHTML = days.map(d =>
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid var(--border);font-size:13px;">' +
        '<span><svg class=ic><use href=#i-package></use></svg> ' + _esc(d) + '</span>' +
        '<button class="btn btn-secondary btn-sm" onclick="restoreBackupDate(\'' + _esc(d) + '\')">Restaurar</button>' +
      '</div>').join('');
  } catch (e) {
    el.innerHTML = '<div style="font-size:12px;color:var(--error);">Não foi possível carregar o histórico.</div>';
  }
}
async function restoreBackupDate(day) {
  if (!confirm('Restaurar o backup de ' + day + '? Isso SOBRESCREVE os dados atuais deste aparelho.')) return;
  try {
    const snap = await rtdbGet(_cp('/backups/history/' + day));
    if (!snap) { toast('Backup não encontrado.', 'error'); return; }
    _gkRestore(snap);
    try { logAudit('Dados', 'Restaurou backup de ' + day); } catch (e) {}
    toast('Backup de ' + day + ' restaurado! Recarregando…', 'success');
    setTimeout(() => location.reload(), 900);
  } catch (e) { toast('Não foi possível restaurar esse backup.', 'error'); }
}

/* ── ADMIN — registro central de uso + painel "quem está usando" ──────
   Cada usuário grava só o PRÓPRIO registro em /registry/<uid>. Só o email
   admin consegue LER a lista inteira (imposto pelas regras do Firebase). */
const _ADMIN_EMAIL = 'pedro03376@gmail.com';
function _isAdmin() {
  try {
    const u = (typeof _firebaseAuth !== 'undefined' && _firebaseAuth) ? _firebaseAuth.currentUser : null;
    return !!(u && u.email && u.email.toLowerCase() === _ADMIN_EMAIL);
  } catch (e) { return false; }
}
async function _registerUsage() {
  if (!rtdbUrl) return;
  const u = (typeof _firebaseAuth !== 'undefined' && _firebaseAuth) ? _firebaseAuth.currentUser : null;
  if (!u || !u.uid) return;
  try {
    await rtdbPut('/registry/' + u.uid, {
      email: u.email || '', name: u.displayName || '',
      clubKey: _cloudClubKey(),
      goleiras: (DB.goleiras || []).length,
      partidas: (DB.partidas || []).length,
      treinos: (DB.load('tp_sessions') || []).length,
      lastSeen: new Date().toISOString(),
    });
  } catch (e) { /* silencioso: regras podem ainda não permitir */ }
}
function _relDateShort(iso) {
  try {
    const d = new Date(iso).getTime(); const diff = Date.now() - d;
    const dias = Math.floor(diff / 864e5);
    if (dias <= 0) return 'hoje';
    if (dias === 1) return 'ontem';
    if (dias < 30) return dias + ' dias';
    return new Date(iso).toLocaleDateString('pt-BR');
  } catch (e) { return '—'; }
}
async function renderAdminPanel() {
  const card = document.getElementById('admin-panel-card');
  const body = document.getElementById('admin-panel-body');
  if (!card || !body) return;
  if (!_isAdmin()) { card.style.display = 'none'; return; }
  card.style.display = 'block';
  body.innerHTML = _skelLines(5, ['100%','92%','96%','88%','80%']);
  try {
    const reg = await rtdbGet('/registry');
    const rows = reg ? Object.values(reg) : [];
    rows.sort((a, b) => String(b.lastSeen || '').localeCompare(String(a.lastSeen || '')));
    if (!rows.length) { body.innerHTML = '<div style="font-size:12px;color:var(--muted);">Nenhum registro ainda.</div>'; return; }
    const head = '<tr style="text-align:left;color:var(--muted);font-size:11px;"><th style="padding:6px;">Usuário</th><th style="padding:6px;">Clube</th><th style="padding:6px;">Últ. acesso</th><th style="padding:6px;">Gol.</th><th style="padding:6px;">Part.</th><th style="padding:6px;">Trein.</th></tr>';
    body.innerHTML =
      '<div style="font-size:12px;color:var(--muted);margin-bottom:8px;">' + rows.length + ' usuário(s) registrado(s):</div>' +
      '<div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:12px;"><thead>' + head + '</thead><tbody>' +
      rows.map(r =>
        '<tr style="border-top:1px solid var(--border);">' +
          '<td style="padding:6px;">' + _esc(r.name || r.email || '—') + '<br><span style="color:var(--muted);font-size:11px;">' + _esc(r.email || '') + '</span></td>' +
          '<td style="padding:6px;font-family:monospace;font-size:11px;word-break:break-all;">' + _esc(r.clubKey || '—') + '</td>' +
          '<td style="padding:6px;">' + _relDateShort(r.lastSeen) + '</td>' +
          '<td style="padding:6px;text-align:center;">' + (r.goleiras ?? '—') + '</td>' +
          '<td style="padding:6px;text-align:center;">' + (r.partidas ?? '—') + '</td>' +
          '<td style="padding:6px;text-align:center;">' + (r.treinos ?? '—') + '</td>' +
        '</tr>').join('') +
      '</tbody></table></div>';
  } catch (e) {
    body.innerHTML = '<div style="font-size:12px;color:var(--error);">Não foi possível carregar (verifique as regras do Firebase para /registry).</div>';
  }
}

/* ── Privacidade / LGPD — export e exclusão por atleta ─────── */
function _athleteData(gkId) {
  const gk = DB.goleiras.find(g => g.id === gkId) || {};
  const scouts = DB.scouts.filter(s => s.goalkeeperId === gkId);
  const pIds = new Set(scouts.map(s => s.partidaId));
  return {
    _meta: { app: 'GK Hub', tipo: 'dados_da_atleta_LGPD', exportadoEm: new Date().toISOString() },
    goleira: gk,
    partidas: DB.partidas.filter(p => p.goalkeeperId === gkId || pIds.has(p.id)),
    scouts, lesoes: DB.lesoes.filter(l => l.gkId === gkId),
    pid: DB.pid.filter(o => o.gkId === gkId),
    analisesIA: DB.aianalyses.filter(a => a.gkId === gkId),
  };
}
function exportAthleteData() {
  const gkId = document.getElementById('lgpd-gk')?.value;
  if (!gkId) { toast('Selecione a atleta.', 'info'); return; }
  const gk = DB.goleiras.find(g => g.id === gkId);
  const blob = new Blob([JSON.stringify(_athleteData(gkId), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = 'dados_' + (gk ? gk.nome.replace(/\s+/g, '_') : gkId) + '.json'; a.click();
  URL.revokeObjectURL(url);
  logAudit('LGPD', 'Exportou os dados da atleta ' + (gk ? gk.nome : gkId));
  toast('Dados da atleta exportados.', 'success');
}
function forgetAthlete() {
  const gkId = document.getElementById('lgpd-gk')?.value;
  if (!gkId) { toast('Selecione a atleta.', 'info'); return; }
  const gk = DB.goleiras.find(g => g.id === gkId);
  const nome = gk ? gk.nome : gkId;
  if (!confirm('DIREITO AO ESQUECIMENTO\n\nIsto apaga PERMANENTEMENTE todos os dados de "' + nome + '" (cadastro, scouts, lesões, PID, análises de IA) deste dispositivo e da nuvem. Recomenda-se exportar antes. Continuar?')) return;
  if (!confirm('Tem certeza? Esta ação não pode ser desfeita.')) return;
  const scouts = DB.scouts.filter(s => s.goalkeeperId === gkId);
  DB.saveScouts(DB.scouts.filter(s => s.goalkeeperId !== gkId));
  DB.saveGoleiras(DB.goleiras.filter(g => g.id !== gkId));
  DB.saveLesoes(DB.lesoes.filter(l => l.gkId !== gkId));
  DB.savePID(DB.pid.filter(o => o.gkId !== gkId));
  DB.saveAianalyses(DB.aianalyses.filter(a => a.gkId !== gkId));
  try { cloudDelete('goleiras', gkId); scouts.forEach(s => cloudDelete('scouts', s.id)); } catch (e) {}
  logAudit('LGPD', 'Exclusão total (direito ao esquecimento) de ' + nome);
  toast('Dados de ' + nome + ' apagados.', 'success');
  updateGoleiraSelects();
  _lgpdPopulate();
}
function _lgpdPopulate() {
  const sel = document.getElementById('lgpd-gk');
  if (!sel) return;
  sel.innerHTML = '<option value="">Selecionar atleta…</option>' + DB.goleiras.map(g => `<option value="${g.id}">${_esc(g.nome)}${g.consent ? ' ✓' : ''}</option>`).join('');
}

/* ── Política de Privacidade & Termos (com aceite) ──────────
   Rascunho jurídico-base em PT-BR. Os campos entre [colchetes] devem ser
   preenchidos pelo responsável pelo negócio e revisados por um advogado. */
// ═══════════════════════════════════════════════════════════
// ASSINATURA / COBRANÇA — R$ 99/mês · R$ 990/ano · teste 30 dias
// Local-first: estado em club_settings.sub (sincroniza via /clubinfo).
// Ativação por CÓDIGO gerado pelo admin (sem backend de pagamento).
// ═══════════════════════════════════════════════════════════
const BILLING = {
  // 30 dias: é o que as telas de cadastro e de login prometem. O código dava
  // 14 e o clube seria bloqueado na metade do prazo anunciado — divergência
  // encontrada na auditoria de primeiro uso.
  moeda: 'R$', mensal: 99, anual: 990, trialDays: 30,
  // Chave ALEATÓRIA, de propósito: ela fica no código, que é público, e uma
  // chave aleatória não revela CPF, e-mail nem telefone. Pode ser trocada no
  // banco sem mexer em mais nada aqui.
  pixKey: '5f98bd98-b6f8-4d40-901e-fa63b5132040',
  pixTitular: 'Pedro Henrique L. de S.',
  pixBanco: 'Nubank',
  pixCidade: 'Lages',   // usado no QR (padrão do Banco Central exige a cidade)

  /* CHAVE PÚBLICA DE LICENÇA (ECDSA P-256, formato JWK).
     ---------------------------------------------------------------
     Esta chave só CONFERE assinatura; ela não assina nada. A chave que
     assina fica num arquivo que só o dono do GK Hub tem, e nunca entra
     neste repositório — é isso que faz "só o dono libera código" ser
     verdade e não promessa.

     O modelo anterior não tinha isso: o código era um checksum com um
     salt escrito aqui mesmo. Como este arquivo é público (o app roda no
     navegador de quem usa), qualquer pessoa que abrisse o código-fonte
     podia gerar um código de licença anual válido em dois minutos.

     Enquanto estiver vazia, o app aceita os códigos do formato antigo
     para não deixar nenhum clube na mão — e avisa o dono, na tela de
     assinatura, que a tranca ainda não está no lugar. Para instalar:
     abra ferramentas/licenca.html, gere o par de chaves e cole aqui o
     JWK público que a ferramenta mostrar.                              */
  pubKeyJwk: {"crv":"P-256","kty":"EC","x":"82Xdiq9OCaPYggu4qrRRKKk8OJ-LrXABw9CfkxSBlc8","y":"-icW-xQqc7kelH7C9ICgs8GjN_D4WUE623IysjXGLKA","key_ops":["verify"],"ext":true},
};
function _subDay(ts) { try { return new Date(ts).toISOString().slice(0, 10); } catch (e) { return ''; } }
function _subGet() { const s = clubSettings(); return (s && s.sub) ? s.sub : null; }
function _subSet(sub) {
  const s = clubSettings(); s.sub = sub;
  try { localStorage.setItem('gkhub_club_settings', JSON.stringify(s)); } catch (e) {}
  try { _pushClubInfo({ ...s, igdWeights: igdWeights() }); } catch (e) {}   // sincroniza entre aparelhos do clube
}
function _subInit() {
  let sub = _subGet();
  if (!sub) {
    const now = Date.now();
    sub = { plan: 'trial', trialStart: now, paidUntil: now + BILLING.trialDays * 864e5, activatedAt: null, usedCodes: [] };
    _subSet(sub);
    return sub;
  }
  // Quem começou o teste quando trialDays era 14 recebeu metade do prazo que
  // as telas anunciavam. Estende para os 30 prometidos — só para TESTE, só
  // para ESTENDER, nunca encurta nada e nunca toca em assinatura paga.
  if (sub.plan === 'trial' && sub.trialStart) {
    const devido = sub.trialStart + BILLING.trialDays * 864e5;
    if (devido > (sub.paidUntil || 0)) {
      sub = { ...sub, paidUntil: devido };
      _subSet(sub);
      try { logAudit('Assinatura', 'Período de teste ajustado para ' + BILLING.trialDays + ' dias'); } catch (e) {}
    }
  }
  return sub;
}
function _subStatus() {
  const sub = _subGet() || _subInit();
  const now = Date.now(), until = sub.paidUntil || 0;
  return {
    state: until > now ? (sub.plan === 'trial' ? 'trial' : 'ativo') : 'expirado',
    plan: sub.plan, paidUntil: until, diasRest: Math.ceil((until - now) / 864e5), sub,
  };
}
/* ── Verificação do código de licença ─────────────────────────────────
   Formato novo:  GKH2.<dados>.<assinatura>
   <dados> é JSON em base64url: { p: 'anual'|'mensal', n: <nonce>,
   c: <código do clube, opcional> }. <assinatura> é ECDSA P-256 sobre o
   texto exato de <dados>, feita com a chave privada do dono.

   Checar assinatura em vez de checksum muda quem pode criar um código:
   com checksum, qualquer pessoa que lesse este arquivo; com assinatura,
   só quem tem o arquivo da chave privada — que não está aqui.          */
function _b64urlToBytes(s) {
  s = String(s || '').replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
let _subPubKeyCache = null;
async function _subPubKey() {
  if (!BILLING.pubKeyJwk) return null;
  if (_subPubKeyCache) return _subPubKeyCache;
  _subPubKeyCache = await crypto.subtle.importKey(
    'jwk', BILLING.pubKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  return _subPubKeyCache;
}
function _subChaveInstalada() { return !!BILLING.pubKeyJwk; }

// Lê o código novo e devolve { plan, nonce, clube } só se a assinatura
// bater. Qualquer defeito vira null — nunca "aceita na dúvida".
async function _subLerCodigoAssinado(code) {
  const partes = String(code || '').trim().split('.');
  if (partes.length !== 3 || partes[0] !== 'GKH2') return null;
  const key = await _subPubKey();
  if (!key) return null;
  let ok = false;
  try {
    ok = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' }, key,
      _b64urlToBytes(partes[2]), new TextEncoder().encode(partes[1]));
  } catch (e) { return null; }
  if (!ok) return null;
  let d;
  try { d = JSON.parse(new TextDecoder().decode(_b64urlToBytes(partes[1]))); } catch (e) { return null; }
  if (!d || (d.p !== 'anual' && d.p !== 'mensal') || !d.n) return null;
  return { plan: d.p, nonce: String(d.n), clube: d.c ? String(d.c) : null };
}

// Formato antigo (checksum). Só vale enquanto a chave pública não foi
// instalada: aposentar os dois de uma vez deixaria clubes sem ativar.
function _subChecksum(planToken, nonce) {
  const base = planToken + '|' + nonce + '|gkhub-2026-assinatura';
  let h = 0; for (let i = 0; i < base.length; i++) h = (h * 31 + base.charCodeAt(i)) >>> 0;
  return ('0' + (h % 1296).toString(36)).slice(-2).toUpperCase();
}
function _subLerCodigoAntigo(code) {
  const c = String(code || '').trim().toUpperCase().replace(/\s+/g, '');
  const m = c.match(/^GKH-(MENSAL|ANUAL)-([A-Z0-9]{4,8})-([A-Z0-9]{2})$/);
  if (!m) return null;
  if (_subChecksum(m[1], m[2]) !== m[3]) return null;
  return { plan: m[1] === 'ANUAL' ? 'anual' : 'mensal', nonce: m[2], clube: null };
}

async function _subApplyCode(raw) {
  const entrada = String(raw || '').trim();
  if (!entrada) return { ok: false, msg: 'Cole o código de ativação.' };

  let lido = await _subLerCodigoAssinado(entrada);
  if (!lido && !_subChaveInstalada()) lido = _subLerCodigoAntigo(entrada);
  if (!lido) return { ok: false, msg: 'Código inválido. Confira se copiou inteiro e tente de novo.' };

  // Código emitido para um clube específico não serve em outro: é o que
  // impede uma licença paga de circular entre clubes.
  if (lido.clube) {
    let meu = '';
    try { meu = (typeof _cloudClubKey === 'function') ? _cloudClubKey() : ''; } catch (e) {}
    if (lido.clube !== meu) {
      return { ok: false, msg: 'Este código foi emitido para outro clube. Peça um código para o código do seu clube.' };
    }
  }

  const sub = _subGet() || _subInit();
  sub.usedCodes = sub.usedCodes || [];
  if (sub.usedCodes.includes(lido.nonce)) return { ok: false, msg: 'Este código já foi usado neste clube.' };
  const months = lido.plan === 'anual' ? 12 : 1;
  const d = new Date(Math.max(Date.now(), sub.paidUntil || 0));
  d.setMonth(d.getMonth() + months);
  sub.paidUntil = d.getTime();
  sub.plan = lido.plan;
  sub.activatedAt = Date.now();
  sub.usedCodes.push(lido.nonce);
  _subSet(sub);
  try { logAudit('Assinatura', 'Ativou plano ' + sub.plan + ' até ' + _subDay(sub.paidUntil)); } catch (e) {}
  return { ok: true, plan: sub.plan, until: sub.paidUntil };
}
const _SUB_META = {
  trial:    { lbl: 'Teste grátis', col: 'var(--primary-text)' },   // #3B82F6 dava 3.9:1 no fundo escuro; este dá 5.7:1
  ativo:    { lbl: 'Ativo',        col: '#10B981' },
  expirado: { lbl: 'Expirado',     col: '#EF4444' },
};
function renderSubCard() {
  const box = document.getElementById('sub-status-box'); if (!box) return;
  const st = _subStatus(), meta = _SUB_META[st.state];
  const planLbl = st.plan === 'anual' ? 'Anual' : st.plan === 'mensal' ? 'Mensal' : 'Teste';
  const quando = st.state === 'expirado'
    ? 'Expirou em ' + (st.paidUntil ? formatDate(_subDay(st.paidUntil)) : '—')
    : (st.diasRest + ' dia(s) restante(s) · até ' + formatDate(_subDay(st.paidUntil)));
  box.innerHTML =
    '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">' +
      '<span style="background:' + meta.col + '22;color:' + meta.col + ';border:1px solid ' + meta.col + '55;padding:4px 12px;border-radius:999px;font-weight:700;font-size:13px;">' + meta.lbl + '</span>' +
      '<span style="font-size:13px;color:var(--muted);">Plano: <b style="color:var(--text);">' + planLbl + '</b> · ' + quando + '</span>' +
    '</div>' +
    '<div style="display:flex;gap:10px;flex-wrap:wrap;">' +
      '<button class="btn btn-primary btn-sm" onclick="openSub(false)">' + (st.state === 'expirado' ? '<svg class=ic><use href=#i-credit-card></use></svg> Assinar / Renovar' : '<svg class=ic><use href=#i-credit-card></use></svg> Gerenciar assinatura') + '</button>' +
    '</div>';
}
/* ── QR do PIX (BR Code) ──────────────────────────────────────────────
   Monta o payload no formato EMV do Banco Central. Cada campo é
   "ID + tamanho em 2 dígitos + valor", e o último é o CRC do que veio
   antes. Erro aqui significa pagamento que não acontece, então há teste
   conferindo o CRC contra o vetor padrão e relendo o payload campo a campo.

   Sem valor fixo de propósito: o mesmo QR serve para o plano mensal e o
   anual, e o técnico confirma a quantia no app do banco.                */
function _emv(id, valor) {
  const v = String(valor);
  return id + String(v.length).padStart(2, '0') + v;
}
// CRC-16/CCITT-FALSE: polinômio 0x1021, valor inicial 0xFFFF.
function _crc16(str) {
  let crc = 0xFFFF;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1);
      crc &= 0xFFFF;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
// Bancos lidam mal com acento e minúscula nesses campos; o padrão também
// limita o tamanho (nome 25, cidade 15).
function _pixTexto(s, max) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9 .-]/g, '').toUpperCase().trim().slice(0, max);
}
function _pixBRCode() {
  if (!BILLING.pixKey) return '';
  const conta = _emv('00', 'BR.GOV.BCB.PIX') + _emv('01', BILLING.pixKey);
  const corpo =
      _emv('00', '01')                                   // formato do payload
    + _emv('26', conta)                                  // dados da conta PIX
    + _emv('52', '0000')                                 // categoria do comerciante
    + _emv('53', '986')                                  // moeda: BRL
    + _emv('58', 'BR')                                   // país
    + _emv('59', _pixTexto(BILLING.pixTitular, 25))      // recebedor
    + _emv('60', _pixTexto(BILLING.pixCidade, 15))       // cidade
    + _emv('62', _emv('05', '***'))                      // sem identificador
    + '6304';                                            // cabeçalho do CRC
  return corpo + _crc16(corpo);
}
function _subCopyBRCode() {
  try { navigator.clipboard.writeText(_pixBRCode()); toast('Código PIX copiado! Cole no app do banco.', 'success'); }
  catch (e) { toast('Não foi possível copiar. Use a chave acima.', 'error'); }
}
// Desenha o QR depois que o modal existe na tela.
function _subRenderQR() {
  const el = document.getElementById('sub-pix-qr');
  if (!el || typeof QRCode === 'undefined') return;
  const payload = _pixBRCode();
  if (!payload) return;
  el.innerHTML = '';
  try {
    new QRCode(el, { text: payload, width: 164, height: 164,
      colorDark: '#000000', colorLight: '#FFFFFF', correctLevel: QRCode.CorrectLevel.M });
  } catch (e) { el.style.display = 'none'; }
}

function _subBodyHTML(gate) {
  const st = _subStatus();
  const meta = _SUB_META[st.state];
  const quem = [BILLING.pixTitular, BILLING.pixBanco].filter(Boolean).join(' · ');
  const pix = BILLING.pixKey
    ? ('<div style="display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap;margin-top:8px;">' +
         // QR primeiro: no celular, apontar a câmera do banco é mais rápido e
         // erra menos que colar um código de 36 caracteres.
         '<div style="text-align:center;flex-shrink:0;">' +
           '<div id="sub-pix-qr" style="background:#fff;padding:8px;border-radius:10px;line-height:0;"></div>' +
           '<div style="font-size:11px;color:var(--muted);margin-top:6px;">Aponte a câmera do<br>app do seu banco</div>' +
         '</div>' +
         '<div style="flex:1;min-width:200px;">' +
           (quem ? '<div style="font-size:13px;margin-bottom:8px;">Para <b>' + _esc(BILLING.pixTitular) + '</b>' +
                   (BILLING.pixBanco ? ' <span style="color:var(--muted);">(' + _esc(BILLING.pixBanco) + ')</span>' : '') + '</div>' : '') +
           '<div style="font-size:12px;color:var(--muted);margin-bottom:4px;">Ou use a chave aleatória:</div>' +
           '<code style="display:block;background:var(--bg);padding:8px 10px;border-radius:8px;font-size:12px;word-break:break-all;">' + _esc(BILLING.pixKey) + '</code>' +
           '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">' +
             '<button class="btn btn-secondary btn-sm" onclick="_subCopyPix()">Copiar chave</button>' +
             '<button class="btn btn-secondary btn-sm" onclick="_subCopyBRCode()">Copiar código PIX</button>' +
           '</div>' +
         '</div>' +
       '</div>')
    : '<div style="font-size:12px;color:var(--warning);margin-top:6px;">Chave PIX ainda não configurada — fale com o suporte do GK Hub para pagar.</div>';
  /* O gerador de código SAIU do app. Ele ficava atrás de um "só aparece
     para o admin", mas o algoritmo estava no mesmo arquivo que todo
     navegador baixa: esconder o botão não escondia a receita. Agora o
     código é assinado por uma chave privada que mora fora daqui, e o
     gerador é uma página separada que não vai para o ar. Este bloco só
     lembra o dono disso — e avisa se a tranca ainda não foi instalada. */
  const adminBlock = (typeof _isAdmin === 'function' && _isAdmin())
    ? ('<div style="margin-top:18px;border-top:1px dashed var(--border);padding-top:14px;font-size:12px;color:var(--muted);line-height:1.6;">' +
        '<div style="font-weight:700;font-size:13px;color:var(--text);margin-bottom:6px;"><svg class=ic><use href=#i-key></use></svg> Emissão de códigos</div>' +
        (_subChaveInstalada()
          ? 'Os códigos são gerados fora do app, em <code>ferramentas/licenca.html</code>, com a sua chave privada. Nenhum outro aparelho consegue emitir um código válido.'
          : '<span style="color:var(--warning);font-weight:700;">A chave de licença ainda não foi instalada.</span> ' +
            'Até lá o app aceita os códigos do formato antigo, cujo cálculo está visível no código-fonte público — ou seja, hoje qualquer pessoa consegue gerar um. ' +
            'Abra <code>ferramentas/licenca.html</code>, gere o par de chaves e instale a pública.') +
      '</div>')
    : '';
  return (
    (gate
      ? '<div style="text-align:center;margin-bottom:14px;"><div style="font-size:30px;"><svg class=ic><use href=#i-lock></use></svg></div><div style="font-weight:800;font-size:18px;margin-top:4px;">Seu acesso expirou</div><div style="font-size:13px;color:var(--muted);margin-top:4px;">Seus dados estão salvos. Assine para continuar usando — ou exporte tudo quando quiser.</div></div>'
      : '<div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;"><span style="background:' + meta.col + '22;color:' + meta.col + ';border:1px solid ' + meta.col + '55;padding:4px 12px;border-radius:999px;font-weight:700;font-size:13px;">' + meta.lbl + '</span>' +
        '<span style="font-size:13px;color:var(--muted);">' + (st.state === 'expirado' ? 'Renove para reativar' : st.diasRest + ' dia(s) · até ' + formatDate(_subDay(st.paidUntil))) + '</span></div>') +
    '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:16px;">' +
      '<div style="border:1px solid var(--border);border-radius:12px;padding:14px;text-align:center;">' +
        '<div style="font-size:12px;color:var(--muted);">Mensal</div><div style="font-size:24px;font-weight:800;">' + BILLING.moeda + ' ' + BILLING.mensal + '</div><div style="font-size:11px;color:var(--muted);">por mês / clube</div></div>' +
      '<div style="border:1px solid var(--primary);border-radius:12px;padding:14px;text-align:center;position:relative;">' +
        '<div style="position:absolute;top:-9px;left:50%;transform:translateX(-50%);background:var(--primary);color:#fff;font-size:9px;font-weight:700;padding:2px 8px;border-radius:999px;">2 MESES GRÁTIS</div>' +
        '<div style="font-size:12px;color:var(--muted);">Anual</div><div style="font-size:24px;font-weight:800;">' + BILLING.moeda + ' ' + BILLING.anual + '</div><div style="font-size:11px;color:var(--muted);">por ano / clube</div></div>' +
    '</div>' +
    '<div style="font-weight:700;font-size:13px;margin-bottom:4px;">1) Pague via PIX</div>' + pix +
    '<div style="font-weight:700;font-size:13px;margin:16px 0 4px;">2) Informe o código de ativação</div>' +
    '<div style="font-size:12px;color:var(--muted);margin-bottom:8px;">Após o pagamento, envie o comprovante e você receberá um código. Cole aqui:</div>' +
    '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
      // sem text-transform: o código assinado diferencia maiúscula de
      // minúscula, e forçar caixa alta na tela quebrava a colagem.
      '<input class="form-input" id="sub-code-input" placeholder="Cole aqui o código que você recebeu" style="flex:1;min-width:200px;" spellcheck="false" autocapitalize="off" autocorrect="off">' +
      '<button class="btn btn-primary" onclick="aplicarCodigoAssinatura(' + (gate ? 'true' : 'false') + ')">Ativar</button>' +
    '</div>' +
    '<div id="sub-code-msg" style="font-size:12px;margin-top:8px;"></div>' +
    (gate
      ? '<div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:16px;border-top:1px solid var(--border);padding-top:14px;">' +
          '<button class="btn btn-secondary btn-sm" onclick="exportBackup()"><svg class=ic><use href=#i-download-simple></use></svg> Exportar meus dados</button>' +
          '<button class="btn btn-ghost btn-sm" onclick="openLegal()"><svg class=ic><use href=#i-file-text></use></svg> Política & Termos</button>' +
          '<button class="btn btn-ghost btn-sm" onclick="authLogout()">Sair</button>' +
        '</div>'
      : '') +
    adminBlock
  );
}
function openSub(gate) {
  const ov = document.getElementById('sub-block'); if (!ov) return;
  const body = document.getElementById('sub-body'); if (body) body.innerHTML = _subBodyHTML(gate);
  const close = document.getElementById('sub-close'); if (close) close.style.display = gate ? 'none' : 'flex';
  ov.dataset.gate = gate ? '1' : '';
  ov.style.display = 'flex';
  try { _subRenderQR(); } catch (e) {}   // o QR só pode ser desenhado com o modal já na tela
}
function closeSub() { const ov = document.getElementById('sub-block'); if (ov && ov.dataset.gate !== '1') ov.style.display = 'none'; }
function _subCopyPix() { try { navigator.clipboard.writeText(BILLING.pixKey || ''); toast('Chave PIX copiada!', 'success'); } catch (e) {} }
async function aplicarCodigoAssinatura(gate) {
  const inp = document.getElementById('sub-code-input');
  const msg = document.getElementById('sub-code-msg');
  const r = await _subApplyCode(inp ? inp.value : '');
  if (!r.ok) { if (msg) { msg.style.color = 'var(--error)'; msg.textContent = '✕ ' + r.msg; } return; }
  if (msg) { msg.style.color = 'var(--success)'; msg.textContent = '✓ Plano ' + (r.plan === 'anual' ? 'anual' : 'mensal') + ' ativado até ' + formatDate(_subDay(r.until)) + '!'; }
  toast('Assinatura ativada!', 'success');
  try { renderSubCard(); } catch (e) {}
  if (gate) { setTimeout(() => location.reload(), 1200); }
  else { setTimeout(() => { closeSub(); }, 1200); }
}
function _subEnforce() {
  _subInit();
  if (typeof _isAdmin === 'function' && _isAdmin()) return false;   // dono nunca é bloqueado
  if (_subStatus().state === 'expirado') { openSub(true); return true; }
  return false;
}
// Canal de atendimento. A Política de Privacidade cita este endereço como o
// contato do controlador E do encarregado (DPO), então ele não é decoração:
// é o canal que a LGPD obriga a existir. Fica numa constante só para não
// haver chance de divergir entre a política e o que a tela mostra.
const SUPORTE_EMAIL = 'assessoriaphstudios@gmail.com';
function abrirSuporte(assunto) {
  const corpo = [
    '', '', '--- não apague, ajuda a te atender mais rápido ---',
    'Versão: ' + (typeof APP_VERSION !== 'undefined' ? APP_VERSION : '?'),
    'Clube: ' + ((clubSettings() || {}).nome || '—'),
    'Aparelho: ' + navigator.userAgent,
  ].join('\n');
  location.href = 'mailto:' + SUPORTE_EMAIL
    + '?subject=' + encodeURIComponent('GK Hub — ' + (assunto || 'Suporte'))
    + '&body=' + encodeURIComponent(corpo);
}
const LEGAL_VERSION = '2026-10.2';   // revisão: passou a nomear o canal de atendimento (controlador e DPO)
function _legalHTML() {
  return (
    '<p style="font-size:11px;color:var(--muted);">Versão ' + LEGAL_VERSION + '</p>' +
    '<h3 style="margin:12px 0 6px;">Política de Privacidade</h3>' +
    '<p><b>Controlador:</b> GK Hub, com contato pelo e-mail <b>' + SUPORTE_EMAIL + '</b>. O GK Hub é uma plataforma de análise de desempenho de goleiros(as) de futsal e beach soccer.</p>' +
    '<p><b>Dados que tratamos:</b> dados do clube; dados de atletas (nome, data de nascimento, dados físicos, posição, foto opcional) e dados de desempenho (scouts, partidas, notas, lesões, plano individual). Não solicitamos dados sensíveis além dos necessários à finalidade esportiva.</p>' +
    '<p><b>Finalidade:</b> registrar e analisar o desempenho esportivo dos(as) atletas para uso da comissão técnica.</p>' +
    '<p><b>Base legal e menores:</b> o tratamento é feito mediante <b>consentimento</b>. Para atletas <b>menores de idade</b>, o consentimento é dado e registrado pelo(a) <b>responsável legal</b> no cadastro do(a) atleta (nome do responsável e data).</p>' +
    '<p><b>Compartilhamento:</b> os dados são armazenados em nuvem (Google Firebase) para sincronização entre dispositivos do clube. Recursos de IA usam a API do Google (Gemini) apenas com dados de desempenho, sem identificar o(a) atleta além do necessário. Não vendemos dados.</p>' +
    '<p><b>Direitos do titular:</b> acesso, correção, <b>portabilidade</b> (exportar em JSON) e <b>eliminação</b> (direito ao esquecimento) — exercidos no próprio app (Clube → Privacidade e LGPD) ou pelo contato acima.</p>' +
    '<p><b>Segurança e retenção:</b> dados isolados por clube; sessão e 2FA nunca saem do aparelho; ações ficam registradas na Auditoria. Os dados são mantidos enquanto o clube usar o serviço e podem ser apagados a qualquer momento pelo titular/responsável.</p>' +
    '<p><b>Encarregado (DPO):</b> solicitações sobre dados pessoais podem ser feitas pelo e-mail <b>' + SUPORTE_EMAIL + '</b>, que responde em até 15 dias.</p>' +
    '<h3 style="margin:16px 0 6px;">Termos de Uso</h3>' +
    '<p>1. O GK Hub concede uma licença de uso pessoal e intransferível à comissão técnica do clube assinante.</p>' +
    '<p>2. O(a) usuário(a) é responsável pela veracidade dos dados inseridos e por obter o consentimento dos titulares (ou responsáveis, no caso de menores).</p>' +
    '<p>3. <b>Assinatura:</b> o uso é mediante plano pago, conforme o plano contratado. O período de teste, quando houver, é informado no cadastro.</p>' +
    '<p>4. O serviço é fornecido "como está"; buscamos disponibilidade e precisão, mas não garantimos ausência de falhas. Faça backups (o app oferece exportação).</p>' +
    '<p>5. Foro e legislação: comarca do domicílio do contratante, Brasil, conforme a LGPD (Lei 13.709/2018).</p>'
  );
}
function openLegal(gate) {
  const body = document.getElementById('modal-legal-body');
  const bar = document.getElementById('legal-accept-bar');
  const closeBtn = document.getElementById('legal-close');
  if (!body) return;
  body.innerHTML = _legalHTML();
  const chk = document.getElementById('legal-accept-chk');
  if (chk) chk.checked = false;
  if (bar) bar.style.display = gate ? 'flex' : 'none';
  if (closeBtn) closeBtn.style.display = gate ? 'none' : 'flex'; // no modo gate, exige aceite
  openModal('modal-legal');
}
function aceitarLegal() {
  const chk = document.getElementById('legal-accept-chk');
  if (chk && !chk.checked) { toast('Marque a caixa para aceitar.', 'info'); return; }
  try { localStorage.setItem('gkhub_legal', JSON.stringify({ v: LEGAL_VERSION, at: new Date().toISOString() })); } catch (e) {}
  const closeBtn = document.getElementById('legal-close'); if (closeBtn) closeBtn.style.display = 'flex';
  closeModal('modal-legal');
  try { logAudit('LGPD', 'Aceitou Termos e Política de Privacidade (' + LEGAL_VERSION + ')'); } catch (e) {}
  toast('Termos aceitos. Bom trabalho!', 'success');
  try { setTimeout(_maybeShowWelcome, 300); } catch (e) {} // retoma boas-vindas/onboarding
}
function _legalAccepted() {
  try { const a = JSON.parse(localStorage.getItem('gkhub_legal') || 'null'); return !!(a && a.v === LEGAL_VERSION); } catch (e) { return false; }
}
function _maybeShowLegal() {
  if (!_legalAccepted()) openLegal(true);
}

function loadSampleData() {
  if (DB.goleiras.length && !confirm('Já existem dados. Adicionar goleiras de exemplo mesmo assim?')) return;
  const mk = (n) => 'x' + Date.now().toString(36) + n + Math.floor(Math.random() * 1e5).toString(36);
  const g1 = mk('a'), g2 = mk('b');
  const gks = DB.goleiras.concat([
    { id: g1, nome: 'Ana (exemplo)', equipe: 'Time Exemplo', categoria: 'Sub-17', naipe: 'feminino', pe: 'Direito', mao: 'Direita', criadoEm: new Date().toISOString() },
    { id: g2, nome: 'Bia (exemplo)', equipe: 'Time Exemplo', categoria: 'Adulto', naipe: 'feminino', pe: 'Esquerdo', mao: 'Esquerda', criadoEm: new Date().toISOString() },
  ]);
  DB.saveGoleiras(gks);
  const pts = DB.partidas.slice(), scs = DB.scouts.slice();
  const base = new Date();
  for (let i = 0; i < 6; i++) {
    const pid = mk('p' + i); const gid = i % 2 ? g2 : g1;
    const d = new Date(base); d.setDate(d.getDate() - (i * 7));
    const gf = 2 + (i % 3), gc = i % 3;
    pts.push({ id: pid, adversario: 'Adversário ' + (i + 1), competicao: 'Liga Exemplo', data: d.toISOString().slice(0, 10), goalkeeperId: gid, gf, gc });
    scs.push({ id: mk('s' + i), goalkeeperId: gid, partidaId: pid, dad: 3 + (i % 3), dae: 2, dbd: 2, dbe: 1, dc: 1, d1x1: 1, esq: 0, gda: gc, gfa: 0, gpe: 0, gfl: 0, dpc: 7 + i, dpe: 2, dmc: 3, dme: 1, int: 2, sai: 1 });
  }
  DB.savePartidas(pts); DB.saveScouts(scs);
  try { logAudit('Dados', 'Carregou dados de exemplo'); } catch (e) {}
  toast('Dados de exemplo carregados! Recarregando…', 'success');
  setTimeout(() => location.reload(), 900);
}

/* ═══════════════════════════════════════════════════════════════════
   ÁREA DA ATLETA — ela entra no celular dela e vê só o que é dela.

   COMO FUNCIONA. O técnico publica um retrato da ficha de UMA goleira
   em /atletas/<código>, fora do espaço do clube. A atleta abre o app,
   digita o código e baixa esse retrato. O aparelho dela nunca recebe o
   código do clube, nem a lista de goleiras, nem partida de ninguém: o
   que não é dela não sai do aparelho do técnico.

   POR QUE NÃO BASTA "ESCONDER AS TELAS". A alternativa era dar a ela o
   acesso do clube e esconder o que não é dela na interface. Os dados
   das outras estariam no aparelho dela, a um toque de distância em
   qualquer ferramenta de navegador. Esconder não é separar.

   O QUE ISTO É, HONESTAMENTE. O código é uma chave: quem tiver o código
   lê a ficha. Ele tem 160 bits de aleatoriedade — ninguém adivinha. Mas
   se a atleta repassar o código, quem receber também vê. É o mesmo
   modelo de um link secreto de documento. Por isso o técnico pode
   REVOGAR a qualquer momento, e revogar apaga o retrato da nuvem.

   O que a atleta NÃO consegue fazer: escrever qualquer coisa. O app
   dela só lê; não há função de gravar neste caminho.                  */
const _ATLETA_KEY = 'gkhub_atleta';        // o que a ATLETA guarda no aparelho dela
const _ATLETA_V   = 1;

// 160 bits: o código é a única coisa que protege a ficha, então ele é
// gerado pelo gerador criptográfico, não por Math.random.
function _atletaNovoCodigo() {
  const b = crypto.getRandomValues(new Uint8Array(20));
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // sem I, O, 0, 1: são lidos errado
  let s = '';
  for (const x of b) s += A[x % 32];
  return s.replace(/(.{4})(?=.)/g, '$1-');        // GK7F-9QXA-… para ditar por telefone
}
function _atletaCodigoLimpo(c) { return String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }

/* O retrato que vai para a nuvem. Montado a partir de _fichaGoleira, a
   mesma função do Relatório Geral — um lugar só para a verdade, em vez
   de dois cálculos que divergem com o tempo. */
function _atletaPayload(g) {
  const f = _fichaGoleira(g);
  const clb = (function () { try { return JSON.parse(localStorage.getItem('gkhub_club_settings') || '{}'); } catch (e) { return {}; } })();

  // Nota jogo a jogo, com adversário e data — é o que ela reconhece.
  const jogos = f.scouts.map(s => {
    const p = DB.partidas.find(x => String(x.id) === String(s.partidaId));
    return {
      data: p ? (p.data || '') : '',
      adv: p ? String(p.adversario || '').slice(0, 40) : '',
      nota: calcPerformance(s),
    };
  }).filter(j => j.nota !== null)
    .sort((a, b) => String(a.data).localeCompare(String(b.data)));

  const n = (k) => f.soma(k);
  return {
    v: _ATLETA_V,
    emitidoEm: Date.now(),
    clube: String(clb.display || clb.nome || 'Meu clube').slice(0, 80),
    cor: String(clb.cor1 || '').slice(0, 20),
    gk: {
      nome: String(g.nome || '').slice(0, 80),
      equipe: String(g.equipe || '').slice(0, 60),
      categoria: String(g.categoria || '').slice(0, 40),
      num: g.num || '',
    },
    resumo: {
      jogos: f.jogos, media: f.media, melhor: f.melhor, pior: f.pior,
      defesas: f.defesas, gols: f.gols, finalizacoes: f.finalizacoes,
    },
    jogos,
    defesas: { dad: n('dad'), dae: n('dae'), dbd: n('dbd'), dbe: n('dbe'), dc: n('dc'), d1x1: n('d1x1'), esq: n('esq') },
    bola: { maoC: f.maoC, maoT: f.maoT, peC: f.peC, peT: f.peT, int: n('int'), sai: n('sai') },
    evolucao: f.evolucao || null,
    treino: { presencas: f.treino.presencas, chamadas: f.treino.chamadas,
              rpeSoma: f.treino.rpeSoma, rpeN: f.treino.rpeN, carga: f.treino.carga },
    metas: f.metas.slice(0, 20).map(m => ({
      descricao: String(m.descricao || '').slice(0, 200),
      area: String(m.area || '').slice(0, 40),
      status: String(m.status || '').slice(0, 30),
      progresso: m.progresso != null ? m.progresso : null,
    })),
    lacunas: f.lacunas.slice(0, 8),
  };
}

// ── Lado do técnico ────────────────────────────────────────────────
function _atletaDaGoleira(gkId) {
  const g = DB.goleiras.find(x => x.id === gkId);
  return (g && g.atletaCodigo) ? g.atletaCodigo : null;
}
async function publicarAtleta(gkId, silencioso) {
  const g = DB.goleiras.find(x => x.id === gkId);
  if (!g) { toast('Goleira não encontrada.', 'error'); return null; }
  if (!rtdbUrl) { toast('Sem nuvem conectada — não dá para publicar o acesso.', 'error'); return null; }
  const u = _me();
  if (!u || !u.uid) { toast('Entre com a sua conta Google para publicar o acesso da atleta.', 'error'); return null; }

  const codigo = g.atletaCodigo || _atletaNovoCodigo();
  const payload = Object.assign({ dono: u.uid }, _atletaPayload(g));
  try {
    await rtdbPut('/atletas/' + _atletaCodigoLimpo(codigo), payload);
  } catch (e) {
    toast('Não foi possível publicar: ' + (e && e.message === 'PERMISSAO'
      ? 'as regras da nuvem ainda não liberam a área da atleta.' : 'falha de rede.'), 'error');
    return null;
  }
  if (!g.atletaCodigo) {
    const lista = DB.goleiras;
    const alvo = lista.find(x => x.id === gkId);
    if (alvo) { alvo.atletaCodigo = codigo; DB.saveGoleiras(lista); }
  }
  try { logAudit('Atleta', 'Publicou o acesso de ' + g.nome); } catch (e) {}
  if (!silencioso) toast('Acesso de ' + g.nome + ' publicado.', 'success');
  return codigo;
}
async function revogarAtleta(gkId) {
  const g = DB.goleiras.find(x => x.id === gkId);
  if (!g || !g.atletaCodigo) return;
  if (!confirm('Revogar o acesso de ' + g.nome + '?\n\nO código dela para de funcionar na hora e a ficha some da nuvem. '
             + 'Dá para gerar um novo depois — será um código diferente.')) return;
  try { await rtdbDelete('/atletas/' + _atletaCodigoLimpo(g.atletaCodigo)); } catch (e) {}
  const lista = DB.goleiras;
  const alvo = lista.find(x => x.id === gkId);
  if (alvo) { delete alvo.atletaCodigo; DB.saveGoleiras(lista); }
  try { logAudit('Atleta', 'Revogou o acesso de ' + g.nome); } catch (e) {}
  toast('Acesso revogado.', 'info');
  if (typeof renderGoleiras === 'function') renderGoleiras();
}
function _atletaMensagem(g) {
  return 'Oi, ' + (String(g.nome || '').split(' ')[0] || '') + '! Seu acesso ao GK Hub:\n\n'
    + 'Site: https://pedro03376-droid.github.io/Litwinski/\n'
    + 'Toque em "Sou atleta" e digite este código:\n\n'
    + g.atletaCodigo + '\n\n'
    + 'Você vê só os seus números. Não compartilhe o código com ninguém.';
}
async function copiarConviteAtleta(gkId) {
  const g = DB.goleiras.find(x => x.id === gkId);
  if (!g || !g.atletaCodigo) return;
  try { await navigator.clipboard.writeText(_atletaMensagem(g)); toast('Convite copiado — cole no WhatsApp dela.', 'success'); }
  catch (e) { toast('O navegador não deixou copiar. O código é ' + g.atletaCodigo, 'info'); }
}

// ── Lado da atleta ─────────────────────────────────────────────────
/* Painel do técnico para o acesso de UMA goleira. Fica atrás de um
   botão por linha, não num lugar central: publicar acesso é uma decisão
   por atleta (e às vezes por responsável, quando é menor de idade). */
function abrirAcessoAtleta(gkId) {
  const g = DB.goleiras.find(x => x.id === gkId);
  if (!g) return;
  let m = document.getElementById('atleta-admin-modal');
  if (!m) { m = document.createElement('div'); m.id = 'atleta-admin-modal'; m.className = 'modal-backdrop'; document.body.appendChild(m); }
  const temCodigo = !!g.atletaCodigo;
  const u = (typeof _me === 'function') ? _me() : null;
  const pronto = !!(rtdbUrl && u && u.uid);

  m.innerHTML = `
    <div class="modal" style="max-width:520px;">
      <div class="modal-header">
        <span class="modal-title"><svg class=ic><use href=#i-key></use></svg> Acesso da atleta — ${_esc(g.nome)}</span>
        <button class="modal-close" onclick="closeModal('atleta-admin-modal')">&times;</button>
      </div>
      <div class="modal-body" style="font-size:13px;line-height:1.6;">
        ${!pronto ? `<div style="color:var(--warning);font-weight:600;margin-bottom:12px;">
            Entre com a sua conta Google e confirme a nuvem conectada para publicar o acesso.
          </div>` : ''}
        <p style="margin-top:0;">Publica um retrato da ficha de <b>${_esc(g.nome)}</b> na nuvem, sob um código só dela.
        No celular dela, esse código abre <b>só estes números</b> — ela não recebe o código do clube,
        nem vê qualquer outra goleira.</p>

        ${temCodigo ? `
          <div style="font-weight:700;margin:14px 0 4px;">Código dela</div>
          <code style="display:block;background:var(--bg);border:1px solid var(--border);padding:10px 12px;
                       border-radius:8px;font-size:15px;letter-spacing:.06em;word-break:break-all;">${_esc(g.atletaCodigo)}</code>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
            <button class="btn btn-primary btn-sm" onclick="copiarConviteAtleta('${g.id}')">Copiar convite</button>
            <button class="btn btn-secondary btn-sm" onclick="publicarAtleta('${g.id}').then(()=>abrirAcessoAtleta('${g.id}'))">Atualizar ficha dela</button>
            <button class="btn btn-secondary btn-sm" style="color:#ef4444;" onclick="revogarAtleta('${g.id}').then(()=>closeModal('atleta-admin-modal'))">Revogar</button>
          </div>
          <div style="font-size:12px;color:var(--muted);margin-top:12px;">
            A ficha dela <b>não</b> se atualiza sozinha depois de um jogo novo: clique em
            "Atualizar ficha dela" quando quiser que ela veja os números novos.
          </div>
        ` : `
          <button class="btn btn-primary" style="margin-top:12px;" ${pronto ? '' : 'disabled'}
                  onclick="publicarAtleta('${g.id}').then(()=>{renderGoleiras();abrirAcessoAtleta('${g.id}');})">
            Gerar acesso de ${_esc(String(g.nome).split(' ')[0])}
          </button>
        `}

        <details style="margin-top:16px;">
          <summary style="cursor:pointer;font-weight:600;">O que ela vê, e o que isto protege</summary>
          <div style="font-size:12px;color:var(--muted);margin-top:8px;">
            <b>Ela vê:</b> nome, equipe e categoria dela, jogos com nota, média, defesas por tipo,
            distribuição, presença e PSE de treino, e os objetivos do PID dela.<br><br>
            <b>Ela não vê:</b> nenhuma outra goleira, nenhuma partida do clube, nenhum dado do clube,
            e não consegue editar nada — o aparelho dela só lê.<br><br>
            <b>O limite honesto:</b> o código é uma chave. Quem tiver o código vê a ficha, então ela
            não deve repassar. Se isso acontecer, clique em <b>Revogar</b>: o código morre na hora e
            a ficha some da nuvem.
          </div>
        </details>
      </div>
    </div>`;
  openModal('atleta-admin-modal');
}

function mostrarAcessoAtleta() {
  const f = document.getElementById('atleta-form');
  const b = document.getElementById('atleta-abrir-btn');
  if (f) f.style.display = 'block';
  if (b) b.style.display = 'none';
  const i = document.getElementById('atleta-codigo'); if (i) i.focus();
}
let _atletaEntrando = false;
async function submeterCodigoAtleta() {
  if (_atletaEntrando) return;          // toque duplo no celular não dispara duas buscas
  _atletaEntrando = true;
  const btn = document.getElementById('atleta-entrar-btn');
  const txt = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = 'Buscando…'; }
  try {
    await entrarComoAtleta(document.getElementById('atleta-codigo')?.value || '');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = txt; }
    _atletaEntrando = false;
  }
}

function _atletaLocal() {
  try { return JSON.parse(localStorage.getItem(_ATLETA_KEY) || 'null'); } catch (e) { return null; }
}
function _atletaModo() { return !!_atletaLocal(); }

/* Este aparelho já é de um clube? Então ele NÃO vira aparelho de atleta.
   Misturar os dois no mesmo navegador quebraria a promessa pelos dois
   lados: a atleta passaria a ter o clube inteiro na mão, e o técnico
   perderia o acesso dele ao entrar como atleta. Na dúvida, protege. */
function _aparelhoTemClube() {
  try {
    if (localStorage.getItem(_AUTH_SESSION)) return true;
    if (localStorage.getItem(_CONTA_KEY)) return true;
    return ['goleiras', 'partidas', 'scouts', 'tp_sessions'].some(c => {
      const v = JSON.parse(localStorage.getItem('gkhub_' + c) || '[]');
      return Array.isArray(v) && v.length > 0;
    });
  } catch (e) { return true; }
}

async function entrarComoAtleta(codigoBruto) {
  const msg = document.getElementById('atleta-err');
  const diz = (t) => { if (msg) { msg.textContent = t; msg.style.display = t ? 'block' : 'none'; } };
  const codigo = _atletaCodigoLimpo(codigoBruto);
  diz('');
  if (codigo.length < 20) { diz('Código incompleto. Confira com o seu treinador.'); return false; }
  if (_aparelhoTemClube()) {
    diz('Este aparelho já é usado por um clube no GK Hub. Para os dados não se misturarem, '
      + 'entre com o seu código no seu próprio celular (ou numa janela anônima).');
    return false;
  }
  if (!rtdbUrl) rtdbUrl = _FB_DEFAULT_CONFIG.databaseURL;
  let dados = null;
  try { dados = await rtdbGet('/atletas/' + codigo); }
  catch (e) { diz('Não consegui falar com a nuvem agora. Tente de novo em instantes.'); return false; }
  if (!dados || !dados.gk) { diz('Código não encontrado. Ele pode ter sido revogado — peça um novo.'); return false; }
  // Só a chave de clube que o próprio boot criou neste aparelho vazio.
  // _aparelhoTemClube() já garantiu que não há dado de clube aqui, então
  // isto não apaga nada de ninguém — tira um espaço vazio que o aparelho
  // dela não deveria ter na nuvem.
  try { localStorage.removeItem('gkhub_club_key'); } catch (e) {}
  localStorage.setItem(_ATLETA_KEY, JSON.stringify({ codigo, dados, baixadoEm: Date.now() }));
  _atletaAbrir();
  return true;
}
async function atualizarAtleta() {
  const loc = _atletaLocal(); if (!loc) return;
  if (!rtdbUrl) rtdbUrl = _FB_DEFAULT_CONFIG.databaseURL;
  try {
    const d = await rtdbGet('/atletas/' + loc.codigo);
    if (!d || !d.gk) { toast('O seu acesso foi revogado pelo treinador.', 'error'); return; }
    localStorage.setItem(_ATLETA_KEY, JSON.stringify({ codigo: loc.codigo, dados: d, baixadoEm: Date.now() }));
    _atletaAbrir();
    toast('Atualizado.', 'success');
  } catch (e) { toast('Sem internet agora — mostrando o que já estava no aparelho.', 'info'); }
}
function sairDaAreaAtleta() {
  if (!confirm('Sair? Você vai precisar do código de novo para entrar.')) return;
  localStorage.removeItem(_ATLETA_KEY);
  location.reload();
}

function _atletaPct(parte, total) {
  if (!total) return '—';
  return Math.round((parte / total) * 100) + '% <span style="font-size:11px;opacity:.65;">(' + parte + ' de ' + total + ')</span>';
}

/* A tela dela. Overlay que cobre o app inteiro: nenhuma página do clube
   é montada, nenhum menu existe. Não há botão de editar em lugar nenhum
   porque não há função de escrita neste caminho. */
function _atletaAbrir() {
  const loc = _atletaLocal(); if (!loc) return;
  const d = loc.dados, r = d.resumo || {}, b = d.bola || {}, t = d.treino || {};
  let ov = document.getElementById('atleta-app');
  if (!ov) { ov = document.createElement('div'); ov.id = 'atleta-app'; document.body.appendChild(ov); }
  /* A tela de login fica POR CIMA se a gente só criar o elemento: ela
     usa --z-overlay e cobre tudo. Some com ela e sobe acima — senão a
     atleta digita o código certo e continua olhando para o login,
     achando que não funcionou. (Foi o que aconteceu no primeiro teste
     de tela: o elemento existia, mas ninguém via.) */
  document.getElementById('auth-overlay')?.classList.add('hidden');
  document.getElementById('register-overlay')?.classList.add('hidden');
  /* E some com o esqueleto do app do clube. Ele está vazio no aparelho
     dela, mas continuar montado é convite a um atalho de teclado, um
     botão flutuante ou um link antigo levarem a atleta para uma tela de
     clube — e, numa captura de tela, a aparecer atrás da ficha dela. */
  ['sidebar', 'fab-btn', 'fab-menu', 'scroll-helper'].forEach(id => {
    const el = document.getElementById(id); if (el) el.style.display = 'none';
  });
  const shell = document.querySelector('main.main'); if (shell) shell.style.display = 'none';
  ov.style.cssText = 'position:fixed;inset:0;z-index:2147483000;overflow-y:auto;background:var(--bg);'
                   + 'padding:max(16px,env(safe-area-inset-top)) 16px calc(28px + env(safe-area-inset-bottom));'
                   + '-webkit-overflow-scrolling:touch;';

  const DEF = { dad: 'Alta direita', dae: 'Alta esquerda', dbd: 'Baixa direita',
                dbe: 'Baixa esquerda', dc: 'Central', d1x1: '1×1', esq: 'Esquadro' };
  const def = d.defesas || {};
  const defTot = Object.keys(DEF).reduce((a, k) => a + (+def[k] || 0), 0);

  const card = (titulo, corpo) =>
    '<div style="background:var(--card);border:1px solid var(--border);border-radius:14px;padding:16px;margin-bottom:12px;">'
    + '<div style="font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin-bottom:10px;">'
    + _esc(titulo) + '</div>' + corpo + '</div>';
  const linha = (rot, val) =>
    '<div style="display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-bottom:1px solid var(--border);font-size:14px;">'
    + '<span style="color:var(--muted);">' + _esc(rot) + '</span><span style="font-weight:600;text-align:right;">' + val + '</span></div>';

  const kpi = (rot, val, sub) =>
    '<div style="flex:1;min-width:84px;">'
    + '<div style="font-size:10px;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:var(--muted);">' + _esc(rot) + '</div>'
    + '<div style="font-size:24px;font-weight:800;line-height:1.2;margin-top:2px;">' + val + '</div>'
    + (sub ? '<div style="font-size:10px;color:var(--muted);">' + _esc(sub) + '</div>' : '')
    + '</div>';

  // Nota jogo a jogo como barras simples: no celular, uma lista de 16
  // linhas não mostra tendência; uma faixa mostra.
  const jogos = Array.isArray(d.jogos) ? d.jogos : [];
  const barras = jogos.length
    ? '<div style="display:flex;align-items:flex-end;gap:3px;height:76px;margin-bottom:8px;">'
      + jogos.slice(-20).map(j => {
          const h = Math.max(6, Math.round((j.nota / 10) * 76));
          const cor = (r.media != null && j.nota >= r.media) ? 'var(--success)' : 'var(--muted)';
          return '<div title="' + _esc((j.adv || '') + ' — ' + j.nota) + '" style="flex:1;height:' + h + 'px;background:' + cor + ';border-radius:3px 3px 0 0;"></div>';
        }).join('')
      + '</div>'
      + '<div style="font-size:11px;color:var(--muted);">Cada barra é um jogo, do mais antigo ao mais recente. '
      + 'Verde = acima da sua média.</div>'
    : '<div style="font-size:13px;color:var(--muted);">Ainda não há jogo com nota.</div>';

  const ultimos = jogos.slice(-5).reverse().map(j =>
    linha((j.data ? formatDate(j.data) : 'sem data') + (j.adv ? ' · ' + j.adv : ''),
          String(j.nota).replace('.', ','))).join('');

  const metas = (d.metas || []).length
    ? (d.metas || []).map(m =>
        '<div style="padding:9px 0;border-bottom:1px solid var(--border);">'
        + '<div style="font-size:14px;font-weight:600;">' + _esc(m.descricao) + '</div>'
        + '<div style="font-size:11px;color:var(--muted);margin-top:2px;">'
        + _esc([m.area, m.status].filter(Boolean).join(' · ')) + (m.progresso != null ? ' · ' + m.progresso + '%' : '')
        + '</div></div>').join('')
    : '<div style="font-size:13px;color:var(--muted);">Nenhum objetivo registrado ainda.</div>';

  const quando = loc.baixadoEm ? new Date(loc.baixadoEm).toLocaleString('pt-BR') : '—';
  const emitido = d.emitidoEm ? new Date(d.emitidoEm).toLocaleDateString('pt-BR') : '—';

  ov.innerHTML =
    '<div style="max-width:560px;margin:0 auto;">'
    + '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:4px;">'
      + '<div style="font-size:12px;color:var(--muted);">' + _esc(d.clube || '') + '</div>'
      + '<button class="btn btn-ghost btn-sm" onclick="sairDaAreaAtleta()">Sair</button>'
    + '</div>'
    + '<h1 style="font-size:26px;font-weight:800;margin:0 0 2px;">' + _esc(d.gk.nome) + '</h1>'
    + '<div style="font-size:13px;color:var(--muted);margin-bottom:16px;">'
      + _esc([d.gk.equipe, d.gk.categoria, d.gk.num ? 'camisa ' + d.gk.num : ''].filter(Boolean).join(' · ')) + '</div>'

    + card('Resumo',
        '<div style="display:flex;gap:12px;flex-wrap:wrap;">'
        + kpi('Jogos', r.jogos || '—')
        + kpi('Nota média', r.media != null ? String(r.media).replace('.', ',') : '—',
              r.jogos ? 'de ' + r.jogos + ' jogo(s)' : 'sem nota')
        + kpi('% defesa', r.finalizacoes ? Math.round((r.defesas / r.finalizacoes) * 100) + '%' : '—',
              r.finalizacoes ? r.defesas + ' de ' + r.finalizacoes : 'sem registro')
        + kpi('Gols sofridos', r.jogos ? r.gols : '—')
        + '</div>')

    + card('Como você vem indo', barras
        + (d.evolucao
            ? '<div style="margin-top:10px;font-size:13px;">1ª metade <b>' + String(d.evolucao.ini).replace('.', ',')
              + '</b> → 2ª metade <b>' + String(d.evolucao.fim).replace('.', ',') + '</b> '
              + '<span style="color:' + (d.evolucao.delta >= 0 ? 'var(--success)' : 'var(--warning)') + ';font-weight:700;">('
              + (d.evolucao.delta >= 0 ? '+' : '') + String(d.evolucao.delta).replace('.', ',') + ')</span></div>'
            : '<div style="margin-top:10px;font-size:12px;color:var(--muted);">A comparação entre metades aparece a partir de 4 jogos.</div>'))

    + (ultimos ? card('Últimos jogos', ultimos) : '')

    + (defTot ? card('Suas defesas',
        Object.keys(DEF).map(k => linha(DEF[k], (+def[k] || 0) + (defTot ? ' <span style="font-size:11px;opacity:.65;">(' + Math.round(((+def[k] || 0) / defTot) * 100) + '%)</span>' : ''))).join('')
      ) : '')

    + card('Com a bola',
        linha('Distribuição de mão', _atletaPct(b.maoC || 0, b.maoT || 0))
      + linha('Distribuição de pé', _atletaPct(b.peC || 0, b.peT || 0))
      + linha('Interceptações', b.int || 0)
      + linha('Saídas do gol', b.sai || 0))

    + (t.chamadas || t.rpeN ? card('Treino',
        linha('Presença', _atletaPct(t.presencas || 0, t.chamadas || 0))
      + linha('PSE média', t.rpeN ? (Math.round((t.rpeSoma / t.rpeN) * 10) / 10 + ' <span style="font-size:11px;opacity:.65;">(de ' + t.rpeN + ')</span>') : '—')
      ) : '')

    + card('Seus objetivos', metas)

    + '<div style="display:flex;gap:8px;margin:4px 0 10px;">'
      + '<button class="btn btn-primary btn-sm" style="flex:1;" onclick="atualizarAtleta()">Atualizar</button>'
    + '</div>'
    + '<div style="font-size:11px;color:var(--muted);line-height:1.6;text-align:center;">'
      + 'Ficha publicada pelo seu treinador em ' + _esc(emitido) + ' · baixada em ' + _esc(quando) + '.<br>'
      + 'Você vê só os seus dados. Nada aqui pode ser editado por você.<br>'
      + 'Não compartilhe o seu código: quem tiver o código vê esta página.'
    + '</div>'
    + '</div>';
  ov.style.display = 'block';
  document.body.style.overflow = 'hidden';
}

function initFirebaseFromStorage() {
  // Auto-connect using embedded Firebase databaseURL
  rtdbUrl = _FB_DEFAULT_CONFIG.databaseURL;
  setCloudStatus(true, 'conectada');
}



async function sincronizarNuvem() {
  if (!rtdbUrl) { toast('Conecte à nuvem primeiro', 'error'); return; }
  try {
    // Baixa dados da nuvem e mescla com local, depois envia tudo
    for (const col of ['goleiras', 'partidas', 'scouts']) {
      const remote = await rtdbGet(_cp('/' + col));
      if (remote && typeof remote === 'object') {
        const remoteItems = Object.entries(remote).map(([id, val]) => ({ id: isNaN(id) ? id : Number(id), ...val }));
        const local = DB.load(col);
        const merged = [...local];
        for (const ri of remoteItems) {
          if (!merged.find(l => String(l.id) === String(ri.id))) merged.push(ri);
        }
        DB.save(col, merged);
      }
      // Envia tudo para a nuvem
      const items = DB.load(col);
      for (const item of items) {
        const { id, ...rest } = item;
        await rtdbPut(_cp('/' + col + '/' + id), rest);
      }
    }
    updateGoleiraSelects();
    refreshDashboard();
    const active = document.querySelector('.page.active')?.id?.replace('page-', '');
    if (active === 'goleiras') renderGoleiras();
    if (active === 'partidas') renderPartidas();
    if (active === 'scout') renderScouts();
    if (active === 'performance') renderPerformance();
    if (active === 'heatmap') renderHeatmap();
    const fbSt = document.getElementById('fb-status');
    if (fbSt) fbSt.innerHTML = '<span style="color:var(--success)">✓ Dados sincronizados com a nuvem!</span>';
    toast('Sincronizado!', 'success');
  } catch(e) { toast(e.message==="PERMISSAO" ? "Sincronização bloqueada pelas regras do Firebase (veja as instruções). Seus dados continuam salvos neste aparelho." : ('Erro na sincronização: '+e.message), 'error'); }
}

function cloudSet(col, item) {
  if (!rtdbUrl) return;
  const { id, ...rest } = item;
  netSetStatus('syncing');
  rtdbPut(_cp('/' + col + '/' + id), rest).then(() => netMarkSynced()).catch(e => { console.warn('cloudSet', e); netSetStatus(navigator.onLine ? 'online' : 'offline'); });
}

function cloudDelete(col, id) {
  if (!rtdbUrl) return;
  netSetStatus('syncing');
  rtdbDelete(_cp('/' + col + '/' + id)).then(() => netMarkSynced()).catch(e => { console.warn('cloudDelete', e); netSetStatus(navigator.onLine ? 'online' : 'offline'); });
}

/* ═══════════════════════════════════════════════════════════
   SYNC EM NUVEM das coleções novas (lesões, PID, análises IA,
   notificações). Push automático ao salvar (debounced) + pull
   com mesclagem ao abrir. Último a escrever vence por coleção.
   Observação: 2FA e sessão nunca vão para a nuvem, por segurança.
   ═══════════════════════════════════════════════════════════ */
const _NEW_SYNC = ['lesoes', 'pid', 'aianalyses', 'notifications', 'tp_sessions', 'tp_exercises', 'tp_goals', 'seasons', 'competicoes', 'def_lances', 'penaltis', 'pen_fotos', 'reacao', 'reacao_hist', 'periodizacao'];
// Coleções principais — também sincronizadas automaticamente a cada ação
// (todo DB.save envia a coleção afetada à nuvem, com debounce). Assim nenhuma
// operação escapa: criar, editar, excluir, em lote ou restaurar.
const _CORE_SYNC = ['goleiras', 'partidas', 'scouts'];
// É uma coleção sincronizável na nuvem? (auditlog/reports/2FA/sessão nunca sobem)
function _isAutoSync(key) { return _NEW_SYNC.includes(key) || _CORE_SYNC.includes(key); }
const _syncTimers = {};
function _mapById(arr) { const m = {}; (arr || []).forEach(it => { if (it && it.id) { const { id, ...rest } = it; m[String(id)] = rest; } }); return m; }
function _schedulePush(col, arr) {
  if (!rtdbUrl) return;
  clearTimeout(_syncTimers[col]);
  _syncTimers[col] = setTimeout(() => {
    netSetStatus('syncing');
    rtdbPut(_cp('/' + col), _mapById(arr)).then(() => netMarkSynced()).catch(() => netSetStatus(navigator.onLine ? 'online' : 'offline'));
  }, 700);
}
async function cloudPullNew(silent) {
  if (!rtdbUrl) return 0;
  try { await _ensureClubMembership(); } catch (e) {} // garante acesso antes de ler (regras do Firebase)
  let changed = 0;
  for (const col of _NEW_SYNC) {
    try {
      const remote = await rtdbGet(_cp('/' + col));
      if (remote && typeof remote === 'object') {
        const byId = {};
        DB.load(col).forEach(l => { if (l && l.id) byId[String(l.id)] = l; });
        Object.entries(remote).forEach(([id, val]) => { byId[String(id)] = { id, ...(val || {}) }; }); // remoto vence
        DB._suppressSync = true; // evita re-push durante o pull
        DB.save(col, Object.values(byId));
        DB._suppressSync = false;
        changed++;
      }
    } catch (e) { /* ignora coleção ausente/erro */ }
  }
  if (changed && !silent) { try { updateNotifBadge(); } catch (e) {} }
  return changed;
}
// Baixa (mescla) os dados PRINCIPAIS (goleiras/partidas/scouts) ao abrir, para
// que quem entra pela 1ª vez já veja os dados do clube (não só ao clicar em
// Sincronizar). Remoto vence por registro; mantém itens locais ainda não enviados.
async function cloudPullCore(silent) {
  if (!rtdbUrl) return 0;
  await _ensureClubMembership();   // garante acesso do usuário ao clube antes de ler
  try { await _pullClubInfo(); } catch (e) {}   // identidade do clube (nome/logo/cores)
  let changed = 0;
  for (const col of ['goleiras', 'partidas', 'scouts']) {
    try {
      const remote = await rtdbGet(_cp('/' + col));
      if (remote && typeof remote === 'object') {
        const byId = {};
        DB.load(col).forEach(l => { if (l && l.id != null) byId[String(l.id)] = l; });
        Object.entries(remote).forEach(([id, val]) => { byId[String(id)] = { id, ...(val || {}) }; });
        DB._suppressSync = true; // evita re-push do que acabou de ser baixado
        DB.save(col, Object.values(byId));
        DB._suppressSync = false;
        changed++;
      }
    } catch (e) { /* coleção ausente/permite offline */ }
  }
  if (changed && !silent) {
    try {
      updateGoleiraSelects(); refreshDashboard();
      const a = document.querySelector('.page.active')?.id?.replace('page-', '');
      if (a === 'goleiras') renderGoleiras();
      if (a === 'partidas') renderPartidas();
      if (a === 'scout') renderScouts();
    } catch (e) {}
  }
  return changed;
}
async function cloudSyncNow() {
  if (!rtdbUrl) { toast('Nuvem não conectada.', 'info'); return; }
  toast('Sincronizando…', 'info');
  try {
    await _ensureClubMembership();          // registra a associação ao clube (regras do Firebase)
    await cloudPullCore(true);              // baixa dados principais da nuvem (mescla)
    await cloudPullNew(true);               // baixa coleções novas (mescla)
    // envia o estado local completo para o espaço do clube
    for (const col of ['goleiras', 'partidas', 'scouts']) { if (rtdbUrl) await rtdbPut(_cp('/' + col), _mapById(DB.load(col))); }
    for (const col of _NEW_SYNC) { if (rtdbUrl) await rtdbPut(_cp('/' + col), _mapById(DB.load(col))); }
    updateGoleiraSelects(); refreshDashboard();
    netMarkSynced();
    toast('Tudo sincronizado com a nuvem.', 'success');
    const active = document.querySelector('.page.active')?.id?.replace('page-', '');
    if (active === 'lesoes') renderLesoes();
    if (active === 'pid') renderPID();
    if (active === 'notificacoes') renderNotificacoes();
    updateNotifBadge();
  } catch (e) {
    let msg = 'Falha na sincronização.';
    if (e.message === 'PERMISSAO') {
      msg = _clubAccess.pending
        ? 'Seu acesso ao clube ainda não foi liberado pelo responsável. Seus dados continuam salvos neste aparelho.'
        : 'Sincronização bloqueada pelas regras do Firebase (veja as instruções). Seus dados continuam salvos neste aparelho.';
    }
    toast(msg, 'error');
  }
}

/* ═══════════════════════════════════════════════════════════
   MODO OFFLINE — indicador de conectividade + última sincronização
   Dados locais persistem em localStorage e funcionam offline; este
   bloco mostra o estado e o horário da última sincronização.
   ═══════════════════════════════════════════════════════════ */
function netSetStatus(state) {
  const el = document.getElementById('net-status');
  if (!el) return;
  const map = {
    online:  { dot: 'var(--success)', label: 'Online' },
    syncing: { dot: 'var(--warning)', label: 'Sincronizando…' },
    offline: { dot: 'var(--error)', label: 'Offline' },
  };
  const m = map[state] || map.online;
  const last = localStorage.getItem('gkhub_last_sync');
  const lastTxt = last ? ' · sync ' + _relTime(+last) : '';
  el.querySelector('#net-dot').style.background = m.dot;
  if (state === 'syncing') el.querySelector('#net-dot').style.animation = 'pulse 1s infinite';
  else el.querySelector('#net-dot').style.animation = '';
  el.querySelector('#net-label').textContent = m.label + lastTxt;
  el.title = m.label + (last ? ' · última sincronização: ' + new Date(+last).toLocaleString('pt-BR') : '');
}
function netMarkSynced() {
  localStorage.setItem('gkhub_last_sync', String(Date.now()));
  netSetStatus('online');
  try { _syncRenderEstado(); } catch (e) {}
}

/* Estado da sincronização na página da Nuvem. O cartão anterior dizia o
   nome do projeto Firebase — informação que não significa nada para quem
   usa o app e não permite fazer nada. O que importa é: está conectado, e
   quando foi a última vez que subiu algo. */
function _syncRenderEstado() {
  const el = document.getElementById('sync-estado');
  if (!el) return;
  const last = +(localStorage.getItem('gkhub_last_sync') || 0);
  const conectado = !!rtdbUrl && navigator.onLine;
  const cor = conectado ? 'var(--success)' : 'var(--error)';
  const txt = !rtdbUrl ? 'Nuvem não conectada'
    : !navigator.onLine ? 'Sem internet — alterações ficam salvas aqui e sobem quando voltar'
    : 'Conectado';
  el.innerHTML =
    '<div style="display:flex;align-items:center;gap:8px;font-size:13px;">' +
      '<span style="width:9px;height:9px;border-radius:50%;background:' + cor + ';flex-shrink:0;"></span>' +
      '<span>' + _esc(txt) + '</span></div>' +
    (last ? '<div style="font-size:12px;color:var(--muted);margin-top:4px;">Última sincronização: ' +
            new Date(last).toLocaleString('pt-BR') + '</div>' : '');
}
function netInit() {
  window.addEventListener('online', () => { netSetStatus('online'); toast('Conexão restabelecida — sincronizando.', 'success'); });
  window.addEventListener('offline', () => { netSetStatus('offline'); toast('Sem conexão — trabalhando offline. Seus dados estão salvos.', 'info'); });
  netSetStatus(navigator.onLine ? 'online' : 'offline');
}

function renderConfigStatus() {}

function topbarSearch(val) {
  const box = document.getElementById('topbar-search-results');
  if (!box) return;
  const q = val.trim().toLowerCase();
  if (!q) { box.style.display = 'none'; return; }

  const gks = DB.goleiras.filter(g =>
    (g.nome||'').toLowerCase().includes(q) ||
    (g.equipe||'').toLowerCase().includes(q) ||
    (g.categoria||'').toLowerCase().includes(q));

  const pts = DB.partidas.filter(p =>
    (p.adversario||'').toLowerCase().includes(q) ||
    (p.competicao||'').toLowerCase().includes(q) ||
    (p.local||'').toLowerCase().includes(q));

  const scRaw = DB.scouts.filter(s => {
    const gk = DB.goleiras.find(g => g.id === s.goalkeeperId);
    const pt = DB.partidas.find(p => p.id === s.partidaId);
    return (gk?.nome||'').toLowerCase().includes(q) ||
           (pt?.adversario||'').toLowerCase().includes(q);
  });
  const scUniq = [...new Map(scRaw.map(s => [`${s.goalkeeperId}__${s.partidaId}`, s])).values()];

  // Extra modules (populated once the user has opened Treinos)
  const exs = (typeof _tpExercisesCache !== 'undefined' ? _tpExercisesCache : [])
    .filter(x => (x.name || '').toLowerCase().includes(q) || (x.objective || '').toLowerCase().includes(q));
  const sess = (typeof _tpSessionsCache !== 'undefined' ? _tpSessionsCache : [])
    .filter(s => (s.title || '').toLowerCase().includes(q) || (s.location || '').toLowerCase().includes(q) || (s.category || '').toLowerCase().includes(q));

  if (!gks.length && !pts.length && !scUniq.length && !exs.length && !sess.length) {
    box.innerHTML = `<div style="padding:14px 16px;font-size:12px;color:var(--muted);">Nenhum resultado para "<strong style="color:var(--text);">${_esc(val)}</strong>"</div>`;
    box.style.display = 'block';
    return;
  }

  let html = '';
  if (gks.length) {
    html += `<div style="padding:8px 12px 4px;font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.8px;">Goleiros(as)</div>`;
    html += gks.slice(0,5).map(g => `
      <div class="sr-item" onclick="clearTopbarSearch();navigate('goleiras');setTimeout(()=>{const i=document.getElementById('search-goleiras');if(i){i.value='${_esc(g.nome.replace(/'/g,"\\'"))}';i.dispatchEvent(new Event('input'));}},200)">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
        <div>
          <div style="font-size:13px;font-weight:600;">${_esc(g.nome)}</div>
          ${g.equipe||g.categoria ? `<div style="font-size:11px;color:var(--muted);">${_esc([g.equipe,g.categoria].filter(Boolean).join(' · '))}</div>` : ''}
        </div>
      </div>`).join('');
  }
  if (pts.length) {
    html += `<div style="padding:8px 12px 4px;font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.8px;border-top:1px solid rgba(255,255,255,.05);margin-top:4px;">Partidas</div>`;
    html += pts.slice(0,5).map(p => {
      const gk = DB.goleiras.find(g => g.id === p.goalkeeperId);
      return `
      <div class="sr-item" onclick="clearTopbarSearch();navigate('partidas');setTimeout(()=>{const i=document.getElementById('search-partidas');if(i){i.value='${_esc((p.adversario||'').replace(/'/g,"\\'"))}';i.dispatchEvent(new Event('input'));}},200)">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><circle cx="12" cy="12" r="10"/></svg>
        <div>
          <div style="font-size:13px;font-weight:600;">${_esc(p.adversario||'—')}</div>
          <div style="font-size:11px;color:var(--muted);">${p.competicao ? _esc(p.competicao)+' · ' : ''}${gk ? _esc(gk.nome) : ''}${p.data ? ' · '+formatDate(p.data) : ''}</div>
        </div>
      </div>`}).join('');
  }
  if (scUniq.length) {
    html += `<div style="padding:8px 12px 4px;font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.8px;border-top:1px solid rgba(255,255,255,.05);margin-top:4px;">Scouts</div>`;
    html += scUniq.slice(0,4).map(s => {
      const gk = DB.goleiras.find(g => g.id === s.goalkeeperId);
      const pt = DB.partidas.find(p => p.id === s.partidaId);
      return `
      <div class="sr-item" onclick="clearTopbarSearch();navigate('scout');setTimeout(()=>{const i=document.getElementById('search-goleiras');},200)">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>
        <div>
          <div style="font-size:13px;font-weight:600;">${_esc(gk?.nome||'—')}</div>
          <div style="font-size:11px;color:var(--muted);">${_esc(pt?.adversario||'—')}${pt?.data?' · '+formatDate(pt.data):''}</div>
        </div>
      </div>`}).join('');
  }
  if (sess.length) {
    html += `<div style="padding:8px 12px 4px;font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.8px;border-top:1px solid rgba(255,255,255,.05);margin-top:4px;">Treinos</div>`;
    html += sess.slice(0,4).map(s => `
      <div class="sr-item" onclick="clearTopbarSearch();navigate('treinos');">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><path d="M6 3v18M18 3v18M3 8h4M17 8h4M3 16h4M17 16h4"/></svg>
        <div><div style="font-size:13px;font-weight:600;">${_esc(s.title||'Treino')}</div>
        <div style="font-size:11px;color:var(--muted);">${s.date?formatDate(String(s.date).slice(0,10)):''}${s.location?' · '+_esc(s.location):''}</div></div>
      </div>`).join('');
  }
  if (exs.length) {
    html += `<div style="padding:8px 12px 4px;font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.8px;border-top:1px solid rgba(255,255,255,.05);margin-top:4px;">Exercícios</div>`;
    html += exs.slice(0,4).map(x => `
      <div class="sr-item" onclick="clearTopbarSearch();navigate('treinos');">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>
        <div><div style="font-size:13px;font-weight:600;">${_esc(x.name||'Exercício')}</div>
        <div style="font-size:11px;color:var(--muted);">${_esc((typeof TP_EX_LABEL!=='undefined'&&TP_EX_LABEL[x.category])||x.category||'')}</div></div>
      </div>`).join('');
  }
  html += `<div style="padding:8px 12px;border-top:1px solid rgba(255,255,255,.05);text-align:right;">
    <span style="font-size:11px;color:var(--muted);">${gks.length+pts.length+scUniq.length+exs.length+sess.length} resultado(s)</span>
  </div>`;

  box.innerHTML = html;
  box.style.display = 'block';
  // close on outside click
  setTimeout(() => document.addEventListener('click', _closeSearch, true), 0);
}
function _closeSearch(e) {
  const wrap = document.getElementById('topbar-search-input')?.closest('.topbar-search');
  if (wrap && !wrap.contains(e.target)) { clearTopbarSearch(); document.removeEventListener('click', _closeSearch, true); }
}
function clearTopbarSearch() {
  const inp = document.getElementById('topbar-search-input');
  const box = document.getElementById('topbar-search-results');
  if (inp) inp.value = '';
  if (box) box.style.display = 'none';
  document.removeEventListener('click', _closeSearch, true);
}

// ═══════════════════════════════════════════════════════════
// USER AREA
// ═══════════════════════════════════════════════════════════
const _PROFILE_KEY    = 'gkhub_user_profile';
const _ACTIVITY_KEY   = 'gkhub_activity_log';
const _FAVORITES_KEY  = 'gkhub_favorites';
const _PREFS_KEY      = 'gkhub_prefs';

// ── Dropdown ─────────────────────────────────────────────
function toggleUserMenu() {
  const el = document.getElementById('user-dropdown');
  if (!el) return;
  if (el.style.display === 'none' || !el.style.display) {
    el.style.display = 'block';
    document.addEventListener('click', _closeMenuOutside, true);
  } else {
    closeUserMenu();
  }
}
function closeUserMenu() {
  const el = document.getElementById('user-dropdown');
  if (el) el.style.display = 'none';
  document.removeEventListener('click', _closeMenuOutside, true);
}
function _closeMenuOutside(e) {
  const wrap = document.getElementById('user-dropdown')?.parentElement;
  if (wrap && !wrap.contains(e.target)) closeUserMenu();
}

// ── Profile ───────────────────────────────────────────────
function loadProfile() {
  try { return JSON.parse(localStorage.getItem(_PROFILE_KEY) || '{}'); } catch(e) { return {}; }
}
function saveProfile() {
  const profile = {
    nome:      document.getElementById('up-nome')?.value.trim() || '',
    email:     document.getElementById('up-email')?.value.trim() || '',
    telefone:  document.getElementById('up-telefone')?.value.trim() || '',
    cargo:     document.getElementById('up-cargo')?.value.trim() || '',
    clube:     document.getElementById('up-clube')?.value.trim() || '',
    categoria: document.getElementById('up-categoria')?.value.trim() || '',
    bio:       document.getElementById('up-bio')?.value.trim() || '',
    updatedAt: new Date().toISOString(),
  };
  const existing = loadProfile();
  const merged = { ...existing, ...profile };
  localStorage.setItem(_PROFILE_KEY, JSON.stringify(merged));
  _refreshProfileUI(merged);
  const st = document.getElementById('up-status');
  if (st) st.innerHTML = '<span style="color:var(--success)">✓ Perfil salvo!</span>';
  setTimeout(() => { if (st) st.innerHTML = ''; }, 3000);
  toast('Perfil atualizado!', 'success');
  _logAction('Perfil atualizado', 'primary');
}
function handleProfilePhoto(input) {
  const file = input.files[0];
  if (!_fileGuard(file)) { input.value = ''; return; }
  const reader = new FileReader();
  reader.onload = e => {
    const img = new Image();
    img.onload = () => {
      // Avatar: redimensiona p/ 256×256 JPEG — evita guardar foto de celular
      // (vários MB) crua no localStorage.
      const S = 256, c = document.createElement('canvas'); c.width = S; c.height = S;
      const ctx = c.getContext('2d');
      const scale = Math.max(S / img.width, S / img.height);
      const w = img.width * scale, h = img.height * scale;
      ctx.drawImage(img, (S - w) / 2, (S - h) / 2, w, h);
      const dataUrl = c.toDataURL('image/jpeg', 0.85);
      const profile = loadProfile();
      profile.foto = dataUrl;
      profile.updatedAt = new Date().toISOString();
      try { localStorage.setItem(_PROFILE_KEY, JSON.stringify(profile)); }
      catch (err) { toast('Armazenamento cheio. Exporte um backup e libere espaço.', 'error'); return; }
      _applyProfilePhoto(dataUrl);
      toast('Foto atualizada!', 'success');
    };
    img.onerror = () => toast('Imagem inválida.', 'error');
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}
function _applyProfilePhoto(dataUrl) {
  const preview = document.getElementById('up-foto-preview');
  if (preview) preview.innerHTML = `<img src="${_imgSrc(dataUrl)}" style="width:100%;height:100%;object-fit:cover;">`;
  const avatar = document.getElementById('topbar-user-avatar');
  if (avatar) avatar.innerHTML = `<img src="${_imgSrc(dataUrl)}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;">`;
  const udAv = document.getElementById('ud-avatar');
  if (udAv) udAv.innerHTML = `<img src="${_imgSrc(dataUrl)}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;">`;
}
function _refreshProfileUI(profile) {
  // Header
  const nameEl = document.getElementById('up-display-name');
  const roleEl = document.getElementById('up-display-role');
  const clubEl = document.getElementById('up-display-club');
  if (nameEl) nameEl.textContent = profile.nome || _loggedUser || '—';
  if (roleEl) roleEl.textContent = profile.cargo || '';
  if (clubEl) clubEl.textContent = profile.clube || '';
  // Initial in photo
  const initial = document.getElementById('up-foto-initial');
  if (initial && !profile.foto) initial.textContent = (profile.nome || _loggedUser || '?')[0].toUpperCase();
  if (profile.foto) _applyProfilePhoto(profile.foto);
  // Topbar avatar
  const avatar = document.getElementById('topbar-user-avatar');
  if (avatar && !profile.foto) {
    avatar.innerHTML = `<span style="font-size:13px;font-weight:700;">${(profile.nome || _loggedUser || '?')[0].toUpperCase()}</span>`;
  }
  // Dropdown
  const udName = document.getElementById('ud-name');
  const udRole = document.getElementById('ud-role');
  const udAv   = document.getElementById('ud-avatar');
  if (udName) udName.textContent = profile.nome || _loggedUser || '—';
  if (udRole) udRole.textContent = profile.cargo || profile.clube || 'GK Hub';
  if (udAv && !profile.foto) udAv.textContent = (profile.nome || _loggedUser || '?')[0].toUpperCase();
}
function loadUserPage() {
  const profile = loadProfile();
  // Fill form fields
  ['nome','email','telefone','cargo','clube','categoria','bio'].forEach(k => {
    const el = document.getElementById('up-'+k);
    if (el) el.value = profile[k] || '';
  });
  _refreshProfileUI(profile);
  // Account summary
  const joinDate = profile.createdAt || new Date().toISOString();
  if (!profile.createdAt) {
    profile.createdAt = joinDate;
    localStorage.setItem(_PROFILE_KEY, JSON.stringify(profile));
  }
  profile.lastAccess = new Date().toISOString();
  localStorage.setItem(_PROFILE_KEY, JSON.stringify(profile));
  const fmt = s => s ? new Date(s).toLocaleDateString('pt-BR', {day:'2-digit',month:'short',year:'numeric'}) : '—';
  const infoJoin  = document.getElementById('up-info-join');
  const infoLast  = document.getElementById('up-info-last');
  const infoClub  = document.getElementById('up-info-club');
  const infoScout = document.getElementById('up-info-scouts');
  const infoMatch = document.getElementById('up-info-matches');
  const infoGks   = document.getElementById('up-info-gks');
  const upJoin    = document.getElementById('up-display-join');
  if (infoJoin)  infoJoin.textContent  = fmt(profile.createdAt);
  if (infoLast)  infoLast.textContent  = fmt(profile.lastAccess);
  if (infoClub)  infoClub.textContent  = _activeWorkspaceId ? (document.getElementById('sidebar-club-name')?.textContent || '—') : (profile.clube || '—');
  if (infoScout) infoScout.textContent = DB.scouts.length;
  if (infoMatch) infoMatch.textContent = DB.partidas.length;
  if (infoGks)   infoGks.textContent   = DB.goleiras.length;
  if (upJoin)    upJoin.textContent    = 'Membro desde ' + fmt(profile.createdAt);
  // Session info
  const ua = navigator.userAgent;
  const browser = ua.includes('Chrome') ? 'Chrome' : ua.includes('Firefox') ? 'Firefox' : ua.includes('Safari') ? 'Safari' : 'Navegador';
  const device  = /Mobi|Android/i.test(ua) ? 'Dispositivo móvel' : 'Computador / Desktop';
  const secDev  = document.getElementById('sec-device');
  const secBrow = document.getElementById('sec-browser');
  const secSess = document.getElementById('sec-session-start');
  if (secDev)  secDev.textContent  = device;
  if (secBrow) secBrow.textContent = browser;
  if (secSess) secSess.textContent = fmt(new Date().toISOString());
  // Activity stats
  const actS = document.getElementById('act-scouts');
  const actP = document.getElementById('act-partidas');
  const actG = document.getElementById('act-gks');
  const actPdf = document.getElementById('act-pdfs');
  if (actS) actS.textContent = DB.scouts.length;
  if (actP) actP.textContent = DB.partidas.length;
  if (actG) actG.textContent = DB.goleiras.length;
  const log = loadActivityLog();
  if (actPdf) actPdf.textContent = log.filter(l => l.text.toLowerCase().includes('pdf')).length;
  renderActivityLog();
  renderFavorites();
  loadPreferences();
  _updateNotifPermUI();
}

// ── Activity Log ──────────────────────────────────────────
function loadActivityLog() {
  try { return JSON.parse(localStorage.getItem(_ACTIVITY_KEY) || '[]'); } catch(e) { return []; }
}
function _logAction(text, color) {
  const log = loadActivityLog();
  log.unshift({ text, color: color || 'primary', time: new Date().toISOString() });
  if (log.length > 50) log.length = 50;
  localStorage.setItem(_ACTIVITY_KEY, JSON.stringify(log));
}
function renderActivityLog() {
  const el = document.getElementById('activity-log');
  if (!el) return;
  const log = loadActivityLog();
  if (!log.length) {
    el.innerHTML = '<div style="color:var(--muted);font-size:13px;padding:12px 0;">Nenhuma atividade registrada ainda.</div>';
    return;
  }
  const colorMap = { primary: 'var(--primary)', success: 'var(--success)', warning: 'var(--warning)', error: 'var(--error)' };
  el.innerHTML = log.map(l => {
    const d = new Date(l.time);
    const timeStr = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const dateStr = d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
    return `<div class="activity-item">
      <div class="activity-dot" style="background:${colorMap[l.color]||'var(--primary)'};"></div>
      <div style="flex:1;">
        <div style="font-size:13px;">${_esc(l.text)}</div>
        <div class="activity-time">${timeStr} · ${dateStr}</div>
      </div>
    </div>`;
  }).join('');
}
function exportActivityCSV() {
  const log = loadActivityLog();
  if (!log.length) { toast('Nenhuma atividade para exportar', 'info'); return; }
  // Passa pelo mesmo gerador das demais planilhas: separador ponto e vírgula,
  // BOM e, principalmente, a proteção contra injeção de fórmula — a atividade
  // registra texto que veio do usuário.
  const linhas = [['Data', 'Hora', 'Tipo', 'Atividade']].concat(log.map(l => {
    const d = new Date(l.time);
    return [d.toLocaleDateString('pt-BR'),
            d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
            l.color || 'primary', l.text || ''];
  }));
  _csvBaixar('gkhub_atividade_' + new Date().toISOString().slice(0, 10) + '.csv', linhas);
  toast('CSV exportado!', 'success');
  if (loadPreferences().notifPdf) _sendNotif('Exportação concluída', 'Histórico de atividade exportado como CSV', 'csv');
}
function clearActivityLog() {
  localStorage.removeItem(_ACTIVITY_KEY);
  renderActivityLog();
  toast('Histórico limpo', 'info');
}

// ── Push Notifications (Web Push + FCM) ───────────────────
const _VAPID_PUBLIC_KEY = 'BA1ON1Kuq002EkI8JPPugpET2cpTqNwTrswuPx5WhSlzHLmou4X1AlwgwmDwQK4WM4vdLsyi6sfJ7O0QwO9uDXE';
let _fcmMessaging = null;
let _pushSubscription = null;

function _initFCM() {
  try {
    if (!firebase.apps.length || !window.firebase?.messaging) return;
    _fcmMessaging = firebase.messaging();
    // Mensagens recebidas em foreground
    _fcmMessaging.onMessage(payload => {
      const { title = 'GK Hub', body = '' } = payload.notification || {};
      _sendNotifDirect(title, body, payload.data?.tag);
    });
  } catch(e) { console.warn('[GKHub] FCM init:', e.message); }
}

async function requestNotifPermission() {
  if (!('Notification' in window)) {
    toast('Este navegador não suporta notificações', 'error'); return;
  }
  const permission = await Notification.requestPermission();
  _updateNotifPermUI();
  if (permission === 'granted') {
    toast('Notificações ativadas!', 'success');
    await _subscribePush();
  } else if (permission === 'denied') {
    toast('Permissão de notificações negada. Desbloqueie nas configurações do navegador.', 'error');
  }
}

async function _subscribePush() {
  try {
    const sw = await navigator.serviceWorker.ready;

    // 1. FCM token (se Firebase Messaging disponível)
    if (_fcmMessaging) {
      try {
        const token = await _fcmMessaging.getToken({ vapidKey: _VAPID_PUBLIC_KEY, serviceWorkerRegistration: sw });
        // O token fica no aparelho. Não há mais servidor central para
        // recebê-lo; os avisos do app são gerados localmente.
        if (token) localStorage.setItem('gkhub_fcm_token', token);
      } catch(e) { console.warn('[GKHub] FCM token:', e.message); }
    }

    // 2. Web Push subscription (fallback e redundância)
    try {
      const sub = await sw.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: _urlBase64ToUint8Array(_VAPID_PUBLIC_KEY)
      });
      _pushSubscription = sub;
      localStorage.setItem('gkhub_push_sub', JSON.stringify(sub.toJSON()));
    } catch(e) { /* Push API pode não estar disponível em todos os browsers */ }

  } catch(e) { console.warn('[GKHub] Push subscribe:', e.message); }
}

function _urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  return Uint8Array.from([...rawData].map(c => c.charCodeAt(0)));
}

function _updateNotifPermUI() {
  const btn = document.getElementById('btn-req-notif');
  const status = document.getElementById('notif-perm-status');
  if (!('Notification' in window)) {
    if (btn) btn.style.display = 'none';
    if (status) status.textContent = 'Notificações não suportadas neste navegador.';
    return;
  }
  const p = Notification.permission;
  if (btn) btn.style.display = p === 'granted' ? 'none' : '';
  if (status) {
    status.textContent = p === 'granted' ? '✅ Notificações push ativadas' :
                         p === 'denied'  ? '🚫 Notificações bloqueadas — desbloqueie nas configurações do navegador' : '';
    status.style.color = p === 'granted' ? 'var(--success)' : 'var(--error)';
  }
}

function _sendNotifDirect(title, body, tag) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    if (navigator.serviceWorker.controller) {
      // Usa Service Worker para mostrar notificação (funciona em background)
      navigator.serviceWorker.ready.then(sw => {
        sw.showNotification(title, {
          body,
          tag: tag || 'gkhub',
          icon: './icons/icon-192.png',
          badge: './icons/icon-192.png',
          vibrate: [200, 100, 200],
          data: { url: './' }
        });
      });
    } else {
      new Notification(title, { body, tag: tag || 'gkhub', icon: './icons/icon-192.png', badge: './icons/icon-192.png' });
    }
  } catch(e) {}
}

function _sendNotif(title, body, tag) {
  // Always record in-app (Notification Center) + audit for user actions,
  // independent of OS notification permission/preferences.
  try {
    pushNotif(tag || 'info', title, body);
    const auditMods = { partida: 'Partidas', scout: 'Scouts', pdf: 'Relatórios', match: 'Partidas' };
    if (auditMods[tag]) logAudit(auditMods[tag], body || title);
  } catch (e) {}
  const prefs = loadPreferences();
  if (!prefs) { _sendNotifDirect(title, body, tag); return; }
  // Respeita preferências do usuário por tipo de notificação
  const tagMap = { scout: 'notifScout', pdf: 'notifPdf', sync: 'notifSync', match: 'notifMatch' };
  const prefKey = tagMap[tag];
  if (prefKey && !prefs[prefKey]) return;
  _sendNotifDirect(title, body, tag);
}

// ── Favorites ─────────────────────────────────────────────
function loadFavorites() {
  try { return JSON.parse(localStorage.getItem(_FAVORITES_KEY) || '{"goleiras":[],"partidas":[]}'); } catch(e) { return {goleiras:[],partidas:[]}; }
}
function toggleFavorite(type, id) {
  const favs = loadFavorites();
  if (!favs[type]) favs[type] = [];
  const idx = favs[type].indexOf(id);
  if (idx >= 0) { favs[type].splice(idx, 1); } else { favs[type].push(id); }
  localStorage.setItem(_FAVORITES_KEY, JSON.stringify(favs));
  return idx < 0;
}
function isFavorite(type, id) {
  const favs = loadFavorites();
  return (favs[type] || []).includes(id);
}
function renderFavorites() {
  const favs = loadFavorites();
  const gkEl = document.getElementById('fav-goleiras-list');
  const ptEl = document.getElementById('fav-partidas-list');
  const gks  = DB.goleiras.filter(g => favs.goleiras?.includes(g.id));
  const pts  = DB.partidas.filter(p => favs.partidas?.includes(p.id));
  if (gkEl) {
    gkEl.innerHTML = gks.length
      ? gks.map(g => `<div style="display:flex;align-items:center;justify-content:space-between;padding:10px 0;border-bottom:1px solid var(--border);">
          <div style="font-size:13px;font-weight:600;">${_esc(g.nome)}</div>
          <button class="btn btn-ghost btn-sm" onclick="toggleFavorite('goleiras','${g.id}');renderFavorites();" style="color:var(--warning);"><svg class=ic><use href=#i-star></use></svg></button>
        </div>`).join('')
      : '<div style="color:var(--muted);font-size:13px;padding:12px 0;">Nenhuma goleira favoritada.<br><small>Clique <svg class=ic><use href=#i-star></use></svg> na lista de goleiras.</small></div>';
  }
  if (ptEl) {
    ptEl.innerHTML = pts.length
      ? pts.map(p => `<div style="display:flex;align-items:center;justify-content:space-between;padding:10px 0;border-bottom:1px solid var(--border);">
          <div style="font-size:13px;font-weight:600;">${_esc(p.adversario||'—')}</div>
          <div style="font-size:11px;color:var(--muted);">${p.data||''}</div>
          <button class="btn btn-ghost btn-sm" onclick="toggleFavorite('partidas','${p.id}');renderFavorites();" style="color:var(--warning);"><svg class=ic><use href=#i-star></use></svg></button>
        </div>`).join('')
      : '<div style="color:var(--muted);font-size:13px;padding:12px 0;">Nenhuma partida favoritada.</div>';
  }
}

// ── Preferences ───────────────────────────────────────────
function loadPreferences() {
  try { return JSON.parse(localStorage.getItem(_PREFS_KEY) || '{}'); } catch(e) { return {}; }
}
function savePreferences() {
  const prefs = {
    theme:      document.querySelector('.theme-btn.active')?.dataset.theme || 'dark',
    color:      document.querySelector('.color-swatch.active')?.dataset.color || 'blue',
    homePage:   document.getElementById('pref-home')?.value || 'dashboard',
    categoria:  document.getElementById('pref-categoria')?.value || '',
    notifScouts:  !!(document.getElementById('notif-scouts')?.checked),
    notifPartidas:!!(document.getElementById('notif-partidas')?.checked),
    notifPdf:     !!(document.getElementById('notif-pdf')?.checked),
    notifMatch:   !!(document.getElementById('notif-match')?.checked),
  };
  localStorage.setItem(_PREFS_KEY, JSON.stringify(prefs));
  toast('Preferências salvas!', 'success');
}
function applyPreferences() {
  const prefs = loadPreferences();
  if (prefs.theme) _applyTheme(prefs.theme);
  if (prefs.color) {
    const colorMap = { blue:['#3B82F6','#2563EB'], green:['#10B981','#059669'], purple:['#8B5CF6','#7C3AED'], red:['#EF4444','#DC2626'], orange:['#F59E0B','#D97706'] };
    const c = colorMap[prefs.color];
    if (c) _applyPrimaryColor(c[0], c[1]);
  }
  // Restore UI state when preferences page is open
  const homeEl = document.getElementById('pref-home');
  const catEl  = document.getElementById('pref-categoria');
  if (homeEl && prefs.homePage) homeEl.value = prefs.homePage;
  if (catEl  && prefs.categoria) catEl.value = prefs.categoria;
  ['notif-scouts','notif-partidas','notif-pdf','notif-match'].forEach(id => {
    const key = id.replace('-','').replace('notif','notif').replace(/-/g,'');
    const el = document.getElementById(id);
    const prefKey = 'notif' + id.replace('notif-','').replace(/-([a-z])/g,(_,c)=>c.toUpperCase());
    if (el && prefs[prefKey] !== undefined) el.checked = prefs[prefKey];
  });
  document.querySelectorAll('.theme-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.theme === (prefs.theme || 'dark'));
  });
  document.querySelectorAll('.color-swatch').forEach(s => {
    s.classList.toggle('active', s.dataset.color === (prefs.color || 'blue'));
  });
}

// ── Theme ─────────────────────────────────────────────────
function setAppTheme(theme) {
  _applyTheme(theme);
  document.querySelectorAll('.theme-btn').forEach(b => b.classList.toggle('active', b.dataset.theme === theme));
  const prefs = loadPreferences();
  prefs.theme = theme;
  localStorage.setItem(_PREFS_KEY, JSON.stringify(prefs));
}
function _applyTheme(theme) {
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const isDark = theme === 'dark' || (theme === 'auto' && prefersDark);
  document.body.classList.toggle('theme-light', !isDark);
}

// ── Primary Color ─────────────────────────────────────────
function setPrimaryColor(name, color, dark) {
  _applyPrimaryColor(color, dark);
  document.querySelectorAll('.color-swatch').forEach(s => s.classList.toggle('active', s.dataset.color === name));
  const prefs = loadPreferences();
  prefs.color = name;
  localStorage.setItem(_PREFS_KEY, JSON.stringify(prefs));
}
function _applyPrimaryColor(color, dark) {
  const root = document.documentElement;
  root.style.setProperty('--primary', color);
  root.style.setProperty('--primary-d', dark);
  root.style.setProperty('--primary-g', `linear-gradient(135deg,${color},${dark})`);
}

// ── Security ──────────────────────────────────────────────
// Troca a senha da CONTA LOCAL (a do acesso sem Google). Quem entra pelo
// Google troca a senha na conta Google, não aqui — e a tela diz isso.
// As regras são as mesmas do cadastro, no mesmo _senhaProblema(), para a
// senha mínima não ser 8 numa tela e 6 na outra.
async function changePassword() {
  const oldPass = document.getElementById('sec-pass-old')?.value;
  const newPass = document.getElementById('sec-pass-new')?.value;
  const confirm = document.getElementById('sec-pass-confirm')?.value;
  const st = document.getElementById('sec-pass-status');
  const erro = (m) => { if (st) st.innerHTML = '<span style="color:var(--error)">' + m + '</span>'; };
  const conta = _contaLocal();
  if (!conta) { erro('Este aparelho não tem conta com senha. Você entra pelo Google — troque a senha na sua conta Google.'); return; }
  if (!oldPass || !newPass) { erro('Preencha todos os campos.'); return; }
  if (newPass !== confirm) { erro('As senhas não coincidem.'); return; }
  const problema = _senhaProblema(newPass);
  if (problema) { erro(problema); return; }
  try {
    const atual = await _senhaHash(oldPass, conta.salt);
    if (atual.hash !== conta.hash) { erro('A senha atual não confere.'); return; }
    const { hash, salt } = await _senhaHash(newPass);
    localStorage.setItem(_CONTA_KEY, JSON.stringify({ ...conta, hash, salt, senhaTrocadaEm: new Date().toISOString() }));
    if (st) st.innerHTML = '<span style="color:var(--success)">✓ Senha alterada.</span>';
    ['sec-pass-old', 'sec-pass-new', 'sec-pass-confirm'].forEach(id => {
      const el = document.getElementById(id); if (el) el.value = '';
    });
    toast('Senha alterada.', 'success');
    _logAction('Senha alterada', 'success');
  } catch (e) {
    erro('Não foi possível alterar a senha neste navegador.');
  }
}

// ── Tab switcher ──────────────────────────────────────────
function switchUserTab(tab) {
  document.querySelectorAll('.user-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
  document.querySelectorAll('.user-tab-content').forEach(c => {
    const match = c.id === 'user-tab-' + tab;
    c.classList.toggle('active', match);
  });
  if (tab === 'preferencias') applyPreferences();
  if (tab === 'seguranca') _render2FAStatus();
}
function _render2FAStatus() {
  const badge = document.getElementById('sec-2fa-status');
  const label = document.getElementById('sec-2fa-btn-label');
  if (!badge) return;
  const on = gk2faEnabled();
  badge.textContent = on ? 'Ativado' : 'Desativado';
  badge.style.background = on ? 'rgba(16,185,129,.12)' : 'rgba(148,163,184,.14)';
  badge.style.color = on ? 'var(--success)' : 'var(--muted)';
  if (label) label.textContent = on ? 'Gerenciar 2FA' : 'Ativar 2FA';
}

// Filtro de competição do dashboard: popular o dropdown e aplicar.
function _populateDashComp() {
  const sel = document.getElementById('dash-comp');
  if (!sel) return;
  const comps = [...new Set(DB.partidas.map(p => (p.competicao || '').trim()).filter(Boolean))].sort();
  const cur = dashFilterComp;
  sel.innerHTML = '<option value="">Todas</option>' + comps.map(c => `<option value="${_esc(c)}">${_esc(c)}</option>`).join('');
  sel.value = comps.includes(cur) ? cur : '';
  if (!comps.includes(cur)) dashFilterComp = '';
}
function setDashComp() {
  dashFilterComp = document.getElementById('dash-comp')?.value || '';
  refreshDashboard();
}
function setDashPeriod(key) {
  document.querySelectorAll('.dash-period-btn').forEach(b => b.classList.remove('active'));  const today = new Date();
  if (key === 'all') {
    dashFilterFrom = ''; dashFilterTo = '';
    document.getElementById('dash-from').value = '';
    document.getElementById('dash-to').value = '';
    document.getElementById('dpb-all')?.classList.add('active');
  } else {
    const days = parseInt(key);
    const from = new Date(today); from.setDate(from.getDate() - days);
    dashFilterFrom = from.toISOString().slice(0,10);
    dashFilterTo   = today.toISOString().slice(0,10);
    document.getElementById('dash-from').value = dashFilterFrom;
    document.getElementById('dash-to').value   = dashFilterTo;
    document.getElementById('dpb-'+key)?.classList.add('active');
  }
  refreshDashboard();
}
function setDashCustomPeriod() {
  dashFilterFrom = document.getElementById('dash-from')?.value || '';
  dashFilterTo   = document.getElementById('dash-to')?.value   || '';
  document.querySelectorAll('.dash-period-btn').forEach(b => b.classList.remove('active'));
  refreshDashboard();
}

// INIT
try { _init2FA(); } catch (e) {}
initAuth();
applyPreferences();
try { applyClubBranding(); } catch (e) {}
updateGoleiraSelects();
refreshDashboard();
try { updateTopbarSeason(); } catch (e) {}
updateNotifBadge();
try { netInit(); } catch (e) {}
try { _updateScrollUI(); setTimeout(_updateScrollUI, 700); } catch (e) {}
initFirebaseFromStorage();
// Baixa (mescla) os dados da nuvem ao abrir — quem entra pela 1ª vez já vê o clube
try { cloudPullCore(false); } catch (e) {}
// Backup automático diário, e um aviso se já faz tempo demais. O aviso vem
// DEPOIS da tentativa: se o backup de hoje der certo, não há o que avisar.
try { setTimeout(() => { _autoBackup().then(() => _bkAvisarSeVelho()); }, 6000); } catch (e) {}
try { setTimeout(() => { _registerUsage(); }, 4000); } catch (e) {}   // registro central de uso (admin)
try { _photosBoot(); } catch (e) {}   // IndexedDB: hidrata cache de fotos + migra inline->ref
try { setTimeout(_maybeShowWelcome, 2500); } catch (e) {}
try { cloudPullNew(true).then(c => { if (c) { const a = document.querySelector('.page.active')?.id?.replace('page-', ''); if (a === 'dashboard') refreshDashboard(); updateNotifBadge(); try { updateTopbarSeason(); } catch (e) {} } }); } catch (e) {}

// ═══════════════════════════════════════════════════════════
// PWA — SERVICE WORKER + OFFLINE + AUTO-SYNC
// ═══════════════════════════════════════════════════════════
let deferredInstallPrompt = null;

// Shows a dismissible "new version available" banner for logged-in users, so
// updates (like layout fixes) reach them without silently waiting for a manual
// refresh. Reloading is safe — the session lives in localStorage.
function _showUpdateBanner() {
  // Show once per session; don't reappear after the user dismisses it (avoids
  // the banner flickering when controllerchange fires more than once).
  if (document.getElementById('gkhub-update-banner')) return;
  if (sessionStorage.getItem('gkhub_update_dismissed')) return;
  const b = document.createElement('div');
  b.id = 'gkhub-update-banner';
  b.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:700;display:flex;align-items:center;gap:14px;background:var(--card);border:1px solid var(--border-h);border-radius:14px;padding:12px 16px;box-shadow:0 12px 32px rgba(0,0,0,.4);font-size:13px;max-width:92vw;';
  b.innerHTML = '<span><svg class=ic><use href=#i-sparkle></use></svg> Nova versão disponível.</span>'
    + '<button class="btn btn-primary btn-sm" onclick="location.reload()">Atualizar</button>'
    + '<button class="btn btn-ghost btn-sm" onclick="sessionStorage.setItem(\'gkhub_update_dismissed\',\'1\');this.parentElement.remove()">Depois</button>';
  document.body.appendChild(b);
}

// Register service worker
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    // Só recarrega para aplicar novo SW se o usuário NÃO estiver autenticado
    const _swSafeReload = () => {
      try {
        const s = JSON.parse(localStorage.getItem('gkhub_session') || 'null');
        // Sem sessão: recarrega direto. Com sessão: oferece atualização manual
        // (recarregar preserva a sessão, que fica no localStorage).
        if (!s?.token && !localStorage.getItem('gkhub_google_redirect')) window.location.reload();
        else _showUpdateBanner();
      } catch(e) { window.location.reload(); }
    };

    // Registra SW principal
    // updateViaCache:'none' → o navegador SEMPRE revalida o sw.js (evita ficar
    // preso numa versão antiga, problema clássico de PWA no iOS).
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(reg => {
      if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      reg.addEventListener('updatefound', () => {
        const sw = reg.installing;
        if (sw) sw.addEventListener('statechange', () => {
          if (sw.state === 'installed') sw.postMessage({ type: 'SKIP_WAITING' });
        });
      });
      // Checa por atualização já na abertura, a cada 60s, e sempre que o app
      // volta ao primeiro plano (reabrir o PWA passa a puxar a versão nova).
      const _check = () => { try { reg.update(); } catch (e) {} };
      _check();
      setInterval(_check, 60000);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) _check(); });
    }).catch(e => console.warn('[GKHub] SW registration failed:', e));
    // Registra SW do Firebase Messaging (para push em background)
    navigator.serviceWorker.register('./firebase-messaging-sw.js', { scope: './' })
      .catch(e => console.warn('[GKHub] FCM SW registration failed:', e));
    // Reload quando novo SW assume controle — só se não houver sessão ativa
    navigator.serviceWorker.addEventListener('controllerchange', _swSafeReload);
  });
}

// Versão do app (bate com o cache do Service Worker). Atualize junto com sw.js.
const APP_VERSION = 'v202';
try {
  const _vEl = document.getElementById('app-version');
  if (_vEl) _vEl.textContent = APP_VERSION;
} catch (e) {}

// Força baixar a versão mais recente: remove SW + limpa caches + recarrega.
// Resolve o app "preso" numa versão antiga (PWA no iOS).
async function forceUpdateApp() {
  try { toast('Atualizando…', 'info'); } catch (e) {}
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map(r => r.unregister()));
    }
    if (window.caches && caches.keys) {
      const keys = await caches.keys();
      await Promise.all(keys.map(k => caches.delete(k)));
    }
  } catch (e) {}
  // Recarrega forçando buscar do servidor (evita cache do navegador)
  const u = new URL(window.location.href);
  u.searchParams.set('_v', Date.now());
  window.location.replace(u.toString());
}

// Install prompt
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  deferredInstallPrompt = e;
  document.getElementById('btn-install').style.display = 'flex';
});

// Show install button on iOS Safari (no beforeinstallprompt support)
if (_isIOS() && !_isInStandaloneMode()) {
  document.addEventListener('DOMContentLoaded', () => {
    const btn = document.getElementById('btn-install');
    if (btn) btn.style.display = 'flex';
  });
}

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  document.getElementById('btn-install').style.display = 'none';
  toast('GK Hub instalado com sucesso!', 'success');
});

function installPWA() {
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt();
    deferredInstallPrompt.userChoice.then(result => {
      deferredInstallPrompt = null;
      document.getElementById('btn-install').style.display = 'none';
      if (result.outcome === 'accepted') toast('GK Hub instalado!', 'success');
    });
  } else {
    showInstallGuide();
  }
}

function _isIOS() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}
function _isInStandaloneMode() {
  return window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;
}

function showInstallGuide() {
  if (document.getElementById('modal-install-guide')) return;
  const isIOS = _isIOS();
  const overlay = document.createElement('div');
  overlay.id = 'modal-install-guide';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.6);backdrop-filter:blur(4px);animation:fadeIn .2s ease;';
  overlay.innerHTML = `
    <div style="background:var(--card);border-radius:20px 20px 0 0;padding:28px 24px 36px;width:100%;max-width:480px;box-shadow:0 -20px 60px rgba(0,0,0,.4);border-top:1px solid rgba(255,255,255,.08);animation:slideUp .25s ease;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px;">
        <div style="display:flex;align-items:center;gap:12px;">
          <img src="./icons/icon-192.png" style="width:44px;height:44px;border-radius:10px;">
          <div>
            <div style="font-size:15px;font-weight:800;">Instalar GK Hub</div>
            <div style="font-size:12px;color:var(--muted);">Acesso rápido na tela inicial</div>
          </div>
        </div>
        <button onclick="document.getElementById('modal-install-guide').remove()" style="background:rgba(255,255,255,.08);border:none;border-radius:50%;width:32px;height:32px;cursor:pointer;color:var(--text);font-size:18px;display:flex;align-items:center;justify-content:center;">&times;</button>
      </div>
      ${isIOS ? `
      <div style="display:flex;flex-direction:column;gap:14px;">
        <div style="font-size:12px;color:var(--muted);margin-bottom:4px;">Siga os passos no <strong style="color:var(--text);">Safari</strong>:</div>
        <div style="display:flex;align-items:center;gap:14px;padding:12px 14px;background:var(--bg);border-radius:12px;">
          <div style="width:32px;height:32px;border-radius:50%;background:var(--primary-g);display:flex;align-items:center;justify-content:center;flex-shrink:0;font-size:13px;font-weight:800;color:#fff;">1</div>
          <div>
            <div style="font-size:13px;font-weight:600;">Toque em Compartilhar</div>
            <div style="font-size:11px;color:var(--muted);">Ícone <svg style="vertical-align:middle;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="13" height="13"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg> na barra inferior do Safari</div>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:14px;padding:12px 14px;background:var(--bg);border-radius:12px;">
          <div style="width:32px;height:32px;border-radius:50%;background:var(--primary-g);display:flex;align-items:center;justify-content:center;flex-shrink:0;font-size:13px;font-weight:800;color:#fff;">2</div>
          <div>
            <div style="font-size:13px;font-weight:600;">Selecione "Adicionar à Tela de Início"</div>
            <div style="font-size:11px;color:var(--muted);">Role a lista de opções para baixo</div>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:14px;padding:12px 14px;background:var(--bg);border-radius:12px;">
          <div style="width:32px;height:32px;border-radius:50%;background:var(--primary-g);display:flex;align-items:center;justify-content:center;flex-shrink:0;font-size:13px;font-weight:800;color:#fff;">3</div>
          <div>
            <div style="font-size:13px;font-weight:600;">Toque em "Adicionar"</div>
            <div style="font-size:11px;color:var(--muted);">O ícone do GK Hub aparecerá na tela inicial</div>
          </div>
        </div>
      </div>
      <div style="margin-top:16px;padding:10px 14px;background:rgba(59,130,246,.08);border-radius:10px;font-size:11px;color:var(--muted);">
        <svg class=ic><use href=#i-warning></use></svg> Abra este link no <strong style="color:var(--primary-text);">Safari</strong> — Chrome e Firefox no iOS não suportam instalação de PWA.
      </div>
      ` : `
      <div style="display:flex;flex-direction:column;gap:14px;">
        <div style="font-size:12px;color:var(--muted);margin-bottom:4px;">Siga os passos no navegador:</div>
        <div style="display:flex;align-items:center;gap:14px;padding:12px 14px;background:var(--bg);border-radius:12px;">
          <div style="width:32px;height:32px;border-radius:50%;background:var(--primary-g);display:flex;align-items:center;justify-content:center;flex-shrink:0;font-size:13px;font-weight:800;color:#fff;">1</div>
          <div>
            <div style="font-size:13px;font-weight:600;">Abra o menu do Chrome/Edge</div>
            <div style="font-size:11px;color:var(--muted);">Ícone ⋮ no canto superior direito</div>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:14px;padding:12px 14px;background:var(--bg);border-radius:12px;">
          <div style="width:32px;height:32px;border-radius:50%;background:var(--primary-g);display:flex;align-items:center;justify-content:center;flex-shrink:0;font-size:13px;font-weight:800;color:#fff;">2</div>
          <div>
            <div style="font-size:13px;font-weight:600;">Selecione "Instalar app" ou "Adicionar à tela inicial"</div>
            <div style="font-size:11px;color:var(--muted);">Ou clique no ícone ⊕ na barra de endereço</div>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:14px;padding:12px 14px;background:var(--bg);border-radius:12px;">
          <div style="width:32px;height:32px;border-radius:50%;background:var(--primary-g);display:flex;align-items:center;justify-content:center;flex-shrink:0;font-size:13px;font-weight:800;color:#fff;">3</div>
          <div>
            <div style="font-size:13px;font-weight:600;">Confirme a instalação</div>
            <div style="font-size:11px;color:var(--muted);">O app abrirá em janela própria sem barra do navegador</div>
          </div>
        </div>
      </div>
      `}
      <button onclick="document.getElementById('modal-install-guide').remove()" class="btn btn-primary" style="width:100%;margin-top:20px;justify-content:center;">
        Entendi
      </button>
    </div>`;
  document.body.appendChild(overlay);
  overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
}

// Auto-show iOS install tip once (after 30s, if not installed and is iOS Safari)
window.addEventListener('load', () => {
  if (_isIOS() && !_isInStandaloneMode() && !localStorage.getItem('gkhub_ios_tip_shown')) {
    setTimeout(() => {
      if (!_isInStandaloneMode()) {
        localStorage.setItem('gkhub_ios_tip_shown', '1');
        document.getElementById('btn-install').style.display = 'flex';
        // Show a subtle nudge after 30s
        const nudge = document.createElement('div');
        nudge.id = 'ios-nudge';
        nudge.style.cssText = 'position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:var(--card);border:1px solid rgba(255,255,255,.1);border-radius:14px;padding:12px 18px;display:flex;align-items:center;gap:12px;box-shadow:0 8px 32px rgba(0,0,0,.4);z-index:8000;cursor:pointer;max-width:340px;animation:slideUp .3s ease;';
        nudge.innerHTML = `
          <img src="./icons/icon-192.png" style="width:36px;height:36px;border-radius:8px;flex-shrink:0;">
          <div style="flex:1;">
            <div style="font-size:13px;font-weight:700;">Instalar GK Hub</div>
            <div style="font-size:11px;color:var(--muted);">Adicione à tela inicial para acesso rápido</div>
          </div>
          <button onclick="event.stopPropagation();document.getElementById('ios-nudge').remove()" style="background:rgba(255,255,255,.08);border:none;border-radius:50%;width:24px;height:24px;cursor:pointer;color:var(--text);font-size:14px;display:flex;align-items:center;justify-content:center;flex-shrink:0;">&times;</button>
        `;
        nudge.addEventListener('click', () => { nudge.remove(); showInstallGuide(); });
        document.body.appendChild(nudge);
        setTimeout(() => nudge?.remove(), 10000);
      }
    }, 30000);
  }
});

// Offline / Online status
let offlineBanner = null;

function showOfflineBanner(show) {
  if (show && !offlineBanner) {
    offlineBanner = document.createElement('div');
    offlineBanner.className = 'offline-banner';
    offlineBanner.innerHTML = '<div class="offline-dot"></div> Modo offline — dados salvos localmente';
    document.body.appendChild(offlineBanner);
  } else if (!show && offlineBanner) {
    offlineBanner.remove();
    offlineBanner = null;
  }
}

async function syncAllToCloud() {
  if (!rtdbUrl) return;
  const goleiras = DB.goleiras;
  const partidas = DB.partidas;
  const scouts   = DB.scouts;
  if (!goleiras.length && !partidas.length && !scouts.length) return;

  toast('Sincronizando dados com a nuvem…', 'info');
  try {
    await _ensureClubMembership();   // garante a associação ao clube antes de escrever
    await Promise.all([
      ...goleiras.map(g => { const {id,...r} = g; return rtdbPut(_cp('/goleiras/'+id), r); }),
      ...partidas.map(p => { const {id,...r} = p; return rtdbPut(_cp('/partidas/'+id), r); }),
      ...scouts.map(s  => { const {id,...r} = s; return rtdbPut(_cp('/scouts/'+id), r); }),
    ]);
    // Visual flash to signal success
    const flash = document.createElement('div');
    flash.className = 'sync-flash';
    document.body.appendChild(flash);
    setTimeout(() => flash.remove(), 900);
    toast('Sincronização automática concluída!', 'success');
    renderConfigStatus();
  } catch(e) {
    toast(e.message==="PERMISSAO" ? "Sincronização bloqueada pelas regras do Firebase (veja as instruções). Seus dados continuam salvos neste aparelho." : ('Erro na sincronização: '+e.message), 'error');
  }
}

window.addEventListener('online', () => {
  showOfflineBanner(false);
  // Update cloud dot
  const dot = document.getElementById('cloud-dot');
  const lbl = document.getElementById('cloud-label');
  if (dot) dot.style.background = 'var(--muted)';
  if (lbl) lbl.textContent = 'Reconectado…';
  // Auto-sync pending data
  setTimeout(syncAllToCloud, 800);
  // Acorda o backend, reconecta se preciso e reenvia treinos salvos offline
  setTimeout(() => { try { _tpFlushPending(); } catch (e) {} }, 1200);
});

window.addEventListener('offline', () => {
  showOfflineBanner(true);
  const dot = document.getElementById('cloud-dot');
  const lbl = document.getElementById('cloud-label');
  if (dot) dot.style.background = 'var(--warning)';
  if (lbl) lbl.textContent = 'Offline';
});

// Initial check
if (!navigator.onLine) showOfflineBanner(true);
