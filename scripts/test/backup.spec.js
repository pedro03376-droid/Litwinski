/*
 * Backup — rápido, funcional e automático.
 *
 * A falha que importa aqui não é o backup quebrar: é ele quebrar CALADO.
 * O técnico abre o app todo dia, vê tudo normal, e descobre no pior
 * momento que não havia cópia nenhuma. Antes era exatamente assim — um
 * `catch` vazio engolia o erro e a tela não dizia nada.
 *
 * Então a maioria das verificações abaixo não testa se o backup funciona.
 * Testa se ele AVISA quando não funciona.
 */
const playwright = require('playwright');
const { abrirNavegador, abrirApp, navegar, assentar, criarChecks, semente } = require('./harness');

// Troca a rede por espiãs: nada sai do navegador, e cada gravação fica
// registrada com o caminho e o tamanho.
const LIGAR_NUVEM = `
  window.__envios = [];
  rtdbUrl = 'https://teste.firebaseio.com';
  rtdbPut = async function (p, d) { window.__envios.push({ p: p, bytes: JSON.stringify(d).length }); return d; };
  rtdbGet = async function () { return null; };
  rtdbDelete = async function () { return null; };
  _rtdbShallow = async function () { return null; };
  _ensureClubMembership = async function () {};
`;

module.exports = async function () {
  const ok = criarChecks();
  const browser = await abrirNavegador(playwright);
  try {
    const { page, erros } = await abrirApp(browser, {
      semear: semente({ goleiras: 4, partidas: 20, scoutsPorPartida: 1 }), reducedMotion: 'reduce',
    });

    // ── Uma gravação por backup, não duas ────────────────────────────
    const envio = await page.evaluate(async (boot) => {
      eval(boot);
      localStorage.removeItem('gkhub_last_autobackup');
      const t0 = performance.now();
      const ok = await _autoBackup();
      return { ok, ms: Math.round(performance.now() - t0),
               caminhos: window.__envios.map(e => e.p),
               kb: Math.round(window.__envios.reduce((a, e) => a + e.bytes, 0) / 1024) };
    }, LIGAR_NUVEM);
    ok('o backup automático envia', envio.ok, JSON.stringify(envio));
    // Antes o mesmo arquivo ia para 'history' e para 'latest': metade do
    // tráfego era cópia, e no 4G da quadra isso é tempo e dinheiro.
    ok('grava UMA vez, não duas', envio.caminhos.length === 1, JSON.stringify(envio.caminhos));
    ok('grava no histórico do dia', /\/backups\/history\/\d{4}-\d{2}-\d{2}$/.test(envio.caminhos[0]),
       envio.caminhos[0]);
    ok('é rápido o bastante para não travar o app', envio.ms < 1500, envio.ms + 'ms');

    // ── Não repete sem necessidade ───────────────────────────────────
    const repetido = await page.evaluate(async () => {
      window.__envios = [];
      const ok = await _autoBackup();
      return { ok, envios: window.__envios.length };
    });
    ok('não reenvia no mesmo dia sem motivo',
       repetido.ok === false && repetido.envios === 0, JSON.stringify(repetido));

    // ── Falha deixa rastro, e não finge que deu certo ────────────────
    const falha = await page.evaluate(async () => {
      eval('rtdbPut = async function () { throw new Error("PERMISSAO"); };');
      localStorage.removeItem('gkhub_last_autobackup');
      const ok = await _autoBackup();
      return { ok, status: _bkStatus(),
               marcou: !!localStorage.getItem('gkhub_last_autobackup') };
    });
    ok('falha devolve falso, não silêncio', falha.ok === false, JSON.stringify(falha));
    ok('a falha fica registrada, com o motivo em português',
       falha.status.ok === false && /regras do Firebase/i.test(falha.status.erro || ''),
       JSON.stringify(falha.status));
    // Se marcasse a data, o app esperaria mais 20h para tentar de novo —
    // e passaria o dia inteiro sem cópia, achando que tinha feito uma.
    ok('NÃO marca como feito quando falhou, então tenta de novo', !falha.marcou, JSON.stringify(falha));

    // ── O estado aparece na tela ─────────────────────────────────────
    await navegar(page, 'clube', 500);
    await assentar(page, 300);
    const naTela = await page.evaluate(() => {
      const el = document.getElementById('backup-status');
      return { existe: !!el, texto: el ? el.innerText : '',
               temBotao: !!document.getElementById('bk-agora-btn') };
    });
    ok('a página Clube mostra o estado do backup', naTela.existe, JSON.stringify(naTela));
    ok('…e diz que a última tentativa falhou, com o motivo',
       /falhou/i.test(naTela.texto) && /firebase/i.test(naTela.texto), naTela.texto.replace(/\n/g, ' '));
    ok('…e oferece um botão para fazer agora', naTela.temBotao, JSON.stringify(naTela));

    // ── Backup velho grita, mas uma vez só ───────────────────────────
    const aviso = await page.evaluate(() => {
      _bkJaAvisou = false;
      localStorage.setItem('gkhub_last_autobackup', String(Date.now() - 9 * 86400e3));
      document.querySelectorAll('#toasts .toast').forEach(t => t.remove());
      _bkAvisarSeVelho();
      const primeiro = [...document.querySelectorAll('#toasts .toast')].map(t => t.textContent);
      _bkAvisarSeVelho();   // de novo, na mesma sessão
      const depois = [...document.querySelectorAll('#toasts .toast')].length;
      return { primeiro, depois };
    });
    ok('backup de 9 dias atrás gera aviso visível',
       aviso.primeiro.some(a => /9 dias/.test(a)), JSON.stringify(aviso.primeiro));
    // Alerta repetido é alerta que se aprende a ignorar — e aí volta a ser
    // silêncio, só que barulhento.
    ok('…mas não repete o alerta na mesma sessão',
       aviso.depois === aviso.primeiro.length, JSON.stringify(aviso));

    const recente = await page.evaluate(() => {
      _bkJaAvisou = false;
      localStorage.setItem('gkhub_last_autobackup', String(Date.now() - 3600e3));
      document.querySelectorAll('#toasts .toast').forEach(t => t.remove());
      _bkAvisarSeVelho();
      return [...document.querySelectorAll('#toasts .toast')].length;
    });
    ok('backup de hoje não incomoda ninguém', recente === 0, 'avisos=' + recente);

    // ── Jogo encerrado dispara backup ────────────────────────────────
    // O snapshot da manhã é anterior ao jogo da noite. Sem isto, uma pane
    // no aparelho custaria a partida inteira.
    const posJogo = await page.evaluate(async () => {
      eval('rtdbPut = async function (p, d) { window.__envios.push({ p: p }); return d; };');
      window.__envios = [];
      localStorage.setItem('gkhub_last_autobackup', String(Date.now() - 2 * 3600e3));
      _bkAposJogo();
      await new Promise(r => setTimeout(r, 2200));
      return { envios: window.__envios.length };
    });
    ok('encerrar um jogo dispara um novo backup', posJogo.envios >= 1, JSON.stringify(posJogo));

    // ── Restaurar funciona sem o 'latest' antigo ─────────────────────
    const restaura = await page.evaluate(async () => {
      let lido = null;
      eval('rtdbGet = async function (p) { lido = p; return /history/.test(p) ? { _meta:{}, data:{} } : null; };' +
           '_rtdbShallow = async function () { return { "2026-12-01": true, "2026-12-11": true }; };');
      window.confirm = () => true;
      let recarregou = false;
      const origReload = window.location.reload;
      await cloudRestore();
      return { lido };
    });
    ok('restaurar cai no dia mais recente quando não há "latest" antigo',
       /history\/2026-12-11$/.test(restaura.lido || ''), String(restaura.lido));

    ok('nenhum erro de JavaScript', erros.length === 0, erros.slice(0, 3).join(' | '));
  } finally {
    await browser.close();
  }
  return ok;
};
