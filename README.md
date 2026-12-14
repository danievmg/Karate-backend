# Karatê Pro - API

Express 5 + Prisma + PostgreSQL. O site fica em `Karate-Frontend-ProjetoGit`.

## Rodar no computador

```bash
npm install
cp .env.example .env     # preencha o JWT_SECRET
npm run db:dev           # terminal 1: banco embutido, não precisa instalar Postgres
npm run db:migrar        # terminal 2: cria as tabelas
npm run dev              # API em http://localhost:3000/api
```

Sem e-mail configurado, os códigos de confirmação aparecem no terminal da API. `npm test` testa tudo num banco temporário.

## Quem pode o quê

| Papel | Definido em | Pode |
|---|---|---|
| Administrador do sistema | `ADMIN_EMAIL` ou tela Usuários | Tudo |
| Mestre | Quem cadastra o dojo | Membros, alunos, eventos e notas do próprio dojo |
| Instrutor | Mestre, na tela Dojos | Alunos, eventos e notas do dojo |
| Mesário | Mestre, na tela Dojos | Ver os alunos do dojo e lançar notas |
| Aluno / Responsável | Cadastro / tela Responsáveis | Ver só a própria ficha ou a do dependente |

As regras ficam em `src/permissoes.js`.

## Publicar na Vercel

1. Cadastre as variáveis do `.env.example`. `JWT_SECRET` é obrigatório (mínimo de 32 caracteres).
2. O build de produção roda `scripts/migrar.js`, que atualiza o banco sem apagar dados. Para rodar à mão: `npm run db:migrar`.
3. Mudou o `schema.prisma`? Crie a migration com `npx prisma migrate dev --name nome_da_mudanca`. Não use `db push`.
