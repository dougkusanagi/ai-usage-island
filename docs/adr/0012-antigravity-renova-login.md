# 0012. Renovar o login do Antigravity sem o app aberto

- Status: Aceito
- Data: 2026-11-30

## Contexto

O token de acesso que o Antigravity salva em `state.vscdb` expira em cerca de 1 hora. Até aqui, depois disso o notch só lia as cotas pelo servidor local do app aberto, e só para a pasta padrão. Contas com pasta própria (`--user-data-dir`) exigiam abrir o app de novo.

## Decisão

- O notch lê também o token de renovação (`1//…`) salvo no mesmo payload e pede um token de acesso novo em `https://oauth2.googleapis.com/token`.
- O cliente OAuth (ID e segredo) não fica no código: o notch o procura no binário `language_server` do app instalado (`ANTIGRAVITY_INSTALL_DIR`, `antigravity` no `PATH` ou pastas padrão) e usa o primeiro par que o Google aceitar. Esse cliente é de app instalado; o segredo não é confidencial.
- Tokens renovados e o cliente escolhido ficam só em memória. O notch não grava nada em `state.vscdb`.
- As cotas vêm de `v1internal:retrieveUserQuotaSummary` (com `retrieveUserQuota` como alternativa), com `User-Agent: antigravity`; com outro User-Agent, a API responde 403 ("valid license").
- O servidor local do app aberto continua sendo a primeira opção para a pasta padrão.

## Alternativas

- Exigir o app aberto: simples, mas obriga abrir o desktop para cada conta.
- Copiar o cliente OAuth para o código: quebra quando o app trocar o cliente e expõe o segredo no repositório.
- Usar o `agy` do terminal: não confirmamos que ele compartilha o login nem que aceita `--user-data-dir`.

## Consequências

- Depende de APIs internas e não documentadas do Google (`v1internal`, User-Agent). Uma mudança do app pode quebrar a renovação; nesse caso, a mensagem pede para entrar de novo no app.
- Na primeira renovação, o notch lê o binário do app (~100 MB) uma vez por execução.
- Se o usuário sair da conta ou o Google revogar o token de renovação, é preciso entrar de novo no app.
