const { Router } = require('express');
const prisma = require('../prisma');
const v = require('../validacao');
const { HttpErro } = require('../erros');
const { ehMesa, filtroAtletas, exigir } = require('../permissoes');

const rota = Router();

// ?atleta_id=1 para a ficha; ?dojo_id=1&data=2026-12-14 para a chamada do dia
rota.get('/', async (req, res) => {
  const { atleta_id, dojo_id, data } = req.query;
  res.json(await prisma.presenca.findMany({
    where: {
      atleta_id: atleta_id ? v.id.parse(atleta_id) : undefined,
      data: data ? v.data.parse(data) : undefined,
      atleta: { AND: [filtroAtletas(req.usuario), dojo_id ? { dojo_id: v.id.parse(dojo_id) } : {}] },
    },
    select: { atleta_id: true, data: true, presente: true },
    orderBy: { data: 'asc' },
  }));
});

// Salva a chamada do dia. Salvar de novo corrige a anterior.
rota.put('/', async (req, res) => {
  const { dojo_id, data, presencas } = v.chamada.parse(req.body);
  exigir(ehMesa(req.usuario, dojo_id), 'Você não pode fazer a chamada deste dojo.');
  const ids = [...new Set(presencas.map((p) => p.atleta_id))];
  if (ids.length !== presencas.length) throw new HttpErro(400, 'Há aluno repetido na chamada.');
  if (await prisma.atleta.count({ where: { id: { in: ids }, dojo_id } }) !== ids.length) {
    throw new HttpErro(400, 'Há aluno de outro dojo na chamada. Atualize a página.');
  }
  await prisma.$transaction([
    prisma.presenca.deleteMany({ where: { data, atleta_id: { in: ids } } }),
    prisma.presenca.createMany({ data: presencas.map((p) => ({ ...p, data })) }),
  ]);
  res.json({ message: `Chamada salva: ${presencas.filter((p) => p.presente).length} de ${ids.length} presentes.` });
});

module.exports = rota;
