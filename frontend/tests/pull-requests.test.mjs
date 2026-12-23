import test from "node:test";
import assert from "node:assert/strict";
import { linkPulls, pullRef, pullStatus } from "../js/pull-requests.js";

const pr = (number, extra = {}) => ({
  number, repo: "org/app", title: "Ajuste", branch: "main-fix", merged: false, draft: false, review: "pending",
  checks_failed: false, linked_card_ids: [], ...extra,
});
const numbers = (pulls) => pulls.map((p) => p.number);

test("vincula pelo número na branch, no título e pelo link na descrição", () => {
  const of = linkPulls([pr(1, { branch: "feature/12345-login" }), pr(2, { title: "[#12345] Login" }), pr(3, { linked_card_ids: [12345] }), pr(4, { branch: "CARD12345" }), pr(5)]);
  assert.deepEqual(numbers(of({ card_id: 12345 })), [4, 3, 2, 1]);
  assert.deepEqual(of({ card_id: 1234 }), []);
});

test("números curtos não vinculam", () => {
  assert.deepEqual(linkPulls([pr(1, { branch: "v12" })])({ card_id: 12 }), []);
});

test("vincula pelo ID personalizado, sem confundir com um maior", () => {
  const of = linkPulls([pr(1, { branch: "feature/abc-12-login" }), pr(2, { branch: "feature/abc-123" })]);
  assert.deepEqual(numbers(of({ card_id: 9, custom_id: "ABC-12" })), [1]);
  assert.deepEqual(of({ card_id: 9, custom_id: "" }), []);
});

test("um PR com o número em dois lugares aparece uma vez", () => {
  assert.equal(linkPulls([pr(1, { branch: "x/555", title: "555", linked_card_ids: [555] })])({ card_id: 555, custom_id: "555" }).length, 1);
});

test("situação, da que mais pede ação para a que menos pede", () => {
  const pulls = [
    pr(100, { merged: true }), pr(200, { draft: true }), pr(300, { review: "approved" }), pr(400),
    pr(500, { review: "approved", checks_failed: true }), pr(600, { review: "changes", draft: true }),
  ].map((p) => ({ ...p, linked_card_ids: [777] }));
  assert.deepEqual(linkPulls(pulls)({ card_id: 777 }).map((p) => pullStatus(p).label),
    ["Mudanças pedidas", "CI falhou", "Em revisão", "Aprovado", "Rascunho", "Integrado"]);
  assert.equal(pullRef(pr(7)), "app #7");
});
