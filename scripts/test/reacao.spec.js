/*
 * Treino de reação — os modos de quadra.
 *
 * O aparelho fica apoiado no chão ou na trave e a goleira reage com o
 * corpo, a metros de distância. Isso muda o que importa: tamanho do
 * estímulo, tela que não apaga, intervalo imprevisível, e — o ponto mais
 * delicado — de quem é o dedo que para o cronômetro.
 *
 * Um tempo medido pelo dedo DELA e um medido pelo técnico encerrando o
 * lance não são a mesma grandeza: o segundo carrega a reação do técnico e
 * o deslocamento dela. Se os dois caíssem no mesmo recorde, trocar de
 * método faria a atleta "piorar" sem ter piorado em nada. Boa parte das
 * verificações aqui existe por causa disso.
 */
const playwright = require('playwright');
const { abrirNavegador, abrirApp, navegar, assentar, criarChecks, semente } = require('./harness');

const MODOS_QUADRA = ['cantos', 'audio', 'sequencia', 'engano'];

async function abrirTreino(browser) {
  const r = await abrirApp(browser, {
    semear: semente({ goleiras: 2, partidas: 2, scoutsPorPartida: 0 }),
    viewport: { width: 390, height: 844 }, reducedMotion: 'reduce',
  });
  // A ferramenta vive num modal, aberto por openReacao().
  await r.page.evaluate(() => openReacao());
  await assentar(r.page, 350);
  // A tela cheia de verdade exige gesto do usuário e falha em headless;
  // o teste neutraliza só isso, para poder exercitar o resto do motor.
  await r.page.evaluate(() => { window._reacTelaCheia = async () => {}; });
  return r;
}

module.exports = async function () {
  const ok = criarChecks();
  const browser = await abrirNavegador(playwright);
  try {
    const { page, erros } = await abrirTreino(browser);

    const existe = await page.evaluate(() => typeof renderReacao === 'function' && !!REACAO_MODES);
    ok('a ferramenta de reação carrega', existe);

    // ── Os quatro modos novos estão disponíveis ──────────────────────
    const modos = await page.evaluate((lista) => {
      const faltando = lista.filter(m => !REACAO_MODES[m]);
      const naoProntos = lista.filter(m => REACAO_MODES[m] && REACAO_MODES[m].pronto === false);
      return { faltando, naoProntos, total: Object.keys(REACAO_MODES).length };
    }, MODOS_QUADRA);
    ok('os quatro modos de quadra existem', modos.faltando.length === 0, JSON.stringify(modos.faltando));
    ok('e nenhum ficou escondido por estar incompleto',
       modos.naoProntos.length === 0, JSON.stringify(modos.naoProntos));

    // ── As zonas espelham as do heatmap ──────────────────────────────
    const zonas = await page.evaluate(() => REACAO_ZONAS.map(z => z.k));
    ok('os cantos do treino são as mesmas 5 zonas do heatmap',
       JSON.stringify(zonas) === JSON.stringify(['ae', 'c', 'ad', 'be', 'bd']), JSON.stringify(zonas));

    // ── Cada modo roda uma série inteira sem travar ──────────────────
    for (const modo of MODOS_QUADRA) {
      const r = await page.evaluate(async (m) => {
        _reac.gkId = DB.goleiras[0].id;
        _reac.mode = m;
        _reac.medicao = 'estimulo';          // série anda sozinha
        _reac.intervalo = [300, 320];        // acelera o teste
        REACAO_MODES[m].rounds = 2;          // série curta
        await reacaoStart();
        const t0 = Date.now();
        while (_reac.running && Date.now() - t0 < 25000) await new Promise(r => setTimeout(r, 120));
        return { travou: _reac.running, reps: _reac.reps };
      }, modo);
      ok('modo "' + modo + '" completa a série sozinho', !r.travou, JSON.stringify(r));
      ok('modo "' + modo + '" conta as repetições', r.reps >= 2, 'reps=' + r.reps);
    }

    // ── Só estímulo NÃO grava tempo ──────────────────────────────────
    const semTempo = await page.evaluate(() => ({
      recordes: DB.reacao.filter(r => r.medicao === 'estimulo').length,
      hist: DB.reacao_hist.filter(h => h.medicao === 'estimulo').length,
    }));
    ok('série sem cronômetro não inventa tempo no recorde',
       semTempo.recordes === 0 && semTempo.hist === 0, JSON.stringify(semTempo));

    // ── A medição viaja com o número ─────────────────────────────────
    const marcado = await page.evaluate(async () => {
      _reac.gkId = DB.goleiras[0].id; _reac.mode = 'cantos';
      _reac.medicao = 'tecnico'; _reac.intervalo = [300, 320];
      REACAO_MODES.cantos.rounds = 2;
      await reacaoStart();
      // Responde a cada repetição como o técnico faria.
      const t0 = Date.now();
      while (_reac.running && Date.now() - t0 < 25000) {
        if (_reac.phase === 'go') { await new Promise(r => setTimeout(r, 60)); reacaoQuadraTap(); }
        await new Promise(r => setTimeout(r, 60));
      }
      const h = DB.reacao_hist.filter(x => x.mode === 'cantos');
      const rec = DB.reacao.filter(x => x.mode === 'cantos');
      return { hist: h.map(x => x.medicao), chaves: rec.map(x => x.id), travou: _reac.running };
    });
    ok('a série cronometrada pelo técnico termina', !marcado.travou, JSON.stringify(marcado));
    ok('o histórico guarda COMO foi medido',
       marcado.hist.length > 0 && marcado.hist.every(m => m === 'tecnico'), JSON.stringify(marcado.hist));
    ok('a chave do recorde inclui a medição',
       marcado.chaves.every(k => /_cantos_tecnico$/.test(k)), JSON.stringify(marcado.chaves));

    // ── Os dois métodos não disputam o mesmo recorde ─────────────────
    const separados = await page.evaluate(() => {
      const gk = DB.goleiras[0].id;
      const l = DB.reacao;
      l.push({ id: gk + '_cantos_toque', gkId: gk, mode: 'cantos', medicao: 'toque',
               nome: 'X', bestAvg: 210, acc: 100, ts: Date.now() });
      DB.saveReacao(l);
      _reac.mode = 'cantos'; _reac.medicao = 'tecnico';
      renderReacao();
      const comTecnico = document.getElementById('reacao-body').innerText;
      _reac.medicao = 'toque'; renderReacao();
      const comToque = document.getElementById('reacao-body').innerText;
      return { tecnicoMostra210: /210 ms/.test(comTecnico), toqueMostra210: /210 ms/.test(comToque) };
    });
    ok('um recorde de "ela toca" NÃO aparece no ranking de "você encerra"',
       !separados.tecnicoMostra210, JSON.stringify(separados));
    ok('…mas aparece no ranking do próprio método',
       separados.toqueMostra210, JSON.stringify(separados));

    // ── Registro antigo, sem medição, continua valendo ───────────────
    const legado = await page.evaluate(() => {
      const gk = DB.goleiras[0].id;
      const h = DB.reacao_hist;
      h.push({ id: 'velho1', gkId: gk, mode: 'reflexo', avg: 260, acc: 100, ts: Date.now() - 2e8 });
      h.push({ id: 'velho2', gkId: gk, mode: 'reflexo', avg: 240, acc: 100, ts: Date.now() - 1e8 });
      DB.saveReacaoHist(h);
      _reac.gkId = gk; _reac.mode = 'reflexo'; _reac.medicao = 'toque';
      renderReacao();
      return !!document.getElementById('reac-evol');
    });
    ok('histórico anterior (sem marca de medição) não some do gráfico', legado);

    // ── A tela de quadra é feita para ser vista de longe ─────────────
    const tela = await page.evaluate(() => {
      _reac.mode = 'cantos'; _reac.medicao = 'tecnico'; _reac.running = true;
      _reac.phase = 'go'; _reac.zona = 'ae'; _reac.round = 1;
      renderReacao();
      const q = document.getElementById('reacao-quadra');
      if (!q) return { erro: 'tela de quadra não montou' };
      const botoes = [...q.querySelectorAll('button')];
      const capa = botoes.find(b => /Encerrar a repetição/.test(b.getAttribute('aria-label') || ''));
      const parar = botoes.find(b => /Parar/.test(b.textContent));
      const r = q.getBoundingClientRect();
      return { montou: true, temCapa: !!capa, temParar: !!parar,
               altura: Math.round(r.height), tela: window.innerHeight,
               capaCobre: capa ? Math.round(capa.getBoundingClientRect().width) : 0 };
    });
    ok('a tela de quadra monta', !tela.erro && tela.montou, JSON.stringify(tela));
    ok('ocupa a maior parte da tela, para ser lida de longe',
       tela.altura > tela.tela * 0.5, tela.altura + 'px de ' + tela.tela);
    ok('em "você encerra", a tela inteira para o cronômetro',
       tela.temCapa && tela.capaCobre > 200, JSON.stringify(tela));
    ok('e existe um botão de parar sempre visível', tela.temParar, JSON.stringify(tela));

    // Em "você encerra" não há canto a conferir: quem tocou não foi ela.
    const semConferirCanto = await page.evaluate(() => {
      _reac.mode = 'cantos'; _reac.medicao = 'tecnico'; _reac.running = true;
      _reac.phase = 'go'; _reac.zona = 'ae'; _reac.startTs = performance.now();
      _reac.errors = 0; _reac.times = [];
      reacaoQuadraTap();                      // sem informar canto
      return { erros: _reac.errors, tempos: _reac.times.length };
    });
    ok('técnico encerrando não é punido por "canto errado"',
       semConferirCanto.erros === 0 && semConferirCanto.tempos === 1, JSON.stringify(semConferirCanto));

    // ── Sair do treino nao pode deixar o app mutilado ────────────────
    const saida = await page.evaluate(async () => {
      const ver = () => ['fab-btn', 'scroll-helper'].map(id => {
        const e = document.getElementById(id);
        return !!e && getComputedStyle(e).display !== 'none';
      });
      const antes = ver();
      _reac.gkId = DB.goleiras[0].id; _reac.mode = 'cantos';
      _reac.medicao = 'estimulo'; _reac.intervalo = [400, 420];
      REACAO_MODES.cantos.rounds = 2;
      await reacaoStart();
      await new Promise(r => setTimeout(r, 250));
      const durante = ver();
      // Fecha pelo X do modal, que e o caminho mais facil de esquecer.
      reacaoStop();
      const depois = ver();
      return { antes, durante, depois };
    });
    ok('os botoes flutuantes somem durante a serie',
       saida.durante.every(v => !v), JSON.stringify(saida));
    ok('…e voltam ao fechar pelo X, nao so pelo "Parar"',
       saida.depois.every(v => v), JSON.stringify(saida));

    await page.evaluate(() => reacaoStop());
    ok('nenhum erro de JavaScript no treino', erros.length === 0, erros.slice(0, 4).join(' | '));
  } finally {
    await browser.close();
  }
  return ok;
};
