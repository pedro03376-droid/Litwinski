/*
 * A ferramenta de emissão (ferramentas/licenca.html) — e a ponta a ponta.
 *
 * Ela não vai para o ar, mas é por onde passa TODA licença vendida. Se
 * quebrar, ninguém ativa nada e o defeito só aparece com um clube
 * esperando do outro lado.
 *
 * A primeira versão falhava calada: o download automático é bloqueado em
 * vários navegadores (no iPhone, quase sempre) e o confirm() de "criar
 * outra chave" pode nem aparecer. O usuário clicava e não acontecia nada
 * — sem mensagem nenhuma. Daí os testes de MENSAGEM aqui: não basta
 * funcionar, tem que dizer o que houve.
 *
 * O teste mais importante é o último: um código emitido pela ferramenta
 * é aceito pelo verificador do app. São dois arquivos que precisam
 * concordar sobre um formato; sem este teste, concordam até alguém
 * mexer num deles.
 */
const path = require('path');
const playwright = require('playwright');
const { abrirNavegador, abrirApp, criarChecks, semente } = require('./harness');

const FERRAMENTA = 'file://' + path.resolve(__dirname, '../../ferramentas/licenca.html');

async function abrirFerramenta(browser) {
  const ctx = await browser.newContext({ acceptDownloads: true });
  const page = await ctx.newPage();
  const erros = [];
  page.on('pageerror', (e) => erros.push(String(e.message)));
  await page.goto(FERRAMENTA);
  return { page, ctx, erros };
}

const msg = (page, id) => page.textContent('#' + id).then((t) => (t || '').trim());

module.exports = async function () {
  const ok = criarChecks();
  const browser = await abrirNavegador(playwright);
  try {
    const { page, ctx, erros } = await abrirFerramenta(browser);

    // ── A página abre utilizável ─────────────────────────────────────
    ok('a ferramenta abre sem erro de ambiente',
       (await msg(page, 'diag')) === '', 'diag="' + (await msg(page, 'diag')) + '"');
    ok('emitir começa desabilitado: sem chave não há o que assinar',
       await page.isDisabled('#btn-emitir'), 'botão emitir');
    ok('criar chave começa desabilitado até marcar a confirmação',
       await page.isDisabled('#btn-gerar'), 'botão gerar');

    // ── Criar chave ──────────────────────────────────────────────────
    await page.check('#cx-nova');
    ok('marcar a caixa libera o botão (sem depender de diálogo do navegador)',
       !(await page.isDisabled('#btn-gerar')), 'botão gerar');

    const baixado = page.waitForEvent('download', { timeout: 6000 }).catch(() => null);
    await page.click('#btn-gerar');
    await page.waitForFunction(() => /criada/i.test(document.getElementById('msg-chave').textContent),
                               { timeout: 10000 });

    const aviso = await msg(page, 'msg-chave');
    ok('ao criar a chave, a página diz que criou', /criada/i.test(aviso), aviso);
    ok('…e avisa o que fazer se o download não aparecer',
       /nenhum arquivo apareceu|copie/i.test(aviso), aviso);

    // A parte secreta precisa estar visível na tela, não só no download:
    // é esse o caminho de quem usa iPhone.
    const priv = await msg(page, 'out-privada');
    ok('a chave privada aparece na tela para salvar à mão',
       await page.isVisible('#box-privada'), 'caixa escondida');
    ok('…e é mesmo a parte privada (tem "d")',
       !!JSON.parse(priv).d, 'sem d');

    ok('o download também é disparado quando o navegador deixa',
       (await baixado) !== null, 'download');

    // ── A caixa volta ao estado travado ──────────────────────────────
    ok('depois de criar, o botão trava de novo (não cria duas sem querer)',
       await page.isDisabled('#btn-gerar'), 'botão gerar');
    ok('…e a caixa de confirmação desmarca sozinha',
       !(await page.isChecked('#cx-nova')), 'caixa');

    // ── A chave carregada é identificável ────────────────────────────
    const estado = await msg(page, 'estado');
    ok('a página mostra QUAL chave está carregada',
       /carregada/i.test(estado) && estado.length > 20, estado);
    const pubLinha = await msg(page, 'out-publica');
    ok('a linha da chave pública sai pronta para colar no app',
       /^pubKeyJwk: \{.*\},$/.test(pubLinha), pubLinha.slice(0, 60));
    ok('…e a linha pública NÃO leva a parte privada junto',
       !/"d"\s*:/.test(pubLinha), 'vazou d');

    // ── Emitir ───────────────────────────────────────────────────────
    await page.selectOption('#plano', 'anual');
    await page.fill('#clube', 'clube-do-teste');
    await page.click('#btn-emitir');
    await page.waitForFunction(() => /emitido/i.test(document.getElementById('msg-emitir').textContent),
                               { timeout: 10000 });
    const saida = await msg(page, 'out-codigo');
    const codigo = (saida.match(/GKH2\.[A-Za-z0-9_.-]+/) || [''])[0];
    ok('emite um código no formato novo', codigo.startsWith('GKH2.'), codigo.slice(0, 40));
    ok('a mensagem vem pronta para o WhatsApp, com o que fazer no app',
       /Assinatura/.test(saida) && /12 meses/.test(saida), saida.slice(0, 80));

    // Sem código de clube, a licença circula — e isso tem que estar dito.
    await page.fill('#clube', '');
    await page.click('#btn-emitir');
    await page.waitForTimeout(400);
    const semClube = await msg(page, 'msg-emitir');
    ok('sem código do clube, a ferramenta avisa que serve em qualquer clube',
       /qualquer clube/i.test(semClube), semClube);

    // ── Conferir ─────────────────────────────────────────────────────
    await page.fill('#conf-in', codigo);
    await page.click('#btn-conferir');
    await page.waitForTimeout(300);
    const conf = await msg(page, 'msg-conf');
    ok('conferir um código legítimo diz que vale, com plano e clube',
       /válido/i.test(conf) && /anual/.test(conf) && /clube-do-teste/.test(conf), conf);

    await page.fill('#conf-in', codigo.slice(0, -3) + 'xyz');
    await page.click('#btn-conferir');
    await page.waitForTimeout(300);
    const confRuim = await msg(page, 'msg-conf');
    ok('conferir um código adulterado diz que NÃO vale',
       /N(Ã|A)O vale/i.test(confRuim), confRuim);
    ok('…e explica o motivo', /assinatura/i.test(confRuim), confRuim);

    ok('nenhum erro de JavaScript na ferramenta', erros.length === 0, erros.join(' | ') || 'nenhum');

    // ── PONTA A PONTA: a ferramenta emite, o app aceita ──────────────
    // Pega a chave pública desta sessão da ferramenta, instala no app e
    // ativa com o código que a ferramenta acabou de produzir.
    const pubJwk = await page.evaluate(() => chave.pub);
    await page.close();
    await ctx.close();

    const { page: app } = await abrirApp(browser, { semear: semente({ goleiras: 1, partidas: 1 }), reducedMotion: 'reduce' });
    const r = await app.evaluate(async (a) => {
      BILLING.pubKeyJwk = a.pub;
      window._subPubKeyCache = null;
      const s = JSON.parse(localStorage.getItem('gkhub_club_settings') || '{}');
      delete s.sub; localStorage.setItem('gkhub_club_settings', JSON.stringify(s));
      _subInit();
      // o código de teste foi emitido para 'clube-do-teste'
      localStorage.setItem('gkhub_club_key', 'clube-do-teste');
      return await _subApplyCode(a.cod);
    }, { pub: pubJwk, cod: codigo });

    ok('PONTA A PONTA: o código da ferramenta é aceito pelo app',
       r.ok === true, JSON.stringify(r));
    ok('…pelo plano certo', r.plan === 'anual', JSON.stringify(r));
    await app.close();
  } finally {
    await browser.close();
  }
  return ok;
};
