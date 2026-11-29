import { describe, expect, it } from "vitest";
import { lerPedidoEnvio, soConfirma } from "./envio.ts";

const pessoa = { nome: "Maria Fernandes", telefone: "912 345 678", ligacao: "paroco" };
const localConfirmado = {
  id: "igreja-a",
  novo: null,
  sem_missa: false,
  morada: null,
  horarios: null,
  abertura: null,
};
const base = (dados: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
  codigo: null,
  entidade: "exemplo",
  dados: { contactos: null, locais: [localConfirmado], mensagem: null, ...dados },
  pessoa,
  token: "tk",
  ...extra,
});

describe("lerPedidoEnvio", () => {
  it("aceita um envio que só confirma e normaliza os textos", () => {
    const lido = lerPedidoEnvio(base({ mensagem: "  Tudo\n certo,\t obrigado  " }));
    if (typeof lido === "string") throw new Error(lido);
    expect(lido.dados.mensagem).toBe("Tudo certo, obrigado");
    expect(lido.pessoa.telefone).toBe("912 345 678");
    expect(soConfirma(lido.dados)).toBe(true);
  });

  it.each([
    ["campos desconhecidos", base({}, { extra: 1 })],
    ["código fora do padrão", base({}, { codigo: "0000000000000000", entidade: null })],
    ["código e paróquia ao mesmo tempo", base({}, { codigo: "abcdefghijkmnpqr" })],
    ["sem token", base({}, { token: "" })],
    ["nome curto", base({}, { pessoa: { ...pessoa, nome: "Al" } })],
    ["telefone estrangeiro", base({}, { pessoa: { ...pessoa, telefone: "+44 20 7946 0958" } })],
    ["ligação desconhecida", base({}, { pessoa: { ...pessoa, ligacao: "bispo" } })],
    ["contactos fora da forma canónica", base({ contactos: { responsaveis: [], telefones_publicos: ["253123456"], email: null, site: null } })],
    ["locais repetidos", base({ locais: [localConfirmado, localConfirmado] })],
    ["todos sem missa", base({ locais: [{ ...localConfirmado, sem_missa: true }] })],
    ["sem missa com horários", base({ locais: [{ ...localConfirmado, sem_missa: true, horarios: { retirar: [], mudar: [], novos: [], descricao: "x" } }] })],
    ["id fora do padrão", base({ locais: [{ ...localConfirmado, id: "../x" }] })],
    ["hora inválida", base({ locais: [{ ...localConfirmado, horarios: { retirar: [], mudar: [], novos: [{ dias: ["dom"], hora: "25:00", epoca: null }], descricao: null } }] })],
    ["dia inválido", base({ locais: [{ ...localConfirmado, horarios: { retirar: [], mudar: [], novos: [{ dias: ["santo"], hora: "10:00", epoca: null }], descricao: null } }] })],
    ["abertura que fecha antes de abrir", base({ locais: [{ ...localConfirmado, abertura: { periodos: [{ dias: ["seg"], de: "12:00", ate: "09:00" }], motivos: [], nota: null } }] })],
    ["motivo desconhecido", base({ locais: [{ ...localConfirmado, abertura: { periodos: [], motivos: ["turismo"], nota: null } }] })],
    ["local novo sem missas", base({ locais: [localConfirmado, { ...localConfirmado, id: "novo-1", novo: { tipo: "capela", nome: "Capela X", localidade: null } }] })],
    ["local novo com o mapa errado", base({ locais: [localConfirmado, { ...localConfirmado, id: "novo-1", novo: { tipo: "capela", nome: "Capela X", localidade: null }, morada: { morada: null, codigo_postal: null, localidade: null, freguesia: null, mapa_errado: true, nota_mapa: null }, horarios: { retirar: [], mudar: [], novos: [{ dias: ["dom"], hora: "09:00", epoca: null }], descricao: null } }] })],
    ["código postal inválido", base({ locais: [{ ...localConfirmado, morada: { morada: null, codigo_postal: "4800", localidade: null, freguesia: null, mapa_errado: false, nota_mapa: null } }] })],
    ["mensagem longa", base({ mensagem: "x".repeat(1001) })],
    ["demasiados locais", base({ locais: Array.from({ length: 21 }, (_, i) => ({ ...localConfirmado, id: `igreja-${i}` })) })],
  ])("recusa %s", (_caso, corpo) => {
    expect(typeof lerPedidoEnvio(corpo)).toBe("string");
  });

  it("aceita um local novo com missas e um período de abertura", () => {
    const lido = lerPedidoEnvio(
      base({
        locais: [
          { ...localConfirmado, abertura: { periodos: [{ dias: ["dom", "seg"], de: "09:00", ate: "12:00" }], motivos: ["oracao"], nota: null } },
          {
            ...localConfirmado,
            id: "novo-1",
            novo: { tipo: "capela", nome: "Capela de São Bento", localidade: "Monte" },
            horarios: { retirar: [], mudar: [], novos: [{ dias: ["dom"], hora: "09:00", epoca: "verao" }], descricao: null },
          },
        ],
      }),
    );
    if (typeof lido === "string") throw new Error(lido);
    // Os dias ficam pela ordem da semana.
    expect(lido.dados.locais[0]?.abertura?.periodos[0]?.dias).toEqual(["seg", "dom"]);
    expect(soConfirma(lido.dados)).toBe(false);
  });
});
