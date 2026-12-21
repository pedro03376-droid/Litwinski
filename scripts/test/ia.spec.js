/*
 * A nota da análise por IA — e a escala que a tela promete.
 *
 * O DEFEITO QUE ORIGINOU ESTE ARQUIVO: a tela mostrou "81/10" para o
 * técnico. O prompt do worker pedia "overallScore": number sem dizer a
 * escala, e o contexto enviado leva o IGD, que vai de 0 a 100. O modelo
 * copiou aquela escala e o app imprimiu o número cru ao lado de "/10".
 *
 * O conserto de raiz é o prompt, mas o app não pode depender dele: o
 * worker é publicado à mão e pode estar numa versão antiga a qualquer
 * momento. Então quem garante a escala é a tela, e é isso que estes
 * testes travam.
 *
 * A regra: 0–10 passa; 10–100 é claramente a escala do IGD e vira nota
 * sobre 10; qualquer outra coisa não é nota e vira "sem nota" — nunca
 * um número inventado ao lado de "/10".
 */
const playwright = require('playwright');
const { abrirNavegador, abrirApp, criarChecks, semente } = require('./harness');

module.exports = async function () {
  const ok = criarChecks();
  const browser = await abrirNavegador(playwright);
  try {
    const { page } = await abrirApp(browser, { semear: semente({ goleiras: 2, partidas: 8 }), reducedMotion: 'reduce' });

    // ── A conversão, caso a caso ─────────────────────────────────────
    const casos = await page.evaluate(() => ({
      oitentaUm: _iaNota(81),        // o caso real: escala do IGD
      cem: _iaNota(100),
      onze: _iaNota(11),
      dez: _iaNota(10),
      certo: _iaNota(8.1),
      zero: _iaNota(0),
      arredonda: _iaNota(7.26),
      acimaDeCem: _iaNota(810),
      negativo: _iaNota(-3),
      texto: _iaNota('oito'),
      nulo: _iaNota(null),
      indefinido: _iaNota(undefined),
      nan: _iaNota(NaN),
    }));
    ok('81 (escala do IGD) vira 8,1 — era o "81/10" da tela', casos.oitentaUm === 8.1, String(casos.oitentaUm));
    ok('100 vira 10', casos.cem === 10, String(casos.cem));
    ok('11 vira 1,1 — já está fora da escala de nota', casos.onze === 1.1, String(casos.onze));
    ok('10 continua 10 (limite da escala boa)', casos.dez === 10, String(casos.dez));
    ok('8.1 passa intacto', casos.certo === 8.1, String(casos.certo));
    ok('zero é nota, não ausência de nota', casos.zero === 0, String(casos.zero));
    ok('arredonda para uma casa', casos.arredonda === 7.3, String(casos.arredonda));
    ok('acima de 100 não é nota nenhuma', casos.acimaDeCem === null, String(casos.acimaDeCem));
    ok('negativo não é nota', casos.negativo === null, String(casos.negativo));
    ok('texto não vira número', casos.texto === null, String(casos.texto));
    ok('null, undefined e NaN não viram nota',
       casos.nulo === null && casos.indefinido === null && casos.nan === null, JSON.stringify(casos));

    // ── O que a tela escreve ─────────────────────────────────────────
    const html = await page.evaluate(() => ({
      real: _iaNotaHTML(81),
      bom: _iaNotaHTML(8.1),
      inteiro: _iaNotaHTML(7),
      invalido: _iaNotaHTML(810),
      ausente: _iaNotaHTML(null),
    }));
    ok('o caso real sai como 8,1/10 na tela, não 81/10',
       html.real.includes('8,1') && html.real.includes('/10') && !html.real.includes('81<'), html.real.slice(0, 120));
    ok('nota válida sai com vírgula decimal, como todo número do app',
       html.bom.includes('8,1') && !html.bom.includes('8.1'), html.bom.slice(0, 120));
    ok('nota inteira ainda mostra a casa decimal (7,0)',
       html.inteiro.includes('7,0'), html.inteiro.slice(0, 120));
    ok('nota impossível vira "sem nota", não um número ao lado de /10',
       /sem nota/.test(html.invalido) && !html.invalido.includes('/10'), html.invalido.slice(0, 140));
    ok('sem nota nenhuma, a tela diz isso em vez de mostrar 0',
       /sem nota/.test(html.ausente) && !html.ausente.includes('0<'), html.ausente.slice(0, 140));

    // ── Na tela de verdade, com a resposta que a IA devolveu ─────────
    // Monta a análise inteira pelo caminho real de renderização, com o
    // mesmo overallScore=81 que chegou da Gemini.
    const naTela = await page.evaluate(() => {
      const el = document.getElementById('perfil-ia-body');
      if (!el) return { erro: 'sem container' };
      _aiRenderResult({
        overallScore: 81,
        strengths: ['Taxa de defesa elevada'],
        attentionPoints: ['Chutes de fora da área'],
        evolutionNotes: ['IGD em 81'],
        trainingSuggestions: ['Defesas a chutes de fora'],
      }, el, 'Nota geral da IA', {});
      return { texto: el.innerText };
    });
    ok('no caminho real de renderização, "81/10" não aparece',
       !naTela.erro && naTela.texto.indexOf('81/10') < 0, naTela.erro || naTela.texto.slice(0, 160));
    ok('…e no lugar dele aparece 8,1',
       !naTela.erro && naTela.texto.indexOf('8,1') >= 0, naTela.erro || naTela.texto.slice(0, 160));

    /* ── Controle negativo ──────────────────────────────────────────
       Se _iaNota devolvesse o número cru, os checks acima teriam de
       cair. Este confirma que a regra está sendo de fato aplicada, e
       que o teste não passa por acaso. */
    const semRegra = await page.evaluate(() => {
      const original = window._iaNota;
      window._iaNota = (v) => Number(v);        // volta ao comportamento antigo
      const r = _iaNotaHTML(81);
      window._iaNota = original;
      return r;
    });
    ok('fecho: sem a regra de escala, a tela voltaria a escrever 81/10',
       semRegra.includes('81') && semRegra.includes('/10'), semRegra.slice(0, 120));

    const erros = await page.evaluate(() => (window.__erros || []).length);
    ok('nenhum erro de JavaScript', erros === 0, 'erros=' + erros);
    await page.close();
  } finally {
    await browser.close();
  }
  return ok;
};
