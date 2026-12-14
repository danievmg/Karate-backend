const { Router } = require('express');
const prisma = require('../prisma');
const v = require('../validacao');
const { HttpErro } = require('../erros');
const { ehGestor, ehMesa, filtroAtletas, buscarAtleta, exigir } = require('../permissoes');

const rota = Router();
const incluir = {
  atleta: { select: { id: true, nome: true, dojo_id: true } },
  evento: { select: { id: true, nome: true, tipo: true } },
};

// Os totais são calculados aqui, para a nota gravada sempre bater com os golpes/notas.
const TIPOS = {
  kata: {
    modelo: prisma.pontuacaoKata,
    preparar: (body) => {
      const { tipo_evento: tipo, ...d } = v.kata.parse(body);
      return { ...d, tipo, nota_final: Math.round((d.nota_tecnica + d.nota_atletica) * 50) / 100 };
    },
  },
  kumite: {
    modelo: prisma.pontuacaoKumite,
    preparar: (body) => {
      const { tipo_evento: tipo, ...d } = v.kumite.parse(body);
      return { ...d, tipo, pontos_totais: d.ippon * 3 + d.waza_ari * 2 + d.yuko };
    },
  },
};

async function conferir(u, dados) {
  const atleta = await buscarAtleta(u, dados.atleta_id);
  exigir(ehMesa(u, atleta.dojo_id), 'Você não pode lançar notas para este atleta.');
  if (!dados.evento_id) return;
  const evento = await prisma.evento.findFirst({
    where: { id: dados.evento_id, OR: [{ dojo_id: null }, { dojo_id: atleta.dojo_id }] },
  });
  if (!evento) throw new HttpErro(400, 'Este evento não é do dojo do atleta.');
  dados.tipo = evento.tipo === 'competicao' ? 'competicao' : 'treino'; // o tipo do evento manda
}

for (const [nome, { modelo, preparar }] of Object.entries(TIPOS)) {
  const buscar = async (req) => {
    const nota = await modelo.findFirst({
      where: { id: v.id.parse(req.params.id), atleta: filtroAtletas(req.usuario) }, include: incluir,
    });
    if (!nota) throw new HttpErro(404, 'Pontuação não encontrada.');
    return nota;
  };

  // ?atleta_id=1 traz só as notas de um atleta (a ficha técnica usa isso)
  rota.get(`/${nome}`, async (req, res) => {
    const atleta_id = req.query.atleta_id ? v.id.parse(req.query.atleta_id) : undefined;
    res.json(await modelo.findMany({
      where: { atleta_id, atleta: filtroAtletas(req.usuario) }, include: incluir, orderBy: [{ data: 'desc' }, { id: 'desc' }],
    }));
  });

  rota.post(`/${nome}`, async (req, res) => {
    const dados = preparar(req.body);
    await conferir(req.usuario, dados);
    res.status(201).json(await modelo.create({ data: dados, include: incluir }));
  });

  rota.put(`/${nome}/:id`, async (req, res) => {
    const atual = await buscar(req);
    exigir(ehMesa(req.usuario, atual.atleta.dojo_id));
    const dados = preparar(req.body);
    await conferir(req.usuario, dados);
    res.json(await modelo.update({ where: { id: atual.id }, data: dados, include: incluir }));
  });

  rota.delete(`/${nome}/:id`, async (req, res) => {
    const atual = await buscar(req);
    exigir(ehGestor(req.usuario, atual.atleta.dojo_id), 'Só o mestre ou um instrutor pode apagar notas.');
    await modelo.delete({ where: { id: atual.id } });
    res.json({ message: 'Pontuação apagada.' });
  });
}

module.exports = rota;
