-- Tipo da avaliação: o formulário já perguntava, mas o valor nunca era gravado.
ALTER TABLE "pontuacoes_kata" ADD COLUMN "tipo" TEXT NOT NULL DEFAULT 'treino';
ALTER TABLE "pontuacoes_kumite" ADD COLUMN "tipo" TEXT NOT NULL DEFAULT 'treino';
-- Registros antigos: recupera pelo evento. Sem evento, ficam como treino.
UPDATE "pontuacoes_kata" p SET "tipo" = 'competicao' FROM "eventos" e WHERE e."id" = p."evento_id" AND e."tipo" = 'competicao';
UPDATE "pontuacoes_kumite" p SET "tipo" = 'competicao' FROM "eventos" e WHERE e."id" = p."evento_id" AND e."tipo" = 'competicao';

CREATE TABLE "presencas" (
    "id" SERIAL NOT NULL,
    "atleta_id" INTEGER NOT NULL,
    "data" DATE NOT NULL,
    "presente" BOOLEAN NOT NULL,
    CONSTRAINT "presencas_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "metas" (
    "id" SERIAL NOT NULL,
    "atleta_id" INTEGER NOT NULL,
    "indicador" TEXT NOT NULL,
    "alvo" DOUBLE PRECISION NOT NULL,
    "prazo" DATE NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "metas_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "presencas_atleta_id_data_key" ON "presencas"("atleta_id", "data");
CREATE INDEX "presencas_data_idx" ON "presencas"("data");
CREATE INDEX "metas_atleta_id_idx" ON "metas"("atleta_id");
ALTER TABLE "presencas" ADD CONSTRAINT "presencas_atleta_id_fkey" FOREIGN KEY ("atleta_id") REFERENCES "atletas"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "metas" ADD CONSTRAINT "metas_atleta_id_fkey" FOREIGN KEY ("atleta_id") REFERENCES "atletas"("id") ON DELETE CASCADE ON UPDATE CASCADE;
