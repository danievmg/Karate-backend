const { Router } = require('express');
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const { rateLimit } = require('express-rate-limit');
const { OAuth2Client } = require('google-auth-library');
const prisma = require('../prisma');
const v = require('../validacao');
const config = require('../config');
const { HttpErro } = require('../erros');
const { autenticar, gerarToken, usuarioPublico } = require('../auth');
const { enviarCodigo, conferirCodigo, exigirEmail } = require('../codigos');
const { buscarPorEmail, confirmarEmail } = require('../contas');

const rota = Router();
const google = new OAuth2Client();
const HASH_FALSO = bcrypt.hashSync('conta-inexistente', 10);

// Limites folgados porque uma turma inteira pode usar o mesmo IP (Wi-Fi da escola).
const limite = (limit, extra) => rateLimit({
  windowMs: 15 * 60 * 1000, limit, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Muitas tentativas. Aguarde alguns minutos.' }, ...extra,
});
const limiteLogin = limite(50, { skipSuccessfulRequests: true });
const limiteEnvio = limite(100);

async function responderLogin(res, usuario) {
  const completo = await prisma.usuario.findUnique({
    where: { id: usuario.id },
    include: { membros_dojo: { include: { dojo: true } } },
  });
  res.json({ token: gerarToken(completo), usuario: usuarioPublico(completo) });
}

rota.get('/config', (req, res) => res.json({ googleClientId: config.googleClientId }));

rota.get('/me', autenticar, (req, res) => res.json(usuarioPublico(req.usuario)));

rota.post('/cadastro', limiteEnvio, async (req, res) => {
  const { nome, email, senha } = v.cadastro.parse(req.body);
  exigirEmail();
  if (await buscarPorEmail(email)) {
    throw new HttpErro(409, 'Este e-mail já tem conta. Faça login ou use "Esqueci a senha".');
  }
  const usuario = await prisma.usuario.create({ data: { nome, email, senha: await bcrypt.hash(senha, 10), role: 'aluno' } });
  try {
    await enviarCodigo(usuario, 'VERIFICAR_EMAIL');
  } catch (e) {
    await prisma.usuario.delete({ where: { id: usuario.id } }); // sem o código a conta ficaria presa
    throw e;
  }
  res.status(201).json({ verificar: true, email, message: 'Enviamos um código para o seu e-mail.' });
});

rota.post('/login', limiteLogin, async (req, res) => {
  const { email, senha } = v.login.parse(req.body);
  const usuario = await buscarPorEmail(email);
  const ok = await bcrypt.compare(senha, usuario?.senha || HASH_FALSO);
  if (!usuario?.senha || !ok) throw new HttpErro(401, 'E-mail ou senha incorretos.');
  if (!usuario.email_verificado) {
    await enviarCodigo(usuario, 'VERIFICAR_EMAIL');
    throw new HttpErro(403, 'Confirme seu e-mail com o código que enviamos.', { verificar: true, email: usuario.email });
  }
  await responderLogin(res, usuario);
});

const codigo = z.string().trim().regex(/^\d{6}$/, 'O código tem 6 números');

rota.post('/verificar-email', limiteLogin, async (req, res) => {
  const dados = z.object({ email: v.email, codigo }).parse(req.body);
  const usuario = await buscarPorEmail(dados.email);
  await conferirCodigo(usuario, 'VERIFICAR_EMAIL', dados.codigo);
  await responderLogin(res, await confirmarEmail(usuario));
});

// Resposta igual exista ou não a conta, para não revelar quem está cadastrado.
rota.post('/reenviar-codigo', limiteEnvio, async (req, res) => {
  const { email } = z.object({ email: v.email }).parse(req.body);
  exigirEmail();
  const usuario = await buscarPorEmail(email);
  if (usuario && !usuario.email_verificado) await enviarCodigo(usuario, 'VERIFICAR_EMAIL');
  res.json({ message: 'Se a conta estiver pendente, o código chega em instantes. Espere 1 minuto entre os pedidos.' });
});

rota.post('/esqueci-senha', limiteEnvio, async (req, res) => {
  const { email } = z.object({ email: v.email }).parse(req.body);
  exigirEmail();
  const usuario = await buscarPorEmail(email);
  if (usuario) await enviarCodigo(usuario, 'REDEFINIR_SENHA');
  res.json({ message: 'Se este e-mail tiver conta, o código chega em instantes.' });
});

rota.post('/redefinir-senha', limiteLogin, async (req, res) => {
  const dados = z.object({ email: v.email, codigo, senha: v.senha }).parse(req.body);
  const usuario = await buscarPorEmail(dados.email);
  await conferirCodigo(usuario, 'REDEFINIR_SENHA', dados.codigo);
  const atualizado = await confirmarEmail(usuario, {
    senha: await bcrypt.hash(dados.senha, 10),
    sessao_versao: { increment: 1 }, // derruba as sessões abertas em outros aparelhos
  });
  await responderLogin(res, atualizado);
});

// O botão do Google no navegador devolve um "credential" assinado; aqui conferimos a assinatura.
rota.post('/login/google', limiteLogin, async (req, res) => {
  if (!config.googleClientId) throw new HttpErro(503, 'O login com Google ainda não foi configurado.');
  const { credential } = z.object({ credential: z.string().min(20).max(5000) }).parse(req.body);
  let perfil;
  try {
    const ticket = await google.verifyIdToken({ idToken: credential, audience: config.googleClientId });
    perfil = ticket.getPayload();
  } catch (e) {
    console.warn('[google] credencial recusada:', e.message);
    throw new HttpErro(401, 'Não foi possível confirmar sua conta do Google. Tente de novo.');
  }
  if (!perfil?.email || !perfil.email_verified) throw new HttpErro(401, 'Sua conta do Google não tem e-mail confirmado.');

  const email = perfil.email.toLowerCase();
  let usuario = await prisma.usuario.findUnique({ where: { google_id: perfil.sub } }) || await buscarPorEmail(email);
  if (usuario?.google_id && usuario.google_id !== perfil.sub) {
    throw new HttpErro(409, 'Este e-mail já está ligado a outra conta do Google.');
  }
  if (!usuario) {
    const novo = await prisma.usuario.create({
      data: { nome: (perfil.name || email.split('@')[0]).slice(0, 120), email, role: 'aluno', google_id: perfil.sub },
    });
    usuario = await confirmarEmail(novo);
  } else if (!usuario.google_id) {
    // Conta criada com senha e nunca confirmada: a senha pode ser de outra pessoa, então é descartada.
    const extra = usuario.email_verificado ? {} : { senha: null, sessao_versao: { increment: 1 } };
    usuario = await confirmarEmail(usuario, { google_id: perfil.sub, ...extra });
  }
  await responderLogin(res, usuario);
});

module.exports = rota;
