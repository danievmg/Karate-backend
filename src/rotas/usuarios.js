const { Router } = require('express');
const { z } = require('zod');
const prisma = require('../prisma');
const v = require('../validacao');
const { HttpErro } = require('../erros');
const { somenteAdmin } = require('../auth');

const rota = Router();
rota.use(somenteAdmin);

rota.get('/', async (req, res) => {
  res.json(await prisma.usuario.findMany({
    select: {
      id: true, nome: true, email: true, role: true, email_verificado: true,
      membros_dojo: { where: { status: 'ACEITO' }, select: { papel: true, dojo: { select: { nome: true } } } },
    },
    orderBy: { nome: 'asc' },
  }));
});

rota.put('/:id/role', async (req, res) => {
  const id = v.id.parse(req.params.id);
  const { role } = z.object({ role: z.enum(['admin', 'aluno']) }).parse(req.body);
  if (id === req.usuario.id) throw new HttpErro(400, 'Você não pode mudar o próprio acesso.');
  const atualizado = await prisma.usuario.update({ where: { id }, data: { role } });
  res.json({ message: 'Acesso atualizado com sucesso!', role: atualizado.role });
});

rota.delete('/:id', async (req, res) => {
  const id = v.id.parse(req.params.id);
  if (id === req.usuario.id) throw new HttpErro(400, 'Você não pode apagar a própria conta.');
  if (await prisma.dojo.count({ where: { criador_id: id } })) {
    throw new HttpErro(409, 'Este usuário fundou um dojo. Apague o dojo antes de remover a conta.');
  }
  await prisma.usuario.delete({ where: { id } });
  res.json({ message: 'Usuário removido do sistema.' });
});

module.exports = rota;
