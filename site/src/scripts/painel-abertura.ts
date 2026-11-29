/**
 * Horário de abertura de um local fora das missas (pedido `alteracao` do campo `abertura`):
 * desconhecido, só abre para as missas, ou aberta em certos períodos (dias, abre e fecha), com
 * os motivos (visitas, oração, adoração ao Santíssimo) e uma nota. Pode vir preenchido com o que
 * uma paróquia enviou na atualização guiada, para o administrador rever antes de gravar.
 */
import { MOTIVOS_ABERTURA, ROTULOS_MOTIVO, type AberturaEnviada } from "@missas/dados/envio";
import { MAX_PERIODOS_ABERTURA, type Local } from "@missas/horarios";
import type { Abertura, PeriodoAbertura } from "../lib/abertura.ts";
import { h, icone } from "./painel-comum.ts";
import {
  abrirModal,
  campo,
  grupo,
  marcados,
  opcao,
  valorDe,
  type Alteracao,
  type Calculo,
  type LocalComSha,
} from "./painel-modal.ts";

const DIAS: [PeriodoAbertura["dias"][number], string][] = [
  ["seg", "Seg"],
  ["ter", "Ter"],
  ["qua", "Qua"],
  ["qui", "Qui"],
  ["sex", "Sex"],
  ["sab", "Sáb"],
  ["dom", "Dom"],
];
const NOTA_MAXIMA = 300;

type Modo = "desconhecido" | "missas" | "aberta";

let contadorLinhas = 0;

function linhaPeriodo(p: Partial<PeriodoAbertura> = {}): HTMLElement {
  const n = ++contadorLinhas;
  const retirar = h(
    "button",
    { type: "button", class: "botao-secundario botao-compacto", "data-retirar-periodo": true },
    icone("delete", "size-4"),
    "Retirar",
  );
  return h(
    "fieldset",
    { class: "grid gap-3 rounded-cartao border border-borda p-3", "data-periodo": String(n) },
    h("legend", { class: "sr-only" }, "Período de abertura"),
    h(
      "div",
      { class: "flex flex-wrap gap-2", role: "group", "aria-label": "Dias" },
      ...DIAS.map(([d, t]) => opcao("checkbox", `dias-${n}`, d, t, p.dias?.includes(d) ?? false)),
    ),
    h(
      "div",
      { class: "flex flex-wrap items-end gap-3" },
      campo(
        "Abre às",
        h("input", { type: "time", name: `de-${n}`, class: "campo w-36", value: p.de ?? "" }),
      ),
      campo(
        "Fecha às",
        h("input", { type: "time", name: `ate-${n}`, class: "campo w-36", value: p.ate ?? "" }),
      ),
      retirar,
    ),
  );
}

/** O campo `abertura` do formulário, ou uma mensagem de erro. `null`: desconhecido. */
function lerAbertura(form: HTMLFormElement, lista: HTMLElement): Abertura | null | string {
  const modo = valorDe(form, "modo") as Modo;
  if (modo === "desconhecido") return null;
  if (modo === "missas") return { periodos: [] };
  const motivos = marcados(form, "motivo") as NonNullable<Abertura["motivos"]>;
  const nota = valorDe(form, "nota").replace(/\s+/g, " ").trim();
  if (nota.length > NOTA_MAXIMA) return `A nota pode ter até ${NOTA_MAXIMA} caracteres.`;
  const periodos: PeriodoAbertura[] = [];
  for (const fs of lista.querySelectorAll<HTMLElement>("[data-periodo]")) {
    const n = fs.dataset.periodo ?? "";
    const dias = DIAS.map(([d]) => d).filter((d) => marcados(form, `dias-${n}`).includes(d));
    const de = valorDe(form, `de-${n}`);
    const ate = valorDe(form, `ate-${n}`);
    if (dias.length === 0) return "Escolha os dias de cada período.";
    if (!/^\d{2}:\d{2}$/.test(de) || !/^\d{2}:\d{2}$/.test(ate))
      return "Indique a hora a que abre e a hora a que fecha.";
    if (ate <= de) return "A hora a que fecha tem de ser depois da hora a que abre.";
    periodos.push({ dias: dias as PeriodoAbertura["dias"], de, ate });
  }
  if (periodos.length === 0) return "Acrescente pelo menos um período de abertura.";
  if (periodos.length > MAX_PERIODOS_ABERTURA)
    return `No máximo ${MAX_PERIODOS_ABERTURA} períodos.`;
  return {
    periodos,
    ...(motivos.length > 0 && { motivos }),
    ...(nota && { nota }),
  };
}

export function abrirAbertura(opcoes: {
  dialogo: HTMLDialogElement;
  escolhido: LocalComSha;
  /** O que a paróquia enviou (atualização guiada), para começar daí. */
  proposta?: AberturaEnviada;
}): Promise<Alteracao | null> {
  const { escolhido, proposta } = opcoes;
  const { local } = escolhido;
  const inicial: Abertura | null = proposta
    ? {
        periodos: proposta.periodos as PeriodoAbertura[],
        motivos: proposta.motivos,
        ...(proposta.nota && { nota: proposta.nota }),
      }
    : (local.abertura ?? null);
  const modoInicial: Modo = !inicial
    ? "desconhecido"
    : inicial.periodos.length
      ? "aberta"
      : "missas";

  const lista = h(
    "div",
    { class: "grid gap-3" },
    ...(inicial?.periodos.length ? inicial.periodos : [{}]).map((p) => linhaPeriodo(p)),
  );
  const acrescentar = h(
    "button",
    { type: "button", class: "botao-secundario botao-compacto justify-self-start" },
    icone("add", "size-4"),
    "Acrescentar período",
  );
  const blocoAberta = h(
    "div",
    { class: "grid gap-3" },
    h(
      "p",
      { class: "text-sm text-texto-secundario" },
      "Um período por linha. Se fecha à hora de almoço, ponha a manhã e a tarde em períodos separados.",
    ),
    lista,
    acrescentar,
  );
  const blocoMotivos = h(
    "div",
    { class: "grid gap-4" },
    grupo(
      "Para quê",
      ...MOTIVOS_ABERTURA.map((m) =>
        opcao("checkbox", "motivo", m, ROTULOS_MOTIVO[m], inicial?.motivos?.includes(m) ?? false),
      ),
    ),
    campo(
      "Nota",
      h("input", {
        type: "text",
        name: "nota",
        class: "campo",
        value: inicial?.nota ?? "",
        maxlength: String(NOTA_MAXIMA),
      }),
      "Opcional. Por exemplo: A chave está na casa ao lado.",
    ),
  );

  const promessa = abrirModal({
    dialogo: opcoes.dialogo,
    titulo: `Aberta fora das missas · ${local.nome}`,
    textoGravar: "Gravar",
    cabecalho: proposta
      ? h(
          "p",
          { class: "rounded-cartao bg-azul-fundo p-3 text-azul-texto" },
          "Preenchido com o que a paróquia enviou. Reveja antes de gravar.",
        )
      : null,
    campos: [
      grupo(
        "A igreja costuma estar aberta fora das missas?",
        opcao("radio", "modo", "aberta", "Sim, em certos períodos", modoInicial === "aberta"),
        opcao("radio", "modo", "missas", "Só abre para as missas", modoInicial === "missas"),
        opcao("radio", "modo", "desconhecido", "Não sabemos", modoInicial === "desconhecido"),
      ),
      blocoAberta,
      blocoMotivos,
    ],
    aoMudar(form) {
      const modo = valorDe(form, "modo") as Modo;
      blocoAberta.hidden = modo !== "aberta";
      blocoMotivos.hidden = modo !== "aberta";
    },
    calcular(form): Calculo {
      const abertura = lerAbertura(form, lista);
      if (typeof abertura === "string") return { mensagem: abertura, erro: true };
      const depois: Local = { ...local };
      if (abertura === null) delete depois.abertura;
      else depois.abertura = abertura;
      return { escolhido, depois };
    },
  });

  // Acrescentar e retirar períodos mudam o formulário: volta a calcular o resumo.
  const form = opcoes.dialogo.querySelector("form");
  const recalcular = () => form?.dispatchEvent(new Event("input", { bubbles: true }));
  acrescentar.addEventListener("click", () => {
    lista.append(linhaPeriodo());
    recalcular();
  });
  lista.addEventListener("click", (e) => {
    const botao = (e.target as Element).closest("[data-retirar-periodo]");
    if (!botao) return;
    botao.closest("[data-periodo]")?.remove();
    if (!lista.querySelector("[data-periodo]")) lista.append(linhaPeriodo());
    recalcular();
  });
  return promessa;
}
