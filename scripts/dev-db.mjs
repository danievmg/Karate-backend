// Postgres embutido para DESENVOLVIMENTO, sem instalar nada. Dados em ./.devdb
// Uso: npm run db:dev (deixe aberto; feche com Ctrl+C)
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const port = Number(process.env.DEV_DB_PORT || 5433);
const db = await PGlite.create('./.devdb');
const server = new PGLiteSocketServer({ db, port, host: '127.0.0.1', maxConnections: 10 });
await server.start();
console.log(`Banco de desenvolvimento pronto em 127.0.0.1:${port}`);

setInterval(() => db.query('CHECKPOINT').catch(() => {}), 30000);
let parando = false;
const parar = async () => {
  if (parando) return;
  parando = true;
  await server.stop();
  await db.close();
  process.exit(0);
};
for (const s of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(s, parar);
