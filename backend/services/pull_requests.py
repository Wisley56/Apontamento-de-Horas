"""Pull requests do GitHub no formato usado pelos cards (puro, sem rede)."""

from __future__ import annotations

import re
from typing import List, Optional

MAX_SCOPES = 20
_SCOPE = re.compile(r"^[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)?$")
_CARD_LINK = re.compile(r"/cards/(\d+)")
_FAILED_CHECKS = ("FAILURE", "ERROR")


def scope_filter(scope: str) -> str:
    """ "org, org/repo" → "user:org repo:org/repo". Só nomes simples, para nada mais entrar na busca."""
    names = [n for n in re.split(r"[\s,;]+", scope or "") if n]
    if not names:
        raise ValueError("Informe a organização ou os repositórios do GitHub.")
    if len(names) > MAX_SCOPES:
        raise ValueError(f"Informe no máximo {MAX_SCOPES} organizações ou repositórios.")
    for name in names:
        if not _SCOPE.match(name):
            raise ValueError(f"{name!r} não é uma organização nem um repositório (use org ou org/repositorio).")
    return " ".join(f"repo:{n}" if "/" in n else f"user:{n}" for n in names)


def _review(node: dict) -> str:
    """Sem revisão obrigatória no repositório, a decisão vem nula: vale a última opinião de cada pessoa."""
    decision = node.get("reviewDecision")
    states = {r.get("state") for r in (node.get("latestOpinionatedReviews") or {}).get("nodes") or [] if r}
    if decision == "CHANGES_REQUESTED" or (not decision and "CHANGES_REQUESTED" in states):
        return "changes"
    if decision == "APPROVED" or (not decision and "APPROVED" in states):
        return "approved"
    return "pending"


def _checks_state(node: dict) -> Optional[str]:
    commits = [c for c in (node.get("commits") or {}).get("nodes") or [] if c]
    rollup = ((commits[-1].get("commit") or {}).get("statusCheckRollup") or {}) if commits else {}
    return rollup.get("state")


def build_pull_request(node: dict) -> dict:
    return {
        "id": node.get("id"),
        "number": node.get("number"),
        "repo": (node.get("repository") or {}).get("nameWithOwner") or "",
        "title": node.get("title") or "",
        "url": node.get("url") or "",
        "branch": node.get("headRefName") or "",
        "author": (node.get("author") or {}).get("login") or "",
        "merged": node.get("state") == "MERGED",
        "draft": bool(node.get("isDraft")),
        "review": _review(node),
        "checks_failed": _checks_state(node) in _FAILED_CHECKS,
        "linked_card_ids": sorted({int(i) for i in _CARD_LINK.findall(node.get("bodyText") or "")}),
    }


def build_pull_requests(login: str, recent: List[dict], to_review: List[dict], truncated: bool) -> dict:
    waiting = {n.get("id") for n in to_review}
    unique = {n.get("id"): n for n in [*recent, *to_review]}
    return {
        "login": login,
        "pulls": [{**build_pull_request(n), "review_requested": n.get("id") in waiting} for n in unique.values()],
        "truncated": truncated,
    }
