require('dotenv').config({ quiet: true });
const crypto = require('crypto');

const producao = process.env.NODE_ENV === 'production' || !!process.env.VERCEL;

let jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret || jwtSecret.length < 32) {
  if (producao) throw new Error('Configure JWT_SECRET com pelo menos 32 caracteres aleatórios.');
  console.warn('[config] JWT_SECRET ausente ou curto: usando um temporário (o login cai ao reiniciar).');
  jwtSecret = crypto.randomBytes(32).toString('hex');
}

const lista = (v) => (v || '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
const frontendUrl = lista(process.env.FRONTEND_URL)[0]
  || (producao ? 'https://karate-frontend-psi.vercel.app' : 'http://localhost:5173');

module.exports = {
  producao,
  jwtSecret,
  frontendUrl,
  googleClientId: process.env.GOOGLE_CLIENT_ID || null,
  adminEmail: (process.env.ADMIN_EMAIL || '').trim().toLowerCase(),
  origens: [
    frontendUrl,
    'https://karate-frontend-psi.vercel.app',
    'https://karate-frontend-git-projetogit-daniel-rls-projects.vercel.app',
    ...lista(process.env.CORS_ORIGINS),
    ...(producao ? [] : ['http://localhost:5173', 'http://localhost:4173']),
  ],
};
