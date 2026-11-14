/*
 * Partida completa — do apito inicial ao scout salvo.
 *
 * Os outros arquivos conferem peças. Este dirige o Match Center como um
 * treinador no celular, clicando nos botões de verdade, na ordem de um jogo
 * real: escolhe a partida, apita, marca lances, erra e desfaz, ajusta o
 * placar, pede tempo técnico, troca a goleira, vira o tempo e encerra.
 *
 * Existe porque um bug sério só apareceu assim. Trocar a goleira perto do
 * fim do 1º tempo e em seguida iniciar o 2º gravava DOIS segmentos: o da
 * que saiu, com dados, e o da que entrou, ainda zerado. O zerado virava um
 * scout fantasma — contava como partida disputada, sem nada dentro, e
 * puxava a média dela. Nenhum teste de peça pegaria: cada função, sozinha,
 * fazia o que prometia.
 */
const playwright = require('playwright');
const { abrirNavegador, abrirApp, navegar, assentar, semente, criarChecks } = require('./harness');

const CAMPOS_JOGO = ['dad', 'dae', 'dbd', 'dbe', 'dc', 'd1x1', 'int', 'sai', 'dpc', 'dmc'];

async function abrirJogo(browser) {
  const r = await abrirApp(browser, {
    semear: semente({ goleiras: 3, partidas: 6, scoutsPorPartida: 1 }),
    viewport: { width: 390, height: 844 }, reducedMotion: 'reduce',
  });
  // Um treinador no meio do jogo não lê diálogo: aceita e segue.
  r.perguntas = [];
  r.page.on('dialog', async (d) => { r.perguntas.push(d.message()); await d.accept(); });
  await navegar(r.page, 'matchcenter', 600);
  await assentar(r.page, 400);
  return r;
}

module.exports = async function () {
  const ok = criarChecks();
  const browser = await abrirNavegador(playwright);
  try {
    const { page, erros, perguntas } = await abrirJogo(browser);

    // ── Antes do apito ───────────────────────────────────────────────
    const setup = await page.evaluate(() => {
      const sp = document.getElementById('mc-partida');
      const sg = document.getElementById('mc-goleira');
      if (!sp || !sg) return { erro: 'selects não encontrados' };
      const p = DB.partidas[0], g = DB.goleiras[0];
      sp.value = p.id; sp.dispatchEvent(new Event('change', { bubbles: true }));
      sg.value = g.id; sg.dispatchEvent(new Event('change', { bubbles: true }));
      return { partida: p.adversario, advNaTela: document.getElementById('mc-adv-label')?.textContent };
    });
    ok('escolher a partida preenche o adversário na tela',
       !setup.erro && setup.advNaTela === setup.partida, JSON.stringify(setup));

    // ── Apito inicial: o relógio tem de andar sozinho ────────────────
    const rodando = await page.evaluate(() => { mcToggleTimer(); return mcRunning; });
    await page.waitForTimeout(2600);
    const relogio = await page.evaluate(() => mcSeconds);
    ok('o cronômetro começa a correr', rodando === true, String(rodando));
    ok('o cronômetro avança sozinho', relogio >= 2, relogio + 's');

    // ── 1º tempo: cliques nos botões, como na beira da quadra ────────
    const clicar = async (grid, n, vezes) => {
      for (let i = 0; i < vezes; i++) {
        await page.click('#' + grid + ' button:nth-child(' + n + ')');
        await page.waitForTimeout(55);
      }
    };
    await clicar('mc-def-grid', 1, 3);
    await clicar('mc-def-grid', 3, 2);
    await clicar('mc-dist-grid', 1, 4);
    await clicar('mc-dist-grid', 2, 1);
    await clicar('mc-out-grid', 1, 2);

    const t1 = await page.evaluate(() => ({ dad: mcData.dad, dc: mcData.dc, dpc: mcData.dpc,
      dpe: mcData.dpe, int: mcData.int, log: mcLog.length, nota: mcNotaAtual }));
    ok('cada clique conta exatamente uma vez',
       t1.dad === 3 && t1.dc === 2 && t1.dpc === 4 && t1.dpe === 1 && t1.int === 2, JSON.stringify(t1));
    ok('a linha do tempo registra os 12 lances', t1.log === 12, 'log=' + t1.log);
    ok('a nota ao vivo reage aos lances', t1.nota !== 7.0, 'nota=' + t1.nota);

    // Errar o botão com o jogo correndo é rotina.
    await page.evaluate(() => mcDesfazer());
    await page.waitForTimeout(120);
    const desf = await page.evaluate(() => ({ int: mcData.int, log: mcLog.length }));
    ok('desfazer tira o último lance, e só ele',
       desf.int === 1 && desf.log === 11, JSON.stringify(desf));

    // ── Gol sofrido e placar ─────────────────────────────────────────
    await page.evaluate(() => mcEvento('gda', 'Gol dentro da área', 'gol'));
    await page.waitForTimeout(120);
    const antes = await page.evaluate(() => mcPlacar.nos);
    await page.click('#page-matchcenter button[onclick*="mcAjustarPlacar(\'nos\',1)"]');
    await page.waitForTimeout(120);
    const placar = await page.evaluate(() => ({ nos: mcPlacar.nos, gda: mcData.gda,
      naTela: document.getElementById('mc-score-nos')?.textContent }));
    ok('gol sofrido entra no scout', placar.gda === 1, JSON.stringify(placar));
    ok('o botão do placar soma 1 e a tela acompanha',
       placar.nos === antes + 1 && placar.naTela === String(placar.nos), JSON.stringify(placar));

    const tt = await page.evaluate(() => { mcTempoTecnico(); return mcLog.length; });
    ok('tempo técnico fica registrado', tt > desf.log, 'log=' + tt);

    // ── Troca de goleira ─────────────────────────────────────────────
    const troca = await page.evaluate(() => {
      const g2 = DB.goleiras[1];
      mcTrocarGoleira();
      const sel = document.getElementById('mc-nova-goleira');
      if (!sel) return { erro: 'painel de troca não abriu' };
      sel.value = g2.id;
      mcConfirmarTroca();
      return { nova: document.getElementById('mc-goleira')?.value, esperada: g2.id,
               segmentos: mcGkSegmentos.length, zerou: mcData.dad };
    });
    ok('a troca guarda o segmento da que saiu',
       !troca.erro && troca.segmentos === 1, JSON.stringify(troca));
    ok('a troca muda a goleira em campo',
       !troca.erro && troca.nova === troca.esperada, JSON.stringify(troca));
    ok('os contadores zeram para a que entrou', troca.zerou === 0, JSON.stringify(troca));

    // ── 2º tempo ─────────────────────────────────────────────────────
    // O ponto exato do bug: trocar e logo virar o tempo. O segundo snapshot
    // sai zerado, e zerado não pode virar scout.
    const seg = await page.evaluate(() => {
      mcIniciarSegundoTempo();
      return { periodo: mcPeriodo, seg: mcSeconds, segmentos: mcGkSegmentos.length };
    });
    ok('vira para o 2º tempo e zera o relógio',
       seg.periodo === 2 && seg.seg === 0, JSON.stringify(seg));
    ok('virar o tempo logo após a troca NÃO cria segmento fantasma',
       seg.segmentos === 1, 'segmentos=' + seg.segmentos + ' (esperado 1)');

    await clicar('mc-def-grid', 2, 2);
    await clicar('mc-dist-grid', 3, 3);
    const t2 = await page.evaluate(() => ({ dae: mcData.dae, dmc: mcData.dmc }));
    ok('a goleira que entrou acumula os próprios lances',
       t2.dae === 2 && t2.dmc === 3, JSON.stringify(t2));

    // ── Apito final ──────────────────────────────────────────────────
    const antesScouts = await page.evaluate(() => DB.scouts.length);
    await page.evaluate(() => mcEncerrar());
    await page.waitForTimeout(700);
    const relatorio = await page.evaluate(() => {
      const m = document.getElementById('modal-mc-relatorio');
      return { visivel: !!m && getComputedStyle(m).display !== 'none',
               botao: !!document.querySelector('#modal-mc-relatorio [onclick="mcSalvarEFechar()"]') };
    });
    ok('o relatório pós-jogo aparece antes de salvar, com o botão de salvar',
       relatorio.visivel && relatorio.botao, JSON.stringify(relatorio));

    await page.evaluate(() => mcSalvarEFechar());
    await page.waitForTimeout(500);

    const fim = await page.evaluate(({ n, campos }) => {
      const novos = DB.scouts.slice(n);
      const pId = DB.partidas[0].id;
      return { novos: novos.length,
               ligados: novos.filter((x) => x.partidaId === pId).length,
               goleiras: new Set(novos.map((x) => x.goalkeeperId)).size,
               somaDef: novos.reduce((a, x) => a + (+x.dad || 0) + (+x.dae || 0) + (+x.dc || 0), 0),
               gols: novos.reduce((a, x) => a + (+x.gda || 0), 0),
               notas: novos.map((x) => x.nota),
               zerados: novos.filter((s) => campos.every((f) => !(+s[f]))).length };
    }, { n: antesScouts, campos: CAMPOS_JOGO });

    ok('o jogo vira 2 scouts, um por goleira', fim.novos === 2, JSON.stringify(fim));
    ok('NENHUM scout sai todo zerado', fim.zerados === 0, JSON.stringify(fim));
    ok('os dois ficam ligados à partida escolhida', fim.ligados === 2, JSON.stringify(fim));
    ok('são as duas goleiras que entraram em campo', fim.goleiras === 2, JSON.stringify(fim));
    ok('as defesas dos dois tempos foram somadas (5 + 2)', fim.somaDef === 7, JSON.stringify(fim));
    ok('o gol sofrido foi guardado', fim.gols === 1, JSON.stringify(fim));
    ok('cada scout sai com nota',
       fim.notas.every((n) => typeof n === 'number' && n > 0), JSON.stringify(fim.notas));

    // ── Onde o treinador vai procurar depois ─────────────────────────
    await navegar(page, 'scout', 450);
    const naLista = await page.evaluate(() =>
      [...document.querySelectorAll('#tbody-scouts tr')].filter((tr) => !tr.querySelector('td[colspan]')).length);
    ok('os scouts aparecem na página de Scout', naLista > 0, 'linhas=' + naLista);

    await navegar(page, 'dashboard', 450);
    const media = await page.evaluate(() =>
      (document.getElementById('stat-avg-perf')?.textContent || '').trim());
    ok('o painel recalcula a média depois do jogo',
       media && media !== '—' && media !== '0', 'média=' + media);

    ok('o app pediu confirmação antes de encerrar',
       perguntas.some((q) => /encerrar/i.test(q)), perguntas.length + ' diálogo(s)');
    ok('nenhum erro de JavaScript na partida inteira',
       erros.length === 0, erros.slice(0, 4).join(' | '));
    await page.close();

    // ── Encerrar sem ter marcado nada ────────────────────────────────
    const vazio = await abrirJogo(browser);
    const semNada = await vazio.page.evaluate(() => {
      document.getElementById('mc-partida').value = DB.partidas[0].id;
      document.getElementById('mc-partida').dispatchEvent(new Event('change', { bubbles: true }));
      document.getElementById('mc-goleira').value = DB.goleiras[0].id;
      const antes = DB.scouts.length;
      mcToggleTimer(); mcEncerrar();
      try { mcSalvarEFechar(); } catch (e) {}
      return { antes, depois: DB.scouts.length,
               avisos: [...document.querySelectorAll('#toasts .toast')].map((e) => e.textContent) };
    });
    ok('encerrar sem marcar nada não salva scout em branco',
       semNada.depois === semNada.antes, JSON.stringify(semNada));
    ok('…e avisa o treinador em vez de ficar calado',
       semNada.avisos.some((a) => /nenhum evento/i.test(a)), JSON.stringify(semNada.avisos));
    await vazio.page.close();

    // ── Goleira sai sem ter tido nenhum lance ────────────────────────
    const curta = await abrirJogo(browser);
    const soSegunda = await curta.page.evaluate(() => {
      const gA = DB.goleiras[0], gB = DB.goleiras[1];
      document.getElementById('mc-partida').value = DB.partidas[0].id;
      document.getElementById('mc-partida').dispatchEvent(new Event('change', { bubbles: true }));
      document.getElementById('mc-goleira').value = gA.id;
      const antes = DB.scouts.length;
      mcTrocarGoleira();
      document.getElementById('mc-nova-goleira').value = gB.id;
      mcConfirmarTroca();
      mcEvento('dad', 'Alta Dir.', 'def'); mcEvento('dc', 'Central', 'def');
      mcEncerrar(); mcSalvarEFechar();
      const novos = DB.scouts.slice(antes);
      return { n: novos.length, soB: novos.every((s) => s.goalkeeperId === gB.id) };
    });
    ok('goleira que não teve nenhum lance não ganha scout vazio',
       soSegunda.n === 1 && soSegunda.soB, JSON.stringify(soSegunda));
    await curta.page.close();
  } finally {
    await browser.close();
  }
  return ok;
};
