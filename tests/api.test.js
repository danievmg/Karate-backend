// Testa a API inteira num banco temporário. Uso: npm test
// Por padrão sobe um Postgres embutido em memória; com TEST_DATABASE_URL usa o banco indicado.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

const emails = [];
let prisma, servidor, base, pg;

const sufixo = Date.now();
const mail = (n) => `${n}.${sufixo}@teste.com`;

async function api(metodo, rota, { token, body } = {}) {
  const r = await fetch(base + rota, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: await r.json().catch(() => null) };
}
const ultimoCodigo = (email) => emails.filter((e) => e.includes(email)).at(-1).match(/\| (\d{6}) é/)[1];

async function criarConta(nome) {
  const email = mail(nome);
  const c = await api('POST', '/cadastro', { body: { nome, email, senha: 'senha-boa-1' } });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const r = await api('POST', '/verificar-email', { body: { email, codigo: ultimoCodigo(email) } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { token: r.body.token, email, id: r.body.usuario.id };
}

before(async () => {
  let url = process.env.TEST_DATABASE_URL;
  if (!url) {
    const { PGlite } = await import('@electric-sql/pglite');
    const { PGLiteSocketServer } = await import('@electric-sql/pglite-socket');
    const db = await PGlite.create();
    pg = new PGLiteSocketServer({ db, port: 5499, host: '127.0.0.1', maxConnections: 10 });
    await pg.start();
    url = 'postgresql://postgres:postgres@127.0.0.1:5499/postgres?sslmode=disable&connection_limit=1&pgbouncer=true';
  }
  Object.assign(process.env, {
    DATABASE_URL: url, DIRECT_URL: '', JWT_SECRET: 'x'.repeat(40), GOOGLE_CLIENT_ID: 'teste.apps.googleusercontent.com',
    ADMIN_EMAIL: mail('chefe'), RESEND_API_KEY: '', SMTP_USER: '', SMTP_PASS: '', NODE_ENV: 'test',
  });
  await new Promise((ok, erro) => {
    const p = spawn(process.execPath, [path.join(__dirname, '../scripts/migrar.js')], { stdio: ['ignore', 'ignore', 'inherit'] });
    p.on('exit', (c) => (c ? erro(new Error('migração falhou')) : ok()));
  });

  const info = console.info;
  console.info = (m, ...r) => (String(m).includes('[email de teste]') ? emails.push(m) : info(m, ...r));
  // Google falso: o "credential" é o próprio perfil em JSON
  require('google-auth-library').OAuth2Client.prototype.verifyIdToken = async ({ idToken, audience }) => {
    assert.equal(audience, process.env.GOOGLE_CLIENT_ID);
    if (!idToken.startsWith('{')) throw new Error('assinatura inválida');
    return { getPayload: () => JSON.parse(idToken) };
  };
  prisma = require('../src/prisma');
  await new Promise((ok) => { servidor = require('../server').listen(0, ok); });
  base = `http://127.0.0.1:${servidor.address().port}/api`;
});

after(async () => {
  servidor?.close();
  await prisma?.$disconnect();
  await pg?.stop();
});

const google = (sub, email, extra) =>
  api('POST', '/login/google', { body: { credential: JSON.stringify({ sub, email, email_verified: true, name: 'Pessoa Google', ...extra }) } });

test('rotas exigem login e token falso não entra', async () => {
  for (const r of ['/atletas', '/eventos', '/dojos', '/vinculos', '/usuarios', '/pontuacoes/kata', '/me']) {
    assert.equal((await api('GET', r)).status, 401, r);
  }
  const falso = require('jsonwebtoken').sign({ id: 1, role: 'admin' }, '223155ç');
  assert.equal((await api('GET', '/usuarios', { token: falso })).status, 401);
});

test('cadastro: confirma o e-mail por código antes de entrar', async () => {
  const email = mail('novo');
  await api('POST', '/cadastro', { body: { nome: 'Novo', email, senha: 'senha-boa-1' } });
  const login = await api('POST', '/login', { body: { email: email.toUpperCase(), senha: 'senha-boa-1' } });
  assert.equal(login.status, 403);
  assert.equal(login.body.verificar, true);
  const certo = ultimoCodigo(email);
  const errado = certo === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) {
    assert.equal((await api('POST', '/verificar-email', { body: { email, codigo: errado } })).status, 400);
  }
  // depois de 5 erros nem o código certo vale
  assert.equal((await api('POST', '/verificar-email', { body: { email, codigo: certo } })).status, 400);
  assert.equal((await api('POST', '/cadastro', { body: { nome: 'Outro', email, senha: 'senha-boa-2' } })).status, 409);
});

test('esqueci a senha: troca, derruba sessões antigas e o código só vale uma vez', async () => {
  const u = await criarConta('esquecido');
  await api('POST', '/esqueci-senha', { body: { email: u.email } });
  const codigo = ultimoCodigo(u.email);
  const r = await api('POST', '/redefinir-senha', { body: { email: u.email, codigo, senha: 'outra-senha-1' } });
  assert.equal(r.status, 200);
  assert.equal((await api('GET', '/me', { token: u.token })).status, 401);
  assert.equal((await api('GET', '/me', { token: r.body.token })).status, 200);
  assert.equal((await api('POST', '/redefinir-senha', { body: { email: u.email, codigo, senha: 'outra-senha-2' } })).status, 400);
  assert.equal((await api('POST', '/login', { body: { email: u.email, senha: 'senha-boa-1' } })).status, 401);
  assert.equal((await api('POST', '/login', { body: { email: u.email, senha: 'outra-senha-1' } })).status, 200);
  const inexistente = await api('POST', '/esqueci-senha', { body: { email: mail('ninguem') } });
  assert.equal(inexistente.status, 200);
});

test('login com Google: cria, reconhece e protege contas', async () => {
  const email = mail('google');
  const a = await google(`g-${sufixo}`, email);
  assert.equal(a.status, 200, JSON.stringify(a.body));
  const b = await google(`g-${sufixo}`, email);
  assert.equal(b.body.usuario.id, a.body.usuario.id);
  assert.equal((await google('g-outro', email)).status, 409);
  assert.equal((await google('g-x', mail('x'), { email_verified: false })).status, 401);
  assert.equal((await api('POST', '/login/google', { body: { credential: 'x'.repeat(30) } })).status, 401);
  // conta só-Google não entra com senha
  assert.equal((await api('POST', '/login', { body: { email, senha: 'qualquer-uma' } })).status, 401);

  // alguém criou conta com o e-mail da vítima sem confirmar: o Google assume e a senha morre
  const vitima = mail('vitima');
  await api('POST', '/cadastro', { body: { nome: 'Invasor', email: vitima, senha: 'senha-invasor' } });
  assert.equal((await google(`g-v-${sufixo}`, vitima)).status, 200);
  assert.equal((await api('POST', '/login', { body: { email: vitima, senha: 'senha-invasor' } })).status, 401);
});

test('cada mestre controla só os próprios alunos', async () => {
  const [a, b, aluno, pai] = [await criarConta('mestre-a'), await criarConta('mestre-b'), await criarConta('aluno'), await criarConta('pai')];
  const semDojo = await api('POST', '/atletas', { token: a.token, body: { nome: 'Cedo demais' } });
  assert.equal(semDojo.status, 400);

  const dojoA = (await api('POST', '/dojos', { token: a.token, body: { nome: 'Dojo A', logo_url: '' } })).body.dojo;
  const dojoB = (await api('POST', '/dojos', { token: b.token, body: { nome: 'Dojo B' } })).body.dojo;

  // aluno já com conta é ligado na hora; o outro, quando criar a conta
  const ficha = await api('POST', '/atletas', { token: a.token, body: { nome: 'ANA', faixa: 'verde', peso: 50.5, data_nascimento: '2010-05-01', email: aluno.email } });
  assert.equal(ficha.status, 201, JSON.stringify(ficha.body));
  assert.equal(ficha.body.usuario_id, aluno.id);
  assert.equal(ficha.body.email_enviado, true);
  const futuro = await api('POST', '/atletas', { token: a.token, body: { nome: 'BIA', email: mail('futura') } });
  assert.equal(futuro.body.usuario_id, null);
  const futura = await criarConta('futura');
  assert.deepEqual((await api('GET', '/atletas', { token: futura.token })).body.map((x) => x.nome), ['BIA']);

  const fichaB = await api('POST', '/atletas', { token: b.token, body: { nome: 'CAIO' } });
  const nomes = async (t) => (await api('GET', '/atletas', { token: t })).body.map((x) => x.nome);
  assert.deepEqual(await nomes(a.token), ['ANA', 'BIA']);
  assert.deepEqual(await nomes(b.token), ['CAIO']);
  assert.deepEqual(await nomes(aluno.token), ['ANA']);
  assert.deepEqual(await nomes(pai.token), []);

  // mestre B não lê, edita, apaga, rouba nem lança nota para aluno de A
  const id = ficha.body.id;
  assert.equal((await api('GET', `/atletas/${id}`, { token: b.token })).status, 404);
  assert.equal((await api('PUT', `/atletas/${id}`, { token: b.token, body: { nome: 'ANA', dojo_id: dojoB.id } })).status, 404);
  assert.equal((await api('DELETE', `/atletas/${id}`, { token: b.token })).status, 404);
  assert.equal((await api('POST', '/atletas', { token: b.token, body: { nome: 'INTRUSO', dojo_id: dojoA.id } })).status, 403);
  assert.equal((await api('PUT', `/atletas/${fichaB.body.id}`, { token: b.token, body: { nome: 'CAIO', dojo_id: dojoA.id } })).status, 403);
  const luta = { atleta_id: id, data: '2026-12-14', ippon: 1, waza_ari: 2, yuko: 1, pontos_totais: 999, resultado: 'vitoria' };
  assert.equal((await api('POST', '/pontuacoes/kumite', { token: b.token, body: luta })).status, 404);

  // mestre A lança; o total é calculado no servidor
  const kumite = await api('POST', '/pontuacoes/kumite', { token: a.token, body: luta });
  assert.equal(kumite.status, 201, JSON.stringify(kumite.body));
  assert.equal(kumite.body.pontos_totais, 8);
  const evento = await api('POST', '/eventos', { token: a.token, body: { nome: 'COPA', tipo: 'treino', data: '2026-12-20' } });
  assert.equal(evento.status, 201);
  const kata = await api('POST', '/pontuacoes/kata', { token: a.token, body: { atleta_id: id, evento_id: evento.body.id, data: '2026-12-14', nota_tecnica: '7.5', nota_atletica: '8' } });
  assert.equal(kata.body.nota_final, 7.75);
  assert.equal((await api('PUT', `/pontuacoes/kata/${kata.body.id}`, { token: b.token, body: { atleta_id: fichaB.body.id, data: '2026-12-14' } })).status, 404);
  assert.equal((await api('POST', '/pontuacoes/kata', { token: b.token, body: { atleta_id: fichaB.body.id, evento_id: evento.body.id, data: '2026-12-14' } })).status, 400);
  assert.equal((await api('DELETE', `/eventos/${evento.body.id}`, { token: b.token })).status, 404);
  assert.deepEqual((await api('GET', '/pontuacoes/kata', { token: b.token })).body, []);

  // aluno só lê
  assert.equal((await api('GET', `/pontuacoes/kumite?atleta_id=${id}`, { token: aluno.token })).body.length, 1);
  assert.equal((await api('POST', '/pontuacoes/kumite', { token: aluno.token, body: luta })).status, 403);
  assert.equal((await api('PUT', `/atletas/${id}`, { token: aluno.token, body: { nome: 'EU' } })).status, 403);
  assert.equal((await api('DELETE', `/pontuacoes/kumite/${kumite.body.id}`, { token: aluno.token })).status, 403);

  // responsável: só enxerga depois de vinculado, e para de ver ao desvincular
  const vinc = { atleta_id: id, responsavel_email: pai.email, parentesco: 'Pai/Mãe' };
  assert.equal((await api('POST', '/vinculos', { token: b.token, body: vinc })).status, 404);
  assert.equal((await api('POST', '/vinculos', { token: aluno.token, body: vinc })).status, 201);
  assert.equal((await api('POST', '/vinculos', { token: a.token, body: vinc })).status, 409);
  assert.deepEqual(await nomes(pai.token), ['ANA']);
  assert.equal((await api('POST', '/vinculos', { token: pai.token, body: { ...vinc, responsavel_email: b.email } })).status, 403);
  const [v] = (await api('GET', '/vinculos', { token: pai.token })).body;
  assert.equal((await api('DELETE', `/vinculos/${v.id}`, { token: b.token })).status, 404);
  assert.equal((await api('DELETE', `/vinculos/${v.id}`, { token: pai.token })).status, 200);
  assert.deepEqual(await nomes(pai.token), []);

  // apagar o evento mantém a nota
  assert.equal((await api('DELETE', `/eventos/${evento.body.id}`, { token: a.token })).status, 200);
  const [nota] = (await api('GET', '/pontuacoes/kata', { token: a.token })).body;
  assert.equal(nota.evento_id, null);
});

test('pedido de entrada, papéis e saída do dojo', async () => {
  const [mestre, x, y] = [await criarConta('mestre-c'), await criarConta('pessoa-x'), await criarConta('pessoa-y')];
  const dojo = (await api('POST', '/dojos', { token: mestre.token, body: { nome: 'Dojo C' } })).body.dojo;
  for (const p of [x, y]) assert.equal((await api('POST', `/dojos/${dojo.id}/solicitar`, { token: p.token })).status, 201);
  assert.equal((await api('POST', `/dojos/${dojo.id}/solicitar`, { token: x.token })).status, 409);
  assert.ok(emails.at(-1).includes(mestre.email));

  const painel = async () => (await api('GET', '/dojos/gerenciar', { token: mestre.token })).body.dojos[0].membros;
  const membro = async (u) => (await painel()).find((m) => m.usuario.id === u.id);
  const mx = await membro(x), my = await membro(y);
  assert.equal((await api('PUT', `/dojos/solicitacoes/${mx.id}`, { token: x.token, body: { status: 'ACEITO' } })).status, 403);
  assert.equal((await api('PUT', `/dojos/solicitacoes/${mx.id}`, { token: mestre.token, body: { status: 'ACEITO' } })).status, 200);
  assert.equal((await api('PUT', `/dojos/solicitacoes/${mx.id}`, { token: mestre.token, body: { status: 'RECUSADO' } })).status, 409);
  assert.equal((await api('PUT', `/dojos/solicitacoes/${my.id}`, { token: mestre.token, body: { status: 'RECUSADO' } })).status, 200);
  assert.equal((await api('POST', `/dojos/${dojo.id}/solicitar`, { token: y.token })).status, 429);

  const atletas = (await api('GET', '/atletas', { token: mestre.token })).body;
  assert.deepEqual(atletas.map((a) => a.nome), ['pessoa-x']);

  // mesário lança nota, mas não cadastra aluno nem apaga nota
  assert.equal((await api('PUT', `/dojos/${dojo.id}/membros/${mx.id}`, { token: x.token, body: { papel: 'ADMIN' } })).status, 403);
  assert.equal((await api('PUT', `/dojos/${dojo.id}/membros/${mx.id}`, { token: mestre.token, body: { papel: 'MESARIO' } })).status, 200);
  const nota = await api('POST', '/pontuacoes/kata', { token: x.token, body: { atleta_id: atletas[0].id, data: '2026-12-14', nota_tecnica: 6, nota_atletica: 6 } });
  assert.equal(nota.status, 201);
  assert.equal((await api('POST', '/atletas', { token: x.token, body: { nome: 'NAO', dojo_id: dojo.id } })).status, 403);
  assert.equal((await api('DELETE', `/pontuacoes/kata/${nota.body.id}`, { token: x.token })).status, 403);

  // o dojo nunca fica sem mestre
  const mm = await membro(mestre);
  assert.equal((await api('PUT', `/dojos/${dojo.id}/membros/${mm.id}`, { token: mestre.token, body: { papel: 'ALUNO' } })).status, 409);
  assert.equal((await api('DELETE', `/dojos/${dojo.id}/membros/${mm.id}`, { token: mestre.token })).status, 409);
  assert.equal((await api('DELETE', `/dojos/${dojo.id}`, { token: mestre.token })).status, 409);

  // saiu do dojo: perde o acesso na hora, a ficha fica com o mestre
  assert.equal((await api('DELETE', `/dojos/${dojo.id}/membros/${mx.id}`, { token: x.token })).status, 200);
  assert.deepEqual((await api('GET', '/atletas', { token: x.token })).body, []);
  assert.equal((await api('GET', '/atletas', { token: mestre.token })).body.length, 1);
});

test('admin: ADMIN_EMAIL vira admin e importa atletas antigos', async () => {
  const chefe = await criarConta('chefe');
  assert.equal((await api('GET', '/me', { token: chefe.token })).body.role, 'admin');
  const comum = await criarConta('comum');
  assert.equal((await api('GET', '/usuarios', { token: comum.token })).status, 403);

  await prisma.atleta.create({ data: { nome: 'ANTIGO' } });
  const dojo = (await api('POST', '/dojos', { token: chefe.token, body: { nome: 'Dojo Chefe' } })).body.dojo;
  assert.equal((await api('POST', `/dojos/${dojo.id}/importar-sem-dojo`, { token: comum.token })).status, 403);
  assert.ok((await api('GET', '/dojos/gerenciar', { token: chefe.token })).body.sem_dojo >= 1);
  assert.equal((await api('POST', `/dojos/${dojo.id}/importar-sem-dojo`, { token: chefe.token })).status, 200);
  assert.equal(await prisma.atleta.count({ where: { nome: 'ANTIGO', dojo_id: dojo.id } }), 1);

  const usuarios = (await api('GET', '/usuarios', { token: chefe.token })).body;
  assert.ok(usuarios.every((u) => !('senha' in u)));
  assert.equal((await api('DELETE', `/usuarios/${chefe.id}`, { token: chefe.token })).status, 400);
  assert.equal((await api('DELETE', `/usuarios/${comum.id}`, { token: chefe.token })).status, 200);
  assert.equal((await api('GET', '/me', { token: comum.token })).status, 401);
});

test('dados inválidos dão 400 com explicação, não 500', async () => {
  const u = await criarConta('invalido');
  await api('POST', '/dojos', { token: u.token, body: { nome: 'Dojo I' } });
  for (const [rota, body] of [
    ['/atletas', { nome: '' }], ['/atletas', { nome: 'Ok', peso: 'abc' }], ['/eventos', { nome: 'Ok', data: 'ontem' }],
    ['/eventos', { nome: 'Ok', data: null }], ['/pontuacoes/kata', {}], ['/dojos', { nome: 'Ok', logo_url: 'javascript:alert(1)' }],
  ]) {
    const r = await api('POST', rota, { token: u.token, body });
    assert.equal(r.status, 400, `${rota} ${JSON.stringify(r)}`);
    assert.ok(r.body.error);
  }
  assert.equal((await api('GET', '/atletas/abc', { token: u.token })).status, 400);
});

test('chamada, metas e tipo da avaliação respeitam o dojo', async () => {
  const [a, b, aluno] = [await criarConta('prof-a'), await criarConta('prof-b'), await criarConta('treinando')];
  const dojo = (await api('POST', '/dojos', { token: a.token, body: { nome: 'Dojo P' } })).body.dojo;
  await api('POST', '/dojos', { token: b.token, body: { nome: 'Dojo Q' } });
  const at = (await api('POST', '/atletas', { token: a.token, body: { nome: 'DUDA', email: aluno.email } })).body;
  const deB = (await api('POST', '/atletas', { token: b.token, body: { nome: 'EVA' } })).body;

  const chamada = (presente, extra = []) => ({ dojo_id: dojo.id, data: '2026-12-14', presencas: [{ atleta_id: at.id, presente }, ...extra] });
  assert.equal((await api('PUT', '/presencas', { token: b.token, body: chamada(true) })).status, 403);
  assert.equal((await api('PUT', '/presencas', { token: aluno.token, body: chamada(true) })).status, 403);
  assert.equal((await api('PUT', '/presencas', { token: a.token, body: chamada(true, [{ atleta_id: deB.id, presente: true }]) })).status, 400);
  assert.equal((await api('PUT', '/presencas', { token: a.token, body: chamada(true) })).status, 200);
  assert.equal((await api('PUT', '/presencas', { token: a.token, body: chamada(false) })).status, 200);
  const lista = (await api('GET', `/presencas?dojo_id=${dojo.id}&data=2026-12-14`, { token: a.token })).body;
  assert.deepEqual(lista.map((p) => [p.atleta_id, p.presente, p.data.slice(0, 10)]), [[at.id, false, '2026-12-14']]);
  assert.equal((await api('GET', '/presencas', { token: aluno.token })).body.length, 1);
  assert.equal((await api('GET', '/presencas', { token: b.token })).body.length, 0);

  const meta = { atleta_id: at.id, indicador: 'media_kata', alvo: 8, prazo: '2027-06-01' };
  assert.equal((await api('POST', '/metas', { token: aluno.token, body: meta })).status, 403);
  assert.equal((await api('POST', '/metas', { token: b.token, body: meta })).status, 404);
  assert.equal((await api('POST', '/metas', { token: a.token, body: { ...meta, alvo: 11 } })).status, 400);
  const criada = await api('POST', '/metas', { token: a.token, body: meta });
  assert.equal(criada.status, 201);
  assert.equal((await api('GET', `/metas?atleta_id=${at.id}`, { token: aluno.token })).body.length, 1);
  assert.equal((await api('DELETE', `/metas/${criada.body.id}`, { token: b.token })).status, 404);
  assert.equal((await api('DELETE', `/metas/${criada.body.id}`, { token: a.token })).status, 200);

  // sem evento vale o tipo do formulário; com evento, o tipo do evento
  const evento = (await api('POST', '/eventos', { token: a.token, body: { nome: 'TORNEIO', tipo: 'competicao', data: '2026-12-14' } })).body;
  const kata = (extra) => api('POST', '/pontuacoes/kata', { token: a.token, body: { atleta_id: at.id, data: '2026-12-14', nota_tecnica: 7, nota_atletica: 7, ...extra } });
  assert.equal((await kata({ tipo_evento: 'competicao' })).body.tipo, 'competicao');
  assert.equal((await kata({})).body.tipo, 'treino');
  assert.equal((await kata({ tipo_evento: 'treino', evento_id: evento.id })).body.tipo, 'competicao');
});
