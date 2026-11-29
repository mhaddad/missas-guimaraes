-- Atualização guiada pelas paróquias (ADR-006): o link de cada paróquia e o que as paróquias
-- enviam por ele, para o Arciprestado rever. Um envio nunca muda os dados sozinho: um
-- administrador aplica-o no painel com as gravações normais (que ficam em gravacoes + versoes).

-- Um link por paróquia. Gerar outro substitui o anterior (o antigo deixa de valer).
CREATE TABLE ligacoes (
  entidade_id TEXT PRIMARY KEY,
  codigo TEXT NOT NULL UNIQUE,
  criado_por TEXT NOT NULL,
  criado_em TEXT NOT NULL
);

-- O que a paróquia enviou (dados em JSON, no formato de pacotes/dados/src/envio.ts) e quem
-- preencheu (nome, telefone e ligação à paróquia: dados pessoais, só para os administradores).
CREATE TABLE envios (
  id TEXT PRIMARY KEY,
  entidade_id TEXT NOT NULL,
  pela_ligacao INTEGER NOT NULL CHECK (pela_ligacao IN (0, 1)),
  dados TEXT NOT NULL,
  pessoa TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'pendente' CHECK (estado IN ('pendente', 'tratado', 'descartado')),
  criado_em TEXT NOT NULL,
  tratado_em TEXT,
  tratado_por TEXT
);
CREATE INDEX envios_estado ON envios (estado, criado_em);
CREATE INDEX envios_entidade ON envios (entidade_id, estado);
