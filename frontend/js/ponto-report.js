/**
 * Leitor do relatório "Cartão de Ponto" (texto extraído do PDF ou colado) — funções puras.
 *
 * Layout esperado (uma linha por dia; linhas sem data são ocorrências extras do dia anterior):
 *   Período: 16/11/2026 a 15/12/2026
 *   17/11/26 Ter. 01 07:00 12:11 13:13 16:03 Hora extra 01:00 BANCO DE HORAS.
 *   16/11/26 Seg. 01 Falta 08:00 Day Off
 *   20/11/26 Sex. CONSCIÊNCIA NEGRA
 *   Banco GO e RJ Saldo Inicial: = 20:50 Crédito mês: = 21:42 Débito mês: = -29:18 … Saldo Final: = 13:14
 *
 * As batidas são só os horários entre o dia/jornada e a primeira palavra da ocorrência;
 * as quantidades das ocorrências (ex. "Hora extra 01:00") não contam como batida.
 */

const DAY_LINE_RE = /^(\d{2})\/(\d{2})\/(\d{2}|\d{4})(?!\d)\s*(.*)$/;
const WEEKDAY_RE = /^(seg|ter|qua|qui|sex|sab|dom)\b\.?\s*/;
const PUNCH_RE = /^(\d{1,2}):(\d{2}):?$/;
const PERIOD_RE = /per[ií]odo:?\s*(\d{2}\/\d{2}\/\d{2,4})\s*(?:a|até|-)\s*(\d{2}\/\d{2}\/\d{2,4})/i;

function normalize(text) {
  return String(text || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
}

/** "17/11/26" | "17/11/2026" → "2026-11-17"; inválido → null. */
export function brDateToIso(value) {
  const m = String(value || "").match(/^(\d{2})\/(\d{2})\/(\d{2}|\d{4})$/);
  if (!m) return null;
  const year = m[3].length === 2 ? `20${m[3]}` : m[3];
  const d = new Date(Number(year), Number(m[2]) - 1, Number(m[1]));
  if (d.getMonth() !== Number(m[2]) - 1) return null;
  return `${year}-${m[2]}-${m[1]}`;
}

/** Linha de dia do relatório: data com ano de 2 dígitos ou seguida do dia da semana. */
function isReportDayLine(line) {
  const m = String(line).trim().match(DAY_LINE_RE);
  if (!m) return false;
  return m[3].length === 2 || WEEKDAY_RE.test(normalize(m[4]));
}

/** O texto parece um Cartão de Ponto (e não o espelho em outro formato)? */
export function looksLikePontoReport(text) {
  const lines = String(text || "").split(/\r?\n/);
  if (/cart[aã]o de ponto/i.test(text) && lines.some(isReportDayLine)) return true;
  return lines.some((l) => {
    const m = l.trim().match(DAY_LINE_RE);
    return m && m[3].length === 2 && WEEKDAY_RE.test(normalize(m[4]));
  });
}

/**
 * Classifica a ocorrência de um dia sem batidas.
 * @returns {{kind:string, label:string}|null}
 *   kind: "dayoff" | "folga" | "falta" | "ferias" | "atestado" | "afastamento" | "feriado"
 */
export function classifyOccurrence(text) {
  const raw = String(text || "").trim();
  const norm = normalize(raw);
  if (!norm) return null;
  if (/day\s*-?\s*off/.test(norm)) return { kind: "dayoff", label: "Day off" };
  if (/^folga/.test(norm)) return { kind: "folga", label: raw.replace(/\s+\d{1,2}:\d{2}.*$/, "") };
  if (/ferias/.test(norm)) return { kind: "ferias", label: "Férias" };
  if (/atestado/.test(norm)) return { kind: "atestado", label: "Atestado" };
  if (/afastamento|licenca/.test(norm)) return { kind: "afastamento", label: "Afastamento" };
  if (/^falta/.test(norm)) return { kind: "falta", label: "Falta" };
  // Texto livre sem horário (ex. "CONSCIÊNCIA NEGRA"): nome de feriado.
  if (!/\d{1,2}:\d{2}/.test(norm)) return { kind: "feriado", label: raw };
  return null;
}

function parseDayRest(rest) {
  let s = String(rest || "").trim();
  const wd = normalize(s).match(WEEKDAY_RE);
  // Remove o dia da semana (com acento, ex. "Sáb.") sem perder o restante.
  if (wd) s = s.replace(/^\S+\s*/, "");
  const tokens = s.split(/\s+/).filter(Boolean);
  let k = 0;
  // Código da jornada ("01") antes das batidas.
  while (k < tokens.length && /^\d{1,3}$/.test(tokens[k])) k++;
  const punches = [];
  while (k < tokens.length) {
    const m = tokens[k].match(PUNCH_RE);
    if (!m || Number(m[2]) > 59 || Number(m[1]) > 23) break;
    punches.push(`${m[1].padStart(2, "0")}:${m[2]}`);
    k++;
  }
  return { punches, occurrence: tokens.slice(k).join(" ") };
}

function toIntervals(punches) {
  const intervals = [];
  for (let i = 0; i < punches.length; i += 2) {
    intervals.push({ entry: punches[i], exit: punches[i + 1] || "" });
  }
  return intervals;
}

function parseBank(text) {
  const grab = (label) => {
    const m = text.match(new RegExp(`${label}:?\\s*=?\\s*(-?\\d{1,4}:\\d{2})`, "i"));
    return m ? m[1] : null;
  };
  const bank = {
    initial: grab("saldo\\s+inicial"),
    credit: grab("cr[eé]dito\\s+m[eê]s"),
    debit: grab("d[eé]bito\\s+m[eê]s"),
    final: grab("saldo\\s+final"),
  };
  return Object.values(bank).some((v) => v !== null) ? bank : null;
}

/**
 * @returns {{
 *   period: {start:string, end:string}|null,
 *   days: {iso:string, intervals:{entry:string,exit:string}[], marker:{kind:string,label:string}|null, occurrence:string}[],
 *   bank: {initial:string|null, credit:string|null, debit:string|null, final:string|null}|null,
 *   warnings: string[]
 * }}
 */
export function parsePontoReport(text) {
  const source = String(text || "");
  const lines = source.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const warnings = [];
  const days = [];
  const seen = new Set();

  let period = null;
  const pm = source.match(PERIOD_RE);
  if (pm) {
    const start = brDateToIso(pm[1]);
    const end = brDateToIso(pm[2]);
    if (start && end && start <= end) period = { start, end };
  }

  for (const line of lines) {
    if (!isReportDayLine(line)) continue;
    const m = line.match(DAY_LINE_RE);
    const iso = brDateToIso(`${m[1]}/${m[2]}/${m[3]}`);
    if (!iso) continue;
    if (seen.has(iso)) {
      warnings.push(`${m[1]}/${m[2]}: dia repetido no relatório; mantida a primeira linha.`);
      continue;
    }
    seen.add(iso);
    const { punches, occurrence } = parseDayRest(m[4]);
    if (punches.length % 2) warnings.push(`${m[1]}/${m[2]}: batida sem par (${punches.join(" ")}).`);
    days.push({
      iso,
      intervals: toIntervals(punches),
      marker: punches.length ? null : classifyOccurrence(occurrence),
      occurrence,
    });
  }

  days.sort((a, b) => a.iso.localeCompare(b.iso));
  if (!period && days.length) period = { start: days[0].iso, end: days[days.length - 1].iso };
  return { period, days, bank: parseBank(source), warnings };
}
