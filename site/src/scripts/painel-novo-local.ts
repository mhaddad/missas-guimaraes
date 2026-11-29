/**
 * Acrescentar uma igreja ou capela a uma paróquia (pedido `novo-local`, só administradores):
 * tipo, nome, morada, concelho e coordenadas no mapa (obrigatórias). Pode vir preenchido com o que
 * uma paróquia enviou na atualização guiada, incluindo as missas que indicou.
 */
import { LIMITES_CONTACTOS } from "@missas/dados/contactos";
import { resumirPedido, type ResumoLocal } from "@missas/dados/resumo";
import { descreverRegra, momentoEmLisboa, validar, type Local, type Regra } from "@missas/horarios";
import { h, icone } from "./painel-comum.ts";
import { campo, novoId, valorDe } from "./painel-modal.ts";
import { LIMITES_GEO, lerCoordenadas } from "./painel-morada.ts";

const TIPOS: [Local["tipo"], string][] = [
  ["capela", "Capela"],
  ["igreja", "Igreja"],
  ["santuario", "Santuário"],
  ["mosteiro", "Mosteiro"],
  ["lar", "Lar"],
  ["hospital", "Hospital"],
  ["outro", "Outro"],
];
const CONCELHOS: Local["concelho"][] = ["Guimarães", "Vizela"];
const CODIGO_POSTAL = /^\d{4}(-\d{3})?$/;

export interface PropostaLocal {
  tipo?: Local["tipo"];
  nome?: string;
  localidade?: string | null;
  freguesia?: string | null;
  morada?: string | null;
  codigo_postal?: string | null;
  /** Indicação da paróquia para encontrar o sítio no mapa (só se mostra). */
  nota_mapa?: string | null;
  horarios?: Regra[];
}

export interface NovoLocal {
  local: Local;
  resumo: ResumoLocal[];
}

const linha = (t: string) => t.replace(/\s+/g, " ").trim();

/** Id legível e único na prática: o da paróquia e o nome, sem acentos. */
export function idDoLocal(entidade: string, nome: string): string {
  const base = nome
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${entidade}-${base}`.slice(0, 80).replace(/-+$/, "");
}

export function abrirNovoLocal(opcoes: {
  dialogo: HTMLDialogElement;
  entidade: string;
  /** Locais atuais (para sugerir o concelho e evitar ids repetidos). */
  existentes: Local[];
  proposta?: PropostaLocal;
}): Promise<NovoLocal | null> {
  const { dialogo, entidade, existentes, proposta = {} } = opcoes;
  const idTitulo = novoId("titulo");
  const concelho = existentes[0]?.concelho ?? "Guimarães";
  const horarios = proposta.horarios ?? [];
  const texto = (
    nome: string,
    valor: string | null | undefined,
    extra: Record<string, string> = {},
  ) =>
    h("input", {
      type: "text",
      name: nome,
      class: "campo",
      value: valor ?? "",
      maxlength: String(LIMITES_CONTACTOS.morada),
      ...extra,
    });
  const resumo = h("div", { class: "grid gap-2", "aria-live": "polite" });
  const gravar = h("button", { type: "submit", class: "botao-primario" }, "Acrescentar");
  const cancelar = h("button", { type: "button", class: "botao-secundario" }, "Cancelar");
  const fechar = h(
    "button",
    {
      type: "button",
      class: "botao-icone -mt-1 -mr-2 border-transparent",
      "aria-label": "Fechar",
      title: "Fechar",
    },
    icone("close"),
  );
  const form = h(
    "form",
    { class: "modal-conteudo", novalidate: true },
    h(
      "div",
      { class: "modal-cabecalho" },
      h("h2", { id: idTitulo, class: "text-xl font-semibold" }, "Acrescentar igreja ou capela"),
      fechar,
    ),
    h(
      "div",
      { class: "modal-corpo" },
      proposta.nome
        ? h(
            "p",
            { class: "rounded-cartao bg-azul-fundo p-3 text-azul-texto" },
            "Preenchido com o que a paróquia enviou. Falta o ponto no mapa.",
          )
        : null,
      h(
        "div",
        { class: "grid gap-4 sm:grid-cols-3" },
        campo(
          "Tipo",
          h(
            "select",
            { name: "tipo", class: "campo" },
            ...TIPOS.map(([v, t]) =>
              h("option", { value: v, selected: (proposta.tipo ?? "capela") === v }, t),
            ),
          ),
        ),
        h(
          "div",
          { class: "sm:col-span-2" },
          campo("Nome", texto("nome", proposta.nome, { placeholder: "Capela de São Bento" })),
        ),
      ),
      campo("Morada", texto("morada", proposta.morada, { autocomplete: "street-address" })),
      h(
        "div",
        { class: "grid gap-4 sm:grid-cols-3" },
        campo(
          "Código postal",
          texto("codigo_postal", proposta.codigo_postal, {
            inputmode: "numeric",
            placeholder: "4800-001",
            maxlength: "8",
          }),
        ),
        campo("Localidade", texto("localidade", proposta.localidade)),
        campo("Freguesia", texto("freguesia", proposta.freguesia)),
      ),
      campo(
        "Concelho",
        h(
          "select",
          { name: "concelho", class: "campo" },
          ...CONCELHOS.map((c) => h("option", { value: c, selected: c === concelho }, c)),
        ),
      ),
      campo(
        "Coordenadas no mapa",
        texto("coordenadas", "", { inputmode: "decimal", placeholder: "41.4425, -8.2918" }),
        "Latitude e longitude. No Google Maps, clique com o botão direito em cima da igreja e copie os números que aparecem.",
      ),
      proposta.nota_mapa
        ? h(
            "p",
            { class: "text-sm" },
            h("strong", {}, "Indicação da paróquia: "),
            proposta.nota_mapa,
          )
        : null,
      h(
        "label",
        { class: "flex min-h-12 items-center gap-3 font-semibold" },
        h("input", { type: "checkbox", name: "publicar", class: "size-5", checked: true }),
        "Mostrar no site",
      ),
      horarios.length
        ? h(
            "section",
            { class: "grid gap-1" },
            h("h3", { class: "rotulo" }, "Missas que a paróquia indicou"),
            h(
              "ul",
              { class: "list-disc pl-5" },
              ...horarios.map((r) => h("li", {}, descreverRegra(r, "pt-PT"))),
            ),
          )
        : h(
            "p",
            { class: "text-sm text-texto-secundario" },
            "Depois de acrescentar, indique os horários no cartão da nova igreja ou capela.",
          ),
      h(
        "section",
        { class: "grid gap-2 rounded-cartao border border-borda bg-superficie p-4" },
        h("h3", { class: "rotulo" }, "O que vai mudar"),
        resumo,
      ),
    ),
    h("div", { class: "modal-rodape" }, cancelar, gravar),
  );
  dialogo.setAttribute("aria-labelledby", idTitulo);
  dialogo.replaceChildren(form);

  const calcular = (): NovoLocal | string => {
    const nome = linha(valorDe(form, "nome"));
    if (nome.length < 3) return "Indique o nome (pelo menos 3 letras).";
    const id = idDoLocal(entidade, nome);
    if (existentes.some((l) => l.id === id || l.nome === nome))
      return "Esta paróquia já tem um local com este nome.";
    const codigoPostal = linha(valorDe(form, "codigo_postal"));
    if (codigoPostal && !CODIGO_POSTAL.test(codigoPostal))
      return "Código postal: use o formato 4800-001.";
    const geo = lerCoordenadas(valorDe(form, "coordenadas"));
    if (!geo)
      return "Indique as coordenadas como o Google Maps as mostra (por exemplo 41.4425, -8.2918).";
    if (
      geo.lat < LIMITES_GEO.lat[0] ||
      geo.lat > LIMITES_GEO.lat[1] ||
      geo.lon < LIMITES_GEO.lon[0] ||
      geo.lon > LIMITES_GEO.lon[1]
    )
      return "A localização tem de ficar nos concelhos de Guimarães ou Vizela.";
    const opcional = (n: string) => linha(valorDe(form, n)) || undefined;
    const local = {
      id,
      tipo: valorDe(form, "tipo") as Local["tipo"],
      entidade,
      concelho: valorDe(form, "concelho") as Local["concelho"],
      nome,
      ...(opcional("localidade") && { localidade: opcional("localidade") }),
      ...(opcional("freguesia") && { freguesia: opcional("freguesia") }),
      ...(opcional("morada") && { morada: opcional("morada") }),
      ...(codigoPostal && { codigo_postal: codigoPostal }),
      geo,
      publicar: (form.elements.namedItem("publicar") as HTMLInputElement).checked,
      dias_santos: null,
      horarios,
      excecoes: [],
      confirmado_em: null,
      revisao: { pendente: false, motivos: [] },
    } as Local;
    const erros = validar(local, { hoje: momentoEmLisboa(new Date()).data }).filter(
      (p) => p.nivel === "erro",
    );
    if (erros.length) return erros.map((e) => e.mensagem).join(" ");
    return { local, resumo: resumirPedido([{ antes: null, depois: local }]) };
  };

  let pronto: NovoLocal | null = null;
  const atualizar = () => {
    const r = calcular();
    pronto = typeof r === "string" ? null : r;
    gravar.disabled = pronto === null;
    resumo.replaceChildren(
      typeof r === "string"
        ? h("p", { class: "font-semibold text-erro" }, r)
        : h(
            "ul",
            { class: "grid gap-1" },
            ...r.resumo.flatMap((x) => x.linhas).map((l) => h("li", {}, l)),
          ),
    );
  };
  form.addEventListener("input", atualizar);
  form.addEventListener("change", atualizar);
  atualizar();

  return new Promise((resolver) => {
    let resultado: NovoLocal | null = null;
    cancelar.addEventListener("click", () => dialogo.close());
    fechar.addEventListener("click", () => dialogo.close());
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      atualizar();
      if (!pronto) return;
      resultado = pronto;
      dialogo.close();
    });
    dialogo.addEventListener("close", () => resolver(resultado), { once: true });
    dialogo.showModal();
  });
}
