const jwt = require('jsonwebtoken');
const prisma = require('./prisma');
const { jwtSecret } = require('./config');
const { HttpErro } = require('./erros');

const gerarToken = (usuario) =>
  jwt.sign({ id: usuario.id, v: usuario.sessao_versao }, jwtSecret, { expiresIn: '7d', algorithm: 'HS256' });

// Carrega o usuário e os dojos dele de uma vez. Assim, mudar cargo, remover alguém do dojo
// ou trocar a senha vale na hora, sem esperar o token vencer.
async function autenticar(req, res, next) {
  const [tipo, token] = (req.headers.authorization || '').split(' ');
  if (tipo !== 'Bearer' || !token) throw new HttpErro(401, 'Faça login para continuar.');

  let dados;
  try {
    dados = jwt.verify(token, jwtSecret, { algorithms: ['HS256'] });
  } catch {
    throw new HttpErro(401, 'Sua sessão expirou. Faça login novamente.');
  }
  const usuario = await prisma.usuario.findUnique({
    where: { id: dados.id },
    omit: { senha: true },
    include: { membros_dojo: { include: { dojo: { select: { id: true, nome: true, logo_url: true } } } } },
  });
  if (!usuario || usuario.sessao_versao !== dados.v) {
    throw new HttpErro(401, 'Sua sessão expirou. Faça login novamente.');
  }

  const aceitos = usuario.membros_dojo.filter((m) => m.status === 'ACEITO');
  const dojosCom = (...papeis) => aceitos.filter((m) => papeis.includes(m.papel)).map((m) => m.dojo_id);
  req.usuario = {
    ...usuario,
    admin: usuario.role === 'admin',
    dojosTodos: aceitos.map((m) => m.dojo_id),
    dojosMestre: dojosCom('ADMIN'),
    dojosGestao: dojosCom('ADMIN', 'INSTRUTOR'),
    dojosMesa: dojosCom('ADMIN', 'INSTRUTOR', 'MESARIO'),
  };
  next();
}

function somenteAdmin(req, res, next) {
  if (!req.usuario.admin) throw new HttpErro(403, 'Só o administrador do sistema pode fazer isso.');
  next();
}

// O que o frontend pode saber sobre o usuário logado.
const usuarioPublico = (u) => ({
  id: u.id,
  nome: u.nome,
  email: u.email,
  role: u.role,
  dojos: u.membros_dojo.map((m) => ({
    id: m.dojo_id, nome: m.dojo.nome, logo_url: m.dojo.logo_url, papel: m.papel, status: m.status,
  })),
});

module.exports = { autenticar, somenteAdmin, gerarToken, usuarioPublico };
