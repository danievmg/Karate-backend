const prisma = require('./prisma');
const { adminEmail } = require('./config');

const buscarPorEmail = (email) =>
  prisma.usuario.findFirst({ where: { email: { equals: email, mode: 'insensitive' } }, orderBy: { id: 'asc' } });

// Coloca a pessoa no dojo. Mantém o papel de quem já é da equipe; só garante que está aceito.
const entrarComoAluno = (db, dojo_id, usuario_id) => db.membroDojo.upsert({
  where: { dojo_id_usuario_id: { dojo_id, usuario_id } },
  create: { dojo_id, usuario_id, papel: 'ALUNO', status: 'ACEITO' },
  update: { status: 'ACEITO' },
});

// Liga as fichas cadastradas pelo mestre à conta com o mesmo e-mail (só e-mail já confirmado).
async function ligarFichas(usuario) {
  const fichas = await prisma.atleta.findMany({
    where: { usuario_id: null, email: usuario.email.toLowerCase() },
    select: { id: true, dojo_id: true },
  });
  if (!fichas.length) return;
  const dojos = [...new Set(fichas.map((f) => f.dojo_id).filter(Boolean))];
  await prisma.$transaction([
    prisma.atleta.updateMany({
      where: { id: { in: fichas.map((f) => f.id) }, usuario_id: null }, data: { usuario_id: usuario.id },
    }),
    ...dojos.map((dojo_id) => entrarComoAluno(prisma, dojo_id, usuario.id)),
  ]);
}

// Chamado sempre que a pessoa prova que é dona do e-mail (código ou Google).
async function confirmarEmail(usuario, extra = {}) {
  const admin = adminEmail && usuario.email.toLowerCase() === adminEmail;
  const atualizado = await prisma.usuario.update({
    where: { id: usuario.id },
    data: { email_verificado: true, ...(admin ? { role: 'admin' } : {}), ...extra },
  });
  await ligarFichas(atualizado);
  return atualizado;
}

module.exports = { buscarPorEmail, entrarComoAluno, confirmarEmail };
