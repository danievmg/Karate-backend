-- As migrations antigas paravam em "usuarios": dojos, membros_dojo, vinculos_responsaveis e
-- usuarios.email_verificado só existiam em bancos atualizados com "prisma db push".
-- Por isso tudo aqui é idempotente: funciona em banco novo, em banco só com as migrations
-- antigas e em banco que já recebeu o db push, sem apagar dados.

DO $$ BEGIN
  CREATE TYPE "PapelMembro" AS ENUM ('ADMIN', 'INSTRUTOR', 'MESARIO', 'ALUNO');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TYPE "PapelMembro" ADD VALUE IF NOT EXISTS 'MESARIO' BEFORE 'ALUNO';
DO $$ BEGIN
  CREATE TYPE "StatusSolicitacao" AS ENUM ('PENDENTE', 'ACEITO', 'RECUSADO');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE "TipoCodigo" AS ENUM ('VERIFICAR_EMAIL', 'REDEFINIR_SENHA');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Usuários
ALTER TABLE "usuarios" ADD COLUMN IF NOT EXISTS "email_verificado" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "usuarios" ADD COLUMN IF NOT EXISTS "google_id" TEXT;
ALTER TABLE "usuarios" ADD COLUMN IF NOT EXISTS "sessao_versao" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "usuarios" ALTER COLUMN "senha" DROP NOT NULL;
ALTER TABLE "usuarios" ALTER COLUMN "role" SET DEFAULT 'aluno';
CREATE UNIQUE INDEX IF NOT EXISTS "usuarios_google_id_key" ON "usuarios"("google_id");
-- Administradores atuais não ficam trancados para fora; os demais confirmam o e-mail no próximo login.
UPDATE "usuarios" SET "email_verificado" = true WHERE "role" = 'admin';

-- Dojos
CREATE TABLE IF NOT EXISTS "dojos" (
    "id" SERIAL NOT NULL,
    "nome" TEXT NOT NULL,
    "logo_url" TEXT,
    "criador_id" INTEGER NOT NULL,
    "data_criacao" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "dojos_pkey" PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS "membros_dojo" (
    "id" SERIAL NOT NULL,
    "dojo_id" INTEGER NOT NULL,
    "usuario_id" INTEGER NOT NULL,
    "papel" "PapelMembro" NOT NULL DEFAULT 'ALUNO',
    "status" "StatusSolicitacao" NOT NULL DEFAULT 'PENDENTE',
    "data_solicitacao" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "membros_dojo_pkey" PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS "vinculos_responsaveis" (
    "id" SERIAL NOT NULL,
    "atleta_id" INTEGER NOT NULL,
    "responsavel_id" INTEGER NOT NULL,
    "parentesco" TEXT,
    "data_vinculo" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "vinculos_responsaveis_pkey" PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS "codigos_email" (
    "id" SERIAL NOT NULL,
    "usuario_id" INTEGER NOT NULL,
    "tipo" "TipoCodigo" NOT NULL,
    "codigo_hash" TEXT NOT NULL,
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "expira_em" TIMESTAMP(3) NOT NULL,
    "usado_em" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "codigos_email_pkey" PRIMARY KEY ("id")
);

-- Atletas e eventos passam a pertencer a um dojo (os antigos ficam sem dojo até o admin importar)
ALTER TABLE "atletas" ADD COLUMN IF NOT EXISTS "email" TEXT;
ALTER TABLE "atletas" ADD COLUMN IF NOT EXISTS "dojo_id" INTEGER;
ALTER TABLE "atletas" ADD COLUMN IF NOT EXISTS "usuario_id" INTEGER;
ALTER TABLE "eventos" ADD COLUMN IF NOT EXISTS "dojo_id" INTEGER;

-- Índices
CREATE INDEX IF NOT EXISTS "atletas_dojo_id_nome_idx" ON "atletas"("dojo_id", "nome");
CREATE INDEX IF NOT EXISTS "atletas_usuario_id_idx" ON "atletas"("usuario_id");
CREATE INDEX IF NOT EXISTS "atletas_email_idx" ON "atletas"("email");
CREATE INDEX IF NOT EXISTS "eventos_dojo_id_data_idx" ON "eventos"("dojo_id", "data");
CREATE INDEX IF NOT EXISTS "pontuacoes_kata_atleta_id_data_idx" ON "pontuacoes_kata"("atleta_id", "data");
CREATE INDEX IF NOT EXISTS "pontuacoes_kata_evento_id_idx" ON "pontuacoes_kata"("evento_id");
CREATE INDEX IF NOT EXISTS "pontuacoes_kumite_atleta_id_data_idx" ON "pontuacoes_kumite"("atleta_id", "data");
CREATE INDEX IF NOT EXISTS "pontuacoes_kumite_evento_id_idx" ON "pontuacoes_kumite"("evento_id");
CREATE INDEX IF NOT EXISTS "membros_dojo_usuario_id_status_idx" ON "membros_dojo"("usuario_id", "status");
CREATE INDEX IF NOT EXISTS "vinculos_responsaveis_responsavel_id_idx" ON "vinculos_responsaveis"("responsavel_id");
CREATE INDEX IF NOT EXISTS "codigos_email_usuario_id_tipo_idx" ON "codigos_email"("usuario_id", "tipo");
CREATE UNIQUE INDEX IF NOT EXISTS "membros_dojo_dojo_id_usuario_id_key" ON "membros_dojo"("dojo_id", "usuario_id");
CREATE UNIQUE INDEX IF NOT EXISTS "vinculos_responsaveis_atleta_id_responsavel_id_key" ON "vinculos_responsaveis"("atleta_id", "responsavel_id");

-- Chaves estrangeiras. Apagar um evento não apaga mais as notas dos alunos (SET NULL);
-- apagar um usuário não apaga mais o dojo que ele fundou (RESTRICT).
ALTER TABLE "atletas" DROP CONSTRAINT IF EXISTS "atletas_dojo_id_fkey";
ALTER TABLE "atletas" ADD CONSTRAINT "atletas_dojo_id_fkey" FOREIGN KEY ("dojo_id") REFERENCES "dojos"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "atletas" DROP CONSTRAINT IF EXISTS "atletas_usuario_id_fkey";
ALTER TABLE "atletas" ADD CONSTRAINT "atletas_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "eventos" DROP CONSTRAINT IF EXISTS "eventos_dojo_id_fkey";
ALTER TABLE "eventos" ADD CONSTRAINT "eventos_dojo_id_fkey" FOREIGN KEY ("dojo_id") REFERENCES "dojos"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pontuacoes_kata" DROP CONSTRAINT IF EXISTS "pontuacoes_kata_evento_id_fkey";
ALTER TABLE "pontuacoes_kata" ADD CONSTRAINT "pontuacoes_kata_evento_id_fkey" FOREIGN KEY ("evento_id") REFERENCES "eventos"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "pontuacoes_kumite" DROP CONSTRAINT IF EXISTS "pontuacoes_kumite_evento_id_fkey";
ALTER TABLE "pontuacoes_kumite" ADD CONSTRAINT "pontuacoes_kumite_evento_id_fkey" FOREIGN KEY ("evento_id") REFERENCES "eventos"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "dojos" DROP CONSTRAINT IF EXISTS "dojos_criador_id_fkey";
ALTER TABLE "dojos" ADD CONSTRAINT "dojos_criador_id_fkey" FOREIGN KEY ("criador_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "membros_dojo" DROP CONSTRAINT IF EXISTS "membros_dojo_dojo_id_fkey";
ALTER TABLE "membros_dojo" ADD CONSTRAINT "membros_dojo_dojo_id_fkey" FOREIGN KEY ("dojo_id") REFERENCES "dojos"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "membros_dojo" DROP CONSTRAINT IF EXISTS "membros_dojo_usuario_id_fkey";
ALTER TABLE "membros_dojo" ADD CONSTRAINT "membros_dojo_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vinculos_responsaveis" DROP CONSTRAINT IF EXISTS "vinculos_responsaveis_atleta_id_fkey";
ALTER TABLE "vinculos_responsaveis" ADD CONSTRAINT "vinculos_responsaveis_atleta_id_fkey" FOREIGN KEY ("atleta_id") REFERENCES "atletas"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vinculos_responsaveis" DROP CONSTRAINT IF EXISTS "vinculos_responsaveis_responsavel_id_fkey";
ALTER TABLE "vinculos_responsaveis" ADD CONSTRAINT "vinculos_responsaveis_responsavel_id_fkey" FOREIGN KEY ("responsavel_id") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "codigos_email" DROP CONSTRAINT IF EXISTS "codigos_email_usuario_id_fkey";
ALTER TABLE "codigos_email" ADD CONSTRAINT "codigos_email_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;
