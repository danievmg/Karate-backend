const { Router } = require('express');
const { z } = require('zod');
const prisma = require('../prisma');
const v = require('../validacao');
const { HttpErro } = require('../erros');
const { somenteAdmin } = require('../auth');
const { ehMestre, exigir } = require('../permissoes');
const { entrarComoAluno } = require('../contas');
const { emailSolicitacao, emailResposta } = require('../email');

const rota = Router();

// Vitrine: todos os dojos, com a situação de quem está olhando
rota.get('/', async (req, res) => {
  const dojos = await prisma.dojo.findMany({
    include: { criador: { select: { nome: true } }, _count: { select: { atletas: true } } },
    orderBy: { nome: 'asc' },
  });
  const meus = new Map(req.usuario.membros_dojo.map((m) => [m.dojo_id, m]));
  res.json(dojos.map(({ _count, ...d }) => ({
    ...d,
    total_atletas: _count.atletas,
    meu_papel: meus.get(d.id)?.papel || null,
    meu_status: meus.get(d.id)?.status || null,
  })));
});

rota.post('/', async (req, res) => {
  const dados = v.dojo.parse(req.body);
  const dojo = await prisma.dojo.create({
    data: {
      ...dados,
      criador_id: req.usuario.id,
      membros: { create: { usuario_id: req.usuario.id, papel: 'ADMIN', status: 'ACEITO' } },
    },
  });
  res.status(201).json({ message: 'Dojo criado com sucesso!', dojo });
});

// Painel do mestre: membros e pedidos dos dojos que ele comanda
rota.get('/gerenciar', async (req, res) => {
  const { admin, dojosMestre } = req.usuario;
  const dojos = await prisma.dojo.findMany({
    where: admin ? {} : { id: { in: dojosMestre } },
    include: {
      _count: { select: { atletas: true } },
      membros: {
        where: { status: { not: 'RECUSADO' } },
        include: { usuario: { select: { id: true, nome: true, email: true } } },
        orderBy: { data_solicitacao: 'asc' },
      },
    },
    orderBy: { nome: 'asc' },
  });
  const sem_dojo = admin ? await prisma.atleta.count({ where: { dojo_id: null } }) : 0;
  res.json({ sem_dojo, dojos: dojos.map(({ _count, ...d }) => ({ ...d, total_atletas: _count.atletas })) });
});

rota.put('/solicitacoes/:id', async (req, res) => {
  const id = v.id.parse(req.params.id);
  const { status } = z.object({ status: z.enum(['ACEITO', 'RECUSADO']) }).parse(req.body);
  const pedido = await prisma.membroDojo.findUnique({ where: { id }, include: { usuario: true, dojo: true } });
  if (!pedido) throw new HttpErro(404, 'Solicitação não encontrada.');
  exigir(ehMestre(req.usuario, pedido.dojo_id));

  await prisma.$transaction(async (tx) => {
    const { count } = await tx.membroDojo.updateMany({ where: { id, status: 'PENDENTE' }, data: { status } });
    if (!count) throw new HttpErro(409, 'Esta solicitação já foi respondida.');
    if (status !== 'ACEITO') return;
    // Aceitou: garante a ficha de atleta, para o aluno já aparecer na lista do mestre
    const daqui = { dojo_id: pedido.dojo_id, usuario_id: pedido.usuario_id };
    if (!(await tx.atleta.count({ where: daqui }))) {
      await tx.atleta.create({ data: { ...daqui, nome: pedido.usuario.nome, email: pedido.usuario.email.toLowerCase() } });
    }
  });
  await emailResposta(pedido.usuario.email, pedido.dojo.nome, status === 'ACEITO');
  res.json({ message: status === 'ACEITO' ? 'Aluno aceito no dojo!' : 'Solicitação recusada.' });
});

rota.put('/:id', async (req, res) => {
  const id = v.id.parse(req.params.id);
  exigir(ehMestre(req.usuario, id));
  res.json(await prisma.dojo.update({ where: { id }, data: v.dojo.parse(req.body) }));
});

rota.delete('/:id', async (req, res) => {
  const id = v.id.parse(req.params.id);
  exigir(ehMestre(req.usuario, id));
  if (await prisma.atleta.count({ where: { dojo_id: id } })) {
    throw new HttpErro(409, 'O dojo ainda tem alunos. Remova ou transfira os alunos antes.');
  }
  await prisma.dojo.delete({ where: { id } });
  res.json({ message: 'Dojo apagado.' });
});

rota.post('/:id/solicitar', async (req, res) => {
  const dojo_id = v.id.parse(req.params.id);
  const dojo = await prisma.dojo.findUnique({
    where: { id: dojo_id },
    include: { membros: { where: { papel: 'ADMIN', status: 'ACEITO' }, include: { usuario: { select: { email: true } } } } },
  });
  if (!dojo) throw new HttpErro(404, 'Dojo não encontrado.');

  const atual = req.usuario.membros_dojo.find((m) => m.dojo_id === dojo_id);
  if (atual?.status === 'ACEITO') throw new HttpErro(409, 'Você já faz parte deste dojo.');
  if (atual?.status === 'PENDENTE') throw new HttpErro(409, 'Você já enviou uma solicitação para este dojo.');
  if (atual && Date.now() - atual.data_solicitacao.getTime() < 24 * 3600 * 1000) {
    throw new HttpErro(429, 'Seu pedido foi recusado. Espere um dia para pedir de novo.');
  }
  const pedido = { papel: 'ALUNO', status: 'PENDENTE', data_solicitacao: new Date() };
  await prisma.membroDojo.upsert({
    where: { dojo_id_usuario_id: { dojo_id, usuario_id: req.usuario.id } },
    create: { dojo_id, usuario_id: req.usuario.id, ...pedido },
    update: pedido,
  });
  await Promise.all(dojo.membros.map((m) => emailSolicitacao(m.usuario.email, req.usuario.nome, dojo.nome)));
  res.status(201).json({ message: 'Solicitação enviada! Aguarde a aprovação do mestre.' });
});

async function buscarMembro(req) {
  const membro = await prisma.membroDojo.findFirst({
    where: { id: v.id.parse(req.params.membroId), dojo_id: v.id.parse(req.params.id) },
  });
  if (!membro) throw new HttpErro(404, 'Membro não encontrado.');
  return membro;
}

async function exigirOutroMestre(membro) {
  if (membro.papel !== 'ADMIN') return;
  const outros = await prisma.membroDojo.count({
    where: { dojo_id: membro.dojo_id, papel: 'ADMIN', status: 'ACEITO', id: { not: membro.id } },
  });
  if (!outros) throw new HttpErro(409, 'O dojo precisa de pelo menos um mestre. Promova outra pessoa antes.');
}

rota.put('/:id/membros/:membroId', async (req, res) => {
  exigir(ehMestre(req.usuario, v.id.parse(req.params.id)));
  const { papel } = z.object({ papel: z.enum(['ADMIN', 'INSTRUTOR', 'MESARIO', 'ALUNO']) }).parse(req.body);
  const membro = await buscarMembro(req);
  if (membro.status !== 'ACEITO') throw new HttpErro(409, 'Aceite a pessoa no dojo antes de mudar o papel.');
  if (papel !== 'ADMIN') await exigirOutroMestre(membro);
  res.json(await prisma.membroDojo.update({ where: { id: membro.id }, data: { papel } }));
});

// O mestre remove alguém, ou a própria pessoa sai. A ficha e o histórico de notas ficam no dojo.
rota.delete('/:id/membros/:membroId', async (req, res) => {
  const membro = await buscarMembro(req);
  exigir(ehMestre(req.usuario, membro.dojo_id) || membro.usuario_id === req.usuario.id);
  await exigirOutroMestre(membro);
  await prisma.$transaction([
    prisma.atleta.updateMany({
      where: { dojo_id: membro.dojo_id, usuario_id: membro.usuario_id },
      data: { usuario_id: null, email: null },
    }),
    prisma.membroDojo.delete({ where: { id: membro.id } }),
  ]);
  res.json({ message: 'Membro removido do dojo.' });
});

// Atletas cadastrados antes de existirem dojos: o admin escolhe para qual dojo vão
rota.post('/:id/importar-sem-dojo', somenteAdmin, async (req, res) => {
  const dojo_id = v.id.parse(req.params.id);
  const { count } = await prisma.atleta.updateMany({ where: { dojo_id: null }, data: { dojo_id } });
  const ligados = await prisma.atleta.findMany({
    where: { dojo_id, usuario_id: { not: null } }, select: { usuario_id: true }, distinct: ['usuario_id'],
  });
  await prisma.$transaction(ligados.map((a) => entrarComoAluno(prisma, dojo_id, a.usuario_id)));
  res.json({ message: `${count} atleta(s) importado(s) para o dojo.` });
});

module.exports = rota;
