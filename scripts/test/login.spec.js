/*
 * Login contra o backend — o que o treinador lê quando dá errado.
 *
 * O backend de e-mail/senha roda no plano gratuito do Render e hiberna sem
 * uso: medido, levou 52 s para acordar, devolvendo erro nesse meio-tempo.
 * O código antigo tratava QUALQUER resposta diferente de 200 como credencial
 * errada, então um servidor dormindo dizia "Email ou senha incorretos".
 * O treinador lia que errou a senha — na beira da quadra, minutos antes do
 * jogo — e ia trocar uma senha que estava certa.
 *
 * Aqui cada resposta do servidor é forjada e se confere a frase exata que
 * aparece na tela.
 */
const playwright = require('playwright');
const { abrirNavegador, abrirApp, criarChecks, semente } = require('./harness');

// Abre o app SEM sessão: assim a tela de login aparece de verdade.
function semSessao() {
  const base = semente({ goleiras: 0, partidas: 0 });
  return { arg: base.arg, fn: function (o) {
    // Reaproveita o seed normal e remove só a sessão.
    o.__semSessao = true;
    localStorage.clear();
    localStorage.setItem('gkhub_legal', JSON.stringify({ v: o.legal, at: new Date().toISOString() }));
    localStorage.setItem('gkhub_onboarded', '1');
    localStorage.setItem('gkhub_welcome_seen', '1');
  } };
}

// Faz o backend responder o que o teste quiser, sem rede de verdade.
async function backendResponde(page, resposta) {
  await page.route('**/api/v1/auth/login', async (route) => {
    if (resposta === 'timeout') { await new Promise((r) => setTimeout(r, 2000)); return route.abort('timedout'); }
    if (resposta === 'offline') return route.abort('failed');
    await route.fulfill({ status: resposta.status, contentType: 'application/json',
                          body: JSON.stringify(resposta.body || {}) });
  });
}

async function tentarEntrar(page) {
  await page.evaluate(() => {
    document.getElementById('auth-email').value = 'tecnico@clube.com';
    document.getElementById('auth-pass').value = 'senha-correta';
  });
  await page.evaluate(() => authLogin());
  await page.waitForFunction(() => {
    const e = document.getElementById('auth-err');
    return e && e.style.display === 'block';
  }, { timeout: 15000 }).catch(() => {});
  return page.evaluate(() => (document.getElementById('auth-err')?.textContent || '').trim());
}

module.exports = async function () {
  const ok = criarChecks();
  const browser = await abrirNavegador(playwright);
  try {
    const casos = [
      { nome: 'servidor hibernando (503)', resp: { status: 503 }, culpaDoUsuario: false },
      { nome: 'servidor com erro (500)',   resp: { status: 500 }, culpaDoUsuario: false },
      { nome: 'gateway caído (502)',       resp: { status: 502 }, culpaDoUsuario: false },
      { nome: 'senha realmente errada (401)', resp: { status: 401 }, culpaDoUsuario: true },
      { nome: 'acesso negado (403)',       resp: { status: 403 }, culpaDoUsuario: true },
      { nome: 'sem internet',              resp: 'offline',        culpaDoUsuario: false },
    ];

    for (const c of casos) {
      const { page } = await abrirApp(browser, { semear: semSessao(), reducedMotion: 'reduce' });
      await backendResponde(page, c.resp);
      const msg = await tentarEntrar(page);
      const culpaSenha = /senha|email/i.test(msg) && /incorret|inválid/i.test(msg);

      if (c.culpaDoUsuario) {
        ok(c.nome + ': avisa que a credencial está errada', culpaSenha, '"' + msg + '"');
      } else {
        ok(c.nome + ': NÃO culpa a senha do treinador', !culpaSenha, '"' + msg + '"');
        ok(c.nome + ': explica que o problema é do servidor',
           /servidor/i.test(msg), '"' + msg + '"');
      }
      await page.close();
    }

    // O botão não pode ficar preso em "Entrando…" para sempre.
    const { page } = await abrirApp(browser, { semear: semSessao(), reducedMotion: 'reduce' });
    await backendResponde(page, 'timeout');
    await tentarEntrar(page);
    const botao = await page.evaluate(() => {
      const b = document.getElementById('auth-login-btn');
      return { texto: (b?.textContent || '').trim(), travado: !!b?.disabled };
    });
    ok('o botão volta ao normal depois da falha, não fica preso',
       !botao.travado && /entrar/i.test(botao.texto), JSON.stringify(botao));
    await page.close();
  } finally {
    await browser.close();
  }
  return ok;
};
