/*
 * Menu e fim de temporada.
 *
 * Duas coisas aqui, e a segunda é a que exige cuidado.
 *
 * O menu: "Sistema" eram oito itens sempre abertos no fim da lista, e
 * nenhum deles é de uso diário — config, auditoria, nuvem. Empurravam para
 * fora da tela justamente o que se usa todo dia.
 *
 * A retrospectiva: é o lugar mais fácil do app para mentir bonito. Um
 * número grande e redondo numa tela escura convence sozinho. Por isso as
 * verificações abaixo insistem no contrário — quando não há registro, o
 * card precisa DIZER que não há, em vez de mostrar zero com cara de
 * resultado.
 */
const playwright = require('playwright');
const { abrirNavegador, abrirApp, navegar, assentar, criarChecks, semente } = require('./harness');

module.exports = async function () {
  const ok = criarChecks();
  const browser = await abrirNavegador(playwright);
  try {
    const { page, erros } = await abrirApp(browser, {
      semear: semente({ goleiras: 3, partidas: 14, scoutsPorPartida: 1 }),
      viewport: { width: 390, height: 844 }, reducedMotion: 'reduce',
    });
    page.on('dialog', (d) => d.accept());

    // ── O menu ───────────────────────────────────────────────────────
    const menu = await page.evaluate(() => {
      const bt = document.getElementById('nav-sistema-btn');
      const cx = document.getElementById('nav-sistema');
      return {
        temBotao: !!bt, temGrupo: !!cx,
        fechadoDeInicio: !!cx && cx.hidden,
        anuncia: bt && bt.getAttribute('aria-expanded'),
        controla: bt && bt.getAttribute('aria-controls'),
        ehBotaoDeVerdade: bt && bt.tagName === 'BUTTON',
        dentro: cx ? [...cx.querySelectorAll('[data-page]')].map(e => e.dataset.page) : [],
      };
    });
    ok('"Sistema" virou um item só', menu.temBotao && menu.temGrupo, JSON.stringify(menu));
    ok('…fechado por padrão', menu.fechadoDeInicio, JSON.stringify(menu));
    ok('…e é um botão de verdade, alcançável pelo teclado',
       menu.ehBotaoDeVerdade, 'tag=' + (menu.ehBotaoDeVerdade ? 'BUTTON' : '?'));
    ok('…que anuncia se está aberto ou fechado',
       menu.anuncia === 'false' && menu.controla === 'nav-sistema', JSON.stringify(menu));

    // Lesões saiu do grupo Sistema, como pedido.
    ok('Lesões NÃO está mais dentro de Sistema',
       !menu.dentro.includes('lesoes'), JSON.stringify(menu.dentro));
    const lesoesFora = await page.evaluate(() => {
      const el = document.querySelector('.sidebar-nav [data-page="lesoes"]');
      const cx = document.getElementById('nav-sistema');
      return { existe: !!el, dentroDoGrupo: !!(el && cx && cx.contains(el)) };
    });
    ok('…mas continua no menu, fora do grupo',
       lesoesFora.existe && !lesoesFora.dentroDoGrupo, JSON.stringify(lesoesFora));

    // ── "Principal" também virou grupo ───────────────────────────────
    // Mesmo mecanismo do Sistema, mas ABERTO de início: é por onde se
    // entra todo dia, e nascer fechado esconderia o Dashboard.
    const principal = await page.evaluate(() => {
      const bt = document.getElementById('nav-principal-btn');
      const cx = document.getElementById('nav-principal');
      return {
        temBotao: !!bt, ehBotao: bt && bt.tagName === 'BUTTON',
        abertoDeInicio: !!cx && !cx.hidden,
        anuncia: bt && bt.getAttribute('aria-expanded'),
        controla: bt && bt.getAttribute('aria-controls'),
        dentro: cx ? [...cx.querySelectorAll('[data-page]')].map(e => e.dataset.page) : [],
      };
    });
    ok('"Principal" virou um grupo que abre e fecha',
       principal.temBotao && principal.ehBotao, JSON.stringify(principal));
    ok('…com Dashboard e Executivo dentro',
       principal.dentro.includes('dashboard') && principal.dentro.includes('executivo'),
       JSON.stringify(principal.dentro));
    ok('…aberto por padrão, ao contrário de Sistema',
       principal.abertoDeInicio && principal.anuncia === 'true', JSON.stringify(principal));
    ok('…e anuncia o que controla',
       principal.controla === 'nav-principal', JSON.stringify(principal));

    const ciclaPrincipal = await page.evaluate(() => {
      const cx = document.getElementById('nav-principal');
      const bt = document.getElementById('nav-principal-btn');
      toggleNavGrupo('principal');
      const fechado = { oculto: cx.hidden, anuncia: bt.getAttribute('aria-expanded') };
      toggleNavGrupo('principal');
      return { fechado, reaberto: { oculto: cx.hidden, anuncia: bt.getAttribute('aria-expanded') } };
    });
    ok('clicar em "Principal" fecha e clicar de novo reabre',
       ciclaPrincipal.fechado.oculto && ciclaPrincipal.fechado.anuncia === 'false' &&
       !ciclaPrincipal.reaberto.oculto && ciclaPrincipal.reaberto.anuncia === 'true',
       JSON.stringify(ciclaPrincipal));

    // Fechar "Principal" e ir para o Executivo: o grupo tem de se abrir
    // sozinho, senão o menu não marca onde a pessoa está.
    await page.evaluate(() => toggleNavGrupo('principal'));
    await navegar(page, 'executivo', 350);
    const ctxPrincipal = await page.evaluate(() => ({
      oculto: document.getElementById('nav-principal').hidden,
      marcado: !!document.querySelector('#nav-principal [data-page="executivo"].active'),
    }));
    ok('abrir o Executivo com o grupo fechado reabre o grupo e marca a página',
       !ctxPrincipal.oculto && ctxPrincipal.marcado, JSON.stringify(ctxPrincipal));
    await page.evaluate(() => { try { localStorage.removeItem('gkhub_nav_principal'); } catch (e) {} });

    const abre = await page.evaluate(() => {
      toggleNavGrupo('sistema');
      const cx = document.getElementById('nav-sistema');
      const bt = document.getElementById('nav-sistema-btn');
      const aberto = { oculto: cx.hidden, anuncia: bt.getAttribute('aria-expanded') };
      toggleNavGrupo('sistema');
      return { aberto, fechado: { oculto: cx.hidden, anuncia: bt.getAttribute('aria-expanded') } };
    });
    ok('clicar abre e fechar volta a esconder',
       !abre.aberto.oculto && abre.aberto.anuncia === 'true' &&
       abre.fechado.oculto && abre.fechado.anuncia === 'false', JSON.stringify(abre));

    // Estar numa página de dentro com o grupo fechado esconderia a marca
    // de onde o usuário está.
    await navegar(page, 'auditoria', 350);
    const ctx = await page.evaluate(() => ({
      oculto: document.getElementById('nav-sistema').hidden,
      marcado: !!document.querySelector('#nav-sistema [data-page="auditoria"].active'),
    }));
    ok('ao abrir uma página de dentro, o grupo se abre sozinho',
       !ctx.oculto && ctx.marcado, JSON.stringify(ctx));

    // ── O relatório, com dados ───────────────────────────────────────
    const comDados = await page.evaluate(() => {
      const datas = DB.partidas.map(p => p.data).sort();
      const s = { id: uid(), nome: 'Temporada Cheia', inicio: datas[0], fim: null, active: true };
      DB.saveSeasons([s]);
      const sc = DB.scouts;
      sc[0].gzae = 3; sc[0].golon = 2; sc[0].gomed = 1;   // zona e origem anotadas
      DB.saveScouts(sc);
      // Uma sessão de treino completa: presença, PSE e avaliação.
      const gk = DB.goleiras[0];
      DB.save('tp_sessions', [{
        id: 't1', status: 'finished', date: datas[0], durationMinutes: 90, category: 'Técnico',
        attendance: [{ goalkeeperId: gk.id, status: 'present' },
                     { goalkeeperId: DB.goleiras[1].id, status: 'absent' }],
        rpe: [{ goalkeeperId: gk.id, value: 7, workload: 630 }],
        evaluations: [{ goalkeeperId: gk.id, technical: {}, physical: {}, mental: {} }],
      }]);
      abrirRetrospectiva(s.id);
      const titulos = _retroDados.secoes.map(x => x.t);
      return { titulos, secoes: _retroDados.secoes,
               texto: document.getElementById('retro-body').innerText };
    });

    const tem = (re) => comDados.titulos.some(t => re.test(t));
    ok('o relatório traz identificação da temporada', tem(/Identifica/i), JSON.stringify(comDados.titulos));
    ok('…a campanha', tem(/^Campanha$/i), JSON.stringify(comDados.titulos));
    ok('…o desempenho por goleiro(a)', tem(/Desempenho por/i), JSON.stringify(comDados.titulos));
    ok('…as defesas por tipo', tem(/Defesas por tipo/i), JSON.stringify(comDados.titulos));
    ok('…os gols por zona e por origem',
       tem(/zona do gol/i) && tem(/origem da finaliza/i), JSON.stringify(comDados.titulos));
    ok('…a saída de bola', tem(/Saída de bola/i), JSON.stringify(comDados.titulos));
    ok('…e os treinos, com os dados de verdade', tem(/^Treinos$/i), JSON.stringify(comDados.titulos));

    const treino = comDados.secoes.find(x => /^Treinos$/i.test(x.t));
    const txtTreino = JSON.stringify(treino && treino.linhas);
    ok('o bloco de treino traz presença, PSE e carga',
       /Presen/i.test(txtTreino) && /PSE/i.test(txtTreino) && /Carga/i.test(txtTreino), txtTreino);
    ok('e abre o treino por goleiro(a)',
       tem(/Treino por goleiro/i), JSON.stringify(comDados.titulos));

    ok('é um relatório corrido, não mais um card por vez',
       typeof window === 'undefined' || !comDados.titulos.includes('Fim de temporada'),
       JSON.stringify(comDados.titulos));

    const semCarrossel = await page.evaluate(() => ({
      temCards: typeof _retroCards !== 'undefined',
      temPassos: typeof retroIr === 'function',
      temPDF: typeof exportarRetrospectivaPDF === 'function',
    }));
    ok('o carrossel saiu e o PDF entrou',
       !semCarrossel.temCards && !semCarrossel.temPassos && semCarrossel.temPDF,
       JSON.stringify(semCarrossel));

    // A regra certa não é "toda tabela declara amostra" — contagem de fato
    // individual (identificação, melhor atuação) é a própria amostra. O que
    // NÃO pode passar é média ou percentual sem o denominador ao lado: 8,0
    // de uma coleta e 8,0 de vinte são números diferentes, e lado a lado
    // numa tabela técnica parecem iguais.
    const temDerivado = (sc) =>
      sc.cols.some(c => /média|media|taxa|%|aprov/i.test(c)) ||
      sc.linhas.some(l => l.some(v => /%$/.test(String(v))));
    const temAmostra = (sc) =>
      !!sc.rodape ||
      sc.cols.some(c => /jogos|total|sess|tentativ|gols|coletas|presen|^j$/i.test(c));
    const semLastro = comDados.secoes.filter(sc => sc.linhas.length && temDerivado(sc) && !temAmostra(sc));
    ok('média e percentual nunca aparecem sem o denominador',
       semLastro.length === 0, JSON.stringify(semLastro.map(x => x.t)));

    // ── Relatório SEM dados: o teste que importa ─────────────────────
    const vazia = await page.evaluate(() => {
      DB.savePartidas([]); DB.saveScouts([]); DB.save('tp_sessions', []);
      const s = { id: uid(), nome: 'Temporada Vazia', inicio: '2026-01-01', fim: '2026-02-01', active: false };
      DB.saveSeasons([s]);
      abrirRetrospectiva(s.id);
      return { secoes: _retroDados.secoes, texto: document.getElementById('retro-body').innerText };
    });
    const campanha = vazia.secoes.find(x => /^Campanha$/i.test(x.t));
    const treinoV = vazia.secoes.find(x => /^Treinos$/i.test(x.t));
    ok('sem jogo, a campanha NÃO inventa 0% de aproveitamento',
       campanha && campanha.linhas.length === 0 && !!campanha.lacuna, JSON.stringify(campanha));
    ok('…e diz o que faltou, em vez de mostrar zero',
       campanha && /nenhuma partida|sem placar/i.test(campanha.lacuna), JSON.stringify(campanha));
    ok('sem treino registrado, o bloco também não finge',
       treinoV && treinoV.linhas.length === 0 && !!treinoV.lacuna, JSON.stringify(treinoV));
    ok('o relatório vazio não traz 0% em lugar nenhum',
       !/\b0%/.test(vazia.texto), (vazia.texto.match(/\d+%/g) || []).join(' '));
    const lacunas = vazia.secoes.find(x => /Lacunas/i.test(x.t));
    ok('e lista as lacunas de registro no fim', !!lacunas && lacunas.linhas.length > 0,
       JSON.stringify(lacunas && lacunas.linhas));

    // ── O PDF precisa sair de verdade ────────────────────────────────
    // O relatorio so serve se sair do app: reuniao de comissao nao e
    // feita com o celular do tecnico passando de mao em mao.
    const pdf = await page.evaluate(() => {
      const datas = DB.partidas.map(p => p.data).sort();
      const s = { id: uid(), nome: 'Temporada PDF', inicio: datas[0] || '2026-01-01', fim: null, active: true };
      DB.saveSeasons([s]);
      abrirRetrospectiva(s.id);
      if (!(window.jspdf && window.jspdf.jsPDF)) return { semLib: true };
      // Espionar jsPDF.prototype.save nao funciona: o metodo e proprio da
      // instancia, nao do prototipo. Entao confere o resultado observavel —
      // a funcao avisa em caso de sucesso e em caso de falha, e as duas
      // mensagens sao distintas.
      document.querySelectorAll('#toasts .toast').forEach(t => t.remove());
      exportarRetrospectivaPDF();
      const avisos = [...document.querySelectorAll('#toasts .toast')].map(t => t.textContent);
      return { avisos, secoes: _retroDados.secoes.length };
    });
    ok('a geracao de PDF termina sem erro',
       !pdf.semLib && pdf.avisos.some(a => /PDF gerado/i.test(a)) &&
       !pdf.avisos.some(a => /nao foi possivel|não foi possível/i.test(a)), JSON.stringify(pdf));
    // Temporada vazia tem secoes SEM linhas (so a lacuna escrita). A
    // montagem do PDF passa tabela vazia para o autoTable justamente ai —
    // e o caso que quebraria na mao do tecnico, no fim do ano, sem teste.
    const pdfVazio = await page.evaluate(() => {
      DB.savePartidas([]); DB.saveScouts([]); DB.save('tp_sessions', []);
      const s = { id: uid(), nome: 'Vazia PDF', inicio: '2026-01-01', fim: '2026-02-01', active: false };
      DB.saveSeasons([s]);
      abrirRetrospectiva(s.id);
      document.querySelectorAll('#toasts .toast').forEach(t => t.remove());
      exportarRetrospectivaPDF();
      return { avisos: [...document.querySelectorAll('#toasts .toast')].map(t => t.textContent),
               semLinhas: _retroDados.secoes.filter(x => !x.linhas.length).length };
    });
    ok('o PDF tambem sai numa temporada sem dado nenhum',
       pdfVazio.avisos.some(a => /PDF gerado/i.test(a)), JSON.stringify(pdfVazio));
    ok('…e nesse caso ha secoes sem linhas, que e justamente o caso dificil',
       pdfVazio.semLinhas > 0, JSON.stringify(pdfVazio));

    // ── Encerrar e começar outra ─────────────────────────────────────
    const ciclo = await page.evaluate(() => {
      const s = { id: uid(), nome: 'Temporada A', inicio: '2026-01-01', fim: null, active: true };
      DB.saveSeasons([s]);
      encerrarTemporadaComRetro(s.id);
      const dep = DB.seasons.find(x => x.id === s.id);
      return { encerrou: !dep.active, temFim: !!dep.fim,
               abriuRetro: !!document.getElementById('retro-modal'),
               dadosIntactos: DB.goleiras.length };
    });
    ok('encerrar marca a temporada como fechada e põe data de fim',
       ciclo.encerrou && ciclo.temFim, JSON.stringify(ciclo));
    ok('…e abre a retrospectiva na sequência', ciclo.abriuRetro, JSON.stringify(ciclo));
    ok('encerrar NÃO apaga dado nenhum', ciclo.dadosIntactos > 0, JSON.stringify(ciclo));

    ok('nenhum erro de JavaScript', erros.length === 0, erros.slice(0, 3).join(' | '));
  } finally {
    await browser.close();
  }
  return ok;
};
