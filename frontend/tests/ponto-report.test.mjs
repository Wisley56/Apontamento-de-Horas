import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePontoReport, looksLikePontoReport, brDateToIso, classifyOccurrence } from "../js/ponto-report.js";
import { computeDay } from "../js/hours.js";

// Layout do "Cartão de Ponto" com dados fictícios.
const REPORT = `Cartão de Ponto
Referência: 12/2026 Período: 16/11/2026 a 15/12/2026
Empresa: Empresa Exemplo CNPJ: 00000000000000
Colaborador: FULANO DE TAL Data de admissão: 07/01/25
Jornadas: [ 01 - 08:00 às 18:00 - Intervalo 12:00 às 14:00 ]
Data Dia Jor Marcações Ocorrência Qtde Justificativa Adic. Noturno
16/11/26 Seg. 01 Falta 08:00 Day Off
17/11/26 Ter. 01 07:00 12:11 13:13 16:03 Hora extra 01:00 BANCO DE HORAS.
Hora extra intervalo 00:58 BANCO DE HORAS.
Saída antecipada 01:57 DEBITO BANCO DE HORAS.
20/11/26 Sex. CONSCIÊNCIA NEGRA
21/11/26 Sáb. Folga Remunerada
22/11/26 Dom. Folga
24/11/26 Ter. 01 07:08 12:33 Hora extra 00:52 BANCO DE HORAS.
30/11/26 Seg. 01 07:54 11:57 14:17: 17:03 Intervalo irregular 00:20 DEBITO BANCO DE HORAS.
15/12/26 Ter. 01 07:58 12:13 13:13 18:33 Hora extra 00:02 BANCO DE HORAS.
Versão: 1.0 Emissão: 18/12/2026 17:22:34
Total de Justificativas
Banco GO e RJ Saldo Inicial: = 20:50 Crédito mês: = 21:42 Débito mês: = -29:18 Pgto: = 00:00 Desc: = 00:00 Saldo Final: = 13:14`;

const byIso = (r) => Object.fromEntries(r.days.map((d) => [d.iso, d]));

test("brDateToIso aceita ano com 2 ou 4 dígitos", () => {
  assert.equal(brDateToIso("17/11/26"), "2026-11-17");
  assert.equal(brDateToIso("17/11/2026"), "2026-11-17");
  assert.equal(brDateToIso("31/02/26"), null);
});

test("lê o período do cabeçalho", () => {
  assert.deepEqual(parsePontoReport(REPORT).period, { start: "2026-11-16", end: "2026-12-15" });
});

test("batidas ignoram as quantidades das ocorrências", () => {
  const d = byIso(parsePontoReport(REPORT))["2026-11-17"];
  assert.deepEqual(d.intervals, [{ entry: "07:00", exit: "12:11" }, { entry: "13:13", exit: "16:03" }]);
  assert.equal(computeDay({ intervals: d.intervals }).workedMinutes, 481); // 08:01
  assert.equal(d.marker, null);
});

test("dia com só duas batidas e horário malformado (14:17:)", () => {
  const days = byIso(parsePontoReport(REPORT));
  assert.deepEqual(days["2026-11-24"].intervals, [{ entry: "07:08", exit: "12:33" }]);
  assert.deepEqual(days["2026-11-30"].intervals, [{ entry: "07:54", exit: "11:57" }, { entry: "14:17", exit: "17:03" }]);
});

test("marcações sem batidas: day off, feriado e folga", () => {
  const days = byIso(parsePontoReport(REPORT));
  assert.equal(days["2026-11-16"].marker.kind, "dayoff");
  assert.deepEqual(days["2026-11-20"].marker, { kind: "feriado", label: "CONSCIÊNCIA NEGRA" });
  assert.equal(days["2026-11-21"].marker.kind, "folga");
  assert.equal(days["2026-11-22"].marker.kind, "folga");
});

test("datas fora das linhas de dia não viram dias", () => {
  const r = parsePontoReport(REPORT);
  assert.equal(r.days.length, 8);
  assert.ok(!r.days.some((d) => d.iso === "2026-12-18"));
});

test("resumo do banco de horas", () => {
  assert.deepEqual(parsePontoReport(REPORT).bank, { initial: "20:50", credit: "21:42", debit: "-29:18", final: "13:14" });
});

test("batida sem par gera aviso", () => {
  const r = parsePontoReport("01/12/26 Ter. 01 08:00 12:00 13:00");
  assert.equal(r.warnings.length, 1);
  assert.deepEqual(r.days[0].intervals[1], { entry: "13:00", exit: "" });
});

test("sem período no cabeçalho, usa o primeiro e o último dia", () => {
  const r = parsePontoReport("02/12/26 Qua. 01 08:00 12:00\n01/12/26 Ter. 01 08:00 12:00");
  assert.deepEqual(r.period, { start: "2026-12-01", end: "2026-12-02" });
});

test("detecta o layout do relatório e não confunde com o espelho comum", () => {
  assert.ok(looksLikePontoReport(REPORT));
  assert.ok(looksLikePontoReport("17/11/26 Ter. 01 07:00 12:11"));
  assert.ok(!looksLikePontoReport("01/10/2025\nEntrada\n08:00\nSaída\n12:00"));
});

test("classifyOccurrence", () => {
  assert.equal(classifyOccurrence("Férias").kind, "ferias");
  assert.equal(classifyOccurrence("Atestado médico").kind, "atestado");
  assert.equal(classifyOccurrence("Falta 08:00").kind, "falta");
  assert.equal(classifyOccurrence(""), null);
});
