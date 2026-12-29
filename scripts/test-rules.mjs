// Regras de negócio testadas no código real (sem cópia das funções): cálculo da
// planilha, pagamento da negociação, faturamento em parcelas e liberação do frete.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const server = await createServer({
  configFile: false,
  root: fileURLToPath(new URL("..", import.meta.url)),
  resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
  appType: "custom",
  logLevel: "error",
});

const near = (actual, expected, message, tolerance = 0.01) =>
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${message}: esperado ${expected}, veio ${actual}`,
  );
const cents = (value) => Math.round(value * 100);

try {
  const load = (path) => server.ssrLoadModule(path);
  const results = await load("/src/features/results/realizedResult.ts");
  const { getSimulationTotals, getInvoicePrice } = await load("/src/lib/calculations.ts");
  const finance = await load("/src/features/finance/financialTitleHelpers.ts");
  const billing = await load("/src/features/finance/billing.ts");
  const freight = await load("/src/features/freights/freightHelpers.ts");
  const preparation = await load("/src/features/freights/freightPreparation.ts");
  const service = await load("/src/features/simulations/services/simulationService.ts");
  const registry = await load("/src/features/freights/freightRegistry.ts");
  const masks = await load("/src/lib/masks.ts");
  const { simulationsSeed } = await load("/src/data/simulations.ts");

  const expense = (id, type, value, calculationBase) => ({
    id,
    type,
    calculationType: "percentage",
    calculationBase,
    value,
    notes: "",
  });

  // Exemplo da planilha de pedidos: um produto, prazo 7-14-21.
  const sample = {
    ...simulationsSeed[0],
    id: "sim-exemplo",
    number: "SIM-000999",
    products: [
      {
        id: "p1",
        code: "1",
        product: "Produto exemplo",
        boxes: 1710,
        unitsPerBox: 48,
        quantityTotal: 82080,
        costUnit: 2.99,
        saleUnit: 3.36,
      },
    ],
    // Linha antiga: no modo automático não pode influenciar nada.
    purchaseItems: [
      {
        id: "x",
        type: "Mercadoria",
        document: "",
        supplier: "Antigo",
        value: 10,
        allocationPercent: 0,
      },
    ],
    expenseItems: [
      expense("e1", "Comissão", 2, "revenue"),
      expense("e2", "Custo NF", 2, "purchaseTotal"),
      expense("e3", "STRINT", 0.4, "purchaseTotal"),
      expense("e4", "Financeiro", 1.4, "revenue"),
      expense("e5", "PIS E COFINS", 0, "taxDifference"),
      { ...expense("e6", "Frete", 2000), calculationType: "fixed" },
    ],
    financial: {
      ...simulationsSeed[0].financial,
      installmentDays: [7, 14, 21],
      discountPercent: 0,
      invoiceMode: "auto",
      productTaxRates: {},
    },
  };
  const totals = getSimulationTotals(sample);
  near(totals.merchandiseCost, 245419.2, "custo");
  near(totals.revenue, 275788.8, "venda");
  near(totals.grossProfit, 30369.6, "lucro bruto");
  near(totals.netProfit, 12816.5428, "lucro líquido");
  near(totals.purchaseTotal, 257343.25, "valor da NF");
  near(getInvoicePrice(sample.products[0], totals), 3.13527, "preço NF", 0.00001);

  const discounted = getSimulationTotals({
    ...sample,
    financial: { ...sample.financial, discountPercent: 10 },
  });
  near(discounted.revenue, 248209.92, "desconto reduz a venda");
  assert.ok(discounted.netProfit < totals.netProfit, "desconto reduz o lucro");

  // Só o pagamento da mercadoria trava a conversão em pedido.
  const payables = finance.createPreOrderPayableTitlesFromSimulation(sample);
  assert.ok(payables.length > 1, "as demais despesas continuam previstas");
  const required = finance.getRequiredPayablesForSimulation(payables, sample.id);
  assert.equal(required.length, 1, "um único pagamento de negociação");
  near(required[0].amount, 245419.2, "valor do pagamento da negociação");
  const settle = (title) => ({
    ...title,
    paidAmount: title.amount,
    status: "paid",
    proofFileName: "comprovante.pdf",
  });
  assert.equal(finance.areSimulationPayablesPaidWithProof(sample, payables), false);
  const onlyExpenses = payables.map((t) => (t.id === required[0].id ? t : settle(t)));
  assert.equal(finance.areSimulationPayablesPaidWithProof(sample, onlyExpenses), false);
  const onlyGoods = payables.map((t) => (t.id === required[0].id ? settle(t) : t));
  assert.equal(finance.areSimulationPayablesPaidWithProof(sample, onlyGoods), true);
  const noProof = onlyGoods.map((t) => ({ ...t, proofFileName: undefined }));
  assert.equal(finance.areSimulationPayablesPaidWithProof(sample, noProof), false);
  const manual = finance.createPreOrderPayableTitlesFromSimulation({
    ...sample,
    financial: { ...sample.financial, invoiceMode: "manual" },
  });
  near(
    finance.getRequiredPayablesForSimulation(manual, sample.id)[0].amount,
    10,
    "modo manual usa as linhas digitadas",
  );

  // Conversão → NF → frete.
  const approvedStep = { status: "approved" };
  const paidSample = {
    ...sample,
    status: "Aguardando validação comercial",
    approvalFlow: { currentStage: "completed", financial: approvedStep, principal: approvedStep },
    paymentPaidAt: "2026-12-29T12:00:00.000Z",
    paymentReceiptFileName: "comprovante.pdf",
    orderId: undefined,
  };
  assert.throws(
    () => service.convertSimulationToOrder({ ...paidSample, paymentReceiptFileName: "" }, [], "u"),
    /comprovante/,
  );
  const { order } = service.convertSimulationToOrder(paidSample, [], "u");
  assert.equal(order.status, "Pedido confirmado");
  assert.equal(order.paymentTerms, "7/14/21 dias");
  assert.equal(finance.isOrderFinanciallyReleased(order), false, "sem NF não libera o frete");
  const quoted = freight.linkFreightToConfirmedOrder(
    freight.createFreightFromSimulation(sample),
    order,
  );
  const future = { ...quoted, orderId: undefined };
  assert.equal(freight.getFreightSituationLabel(future, undefined), "Aguardando pagamento");
  assert.equal(freight.getFreightSituationLabel(quoted, order), "Aguardando faturamento");
  assert.equal(preparation.getFreightBucket(quoted, order), "preparation");
  assert.equal(preparation.canGenerateDriverLink(quoted, order), false);
  assert.equal(
    freight.updateOrderFromFreight(order, quoted).status,
    "Pedido confirmado",
    "salvar o frete não libera o pedido",
  );

  const days = billing.getOrderInstallmentDays(order, sample);
  assert.deepEqual(days, [7, 14, 21]);
  const input = {
    invoiceNumber: "NF 1234",
    invoiceAmount: 257343.25,
    issuedAt: "2026-12-29",
    notes: "",
    installments: billing.buildBillingInstallments(257343.25, "2026-12-29", days),
  };
  assert.deepEqual(
    input.installments.map((item) => item.dueDate),
    ["2027-01-05", "2027-01-12", "2027-01-19"],
  );
  assert.equal(billing.validateBilling(order, [], input), null);
  const result = billing.registerOrderBilling(order, [], input, null);
  assert.equal(result.titles.length, 3, "uma conta a receber por parcela");
  assert.equal(new Set(result.titles.map((title) => title.id)).size, 3);
  assert.equal(
    result.titles.reduce((sum, title) => sum + cents(title.amount), 0),
    cents(257343.25),
    "parcelas somam a NF",
  );
  assert.equal(result.order.status, "Frete liberado");
  assert.equal(result.releasedNow, true);
  assert.equal(freight.getFreightSituationLabel(quoted, result.order), "Liberado para contratação");
  assert.equal(preparation.getFreightBucket(quoted, result.order), "released");
  assert.match(billing.validateBilling(order, result.titles, input), /já foi registrada/);
  assert.match(
    billing.validateBilling(order, [], { ...input, invoiceAmount: 100 }),
    /parcelas somam/,
  );
  assert.match(
    billing.validateBilling(order, result.titles, {
      ...input,
      invoiceNumber: "NF 1235",
      invoiceAmount: 50000,
    }),
    /restante a faturar/,
  );

  // Segunda NF com o frete já rodando não pode voltar a etapa do pedido.
  const moving = { ...result.order, status: "Em rota" };
  const second = billing.registerOrderBilling(
    moving,
    result.titles,
    {
      ...input,
      invoiceNumber: "NF 1235",
      invoiceAmount: 100,
      installments: billing.buildBillingInstallments(100, "2026-12-29", [7]),
    },
    null,
  );
  assert.equal(second.order.status, "Em rota");
  assert.equal(second.releasedNow, false);

  // O frete contratado substitui a despesa prevista, sem cobrar duas vezes.
  const linked = finance.linkSimulationTitlesToOrder(sample, order, payables);
  const planned = linked.filter((title) => finance.isPlannedFreightPayable(title, order));
  assert.equal(planned.length, 1, "frete previsto identificado");
  near(planned[0].amount, 2000, "valor do frete previsto");

  for (const [total, count] of [
    [100, 3],
    [0.05, 3],
    [257343.25, 7],
  ]) {
    const parts = finance.splitInstallments(total, count);
    assert.equal(
      parts.reduce((sum, value) => sum + cents(value), 0),
      cents(total),
    );
  }
  assert.deepEqual(finance.parseInstallmentDays("À vista"), [0]);

  // A comissão fecha por último: não conta duas vezes nem segura o fechamento.
  const settled = [
    ...linked.map((title) =>
      results.isCommissionPayable(title)
        ? title
        : { ...title, paidAmount: title.amount, status: "paid" },
    ),
    ...result.titles.map((title) => ({ ...title, paidAmount: title.amount, status: "paid" })),
  ];
  assert.equal(linked.filter(results.isCommissionPayable).length, 1, "comissão a pagar");
  const [realized] = results.buildRealizedResults({
    orders: [{ ...result.order, status: "Entregue" }],
    simulations: [sample],
    financialTitles: settled,
    freights: [],
    deliveries: [],
  });
  assert.equal(realized.financialCompleted, true, "financeiro quitado sem pagar a comissão");
  near(realized.costPaidTotal, 245419.2 + 2000 + 5146.865 + 1029.373 + 3861.0432, "custo pago");

  // NF digitada à mão, como na planilha: o que passa do custo é comissão + metade do lucro.
  const line = (id, value, type = "Mercadoria") => ({
    id,
    type,
    document: "",
    supplier: "Fornecedor",
    value,
    allocationPercent: 0,
  });
  const splitWith = (...purchaseItems) => ({
    ...sample,
    purchaseItems,
    financial: { ...sample.financial, invoiceMode: "manual" },
  });
  const realize = (simulation, change = (title) => title) => {
    const titles = finance
      .linkSimulationTitlesToOrder(
        simulation,
        order,
        finance.createPreOrderPayableTitlesFromSimulation(simulation),
      )
      .map((title) => ({ ...title, paidAmount: title.amount, status: "paid" }))
      .map(change);
    const received = {
      ...result.titles[0],
      amount: order.totalValue,
      paidAmount: order.totalValue,
      status: "paid",
    };
    return results.buildRealizedResults({
      orders: [{ ...result.order, status: "Entregue" }],
      simulations: [simulation],
      financialTitles: [...titles, received],
      freights: [],
      deliveries: [],
    })[0];
  };
  const split = splitWith(line("a", 245419.2), line("b", 11924.05));
  const splitPayables = finance.createPreOrderPayableTitlesFromSimulation(split);
  assert.equal(splitPayables.filter(results.isCommissionPayable).length, 0, "comissão já na NF");
  assert.equal(finance.getRequiredPayablesForSimulation(splitPayables, split.id).length, 2);
  const splitResult = realize(split);
  near(splitResult.realizedProfit, 12816.54, "lucro realizado igual ao da planilha", 0.02);
  near(splitResult.marginDeltaPercent, 0, "margem realizada igual à prevista", 0.001);
  near(splitResult.invoicePassThroughPaid, 11924.05, "repasse da NF");
  assert.equal(splitResult.commissionIncludedInInvoice, true);
  const closedSplit = results.createClosedRealizedResultRecord(splitResult, "u");
  assert.equal(closedSplit.commissionPaymentStatus, "paid");
  assert.equal(results.getOperationClosureState(splitResult, closedSplit).isClosed, true);
  const unpaidPart = realize(split, (title) =>
    title.amount === 11924.05 ? { ...title, paidAmount: 0, status: "open" } : title,
  );
  assert.equal(unpaidPart.financialCompleted, false, "repasse em aberto segura o fechamento");
  near(unpaidPart.realizedProfit, 12816.54, "repasse em aberto não muda o lucro", 0.02);
  const overrun = realize(split, (title) =>
    title.amount === 245419.2 ? { ...title, amount: 246419.2, paidAmount: 246419.2 } : title,
  );
  near(overrun.realizedProfit, 11816.54, "mercadoria mais cara continua custo", 0.02);

  // Sem folga para a comissão, ela segue com conta própria.
  const small = splitWith(line("a", 245419.2), line("b", 1000));
  assert.equal(realize(small).commissionIncludedInInvoice, false);
  assert.equal(
    finance.createPreOrderPayableTitlesFromSimulation(small).filter(results.isCommissionPayable)
      .length,
    1,
  );
  // Seguro e impostos digitados são custo de verdade.
  const insured = splitWith(line("a", 245419.2), line("b", 11924.05, "Seguro"));
  assert.equal(realize(insured).invoicePassThroughPaid, 0);

  // Máscaras e cadastros do frete.
  assert.equal(masks.maskCpf("529abc982247250000"), "529.982.247-25");
  assert.equal(masks.isValidCpf("529.982.247-25"), true);
  assert.equal(masks.isValidCpf("111.111.111-11"), false);
  assert.equal(masks.maskCnpj("11222333000181"), "11.222.333/0001-81");
  assert.equal(masks.isValidCnpj("11.222.333/0001-81"), true);
  assert.equal(masks.maskPhone("32999998888123"), "(32) 99999-8888");
  assert.equal(masks.maskPlate("abc-1d23x"), "ABC1D23");
  const driver = {
    id: "1",
    kind: "driver",
    name: "Motorista Teste",
    document: "529.982.247-25",
    active: true,
  };
  assert.equal(registry.validateRegistryEntry(driver, []), null);
  assert.match(registry.validateRegistryEntry({ ...driver, id: "2" }, [driver]), /Já existe/);
  assert.match(registry.validateRegistryEntry({ ...driver, document: "" }, []), /CPF válido/);

  // Gravação em fila: a última sempre vence, e leitura feita durante ela não vale.
  const remote = await load("/src/lib/remoteWrites.ts");
  const written = [];
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const readMark = remote.markRemoteRead();
  const writeA = remote.queueRemoteWrite("sim:1", async () => {
    await gate;
    written.push("a");
  });
  await new Promise((resolve) => setTimeout(resolve)); // a primeira já está gravando
  const writeB = remote.queueRemoteWrite("sim:1", async () => written.push("b"));
  const writeC = remote.queueRemoteWrite("sim:1", async () => written.push("c"));
  const other = remote.queueRemoteWrite("sim:2", async () => written.push("outra"));
  await other;
  assert.ok(remote.isRemoteReadStale(remote.markRemoteRead()), "há gravação pendente");
  release();
  await Promise.all([writeA, writeB, writeC]);
  assert.deepEqual(written, ["outra", "a", "c"]);
  assert.ok(remote.isRemoteReadStale(readMark), "leitura começou antes da gravação");
  assert.ok(!remote.isRemoteReadStale(remote.markRemoteRead()), "leitura nova é válida");
  await assert.rejects(
    remote.queueRemoteWrite("sim:1", async () => {
      throw new Error("falhou");
    }),
  );
  await remote.queueRemoteWrite("sim:1", async () => written.push("d"));
  assert.equal(written.at(-1), "d", "falha anterior não trava a fila");

  // Vencimento só com a data (como volta do banco): vence hoje ainda não é vencido.
  const dueTitle = { amount: 100, paidAmount: 0, status: "open", dueDate: "2026-12-29" };
  assert.equal(finance.getFinancialTitleStatus(dueTitle, new Date("2026-12-29T15:00:00")), "open");
  assert.equal(
    finance.getFinancialTitleStatus(dueTitle, new Date("2026-12-30T08:00:00")),
    "overdue",
  );

  // Conta da negociação não nasce vencida, mesmo com a entrega para hoje ou já passada.
  const approvedAt = new Date("2026-12-29T22:30:00");
  const dueDays = (deliveryDate) =>
    finance
      .createPreOrderPayableTitlesFromSimulation({ ...sample, deliveryDate }, approvedAt)
      .map((title) => {
        assert.equal(title.status, "open", `${title.titleNumber} com entrega em ${deliveryDate}`);
        return [title.kind, new Date(title.dueDate).toLocaleDateString("sv-SE")];
      });
  const goodsDue = (deliveryDate) => dueDays(deliveryDate)[0][1];
  assert.equal(goodsDue("2026-12-29"), "2026-12-29", "entrega hoje vence hoje");
  assert.equal(goodsDue("2026-12-30"), "2026-12-29", "entrega amanhã vence hoje");
  assert.equal(goodsDue("2026-10-01"), "2026-12-29", "entrega passada vence hoje");
  assert.equal(goodsDue("2027-01-10"), "2027-01-09", "entrega futura vence na véspera");
  assert.equal(goodsDue(new Date("2027-01-10T23:00:00").toISOString()), "2027-01-09");
  const commissionDue = (deliveryDate) =>
    dueDays(deliveryDate).find(([kind]) => kind === "commission")[1];
  assert.equal(commissionDue("2026-12-29"), "2027-01-28", "comissão segue 30 dias depois");
  assert.equal(commissionDue("2026-10-01"), "2026-12-29");

  // A previsão de entrega continua no mesmo dia depois de salva como data e hora.
  const forecast = freight.createFreightFromSimulation({
    ...simulationsSeed[0],
    deliveryDate: "2026-12-29",
  }).expectedDeliveryDate;
  assert.equal(new Date(forecast).getDate(), 29);

  // Login vencido no servidor com o relógio do PC atrasado: renova e repete uma vez.
  const { createSessionFetch } = await load("/src/lib/sessionFetch.ts");
  const REST = "https://x.supabase.co/rest/v1/orders";
  const serverFetch = (calls, reject) => async (input, init) => {
    const token = new Headers(init?.headers).get("Authorization");
    calls.push({ token, body: init?.body, method: init?.method });
    return token === "Bearer novo" ? new Response("[]", { status: 200 }) : reject();
  };
  const expired = () =>
    new Response('{"code":"PGRST303","message":"JWT expired"}', { status: 401 });
  const send = (fetcher, url = REST, token = "velho") =>
    fetcher(url, { method: "POST", body: "dados", headers: { Authorization: `Bearer ${token}` } });
  const session = (renewed) => {
    let stored = "velho";
    return {
      current: async () => stored,
      renew: async () => {
        renewed.push(1);
        await new Promise((resolve) => setTimeout(resolve, 5));
        return (stored = "novo");
      },
    };
  };
  {
    const [calls, renewed] = [[], []];
    const fetcher = createSessionFetch(session(renewed), serverFetch(calls, expired));
    const replies = await Promise.all([send(fetcher), send(fetcher), send(fetcher)]);
    assert.deepEqual(
      replies.map((reply) => reply.status),
      [200, 200, 200],
    );
    assert.equal(renewed.length, 1, "uma renovação atende todas as chamadas");
    assert.equal(calls.length, 6, "cada chamada repete uma vez");
    assert.ok(calls.every((call) => call.body === "dados" && call.method === "POST"));
    // Resposta atrasada com o token antigo aproveita o que já foi renovado.
    assert.equal((await send(fetcher)).status, 200);
    assert.equal(renewed.length, 1);
  }
  {
    const [calls, renewed] = [[], []];
    const storage = () =>
      new Response(
        JSON.stringify({ statusCode: "403", message: '"exp" claim timestamp check failed' }),
        { status: 400 },
      );
    const fetcher = createSessionFetch(session(renewed), serverFetch(calls, storage));
    assert.equal((await send(fetcher)).status, 200, "Storage também renova");
  }
  for (const [status, message, url] of [
    [401, "permission denied", REST],
    [400, "campo inválido", REST],
    [401, "JWT expired", "https://x.supabase.co/auth/v1/token"],
  ]) {
    const [calls, renewed] = [[], []];
    const refuse = () => new Response(message, { status });
    const fetcher = createSessionFetch(session(renewed), serverFetch(calls, refuse));
    const reply = await send(fetcher, url);
    assert.equal(await reply.text(), message, "a resposta original continua legível");
    assert.equal(calls.length + renewed.length, 1, "outros erros não renovam nem repetem");
  }
  {
    const calls = [];
    const warn = console.warn;
    console.warn = () => {};
    const failing = {
      current: async () => "velho",
      renew: async () => {
        throw new Error("sem sessão");
      },
    };
    const reply = await send(createSessionFetch(failing, serverFetch(calls, expired)));
    console.warn = warn;
    assert.equal(reply.status, 401, "sem renovação, devolve a recusa original");
    assert.equal(calls.length, 1);
  }

  // Fila "Precisa de você": cada perfil só vê o que pode resolver.
  {
    const { getWorkQueue } = await load("/src/features/dashboard/workQueue.ts");
    const person = (name, role) => ({ id: name, name, email: "", role, status: "Ativo" });
    const simulation = (id, status, owner = "Vendedor Um") => ({ ...sample, id, status, owner });
    const data = {
      simulations: [
        simulation("s1", "Pendente de aprovação"),
        simulation("s2", "Aguardando pagamento"),
        simulation("s3", "Aguardando validação comercial"),
      ],
      orders: [],
      financialTitles: [],
      freights: [],
    };
    const queue = (user) => getWorkQueue(data, user).map((item) => item.id);
    assert.deepEqual(queue(person("Chefe", "Gestor")), ["approve"]);
    assert.deepEqual(queue(person("Caixa", "Financeiro")), ["pay"]);
    assert.deepEqual(queue(person("Vendedor Um", "Comercial")), ["confirm"]);
    assert.deepEqual(queue(person("Outra Pessoa", "Comercial")), []);
    assert.deepEqual(queue(person("Pátio", "Frete")), []);
    assert.equal(freight.getFreightStepsDone("quoted", false), 0);
    assert.equal(freight.getFreightStepsDone("quoted", true), 1);
    assert.equal(freight.getFreightStepsDone("in_route", true), 3);
    assert.equal(freight.getFreightStepsDone("delivered", true), 4);
  }

  // Relatórios: cada negócio conta uma vez e a conta do lucro fecha.
  {
    const { formatCompactCurrency } = await load("/src/lib/format.ts");
    for (const value of [600_000, 1_500_000]) {
      assert.doesNotMatch(
        formatCompactCurrency(value),
        / /,
        "o rótulo do gráfico não pode quebrar",
      );
    }
    const reports = await load("/src/features/reports/reportMetrics.ts");
    const product = (name, sale) => ({
      ...sample.products[0],
      id: name,
      product: name,
      boxes: 1,
      unitsPerBox: 1,
      quantityTotal: 1,
      saleUnit: sale,
      saleTotal: sale,
    });
    const simulation = (id, owner, createdAt) => ({
      ...sample,
      id,
      owner,
      createdAt,
      client: "Cliente A",
      financial: { ...sample.financial, discountPercent: 0 },
      products: [product("Arroz", 300), product("Café", 100)],
    });
    const simulations = [
      simulation("r1", "Ana", "2026-12-05T12:00:00.000Z"),
      simulation("r2", "Ana", "2026-10-05T12:00:00.000Z"),
    ];
    const orders = [
      { id: "o1", simulationId: "r1", client: "Cliente A", owner: "Ana", totalValue: 200 },
    ];
    assert.deepEqual(reports.getTopClients(simulations, orders), [
      { name: "Cliente A", value: 600 },
    ]);
    assert.deepEqual(reports.getProductMix(simulations, orders), [
      { name: "Arroz", value: 150 },
      { name: "Café", value: 50 },
    ]);
    assert.deepEqual(reports.getOwnerPerformance(simulations, orders), [
      { owner: "Ana", simulations: 2, converted: 1, conversionPercent: 50, orderTotal: 200 },
    ]);
    const months = reports.getMonthlyRevenue(simulations, new Date(2026, 11, 29), 3);
    assert.deepEqual(
      months.map((item) => [item.month, item.value]),
      [
        ["out/26", 400],
        ["nov/26", 0],
        ["dez/26", 400],
      ],
    );
    const bridge = reports.getProfitBridge({
      realizedRevenueTotal: 100,
      costPaidTotal: 130,
      commissionTotal: 2.5,
    });
    assert.deepEqual(
      bridge.map((step) => step.amount),
      [100, -130, -2.5, -32.5],
    );
    const csv = reports.buildResultsCsv(
      [{ orderNumber: "PED-1", client: '=A"B', owner: "", unit: "", status: "" }].map((row) => ({
        ...row,
        orderTotal: 1234.5,
        realizedRevenueTotal: 0,
        costPaidTotal: 0,
        freightContractedTotal: 0,
        commissionTotal: 0,
        realizedProfit: 0,
        realizedMarginPercent: 0,
        predictedMarginPercent: 0,
      })),
    );
    assert.ok(csv.includes(`"PED-1";"'=A""B"`), "nome não pode virar fórmula na planilha");
    assert.ok(csv.includes(";1234,50;"));
  }

  console.log("Testes das regras no código real passaram.");
} finally {
  await server.close();
}
