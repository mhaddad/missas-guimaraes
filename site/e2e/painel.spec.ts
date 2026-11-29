/**
 * Painel com a API simulada (as páginas são geradas no servidor com a base local dos e2e):
 * visão geral, lista das paróquias, página de uma paróquia e Acessos. A segurança da API é
 * testada no Worker; aqui confirma-se o que cada perfil vê e abre, e a acessibilidade.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { SESSOES } from "./sessoes.ts";

/** Sessão de teste (criada na base local por `scripts/semear-e2e.ts`). */
async function entrarComo(page: Page, perfil: "admin" | "entidade") {
  await page.context().addCookies([
    {
      name: "__Host-sessao",
      value: SESSOES[perfil],
      domain: "localhost",
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
}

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
    { tipo: "missa", dias: ["dom"], hora: "11:15", nota: "Com coro" },
    { tipo: "missa", dias: ["sab"], hora: "17:00", semanas_do_mes: [2, 4] },
  ],
  excecoes: [{ data: "2099-12-24", acao: "adicionar", hora: "23:30", nota: "Vigília" }],
  confirmado_em: null,
  revisao: { pendente: false, motivos: [] },
};

const entidades = [
  { id: "nespereira", nome: "Paróquia de Nespereira", tipo: "paroquia", locais: ["nespereira"] },
  { id: "polvoreira", nome: "Paróquia de Polvoreira", tipo: "paroquia", locais: ["polvoreira"] },
];

async function simular(page: Page, perfil: "admin" | "entidade", contactos: unknown[] = []) {
  const pedidos: { metodo: string; url: string; corpo: unknown }[] = [];
  await entrarComo(page, perfil);
  await page.route("**/api/**", async (rota) => {
    const pedido = rota.request();
    const url = new URL(pedido.url());
    pedidos.push({ metodo: pedido.method(), url: url.pathname, corpo: pedido.postDataJSON() });
    const responder = (corpo: unknown, status = 200) =>
      rota.fulfill({ status, contentType: "application/json", body: JSON.stringify(corpo) });
    if (url.pathname === "/api/eu")
      return responder({
        id: "c_aaaaaaaa",
        nome: perfil === "admin" ? "Ana Admin" : "Secretaria",
        email: "x@exemplo.pt",
        funcao: "equipa",
        perfil,
        entidades: perfil === "admin" ? [] : [{ id: "nespereira", nome: "Paróquia de Nespereira" }],
      });
    if (url.pathname === "/api/entidades")
      return responder(perfil === "admin" ? entidades : entidades.slice(0, 1));
    if (url.pathname.endsWith("/historico"))
      return responder([
        {
          id: 2,
          data: "2026-11-20T10:00:00Z",
          acao: "alteracao",
          resumo: [
            { local: "nespereira", linhas: ["✏️ Missa: domingos às 10:30 → Domingos às 11:15"] },
          ],
          restaura: null,
          contacto: { ref: "c_bbbbbbbb", funcao: "secretaria" },
        },
        {
          id: 1,
          data: "2026-11-01T10:00:00Z",
          acao: "importacao",
          resumo: [],
          restaura: null,
          contacto: null,
        },
      ]);
    if (url.pathname.includes("/gravacoes/"))
      return responder({
        gravacao: 1,
        entidade: entidades[0],
        locais: [
          { local: { ...local, horarios: [{ tipo: "missa", dias: ["dom"], hora: "10:30" }] } },
        ],
      });
    if (url.pathname === "/api/gravacoes" && pedido.method() === "POST")
      return responder({ ok: true, estado: "GRAVADO", gravacao: 3, alertas: [] });
    if (url.pathname.startsWith("/api/entidades/"))
      return responder({
        entidade: entidades[0],
        versao: 1,
        locais: [{ local, versao: 1 }],
      });
    if (url.pathname === "/api/acessos" && pedido.method() === "GET") return responder(contactos);
    if (url.pathname === "/api/acessos" && pedido.method() === "POST")
      return responder({ erro: "email_em_uso" }, 409);
    return responder({ erro: "rota" }, 404);
  });
  return pedidos;
}

const axe = async (page: Page) =>
  (
    await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()
  ).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);

test("contacto de uma paróquia vai direto para a sua e só vê essa", async ({ page }) => {
  await simular(page, "entidade");
  await page.goto("/admin/");
  await expect(page).toHaveURL(/\/admin\/paroquia\/nespereira\/$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Paróquia de Nespereira" }),
  ).toBeVisible();
  const seccoes = page.getByRole("navigation", { name: "Secções do painel" });
  await expect(seccoes.getByRole("link")).toHaveText(["A minha paróquia"]);
  await expect(
    page.getByRole("link", { name: "Ver o site (abre noutro separador)" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Sair (Secretaria)" })).toBeVisible();
  await expect(page.getByText("Domingos às 11:15")).toBeVisible();
  await expect(page.getByText("2.º e 4.º sábados do mês às 17:00")).toBeVisible();
  await expect(page.getByText("Com coro")).toBeVisible();
  await expect(page.getByText("Horário de domingo.")).toBeVisible();
  expect(await axe(page)).toEqual([]);

  // Outras paróquias, a lista e os acessos: volta à sua.
  for (const caminho of ["/admin/paroquia/polvoreira/", "/admin/paroquias/", "/admin/acessos/"]) {
    await page.goto(caminho);
    await expect(page).toHaveURL(/\/admin\/paroquia\/nespereira\/$/);
  }
});

test("os botões e as opções mostram a mão ao passar o rato", async ({ page }) => {
  await simular(page, "entidade");
  await page.goto("/admin/paroquia/nespereira/");
  const novo = page.getByRole("button", { name: "Novo horário" }).first();
  await expect(novo).toHaveCSS("cursor", "pointer");
  await expect(page.getByRole("button", { name: "Adicionar exceção" }).first()).toHaveCSS(
    "cursor",
    "pointer",
  );
  await novo.click();
  const dialogo = page.getByRole("dialog", { name: "Novo horário" });
  await expect(dialogo.getByText("Sex", { exact: true })).toHaveCSS("cursor", "pointer");
  await dialogo.getByRole("button", { name: "Fechar" }).click();
  await expect(dialogo).toBeHidden();
});

test("visão geral do administrador: indicadores, mais antigas e ligação para a lista", async ({
  page,
}) => {
  await simular(page, "admin");
  await page.goto("/admin/");
  await expect(page.getByRole("heading", { level: 1, name: "Visão geral" })).toBeVisible();
  const seccoes = page.getByRole("navigation", { name: "Secções do painel" });
  await expect(seccoes.getByRole("link")).toHaveText([
    "Visão geral",
    "Paróquias",
    "Relatos",
    "Acessos",
  ]);
  // O administrador tem *Ver o site* na visão geral, ao lado de *Ver todas as paróquias*.
  await expect(page.getByRole("link", { name: "Ver o site (abre noutro separador)" })).toHaveCount(
    1,
  );
  await expect(
    page.getByRole("main").getByRole("link", { name: "Ver o site (abre noutro separador)" }),
  ).toHaveAttribute("href", "/");
  await expect(page.getByRole("button", { name: "Sair (Ana Admin)" })).toBeVisible();
  await expect(page.getByText("Paróquias no site")).toBeVisible();
  const antigas = page.getByRole("region", { name: "Há mais tempo sem atualização" });
  await expect(antigas.getByRole("link")).not.toHaveCount(0);
  await expect(page.getByRole("region", { name: "Últimas atualizações" })).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await page.getByRole("link", { name: /Nunca confirmada/ }).click();
  await expect(page).toHaveURL(/\/admin\/paroquias\/\?estado=nunca$/);
});

test("visão geral: cada estado da confirmação numa só linha, sem passar do cartão", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "computador", "o próprio teste escolhe as larguras");
  await simular(page, "admin");
  for (const largura of [375, 640, 1024, 1280, 1920]) {
    await page.setViewportSize({ width: largura, height: 900 });
    await page.goto("/admin/");
    const cartao = page.getByRole("region", { name: "Confirmação dos horários" });
    await expect(cartao.getByRole("link")).toHaveCount(4);
    const medidas = (await cartao.evaluate(`(() => {
      const cartao = document.getElementById("titulo-confirmacoes").closest("section");
      const limite = cartao.getBoundingClientRect().right + 0.5;
      return [...cartao.querySelectorAll("ul a")]
        .map((a) => {
          const texto = a.querySelector(".flex-1");
          const linha = parseFloat(getComputedStyle(texto).lineHeight);
          return {
            texto: texto.textContent,
            linhas: Math.round(texto.getBoundingClientRect().height / linha),
            passa: a.getBoundingClientRect().right > limite,
          };
        });
    })()`)) as { texto: string; linhas: number; passa: boolean }[];
    for (const m of medidas)
      expect(m, `largura ${largura}`).toMatchObject({ linhas: 1, passa: false });
  }
});

test("lista das paróquias: pesquisa, concelho, estado, ordem e abrir uma", async ({ page }) => {
  const pedidos = await simular(page, "admin");
  await page.goto("/admin/paroquias/");
  await expect(page.locator("html[data-pronto]")).toHaveCount(1);
  const visiveis = page.locator("#lista > li:visible");
  await expect(visiveis).toHaveCount(5);
  expect(await axe(page)).toEqual([]);
  await page.getByLabel("Pesquisar paróquias").fill("POLVO");
  await expect(visiveis).toHaveCount(1);
  await expect(page).toHaveURL(/\?q=POLVO$/);
  await expect(page.locator("#contagem")).toHaveText("1 de 5 paróquias");
  await page.getByLabel("Pesquisar paróquias").fill("");
  await page.getByRole("button", { name: "Vizela", exact: true }).click();
  await expect(visiveis).toHaveCount(1);
  await page.getByLabel("Estado").selectOption("confirmada");
  await expect(visiveis).toHaveCount(0);
  await expect(page.getByText("Nenhuma paróquia corresponde aos filtros.")).toBeVisible();
  await page.getByRole("button", { name: "Limpar filtros" }).click();
  await expect(visiveis).toHaveCount(5);
  await page.getByLabel("Ordenar").selectOption("antigas");
  await expect(page).toHaveURL(/ordem=antigas/);
  await page.getByRole("link", { name: "Paróquia de São Pedro de Polvoreira" }).click();
  await expect(page).toHaveURL(/\/admin\/paroquia\/polvoreira\/$/);
  await expect(page.getByRole("navigation", { name: "Caminho" })).toContainText("Paróquias");
  await expect.poll(() => pedidos.some((p) => p.url === "/api/entidades/polvoreira")).toBe(true);
});

test("paróquia inexistente: página própria com 404", async ({ page }) => {
  await simular(page, "admin");
  const resposta = await page.goto("/admin/paroquia/nao-existe/");
  expect(resposta?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Paróquia não encontrada" })).toBeVisible();
});

test("endereço antigo /admin/?entidade=<id> leva à página da paróquia", async ({ page }) => {
  await simular(page, "admin");
  await page.goto("/admin/?entidade=polvoreira");
  await expect(page).toHaveURL(/\/admin\/paroquia\/polvoreira\/$/);
});

test("Está tudo certo (P1): mostra os horários, envia a confirmação e acompanha o estado", async ({
  page,
}) => {
  const pedidos = await simular(page, "entidade");
  await page.goto("/admin/");
  await page.getByRole("button", { name: "Está tudo certo" }).click();
  const dialogo = page.getByRole("dialog", { name: "Está tudo certo?" });
  await expect(dialogo.getByText("Igreja de Santa Eulália")).toBeVisible();
  const resultado = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(resultado.violations.map((v) => v.id)).toEqual([]);
  await dialogo.getByRole("button", { name: "Confirmo que estes horários estão corretos" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Gravado. Já está no site." }),
  ).toBeVisible({
    timeout: 15_000,
  });
  const post = pedidos.find((p) => p.metodo === "POST" && p.url === "/api/gravacoes");
  expect(post?.corpo).toMatchObject({
    tipo: "confirmacao",
    entidade: "nespereira",
    base: { nespereira: 1 },
    resumo: [
      { local: "nespereira", linhas: [expect.stringMatching(/^✅ Horários confirmados em/)] },
    ],
  });
});

test("Alertas pedidos pelo servidor: diálogo do painel, sem o confirm do navegador", async ({
  page,
}) => {
  const pedidos = await simular(page, "entidade");
  // O servidor encontra um alerta que o painel não viu: pede a confirmação reforçada (428).
  await page.route("**/api/gravacoes", async (rota) => {
    const corpo = rota.request().postDataJSON() as { confirmar_alertas?: boolean };
    pedidos.push({ metodo: "POST", url: "/api/gravacoes", corpo });
    await rota.fulfill({
      status: corpo.confirmar_alertas ? 200 : 428,
      contentType: "application/json",
      body: JSON.stringify(
        corpo.confirmar_alertas
          ? { ok: true, estado: "GRAVADO", gravacao: 3, alertas: [] }
          : { erro: "confirmar_alertas", alertas: ["hora fora do habitual (23:30)"] },
      ),
    });
  });
  let confirmNativo = false;
  page.on("dialog", (d) => {
    confirmNativo = true;
    void d.dismiss();
  });
  const posts = () => pedidos.filter((p) => p.metodo === "POST" && p.url === "/api/gravacoes");

  await page.goto("/admin/");
  // Primeiro desiste: nada é reenviado.
  await page.getByRole("button", { name: "Está tudo certo" }).click();
  await page
    .getByRole("dialog", { name: "Está tudo certo?" })
    .getByRole("button", { name: "Confirmo que estes horários estão corretos" })
    .click();
  const alerta = page.getByRole("dialog", { name: "Tem a certeza?" });
  await expect(alerta.getByText("hora fora do habitual (23:30)")).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await alerta.getByRole("button", { name: "Cancelar" }).click();
  await expect(alerta).toBeHidden();
  expect(posts()).toHaveLength(1);

  // Depois confirma: reenvia com `confirmar_alertas`.
  await page.getByRole("button", { name: "Está tudo certo" }).click();
  await page
    .getByRole("dialog", { name: "Está tudo certo?" })
    .getByRole("button", { name: "Confirmo que estes horários estão corretos" })
    .click();
  await alerta.getByRole("button", { name: "Tenho a certeza, gravar" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Gravado. Já está no site." }),
  ).toBeVisible();
  expect(
    posts().map((p) => (p.corpo as { confirmar_alertas?: boolean }).confirmar_alertas),
  ).toEqual([undefined, undefined, true]);
  expect(confirmNativo).toBe(false);
});

test("Esconder do site: só o administrador, com confirmação e gravado no histórico", async ({
  page,
}) => {
  await simular(page, "admin");
  await page.goto("/admin/paroquia/nespereira/");
  const botao = page.getByRole("button", { name: /^Esconder do site: / });
  await expect(botao).toHaveCount(1);
  await botao.click();
  const dialogo = page.getByRole("dialog", { name: "Esconder do site?" });
  await expect(dialogo).toContainText("deixa de aparecer no site");
  await expect(dialogo).toContainText("a paróquia também deixa de aparecer");
  expect(await axe(page)).toEqual([]);
  const post = await clicarEEnviar(page, dialogo.getByRole("button", { name: "Esconder do site" }));
  expect(post).toMatchObject({ tipo: "alteracao", entidade: "nespereira" });
  expect((post.locais["nespereira"]?.dados as { publicar?: boolean }).publicar).toBe(false);
  expect(post.resumo).toEqual([{ local: "nespereira", linhas: ["🚫 Escondido do site"] }]);
  await expect(
    page.getByRole("status").filter({ hasText: "Gravado. Já está no site." }),
  ).toBeVisible();
});

test("página da paróquia: nenhum cartão passa da coluna, mesmo na coluna estreita", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "computador", "o próprio teste escolhe as larguras");
  await simular(page, "admin");
  // A linha da igreja com tudo o que a alarga: nome longo, "Não publicado", lápis e olho.
  await page.route("**/api/entidades/nespereira", (rota) =>
    rota.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        entidade: { ...entidades[0], email: "secretaria.paroquial.de.nespereira@exemplo.pt" },
        versao: 1,
        locais: [
          {
            local: {
              ...local,
              nome: "Igreja Paroquial de Santa Eulália (homologação)",
              publicar: false,
            },
            versao: 1,
          },
        ],
      }),
    }),
  );
  for (const largura of [1024, 1280]) {
    await page.setViewportSize({ width: largura, height: 900 });
    await page.goto("/admin/paroquia/nespereira/");
    await expect(page.getByRole("heading", { name: "Igrejas e capelas" })).toBeVisible();
    const { excesso, rolagem } = (await page.evaluate(`(() => {
      const igrejas = [...document.querySelectorAll("section")].find(
        (s) => s.querySelector("h2")?.textContent === "Igrejas e capelas",
      );
      const grelha = igrejas?.parentElement?.parentElement;
      if (!grelha) return { excesso: ["sem grelha"], rolagem: 0 };
      const limite = grelha.getBoundingClientRect().right + 0.5;
      return {
        excesso: [...grelha.querySelectorAll("section")]
          .filter((s) => s.getBoundingClientRect().right > limite)
          .map((s) => s.querySelector("h2")?.textContent ?? "?"),
        rolagem: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    })()`)) as { excesso: string[]; rolagem: number };
    expect(excesso, `largura ${largura}`).toEqual([]);
    expect(rolagem, `largura ${largura}`).toBe(0);
  }
});

test("o contacto da paróquia não vê o botão de esconder do site", async ({ page }) => {
  await simular(page, "entidade");
  await page.goto("/admin/");
  await expect(page.getByText("No site", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Esconder do site/ })).toHaveCount(0);
});

test("Contactos no site: normaliza o que se escreve, mostra o resumo e grava", async ({ page }) => {
  await simular(page, "entidade");
  await page.goto("/admin/");
  const cartaoContactos = page.getByRole("region", { name: "Contactos no site" });
  await expect(cartaoContactos.getByText("Não indicado")).toHaveCount(4);
  await cartaoContactos.getByRole("button", { name: "Editar" }).click();
  const dialogo = page.getByRole("dialog", { name: "Contactos no site" });
  await dialogo.getByLabel("Responsáveis").fill("Pe. João Silva (pároco)");
  await dialogo.getByLabel("Telefones").fill("253123456\n12345");
  await expect(dialogo.getByText(/Telefone inválido: 12345/)).toBeVisible();
  await expect(dialogo.getByRole("button", { name: "Gravar" })).toBeDisabled();
  await dialogo.getByLabel("Telefones").fill("253123456\n+351 912 345 678");
  await dialogo.getByLabel("E-mail").fill("Paroquia@Exemplo.PT");
  await dialogo.getByLabel("Site").fill("javascript:alert(1)");
  await expect(dialogo.getByText(/Site inválido/)).toBeVisible();
  await dialogo.getByLabel("Site").fill("paroquia.pt");
  await expect(dialogo.getByText("📞 Telefones: — → 253 123 456, 912 345 678")).toBeVisible();
  expect(await axe(page)).toEqual([]);
  const post = (await clicarEEnviar(
    page,
    dialogo.getByRole("button", { name: "Gravar" }),
  )) as unknown;
  expect(post).toEqual({
    tipo: "contactos",
    entidade: "nespereira",
    versaoEntidade: 1,
    contactos: {
      responsaveis: ["Pe. João Silva (pároco)"],
      telefones_publicos: ["253 123 456", "912 345 678"],
      email: "paroquia@exemplo.pt",
      site: "https://paroquia.pt/",
    },
    resumo: [
      {
        local: "nespereira",
        linhas: [
          "👤 Responsáveis: — → Pe. João Silva (pároco)",
          "📞 Telefones: — → 253 123 456, 912 345 678",
          "✉️ E-mail: — → paroquia@exemplo.pt",
          "🌐 Site: — → https://paroquia.pt/",
        ],
      },
    ],
  });
});

test("Morada e localização: coordenadas como no Google Maps, notas e resumo", async ({ page }) => {
  await simular(page, "entidade");
  await page.goto("/admin/");
  await page
    .getByRole("button", { name: "Editar morada e localização: Igreja de Santa Eulália" })
    .click();
  const dialogo = page.getByRole("dialog", { name: /^Morada e localização/ });
  await expect(dialogo.getByLabel("Coordenadas no mapa")).toHaveValue("41.4, -8.3");
  await dialogo.getByLabel("Morada").fill("Largo da Igreja, 1");
  await dialogo.getByLabel("Código postal").fill("4800");
  await dialogo.getByLabel("Coordenadas no mapa").fill("38.7, -9.1");
  await expect(dialogo.getByText(/concelhos de Guimarães ou Vizela/)).toBeVisible();
  await dialogo.getByLabel("Coordenadas no mapa").fill("41,4005, -8,3002");
  await expect(dialogo.getByRole("link", { name: /Ver no mapa/ })).toHaveAttribute(
    "href",
    /query=41\.4005,-8\.3002$/,
  );
  await dialogo
    .getByLabel("Notas")
    .fill("Missa com coro no 1.º domingo\n\n  Estacionamento no adro  ");
  await expect(dialogo.getByText("📍 Morada: — → Largo da Igreja, 1")).toBeVisible();
  expect(await axe(page)).toEqual([]);
  const post = await clicarEEnviar(page, dialogo.getByRole("button", { name: "Gravar" }));
  expect(post.locais["nespereira"]?.dados).toMatchObject({
    morada: "Largo da Igreja, 1",
    codigo_postal: "4800",
    geo: { lat: 41.4005, lon: -8.3002 },
    notas: ["Missa com coro no 1.º domingo", "Estacionamento no adro"],
  });
  expect(post.resumo[0]?.linhas).toEqual([
    "📮 Código postal: — → 4800",
    "📍 Localização no mapa alterada",
    "📍 Morada: — → Largo da Igreja, 1",
    "📝 Notas alteradas",
  ]);
});

const hojeLisboa = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Lisbon" }).format(new Date());

/** Clica e devolve o corpo do POST /api/gravacoes que o clique envia. */
async function clicarEEnviar(page: Page, botao: ReturnType<Page["getByRole"]>) {
  const [pedido] = await Promise.all([
    page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith("/api/gravacoes")),
    botao.click(),
  ]);
  return pedido.postDataJSON() as ReturnType<typeof ultimoPost>;
}

function ultimoPost(pedidos: { metodo: string; url: string; corpo: unknown }[]) {
  return pedidos.filter((p) => p.metodo === "POST" && p.url === "/api/gravacoes").at(-1)?.corpo as {
    tipo: string;
    locais: Record<
      string,
      { versao: number; dados: { horarios: unknown[]; excecoes: unknown[]; dias_santos?: string } }
    >;
    resumo: { linhas: string[] }[];
    confirmar_alertas?: boolean;
  };
}

test("Novo horário (P2): escolhe dias e hora, vê o resumo e grava a partir de hoje", async ({
  page,
}) => {
  const pedidos = await simular(page, "entidade");
  await page.goto("/admin/");
  await page.getByRole("button", { name: "Novo horário" }).first().click();
  const dialogo = page.getByRole("dialog", { name: "Novo horário" });
  await dialogo.getByLabel("Hora", { exact: true }).fill("18:30");
  await dialogo.getByText("Sex", { exact: true }).click();
  await expect(dialogo.getByText(/➕ Missa: sextas-feiras às 18:30/)).toBeVisible();
  const resultado = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(resultado.violations.map((v) => v.id)).toEqual([]);
  await dialogo.getByRole("button", { name: "Gravar" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Gravado. Já está no site." }),
  ).toBeVisible({
    timeout: 15_000,
  });
  const post = ultimoPost(pedidos);
  expect(post.tipo).toBe("alteracao");
  expect(post.locais["nespereira"]?.dados.horarios).toContainEqual({
    tipo: "missa",
    dias: ["sex"],
    hora: "18:30",
    validade: { de: hojeLisboa() },
  });
});

test("Editar horário (P2): a regra antiga termina e a nova começa na data escolhida", async ({
  page,
}) => {
  await simular(page, "entidade");
  await page.goto("/admin/");
  await page.getByRole("button", { name: "Editar: Dom às 11:15" }).click();
  const dialogo = page.getByRole("dialog", { name: "Editar horário" });
  await expect(dialogo.getByLabel("Hora", { exact: true })).toHaveValue("11:15");
  await dialogo.getByLabel("Hora", { exact: true }).fill("10:30");
  await dialogo.getByLabel("A partir de", { exact: true }).fill("2099-01-04");
  await expect(dialogo.getByText(/➕.*10:30/)).toBeVisible();
  const enviado = await clicarEEnviar(page, dialogo.getByRole("button", { name: "Gravar" }));
  const horarios = enviado.locais["nespereira"]?.dados.horarios;
  expect(horarios).toContainEqual({
    tipo: "missa",
    dias: ["dom"],
    hora: "11:15",
    nota: "Com coro",
    validade: { ate: "2099-01-03" },
  });
  expect(horarios).toContainEqual({
    tipo: "missa",
    dias: ["dom"],
    hora: "10:30",
    nota: "Com coro",
    validade: { de: "2099-01-04" },
  });
});

test("Apagar horário (P2): cancelar só numa data cria uma exceção", async ({ page }) => {
  await simular(page, "entidade");
  await page.goto("/admin/");
  await page.getByRole("button", { name: "Apagar: Dom às 11:15" }).click();
  const dialogo = page.getByRole("dialog", { name: "Apagar horário" });
  await dialogo.getByLabel("Data a cancelar").fill("2099-03-01");
  await expect(dialogo.getByText(/sem missa às 11:15/)).toBeVisible();
  const post = await clicarEEnviar(
    page,
    dialogo.getByRole("button", { name: "Apagar", exact: true }),
  );
  expect(post.locais["nespereira"]?.dados.excecoes).toContainEqual({
    data: "2099-03-01",
    acao: "cancelar",
    tipo: "missa",
    hora: "11:15",
  });
  expect(post.locais["nespereira"]?.dados.horarios).toHaveLength(2);
});

test("Alertas de anomalia: só grava depois de 'Tenho a certeza'", async ({ page }) => {
  await simular(page, "entidade");
  await page.goto("/admin/");
  await page.getByRole("button", { name: "Editar: Dom às 11:15" }).click();
  const dialogo = page.getByRole("dialog", { name: "Editar horário" });
  await dialogo.getByLabel("Hora", { exact: true }).fill("23:30");
  await expect(dialogo.getByText(/hora fora do habitual \(23:30\)/)).toBeVisible();
  const gravar = dialogo.getByRole("button", { name: "Gravar" });
  await expect(gravar).toBeDisabled();
  await dialogo.getByLabel("Tenho a certeza").check();
  expect((await clicarEEnviar(page, gravar)).confirmar_alertas).toBe(true);
});

test("Nova exceção (P3): muda a hora de uma celebração prevista para essa data", async ({
  page,
}) => {
  await simular(page, "entidade");
  await page.goto("/admin/");
  await page.getByRole("button", { name: "Adicionar exceção" }).first().click();
  const dialogo = page.getByRole("dialog", { name: "Nova exceção" });
  await dialogo.getByLabel("Data").fill("2099-03-01");
  await dialogo.getByText("Muda a hora", { exact: true }).click();
  await dialogo.getByLabel("Que celebração?").selectOption({ label: "Missa às 11:15" });
  await dialogo.getByLabel("Nova hora").fill("10:30");
  await dialogo.getByLabel("Nota (opcional)").fill("Festa da paróquia");
  await expect(dialogo.getByText(/10:30/).first()).toBeVisible();
  const resultado = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(resultado.violations.map((v) => v.id)).toEqual([]);
  const post = await clicarEEnviar(page, dialogo.getByRole("button", { name: "Gravar" }));
  expect(post.locais["nespereira"]?.dados.excecoes).toContainEqual({
    data: "2099-03-01",
    acao: "alterar",
    tipo: "missa",
    hora_original: "11:15",
    hora: "10:30",
    nota: "Festa da paróquia",
  });
});

test("Apagar exceção (P3): volta a valer o horário habitual", async ({ page }) => {
  await simular(page, "entidade");
  await page.goto("/admin/");
  await page.getByRole("button", { name: /^Apagar: .*23:30/ }).click();
  const dialogo = page.getByRole("dialog", { name: "Apagar exceção" });
  await expect(dialogo.getByText(/Exceção retirada/)).toBeVisible();
  const post = await clicarEEnviar(
    page,
    dialogo.getByRole("button", { name: "Apagar", exact: true }),
  );
  expect(post.locais["nespereira"]?.dados.excecoes).toEqual([]);
});

test("Dias santos (P4): horário próprio cria a missa dos dias santos", async ({ page }) => {
  await simular(page, "entidade");
  await page.goto("/admin/");
  await page.getByRole("button", { name: /^Alterar o horário dos dias santos/ }).click();
  const dialogo = page.getByRole("dialog", { name: "Dias santos de preceito" });
  await dialogo.getByLabel(/Horário próprio/).check();
  await dialogo.getByLabel("Hora da missa").fill("19:00");
  const post = await clicarEEnviar(page, dialogo.getByRole("button", { name: "Gravar" }));
  const local = post.locais["nespereira"]?.dados;
  expect(local?.dias_santos).toBe("horario_proprio");
  expect(local?.horarios).toContainEqual({ tipo: "missa", dias: ["santo"], hora: "19:00" });
});

test("Histórico: administrador restaura uma versão anterior", async ({ page }) => {
  const pedidos = await simular(page, "admin");
  await page.goto("/admin/paroquia/nespereira/");
  await page.getByRole("button", { name: "Ver alterações" }).click();
  await expect(page.getByText("Horários iniciais")).toBeVisible();
  await expect(page.getByText(/versão atual/i)).toBeVisible();
  // Só as versões anteriores à atual podem ser restauradas.
  await expect(page.getByRole("button", { name: "Restaurar esta versão" })).toHaveCount(1);
  await page.getByRole("button", { name: "Restaurar esta versão" }).click();
  const dialogo = page.getByRole("dialog", { name: "Restaurar esta versão?" });
  await expect(dialogo.getByText(/Domingos às 10:30/)).toBeVisible();
  await dialogo.getByRole("button", { name: "Restaurar", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Gravado. Já está no site." }),
  ).toBeVisible({
    timeout: 15_000,
  });
  const post = pedidos.find((p) => p.metodo === "POST" && p.url === "/api/gravacoes");
  expect(post?.corpo).toMatchObject({
    tipo: "restauro",
    entidade: "nespereira",
    restaura: 1,
    base: { entidade: 1, locais: { nespereira: 1 } },
  });
});

test("Histórico: um contacto vê as alterações mas não restaura", async ({ page }) => {
  await simular(page, "entidade");
  await page.goto("/admin/");
  await page.getByRole("button", { name: "Ver alterações" }).click();
  await expect(page.getByText("Horários iniciais")).toBeVisible();
  const historico = page.getByRole("region", { name: "Histórico de alterações" });
  await expect(historico.getByText("Secretaria", { exact: false }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Restaurar esta versão" })).toHaveCount(0);
});

test("Acessos: lista, formulário e erro do servidor", async ({ page }) => {
  const pedidos = await simular(page, "admin", [
    {
      id: "c_bbbbbbbb",
      nome: "Secretaria da Oliveira",
      email: "oliveira@exemplo.pt",
      funcao: "secretaria",
      perfil: "entidade",
      entidades: ["nespereira"],
      estado: "ativo",
      consentimento: { em: "2026-11-09", versao: "v1", meio: "papel" },
    },
  ]);
  await page.goto("/admin/acessos/");
  await expect(page.getByText("Secretaria da Oliveira")).toBeVisible();
  await page.getByRole("button", { name: "Novo contacto" }).click();
  const dialogo = page.getByRole("dialog");
  await dialogo.getByLabel("Nome").fill("Pároco de Polvoreira");
  await dialogo.getByLabel("E-mail (conta Google)").fill("oliveira@exemplo.pt");
  await dialogo.getByLabel("Procurar entidade").fill("polvo");
  await dialogo.getByLabel("Paróquia de Polvoreira").check();
  await dialogo.getByRole("button", { name: "Gravar" }).click();
  await expect(dialogo.getByRole("status")).toHaveText("Este e-mail já pertence a outro contacto.");
  const post = pedidos.find((p) => p.metodo === "POST");
  expect(post?.corpo).toMatchObject({
    nome: "Pároco de Polvoreira",
    perfil: "entidade",
    entidades: ["polvoreira"],
    consentimento: { versao: "v1", meio: "papel" },
  });
  const resultado = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(resultado.violations.map((v) => v.id)).toEqual([]);
});

test("sem acesso: a API responde 403 e o painel leva à página própria", async ({ page }) => {
  await entrarComo(page, "entidade");
  await page.route("**/api/**", (rota) =>
    rota.fulfill({ status: 403, contentType: "application/json", body: '{"erro":"sem_acesso"}' }),
  );
  await page.goto("/admin/");
  await expect(page).toHaveURL(/\/admin\/sem-acesso\/$/);
  await expect(
    page.getByRole("heading", { name: "Este e-mail não tem acesso ao painel" }),
  ).toBeVisible();
});

test("entrada", async ({ page }) => {
  await page.goto("/admin/entrar/");
  await expect(page.getByRole("link", { name: "Continuar com a conta Google" })).toHaveAttribute(
    "href",
    "/auth/entrar?voltar=%2Fadmin%2F",
  );
  const resultado = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(resultado.violations.map((v) => v.id)).toEqual([]);
});

test("imagem de capa: escolher, enviar para o R2, ver no site e retirar", async ({
  page,
}, info) => {
  // Grava de verdade (D1 e R2 locais): só num projeto, para não haver duas gravações em paralelo.
  test.skip(info.project.name !== "computador", "grava no D1 local");
  await entrarComo(page, "admin");
  await page.goto("/admin/paroquia/polvoreira/");
  const capa = page.getByRole("region", { name: "Imagem de capa" });
  await expect(capa.getByText("Ainda sem imagem de capa.")).toBeVisible();
  await capa.getByRole("button", { name: "Escolher imagem" }).click();

  const dialogo = page.getByRole("dialog", { name: "Escolher a imagem de capa" });
  // Uma imagem PNG de 1200 × 800 gerada no próprio navegador (texto: o tsconfig dos e2e não tem DOM).
  const png = (await page.evaluate(`(async () => {
    const tela = new OffscreenCanvas(1200, 800);
    const ctx = tela.getContext("2d");
    ctx.fillStyle = "#735b28";
    ctx.fillRect(0, 0, 1200, 800);
    ctx.fillStyle = "#e2e8f0";
    ctx.fillRect(400, 200, 400, 500);
    const blob = await tela.convertToBlob({ type: "image/png" });
    return [...new Uint8Array(await blob.arrayBuffer())];
  })()`)) as number[];
  await dialogo
    .getByLabel("Fotografia", { exact: true })
    .setInputFiles({ name: "igreja.png", mimeType: "image/png", buffer: Buffer.from(png) });
  await expect(dialogo.getByText(/Confirme que tem autorização/)).toBeVisible();
  await dialogo.getByLabel(/Tenho autorização para publicar/).check();
  await dialogo.getByLabel("Crédito (opcional)").fill("Paróquia de Polvoreira");
  await expect(dialogo.getByText("🖼️ Imagem de capa adicionada")).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await dialogo.getByRole("button", { name: "Gravar" }).click();
  await expect(page.getByText("Gravado. Já está no site.")).toBeVisible();

  const imagem = capa.getByRole("img");
  await expect(imagem).toHaveAttribute("src", /^\/fotos\/[0-9a-f]{64}\.(webp|jpg)$/);
  const caminho = (await imagem.getAttribute("src")) ?? "";
  const resposta = await page.request.get(caminho);
  expect(resposta.status()).toBe(200);
  expect(resposta.headers()["content-type"]).toMatch(/^image\/(webp|jpeg)$/);
  expect(resposta.headers()["cache-control"]).toContain("immutable");

  await page.goto("/paroquia/polvoreira/");
  await expect(page.locator(`img[src="${caminho}"]`)).toBeVisible();
  await expect(page.getByText("Paróquia de Polvoreira").first()).toBeVisible();

  await page.goto("/admin/paroquia/polvoreira/");
  await capa.getByRole("button", { name: "Retirar a imagem de capa" }).click();
  const retirar = page.getByRole("dialog", { name: "Retirar a imagem de capa" });
  await expect(retirar.getByText("🖼️ Imagem de capa retirada")).toBeVisible();
  await retirar.getByRole("button", { name: "Retirar" }).click();
  await expect(capa.getByText("Ainda sem imagem de capa.")).toBeVisible();
});

test("imagens de capa: cada igreja ou capela tem a sua", async ({ page }) => {
  const pedidos = await simular(page, "admin");
  const foto = { url: `/fotos/${"a".repeat(64)}.webp`, credito: "Paróquia de Nespereira" };
  const capela = {
    ...local,
    id: "nespereira-capela-de-sao-roque",
    tipo: "capela",
    nome: "Capela de São Roque",
    publicar: false,
  };
  await page.route("**/api/entidades/nespereira", (rota) =>
    rota.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        entidade: { ...entidades[0], locais: ["nespereira", capela.id] },
        versao: 1,
        locais: [
          { local: { ...local, foto }, versao: 4 },
          { local: capela, versao: 2 },
        ],
      }),
    }),
  );
  await page.goto("/admin/paroquia/nespereira/");
  const capas = page.getByRole("region", { name: "Imagens de capa" });
  await expect(capas.getByText("1 de 2")).toBeVisible();
  await expect(capas.getByText("Fotografia: Paróquia de Nespereira")).toBeVisible();
  await expect(capas.getByText("Sem imagem: o site mostra uma provisória.")).toBeVisible();
  await expect(capas.getByText("Não publicado")).toBeVisible();
  expect(await axe(page)).toEqual([]);

  // A capela: escolher a sua imagem (a janela diz de que local é).
  await capas
    .getByRole("button", { name: "Escolher a imagem de capa: Capela de São Roque" })
    .click();
  const escolher = page.getByRole("dialog", { name: "Escolher a imagem de capa" });
  await expect(escolher.getByText("Capela de São Roque", { exact: true })).toBeVisible();
  await escolher.getByRole("button", { name: "Cancelar" }).click();

  // A igreja: retirar só a dela.
  await expect(
    capas.getByRole("button", { name: "Retirar a imagem de capa: Capela de São Roque" }),
  ).toHaveCount(0);
  await capas
    .getByRole("button", { name: "Retirar a imagem de capa: Igreja de Santa Eulália" })
    .click();
  const retirar = page.getByRole("dialog", { name: "Retirar a imagem de capa" });
  await expect(retirar.getByText("Igreja de Santa Eulália", { exact: true })).toBeVisible();
  await expect(retirar.getByText("🖼️ Imagem de capa retirada")).toBeVisible();
  await retirar.getByRole("button", { name: "Retirar" }).click();
  await expect(page.getByText("Gravado. Já está no site.")).toBeVisible();
  const gravacao = pedidos.find((p) => p.url === "/api/gravacoes" && p.metodo === "POST");
  const corpo = gravacao?.corpo as { locais: Record<string, { versao: number; dados: object }> };
  expect(Object.keys(corpo.locais)).toEqual(["nespereira"]);
  expect(corpo.locais.nespereira?.versao).toBe(4);
  expect(corpo.locais.nespereira?.dados).not.toHaveProperty("foto");
});

// Os dois mexem nos mesmos relatos do D1 local: um a seguir ao outro.
test.describe.serial("relatos do público", () => {
  test("relatos do público: aviso na visão geral, lista, resolver e reabrir", async ({
    page,
  }, info) => {
    // Grava de verdade no D1 local: só num projeto, para não haver mudanças em paralelo.
    test.skip(info.project.name !== "computador", "grava no D1 local");
    await entrarComo(page, "admin");
    await page.goto("/admin/");
    await page.getByRole("link", { name: /2 relatos do público por resolver/ }).click();
    await expect(page).toHaveURL(/\/admin\/relatos\/$/);
    const seccoes = page.getByRole("navigation", { name: "Secções do painel" });
    await expect(seccoes.getByRole("link", { name: "Relatos" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    const lista = page.locator("#lista-relatos > li");
    await expect(lista).toHaveCount(2);
    const nespereira = lista.filter({ hasText: "A missa de domingo passou para as 10:30." });
    await expect(
      nespereira.getByRole("link", { name: "Paróquia de Santa Eulália de Nespereira" }),
    ).toBeVisible();
    await expect(lista.filter({ hasText: "There was no mass" })).toContainText("Em inglês");
    expect(await axe(page)).toEqual([]);

    await nespereira.getByRole("button", { name: "Marcar como resolvido" }).click();
    await expect(page.getByText("Relato marcado como resolvido.")).toBeVisible();
    await expect(lista).toHaveCount(1);
    await page.getByRole("button", { name: "Resolvidos" }).click();
    await expect(page).toHaveURL(/\?estado=resolvido$/);
    await expect(lista).toHaveCount(1);
    await lista.getByRole("button", { name: "Reabrir" }).click();
    await expect(page.getByText("Relato reaberto.")).toBeVisible();
    await expect(page.getByText("Ainda não há relatos resolvidos.")).toBeVisible();
  });

  test("relatos: o contacto da paróquia vê os seus na página da paróquia, não a lista geral", async ({
    page,
  }, info) => {
    test.skip(info.project.name !== "computador", "lê o D1 local partilhado com o teste anterior");
    await entrarComo(page, "entidade");
    await page.goto("/admin/paroquia/nespereira/");
    const cartao = page.getByRole("region", { name: "Relatos do público por resolver" });
    await expect(cartao.locator("li")).toHaveCount(1);
    await expect(cartao).toContainText("A missa de domingo passou para as 10:30.");
    await expect(cartao).not.toContainText("There was no mass");
    await page.goto("/admin/relatos/");
    await expect(page).toHaveURL(/\/admin\/paroquia\/nespereira\/$/);
  });
});
