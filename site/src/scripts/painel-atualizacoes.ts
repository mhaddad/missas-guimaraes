/**
 * Página *Atualizações das paróquias* (só administradores): lista de `/api/envios` por estado,
 * com o estado escolhido no endereço (`?estado=…`). Cada linha leva à página da paróquia, onde o
 * envio se aplica.
 */
import { ROTULOS_LIGACAO, soConfirma } from "@missas/dados/envio";
import type { EnvioPainel } from "@missas/worker";
import { formatarDataHora } from "../lib/painel.ts";
import { api, ErroApi, h, icone, mostrarErro } from "./painel-comum.ts";

const lista = document.getElementById("lista-envios") as HTMLUListElement;
const contagem = document.getElementById("contagem-envios") as HTMLElement;
const ESTADOS = ["pendente", "tratado", "descartado", "todos"] as const;
type Filtro = (typeof ESTADOS)[number];

const pedido = new URLSearchParams(location.search).get("estado");
let estado: Filtro = (ESTADOS as readonly string[]).includes(pedido ?? "")
  ? (pedido as Filtro)
  : "pendente";

const VAZIO: Record<Filtro, string> = {
  pendente: "Não há atualizações por rever.",
  tratado: "Ainda não há atualizações tratadas.",
  descartado: "Não há atualizações descartadas.",
  todos: "Nenhuma paróquia enviou atualizações ainda.",
};
const ROTULOS: Record<EnvioPainel["estado"], { texto: string; classe: string }> = {
  pendente: { texto: "Por rever", classe: "bg-azul-fundo text-azul-texto" },
  tratado: { texto: "Tratada", classe: "bg-confirmado-fundo text-confirmado" },
  descartado: { texto: "Descartada", classe: "bg-slate-100 text-texto-secundario" },
};

/** O que o envio traz, numa linha: "Contactos, 2 igrejas, mensagem" ou "Está tudo certo". */
function resumo(e: EnvioPainel): string {
  const d = e.dados;
  if (soConfirma(d)) return "Confirmou que está tudo certo";
  const partes: string[] = [];
  if (d.contactos) partes.push("contactos");
  const novos = d.locais.filter((l) => l.novo).length;
  const semMissa = d.locais.filter((l) => l.sem_missa).length;
  const mudados = d.locais.filter(
    (l) => !l.novo && !l.sem_missa && (l.morada || l.horarios || l.abertura),
  ).length;
  if (mudados) partes.push(mudados === 1 ? "1 igreja" : `${mudados} igrejas`);
  if (novos)
    partes.push(novos === 1 ? "1 igreja ou capela nova" : `${novos} igrejas ou capelas novas`);
  if (semMissa) partes.push(semMissa === 1 ? "1 sem missa" : `${semMissa} sem missa`);
  if (d.mensagem) partes.push("mensagem");
  const texto = partes.join(", ");
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

function linha(e: EnvioPainel): HTMLLIElement {
  const rotulo = ROTULOS[e.estado];
  return h(
    "li",
    {},
    h(
      "a",
      {
        class: "flex items-center gap-3 px-4 py-3 hover:bg-superficie md:px-5",
        href: `/admin/paroquia/${encodeURIComponent(e.entidade.id)}/#envio-${e.id}`,
      },
      icone("inbox", "size-6 shrink-0 text-azul-texto"),
      h(
        "span",
        { class: "grid min-w-0 flex-1 gap-0.5" },
        h("span", { class: "font-semibold wrap-anywhere" }, e.entidade.nome),
        h("span", { class: "text-sm text-texto-secundario" }, resumo(e)),
        h(
          "span",
          { class: "text-sm text-texto-secundario" },
          `${formatarDataHora(e.criado_em)} · ${e.pessoa.nome} (${ROTULOS_LIGACAO[e.pessoa.ligacao].toLowerCase()})${e.pela_ligacao ? "" : " · pelo link geral"}`,
        ),
      ),
      h("span", { class: `etiqueta shrink-0 text-xs ${rotulo.classe}` }, rotulo.texto),
      icone("chevron_right", "size-5 shrink-0 text-texto-secundario"),
    ),
  );
}

async function carregar(): Promise<void> {
  document.querySelectorAll<HTMLButtonElement>("button[data-estado]").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.estado === estado));
  });
  const query = estado === "pendente" ? "" : `?estado=${estado}`;
  if (query !== location.search) history.replaceState(null, "", `${location.pathname}${query}`);
  lista.setAttribute("aria-busy", "true");
  try {
    const envios = await api<EnvioPainel[]>(`/api/envios?estado=${estado}`);
    contagem.textContent = `${envios.length} ${envios.length === 1 ? "atualização" : "atualizações"}`;
    lista.replaceChildren(
      ...(envios.length > 0
        ? envios.map(linha)
        : [h("li", { class: "px-4 py-5 text-texto-secundario md:px-5" }, VAZIO[estado])]),
    );
  } catch (e) {
    if (!(e instanceof ErroApi && e.estado === 401)) {
      const caixa = h("li", { class: "p-4" });
      mostrarErro(
        caixa,
        "Não foi possível carregar as atualizações. Tente novamente daqui a pouco.",
      );
      lista.replaceChildren(caixa);
    }
  } finally {
    lista.setAttribute("aria-busy", "false");
    document.documentElement.dataset.pronto = "";
  }
}

document.querySelectorAll<HTMLButtonElement>("button[data-estado]").forEach((b) =>
  b.addEventListener("click", () => {
    estado = (b.dataset.estado as Filtro) ?? "pendente";
    void carregar();
  }),
);
void carregar();
