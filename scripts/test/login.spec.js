/*
 * Login — e a promessa de que ele não depende de servidor nenhum.
 *
 * Histórico: o login de usuário e senha batia num backend que rodava no
 * plano gratuito do Render e hibernava. Medido, levava 52 s para acordar,
 * devolvendo erro nesse meio-tempo — e o treinador, na beira da quadra,
 * lia "email ou senha incorretos" e ia trocar uma senha que estava certa.
 *
 * O servidor saiu. O que estes testes travam é o resultado disso:
 *   1. entrar NÃO abre conexão de rede nenhuma;
 *   2. a resposta é imediata, não em dezenas de segundos;
 *   3. a mensagem distingue "não existe conta aqui" de "senha não confere";
 *   4. a senha certa entra.
 *
 * O caso 1 é o que importa: se alguém reintroduzir uma chamada de rede no
 * caminho do login, este teste cai antes de o treinador descobrir em jogo.
 */
const playwright = require('playwright');
const { abrirNavegador, abrirApp, criarChecks, semente, assentar } = require('./harness');

// Abre o app SEM sessão: assim a tela de login aparece de verdade.
function semSessao(conta) {
  const base = semente({ goleiras: 0, partidas: 0 });
  return { arg: { legal: base.arg.legal, conta: conta || null }, fn: function (o) {
    localStorage.clear();
    localStorage.setItem('gkhub_legal', JSON.stringify({ v: o.legal, at: new Date().toISOString() }));
    localStorage.setItem('gkhub_onboarded', '1');
    localStorage.setItem('gkhub_welcome_seen', '1');
    if (o.conta) localStorage.setItem('gkhub_conta_local', JSON.stringify(o.conta));
  } };
}

async function tentarEntrar(page, usuario, senha) {
  await page.evaluate((c) => {
    document.getElementById('auth-email').value = c.u;
    document.getElementById('auth-pass').value = c.s;
  }, { u: usuario, s: senha });
  const t0 = Date.now();
  await page.evaluate(() => authLogin());
  await page.waitForFunction(() => {
    const e = document.getElementById('auth-err');
    const ov = document.getElementById('auth-overlay');
    return (e && e.style.display === 'block') || (ov && ov.classList.contains('hidden'));
  }, { timeout: 15000 }).catch(() => {});
  const ms = Date.now() - t0;
  const msg = await page.evaluate(() => (document.getElementById('auth-err')?.textContent || '').trim());
  const entrou = await page.evaluate(() => !!document.getElementById('auth-overlay')?.classList.contains('hidden'));
  return { msg, ms, entrou };
}

// Cria uma conta local de verdade (com o PBKDF2 do próprio app) para o
// teste não depender de um hash escrito à mão aqui, que envelheceria.
async function contaReal(browser, usuario, senha) {
  const { page } = await abrirApp(browser, { semear: semSessao(), reducedMotion: 'reduce' });
  const conta = await page.evaluate(async (c) => {
    await criarContaLocal('Clube de Teste', c.u, c.s, 'futsal');
    return JSON.parse(localStorage.getItem('gkhub_conta_local'));
  }, { u: usuario, s: senha });
  await page.close();
  return conta;
}

module.exports = async function () {
  const ok = criarChecks();
  const browser = await abrirNavegador(playwright);
  try {
    // ── 1. Sem conta neste aparelho ────────────────────────────────
    {
      const { page } = await abrirApp(browser, { semear: semSessao(), reducedMotion: 'reduce' });
      const chamadas = [];
      page.on('request', (r) => { if (!/^(data|blob):/.test(r.url()) && !r.url().startsWith('file://')) chamadas.push(r.url()); });

      const r = await tentarEntrar(page, 'tecnico@clube.com', 'qualquer123');
      ok('sem conta: diz que não há conta aqui, não "senha errada"',
         /nenhuma conta/i.test(r.msg), '"' + r.msg + '"');
      ok('…e aponta o caminho (Google ou cadastro)',
         /google|cadastr/i.test(r.msg), '"' + r.msg + '"');
      ok('a resposta é imediata, não espera servidor acordar',
         r.ms < 3000, r.ms + 'ms');
      ok('entrar não abre conexão de rede nenhuma',
         chamadas.length === 0, chamadas.join(' | ') || 'nenhuma');
      await page.close();
    }

    // ── 2. Conta existe, senha errada ──────────────────────────────
    const conta = await contaReal(browser, 'tecnico', 'Senha1234');
    {
      const { page } = await abrirApp(browser, { semear: semSessao(conta), reducedMotion: 'reduce' });
      const chamadas = [];
      page.on('request', (r) => { if (!/^(data|blob):/.test(r.url()) && !r.url().startsWith('file://')) chamadas.push(r.url()); });

      const r = await tentarEntrar(page, 'tecnico', 'ErradaDeProposito9');
      ok('senha errada: avisa que não confere', /n(ã|a)o conferem|incorret/i.test(r.msg), '"' + r.msg + '"');
      ok('senha errada: não entra', !r.entrou, 'entrou=' + r.entrou);
      ok('senha errada: nada é enviado para fora', chamadas.length === 0, chamadas.join(' | ') || 'nenhuma');
      ok('senha errada: o campo de senha é limpo',
         (await page.evaluate(() => document.getElementById('auth-pass').value)) === '', 'campo');
      await page.close();
    }

    // ── 3. Senha certa entra ───────────────────────────────────────
    {
      const { page } = await abrirApp(browser, { semear: semSessao(conta), reducedMotion: 'reduce' });
      const chamadas = [];
      page.on('request', (r) => { if (!/^(data|blob):/.test(r.url()) && !r.url().startsWith('file://')) chamadas.push(r.url()); });

      const r = await tentarEntrar(page, 'tecnico', 'Senha1234');
      ok('senha certa: entra', r.entrou, 'msg="' + r.msg + '"');
      ok('senha certa: entra na hora', r.ms < 4000, r.ms + 'ms');
      ok('senha certa: também sem rede', chamadas.length === 0, chamadas.join(' | ') || 'nenhuma');

      await assentar(page);
      ok('senha certa: o app abre no painel, sem tela intermediária de "escolha o clube"',
         await page.evaluate(() => !document.getElementById('club-selector-overlay')), 'overlay removido');
      await page.close();
    }

    // ── 4. Maiúscula no usuário não atrapalha ──────────────────────
    {
      const { page } = await abrirApp(browser, { semear: semSessao(conta), reducedMotion: 'reduce' });
      const r = await tentarEntrar(page, '  TECNICO ', 'Senha1234');
      ok('usuário com espaço e maiúscula ainda entra', r.entrou, 'msg="' + r.msg + '"');
      await page.close();
    }
  } finally {
    await browser.close();
  }
  return ok;
};
