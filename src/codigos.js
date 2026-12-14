const crypto = require('crypto');
const prisma = require('./prisma');
const { jwtSecret } = require('./config');
const { HttpErro } = require('./erros');
const { emailDisponivel, emailCodigo } = require('./email');

const VALIDADE_MIN = 15;
const MAX_TENTATIVAS = 5;
const ESPERA_SEG = 60;

// HMAC com o segredo do servidor: só com o banco na mão não dá para descobrir o código.
const hash = (usuarioId, tipo, codigo) =>
  crypto.createHmac('sha256', jwtSecret).update(`${usuarioId}:${tipo}:${codigo}`).digest('hex');

function exigirEmail() {
  if (!emailDisponivel) throw new HttpErro(503, 'O envio de e-mail ainda não foi configurado no servidor. Avise o administrador.');
}

// Retorna false se já mandou um código há menos de um minuto.
async function enviarCodigo(usuario, tipo) {
  exigirEmail();
  const recente = await prisma.codigoEmail.findFirst({
    where: { usuario_id: usuario.id, tipo, created_at: { gt: new Date(Date.now() - ESPERA_SEG * 1000) } },
  });
  if (recente) return false;

  const codigo = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const [, registro] = await prisma.$transaction([
    prisma.codigoEmail.deleteMany({ where: { usuario_id: usuario.id, tipo } }),
    prisma.codigoEmail.create({
      data: {
        usuario_id: usuario.id, tipo, codigo_hash: hash(usuario.id, tipo, codigo),
        expira_em: new Date(Date.now() + VALIDADE_MIN * 60000),
      },
    }),
  ]);
  if (!(await emailCodigo(usuario, codigo, tipo, VALIDADE_MIN))) {
    await prisma.codigoEmail.deleteMany({ where: { id: registro.id } });
    throw new HttpErro(503, 'Não foi possível enviar o e-mail agora. Tente de novo em instantes.');
  }
  return true;
}

async function conferirCodigo(usuario, tipo, codigo) {
  const invalido = new HttpErro(400, 'Código incorreto ou vencido. Confira ou peça um novo.');
  if (!usuario) throw invalido;
  const registro = await prisma.codigoEmail.findFirst({
    where: { usuario_id: usuario.id, tipo, usado_em: null, expira_em: { gt: new Date() } },
    orderBy: { id: 'desc' },
  });
  if (!registro) throw invalido;

  // Conta a tentativa antes de comparar, numa operação só, para não dar para testar em paralelo.
  const { count } = await prisma.codigoEmail.updateMany({
    where: { id: registro.id, usado_em: null, tentativas: { lt: MAX_TENTATIVAS } },
    data: { tentativas: { increment: 1 } },
  });
  if (!count) throw invalido;
  const certo = crypto.timingSafeEqual(Buffer.from(hash(usuario.id, tipo, codigo)), Buffer.from(registro.codigo_hash));
  if (!certo) throw invalido;
  const uso = await prisma.codigoEmail.updateMany({ where: { id: registro.id, usado_em: null }, data: { usado_em: new Date() } });
  if (!uso.count) throw invalido;
}

module.exports = { enviarCodigo, conferirCodigo, exigirEmail };
