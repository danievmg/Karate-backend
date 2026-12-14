// Envio de e-mail. Usa o que estiver configurado, nesta ordem:
//   1. RESEND_API_KEY (resend.com) - precisa de domínio próprio para enviar a qualquer pessoa
//   2. SMTP_USER + SMTP_PASS (ex.: Gmail com senha de app) - não precisa de domínio
// Sem nenhum dos dois, em desenvolvimento o e-mail aparece no terminal.
const nodemailer = require('nodemailer');
const { producao, frontendUrl } = require('./config');

const { RESEND_API_KEY, SMTP_USER, SMTP_PASS, SMTP_HOST = 'smtp.gmail.com', SMTP_PORT = '465' } = process.env;
const REMETENTE = process.env.EMAIL_FROM || (SMTP_USER ? `Karatê Pro <${SMTP_USER}>` : 'Karatê Pro <onboarding@resend.dev>');
const temSmtp = !!(SMTP_USER && SMTP_PASS);
const emailDisponivel = !!RESEND_API_KEY || temSmtp || !producao;

const smtp = !RESEND_API_KEY && temSmtp
  ? nodemailer.createTransport({
      host: SMTP_HOST, port: Number(SMTP_PORT), secure: Number(SMTP_PORT) === 465,
      auth: { user: SMTP_USER, pass: SMTP_PASS }, connectionTimeout: 10000, socketTimeout: 15000,
    })
  : null;

const ENTIDADES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapar = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ENTIDADES[c]);

const modelo = (titulo, corpo, botao) => `
<div style="background:#F3F0E6;padding:24px;font-family:Arial,sans-serif;color:#000">
  <div style="max-width:480px;margin:0 auto;background:#fff;border:4px solid #000;padding:28px">
    <h1 style="margin:0 0 16px;font-size:22px;text-transform:uppercase;color:#D32F2F">${escapar(titulo)}</h1>
    ${corpo}
    ${botao ? `<p style="margin:24px 0 0"><a href="${frontendUrl}${botao.caminho}" style="display:inline-block;background:#D32F2F;color:#fff;border:3px solid #000;padding:12px 20px;font-weight:bold;text-decoration:none">${escapar(botao.texto)}</a></p>` : ''}
  </div>
</div>`;

// Nunca lança erro: devolve true/false para quem chamou decidir o que fazer.
async function enviarEmail({ para, assunto, html }) {
  const subject = assunto.replace(/[\r\n]+/g, ' ').slice(0, 200); // nomes digitados entram no assunto
  try {
    if (RESEND_API_KEY) {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: REMETENTE, to: para, subject, html }),
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) throw new Error(`Resend ${r.status}: ${await r.text()}`);
      return true;
    }
    if (smtp) {
      await smtp.sendMail({ from: REMETENTE, to: para, subject, html });
      return true;
    }
    if (!producao) {
      console.info(`\n[email de teste] Para: ${para} | ${subject}\n${html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}\n`);
      return true;
    }
    console.error('[email] nenhum provedor configurado (RESEND_API_KEY ou SMTP_USER/SMTP_PASS).');
  } catch (e) {
    console.error('[email] falha ao enviar:', e.message);
  }
  return false;
}

const emailCodigo = (u, codigo, tipo, minutos) => enviarEmail({
  para: u.email,
  assunto: `${codigo} é o seu código do Karatê Pro`,
  html: modelo(tipo === 'REDEFINIR_SENHA' ? 'Nova senha' : 'Confirme seu e-mail', `
    <p>Olá, ${escapar(u.nome)}!</p>
    <p>Use este código para ${tipo === 'REDEFINIR_SENHA' ? 'criar uma nova senha' : 'ativar sua conta'}:</p>
    <p style="font-size:32px;font-weight:bold;letter-spacing:8px;margin:16px 0">${codigo}</p>
    <p>Ele vale por ${minutos} minutos. Se não foi você que pediu, ignore este e-mail.</p>`),
});

const emailAluno = (para, atletaNome, dojoNome, temConta) => enviarEmail({
  para,
  assunto: `${atletaNome} foi cadastrado no dojo ${dojoNome}`,
  html: modelo('Bem-vindo ao dojo', `
    <p><b>${escapar(atletaNome)}</b> foi cadastrado como aluno do dojo <b>${escapar(dojoNome)}</b>.</p>
    <p>${temConta ? 'Entre na sua conta' : 'Crie sua conta usando este mesmo e-mail'} para acompanhar notas, lutas e evolução.</p>`,
  temConta ? { texto: 'Entrar', caminho: '/login' } : { texto: 'Criar minha conta', caminho: `/cadastro?email=${encodeURIComponent(para)}` }),
});

const emailSolicitacao = (para, alunoNome, dojoNome) => enviarEmail({
  para,
  assunto: `${alunoNome} quer entrar no dojo ${dojoNome}`,
  html: modelo('Novo pedido de entrada', `<p><b>${escapar(alunoNome)}</b> pediu para entrar no dojo <b>${escapar(dojoNome)}</b>.</p>`,
    { texto: 'Ver pedidos', caminho: '/Dojos' }),
});

const emailResposta = (para, dojoNome, aceito) => enviarEmail({
  para,
  assunto: aceito ? `Você entrou no dojo ${dojoNome}` : `Pedido para o dojo ${dojoNome}`,
  html: modelo(aceito ? 'Pedido aceito' : 'Pedido recusado',
    `<p>Seu pedido para entrar no dojo <b>${escapar(dojoNome)}</b> foi ${aceito ? 'aceito. Bons treinos!' : 'recusado pelo mestre.'}</p>`,
    { texto: 'Abrir o sistema', caminho: '/' }),
});

const emailResponsavel = (para, atletaNome) => enviarEmail({
  para,
  assunto: `Você agora acompanha ${atletaNome}`,
  html: modelo('Novo vínculo', `<p>Você foi vinculado como responsável por <b>${escapar(atletaNome)}</b> e já pode ver o desempenho no sistema.</p>`,
    { texto: 'Abrir o sistema', caminho: '/Atletas' }),
});

module.exports = { emailDisponivel, emailCodigo, emailAluno, emailSolicitacao, emailResposta, emailResponsavel };
