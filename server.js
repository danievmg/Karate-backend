const app = require('./src/app');

// Na Vercel o arquivo é importado (não chama listen); localmente sobe o servidor.
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => console.log(`🥋 API do Karate rodando em http://localhost:${PORT}/api`));
}

module.exports = app;
