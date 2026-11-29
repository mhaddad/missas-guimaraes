/**
 * Dados da atualização guiada (`/atualizar/`) para o navegador: só o que a página mostra (os
 * contactos públicos e os locais publicados de cada paróquia). Os horários vão já descritos e com
 * a chave canónica, para a página não precisar do motor e o painel os voltar a encontrar.
 */
import {
  chaveCanonica,
  compararRegras,
  descreverRegra,
  type Entidade,
  type Local,
  type Regra,
} from "@missas/horarios";
import type { Abertura } from "./abertura.ts";

export interface HorarioAtualizar {
  chave: string;
  texto: string;
  /** Com semanas do mês, meses, validade, quinzenal ou hora de fim: muda-se só por descrição. */
  especial: boolean;
  epoca: "verao" | "inverno" | null;
}

export interface LocalAtualizar {
  id: string;
  tipo: Local["tipo"];
  nome: string;
  morada: string | null;
  codigo_postal: string | null;
  localidade: string | null;
  freguesia: string | null;
  geo: { lat: number; lon: number } | null;
  horarios: HorarioAtualizar[];
  abertura: Abertura | null;
}

export interface ParoquiaAtualizar {
  id: string;
  nome: string;
  responsaveis: string[];
  telefones: string[];
  email: string | null;
  site: string | null;
  locais: LocalAtualizar[];
}

export interface DadosAtualizar {
  paroquias: ParoquiaAtualizar[];
  /** Código do link da paróquia; `null` no link geral. */
  codigo: string | null;
  /** Chave pública do Turnstile; sem ela não é possível enviar. */
  siteKey: string | null;
}

const especial = (r: Regra) =>
  Boolean(
    r.semanas_do_mes || r.meses || r.validade || r.quinzenal || r.hora_fim || r.tipo !== "missa",
  );

function horario(r: Regra): HorarioAtualizar {
  return {
    chave: chaveCanonica(r),
    texto: descreverRegra(r, "pt-PT", { comTipo: r.tipo !== "missa" }),
    especial: especial(r),
    epoca: r.epoca ?? null,
  };
}

function local(l: Local): LocalAtualizar {
  return {
    id: l.id,
    tipo: l.tipo,
    nome: l.nome,
    morada: l.morada ?? null,
    codigo_postal: l.codigo_postal ?? null,
    localidade: l.localidade ?? null,
    freguesia: l.freguesia ?? null,
    geo: l.geo ?? null,
    horarios: [...l.horarios].sort(compararRegras).map(horario),
    abertura: l.abertura ?? null,
  };
}

/** As paróquias com pelo menos um local publicado, por ordem alfabética. */
export function paraAtualizar(entidades: Entidade[], locais: Local[]): ParoquiaAtualizar[] {
  const porId = new Map(locais.filter((l) => l.publicar).map((l) => [l.id, l]));
  return entidades
    .map((e) => ({
      id: e.id,
      nome: e.nome,
      responsaveis: e.responsaveis ?? [],
      telefones: e.telefones_publicos ?? [],
      email: e.email ?? null,
      site: e.site ?? null,
      locais: e.locais.flatMap((id) => {
        const l = porId.get(id);
        return l && l.entidade === e.id ? [local(l)] : [];
      }),
    }))
    .filter((p) => p.locais.length > 0)
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt"));
}
