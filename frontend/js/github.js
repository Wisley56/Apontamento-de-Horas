/**
 * Configuração e chamadas do GitHub. O token fica apenas no navegador do usuário
 * e vai ao backend no header X-Github-Token, que só o repassa.
 */

import { request } from "./api.js";
import { storage } from "./ui.js";

const STORAGE = "gh_settings";

/** @returns {{ token: string, scope: string }|null} */
export const getGithub = () => storage.get(STORAGE, null);
export const setGithub = (settings) => storage.set(STORAGE, settings);
export const clearGithub = () => storage.remove(STORAGE);

/** scope: organizações ou repositórios separados por vírgula ("org, org/repo") */
export const fetchPulls = ({ token, scope }) =>
  request(`/api/github/pulls?${new URLSearchParams({ scope })}`, { headers: { "X-Github-Token": token } });
