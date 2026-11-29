/**
 * Atualização guiada (ADR-006): máquina de estados de um passo por ecrã, para quem não está à
 * vontade com tecnologia. Passos: boas-vindas e paróquia, contactos, igrejas e capelas, e para
 * cada igreja ou capela com missa a morada, as missas e se está aberta fora das missas; quem
 * preenche; resumo e envio. O que a pessoa escreve fica guardado neste aparelho até enviar.
 *
 * O envio (`POST /atualizar/envio`, com Turnstile) segue o formato de `@missas/dados/envio`; o
 * Worker volta a verificar tudo. Nada muda no site até um administrador aprovar.
 */
import {
  normalizarEmail,
  normalizarSite,
  normalizarTelefone,
  type ContactosPublicos,
} from "@missas/dados/contactos";
import {
  LIGACOES_PESSOA,
  MOTIVOS_ABERTURA,
  ROTULOS_MOTIVO,
  TIPOS_LOCAL_NOVO,
  type AberturaEnviada,
  type DadosEnvio,
  type DiaSemana,
  type LigacaoPessoa,
  type LocalEnviado,
  type MissaNova,
  type MotivoAbertura,
  type PedidoEnvio,
  type TipoLocalNovo,
} from "@missas/dados/envio";
import { descreverRegra } from "@missas/horarios";
import { descreverPeriodo, ordenarPeriodos, type PeriodoAbertura } from "../lib/abertura.ts";
import type { DadosAtualizar, LocalAtualizar, ParoquiaAtualizar } from "../lib/atualizar.ts";
import { regraDaMissaNova } from "../lib/envios.ts";

// ---------------------------------------------------------------- dados da página
const DADOS = JSON.parse(
  document.getElementById("dados-atualizar")?.textContent ?? "{}",
) as DadosAtualizar;
const PAROQUIAS = DADOS.paroquias ?? [];
const CODIGO = DADOS.codigo ?? null;

// ---------------------------------------------------------------- ícones
const svg = (d: string, w = 24, extra = "") =>
  `<svg width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${extra}>${d}</svg>`;
const ICONE = {
  igreja: svg('<path d="M12 2v4M10 4h4M6 22V12l6-5 6 5v10M3 22h18M10 22v-4a2 2 0 0 1 4 0v4"/>', 26),
  sim: svg('<path d="M20 6 9 17l-5-5"/>', 24, ' stroke-width="3"'),
  lapis: svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>', 22),
  voltar: svg('<path d="m15 18-6-6 6-6"/>', 20),
  seta: svg('<path d="m9 18 6-6-6-6"/>', 22),
  mais: svg('<path d="M12 5v14M5 12h14"/>', 22),
  luz: svg('<path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2Z"/>', 24),
  enviar: svg('<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>', 22),
  feito: svg('<path d="M20 6 9 17l-5-5"/>', 48),
  porta: svg(
    '<path d="M3 21h18M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16"/><path d="M14 12h.01"/>',
    22,
  ),
  fechada: svg(
    '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    22,
  ),
  duvida: svg(
    '<circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01"/>',
    22,
  ),
};

// ---------------------------------------------------------------- utilitários
const esc = (t: unknown) =>
  String(t ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );
const semAcentos = (t: string) =>
  t
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
const listaPt = (a: string[]) =>
  a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} e ${a[a.length - 1]}`;
const hh = (h: string) => h.replace(/^0(?=\d:)/, "").replace(":", "h");
const opcional = '<span class="opcional">(opcional)</span>';
const SEMANA: DiaSemana[] = ["seg", "ter", "qua", "qui", "sex", "sab", "dom"];
const DIAS_CURTO: Record<DiaSemana, string> = {
  seg: "Seg",
  ter: "Ter",
  qua: "Qua",
  qui: "Qui",
  sex: "Sex",
  sab: "Sáb",
  dom: "Dom",
};
const LIGACOES: Record<LigacaoPessoa, string> = {
  paroco: "Sou o pároco",
  cartorio: "Trabalho no cartório ou na secretaria paroquial",
  outra: "Outra pessoa da paróquia",
};
const TIPOS_LOCAL: Record<TipoLocalNovo, string> = {
  igreja: "Igreja",
  capela: "Capela",
  santuario: "Santuário",
  lar: "Lar ou hospital",
  outro: "Outro sítio",
};
const MASCULINO = new Set(["santuario", "mosteiro", "lar", "hospital", "outro"]);
const ordenarDias = (d: DiaSemana[]) => SEMANA.filter((x) => d.includes(x));
const primeiroNome = (n: string) => n.trim().split(/\s+/)[0] ?? "";
const val = (id: string) =>
  (document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null)
    ?.value ?? "";
const marcado = (id: string) =>
  (document.getElementById(id) as HTMLInputElement | null)?.checked ?? false;
const escolhido = (nome: string) =>
  document.querySelector<HTMLInputElement>(`input[name="${nome}"]:checked`)?.value ?? "";
const linha = (t: string) => t.replace(/\s+/g, " ").trim();
const textoMissaNova = (n: MissaNova) => descreverRegra(regraDaMissaNova(n), "pt-PT");
const textoPeriodo = (p: Periodo) => descreverPeriodo(p as PeriodoAbertura, "pt-PT");

/** Duas listas (hora e minutos) em 24 horas: mais claras do que o relógio do telemóvel. */
function seletorHora(id: string, valor: string, rotulo = ""): string {
  const [hv, mv] = (valor || "").split(":");
  const horas = Array.from({ length: 18 }, (_, i) => String(i + 6).padStart(2, "0"));
  const minutos = ["00", "15", "30", "45"];
  if (mv && !minutos.includes(mv)) minutos.push(mv);
  const op = (l: string[], sel: string | undefined) =>
    l.map((x) => `<option value="${x}"${x === sel ? " selected" : ""}>${x}</option>`).join("");
  const extra = rotulo ? `<span class="sr-only"> (${esc(rotulo)})</span>` : "";
  return `<div class="hora"><div><label for="${id}-h">Hora${extra}</label><select id="${id}-h"><option value="">--</option>${op(horas, hv)}</select></div>
    <span class="dois-pontos" aria-hidden="true">:</span>
    <div><label for="${id}-m">Minutos${extra}</label><select id="${id}-m">${op(minutos, mv || "00")}</select></div></div>`;
}
const lerHora = (id: string) => {
  const h = val(`${id}-h`);
  return h ? `${h}:${val(`${id}-m`) || "00"}` : "";
};

// ---------------------------------------------------------------- estado
interface Periodo {
  dias: DiaSemana[];
  de: string;
  ate: string;
}
interface CamposMorada {
  morada: string;
  codigo_postal: string;
  localidade: string;
  freguesia: string;
  mapaErrado: boolean;
  notaMapa: string;
}
interface CamposHorarios {
  removidos: number[];
  mudados: Record<string, string>;
  novos: MissaNova[];
  descricao: string;
}
type Confirmado = { ok: true };
type Morada = Confirmado | ({ ok: false } & CamposMorada);
type Horarios = Confirmado | ({ ok: false } & CamposHorarios);
type AberturaResposta =
  | { tipo: "igual" }
  | { tipo: "missas" }
  | { tipo: "aberta"; periodos: Periodo[]; motivos: MotivoAbertura[]; nota: string };
interface EstadoLocal {
  morada: Morada | null;
  hor: Horarios | null;
  abertura: AberturaResposta | null;
}
interface NovoLocal extends LocalAtualizar {
  novo: true;
  tipoNovo: TipoLocalNovo;
}
type LocalVisto = LocalAtualizar | NovoLocal;
type Passo =
  | "inicio"
  | "contactos"
  | "locais"
  | "morada"
  | "missas"
  | "abertura"
  | "sobre"
  | "resumo"
  | "obrigado";
const POR_LOCAL: Passo[] = ["morada", "missas", "abertura"];
const NOME_PASSO: Partial<Record<Passo, string>> = {
  contactos: "Contactos da paróquia",
  locais: "Igrejas e capelas",
  morada: "Morada",
  missas: "Horários das missas",
  abertura: "Aberta fora das missas",
  sobre: "Quem está a preencher",
  resumo: "Confirmar e enviar",
};

interface RascunhoContactos {
  responsaveis: string[];
  telefones: string[];
  email: string;
  site: string;
}
interface RascunhoMissas extends CamposHorarios {
  aMudar: number | null;
  nova: { dias: DiaSemana[]; hora: string; epoca: "" | "inverno" | "verao" } | null;
}
interface RascunhoAbertura {
  periodos: Periodo[];
  motivos: MotivoAbertura[];
  nota: string;
  novo: Periodo | null;
}
type Rascunho = RascunhoContactos | CamposMorada | RascunhoMissas | RascunhoAbertura;

interface Estado {
  passo: Passo;
  local: string | null;
  paroquia: string | null;
  codigo: string | null;
  escolherOutra: boolean;
  procura: string;
  cont: ({ ok: true } | ({ ok: false } & ContactosPublicos)) | null;
  porLocal: Record<string, EstadoLocal>;
  novosLocais: NovoLocal[];
  semMissa: string[];
  novoLocal: { tipo: TipoLocalNovo | ""; nome: string; localidade: string } | null;
  pessoa: { nome: string; telefone: string; ligacao: LigacaoPessoa | "" };
  mensagem: string;
  editar: boolean;
  rascunho: Rascunho | null;
  voltarResumo: boolean;
  erros: Record<string, string>;
}

const CHAVE = "atualizacao-paroquia-1";

function novoEstado(): Estado {
  return {
    passo: "inicio",
    local: null,
    paroquia: CODIGO ? (PAROQUIAS[0]?.id ?? null) : null,
    codigo: CODIGO,
    escolherOutra: false,
    procura: "",
    cont: null,
    porLocal: {},
    novosLocais: [],
    semMissa: [],
    novoLocal: null,
    pessoa: { nome: "", telefone: "", ligacao: "" },
    mensagem: "",
    editar: false,
    rascunho: null,
    voltarResumo: false,
    erros: {},
  };
}
function carregar(): Estado | null {
  try {
    const t = localStorage.getItem(CHAVE);
    const e = t ? (JSON.parse(t) as Estado) : null;
    // Só se retoma o que foi começado com o mesmo link e para uma paróquia desta página.
    if (!e || e.codigo !== CODIGO || (e.paroquia && !PAROQUIAS.some((p) => p.id === e.paroquia)))
      return null;
    return e;
  } catch {
    return null;
  }
}
function guardar() {
  try {
    localStorage.setItem(CHAVE, JSON.stringify(s));
  } catch {
    // Sem armazenamento (navegação privada): continua, só não fica guardado.
  }
}
function apagar() {
  try {
    localStorage.removeItem(CHAVE);
  } catch {
    // Idem.
  }
}

let s: Estado = carregar() ?? novoEstado();
let retomar = !["inicio", "obrigado"].includes(s.passo);
if (s.passo === "obrigado") s = novoEstado();
let enviando = false;

const par = (): ParoquiaAtualizar => {
  const p = PAROQUIAS.find((x) => x.id === s.paroquia);
  if (!p) throw new Error("paróquia");
  return p;
};
const todosLocais = (): LocalVisto[] => [
  ...(PAROQUIAS.find((x) => x.id === s.paroquia)?.locais ?? []),
  ...s.novosLocais,
];
const ativos = () => todosLocais().filter((l) => !s.semMissa.includes(l.id));
const eNovo = (l: LocalVisto): l is NovoLocal => "novo" in l && l.novo === true;
const ig = (): LocalVisto => {
  const l = todosLocais().find((x) => x.id === s.local);
  if (!l) throw new Error("local");
  return l;
};
const est = (id = s.local ?? ""): EstadoLocal =>
  (s.porLocal[id] ??= { morada: null, hor: null, abertura: null });
const temErros = () => Object.keys(s.erros).length > 0;
const tipoDe = (l: LocalVisto) => (eNovo(l) ? l.tipoNovo : l.tipo);
const doL = (l: LocalVisto) => (MASCULINO.has(tipoDe(l)) ? "do" : "da");
const oL = (l: LocalVisto) => (MASCULINO.has(tipoDe(l)) ? "O" : "A");
const abertaL = (l: LocalVisto) => (MASCULINO.has(tipoDe(l)) ? "aberto" : "aberta");
const rc = <T extends Rascunho>() => s.rascunho as T;

interface Etapa {
  passo: Passo;
  local?: string;
}
/** Os passos, por ordem: morada, missas e abertura repetem-se para cada igreja ou capela com missa. */
function sequencia(): Etapa[] {
  const seq: Etapa[] = [{ passo: "inicio" }, { passo: "contactos" }, { passo: "locais" }];
  for (const l of ativos()) for (const passo of POR_LOCAL) seq.push({ passo, local: l.id });
  seq.push({ passo: "sobre" }, { passo: "resumo" }, { passo: "obrigado" });
  return seq;
}
const posicao = (seq = sequencia()) =>
  seq.findIndex(
    (x) => x.passo === s.passo && (!POR_LOCAL.includes(x.passo) || x.local === s.local),
  );
/** Uma igreja ou capela acrescentada ainda sem morada ou sem missas (vindo do resumo). */
const pendente = () =>
  sequencia().find((x) => {
    const l = x.local ? todosLocais().find((y) => y.id === x.local) : undefined;
    return (
      l !== undefined &&
      eNovo(l) &&
      ((x.passo === "morada" && !est(l.id).morada) || (x.passo === "missas" && !est(l.id).hor))
    );
  });

function irPara(passo: Passo, local: string | null = null) {
  Object.assign(s, { passo, local, editar: false, rascunho: null, erros: {}, novoLocal: null });
  // Uma capela nova não tem morada para confirmar: abre logo o formulário.
  if (passo === "morada" && eNovo(ig())) iniciarEdicao();
  guardar();
  desenhar(true);
}
function seguinte() {
  if (s.voltarResumo) {
    const p = pendente();
    if (p) return irPara(p.passo, p.local ?? null);
    s.voltarResumo = false;
    return irPara("resumo");
  }
  const seq = sequencia();
  const prox = seq[posicao(seq) + 1];
  if (prox) irPara(prox.passo, prox.local ?? null);
}
function anterior() {
  if (s.novoLocal) {
    s.novoLocal = null;
    s.erros = {};
    return desenhar(true);
  }
  if (s.editar && !(s.passo === "morada" && eNovo(ig()))) {
    s.editar = false;
    s.rascunho = null;
    s.erros = {};
    return desenhar(true);
  }
  const seq = sequencia();
  const ant = seq[posicao(seq) - 1];
  if (ant) irPara(ant.passo, ant.local ?? null);
}

// ---------------------------------------------------------------- pedaços de interface
const balao = (...frases: string[]) =>
  `<div class="balao"><span class="avatar">${ICONE.igreja}</span><div class="fala">${frases
    .filter(Boolean)
    .map((f) => `<p>${f}</p>`)
    .join("")}</div></div>`;
const erro = (campo: string) =>
  s.erros[campo] ? `<p class="erro" id="erro-${campo}">${esc(s.erros[campo])}</p>` : "";
const inv = (campo: string) =>
  s.erros[campo] ? ` aria-invalid="true" aria-describedby="erro-${campo}"` : "";
const naoIndicado = (t = "Não indicado") => `<span class="vazio">${t}</span>`;
const botoesGuardar = (semCancelar = false) =>
  `<div class="botoes lado"><button type="button" class="btn btn-pri" data-acao="guardar">${ICONE.sim} Guardar e continuar</button>
  ${semCancelar ? "" : '<button type="button" class="btn btn-sec" data-acao="cancelar">Cancelar</button>'}</div>`;

function cabecalho(): string {
  const contados = sequencia().filter((x) => !["inicio", "obrigado"].includes(x.passo));
  const n = posicao(contados) + 1;
  if (n < 1) return "";
  const pct = Math.round(((n - 1) / contados.length) * 100);
  const l = POR_LOCAL.includes(s.passo) ? ig() : null;
  const at = ativos();
  return `<button type="button" class="btn-texto" data-acao="voltar">${ICONE.voltar} Voltar</button>
    <div class="progresso"><p>Passo ${n} de ${contados.length} · ${NOME_PASSO[s.passo] ?? ""}</p>
    <div class="barra" role="progressbar" aria-label="Progresso" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span style="width:${Math.max(pct, 4)}%"></span></div></div>
    <p class="paroquia-atual">A atualizar: <strong>${esc(par().nome)}</strong>${l && at.length > 1 ? `<br>${esc(l.nome)} <span class="contagem">(${at.indexOf(l) + 1} de ${at.length})</span>` : ""}</p>`;
}

/** Passo de ver e confirmar: mostra os dados, pergunta se estão certos e, se não, abre o formulário. */
function passoConfirmar(o: {
  titulo: string;
  falas: string[];
  atual: () => string;
  corrigido: () => string;
  mudou: boolean;
  formulario: () => string;
}): string {
  if (s.editar)
    return `${cabecalho()}<h1 tabindex="-1">${o.titulo}</h1>${o.formulario()}${botoesGuardar()}`;
  return `${cabecalho()}${balao(...o.falas)}<h1 tabindex="-1">${o.titulo}</h1>
    <div class="cartao${o.mudou ? " corrigido" : ""}">${o.mudou ? `<p class="certo">${ICONE.sim} Com as suas correções</p>${o.corrigido()}` : o.atual()}</div>
    <p class="pergunta">Está tudo certo?</p>
    <div class="botoes"><button type="button" class="btn btn-sim" data-acao="certo">${ICONE.sim} Sim, está certo</button>
    <button type="button" class="btn btn-sec" data-acao="corrigir">${ICONE.lapis} ${o.mudou ? "Corrigir outra vez" : "Não, quero corrigir"}</button></div>`;
}

// ---------------------------------------------------------------- passos
const PASSO: Record<Passo | "retomar", () => string> = {
  retomar:
    () => `${balao("Olá outra vez! Da última vez ficou a meio.", s.paroquia ? `Estava a atualizar a <strong>${esc(par().nome)}</strong>.` : "")}
    <h1 tabindex="-1">Quer continuar onde parou?</h1><p>O que já tinha escrito ficou guardado neste telemóvel.</p>
    <div class="botoes"><button type="button" class="btn btn-pri" data-acao="retomar">Continuar onde parei ${ICONE.seta}</button>
    <button type="button" class="btn btn-sec" data-acao="do-inicio">Começar de novo</button></div>`,
  inicio: passoInicio,
  contactos: passoContactos,
  locais: passoLocais,
  morada: passoMorada,
  missas: passoMissas,
  abertura: passoAbertura,
  sobre: passoSobre,
  resumo: passoResumo,
  obrigado: passoObrigado,
};

/** Boas-vindas e escolha da paróquia no mesmo ecrã (com o link de uma paróquia, já vem escolhida). */
function passoInicio(): string {
  const ola =
    "Olá! Bem-vindo(a). Esta página serve para manter certa a informação da sua paróquia nos <strong>Horários de Missas e Celebrações</strong> do Arciprestado.";
  const dica = `<div class="dica">${ICONE.luz}<div><p><strong>Demora cerca de 5 minutos</strong> (um pouco mais se a paróquia tiver várias capelas). Em cada passo, basta dizer se está certo ou corrigir o que mudou.</p><p>Se tiver de parar, o que escreveu fica guardado neste telemóvel.</p></div></div>`;
  if (s.paroquia && !s.escolherOutra) {
    return `${balao(ola)}<h1 tabindex="-1">Vamos rever os dados da ${esc(par().nome)}</h1>
      <p>Vou mostrar-lhe, uma coisa de cada vez, o que está no site: os contactos, as igrejas e capelas e os horários das missas.</p>${dica}
      <div class="botoes"><button type="button" class="btn btn-pri" data-acao="comecar">Começar ${ICONE.seta}</button></div>
      ${CODIGO ? "" : `<p class="centro"><button type="button" class="btn-texto" data-acao="outra">Não é a sua paróquia? Escolher outra</button></p>`}`;
  }
  return `${balao(ola)}<h1 tabindex="-1">Qual é a sua paróquia?</h1>${dica}
    <label for="procura">Escreva parte do nome da paróquia ou da localidade</label>
    <input type="search" id="procura" autocomplete="off" placeholder="Por exemplo: Abação" value="${esc(s.procura)}">
    <ul class="lista-paroquias" id="lista-paroquias">${listaParoquias(s.procura)}</ul>`;
}
function listaParoquias(texto: string): string {
  const t = semAcentos(texto.trim());
  const achadas = PAROQUIAS.filter(
    (p) =>
      !t ||
      semAcentos(
        `${p.nome} ${p.locais.map((l) => `${l.localidade ?? ""} ${l.freguesia ?? ""}`).join(" ")}`,
      ).includes(t),
  );
  if (achadas.length === 0)
    return `<li class="aviso">Não encontrámos nenhuma paróquia com esse nome. Experimente escrever só uma parte, por exemplo o nome da localidade.</li>`;
  return achadas
    .map(
      (p) =>
        `<li><button type="button" data-acao="escolher" data-id="${esc(p.id)}"><span>${esc(p.nome)}${p.locais[0]?.localidade ? `<small>${esc(p.locais[0].localidade)}</small>` : ""}</span><span class="seta">${ICONE.seta}</span></button></li>`,
    )
    .join("");
}

function verContactos(c: ContactosPublicos): string {
  return `<dl>
    <div><dt>Responsáveis</dt><dd>${c.responsaveis.length ? c.responsaveis.map(esc).join("<br>") : naoIndicado("Nenhum indicado")}</dd></div>
    <div><dt>Telefone</dt><dd>${c.telefones_publicos.length ? c.telefones_publicos.map(esc).join("<br>") : naoIndicado()}</dd></div>
    <div><dt>E-mail</dt><dd>${c.email ? esc(c.email) : naoIndicado()}</dd></div>
    <div><dt>Site</dt><dd>${c.site ? esc(c.site) : naoIndicado()}</dd></div></dl>`;
}
const contactosAtuais = (): ContactosPublicos => {
  const p = par();
  return {
    responsaveis: p.responsaveis,
    telefones_publicos: p.telefones,
    email: p.email,
    site: p.site,
  };
};
function passoContactos(): string {
  const c = s.cont;
  return passoConfirmar({
    titulo: "Contactos da paróquia",
    falas: [
      "Comecemos pelos contactos.",
      "É isto que aparece no site para quem quer falar com a paróquia:",
    ],
    atual: () => verContactos(contactosAtuais()),
    corrigido: () => (c && !c.ok ? verContactos(c) : ""),
    mudou: c?.ok === false,
    formulario: () => {
      const r = rc<RascunhoContactos>();
      return `<p class="rotulo" style="margin-top:8px">Responsáveis</p><p class="ajuda" style="margin-top:0">O nome e a função de cada pessoa. Por exemplo: <em>Pe. João Silva (pároco)</em>.</p>
        ${r.responsaveis.map((v, i) => `<div class="item-editavel"><label class="sr-only" for="resp-${i}">Responsável ${i + 1}</label><input type="text" id="resp-${i}" value="${esc(v)}" data-lista="resp" maxlength="120"><button type="button" class="btn btn-sec btn-pequeno" data-acao="retirar-pessoa" data-i="${i}">Retirar</button></div>`).join("")}
        ${r.responsaveis.length < 6 ? `<p style="margin:4px 0 0"><button type="button" class="btn-texto" data-acao="acrescentar-pessoa">${ICONE.mais} Acrescentar pessoa</button></p>` : ""}${erro("resp")}
        <label for="tel-0">Telefone da paróquia</label><input type="tel" id="tel-0" inputmode="tel" placeholder="253 123 456" value="${esc(r.telefones[0] ?? "")}"${inv("tel")}>
        <label for="tel-1">Outro telefone ${opcional}</label><input type="tel" id="tel-1" inputmode="tel" value="${esc(r.telefones[1] ?? "")}">${erro("tel")}
        <label for="email">E-mail da paróquia</label><input type="email" id="email" inputmode="email" autocomplete="off" value="${esc(r.email)}"${inv("email")}>${erro("email")}
        <label for="site">Site da paróquia ${opcional}</label><input type="text" id="site" inputmode="url" placeholder="www.paroquia.pt" value="${esc(r.site)}"${inv("site")}>${erro("site")}`;
    },
  });
}

/** Igrejas e capelas: confirmar a lista, indicar onde já não há missa e acrescentar as que faltam. */
function passoLocais(): string {
  const p = par();
  const lista = todosLocais();
  if (s.novoLocal)
    return `${cabecalho()}<h1 tabindex="-1">Acrescentar uma igreja ou capela</h1>${formularioNovoLocal()}`;
  const itens = lista
    .map((l) => {
      const sai = s.semMissa.includes(l.id);
      const acao = eNovo(l)
        ? `<button type="button" class="btn btn-sec btn-pequeno" data-acao="l-retirar-novo" data-id="${esc(l.id)}">Retirar</button>`
        : sai
          ? `<button type="button" class="btn btn-sec btn-pequeno" data-acao="l-desfazer" data-id="${esc(l.id)}">Desfazer</button>`
          : `<button type="button" class="btn btn-sec btn-pequeno" data-acao="l-sem-missa" data-id="${esc(l.id)}">Já não há missa aqui</button>`;
      const tipo = eNovo(l) ? TIPOS_LOCAL[l.tipoNovo] : "";
      return `<li class="${sai ? "riscado" : ""}"><span class="quando">${esc(l.nome)}</span>${eNovo(l) ? '<span class="etiqueta nova">Nova</span>' : ""}${sai ? '<span class="etiqueta sai">Já não há missa</span>' : ""}
        <span class="detalhe">${esc([tipo, l.localidade].filter(Boolean).join(" · "))}</span><div class="acoes">${acao}</div></li>`;
    })
    .join("");
  const so = p.locais.length === 1;
  return `${cabecalho()}${balao("Agora as igrejas e capelas da paróquia.", so ? "No site, a paróquia tem missa neste sítio:" : "No site, a paróquia tem missa nestes sítios:")}
    <h1 tabindex="-1">Onde há missa na ${esc(p.nome)}?</h1>
    <div class="cartao"><ul class="horarios">${itens}</ul></div>
    <p class="pergunta">Há mais alguma igreja ou capela da paróquia onde se celebre missa?</p>${erro("locais")}
    <div class="botoes"><button type="button" class="btn btn-sim" data-acao="locais-ok">${ICONE.sim} ${ativos().length > 1 ? "Não, são só estas" : "Não, é só esta"}</button>
    <button type="button" class="btn btn-sec" data-acao="l-novo">${ICONE.mais} Sim, acrescentar outra</button></div>
    <p class="ajuda" style="margin-top:14px">A seguir vemos a morada e os horários de cada uma, uma de cada vez.</p>`;
}
function formularioNovoLocal(): string {
  const n = s.novoLocal ?? { tipo: "", nome: "", localidade: "" };
  return `<p>Diga-nos qual é. A seguir pedimos a morada e os horários das missas.</p>
    <fieldset><legend class="rotulo">O que é?</legend><div class="opcoes">${TIPOS_LOCAL_NOVO.map((k) => `<label class="opcao"><input type="radio" name="tipo-local" value="${k}"${n.tipo === k ? " checked" : ""}> ${TIPOS_LOCAL[k]}</label>`).join("")}</div>${erro("tipo-local")}</fieldset>
    <label for="nome-local">Nome</label><p class="ajuda" style="margin-top:0">Por exemplo: <em>Capela de São Bento</em>.</p>
    <input type="text" id="nome-local" value="${esc(n.nome)}" maxlength="80"${inv("nome-local")}>${erro("nome-local")}
    <label for="localidade-local">Localidade ${opcional}</label><p class="ajuda" style="margin-top:0">O lugar ou a povoação onde fica.</p>
    <input type="text" id="localidade-local" value="${esc(n.localidade)}" maxlength="200">
    <div class="botoes lado"><button type="button" class="btn btn-pri" data-acao="l-novo-ok">${ICONE.mais} Acrescentar</button>
    <button type="button" class="btn btn-sec" data-acao="l-novo-cancelar">Cancelar</button></div>`;
}

function verMorada(
  l: LocalVisto,
  m: Omit<CamposMorada, "mapaErrado" | "notaMapa"> & Partial<CamposMorada>,
): string {
  const mapa =
    l.geo && !m.mapaErrado
      ? `https://www.google.com/maps/search/?api=1&query=${l.geo.lat},${l.geo.lon}`
      : null;
  return `<dl><div><dt>Morada</dt><dd>${m.morada ? esc(m.morada) : naoIndicado("Não indicada")}</dd></div>
    <div><dt>Código postal</dt><dd>${m.codigo_postal ? esc(m.codigo_postal) : naoIndicado()}</dd></div>
    <div><dt>Localidade</dt><dd>${m.localidade ? esc(m.localidade) : naoIndicado("Não indicada")}</dd></div>
    <div><dt>Freguesia</dt><dd>${m.freguesia ? esc(m.freguesia) : naoIndicado("Não indicada")}</dd></div>
    ${m.mapaErrado ? `<div><dt>Mapa</dt><dd>O ponto no mapa está errado${m.notaMapa ? `: ${esc(m.notaMapa)}` : ""}</dd></div>` : ""}</dl>
    ${mapa ? `<p style="margin:12px 0 0"><a class="btn-texto" style="padding-left:0" href="${mapa}" target="_blank" rel="noopener noreferrer">Ver no mapa<span class="sr-only"> (abre noutro separador)</span></a></p>` : ""}`;
}
const moradaAtual = (l: LocalVisto) => ({
  morada: l.morada ?? "",
  codigo_postal: l.codigo_postal ?? "",
  localidade: l.localidade ?? "",
  freguesia: l.freguesia ?? "",
});
function passoMorada(): string {
  const i = ig();
  const e = est();
  const primeira = ativos()[0] === i;
  const formulario = () => {
    const r = rc<CamposMorada>();
    return `<label for="morada">Morada <span class="opcional">(rua e número)</span></label><input type="text" id="morada" autocomplete="street-address" maxlength="200" value="${esc(r.morada)}">
      <label for="cp">Código postal</label><input type="text" id="cp" inputmode="numeric" placeholder="4800-001" maxlength="8" value="${esc(r.codigo_postal)}"${inv("cp")}>${erro("cp")}
      <label for="localidade">Localidade</label><input type="text" id="localidade" maxlength="200" value="${esc(r.localidade)}">
      <p class="ajuda">O lugar ou a povoação onde fica.</p>
      <label for="freguesia">Freguesia</label><input type="text" id="freguesia" maxlength="200" value="${esc(r.freguesia)}">
      ${
        eNovo(i)
          ? `<label for="nota-mapa">Como ${oL(i).toLowerCase()} encontramos no mapa? ${opcional}</label><textarea id="nota-mapa" maxlength="300" placeholder="Por exemplo: ao lado da escola primária, na estrada para Vizela">${esc(r.notaMapa)}</textarea>`
          : `<label class="opcao" style="margin-top:22px"><input type="checkbox" id="mapa-errado"${r.mapaErrado ? " checked" : ""}> O ponto no mapa está no sítio errado</label>
      <div id="bloco-mapa"${r.mapaErrado ? "" : " hidden"}><label for="nota-mapa">Onde fica?</label><textarea id="nota-mapa" maxlength="300" placeholder="Por exemplo: ao lado da escola primária, na estrada para Vizela">${esc(r.notaMapa)}</textarea></div>`
      }`;
  };
  if (eNovo(i))
    return `${cabecalho()}${balao(`Agora a morada ${doL(i)} ${esc(i.nome)}.`, `Ajuda-nos a ${MASCULINO.has(i.tipoNovo) ? "pô-lo" : "pô-la"} no mapa.`)}<h1 tabindex="-1">Onde fica ${oL(i).toLowerCase()} ${esc(i.nome)}?</h1>${formulario()}${botoesGuardar(true)}`;
  const m = e.morada;
  return passoConfirmar({
    titulo: `Morada ${doL(i)} ${esc(i.nome)}`,
    falas: [
      primeira
        ? ativos().length > 1
          ? "Muito bem! Agora vemos cada uma, uma de cada vez. Primeiro, a morada."
          : "Muito bem! Agora a morada."
        : `Agora ${oL(i).toLowerCase()} ${esc(i.nome)}.`,
      "Esta é a morada que aparece no site:",
    ],
    atual: () => verMorada(i, moradaAtual(i)),
    corrigido: () => (m && !m.ok ? verMorada(i, m) : ""),
    mudou: m?.ok === false,
    formulario,
  });
}

function passoMissas(): string {
  const i = ig();
  const e = est();
  if (s.editar)
    return `${cabecalho()}<h1 tabindex="-1">${i.horarios.length ? "Corrigir os horários" : "Horários das missas"}</h1>${formularioMissas()}`;
  const explicaEpoca = i.horarios.some((r) => r.epoca)
    ? `<p class="ajuda" style="margin-top:12px">O horário de inverno começa com a mudança da hora, no fim de outubro; o de verão, no fim de março.</p>`
    : "";
  const h = e.hor && !e.hor.ok ? e.hor : null;
  const lista = `<ul class="horarios">${i.horarios
    .map((r, k) => {
      const sai = h?.removidos.includes(k);
      const nova = h?.mudados[k];
      return `<li class="${sai ? "riscado" : ""}"><span class="quando">${esc(r.texto)}</span>${sai ? '<span class="etiqueta sai">Deixa de haver</span>' : ""}${nova && !sai ? `<span class="etiqueta muda">Passa para as ${esc(hh(nova))}</span>` : ""}</li>`;
    })
    .join(
      "",
    )}${(h?.novos ?? []).map((n) => `<li><span class="quando">${esc(textoMissaNova(n))}</span><span class="etiqueta nova">Nova</span></li>`).join("")}</ul>
    ${h?.descricao ? `<p style="margin:12px 0 0"><strong>O que escreveu:</strong> ${esc(h.descricao)}</p>` : ""}${explicaEpoca}`;
  const mudou = e.hor?.ok === false;
  const ha = i.horarios.length > 0 || mudou;
  return `${cabecalho()}${balao(ativos()[0] === i ? "Agora o mais importante: os horários das missas." : "Agora os horários das missas.", ha ? `Estes são os horários ${doL(i)} ${esc(i.nome)}${eNovo(i) ? "" : " que aparecem no site"}:` : `Ainda não temos os horários ${doL(i)} ${esc(i.nome)}.`)}
    <h1 tabindex="-1">Horários das missas</h1>
    ${ha ? `<div class="cartao${mudou ? " corrigido" : ""}">${mudou ? `<p class="certo">${ICONE.sim} ${eNovo(i) ? "Os horários que indicou" : "Com as suas correções"}</p>` : ""}${lista}</div>` : ""}
    <p class="pergunta">${ha ? "Estão todos certos?" : "Pode indicá-los?"}</p>
    <div class="botoes">${ha ? `<button type="button" class="btn btn-sim" data-acao="certo">${ICONE.sim} Sim, estão certos</button>` : ""}
    <button type="button" class="btn ${ha ? "btn-sec" : "btn-pri"}" data-acao="corrigir">${ICONE.lapis} ${mudou ? "Corrigir outra vez" : ha ? "Não, quero corrigir" : "Indicar os horários"}</button></div>`;
}
function formularioMissas(): string {
  const i = ig();
  const r = rc<RascunhoMissas>();
  const especiais = i.horarios.some((x) => x.especial);
  const linhas = i.horarios
    .map((hr, k) => {
      const sai = r.removidos.includes(k);
      const nova = r.mudados[k];
      let acoes: string;
      if (sai)
        acoes = `<button type="button" class="btn btn-sec btn-pequeno" data-acao="h-desfazer" data-i="${k}">Desfazer</button>`;
      else if (r.aMudar === k)
        acoes = `<div style="width:100%"><p class="rotulo" style="margin-top:4px">Nova hora:</p>${seletorHora("nova-hora", nova ?? horaDoTexto(hr.chave), "nova hora")}</div>
          <button type="button" class="btn btn-pri btn-pequeno" data-acao="h-mudar-ok" data-i="${k}">Confirmar a hora</button>`;
      else
        acoes = `${hr.especial ? "" : `<button type="button" class="btn btn-sec btn-pequeno" data-acao="h-mudar" data-i="${k}">Mudar a hora</button>`}<button type="button" class="btn btn-sec btn-pequeno" data-acao="h-retirar" data-i="${k}">Deixou de haver</button>`;
      return `<li class="${sai ? "riscado" : ""}"><span class="quando">${esc(hr.texto)}</span>${hr.especial ? '<span class="etiqueta">Horário especial</span>' : ""}${sai ? '<span class="etiqueta sai">Deixa de haver</span>' : ""}${nova && !sai ? `<span class="etiqueta muda">Passa para as ${esc(hh(nova))}</span>` : ""}
        <div class="acoes">${acoes}</div></li>`;
    })
    .join("");
  const novos = r.novos
    .map(
      (
        n,
        k,
      ) => `<li><span class="quando">${esc(textoMissaNova(n))}</span><span class="etiqueta nova">Nova</span>
      <div class="acoes"><button type="button" class="btn btn-sec btn-pequeno" data-acao="h-retirar-nova" data-i="${k}">Retirar</button></div></li>`,
    )
    .join("");
  const n = r.nova;
  const formNova = n
    ? `<div class="cartao"><h2>Nova missa</h2>
      <p class="rotulo" id="rot-dias">Em que dia? <span class="opcional">(pode escolher mais do que um)</span></p>
      <div class="dias" role="group" aria-labelledby="rot-dias">${SEMANA.map((d) => `<button type="button" data-acao="h-dia" data-d="${d}" aria-pressed="${n.dias.includes(d)}">${DIAS_CURTO[d]}</button>`).join("")}</div>${erro("dias")}
      <p class="rotulo">A que horas?</p>
      <div class="chips" role="group" aria-label="Horas mais comuns">${["08:00", "09:00", "10:00", "11:00", "12:00", "17:00", "18:00", "19:00"].map((h) => `<button type="button" data-acao="h-hora" data-h="${h}" aria-pressed="${n.hora === h}">${hh(h)}</button>`).join("")}</div>
      <p class="ajuda">Ou escolha outra hora:</p>${seletorHora("hora-nova", n.hora, "nova missa")}${erro("hora")}
      <fieldset><legend class="rotulo">É todo o ano?</legend><div class="opcoes">
      ${(
        [
          ["", "Sim, todo o ano"],
          ["inverno", "Só no horário de inverno"],
          ["verao", "Só no horário de verão"],
        ] as const
      )
        .map(
          ([v, t]) =>
            `<label class="opcao"><input type="radio" name="epoca" value="${v}"${n.epoca === v ? " checked" : ""}> ${t}</label>`,
        )
        .join("")}</div></fieldset>
      <div class="botoes lado"><button type="button" class="btn btn-pri" data-acao="h-nova-ok">${ICONE.mais} Acrescentar</button><button type="button" class="btn btn-sec" data-acao="h-nova-cancelar">Cancelar</button></div></div>`
    : `<p><button type="button" class="btn btn-sec" style="width:100%" data-acao="h-nova">${ICONE.mais} Acrescentar ${r.novos.length || i.horarios.length ? "outra" : "uma"} missa</button></p>`;
  return `<p>${i.horarios.length ? "Pode mudar a hora de uma missa, indicar as que deixaram de se celebrar e acrescentar novas." : `Acrescente cada missa ${doL(i)} ${esc(i.nome)}: o dia e a hora.`}</p>
    ${i.horarios.length || r.novos.length ? `<div class="cartao"><ul class="horarios">${linhas}${novos}</ul></div>` : ""}
    ${formNova}${erro("missas")}
    <label for="descricao">${especiais ? "Algum horário especial mudou? Ou há mais alguma coisa sobre as missas?" : "Há mais alguma coisa sobre as missas que devamos saber?"} ${opcional}</label>
    <p class="ajuda" style="margin-top:0">Por exemplo: «A missa do 2.º sábado passou para o 1.º sábado do mês.»</p>
    <textarea id="descricao" maxlength="1000">${esc(r.descricao)}</textarea>${erro("pendente")}${botoesGuardar()}`;
}
/** A hora de uma regra, tirada da sua chave canónica (JSON com `hora`). */
function horaDoTexto(chave: string): string {
  try {
    const hora = (JSON.parse(chave) as { hora?: unknown }).hora;
    return typeof hora === "string" ? hora : "";
  } catch {
    return "";
  }
}

const descreverAbertura = (a: {
  periodos: Periodo[];
  motivos?: MotivoAbertura[];
  nota?: string | null;
}) =>
  `<ul class="lista-simples">${ordenarPeriodos(a.periodos as PeriodoAbertura[])
    .map((p) => `<li>${esc(textoPeriodo(p))}</li>`)
    .join("")}</ul>
  ${a.motivos?.length ? `<p style="margin:10px 0 0"><strong>Para:</strong> ${esc(listaPt(a.motivos.map((m) => ROTULOS_MOTIVO[m].toLowerCase())))}</p>` : ""}
  ${a.nota ? `<p style="margin:10px 0 0"><strong>Nota:</strong> ${esc(a.nota)}</p>` : ""}`;
function passoAbertura(): string {
  const i = ig();
  const a = est().abertura;
  if (s.editar)
    return `${cabecalho()}<h1 tabindex="-1">Quando está ${abertaL(i)} ${oL(i).toLowerCase()} ${esc(i.nome)}?</h1>${formularioAbertura()}`;
  const atual = i.abertura;
  // Já há horário de abertura no site: mostra-o e pergunta se está certo.
  if (atual && (!a || a.tipo === "igual")) {
    return `${cabecalho()}${balao("Agora, quando a igreja está aberta fora das missas.", "É isto que aparece no site:")}
      <h1 tabindex="-1">${oL(i)} ${esc(i.nome)} fora das missas</h1>
      <div class="cartao">${atual.periodos.length ? descreverAbertura({ periodos: atual.periodos, motivos: atual.motivos ?? [], nota: atual.nota ?? null }) : '<p style="margin:0">Só abre para as missas.</p>'}</div>
      <p class="pergunta">Está certo?</p>
      <div class="botoes"><button type="button" class="btn btn-sim" data-acao="aberta-igual">${ICONE.sim} Sim, está certo</button>
      <button type="button" class="btn btn-sec" data-acao="aberta-sim">${ICONE.porta} Está aberta noutras alturas</button>
      <button type="button" class="btn btn-sec" data-acao="aberta-nao">${ICONE.fechada} Só abre para as missas</button></div>`;
  }
  const resposta =
    !a || a.tipo === "igual"
      ? ""
      : `<div class="cartao corrigido"><p class="certo">${ICONE.sim} A sua resposta</p>${a.tipo === "aberta" ? descreverAbertura(a) : '<p style="margin:0">Só abre para as missas.</p>'}</div>`;
  return `${cabecalho()}${balao(ativos()[0] === i ? "Esta informação ainda não está no site." : "", "Ajuda quem quer visitar ou rezar fora das missas.")}
    <h1 tabindex="-1">${oL(i)} ${esc(i.nome)} costuma estar ${abertaL(i)} fora das missas?</h1>${resposta}
    <div class="botoes">
      <button type="button" class="btn btn-sim" data-acao="aberta-sim">${ICONE.porta} ${a?.tipo === "aberta" ? "Mudar os horários de abertura" : `Sim, está ${abertaL(i)} noutras alturas`}</button>
      <button type="button" class="btn btn-sec" data-acao="aberta-nao">${ICONE.fechada} Não, só abre para as missas</button>
      <button type="button" class="btn btn-sec" data-acao="aberta-nao-sei">${ICONE.duvida} Não sei</button></div>`;
}
function formularioAbertura(): string {
  const r = rc<RascunhoAbertura>();
  const n = r.novo;
  const periodos = r.periodos.length
    ? `<div class="cartao"><ul class="horarios">${r.periodos
        .map(
          (p, k) => `<li><span class="quando">${esc(textoPeriodo(p))}</span>
      <div class="acoes"><button type="button" class="btn btn-sec btn-pequeno" data-acao="a-retirar" data-i="${k}">Retirar</button></div></li>`,
        )
        .join("")}</ul></div>`
    : "";
  const form = n
    ? `<div class="cartao"><h2>${r.periodos.length ? "Outro horário de abertura" : "Horário de abertura"}</h2>
      <p class="rotulo" id="rot-dias-a">Em que dias?</p>
      <div class="dias" role="group" aria-labelledby="rot-dias-a">${SEMANA.map((d) => `<button type="button" data-acao="a-dia" data-d="${d}" aria-pressed="${n.dias.includes(d)}">${DIAS_CURTO[d]}</button>`).join("")}
      <button type="button" class="todos" data-acao="a-todos" aria-pressed="${n.dias.length === 7}">Todos os dias</button></div>${erro("dias")}
      <div class="periodo"><div><p class="rotulo">Abre às</p>${seletorHora("abre", n.de, "abre")}</div><div><p class="rotulo">Fecha às</p>${seletorHora("fecha", n.ate, "fecha")}</div></div>${erro("horas")}
      <p class="ajuda">Se fecha à hora de almoço, indique agora a manhã e acrescente a tarde a seguir.</p>
      <div class="botoes lado"><button type="button" class="btn btn-pri" data-acao="a-novo-ok">${ICONE.mais} Acrescentar</button>${r.periodos.length ? `<button type="button" class="btn btn-sec" data-acao="a-novo-cancelar">Cancelar</button>` : ""}</div></div>`
    : `<p><button type="button" class="btn btn-sec" style="width:100%" data-acao="a-novo">${ICONE.mais} Acrescentar outro horário (por exemplo, a tarde)</button></p>`;
  return `${periodos}${form}
    <fieldset><legend class="rotulo">Para que está ${abertaL(ig())}? <span class="opcional">(pode escolher mais do que uma opção)</span></legend><div class="opcoes">
    ${MOTIVOS_ABERTURA.map((k) => `<label class="opcao"><input type="checkbox" name="motivo" value="${k}"${r.motivos.includes(k) ? " checked" : ""}> ${ROTULOS_MOTIVO[k]}</label>`).join("")}</div></fieldset>
    <label for="nota-abertura">Mais alguma informação? ${opcional}</label>
    <p class="ajuda" style="margin-top:0">Por exemplo: «Adoração ao Santíssimo às quintas-feiras, das 21h00 às 22h00» ou «A chave está na casa ao lado».</p>
    <textarea id="nota-abertura" maxlength="300">${esc(r.nota)}</textarea>${erro("pendente")}${botoesGuardar()}`;
}

function passoSobre(): string {
  const p = s.pessoa;
  return `${cabecalho()}${balao("Está quase! Para terminar, diga-nos quem está a preencher.", "Só a equipa do Arciprestado vê estes dados, para lhe telefonar se tiver alguma dúvida. <strong>Não aparecem no site.</strong>")}
    <h1 tabindex="-1">Quem está a preencher?</h1>
    <label for="nome">O seu nome</label><input type="text" id="nome" autocomplete="name" maxlength="80" value="${esc(p.nome)}"${inv("nome")}>${erro("nome")}
    <label for="telefone">O seu telefone ou telemóvel</label><input type="tel" id="telefone" autocomplete="tel" inputmode="tel" placeholder="912 345 678" value="${esc(p.telefone)}"${inv("telefone")}>${erro("telefone")}
    <fieldset><legend class="rotulo">Qual é a sua ligação à paróquia?</legend>
    <div class="opcoes">${LIGACOES_PESSOA.map((k) => `<label class="opcao"><input type="radio" name="ligacao" value="${k}"${p.ligacao === k ? " checked" : ""}> ${LIGACOES[k]}</label>`).join("")}</div>${erro("ligacao")}</fieldset>
    <div class="botoes"><button type="button" class="btn btn-pri" data-acao="sobre-ok">Continuar ${ICONE.seta}</button></div>`;
}

function mudancasMissas(l: LocalVisto, h: CamposHorarios): string[] {
  const out: string[] = [];
  for (const k of h.removidos) {
    const r = l.horarios[k];
    if (r) out.push(`<li><span class="menos">− Deixa de haver:</span> ${esc(r.texto)}</li>`);
  }
  for (const [k, hora] of Object.entries(h.mudados)) {
    const r = l.horarios[Number(k)];
    if (r && !h.removidos.includes(Number(k)))
      out.push(
        `<li><span class="muda">↻ Muda de hora:</span> ${esc(r.texto)} → ${esc(hh(hora))}</li>`,
      );
  }
  for (const n of h.novos)
    out.push(`<li><span class="mais">+ Nova:</span> ${esc(textoMissaNova(n))}</li>`);
  if (h.descricao) out.push(`<li><strong>Nota:</strong> ${esc(h.descricao)}</li>`);
  return out;
}
function diffLista(rotulo: string, antes: string[], depois: string[]): string[] {
  const l: string[] = [];
  for (const x of antes)
    if (!depois.includes(x))
      l.push(`<li><span class="menos">− ${rotulo} que sai:</span> ${esc(x)}</li>`);
  for (const x of depois)
    if (!antes.includes(x))
      l.push(`<li><span class="mais">+ ${rotulo} novo:</span> ${esc(x)}</li>`);
  return l;
}
const diffCampo = (nome: string, antes: string | null, depois: string | null) =>
  (antes || "") === (depois || "")
    ? []
    : [
        `<li><strong>${nome}:</strong> ${antes ? esc(antes) : "<em>vazio</em>"} → ${depois ? esc(depois) : "<em>vazio</em>"}</li>`,
      ];
const campo = (nome: string, v: string) =>
  v ? [`<li><strong>${nome}:</strong> ${esc(v)}</li>`] : [];
const ok = (x: { ok: boolean } | null) => !x || x.ok;
const aberturaMudou = (a: AberturaResposta | null) => a !== null && a.tipo !== "igual";
const nadaMudou = () =>
  ok(s.cont) &&
  !s.novosLocais.length &&
  !s.semMissa.length &&
  ativos().every((l) => {
    const e = est(l.id);
    return ok(e.morada) && ok(e.hor) && !aberturaMudou(e.abertura);
  });

function moradaItens(l: LocalVisto, m: Morada | null): string[] {
  if (!m || m.ok) return [`<li>${naoIndicado("Não indicada")}</li>`];
  if (eNovo(l)) {
    const it = [
      ...campo("Morada", m.morada),
      ...campo("Código postal", m.codigo_postal),
      ...campo("Localidade", m.localidade),
      ...campo("Freguesia", m.freguesia),
      ...campo("Como encontrar", m.notaMapa),
    ];
    return it.length ? it : [`<li>${naoIndicado("Não indicada")}</li>`];
  }
  return [
    ...diffCampo("Morada", l.morada, m.morada),
    ...diffCampo("Código postal", l.codigo_postal, m.codigo_postal),
    ...diffCampo("Localidade", l.localidade, m.localidade),
    ...diffCampo("Freguesia", l.freguesia, m.freguesia),
    ...(m.mapaErrado
      ? [
          `<li><strong>Mapa:</strong> o ponto está errado${m.notaMapa ? ` (${esc(m.notaMapa)})` : ""}</li>`,
        ]
      : []),
  ];
}

function passoResumo(): string {
  const p = par();
  const c = s.cont;
  const pes = s.pessoa;
  const secao = (
    titulo: string,
    passo: Passo,
    local: string | null,
    itens: string[] | null,
    certo = "Confirmou que está certo.",
  ) =>
    `<section><div class="cab"><h3>${titulo}</h3>
    <button type="button" class="btn-texto" data-acao="rever" data-passo="${passo}"${local ? ` data-local="${esc(local)}"` : ""}>${ICONE.lapis} Corrigir</button></div>
    ${itens === null ? `<p class="certo">${ICONE.sim} ${certo}</p>` : `<ul>${itens.join("")}</ul>`}</section>`;
  const atuais = contactosAtuais();
  const contItens = (n: ContactosPublicos) => [
    ...diffLista("Responsável", atuais.responsaveis, n.responsaveis),
    ...diffLista("Telefone", atuais.telefones_publicos, n.telefones_publicos),
    ...diffCampo("E-mail", atuais.email, n.email),
    ...diffCampo("Site", atuais.site, n.site),
  ];
  const locaisItens = [
    ...s.novosLocais.map(
      (l) =>
        `<li><span class="mais">+ Nova:</span> ${esc(l.nome)}${l.localidade ? ` <span class="ajuda">(${esc(l.localidade)})</span>` : ""}</li>`,
    ),
    ...todosLocais()
      .filter((l) => s.semMissa.includes(l.id))
      .map((l) => `<li><span class="menos">− Já não há missa:</span> ${esc(l.nome)}</li>`),
  ];
  const blocos = ativos()
    .map((l) => {
      const e = est(l.id);
      const a = e.abertura;
      const aberturaItens =
        !a || a.tipo === "igual"
          ? null
          : [`<li>${a.tipo === "aberta" ? descreverAbertura(a) : "Só abre para as missas."}</li>`];
      return `<h2 class="titulo-local">${esc(l.nome)}${eNovo(l) ? ' <span class="etiqueta nova">Nova</span>' : ""}</h2>
      ${secao("Morada", "morada", l.id, eNovo(l) || !ok(e.morada) ? moradaItens(l, e.morada) : null)}
      ${secao("Horários das missas", "missas", l.id, e.hor && !e.hor.ok ? mudancasMissas(l, e.hor) : null)}
      ${secao(`${abertaL(l) === "aberto" ? "Aberto" : "Aberta"} fora das missas`, "abertura", l.id, aberturaItens, a?.tipo === "igual" ? "Confirmou que está certo." : "Sem alterações.")}`;
    })
    .join("");
  const nada = nadaMudou();
  const semChave = !DADOS.siteKey;
  return `${cabecalho()}${balao("Já está! 🎉", nada ? "Disse que está tudo certo. Só falta enviar a confirmação." : "Veja se está tudo bem antes de enviar. Pode corrigir qualquer parte.")}
    <h1 tabindex="-1">Confirme o que vai enviar</h1>
    <div class="resumo">
      <h2 class="titulo-local">${esc(p.nome)}</h2>
      ${secao("Contactos da paróquia", "contactos", null, c && !c.ok ? contItens(c) : null)}
      ${secao("Igrejas e capelas", "locais", null, locaisItens.length ? locaisItens : null)}
      ${blocos}
      <h2 class="titulo-local">Quem preenche</h2>
      ${secao("Os seus dados", "sobre", null, [`<li>${esc(pes.nome)} · ${esc(pes.telefone)}</li>`, `<li>${pes.ligacao ? esc(LIGACOES[pes.ligacao]) : ""}</li>`])}
    </div>
    <label for="mensagem">Quer deixar alguma mensagem à equipa? ${opcional}</label>
    <textarea id="mensagem" maxlength="1000">${esc(s.mensagem)}</textarea>
    <div id="verificacao" class="verificacao"></div>${erro("envio")}
    <div class="botoes"><button type="button" class="btn btn-sim" data-acao="enviar"${semChave ? " disabled" : ""}>${ICONE.enviar} ${nada ? "Enviar: está tudo certo" : "Enviar"}</button></div>
    <p class="ajuda" style="margin-top:12px">${semChave ? "O envio ainda não está disponível neste endereço." : "A equipa do Arciprestado revê o que enviou. As alterações só aparecem no site depois de aprovadas."}</p>`;
}

function passoObrigado(): string {
  const nome = primeiroNome(s.pessoa.nome);
  const nada = nadaMudou();
  return `<div class="grande-icone">${ICONE.feito}</div>
    <h1 tabindex="-1" class="centro">Muito obrigado${nome ? `, ${esc(nome)}` : ""}!</h1>
    <p class="centro">${nada ? "Confirmou que a informação da paróquia está certa. Isso ajuda muito quem procura uma missa." : "Recebemos a sua informação. Com ela, quem procura uma missa encontra os dados certos."}</p>
    <div class="cartao"><h2>O que acontece a seguir</h2><ol class="passos-depois">
      <li>A equipa do Arciprestado vai rever o que enviou.</li>
      <li>Se tiver alguma dúvida, telefona-lhe para o ${esc(s.pessoa.telefone)}.</li>
      ${nada ? "" : "<li>Depois de aprovadas, as alterações aparecem no site.</li>"}
    </ol></div>
    <p class="centro"><strong>Já pode fechar esta página.</strong></p>`;
}

// ---------------------------------------------------------------- Turnstile
interface Turnstile {
  render(alvo: HTMLElement, opcoes: Record<string, unknown>): string;
  reset(id?: string): void;
}
declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}
let carregamento: Promise<Turnstile> | undefined;
let token = "";
let widget: string | undefined;
function carregarTurnstile(): Promise<Turnstile> {
  carregamento ??= new Promise((resolver, rejeitar) => {
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.onload = () =>
      window.turnstile ? resolver(window.turnstile) : rejeitar(new Error("turnstile"));
    script.onerror = () => rejeitar(new Error("turnstile"));
    document.head.append(script);
  });
  return carregamento;
}
async function montarVerificacao(): Promise<void> {
  const caixa = document.getElementById("verificacao");
  if (!caixa || !DADOS.siteKey) return;
  token = "";
  try {
    const t = await carregarTurnstile();
    widget = t.render(caixa, {
      sitekey: DADOS.siteKey,
      language: "pt-PT",
      callback: (v: string) => (token = v),
      "expired-callback": () => (token = ""),
      "error-callback": () => (token = ""),
    });
  } catch {
    s.erros.envio =
      "Não foi possível carregar a verificação. Verifique a internet e recarregue a página.";
    document.getElementById("verificacao")?.insertAdjacentHTML("afterend", erro("envio"));
  }
}

// ---------------------------------------------------------------- envio
function montarEnvio(): DadosEnvio {
  const locais: LocalEnviado[] = todosLocais().map((l): LocalEnviado => {
    if (s.semMissa.includes(l.id))
      return {
        id: l.id,
        novo: null,
        sem_missa: true,
        morada: null,
        horarios: null,
        abertura: null,
      };
    const e = est(l.id);
    const m = e.morada && !e.morada.ok ? e.morada : null;
    const h = e.hor && !e.hor.ok ? e.hor : null;
    const a = e.abertura;
    const abertura: AberturaEnviada | null =
      !a || a.tipo === "igual"
        ? null
        : a.tipo === "missas"
          ? { periodos: [], motivos: [], nota: null }
          : { periodos: a.periodos, motivos: a.motivos, nota: a.nota || null };
    return {
      id: l.id,
      novo: eNovo(l) ? { tipo: l.tipoNovo, nome: l.nome, localidade: l.localidade } : null,
      sem_missa: false,
      morada: m
        ? {
            morada: m.morada || null,
            codigo_postal: m.codigo_postal || null,
            localidade: m.localidade || null,
            freguesia: m.freguesia || null,
            mapa_errado: !eNovo(l) && m.mapaErrado,
            nota_mapa: m.notaMapa || null,
          }
        : null,
      horarios: h
        ? {
            retirar: h.removidos.flatMap((k) => {
              const r = l.horarios[k];
              return r ? [{ chave: r.chave, texto: r.texto }] : [];
            }),
            mudar: Object.entries(h.mudados).flatMap(([k, hora]) => {
              const r = l.horarios[Number(k)];
              return r && !h.removidos.includes(Number(k))
                ? [{ chave: r.chave, texto: r.texto, hora }]
                : [];
            }),
            novos: h.novos,
            descricao: h.descricao || null,
          }
        : null,
      abertura,
    };
  });
  return {
    contactos: s.cont && !s.cont.ok ? contactosSemOk(s.cont) : null,
    locais,
    mensagem: s.mensagem.trim() || null,
  };
}
const contactosSemOk = (c: { ok: false } & ContactosPublicos): ContactosPublicos => ({
  responsaveis: c.responsaveis,
  telefones_publicos: c.telefones_publicos,
  email: c.email,
  site: c.site,
});

async function enviar(botao: HTMLButtonElement): Promise<void> {
  if (enviando) return;
  s.mensagem = val("mensagem");
  s.erros = {};
  if (!token) {
    s.erros.envio =
      "Aguarde um momento: estamos a confirmar que não é um robô. Depois carregue outra vez em «Enviar».";
    return mostrarErroEnvio();
  }
  const pedido: PedidoEnvio = {
    codigo: CODIGO,
    entidade: CODIGO ? null : s.paroquia,
    dados: montarEnvio(),
    pessoa: {
      nome: s.pessoa.nome,
      telefone: s.pessoa.telefone,
      ligacao: s.pessoa.ligacao as LigacaoPessoa,
    },
    token,
  };
  enviando = true;
  botao.disabled = true;
  try {
    const r = await fetch("/atualizar/envio", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(pedido),
    });
    if (r.status === 201) {
      apagar();
      s.passo = "obrigado";
      return desenhar(true);
    }
    const corpo = (await r.json().catch(() => ({}))) as { erro?: string };
    s.erros.envio =
      r.status === 429
        ? "Muitos envios seguidos. Aguarde um minuto e tente outra vez."
        : corpo.erro === "ligacao"
          ? "Este link já não funciona. Peça o link atualizado ao Arciprestado."
          : r.status === 403
            ? "A verificação falhou. Tente enviar outra vez."
            : `Não foi possível enviar (${r.status}). Tente outra vez daqui a pouco ou contacte o Arciprestado.`;
  } catch {
    s.erros.envio =
      "Sem ligação à internet. Verifique a ligação e tente outra vez: o que escreveu continua guardado.";
  } finally {
    enviando = false;
    botao.disabled = false;
    token = "";
    if (s.passo !== "obrigado") window.turnstile?.reset(widget);
  }
  guardar();
  mostrarErroEnvio();
}
function mostrarErroEnvio() {
  document.getElementById("erro-envio")?.remove();
  document.getElementById("verificacao")?.insertAdjacentHTML("afterend", erro("envio"));
  document.getElementById("erro-envio")?.scrollIntoView({ block: "center" });
}

// ---------------------------------------------------------------- desenhar
const app = document.getElementById("app") as HTMLElement;
function desenhar(focar: boolean) {
  app.innerHTML = retomar ? PASSO.retomar() : PASSO[s.passo]();
  if (focar) {
    window.scrollTo(0, 0);
    app.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  }
  const procura = document.getElementById("procura") as HTMLInputElement | null;
  procura?.addEventListener("input", () => {
    s.procura = procura.value;
    const lista = document.getElementById("lista-paroquias");
    if (lista) lista.innerHTML = listaParoquias(procura.value);
  });
  const mapa = document.getElementById("mapa-errado") as HTMLInputElement | null;
  mapa?.addEventListener("change", () => {
    const bloco = document.getElementById("bloco-mapa");
    if (bloco) bloco.hidden = !mapa.checked;
  });
  if (!retomar && s.passo === "resumo") void montarVerificacao();
}

/** Quando a pessoa corrige um campo, a mensagem de erro desse campo sai logo. */
function limparErro(ev: Event) {
  const t = ev.target as HTMLInputElement;
  const nome = t.getAttribute("aria-describedby")?.replace(/^erro-/, "") || t.name;
  if (!nome || !s.erros[nome]) return;
  s.erros = Object.fromEntries(Object.entries(s.erros).filter(([c]) => c !== nome));
  document.getElementById(`erro-${nome}`)?.remove();
  t.removeAttribute("aria-invalid");
  t.removeAttribute("aria-describedby");
}
app.addEventListener("input", limparErro);
app.addEventListener("change", limparErro);

// ---------------------------------------------------------------- rascunhos
/** Lê o formulário para o rascunho, no próprio objeto (as ações guardam uma referência a ele). */
function lerRascunho() {
  if (s.novoLocal)
    Object.assign(s.novoLocal, {
      tipo: escolhido("tipo-local"),
      nome: val("nome-local"),
      localidade: val("localidade-local"),
    });
  if (!s.editar || !s.rascunho) return;
  if (s.passo === "contactos")
    Object.assign(rc<RascunhoContactos>(), {
      responsaveis: [...document.querySelectorAll<HTMLInputElement>('[data-lista="resp"]')].map(
        (e) => e.value,
      ),
      telefones: [val("tel-0"), val("tel-1")],
      email: val("email"),
      site: val("site"),
    });
  if (s.passo === "morada")
    Object.assign(rc<CamposMorada>(), {
      morada: val("morada"),
      codigo_postal: val("cp"),
      localidade: val("localidade"),
      freguesia: val("freguesia"),
      mapaErrado: marcado("mapa-errado"),
      notaMapa: val("nota-mapa"),
    });
  if (s.passo === "missas") {
    const r = rc<RascunhoMissas>();
    r.descricao = val("descricao");
    if (r.nova) {
      r.nova.hora = lerHora("hora-nova") || r.nova.hora;
      r.nova.epoca = escolhido("epoca") as "" | "inverno" | "verao";
    }
  }
  if (s.passo === "abertura") {
    const r = rc<RascunhoAbertura>();
    r.nota = val("nota-abertura");
    r.motivos = [
      ...document.querySelectorAll<HTMLInputElement>('input[name="motivo"]:checked'),
    ].map((e) => e.value as MotivoAbertura);
    if (r.novo) {
      r.novo.de = lerHora("abre") || r.novo.de;
      r.novo.ate = lerHora("fecha") || r.novo.ate;
    }
  }
}

function iniciarEdicao() {
  const i = s.local ? ig() : null;
  s.editar = true;
  s.erros = {};
  if (s.passo === "contactos") {
    const c = s.cont && !s.cont.ok ? s.cont : contactosAtuais();
    s.rascunho = {
      responsaveis: c.responsaveis.length ? [...c.responsaveis] : [""],
      telefones: [...c.telefones_publicos],
      email: c.email ?? "",
      site: c.site ?? "",
    } satisfies RascunhoContactos;
  }
  if (s.passo === "morada" && i) {
    const m = est().morada;
    const base = m && !m.ok ? m : { ...moradaAtual(i), mapaErrado: false, notaMapa: "" };
    s.rascunho = { ...base } satisfies CamposMorada;
    delete (s.rascunho as Partial<{ ok: boolean }>).ok;
  }
  if (s.passo === "missas" && i) {
    const h = est().hor;
    const r: RascunhoMissas =
      h && !h.ok
        ? {
            removidos: [...h.removidos],
            mudados: { ...h.mudados },
            novos: [...h.novos],
            descricao: h.descricao,
            aMudar: null,
            nova: null,
          }
        : { removidos: [], mudados: {}, novos: [], descricao: "", aMudar: null, nova: null };
    if (i.horarios.length === 0 && r.novos.length === 0) r.nova = { dias: [], hora: "", epoca: "" };
    s.rascunho = r;
  }
  if (s.passo === "abertura" && i) {
    const a = est().abertura;
    const base =
      a?.tipo === "aberta"
        ? { periodos: [...a.periodos], motivos: [...a.motivos], nota: a.nota }
        : i.abertura && i.abertura.periodos.length
          ? {
              periodos: [...i.abertura.periodos],
              motivos: [...(i.abertura.motivos ?? [])],
              nota: i.abertura.nota ?? "",
            }
          : { periodos: [], motivos: [], nota: "" };
    s.rascunho = {
      ...base,
      novo: base.periodos.length ? null : { dias: [], de: "09:00", ate: "18:00" },
    } satisfies RascunhoAbertura;
  }
}
function abrirEdicao() {
  iniciarEdicao();
  desenhar(true);
}

function guardarEdicao() {
  lerRascunho();
  s.erros = {};
  if (s.passo === "contactos") {
    const r = rc<RascunhoContactos>();
    const resp = [...new Set(r.responsaveis.map(linha).filter(Boolean))];
    if (resp.some((x) => x.length < 3)) s.erros.resp = "Cada nome tem de ter pelo menos 3 letras.";
    const tels: string[] = [];
    for (const t of r.telefones.filter((x) => x.trim())) {
      const v = normalizarTelefone(t);
      if (!v) {
        s.erros.tel = `O número ${t} não parece estar certo. Escreva os 9 algarismos, por exemplo 253 123 456.`;
        break;
      }
      if (!tels.includes(v)) tels.push(v);
    }
    const email = r.email.trim() ? normalizarEmail(r.email) : null;
    if (r.email.trim() && !email)
      s.erros.email = "Este e-mail não parece estar certo. Confirme se tem o @ e o ponto.";
    const site = r.site.trim() ? normalizarSite(r.site) : null;
    if (r.site.trim() && !site)
      s.erros.site = "Este site não parece estar certo. Por exemplo: www.paroquia.pt";
    if (!temErros()) {
      const a = contactosAtuais();
      const igual =
        JSON.stringify(resp) === JSON.stringify(a.responsaveis) &&
        JSON.stringify(tels) === JSON.stringify(a.telefones_publicos) &&
        (email ?? null) === (a.email ?? null) &&
        (site ?? null) === (a.site ?? null);
      s.cont = igual
        ? { ok: true }
        : { ok: false, responsaveis: resp, telefones_publicos: tels, email, site };
    }
  }
  if (s.passo === "morada") {
    const i = ig();
    const r = rc<CamposMorada>();
    const cp = r.codigo_postal.trim();
    if (cp && !/^\d{4}-\d{3}$/.test(cp)) s.erros.cp = "Escreva o código postal assim: 4800-001.";
    else {
      const m: CamposMorada = {
        morada: linha(r.morada),
        codigo_postal: cp,
        localidade: linha(r.localidade),
        freguesia: linha(r.freguesia),
        mapaErrado: r.mapaErrado,
        notaMapa: r.mapaErrado || eNovo(i) ? linha(r.notaMapa) : "",
      };
      const atual = moradaAtual(i);
      const igual =
        !eNovo(i) &&
        m.morada === atual.morada &&
        m.codigo_postal === atual.codigo_postal &&
        m.localidade === atual.localidade &&
        m.freguesia === atual.freguesia &&
        !m.mapaErrado;
      est().morada = igual ? { ok: true } : { ok: false, ...m };
    }
  }
  if (s.passo === "missas") {
    const i = ig();
    const r = rc<RascunhoMissas>();
    if (r.nova && (r.nova.dias.length || r.nova.hora))
      s.erros.pendente =
        "Tem uma missa por acrescentar: carregue em «Acrescentar» ou em «Cancelar».";
    else if (i.horarios.length === 0 && !r.novos.length)
      s.erros.missas = `Acrescente pelo menos uma missa ${doL(i)} ${i.nome}.`;
    else {
      const h: CamposHorarios = {
        removidos: r.removidos,
        mudados: r.mudados,
        novos: r.novos,
        descricao: linha(r.descricao),
      };
      const nada =
        !h.removidos.length && !Object.keys(h.mudados).length && !h.novos.length && !h.descricao;
      est().hor = nada ? { ok: true } : { ok: false, ...h };
    }
  }
  if (s.passo === "abertura") {
    const r = rc<RascunhoAbertura>();
    if (r.novo && r.novo.dias.length)
      s.erros.pendente = "Tem um horário por acrescentar: carregue em «Acrescentar».";
    else if (!r.periodos.length)
      s.erros.pendente =
        "Indique pelo menos um horário de abertura: os dias, a hora a que abre e a hora a que fecha.";
    else
      est().abertura = {
        tipo: "aberta",
        periodos: r.periodos,
        motivos: r.motivos,
        nota: linha(r.nota),
      };
  }
  if (temErros()) return desenhar(false);
  seguinte();
}

// ---------------------------------------------------------------- ações
app.addEventListener("click", (ev) => {
  const b = (ev.target as Element).closest<HTMLButtonElement>("[data-acao]");
  if (!b) return;
  const acao = b.dataset.acao;
  const k = Number(b.dataset.i);
  const id = b.dataset.id ?? "";
  switch (acao) {
    case "voltar":
      return anterior();
    case "retomar":
      retomar = false;
      return desenhar(true);
    case "do-inicio":
      retomar = false;
      apagar();
      s = novoEstado();
      return desenhar(true);
    case "comecar":
      return irPara("contactos");
    case "outra":
      s.escolherOutra = true;
      guardar();
      desenhar(true);
      document.getElementById("procura")?.focus();
      return;
    case "escolher":
      if (s.paroquia !== id)
        Object.assign(s, { cont: null, porLocal: {}, novosLocais: [], semMissa: [] });
      s.paroquia = id;
      s.escolherOutra = false;
      return irPara("contactos");
    case "certo":
      if (s.passo === "contactos") {
        if (s.cont?.ok !== false) s.cont = { ok: true };
      } else {
        const e = est();
        if (s.passo === "morada" && e.morada?.ok !== false) e.morada = { ok: true };
        if (s.passo === "missas" && e.hor?.ok !== false) e.hor = { ok: true };
      }
      return seguinte();
    case "corrigir":
      return abrirEdicao();
    case "cancelar":
      s.editar = false;
      s.rascunho = null;
      s.erros = {};
      return desenhar(true);
    case "guardar":
      return guardarEdicao();
    // contactos
    case "acrescentar-pessoa": {
      lerRascunho();
      const r = rc<RascunhoContactos>();
      r.responsaveis.push("");
      desenhar(false);
      document.getElementById(`resp-${r.responsaveis.length - 1}`)?.focus();
      return;
    }
    case "retirar-pessoa":
      lerRascunho();
      rc<RascunhoContactos>().responsaveis.splice(k, 1);
      return desenhar(false);
    // igrejas e capelas
    case "l-sem-missa":
      s.semMissa.push(id);
      s.erros = {};
      guardar();
      return desenhar(false);
    case "l-desfazer":
      s.semMissa = s.semMissa.filter((x) => x !== id);
      guardar();
      return desenhar(false);
    case "l-retirar-novo":
      s.novosLocais = s.novosLocais.filter((l) => l.id !== id);
      s.porLocal = Object.fromEntries(Object.entries(s.porLocal).filter(([c]) => c !== id));
      guardar();
      return desenhar(false);
    case "l-novo":
      s.novoLocal = { tipo: "capela", nome: "", localidade: "" };
      s.erros = {};
      return desenhar(true);
    case "l-novo-cancelar":
      s.novoLocal = null;
      s.erros = {};
      return desenhar(true);
    case "l-novo-ok": {
      lerRascunho();
      s.erros = {};
      const n = s.novoLocal;
      if (!n) return;
      const nome = linha(n.nome);
      if (!n.tipo) s.erros["tipo-local"] = "Escolha uma das opções.";
      if (nome.length < 3)
        s.erros["nome-local"] = "Escreva o nome, por exemplo «Capela de São Bento».";
      if (s.novosLocais.length >= 9) s.erros["nome-local"] = "Pode acrescentar até 9 de cada vez.";
      if (temErros()) return desenhar(false);
      const usados = new Set(s.novosLocais.map((l) => l.id));
      let numero = 1;
      while (usados.has(`novo-${numero}`)) numero++;
      s.novosLocais.push({
        id: `novo-${numero}`,
        novo: true,
        tipoNovo: n.tipo as TipoLocalNovo,
        tipo: "capela",
        nome,
        localidade: linha(n.localidade) || null,
        morada: null,
        codigo_postal: null,
        freguesia: null,
        geo: null,
        horarios: [],
        abertura: null,
      });
      s.novoLocal = null;
      guardar();
      return desenhar(true);
    }
    case "locais-ok":
      if (!ativos().length) {
        s.erros = { locais: "Indique pelo menos uma igreja ou capela onde há missa." };
        return desenhar(false);
      }
      return seguinte();
    // missas
    case "h-retirar": {
      lerRascunho();
      const r = rc<RascunhoMissas>();
      r.removidos.push(k);
      r.aMudar = null;
      return desenhar(false);
    }
    case "h-desfazer": {
      lerRascunho();
      const r = rc<RascunhoMissas>();
      r.removidos = r.removidos.filter((x) => x !== k);
      return desenhar(false);
    }
    case "h-mudar":
      lerRascunho();
      rc<RascunhoMissas>().aMudar = k;
      desenhar(false);
      document.getElementById("nova-hora-h")?.focus();
      return;
    case "h-mudar-ok": {
      const v = lerHora("nova-hora");
      lerRascunho();
      const r = rc<RascunhoMissas>();
      const original = horaDoTexto(ig().horarios[k]?.chave ?? "");
      if (v && v !== original) r.mudados[k] = v;
      else
        r.mudados = Object.fromEntries(Object.entries(r.mudados).filter(([c]) => c !== String(k)));
      r.aMudar = null;
      return desenhar(false);
    }
    case "h-nova":
      lerRascunho();
      rc<RascunhoMissas>().nova = { dias: [], hora: "", epoca: "" };
      return desenhar(false);
    case "h-nova-cancelar":
      lerRascunho();
      rc<RascunhoMissas>().nova = null;
      s.erros = {};
      return desenhar(false);
    case "h-dia": {
      lerRascunho();
      const n = rc<RascunhoMissas>().nova;
      const d = b.dataset.d as DiaSemana;
      if (n) n.dias = n.dias.includes(d) ? n.dias.filter((x) => x !== d) : [...n.dias, d];
      return desenhar(false);
    }
    case "h-hora": {
      lerRascunho();
      const n = rc<RascunhoMissas>().nova;
      if (n) n.hora = b.dataset.h ?? "";
      return desenhar(false);
    }
    case "h-nova-ok": {
      lerRascunho();
      s.erros = {};
      const r = rc<RascunhoMissas>();
      const n = r.nova;
      if (!n) return;
      if (!n.dias.length) s.erros.dias = "Escolha pelo menos um dia.";
      if (!/^\d{2}:\d{2}$/.test(n.hora)) s.erros.hora = "Escolha a hora.";
      if (r.novos.length >= 30) s.erros.hora = "Pode acrescentar até 30 missas de cada vez.";
      if (temErros()) return desenhar(false);
      r.novos.push({ dias: ordenarDias(n.dias), hora: n.hora, epoca: n.epoca || null });
      r.nova = null;
      return desenhar(false);
    }
    case "h-retirar-nova":
      lerRascunho();
      rc<RascunhoMissas>().novos.splice(k, 1);
      return desenhar(false);
    // abertura
    case "aberta-sim":
      return abrirEdicao();
    case "aberta-igual":
      est().abertura = { tipo: "igual" };
      return seguinte();
    case "aberta-nao":
      est().abertura = { tipo: "missas" };
      return seguinte();
    case "aberta-nao-sei":
      est().abertura = null;
      return seguinte();
    case "a-dia": {
      lerRascunho();
      const n = rc<RascunhoAbertura>().novo;
      const d = b.dataset.d as DiaSemana;
      if (n) n.dias = n.dias.includes(d) ? n.dias.filter((x) => x !== d) : [...n.dias, d];
      return desenhar(false);
    }
    case "a-todos": {
      lerRascunho();
      const n = rc<RascunhoAbertura>().novo;
      if (n) n.dias = n.dias.length === 7 ? [] : [...SEMANA];
      return desenhar(false);
    }
    case "a-novo": {
      lerRascunho();
      const r = rc<RascunhoAbertura>();
      r.novo = { dias: [...(r.periodos.at(-1)?.dias ?? [])], de: "", ate: "" };
      return desenhar(false);
    }
    case "a-novo-cancelar":
      lerRascunho();
      rc<RascunhoAbertura>().novo = null;
      s.erros = {};
      return desenhar(false);
    case "a-novo-ok": {
      lerRascunho();
      s.erros = {};
      const r = rc<RascunhoAbertura>();
      const n = r.novo;
      if (!n) return;
      if (!n.dias.length) s.erros.dias = "Escolha pelo menos um dia.";
      if (!n.de || !n.ate) s.erros.horas = "Escolha a hora a que abre e a hora a que fecha.";
      else if (n.ate <= n.de)
        s.erros.horas = "A hora a que fecha tem de ser depois da hora a que abre.";
      if (r.periodos.length >= 14) s.erros.horas = "Pode indicar até 14 horários de abertura.";
      if (temErros()) return desenhar(false);
      r.periodos.push({ dias: ordenarDias(n.dias), de: n.de, ate: n.ate });
      r.novo = null;
      return desenhar(false);
    }
    case "a-retirar": {
      lerRascunho();
      const r = rc<RascunhoAbertura>();
      r.periodos.splice(k, 1);
      if (!r.periodos.length) r.novo = { dias: [], de: "09:00", ate: "18:00" };
      return desenhar(false);
    }
    // quem preenche
    case "sobre-ok": {
      const p = s.pessoa;
      const nome = linha(val("nome"));
      const tel = normalizarTelefone(val("telefone"));
      const lig = escolhido("ligacao") as LigacaoPessoa | "";
      Object.assign(p, { nome, telefone: tel ?? val("telefone"), ligacao: lig });
      s.erros = {};
      if (nome.length < 3) s.erros.nome = "Escreva o seu nome, por favor.";
      if (!tel) s.erros.telefone = "Escreva os 9 algarismos do telefone, por exemplo 912 345 678.";
      if (!lig) s.erros.ligacao = "Escolha uma das opções.";
      guardar();
      if (temErros()) return desenhar(false);
      return seguinte();
    }
    case "rever":
      s.mensagem = val("mensagem");
      s.voltarResumo = true;
      Object.assign(s, {
        passo: b.dataset.passo as Passo,
        local: b.dataset.local ?? null,
        editar: false,
        rascunho: null,
        erros: {},
        novoLocal: null,
      });
      guardar();
      if (s.passo === "contactos" || s.passo === "missas" || s.passo === "morada")
        return abrirEdicao();
      return desenhar(true);
    case "enviar":
      return void enviar(b);
  }
});

desenhar(false);
