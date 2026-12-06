/*
 * Heatmap — dois mapas, e nenhum número inventado.
 *
 * O mapa antigo desenhava dado de GOL como se fosse quadra (alto/médio/
 * rasteiro são alturas da baliza, não lugares do piso) e, pior, estimava a
 * posição dos gols multiplicando "gols dentro da área" por 0,4 e 0,5 para
 * espalhar pelas células. Aquelas posições nunca foram medidas.
 *
 * Agora: a baliza mostra ONDE entrou, a quadra mostra DE ONDE saiu, e onde
 * não há medição aparece "não medido" — nunca zero disfarçado de medição.
 */
const playwright = require('playwright');
const { abrirNavegador, abrirApp, navegar, assentar, criarChecks, semente } = require('./harness');

// Marca um gol pelo caminho real: toque na origem, toque na zona.
async function marcarGol(page, origem, zona) {
  await page.evaluate(({ o, z }) => { mcGolOrigem(o); mcZonaGol(z); }, { o: origem, z: zona });
  await page.waitForTimeout(70);
}

module.exports = async function () {
  const ok = criarChecks();
  const browser = await abrirNavegador(playwright);
  try {
    const { page, erros } = await abrirApp(browser, {
      semear: semente({ goleiras: 2, partidas: 4, scoutsPorPartida: 0 }),
      viewport: { width: 390, height: 844 }, reducedMotion: 'reduce',
    });
    page.on('dialog', (d) => d.accept());

    await navegar(page, 'matchcenter', 500);
    await assentar(page, 350);

    // ── Captura: origem + zona, em dois toques ───────────────────────
    const prep = await page.evaluate(() => {
      document.getElementById('mc-partida').value = DB.partidas[0].id;
      document.getElementById('mc-partida').dispatchEvent(new Event('change', { bubbles: true }));
      document.getElementById('mc-goleira').value = DB.goleiras[0].id;
      return true;
    });
    ok('Match Center pronto para o jogo', prep);

    await marcarGol(page, 'golon', 'gzae');   // longa, alta esquerda
    await marcarGol(page, 'gomed', 'gzc');    // média, central
    await marcarGol(page, 'gocur', 'gzbd');   // curta, baixa direita
    await marcarGol(page, 'go1x1', null);     // 1x1, não viu a zona

    const dados = await page.evaluate(() => ({
      golon: mcData.golon, gomed: mcData.gomed, gocur: mcData.gocur, go1x1: mcData.go1x1,
      gzae: mcData.gzae, gzc: mcData.gzc, gzbd: mcData.gzbd,
      gda: mcData.gda, gfa: mcData.gfa,
    }));
    ok('cada origem foi contada uma vez',
       dados.golon === 1 && dados.gomed === 1 && dados.gocur === 1 && dados.go1x1 === 1,
       JSON.stringify(dados));
    ok('cada zona informada foi contada uma vez',
       dados.gzae === 1 && dados.gzc === 1 && dados.gzbd === 1, JSON.stringify(dados));
    // Esta é a verificação que protege 35 lugares do app: o total de gols
    // continua saindo dos contadores antigos. 1x1 e curta somam em gda;
    // média e longa somam em gfa.
    ok('o total de gols dos contadores antigos nao mudou de regra',
       dados.gda === 2 && dados.gfa === 2, JSON.stringify(dados));
    ok('"não vi" registra o gol mesmo sem zona',
       dados.go1x1 === 1 && (dados.gzae + dados.gzc + dados.gzbd) === 3, JSON.stringify(dados));

    // ── Desfazer tem de levar o detalhe junto ────────────────────────
    const desf = await page.evaluate(() => {
      mcDesfazer();
      return { gocur: mcData.gocur, gzbd: mcData.gzbd, gda: mcData.gda, go1x1: mcData.go1x1 };
    });
    // O último lance completo foi o 1x1 (sem zona); desfazer tira origem e gol.
    ok('desfazer remove o gol e a origem juntos',
       desf.go1x1 === 0 && desf.gda === 1, JSON.stringify(desf));

    // Refaz o 1x1 e desfaz um gol COM zona, para o par origem+zona.
    await marcarGol(page, 'go1x1', null);
    await marcarGol(page, 'gocur', 'gzbe');
    const desf2 = await page.evaluate(() => {
      const antes = { gocur: mcData.gocur, gzbe: mcData.gzbe, gda: mcData.gda };
      mcDesfazer();
      return { antes, depois: { gocur: mcData.gocur, gzbe: mcData.gzbe, gda: mcData.gda } };
    });
    ok('desfazer um gol com zona remove gol, origem E zona',
       desf2.depois.gocur === desf2.antes.gocur - 1 &&
       desf2.depois.gzbe === desf2.antes.gzbe - 1 &&
       desf2.depois.gda  === desf2.antes.gda  - 1, JSON.stringify(desf2));

    // ── Encerra e vai ver os mapas ───────────────────────────────────
    await page.evaluate(() => { mcEncerrar(); mcSalvarEFechar(); });
    await page.waitForTimeout(500);
    await navegar(page, 'heatmap', 600);
    await assentar(page, 500);

    const mapas = await page.evaluate(() => ({
      gol: !!document.getElementById('mapa-gol')?.innerHTML.trim().length,
      quadra: !!document.getElementById('mapa-quadra')?.innerHTML.trim().length,
      quadraAntiga: !!document.getElementById('court-gols'),
      camadas: document.querySelectorAll('#page-heatmap .hm-camada-btn').length,
    }));
    ok('o mapa da baliza é desenhado', mapas.gol, JSON.stringify(mapas));
    ok('o mapa da quadra é desenhado', mapas.quadra, JSON.stringify(mapas));
    ok('a quadra que mostrava gols estimados saiu da tela',
       !mapas.quadraAntiga, JSON.stringify(mapas));
    ok('existem as 4 camadas', mapas.camadas === 4, 'camadas=' + mapas.camadas);

    // Os gols precisam aparecer no mapa da baliza, nas zonas certas.
    const textoGol = await page.evaluate(() => document.getElementById('mapa-gol').innerText);
    ok('o mapa da baliza fala em alta/central/baixa, não em quadra',
       /Alta esq|Central|Baixa dir/i.test(textoGol), textoGol.slice(0, 80).replace(/\n/g, ' '));

    // Mapa da quadra: faixas de distância, e "não medido" onde não há dado.
    const quadraGols = await page.evaluate(() => {
      hmSetCamada('gols');
      return document.getElementById('mapa-quadra').innerText;
    });
    ok('o mapa da quadra lista as quatro faixas de distância',
       /Longa dist/i.test(quadraGols) && /Média dist/i.test(quadraGols) &&
       /Curta dist/i.test(quadraGols) && /1x1/.test(quadraGols),
       quadraGols.slice(0, 100).replace(/\n/g, ' '));

    const quadraDef = await page.evaluate(() => {
      hmSetCamada('defesas');
      return document.getElementById('mapa-quadra').innerText;
    });
    // Esta é a verificação de honestidade: sem origem registrada para as
    // defesas, o mapa precisa DIZER isso, não desenhar zero.
    ok('defesas sem origem aparecem como "não medido", não como zero',
       /não medido/i.test(quadraDef), quadraDef.slice(0, 120).replace(/\n/g, ' '));

    const aprov = await page.evaluate(() => {
      hmSetCamada('aproveitamento');
      return document.getElementById('mapa-gol').innerText;
    });
    ok('a camada de aproveitamento mostra percentual', /%/.test(aprov),
       aprov.slice(0, 80).replace(/\n/g, ' '));

    // ── O botao flutuante nao pode atrapalhar nem sumir de vez ───────
    await navegar(page, 'matchcenter', 400);
    const fab = await page.evaluate(() => {
      const ver = () => { const f = document.getElementById('fab-btn');
                          return !!f && getComputedStyle(f).display !== 'none'; };
      const antes = ver();
      mcGolOrigem('gomed');
      const comPergunta = ver();
      mcZonaGol('gzc');
      const depois = ver();
      // E se sair da pagina com a pergunta aberta?
      mcGolOrigem('golon');
      navigate('dashboard');
      const aoSair = ver();
      return { antes, comPergunta, depois, aoSair };
    });
    ok('o botao flutuante some enquanto a pergunta esta na tela',
       fab.antes && !fab.comPergunta, JSON.stringify(fab));
    ok('…e volta depois de responder', fab.depois, JSON.stringify(fab));
    ok('…e volta tambem se o tecnico sair sem responder', fab.aoSair, JSON.stringify(fab));

    // ── Mapa ao vivo do Match Center: so o que foi medido ────────────
    // Ele tinha a mesma doenca do heatmap antigo: espalhava os gols de fora
    // da area em 30/40/30 e os de dentro em 25% por celula. E repetia as
    // defesas centrais em duas celulas, dobrando-as aos olhos.
    const vivo = await page.evaluate(() => {
      MC_FIELDS.forEach(f => mcData[f] = 0);
      mcData.gfa = 10; mcData.gda = 8;          // gols SEM zona informada
      mcSetMapMode('gol');
      const semZona = [...document.querySelectorAll('#mc-event-map .mc-field-cell')]
        .map(c => +(c.innerText.trim() || 0));
      mcData.gzae = 3; mcData.gzc = 2;          // agora com zona de verdade
      mcSetMapMode('gol');
      const comZona = [...document.querySelectorAll('#mc-event-map .mc-field-cell')]
        .map(c => +(c.innerText.trim() || 0));
      MC_FIELDS.forEach(f => mcData[f] = 0);
      mcData.dc = 4;
      mcSetMapMode('def');
      const def = [...document.querySelectorAll('#mc-event-map .mc-field-cell')]
        .map(c => +(c.innerText.trim() || 0));
      return { semZona, comZona, def };
    });
    ok('18 gols sem zona informada nao viram posicao nenhuma no mapa ao vivo',
       vivo.semZona.reduce((a, b) => a + b, 0) === 0, JSON.stringify(vivo.semZona));
    ok('com zona informada, o mapa ao vivo mostra exatamente o que foi marcado',
       vivo.comZona.reduce((a, b) => a + b, 0) === 5, JSON.stringify(vivo.comZona));
    ok('4 defesas centrais aparecem uma vez so, nao duas',
       vivo.def.reduce((a, b) => a + b, 0) === 4, JSON.stringify(vivo.def));

    ok('nenhum erro de JavaScript no heatmap', erros.length === 0, erros.slice(0, 3).join(' | '));
  } finally {
    await browser.close();
  }
  return ok;
};
