"""
Cliente do GitHub: lê pull requests pela API GraphQL, que traz branch, revisões e CI numa consulta só.

O token nunca é gravado nem registrado em log; ele só vive durante a requisição.
"""

from __future__ import annotations

import asyncio
import os
from datetime import date, timedelta
from typing import Any, List, Optional, Tuple

import httpx

from .github_error import GithubError
from .pull_requests import build_pull_requests, scope_filter

DEFAULT_URL = "https://api.github.com/graphql"
PAGE_SIZE = 100
MAX_OPEN_PAGES = 3
MERGED_DAYS = 14

_CHECKS = "commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }"
_QUERY = """
query($q: String!, $after: String) {
  viewer { login }
  search(type: ISSUE, query: $q, first: %d, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes { ... on PullRequest {
      id number title url state isDraft headRefName bodyText reviewDecision
      author { login }
      repository { nameWithOwner }
      latestOpinionatedReviews(first: 20) { nodes { state } }
      %s
    } }
  }
}
"""


class GithubClient:
    def __init__(self, token: str, url: Optional[str] = None, transport: Optional[httpx.AsyncBaseTransport] = None, timeout: float = 25.0):
        if not (token or "").strip():
            raise GithubError(401, "Configure o token do GitHub.")
        self._url = url or os.environ.get("GITHUB_GRAPHQL_URL") or DEFAULT_URL
        self._client = httpx.AsyncClient(
            headers={"Authorization": f"Bearer {token.strip()}", "Accept": "application/json", "User-Agent": "apontamento-horas"},
            transport=transport, timeout=timeout,
        )

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        await self._client.aclose()

    async def pull_requests(self, scope: str) -> dict:
        """Abertos, integrados há pouco e os que esperam revisão do dono do token."""
        where = scope_filter(scope)
        since = (date.today() - timedelta(days=MERGED_DAYS)).isoformat()
        (login, opened, cut), (_, merged, _), (_, waiting, _) = await asyncio.gather(
            self._search(f"is:pr is:open archived:false sort:updated-desc {where}", MAX_OPEN_PAGES),
            self._search(f"is:pr is:merged merged:>={since} sort:updated-desc {where}", 1),
            self._search(f"is:pr is:open draft:false archived:false review-requested:@me {where}", 1),
        )
        return build_pull_requests(login, [*opened, *merged], waiting, cut)

    async def _search(self, query: str, max_pages: int) -> Tuple[str, List[dict], bool]:
        nodes: List[dict] = []
        after = None
        login = ""
        for _ in range(max_pages):
            data = await self._page({"q": query, "after": after})
            login = (data.get("viewer") or {}).get("login") or ""
            found = data["search"]
            nodes.extend(n for n in found.get("nodes") or [] if n)
            info = found.get("pageInfo") or {}
            if not info.get("hasNextPage"):
                return login, nodes, False
            after = info.get("endCursor")
        return login, nodes, True

    async def _page(self, variables: dict) -> dict:
        body = await self._post(_QUERY % (PAGE_SIZE, _CHECKS), variables)
        nodes = ((body.get("data") or {}).get("search") or {}).get("nodes")
        if body.get("errors") and (nodes is None or None in nodes):
            # Um token sem acesso aos commits perde o PR inteiro: busca de novo, sem o status do CI.
            body = await self._post(_QUERY % (PAGE_SIZE, ""), variables)
        data = body.get("data") or {}
        if not data.get("search"):
            raise self._refusal(body.get("errors"))
        return data

    async def _post(self, query: str, variables: dict) -> Any:
        try:
            response = await self._client.post(self._url, json={"query": query, "variables": variables})
        except httpx.TimeoutException:
            raise GithubError(504, "O GitHub demorou demais para responder. Tente novamente.")
        except httpx.HTTPError:
            raise GithubError(502, "Não foi possível conectar ao GitHub.")
        if response.status_code == 401:
            raise GithubError(401, "O GitHub não aceitou o token. Confira se ele está certo e se não venceu.")
        if response.status_code in (403, 429):
            raise GithubError(429, "O GitHub recusou a consulta por limite de uso ou falta de permissão. Aguarde alguns minutos ou confira o token.")
        try:
            body = response.json()
        except ValueError:
            body = None
        if response.status_code >= 400 or not isinstance(body, dict):
            raise GithubError(502, f"Resposta inesperada do GitHub ({response.status_code}).")
        return body

    @staticmethod
    def _refusal(errors: Any) -> GithubError:
        first = errors[0] if isinstance(errors, list) and errors and isinstance(errors[0], dict) else {}
        if first.get("type") == "RATE_LIMITED":
            return GithubError(429, "O limite de consultas do GitHub foi atingido. Tente de novo mais tarde.")
        detail = first.get("message")
        return GithubError(502, "O GitHub não respondeu à busca de pull requests." + (f" Detalhe: {detail}" if detail else ""))
