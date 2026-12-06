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

    const abre = await page.evaluate(() => {
      toggleNavSistema();
      const cx = document.getElementById('nav-sistema');
      const bt = document.getElementById('nav-sistema-btn');
      const aberto = { oculto: cx.hidden, anuncia: bt.getAttribute('aria-expanded') };
      toggleNavSistema();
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

    // ── Retrospectiva com dados ──────────────────────────────────────
    const comDados = await page.evaluate(() => {
      const datas = DB.partidas.map(p => p.data).sort();
      const s = { id: uid(), nome: 'Temporada Cheia', inicio: datas[0], fim: null, active: true };
      DB.saveSeasons([s]);
      const sc = DB.scouts;
      sc[0].gzae = 3; sc[0].golon = 2; sc[0].gomed = 1;   // zona e origem anotadas
      DB.saveScouts(sc);
      abrirRetrospectiva(s.id);
      const titulos = _retroCards.map(c => c.titulo);
      const corpo = document.getElementById('retro-body').innerText;
      return { n: _retroCards.length, titulos, corpo,
               cards: _retroCards.map(c => ({ t: c.titulo, v: String(c.valor), r: c.rodape })) };
    });
    ok('a retrospectiva monta vários cards', comDados.n >= 8, 'cards=' + comDados.n);
    ok('começa pela capa da temporada', /Temporada Cheia/.test(comDados.titulos[0]), comDados.titulos[0]);
    ok('termina oferecendo a nova temporada',
       /Fim de temporada/i.test(comDados.titulos[comDados.titulos.length - 1]),
       comDados.titulos[comDados.titulos.length - 1]);
    ok('usa a zona do gol que o Match Center anotou',
       comDados.titulos.some(t => /Onde a bola mais entrou/i.test(t)), JSON.stringify(comDados.titulos));
    ok('e a origem dos gols', comDados.titulos.some(t => /De onde vieram/i.test(t)),
       JSON.stringify(comDados.titulos));

    // Nenhum card pode trazer número sem lastro: valor numérico exige
    // que o rodapé diga de quantos registros ele saiu.
    const semLastro = comDados.cards.filter(c =>
      /^\d+(\.\d+)?%?$/.test(c.v) && !/\d/.test(c.r));
    ok('todo número vem acompanhado da amostra de onde saiu',
       semLastro.length === 0, JSON.stringify(semLastro));

    // ── Retrospectiva SEM dados: o teste que importa ─────────────────
    const vazia = await page.evaluate(() => {
      DB.savePartidas([]); DB.saveScouts([]);
      const s = { id: uid(), nome: 'Temporada Vazia', inicio: '2026-01-01', fim: '2026-02-01', active: false };
      DB.saveSeasons([s]);
      abrirRetrospectiva(s.id);
      return { cards: _retroCards.map(c => ({ t: c.titulo, v: String(c.valor), r: c.rodape })) };
    });
    const campanha = vazia.cards.find(c => /campanha/i.test(c.t));
    const defesas = vazia.cards.find(c => /defesas/i.test(c.t));
    ok('sem jogo, a campanha NÃO inventa 0% de aproveitamento',
       campanha && campanha.v === '—', JSON.stringify(campanha));
    ok('…e explica que falta registro, em vez de mostrar zero',
       campanha && /sem placar|não dá para calcular/i.test(campanha.v + ' ' + campanha.r),
       JSON.stringify(campanha));
    ok('sem scout, o card de defesas também não finge',
       defesas && defesas.v === '—', JSON.stringify(defesas));
    // E não pode haver "goleira da temporada" eleita sem jogo nenhum.
    const eleita = vazia.cards.find(c => /goleira da temporada/i.test(c.t));
    ok('não elege goleira da temporada sem dado',
       !eleita || eleita.v === '—', JSON.stringify(eleita));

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
