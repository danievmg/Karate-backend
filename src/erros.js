const { ZodError } = require('zod');

// Erro com mensagem segura para mostrar na tela.
class HttpErro extends Error {
  constructor(status, mensagem, extra) {
    super(mensagem);
    this.status = status;
    this.extra = extra;
  }
}

const CODIGOS_PRISMA = {
  P2002: [409, 'Este registro já existe.'],
  P2003: [409, 'Este registro está ligado a outros dados e não pode ser alterado.'],
  P2025: [404, 'Registro não encontrado.'],
};

// O Express 5 encaminha para cá os erros das rotas async, então as rotas não precisam de try/catch.
function tratarErros(err, req, res, next) {
  if (res.headersSent) return next(err);
  if (err instanceof HttpErro) return res.status(err.status).json({ error: err.message, ...err.extra });
  if (err instanceof ZodError) {
    const i = err.issues[0];
    const campo = i.path.join('.');
    return res.status(400).json({ error: campo ? `${campo}: ${i.message}` : i.message });
  }
  if (CODIGOS_PRISMA[err.code]) {
    const [status, error] = CODIGOS_PRISMA[err.code];
    return res.status(status).json({ error });
  }
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON inválido.' });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Dados grandes demais.' });
  console.error(`[erro] ${req.method} ${req.path}`, err);
  res.status(500).json({ error: 'Erro interno no servidor.' });
}

module.exports = { HttpErro, tratarErros };
