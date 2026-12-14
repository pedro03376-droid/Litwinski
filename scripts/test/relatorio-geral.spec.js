/*
 * Relatório Geral — a ficha de cada goleira.
 *
 * Ele era uma tabela de cinco colunas e um resumo de três linhas: dizia
 * quem é boa, não dizia nada sobre ninguém. Agora cada goleira tem uma
 * ficha própria, com defesas por tipo, gols por origem e zona, bola nos
 * pés, nota, treino, lesões e PID.
 *
 * Mais dado é mais chance de inventar dado. As duas regras que estes
 * testes travam são as mesmas do relatório de temporada:
 *
 *   1. percentual e média NUNCA aparecem sem o denominador ao lado;
 *   2. falta de registro não vira zero — o relatório diz que falta, e
 *      lista a lacuna em vez de imprimir um 0% que parece medida.
 *
 * O teste lê o TEXTO que entrou no PDF (interceptando as chamadas do
 * jsPDF), não só verifica se a função terminou sem erro: um relatório
 * pode gerar perfeitamente e ainda assim estar mentindo na página 3.
 */
const playwright = require('playwright');
const { abrirNavegador, abrirApp, criarChecks, semente } = require('./harness');

/* Captura tudo que o relatório escreve: texto solto (doc.text) e células
   de tabela (autoTable). É o conteúdo do PDF, não a tela.

   Detalhe que custou uma depuração: nesta build do jsPDF os métodos são
   propriedades PRÓPRIAS de cada documento, não ficam no prototype. Quem
   tentar espionar por jsPDF.prototype.text não captura nada — e o teste
   passa achando que leu o PDF inteiro. Por isso o espião embrulha o
   CONSTRUTOR e instrumenta cada documento criado.                     */
const ESPIAO = `
  window.__pdf = { texto: [], paginas: 1, salvou: null };
  (function () {
    if (window.__pdfEspiao) return;
    const Orig = window.jspdf && window.jspdf.jsPDF;
    if (!Orig) return;
    window.__pdfEspiao = true;

    function instrumentar(d) {
      const txt = d.text;
      d.text = function (t) {
        const s = Array.isArray(t) ? t.join(' ') : String(t == null ? '' : t);
        window.__pdf.texto.push(s);
        return txt.apply(this, arguments);
      };
      const addPage = d.addPage;
      d.addPage = function () { window.__pdf.paginas++; return addPage.apply(this, arguments); };
      d.save = function (nome) { window.__pdf.salvou = nome; return undefined; };
      const at = d.autoTable;
      if (at) {
        d.autoTable = function (opts) {
          const varre = (linhas) => (linhas || []).forEach((l) => (l || []).forEach((c) => {
            const v = (c && c.content != null) ? c.content : c;
            if (v != null && v !== '') window.__pdf.texto.push(String(v));
          }));
          varre(opts && opts.head); varre(opts && opts.body);
          return at.apply(this, arguments);
        };
      }
      return d;
    }

    function Espiao() {
      const d = new (Function.prototype.bind.apply(Orig, [null].concat([].slice.call(arguments))))();
      return instrumentar(d);
    }
    Espiao.prototype = Orig.prototype;
    Object.keys(Orig).forEach((k) => { try { Espiao[k] = Orig[k]; } catch (e) {} });
    window.jspdf.jsPDF = Espiao;
  })();
`;

async function gerar(page) {
  await page.evaluate(ESPIAO);
  await page.evaluate(() => { window.__pdf.texto = []; window.__pdf.paginas = 1; pdfGeral(); });
  await page.waitForTimeout(600);
  return page.evaluate(() => window.__pdf);
}

module.exports = async function () {
  const ok = criarChecks();
  const browser = await abrirNavegador(playwright);
  try {
    // ── Elenco com dados ─────────────────────────────────────────────
    {
      const { page } = await abrirApp(browser, { semear: semente({ goleiras: 3, partidas: 10 }), reducedMotion: 'reduce' });
      const nomes = await page.evaluate(() => DB.goleiras.map(g => g.nome));
      const pdf = await gerar(page);
      const txt = pdf.texto.join('\n');

      ok('o relatório é gerado e salvo', !!pdf.salvou, String(pdf.salvou));
      ok('cada goleira ganha a própria página',
         pdf.paginas >= nomes.length, 'páginas=' + pdf.paginas + ' goleiras=' + nomes.length);
      ok('o nome de cada goleira aparece no relatório',
         nomes.every(n => txt.includes(n)), nomes.join(' | '));

      // Os blocos da ficha. Os títulos de seção saem em caixa alta no PDF
      // (rotulo() faz toUpperCase), então a comparação ignora caixa.
      const TXT = txt.toUpperCase();
      const tem = (s) => TXT.includes(s.toUpperCase());
      const blocos = ['Defesas — por tipo', 'Gols sofridos', 'Com a bola', 'Elenco — Performance'];
      ok('a ficha traz os blocos de defesa, gol e bola',
         blocos.every(tem), blocos.filter(b => !tem(b)).join(' | ') || 'todos');
      ok('…com as defesas separadas por tipo, não só o total',
         ['Alta direita', 'Baixa esquerda', 'Central', '1×1', 'Esquadro'].every(t => txt.includes(t)),
         'tipos de defesa');
      ok('…e os gols separados por como vieram',
         ['Dentro da área', 'Fora da área', 'Pênalti', 'Falta'].every(t => txt.includes(t)),
         'tipos de gol');
      ok('a tabela do elenco ganhou jogos, defesas e gols',
         ['Jogos', 'Defesas', 'Gols', '% def.'].every(c => txt.includes(c)), 'colunas');

      /* ── REGRA 1: nenhum percentual órfão ───────────────────────────
         Procura NÚMERO seguido de % (um rótulo como "% de defesa" não é
         uma medida, é um cabeçalho) e exige o denominador por perto.

         "Por perto" e não "na mesma linha" porque o PDF é desenhado em
         pedaços: no bloco de indicadores o valor "72%" sai numa chamada
         e o "18 de 25 finalizações" na seguinte. Uma janela de duas
         linhas cobre isso sem deixar passar um percentual solto numa
         tabela, onde o denominador estaria na mesma célula.             */
      const temDenominador = (s) => /\(.*\bde\b.*\)/.test(s) || /\d+\s*(de|\/)\s*\d+/.test(s);
      const órfãos = pdf.texto.filter((l, i) => {
        if (!/\d\s*%/.test(l)) return false;
        // Célula solta de tabela ("23%"): a coluna com o número absoluto
        // está na mesma linha da tabela, e os dois testes logo abaixo
        // garantem que essa coluna existe. Aqui interessa o percentual
        // que aparece em texto corrido ou como indicador grande.
        if (/^\s*\d+\s*%\s*$/.test(l)) return false;
        const janela = pdf.texto.slice(Math.max(0, i - 2), i + 3).join(' ');
        return !temDenominador(janela);
      });
      ok('percentual em texto ou indicador sempre vem com o denominador',
         órfãos.length === 0, órfãos.slice(0, 4).join(' | '));

      // E o percentual de tabela, que é uma célula sozinha, só se lê se a
      // coluna do número absoluto estiver ao lado. Estes dois checam que
      // ela está — é o que impede "% def." virar um número sem origem.
      ok('a coluna "% def." do elenco vem acompanhada de Defesas e Gols',
         tem('% def.') && tem('Defesas') && tem('Gols'), 'colunas de origem ausentes');
      ok('a composição das defesas vem acompanhada do número de cada tipo',
         tem('Do total de defesas') && tem('Nº'), 'coluna Nº ausente');

      ok('a nota média vem com o número de jogos',
         /de \d+ jogo\(s\)/.test(txt), 'média sem amostra');
      ok('a legenda avisa que traço é sem registro, não zero',
         /Traço significa sem registro, não zero/.test(txt), 'legenda ausente');
      await page.close();
    }

    // ── REGRA 2: elenco sem nenhum registro ──────────────────────────
    // O caso difícil: goleira cadastrada e nada medido. O relatório tem
    // de dizer isso, e não imprimir uma ficha de zeros.
    {
      const { page } = await abrirApp(browser, { semear: semente({ goleiras: 2, partidas: 0 }), reducedMotion: 'reduce' });
      await page.evaluate(() => {
        DB.saveScouts([]);
        DB.save('tp_sessions', []);
      });
      const pdf = await gerar(page);
      const txt = pdf.texto.join('\n');

      ok('sem scout, o relatório ainda sai', !!pdf.salvou, String(pdf.salvou));
      ok('…e diz que não há scout, em vez de montar ficha de zeros',
         /Sem scout registrado/.test(txt), 'não avisou');
      ok('…lista o que falta registrar',
         /O QUE FALTA REGISTRAR/i.test(txt) && /nenhum scout registrado/i.test(txt), 'sem lacunas');
      ok('…e NÃO inventa 0% de defesa',
         !/\b0%/.test(txt), (txt.match(/.{0,30}0%.{0,20}/) || [''])[0]);
      await page.close();
    }

    // ── Gols sem zona/origem marcadas ────────────────────────────────
    // Marcar a zona é opcional no Match Center. O relatório não pode
    // somar "não marcado" como se fosse uma zona.
    {
      const { page } = await abrirApp(browser, { semear: semente({ goleiras: 1, partidas: 4 }), reducedMotion: 'reduce' });
      await page.evaluate(() => {
        const s = DB.scouts.map(x => Object.assign({}, x, {
          gda: 3, gfa: 1, gpe: 0, gfl: 0,
          gzae: 0, gzad: 0, gzc: 0, gzbe: 0, gzbd: 0,
          go1x1: 0, gocur: 0, gomed: 0, golon: 0,
        }));
        DB.saveScouts(s);
      });
      const pdf = await gerar(page);
      const txt = pdf.texto.join('\n');
      ok('gol sem zona marcada: o relatório diz que não há mapa, não desenha um vazio',
         /Nenhum destes \d+ gols teve zona ou origem marcada/.test(txt), 'não avisou');
      await page.close();
    }

    /* ── Glifos que a fonte do PDF não desenha ──────────────────────
       A fonte padrão do jsPDF (Helvetica/WinAnsi) não tem seta. Escrever
       "7,1 → 6,0" imprime "7,1 !' 6,0" no papel. Só vi isso abrindo o
       PDF; nenhum teste de "gerou sem erro" pegaria.

       A primeira correção foi longe demais e apagou TODO travessão,
       inclusive o "—" que marca "sem registro" numa célula — a célula
       ficava vazia, que é outra coisa. Por isso aqui estão os dois
       lados: o que não pode entrar e o que não pode sumir.           */
    {
      const { page } = await abrirApp(browser, { semear: semente({ goleiras: 2, partidas: 6 }), reducedMotion: 'reduce' });
      const r = await page.evaluate(() => ({
        seta: _pdfTexto('7,1 → 6,0'),
        travessao: _pdfTexto('Defesas — por tipo'),
        traco: _pdfTexto('—'),
        acento: _pdfTexto('Pênaltis, saídas e posicionamento àéíóú ç'),
        vezes: _pdfTexto('Defesa 1×1'),
        emoji: _pdfTexto('Gols ⚽ sofridos'),
        reticencia: _pdfTexto('Carregando…'),
      }));
      ok('a seta vira texto que a fonte desenha', r.seta === '7,1 -> 6,0', r.seta);
      ok('o travessão SOBREVIVE (é separador de título)',
         r.travessao === 'Defesas — por tipo', r.travessao);
      ok('o traço de "sem registro" SOBREVIVE — célula vazia diria outra coisa',
         r.traco === '—', '"' + r.traco + '"');
      ok('acento português passa inteiro',
         r.acento === 'Pênaltis, saídas e posicionamento àéíóú ç', r.acento);
      ok('o × de "1×1" passa', r.vezes === 'Defesa 1×1', r.vezes);
      ok('reticência tipográfica passa', r.reticencia === 'Carregando…', r.reticencia);
      ok('emoji, que a fonte não tem, é removido em vez de virar lixo',
         r.emoji === 'Gols  sofridos', '"' + r.emoji + '"');

      // E no documento de verdade: nenhum resto de glifo quebrado.
      const pdf = await gerar(page);
      const suspeito = pdf.texto.filter(l => /[→←▲▼✓✕⇒≥≤]/.test(l));
      ok('nenhum glifo sem desenho chega ao PDF', suspeito.length === 0, suspeito.slice(0, 3).join(' | '));
      await page.close();
    }

    // ── Controle negativo do próprio teste ───────────────────────────
    // Se o espião não estivesse capturando nada, tudo acima passaria
    // "de graça". Este confirma que há conteúdo de verdade sendo lido.
    {
      const { page } = await abrirApp(browser, { semear: semente({ goleiras: 2, partidas: 6 }), reducedMotion: 'reduce' });
      const pdf = await gerar(page);
      ok('fecho: o espião captura conteúdo de verdade do PDF',
         pdf.texto.length > 60, 'linhas capturadas=' + pdf.texto.length);
      const erros = await page.evaluate(() => (window.__erros || []).length);
      ok('nenhum erro de JavaScript ao gerar', erros === 0, 'erros=' + erros);
      await page.close();
    }
  } finally {
    await browser.close();
  }
  return ok;
};
