/** Seção GitHub das configurações: salva, testa e remove o token. */

import { $, toast } from "./ui.js";
import { clearGithub, fetchPulls, getGithub, setGithub } from "./github.js";
import { resetPulls } from "./pulls-store.js";

let onChange = () => {};

/** @param {{ onChange: () => void }} hooks */
export function initGithubSettings(hooks) {
  onChange = hooks.onChange;
  $("#gh-save").addEventListener("click", save);
  $("#gh-remove").addEventListener("click", remove);
}

export function openGithubSettings() {
  const saved = getGithub();
  $("#gh-token").value = saved?.token || "";
  $("#gh-scope").value = saved?.scope || "";
  $("#gh-remove").hidden = !saved;
  showStatus("");
}

function showStatus(message, type = "info") {
  $("#gh-status").className = `conn-status is-${type}`;
  $("#gh-status").textContent = message;
}

async function save() {
  const settings = { token: $("#gh-token").value.trim(), scope: $("#gh-scope").value.trim() };
  if (!settings.token || !settings.scope) return showStatus("Informe o token e a organização ou os repositórios.", "error");
  $("#gh-save").disabled = true;
  showStatus("Testando conexão…");
  try {
    const { login, pulls } = await fetchPulls(settings);
    setGithub(settings);
    resetPulls();
    $("#gh-remove").hidden = false;
    if (pulls.length) showStatus(`Conectado como ${login}. ${pulls.length} pull requests encontrados.`, "ok");
    else showStatus(`Conectado como ${login}, mas nenhum pull request foi encontrado. Confira os nomes e se o token tem acesso a esses repositórios.`);
    onChange();
  } catch (e) {
    showStatus(`Não foi salvo. ${e.message}`, "error");
  }
  $("#gh-save").disabled = false;
}

function remove() {
  clearGithub();
  resetPulls();
  openGithubSettings();
  onChange();
  toast("Token do GitHub removido deste navegador.", "info");
}
