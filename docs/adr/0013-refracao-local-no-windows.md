# 0013. Refratar o fundo do notch no Windows com autorização local

- Status: Aceito
- Data: 2026-12-12

## Contexto

O [Liquid Glass](https://developer.apple.com/videos/play/wwdc2025/219/) curva o conteúdo sob a superfície. O [Electron](https://www.electronjs.org/docs/latest/tutorial/custom-window-styles) limita os filtros CSS ao conteúdo da própria janela. A leitura de pixels de outros aplicativos exige controle pelo usuário.

## Decisão

A opção de refração do Windows vem desligada. Com ela ativa, o processo principal restringe a leitura à janela do notch e à borda selecionada. Um auxiliar local lê o retângulo da lente em memória apenas se o Windows confirmar a [exclusão da janela das capturas](https://learn.microsoft.com/pt-br/windows/win32/api/winuser/nf-winuser-setwindowdisplayaffinity).

A textura passa por um canal local até o WebGL. O aplicativo não grava os pixels em disco nem os envia pela rede. As configurações usam um fundo desenhado pelo próprio app.

## Alternativas

- Um degradê interno e filtros CSS não acompanham os detalhes das janelas atrás do notch.
- Capturar o monitor inteiro e recortar depois exporia mais dados que o necessário.

## Consequências

O notch pode sumir de capturas e compartilhamentos. O usuário pode desativar a opção em Ajustes. A leitura acrescenta trabalho mesmo com a ilha fechada. O app diminui a frequência quando a imagem fica estável e só envia ao WebGL o que mudou. Sem o auxiliar, mantém a transparência e os reflexos. Sem WebGL, usa CSS.
