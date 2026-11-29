/**
 * Atualização guiada (`/atualizar/`): o que uma paróquia envia sem login, para o Arciprestado
 * rever e aplicar no painel. REVISÃO DE SEGURANÇA OBRIGATÓRIA: é texto do público, guardado e
 * mostrado no painel. Um envio nunca muda dados sozinho: fica pendente até um administrador o
 * aplicar com as gravações normais (guardas, validação e histórico).
 *
 * Módulo leve: a página pública usa-o para montar o envio e o Worker para o verificar (leitura
 * estrita, com limites). Os contactos seguem a forma canónica de `contactos.ts`.
 */
import {
  LIMITES_CONTACTOS,
  normalizarTelefone,
  problemaNosContactos,
  type ContactosPublicos,
} from "./contactos.ts";

export const DIAS_SEMANA = ["seg", "ter", "qua", "qui", "sex", "sab", "dom"] as const;
export type DiaSemana = (typeof DIAS_SEMANA)[number];
export const MOTIVOS_ABERTURA = ["visitas", "oracao", "adoracao"] as const;
export type MotivoAbertura = (typeof MOTIVOS_ABERTURA)[number];
export const TIPOS_LOCAL_NOVO = ["igreja", "capela", "santuario", "lar", "outro"] as const;
export type TipoLocalNovo = (typeof TIPOS_LOCAL_NOVO)[number];
export const LIGACOES_PESSOA = ["paroco", "cartorio", "outra"] as const;
export type LigacaoPessoa = (typeof LIGACOES_PESSOA)[number];

export const ROTULOS_MOTIVO: Record<MotivoAbertura, string> = {
  visitas: "Visitas",
  oracao: "Oração pessoal",
  adoracao: "Adoração ao Santíssimo",
};
export const ROTULOS_LIGACAO: Record<LigacaoPessoa, string> = {
  paroco: "Pároco",
  cartorio: "Cartório ou secretaria paroquial",
  outra: "Outra pessoa da paróquia",
};
export const ROTULOS_TIPO_NOVO: Record<TipoLocalNovo, string> = {
  igreja: "Igreja",
  capela: "Capela",
  santuario: "Santuário",
  lar: "Lar ou hospital",
  outro: "Outro sítio",
};

export const LIMITES_ENVIO = {
  /** Corpo do pedido, em caracteres. */
  corpo: 40_000,
  locais: 20,
  /** Horários retirados, mudados ou novos, em cada local. */
  horarios: 30,
  periodos: 14,
  chave: 2000,
  texto: 300,
  descricao: 1000,
  nome: 80,
  token: 2048,
} as const;

/** Código do link de uma paróquia: 16 caracteres sem os que se confundem (0/o, 1/l). */
export const PADRAO_CODIGO = /^[a-km-np-z2-9]{16}$/;
const PADRAO_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** Id de uma igreja ou capela que a paróquia acrescenta (ainda sem id no D1). */
export const PADRAO_ID_NOVO = /^novo-[1-9]\d?$/;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

export interface MoradaEnviada {
  morada: string | null;
  codigo_postal: string | null;
  localidade: string | null;
  freguesia: string | null;
  /** O ponto no mapa está errado (num local novo, sempre `false`). */
  mapa_errado: boolean;
  /** Onde fica, para pôr no mapa. */
  nota_mapa: string | null;
}

/** Um horário existente, como a pessoa o viu: a chave canónica (para o encontrar) e o texto. */
export interface HorarioVisto {
  chave: string;
  texto: string;
}

export interface MissaNova {
  dias: DiaSemana[];
  hora: string;
  epoca: "inverno" | "verao" | null;
}

export interface HorariosEnviados {
  retirar: HorarioVisto[];
  mudar: (HorarioVisto & { hora: string })[];
  novos: MissaNova[];
  descricao: string | null;
}

export interface AberturaEnviada {
  /** Vazio: só abre para as missas. */
  periodos: { dias: DiaSemana[]; de: string; ate: string }[];
  motivos: MotivoAbertura[];
  nota: string | null;
}

export interface LocalEnviado {
  /** Id de um local publicado da paróquia, ou `novo-N` para um que a pessoa acrescentou. */
  id: string;
  novo: { tipo: TipoLocalNovo; nome: string; localidade: string | null } | null;
  /** Já não há missa neste local (só nos existentes; os outros campos ficam `null`). */
  sem_missa: boolean;
  /** `null`: confirmou a morada (ou, num local novo, não a indicou). */
  morada: MoradaEnviada | null;
  /** `null`: confirmou os horários. */
  horarios: HorariosEnviados | null;
  /** `null`: sem resposta nova (confirmou ou não sabe). */
  abertura: AberturaEnviada | null;
}

export interface DadosEnvio {
  /** `null`: confirmou os contactos. */
  contactos: ContactosPublicos | null;
  locais: LocalEnviado[];
  mensagem: string | null;
}

export interface PessoaEnvio {
  nome: string;
  telefone: string;
  ligacao: LigacaoPessoa;
}

export interface PedidoEnvio {
  /** Código do link da paróquia; `null` no link geral. */
  codigo: string | null;
  /** Paróquia escolhida no link geral (com código, a paróquia vem do código). */
  entidade: string | null;
  dados: DadosEnvio;
  pessoa: PessoaEnvio;
  token: string;
}

// ── Leitura estrita ─────────────────────────────────────────────────────────────────────────

class Recusa extends Error {}
const recusar = (campo: string): never => {
  throw new Recusa(campo);
};

function objeto(v: unknown, campo: string, chaves: readonly string[]): Record<string, unknown> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return recusar(campo);
  const o = v as Record<string, unknown>;
  if (!Object.keys(o).every((k) => chaves.includes(k))) recusar(campo);
  return o;
}

function lista(v: unknown, campo: string, maximo: number): unknown[] {
  if (!Array.isArray(v) || v.length > maximo) return recusar(campo);
  return v;
}

/**
 * Texto livre numa linha: espaços seguidos e quebras ficam um espaço só. Sem caracteres de
 * controlo. `null`, ausente ou vazio dá `null` quando `opcional`.
 */
function texto(v: unknown, campo: string, maximo: number, opcional: true): string | null;
function texto(v: unknown, campo: string, maximo: number, opcional?: false): string;
function texto(v: unknown, campo: string, maximo: number, opcional = false): string | null {
  if (v === null || v === undefined || v === "") return opcional ? null : recusar(campo);
  if (typeof v !== "string") return recusar(campo);
  // eslint-disable-next-line no-control-regex
  const limpo = v.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").replace(/\s+/g, " ").trim();
  if (!limpo) return opcional ? null : recusar(campo);
  if (limpo.length > maximo) recusar(campo);
  return limpo;
}

function dias(v: unknown, campo: string): DiaSemana[] {
  const l = lista(v, campo, 7);
  if (l.length === 0 || new Set(l).size !== l.length) recusar(campo);
  if (!l.every((d) => (DIAS_SEMANA as readonly unknown[]).includes(d))) recusar(campo);
  return DIAS_SEMANA.filter((d) => l.includes(d));
}

function hora(v: unknown, campo: string): string {
  return typeof v === "string" && HORA.test(v) ? v : recusar(campo);
}

const booleano = (v: unknown, campo: string): boolean =>
  typeof v === "boolean" ? v : recusar(campo);

function enumerado<T extends string>(v: unknown, valores: readonly T[], campo: string): T {
  return (valores as readonly unknown[]).includes(v) ? (v as T) : recusar(campo);
}

function lerMorada(v: unknown, novo: boolean): MoradaEnviada {
  const o = objeto(v, "morada", [
    "morada",
    "codigo_postal",
    "localidade",
    "freguesia",
    "mapa_errado",
    "nota_mapa",
  ]);
  const cp = texto(o.codigo_postal, "codigo_postal", 8, true);
  if (cp !== null && !/^\d{4}-\d{3}$/.test(cp)) recusar("codigo_postal");
  const mapaErrado = booleano(o.mapa_errado, "mapa_errado");
  if (novo && mapaErrado) recusar("mapa_errado");
  return {
    morada: texto(o.morada, "morada", LIMITES_CONTACTOS.morada, true),
    codigo_postal: cp,
    localidade: texto(o.localidade, "localidade", LIMITES_CONTACTOS.morada, true),
    freguesia: texto(o.freguesia, "freguesia", LIMITES_CONTACTOS.morada, true),
    mapa_errado: mapaErrado,
    nota_mapa: texto(o.nota_mapa, "nota_mapa", LIMITES_ENVIO.texto, true),
  };
}

function lerVisto(v: unknown, campo: string, comHora: boolean): HorarioVisto & { hora?: string } {
  const o = objeto(v, campo, comHora ? ["chave", "texto", "hora"] : ["chave", "texto"]);
  if (typeof o.chave !== "string" || o.chave.length === 0 || o.chave.length > LIMITES_ENVIO.chave)
    recusar(campo);
  return {
    chave: o.chave as string,
    texto: texto(o.texto, campo, LIMITES_ENVIO.texto),
    ...(comHora && { hora: hora(o.hora, campo) }),
  };
}

function lerHorarios(v: unknown): HorariosEnviados {
  const o = objeto(v, "horarios", ["retirar", "mudar", "novos", "descricao"]);
  const retirar = lista(o.retirar, "retirar", LIMITES_ENVIO.horarios).map((x) =>
    lerVisto(x, "retirar", false),
  );
  const mudar = lista(o.mudar, "mudar", LIMITES_ENVIO.horarios).map(
    (x) => lerVisto(x, "mudar", true) as HorarioVisto & { hora: string },
  );
  const novos = lista(o.novos, "novos", LIMITES_ENVIO.horarios).map((x): MissaNova => {
    const n = objeto(x, "novos", ["dias", "hora", "epoca"]);
    return {
      dias: dias(n.dias, "novos"),
      hora: hora(n.hora, "novos"),
      epoca: n.epoca === null || n.epoca === undefined ? null : enumerado<"inverno" | "verao">(n.epoca, ["inverno", "verao"], "novos"),
    };
  });
  return {
    retirar,
    mudar,
    novos,
    descricao: texto(o.descricao, "descricao", LIMITES_ENVIO.descricao, true),
  };
}

function lerAbertura(v: unknown): AberturaEnviada {
  const o = objeto(v, "abertura", ["periodos", "motivos", "nota"]);
  const periodos = lista(o.periodos, "periodos", LIMITES_ENVIO.periodos).map((x) => {
    const p = objeto(x, "periodos", ["dias", "de", "ate"]);
    const de = hora(p.de, "periodos");
    const ate = hora(p.ate, "periodos");
    if (ate <= de) recusar("periodos");
    return { dias: dias(p.dias, "periodos"), de, ate };
  });
  const motivos = lista(o.motivos ?? [], "motivos", MOTIVOS_ABERTURA.length).map((m) =>
    enumerado(m, MOTIVOS_ABERTURA, "motivos"),
  );
  if (new Set(motivos).size !== motivos.length) recusar("motivos");
  return { periodos, motivos, nota: texto(o.nota, "nota", LIMITES_ENVIO.texto, true) };
}

function lerLocal(v: unknown): LocalEnviado {
  const o = objeto(v, "locais", ["id", "novo", "sem_missa", "morada", "horarios", "abertura"]);
  const id = o.id;
  if (typeof id !== "string" || id.length > 80) return recusar("locais");
  const eNovo = PADRAO_ID_NOVO.test(id);
  if (!eNovo && !PADRAO_ID.test(id)) recusar("locais");
  let novo: LocalEnviado["novo"] = null;
  if (eNovo) {
    const n = objeto(o.novo, "novo", ["tipo", "nome", "localidade"]);
    const nome = texto(n.nome, "novo", LIMITES_ENVIO.nome);
    if (nome.length < 3) recusar("novo");
    novo = {
      tipo: enumerado(n.tipo, TIPOS_LOCAL_NOVO, "novo"),
      nome,
      localidade: texto(n.localidade, "novo", LIMITES_CONTACTOS.morada, true),
    };
  } else if (o.novo !== null && o.novo !== undefined) recusar("novo");
  const semMissa = booleano(o.sem_missa ?? false, "sem_missa");
  if (semMissa && eNovo) recusar("sem_missa");
  const local: LocalEnviado = {
    id,
    novo,
    sem_missa: semMissa,
    morada: o.morada === null || o.morada === undefined ? null : lerMorada(o.morada, eNovo),
    horarios: o.horarios === null || o.horarios === undefined ? null : lerHorarios(o.horarios),
    abertura: o.abertura === null || o.abertura === undefined ? null : lerAbertura(o.abertura),
  };
  if (semMissa && (local.morada || local.horarios || local.abertura)) recusar("sem_missa");
  // Um local novo só se acrescenta com pelo menos uma missa.
  if (eNovo && (!local.horarios || local.horarios.novos.length === 0)) recusar("novo");
  if (eNovo && (local.horarios?.retirar.length || local.horarios?.mudar.length)) recusar("novo");
  return local;
}

function lerContactosEnviados(v: unknown): ContactosPublicos {
  const o = objeto(v, "contactos", ["responsaveis", "telefones_publicos", "email", "site"]);
  const c = {
    responsaveis: o.responsaveis,
    telefones_publicos: o.telefones_publicos,
    email: o.email ?? null,
    site: o.site ?? null,
  } as ContactosPublicos;
  // Só a forma canónica (a página normaliza com as mesmas funções que o painel).
  if (problemaNosContactos(c) !== null) recusar("contactos");
  return c;
}

/**
 * Lê o corpo de `POST /atualizar/envio`. Devolve o pedido ou o nome do primeiro campo recusado.
 * Não verifica se os locais são da paróquia (isso pede o D1: ver `worker/src/envios.ts`).
 */
export function lerPedidoEnvio(valor: unknown): PedidoEnvio | string {
  try {
    const o = objeto(valor, "corpo", ["codigo", "entidade", "dados", "pessoa", "token"]);
    const codigo = o.codigo ?? null;
    if (codigo !== null && (typeof codigo !== "string" || !PADRAO_CODIGO.test(codigo)))
      recusar("codigo");
    const entidade = o.entidade ?? null;
    if (entidade !== null && (typeof entidade !== "string" || !PADRAO_ID.test(entidade) || entidade.length > 80))
      recusar("entidade");
    if ((codigo === null) === (entidade === null)) recusar("entidade");
    if (typeof o.token !== "string" || o.token.length === 0 || o.token.length > LIMITES_ENVIO.token)
      recusar("verificacao");

    const d = objeto(o.dados, "dados", ["contactos", "locais", "mensagem"]);
    const locais = lista(d.locais, "locais", LIMITES_ENVIO.locais).map(lerLocal);
    if (new Set(locais.map((l) => l.id)).size !== locais.length) recusar("locais");
    if (!locais.some((l) => !l.sem_missa)) recusar("locais");

    const p = objeto(o.pessoa, "pessoa", ["nome", "telefone", "ligacao"]);
    const nome = texto(p.nome, "nome", LIMITES_ENVIO.nome);
    if (nome.length < 3) recusar("nome");
    const telefone = typeof p.telefone === "string" ? normalizarTelefone(p.telefone) : null;
    if (!telefone) recusar("telefone");

    return {
      codigo: codigo as string | null,
      entidade: entidade as string | null,
      dados: {
        contactos: d.contactos === null || d.contactos === undefined ? null : lerContactosEnviados(d.contactos),
        locais,
        mensagem: texto(d.mensagem, "mensagem", LIMITES_ENVIO.descricao, true),
      },
      pessoa: { nome, telefone: telefone as string, ligacao: enumerado(p.ligacao, LIGACOES_PESSOA, "ligacao") },
      token: o.token as string,
    };
  } catch (e) {
    if (e instanceof Recusa) return e.message;
    throw e;
  }
}

/** Se o envio só confirma (nada a mudar): contactos, moradas, horários e abertura iguais. */
export function soConfirma(d: DadosEnvio): boolean {
  return (
    d.contactos === null &&
    d.locais.every((l) => !l.novo && !l.sem_missa && !l.morada && !l.horarios && !l.abertura)
  );
}
