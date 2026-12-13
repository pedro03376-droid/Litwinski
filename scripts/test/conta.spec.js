/*
 * Entrar e cadastrar.
 *
 * O cadastro fazia POST para o backend do Render, que hiberna no plano
 * gratuito: depois de preencher tudo, o técnico ficava ~50 segundos
 * olhando "Criando..." sem explicação. É a irmã do bug de login da v184,
 * e esta passou despercebida.
 *
 * O app é local-first — abrir um clube nunca precisou de servidor. Agora
 * o cadastro é local e instantâneo, e isso resolve de uma vez a lentidão
 * e o acesso para quem não tem conta Google.
 */
const playwright = require('playwright');
const { abrirNavegador, abrirApp, assentar, criarChecks } = require('./harness');

// App sem sessão: a tela de login aparece de verdade.
function semSessao() {
  return function () {
    localStorage.clear();
    localStorage.setItem('gkhub_onboarded', '1');
    localStorage.setItem('gkhub_welcome_seen', '1');
  };
}

module.exports = async function () {
  const ok = criarChecks();
  const browser = await abrirNavegador(playwright);
  try {
    const { page, erros } = await abrirApp(browser, { semear: semSessao(), reducedMotion: 'reduce' });

    // ── A senha exige letras E números ───────────────────────────────
    const regras = await page.evaluate(() => {
      const casos = [
        ['curta1', 'curta demais'], ['abcdefgh', 'só letras'], ['12345678', 'só números'],
        ['11111111', 'caractere repetido'], ['tecnico2026', 'válida'],
      ];
      return casos.map(([pw, rot]) => ({ pw, rot, problema: _senhaProblema(pw) }));
    });
    const recusadas = regras.filter(r => r.rot !== 'válida');
    ok('senha curta, só letras, só números e repetida são recusadas',
       recusadas.every(r => !!r.problema), JSON.stringify(recusadas));
    ok('senha com letras e números é aceita',
       !regras.find(r => r.rot === 'válida').problema,
       JSON.stringify(regras.find(r => r.rot === 'válida')));
    ok('a recusa explica o que falta, não só "senha inválida"',
       recusadas.every(r => /caracteres|letra|número|repetido/i.test(r.problema)),
       JSON.stringify(recusadas.map(r => r.problema)));

    // ── Modalidade é escolhida, não digitada ─────────────────────────
    const modal = await page.evaluate(() => {
      openRegister();
      const el = document.getElementById('reg-sport');
      return { tag: el && el.tagName, opcoes: el ? [...el.options].map(o => o.value) : [] };
    });
    ok('modalidade virou seletor, não campo de texto', modal.tag === 'SELECT', JSON.stringify(modal));
    // Só futsal: oferecer uma modalidade sem referência calibrada atrás
    // dela produziria nota automática com o parâmetro errado.
    ok('só futsal é oferecido',
       modal.opcoes.length === 1 && modal.opcoes[0] === 'futsal', JSON.stringify(modal.opcoes));
    ok('e o cadastro grava exatamente isso',
       await page.evaluate(async () => {
         await criarContaLocal('Clube X', 'u1', 'Senha1234', document.getElementById('reg-sport').value);
         return JSON.parse(localStorage.getItem('gkhub_conta_local')).modalidade;
       }) === 'futsal', 'modalidade gravada');

    // ── O medidor de senha fala enquanto digita ──────────────────────
    const medidor = await page.evaluate(() => {
      const inp = document.getElementById('reg-password');
      inp.value = 'abc'; _regForcaSenha();
      const fraca = document.getElementById('reg-pw-txt').textContent;
      inp.value = 'tecnico2026!'; _regForcaSenha();
      const forte = document.getElementById('reg-pw-txt').textContent;
      return { fraca, forte, largura: document.getElementById('reg-pw-bar').style.width };
    });
    ok('o medidor diz o que falta antes de enviar',
       /caracteres|letra|número/i.test(medidor.fraca), medidor.fraca);
    ok('…e reconhece a senha forte', /forte/i.test(medidor.forte), medidor.forte);

    // ── Cadastro é INSTANTÂNEO e não toca a rede ─────────────────────
    let chamadasRede = 0;
    await page.route('**/onrender.com/**', (r) => { chamadasRede++; return r.abort('failed'); });
    const cadastro = await page.evaluate(async () => {
      document.getElementById('reg-clubname').value = 'Leoas da Serra';
      document.getElementById('reg-email').value = 'tecnico@leoas';
      document.getElementById('reg-password').value = 'tecnico2026';
      document.getElementById('reg-sport').value = 'futsal';
      const t0 = performance.now();
      await submitRegisterClub();
      const ms = Math.round(performance.now() - t0);
      return { ms, conta: !!_contaLocal(),
               usuario: (_contaLocal() || {}).usuario,
               guardouSenhaEmTexto: JSON.stringify(_contaLocal() || {}).includes('tecnico2026'),
               aviso: document.getElementById('register-success').textContent };
    });
    ok('a conta é criada', cadastro.conta && cadastro.usuario === 'tecnico@leoas', JSON.stringify(cadastro));
    // O ponto do pedido: antes isso esperava um servidor hibernando.
    ok('o cadastro é instantâneo, sem esperar servidor',
       cadastro.ms < 3000, cadastro.ms + 'ms');
    ok('…e não chama o backend', chamadasRede === 0, 'chamadas=' + chamadasRede);
    // Senha em texto puro seria indefensável mesmo numa tranca de porta.
    ok('a senha NÃO é guardada em texto puro', !cadastro.guardouSenhaEmTexto,
       JSON.stringify(cadastro.guardouSenhaEmTexto));
    ok('confirma o cadastro na tela', /conta criada/i.test(cadastro.aviso), cadastro.aviso.slice(0, 60));

    // ── Entrar sem Google ────────────────────────────────────────────
    await assentar(page, 1600);   // o cadastro fecha sozinho e volta ao login
    const acesso = await page.evaluate(() => {
      const bloco = document.getElementById('auth-local-section');
      const antes = bloco ? getComputedStyle(bloco).display : null;
      mostrarAcessoLocal();
      return { antes, depois: getComputedStyle(bloco).display };
    });
    ok('existe o caminho "entrar sem conta Google"',
       acesso.antes === 'none' && acesso.depois !== 'none', JSON.stringify(acesso));

    const errado = await page.evaluate(async () => {
      document.getElementById('auth-email').value = 'tecnico@leoas';
      document.getElementById('auth-pass').value = 'senhaerrada9';
      await authLogin();
      return { erro: document.getElementById('auth-err').textContent,
               entrou: document.getElementById('auth-overlay').classList.contains('hidden') };
    });
    ok('senha errada não entra', !errado.entrou, JSON.stringify(errado));
    ok('…e a mensagem não diz QUAL dos dois errou',
       /usuário ou senha/i.test(errado.erro), errado.erro);

    const certo = await page.evaluate(async () => {
      document.getElementById('auth-email').value = 'tecnico@leoas';
      document.getElementById('auth-pass').value = 'tecnico2026';
      const t0 = performance.now();
      await authLogin();
      return { ms: Math.round(performance.now() - t0),
               entrou: document.getElementById('auth-overlay').classList.contains('hidden'),
               sessao: JSON.parse(localStorage.getItem('gkhub_session') || 'null') };
    });
    ok('senha certa entra', certo.entrou, JSON.stringify({ entrou: certo.entrou }));
    ok('…rápido, sem rede', certo.ms < 3000, certo.ms + 'ms');
    ok('…e a sessão fica marcada como local',
       certo.sessao && certo.sessao.local === true, JSON.stringify(certo.sessao));

    // ── A página da nuvem perdeu o cartão decorativo ─────────────────
    await page.evaluate(() => navigate('config'));
    await assentar(page, 400);
    const nuvem = await page.evaluate(() => {
      const t = document.getElementById('page-config').innerText;
      return { temCartaoGoogle: /Login com Google \(Firebase Auth\)/i.test(t),
               temEstado: !!document.getElementById('sync-estado'),
               estado: (document.getElementById('sync-estado') || {}).innerText || '' };
    });
    ok('o cartão "Login com Google (Firebase Auth)" saiu da página da nuvem',
       !nuvem.temCartaoGoogle, JSON.stringify(nuvem));
    ok('…e sobrou o estado da sincronização, que é acionável',
       nuvem.temEstado && nuvem.estado.length > 0, JSON.stringify(nuvem.estado));

    ok('nenhum erro de JavaScript', erros.length === 0, erros.slice(0, 3).join(' | '));
  } finally {
    await browser.close();
  }
  return ok;
};
