const { Router } = require('express');
const prisma = require('../prisma');
const v = require('../validacao');
const { HttpErro } = require('../erros');
const { ehGestor, filtroAtletas, buscarAtleta, exigir } = require('../permissoes');

const rota = Router();
const NEGADO = 'Só o mestre ou um instrutor define metas.';

rota.get('/', async (req, res) => {
  const { id } = await buscarAtleta(req.usuario, v.id.parse(req.query.atleta_id));
  res.json(await prisma.meta.findMany({ where: { atleta_id: id }, orderBy: { prazo: 'asc' } }));
});

rota.post('/', async (req, res) => {
  const dados = v.meta.parse(req.body);
  const atleta = await buscarAtleta(req.usuario, dados.atleta_id);
  exigir(ehGestor(req.usuario, atleta.dojo_id), NEGADO);
  res.status(201).json(await prisma.meta.create({ data: dados }));
});

rota.delete('/:id', async (req, res) => {
  const meta = await prisma.meta.findFirst({
    where: { id: v.id.parse(req.params.id), atleta: filtroAtletas(req.usuario) }, include: { atleta: true },
  });
  if (!meta) throw new HttpErro(404, 'Meta não encontrada.');
  exigir(ehGestor(req.usuario, meta.atleta.dojo_id), NEGADO);
  await prisma.meta.delete({ where: { id: meta.id } });
  res.json({ message: 'Meta removida.' });
});

module.exports = rota;
