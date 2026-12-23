import asyncio
import json

import httpx
import pytest

from services.github_client import MAX_OPEN_PAGES, GithubClient
from services.github_error import GithubError
from services.pull_requests import build_pull_request, scope_filter


def node(number=1, **extra):
    return {"id": f"PR{number}", "number": number, "title": "Login", "url": "https://github.com/o/r/pull/1", "state": "OPEN",
            "headRefName": "feature/123-login", "repository": {"nameWithOwner": "o/r"}, "author": {"login": "ana"}, **extra}


def page(nodes, more=False):
    return {"viewer": {"login": "eu"}, "search": {"pageInfo": {"hasNextPage": more, "endCursor": "c"}, "nodes": nodes}}


def fetch(answer, scope="org"):
    """answer(variables, query) → corpo da resposta ou httpx.Response"""
    def handler(request):
        body = json.loads(request.content)
        result = answer(body["variables"]["q"], body["query"])
        return result if isinstance(result, httpx.Response) else httpx.Response(200, json=result)

    async def go():
        async with GithubClient("token", transport=httpx.MockTransport(handler)) as client:
            return await client.pull_requests(scope)

    return asyncio.run(go())


def test_escopo_aceita_organizacao_e_repositorio():
    assert scope_filter("org, org/repo") == "user:org repo:org/repo"


@pytest.mark.parametrize("scope", ["", " , ", "org is:issue\"", "org:x", "a/b/c"])
def test_escopo_invalido(scope):
    with pytest.raises(ValueError):
        scope_filter(scope)


@pytest.mark.parametrize("extra, review", [
    ({}, "pending"),
    ({"reviewDecision": "APPROVED"}, "approved"),
    ({"reviewDecision": "REVIEW_REQUIRED", "latestOpinionatedReviews": {"nodes": [{"state": "APPROVED"}]}}, "pending"),
    ({"latestOpinionatedReviews": {"nodes": [{"state": "APPROVED"}]}}, "approved"),
    ({"latestOpinionatedReviews": {"nodes": [{"state": "APPROVED"}, {"state": "CHANGES_REQUESTED"}]}}, "changes"),
])
def test_situacao_da_revisao(extra, review):
    assert build_pull_request(node(**extra))["review"] == review


def test_ci_e_link_do_card_na_descricao():
    pr = build_pull_request(node(
        bodyText="Ver https://x.businessmap.io/ctrl_board/39/cards/4567/details/",
        commits={"nodes": [{"commit": {"statusCheckRollup": {"state": "FAILURE"}}}]},
    ))
    assert pr["checks_failed"] and pr["linked_card_ids"] == [4567]
    assert not build_pull_request(node(commits={"nodes": [{"commit": {"statusCheckRollup": None}}]}))["checks_failed"]


def test_junta_abertos_integrados_e_os_que_esperam_revisao():
    def answer(q, _):
        if "review-requested:@me" in q:
            return {"data": page([node(1)])}
        return {"data": page([node(2, state="MERGED")] if "is:merged" in q else [node(1), node(3)])}
    result = fetch(answer)
    assert result["login"] == "eu" and not result["truncated"]
    assert {p["number"]: (p["merged"], p["review_requested"]) for p in result["pulls"]} == {1: (False, True), 3: (False, False), 2: (True, False)}


def test_para_no_limite_de_paginas_e_avisa():
    seen = []
    result = fetch(lambda q, _: seen.append(q) or {"data": page([node(len(seen))], more="is:open archived" in q)})
    assert result["truncated"]
    assert len([q for q in seen if "is:open archived" in q]) == MAX_OPEN_PAGES


def test_sem_acesso_ao_ci_os_pull_requests_continuam():
    def answer(_, query):
        if "statusCheckRollup" in query:
            return {"data": page([None]), "errors": [{"type": "FORBIDDEN", "message": "x"}]}
        return {"data": page([node(1)])}
    assert [p["number"] for p in fetch(answer)["pulls"]] == [1]


@pytest.mark.parametrize("response, status, text", [
    (httpx.Response(401, json={"message": "Bad credentials"}), 401, "token"),
    (httpx.Response(403, json={}), 429, "limite"),
    (httpx.Response(200, json={"errors": [{"type": "RATE_LIMITED"}]}), 429, "limite"),
    (httpx.Response(200, json={"data": None, "errors": [{"message": "SAML"}]}), 502, "SAML"),
])
def test_erros_do_github(response, status, text):
    with pytest.raises(GithubError) as error:
        fetch(lambda *_: response)
    assert error.value.status == status and text in error.value.message
