// Regras de acesso num lugar só:
//   admin do sistema ........ tudo
//   mestre (ADMIN do dojo) .. membros, alunos, eventos e notas do próprio dojo
//   instrutor ............... alunos, eventos e notas do dojo
//   mesário ................. vê os alunos e lança notas
//   aluno / responsável ..... só vê a própria ficha ou a do dependente
const prisma = require('./prisma');
const { HttpErro } = require('./erros');

const ehMestre = (u, dojoId) => u.admin || (dojoId != null && u.dojosMestre.includes(dojoId));
const ehGestor = (u, dojoId) => u.admin || (dojoId != null && u.dojosGestao.includes(dojoId));
const ehMesa = (u, dojoId) => u.admin || (dojoId != null && u.dojosMesa.includes(dojoId));

const atletaPessoal = (u) => [{ usuario_id: u.id }, { vinculos_responsaveis: { some: { responsavel_id: u.id } } }];

const filtroAtletas = (u) => (u.admin ? {} : { OR: [{ dojo_id: { in: u.dojosMesa } }, ...atletaPessoal(u)] });

const filtroEventos = (u) => (u.admin ? {} : {
  OR: [
    { dojo_id: null },
    { dojo_id: { in: u.dojosTodos } },
    { dojo: { atletas: { some: { OR: atletaPessoal(u) } } } },
  ],
});

// Quem não enxerga o atleta recebe 404, para não revelar que ele existe.
async function buscarAtleta(u, id) {
  const atleta = await prisma.atleta.findFirst({ where: { AND: [{ id }, filtroAtletas(u)] } });
  if (!atleta) throw new HttpErro(404, 'Atleta não encontrado.');
  return atleta;
}

function exigir(permitido, mensagem = 'Você não tem permissão para fazer isso neste dojo.') {
  if (!permitido) throw new HttpErro(403, mensagem);
}

module.exports = { ehMestre, ehGestor, ehMesa, filtroAtletas, filtroEventos, buscarAtleta, exigir };
