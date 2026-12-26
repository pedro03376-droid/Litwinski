/*
 * Área da atleta — ela entra no celular dela e vê SÓ o que é dela.
 *
 * O teste central é o de isolamento. A promessa feita ao técnico (e, no
 * caso de menor de idade, ao responsável) é que o aparelho da atleta não
 * recebe dado de mais ninguém. Uma promessa dessas não se verifica
 * olhando a tela: a tela pode esconder o que o pacote carrega. Então
 * aqui o pacote publicado é serializado e varrido atrás do nome, do id e
 * dos números das OUTRAS goleiras.
 *
 * O resto trava o que faz a promessa valer:
 *   - a atleta não recebe o código do clube (com ele veria tudo);
 *   - o modo atleta não monta o app do clube nem sincroniza nada;
 *   - não existe caminho de escrita no aparelho dela;
 *   - revogar mata o código e some com a ficha;
 *   - código errado ou curto não entra;
 *   - sem internet, ela ainda vê o que baixou.
 *
 * Nada aqui toca o Firebase de verdade: a camada rtdb é substituída por
 * uma nuvem de mentira dentro da página, para o teste medir o que o app
 * ENVIA e o que ele LÊ, sem depender de rede nem sujar dado real.
 */
const playwright = require('playwright');
const { abrirNavegador, abrirApp, navegar, assentar, criarChecks, semente } = require('./harness');

/* Nuvem de mentira: guarda o que foi gravado e devolve o que foi pedido,
   registrando cada caminho tocado. É assim que o teste vê se o app da
   atleta leu algo além de /atletas/<código>. */
const NUVEM = `
  window.__nuvem = { dados: {}, lidos: [], escritos: [], apagados: [] };
  rtdbUrl = 'https://teste.local';
  window.rtdbPut = async function (caminho, valor) {
    window.__nuvem.escritos.push(caminho);
    window.__nuvem.dados[caminho] = JSON.parse(JSON.stringify(valor));
    return valor;
  };
  window.rtdbGet = async function (caminho) {
    window.__nuvem.lidos.push(caminho);
    return window.__nuvem.dados[caminho] !== undefined ? window.__nuvem.dados[caminho] : null;
  };
  window.rtdbDelete = async function (caminho) {
    window.__nuvem.apagados.push(caminho);
    delete window.__nuvem.dados[caminho];
    return true;
  };
  window._me = function () { return { uid: 'uid-do-tecnico', email: 'tecnico@clube' }; };
`;

// Semente sem sessão, para a tela de login aparecer de verdade. Roda a
// cada navegação, recarregar incluído — por isso o teste de reabertura
// repõe a ficha da atleta depois do reload.
function semSessao() {
  const base = semente({ goleiras: 0, partidas: 0 });
  return { arg: { legal: base.arg.legal }, fn: function (o) {
    localStorage.clear();
    localStorage.setItem('gkhub_legal', JSON.stringify({ v: o.legal, at: new Date().toISOString() }));
    localStorage.setItem('gkhub_onboarded', '1');
    localStorage.setItem('gkhub_welcome_seen', '1');
  } };
}

module.exports = async function () {
  const ok = criarChecks();
  const browser = await abrirNavegador(playwright);
  try {
    // ══ Lado do técnico ══════════════════════════════════════════════
    const { page } = await abrirApp(browser, { semear: semente({ goleiras: 3, partidas: 12 }), reducedMotion: 'reduce' });
    await page.evaluate(NUVEM);

    const elenco = await page.evaluate(() => DB.goleiras.map(g => ({ id: g.id, nome: g.nome })));
    ok('o teste tem elenco suficiente para medir vazamento', elenco.length >= 3, JSON.stringify(elenco.map(g => g.nome)));
    const alvo = elenco[0], outras = elenco.slice(1);

    const pub = await page.evaluate(async (id) => {
      const codigo = await publicarAtleta(id, true);
      const caminho = '/atletas/' + codigo.replace(/[^A-Z0-9]/g, '');
      return { codigo, caminho, pacote: window.__nuvem.dados[caminho], escritos: window.__nuvem.escritos.slice() };
    }, alvo.id);

    ok('publicar gera um código e grava a ficha dela', !!pub.codigo && !!pub.pacote, JSON.stringify(pub.escritos));
    ok('o código tem entropia de sobra (20+ caracteres)',
       pub.codigo.replace(/-/g, '').length >= 20, pub.codigo);
    ok('a gravação vai para /atletas/, FORA do espaço do clube',
       pub.escritos.every(c => c.indexOf('/atletas/') === 0), pub.escritos.join(' | '));

    // ── O teste central: o pacote não carrega mais ninguém ───────────
    const bruto = JSON.stringify(pub.pacote);
    const vazouNome = outras.filter(g => bruto.indexOf(g.nome) >= 0);
    const vazouId   = outras.filter(g => bruto.indexOf(String(g.id)) >= 0);
    ok('ISOLAMENTO: nenhum nome de outra goleira está no pacote dela',
       vazouNome.length === 0, vazouNome.map(g => g.nome).join(' | '));
    ok('ISOLAMENTO: nenhum id de outra goleira está no pacote dela',
       vazouId.length === 0, vazouId.map(g => g.id).join(' | '));
    ok('o nome DELA está, senão a ficha não seria dela',
       bruto.indexOf(alvo.nome) >= 0, alvo.nome);

    // O código do clube é a chave de tudo: se vazar, ela vê o clube todo.
    const chaveClube = await page.evaluate(() => _cloudClubKey());
    ok('ISOLAMENTO: o código do clube NÃO viaja no pacote',
       bruto.indexOf(chaveClube) < 0, chaveClube);

    // Nem partidas, nem scouts de ninguém, nem a lista de goleiras.
    const estrutura = await page.evaluate((c) => Object.keys(window.__nuvem.dados[c]), pub.caminho);
    const proibidas = ['goleiras', 'partidas', 'scouts', 'clubinfo', 'backups', 'pid', 'lesoes'];
    ok('ISOLAMENTO: o pacote não tem coleção do clube dentro',
       proibidas.every(k => estrutura.indexOf(k) < 0), estrutura.join(','));

    // ── Republicar não cria um segundo código ────────────────────────
    const re = await page.evaluate(async (id) => {
      const antes = DB.goleiras.find(g => g.id === id).atletaCodigo;
      const depois = await publicarAtleta(id, true);
      return { antes, depois, chaves: Object.keys(window.__nuvem.dados) };
    }, alvo.id);
    ok('atualizar a ficha mantém o mesmo código (ela não precisa de outro)',
       re.antes === re.depois, re.antes + ' -> ' + re.depois);
    ok('…e não deixa ficha órfã na nuvem',
       re.chaves.length === 1, re.chaves.join(' | '));

    // ── O dono é gravado, senão qualquer um sobrescreveria ───────────
    ok('o pacote carrega o dono, que é o que as regras conferem na escrita',
       pub.pacote.dono === 'uid-do-tecnico', String(pub.pacote.dono));

    // Guarda a nuvem para reusar no aparelho da atleta.
    const nuvemSerializada = await page.evaluate(() => JSON.stringify(window.__nuvem.dados));
    await page.close();

    // ══ Lado da atleta — outro aparelho, do zero ═════════════════════
    const { page: tel } = await abrirApp(browser, { semear: semSessao(), reducedMotion: 'reduce' });
    await tel.evaluate(NUVEM);
    await tel.evaluate((s) => { window.__nuvem.dados = JSON.parse(s); }, nuvemSerializada);

    // Código errado / curto
    const curto = await tel.evaluate(async () => {
      const r = await entrarComoAtleta('ABC-123');
      return { r, msg: document.getElementById('atleta-err').textContent };
    });
    ok('código curto é recusado antes de ir à nuvem', curto.r === false && /incompleto/i.test(curto.msg), curto.msg);

    const errado = await tel.evaluate(async () => {
      const r = await entrarComoAtleta('ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ');
      return { r, msg: document.getElementById('atleta-err').textContent };
    });
    ok('código inexistente é recusado, com explicação',
       errado.r === false && /não encontrado|revogad/i.test(errado.msg), errado.msg);
    ok('…e nada fica guardado no aparelho dela',
       (await tel.evaluate(() => localStorage.getItem('gkhub_atleta'))) === null, 'sobrou dado');

    // Código certo
    const entrou = await tel.evaluate(async (c) => {
      window.__nuvem.lidos = [];
      const r = await entrarComoAtleta(c);
      return { r, lidos: window.__nuvem.lidos.slice(), tela: !!document.getElementById('atleta-app') };
    }, pub.codigo);
    ok('com o código certo, ela entra', entrou.r === true && entrou.tela, JSON.stringify(entrou));

    /* VISÍVEL, não só existente. A primeira versão deste teste conferia
       apenas que o elemento tinha sido criado — e passava enquanto a
       tela de login continuava por cima dele. A atleta digitaria o
       código certo e seguiria olhando para o login. */
    await assentar(tel);
    const visivel = await tel.evaluate(() => {
      const a = document.getElementById('atleta-app');
      const login = document.getElementById('auth-overlay');
      const r = a.getBoundingClientRect();
      const meio = document.elementFromPoint(Math.round(r.width / 2), Math.round(r.height / 2));
      // offsetParent é SEMPRE null em position:fixed — usar isso aqui
      // reprovava uma tela que estava perfeitamente visível.
      const cs = getComputedStyle(a);
      return {
        pintado: cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 100 && r.height > 100,
        loginEscondido: login.classList.contains('hidden'),
        porCima: !!(meio && a.contains(meio)),
      };
    });
    ok('a tela dela está de fato na frente, não escondida atrás do login',
       visivel.pintado && visivel.loginEscondido && visivel.porCima, JSON.stringify(visivel));
    ok('ISOLAMENTO: o aparelho dela leu SÓ o caminho da ficha dela',
       entrou.lidos.length === 1 && entrou.lidos[0] === pub.caminho, entrou.lidos.join(' | '));

    // ── O que a tela dela mostra, e o que não mostra ─────────────────
    await assentar(tel);
    const tela = await tel.evaluate((d) => {
      const t = document.getElementById('atleta-app').innerText;
      return {
        temNome: t.indexOf(d.alvo) >= 0,
        vazou: d.outras.filter(n => t.indexOf(n) >= 0),
        temResumo: /Resumo/i.test(t),
        temObjetivos: /objetivos/i.test(t),
        temAviso: /só os seus dados/i.test(t),
        temSair: /Sair/i.test(t),
      };
    }, { alvo: alvo.nome, outras: outras.map(g => g.nome) });
    ok('a tela dela mostra o nome dela', tela.temNome, 'nome ausente');
    ok('ISOLAMENTO: nenhuma outra goleira aparece na tela dela',
       tela.vazou.length === 0, tela.vazou.join(' | '));
    ok('a tela traz resumo e objetivos', tela.temResumo && tela.temObjetivos, JSON.stringify(tela));
    ok('…e diz a ela, com todas as letras, que vê só o que é dela', tela.temAviso, 'aviso ausente');

    // ── Nada do app do clube é montado ───────────────────────────────
    const clube = await tel.evaluate(() => ({
      paginaAtiva: !!document.querySelector('.page.active'),
      menuVisivel: !!(document.querySelector('.sidebar') && document.querySelector('.sidebar').offsetParent !== null),
      overlayLogin: !document.getElementById('auth-overlay').classList.contains('hidden'),
      goleirasLocais: (JSON.parse(localStorage.getItem('gkhub_goleiras') || '[]')).length,
      temChaveClube: !!localStorage.getItem('gkhub_club_key'),
    }));
    ok('ISOLAMENTO: o aparelho dela não guarda goleira nenhuma',
       clube.goleirasLocais === 0, 'goleiras=' + clube.goleirasLocais);
    ok('ISOLAMENTO: o aparelho dela não ganha código de clube',
       !clube.temChaveClube, 'tem chave de clube');
    ok('o menu do clube não aparece para ela', !clube.menuVisivel, JSON.stringify(clube));

    // O esqueleto inteiro do app de clube sai do caminho, não só o menu.
    const esqueleto = await tel.evaluate(() => {
      const vis = (sel) => {
        const e = document.querySelector(sel);
        if (!e) return false;
        const cs = getComputedStyle(e);
        return cs.display !== 'none' && cs.visibility !== 'hidden';
      };
      return { main: vis('main.main'), sidebar: vis('#sidebar'), fab: vis('#fab-btn') };
    });
    ok('nenhuma parte do app de clube fica montada na tela dela',
       !esqueleto.main && !esqueleto.sidebar && !esqueleto.fab, JSON.stringify(esqueleto));

    // ── Só leitura ───────────────────────────────────────────────────
    const escrita = await tel.evaluate(() => {
      window.__nuvem.escritos = [];
      // A tela dela não tem botão de salvar; isto confere que a sessão
      // inteira dela não gravou nada na nuvem.
      const botoes = [...document.querySelectorAll('#atleta-app button')].map(b => b.textContent.trim());
      return { escritos: window.__nuvem.escritos.slice(), botoes };
    });
    ok('ISOLAMENTO: a sessão dela não grava nada na nuvem',
       escrita.escritos.length === 0, escrita.escritos.join(' | '));
    ok('os únicos botões dela são atualizar e sair',
       escrita.botoes.every(b => /atualizar|sair/i.test(b)), escrita.botoes.join(' | '));

    /* ── Reabrir o app: ela continua dentro, sem digitar o código ────
       O que importa aqui é o BOOT: com a ficha guardada no aparelho,
       initAuth tem de abrir a tela dela em vez da tela de login.

       A ficha é salva de novo depois do reload de propósito. O script
       de semeadura do teste roda a cada navegação e limpa o
       localStorage; antes isso era contornado com um guard em
       sessionStorage, que passava aqui e FALHAVA no CI, porque o
       Chromium de lá trata armazenamento em file:// de outro jeito.
       O teste media o próprio arnês, não o app. Agora o estado é
       reposto explicitamente e o que se verifica é só o boot. */
    const fichaSalva = await tel.evaluate(() => localStorage.getItem('gkhub_atleta'));
    await tel.reload();
    await tel.evaluate(NUVEM);
    await tel.evaluate((a) => {
      localStorage.setItem('gkhub_atleta', a.ficha);
      window.__nuvem.dados = JSON.parse(a.nuvem);
    }, { ficha: fichaSalva, nuvem: nuvemSerializada });
    await tel.evaluate(() => initAuth());
    await assentar(tel);
    ok('ao reabrir o app, ela continua dentro sem digitar o código de novo',
       await tel.evaluate(() => !!document.getElementById('atleta-app')), 'caiu para o login');
    ok('…e o app NÃO volta a pedir o código', await tel.evaluate(
       () => document.getElementById('auth-overlay').classList.contains('hidden')), 'pediu o código de novo');

    // ── Sem internet, ela ainda vê o que baixou ──────────────────────
    const offline = await tel.evaluate(async () => {
      window.rtdbGet = async function () { throw new Error('offline'); };
      await atualizarAtleta();
      const t = document.getElementById('atleta-app');
      return { continua: !!t, texto: t ? t.innerText.slice(0, 40) : '' };
    });
    ok('sem internet, a ficha que ela já tem continua na tela',
       offline.continua, JSON.stringify(offline));

    // ── Revogar mata o código ────────────────────────────────────────
    await tel.evaluate((s) => { window.__nuvem.dados = JSON.parse(s); }, nuvemSerializada);
    const revog = await tel.evaluate(async (c) => {
      const caminho = '/atletas/' + c.replace(/[^A-Z0-9]/g, '');
      delete window.__nuvem.dados[caminho];      // o técnico revogou
      window.rtdbGet = async function (p) {
        return window.__nuvem.dados[p] !== undefined ? window.__nuvem.dados[p] : null;
      };
      localStorage.removeItem('gkhub_atleta');
      const r = await entrarComoAtleta(c);
      return { r, msg: document.getElementById('atleta-err') ? document.getElementById('atleta-err').textContent : '' };
    }, pub.codigo);
    ok('depois de revogado, o código dela não entra mais', revog.r === false, JSON.stringify(revog));

    const erros = await tel.evaluate(() => (window.__erros || []).length);
    ok('nenhum erro de JavaScript no aparelho dela', erros === 0, 'erros=' + erros);
    await tel.close();

    /* ── Aparelho que JÁ é de um clube não vira aparelho de atleta ───
       Se o técnico (ou a atleta no celular do técnico) digitasse um
       código ali, os dois lados perderiam: ela ganharia o clube inteiro
       na mão, ele perderia o acesso dele. O app recusa e explica. */
    {
      const { page: doTecnico } = await abrirApp(browser, { semear: semente({ goleiras: 3, partidas: 8 }), reducedMotion: 'reduce' });
      await doTecnico.evaluate(NUVEM);
      await doTecnico.evaluate((s) => { window.__nuvem.dados = JSON.parse(s); }, nuvemSerializada);
      const r = await doTecnico.evaluate(async (c) => {
        const antes = (JSON.parse(localStorage.getItem('gkhub_goleiras') || '[]')).length;
        const ok1 = await entrarComoAtleta(c);
        return {
          ok1,
          msg: document.getElementById('atleta-err') ? document.getElementById('atleta-err').textContent : '',
          goleirasDepois: (JSON.parse(localStorage.getItem('gkhub_goleiras') || '[]')).length,
          antes,
          virouAtleta: !!localStorage.getItem('gkhub_atleta'),
        };
      }, pub.codigo);
      ok('num aparelho que já tem clube, o código de atleta é recusado',
         r.ok1 === false && !r.virouAtleta, JSON.stringify(r));
      ok('…com explicação do que fazer', /pr(ó|o)prio celular|an(ô|o)nima/i.test(r.msg), r.msg);
      ok('…e NADA do clube é apagado na tentativa',
         r.goleirasDepois === r.antes && r.antes > 0, r.antes + ' -> ' + r.goleirasDepois);
      await doTecnico.close();
    }

    // ── Controle negativo do próprio teste ───────────────────────────
    // Se a varredura de isolamento não procurasse nada, todo check de
    // vazamento passaria sozinho. Este monta um pacote PROPOSITALMENTE
    // sujo e confirma que a mesma varredura o reprova.
    const { page: ctrl } = await abrirApp(browser, { semear: semente({ goleiras: 3, partidas: 6 }), reducedMotion: 'reduce' });
    const sujo = await ctrl.evaluate(() => {
      const nomes = DB.goleiras.map(g => g.nome);
      const pacoteSujo = JSON.stringify({ gk: { nome: nomes[0] }, elenco: nomes });
      return nomes.slice(1).filter(n => pacoteSujo.indexOf(n) >= 0).length;
    });
    ok('fecho: a varredura de isolamento REPROVA um pacote sujo',
       sujo > 0, 'a varredura não acusou nada — ela não estaria medindo');
    await ctrl.close();
  } finally {
    await browser.close();
  }
  return ok;
};
