/**
 * Atualizações enviadas por uma paróquia (atualização guiada), na página dela no painel (só
 * administradores). Cada parte mostra o que a paróquia pediu e um botão para rever e aplicar com
 * os modais e as gravações normais do painel; quando o painel já está assim, mostra-o. No fim, o
 * administrador marca o envio como tratado (ou descarta-o). Um envio nunca muda dados sozinho.
 */
import { contactosDe, resumirContactos } from "@missas/dados/contactos";
import {
  ROTULOS_LIGACAO,
  ROTULOS_MOTIVO,
  ROTULOS_TIPO_NOVO,
  soConfirma,
  type AberturaEnviada,
  type HorariosEnviados,
  type LocalEnviado,
  type MoradaEnviada,
} from "@missas/dados/envio";
import { descreverRegra, iguais, type Entidade, type Local } from "@missas/horarios";
import { descreverPeriodo, ordenarPeriodos, type PeriodoAbertura } from "../lib/abertura.ts";
import {
  contactosAplicados,
  horariosAplicados,
  moradaAplicada,
  regraDaMissaNova,
} from "../lib/envios.ts";
import { formatarDataHora } from "../lib/painel.ts";
import type { EnvioPainel } from "@missas/worker";
import { h, icone } from "./painel-comum.ts";

export type { EnvioPainel };

export interface AcoesEnvio {
  contactos(envio: EnvioPainel, botao: HTMLButtonElement): void;
  morada(local: Local, proposta: MoradaEnviada, botao: HTMLButtonElement): void;
  horarios(local: Local, pedido: HorariosEnviados, botao: HTMLButtonElement): void;
  abertura(local: Local, proposta: AberturaEnviada, botao: HTMLButtonElement): void;
  novoLocal(enviado: LocalEnviado, botao: HTMLButtonElement): void;
  esconder(local: Local, botao: HTMLButtonElement): void;
  confirmar(botao: HTMLButtonElement): void;
  estado(envio: EnvioPainel, estado: "tratado" | "descartado", botao: HTMLButtonElement): void;
}

const feito = (texto = "O painel já está assim.") =>
  h(
    "p",
    { class: "flex items-center gap-2 font-semibold text-confirmado" },
    icone("check_circle"),
    texto,
  );

function botao(
  texto: string,
  nomeIcone: string,
  aoClicar: (b: HTMLButtonElement) => void,
  primario = false,
) {
  const b = h(
    "button",
    {
      type: "button",
      class: `${primario ? "botao-primario" : "botao-secundario"} botao-compacto justify-self-start`,
    },
    icone(nomeIcone, "size-4"),
    texto,
  );
  b.addEventListener("click", () => aoClicar(b));
  return b;
}

function parte(titulo: string, ...corpo: (Node | null | false)[]): HTMLElement {
  return h(
    "section",
    { class: "grid gap-2 border-t border-borda px-4 py-4 md:px-5" },
    h("h3", { class: "font-semibold" }, titulo),
    ...corpo,
  );
}

const listaSimples = (linhas: string[]) =>
  h(
    "ul",
    { class: "grid list-disc gap-1 pl-5" },
    ...linhas.map((l) => h("li", { class: "wrap-anywhere" }, l)),
  );

export const descreverAberturaEnviada = (a: AberturaEnviada): string[] =>
  a.periodos.length === 0
    ? ["Só abre para as missas."]
    : [
        ...ordenarPeriodos(a.periodos as PeriodoAbertura[]).map((p) =>
          descreverPeriodo(p, "pt-PT"),
        ),
        ...(a.motivos.length
          ? [`Para: ${a.motivos.map((m) => ROTULOS_MOTIVO[m].toLowerCase()).join(", ")}`]
          : []),
        ...(a.nota ? [`Nota: ${a.nota}`] : []),
      ];

function linhasHorarios(p: HorariosEnviados): string[] {
  return [
    ...p.retirar.map((r) => `Deixa de haver: ${r.texto}`),
    ...p.mudar.map((m) => `Muda de hora: ${m.texto} → ${m.hora}`),
    ...p.novos.map((n) => `Nova: ${descreverRegra(regraDaMissaNova(n), "pt-PT")}`),
  ];
}

function linhasMorada(local: Local | null, m: MoradaEnviada): string[] {
  const campo = (nome: string, antes: string | null | undefined, depois: string | null) =>
    (antes ?? null) === depois ? [] : [`${nome}: ${antes ?? "—"} → ${depois ?? "—"}`];
  return [
    ...campo("Morada", local?.morada, m.morada),
    ...campo("Código postal", local?.codigo_postal, m.codigo_postal),
    ...campo("Localidade", local?.localidade, m.localidade),
    ...campo("Freguesia", local?.freguesia, m.freguesia),
    ...(m.mapa_errado ? ["O ponto no mapa está errado."] : []),
    ...(m.nota_mapa ? [`Onde fica: ${m.nota_mapa}`] : []),
  ];
}

function parteLocal(enviado: LocalEnviado, locais: Local[], acoes: AcoesEnvio): HTMLElement | null {
  const local = locais.find((l) => l.id === enviado.id) ?? null;

  if (enviado.novo) {
    const n = enviado.novo;
    const jaExiste = locais.find((l) => l.nome.toLowerCase() === n.nome.toLowerCase());
    return parte(
      `Nova: ${n.nome}`,
      h(
        "p",
        { class: "text-texto-secundario" },
        [ROTULOS_TIPO_NOVO[n.tipo], n.localidade].filter(Boolean).join(" · "),
      ),
      enviado.morada && listaSimples(linhasMorada(null, enviado.morada)),
      enviado.horarios && listaSimples(linhasHorarios(enviado.horarios)),
      enviado.horarios?.descricao
        ? h("p", {}, h("strong", {}, "Escreveu: "), enviado.horarios.descricao)
        : null,
      enviado.abertura && listaSimples(descreverAberturaEnviada(enviado.abertura)),
      jaExiste
        ? feito(`Já existe no painel: ${jaExiste.nome}.`)
        : botao("Acrescentar ao painel", "add", (b) => acoes.novoLocal(enviado, b), true),
    );
  }
  if (!local)
    return parte(
      enviado.id,
      h("p", { class: "text-erro" }, "Este local já não existe nesta paróquia."),
    );

  if (enviado.sem_missa)
    return parte(
      local.nome,
      h("p", {}, "A paróquia diz que já não há missa aqui."),
      local.publicar
        ? botao("Esconder do site", "visibility_off", (b) => acoes.esconder(local, b))
        : feito("Já não aparece no site."),
    );

  const partes: (Node | null)[] = [];
  if (enviado.morada) {
    partes.push(
      h("p", { class: "rotulo" }, "Morada"),
      listaSimples(linhasMorada(local, enviado.morada)),
      moradaAplicada(local, enviado.morada) && !enviado.morada.mapa_errado
        ? feito()
        : botao("Rever e aplicar a morada", "edit", (b) =>
            acoes.morada(local, enviado.morada as MoradaEnviada, b),
          ),
    );
  }
  if (enviado.horarios) {
    const p = enviado.horarios;
    const linhas = linhasHorarios(p);
    partes.push(
      h("p", { class: "rotulo" }, "Horários das missas"),
      linhas.length ? listaSimples(linhas) : null,
      p.descricao ? h("p", {}, h("strong", {}, "Escreveu: "), p.descricao) : null,
      linhas.length === 0
        ? h(
            "p",
            { class: "text-sm text-texto-secundario" },
            "Trate do que escreveu nos horários deste local.",
          )
        : horariosAplicados(local, p)
          ? feito()
          : botao("Rever e aplicar os horários", "edit", (b) => acoes.horarios(local, p, b)),
    );
  }
  if (enviado.abertura) {
    const a = enviado.abertura;
    const proposta = {
      periodos: a.periodos,
      ...(a.motivos.length && { motivos: a.motivos }),
      ...(a.nota && { nota: a.nota }),
    };
    partes.push(
      h("p", { class: "rotulo" }, "Aberta fora das missas"),
      listaSimples(descreverAberturaEnviada(a)),
      iguais(local.abertura ?? null, proposta)
        ? feito()
        : botao("Rever e aplicar", "door_open", (b) => acoes.abertura(local, a, b)),
    );
  }
  if (partes.length === 0) return null;
  return parte(local.nome, ...partes);
}

export function cartaoEnvio(
  envio: EnvioPainel,
  entidade: Entidade,
  locais: Local[],
  acoes: AcoesEnvio,
): HTMLElement {
  const d = envio.dados;
  const { pessoa } = envio;
  const atuais = contactosDe(entidade);
  const id = `envio-${envio.id}`;
  const cabecalho = h(
    "div",
    { class: "grid gap-1 px-4 py-3 md:px-5" },
    h(
      "div",
      { class: "flex flex-wrap items-center gap-2" },
      h(
        "h2",
        { id: `${id}-titulo`, class: "text-lg font-semibold" },
        "Atualização enviada pela paróquia",
      ),
      h(
        "span",
        {
          class: `etiqueta text-xs ${envio.pela_ligacao ? "bg-confirmado-fundo text-confirmado" : "bg-aviso-fundo text-dourado-texto"}`,
        },
        envio.pela_ligacao ? "Pelo link da paróquia" : "Pelo link geral",
      ),
    ),
    h(
      "p",
      { class: "text-texto-secundario" },
      `${formatarDataHora(envio.criado_em)} · ${pessoa.nome} (${ROTULOS_LIGACAO[pessoa.ligacao].toLowerCase()}) · `,
      h(
        "a",
        { class: "ligacao", href: `tel:${pessoa.telefone.replace(/\s/g, "")}` },
        pessoa.telefone,
      ),
    ),
    !envio.pela_ligacao &&
      h(
        "p",
        { class: "text-sm text-dourado-texto" },
        "Não veio pelo link desta paróquia: confirme com a paróquia antes de aplicar.",
      ),
  );

  const corpo: (Node | null | false)[] = [];
  if (soConfirma(d)) {
    corpo.push(
      parte(
        "Está tudo certo",
        h("p", {}, "A paróquia confirmou que os contactos, as moradas e os horários estão certos."),
        botao("Registar a confirmação", "verified", (b) => acoes.confirmar(b), true),
      ),
    );
  }
  if (d.contactos) {
    const linhas = resumirContactos(entidade.id, atuais, d.contactos).flatMap((r) => r.linhas);
    corpo.push(
      parte(
        "Contactos da paróquia",
        linhas.length ? listaSimples(linhas) : null,
        contactosAplicados(atuais, d.contactos)
          ? feito()
          : botao("Rever e aplicar os contactos", "edit", (b) => acoes.contactos(envio, b)),
      ),
    );
  }
  for (const l of d.locais) corpo.push(parteLocal(l, locais, acoes));
  if (d.mensagem) corpo.push(parte("Mensagem", h("p", { class: "wrap-anywhere" }, d.mensagem)));

  const rodape = h(
    "div",
    { class: "flex flex-wrap gap-3 border-t border-borda px-4 py-3 md:px-5" },
    botao("Marcar como tratada", "check_circle", (b) => acoes.estado(envio, "tratado", b), true),
    botao("Descartar", "delete", (b) => acoes.estado(envio, "descartado", b)),
  );
  return h(
    "section",
    { id, class: "cartao flex flex-col border-azul-texto/40", "aria-labelledby": `${id}-titulo` },
    cabecalho,
    ...corpo,
    rodape,
  );
}
