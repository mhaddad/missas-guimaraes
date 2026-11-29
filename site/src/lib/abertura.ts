/**
 * Horário de abertura de uma igreja fora das missas (campo `abertura` do local): textos para o
 * site, o painel e a atualização guiada. Cada período descreve-se como uma regra com hora de
 * fim ("Segundas e terças das 09:00 às 12:00"), com o mesmo código do motor.
 */
import { descreverRegra, type Local, type Regra } from "@missas/horarios";
import type { Idioma } from "../i18n/index.ts";

export type Abertura = NonNullable<Local["abertura"]>;
export type PeriodoAbertura = Abertura["periodos"][number];

export function descreverPeriodo(p: PeriodoAbertura, idioma: Idioma): string {
  const regra = { tipo: "outro", dias: p.dias, hora: p.de, hora_fim: p.ate } as Regra;
  return descreverRegra(regra, idioma);
}

/** Os períodos por ordem: primeiro dia da semana, depois a hora a que abre. */
export function ordenarPeriodos(periodos: readonly PeriodoAbertura[]): PeriodoAbertura[] {
  const ordem = ["seg", "ter", "qua", "qui", "sex", "sab", "dom"];
  const primeiro = (p: PeriodoAbertura) => Math.min(...p.dias.map((d) => ordem.indexOf(d)));
  return [...periodos].sort((a, b) => primeiro(a) - primeiro(b) || a.de.localeCompare(b.de));
}
