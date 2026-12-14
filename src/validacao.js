const { z } = require('zod');
z.config(z.locales.pt());

// Os formulários mandam "" (e às vezes "null") para campo vazio.
const limpar = (v) => (v === undefined || v === '' || v === 'null' ? null : v);
const opcional = (schema) => z.any().default(null).transform(limpar).pipe(schema.nullable());

const id = z.coerce.number().int().positive().max(2147483647);
const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
const senha = z.string().min(8, 'A senha precisa ter pelo menos 8 caracteres')
  .refine((s) => Buffer.byteLength(s) <= 72, 'A senha é longa demais');
const nome = z.string().trim().min(2).max(120);
// z.coerce.date() aceitaria null como 1970: exige texto antes de converter
const data = z.string().min(8).pipe(z.coerce.date())
  .refine((d) => d.getUTCFullYear() >= 1900 && d.getUTCFullYear() <= 2100, 'Data inválida');
const texto = (max) => opcional(z.string().trim().max(max));
const contagem = z.any().default(null).transform((v) => limpar(v) ?? 0).pipe(z.coerce.number().int().min(0).max(999));
const nota = z.any().default(null).transform((v) => limpar(v) ?? 0).pipe(z.coerce.number().min(0).max(10));

const tipo_evento = z.any().transform((v) => (v === 'competicao' ? 'competicao' : 'treino'));
const base = { tipo_evento: tipo_evento.default('treino'), atleta_id: id, evento_id: opcional(id), data, resultado: texto(30), observacoes: texto(2000) };

module.exports = {
  id, email, senha, nome, data,
  login: z.object({ email, senha: z.string().min(1).max(200) }),
  cadastro: z.object({ nome, email, senha }),
  dojo: z.object({ nome, logo_url: opcional(z.url({ protocol: /^https?$/ }).max(500)) }),
  atleta: z.object({
    nome,
    faixa: texto(30),
    sexo: texto(20),
    peso: opcional(z.coerce.number().min(1).max(400)),
    data_nascimento: opcional(data),
    email: opcional(email),
    dojo_id: opcional(id),
  }),
  evento: z.object({
    nome, tipo: texto(30), data, local: texto(200), observacoes: texto(2000), dojo_id: opcional(id),
  }),
  kata: z.object({
    ...base,
    nome_kata: texto(120).transform((v) => v || ''),
    nota_tecnica: nota,
    nota_atletica: nota,
  }),
  kumite: z.object({
    ...base,
    adversario_nome: texto(120),
    ippon: contagem,
    waza_ari: contagem,
    yuko: contagem,
    pontos_sofridos: contagem,
  }),
  chamada: z.object({
    dojo_id: id,
    data,
    presencas: z.array(z.object({ atleta_id: id, presente: z.boolean() })).min(1).max(1000),
  }),
  meta: z.object({
    atleta_id: id,
    indicador: z.enum(['media_kata', 'taxa_vitoria', 'media_pontos', 'frequencia']),
    alvo: z.coerce.number().positive().max(100),
    prazo: data,
  }).refine((m) => m.indicador !== 'media_kata' || m.alvo <= 10, { path: ['alvo'], message: 'A nota de kata vai até 10' }),
  vinculo: z.object({ atleta_id: id, responsavel_email: email, parentesco: texto(40) }),
};
