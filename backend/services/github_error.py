"""Falha ao falar com o GitHub, com mensagem pronta para o usuário."""


class GithubError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message
