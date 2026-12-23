"""
Cliente da API v2 do Businessmap.

Referência: docs/businessmap-openapi.json (Businessmap API v2). Pontos confirmados no spec:

- Base: https://lugardegente.businessmap.io/api/v2 (configurável por BUSINESSMAP_BASE_URL).
- Autenticação: header `apikey`. Não enviar `apikey` e `Authorization` juntos (erro A004).
- Limites padrão: 30 requisições/minuto e 600/hora. Ao estourar, a resposta é 429 com
  `error.details.retry_after` (segundos).
- Erros vêm no formato {"error": {"code", "message", "reference", "details"}}.
- Arrays em query string vão separados por vírgula (ex.: card_ids=1,2,3).
- GET /me                                  → data.user_id, realname, username, email, avatar
- GET /boards?is_archived=0&fields=...     → data[]
- GET /cards?owner_user_ids=&board_ids=&state=active&fields=&expand=&page=&per_page=
     → data.pagination + data.data[]. Não existe filtro de co-dono nem busca por texto;
       co-donos vêm via expand=co_owner_ids e a busca é feita no frontend.
- POST /openSearch/cards {query DSL}      → hits.hits[]._source (busca por título em todos os quadros)
- GET /cards/{card_id}/subtasks           → data[] (subtask_id, description, owner_user_id, finished_at)
- GET /cards/{card_id}, /cards/{card_id}/comments → detalhes e comentários de um card
- GET /boards/{board_id}/currentStructure → fluxos, raias, colunas e limites (ver kanban_board.py)
- GET /users, /cardTypes, /workspaces     → nomes usados no Kanban
- POST /cards, PATCH /cards/{card_id}     → criar, mover e editar card
- POST /cards/{card_id}/comments {text}, POST e PATCH /cards/{card_id}/subtasks
- PUT/DELETE /cards/{card_id}/blockReason {comment, reason_id?} (sem reason_id = bloqueio genérico)
- GET /boards/{board_id}/arrivalRules e /departureRules → condições para um card entrar ou sair
- GET /boards/{board_id}/blockReasons, /blockReasons?reason_ids= → motivos de bloqueio do quadro
- GET /boards/{board_id}/loggedTimeCategories → data[] (category_id)
- GET /loggedTimeCategories?category_ids=  → data[] (category_id, label, is_enabled)
- GET /loggedTime?user_ids=&from_date=&to_date=&include_logged_time_for_subtasks=1
- POST /loggedTime/createMany {"logged_times": [...]}  (até 500 itens, transação única:
       se um item for inválido, nenhum é salvo)
     Campos: card_id (obrigatório), time (obrigatório, EM SEGUNDOS, inteiro, máx. 6.000.000),
     subtask_id, user_id, category_id, date (YYYY-MM-DD), comment.

A API Key nunca é gravada nem registrada em log; ela só vive durante a requisição.
"""

from __future__ import annotations

import asyncio
import html
import os
import re
from datetime import date as date_cls
from typing import Any, Awaitable, Callable, Dict, List, Optional, Tuple

import httpx

from services.kanban_board import build_board, build_card
from .kanban_overview import build_overview, is_kanban

DEFAULT_BASE_URL = "https://lugardegente.businessmap.io/api/v2"
MAX_MINUTES_PER_ENTRY = 24 * 60
MAX_ENTRIES_PER_BATCH = 500
MAX_RETRY_WAIT_SECONDS = 15
MAX_PAGES = 10
MAX_AVATAR_BYTES = 2 * 1024 * 1024
SEARCH_LIMIT = 30
MIN_SEARCH_CHARS = 2
KANBAN_PAGE_SIZE = 1000
KANBAN_MAX_PAGES = 3
# Seções lidas no resumo dos times: primeiro o que está em jogo, depois Backlog e Concluído.
OVERVIEW_SECTIONS = ((2, 3), (1, 4))
OVERVIEW_MAX_PAGES = 4  # por grupo de seções; a API permite 30 consultas por minuto
CARD_CHANGE_FIELDS = ("owner_user_id", "priority", "deadline", "co_owner_ids_to_add", "co_owner_ids_to_remove")

ERROR_MESSAGES = {
    400: "Requisição inválida para o Businessmap.",
    401: "API Key inválida ou expirada. Confira a chave em Configurações.",
    403: "Sua conta não tem permissão para esta ação no Businessmap.",
    404: "Recurso não encontrado no Businessmap.",
    409: "Conflito com o estado atual no Businessmap.",
    422: "O Businessmap não aceitou um dos valores enviados.",
    429: "Limite de requisições do Businessmap atingido. Aguarde um minuto e tente de novo.",
    500: "Erro interno no Businessmap. Tente novamente em instantes.",
    503: "Businessmap temporariamente indisponível. Tente novamente em instantes.",
}


class BusinessmapError(Exception):
    def __init__(self, status: int, message: str, code: Optional[str] = None, details: Any = None):
        super().__init__(message)
        self.status = status
        self.message = message
        self.code = code
        self.details = details


def get_base_url() -> str:
    return os.environ.get("BUSINESSMAP_BASE_URL", DEFAULT_BASE_URL).rstrip("/")


def _csv(values) -> str:
    return ",".join(str(v) for v in values)


_TAG_RE = re.compile(r"<[^>]+>")
_BLOCK_RE = re.compile(r"</?(p|div|br|li|ul|ol|h[1-6])\b[^>]*>", re.IGNORECASE)


def plain_text(value: Any) -> str:
    """Descrições de subtarefa vêm em HTML ("<p>Texto</p>"); converte para texto simples."""
    if not value:
        return ""
    text = _BLOCK_RE.sub(" ", str(value))
    text = html.unescape(_TAG_RE.sub("", text))
    return re.sub(r"\s+", " ", text).strip()


def plain_lines(value: Any) -> str:
    """Como plain_text, mas mantém a separação em linhas (descrições e comentários longos)."""
    if not value:
        return ""
    lines = (plain_text(line) for line in _BLOCK_RE.sub("\n", str(value)).splitlines())
    return "\n".join(line for line in lines if line)


def _html(text: Optional[str]) -> str:
    """Texto digitado no app → HTML, o formato de descrições e subtarefas no Businessmap."""
    lines = html.escape((text or "").strip(), quote=False).splitlines()
    return "".join(f"<p>{line}</p>" for line in lines if line.strip())


def _required(text: Optional[str], message: str) -> str:
    text = (text or "").strip()
    if not text:
        raise ValueError(message)
    return text


def _card_changes(changes: Dict[str, Any]) -> Dict[str, Any]:
    """Campos editáveis do card no formato da API. O valor None limpa responsável e prazo."""
    body = {k: v for k, v in changes.items() if k in CARD_CHANGE_FIELDS}
    if body.get("priority", 3) not in (1, 2, 3, 4):
        raise ValueError("Prioridade inválida.")
    if body.get("deadline"):
        try:
            day = date_cls.fromisoformat(str(body["deadline"]))
        except ValueError:
            raise ValueError("Prazo inválido (use AAAA-MM-DD).")
        # Fim do dia em UTC: continua no mesmo dia nos fusos do Brasil.
        body["deadline"] = f"{day.isoformat()}T23:59:59+00:00"
    return body


def _comment(c: dict) -> dict:
    # Comentário "plain" é texto puro: tratá-lo como HTML apagaria trechos como "List<String>".
    text = str(c.get("text") or "").strip() if c.get("type") == "plain" else plain_lines(c.get("text"))
    return {
        "comment_id": c.get("comment_id"),
        "text": text,
        "created_at": c.get("created_at"),
        "author": c.get("author") or c.get("sender") or {},
    }


def _subtask(s: dict) -> dict:
    return {
        "subtask_id": s.get("subtask_id"),
        "description": plain_text(s.get("description")) or f"Subtarefa {s.get('subtask_id')}",
        "finished": bool(s.get("finished_at")),
    }


def _unwrap_list(body: Any) -> Tuple[List[dict], Optional[dict]]:
    """A API usa dois formatos de lista paginada: {data: {pagination, data: []}} e {pagination, data: []}."""
    if not isinstance(body, dict):
        return [], None
    data = body.get("data")
    if isinstance(data, dict) and "data" in data:
        return data.get("data") or [], data.get("pagination")
    if isinstance(data, list):
        return data, body.get("pagination")
    return [], None


def _card_summary(c: dict) -> dict:
    """Formato de card usado pelo seletor de lançamento."""
    return {
        "card_id": c.get("card_id"),
        "custom_id": c.get("custom_id"),
        "title": c.get("title"),
        "board_id": c.get("board_id"),
        "owner_user_id": c.get("owner_user_id"),
        "co_owner_ids": c.get("co_owner_ids") or [],
        "column_id": c.get("column_id"),
        "lane_id": c.get("lane_id"),
        "unfinished_subtask_count": c.get("unfinished_subtask_count") or 0,
    }


def build_logged_time_entry(item: Dict[str, Any], user_id: Optional[int]) -> Dict[str, Any]:
    """
    Converte um item interno {card_id, subtask_id?, category_id?, date, minutes, comment?}
    no formato da API. O tempo vai em SEGUNDOS (minutos × 60), sem arredondamento decimal.
    """
    try:
        minutes = int(item.get("minutes"))
    except (TypeError, ValueError):
        raise ValueError("Quantidade de minutos inválida.")
    if minutes <= 0:
        raise ValueError("O tempo do lançamento deve ser maior que zero.")
    if minutes > MAX_MINUTES_PER_ENTRY:
        raise ValueError("Um lançamento não pode passar de 24 horas.")

    try:
        card_id = int(item.get("card_id"))
    except (TypeError, ValueError):
        raise ValueError("Card inválido.")

    raw_date = str(item.get("date") or "")
    try:
        date_cls.fromisoformat(raw_date)
    except ValueError:
        raise ValueError(f"Data inválida: {raw_date!r} (use AAAA-MM-DD).")

    entry: Dict[str, Any] = {"card_id": card_id, "time": minutes * 60, "date": raw_date}
    if user_id:
        entry["user_id"] = int(user_id)
    if item.get("subtask_id"):
        entry["subtask_id"] = int(item["subtask_id"])
    if item.get("category_id"):
        entry["category_id"] = int(item["category_id"])
    comment = (item.get("comment") or "").strip()
    if comment:
        entry["comment"] = comment[:1000]
    return entry


class BusinessmapClient:
    def __init__(
        self,
        api_key: str,
        base_url: Optional[str] = None,
        transport: Optional[httpx.AsyncBaseTransport] = None,
        max_retries: int = 2,
        sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
        timeout: float = 20.0,
    ):
        if not api_key or not api_key.strip():
            raise BusinessmapError(401, "Configure sua API Key do Businessmap.")
        self._client = httpx.AsyncClient(
            base_url=base_url or get_base_url(),
            headers={"apikey": api_key.strip(), "Accept": "application/json"},
            transport=transport,
            timeout=timeout,
        )
        self._max_retries = max_retries
        self._sleep = sleep
        self._transport = transport
        self._timeout = timeout

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        await self._client.aclose()

    # ---------- infraestrutura ----------

    async def _request(
        self, method: str, path: str, params: Optional[dict] = None, json: Any = None, creates: bool = False
    ) -> Any:
        """
        `creates`: a chamada cria algo. Num 502/503/504 não dá para saber se foi gravado,
        então ela não é repetida, para não duplicar. O 429 é recusado antes de gravar.
        """
        attempt = 0
        while True:
            try:
                response = await self._client.request(method, path, params=params, json=json)
            except httpx.TimeoutException:
                raise BusinessmapError(504, "O Businessmap demorou demais para responder. Tente novamente.")
            except httpx.HTTPError:
                raise BusinessmapError(502, "Não foi possível conectar ao Businessmap.")

            if response.status_code < 400:
                if not response.content:
                    return {}
                try:
                    return response.json()
                except ValueError:
                    raise BusinessmapError(502, "Resposta inesperada do Businessmap.")

            error = self._parse_error(response)
            retryable = response.status_code == 429 or (not creates and response.status_code in (502, 503, 504))
            if retryable and attempt < self._max_retries:
                wait = self._retry_wait(response, error, attempt)
                if wait is not None:
                    attempt += 1
                    await self._sleep(wait)
                    continue
            raise error

    @staticmethod
    def _parse_error(response: httpx.Response) -> BusinessmapError:
        status = response.status_code
        code = None
        details = None
        api_message = None
        try:
            body = response.json()
            err = body.get("error") if isinstance(body, dict) else None
            if isinstance(err, dict):
                code = err.get("code")
                api_message = err.get("message")
                details = err.get("details")
        except ValueError:
            pass
        message = ERROR_MESSAGES.get(status, f"Erro {status} no Businessmap.")
        if api_message and status in (400, 404, 409, 422):
            message = f"{message} Detalhe: {api_message}"
        return BusinessmapError(status, message, code, details)

    @staticmethod
    def _retry_wait(response: httpx.Response, error: BusinessmapError, attempt: int) -> Optional[float]:
        if response.status_code == 429:
            retry_after = None
            if isinstance(error.details, dict):
                retry_after = error.details.get("retry_after")
            if retry_after is None:
                retry_after = response.headers.get("Retry-After")
            try:
                retry_after = float(retry_after) if retry_after is not None else 2.0 * (attempt + 1)
            except (TypeError, ValueError):
                retry_after = 2.0 * (attempt + 1)
            # Espera longa demais (limite por hora): devolve o erro em vez de travar a requisição.
            return retry_after if retry_after <= MAX_RETRY_WAIT_SECONDS else None
        return 1.0 * (attempt + 1)

    async def _paginate(self, path: str, params: dict, per_page: int = 200) -> List[dict]:
        items: List[dict] = []
        page = 1
        while page <= MAX_PAGES:
            body = await self._request("GET", path, params={**params, "page": page, "per_page": per_page})
            data, pagination = _unwrap_list(body)
            items.extend(data)
            all_pages = int((pagination or {}).get("all_pages") or 1)
            if page >= all_pages:
                break
            page += 1
        return items

    # ---------- operações ----------

    def _user(self, data: dict) -> dict:
        avatar = data.get("avatar") or None
        return {
            "user_id": data.get("user_id"),
            "username": data.get("username"),
            "realname": data.get("realname") or data.get("username"),
            "email": data.get("email"),
            "avatar": avatar,
            "avatar_url": self._absolute_link(avatar),
            # Foto hospedada no próprio Businessmap: o navegador não tem login lá, então
            # o frontend a busca via /api/bm/me/avatar (com a API Key).
            "avatar_proxied": self._is_own_host(avatar),
        }

    def _is_own_host(self, link: Optional[str]) -> bool:
        absolute = self._absolute_link(link)
        if not absolute or absolute.startswith("data:"):
            return False
        try:
            return httpx.URL(absolute).host == self._client.base_url.host
        except Exception:
            return False

    async def avatar_image(self) -> Optional[Tuple[bytes, str]]:
        """
        Baixa a foto cadastrada no Businessmap. Só busca no host do próprio Businessmap
        (o servidor não acessa URLs arbitrárias); a API Key não é repassada se houver
        redirecionamento para outro host (ex.: CDN com link assinado).
        """
        me = await self.me()
        if not me["avatar_proxied"]:
            return None
        url = httpx.URL(me["avatar_url"])
        try:
            resp = await self._client.get(url)
            for _ in range(3):
                if not resp.is_redirect or resp.next_request is None:
                    break
                target = resp.next_request.url
                if target.host == self._client.base_url.host:
                    resp = await self._client.get(target)
                else:
                    async with httpx.AsyncClient(transport=self._transport, timeout=self._timeout) as anon:
                        resp = await anon.get(target)
        except httpx.HTTPError:
            raise BusinessmapError(502, "Não foi possível baixar a foto do Businessmap.")
        ctype = resp.headers.get("content-type", "").split(";")[0].strip().lower()
        if resp.status_code != 200 or not ctype.startswith("image/") or len(resp.content) > MAX_AVATAR_BYTES:
            return None
        return resp.content, ctype

    def _absolute_link(self, link: Optional[str]) -> Optional[str]:
        """Avatares enviados pela tela do Businessmap vêm como caminho relativo (/avatars/...)."""
        if not link:
            return None
        if link.startswith("/") and not link.startswith("//"):
            url = self._client.base_url
            return f"{url.scheme}://{url.netloc.decode()}{link}"
        return link

    async def me(self) -> dict:
        body = await self._request("GET", "/me")
        return self._user(body.get("data") or {})

    async def boards(self) -> List[dict]:
        body = await self._request(
            "GET", "/boards", params={"is_archived": 0, "fields": "board_id,workspace_id,name"}
        )
        data, _ = _unwrap_list(body)
        return sorted(
            ({"board_id": b.get("board_id"), "workspace_id": b.get("workspace_id"), "name": b.get("name")} for b in data),
            key=lambda b: (b["name"] or "").lower(),
        )

    async def cards(
        self,
        owner_user_id: Optional[int] = None,
        board_id: Optional[int] = None,
        card_ids: Optional[List[int]] = None,
        custom_ids: Optional[List[str]] = None,
    ) -> List[dict]:
        params: Dict[str, Any] = {
            "state": "active",
            "fields": "card_id,custom_id,title,board_id,owner_user_id,column_id,lane_id,unfinished_subtask_count",
            "expand": "co_owner_ids",
        }
        if owner_user_id:
            params["owner_user_ids"] = _csv([owner_user_id])
        if board_id:
            params["board_ids"] = _csv([board_id])
        if card_ids:
            params["card_ids"] = _csv(card_ids)
        if custom_ids:
            params["custom_ids"] = _csv(custom_ids)
        raw = await self._paginate("/cards", params)
        return [_card_summary(c) for c in raw]

    async def search_cards(self, query: str, limit: int = SEARCH_LIMIT) -> List[dict]:
        """
        Busca cards ativos em qualquer quadro (não só os do usuário) pelo número, ID
        personalizado ou título. Número e ID personalizado vão por GET /cards; o título,
        pela busca do Businessmap (POST /openSearch/cards).
        """
        q = re.sub(r"\s+", " ", str(query or "")).strip().lstrip("#")
        if len(q) < MIN_SEARCH_CHARS:
            raise ValueError(f"Digite pelo menos {MIN_SEARCH_CHARS} caracteres para buscar.")
        found: Dict[int, dict] = {}

        def add(cards: List[dict]):
            for c in cards:
                if c.get("card_id") and c["card_id"] not in found and len(found) < limit:
                    found[c["card_id"]] = c

        if q.isdigit():
            add(await self.cards(card_ids=[int(q)]))
        if " " not in q and "," not in q:
            add(await self.cards(custom_ids=[q]))
        if q.isdigit() and found:
            return list(found.values())

        try:
            add(await self._open_search_cards(q, limit))
        except BusinessmapError as e:
            if found:
                return list(found.values())
            if e.status in (400, 403, 404):
                raise BusinessmapError(
                    e.status,
                    "A busca por título não está disponível no Businessmap desta conta. "
                    "Busque pelo número do card ou use a aba Por quadro.",
                )
            raise
        return list(found.values())

    async def _open_search_cards(self, q: str, limit: int) -> List[dict]:
        body = await self._request(
            "POST",
            "/openSearch/cards",
            json={
                "size": limit * 2,
                "_source": [
                    "card_id", "custom_id", "title", "board_id", "owner_user_id",
                    "unfinished_subtask_count", "is_archived", "is_discarded",
                ],
                "query": {
                    "multi_match": {
                        "query": q,
                        "fields": ["title", "custom_id"],
                        "type": "bool_prefix",
                        "operator": "and",
                    }
                },
            },
        )
        hits = ((body or {}).get("hits") or {}).get("hits") or []
        sources = [h.get("_source") or {} for h in hits if isinstance(h, dict)]
        return [
            _card_summary(s)
            for s in sources
            if s.get("card_id") and not s.get("is_archived") and not s.get("is_discarded")
        ][:limit]

    async def subtasks(self, card_id: int) -> List[dict]:
        body = await self._request("GET", f"/cards/{int(card_id)}/subtasks")
        data, _ = _unwrap_list(body)
        return [
            {
                "subtask_id": s.get("subtask_id"),
                "description": plain_text(s.get("description")) or f"Subtarefa {s.get('subtask_id')}",
                "owner_user_id": s.get("owner_user_id"),
                "finished": bool(s.get("finished_at")),
            }
            for s in data
        ]

    async def board_categories(self, board_id: int) -> List[dict]:
        body = await self._request("GET", f"/boards/{int(board_id)}/loggedTimeCategories")
        refs, _ = _unwrap_list(body)
        ids = [r.get("category_id") for r in refs if r.get("category_id")]
        if not ids:
            return []
        body = await self._request(
            "GET",
            "/loggedTimeCategories",
            params={"category_ids": _csv(ids), "is_enabled": 1, "fields": "category_id,label,color,is_enabled"},
        )
        data, _ = _unwrap_list(body)
        return [{"category_id": c.get("category_id"), "label": c.get("label"), "color": c.get("color")} for c in data]

    async def logged_time(self, user_id: int, from_date: str, to_date: str) -> List[dict]:
        raw = await self._paginate(
            "/loggedTime",
            {
                "user_ids": _csv([user_id]),
                "from_date": from_date,
                "to_date": to_date,
                "include_logged_time_for_subtasks": 1,
                "fields": "logged_time_id,card_id,subtask_id,category_id,date,time,comment,logged_at",
            },
            per_page=500,
        )
        return [
            {
                "logged_time_id": e.get("logged_time_id"),
                "card_id": e.get("card_id"),
                "subtask_id": e.get("subtask_id"),
                "category_id": e.get("category_id"),
                "date": e.get("date"),
                "minutes": round((e.get("time") or 0) / 60),
                "comment": e.get("comment") or "",
                "logged_at": e.get("logged_at"),
            }
            for e in raw
        ]

    async def card_details(self, card_ids: List[int]) -> Dict[int, dict]:
        """Título, quadro e subtarefas de vários cards (inclui arquivados/descartados)."""
        wanted = sorted({int(c) for c in card_ids if c})
        found: Dict[int, dict] = {}
        for state in (None, "archived", "discarded"):
            missing = [c for c in wanted if c not in found]
            if not missing:
                break
            for i in range(0, len(missing), 100):
                params: Dict[str, Any] = {
                    "card_ids": _csv(missing[i:i + 100]),
                    "fields": "card_id,custom_id,title,board_id",
                    "expand": "subtasks",
                }
                if state:
                    params["state"] = state
                for c in await self._paginate("/cards", params):
                    cid = c.get("card_id")
                    if cid in found or cid not in wanted:
                        continue
                    found[cid] = {
                        "card_id": cid,
                        "custom_id": c.get("custom_id"),
                        "title": c.get("title"),
                        "board_id": c.get("board_id"),
                        "subtasks": {
                            s.get("subtask_id"): plain_text(s.get("description")) or f"Subtarefa {s.get('subtask_id')}"
                            for s in (c.get("subtasks") or [])
                            if isinstance(s, dict)
                        },
                    }
        return found

    async def categories_by_ids(self, category_ids: List[int]) -> Dict[int, dict]:
        ids = sorted({int(c) for c in category_ids if c})
        if not ids:
            return {}
        body = await self._request(
            "GET", "/loggedTimeCategories", params={"category_ids": _csv(ids), "fields": "category_id,label,color"}
        )
        data, _ = _unwrap_list(body)
        return {c.get("category_id"): {"category_id": c.get("category_id"), "label": c.get("label"), "color": c.get("color")} for c in data}

    async def conference(self, user_id: int, from_date: str, to_date: str) -> dict:
        """Lançamentos do usuário no período, com card, quadro, subtarefa e categoria resolvidos."""
        entries = await self.logged_time(user_id, from_date, to_date)
        cards = await self.card_details([e["card_id"] for e in entries])

        # Subtarefas que não vieram no expand (ex.: já concluídas e omitidas): busca no card, com limite.
        lookups = 0
        for e in entries:
            card = cards.get(e["card_id"])
            if e["subtask_id"] and card is not None and e["subtask_id"] not in card["subtasks"] and lookups < 10:
                lookups += 1
                try:
                    for s in await self.subtasks(e["card_id"]):
                        card["subtasks"][s["subtask_id"]] = s["description"]
                except BusinessmapError:
                    pass

        boards = {b["board_id"]: b for b in await self.boards()}
        categories = await self.categories_by_ids([e["category_id"] for e in entries])

        result = []
        for e in entries:
            card = cards.get(e["card_id"]) or {}
            board = boards.get(card.get("board_id")) or {}
            category = categories.get(e["category_id"]) or {}
            result.append({
                **e,
                "card_title": card.get("title") or f"Card {e['card_id']}",
                "custom_id": card.get("custom_id"),
                "board_id": card.get("board_id"),
                "board_name": board.get("name") or "",
                "subtask_description": card.get("subtasks", {}).get(e["subtask_id"]) if e["subtask_id"] else None,
                "category_label": category.get("label"),
            })
        result.sort(key=lambda r: (r["date"] or "", r.get("logged_at") or ""))
        return {"entries": result}

    async def update_logged_time(
        self,
        logged_time_id: int,
        minutes: Optional[int] = None,
        comment: Optional[str] = None,
        date: Optional[str] = None,
        category_id: Optional[int] = None,
    ) -> dict:
        """
        PATCH /loggedTime/{id}: altera tempo, comentário, data e/ou categoria.
        A API não aceita `category_id` nulo — para *remover* a categoria use recreate_logged_time.
        """
        body: Dict[str, Any] = {}
        if minutes is not None:
            minutes = int(minutes)
            if minutes <= 0 or minutes > MAX_MINUTES_PER_ENTRY:
                raise ValueError("O tempo deve ser maior que zero e no máximo 24 horas.")
            body["time"] = minutes * 60
        if comment is not None:
            body["comment"] = comment.strip()[:1000]
        if date is not None:
            try:
                date_cls.fromisoformat(str(date))
            except ValueError:
                raise ValueError("Data inválida (use AAAA-MM-DD).")
            body["date"] = str(date)
        if category_id is not None:
            category_id = int(category_id)
            if category_id <= 0:
                raise ValueError("Categoria inválida.")
            body["category_id"] = category_id
        if not body:
            raise ValueError("Nada para alterar.")
        resp = await self._request("PATCH", f"/loggedTime/{int(logged_time_id)}", json=body)
        data = resp.get("data") or {}
        return {
            "logged_time_id": data.get("logged_time_id", logged_time_id),
            "minutes": round((data.get("time") or body.get("time") or 0) / 60),
            "comment": data.get("comment", body.get("comment")),
            "date": data.get("date", body.get("date")),
            "category_id": data.get("category_id", body.get("category_id")),
        }

    async def delete_logged_time(self, logged_time_id: int) -> None:
        await self._request("DELETE", f"/loggedTime/{int(logged_time_id)}")

    async def recreate_logged_time(self, logged_time_id: int, item: Dict[str, Any], user_id: Optional[int]) -> dict:
        """
        Para mudar data/categoria: cria o novo lançamento PRIMEIRO e só então exclui o antigo.
        Se a exclusão falhar, o novo já existe e o antigo continua — o chamador é avisado.
        """
        entry = build_logged_time_entry(item, user_id)
        resp = await self._request("POST", "/loggedTime", json=entry, creates=True)
        created = resp.get("data") or {}
        new_entry = {
            "logged_time_id": created.get("logged_time_id"),
            "date": created.get("date", entry["date"]),
            "minutes": round((created.get("time") or entry["time"]) / 60),
            "category_id": created.get("category_id", entry.get("category_id")),
            "comment": created.get("comment", entry.get("comment", "")),
        }
        try:
            await self.delete_logged_time(logged_time_id)
        except BusinessmapError as e:
            return {"created": new_entry, "deleted": False, "warning": f"O novo lançamento foi criado, mas o antigo não pôde ser excluído: {e.message}"}
        return {"created": new_entry, "deleted": True}

    async def create_logged_times(self, items: List[Dict[str, Any]], user_id: Optional[int]) -> List[dict]:
        if not items:
            raise ValueError("Nenhum lançamento para enviar.")
        if len(items) > MAX_ENTRIES_PER_BATCH:
            raise ValueError(f"No máximo {MAX_ENTRIES_PER_BATCH} lançamentos por envio.")
        entries = []
        for idx, item in enumerate(items, 1):
            try:
                entries.append(build_logged_time_entry(item, user_id))
            except ValueError as e:
                raise ValueError(f"Lançamento {idx}: {e}")
        body = await self._request("POST", "/loggedTime/createMany", json={"logged_times": entries}, creates=True)
        created, _ = _unwrap_list(body)
        return [
            {
                "logged_time_id": e.get("logged_time_id"),
                "card_id": e.get("card_id"),
                "subtask_id": e.get("subtask_id"),
                "date": e.get("date"),
                "minutes": round((e.get("time") or 0) / 60),
            }
            for e in created
        ]

    # ---------- Kanban ----------

    async def kanban(self, board_id: int) -> dict:
        """Estrutura do quadro e seus cards ativos: duas consultas na maioria dos quadros."""
        body = await self._request("GET", f"/boards/{int(board_id)}/currentStructure")
        structure = body.get("data") or {}
        params = {
            "board_ids": _csv([int(board_id)]),
            "state": "active",
            "fields": "card_id,custom_id,title,owner_user_id,type_id,size,priority,deadline,workflow_id,"
                      "column_id,lane_id,position,in_current_position_since,is_blocked,block_reason,"
                      "finished_subtask_count,unfinished_subtask_count,comment_count",
            "expand": "co_owner_ids,checked_column_checklist_items",
            "per_page": KANBAN_PAGE_SIZE,
        }
        cards, truncated = await self._kanban_cards(params, KANBAN_MAX_PAGES)
        return build_board(structure, cards, truncated)

    async def _kanban_cards(self, params: dict, max_pages: int) -> Tuple[List[dict], bool]:
        """Cards até o limite de páginas, e se ficou algum de fora."""
        cards: List[dict] = []
        all_pages = page = 1
        while page <= min(all_pages, max_pages):
            data, pagination = _unwrap_list(await self._request("GET", "/cards", params={**params, "page": page}))
            cards.extend(data)
            all_pages = int((pagination or {}).get("all_pages") or 1)
            page += 1
        return cards, all_pages > max_pages

    async def kanban_overview(self, user_id: int, only_mine: bool = True) -> dict:
        """Times (os do usuário ou todos) e seus cards ativos, sem abrir quadro por quadro."""
        query = {"is_archived": 0, "fields": "board_id,workspace_id,name,type", "expand": "structure"}
        boards, _ = _unwrap_list(await self._request("GET", "/boards", params={**query, **({"if_assigned": 1} if only_mine else {})}))
        boards = [b for b in boards if is_kanban(b)]
        if not boards:
            return build_overview([], [])
        params: Dict[str, Any] = {
            "state": "active",
            "fields": "card_id,custom_id,title,board_id,column_id,section,owner_user_id,size,priority,deadline,"
                      "in_current_position_since,is_blocked,block_reason",
            "expand": "co_owner_ids",
            "per_page": KANBAN_PAGE_SIZE,
        }
        scope = {"board_ids": _csv([b["board_id"] for b in boards])} if only_mine else {}
        cards: List[dict] = []
        truncated = False
        for sections in OVERVIEW_SECTIONS:
            found, cut = await self._kanban_cards({**params, **scope, "sections": _csv(sections)}, OVERVIEW_MAX_PAGES)
            cards.extend(found)
            truncated = truncated or cut
        if truncated:  # os cards do próprio usuário nunca podem faltar
            cards.extend((await self._kanban_cards({**params, **scope, "owner_user_ids": _csv([int(user_id)])}, 1))[0])
        return build_overview(boards, cards, truncated)

    async def move_card(
        self,
        card_id: int,
        from_column_id: int,
        from_lane_id: int,
        column_id: int,
        lane_id: int,
        position: Optional[int] = None,
        exceeding_reason: Optional[str] = None,
        changes: Optional[Dict[str, Any]] = None,
    ) -> dict:
        """
        Move um card de coluna, raia e/ou posição (0 é a primeira da célula).
        `changes` altera campos na mesma gravação (ex.: soltar na raia de outra pessoa).
        Antes confere se ele ainda está onde o usuário o via, para não desfazer a
        movimentação de outra pessoa.
        """
        path = f"/cards/{int(card_id)}"
        current = (await self._request("GET", path)).get("data") or {}
        if (current.get("column_id"), current.get("lane_id")) != (from_column_id, from_lane_id):
            raise BusinessmapError(409, "Este card já mudou de lugar no Businessmap. O quadro foi atualizado.")
        body: Dict[str, Any] = {**_card_changes(changes or {}), "column_id": int(column_id), "lane_id": int(lane_id)}
        if position is not None:
            body["position"] = max(0, int(position))
        reason = (exceeding_reason or "").strip()
        if reason:
            body["exceeding_reason"] = reason[:1000]
        await self._request("PATCH", path, json=body)
        return {"card_id": int(card_id), "column_id": int(column_id), "lane_id": int(lane_id)}

    async def _optional_list(self, path: str, params: dict) -> List[dict]:
        """Lista de apoio: sem permissão para vê-la, o quadro continua funcionando sem os nomes."""
        try:
            data, _ = _unwrap_list(await self._request("GET", path, params=params))
            return data
        except BusinessmapError as e:
            if e.status in (403, 404):
                return []
            raise

    async def kanban_directory(self) -> dict:
        """Nomes de pessoas, tipos de card e áreas de trabalho, comuns a todos os quadros."""
        users = await self._optional_list("/users", {"fields": "user_id,username,realname"})
        types = await self._optional_list("/cardTypes", {"fields": "type_id,name"})
        workspaces = await self._optional_list("/workspaces", {"fields": "workspace_id,name"})
        return {
            "users": [{"user_id": u.get("user_id"), "name": u.get("realname") or u.get("username")} for u in users],
            "types": [{"type_id": t.get("type_id"), "name": t.get("name")} for t in types],
            "workspaces": [{"workspace_id": w.get("workspace_id"), "name": w.get("name")} for w in workspaces],
        }

    async def kanban_card(self, card_id: int) -> dict:
        """Descrição, subtarefas e comentários de um card, em texto simples."""
        card = (await self._request("GET", f"/cards/{int(card_id)}")).get("data") or {}
        comments, _ = _unwrap_list(await self._request("GET", f"/cards/{int(card_id)}/comments"))
        base = self._client.base_url
        return {
            "card_id": card.get("card_id", card_id),
            "description": plain_lines(card.get("description")),
            "url": f"{base.scheme}://{base.netloc.decode()}/ctrl_board/{card.get('board_id')}/cards/{int(card_id)}/details/",
            "subtasks": [
                _subtask(s)
                for s in (card.get("subtasks") or [])
                if isinstance(s, dict)
            ],
            "comments": [
                _comment(c)
                for c in sorted(comments, key=lambda c: c.get("created_at") or "", reverse=True)
            ],
        }

    async def create_card(
        self,
        title: str,
        column_id: int,
        lane_id: int,
        description: Optional[str] = None,
        type_id: Optional[int] = None,
        parent_card_id: Optional[int] = None,
        exceeding_reason: Optional[str] = None,
        **changes: Any,
    ) -> dict:
        body: Dict[str, Any] = {
            "title": _required(title, "Informe o título do card.")[:1000],
            "column_id": int(column_id),
            "lane_id": int(lane_id),
            **{k: v for k, v in _card_changes(changes).items() if v not in (None, [])},
        }
        if _html(description):
            body["description"] = _html(description)
        if type_id:
            body["type_id"] = int(type_id)
        if parent_card_id:
            # Vai junto na criação porque há quadros que só aceitam o card se ele já tiver um pai.
            body["links_to_existing_cards_to_add_or_update"] = [
                {"linked_card_id": int(parent_card_id), "link_type": "parent"}
            ]
        if (exceeding_reason or "").strip():
            body["exceeding_reason"] = exceeding_reason.strip()[:1000]
        created, _ = _unwrap_list(await self._request("POST", "/cards", json=body, creates=True))
        if not created:
            raise BusinessmapError(502, "O Businessmap não devolveu o card criado. Atualize o quadro para conferir.")
        return build_card(created[0])

    async def update_card(self, card_id: int, changes: Dict[str, Any]) -> dict:
        body = _card_changes(changes)
        if not body:
            raise ValueError("Nada para alterar.")
        await self._request("PATCH", f"/cards/{int(card_id)}", json=body)
        return {"card_id": int(card_id)}

    async def add_comment(self, card_id: int, text: str) -> dict:
        text = _required(text, "Escreva o comentário.")
        body = await self._request("POST", f"/cards/{int(card_id)}/comments", json={"text": text}, creates=True)
        return _comment({"type": "plain", "text": text, **(body.get("data") or {})})

    async def add_subtask(self, card_id: int, description: str) -> dict:
        text = _required(description, "Descreva a subtarefa.")
        body = await self._request(
            "POST", f"/cards/{int(card_id)}/subtasks", json={"description": _html(text)}, creates=True
        )
        return _subtask({"description": text, **(body.get("data") or {})})

    async def finish_subtask(self, card_id: int, subtask_id: int, finished: bool) -> dict:
        path = f"/cards/{int(card_id)}/subtasks/{int(subtask_id)}"
        await self._request("PATCH", path, json={"is_finished": int(finished)})
        return {"subtask_id": int(subtask_id), "finished": finished}

    async def block_reasons(self, board_id: int) -> List[dict]:
        """Motivos de bloqueio disponíveis no quadro, além do bloqueio genérico."""
        refs = await self._optional_list(f"/boards/{int(board_id)}/blockReasons", {})
        ids = [r.get("reason_id") for r in refs if r.get("reason_id")]
        if not ids:
            return []
        data = await self._optional_list(
            "/blockReasons", {"reason_ids": _csv(ids), "is_enabled": 1, "fields": "reason_id,label"}
        )
        return [{"reason_id": r.get("reason_id"), "label": r.get("label")} for r in data]

    async def movement_rules(self, board_id: int, kind: str) -> List[dict]:
        """Regras de chegada ("arrival") ou de saída ("departure") do quadro."""
        rules = await self._optional_list(f"/boards/{int(board_id)}/{kind}Rules", {})
        keys = ("name", "is_enabled", "workflow_id", "lane_id", "column_id", "area_id", "conditions")
        return [{k: r.get(k) for k in keys} for r in rules]

    async def block_card(self, card_id: int, comment: str, reason_id: Optional[int] = None) -> dict:
        body: Dict[str, Any] = {"comment": _required(comment, "Explique por que o card está bloqueado.")}
        if reason_id:
            body["reason_id"] = int(reason_id)
        await self._request("PUT", f"/cards/{int(card_id)}/blockReason", json=body)
        return {"card_id": int(card_id)}

    async def unblock_card(self, card_id: int) -> dict:
        await self._request("DELETE", f"/cards/{int(card_id)}/blockReason")
        return {"card_id": int(card_id)}
