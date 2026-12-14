const { Router } = require('express');
const { rateLimit } = require('express-rate-limit');
const prisma = require('../prisma');
const v = require('../validacao');
const { HttpErro } = require('../erros');
const { ehGestor, ehMestre, filtroAtletas, buscarAtleta, exigir } = require('../permissoes');
const { buscarPorEmail, entrarComoAluno } = require('../contas');
const { emailAluno } = require('../email');

const rota = Router();
const comDojo = { dojo: { select: { id: true, nome: true } } };

// Cadastrar aluno manda e-mail: limita por usuário para ninguém usar o sistema para spam
const limiteCadastro = rateLimit({
  windowMs: 60 * 60 * 1000, limit: 200, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => `u${req.usuario.id}`,
  message: { error: 'Muitos cadastros em pouco tempo. Tente mais tarde.' },
});

rota.get('/', async (req, res) => {
  res.json(await prisma.atleta.findMany({ where: filtroAtletas(req.usuario), include: comDojo, orderBy: { nome: 'asc' } }));
});

rota.get('/:id', async (req, res) => {
  const { id } = await buscarAtleta(req.usuario, v.id.parse(req.params.id));
  res.json(await prisma.atleta.findUnique({ where: { id }, include: comDojo }));
});

// Se o e-mail já tem conta confirmada, liga a ficha a ela; senão, liga quando a pessoa criar a conta.
async function contaDoEmail(email) {
  const conta = email ? await buscarPorEmail(email) : null;
  return conta?.email_verificado ? conta : null;
}

async function avisar(atleta, conta) {
  if (!atleta.email || !atleta.dojo) return undefined;
  return emailAluno(atleta.email, atleta.nome, atleta.dojo.nome, !!conta);
}

rota.post('/', limiteCadastro, async (req, res) => {
  const dados = v.atleta.parse(req.body);
  const { dojosGestao } = req.usuario;
  if (!dados.dojo_id && dojosGestao.length === 1) dados.dojo_id = dojosGestao[0];
  if (!dados.dojo_id) {
    throw new HttpErro(400, dojosGestao.length ? 'Escolha o dojo do aluno.' : 'Crie um dojo antes de cadastrar alunos.');
  }
  exigir(ehGestor(req.usuario, dados.dojo_id));

  const conta = await contaDoEmail(dados.email);
  const atleta = await prisma.$transaction(async (tx) => {
    const novo = await tx.atleta.create({ data: { ...dados, usuario_id: conta?.id ?? null }, include: comDojo });
    if (conta) await entrarComoAluno(tx, dados.dojo_id, conta.id);
    return novo;
  });
  res.status(201).json({ ...atleta, email_enviado: await avisar(atleta, conta) });
});

rota.put('/:id', limiteCadastro, async (req, res) => {
  const atual = await buscarAtleta(req.usuario, v.id.parse(req.params.id));
  exigir(ehGestor(req.usuario, atual.dojo_id));
  const dados = v.atleta.parse(req.body);
  dados.dojo_id ??= atual.dojo_id;
  if (dados.dojo_id !== atual.dojo_id) exigir(ehGestor(req.usuario, dados.dojo_id));

  const mudouEmail = dados.email !== atual.email;
  const conta = mudouEmail ? await contaDoEmail(dados.email) : null;
  if (mudouEmail) dados.usuario_id = conta?.id ?? null;
  const contaId = mudouEmail ? conta?.id : atual.usuario_id;

  const atleta = await prisma.$transaction(async (tx) => {
    const salvo = await tx.atleta.update({ where: { id: atual.id }, data: dados, include: comDojo });
    if (contaId && dados.dojo_id) await entrarComoAluno(tx, dados.dojo_id, contaId);
    return salvo;
  });
  res.json({ ...atleta, email_enviado: mudouEmail ? await avisar(atleta, conta) : undefined });
});

rota.delete('/:id', async (req, res) => {
  const atleta = await buscarAtleta(req.usuario, v.id.parse(req.params.id));
  exigir(ehMestre(req.usuario, atleta.dojo_id), 'Só o mestre do dojo pode apagar um aluno.');
  await prisma.atleta.delete({ where: { id: atleta.id } });
  res.json({ message: 'Atleta apagado com sucesso' });
});

module.exports = rota;
