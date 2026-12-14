const { Router } = require('express');
const prisma = require('../prisma');
const v = require('../validacao');
const { HttpErro } = require('../erros');
const { ehGestor, filtroEventos, exigir } = require('../permissoes');

const rota = Router();
const comDojo = { dojo: { select: { id: true, nome: true } } };
const NEGADO = 'Você não tem permissão para mexer neste evento.';

rota.get('/', async (req, res) => {
  res.json(await prisma.evento.findMany({ where: filtroEventos(req.usuario), include: comDojo, orderBy: { data: 'desc' } }));
});

rota.post('/', async (req, res) => {
  const dados = v.evento.parse(req.body);
  const { admin, dojosGestao } = req.usuario;
  if (!dados.dojo_id && !admin) { // evento geral (sem dojo) é só do admin
    if (!dojosGestao.length) throw new HttpErro(403, 'Só mestres e instrutores criam eventos.');
    if (dojosGestao.length > 1) throw new HttpErro(400, 'Escolha o dojo do evento.');
    dados.dojo_id = dojosGestao[0];
  }
  exigir(ehGestor(req.usuario, dados.dojo_id), NEGADO);
  res.status(201).json(await prisma.evento.create({ data: dados, include: comDojo }));
});

async function buscarEvento(req) {
  const id = v.id.parse(req.params.id);
  const evento = await prisma.evento.findFirst({ where: { AND: [{ id }, filtroEventos(req.usuario)] } });
  if (!evento) throw new HttpErro(404, 'Evento não encontrado.');
  exigir(ehGestor(req.usuario, evento.dojo_id), NEGADO);
  return evento;
}

rota.put('/:id', async (req, res) => {
  const evento = await buscarEvento(req);
  const dados = v.evento.parse(req.body);
  dados.dojo_id ??= evento.dojo_id;
  if (dados.dojo_id !== evento.dojo_id) exigir(ehGestor(req.usuario, dados.dojo_id), NEGADO);
  res.json(await prisma.evento.update({ where: { id: evento.id }, data: dados, include: comDojo }));
});

rota.delete('/:id', async (req, res) => {
  const evento = await buscarEvento(req);
  await prisma.evento.delete({ where: { id: evento.id } });
  res.json({ message: 'Evento apagado. As notas dos alunos foram mantidas.' });
});

module.exports = rota;
