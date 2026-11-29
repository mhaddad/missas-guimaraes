/**
 * Atualização guiada (ADR-006): a página pública `/atualizar/` (link geral e link de uma
 * paróquia, com o Turnstile e o envio simulados) e, no painel, o cartão do que a paróquia enviou
 * e o do link (API simulada). A verificação do envio é testada no Worker.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { SESSOES } from "./sessoes.ts";

const TURNSTILE_FALSO = `window.turnstile = {
  render(alvo, opcoes) { alvo.textContent = "verificação simulada"; setTimeout(() => opcoes.callback("token-falso"), 10); return "w1"; },
  reset() {},
};`;

async function prepararEnvio(page: Page, estado = 201): Promise<unknown[]> {
  const corpos: unknown[] = [];
  await page.route("https://challenges.cloudflare.com/**", (rota) =>
    rota.fulfill({ contentType: "text/javascript", body: TURNSTILE_FALSO }),
  );
  await page.route("**/atualizar/envio", async (rota) => {
    corpos.push(rota.request().postDataJSON());
    await rota.fulfill({
      status: estado,
      contentType: "application/json",
      body: JSON.stringify(estado === 201 ? { ok: true, id: "e_000000000001" } : { erro: "x" }),
    });
  });
  return corpos;
}

/** Acessibilidade, sem a animação de entrada do balão (a meio, o texto ainda está transparente). */
async function axe(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  return violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

const botao = (page: Page, nome: string | RegExp) =>
  page.getByRole("button", { name: nome, exact: typeof nome === "string" });

test("link geral: escolher a paróquia, corrigir, acrescentar uma capela e enviar", async ({
  page,
}) => {
  const corpos = await prepararEnvio(page);
  await page.goto("/atualizar/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Qual é a sua paróquia?");
  expect(await axe(page)).toEqual([]);
  await page.getByLabel(/Escreva parte do nome/).fill("nesp");
  await page.getByRole("button", { name: /Nespereira/ }).click();

  // Contactos
  await botao(page, "Não, quero corrigir").click();
  await page.getByLabel("E-mail da paróquia").fill("Paroquia@Exemplo.pt");
  await botao(page, "Guardar e continuar").click();

  // Igrejas e capelas: acrescentar uma capela
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Onde há missa");
  await botao(page, "Sim, acrescentar outra").click();
  await page.getByLabel("Nome").fill("Capela de São Bento");
  await page.getByLabel(/Localidade/).fill("Monte");
  await botao(page, "Acrescentar").click();
  await expect(page.getByText("Capela de São Bento")).toBeVisible();
  await botao(page, "Não, são só estas").click();

  // Igreja: morada certa, mudar uma hora e acrescentar uma missa
  await expect(page.locator(".progresso")).toContainText("Passo 3 de 10");
  await botao(page, "Sim, está certo").click();
  await botao(page, "Não, quero corrigir").click();
  await botao(page, "Mudar a hora").first().click();
  await page.locator("#nova-hora-h").selectOption("19");
  await botao(page, "Confirmar a hora").click();
  await botao(page, "Acrescentar outra missa").click();
  await botao(page, "Sex").click();
  await botao(page, "19h00").click();
  await botao(page, "Acrescentar").click();
  expect(await axe(page)).toEqual([]);
  await botao(page, "Guardar e continuar").click();

  // Igreja: aberta de manhã, para oração
  await botao(page, "Sim, está aberta noutras alturas").click();
  await botao(page, "Todos os dias").click();
  await page.locator("#fecha-h").selectOption("12");
  await botao(page, "Acrescentar").click();
  await page.getByLabel("Oração pessoal").check();
  await botao(page, "Guardar e continuar").click();

  // Capela: morada, uma missa e só abre para as missas
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Onde fica a Capela de São Bento?",
  );
  await page.getByLabel(/^Morada/).fill("Rua do Monte, 12");
  await page.getByLabel(/Como a encontramos/).fill("Ao lado do cruzeiro");
  await botao(page, "Guardar e continuar").click();
  await botao(page, "Indicar os horários").click();
  await botao(page, "Dom").click();
  await botao(page, "9h00").click();
  await botao(page, "Acrescentar").click();
  await botao(page, "Guardar e continuar").click();
  await botao(page, "Não, só abre para as missas").click();

  // Quem preenche
  await botao(page, "Continuar").click();
  await expect(page.getByText("Escreva o seu nome, por favor.")).toBeVisible();
  await page.getByLabel("O seu nome").fill("Maria Fernandes");
  await page.getByLabel("O seu telefone ou telemóvel").fill("912345678");
  await page.getByLabel(/cartório/).check();
  await botao(page, "Continuar").click();

  // Resumo e envio
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Confirme o que vai enviar");
  await expect(page.getByText("verificação simulada")).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await botao(page, "Enviar").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Muito obrigado, Maria!");

  expect(corpos).toEqual([
    {
      codigo: null,
      entidade: "nespereira",
      token: "token-falso",
      pessoa: { nome: "Maria Fernandes", telefone: "912 345 678", ligacao: "cartorio" },
      dados: {
        contactos: {
          responsaveis: ["Francisco Xavier Gomes de Oliveira"],
          telefones_publicos: ["253 565 949"],
          email: "paroquia@exemplo.pt",
          site: null,
        },
        mensagem: null,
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
                  chave: '{"dias":["qua"],"hora":"18:00","tipo":"missa"}',
                  texto: "Quartas-feiras às 18:00",
                  hora: "19:00",
                },
              ],
              novos: [{ dias: ["sex"], hora: "19:00", epoca: null }],
              descricao: null,
            },
            abertura: {
              periodos: [
                {
                  dias: ["seg", "ter", "qua", "qui", "sex", "sab", "dom"],
                  de: "09:00",
                  ate: "12:00",
                },
              ],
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
            abertura: { periodos: [], motivos: [], nota: null },
          },
        ],
      },
    },
  ]);
});

test("link da paróquia: já vem escolhida e envia só a confirmação, com o código", async ({
  page,
}) => {
  const corpos = await prepararEnvio(page);
  await page.goto("/atualizar/abcdefghijkmnpqr/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Vamos rever os dados da Paróquia de Santa Eulália de Nespereira",
  );
  await expect(botao(page, /Escolher outra/)).toHaveCount(0);
  await botao(page, "Começar").click();

  // Sair a meio e voltar: retoma onde parou.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Quer continuar onde parou?");
  await botao(page, /Continuar onde parei/).click();

  await botao(page, "Sim, está certo").click();
  await botao(page, "Não, é só esta").click();
  await botao(page, "Sim, está certo").click();
  await botao(page, "Sim, estão certos").click();
  await botao(page, "Não sei").click();
  await page.getByLabel("O seu nome").fill("João Silva");
  await page.getByLabel("O seu telefone ou telemóvel").fill("253 123 456");
  await page.getByLabel("Sou o pároco").check();
  await botao(page, "Continuar").click();
  await expect(page.getByText("verificação simulada")).toBeVisible();
  await botao(page, "Enviar: está tudo certo").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Muito obrigado, João!");

  expect(corpos).toHaveLength(1);
  expect(corpos[0]).toMatchObject({
    codigo: "abcdefghijkmnpqr",
    entidade: null,
    dados: {
      contactos: null,
      locais: [
        { id: "nespereira", sem_missa: false, morada: null, horarios: null, abertura: null },
      ],
    },
  });
});

test("um link que não existe diz que já não funciona", async ({ page }) => {
  const resposta = await page.goto("/atualizar/zzzzzzzzzzzzzzzz/");
  expect(resposta?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Este link já não funciona");
  await expect(page.getByRole("link", { name: "Escolher a minha paróquia" })).toHaveAttribute(
    "href",
    "/atualizar/",
  );
  expect(resposta?.headers()["x-robots-tag"]).toContain("noindex");
});

test("um erro do envio mostra o motivo e guarda o que foi escrito", async ({ page }) => {
  await prepararEnvio(page, 429);
  await page.goto("/atualizar/abcdefghijkmnpqr/");
  await botao(page, "Começar").click();
  await botao(page, "Sim, está certo").click();
  await botao(page, "Não, é só esta").click();
  await botao(page, "Sim, está certo").click();
  await botao(page, "Sim, estão certos").click();
  await botao(page, "Não sei").click();
  await page.getByLabel("O seu nome").fill("Maria Fernandes");
  await page.getByLabel("O seu telefone ou telemóvel").fill("912345678");
  await page.getByLabel("Outra pessoa da paróquia").check();
  await botao(page, "Continuar").click();
  await expect(page.getByText("verificação simulada")).toBeVisible();
  await botao(page, "Enviar: está tudo certo").click();
  await expect(page.getByText("Muitos envios seguidos.")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Confirme o que vai enviar");
});

test("a página da paróquia mostra quando a igreja está aberta fora das missas", async ({
  page,
}) => {
  await page.goto("/paroquia/polvoreira/");
  const secao = page.locator("section", { hasText: "Aberta fora das missas" }).first();
  await expect(secao).toContainText("09:00");
  await expect(secao).toContainText("Para: visitas, oração pessoal");
  await expect(secao).toContainText("A chave está na casa ao lado.");
  await page.goto("/en/paroquia/polvoreira/");
  await expect(
    page.locator("section", { hasText: "Open outside Mass times" }).first(),
  ).toContainText("(in Portuguese)");
});

// ── Painel ─────────────────────────────────────────────────────────────────────────────────────

const local = {
  id: "nespereira",
  tipo: "igreja",
  entidade: "nespereira",
  concelho: "Guimarães",
  nome: "Igreja de Santa Eulália",
  localidade: "Nespereira",
  geo: { lat: 41.4, lon: -8.3 },
  publicar: true,
  dias_santos: "horario_domingo",
  horarios: [
    { tipo: "missa", dias: ["qua"], hora: "18:00" },
    { tipo: "missa", dias: ["dom"], hora: "11:15" },
  ],
  excecoes: [],
  confirmado_em: null,
  revisao: { pendente: false, motivos: [] },
};
const entidade = {
  id: "nespereira",
  nome: "Paróquia de Nespereira",
  tipo: "paroquia",
  locais: ["nespereira"],
  responsaveis: ["Pe. António"],
  telefones_publicos: ["253 565 949"],
  email: null,
  site: null,
};
const envio = {
  id: "e_000000000001",
  entidade: { id: "nespereira", nome: "Paróquia de Nespereira" },
  pela_ligacao: true,
  estado: "pendente",
  criado_em: "2026-11-29T10:00:00Z",
  tratado_em: null,
  tratado_por: null,
  pessoa: { nome: "Maria Fernandes", telefone: "912 345 678", ligacao: "cartorio" },
  dados: {
    contactos: {
      responsaveis: ["Pe. António"],
      telefones_publicos: ["253 565 949"],
      email: "paroquia@exemplo.pt",
      site: null,
    },
    mensagem: "Obrigado pelo trabalho!",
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
              chave: '{"dias":["qua"],"hora":"18:00","tipo":"missa"}',
              texto: "Quartas-feiras às 18:00",
              hora: "19:00",
            },
          ],
          novos: [{ dias: ["sex"], hora: "19:00", epoca: null }],
          descricao: null,
        },
        abertura: null,
      },
      {
        id: "novo-1",
        novo: { tipo: "capela", nome: "Capela de São Bento", localidade: "Monte" },
        sem_missa: false,
        morada: null,
        horarios: {
          retirar: [],
          mudar: [],
          novos: [{ dias: ["dom"], hora: "09:00", epoca: null }],
          descricao: null,
        },
        abertura: null,
      },
    ],
  },
};

async function simularPainel(page: Page) {
  const pedidos: { metodo: string; url: string; corpo: unknown }[] = [];
  await page.context().addCookies([
    {
      name: "__Host-sessao",
      value: SESSOES.admin,
      domain: "localhost",
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  await page.route("**/api/**", async (rota) => {
    const pedido = rota.request();
    const url = new URL(pedido.url());
    pedidos.push({ metodo: pedido.method(), url: url.pathname, corpo: pedido.postDataJSON() });
    const responder = (corpo: unknown, status = 200) =>
      rota.fulfill({ status, contentType: "application/json", body: JSON.stringify(corpo) });
    if (url.pathname === "/api/relatos") return responder([]);
    if (url.pathname === "/api/envios") return responder([envio]);
    if (url.pathname.startsWith("/api/envios/")) return responder({ ...envio, estado: "tratado" });
    if (url.pathname.endsWith("/ligacao"))
      return responder({
        ligacao: { codigo: "abcdefghijkmnpqr", criado_em: "2026-11-28T09:00:00Z" },
      });
    if (url.pathname === "/api/gravacoes")
      return responder({ ok: true, estado: "GRAVADO", gravacao: 3, alertas: [] });
    if (url.pathname === "/api/entidades/nespereira")
      return responder({ entidade, versao: 4, locais: [{ local, versao: 7 }] });
    return responder({ erro: "rota" }, 404);
  });
  return pedidos;
}

test("painel: o administrador vê o que a paróquia enviou e aplica cada parte", async ({ page }) => {
  const pedidos = await simularPainel(page);
  await page.goto("/admin/paroquia/nespereira/");
  const cartao = page.locator("#envio-e_000000000001");
  await expect(cartao).toContainText("Atualização enviada pela paróquia");
  await expect(cartao).toContainText("Pelo link da paróquia");
  await expect(cartao).toContainText("Maria Fernandes (cartório ou secretaria paroquial)");
  await expect(cartao).toContainText("✉️ E-mail: — → paroquia@exemplo.pt");
  await expect(cartao).toContainText("Muda de hora: Quartas-feiras às 18:00 → 19:00");
  await expect(cartao).toContainText("Nova: Capela de São Bento");
  await expect(cartao).toContainText("Obrigado pelo trabalho!");
  expect(await axe(page)).toEqual([]);

  // Contactos: o modal abre já com o que a paróquia enviou.
  await cartao.getByRole("button", { name: "Rever e aplicar os contactos" }).click();
  const modal = page.getByRole("dialog", { name: "Contactos no site" });
  await expect(modal.getByLabel("E-mail")).toHaveValue("paroquia@exemplo.pt");
  await modal.getByRole("button", { name: "Cancelar" }).click();

  // Horários: mostra o resumo e grava a alteração com as horas novas.
  await cartao.getByRole("button", { name: "Rever e aplicar os horários" }).click();
  await page.getByRole("button", { name: "Aplicar e gravar" }).click();
  await expect.poll(() => pedidos.filter((p) => p.url === "/api/gravacoes").length).toBe(1);
  const gravacao = pedidos.find((p) => p.url === "/api/gravacoes")?.corpo as {
    tipo: string;
    locais: Record<string, { versao: number; dados: { horarios: unknown[] } }>;
  };
  expect(gravacao.tipo).toBe("alteracao");
  expect(gravacao.locais.nespereira?.versao).toBe(7);
  expect(gravacao.locais.nespereira?.dados.horarios).toEqual([
    { tipo: "missa", dias: ["qua"], hora: "19:00" },
    { tipo: "missa", dias: ["dom"], hora: "11:15" },
    { tipo: "missa", dias: ["sex"], hora: "19:00" },
  ]);

  // Capela nova: o modal vem preenchido, com as missas indicadas; falta o ponto no mapa.
  await cartao.getByRole("button", { name: "Acrescentar ao painel" }).click();
  const novo = page.getByRole("dialog", { name: "Acrescentar igreja ou capela" });
  await expect(novo.getByLabel("Nome")).toHaveValue("Capela de São Bento");
  await expect(novo).toContainText("Domingos às 09:00");
  await expect(novo.getByRole("button", { name: "Acrescentar" })).toBeDisabled();
  await novo.getByLabel("Coordenadas no mapa").fill("41.41, -8.32");
  await novo.getByRole("button", { name: "Acrescentar" }).click();
  await expect.poll(() => pedidos.filter((p) => p.url === "/api/gravacoes").length).toBe(2);
  const novoLocal = pedidos.filter((p) => p.url === "/api/gravacoes")[1]?.corpo as {
    tipo: string;
    versaoEntidade: number;
    local: { id: string; nome: string; horarios: unknown[]; geo: unknown };
  };
  expect(novoLocal).toMatchObject({
    tipo: "novo-local",
    versaoEntidade: 4,
    local: {
      id: "nespereira-capela-de-sao-bento",
      nome: "Capela de São Bento",
      geo: { lat: 41.41, lon: -8.32 },
      horarios: [{ tipo: "missa", dias: ["dom"], hora: "09:00" }],
    },
  });

  // Marcar como tratada.
  await page
    .locator("#envio-e_000000000001")
    .getByRole("button", { name: "Marcar como tratada" })
    .click();
  await expect
    .poll(() => pedidos.find((p) => p.metodo === "PATCH")?.corpo)
    .toEqual({ estado: "tratado" });
});

test("painel: link de atualização da paróquia e acrescentar uma igreja", async ({ page }) => {
  await simularPainel(page);
  await page.goto("/admin/paroquia/nespereira/");
  const link = page.locator("section", { hasText: "Link de atualização" });
  await expect(link.getByLabel("Link de atualização")).toHaveValue(
    /\/atualizar\/abcdefghijkmnpqr\/$/,
  );
  const whatsapp = link.getByRole("link", { name: /Enviar pelo WhatsApp/ });
  await expect(whatsapp).toHaveAttribute(
    "href",
    /^https:\/\/wa\.me\/\?text=.*atualizar%2Fabcdefghijkmnpqr/,
  );
  await expect(link.getByRole("button", { name: "Gerar outro link" })).toBeVisible();

  await page.getByRole("button", { name: "Acrescentar igreja ou capela" }).click();
  const novo = page.getByRole("dialog", { name: "Acrescentar igreja ou capela" });
  await expect(novo).toContainText("Indique o nome");
  expect(await axe(page)).toEqual([]);
});

test("painel: editar quando a igreja está aberta fora das missas", async ({ page }) => {
  const pedidos = await simularPainel(page);
  await page.goto("/admin/paroquia/nespereira/");
  await page
    .getByRole("button", {
      name: "Editar quando está aberta fora das missas: Igreja de Santa Eulália",
    })
    .click();
  const modal = page.getByRole("dialog", { name: /Aberta fora das missas/ });
  await modal.getByText("Sim, em certos períodos").click();
  await modal.getByText("Seg", { exact: true }).click();
  await modal.getByLabel("Abre às").fill("09:00");
  await modal.getByLabel("Fecha às").fill("12:00");
  await expect(modal).toContainText("🚪 Horário de abertura indicado");
  await modal.getByRole("button", { name: "Gravar" }).click();
  await expect.poll(() => pedidos.filter((p) => p.url === "/api/gravacoes").length).toBe(1);
  const corpo = pedidos.find((p) => p.url === "/api/gravacoes")?.corpo as {
    locais: Record<string, { dados: { abertura: unknown } }>;
  };
  expect(corpo.locais.nespereira?.dados.abertura).toEqual({
    periodos: [{ dias: ["seg"], de: "09:00", ate: "12:00" }],
  });
});

test("visão geral: diz se há atualizações das paróquias por rever", async ({ page }) => {
  await page.context().addCookies([
    {
      name: "__Host-sessao",
      value: SESSOES.admin,
      domain: "localhost",
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  await page.goto("/admin/");
  await expect(page.getByText("Nenhuma atualização das paróquias por rever.")).toBeVisible();
  await page.getByRole("link", { name: "Ver as anteriores" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Atualizações das paróquias");
  await expect(page.locator("#lista-envios")).toContainText(
    "Nenhuma paróquia enviou atualizações ainda.",
  );
});
