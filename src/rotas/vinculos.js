const { Router } = require('express');
const prisma = require('../prisma');
const v = require('../validacao');
const { HttpErro } = require('../erros');
const { ehGestor, buscarAtleta, exigir } = require('../permissoes');
const { buscarPorEmail } = require('../contas');
const { emailResponsavel } = require('../email');

const rota = Router();

// Quem autoriza responsáveis: o mestre/instrutor do dojo ou o próprio aluno
const podeVincular = (u, atleta) => ehGestor(u, atleta.dojo_id) || atleta.usuario_id === u.id;

rota.get('/', async (req, res) => {
  const u = req.usuario;
  res.json(await prisma.vinculoResponsavel.findMany({
    where: u.admin ? {} : {
      OR: [{ responsavel_id: u.id }, { atleta: { usuario_id: u.id } }, { atleta: { dojo_id: { in: u.dojosGestao } } }],
    },
    include: { atleta: { select: { id: true, nome: true } }, responsavel: { select: { id: true, nome: true, email: true } } },
    orderBy: { data_vinculo: 'desc' },
  }));
});

rota.post('/', async (req, res) => {
  const { atleta_id, responsavel_email, parentesco } = v.vinculo.parse(req.body);
  const atleta = await buscarAtleta(req.usuario, atleta_id);
  exigir(podeVincular(req.usuario, atleta), 'Só o mestre ou o próprio aluno pode autorizar um responsável.');

  const responsavel = await buscarPorEmail(responsavel_email);
  if (!responsavel?.email_verificado) {
    throw new HttpErro(404, 'Não há conta confirmada com este e-mail. Peça para o responsável se cadastrar primeiro.');
  }
  if (await prisma.vinculoResponsavel.count({ where: { atleta_id, responsavel_id: responsavel.id } })) {
    throw new HttpErro(409, 'Este responsável já está vinculado a este atleta.');
  }
  await prisma.vinculoResponsavel.create({
    data: { atleta_id, responsavel_id: responsavel.id, parentesco: parentesco || 'Responsável' },
  });
  await emailResponsavel(responsavel.email, atleta.nome);
  res.status(201).json({ message: 'Vínculo criado com sucesso!' });
});

rota.delete('/:id', async (req, res) => {
  const vinculo = await prisma.vinculoResponsavel.findUnique({ where: { id: v.id.parse(req.params.id) }, include: { atleta: true } });
  const u = req.usuario;
  if (!vinculo || !(podeVincular(u, vinculo.atleta) || vinculo.responsavel_id === u.id)) {
    throw new HttpErro(404, 'Vínculo não encontrado.');
  }
  await prisma.vinculoResponsavel.delete({ where: { id: vinculo.id } });
  res.json({ message: 'Vínculo removido.' });
});

module.exports = rota;
