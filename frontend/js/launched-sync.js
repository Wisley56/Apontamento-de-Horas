/**
 * Concilia os lançamentos de cada dia do Apontar com o que existe no Businessmap — função pura.
 *
 * O Businessmap é a fonte da verdade: lançamentos excluídos lá saem do dia, os alterados
 * (tempo, data, comentário) são atualizados e os feitos fora do app entram com o número do card.
 * Os rótulos já conhecidos ("#id · título › subtarefa") são mantidos, sem novas consultas.
 *
 * @param {{iso:string, launched:object[]}[]} days  dias do período (alterados no lugar)
 * @param {{logged_time_id:number, card_id:number, subtask_id?:number|null, date:string, minutes:number, comment?:string}[]} entries
 * @returns {boolean} true se algo mudou
 */
export function reconcileLaunched(days, entries) {
  const known = new Map();
  for (const day of days) {
    for (const item of day.launched || []) {
      if (item.logged_time_id) known.set(item.logged_time_id, item);
    }
  }

  const before = JSON.stringify(days.map((d) => d.launched));
  const byIso = new Map(days.map((d) => [d.iso, d]));
  days.forEach((d) => { d.launched = []; });

  for (const e of entries) {
    const day = byIso.get(e.date);
    if (!day || !e.logged_time_id) continue;
    const old = known.get(e.logged_time_id);
    day.launched.push({
      card_id: e.card_id,
      subtask_id: e.subtask_id || null,
      logged_time_id: e.logged_time_id,
      minutes: e.minutes,
      comment: old && (e.comment || "").endsWith(old.comment || "") ? old.comment : e.comment || "",
      label: old?.label || `#${e.card_id} · Lançado no Businessmap`,
    });
  }
  return JSON.stringify(days.map((d) => d.launched)) !== before;
}
