/*
 * Pênaltis — preparação da disputa, dos dois lados.
 *
 * Esta aba é a única do app que guarda POSIÇÃO de verdade: o técnico toca
 * no gol e fica a coordenada exata, não uma zona aproximada. Três coisas
 * foram arrumadas aqui, e cada uma tem a sua verificação:
 *
 *  1. O gol de marcar era pequeno demais para o dedo na beira da quadra.
 *  2. A ficha falava "meia altura esquerda" e o treino falava "alta
 *     esquerda", sobre o mesmo gol — o técnico convertia de cabeça.
 *  3. A aba só olhava para fora: não dizia nada sobre a própria goleira.
 */
const playwright = require('playwright');
const { abrirNavegador, abrirApp, navegar, assentar, criarChecks, semente } = require('./harness');

module.exports = async function () {
  const ok = criarChecks();
  const browser = await abrirNavegador(playwright);
  try {
    const { page, erros } = await abrirApp(browser, {
      semear: semente({ goleiras: 2, partidas: 4 }),
      viewport: { width: 390, height: 844 }, reducedMotion: 'reduce',
    });
    await navegar(page, 'penaltis', 600);
    await assentar(page, 350);

    // ── 1. O gol de marcar cabe no dedo ──────────────────────────────
    const alvo = await page.evaluate(() => {
      const svgs = [...document.querySelectorAll('#penaltis-content svg')];
      const tocavel = svgs.find(s => s.getAttribute('onclick'));
      if (!tocavel) return { erro: 'nenhum gol tocável' };
      const r = tocavel.getBoundingClientRect();
      const soLeitura = svgs.find(s => !s.getAttribute('onclick'));
      return { largura: Math.round(r.width), altura: Math.round(r.height),
               leitura: soLeitura ? Math.round(soLeitura.getBoundingClientRect().width) : null };
    });
    ok('existe um gol tocável para marcar a cobrança', !alvo.erro, JSON.stringify(alvo));
    // Num celular estreito o gol não tem como crescer: 3:2 em 390px de
    // tela já bate no limite. O que dá para garantir é que ele NÃO esteja
    // sendo cortado por um teto artificial — num tablet, que é o aparelho
    // que costuma ir para a beira da quadra, ele precisa usar o espaço.
    ok('num celular o gol usa toda a largura disponível',
       alvo.largura >= 280, JSON.stringify(alvo));

    // Num tablet, que e o aparelho que vai para a beira da quadra, o gol
    // de MARCAR tem de crescer — ali a coordenada fina fica alcancavel.
    const noTablet = await page.evaluate(() => {
      const antes = innerWidth;
      return { antes };
    });
    await page.setViewportSize({ width: 820, height: 1180 });
    await assentar(page, 350);
    const grande = await page.evaluate(() => {
      renderPenaltis();
      const svgs = [...document.querySelectorAll('#penaltis-content svg')];
      const toc = svgs.find(s => s.getAttribute('onclick'));
      const ler = svgs.find(s => !s.getAttribute('onclick'));
      return { tocavel: toc ? Math.round(toc.getBoundingClientRect().width) : 0,
               leitura: ler ? Math.round(ler.getBoundingClientRect().width) : 0,
               sextoH: toc ? Math.round(toc.getBoundingClientRect().height / 6) : 0 };
    });
    ok('no tablet o gol de marcar cresce alem dos 300px antigos',
       grande.tocavel > 400, JSON.stringify(grande));
    ok('…e ali um sexto do gol ja comporta o dedo',
       grande.sextoH >= 44, JSON.stringify(grande));
    await page.setViewportSize({ width: 390, height: 844 });
    await assentar(page, 300);

    // Marcar e poder CONFERIR antes de salvar vale mais que mirar certo de
    // primeira: o tecnico ve o nome da zona e toca de novo se errou.
    const confere = await page.evaluate(() => {
      penTab('batedores');
      _penPend = { gx: 0.15, gy: 0.20 };
      renderPenaltis();
      const t1 = document.getElementById('penaltis-content').innerText;
      _penPend = { gx: 0.85, gy: 0.85 };
      renderPenaltis();
      const t2 = document.getElementById('penaltis-content').innerText;
      _penPend = { gx: null, gy: null };
      return { primeira: /alta esquerda/i.test(t1), corrigida: /baixa direita/i.test(t2) };
    });
    ok('ao marcar, a tela diz em que zona caiu', confere.primeira, JSON.stringify(confere));
    ok('…e tocar de novo corrige a marca', confere.corrigida, JSON.stringify(confere));

    // ── 2. A mesma língua do heatmap e do treino ─────────────────────
    const vocab = await page.evaluate(() => {
      const casos = [
        { gx: 0.15, gy: 0.20, esperado: 'ae' },   // alto, esquerda
        { gx: 0.85, gy: 0.20, esperado: 'ad' },   // alto, direita
        { gx: 0.15, gy: 0.85, esperado: 'be' },   // rasteiro, esquerda
        { gx: 0.85, gy: 0.85, esperado: 'bd' },   // rasteiro, direita
        { gx: 0.50, gy: 0.20, esperado: 'c'  },   // alto, mas no miolo
        { gx: 0.15, gy: 0.50, esperado: 'c'  },   // meia altura
      ];
      return casos.map(c => ({ ...c, obtido: _penZona5(c.gx, c.gy) }));
    });
    const errados = vocab.filter(v => v.obtido !== v.esperado);
    ok('a coordenada vira a MESMA zona que o heatmap usa',
       errados.length === 0, JSON.stringify(errados));

    const nomes = await page.evaluate(() => Object.keys(_PEN_Z5_ROT).sort().join(','));
    ok('as cinco zonas têm os mesmos nomes do resto do app',
       nomes === 'ad,ae,bd,be,c', nomes);

    // O detalhe fino não pode ter sido jogado fora para caber nas 5 zonas.
    const fino = await page.evaluate(() => ({
      col: _penCol(0.15), row: _penRow(0.5),
      temCoordenada: typeof _penGoalTap === 'function',
    }));
    ok('a medição fina (coordenada + 3×3) continua existindo',
       fino.col === 'esq' && fino.row === 'meio' && fino.temCoordenada, JSON.stringify(fino));

    // ── 3. A nossa goleira ───────────────────────────────────────────
    const temAba = await page.evaluate(() =>
      [...document.querySelectorAll('#penaltis-content button')].some(b => /nossa goleira/i.test(b.textContent)));
    ok('existe a aba da nossa goleira', temAba);

    const registro = await page.evaluate(() => {
      penTab('nossa');
      const gk = DB.goleiras[0];
      const antes = DB.penaltis.filter(p => p.type === 'nossa').length;
      // Quatro cobranças: duas defendidas, duas viram gol no alto à direita.
      const lances = [
        { gx: .82, gy: .18, lado: 'dir', res: 'gol' },
        { gx: .86, gy: .22, lado: 'esq', res: 'gol' },
        { gx: .18, gy: .80, lado: 'esq', res: 'defendeu' },
        { gx: .20, gy: .78, lado: 'esq', res: 'defendeu' },
        { gx: .50, gy: .05, lado: 'dir', res: 'fora' },
      ];
      lances.forEach(l => {
        _penPend = { gx: l.gx, gy: l.gy };
        _penNossaLado = l.lado; _penNossaResult = l.res;
        document.getElementById('pen-nossa-gk').value = gk.id;
        penAddNossa();
      });
      const meus = DB.penaltis.filter(p => p.type === 'nossa');
      const txt = document.getElementById('penaltis-content').innerText;
      return { antes, depois: meus.length,
               guardouCoord: meus.every(p => p.gx != null && p.gy != null),
               guardouLado: meus.every(p => !!p.lado),
               texto: txt };
    });
    ok('a cobrança sofrida é registrada', registro.depois === registro.antes + 5,
       JSON.stringify({ antes: registro.antes, depois: registro.depois }));
    ok('guarda a coordenada do chute e o lado em que ela caiu',
       registro.guardouCoord && registro.guardouLado, JSON.stringify(registro));

    // Aproveitamento: 2 defesas em 4 finalizações = 50%. O chute para fora
    // NÃO entra na conta — não foi mérito dela.
    ok('o aproveitamento ignora chute para fora (2 de 4 = 50%)',
       /50%/.test(registro.texto), registro.texto.match(/\d+%/g)?.join(' ') || '—');
    ok('…e o chute para fora aparece à parte, não somem dele',
       /fora\/trave/i.test(registro.texto));

    ok('aponta o canto por onde ela é vencida, com o nome do treino',
       /alta direita/i.test(registro.texto),
       (registro.texto.match(/entram mais em[^.]*/i) || ['—'])[0]);

    // ── Mais uma cobranca da MESMA jogadora ──────────────────────────
    // A leitura de uma batedora so fica confiavel com repeticao. Se
    // registrar a segunda cobranca custa redigitar equipe, numero, pe e
    // pais, o tecnico para de registrar — e a aba perde o sentido.
    const repetir = await page.evaluate(() => {
      penTab('batedores');
      const pen = DB.penaltis;
      pen.push({ id: uid(), type: 'batedor', equipe: 'Palmeiras', jogador: 'Carla Souza',
                 numero: '10', pe: 'E', pais: 'Brasil', gx: .2, gy: .8,
                 resultado: 'gol', obs: 'bate forte', ts: Date.now() });
      DB.savePenaltis(pen);
      renderPenaltis();
      const temBotao = [...document.querySelectorAll('#penaltis-content button')]
        .some(b => /Nova cobran[çc]a de Carla/i.test(b.textContent));

      penNovaCobranca('Palmeiras', 'Carla Souza');
      const campo = id => (document.getElementById(id) || {}).value;
      return { temBotao,
               equipe: campo('pen-bat-equipe'), jogador: campo('pen-bat-jogador'),
               numero: campo('pen-bat-num'), pe: campo('pen-bat-pe'), pais: campo('pen-bat-pais'),
               // o que MUDA entre uma cobranca e outra tem de vir limpo
               obs: campo('pen-bat-obs'), colocacao: _penPend.gx };
    });
    ok('cada jogadora registrada ganha o botao de nova cobranca',
       repetir.temBotao, JSON.stringify(repetir));
    ok('o formulario volta com os dados DELA preenchidos',
       repetir.equipe === 'Palmeiras' && repetir.jogador === 'Carla Souza' &&
       repetir.numero === '10' && repetir.pe === 'E' && repetir.pais === 'Brasil',
       JSON.stringify(repetir));
    ok('…e com a colocacao e a observacao em branco, que e o que muda',
       repetir.colocacao === null && repetir.obs === '', JSON.stringify(repetir));

    // A segunda cobranca tem de entrar na MESMA jogadora, nao criar outra.
    const somou = await page.evaluate(() => {
      _penPend = { gx: .85, gy: .2 };
      _penBatResult = 'defendido';
      penAddBatedor();
      const dela = DB.penaltis.filter(p => p.type === 'batedor' &&
        p.equipe === 'Palmeiras' && p.jogador === 'Carla Souza');
      const nomes = new Set(DB.penaltis.filter(p => p.type === 'batedor').map(p => p.jogador));
      return { cobrancas: dela.length, jogadorasDistintas: nomes.size,
               zonas: dela.map(p => _penZona5(p.gx, p.gy)) };
    });
    ok('a nova cobranca soma na mesma jogadora, sem duplicar o cartao',
       somou.cobrancas === 2, JSON.stringify(somou));
    ok('e as duas colocacoes diferentes ficam guardadas',
       somou.zonas.length === 2 && somou.zonas[0] !== somou.zonas[1], JSON.stringify(somou));

    ok('nenhum erro de JavaScript na aba de pênaltis',
       erros.length === 0, erros.slice(0, 3).join(' | '));
  } finally {
    await browser.close();
  }
  return ok;
};
