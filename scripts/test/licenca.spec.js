/*
 * Licença — "só o dono libera código".
 *
 * O MODELO ANTIGO NÃO CUMPRIA ISSO. O código de ativação era
 * GKH-ANUAL-<nonce>-<checksum>, e o checksum era calculado com um salt
 * escrito dentro de frontend/app.js — um arquivo que todo navegador
 * baixa. Quem abrisse o código-fonte emitia uma licença anual em dois
 * minutos. O botão "Gerar código" ficava atrás de um teste de admin, mas
 * esconder o botão não escondia a receita.
 *
 * Agora o app só CONFERE uma assinatura ECDSA P-256; quem assina é uma
 * chave privada que não está no repositório. Estes testes checam o que
 * de fato protege:
 *
 *   1. com a chave instalada, código assinado por OUTRA chave é recusado;
 *   2. mexer num caractere do código invalida a assinatura;
 *   3. o formato antigo (forjável) deixa de ser aceito;
 *   4. código emitido para o clube A não ativa o clube B;
 *   5. o mesmo código não ativa duas vezes;
 *   6. o app não contém mais função de GERAR código;
 *   7. e, enquanto a chave não estiver instalada, o dono é avisado disso
 *      com todas as letras — em vez de o app fingir que está trancado.
 *
 * Os checks 1–5 passariam "de graça" se a verificação simplesmente
 * recusasse tudo; por isso cada bloco também confirma que o código
 * LEGÍTIMO correspondente ativa.
 */
const playwright = require('playwright');
const { abrirNavegador, abrirApp, criarChecks, semente } = require('./harness');

// Gera um par de chaves e emite um código — a mesma receita de
// ferramentas/licenca.html, rodando dentro da página.
const EMISSOR = `
  window.__lic = {
    b64url(bytes) {
      let s = '';
      for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
      return btoa(s).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
    },
    async novoPar() {
      const par = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      const priv = await crypto.subtle.exportKey('jwk', par.privateKey);
      const { d, key_ops, ext, ...pub } = priv;
      return { priv, pub: { ...pub, key_ops: ['verify'], ext: true } };
    },
    async emitir(jwkPriv, plano, nonce, clube) {
      const key = await crypto.subtle.importKey('jwk', jwkPriv, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
      const dados = { p: plano, n: nonce };
      if (clube) dados.c = clube;
      const corpo = window.__lic.b64url(new TextEncoder().encode(JSON.stringify(dados)));
      const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(corpo));
      return 'GKH2.' + corpo + '.' + window.__lic.b64url(sig);
    },
  };
`;

// Põe o app num estado de teste expirado, com a chave pública instalada.
async function comChave(page, jwkPub) {
  await page.evaluate((pub) => {
    BILLING.pubKeyJwk = pub;
    // zera o cache da chave importada, senão um teste contamina o outro
    if (typeof _subPubKeyCache !== 'undefined') _subPubKeyCache = null;
    window._subPubKeyCache = null;
  }, jwkPub);
}

async function aplicar(page, codigo) {
  return page.evaluate(async (c) => {
    // começa sempre de uma assinatura limpa, para o teste medir só o código
    const s = JSON.parse(localStorage.getItem('gkhub_club_settings') || '{}');
    delete s.sub;
    localStorage.setItem('gkhub_club_settings', JSON.stringify(s));
    _subInit();
    return await _subApplyCode(c);
  }, codigo);
}

module.exports = async function () {
  const ok = criarChecks();
  const browser = await abrirNavegador(playwright);
  try {
    const { page } = await abrirApp(browser, { semear: semente({ goleiras: 2, partidas: 3 }), reducedMotion: 'reduce' });
    await page.evaluate(EMISSOR);

    // ── 0. O app ENTREGUE está trancado ─────────────────────────────
    // Os testes abaixo instalam chaves de mentira para exercitar os
    // caminhos. Estes dois olham o app como ele sai para o ar: se
    // alguém voltar pubKeyJwk para null, o buraco reabre em silêncio.
    const instalada = await page.evaluate(() => ({
      tem: !!BILLING.pubKeyJwk,
      curva: BILLING.pubKeyJwk && BILLING.pubKeyJwk.crv,
      // a chave publicada só pode CONFERIR; 'd' aqui seria a privada
      temPrivada: !!(BILLING.pubKeyJwk && BILLING.pubKeyJwk.d),
    }));
    ok('a chave pública de licença está instalada no app', instalada.tem, JSON.stringify(instalada));
    ok('…é P-256 e NÃO carrega a parte privada',
       instalada.curva === 'P-256' && !instalada.temPrivada, JSON.stringify(instalada));
    {
      const antigoReal = await page.evaluate(() => {
        const base = 'ANUAL|ZZZ999|gkhub-2026-assinatura';
        let h = 0; for (let i = 0; i < base.length; i++) h = (h * 31 + base.charCodeAt(i)) >>> 0;
        return 'GKH-ANUAL-ZZZ999-' + ('0' + (h % 1296).toString(36)).slice(-2).toUpperCase();
      });
      ok('no app de verdade, o código forjável do formato antigo não ativa mais',
         (await aplicar(page, antigoReal)).ok === false, antigoReal);
    }

    const dono   = await page.evaluate(() => window.__lic.novoPar());
    const outro  = await page.evaluate(() => window.__lic.novoPar());
    await comChave(page, dono.pub);

    const emitir = (jwk, plano, nonce, clube) =>
      page.evaluate((a) => window.__lic.emitir(a.jwk, a.plano, a.nonce, a.clube),
                    { jwk, plano, nonce: nonce, clube: clube || null });

    // ── 1. Chave certa ativa; chave de outra pessoa, não ────────────
    const legitimo = await emitir(dono.priv, 'anual', 'AAA111');
    const r1 = await aplicar(page, legitimo);
    ok('código assinado pelo dono ativa', r1.ok === true, JSON.stringify(r1));
    ok('…pelo plano certo (anual = 12 meses)',
       r1.plan === 'anual' && r1.until > Date.now() + 360 * 864e5, JSON.stringify(r1));

    const forjado = await emitir(outro.priv, 'anual', 'BBB222');
    const r2 = await aplicar(page, forjado);
    ok('código assinado por OUTRA chave é recusado', r2.ok === false, JSON.stringify(r2));

    // ── 2. Adulteração ──────────────────────────────────────────────
    // Troca "mensal" por "anual" no corpo mantendo a assinatura antiga:
    // é exatamente o que alguém tentaria fazer com um código mensal.
    const mensal = await emitir(dono.priv, 'mensal', 'CCC333');
    const rMensal = await aplicar(page, mensal);
    ok('código mensal legítimo ativa 1 mês',
       rMensal.ok === true && rMensal.plan === 'mensal', JSON.stringify(rMensal));

    const adulterado = await page.evaluate((orig) => {
      const p = orig.split('.');
      const dados = JSON.parse(atob(p[1].replace(/-/g, '+').replace(/_/g, '/')));
      dados.p = 'anual';
      const novo = btoa(JSON.stringify(dados)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      return p[0] + '.' + novo + '.' + p[2];   // assinatura antiga, corpo novo
    }, mensal);
    const r3 = await aplicar(page, adulterado);
    ok('trocar "mensal" por "anual" no código invalida a assinatura', r3.ok === false, JSON.stringify(r3));

    const mexido = legitimo.slice(0, -2) + (legitimo.slice(-1) === 'A' ? 'B' : 'A');
    ok('mudar um caractere da assinatura invalida o código',
       (await aplicar(page, mexido)).ok === false, 'caractere trocado');

    // ── 3. Formato antigo morre quando a chave está instalada ───────
    // Reproduz o cálculo antigo aqui para provar que ele era forjável.
    const antigo = await page.evaluate(() => {
      const planToken = 'ANUAL';
      const nonce = 'DDD444';
      const base = planToken + '|' + nonce + '|gkhub-2026-assinatura';
      let h = 0; for (let i = 0; i < base.length; i++) h = (h * 31 + base.charCodeAt(i)) >>> 0;
      const chk = ('0' + (h % 1296).toString(36)).slice(-2).toUpperCase();
      return 'GKH-' + planToken + '-' + nonce + '-' + chk;
    });
    ok('com a chave instalada, o código do formato antigo é recusado',
       (await aplicar(page, antigo)).ok === false, antigo);

    // Controle negativo: SEM a chave instalada ele ainda é aceito — é o
    // estado de hoje, e é justamente por isso que a chave precisa entrar.
    await page.evaluate(() => { BILLING.pubKeyJwk = null; window._subPubKeyCache = null; });
    ok('sem a chave instalada, o formato antigo ainda passa (por isso o aviso existe)',
       (await aplicar(page, antigo)).ok === true, antigo);
    await comChave(page, dono.pub);

    // ── 4. Código amarrado a um clube ───────────────────────────────
    const meuClube = await page.evaluate(() => _cloudClubKey());
    const paraMim  = await emitir(dono.priv, 'anual', 'EEE555', meuClube);
    ok('código emitido para este clube ativa', (await aplicar(page, paraMim)).ok === true, meuClube);

    const paraOutro = await emitir(dono.priv, 'anual', 'FFF666', 'clube-de-outra-pessoa');
    const r4 = await aplicar(page, paraOutro);
    ok('código emitido para outro clube NÃO ativa aqui', r4.ok === false, JSON.stringify(r4));
    ok('…e a mensagem explica o motivo', /outro clube/i.test(r4.msg || ''), r4.msg);

    // ── 5. Um código, uma ativação ──────────────────────────────────
    const reuso = await page.evaluate(async (c) => {
      const s = JSON.parse(localStorage.getItem('gkhub_club_settings') || '{}');
      delete s.sub; localStorage.setItem('gkhub_club_settings', JSON.stringify(s));
      _subInit();
      const a = await _subApplyCode(c);
      const b = await _subApplyCode(c);
      return { a, b };
    }, legitimo);
    ok('o mesmo código não ativa duas vezes',
       reuso.a.ok === true && reuso.b.ok === false, JSON.stringify(reuso));
    ok('…e diz que já foi usado', /já foi usado/i.test(reuso.b.msg || ''), reuso.b.msg);

    // ── 6. O app não gera código ────────────────────────────────────
    const geradores = await page.evaluate(() => ({
      gerar: typeof window.gerarCodigoAssinatura,
      gen: typeof window._subGenCode,
    }));
    ok('o app não tem mais função de gerar código de licença',
       geradores.gerar === 'undefined' && geradores.gen === 'undefined', JSON.stringify(geradores));

    // ── 7. O dono é avisado enquanto a tranca não está instalada ────
    const aviso = await page.evaluate(() => {
      BILLING.pubKeyJwk = null; window._subPubKeyCache = null;
      window._isAdmin = () => true;
      const semChave = _subBodyHTML(false);
      BILLING.pubKeyJwk = { kty: 'EC' };
      const comChave = _subBodyHTML(false);
      return { semChave, comChave };
    });
    ok('sem a chave, o painel do dono avisa que a tranca não está instalada',
       /ainda não foi instalada/i.test(aviso.semChave), 'aviso ausente');
    ok('…e explica que hoje qualquer pessoa consegue gerar um código',
       /qualquer pessoa/i.test(aviso.semChave), 'explicação ausente');
    ok('com a chave, o aviso some', !/ainda não foi instalada/i.test(aviso.comChave), 'aviso teimoso');
    ok('o painel do dono não mostra botão de gerar',
       !/Gerar Mensal|Gerar Anual/.test(aviso.comChave), 'botão ainda existe');

    // ── Controle negativo do próprio teste ──────────────────────────
    // Se a verificação simplesmente recusasse tudo, os checks acima
    // passariam sem proteger nada. Este confirma que o caminho feliz
    // continua funcionando com a chave instalada.
    await page.evaluate(() => { BILLING.pubKeyJwk = null; window._subPubKeyCache = null; });
    await comChave(page, dono.pub);
    const ultimo = await emitir(dono.priv, 'mensal', 'GGG777');
    ok('fecho: com a chave instalada, um código legítimo ainda ativa',
       (await aplicar(page, ultimo)).ok === true, 'caminho feliz');

    const erros = await page.evaluate(() => (window.__erros || []).length);
    ok('nenhum erro de JavaScript', erros === 0, 'erros=' + erros);

    await page.close();
  } finally {
    await browser.close();
  }
  return ok;
};
