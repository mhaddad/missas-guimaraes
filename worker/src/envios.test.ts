import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Local } from "@missas/horarios";
import { tratarApiPainel } from "./api/painel.ts";
import { criarLigacao, entidadeDaLigacao, gerarCodigo, tratarEnvio } from "./envios.ts";
import { comSessao, contacto, importar, novaBase, type D1Memoria } from "./teste-util.ts";

const AGORA = new Date("2026-11-29T12:00:00Z");
const ORIGEM = "https://missas.exemplo.workers.dev";

const local = (id: string, entidade: string, extra: Partial<Local> = {}): Local =>
  ({
    id,
    tipo: "igreja",
    entidade,
    concelho: "Guimarães",
    nome: `Igreja ${id}`,
    geo: { lat: 41.4, lon: -8.3 },
    publicar: true,
    dias_santos: null,
    horarios: [{ tipo: "missa", dias: ["dom"], hora: "11:15" }],
    excecoes: [],
    confirmado_em: null,
    revisao: { pendente: false, motivos: [] },
    ...extra,
  }) as Local;

let mem: D1Memoria;
let bd: D1Database;
const cookies: Record<string, string> = {};

beforeEach(async () => {
  mem = novaBase();
  bd = mem.comoD1();
  await importar(
    bd,
    {
      id: "nespereira",
      tipo: "paroquia",
      nome: "Paróquia de Nespereira",
      diocese: "Braga",
      locais: ["nespereira", "nespereira-capela"],
    },
    [
      local("nespereira", "nespereira") as never,
      local("nespereira-capela", "nespereira", { publicar: false }) as never,
    ],
  );
  await importar(
    bd,
    {
      id: "polvoreira",
      tipo: "paroquia",
      nome: "Paróquia de Polvoreira",
      diocese: "Braga",
      locais: ["polvoreira"],
    },
    [local("polvoreira", "polvoreira") as never],
  );
  cookies.admin = await comSessao(
    bd,
    contacto("c_aaaaaaaa", "admin@gmail.com", { perfil: "admin", entidades: [], funcao: "equipa" }),
    AGORA,
  );
  cookies.nespereira = await comSessao(bd, contacto("c_bbbbbbbb", "nespereira@gmail.com"), AGORA);
});

afterEach(() => vi.restoreAllMocks());

const turnstile = (sucesso: boolean) =>
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ success: sucesso }));

const dadosValidos = () => ({
  contactos: {
    responsaveis: ["Pe. João Silva (pároco)"],
    telefones_publicos: ["253 123 456"],
    email: "paroquia@exemplo.pt",
    site: null,
  },
  locais: [
    {
      id: "nespereira",
      novo: null,
      sem_missa: false,
      morada: null,
      horarios: {
        retirar: [],
        mudar: [
          {
            chave: '{"dias":["dom"],"hora":"11:15","tipo":"missa"}',
            texto: "Domingo às 11h15",
            hora: "11:30",
          },
        ],
        novos: [{ dias: ["sab"], hora: "19:00", epoca: null }],
        descricao: null,
      },
      abertura: {
        periodos: [{ dias: ["seg", "ter"], de: "09:00", ate: "12:00" }],
        motivos: ["oracao"],
        nota: null,
      },
    },
    {
      id: "novo-1",
      novo: { tipo: "capela", nome: "Capela de São Bento", localidade: "Monte" },
      sem_missa: false,
      morada: {
        morada: "Rua do Monte, 12",
        codigo_postal: null,
        localidade: "Monte",
        freguesia: null,
        mapa_errado: false,
        nota_mapa: "Ao lado do cruzeiro",
      },
      horarios: {
        retirar: [],
        mudar: [],
        novos: [{ dias: ["dom"], hora: "09:00", epoca: null }],
        descricao: null,
      },
      abertura: null,
    },
  ],
  mensagem: "Obrigado!",
});

const pessoa = { nome: "Maria Fernandes", telefone: "912345678", ligacao: "cartorio" };

function envio(corpo: unknown, opcoes: { tipo?: string; ip?: string; metodo?: string } = {}) {
  return new Request(`${ORIGEM}/atualizar/envio`, {
    method: opcoes.metodo ?? "POST",
    headers: {
      "content-type": opcoes.tipo ?? "application/json",
      "cf-connecting-ip": opcoes.ip ?? "203.0.113.9",
    },
    ...(opcoes.metodo === "GET"
      ? {}
      : { body: typeof corpo === "string" ? corpo : JSON.stringify(corpo) }),
  });
}

const env = (extra: Record<string, unknown> = {}) => ({
  BD: bd,
  TURNSTILE_SECRET: "segredo",
  ...extra,
});
const guardados = () => mem.base.prepare("SELECT * FROM envios").all();

describe("POST /atualizar/envio", () => {
  it("pelo link geral: guarda o envio pendente com a paróquia escolhida", async () => {
    turnstile(true);
    const r = await tratarEnvio(
      envio({ codigo: null, entidade: "nespereira", dados: dadosValidos(), pessoa, token: "tk" }),
      env(),
      AGORA,
    );
    expect(r.status).toBe(201);
    const { id } = (await r.json()) as { id: string };
    expect(id).toMatch(/^e_[0-9a-f]{12}$/);
    const [linha] = guardados();
    expect(linha).toMatchObject({
      id,
      entidade_id: "nespereira",
      pela_ligacao: 0,
      estado: "pendente",
      criado_em: AGORA.toISOString(),
      tratado_em: null,
    });
    expect(JSON.parse(String(linha?.pessoa))).toEqual({ ...pessoa, telefone: "912 345 678" });
    expect(JSON.parse(String(linha?.dados)).mensagem).toBe("Obrigado!");
  });

  it("pelo link da paróquia: a paróquia vem do código, nunca do corpo", async () => {
    turnstile(true);
    const { codigo } = await criarLigacao(bd, "nespereira", "c_aaaaaaaa", AGORA);
    const r = await tratarEnvio(
      envio({ codigo, entidade: null, dados: dadosValidos(), pessoa, token: "tk" }),
      env(),
      AGORA,
    );
    expect(r.status).toBe(201);
    expect(guardados()[0]).toMatchObject({ entidade_id: "nespereira", pela_ligacao: 1 });
  });

  it("recusa código e paróquia juntos, ou nenhum dos dois", async () => {
    turnstile(true);
    const { codigo } = await criarLigacao(bd, "polvoreira", "c_aaaaaaaa", AGORA);
    for (const [c, e] of [
      [codigo, "nespereira"],
      [null, null],
    ]) {
      const r = await tratarEnvio(
        envio({ codigo: c, entidade: e, dados: dadosValidos(), pessoa, token: "tk" }),
        env(),
        AGORA,
      );
      expect(r.status).toBe(400);
    }
    expect(guardados()).toEqual([]);
  });

  it("um link substituído deixa de valer", async () => {
    turnstile(true);
    const antigo = await criarLigacao(bd, "nespereira", "c_aaaaaaaa", AGORA);
    const novo = await criarLigacao(bd, "nespereira", "c_aaaaaaaa", AGORA);
    expect(novo.codigo).not.toBe(antigo.codigo);
    expect(await entidadeDaLigacao(bd, antigo.codigo)).toBeNull();
    expect(await entidadeDaLigacao(bd, novo.codigo)).toBe("nespereira");
    const r = await tratarEnvio(
      envio({ codigo: antigo.codigo, entidade: null, dados: dadosValidos(), pessoa, token: "tk" }),
      env(),
      AGORA,
    );
    expect(r.status).toBe(404);
  });

  it("só aceita locais publicados da própria paróquia", async () => {
    turnstile(true);
    for (const id of ["polvoreira", "nespereira-capela", "nao-existe"]) {
      const dados = dadosValidos();
      const [primeiro, ...resto] = dados.locais;
      dados.locais = [{ ...(primeiro as (typeof dados.locais)[number]), id }, ...resto];
      const r = await tratarEnvio(
        envio({ codigo: null, entidade: "nespereira", dados, pessoa, token: "tk" }),
        env(),
        AGORA,
      );
      expect(r.status, id).toBe(400);
    }
    const r = await tratarEnvio(
      envio({ codigo: null, entidade: "nao-existe", dados: dadosValidos(), pessoa, token: "tk" }),
      env(),
      AGORA,
    );
    expect(r.status).toBe(404);
    expect(guardados()).toEqual([]);
  });

  it("recusa sem Turnstile válido, sem JSON, com corpo grande ou acima do limite", async () => {
    turnstile(false);
    const corpo = {
      codigo: null,
      entidade: "nespereira",
      dados: dadosValidos(),
      pessoa,
      token: "tk",
    };
    expect((await tratarEnvio(envio(corpo), env(), AGORA)).status).toBe(403);
    expect((await tratarEnvio(envio(corpo, { tipo: "text/plain" }), env(), AGORA)).status).toBe(
      415,
    );
    expect((await tratarEnvio(envio("x".repeat(50_000)), env(), AGORA)).status).toBe(413);
    expect((await tratarEnvio(envio(corpo, { metodo: "GET" }), env(), AGORA)).status).toBe(405);
    expect((await tratarEnvio(envio(corpo), { BD: bd }, AGORA)).status).toBe(503);
    const limite = { limit: async () => ({ success: false }) } as unknown as RateLimit;
    expect((await tratarEnvio(envio(corpo), env({ LIMITE_ENVIOS: limite }), AGORA)).status).toBe(
      429,
    );
    expect(guardados()).toEqual([]);
  });

  it("gera códigos no alfabeto sem caracteres que se confundem", () => {
    const codigos = new Set(Array.from({ length: 50 }, gerarCodigo));
    expect(codigos.size).toBe(50);
    for (const c of codigos) expect(c).toMatch(/^[a-km-np-z2-9]{16}$/);
  });
});

async function pedir(
  caminho: string,
  opcoes: { quem?: string; metodo?: string; corpo?: unknown } = {},
) {
  const cabecalhos: Record<string, string> = { cookie: cookies[opcoes.quem ?? "admin"] ?? "" };
  if (opcoes.metodo && opcoes.metodo !== "GET") {
    cabecalhos.origin = ORIGEM;
    cabecalhos["content-type"] = "application/json";
  }
  const resposta = await tratarApiPainel(
    new Request(`${ORIGEM}${caminho}`, {
      method: opcoes.metodo ?? "GET",
      headers: cabecalhos,
      ...(opcoes.corpo !== undefined && { body: JSON.stringify(opcoes.corpo) }),
    }),
    { BD: bd },
    { agora: AGORA },
  );
  return {
    estado: resposta.status,
    corpo: (await resposta.json()) as Record<string, unknown> & unknown[],
  };
}

async function semearEnvio(): Promise<string> {
  turnstile(true);
  const r = await tratarEnvio(
    envio({ codigo: null, entidade: "nespereira", dados: dadosValidos(), pessoa, token: "tk" }),
    env(),
    AGORA,
  );
  vi.restoreAllMocks();
  return ((await r.json()) as { id: string }).id;
}

describe("API do painel: envios e links", () => {
  it("só os administradores veem os envios (têm dados pessoais)", async () => {
    const id = await semearEnvio();
    expect((await pedir("/api/envios", { quem: "nespereira" })).estado).toBe(403);
    expect((await pedir(`/api/envios/${id}`, { quem: "nespereira" })).estado).toBe(403);
    const lista = await pedir("/api/envios?estado=pendente");
    expect(lista.estado).toBe(200);
    expect(lista.corpo).toHaveLength(1);
    expect(lista.corpo[0]).toMatchObject({
      id,
      entidade: { id: "nespereira", nome: "Paróquia de Nespereira" },
      pela_ligacao: false,
      estado: "pendente",
      pessoa: { nome: "Maria Fernandes" },
    });
    expect((await pedir("/api/envios?estado=tratado")).corpo).toHaveLength(0);
    expect((await pedir("/api/envios?entidade=polvoreira")).corpo).toHaveLength(0);
    expect((await pedir("/api/envios?estado=x")).estado).toBe(400);
    expect((await pedir("/api/envios/e_000000000000")).estado).toBe(404);
    expect((await pedir("/api/envios/1;drop")).estado).toBe(400);
  });

  it("marcar como tratado fica na auditoria e não mexe nos dados", async () => {
    const id = await semearEnvio();
    const antes = mem.base.prepare("SELECT count(*) AS n FROM gravacoes").get();
    const r = await pedir(`/api/envios/${id}`, { metodo: "PATCH", corpo: { estado: "tratado" } });
    expect(r.estado).toBe(200);
    expect(r.corpo).toMatchObject({ estado: "tratado", tratado_por: "c_aaaaaaaa" });
    expect(mem.base.prepare("SELECT count(*) AS n FROM gravacoes").get()).toEqual(antes);
    expect(mem.base.prepare("SELECT acao FROM auditoria").all()).toEqual([
      { acao: "envio.tratado" },
    ]);
    // Voltar a pendente limpa quem o tratou.
    const de = await pedir(`/api/envios/${id}`, { metodo: "PATCH", corpo: { estado: "pendente" } });
    expect(de.corpo).toMatchObject({ estado: "pendente", tratado_por: null, tratado_em: null });
    expect(
      (await pedir(`/api/envios/${id}`, { metodo: "PATCH", corpo: { estado: "aplicado" } })).estado,
    ).toBe(400);
    expect(
      (
        await pedir(`/api/envios/${id}`, {
          metodo: "PATCH",
          corpo: { estado: "tratado", extra: 1 },
        })
      ).estado,
    ).toBe(400);
  });

  it("link da paróquia: só administradores; gerar outro substitui o anterior", async () => {
    expect((await pedir("/api/entidades/nespereira/ligacao", { quem: "nespereira" })).estado).toBe(
      403,
    );
    expect((await pedir("/api/entidades/nespereira/ligacao")).corpo).toEqual({ ligacao: null });
    const primeiro = await pedir("/api/entidades/nespereira/ligacao", {
      metodo: "POST",
      corpo: {},
    });
    expect(primeiro.estado).toBe(201);
    const segundo = await pedir("/api/entidades/nespereira/ligacao", { metodo: "POST", corpo: {} });
    const codigo = (segundo.corpo as unknown as { ligacao: { codigo: string } }).ligacao.codigo;
    expect(codigo).not.toBe(
      (primeiro.corpo as unknown as { ligacao: { codigo: string } }).ligacao.codigo,
    );
    expect((await pedir("/api/entidades/nespereira/ligacao")).corpo).toMatchObject({
      ligacao: { codigo },
    });
    expect(
      (await pedir("/api/entidades/nao-existe/ligacao", { metodo: "POST", corpo: {} })).estado,
    ).toBe(404);
    // O código não vai para a auditoria.
    const auditoria = mem.base.prepare("SELECT acao, detalhe FROM auditoria").all();
    expect(auditoria).toHaveLength(2);
    expect(JSON.stringify(auditoria)).not.toContain(codigo);
  });

  it("acrescentar uma igreja ou capela é só para administradores", async () => {
    const pedido = {
      tipo: "novo-local",
      entidade: "nespereira",
      versaoEntidade: 1,
      local: local("nespereira-sao-bento", "nespereira", { horarios: [] }),
      resumo: [],
    };
    expect(
      (await pedir("/api/gravacoes", { quem: "nespereira", metodo: "POST", corpo: pedido })).estado,
    ).toBe(403);
  });
});
