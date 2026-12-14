const config = require('./config');
const express = require('express');
const cors = require('cors');
const { HttpErro, tratarErros } = require('./erros');
const { autenticar } = require('./auth');

const app = express();
app.disable('x-powered-by');
if (config.producao) app.set('trust proxy', 1); // a Vercel fica na frente: usa o IP real no limite de tentativas

app.use(cors({
  origin: config.origens,
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  maxAge: 86400,
}));
app.use(express.json({ limit: '100kb' }));

app.get('/api/health', (req, res) => res.json({ ok: true }));
app.use('/api', require('./rotas/contas')); // login, cadastro, Google, senha (públicas)

app.use('/api', autenticar); // daqui para baixo, só logado
app.use('/api/usuarios', require('./rotas/usuarios'));
app.use('/api/dojos', require('./rotas/dojos'));
app.use('/api/atletas', require('./rotas/atletas'));
app.use('/api/eventos', require('./rotas/eventos'));
app.use('/api/pontuacoes', require('./rotas/pontuacoes'));
app.use('/api/vinculos', require('./rotas/vinculos'));
app.use('/api/presencas', require('./rotas/presencas'));
app.use('/api/metas', require('./rotas/metas'));

app.use((req) => { throw new HttpErro(404, `Rota não encontrada: ${req.method} ${req.path}`); });
app.use(tratarErros);

module.exports = app;
