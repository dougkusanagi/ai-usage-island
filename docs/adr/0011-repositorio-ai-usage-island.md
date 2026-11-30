# 0011. Nome do projeto volta a ser ai-usage-island

- Status: Aceito
- Data: 2026-11-30

## Contexto

O ADR 0008 renomeou o repositório para `ai-notch`. O repositório no GitHub agora se chama `dougkusanagi/ai-usage-island` (o endereço `ai-notch` redireciona para ele).

## Decisão

O nome do projeto é **AI Usage Island**, igual ao repositório. O remoto `origin` local aponta para `https://github.com/dougkusanagi/ai-usage-island.git`. Os títulos do README e do PRODUCT usam esse nome.

## Alternativas

- Manter `ai-notch`: o nome não corresponde mais ao repositório.

## Consequências

- Não mudaram, para não perder preferências nem quebrar a integração entre o app e a extensão: o UUID da extensão (`ai-usage@guepardosys`), o pacote, o `appId`, o executável e o diretório de dados (`ai-quota-notch`), o nome exibido do app (`AI Quota Notch`) e o prefixo interno `ai-notch:` das janelas.
- A pasta local não foi renomeada.
