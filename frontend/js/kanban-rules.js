/**
 * Regras de chegada e de saída do quadro (puro, testável): explica em português por que
 * o Businessmap recusou criar ou mover um card.
 */

import { PRIORITIES } from "./kanban-board.js";

const FIELDS = {
  attachments: "Anexos", effective_id: "ID do card", custom_id: "ID personalizado", child_cards: "Cards filhos", parent_cards: "Cards pais",
  relative_cards: "Cards relacionados", predecessor_cards: "Cards predecessores", successor_cards: "Cards sucessores", co_owners: "Corresponsáveis",
  color: "Cor", comments: "Comentários", deadline: "Prazo", description: "Descrição", owner: "Responsável", priority: "Prioridade", reporter: "Solicitante",
  size: "Tamanho", stickers: "Adesivos", subtask_progress: "Progresso das subtarefas", tags: "Tags", title: "Título", type: "Tipo", block_time: "Tempo bloqueado",
  cycle_time: "Tempo de ciclo", logged_time: "Horas lançadas", author: "Autor", planned_end_date: "Fim planejado",
};
const REQUIRED = "obrigatório";
const ABSENT = "deve ficar vazio";
const OPERATORS = {
  are_present: REQUIRED, is_present: REQUIRED, exist: REQUIRED, is_not_empty: REQUIRED,
  are_not_present: ABSENT, is_not_present: ABSENT, do_not_exist: ABSENT, is_empty: ABSENT,
  "=": "igual a", "!=": "diferente de", "<": "menor que", "<=": "no máximo", ">": "maior que", ">=": "no mínimo",
  contains: "contém", contain: "contém", does_not_contain: "não contém", do_not_contain: "não contém",
  between: "entre", between_exclusive: "entre", is_overdue: "vencido", is_not_overdue: "não vencido",
  all_match: "todos com", some_match: "algum com", some_do_not_match: "algum sem", none_match: "nenhum com", none_match_or_exist: "nenhum com",
};
const PEOPLE = ["owner", "co_owners", "author", "reporter"];

/** Tipo de regra citada na recusa: "arrival" (chegada), "departure" (saída) ou nulo. */
export const refusedBy = (message) => /(arrival|departure) rule/i.exec(message || "")?.[1].toLowerCase() || null;

/**
 * Regras ligadas que valem para o lugar. A mensagem do Businessmap diz quando a regra é do fluxo inteiro.
 * @param {{ workflow_id: number, column_id: number, lane_id: number }} place
 */
export function rulesFor(rules, place, message = "") {
  const fits = (rule, key) => rule[key] == null || rule[key] === place[key];
  const wholeWorkflow = /workflow level/i.test(message);
  return rules.filter((r) => r.is_enabled && fits(r, "workflow_id")
    && (wholeWorkflow ? r.column_id == null && r.lane_id == null && r.area_id == null : fits(r, "column_id") && fits(r, "lane_id")));
}

function valueText(field, value, names) {
  const text = String(value);
  if (text.startsWith("Av:")) return "um valor específico da lista";
  if (PEOPLE.includes(field) && Number(text)) return names.personName(Number(text));
  if (field === "type" && Number(text)) return names.typeName(Number(text)) || text;
  if (field === "priority") return PRIORITIES[text] || text;
  return text.replace(/^Ov:/, "");
}

export function conditionText(condition, names) {
  const { field_name: field, field_id, operator, values = [], nested_conditions: nested = [] } = condition;
  const label = FIELDS[field] || field || `Campo personalizado ${field_id}`;
  const list = [...new Set((values || []).map((v) => valueText(field, v, names)))];
  const joined = list.join(operator.startsWith("between") || operator === "!=" ? " e " : " ou ");
  const inner = (nested || []).map((c) => conditionText(c, names)).join(", ");
  return [`${label}:`, OPERATORS[operator] || operator, joined, inner && `(${inner})`, condition.ignore_if_not_present && "(se preenchido)"].filter(Boolean).join(" ");
}

/** Texto da recusa, uma regra por linha: as condições de uma mesma regra valem juntas. */
export function refusalText(kind, rules, names) {
  const what = kind === "arrival" ? "uma regra de chegada" : "uma regra de saída";
  if (!rules.length) {
    return `O quadro tem ${what} que este card não atende, mas não foi possível ler as condições. Consulte quem administra o quadro.`;
  }
  const lines = rules.map((r) => `• ${(r.conditions || []).map((c) => conditionText(c, names)).join(" + ")}`);
  const intro = rules.length > 1 ? "Regras do quadro:" : `${kind === "arrival" ? "Para entrar" : "Para sair"}, ele precisa de:`;
  return [`O quadro tem ${what} que este card não atende. ${intro}`, ...new Set(lines)].join("\n");
}
