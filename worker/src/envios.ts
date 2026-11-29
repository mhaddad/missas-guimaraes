/**
 * Atualização guiada pelas paróquias (ADR-006). REVISÃO DE SEGURANÇA OBRIGATÓRIA: envio público
 * sem login, links por paróquia e dados pessoais de quem preenche.
 *
 * - `POST /atualizar/envio`: a paróquia envia o que reviu (Turnstile, limite por IP, corpo
 *   pequeno, leitura estrita em `@missas/dados/envio`). Os locais têm de ser locais publicados da
 *   paróquia. O envio fica `pendente`: **nunca muda dados**. Um administrador aplica-o no painel
 *   com as gravações normais e marca-o como tratado (ou descarta-o).
 * - Links: um código aleatório por paróquia (`ligacoes`). Com o código, a paróquia vem do código
 *   (e o envio fica marcado como vindo do link dela); no link geral, a pessoa escolhe a paróquia.
 *   Gerar um link novo invalida o anterior.
 * - Quem preenche (nome, telefone, ligação à paróquia) fica no D1 e só os administradores o veem.
 *   Não se guarda o IP.
 */
import {
  lerPedidoEnvio,
  LIMITES_ENVIO,
  PADRAO_CODIGO,
  type DadosEnvio,
  type PessoaEnvio,
} from "@missas/dados/envio";
import { lerEntidade, lerLocais } from "./bd.ts";
import { verificarTurnstile } from "./relato.ts";

export interface EnvEnvios {
  BD?: D1Database;
  TURNSTILE_SECRET?: string;
  LIMITE_ENVIOS?: RateLimit;
}

export const ESTADOS_ENVIO = ["pendente", "tratado", "descartado"] as const;
export type EstadoEnvio = (typeof ESTADOS_ENVIO)[number];
export const PADRAO_ID_ENVIO = /^e_[0-9a-f]{12}$/;
const MAXIMO_LISTA = 300;
const ALFABETO = "abcdefghijkmnpqrstuvwxyz23456789";

export interface EnvioPainel {
  id: string;
  entidade: { id: string; nome: string };
  /** Veio do link da paróquia (e não do link geral). */
  pela_ligacao: boolean;
  dados: DadosEnvio;
  pessoa: PessoaEnvio;
  estado: EstadoEnvio;
  criado_em: string;
  tratado_em: string | null;
  tratado_por: string | null;
}

function erro(estado: number, codigo: string): Response {
  return Response.json({ ok: false, erro: codigo }, { status: estado });
}

/** Código novo, com 80 bits aleatórios (16 caracteres de um alfabeto de 32). */
export function gerarCodigo(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((b) => ALFABETO[b & 31]).join("");
}

export async function entidadeDaLigacao(bd: D1Database, codigo: string): Promise<string | null> {
  if (!PADRAO_CODIGO.test(codigo)) return null;
  return (
    (await bd
      .prepare("SELECT entidade_id FROM ligacoes WHERE codigo = ?")
      .bind(codigo)
      .first<string>("entidade_id")) ?? null
  );
}

export async function obterLigacao(
  bd: D1Database,
  entidade: string,
): Promise<{ codigo: string; criado_em: string } | null> {
  return bd
    .prepare("SELECT codigo, criado_em FROM ligacoes WHERE entidade_id = ?")
    .bind(entidade)
    .first<{ codigo: string; criado_em: string }>();
}

/** Gera o link da paróquia (substitui o anterior) e regista-o na auditoria, numa transação. */
export async function criarLigacao(
  bd: D1Database,
  entidade: string,
  quem: string,
  agora: Date,
): Promise<{ codigo: string; criado_em: string }> {
  const codigo = gerarCodigo();
  const criadoEm = agora.toISOString();
  await bd.batch([
    bd
      .prepare(
        `INSERT INTO ligacoes (entidade_id, codigo, criado_por, criado_em) VALUES (?, ?, ?, ?)
         ON CONFLICT (entidade_id) DO UPDATE SET codigo = excluded.codigo,
           criado_por = excluded.criado_por, criado_em = excluded.criado_em`,
      )
      .bind(entidade, codigo, quem, criadoEm),
    bd
      .prepare("INSERT INTO auditoria (contacto_id, acao, detalhe, criado_em) VALUES (?, ?, ?, ?)")
      // O código não vai para a auditoria: só que um link novo foi gerado.
      .bind(quem, "ligacao.criar", JSON.stringify({ entidade }), criadoEm),
  ]);
  return { codigo, criado_em: criadoEm };
}

/**
 * Locais publicados da paróquia (os únicos que a página mostra e que um envio pode referir).
 * `null` se a paróquia não existir.
 */
async function locaisPublicados(bd: D1Database, entidade: string): Promise<Set<string> | null> {
  const registo = await lerEntidade(bd, entidade);
  if (!registo) return null;
  const locais = await lerLocais(bd, registo.dados.locais);
  return new Set(
    registo.dados.locais.filter((id) => {
      const l = locais.get(id)?.dados;
      return l !== undefined && l.publicar && l.entidade === entidade;
    }),
  );
}

export async function tratarEnvio(
  pedido: Request,
  env: EnvEnvios,
  agora = new Date(),
): Promise<Response> {
  if (pedido.method !== "POST") return erro(405, "metodo");
  if (!env.BD || !env.TURNSTILE_SECRET) return erro(503, "indisponivel");
  if (!(pedido.headers.get("content-type") ?? "").startsWith("application/json"))
    return erro(415, "tipo");

  const ip = pedido.headers.get("cf-connecting-ip");
  if (env.LIMITE_ENVIOS) {
    const { success } = await env.LIMITE_ENVIOS.limit({ key: `envio:${ip ?? "sem-ip"}` });
    if (!success) return erro(429, "limite");
  }

  const texto = await pedido.text();
  if (texto.length > LIMITES_ENVIO.corpo) return erro(413, "tamanho");
  let corpo: unknown;
  try {
    corpo = JSON.parse(texto);
  } catch {
    return erro(400, "corpo");
  }
  const lido = lerPedidoEnvio(corpo);
  if (typeof lido === "string") return erro(400, lido);

  if (!(await verificarTurnstile(env.TURNSTILE_SECRET, lido.token, ip)))
    return erro(403, "verificacao");

  const bd = env.BD;
  const entidade = lido.codigo ? await entidadeDaLigacao(bd, lido.codigo) : lido.entidade;
  if (!entidade) return erro(404, "ligacao");
  const publicados = await locaisPublicados(bd, entidade);
  if (!publicados) return erro(404, "entidade");
  if (lido.dados.locais.some((l) => !l.novo && !publicados.has(l.id))) return erro(400, "locais");

  const id = `e_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  await bd
    .prepare(
      "INSERT INTO envios (id, entidade_id, pela_ligacao, dados, pessoa, estado, criado_em) VALUES (?, ?, ?, ?, ?, 'pendente', ?)",
    )
    .bind(
      id,
      entidade,
      lido.codigo ? 1 : 0,
      JSON.stringify(lido.dados),
      JSON.stringify(lido.pessoa),
      agora.toISOString(),
    )
    .run();
  return Response.json({ ok: true, id }, { status: 201 });
}

// ── Painel (só administradores: a verificação do perfil está em `api/painel.ts`) ─────────────

interface Linha {
  id: string;
  entidade_id: string;
  entidade_nome: string | null;
  pela_ligacao: number;
  dados: string;
  pessoa: string;
  estado: EstadoEnvio;
  criado_em: string;
  tratado_em: string | null;
  tratado_por: string | null;
}

const SELECAO = `SELECT v.id, v.entidade_id, json_extract(e.dados, '$.nome') AS entidade_nome,
    v.pela_ligacao, v.dados, v.pessoa, v.estado, v.criado_em, v.tratado_em, v.tratado_por
  FROM envios v LEFT JOIN entidades e ON e.id = v.entidade_id`;

function paraPainel(l: Linha): EnvioPainel {
  return {
    id: l.id,
    entidade: { id: l.entidade_id, nome: l.entidade_nome ?? l.entidade_id },
    pela_ligacao: l.pela_ligacao === 1,
    dados: JSON.parse(l.dados) as DadosEnvio,
    pessoa: JSON.parse(l.pessoa) as PessoaEnvio,
    estado: l.estado,
    criado_em: l.criado_em,
    tratado_em: l.tratado_em,
    tratado_por: l.tratado_por,
  };
}

/** Envios do mais recente para o mais antigo, com filtros opcionais. */
export async function listarEnvios(
  bd: D1Database,
  filtro: { estado?: EstadoEnvio; entidade?: string } = {},
): Promise<EnvioPainel[]> {
  const { results } = await bd
    .prepare(
      `${SELECAO} WHERE (?1 IS NULL OR v.estado = ?1) AND (?2 IS NULL OR v.entidade_id = ?2)
       ORDER BY v.criado_em DESC LIMIT ${MAXIMO_LISTA}`,
    )
    .bind(filtro.estado ?? null, filtro.entidade ?? null)
    .all<Linha>();
  return results.map(paraPainel);
}

export async function obterEnvio(bd: D1Database, id: string): Promise<EnvioPainel | null> {
  const l = await bd.prepare(`${SELECAO} WHERE v.id = ?`).bind(id).first<Linha>();
  return l ? paraPainel(l) : null;
}

/**
 * Muda o estado e regista-o na auditoria, numa transação. Só muda se o envio ainda estiver em
 * `de` (com dois pedidos ao mesmo tempo, o segundo devolve `false`).
 */
export async function mudarEstadoEnvio(
  bd: D1Database,
  m: {
    id: string;
    de: EstadoEnvio;
    para: EstadoEnvio;
    entidade: string;
    quem: string;
    agora: Date;
  },
): Promise<boolean> {
  const quando = m.agora.toISOString();
  const tratado = m.para === "pendente" ? null : quando;
  const [atualizacao] = await bd.batch([
    bd
      .prepare(
        "UPDATE envios SET estado = ?, tratado_em = ?, tratado_por = ? WHERE id = ? AND estado = ?",
      )
      .bind(m.para, tratado, tratado ? m.quem : null, m.id, m.de),
    bd
      .prepare(
        "INSERT INTO auditoria (contacto_id, acao, detalhe, criado_em) SELECT ?, ?, ?, ? WHERE changes() > 0",
      )
      .bind(
        m.quem,
        `envio.${m.para}`,
        JSON.stringify({ id: m.id, entidade: m.entidade, de: m.de }),
        quando,
      ),
  ]);
  return (atualizacao?.meta.changes ?? 0) > 0;
}

export async function contarEnviosPendentes(bd: D1Database): Promise<number> {
  return Number(
    (await bd
      .prepare("SELECT count(*) AS n FROM envios WHERE estado = 'pendente'")
      .first<number>("n")) ?? 0,
  );
}
