// Aplica as migrations com segurança. Substitui o "prisma db push", que não deixa histórico.
// Se o banco foi criado com db push (sem histórico de migrations), marca as antigas como
// aplicadas e roda só a nova, que é idempotente. Nunca apaga dados.
require('dotenv').config({ quiet: true });
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const raiz = path.join(__dirname, '..');
const ANTIGAS = fs
  .readdirSync(path.join(raiz, 'prisma/migrations'))
  .filter((n) => /^20260302\d+_/.test(n))
  .sort();

// No build da Vercel, só a produção altera o banco (previews costumam usar a mesma DATABASE_URL).
if (process.argv.includes('--vercel') && process.env.VERCEL_ENV !== 'production') {
  console.log('Preview: migrations não executadas.');
  process.exit(0);
}
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL não configurada.');
  process.exit(1);
}

// Pooler (Neon/Supabase) atrapalha migrations: se houver DIRECT_URL, usa ela só aqui.
const env = { ...process.env, DATABASE_URL: process.env.DIRECT_URL || process.env.DATABASE_URL };
const cli = require.resolve('prisma/build/index.js');

function prisma(...args) {
  const r = spawnSync(process.execPath, [cli, ...args], { cwd: raiz, env, encoding: 'utf8' });
  const saida = `${r.stdout || ''}${r.stderr || ''}`;
  console.log(saida.trim());
  return { ok: r.status === 0, saida };
}

let r = prisma('migrate', 'deploy');
if (!r.ok && r.saida.includes('P3005')) {
  console.log('Banco criado sem histórico de migrations: registrando as antigas...');
  for (const nome of ANTIGAS) {
    if (!prisma('migrate', 'resolve', '--applied', nome).ok) process.exit(1);
  }
  r = prisma('migrate', 'deploy');
}
process.exit(r.ok ? 0 : 1);
