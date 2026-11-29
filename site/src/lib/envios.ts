/**
 * Aplicar no painel o que uma paróquia enviou na atualização guiada. Funções puras, testadas.
 *
 * Os horários retirados ou mudados vêm com a chave canónica da regra que a pessoa viu: aqui
 * procuram-se nos horários atuais. Uma regra que entretanto mudou já não se encontra e fica de
 * fora (o administrador vê o aviso e trata dela à mão).
 */
import type { HorariosEnviados, MissaNova, MoradaEnviada } from "@missas/dados/envio";
import { chaveCanonica, iguais, type Local, type Regra } from "@missas/horarios";
import type { ContactosPublicos } from "@missas/dados/contactos";

export function regraDaMissaNova(n: MissaNova): Regra {
  return {
    tipo: "missa",
    dias: n.dias as Regra["dias"],
    hora: n.hora,
    ...(n.epoca && { epoca: n.epoca }),
  };
}

/** A chave da mesma regra com outra hora (para saber se a mudança já foi feita). */
function chaveComHora(chave: string, hora: string): string | null {
  try {
    const regra = JSON.parse(chave) as unknown;
    return typeof regra === "object" && regra !== null && !Array.isArray(regra)
      ? chaveCanonica({ ...regra, hora })
      : null;
  } catch {
    return null;
  }
}

export interface PlanoHorarios {
  /** Os horários do local depois de aplicar o que a paróquia pediu. */
  horarios: Regra[];
  /** O que não foi possível aplicar (o horário já não existe como a paróquia o viu). */
  avisos: string[];
}

export function planoHorarios(atuais: readonly Regra[], pedido: HorariosEnviados): PlanoHorarios {
  const avisos: string[] = [];
  let horarios = [...atuais];
  const indice = (chave: string) => horarios.findIndex((r) => chaveCanonica(r) === chave);

  for (const r of pedido.retirar) {
    const i = indice(r.chave);
    if (i >= 0) horarios.splice(i, 1);
  }
  for (const m of pedido.mudar) {
    const i = indice(m.chave);
    const atual = horarios[i];
    if (atual) horarios[i] = { ...atual, hora: m.hora };
    else if (!horarios.some((r) => chaveCanonica(r) === chaveComHora(m.chave, m.hora)))
      avisos.push(`Não encontrado: ${m.texto} (já não está como a paróquia o viu)`);
  }
  for (const n of pedido.novos) {
    const regra = regraDaMissaNova(n);
    if (!horarios.some((r) => iguais(r, regra))) horarios = [...horarios, regra];
  }
  return { horarios, avisos };
}

/** Se o painel já tem estes horários (nada mais a aplicar). */
export const horariosAplicados = (local: Local, pedido: HorariosEnviados): boolean =>
  iguais(planoHorarios(local.horarios, pedido).horarios, local.horarios);

export const contactosAplicados = (atuais: ContactosPublicos, propostos: ContactosPublicos) =>
  iguais(atuais, propostos);

export function moradaAplicada(local: Local, m: MoradaEnviada): boolean {
  const igual = (a: string | null | undefined, b: string | null) => (a ?? null) === b;
  return (
    igual(local.morada, m.morada) &&
    igual(local.codigo_postal, m.codigo_postal) &&
    igual(local.localidade, m.localidade) &&
    igual(local.freguesia, m.freguesia)
  );
}
